import { setGlobalOptions } from 'firebase-functions/v2'
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore'
import * as admin from 'firebase-admin'

admin.initializeApp()
setGlobalOptions({ region: 'europe-west1', maxInstances: 5 })

const db = admin.firestore()

// Προσκλήσεις χρηστών (email μέσω Brevo / SMS μέσω sms.to) — κανάλι ανάλογα
// με το κύριο αναγνωριστικό. API keys από functions env (GitHub Secrets → CI):
// BREVO_API_KEY, SMSTO_API_KEY. Config: Firestore `settings/invites`
// (Διαχείριση → Προσκλήσεις). Δες docs/SETUP.md §10.3.
//   • onUserCreatedInvite — αυτόματα σε δημιουργία χρήστη.
//   • resendInvite (callable) — χειροκίνητη επαναποστολή από τη λίστα χρηστών.
export { onUserCreatedInvite } from './invites/onUserCreated'
export { resendInvite } from './invites/resendInvite'
export { sendTestInvite } from './invites/sendTest'

// Μαζική αποστολή email/SMS σε επιλεγμένους χρήστες (Διαχείριση → Μαζική
// αποστολή). Ίδιοι πάροχοι/ρυθμίσεις με τις προσκλήσεις.
export { sendBulkMessage } from './messaging/sendBulk'
export { sendEmailWithAttachments } from './messaging/sendEmailWithAttachments'

// Magic-link login (email μέσω Brevo / κινητό μέσω sms.to) — ενιαίο για
// πρόσκληση & κάθε login. requestMagicLink στέλνει σύνδεσμο, redeemMagicLink
// τον εξαργυρώνει σε custom token (signInWithCustomToken στον client).
export { requestMagicLink } from './magic/request'
export { redeemMagicLink } from './magic/redeem'

// AI προσυμπλήρωση παραστατικού δαπάνης (Claude Haiku 4.5 vision).
// env: ANTHROPIC_API_KEY (GitHub Secret → CI).
export { ocrReceipt } from './expenses/ocrReceipt'
export { ocrPayment } from './expenses/ocrPayment'
export { ocrBankStatement } from './expenses/ocrBankStatement'
export { submitVote } from './polls/submitVote'

// Remote MCP server (custom connector claude.ai) — διαχείριση κοινοχρήστων με
// ανάγνωση/εγγραφή. OAuth με κοινό μυστικό (env MCP_SECRET). Δες docs/MCP.md.
export { mcp } from './mcp/server'

import { loadInviteConfig } from './invites/send'

interface UserDoc {
  name?: string
  role?: string
  buildingIds?: string[]
  apartmentIds?: string[]
  active?: boolean
}

interface StatementRow {
  apartmentId: string
  code: string
  total: number
}

function isEmail(s: string): boolean {
  return /.+@.+\..+/.test(s)
}

function escapeHtml(s: string): string {
  return s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c] as string))
}

async function buildingUsers(buildingId: string): Promise<{ id: string; data: UserDoc }[]> {
  const snap = await db.collection('users').where('buildingIds', 'array-contains', buildingId).get()
  return snap.docs.map((d) => ({ id: d.id, data: d.data() as UserDoc }))
}

/** CC (κοινοποίηση) σε κάθε εξερχόμενο email — από τις Ρυθμίσεις προσκλήσεων. */
async function outgoingCc(): Promise<string> {
  try {
    return (await loadInviteConfig(db)).ccEmail
  } catch {
    return ''
  }
}

/**
 * Enqueue an email for the `firestore-send-email` extension, which watches the
 * `mail` collection and sends via the configured SMTP provider.
 */
async function enqueueMail(to: string[], subject: string, html: string, cc?: string): Promise<void> {
  if (to.length === 0) return
  const message: Record<string, unknown> = { subject, html }
  const ccAddr = cc?.trim()
  // Μην κοινοποιείς αν ο μοναδικός παραλήπτης είναι ο ίδιος ο CC.
  if (ccAddr && !(to.length === 1 && to[0].toLowerCase() === ccAddr.toLowerCase())) {
    message.cc = ccAddr
  }
  await db.collection('mail').add({ to, message })
}

/** New announcement → email all active users of the building with an address. */
export const onAnnouncementCreated = onDocumentCreated('announcements/{id}', async (event) => {
  const ann = event.data?.data()
  if (!ann) return
  const users = await buildingUsers(ann.buildingId as string)
  const to = users.filter((u) => u.data.active !== false && isEmail(u.id)).map((u) => u.id)
  const html = `<h2>${escapeHtml(ann.title)}</h2><p>${escapeHtml(ann.body || '').replace(/\n/g, '<br>')}</p>`
  await enqueueMail(to, `Ανακοίνωση: ${ann.title}`, html, await outgoingCc())
})

/** New poll → notify eligible users that a vote has opened (skip drafts). */
export const onPollCreated = onDocumentCreated('polls/{id}', async (event) => {
  const poll = event.data?.data()
  if (!poll) return
  if (poll.status === 'draft') return
  const users = await buildingUsers(poll.buildingId as string)
  const to = users.filter((u) => u.data.active !== false && isEmail(u.id)).map((u) => u.id)
  const html =
    `<h2>Νέα ψηφοφορία</h2><p>${escapeHtml(poll.question || '')}</p>` +
    `<p>Ψηφίστε στην εφαρμογή.</p>`
  await enqueueMail(to, `Ψηφοφορία: ${poll.question}`, html, await outgoingCc())
})

/** Draft poll published (draft → open) → notify eligible users. */
export const onPollPublished = onDocumentUpdated('polls/{id}', async (event) => {
  const before = event.data?.before.data()
  const after = event.data?.after.data()
  if (!after) return
  if (before?.status !== 'draft' || after.status !== 'open') return
  const users = await buildingUsers(after.buildingId as string)
  const to = users.filter((u) => u.data.active !== false && isEmail(u.id)).map((u) => u.id)
  const html =
    `<h2>Νέα ψηφοφορία</h2><p>${escapeHtml(after.question || '')}</p>` +
    `<p>Ψηφίστε στην εφαρμογή.</p>`
  await enqueueMail(to, `Ψηφοφορία: ${after.question}`, html, await outgoingCc())
})

/** Statement issued (draft → issued) → email each owner/resident their amount. */
export const onStatementIssued = onDocumentUpdated('statements/{id}', async (event) => {
  const before = event.data?.before.data()
  const after = event.data?.after.data()
  if (!after) return
  if (before?.status === 'issued' || after.status !== 'issued') return

  const users = await buildingUsers(after.buildingId as string)
  const rows: StatementRow[] = (after.rows as StatementRow[]) || []
  const periodLabel = (after.periodLabel as string) || (after.period as string)
  const cc = await outgoingCc()

  for (const u of users) {
    if (u.data.active === false || !isEmail(u.id)) continue
    const aptIds = u.data.apartmentIds || []
    const mine = rows.filter((r) => aptIds.includes(r.apartmentId))
    if (mine.length === 0) continue
    const total = mine.reduce((s, r) => s + (r.total || 0), 0)
    const lines = mine.map((r) => `Διαμ. ${escapeHtml(r.code)}: ${r.total.toFixed(2)} €`).join('<br>')
    const html =
      `<p>Εκδόθηκαν τα κοινόχρηστα για την περίοδο <b>${escapeHtml(periodLabel)}</b>.</p>` +
      `<p>${lines}</p><p><b>Πληρωτέο σύνολο: ${total.toFixed(2)} €</b></p>` +
      `<p>Δείτε το ειδοποιητήριο στην εφαρμογή.</p>`
    await enqueueMail([u.id], `Κοινόχρηστα ${periodLabel}`, html, cc)
  }
})
