# PDFGO

A full-stack Node.js, TypeScript, Express, and React + Tailwind v4 document and image processing workspace with 42 tools.

## Requirements

- Node.js 22+
- Optional system binaries for advanced conversions:
  - `gs` (Ghostscript) — PDF compression, PDF to JPG/PNG/WEBP/PPTX, PDF/A-2B
  - `tesseract` (`ara` & `eng` packs) — Searchable OCR PDFs
  - `libreoffice` — Word, Excel, PowerPoint, and ODT to PDF
  - `convert` (ImageMagick) — extra fallback for HEIC/BMP variants

## Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:3000`. REST API docs: `http://localhost:3000/docs`.

## Production build & start

```bash
npm run build
npm start
```

## Docker deployment

```bash
docker build -t pdfgo-web .
docker run -p 10000:10000 pdfgo-web
```

## Accounts, membership & payments

Server-side, SQL-backed. No third-party auth service is needed.

| Plan | File size | Files / job | Daily conversions | Pro tools (OCR, PDF/A, image extraction) |
| --- | --- | --- | --- | --- |
| Guest (no account) | 10 MB | 1 | 5 (per IP) | – |
| Free account | 25 MB | 5 | 20 | – |
| Premium | 100 MB | 30 | unlimited | yes |

Limits live in `src/membership.ts` and are enforced on the server (`src/quota.ts`) for `/api/convert` and `/api/ai/*`. Set `ENFORCE_MEMBERSHIP=0` to turn them off.

- **Database**: PostgreSQL if `DATABASE_URL` is set, otherwise SQLite (`.data/pdfgo.db`, built into Node 22 — no native modules). Tables are created automatically. On Vercel / Render free (ephemeral disk) use PostgreSQL.
- **Login**: email + password (scrypt hashes), opaque 30-day session tokens stored hashed in SQL, `HttpOnly; SameSite=Lax; Secure` cookie, rate-limited auth endpoints, same-origin check on state-changing requests. Endpoints: `POST /api/auth/register|login|logout|change-password`, `GET /api/auth/me`.
- **Payments** (`src/billing.ts`) — enable whichever providers you configure in `.env`:
  - **Stripe**: hosted Checkout subscriptions (monthly/yearly), billing portal, cancel/resume. Create two recurring Prices, then add a webhook endpoint `https://YOUR_DOMAIN/api/billing/webhook/stripe` listening to `checkout.session.completed`, `customer.subscription.*`, `invoice.paid`, and put its signing secret in `STRIPE_WEBHOOK_SECRET`.
  - **Chargily Pay** (CIB / Edahabia): one-time payments that extend Premium by 30 / 365 days. Webhook is registered automatically per checkout at `/api/billing/webhook/chargily`.
  - Premium is granted **only** by a verified webhook (signature-checked, idempotent) — never by the browser.
- **Local testing without a gateway**: `BILLING_MOCK=1 npm run dev` adds a fake "Test payment" method (disabled in production).

The old Firebase files (`public/auth.js`, `firestore.rules`, `firebase-*.json`, `security_spec.md`) are no longer used and can be deleted.

## Privacy & Limits

- Default limit: up to 100 MB per file and 30 files per job (override with `MAX_UPLOAD_MB`).
- Uploaded files and temporary conversion artifacts are removed automatically as soon as the request completes or disconnects.
