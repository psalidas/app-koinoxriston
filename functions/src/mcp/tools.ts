// Ορισμοί & εκτέλεση MCP tools (διαχείριση κοινοχρήστων).

import {
  resolveBuilding, listBuildings, listApartments, buildingSnapshot,
  listPayments, listExpenses, listFund, listStatements,
  cashBalance, isoOf, round2,
  createPayment, createExpense, createFundEntry,
  type ApartmentDoc,
} from './data'

const eur = (n: number) => `${round2(n).toFixed(2)} €`
function todayISO(): string {
  return new Intl.DateTimeFormat('en-CA', { year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Athens' }).format(new Date())
}
const isoDate = (d?: string) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d : todayISO())
const period = (p?: string) => (p && /^\d{4}-\d{2}$/.test(p) ? p : todayISO().slice(0, 7))

export interface ToolDef {
  name: string
  description: string
  inputSchema: Record<string, unknown>
}

const buildingArg = { building: { type: 'string', description: 'Όνομα, κωδικός ή id κτιρίου. Παράλειψη αν υπάρχει μόνο ένα.' } }

export const TOOLS: ToolDef[] = [
  { name: 'list_buildings', description: 'Λίστα κτιρίων (πολυκατοικιών) με κωδικό, όνομα, περιοχή.', inputSchema: { type: 'object', properties: {} } },
  { name: 'building_overview', description: 'Σύνοψη κτιρίου: διαμερίσματα, συνολικές οφειλές, υπόλοιπο ταμείου, δαπάνες τρέχοντος μήνα, τελευταία εισαγωγή extré.', inputSchema: { type: 'object', properties: { ...buildingArg } } },
  { name: 'list_apartments', description: 'Διαμερίσματα κτιρίου με ιδιοκτήτη και τρέχον υπόλοιπο (οφειλή).', inputSchema: { type: 'object', properties: { ...buildingArg } } },
  { name: 'who_owes', description: 'Διαμερίσματα με οφειλή (υπόλοιπο > 0), φθίνουσα σειρά.', inputSchema: { type: 'object', properties: { ...buildingArg, min_amount: { type: 'number', description: 'Ελάχιστη οφειλή (προεπιλογή 0,01).' } } } },
  { name: 'apartment_ledger', description: 'Αναλυτική καρτέλα ενός διαμερίσματος (χρεώσεις & πληρωμές) και τρέχον υπόλοιπο.', inputSchema: { type: 'object', properties: { ...buildingArg, apartment: { type: 'string', description: 'Κωδικός διαμερίσματος (π.χ. Α1) ή επώνυμο ιδιοκτήτη.' } }, required: ['apartment'] } },
  { name: 'list_payments', description: 'Πρόσφατες πληρωμές (εισπράξεις) κτιρίου.', inputSchema: { type: 'object', properties: { ...buildingArg, apartment: { type: 'string', description: 'Φίλτρο διαμερίσματος (προαιρετικό).' }, limit: { type: 'number', description: 'Μέγιστος αριθμός (προεπιλογή 30).' } } } },
  { name: 'list_expenses', description: 'Δαπάνες κτιρίου, προαιρετικά για μια περίοδο (YYYY-MM).', inputSchema: { type: 'object', properties: { ...buildingArg, period: { type: 'string', description: 'Περίοδος YYYY-MM (προαιρετικό).' }, limit: { type: 'number', description: 'Μέγιστος αριθμός (προεπιλογή 30).' } } } },
  { name: 'list_fund_entries', description: 'Κινήσεις Ταμείου/Αποθεματικού κτιρίου.', inputSchema: { type: 'object', properties: { ...buildingArg, limit: { type: 'number', description: 'Μέγιστος αριθμός (προεπιλογή 30).' } } } },
  {
    name: 'record_payment',
    description: 'Καταχώρηση πληρωμής (είσπραξης) σε διαμέρισμα.',
    inputSchema: {
      type: 'object',
      properties: {
        ...buildingArg,
        apartment: { type: 'string', description: 'Κωδικός διαμερίσματος (π.χ. Α1) ή επώνυμο ιδιοκτήτη.' },
        amount: { type: 'number', description: 'Ποσό σε €.' },
        date: { type: 'string', description: 'Ημ/νία YYYY-MM-DD (προεπιλογή σήμερα).' },
        method: { type: 'string', enum: ['cash', 'bank', 'card', 'iris', 'other'], description: 'Τρόπος (προεπιλογή bank).' },
        note: { type: 'string' },
      },
      required: ['apartment', 'amount'],
    },
  },
  {
    name: 'record_expense',
    description: 'Καταχώρηση δαπάνης κτιρίου.',
    inputSchema: {
      type: 'object',
      properties: {
        ...buildingArg,
        category: { type: 'string', description: 'Κατηγορία δαπάνης (π.χ. ΔΕΗ κοινοχρήστων).' },
        amount: { type: 'number', description: 'Ποσό σε €.' },
        period: { type: 'string', description: 'Περίοδος YYYY-MM (προεπιλογή τρέχων μήνας).' },
        date: { type: 'string', description: 'Ημ/νία παραστατικού YYYY-MM-DD (προαιρετικό).' },
        group: { type: 'string', enum: ['koinoxrista', 'eidikes', 'thermansi', 'asanser', 'idioktiton', 'isoposes'], description: 'Ομάδα (προεπιλογή koinoxrista).' },
        scale_key: { type: 'string', description: 'Κλείδα χιλιοστών (προεπιλογή genika).' },
        note: { type: 'string' },
      },
      required: ['category', 'amount'],
    },
  },
  {
    name: 'record_fund_entry',
    description: 'Καταχώρηση κίνησης Ταμείου/Αποθεματικού (είσπραξη/πληρωμή ή εσωτερική μεταφορά).',
    inputSchema: {
      type: 'object',
      properties: {
        ...buildingArg,
        type: { type: 'string', enum: ['in', 'out'], description: 'in = είσπραξη, out = πληρωμή.' },
        amount: { type: 'number', description: 'Ποσό σε €.' },
        category: { type: 'string', description: 'Αιτιολογία.' },
        date: { type: 'string', description: 'Ημ/νία YYYY-MM-DD (προεπιλογή σήμερα).' },
        note: { type: 'string' },
        transfer: { type: 'boolean', description: 'true για εσωτερική μεταφορά (δεν μετρά στο υπόλοιπο).' },
      },
      required: ['type', 'amount', 'category'],
    },
  },
]

type Args = Record<string, unknown>
const str = (v: unknown) => (v == null ? '' : String(v))
const numOf = (v: unknown) => (typeof v === 'number' ? v : Number(String(v)))

async function needBuilding(a: Args) {
  const b = await resolveBuilding(str(a.building))
  if (!b) throw new Error('Δεν βρέθηκε κτίριο. Δώσε όνομα/κωδικό κτιρίου (list_buildings για τη λίστα).')
  return b
}
function findApartment(apts: ApartmentDoc[], sel: string): ApartmentDoc | null {
  const s = sel.trim().toLowerCase()
  return (
    apts.find((a) => a.id === sel) ||
    apts.find((a) => (a.code || '').toLowerCase() === s) ||
    apts.find((a) => (a.ownerName || '').toLowerCase().includes(s)) ||
    null
  )
}
const aptLabel = (a: ApartmentDoc) => `${a.code ?? a.id}${a.ownerName ? ` — ${a.ownerName}` : ''}`

export async function callTool(name: string, args: Args): Promise<string> {
  switch (name) {
    case 'list_buildings': {
      const bs = await listBuildings()
      if (!bs.length) return 'Δεν υπάρχουν κτίρια.'
      return bs.map((b) => `• ${b.name ?? '—'} (κωδ. ${b.code ?? '—'})${b.active === false ? ' [ανενεργό]' : ''} — ${b.area ?? ''}`).join('\n')
    }
    case 'building_overview': {
      const b = await needBuilding(args)
      const { apts, payments, expenses, fund, balances } = await buildingSnapshot(b)
      const owed = round2(Object.values(balances).reduce((s, v) => s + (v > 0 ? v : 0), 0))
      const cash = cashBalance(payments, expenses, fund)
      const curMonth = todayISO().slice(0, 7)
      const monthExp = round2(expenses.filter((e) => e.period === curMonth).reduce((s, e) => s + (e.amount || 0), 0))
      const extreDates = [
        ...payments.filter((p) => p.importKey || p.note?.startsWith('Extré:')).map((p) => isoOf(p.date)),
        ...expenses.filter((e) => e.importKey || e.note?.startsWith('Extré:')).map((e) => e.date ?? `${e.period}-01`),
        ...fund.filter((f) => f.importKey || f.note?.startsWith('Extré:')).map((f) => isoOf(f.date)),
      ].filter(Boolean).sort()
      const lastExtre = extreDates.length ? extreDates[extreDates.length - 1] : '—'
      return [
        `Κτίριο: ${b.name} (κωδ. ${b.code})`,
        `Διαμερίσματα: ${apts.length}`,
        `Συνολικές οφειλές: ${eur(owed)}`,
        `Υπόλοιπο ταμείου: ${eur(cash)}`,
        `Δαπάνες ${curMonth}: ${eur(monthExp)}`,
        `Τελευταία εισαγωγή extré: ${lastExtre}`,
      ].join('\n')
    }
    case 'list_apartments': {
      const b = await needBuilding(args)
      const { apts, balances } = await buildingSnapshot(b)
      return apts.map((a) => {
        const bal = balances[a.id] ?? 0
        const tag = bal > 0.005 ? `οφειλή ${eur(bal)}` : bal < -0.005 ? `πίστωση ${eur(-bal)}` : 'εξοφλημένο'
        return `• ${aptLabel(a)} — ${tag}`
      }).join('\n')
    }
    case 'who_owes': {
      const b = await needBuilding(args)
      const { apts, balances } = await buildingSnapshot(b)
      const min = Number.isFinite(numOf(args.min_amount)) && numOf(args.min_amount) > 0 ? numOf(args.min_amount) : 0.01
      const byId = new Map(apts.map((a) => [a.id, a]))
      const rows = Object.entries(balances)
        .filter(([, v]) => v >= min)
        .sort((a, b2) => b2[1] - a[1])
      if (!rows.length) return 'Κανένα διαμέρισμα με οφειλή.'
      const total = round2(rows.reduce((s, [, v]) => s + v, 0))
      return `Σύνολο οφειλών: ${eur(total)}\n` + rows.map(([id, v]) => `• ${byId.get(id) ? aptLabel(byId.get(id)!) : id}: ${eur(v)}`).join('\n')
    }
    case 'apartment_ledger': {
      const b = await needBuilding(args)
      const [apts, payments, statements] = [await listApartments(b.id), await listPayments(b.id), await listStatements(b.id)]
      const apt = findApartment(apts, str(args.apartment))
      if (!apt) return 'Δεν βρέθηκε διαμέρισμα. Δες list_apartments.'
      type Item = { t: number; label: string; charge: number; payment: number }
      const items: Item[] = []
      for (const s of statements) {
        if (s.status !== 'issued') continue
        const r = (s.rows || []).find((x) => x.apartmentId === apt.id)
        if (r) items.push({ t: s.issuedAt?.toMillis?.() ?? s.createdAt?.toMillis?.() ?? 0, label: `Κοινόχρηστα ${s.periodLabel || s.period}`, charge: r.currentCharge || 0, payment: 0 })
      }
      for (const p of payments) if (p.apartmentId === apt.id) items.push({ t: p.date?.toMillis?.() ?? 0, label: `Πληρωμή${p.method ? ` (${p.method})` : ''}`, charge: 0, payment: p.amount || 0 })
      items.sort((a, b2) => a.t - b2.t)
      let run = 0
      const lines = items.map((it) => {
        run = round2(run + it.charge - it.payment)
        const amt = it.charge ? `χρέωση ${eur(it.charge)}` : `πληρωμή ${eur(it.payment)}`
        const day = it.t ? new Date(it.t).toISOString().slice(0, 10) : '—'
        return `• ${day} ${it.label}: ${amt} → υπόλοιπο ${eur(run)}`
      })
      return `Καρτέλα ${aptLabel(apt)}\nΤρέχον υπόλοιπο: ${eur(run)}\n${lines.join('\n') || '(καμία κίνηση)'}`
    }
    case 'list_payments': {
      const b = await needBuilding(args)
      const apts = await listApartments(b.id)
      const byId = new Map(apts.map((a) => [a.id, a]))
      let pays = await listPayments(b.id)
      if (str(args.apartment)) {
        const apt = findApartment(apts, str(args.apartment))
        if (apt) pays = pays.filter((p) => p.apartmentId === apt.id)
      }
      const limit = numOf(args.limit) > 0 ? Math.min(numOf(args.limit), 200) : 30
      pays.sort((a, b2) => (b2.date?.toMillis?.() ?? 0) - (a.date?.toMillis?.() ?? 0))
      return pays.slice(0, limit).map((p) => `• ${isoOf(p.date)} ${byId.get(p.apartmentId) ? aptLabel(byId.get(p.apartmentId)!) : p.apartmentId}: ${eur(p.amount)}${p.method ? ` (${p.method})` : ''}${p.note ? ` — ${p.note}` : ''}`).join('\n') || 'Καμία πληρωμή.'
    }
    case 'list_expenses': {
      const b = await needBuilding(args)
      let exps = await listExpenses(b.id)
      if (str(args.period)) exps = exps.filter((e) => e.period === str(args.period))
      const limit = numOf(args.limit) > 0 ? Math.min(numOf(args.limit), 200) : 30
      exps.sort((a, b2) => (a.period < b2.period ? 1 : a.period > b2.period ? -1 : 0))
      const total = round2(exps.reduce((s, e) => s + (e.amount || 0), 0))
      return `Σύνολο: ${eur(total)}\n` + (exps.slice(0, limit).map((e) => `• ${e.period} ${e.code ? `[${e.code}] ` : ''}${e.category ?? '—'}: ${eur(e.amount)}`).join('\n') || 'Καμία δαπάνη.')
    }
    case 'list_fund_entries': {
      const b = await needBuilding(args)
      const fund = await listFund(b.id)
      const limit = numOf(args.limit) > 0 ? Math.min(numOf(args.limit), 200) : 30
      fund.sort((a, b2) => (b2.date?.toMillis?.() ?? 0) - (a.date?.toMillis?.() ?? 0))
      return fund.slice(0, limit).map((f) => `• ${isoOf(f.date)} ${f.type === 'in' ? '+' : '−'}${eur(f.amount)} ${f.category ?? ''}${f.transfer ? ' [μεταφορά]' : ''}`).join('\n') || 'Καμία κίνηση ταμείου.'
    }
    case 'record_payment': {
      const b = await needBuilding(args)
      const apts = await listApartments(b.id)
      const apt = findApartment(apts, str(args.apartment))
      if (!apt) return 'Δεν βρέθηκε διαμέρισμα. Δες list_apartments.'
      const amount = numOf(args.amount)
      if (!(amount > 0)) return 'Μη έγκυρο ποσό.'
      const method = ['cash', 'bank', 'card', 'iris', 'other'].includes(str(args.method)) ? str(args.method) : 'bank'
      const id = await createPayment(b.id, { apartmentId: apt.id, amount, dateISO: isoDate(str(args.date)), method, note: str(args.note) || undefined })
      return `✓ Καταχωρήθηκε πληρωμή ${eur(amount)} για ${aptLabel(apt)} (${method}, ${isoDate(str(args.date))}). id=${id}`
    }
    case 'record_expense': {
      const b = await needBuilding(args)
      const amount = numOf(args.amount)
      const category = str(args.category).trim()
      if (!category) return 'Λείπει η κατηγορία.'
      if (!(amount > 0)) return 'Μη έγκυρο ποσό.'
      const group = ['koinoxrista', 'eidikes', 'thermansi', 'asanser', 'idioktiton', 'isoposes'].includes(str(args.group)) ? str(args.group) : 'koinoxrista'
      const { id, code } = await createExpense(b.id, {
        period: period(str(args.period)),
        dateISO: str(args.date) ? isoDate(str(args.date)) : undefined,
        group, category, amount,
        method: 'millesime',
        scaleKey: str(args.scale_key) || 'genika',
        note: str(args.note) || undefined,
      })
      return `✓ Καταχωρήθηκε δαπάνη ${code}: ${category} ${eur(amount)} (περίοδος ${period(str(args.period))}). id=${id}`
    }
    case 'record_fund_entry': {
      const b = await needBuilding(args)
      const type = str(args.type) === 'out' ? 'out' : 'in'
      const amount = numOf(args.amount)
      const category = str(args.category).trim()
      if (!(amount > 0)) return 'Μη έγκυρο ποσό.'
      if (!category) return 'Λείπει η αιτιολογία.'
      const id = await createFundEntry(b.id, { type, amount, dateISO: isoDate(str(args.date)), category, note: str(args.note) || undefined, transfer: args.transfer === true })
      return `✓ Καταχωρήθηκε κίνηση ταμείου ${type === 'in' ? '+' : '−'}${eur(amount)} (${category}). id=${id}`
    }
    default:
      throw new Error(`Άγνωστο εργαλείο: ${name}`)
  }
}
