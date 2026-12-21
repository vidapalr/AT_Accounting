# Running the app for another company

One copy of the app can serve several companies. Each company is a row in `acct_legal_businesses`; every record carries `legal_business_id`.

## How the app knows the company

1. **Web address.** `acct_business_hosts` links an address to a company (`accounting.acme.in` -> company 7, `shop.acme.in` -> company 7). Sign-in, the session, the shop and the chatbot use it (`src/lib/tenant.ts`).
2. **WhatsApp number.** The setting `wa_phone_number_id` links a WhatsApp business number to a company, for the webhook.
3. **Default.** Anything else uses `DEFAULT_BUSINESS_ID`, or the first company. A single-company installation needs nothing.

Scheduled jobs (automatic posting, WhatsApp reports) run for every company in turn.

## Adding a company (today, by hand; a sign-up wizard is on the roadmap)

1. Run `scripts/setup-business.mjs` for the new company, then `scripts/create-owner.mjs` for its owner.
2. Add its addresses: `INSERT INTO acct_business_hosts (host, legal_business_id, purpose) VALUES ('accounting.acme.in', 7, 'APP'), ('shop.acme.in', 7, 'SHOP');`
3. Point the domains at the hosting and add them to `APP_HOSTS` / `SHOP_HOSTS` (same order, one pair per company).
4. The owner signs in and fills **Set-up > Brand and modules** (name, phone, logo, website words, parts of the app in use) and, if their accountant uses other account codes, **Accounting > Account mapping**.
5. Staff letters: **Staff > Letter templates**.

## Still shared by all companies on one installation (roadmap)

- WhatsApp, Instagram, Facebook and email keys are server settings (one set). Per-company keys should move to the database, encrypted like bank numbers (`bank-crypto.ts`).
- The SQL backup (Backup page) holds only the signed-in owner's company (review D25, SAAS-01, 20 Dec 2026): rows filtered by company, child tables through their parent, temporary sign-in rows left out; restore it into an empty database. Since 21 Dec 2026 (review D25-F01) it holds no sign-in secrets at all: password hashes are replaced by a value no password matches, authenticator secrets and recovery codes are left out, tax-portal passwords are emptied. Since release 2026-12-21-b (review D26-01) every table's structure is in the file (tables of no one company, sign-in sessions, authenticator and recovery codes come empty), and the company's WhatsApp history comes with its messages; a real restore into an empty database is tested on every GitHub check (tests/backup-restore). After a restore: `node scripts/reset-password.mjs <owner email>`, then Users > Reset password for the others; everyone sets up the authenticator again. The whole-server copy is the hosting provider's job. Uploaded files are kept in one shared folder, so the in-app files backup is refused while the server holds more than one company (the operator copies them from the File Manager).
- Country code 91, Indian time and rupees are assumed throughout.
- Product attributes are size, colour and fabric; other trades need custom attribute sets.
- There is no starter chart of accounts for a brand-new company yet; it must be loaded before posting.
- Incoming WhatsApp messages (review D25-F02, 21 Dec 2026): each is kept with its company; one whose company cannot be told is held with no company and shown to no company. Held because the company could not be looked up at that moment, WhatsApp is asked to deliver it again and it is handled once the company is known (from the number it came to); held because the number is linked to no company, only the server operator can assign it (`node scripts/assign-held-message.mjs list`, then `<message id> <company id>`). The screen "Incoming WhatsApp messages" lists only the signed-in owner's company's messages.
