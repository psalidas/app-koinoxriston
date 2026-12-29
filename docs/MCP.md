# MCP server — διαχείριση κοινοχρήστων από το Claude

Remote **MCP server** (custom connector για το claude.ai) που επιτρέπει
ανάγνωση **και** εγγραφή στα δεδομένα των κοινοχρήστων απευθείας μέσα από μια
συνομιλία με το Claude.

- Υλοποίηση: Firebase HTTP Function `mcp` (`functions/src/mcp/*`), πίσω από
  hosting rewrites.
- Μεταφορά: **Streamable HTTP** (JSON-RPC σε ένα endpoint).
- Αυθεντικοποίηση: **OAuth 2.1** (Dynamic Client Registration + PKCE). Το
  «login» είναι ένα **κοινό μυστικό** που ξέρει μόνο ο διαχειριστής (env
  `MCP_SECRET`). Τα access tokens είναι υπογεγραμμένα JWT (HS256), 1 ώρα ζωή,
  με refresh token 30 ημερών.

## Σταθερά URL (μετά το deploy)

- MCP endpoint: `https://app-koinoxriston.web.app/mcp`
- Discovery: `https://app-koinoxriston.web.app/.well-known/oauth-protected-resource`

## Ρύθμιση (μία φορά)

1. **Φτιάξε ένα μυστικό** (π.χ. τυχαίο 32+ χαρακτήρες):
   ```bash
   openssl rand -hex 24
   ```
2. **Πρόσθεσέ το στα GitHub Secrets** του repo ως `MCP_SECRET`
   (Settings → Secrets and variables → Actions → New repository secret).
   Το CI το γράφει στο `functions/.env` κατά το deploy.
3. **Deploy**: push στο `main` (ή τρέξε το workflow «Deploy»). Ανεβαίνει το
   function `mcp` και τα hosting rewrites.

## Προσθήκη connector στο claude.ai

1. claude.ai → Settings → **Connectors** → **Add custom connector**.
2. URL: `https://app-koinoxriston.web.app/mcp`
3. Το Claude ανοίγει σελίδα σύνδεσης — βάλε το **μυστικό** (`MCP_SECRET`).
4. Μετά την έγκριση, τα εργαλεία είναι διαθέσιμα στη συνομιλία.

> Για δοκιμή σε Claude Desktop/Code μπορείς να χρησιμοποιήσεις `mcp-remote`
> με το ίδιο URL.

## Διαθέσιμα εργαλεία

**Ανάγνωση**
- `list_buildings` — λίστα κτιρίων.
- `building_overview` — σύνοψη (οφειλές, ταμείο, δαπάνες μήνα, τελευταίο extré).
- `list_apartments` — διαμερίσματα + τρέχον υπόλοιπο.
- `who_owes` — ποιοι χρωστούν (υπόλοιπο > 0).
- `apartment_ledger` — αναλυτική καρτέλα διαμερίσματος.
- `list_payments` / `list_expenses` / `list_fund_entries` — πρόσφατες κινήσεις.

**Εγγραφή**
- `record_payment` — καταχώρηση πληρωμής σε διαμέρισμα.
- `record_expense` — καταχώρηση δαπάνης (με αύξοντα κωδικό Δ-ΝΝΝΝ).
- `record_fund_entry` — κίνηση Ταμείου (in/out ή μεταφορά).

Όλες οι εγγραφές καταγράφονται στο `auditLogs` με συντάκτη «MCP (Claude)».

## Ασφάλεια

- Το function τρέχει με Admin SDK (παρακάμπτει τα Firestore rules)· η πρόσβαση
  ελέγχεται **αποκλειστικά** από το `MCP_SECRET`. Κράτησέ το μυστικό.
- Αν διαρρεύσει: άλλαξε το `MCP_SECRET` (νέο GitHub Secret + redeploy) — όλα τα
  υπάρχοντα tokens παύουν να ισχύουν (αλλάζει το κλειδί υπογραφής).
- Τα OAuth state (clients/codes/refresh tokens) αποθηκεύονται σε collections
  `_mcp_oauth_*` (μόνο Admin SDK· default-deny για τον client).
