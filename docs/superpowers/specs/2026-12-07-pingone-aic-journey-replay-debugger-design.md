# PingOne AIC Visual Journey Replay & AI Debugger — Design Spec

- **Date:** 2026-12-07
- **Status:** Draft for Approval

---

## 1. Intent & Why

IAM engineers and Tier-2 support agents troubleshooting PingOne Advanced Identity Cloud (AIC) login, MFA, and recovery failures today must search raw JSON logs (`am-authentication` and `am-everything`) in ELK or AIC and mentally reconstruct which path a user took through complex 20–40+ node authentication journeys.

This project is a working proof of concept (and daily troubleshooting tool) built as a portable, Docker-first Next.js + PostgreSQL application (versioned on GitHub) with two goals:
1. **Daily utility:** Give the author—and any Ping engineer who wants to run `docker compose up` locally on their laptop—a genuinely useful troubleshooting console at zero hosting cost to the author, keeping tenant credentials and logs local.
2. **Product inspiration:** Show Ping engineers a realistic, security-credible reference tool they can deploy unchanged onto internal GCP/GKE Kubernetes or VMs (while remaining portable to Vercel + any hosted Postgres if a personal cloud preview is ever wanted), or productize natively inside the PingOne AIC Admin Console.

*(Scope pivot context: We originally explored an end-user login chatbot, then dropped it because well-designed journeys guide end users directly in the UI, enterprise customers such as Optum/UnitedHealthcare already run unified enterprise support assistants, and pre-auth account lookups introduce unnecessary enumeration risk. Moving the visual replay and AI debugger behind an authenticated console for IAM engineers and Tier-2 support agents eliminates pre-auth risk and solves a sharper, universal pain point.)*

---

## 2. Goals, Non-Goals, and Anti-Goals

### Goals
- Docker-first Next.js App Router (TypeScript, `output: 'standalone'`) + PostgreSQL 16 (using `JSONB` for journey graphs and node configs), packaged with a `Dockerfile` and `docker-compose.yml` supporting both `linux/arm64` (Apple Silicon Mac development) and `linux/amd64` (GCP/GKE deployment).
- Portable Postgres-backed authentication with first-run `iam_engineer` admin bootstrap (for frictionless local `docker compose up` without an SMTP server) plus invite-only user onboarding for shared/GKE deployments.
- Dynamic multi-tenant management in the UI (`iam_engineer` role) with server-side encrypted AIC credentials, SSRF protection, an active toggle, and dev-tenant spin-up/spin-down scheduling awareness (handling `502 Bad Gateway` sleeping/warming dev tenants gracefully with zero background polling).
- Role-based access control (RBAC) enforcing two distinct roles: `iam_engineer` and `tier2_support`.
- On-demand search by `username` (or email, `trackingId`, or `transactionId`) and time window against PingOne AIC `/monitoring/logs` behind a clean `LogProvider` interface—requiring **zero edits to existing journeys** and zero continuous log-ingestion database bloat.
- Clickable **Journey Runs** list showing `treeName`, start time, duration, terminal state (`Success`, `Failure`, `Abandoned`), and last/failing node.
- Exact visual PingOne AIC Journey Editor canvas rendered in React Flow using the tree JSON's real `(x, y)` coordinates, `connections` (keyed by outcome), and `staticNodes` (`startNode`, Success `70e691a5-1e33-4ac3-a356-e7b6d60d92e0`, Failure `e301438c-0bd0-429c-ab0c-66126501069a`), with `PageNode` child inspection and `InnerTreeEvaluatorNode` nested-journey drill-down.
- Path overlay (highlighted nodes & edges, `nodeOutcome` labels, step numbers `#1`, `#2`, …, loop counts `×N`, per-node duration deltas, stop/failure markers) and a bottom step-through replay scrubber.
- **Node Inspector** showing node config, outcomes, correlated `am-authentication` + `am-everything` log entries, and (for `iam_engineer` only) decoded JS/Groovy `ScriptedDecisionNode` source code.
- Live, read-only, ephemeral **User Account & MFA Snapshot** drawer showing IDM profile summary (`userName`, `mail`, `accountStatus`, lock/expiry flags) and AM 2FA devices (`webauthn`/passkeys, `oath`/TOTP, `push`, `bound` — device name, type, created/last-used timestamps; never raw secrets/key material).
- Side-by-side **AI Debugger** (Vercel AI SDK) seeded with the active run's trace, correlated errors, and user MFA summary, plus read-only role-gated inspection tools and quick prompts.
- Immutable zero-plaintext-PII support-lookup audit log in Postgres.

### Non-Goals (v1)
- No end-user-facing login chatbot or custom Ping Orchestration SDK login UI.
- No OIDC/SSO federation into the debugger app (local Postgres-backed auth with first-run bootstrap + invite-only links is sufficient; federation via AIC is understood as a straightforward enterprise addition).
- No continuous OTLP log streaming or storing all tenant logs in Postgres.
- Strictly **read-only** against PingOne AIC (no editing journeys/scripts, no unlocking users, no deleting/resetting MFA devices).
- No PingIDM live user-profile sync into Postgres.
- No PingOne Protect integration in v1.
- No server-side PII scrubbing/pseudonymization before LLM calls in v1 (engineers need to see real troubleshooting details; enterprise adopters can insert a redaction middleware layer if required by policy).
- No live ELK/Splunk connector or offline Frodo bundle upload in v1 (deferred via `LogProvider` to phase 2).

### Anti-Goals
- **Glaring security flaws:** Open self-signup, exposing Service Account JWKs or Log API secrets to the browser, SSRF against internal/private IPs via dynamic tenant URLs, leaking proprietary script source or raw `am-everything` payloads to `tier2_support`, mutating AIC tenant state, or persisting plaintext end-user PII in Postgres.
- **Requiring journey edits:** Must never require inserting custom telemetry nodes or Configuration Provider wrappers into AIC journeys.
- **Background polling of sleeping tenants:** Never periodically hit sleeping/inactive dev tenants in the background.
- **Unrecognizable graph layouts:** Never replace the real AIC Journey Editor `(x, y)` layout with an arbitrary auto-layout.

---

## 3. Constraints

- **Stack & Packaging:** GitHub, Docker (`Dockerfile` using Next.js `output: 'standalone'` + `docker-compose.yml` running the Next.js app and PostgreSQL 16), standard `DATABASE_URL` Postgres (zero cloud-vendor lock-in), and BYO LLM API key via environment variables so each engineer or team brings their own provider key (e.g., Gemini, Vertex AI, OpenAI, or Anthropic).
- **Network reachability:** Public PingOne AIC Management (`/am`, `/openidm`) and Log (`/monitoring/logs`) APIs are reachable directly from local Docker containers and internal GCP/GKE clusters—and running in local Docker also works automatically inside corporate VPNs if a tenant ever enforces IP allowlisting.
- **Sleeping / hibernating dev tenants:** Dev tenants (e.g., `openam-chico.forgeblocks.com`, scheduled Mon–Fri `06:45`–`16:00` `America/Los_Angeles`, taking ~20 minutes to warm up) return `502 Bad Gateway` while asleep or starting up. The app must never background-poll and must treat `502`/`503`/connect timeouts as an expected *"Tenant Asleep / Warming Up"* state rather than invalid credentials.
- **PingOne AIC `/monitoring/logs` limits:**
  - `beginTime` to `endTime` span must be `<= 24` hours per API request (wider ranges must be chunked server-side into `<= 24h` slices).
  - Page size cap of 1,000 results per response; paginate via `_pagedResultsCookie` with a safety ceiling.
  - 30-day log retention in AIC.
  - Multi-step journeys produce a new `transactionId` on each HTTP callback round-trip, whereas `trackingIds` remains consistent across the full login attempt.
  - `am-everything` contains mixed plaintext and JSON payloads.
- **Credentials per tenant (server-only, read-only usage):**
  - Service Account (JWT bearer grant, RFC 7523) with `fr:am:*` and `fr:idm:*` scopes.
  - Log API Key & Secret (`x-api-key`, `x-api-secret`).
- **Prompt-injection hygiene:** Treat log messages, usernames, and script comments as untrusted data in LLM prompts; expose only strictly read-only tools to the AI agent; enforce the caller's RBAC role inside every server tool.

---

## 4. Approaches Considered

### Product & Data Integration Approaches
1. **Approach 1: Live AIC Pull + Visual Replay + AI Debugger (Picked):** On-demand two-pass `/monitoring/logs` pull behind `LogProvider`, live journey/script fetch cached (non-PII) in Postgres, React Flow exact-coordinate canvas, on-demand live user/MFA lookup, and AI Debugger side panel. *Picked because it requires zero journey edits, avoids log-storage bloat, works on any AIC tenant immediately, and makes the strongest live demo for Ping engineers.*
2. **Approach 2: Live AIC Pull + ELK / Raw JSON Drop-In from Day One (Deferred to Phase 2):** Same as Approach 1 plus immediate Kibana/ELK JSON ingestion. *Deferred via the `LogProvider` boundary to keep v1 focused.*
3. **Approach 3: Offline / `frodo`-Export Debugger (Dropped):** Upload exported journeys and logs with no live AIC credentials in the backend. *Dropped because losing one-click username/time-range search and live MFA/passkey lookup weakens both daily utility and the Ping pitch.*

*(Earlier alternatives also ruled out: an end-user login chatbot, wiring Ping's Admin `aic-remote-mcp-server` directly into user flows due to its admin PKCE auth and broad write blast radius, and wrapping every journey node with Configuration Provider/telemetry nodes because Config Provider only wraps static-outcome nodes and adds latency to every login.)*

### Deployment & Stack Decision
1. **Docker-first Next.js (`output: 'standalone'`) + standard PostgreSQL 16 (Picked):** Any Ping engineer can run `docker compose up` locally at zero cost to the author; the exact same image deploys to GCP/GKE + Cloud SQL or VMs, stays portable to Vercel + any hosted Postgres if desired, uses Postgres `JSONB` natively for nested journey graphs, and runs in a standard Node container without serverless timeout ceilings.
2. **Vercel + Supabase Cloud (Dropped):** Risks personally subsidizing hosting and LLM costs for 100+ Ping engineers and creates Supabase Auth/RLS rework when deploying internally to GCP/GKE.
3. **Single-container Docker + SQLite (Dropped):** Simple for a single laptop, but does not scale cleanly to multi-replica GKE deployments without migrating to Postgres later.

---

## 5. Decided Architecture & Core Behavior

### 5.1 Authentication & RBAC (Portable Postgres-Backed Auth)
- Self-signup is disabled.
- Portable Postgres-backed authentication (e.g., Better Auth or Auth.js storing users and sessions in Postgres):
  - **First-run bootstrap:** On a fresh local Docker instance with zero users, the setup screen lets the initial user create the first `iam_engineer` admin account without requiring an SMTP server.
  - **Invite-only onboarding:** Subsequent users join only via admin-generated invite tokens/links with a pre-assigned role (`iam_engineer` or `tier2_support`).
- Every API route, Server Action, and AI tool checks the caller's session and role server-side:

| Capability | `iam_engineer` | `tier2_support` |
|---|---|---|
| Tenant CRUD, credentials & schedule config | Yes | No |
| User invite generation & role management | Yes | No |
| Journey/script cache sync & manual refresh | Yes | No |
| Search runs by user / ID / time window | Yes | Yes |
| Visual Journey Replay canvas & path overlay | Yes | Yes |
| Live User Account & MFA Snapshot | Yes | Yes |
| Node config, outcomes & step timing | Yes | Yes |
| `ScriptedDecisionNode` source code | Yes | **No** (redacted) |
| Raw `am-everything` debug payloads | Yes | **No** (redacted) |
| AI Debugger chat | Full tools | Summary tools only (no script source or raw debug payloads) |

- For `tier2_support`, server-side context builders and AI tools strip script source code and raw internal stack traces so the assistant returns plain-English root-cause explanations and safe remediation guidance without exposing proprietary scripts.

### 5.2 Dynamic Multi-Tenant Management & Dev-Tenant Scheduling
- `iam_engineer` users manage AIC tenants in a Tenant Settings UI:
  - **Connection fields:** Display name, tenant FQDN, realm (`alpha`, `bravo`, or custom), Service Account ID + JWK private key, Log API key + secret, optional schema overrides (`managedUserObject`, `usernameAttribute`, `emailAttribute`), and an `is_active` toggle.
  - **Schedule fields (optional, mirroring AIC dev tenant scheduling):** `schedule_enabled`, `only_spin_down`, `idle_sleep`, `weekdays` (Mon–Fri), `spin_up_time`, `spin_down_time`, `timezone` (e.g., `America/Los_Angeles`), `weekend_spin_down_days`, and `warmup_minutes` (default `20`).
- **Encryption at rest:** Service Account JWK private keys and Log API secrets are encrypted server-side before storing in Postgres using AES-256-GCM envelope encryption keyed by a server-only `TENANT_ENCRYPTION_KEY` environment variable. Secrets are write-only in the UI—never returned to the browser after save.
- **SSRF protection:** Tenant FQDNs are validated server-side before any outbound call: HTTPS only, strict hostname syntax validation (plus optional allowed domain suffix configuration), and DNS/IP checks rejecting loopback, RFC1918 private ranges, link-local, and cloud metadata IPs.
- **Zero polling & graceful sleeping state:** Schedule status badges (`Active`, `Scheduled Asleep`, `Warming Up`, `Paused`) are computed locally from the saved schedule and current time in the tenant's timezone without network calls. If an on-demand request receives `502 Bad Gateway`, `503`, or a connect timeout, the UI displays a clear, non-alarming *"Tenant appears asleep or warming up (~20 min after spin-up)"* banner with a manual **Retry / Test Connection** button while still permitting offline inspection of already-cached journey graphs.

### 5.3 Two-Pass On-Demand Log Correlation (`LogProvider` -> `AicLogProvider`)
- Define a `LogProvider` interface (`searchRuns`, `getRunTrace`, `getCorrelatedDebugLogs`) cleanly separating log retrieval from the UI and AI layers so ELK, Splunk, or Ping's internal log store can plug in later without refactoring the app.
- **`AicLogProvider` flow:**
  1. **User resolution (when searching by username/email):** Query `GET /openidm/managed/<managedUserObject>?_queryFilter=<usernameAttr> eq "<q>" or <emailAttr> eq "<q>"` to resolve both `userName` and `_id`. (Bypassed when searching directly by `trackingId` or `transactionId`.)
  2. **Pass 1 (Run discovery):** Query `/monitoring/logs?source=am-authentication` across `<= 24h` chunks using `1h` / `6h` / `24h` / `72h` presets (plus custom ranges up to **7 days** in v1, taking advantage of the container runtime having no serverless timeout ceiling), filtering on `/payload/principal` (or direct `trackingId`/`transactionId`) and paginating via `_pagedResultsCookie` with a safety cap. Group matching events by `trackingIds` into ordered **Journey Runs** (`treeName`, start/end timestamps, duration, `Success` / `Failure` / `Abandoned`, and stop/failing node).
  3. **Pass 2 (On run selection):** Query `am-authentication` for all events sharing the selected run's `trackingId` (capturing early pre-username nodes executed before `principal` was populated) and query `am-everything` for the run's `transactionId`s to correlate script `logger.error` entries and exceptions to specific journey steps.

### 5.4 Journey Graph & Script Loader (Non-PII Postgres Cache)
- Fetch tree JSON from `/am/json/realms/root/realms/<realm>/realm-config/authentication/authenticationtrees/trees/<treeName>`, individual node configurations (`PageNode` child node lists, `ScriptedDecisionNode` script UUIDs, `InnerTreeEvaluatorNode` target tree names), and base64-decoded script source from `/am/json/realms/root/realms/<realm>/scripts/<scriptId>`.
- Cache non-PII journey graphs, node configs, and decoded scripts as `JSONB` in Postgres keyed by `(tenant_id, realm, tree_name, rev)` with a manual **Sync / Refresh** action available to `iam_engineer`.

### 5.5 Visual Journey Replay Canvas (React Flow)
- Renders `staticNodes` (`startNode`, Success `70e691a5-1e33-4ac3-a356-e7b6d60d92e0`, Failure `e301438c-0bd0-429c-ab0c-66126501069a`) and all tree `nodes` at their exact `(x, y)` coordinates with outcome-labeled edges from `connections`.
- Overlays the selected run's trace:
  - Color-coded node & edge highlights (green = completed/success, amber = retried/looped, red = failed or abandoned stop node, dimmed = untraversed).
  - Step sequence badges (`#1`, `#2`, …), loop count badges (`×N`), and per-node duration deltas.
  - Bottom step-through **replay scrubber** to walk forward/backward through the user's exact execution order.
- Clicking any node opens the **Node Inspector** (node config, outcomes, correlated logs, and role-gated script source). Clicking an `InnerTreeEvaluatorNode` drills into the nested journey overlaid with its sub-trace.

### 5.6 Live User Account & MFA Snapshot (Read-Only, Ephemeral)
- Fetched live on demand for the inspected user and **never persisted to Postgres**:
  - IDM user summary: `userName`, `mail`, `accountStatus`, and lock/expiry attributes.
  - AM 2FA devices: `GET /am/json/realms/root/realms/<realm>/users/<userId>/devices/2fa/{webauthn,oath,push,bound}` returning only safe diagnostic metadata (device name, factor type, created/last-used timestamps—never raw public-key blobs, secrets, or recovery codes).

### 5.7 AI Debugger Side Panel
- Streaming chat powered by the Vercel AI SDK (configured via BYO LLM provider/key env vars), seeded with the active run's structured trace, correlated error summary, and user MFA snapshot (no PII scrubbing in v1; enterprise deployments can wrap this layer with a redaction filter later).
- Server-side read-only tools filtered by the caller's role:
  - `get_node_script_source` (`iam_engineer` only)
  - `get_node_config`
  - `get_step_logs` (returns raw `am-everything` payloads to `iam_engineer`; filtered summaries to `tier2_support`)
  - `get_user_mfa_devices`
  - `list_other_runs_for_user`
- Includes one-click quick prompts (*"Why did this fail?"*, *"Explain failing node script"*, *"Check MFA/passkey mismatch"*, *"Draft support summary"*).

### 5.8 Lookup Audit Trail (Zero Plaintext End-User PII)
- Immutable Postgres `audit_logs` table recording every engineer/support lookup: `actor_user_id`, `actor_role`, `tenant_id`, `action`, `target_hash` (SHA-256 of queried username/email), non-PII `tracking_id` / `tree_name`, and `created_at`.

---

## 6. Calls Settled by the Designer (Please Review)

1. **Target AIC schema defaults:** Default to out-of-the-box `<realm>_user`, `userName`/`mail`, and native `accountStatus`/lockout attributes, while allowing optional per-tenant overrides in the Tenant Settings UI for custom schemas.
2. **Maximum log lookback window (v1):** Provide `1h / 6h / 24h / 72h` presets and allow custom ranges up to **7 days** (chunked into `<= 24h` AIC requests), taking advantage of the Docker Node runtime having no serverless function timeout ceiling.
3. **Zero-plaintext-PII lookup audit trail:** Record engineer/support lookups in Postgres `audit_logs` using SHA-256 hashes of queried usernames/emails plus non-PII `tracking_id`/`tree_name`, preserving enterprise auditability without persisting plaintext end-user PII.

---

## 7. Left to the Builder

- Styling system, UI component library (e.g., Tailwind CSS, shadcn/ui, `@xyflow/react`), and code syntax highlighter.
- Exact Postgres ORM/migration tooling (e.g., Drizzle ORM or Prisma + SQL migrations) and Postgres-backed auth library choice (e.g., Better Auth vs. Auth.js).
- Exact LLM model/provider configuration via the Vercel AI SDK (`@ai-sdk/*`).
- Direct lightweight TypeScript AIC REST client (using `jose` for RFC 7523 Service Account JWTs) vs. wrapping `frodo-lib`.
- Exact AES-256-GCM encryption helper implementation and HTTP retry/backoff tuning.
- Optional synthetic fixture/demo dataset mode for developing and demonstrating the UI when a dev tenant is asleep.
