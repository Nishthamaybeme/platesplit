# PlateSplit

Mobile-first, offline-ready PWA for splitting group dining bills fairly by **Veg / Non-Veg / All / Custom** items, proportional **GST, fees & discounts** (`Multiplier = FinalPayable / EligibleSubtotal`), and separate **Cabs & Misc** expenses — with zero backend required.

All squad data, outings, and bill OCR stay strictly on the user's device (`localStorage` + lazily loaded in-browser `tesseract.js`).

## Features
- **Squad Roster**: Default `veg` / `non-veg` tag, payer flag, and optional UPI ID.
- **Variable-Attendance Outings & Multi-Currency**: Check who attended each outing with optional per-outing diet overrides. Supports `INR`, `USD`, `EUR`, `GBP`, `AED`, `SGD`, and 0-decimal `JPY` (UPI links shown for `INR` outings).
- **Advanced Custom Splits**: Assign food items to **Veg**, **Non-Veg**, **All**, or **Custom** with **Equal**, **Percentage (%)**, **Ratio (e.g. 2:1:1)**, or **Exact amount** per dish.
- **Upload / Scan Bill & Saved Receipt Photos**: Upload a receipt photo/screenshot (on-device Tesseract OCR, optional BYOK Gemini key, Copy AI Prompt, or optional Supabase `scan-receipt` server Edge Function so users need no key). Photos are compressed & saved locally in IndexedDB (and optionally synced to private Supabase Storage).
- **Exact Integer Minor-Unit Math**: Largest Remainder (Hamilton) rounding reconciliation so member food shares sum to the exact final amount paid.
- **Separate Cabs & Misc**: Multiple independent rides/expenses with their own checkboxes and optional alternate payer (never mixed into the food multiplier).
- **Balances, Reminders & One-Way Share Links**: Per-outing breakdowns, netted cumulative balances, **Mark Paid** toggles, concise owes-only WhatsApp summary, clickable `#share=` outing links (no JSON file needed), payment reminders (WhatsApp, Calendar `.ics`, browser notifications), and JSON export/import backup.
- **Live Sync Rooms & Accounts (Optional Supabase)**: Connect a free Supabase project for email magic-link login, shared invite rooms (`?room=CODE`), Postgres Realtime updates, private cloud receipt photos, and optional Web Push reminders (`supabase/migrations/20261227_platesplit_init.sql` + Edge Functions).
- **Native App Scaffold**: Capacitor config (`capacitor.config.ts`) and npm scripts (`cap:sync`, `cap:android`, `cap:ios`) ready for Android Studio / Xcode builds. See [`docs/MOBILE_AND_SUPABASE.md`](docs/MOBILE_AND_SUPABASE.md).

## Development & Tests
```bash
npm install
npm test        # Vitest domain & receipt-parser unit tests
npm run dev     # Local dev server
npm run build   # Type-check + production bundle in dist/
```

## Free Deployment

### Netlify
1. Push this folder to a GitHub/GitLab repo (or drag-and-drop `dist/` onto Netlify Drop after running `npm run build`).
2. `netlify.toml` is already configured (`npm run build` -> `dist/`).

### GitHub Pages
1. Push this folder to a GitHub repository on branch `main`.
2. In GitHub repo settings → **Pages** → **Source**, select **GitHub Actions**.
3. The included workflow `.github/workflows/deploy.yml` runs tests, builds with `base: './'`, and publishes automatically.

### Supabase & Mobile App (Android / iOS)
Follow [`docs/MOBILE_AND_SUPABASE.md`](docs/MOBILE_AND_SUPABASE.md) to connect a free Supabase project, deploy `scan-receipt` / `send-reminder` Edge Functions, or build Play Store / App Store binaries with Capacitor or PWABuilder.
