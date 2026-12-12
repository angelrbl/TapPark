# TapPark

**TapPark** is a cross-platform mobile web app (iPhone Safari + Android Chrome) for tracking where your car is parked using an NFC sticker.

Tap the NFC sticker when you park to automatically save your GPS coordinates, overwrite the previous parking spot (with a 1-tap **Undo** safety net), and add underground parking details like **Floor / Level**, **Zone**, **Spot #**, **Notes**, and an optional **Parking Meter timer**.

## Features

- **Cross-Platform NFC Support:** Works with iPhone background NFC tag reading (via Safari) and Android NFC / Web NFC (Chrome) on the exact same shared car location.
- **Underground Garage Resilient:**
  - Captures GPS accuracy radius (`±m`), lets you skip slow GPS timeouts underground, and supports saving notes without GPS.
  - Allows dragging or tapping the interactive OpenStreetMap pin to mark a garage entrance.
  - Offline queue + Service Worker shell keeps parking notes safe when underground with zero cell reception and auto-syncs once back online.
- **1-Tap Accidental Scan Undo:** Overwrites the old spot while keeping a single-slot previous backup so accidental scans when returning to your car can be undone in one tap.
- **Meter Reminder (.ics):** Quick countdown presets (`30m`–`4h`) with a 1-tap calendar alert download that notifies on both iOS and Android lock screens.
- **Privacy First:** Zero GPS data, notes, or secrets are committed to this repository. All API endpoints require a private `TAPPARK_SECRET_TOKEN` verified in constant time.

## Local Development

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create `.env.local` from `.env.example` and generate a strong random secret:
   ```bash
   node -e "console.log('TAPPARK_SECRET_TOKEN=' + require('crypto').randomBytes(24).toString('base64url'))" > .env.local
   ```
   *(When Upstash env vars are omitted locally, TapPark uses a gitignored `.tappark-dev-store.json` file.)*
3. Run tests and start the dev server:
   ```bash
   npm test
   npm run dev
   ```
   *(On Windows, if `npm run build` hits a local Turbopack socket firewall error, use `npx next build --webpack` locally.)*
4. Simulate an NFC sticker scan in your browser by visiting:
   ```text
   http://localhost:3000/?key=YOUR_SECRET_TOKEN&action=park
   ```

## Free Deployment (Vercel + Upstash Redis)

1. Push this repository to GitHub.
2. Import the repository in **Vercel** (Hobby free tier).
3. In your Vercel project, go to **Marketplace / Integrations** and add **Upstash Redis** (free tier — injects `KV_REST_API_URL` / `KV_REST_API_TOKEN` or `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN`, both supported automatically, and does not pause for inactivity).
4. In **Vercel → Project Settings → Environment Variables**, add:
   - `TAPPARK_SECRET_TOKEN` = your strong random secret.
5. Deploy! You can verify your Vercel configuration at `https://your-app.vercel.app/api/health` (it should return `{"ok":true,"storage":"upstash","hasSecret":true}`).

## NFC Sticker Setup (iPhone & Android)

1. Open your deployed TapPark URL with `?key=YOUR_SECRET_TOKEN` once and tap **NFC** in the top bar.
2. Copy your **Private NFC Sticker Link** (`https://your-app.vercel.app/?key=...&action=park`).
3. **Android:** Tap **Write to NFC Sticker Now** directly inside the TapPark modal.
4. **iPhone:** Use the free **NFC Tools** app → **Write → Add a record → URL / URI**, paste your sticker link, and tap the top of your iPhone against the NFC sticker.
   - *Optional iPhone tip:* Add an iOS **Shortcuts → Automation → NFC** rule with **Open URLs** to launch TapPark directly without tapping the iOS banner.
5. Share the **View Link** (without `&action=park`) with family members so they can check where the car is without accidentally overwriting the spot.
