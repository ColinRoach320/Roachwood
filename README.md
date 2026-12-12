# Roachwood

Marketing site, admin portal, and client portal for **Roachwood** — custom cabinetry & home improvements in Scottsdale, AZ.

Built with **Next.js 15 (App Router)**, **TypeScript**, **Tailwind CSS**, and **Supabase** (Auth, Postgres + RLS, Storage).

---

## Stack

| Layer    | Choice                                          |
| -------- | ----------------------------------------------- |
| Web      | Next.js 15 App Router, React 19, TypeScript     |
| Styling  | Tailwind CSS, custom charcoal/gold theme        |
| Auth     | Supabase Auth (email/password)                  |
| Database | Supabase Postgres with Row-Level Security       |
| Files    | Supabase Storage (planned: `documents` bucket)  |
| Icons    | `lucide-react`                                  |
| Fonts    | Inter (sans) + Playfair Display (display serif) |

## Routes

```
/                    Marketing — home
/services            Marketing — services
/contact             Marketing — contact form
/login               Sign-in (clients + staff)
/admin               Staff dashboard (role: admin)
  /admin/jobs        Job pipeline
  /admin/clients     Client directory
/portal              Client home
  /portal/jobs/[id]  Project detail + approvals
```

Route groups:

- `app/(marketing)/` — public site (header + footer chrome)
- `app/admin/` — staff portal, gated by `profile.role === 'admin'`
- `app/portal/` — client portal, gated by authenticated user

## Brand

Dark charcoal (`#131315` → `#0b0b0c`) with gold accent (`#c9a961`). Defined in [tailwind.config.ts](./tailwind.config.ts) and [app/globals.css](./app/globals.css). Reusable utility classes: `.rw-card`, `.rw-input`, `.rw-eyebrow`, `.rw-display`, `.rw-link`, `.rw-hairline`.

---

## Getting started

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

Copy [.env.local.example](./.env.local.example) to `.env.local` and fill in the values. Never commit `.env.local`. The same template is at [.env.example](./.env.example).

> ⚠️ The `SUPABASE_SERVICE_ROLE_KEY` bypasses RLS. Never commit it; never expose it to the browser.

### 3. Apply the database migration

Apply every file in [supabase/migrations](./supabase/migrations) in order (SQL editor or `supabase db push`). `0001_init.sql` creates the core tables. Later files add estimates, invoices, expenses, and the operations columns in `0018_ops_foundation.sql`.

### 4. Promote yourself to admin

After signing up at `/login`, run in SQL editor:

```sql
update public.profiles set role = 'admin' where email = 'you@example.com';
```

### 5. Run the dev server

```bash
npm run dev
```

Open <http://localhost:3000>.

---

## Data model

```
auth.users ──┐
             ▼
         profiles (role: admin | client)
             ▲
             │ profile_id
         clients ─────► jobs ─────► job_updates
                            │
                            ├─────► approvals
                            └─────► documents
```

## RLS policy summary

| Table         | Admin             | Client                                            |
| ------------- | ----------------- | ------------------------------------------------- |
| `profiles`    | full access       | read own row                                      |
| `clients`     | full access       | read own row (where `profile_id = auth.uid()`)    |
| `jobs`        | full access       | read jobs of their client                         |
| `job_updates` | full access       | read where `visible_to_client = true`             |
| `approvals`   | full access       | read theirs; update their own pending approvals   |
| `documents`   | full access       | read where `visible_to_client = true`             |

The `is_admin()` SQL function (security definer) is used in policies.

---

## Project layout

```
app/
  (marketing)/         public site
  admin/               staff portal
  portal/              client portal
  login/               shared auth
components/
  brand/               Logo
  marketing/           Header, Footer
  portal-shell/        Sidebar, Topbar (shared by admin + portal)
  ui/                  Button, Card, Input, Label, Badge
lib/
  supabase/            browser, server, middleware clients
  types.ts             DB types
  utils.ts             cn(), formatCurrency(), formatDate()
supabase/
  migrations/0001_init.sql
middleware.ts          Supabase session refresh + role-gating
```

## Scripts

```bash
npm run dev          # next dev
npm run build        # next build
npm run start        # next start
npm run lint         # next lint
npm run typecheck    # tsc --noEmit
npm test             # money, concurrency, and invoice-status tests
```

## Contact form

The homepage “Start a Project” form `POST`s to [`/api/contact`](./app/api/contact/route.ts).

The handler saves a row in `inquiries` (visible at `/admin/inquiries`) and emails `info@roachwood.co`. Spam protection is a hidden honeypot plus a 5-per-hour rate limit. Cloudflare Turnstile is enforced only when both Turnstile env vars are set.

| Variable | Required | Purpose |
| -------- | -------- | ------- |
| `SUPABASE_SERVICE_ROLE_KEY` | to store inquiries | Inserts the inquiry and the rate-limit row |
| `RESEND_API_KEY` | to email | Resend API key |
| `RESEND_FROM_EMAIL` | to email | Verified From address on `roachwood.co` |
| `CONTACT_TO_EMAIL` | optional | Inquiry inbox (else `site_settings.email`, else From) |
| `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | optional | Turnstile widget. Set with the secret or not at all |
| `TURNSTILE_SECRET_KEY` | optional | Turnstile siteverify secret |

If Resend is not configured but the inquiry was saved, the visitor sees a saved confirmation instead of an error. If neither save nor email works, the page points them at the public email address.

## Business operations

Auth is Supabase Auth (email and password, cookie session refreshed in `middleware.ts`). The database is Supabase Postgres with Row-Level Security. Migrations live in `supabase/migrations` and are applied in the Supabase SQL editor or with `supabase db push`. No second database is required, and nothing in this app depends on a paid Supabase, Neon, or Vercel Postgres plan.

Roles:

| Role | Who | Access |
| ---- | --- | ------ |
| `owner` | Colin and his partner | Workshop, team invites, invoices, expenses |
| `super_admin`, `admin` | Existing operator accounts | Same workshop access as owner |
| `staff` | Field help | Can open `/admin`; database policies still deny writes |
| `client` | Customers | Their own jobs, invoices, and documents |

Invite the partner from `/admin/team` as **Owner**. Password reset is `/login/forgot`. Add `https://roachwood.co/auth/callback` to the Supabase Auth redirect allow list, and set `NEXT_PUBLIC_APP_URL` to the public origin.

`site_settings.sales_tax_rate` is an Arizona TPT **percent** (8.05 means 8.05%). It defaults to 0. Set it under Site Content → settings. Do not guess the city rate in code.

Money in the operations API is integer cents. Existing invoice, estimate, and expense columns stay numeric dollars so the current workshop screens keep working; conversion happens at the API boundary.

Apply `0018_ops_foundation.sql`, then `0019_expenses.sql`, then `0020_project_lines.sql`. Projects are the existing jobs. Line-item totals use `site_settings.sales_tax_rate` and are recomputed on read.

- `GET/POST /api/v1/clients`, `GET/PATCH /api/v1/clients/{id}`
- `POST /api/v1/clients/{id}/portal-invite` — returns 503 and sends nothing when Resend is not configured
- `POST /api/v1/inquiries/{id}/convert` — one client and one lead project; a second call returns the same pair
- `GET/POST /api/v1/projects`
- `GET /api/v1/projects/{id}` — totals, line items, expenses, invoices
- `POST /api/v1/projects/{id}/line-items` and `PATCH` for a batch of add, update, and remove
- `PATCH/DELETE /api/v1/projects/{id}/line-items/{lineId}`
- `GET /api/v1/projects/{id}/history`

A stale version on a client, project batch, or line returns 409. Line-item creates require `Idempotency-Key`.

Invoices are created from project lines and frozen at creation. Deposit and progress need a percent from 1 to 100. Final bills what has not already been invoiced. Send and remind use Resend and return 503 without sending when it is not configured. Clients open `/i/{token}`.

- `POST /api/v1/invoices` with `Idempotency-Key`
- `GET/PATCH /api/v1/invoices/{id}` — PATCH only while draft
- `POST /api/v1/invoices/{id}/send`, `/remind`, `/void`
- `GET /api/v1/invoices/{id}/pdf`
- `GET /api/v1/public/invoices/{token}`

Apply `0021_invoices.sql` after the project line migration. Apply `0022_payments.sql` before recording check, cash, Zelle, or Venmo payments. Card and ACH stay on the Stripe webhook, which accepts test-mode events only (`sk_test_` plus `STRIPE_WEBHOOK_SECRET` from `stripe listen`). Live events and `sk_live` keys are ignored. A repeated payment intent is recorded once. Invoices without draws recompute status from the ledger, including a partial payment. Invoices with draws still settle on the draw.

Expense API (owners and admins, integer cents):

- `GET/POST /api/v1/expenses` with filters `from`, `to`, `category`, `vendor`, `projectId`
- `GET/PATCH/DELETE /api/v1/expenses/{id}` — delete is soft and needs `?version=`
- `POST /api/v1/expenses/{id}/receipt?version=`
- `GET /api/v1/expenses/summary`
- `GET /api/v1/expense-categories`
- `POST /api/v1/expenses/import` — JSON `{ csv, mapping, cutoffDate, dryRun }`
- `GET /api/v1/exports/expenses.csv`

Money-creating POSTs require an `Idempotency-Key` header. The workshop form at `/admin/expenses` writes the same table. Import UI: `/admin/expenses/import`.

### Notion expense categories

The Notion Expenses database is the source of truth. New expenses and the category buttons use these eight labels. The slug is what is stored. Import matches the Notion label, ignoring case.

| Stored slug | Notion label |
| --- | --- |
| `materials` | Materials |
| `tools` | Tools |
| `fuel` | Fuel |
| `subcontractor` | Subcontractor |
| `uniform_apparel` | Uniform/Apparel |
| `ppe` | PPE |
| `office_overhead` | Office Expense/Overhead |
| `shop_expense` | Shop Expense |

Labels that import as a current category:

| CSV label | Stored as |
| --- | --- |
| Hardware | Materials |
| Finish, Finishes | Materials |
| Consumable, Consumables | Materials |
| Software, Software subscription, Software subscriptions | Office Expense/Overhead |
| Fuel/Mileage, fuel_mileage | Fuel |

Needs review (saved, not dropped, no category assigned):

- **Equipment** was split into Uniform/Apparel and PPE. The import does not guess which one.
- **Insurance License** was removed.
- **Other** is not a category. There is no catch-all.
- A blank category.
- Any other label, including **Labor**. Older website rows stored as `labor`, `equipment`, or `other` are cleared to needs review by `0019_expenses.sql`, with the old value kept on `source_category`.

Rows after the cutoff date are skipped so expenses entered in the app are not imported twice. Suggested cutoff: 2026-12-31.

## TODO (not yet implemented)

- Generated DB types (`supabase gen types typescript`)
- Per-page read-only enforcement for the `staff` role (RLS already blocks writes)
