import { useEffect, useMemo, useState } from 'react'
import { Mail, Smartphone, Layers, Send, CheckCircle2, XCircle } from 'lucide-react'
import { Button, Field, Badge } from '@/components/forms'
import { Modal } from '@/components/Modal'
import type { Building, Poll, UserDoc } from '@/types'
import { listUsersByBuildings } from '@/lib/repos/users'
import { sendBulkMessage } from '@/lib/messaging'

type Channel = 'email' | 'sms' | 'both'
const isEmail = (s: string) => s.includes('@')
const isPhone = (s: string) => /^\+?\d[\d\s]{6,}$/.test(s)

function phoneOf(u: UserDoc): string {
  if (isPhone(u.email)) return u.email
  if (u.phone && isPhone(u.phone)) return u.phone
  return ''
}

interface Recipient {
  user: UserDoc
  byEmail: boolean
  bySms: boolean
}
interface SendLine { id: string; ok: boolean; reason?: string; channel: 'email' | 'sms' }

export function PollReminderModal({
  open,
  onClose,
  poll,
  building,
  notVotedApartmentIds,
}: {
  open: boolean
  onClose: () => void
  poll: Poll
  building: Building
  notVotedApartmentIds: string[]
}) {
  const [users, setUsers] = useState<UserDoc[]>([])
  const [loading, setLoading] = useState(true)
  const [channel, setChannel] = useState<Channel>('email')
  const [subject, setSubject] = useState('')
  const [body, setBody] = useState('')
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [sending, setSending] = useState(false)
  const [lines, setLines] = useState<SendLine[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  const link = `${window.location.origin}/polls/${poll.id}`

  useEffect(() => {
    if (!open) return
    setLines(null)
    setError(null)
    setLoading(true)
    setSubject(`Υπενθύμιση ψηφοφορίας — ${building.name}`)
    setBody(
      [
        'Αγαπητέ/ή {name},',
        '',
        `Σας υπενθυμίζουμε ότι δεν έχει καταγραφεί η ψήφος σας στην ψηφοφορία:`,
        `«${poll.question}»`,
        '',
        'Παρακαλούμε ψηφίστε στην εφαρμογή:',
        link,
        '',
        building.name,
      ].join('\n'),
    )
    listUsersByBuildings([building.id])
      .then((all) => setUsers(all.filter((u) => u.active !== false)))
      .finally(() => setLoading(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, poll.id, building.id])

  // Παραλήπτες = χρήστες με ≥1 διαμέρισμα που δεν έχει ψηφίσει.
  const recipients = useMemo<Recipient[]>(() => {
    const notVoted = new Set(notVotedApartmentIds)
    return users
      .filter((u) => (u.apartmentIds ?? []).some((id) => notVoted.has(id)))
      .map((u) => ({ user: u, byEmail: isEmail(u.email), bySms: isPhone(phoneOf(u)) }))
  }, [users, notVotedApartmentIds])

  const canReach = (r: Recipient) =>
    channel === 'email' ? r.byEmail : channel === 'sms' ? r.bySms : r.byEmail || r.bySms
  const selectable = useMemo(() => recipients.filter(canReach), [recipients, channel])
  const selectedList = useMemo(() => selectable.filter((r) => selected.has(r.user.email)), [selectable, selected])
  const allSelected = selectable.length > 0 && selectedList.length === selectable.length

  // Προεπιλογή: επίλεξε όλους τους επιλέξιμους όταν αλλάζει το κανάλι/λίστα.
  useEffect(() => {
    setSelected(new Set(selectable.map((r) => r.user.email)))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [recipients, channel])

  function toggleAll() {
    setLines(null)
    setSelected((prev) => {
      const next = new Set(prev)
      if (allSelected) selectable.forEach((r) => next.delete(r.user.email))
      else selectable.forEach((r) => next.add(r.user.email))
      return next
    })
  }
  function toggle(id: string) {
    setLines(null)
    setSelected((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const render = (tpl: string, name: string) => tpl.replace(/\{name\}/g, name || '').replace(/\n{3,}/g, '\n\n').trim()

  const wantEmail = channel === 'email' || channel === 'both'
  const wantSms = channel === 'sms' || channel === 'both'
  const canSend = selectedList.length > 0 && body.trim().length > 0 && (!wantEmail || subject.trim().length > 0)

  async function doSend() {
    setSending(true)
    setError(null)
    setLines(null)
    try {
      const collected: SendLine[] = []
      if (wantEmail) {
        const rs = selectedList.filter((r) => r.byEmail)
        if (rs.length) {
          const bodies: Record<string, string> = {}
          rs.forEach((r) => (bodies[r.user.email] = render(body, r.user.name)))
          const res = await sendBulkMessage({ channel: 'email', subject: subject.trim(), bodies, recipientIds: rs.map((r) => r.user.email) })
          res.results.forEach((x) => collected.push({ ...x, channel: 'email' }))
        }
      }
      if (wantSms) {
        const rs = selectedList.filter((r) => r.bySms)
        if (rs.length) {
          const bodies: Record<string, string> = {}
          rs.forEach((r) => (bodies[r.user.email] = render(body, r.user.name)))
          const res = await sendBulkMessage({ channel: 'sms', bodies, recipientIds: rs.map((r) => r.user.email) })
          res.results.forEach((x) => collected.push({ ...x, channel: 'sms' }))
        }
      }
      setLines(collected)
    } catch (e) {
      setError((e as Error).message || 'Αποτυχία αποστολής.')
    } finally {
      setSending(false)
    }
  }

  const sentCount = lines?.filter((l) => l.ok).length ?? 0
  const failCount = lines ? lines.length - sentCount : 0

  const CH: { key: Channel; label: string; icon: typeof Mail }[] = [
    { key: 'email', label: 'Email', icon: Mail },
    { key: 'sms', label: 'SMS', icon: Smartphone },
    { key: 'both', label: 'Email & SMS', icon: Layers },
  ]

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Υπενθύμιση σε όσους δεν ψήφισαν"
      wide
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={sending}>Κλείσιμο</Button>
          <Button onClick={doSend} disabled={!canSend || sending}>
            <Send size={16} /> {sending ? 'Αποστολή…' : `Αποστολή (${selectedList.length})`}
          </Button>
        </>
      }
    >
      {loading ? (
        <div className="py-6 text-center text-gray-400">Φόρτωση…</div>
      ) : (
        <div className="space-y-3">
          {error && <div className="rounded-md bg-red-50 p-2 text-sm text-red-700">{error}</div>}
          {lines && (
            <div className="rounded-md bg-gray-50 p-2 text-sm">
              <span className="inline-flex items-center gap-1 text-green-700"><CheckCircle2 size={15} /> {sentCount} εστάλησαν</span>
              {failCount > 0 && <span className="ml-3 inline-flex items-center gap-1 text-red-600"><XCircle size={15} /> {failCount} απέτυχαν</span>}
            </div>
          )}

          <div className="flex gap-1.5">
            {CH.map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                onClick={() => { setChannel(key); setLines(null) }}
                className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm ${channel === key ? 'border-blue-500 bg-blue-50 text-blue-700' : 'border-gray-300 text-gray-600 hover:bg-gray-50'}`}
              >
                <Icon size={15} /> {label}
              </button>
            ))}
          </div>

          {wantEmail && (
            <Field label="Θέμα email">
              <input value={subject} onChange={(e) => setSubject(e.target.value)}
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none" />
            </Field>
          )}
          <Field label="Μήνυμα">
            <textarea rows={7} value={body} onChange={(e) => setBody(e.target.value)}
              className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm shadow-sm focus:border-blue-500 focus:outline-none" />
            <p className="mt-1 text-xs text-gray-400">Μεταβλητή: <code>{'{name}'}</code> (όνομα παραλήπτη). Το SMS χρησιμοποιεί το ίδιο κείμενο.</p>
          </Field>

          <div className="rounded-md border border-gray-200">
            <div className="flex items-center justify-between border-b border-gray-100 bg-gray-50 px-3 py-2 text-sm">
              <span className="text-gray-600">
                Παραλήπτες που δεν ψήφισαν ({selectable.length}
                {recipients.length > selectable.length ? ` από ${recipients.length} — οι υπόλοιποι χωρίς ${channel === 'sms' ? 'κινητό' : 'email'}` : ''})
              </span>
              {selectable.length > 0 && (
                <button onClick={toggleAll} className="text-xs text-blue-600 hover:underline">
                  {allSelected ? 'Αποεπιλογή όλων' : 'Επιλογή όλων'}
                </button>
              )}
            </div>
            {selectable.length === 0 ? (
              <p className="px-3 py-4 text-center text-sm text-gray-400">
                Κανένας παραλήπτης με {channel === 'sms' ? 'κινητό' : channel === 'email' ? 'email' : 'στοιχεία επικοινωνίας'}.
              </p>
            ) : (
              <ul className="max-h-56 divide-y divide-gray-100 overflow-y-auto">
                {selectable.map((r) => (
                  <li key={r.user.email} className="flex items-center gap-2 px-3 py-1.5 text-sm">
                    <input type="checkbox" checked={selected.has(r.user.email)} onChange={() => toggle(r.user.email)} />
                    <span className="min-w-0 flex-1 truncate">
                      <span className="text-gray-800">{r.user.name || r.user.email}</span>
                      <span className="ml-1 text-xs text-gray-400">{r.user.email}</span>
                    </span>
                    {r.byEmail && <Badge color="blue">email</Badge>}
                    {r.bySms && <Badge color="green">SMS</Badge>}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </Modal>
  )
}
