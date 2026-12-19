# Runbook — Installing and Running PakCommerce AI

Everything needed to get this repository running on a fresh machine.

Written and verified on **Windows 10 + PowerShell**, Node 22.13.0, npm 11.11.0. Commands are noted where macOS/Linux differs.

---

## 1. What you can actually run

| Service | Workspace | Port | State |
|---|---|---|---|
| Seller dashboard | `apps/web` | **3000** | ✅ Runs. Auth, products, orders (table/detail/form), customers, WhatsApp inbox, and Rafiq copilot call the API. Orders overview widgets, inventory, approvals, analytics, and settings call the API; logistics & courier shows a not-available empty state. |
| Backend API | `apps/api` | **4000** | ✅ Runs. Health, products, categories, inventory adjustments/movements, orders, customers, conversations, sales-agent settings, copilot chat, `/api/v1/agent/*` tools, and WhatsApp webhooks (`meta`, `twilio`, `waha`, `simulator`). |
| Local database | `supabase/` | **54322** | ✅ Runs via Docker. `npx supabase start`. |
| ML / Sales Agent service | `apps/ml` | **8000** | ✅ Agent runs (`npm run dev:ml`, FastAPI + LangGraph WhatsApp agent). COD risk model, RAG, and courier scoring are not started yet. |

Login uses Supabase Auth, so the web app needs its env file even to sign in. The copilot
also needs the API running, and a configured model provider if you want a real answer
instead of the setup message. Products, categories, orders (table, detail, manual form),
customers, and conversations read the API. Orders overview widgets, inventory, logistics,
approvals, analytics, and settings do not read the database.

Setup, migration rules and deploy steps are in
[`supabase-setup.md`](supabase-setup.md#migrations). See the status table in the [README](../README.md).

---

## 2. Prerequisites

| Tool | Version | Required for | Check |
|---|---|---|---|
| **Node.js** | **22 or higher** (pinned in `.nvmrc`) | Everything | `node -v` |
| **npm** | 10+ (ships with Node 22) | Everything | `npm -v` |
| **Git** | any recent | Cloning | `git --version` |
| **Python** | **3.12** (pinned in `apps/ml/.python-version`) | WhatsApp Sales Agent (`apps/ml`) & ML CI checks | `python --version` |
| **Docker** | any recent | Local database + integration tests only | `docker info` |

Node 22 is enforced by `engines` in the root `package.json`. Older versions will fail or behave unpredictably.

Python is only needed to run the WhatsApp Sales Agent (`apps/ml`) or `npm run ci:ml`. Skip it if you are only working on web or api.

Using `nvm`:

```bash
nvm install 22
nvm use 22
```

---

## 3. Clone and install

```bash
git clone https://github.com/faizan45640/PakCommerceAi.git
cd PakCommerceAi
git checkout dev
npm install
```

**Install from the repository root only.** This is an npm workspaces monorepo — a single root `npm install` installs every app and package and links the internal `@pakcommerce/*` packages. Running `npm install` inside `apps/web` or `apps/api` will produce a broken, half-linked tree.

The install pulls ~740 packages and takes **2–4 minutes**. Let it finish — interrupting it leaves a corrupt `node_modules` (see [Troubleshooting](#8-troubleshooting)).

### Verify the install worked

```bash
node -e "console.log(require('next/package.json').version)"   # → 16.2.12
```

On Windows, also confirm the binaries were linked:

```powershell
Test-Path node_modules\.bin\next.cmd    # → True
Test-Path node_modules\.bin\tsx.cmd     # → True
```

If either is `False`, the install did not complete. Re-run `npm install`.

---

## 4. Environment variables

Neither service currently *requires* env vars to boot, but Supabase auth will not work without them.

> ⚠️ **Two separate files are needed.** Next.js does **not** read the monorepo-root `.env`. This is the single most common setup mistake in this repo — `docs/supabase-setup.md` is misleading on this point.

| File | Read by | Loaded how |
|---|---|---|
| `.env` (repo root) | `apps/api` | `dotenv` in `apps/api/src/index.ts` |
| `apps/web/.env.local` | `apps/web` | Next.js built-in |

Both are gitignored. **Never commit either one** — CI has a job that fails the build if it detects a tracked `.env`.

### Step 1 — root `.env` (for the API)

```bash
cp .env.example .env
```

Fill in what you have. The API boots fine with all of it blank.

### Step 2 — `apps/web/.env.local` (for the dashboard)

Create it manually with the two browser-facing values:

```bash
NEXT_PUBLIC_SUPABASE_URL=https://<your-project>.supabase.co
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<your-publishable-key>
```

Get both from the Supabase dashboard → **Project Settings → API**.

### Variable reference

| Variable | Used by | Needed to run? | Notes |
|---|---|---|---|
| `API_PORT` | api | No — defaults to `4000` | |
| `APP_URL` | api | No — defaults to `http://localhost:3000` | Sets the CORS origin |
| `ENABLE_MOCK_INBOUND` | api | No | Enables `POST /api/v1/conversations/mock-inbound` (fake Twilio inbound for the inbox). Defaults to on when `NODE_ENV` is `development` or `test`, off otherwise; `true`/`false` overrides. Keep it off in real production: any signed-in seller could inject messages into their own inbox. |
| `ML_URL`, `AGENT_SERVICE_TOKEN` | api | For AI replies | Sales agent pipeline target (`apps/ml`, `http://localhost:8000`) and shared bearer token. Missing = AI turns hand off as "AI unavailable". `SALES_AGENT_PIPELINE=off` disables AI turns. |
| `NEXT_PUBLIC_SUPABASE_URL` | web | Only for auth | Exposed to the browser |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | web | Only for auth | Exposed to the browser — **publishable key only** |
| `SUPABASE_URL` | api | Only for Supabase calls | |
| `SUPABASE_PUBLISHABLE_KEY` | api | Only for Supabase calls | `SUPABASE_ANON_KEY` still accepted for compatibility |
| `SUPABASE_SERVICE_ROLE_KEY` | api | Only for admin client | **Server-only. Bypasses RLS. Never expose.** |
| `DATABASE_URL`, `JWT_SECRET` | — | No | Present in `.env.example` but **unused by any code today** |

---

## 5. Running

### Both services, one command

```bash
npm run dev
```

`Ctrl+C` stops both.

### Or one service per terminal

Often better — you get clean, separate logs.

```bash
npm run dev:web     # → http://localhost:3000
npm run dev:api     # → http://localhost:4000
```

Both use watch mode: `next dev` for web, `tsx watch` for api. Saving a file reloads automatically.

### Expected output

```text
[web] ▲ Next.js 16.2.12 (Turbopack)
[web] - Local:  http://localhost:3000
[web] ✓ Ready in 2.0s
[api] API running at http://localhost:4000
```

---

## 6. Verifying it works

### API

```bash
curl http://localhost:4000/health
curl http://localhost:4000/api/v1
```

Both must return:

```json
{"status":"ok","service":"api"}
```

Those two share one handler. They are the public routes. Product CRUD and copilot chat
also exist, and both require a Supabase access token. See [`api.md`](api.md).

### Web

| Route | Expected |
|---|---|
| `/` | 307 redirect → `/dashboard/orders` |
| `/privacy` | 200, public privacy policy page |
| `/dashboard` | 307 redirect → `/dashboard/orders` |
| `/dashboard/products` | 200, live API (catalogue + categories) |
| `/dashboard/orders` | 200, live orders table + live overview widgets |
| `/dashboard/orders/new` | 200, live manual order form |
| `/dashboard/customers` | 200, live Customer 360 list and profiles |
| `/dashboard/conversations` | 200, live WhatsApp inbox, AI status, order approval, and agent settings |
| `/dashboard/inventory` | 200, live stock levels, sync status, and stock movements |
| `/dashboard/approvals` | 200, live draft orders, handoff alerts, and approval rules |
| `/dashboard/analytics` | 200, live sales trend and channel/city revenue (best-selling shows an empty state) |
| `/dashboard/copilot` | 200, Rafiq live chat (persisted history) when the API is running |
| `/dashboard/logistics-and-courier` | 200, not-available empty state (no courier backend yet) |
| `/dashboard/settings` | 200, live stores/account stats/health check + not-available empty states |
| `/dashboard/sales-and-orders` | 307 redirect → `/dashboard/orders` |
| `/dashboard/inventory-management` | 307 redirect → `/dashboard/inventory` |
| `/dashboard/ai-insights-and-copilot` | 307 redirect → `/dashboard/copilot` |
| `/dashboard/ai-sales-agent` | 307 redirect → `/dashboard/conversations` |
| `/dashboard/account-settings` | 307 redirect → `/dashboard/settings` |
| `/auth/v1/login` | 200. Submitting signs in with Supabase |
| `/auth/v1/register` | 200. Submitting signs up with Supabase |

The first request to each route compiles it on demand and can take 5–20 seconds. Subsequent loads are fast.

---

## 7. Other commands

### Quality checks

```bash
npm run lint         # all workspaces — ✅ passes (real ESLint everywhere)
npm run typecheck    # all workspaces — ✅ passes
npm run test         # unit tests in all workspaces
npm run build        # all workspaces — ✅ passes
npm run ci           # lint + typecheck + test + build
```

Run one workspace's tests while you work:

```bash
npm run test -w @pakcommerce/shared
npm run test -w @pakcommerce/integrations
npm run test -w @pakcommerce/api
npm run test -w @pakcommerce/web
```

Watch mode, for the workspace you are editing:

```bash
npx vitest --root packages/shared
```

### Database tests

Schema and row-level-security tests need a real Postgres, so they are kept out of
`npm run test` — a teammate without Docker running can still run the unit suite.

```bash
npx supabase start                                     # Docker must be running
npm run test:integration                               # integrations + api database tests
```

> **Historical note.** Earlier revisions of this runbook said `npm run build` failed while
> prerendering `/dashboard/account-settings` with
> `InvariantError: Expected workStore to be initialized`. The cause was `lucide-react` v1
> (see [Troubleshooting](#8-troubleshooting)); the dependency is now pinned to `0.577.0`
> and the build passes.

Scope any of them to one workspace with `-w`:

```bash
npm run typecheck -w @pakcommerce/web
```

### Python / ML checks

```bash
npm run ci:ml
```

Runs `pip install -r requirements-dev.txt` (includes runtime deps), `ruff check .`, `ruff format --check .`, `pytest tests/ -q` inside `apps/ml`. Tests use fake chat models and mocked Node tools; no network or real LLM.

> Uses `python3`. On Windows, where the executable is usually `python`, run the steps manually from `apps/ml` or use WSL/Git Bash.

### Full local CI (Git Bash / WSL / macOS / Linux)

```bash
./scripts/ci-local.sh
```

Runs `npm ci` — which **deletes and reinstalls `node_modules`** from the lockfile. Expect several minutes.

### Production build

```bash
npm run build -w @pakcommerce/api
npm run start -w @pakcommerce/api     # node dist/index.js
```

```bash
npm run build -w @pakcommerce/web
npm run start -w @pakcommerce/web     # next start
```

> **Previously reported as a bug, and it is not one.** `apps/api/src/index.ts` resolves
> `.env` via `../../../.env`. `apps/api/src` and `apps/api/dist` sit at the same depth, so
> both resolve to the monorepo root. Verified:
>
> ```text
> from dist -> <repo>/.env
> from src  -> <repo>/.env
> ```

---

## 8. Troubleshooting

### `npm error Missing script: "dev"`

Should not happen — the root `package.json` defines a `dev` script that runs both web and api concurrently. If you see this, pull the latest `dev` branch.

### `Turbopack is not supported on this platform (win32/x64) because native bindings are not available`

The `@next/swc-win32-x64-msvc` native binary is corrupt or truncated, usually from an interrupted `npm install`. Next falls back to WASM, and Turbopack refuses to start.

Verify — the `.node` file should be ~137 MB:

```powershell
Get-ChildItem node_modules\@next\swc-win32-x64-msvc\*.node | Select-Object Name,Length
```

Fix:

```powershell
Remove-Item -Recurse -Force node_modules\@next\swc-win32-x64-msvc
npm install
```

Temporary workaround without reinstalling: `npx next dev --webpack` from `apps/web`.

### Every page returns 500: `react.createContext is not a function`

Caused by `lucide-react` v1.x. Version 1.x calls `createContext` at module scope without a `"use client"` directive, which crashes any React Server Component that imports an icon — which is most pages here.

`apps/web/package.json` must pin an exact 0.x version:

```json
"lucide-react": "0.577.0"
```

If it has drifted back to `^1.x`:

```bash
npm install lucide-react@0.577.0 -w @pakcommerce/web --save-exact
```

Restart the dev server afterwards.

### `node_modules/.bin` does not exist / `'next' is not recognized`

The install was interrupted. Re-run `npm install` from the repo root and let it finish.

### `TS7016: Could not find a declaration file for module 'simple-icons'`

The installed `simple-icons` package is missing its `.d.ts` files — another symptom of an interrupted install. The published package **does** ship `index.d.ts`, so this is local corruption, not an upstream problem.

```powershell
Remove-Item -Recurse -Force node_modules\simple-icons
npm install
```

Do **not** "fix" this by adding a `declare module 'simple-icons'` shim or installing `@types/simple-icons` — that hides real corruption and throws away the package's own types.

> **General rule:** if you interrupted an `npm install`, assume several packages extracted partially. Symptoms show up in unrelated places (missing binaries, missing type declarations, truncated `.node` files). The reliable fix is a clean reinstall:
>
> ```powershell
> Remove-Item -Recurse -Force node_modules
> npm ci
> ```

### `EADDRINUSE` — port 3000 or 4000 already in use

```powershell
# Windows — find and kill
netstat -ano | findstr :3000
taskkill /PID <pid> /F
```

```bash
# macOS / Linux
lsof -ti:3000 | xargs kill -9
```

Or change the API port with `API_PORT=4001` in the root `.env`.

### Supabase env vars are set but the web app ignores them

They are in the wrong file. Next.js does not read the monorepo-root `.env` — web variables belong in `apps/web/.env.local`. See [section 4](#4-environment-variables).

### `Supabase web client is not configured`

`NEXT_PUBLIC_SUPABASE_URL` or `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` is missing from `apps/web/.env.local`. Restart the dev server after adding them — Next.js only reads env files at startup.

### `npm ci` fails in CI

Your `package-lock.json` is out of sync. Run `npm install` locally and commit the updated lockfile.

### Login form does not log me in

Login calls `supabase.auth.signInWithPassword`. A toast with the Supabase error means the credentials were rejected or the project is unreachable. Check `apps/web/.env.local` (`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`), restart the dev server after changing it, and confirm the user exists in that Supabase project.

---

## 9. Ports and URLs

| What | URL |
|---|---|
| Seller dashboard | <http://localhost:3000> |
| Dashboard landing | <http://localhost:3000/dashboard/orders> |
| Copilot | <http://localhost:3000/dashboard/copilot> |
| Login page | <http://localhost:3000/auth/v1/login> |
| API health | <http://localhost:4000/health> |
| API v1 root | <http://localhost:4000/api/v1> |

---

## WhatsApp Cloud API test setup (T-075 spike)

One Meta test number is wired to one workspace through env. Per-seller setup comes later.

1. At developers.facebook.com create an app (type Business) and add the **WhatsApp** product. Under WhatsApp > API Setup you get a free test number, its **Phone number ID**, a temporary access token, and you can add up to 5 recipient numbers (your own phone).
2. App settings > Basic: copy the **App Secret**.
3. Fill in `.env` (see `.env.example`): `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (any random string you choose), `WHATSAPP_WORKSPACE_ID` (your workspace id). All five must be set or the webhook returns 404.
4. Start the API and expose it: `ngrok http 4000` (or `cloudflared tunnel --url http://localhost:4000`).
5. WhatsApp > Configuration > Webhook: callback URL `https://<public-host>/api/v1/webhooks/whatsapp`, verify token = your `WHATSAPP_VERIFY_TOKEN`, then **Verify and save**. Subscribe to the **messages** field.
6. Send a WhatsApp message from your phone to the test number: it appears in the inbox (state `open`). Click **Take over**, reply from the thread; delivery ticks update the status. Free-form replies only work within 24 hours of the buyer's last message.

Known gap: media links (images, voice notes) are short-lived Meta URLs and expire; proper storage comes with the voice-notes task.

The temporary token expires in about 24 hours; regenerate it or create a System User token for longer tests.

### Switching the WhatsApp provider

`WHATSAPP_PROVIDER=meta|twilio|waha|simulator` (default `meta`). `WHATSAPP_WORKSPACE_ID` is shared; the rest is per provider. Inactive provider webhooks return 404, and so does the active one if its env is incomplete.

| Provider | Required env |
|---|---|
| `meta` | `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`, `WHATSAPP_VERIFY_TOKEN` (optional `WHATSAPP_GRAPH_VERSION`) |
| `simulator` | none (optional `WHATSAPP_WORKSPACE_ID`); no network, webhooks answer 404. See "Run the sales agent locally without WhatsApp" |
| `twilio` | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_WHATSAPP_FROM` (e.g. `whatsapp:+14155238886`), `TWILIO_WEBHOOK_PUBLIC_URL` |
| `waha` | `WAHA_BASE_URL`, `WAHA_API_KEY`, `WAHA_WEBHOOK_SECRET`, `WHATSAPP_WORKSPACE_ID` (optional `WAHA_SESSION`, default `default`; optional `WAHA_MAX_OUTBOUND_PER_HOUR`, default `120`). Webhook: `POST /api/v1/webhooks/waha` (`X-Webhook-Hmac` SHA-512 or `X-Webhook-Secret`) |

Twilio sandbox setup:

1. Twilio Console > Messaging > Try it out > Send a WhatsApp message. Note the sandbox number and your **join code**; from your phone send `join <code>` to the sandbox number.
2. Expose the API (`ngrok http 4000`). Set `TWILIO_WEBHOOK_PUBLIC_URL=https://<public-host>/api/v1/webhooks/twilio`. It must match exactly what you paste in Twilio, because the signature covers it (a proxy-derived URL would not match).
3. Sandbox settings: "When a message comes in" = that URL, method POST. "Status callback URL" = the same URL. Replies set it per message too.
4. Message the sandbox number from your phone: it appears in the inbox; take over and reply as with Meta.

Notes: the sandbox membership expires after 72 hours (send the join code again). Free-form replies only work within 24 hours of the buyer's last message (Twilio error 63016 shows as a clear 422). Media URLs need Twilio basic auth, so the same known gap as Meta applies: only the URL and content type are stored.

## Run the sales agent locally without WhatsApp

The AI reply pipeline works end to end with no WhatsApp account: the **simulator** provider fakes sending, and the mock inbound endpoint plays the buyer.

1. `.env` (API):
   ```bash
   WHATSAPP_PROVIDER=simulator          # replies "send" instantly (id sim-<uuid>), no network, no webhook
   # WHATSAPP_WORKSPACE_ID=<workspace>  # optional with the simulator; unset = any workspace
   ENABLE_MOCK_INBOUND=true             # default in development
   ML_URL=http://localhost:8000
   AGENT_SERVICE_TOKEN=<openssl rand -hex 32>   # same value for the API and apps/ml
   AI_PROVIDER=deepseek                 # plus its key (e.g. DEEPSEEK_API_KEY), read by apps/ml
   API_URL=http://localhost:4000        # apps/ml calls the API's /api/v1/agent tools here
   ```
2. Start the ML service once its venv exists (`cd apps/ml && python3.12 -m venv .venv && .venv/bin/pip install -r requirements.txt`), then run `npm run dev:ml`, `npm run dev:api` and `npm run dev:web` (three terminals).
3. Dashboard > Conversations > **Agent Settings**: turn **AI replies** on and fill in the **store policy** (delivery, returns, COD). Without a policy the agent hands policy questions to you.
4. Play the buyer (new threads start `ai_active` because of the setting; an existing thread keeps its state, so use a new phone number or hand the thread back to the AI):
   ```bash
   curl -X POST http://localhost:4000/api/v1/conversations/mock-inbound \
     -H "Authorization: Bearer <seller access token>" -H "Content-Type: application/json" \
     -d '{"workspaceId":"<id>","From":"whatsapp:+923001234567","Body":"Lahore delivery kitne din?"}'
   ```
   `aiEnabled` in the body overrides the setting. The call returns at once; the AI message appears in the thread a few seconds later, and the conversation moves to `human_takeover` (with a short reason) when the agent hands off, is unreachable, or is not configured.

The simulator is refused when `NODE_ENV=production` unless `ALLOW_SIMULATOR_IN_PRODUCTION=true` (demo opt-in). Mock inbound answers `409` while a real provider (Meta/Twilio/WAHA) is configured. Turning **AI replies** off moves the workspace's `ai_active` conversations to `open`. A sweep every minute hands off `ai_active` threads whose buyer message went unanswered for 2 minutes (for example after an API restart) with the reason "AI didn't answer in time".

Switches: `SALES_AGENT_PIPELINE=off` disables AI turns entirely. Turns for one conversation run one after another inside the API process; running several API instances needs a database lock first.

---

## 10. Daily workflow

```bash
git checkout dev
git pull origin dev
npm install                 # only if package.json / lockfile changed
git checkout -b feature/sXX-tXXX-short-name-yourname

# start the servers, do the work

npm run lint && npm run typecheck    # before pushing
git add . && git commit -m "feat(scope): description"
git push -u origin feature/sXX-tXXX-short-name-yourname
```

Then open a PR into `dev` — never into `main`. Full rules in [`gitworkflow.md`](gitworkflow.md).
