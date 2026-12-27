# PlateSplit

Mobile-first, offline-ready PWA for splitting group dining bills fairly by **Veg / Non-Veg / All / Custom** items, proportional **GST, fees & discounts** (`Multiplier = FinalPayable / EligibleSubtotal`), and separate **Cabs & Misc** expenses — with zero backend required.

All squad data, outings, and bill OCR stay strictly on the user's device (`localStorage` + lazily loaded in-browser `tesseract.js`).

## Features
- **Squad Roster**: Default `veg` / `non-veg` tag, payer flag, and optional UPI ID.
- **Variable-Attendance Outings**: Check who attended each outing (e.g. 5 one day, 3 another) with optional per-outing diet overrides.
- **Upload / Scan Bill (Free On-Device OCR)**: Upload a receipt photo or screenshot (Swiggy, Zomato, Dineout, paper POS bill), paste invoice text, or enter quick Veg / Non-Veg / Shared totals — review auto-tagged items, taxes, fees, and discounts before importing.
- **Exact Integer-Paise Math**: Largest Remainder (Hamilton) rounding reconciliation so member food shares sum to the exact final amount paid.
- **Separate Cabs & Misc**: Multiple independent rides/expenses with their own checkboxes and optional alternate payer (never mixed into the food multiplier).
- **Balances & Export**: Per-outing breakdowns, netted cumulative balances, **Mark Paid** toggles, UPI pay/copy links, WhatsApp summary copy, and JSON export/import backup.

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
