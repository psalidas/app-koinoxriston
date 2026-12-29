import type { Timestamp } from 'firebase/firestore'

// ── Users & access ──────────────────────────────────────────────────────────

export type Role = 'admin' | 'manager' | 'owner' | 'resident'

export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Διαχειριστής (πλήρης)',
  manager: 'Διαχειριστής',
  owner: 'Ιδιοκτήτης',
  resident: 'Ένοικος',
}

export interface UserDoc {
  email: string
  name: string
  role: Role
  phone?: string
  buildingIds: string[]
  apartmentIds: string[]
  active: boolean
  /** Υπερδιαχειριστής πλατφόρμας — βλέπει/διαχειρίζεται όλα τα κτίρια. */
  superadmin?: boolean
  invitedAt?: Timestamp // πότε στάλθηκε πρόσκληση εισόδου
  inviteChannel?: 'email' | 'sms'
  createdAt?: Timestamp
}

/** Μέλος ενός κτιρίου (ρόλος & διαμερίσματα ανά κτίριο).
 *  Firestore: /buildings/{buildingId}/members/{userId} (id = αναγνωριστικό χρήστη). */
export interface Member {
  id: string // = αναγνωριστικό χρήστη (email/κινητό)
  name: string
  role: Role
  apartmentIds: string[]
  active: boolean
  createdAt?: Timestamp
}

/** Ρυθμίσεις προσκλήσεων (Firestore `settings/invites`). Τα API keys ΔΕΝ
 *  ζουν εδώ — μένουν στα functions env (GitHub Secrets). */
export interface InviteSettings {
  enabled: boolean
  appUrl: string
  fromEmail: string // πρέπει να είναι verified sender στο Brevo
  fromName: string
  smsSender: string // alphanumeric ≤11 χαρ.
  ccEmail: string // CC σε κάθε εξερχόμενο email (κενό = χωρίς CC)
}

// ── Buildings, apartments, people ────────────────────────────────────────────

/** A millesime (χιλιοστά) scale defined on a building. Editable/extensible. */
export interface MillesimeScale {
  key: string // stable id, e.g. 'genika', 'asanser'
  label: string // display, e.g. 'Κοινόχρηστα / Γενικά'
}

export interface Building {
  id: string
  code: string // e.g. '000102'
  /** Μοναδικό slug για URL, π.χ. 'karamanli17' → /b/karamanli17 */
  slug?: string
  name: string
  address: string
  area: string // περιοχή
  managerName: string
  /** Αναγνωριστικά διαχειριστών που διαχειρίζονται το κτίριο. */
  managerIds?: string[]
  /** Ενεργό κτίριο (false = αρχειοθετημένο). */
  active?: boolean
  iban?: string
  /** Όνομα τράπεζας (εμφανίζεται στο μπλοκ πληρωμής). */
  bankName?: string
  /** Επωνυμία δικαιούχου λογαριασμού (εμφανίζεται στο μπλοκ πληρωμής). */
  companyName?: string
  afm?: string
  /** Editable millesime tables. Each apartment carries a value per scale. */
  scales: MillesimeScale[]
  /** Έκδοση λογαριασμών: fixed fee charged per apartment each period. */
  billingFeePerApartment: number
  /** Κλειστά %: share of heating a closed apartment still pays (0–100). */
  heatingClosedPercent: number
  /** Προθεσμία πληρωμής σε ημέρες μετά την έκδοση (προεπιλογή 30). */
  paymentDueDays?: number
  /** Πρότυπα ειδοποίησης έκδοσης κοινοχρήστων (placeholders: {name} {apts}
   *  {amount} {period} {due} {iban} {bank} {company} {building} {link}). */
  noticeEmailSubject?: string
  noticeEmailTemplate?: string
  noticeSmsTemplate?: string
  createdAt?: Timestamp
}

export interface Apartment {
  id: string
  buildingId: string
  code: string // Α1, Β1-Β, ΗΜ., ΔΩΜΑ
  orderNo: number // Α/Α (1..N)
  floor?: string
  ownerName: string
  ownerId?: string
  tenantName?: string
  tenantId?: string
  /** scaleKey -> χιλιοστά value */
  millesimes: Record<string, number>
  closed?: boolean
  /** Σταθερός κωδικός αιτιολογίας πληρωμής (για αναγνώριση στο extré τράπεζας).
   *  Αν κενό, παράγεται αυτόματα από κωδικό κτιρίου + Α/Α. */
  paymentCode?: string
  createdAt?: Timestamp
}

export interface Person {
  id: string
  buildingId: string
  name: string
  kind: 'owner' | 'tenant'
  email?: string
  phone?: string
  apartmentIds: string[]
  notes?: string
  createdAt?: Timestamp
}

// ── Expenses & allocation ─────────────────────────────────────────────────────

export type AllocationMethod = 'millesime' | 'equal' | 'fixedPerApartment' | 'heating'

export const ALLOCATION_LABELS: Record<AllocationMethod, string> = {
  millesime: 'Κατά χιλιοστά',
  equal: 'Ισόποσα (σε ίσα μέρη)',
  fixedPerApartment: 'Πάγιο ανά διαμέρισμα',
  heating: 'Θέρμανση (σταθερό + ώρες)',
}

/** Visual column group on the statement form. */
export type ExpenseGroup =
  | 'koinoxrista'
  | 'eidikes'
  | 'thermansi'
  | 'asanser'
  | 'idioktiton'
  | 'isoposes'

export const GROUP_LABELS: Record<ExpenseGroup, string> = {
  koinoxrista: 'Κοινόχρηστα',
  eidikes: 'Ειδικές δαπάνες',
  thermansi: 'Θέρμανση',
  asanser: 'Ασανσέρ',
  idioktiton: 'Ιδιοκτητών',
  isoposes: 'Δαπάνες σε ίσα μέρη',
}

/** Which millesime scale a group's χιλιοστά column reflects on the statement. */
export const GROUP_SCALE_KEY: Record<ExpenseGroup, string | null> = {
  koinoxrista: 'genika',
  eidikes: 'eidikes',
  thermansi: 'thermansi',
  asanser: 'asanser',
  idioktiton: 'idioktiton',
  isoposes: null,
}

export const GROUP_ORDER: ExpenseGroup[] = [
  'koinoxrista',
  'eidikes',
  'thermansi',
  'asanser',
  'idioktiton',
  'isoposes',
]

/** Πώς χρεώνεται η δαπάνη: στην τακτική έκδοση περιόδου ή σε έκτακτη κατανομή. */
export type ExpenseChargeType = 'period' | 'special'

export interface Expense {
  id: string
  buildingId: string
  code?: string // αύξων κωδικός, π.χ. «Δ-0001»
  period: string // 'YYYY-MM'
  date?: string // 'YYYY-MM-DD' ημ/νία παραστατικού (προαιρετικό)
  chargeType?: ExpenseChargeType // default 'period'
  group: ExpenseGroup
  category: string // e.g. 'ΔΕΗ κοινοχρήστων'
  amount: number
  method: AllocationMethod
  scaleKey?: string // when method === 'millesime'
  /**
   * Διαμερίσματα που συμμετέχουν στη δαπάνη. Αν λείπει/κενό/null → συμμετέχουν
   * ΟΛΑ (προεπιλογή). Αλλιώς η δαπάνη επιμερίζεται μόνο σε αυτά (με
   * αναπροσαρμογή των χιλιοστών/βαρών μεταξύ τους).
   */
  participantApartmentIds?: string[] | null
  receiptUrl?: string
  receiptName?: string
  receiptPath?: string
  note?: string
  /** Σταθερό κλειδί κίνησης extré — για αποφυγή διπλοεισαγωγής. */
  importKey?: string
  createdAt?: Timestamp
  createdBy?: string
}

// ── Payments, fund ─────────────────────────────────────────────────────────────

export type PaymentMethod = 'cash' | 'bank' | 'card' | 'iris' | 'other'

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  cash: 'Μετρητά',
  bank: 'Τραπεζική κατάθεση',
  card: 'Κάρτα',
  iris: 'IRIS',
  other: 'Άλλο',
}

export interface Payment {
  id: string
  buildingId: string
  apartmentId: string
  period?: string
  amount: number
  date: Timestamp
  method: PaymentMethod
  note?: string
  /** Σταθερό κλειδί κίνησης extré (ημ/νία|ποσό|περιγραφή) — για αποφυγή διπλοεισαγωγής. */
  importKey?: string
  /** Συνημμένο αρχείο πληρωμής (απόδειξη/εντολή). */
  receiptUrl?: string
  receiptName?: string
  receiptPath?: string
  createdAt?: Timestamp
  createdBy?: string
}

export interface FundEntry {
  id: string
  buildingId: string
  date: Timestamp
  type: 'in' | 'out'
  amount: number
  category: string
  note?: string
  /**
   * Εσωτερική μεταφορά (π.χ. κατάθεση μετρητών ταμείου στην τράπεζα). Εμφανίζεται
   * στο καθολικό αλλά ΔΕΝ μετρά στο υπόλοιπο, για να μη διπλομετρηθεί — τα
   * μετρητά των ενοίκων καταχωρούνται ήδη ως πληρωμές.
   */
  transfer?: boolean
  /** Σταθερό κλειδί κίνησης extré — για αποφυγή διπλοεισαγωγής. */
  importKey?: string
  createdAt?: Timestamp
  createdBy?: string
}

// ── Statements (έκδοση κοινοχρήστων) ──────────────────────────────────────────

export interface StatementRow {
  apartmentId: string
  code: string
  ownerName: string
  /** snapshot of the apartment's millesimes at issue time (scaleKey -> value) */
  millesimes: Record<string, number>
  /** group -> amount for this apartment */
  amounts: Record<string, number>
  billingFee: number
  previousBalance: number
  currentCharge: number // sum(amounts) + billingFee
  total: number // previousBalance + currentCharge
}

export interface StatementTotals {
  byGroup: Record<string, number>
  billingFees: number
  grandTotal: number
}

export interface StatementExpenseLine {
  group: ExpenseGroup
  category: string
  amount: number
}

export interface Statement {
  id: string
  buildingId: string
  buildingCode: string
  buildingName: string
  buildingAddress: string
  managerName: string
  period: string // 'YYYY-MM' (anchor: για εύρος = το «έως»)
  periodLabel: string // free text, e.g. '1/6 έως 31/12/2025'
  kind?: 'period' | 'special' // 'special' = έκτακτη κατανομή
  periodFrom?: string // 'YYYY-MM' (για εύρος περιόδου)
  periodTo?: string // 'YYYY-MM'
  periodFromDate?: string // 'YYYY-MM-DD' (όταν η περίοδος ορίζεται με ημερομηνίες)
  periodToDate?: string // 'YYYY-MM-DD'
  status: 'draft' | 'issued'
  issuedAt?: Timestamp
  issuedBy?: string
  scales: MillesimeScale[]
  rows: StatementRow[]
  totals: StatementTotals
  expenseLines: StatementExpenseLine[]
  createdAt?: Timestamp
}

// ── Announcements ────────────────────────────────────────────────────────────

export interface AnnouncementAttachment {
  url: string
  name: string
  path: string
  contentType?: string
}

export interface Announcement {
  id: string
  buildingId: string
  title: string
  body: string
  pinned?: boolean
  attachments?: AnnouncementAttachment[]
  authorName: string
  createdBy?: string
  createdAt?: Timestamp
}

/** Σχόλιο/πρόσθετο σημείο κάτω από μια ανακοίνωση (από διαχειριστή ή μέλος). */
export interface AnnouncementComment {
  id: string
  buildingId: string
  announcementId: string
  body: string
  attachments?: AnnouncementAttachment[]
  authorName: string
  createdBy?: string
  createdAt?: Timestamp
}

// ── Tickets (βλάβες / αιτήματα) ────────────────────────────────────────────────

export type TicketStatus = 'open' | 'in_progress' | 'done'

export const TICKET_STATUS_LABELS: Record<TicketStatus, string> = {
  open: 'Ανοιχτό',
  in_progress: 'Σε εξέλιξη',
  done: 'Ολοκληρωμένο',
}

export const TICKET_CATEGORIES = [
  'Ανελκυστήρας',
  'Ηλεκτρολογικά',
  'Υδραυλικά',
  'Καθαριότητα',
  'Θέρμανση',
  'Κοινόχρηστοι χώροι',
  'Άλλο',
] as const

export interface Ticket {
  id: string
  buildingId: string
  apartmentId?: string
  apartmentCode?: string
  title: string
  description: string
  category: string
  status: TicketStatus
  photoUrl?: string
  photoPath?: string
  createdBy?: string
  createdByName?: string
  createdAt?: Timestamp
  updatedAt?: Timestamp
}

// ── Contracts (συμβόλαια / συντηρήσεις) ─────────────────────────────────────────

export interface Contract {
  id: string
  buildingId: string
  title: string
  vendor?: string
  category: string
  startDate?: Timestamp
  endDate?: Timestamp
  amount?: number
  reminderDays?: number
  note?: string
  createdAt?: Timestamp
}

// ── Discussion (συζήτηση) ──────────────────────────────────────────────────────

export interface Topic {
  id: string
  buildingId: string
  title: string
  body: string
  authorName: string
  createdBy?: string
  pinned?: boolean
  closed?: boolean
  commentCount?: number
  createdAt?: Timestamp
}

export interface Comment {
  id: string
  buildingId: string
  topicId: string
  body: string
  authorName: string
  createdBy?: string
  createdAt?: Timestamp
}

/** Ανάρτηση προσφοράς για εργασία (attached to a topic). */
export interface Offer {
  id: string
  buildingId: string
  topicId: string
  vendor: string
  amount?: number
  description?: string
  fileUrl?: string
  filePath?: string
  fileName?: string
  authorName: string
  createdBy?: string
  createdAt?: Timestamp
}

// ── Electronic voting (ψηφοφορίες) ─────────────────────────────────────────────

export type PollEligibility = 'owners' | 'residents'
export type PollWeightMode = 'millesime' | 'perApartment' | 'perUser'

export const POLL_WEIGHT_LABELS: Record<PollWeightMode, string> = {
  millesime: 'Κατά χιλιοστά',
  perApartment: 'Μία ψήφος ανά διαμέρισμα',
  perUser: 'Μία ψήφος ανά χρήστη',
}

export interface PollResults {
  /** option index -> total weight */
  byOption: Record<string, number>
  votedWeight: number
  votersCount: number
}

export interface Poll {
  id: string
  buildingId: string
  question: string
  description?: string
  options: string[]
  eligibility: PollEligibility
  weightMode: PollWeightMode
  scaleKey?: string // when weightMode === 'millesime'
  deadline?: Timestamp
  status: 'draft' | 'open' | 'closed'
  /** total eligible weight (denominator for quorum/percentages) */
  totalWeight: number
  assemblyId?: string
  attachments?: AnnouncementAttachment[]
  results?: PollResults
  createdBy?: string
  createdAt?: Timestamp
}

export interface VoteMeta {
  ip?: string
  userAgent?: string
  platform?: string
  language?: string
  timezone?: string
  screen?: string
}

export interface Vote {
  id: string // `${pollId}__${voterId}`
  buildingId: string
  pollId: string
  voterId: string
  voterName: string
  option: number
  weight: number
  apartmentIds: string[]
  meta?: VoteMeta
  createdAt?: Timestamp
}

// ── Assemblies (γενικές συνελεύσεις) ────────────────────────────────────────────

/** Σε ποια ενότητα ανήκει ένα συνημμένο (πρόσκληση/πρακτικά/αποφάσεις/γενικά). */
export type AssemblySection = 'invitation' | 'minutes' | 'decisions' | 'general'

export interface AssemblyAttachment {
  url: string
  name: string
  path: string
  section?: AssemblySection // κενό = γενικά (παλαιά έγγραφα)
}

export interface Assembly {
  id: string
  buildingId: string
  title: string
  location?: string // μέρος διεξαγωγής
  scheduledAt?: Timestamp
  status: 'planned' | 'held'
  invitation?: string // πρόσκληση / ημερήσια διάταξη
  minutes?: string // πρακτικά
  decisions?: string // αποφάσεις
  presentWeight?: number // παρόν βάρος χιλιοστών (για απαρτία) — υπολογίζεται από τα παρόντα διαμερίσματα
  presentApartmentIds?: string[] // διαμερίσματα που ήταν παρόντα (τικ)
  totalWeight?: number
  attachments?: AssemblyAttachment[]
  createdBy?: string
  createdAt?: Timestamp
}

// ── Contact profiles & directory (κατάλογος ιδιοκτητών/ενοίκων) ──────────────────

export interface ContactVisibility {
  name?: boolean
  phone?: boolean
  mobile?: boolean
  email?: boolean
  note?: boolean
}

/** Ιδιωτικό προφίλ επικοινωνίας — ο χρήστης το επεξεργάζεται μόνος του
 *  (`profiles/{identifier}`). Ορατό μόνο στον ίδιο και στους διαχειριστές. */
export interface ContactProfile {
  identifier: string // = id του /users doc (email ή κινητό)
  displayName?: string
  phone?: string // σταθερό
  mobile?: string // κινητό
  email?: string // email επικοινωνίας
  note?: string
  visibility: ContactVisibility
  updatedAt?: Timestamp
}

/** Εγγραφή καταλόγου (`directory/{identifier}`) — περιέχει ΜΟΝΟ όσα πεδία
 *  επέλεξε ο χρήστης να είναι ορατά. Ορατό σε όλους τους γνωστούς χρήστες. */
export interface DirectoryEntry {
  identifier: string
  role: Role
  apartmentCodes: string[]
  name?: string
  phone?: string
  mobile?: string
  email?: string
  note?: string
  updatedAt?: Timestamp
}

// ── Works / εργασίες πολυκατοικίας ───────────────────────────────────────────────

export type WorkStatus = 'todo' | 'in_progress' | 'done'

export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  todo: 'Προς υλοποίηση',
  in_progress: 'Σε υλοποίηση',
  done: 'Ολοκληρωμένες',
}

export const WORK_STATUS_ORDER: WorkStatus[] = ['todo', 'in_progress', 'done']

export const WORK_CATEGORIES = [
  'Συντήρηση',
  'Επισκευή',
  'Ανακαίνιση',
  'Καθαριότητα',
  'Ασφάλεια',
  'Άλλο',
]

export interface WorkTask {
  id: string
  buildingId: string
  title: string
  description?: string
  status: WorkStatus
  category?: string
  vendor?: string // ανάδοχος / συνεργείο
  cost?: number
  startDate?: Timestamp
  endDate?: Timestamp
  attachments?: { url: string; name: string; path: string }[] // προσφορές / αρχεία
  /** Σύνδεση με υπάρχουσα δαπάνη/τιμολόγιο. */
  expenseId?: string
  createdBy?: string
  createdByName?: string
  createdAt?: Timestamp
  updatedAt?: Timestamp
}

// ── Documents (έγγραφα πολυκατοικίας, με φακέλους) ───────────────────────────────

export interface DocEntry {
  id: string
  buildingId: string
  kind: 'folder' | 'file'
  name: string
  parentId: string | null // null = ρίζα
  // μόνο για kind === 'file'
  url?: string
  path?: string // storage path
  size?: number
  contentType?: string
  createdBy?: string
  createdAt?: Timestamp
}

// ── Τηλέφωνα / Χρήσιμες επαφές ───────────────────────────────────────────────

/** Κατηγορίες τηλεφωνικού καταλόγου της πολυκατοικίας. */
export const CONTACT_CATEGORIES = [
  'Συνεργείο / Τεχνικός',
  'Ασανσέρ',
  'Θέρμανση / Καυστήρας',
  'Υδραυλικός',
  'Ηλεκτρολόγος',
  'Καθαριότητα',
  'Απεντόμωση',
  'Κεραία / Δορυφορικά',
  'Πυρασφάλεια',
  'Έκτακτη ανάγκη',
  'Δήμος / Υπηρεσίες',
  'Προμηθευτής',
  'Άλλο',
] as const

export type ContactCategory = (typeof CONTACT_CATEGORIES)[number]

export interface ContactEntry {
  id: string
  buildingId: string
  name: string
  category: string
  phone: string
  phone2?: string
  email?: string
  link?: string // ιστότοπος / σύνδεσμος
  note?: string
  createdBy?: string
  createdAt?: Timestamp
  updatedAt?: Timestamp
}

// ── Audit log ──────────────────────────────────────────────────────────────────

export interface AuditLogEntry {
  id: string
  buildingId?: string
  timestamp: Timestamp
  userEmail: string
  userName: string
  action: string
  entity: string
  entityId: string
  before?: Record<string, unknown>
  after?: Record<string, unknown>
  context?: Record<string, unknown>
}
