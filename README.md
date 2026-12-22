# PakCommerce AI

An AI-powered **operations layer** for Pakistani ecommerce sellers. It sits on top of the systems sellers already use — Shopify, WooCommerce, WhatsApp, local couriers — and centralises products, inventory, orders, conversations, courier data, and business insights into one workspace.

PakCommerce AI is **not** a marketplace, a Shopify/WooCommerce replacement, a courier company, or an ERP.

Final Year Project — Department of Computer Science, UET Lahore (New Campus), session 2023–2027.

---

## ⚠️ Read this before anything else

This repository is **early-stage**. The target system describes the **complete operational layer**. Most advanced features are **under active development**.

| | |
|---|---|
| **Proposal** | The 20-week target. Aspirational. |
| **This codebase** | Catalogue, orders, Customer 360, the seller copilot (Rafiq), store connectors/sync (Shopify & WooCommerce with Vault credentials), approvals, and the WhatsApp Sales Agent (inbox, takeover, AI replies via Meta / Twilio / WAHA / simulator, voice-note storage & Gemini STT, AI orders with double confirmation) are in. RAG, the COD risk model, courier scoring, and `apps/ml` deployment are not. |
| **Built so far** | Supabase Auth, workspace/catalogue/inventory/order/customer/conversation/agent/store-sync/approval schema, product & category CRUD, inventory adjustments, draft/manual orders, confirm-with-stock deduction, a streaming Business Copilot with guarded writes, Customer 360, the WhatsApp inbox (Meta / Twilio / WAHA / simulator), voice-note storage & Gemini transcription, the Python LangGraph sales agent (`apps/ml`) with a shared tool registry and audit log, AI-placed orders with double confirmation + seller approval, Shopify/WooCommerce OAuth & inventory sync, and a public `/privacy` page. |
| **Not started** | RAG (`pgvector`), ML/COD risk model, real courier scoring, ship/return flows, `apps/ml` deployment. |

When a document describes a feature, check the status table below before assuming it exists.

**To run the project → [`docs/RUNBOOK.md`](docs/RUNBOOK.md)**

---

## Status by workspace

| Workspace | Package | State | What is actually there |
|---|---|---|---|
| `apps/web` | `@pakcommerce/web` | 🟡 **Partial** | Next.js 16 App Router. Login and register use Supabase Auth; `/privacy` is public. **API-wired:** copilot, products (+ categories), orders table/detail/manual form, customers (list + 360 profile + notes), and the WhatsApp inbox (list, thread, customer panel, AI status strip, order approval, agent settings). **API-wired overview screens:** orders overview widgets, analytics, inventory, approvals, and settings. Logistics & courier shows an explicit not-available state (no courier backend yet); no mock data remains. |
| `apps/api` | `@pakcommerce/api` | 🟡 **Partial** | Express 5. Product & category CRUD, inventory adjustments/movements, orders (draft + confirm/cancel), customers (list, profile, notes, agent context), conversations (inbox, read, state transitions, mock inbound, order approval), sales-agent settings, streaming copilot chat, shared tool registry + `/api/v1/agent/*` service-to-service surface, and WhatsApp adapters (`meta`, `twilio`, `waha`, `simulator`). Seller scoping is enforced by RLS. See [`docs/api.md`](docs/api.md). |
| `apps/ml` | `@pakcommerce/ml` | 🟡 **Agent built** | FastAPI + LangGraph WhatsApp Sales Agent (`app/main.py`, `app/graph.py`, `app/intents.py`, `app/orders.py`, Postgres checkpointer) calling Express tools over HTTP. **No COD risk model, RAG, or courier scoring yet.** See [`apps/ml/README.md`](apps/ml/README.md). |
| `packages/shared` | `@pakcommerce/shared` | 🟢 **In use** | Zod contracts for products, categories, workspaces, inventory, orders, customers, conversations, and API envelopes. Used by `apps/api` and `apps/web`. |
| `packages/integrations` | `@pakcommerce/integrations` | 🟢 **Working** | Supabase client/admin factories + generated DB types. Used by both web and api. |
| `packages/ai` | `@pakcommerce/ai` | ⚪ **Empty stub** | Placeholder scripts only. |

### Database

Eighteen tables: `profiles`, `seller_profiles`, `workspaces`, `products`, `product_variants`,
`product_images`, `categories`, `copilot_chats`, `stock_movements`, `orders`,
`order_items`, `order_status_history`, `customers`, `customer_notes`, `conversations`,
`messages`, `ai_tool_calls`, `sales_agent_settings`.
Fourteen enums: `seller_verification_status`, `workspace_status`, `product_status`,
`product_variant_status`, `inventory_state`, `stock_movement_reason`, `order_status`,
`order_channel`, `order_payment_method`, `customer_note_kind`, `conversation_state`,
`message_direction`, `message_sender`, `message_status`.
Three views: `product_list_view`, `inventory`, `customer_summary`.

Stock lives on `product_variants` (on hand, reserved, threshold). `inventory` is a read-only
view over it, and `stock_movements` is the append-only history of every change.
`POST /api/v1/inventory/adjustments` changes stock and records the movement in one
transaction through the `adjust_stock` function. The copilot's stock tool goes through it
too. The product API does not yet, so stock set on product create or update still has no movement.

Draft/manual orders land through `POST /api/v1/orders`; confirmation deducts stock via
`POST /api/v1/orders/:id/transition` (`transition_order_status` + `sale` movements).
Every order is linked to a customer by a database trigger, keyed on the normalised phone
(`normalize_phone`), and `customer_summary` computes lifetime spend and order counts from
orders. WhatsApp conversations, messages, sales-agent settings, AI-placed orders
(`created_via = 'whatsapp_ai'`), and `ai_tool_calls` audit logs are all modelled.
Ship/return, store sync, and couriers **do not exist yet**.

✅ The schema is reproducible from source. `supabase/migrations/` holds every change and
`npx supabase db reset` rebuilds the whole database on an empty Postgres. Migrations are
append-only — see [`docs/supabase-setup.md`](docs/supabase-setup.md#migrations).

Every table carries RLS policies, so tenant isolation is enforced by the database rather than
by remembering a `where` clause on each query.

---

## Repository structure

```text
├── apps/
│   ├── web/                    # Next.js 16 seller dashboard (port 3000)
│   ├── api/                    # Express 5 backend (port 4000)
│   └── ml/                     # Python FastAPI + LangGraph sales agent (port 8000; ML models not started)
├── packages/
│   ├── shared/                 # Zod domain contracts (products, categories, workspaces, inventory, orders, customers, conversations)
│   ├── integrations/           # Supabase clients + generated DB types
│   └── ai/                     # AI/agent code (empty)
├── supabase/
│   ├── config.toml             # Supabase CLI config
│   └── migrations/             # Schema, append-only — the source of truth
├── docs/
│   ├── PROJECT_CONTEXT.md      # Vision, domain, principles, invariants
│   ├── RUNBOOK.md              # How to install and run  ← start here
│   ├── supabase-setup.md       # Supabase env + client usage
│   ├── ci-cd.md                # CI/CD guide
│   └── gitworkflow.md          # Branching + PR rules
├── scripts/
│   └── ci-local.sh             # Run full CI locally
└── package.json                # npm workspaces root
```

---

## Tech stack (as actually installed)

| Layer | Technology |
|---|---|
| Frontend | Next.js 16.2.12 (App Router, Turbopack), React 19.2.4, TypeScript 5 |
| Styling | Tailwind CSS v4, shadcn/ui, Radix UI, Recharts |
| UI behaviors | [UI SDK](https://github.com/vercel-labs/ui) (`@ui-sdk/core`, `@ui-sdk/react`) — accessible popup, selection, focus and typeahead behaviors for building new components. **Beta**, pinned to `0.1.0-beta.1`; upgrade deliberately |
| Backend | Node 22, Express 5.2.1, `tsx` for dev |
| Database / Auth | Supabase (PostgreSQL), `@supabase/ssr` |
| Validation | Zod 4 |
| ML / Sales Agent | Python 3.12, FastAPI, LangGraph, `langgraph-checkpoint-postgres`, ruff, pytest — *scikit-learn / SHAP not yet added* |
| Monorepo | npm workspaces (no Turborepo/Nx) |

Installed for the seller copilot: Vercel AI SDK, with Google, DeepSeek, OpenRouter, and Ollama providers. The chat falls back to a setup message when no provider key is set.

Installed for the WhatsApp Sales Agent: LangGraph (`apps/ml`) and WhatsApp adapters (`meta`, `twilio`, `waha`, `simulator`) in `apps/api`.

Planned but **not yet installed**: scikit-learn, SHAP, pgvector, Redis/BullMQ, courier SDKs.

---

## Quick start

Full instructions, prerequisites, environment variables, and troubleshooting are in **[`docs/RUNBOOK.md`](docs/RUNBOOK.md)**.

```bash
npm install
npm run dev
```

- Web → <http://localhost:3000>
- API → <http://localhost:4000/health>

> The root `npm run dev` script runs both web and api concurrently. You can also run each workspace separately with `npm run dev:web` or `npm run dev:api`. See the runbook.

---

## CI/CD

- **CI** runs on **every pull request** into `dev` or `main`, and on direct pushes to those branches: secret scan → install → lint → typecheck → test → build per workspace, a Python job (ruff + pytest) for `apps/ml`, and a database job that replays the migrations and runs the integration tests. Working on a branch with no PR yet? Run `npm run ci` locally, or trigger CI from the Actions tab.

### Test suite

| Command | Needs | Runs |
|---|---|---|
| `npm run test` | Node only | Unit tests in every workspace (`*.test.ts`): Zod contracts, mappers, copilot tools, web form and gating logic |
| `npm run test:integration` | `npx supabase start` | Database tests (`*.itest.ts`) in `packages/integrations` (schema, RLS isolation, stock, order lifecycle, copilot SQL guards) and `apps/api` (each API against a real database) |
| `npm run ci:ml` | Python 3.12 | `apps/ml` ruff + pytest |

CI runs all three on every pull request and lists each test on the run's summary page. Counts are not kept here; the CI summary is the source of truth.

Mock dashboard components are deliberately untested — a render test would assert that a constant equals itself. Add component tests when a page reads real data.

- **CD** builds artifacts on `main` (`.github/workflows/cd.yml`). Hosted deploys currently track `dev`: web deploys run through Netlify's Git integration (`netlify.toml`) and the API through a Render Blueprint (`render.yaml`, `autoDeployTrigger: checksPass`). `apps/ml` is not deployed yet. See [`docs/ci-cd.md`](docs/ci-cd.md).

> ✅ **CI is green.** `lint`, `typecheck`, `test` and `build` all pass. The production
> build failure previously recorded here (`InvariantError: Expected workStore to be
> initialized` while prerendering `/dashboard/account-settings`) was caused by
> `lucide-react` v1, which calls `createContext` at module scope without a `"use client"`
> directive and so breaks any React Server Component importing an icon. The dependency is
> pinned to `0.577.0`.

CI runs **one job per workspace**, so a failure in one member's area never hides another's.
Each job reports lint, typecheck, test and build separately, and every individual test is
listed on the run's summary page. Failing assertions are annotated inline on the pull
request diff.

Run the same checks locally before opening a PR:

```bash
npm run ci        # Node workspaces
npm run ci:ml     # Python (needs Python 3.12 + pip)
./scripts/ci-local.sh   # both
```

See [`docs/ci-cd.md`](docs/ci-cd.md).

---

## Git workflow

Never commit directly to `main` or `dev`. One task = one branch = one PR into `dev`.

```bash
git checkout dev && git pull origin dev
git checkout -b feature/sXX-tXXX-short-name-yourname
```

Full rules, commit format, and branch naming in [`docs/gitworkflow.md`](docs/gitworkflow.md).

---

## Team

| Member | Roll No | Area |
|---|---|---|
| Amina Batool | 2023-CS-624 | Frontend dashboard, seller screens, copilot UI, approval UI, analytics pages |
| Monis Hussain | 2023-CS-639 | Backend APIs, database design, auth, sync logs, store connectors |
| Talha Rana | 2023-CS-605 | WhatsApp AI agent, LangGraph workflow, Twilio webhooks, conversation memory, human handoff |
| Faizan | 2023-CS-622 | RAG pipeline, COD/risk model (Random Forest), data preprocessing, courier decision engine |

Supervisor: Ma'am Anam Iftikhar
