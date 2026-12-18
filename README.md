# Daily Counter

Tap to count anything – push-ups, glasses of water, customers served – and keep a
separate total for every day. Built mobile-first with React + Vite on the front and
Express + MongoDB on the back.

```
/client   React 18 + Vite, React Router, Axios, Tailwind, Recharts, dayjs
/server   Express REST API, Mongoose, JWT (httpOnly cookie), bcrypt, Zod, helmet, rate limiting
```

## Features

- **Auth** – register / login / logout / "me"; JWT in an httpOnly cookie; bcrypt-hashed passwords.
- **Passwords** – show/hide (eye) button on every password field, live strength meter and rules
  checklist, confirm-password check, *Forgot password?* email link (single-use, expires in 30 min),
  *Change password* in Settings, *Keep me logged in* option, *Log out of all devices*.
- **Account** – confirm-your-email link on sign-up (with a gentle reminder banner; counting is never
  blocked), *Change email* (the new address must be confirmed before it replaces the old one, and
  the old address is told), *Delete account* (password + confirmation; erases all counts).
- **Sessions** – changing or resetting a password logs out every other device instantly; when a
  session ends the app returns to the login page and, after logging in, back to the page you were
  on. Logging out in one tab logs out your other open tabs too.
- **Counter screen** – huge number for *today*, big +1 / −1 buttons (never below 0), *Reset today*
  with confirmation, ↑ / ↓ keyboard shortcuts on desktop, haptic tap on phones.
- **Enter a number** – type a count instead of tapping: *Add to today* (e.g. +25) or
  *Set today's total* (e.g. fix a mistake). Shows "Today will be …" before you save.
- **Optimistic UI** – every tap updates instantly and is saved right away; failed requests roll back
  just their own change and show a toast.
- **One record per user, per counter, per day**, in the **user's timezone** (default `Africa/Lagos`).
  At midnight the screen rolls over to 0 automatically; yesterday's total stays saved.
- **History** – 7/30-day bar chart, list view and month calendar, and stats: today, this week,
  this month, all-time, daily average, best day, current streak and longest streak.
- **Excel export** of a counter's full history (daily and weekly sheets with totals), and plain CSV.
- **Backup**: download all your data from Settings and restore it later. Restoring never deletes or lowers a count.
- **Multiple counters** – create, rename, delete; each has its own history.
- Dark / light mode, loading / empty / error states everywhere, toasts for feedback.

## Pay rate, earnings and your currency

- Give any counter a **pay rate** (Counters → pencil → *Pay per count*, e.g. **$0.07** per application).
  The counter screen then shows today's earnings, and History shows earnings for today, this week,
  this month, all time, the daily average and the best day.
- Each day **keeps the rate it was counted at**, so changing the rate later doesn't rewrite past
  earnings (days counted before any rate was set use the current rate). Money is calculated in whole
  cents – 48 × $0.07 is exactly $3.36.
- **Your currency** (Settings → Currency): every amount is also shown converted, e.g.
  `$3.36 ≈ ₦4,626.65`. Rates come from ExchangeRate-API's free feed (updated about once a day, cached
  by the server for an hour); the app shows when they were last updated. US dollars stay the source
  of truth.
- **Week by week** (History): this week, last week and any earlier week (Monday–Sunday), with each
  day's count and earnings and the week's totals. The Excel export has the same totals in US$ and your currency; CSV includes `rate_usd` and `earnings_usd`.

## How the daily storage works

```js
DailyCount { userId, counterId, date: "YYYY-MM-DD", count, createdAt, updatedAt }
// unique index on { userId, counterId, date }
```

- `date` is computed on the **server** from the user's stored IANA timezone
  (`dayjs().tz(user.timezone)`), never from server time or raw UTC – see
  [`server/src/utils/date.js`](server/src/utils/date.js).
- **+1** is a single atomic `findOneAndUpdate({...key}, { $inc: { count: 1 } }, { upsert: true })`.
  100 simultaneous taps → one document with `count: 100` (covered by a test). If two
  *first* taps race to insert, the unique index rejects one and it's retried.
- **−1** only matches when `count >= 1` (`{ ...key, count: { $gte: 1 } }`), so the floor at 0 is
  enforced inside the atomic update – no read-modify-write race.
- See [`server/src/services/countService.js`](server/src/services/countService.js).

## Run it locally

**Prerequisites:** Node.js 18.18+ (20 or 22 LTS recommended) and a MongoDB database – either a free
[MongoDB Atlas](https://www.mongodb.com/atlas) cluster or MongoDB running locally.

### 1. API

```bash
cd server
npm install
cp .env.example .env        # Windows PowerShell: Copy-Item .env.example .env
```

Edit `server/.env`:

- `MONGODB_URI` – your Atlas connection string (Atlas → *Connect* → *Drivers*), or
  `mongodb://127.0.0.1:27017/daily-counter` for a local MongoDB.
- `JWT_SECRET` – a long random string:
  `node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"`

```bash
npm run seed    # optional: demo user + 30 days of sample data
npm run dev     # http://localhost:4000  (health check: /api/health)
```

Demo login after seeding: **demo@example.com / demo12345**

> **No MongoDB yet?** `npm run dev:memory` starts a throwaway in-memory MongoDB, seeds the
> demo user and runs the API against it (data is lost when you stop it). Only `JWT_SECRET`
> is needed – and even that has a dev default.

### 2. Web app

```bash
cd client
npm install
npm run dev     # http://localhost:5173
```

In development Vite proxies `/api` to `http://localhost:4000`, so no client `.env` is needed.

### 3. Tests

```bash
cd server
npm test
```

Uses Node's built-in test runner and an in-memory MongoDB (`mongodb-memory-server`
downloads a MongoDB binary the first time it runs, so the first run takes longer). Covers:

- **Increment / upsert** – single record per day, 100 concurrent taps, the 0 floor under
  concurrent decrements, mixed concurrent +/−, per-day and per-counter isolation, reset, the unique index.
- **Day boundaries** – Lagos midnight at 23:00 UTC, timezones behind/ahead of UTC, half-hour
  offsets, DST transition days, leap days, week/month starts.
- **Stats** – totals, average, best day, streaks.
- **API** – auth flow, cookie flags, CSRF header, validation, users isolated from each other's
  counters, history gap filling, CSV export, timezone changes.
- **Passwords & sessions** – password rules, remember-me cookies, change password (wrong current
  password, this device stays in, other devices out), forgot/reset (same reply for unknown emails,
  only the token hash stored, expiry, single use even when submitted twice at once, newer link
  replaces older), log out of all devices.
- **Account** – confirmation email on sign-up, single-use/expiring links, resend, change email only
  after the new address is confirmed (old one still logs in until then; old address is notified;
  cancel; someone else taking the address first), delete account (wrong password, other users'
  data untouched, every device loses access, the email can sign up again).
- **Typed counts** – add N, set today's total, concurrent adds, the 1,000,000 cap, rejecting
  negatives/decimals/text, other users' counters.

The web app has unit tests for its password and number rules (they must match the API's):

```bash
cd client
npm test
```

### Password reset emails in development

Leave `SMTP_HOST` empty in `server/.env`. When someone uses *Forgot password?*, the email,
including the reset link, is printed in the API terminal. Open the link to test the flow.
For real emails, fill in the `SMTP_*` values (see `server/.env.example`; Gmail needs an
App Password) and set `APP_URL` to your web app's URL.

## API

All endpoints are under `/api`. Writes (POST/PATCH/DELETE) must send
`X-Requested-With: XMLHttpRequest` (the web app does this automatically).

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/auth/register` | `{ name, email, password, timezone? }` – also creates a first counter |
| POST | `/auth/login` | `{ email, password, remember? }` – `remember: false` = log out when the browser closes |
| POST | `/auth/logout` | this device |
| POST | `/auth/logout-all` | every device, including this one |
| POST | `/auth/forgot-password` | `{ email }` – emails a reset link; same reply whether or not the account exists |
| POST | `/auth/reset-password` | `{ token, password }` – single-use; logs out every device |
| POST | `/auth/verify-email` | `{ token }` from the emailed link – confirms the email, or completes an email change |
| POST | `/auth/resend-verification` | send the confirmation link again (to the pending email if a change is waiting) |
| POST | `/auth/change-email` | `{ newEmail, password }` – emails a link to the new address; email changes when it's clicked |
| DELETE | `/auth/change-email` | cancel a pending email change |
| DELETE | `/auth/me` | `{ password }` – permanently deletes the account, its counters and all counts |
| PATCH | `/auth/change-password` | `{ currentPassword, newPassword }` – this device stays in, others are logged out |
| GET | `/auth/me` | current user |
| PATCH | `/auth/me` | `{ name?, timezone? }` |
| GET | `/counters` | list, each with today's count |
| POST | `/counters` | `{ name }` |
| PATCH | `/counters/:id` | `{ name }` (rename) |
| DELETE | `/counters/:id` | deletes the counter and its history |
| GET | `/counters/:id/today` | `{ date, count, timezone }` |
| POST | `/counters/:id/increment` | `{ amount: 1 \| -1 }` → `{ date, count, applied }` |
| POST | `/counters/:id/add` | `{ amount }` whole number 1 – 1,000,000, added to today |
| POST | `/counters/:id/set-today` | `{ count }` whole number 0 – 1,000,000, replaces today's total |
| POST | `/counters/:id/reset-today` | |
| GET | `/counters/:id/history?from=YYYY-MM-DD&to=YYYY-MM-DD` | every day in range (gaps = 0); default last 30 days, max 366 |
| GET | `/counters/:id/stats` | today, week, month, allTime, dailyAverage, bestDay, currentStreak, longestStreak |
| GET | `/counters/:id/export.xlsx` | Excel workbook, optional `from` / `to` |
| GET | `/counters/:id/export.csv` | optional `from` / `to` |
| GET | `/backup` | all my counters and days as a JSON file |
| POST | `/backup/restore` | body: that file; `?dryRun=1` only reports what would change |
| PATCH | `/counters/:id` | `{ name?, rate? }` – also sets the pay rate in US$ per count (e.g. `0.07`); `null` removes it |
| GET | `/rates` | US$ exchange rates for 160+ currencies (cached hourly; source updates daily) |
| POST | `/counters/:id/key` | create/replace the counter's counting key – the key is returned **once** |
| DELETE | `/counters/:id/key` | turn the counting key off |
| GET | `/health` | DB connectivity, for the host's health check |

**Counting from other apps** (no login cookie, no `X-Requested-With`; send the counter's key):

| Method | Path | Notes |
| --- | --- | --- |
| POST | `/hook/count` | header `Authorization: Bearer dck_…`, body `{ amount?: 1 \| -1 }` (default 1) → `{ counter, date, count, applied }` |
| GET | `/hook/status` | same header → `{ counter, date, count, timezone }`, changes nothing |

A counting key can only add to / undo today's count of its own counter. Only its SHA-256 hash is stored;
it's rate-limited (60/min) and can be replaced or turned off at any time from the Counters page.

Errors are always `{ "error": "message", "details"?: [{ field, message }] }`.

## Chrome extension: count with one click (e.g. after "Mark as Applied")

The `extension/` folder is a small Chrome extension that adds +1 to a counter:

- **click its toolbar icon** (the badge shows today's total), or
- press **Alt+Shift+A** anywhere in Chrome (**Alt+Shift+Z** or right-click the icon → *Undo* subtracts 1), or
- optionally, click a chosen button **on a web page** (e.g. a job site's "Submit application").

> Chrome doesn't let one extension see clicks inside another extension's panel, so a button like
> GlobLinkr Copilot's "Mark as Applied" can't be detected automatically – click the icon or press the
> shortcut right after it.

**Install (about 2 minutes):**

1. In Daily Counter, open **Counters**, tap the **link icon** next to a counter (e.g. create one called
   "Applications" first) → **Create counting key** → **Copy**.
2. In Chrome go to `chrome://extensions`, switch on **Developer mode** (top right), click **Load unpacked**
   and choose the `extension` folder.
3. The settings page opens: paste the key, click **Save**, then **Test connection**.
4. Pin it: click the puzzle-piece icon in the toolbar → the pin next to **Daily Counter**.
5. Optional: change the shortcuts at `chrome://extensions/shortcuts`.

After updating the files, click the ↻ reload button on the extension's card in `chrome://extensions`.

Tests for the extension's matching rules: `node --test "extension/tests/*.test.mjs"`.

## Windows helper: a floating button that clicks "Mark as Applied" and counts

The `desktop-helper/` folder is a small Windows tray app (no install needed – it uses the PowerShell
that ships with Windows). It solves what the Chrome extension can't: buttons that live inside
**another extension's side panel**.

- A **floating, always-on-top button** ("+1 Applied · 12") you can drag anywhere. Pressing it finds the
  button you named (e.g. "Mark as Applied") in Chrome/Edge/Brave, **clicks it for you** and adds **+1**
  to your counter. Your pointer goes back to where it was.
- If you click that button yourself, it also counts (+1, once). Both options can be switched off.
- If the button isn't on screen, nothing is clicked and nothing is counted.

How it works: it reads button labels through Windows UI Automation (the accessibility API screen
readers use) and sends an ordinary mouse click. It never connects to, changes or sends anything to the
app whose button it presses; the only network traffic is to your own Daily Counter.

**Install:**

1. In Daily Counter: **Counters** → link icon next to a counter → **Create counting key** → **Copy**.
2. Double-click `desktop-helper\Install.cmd`. Paste the key, check the button name, **Save and start**.
3. Drag the floating button where you want it. Right-click it (or the tray icon) for: count / undo,
   today's count, hide the button, settings, exit.

The key is saved encrypted for your Windows user (`%APPDATA%\DailyCounterClicks\config.json`).
`desktop-helper\Uninstall.cmd` stops it, removes it from Windows startup and deletes the saved key.

Troubleshooting: add `"log": true` to that `config.json` and restart the helper; it then records the
label of each browser click it checks and what it did in `clicks.log` next to it.

## Security notes

- Passwords hashed with bcrypt (12 rounds, via `bcryptjs` – the same algorithm, no native build step).
  Login takes the same time whether or not an email exists.
- The JWT lives in an `httpOnly` cookie, so page JavaScript can't read it. Each token carries the
  user's `tokenVersion`; changing/resetting the password or "log out of all devices" bumps it, which
  invalidates every existing session at once.
- New passwords need 8–128 characters with at least one letter and one number.
- Password reset: a random 32-byte token is emailed; only its SHA-256 hash is stored. It expires
  after `RESET_TOKEN_TTL_MINUTES` (30), works once (claimed atomically), and is cancelled by a newer
  request or a password change. "Forgot password" gives the same reply for unknown emails, and is
  limited to 5 requests / hour / IP.
- CSRF: writes require the `X-Requested-With` header. Browsers can't send it cross-origin without a
  CORS preflight, and CORS only allows `CLIENT_ORIGIN`.
- `helmet` headers, JSON body size limit, `express-rate-limit` on login/register (20 failed attempts
  / 15 min / IP) plus a general API limit.
- Every input is validated with Zod; every counter query is scoped to `userId` (someone else's
  counter returns 404).
- CSV cells are escaped and protected against spreadsheet formula injection.

## Deploy

### Backend → Render (or Railway)

1. Push the repo to GitHub.
2. **Render** → *New* → *Web Service* → pick the repo.
   - Root directory: `server`
   - Build command: `npm install`
   - Start command: `npm start`
   - Health check path: `/api/health`
3. Environment variables:
   - `NODE_ENV=production`
   - `MONGODB_URI=` your Atlas string (in Atlas → *Network Access*, allow `0.0.0.0/0` or Render's outbound IPs)
   - `JWT_SECRET=` long random string
   - `CLIENT_ORIGIN=https://your-app.vercel.app` (comma-separate several origins)
   - `COOKIE_SAMESITE` – see below
   - For *Forgot password?* emails: `APP_URL=https://your-app.vercel.app`, `SMTP_HOST`,
     `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` (without SMTP the API logs a warning
     and no reset email is sent)
4. Optional: run the seed once from the Render shell: `npm run seed`.

**Railway** is the same: new project from the repo, root `server`, start command `npm start`, same variables (Railway sets `PORT`).

### Frontend → Vercel (or Netlify)

Recommended: **proxy `/api` through the frontend host**. The browser then only talks to
your frontend domain, the cookie is first-party, and Safari/iOS (which blocks third-party
cookies) works.

1. In [`client/vercel.json`](client/vercel.json) (Vercel) or
   [`client/public/_redirects`](client/public/_redirects) (Netlify), replace
   `YOUR-API.onrender.com` with your API host.
2. **Vercel** → *New Project* → import the repo → root directory `client`. Framework preset: Vite.
   Leave `VITE_API_URL` **empty**.
   **Netlify** → base directory `client`, build command `npm run build`, publish directory `client/dist`.
3. On the API set `COOKIE_SAMESITE=lax` and `CLIENT_ORIGIN=https://your-app.vercel.app`.

Alternative – call the API directly (cross-site): set `VITE_API_URL=https://your-api.onrender.com`
on the frontend and `COOKIE_SAMESITE=none` on the API (the production default; requires HTTPS).
This works in Chrome/Firefox, but browsers that block third-party cookies (Safari) won't keep users
logged in – which is why the proxy setup is recommended.

## Full backups

`server/scripts/backup.js` saves every user, counter and day into one encrypted file (AES-256-GCM).
Reset links and other short-lived tokens are left out.

| Command (in `server/`) | Needs in the environment |
|---|---|
| `node scripts/backup.js make file.dcbk` | `BACKUP_URI`, `BACKUP_PASSWORD` |
| `node scripts/backup.js check file.dcbk` | `BACKUP_PASSWORD` |
| `node scripts/backup.js restore file.dcbk` | `RESTORE_URI` (an empty database), `BACKUP_PASSWORD` |
| `node scripts/backup.js restore file.dcbk --missing-only` | same; adds back only what is gone |

- The addresses must include the database name: `…mongodb.net/daily-counter?…`.
- Without `BACKUP_PASSWORD` (16+ characters) nobody can open a backup, including you. Keep it in a password manager.
- **Never put backups in this public repository.** Run them from a private one.

## Project structure

```
server/
  src/
    app.js                 Express app (middleware, routes)
    server.js              boots DB + HTTP server, graceful shutdown
    config/                env validation (Zod), Mongo connection
    models/                User, Counter, DailyCount
    services/countService  atomic increment / decrement / reset
    controllers/           auth + counters
    routes/                route → validation → controller wiring
    middleware/            auth (JWT cookie), validate (Zod), security, errors
    utils/                 date (timezone day keys), stats, csv, http helpers
    validators/            Zod schemas for every endpoint
  scripts/seed.js          demo user + 30 days of data
  tests/                   node:test suites
client/
  src/
    api/                   axios instance + endpoint functions
    context/               Auth, Theme, Counters providers
    hooks/                 useTodayCount (optimistic + day rollover), useAsync
    components/            Layout, guards, dialogs, chart, calendar, states
    pages/                 Counter, History, Counters, Settings, Login/Register
extension/                 Chrome extension (Manifest V3)
  manifest.json            permissions, Alt+Shift+A / Alt+Shift+Z shortcuts
  background.js            counts via /api/hook, badge, toasts, right-click menu
  content.js               optional: counts a chosen button on a chosen website
  options.html/.js/.css    settings page (key, shortcuts, optional website button)
  lib.js                   shared rules (button matching, site/address cleanup)
  tests/                   node:test suite for lib.js
desktop-helper/            Windows tray app + floating button
  DailyCounterClicks.cs    UI Automation, click, mouse hook, floating button, tray
  DailyCounterClicks.ps1   settings window, encrypted key, start with Windows, runner
  Install.cmd / Uninstall.cmd
```
