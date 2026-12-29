// Firestore πρόσβαση για το MCP server (Admin SDK → παρακάμπτει τα rules· η
// πρόσβαση ελέγχεται από το OAuth μυστικό). Αντιγράφει τη λογική υπολοίπων του
// client ώστε τα νούμερα να συμφωνούν.

import * as admin from 'firebase-admin'

const db = () => admin.firestore()
export const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100

export interface BuildingDoc {
  id: string
  name?: string
  code?: string
  address?: string
  area?: string
  active?: boolean
}
export interface ApartmentDoc {
  id: string
  buildingId: string
  code?: string
  ownerName?: string
  orderNo?: number
  millesimes?: Record<string, number>
}
interface PaymentDoc { apartmentId: string; amount: number; date?: admin.firestore.Timestamp; method?: string; note?: string; importKey?: string }
interface ExpenseDoc { period: string; date?: string; category?: string; amount: number; group?: string; code?: string; note?: string; importKey?: string }
interface FundDoc { type: 'in' | 'out'; amount: number; category?: string; date?: admin.firestore.Timestamp; note?: string; transfer?: boolean; importKey?: string }
interface StatementRow { apartmentId: string; code: string; currentCharge: number; previousBalance?: number; total?: number }
interface StatementDoc { period: string; periodLabel?: string; status: string; rows: StatementRow[]; issuedAt?: admin.firestore.Timestamp; createdAt?: admin.firestore.Timestamp }

const isoOf = (ts?: admin.firestore.Timestamp): string => (ts ? ts.toDate().toISOString().slice(0, 10) : '')

// ── Reads ───────────────────────────────────────────────────────────────────
export async function listBuildings(): Promise<BuildingDoc[]> {
  const snap = await db().collection('buildings').get()
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<BuildingDoc, 'id'>) }))
}

/** Βρίσκει κτίριο από id, κωδικό ή (μερικό) όνομα. */
export async function resolveBuilding(selector: string): Promise<BuildingDoc | null> {
  const all = await listBuildings()
  const s = (selector || '').trim().toLowerCase()
  if (!s) return all.length === 1 ? all[0] : null
  return (
    all.find((b) => b.id === selector) ||
    all.find((b) => (b.code || '').toLowerCase() === s) ||
    all.find((b) => (b.name || '').toLowerCase() === s) ||
    all.find((b) => (b.name || '').toLowerCase().includes(s)) ||
    null
  )
}

export async function listApartments(buildingId: string): Promise<ApartmentDoc[]> {
  const snap = await db().collection('apartments').where('buildingId', '==', buildingId).get()
  const rows = snap.docs.map((d) => ({ id: d.id, ...(d.data() as Omit<ApartmentDoc, 'id'>) }))
  return rows.sort((a, b) => (a.orderNo ?? 0) - (b.orderNo ?? 0))
}

async function listPayments(buildingId: string): Promise<(PaymentDoc & { id: string })[]> {
  const snap = await db().collection('payments').where('buildingId', '==', buildingId).get()
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as PaymentDoc) }))
}
async function listExpenses(buildingId: string): Promise<(ExpenseDoc & { id: string })[]> {
  const snap = await db().collection('expenses').where('buildingId', '==', buildingId).get()
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as ExpenseDoc) }))
}
async function listFund(buildingId: string): Promise<(FundDoc & { id: string })[]> {
  const snap = await db().collection('fundEntries').where('buildingId', '==', buildingId).get()
  return snap.docs.map((d) => ({ id: d.id, ...(d.data() as FundDoc) }))
}
async function listStatements(buildingId: string): Promise<StatementDoc[]> {
  const snap = await db().collection('statements').where('buildingId', '==', buildingId).get()
  return snap.docs.map((d) => d.data() as StatementDoc)
}

// ── Balances ────────────────────────────────────────────────────────────────
function balancesByApartment(statements: StatementDoc[], payments: PaymentDoc[]): Record<string, number> {
  const charges: Record<string, number> = {}
  for (const st of statements) {
    if (st.status !== 'issued') continue
    for (const r of st.rows || []) charges[r.apartmentId] = round2((charges[r.apartmentId] ?? 0) + (r.currentCharge || 0))
  }
  const paid: Record<string, number> = {}
  for (const p of payments) paid[p.apartmentId] = round2((paid[p.apartmentId] ?? 0) + (p.amount || 0))
  const ids = new Set([...Object.keys(charges), ...Object.keys(paid)])
  const out: Record<string, number> = {}
  for (const id of ids) out[id] = round2((charges[id] ?? 0) - (paid[id] ?? 0))
  return out
}

function cashBalance(payments: PaymentDoc[], expenses: ExpenseDoc[], fund: FundDoc[]): number {
  const pay = payments.reduce((s, p) => s + (p.amount || 0), 0)
  const exp = expenses.reduce((s, e) => s + (e.amount || 0), 0)
  let fin = 0
  for (const f of fund) {
    if (f.transfer) continue
    fin += f.type === 'in' ? f.amount || 0 : -(f.amount || 0)
  }
  return round2(pay - exp + fin)
}

// ── Aggregated views used by tools ──────────────────────────────────────────
export async function buildingSnapshot(b: BuildingDoc) {
  const [apts, payments, expenses, fund, statements] = await Promise.all([
    listApartments(b.id),
    listPayments(b.id),
    listExpenses(b.id),
    listFund(b.id),
    listStatements(b.id),
  ])
  const balances = balancesByApartment(statements, payments)
  return { apts, payments, expenses, fund, statements, balances }
}

export { listPayments, listExpenses, listFund, listStatements, balancesByApartment, cashBalance, isoOf }

// ── Writes ───────────────────────────────────────────────────────────────────
const AUTHOR = { userEmail: 'michael@crowdpolicy.com', userName: 'MCP (Claude)' }

async function audit(buildingId: string, action: string, entity: string, entityId: string, after: Record<string, unknown>) {
  await db().collection('auditLogs').add({
    buildingId, ...AUTHOR, action, entity, entityId, after,
    timestamp: admin.firestore.FieldValue.serverTimestamp(),
  })
}

function clean<T extends Record<string, unknown>>(o: T): T {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v
  return out as T
}

export async function createPayment(buildingId: string, data: {
  apartmentId: string; amount: number; dateISO: string; method: string; note?: string
}): Promise<string> {
  const ref = await db().collection('payments').add(clean({
    buildingId,
    apartmentId: data.apartmentId,
    amount: round2(data.amount),
    date: admin.firestore.Timestamp.fromDate(new Date(data.dateISO)),
    method: data.method,
    note: data.note,
    createdBy: AUTHOR.userEmail,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  }))
  await audit(buildingId, 'create', 'payment', ref.id, { apartmentId: data.apartmentId, amount: round2(data.amount), via: 'mcp' })
  return ref.id
}

export async function createExpense(buildingId: string, data: {
  period: string; dateISO?: string; group: string; category: string; amount: number; method: string; scaleKey?: string; note?: string
}): Promise<{ id: string; code: string }> {
  const counterRef = db().doc(`counters/${buildingId}`)
  const expRef = db().collection('expenses').doc()
  let code = ''
  await db().runTransaction(async (tx) => {
    const cs = await tx.get(counterRef)
    const seq = ((cs.exists ? (cs.data()?.expenseSeq as number) : 0) || 0) + 1
    code = `Δ-${String(seq).padStart(4, '0')}`
    tx.set(counterRef, { expenseSeq: seq }, { merge: true })
    tx.set(expRef, clean({
      buildingId,
      period: data.period,
      date: data.dateISO,
      group: data.group,
      category: data.category,
      amount: round2(data.amount),
      method: data.method,
      scaleKey: data.scaleKey,
      note: data.note,
      code,
      createdBy: AUTHOR.userEmail,
      createdAt: admin.firestore.FieldValue.serverTimestamp(),
    }))
  })
  await audit(buildingId, 'create', 'expense', expRef.id, { code, category: data.category, amount: round2(data.amount), via: 'mcp' })
  return { id: expRef.id, code }
}

export async function createFundEntry(buildingId: string, data: {
  type: 'in' | 'out'; amount: number; dateISO: string; category: string; note?: string; transfer?: boolean
}): Promise<string> {
  const ref = await db().collection('fundEntries').add(clean({
    buildingId,
    type: data.type,
    amount: round2(data.amount),
    date: admin.firestore.Timestamp.fromDate(new Date(data.dateISO)),
    category: data.category,
    note: data.note,
    transfer: data.transfer || undefined,
    createdBy: AUTHOR.userEmail,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  }))
  await audit(buildingId, 'create', 'fundEntry', ref.id, { type: data.type, amount: round2(data.amount), via: 'mcp' })
  return ref.id
}
