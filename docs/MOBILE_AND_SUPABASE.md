# PlateSplit — Mobile App (Play Store / App Store) & Supabase Setup

## 1. Live Splitwise Sync, Login, Cloud Receipt Photos & Zero-Key AI OCR (Supabase Free Tier)
1. Create a free project at [supabase.com](https://supabase.com) (no credit card required).
2. In **SQL Editor**, run [`supabase/migrations/20261227_platesplit_init.sql`](../supabase/migrations/20261227_platesplit_init.sql).
   - Creates `rooms`, `room_members`, `room_state` (Realtime enabled), `push_subscriptions`, `join_room_by_code` RPC, strict Row Level Security, and the private `receipt-photos` Storage bucket.
3. Under **Authentication → URL Configuration**, add your deployed URL (e.g. `https://nishthamaybeme.github.io/platesplit/`) to **Redirect URLs**.
4. In PlateSplit → **Backup / Sync → Live Sync (Supabase)**, paste your **Project URL** and **Publishable/Anon Key** (or set `VITE_SUPABASE_URL` & `VITE_SUPABASE_PUBLISHABLE_KEY` in GitHub Actions build env).
5. *(Optional — zero-key AI bill scanning for all users!)* Deploy the server-side Gemini Vision Edge Function so your friends never have to enter an API key:
   ```bash
   supabase secrets set GEMINI_API_KEY=your_free_google_ai_studio_key
   supabase functions deploy scan-receipt
   ```
   *(Note: Supabase free projects auto-pause after 7 days of inactivity — click **Restore** in the dashboard anytime; local `localStorage` data & IndexedDB photos keep working even while paused.)*

## 2. Packaging as a Native Android / iOS App (Capacitor)
`capacitor.config.ts` and npm scripts are already configured:
```bash
npm install
npm run cap:android    # Adds Android project (run once; requires Android Studio / JDK)
npm run cap:sync       # Builds dist/ and copies into native project
npm run cap:open:android
```
For iOS (requires macOS + Xcode + Apple Developer account, $99/yr):
```bash
npm run cap:ios
npm run cap:sync
npm run cap:open:ios
```
Fast Android-only alternative without Android Studio setup: enter `https://nishthamaybeme.github.io/platesplit/` on [pwabuilder.com](https://www.pwabuilder.com) to generate a signed TWA `.apk` / Play Store `.aab` package (Play Store fee: $25 one-time).
