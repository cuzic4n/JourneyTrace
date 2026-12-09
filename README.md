# JourneyTrace — AIC Journey Replay & Debugger

[![Build & Push Multi-Arch Docker Image](https://github.com/cuzic4n/JourneyTrace/actions/workflows/docker-publish.yml/badge.svg)](https://github.com/cuzic4n/JourneyTrace/actions/workflows/docker-publish.yml)
![Docker Multi-Arch](https://img.shields.io/badge/docker-amd64%20%7C%20arm64-blue)

An open-source, Docker-first visual authentication debugger for **PingOne Advanced Identity Cloud (AIC)** journeys. Built for IAM Engineers and Tier-2 Support analysts to search authentication runs, correlate `am-authentication` and debug logs across all 21 AIC log sources, replay exact journey topologies step-by-step (including nested inner trees), inspect live user/directory/MFA device state tied to the active run, diff runs side-by-side, and troubleshoot failures with an RBAC-guarded AI Debugger.

---

## Quickstart with Docker Compose (Mac & Linux)

The container images (`cuzic4n/journeytrace`, `node:24-alpine`, and `postgres:16-alpine`) support both **macOS Apple Silicon (`linux/arm64`)** and **Linux (`linux/amd64`)**.

### Option A — Run from Docker Hub (Fastest, No Clone Required)

Download the prebuilt Compose file and sample env, and auto-generate your two 32-byte keys into `.env`:

```bash
mkdir journeytrace && cd journeytrace
curl -fsSLO https://raw.githubusercontent.com/cuzic4n/JourneyTrace/main/docker-compose.prebuilt.yml
curl -fsSL https://raw.githubusercontent.com/cuzic4n/JourneyTrace/main/.env.example -o .env
sed -i.bak \
  -e "s/^TENANT_ENCRYPTION_KEY=$/TENANT_ENCRYPTION_KEY=$(openssl rand -hex 32)/" \
  -e "s/^SESSION_SECRET=$/SESSION_SECRET=$(openssl rand -hex 32)/" \
  .env && rm -f .env.bak
```

*(Optional: edit `.env` to add `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY` if you want to enable the AI Debugger.)*

Start the containers:

```bash
docker compose -f docker-compose.prebuilt.yml up -d
```

*(Or pull the multi-arch image standalone with `docker pull cuzic4n/journeytrace:latest`.)*

### Option B — Build Locally from Source

Clone the repo and auto-generate your two 32-byte keys into `.env`:

```bash
git clone https://github.com/cuzic4n/JourneyTrace.git && cd JourneyTrace
cp .env.example .env
sed -i.bak \
  -e "s/^TENANT_ENCRYPTION_KEY=$/TENANT_ENCRYPTION_KEY=$(openssl rand -hex 32)/" \
  -e "s/^SESSION_SECRET=$/SESSION_SECRET=$(openssl rand -hex 32)/" \
  .env && rm -f .env.bak
```

Build and start the containers:

```bash
docker compose up -d --build
```

### Verify Health & Open App

```bash
curl -sf http://localhost:3000/api/health
# {"ok":true,"db":"connected"}

curl -sf http://localhost:3000/api/auth/me
# {"authenticated":false,"needsBootstrap":true,"user":null}
```

Open **http://localhost:3000** in your browser.

### Environment Variables Reference

| Variable | Required | Description |
| --- | --- | --- |
| `TENANT_ENCRYPTION_KEY` | **Yes** | 32-byte key (64 hex chars or base64) used for AES-256-GCM encryption of tenant JWKs and Log API secrets. |
| `SESSION_SECRET` | **Yes** | 32-byte random secret reserved for deployment secret parity alongside PostgreSQL-backed 256-bit hashed sessions. |
| `AI_PROVIDER` | No | `google` (default), `openai`, or `anthropic`. |
| `AI_MODEL` | No | Optional default model override (defaults: `gemini-4-hydrogen`, `gpt-4.1-mini`, `claude-sonnet-4-5`). Live switchable in the AI Debugger UI. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | For AI (`google`) | API key when using Google Gemini models. |
| `OPENAI_API_KEY` | For AI (`openai`) | API key when using OpenAI models. |
| `ANTHROPIC_API_KEY` | For AI (`anthropic`) | API key when using Anthropic models. |
| `AUDIT_HASH_TARGETS` | No | `false` (default) records plaintext lookup targets in `audit_logs`; set `true` to SHA-256 hash target identifiers. |
| `TENANT_ALLOWED_DOMAIN_SUFFIXES` | No | Optional comma-separated allowlist of allowed AIC host suffixes (e.g. `forgeblocks.com,id.company.com`) for SSRF hardening. |
| `COOKIE_SECURE` | No | Optional `true`/`false` override for session cookie `Secure` flag (auto-detected from HTTPS / `x-forwarded-proto`; set `true` behind TLS termination). |
| `TRUST_PROXY_HEADERS` | No | `false` (default) ignores `X-Forwarded-*` and `X-Real-IP` headers to prevent host/IP spoofing. Set `true` only behind a trusted reverse proxy / load balancer (and set `APP_BASE_URL` for OIDC & CSRF origin checks). |
| `JOURNEYTRACE_IMAGE` | No | Image tag for `docker-compose.prebuilt.yml` (defaults to `cuzic4n/journeytrace:latest`). |
| `APP_BASE_URL` | For OIDC | External base URL of JourneyTrace (e.g. `https://journeytrace.example.com`) used for OIDC redirect URIs and CSRF origin verification behind reverse proxies. |
| `OIDC_ISSUER_URL` | For OIDC | OpenID Connect issuer URL (enables SSO button on `/login` alongside `OIDC_CLIENT_ID` & `OIDC_CLIENT_SECRET`). |
| `OIDC_CLIENT_ID` / `OIDC_CLIENT_SECRET` | For OIDC | Confidential OIDC client credentials (uses PKCE `S256` and `client_secret_post` at the token endpoint). |
| `OIDC_SCOPES` | No | OIDC scopes requested at authorize (default: `openid profile email`). |
| `OIDC_GROUPS_CLAIM` | No | ID token / UserInfo claim containing group memberships (default: `groups`). |
| `OIDC_ENGINEER_GROUPS` / `OIDC_SUPPORT_GROUPS` | No | Comma-separated IdP group names mapped to `iam_engineer` and `tier2_support`. |
| `OIDC_DEFAULT_ROLE` | No | Fallback role when no mapped group matches: `tier2_support` (default), `iam_engineer`, or `deny`. |
| `OIDC_PROVIDER_LABEL` | No | Custom SSO button label on `/login` (default: `Single Sign-On (OIDC)`). |

---

## Feature Highlights

### Visual Journey Replay & Inner-Tree Navigation
- **Interactive React Flow Canvas:** Renders your synced AIC authentication tree with per-outcome handles matching AIC Studio, draggable nodes with obstacle-aware edge routing, rolled-up `PageNode` collector badges, and compact step badges inside `InnerTreeEvaluatorNode` sub-trees.
- **Step-by-Step Replay Scrubber:** Walk `Prev` / `Next` or play through every step while automatically drilling down into nested `InnerTreeEvaluatorNode` sub-trees and returning cleanly to the parent flow.
- **Latency & Bottleneck Heatmap:** Toggle **Latency Heatmap** on the canvas to highlight slow nodes by tier (`moderate`, `slow`, `critical`) and inspect the **Slowest** step breakdown with `% of total run` and one-click jump in the scrubber.
- **Side-by-Side Run Comparison:** Click **Compare** on any run card or in the scrubber to align a baseline run and target run step-by-step, highlighting the exact first divergence node/outcome, step deltas, and duration deltas.
- **Shareable Deep-Links & Ticket Summary:** Syncs selected tenant, realm, run, and step to the URL (`?tenant=...&realm=...&run=...&step=...`) with a one-click **Copy Link** button, plus a one-click **Copy Ticket** button that builds a redacted Markdown incident report for Jira, ServiceNow, or Slack.
- **Run Identity & Sync Awareness:** Displays the full `trackingId` in the run list and top bar, highlights the active `Viewing` / `Loading…` run, and dims/overlays the canvas while switching traces so large trees never leave stale state unflagged.
- **Persistent Light / Dark / System Theme:** Toggle between **Light**, **Dark**, and **System** directly from the workbench header, settings pages, or sign-in screens with zero flash on reload.
- **Site-Wide Seasonal Themes & Journey Login Backdrop (`/settings/theme`):** Custom JourneyTrace vector branding, an authentication journey canvas backdrop behind the sign-in card, and an IAM Engineer **Site Theme** control center with 5 site-wide themes (**Classic**, **Christmas** default, **New Year's 2027**, **Halloween**, **Thanksgiving**) plus toggleable ambient effects — paired seamlessly with each user's **Light / Dark / System** mode.
- **Transaction Log Fallback:** If a tree definition cannot be fetched or synced yet, JourneyTrace still reconstructs and displays the correlated step-by-step transaction logs.

### Failure Unwinding & Runtime Exception Surfacing
- **Unwound Jump to Failure:** When a run ends in failure — even when a sub-tree failure routes back to the root `Failure` node — **Jump to Failure** unwinds through nested `InnerTreeEvaluatorNode` frames directly to the originating failing decision node and outcome (e.g., `PushResultVerifierNode` → `FALSE`).
- **Runtime Log Exceptions:** Detects `ERROR` / script exception events in correlated debug logs (even when caught cleanly so the journey still completes) and surfaces them across canvas nodes, inner-tree badges, the scrubber (**Jump to Exception**), the Node Inspector, and the AI Debugger context.

### Smart Run Search, Live Tail, Error Search & Saved Views
- **Flexible Run Lookup:** Search by **User, Email, or Transaction ID** (supporting Auto-detect for usernames, emails, bare/wildcard UUIDs, tracking IDs, and browser DevTools `x-forgerock-transactionid` headers), filter by **Status** (`All` / `Failed` / `Abandoned` / `Success`), or leave blank to browse recent runs across `15m`, `30m`, `1h`, `6h`, and `24h` presets (defaulting live tenants to `15m`).
- **Full-Text Error Search:** Use **Error / Log Text** (e.g. `TypeError`, `403`, `timeout`) to search debug log payloads/messages/exceptions via `/monitoring/logs` and correlate matching `transactionId`s back to their authentication runs.
- **Live Tail & Saved Views:** Toggle **Live Tail** to auto-poll every 10s with `New` run badges while testing active journeys, and bookmark common filter sets under **Saved Views** per tenant.
- **Reliable 6h / 24h Discovery:** Pushes **Journey Filter** (`treeName`) down into AIC's `_queryFilter` (`entries/info/treeName` & `entries/moduleId`) and slices blank-query discovery progressively newest-first (`1h → 2h → 3h → 6h → 12h`), preventing AIC's oldest-first pagination from filling `6h`/`24h` windows with older background events.
- **Multi-Realm Switching:** Configure additional realms per tenant (`alpha`, `bravo`, etc.) in **Tenants** and switch realms directly in the workbench without duplicating credentials.
- **Signal-to-Noise Cleanup:** Filters platform-internal journeys such as `FRServiceAccountInternal` and non-journey `Unknown` / service-client auth noise (such as `RCSClient` and `autoid-resource-server`) out of default search results and merges overlapping tracking IDs cleanly into unified runs.
- **All 21 AIC Log Sources:** `am-authentication` is always-on for Pass 1 run discovery; `am-everything` is enabled by default for deep debug correlation, with `idm-everything` opt-in and every other AM, IDM, Platform/IGA, and Web Services source selectable in the top bar.
- **Live Activity & Copy Debug:** Real-time activity strip tracks every AIC API query with timing, plus a one-click **Copy Debug** button that captures a sanitized diagnostic snapshot JSON for sharing or bug reports.

### Live User, Directory & MFA Device Inspector (Trace-Correlated)
- **Ephemeral IDM, Directory & AM 2FA Inspection:** Query live user lockout, expiration, **Directory Context** (organizations, roles, and groups with UUIDs automatically translated into readable display names, safe profile attributes, and active AM session count), and enrolled `WebAuthn / Passkey`, `OATH TOTP`, `PingOne Push`, and `Bound Device` records directly from IDM & AM without writing user profiles to PostgreSQL; raw public keys, shared secrets, passwords, and recovery codes are stripped server-side.
- **MFA Activity in Current Run:** Summarizes every MFA step executed in the loaded trace with outcome pills, click-to-jump `Step #` links back to the canvas, and **Enrollment mismatch** alerts when a journey attempts a factor for which the user has 0 enrolled devices.
- **Three-Tier Device Highlighting:** Guards on principal identity (hiding highlights if you inspect a different user) and flags matching devices with honest confidence badges:
  1. **Exact Log Match (`exact_log`):** Device UUID found in correlated debug logs (`Used in this run` / `Registered in this run` / `Failed in this run`).
  2. **Timestamp + Factor Match (`timestamp_factor`):** Matching factor node executed and the device's `lastUsedAt` (or `createdAt` for registration nodes) falls within the run window.
  3. **Factor-Level Fallback (`factor_only`):** Honest factor-level badge when `lastUsedAt` was later overwritten on historical runs or did not update on a denied push.

### RBAC-Guarded AI Debugger
- **Bring-Your-Own LLM (Vercel AI SDK v6):** Supports `google` (Gemini), `openai`, and `anthropic` with a live model switcher inside the panel (`gemini-4-hydrogen` default, plus `gemini-4-argon`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.5-flash-lite`, or configured provider models).
- **Interactive Side Panel:** Markdown rendering, drag-to-resize width, full-screen toggle, and grouped read-only inspection tools (`get_run_summary`, `get_trace_steps`, `get_step_logs`, `get_node_definition`, `get_node_script_source`, `get_user_mfa_snapshot`).

---

## Architecture, RBAC & Security

- **Stack:** Next.js 16 (App Router, Standalone), React 19, TypeScript, Tailwind CSS v4, React Flow (`@xyflow/react`), PostgreSQL 16 + Drizzle ORM, Vercel AI SDK v6, Vitest (47 test files, 288 tests).
- **Container Startup:** Single self-contained `Dockerfile` (`node:24-alpine`) paired with PostgreSQL 16 (`docker-compose.yml`). On container boot, `docker-entrypoint.sh` executes `scripts/migrate.mjs` to apply `drizzle/*.sql` before launching `server.js`.
- **Role-Based Access Control (RBAC):**
  - `iam_engineer`: Full administrative access — manage AIC tenants, additional realms & schedules (`/settings/tenants`), configure Corporate SSO (`/settings/sso`), invite users and promote/demote team member roles between `tier2_support` and `iam_engineer` with last-admin protection (`/settings/users`), customize site-wide seasonal themes (`/settings/theme`), view audit logs (`/settings/audit`), sync journey trees, and view decoded `ScriptedDecisionNode` source & raw diagnostic payloads.
  - `tier2_support`: Operational troubleshooting — search runs, replay journeys, inspect user/MFA state, and use the AI Debugger with server-side redaction (script source code, raw diagnostic payloads, and tenant secrets are stripped before reaching the browser or LLM tools).
- **OIDC / Corporate SSO Login (`/settings/sso` or `.env`):** Optional PKCE (`S256`) OpenID Connect login (`/api/auth/oidc/login` + `/api/auth/oidc/callback`) mapping IdP group claims (`OIDC_ENGINEER_GROUPS`, `OIDC_SUPPORT_GROUPS`) directly to `iam_engineer` and `tier2_support`. Configurable either via `.env` variables for automated deployments or live in the **SSO / OIDC** (`/settings/sso`) Admin UI (with AES-256-GCM encrypted client secret and one-click fallback to `.env`).
- **Encrypted Multi-Tenant Secrets:** PingOne AIC Service Account JWKs and Log API secrets are encrypted at rest with AES-256-GCM (`TENANT_ENCRYPTION_KEY`) and are write-only via API/UI.
- **HTTP Security Headers (`next.config.ts`):** Disables `X-Powered-By` and enforces `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy` (`camera=(), microphone=(), geolocation=()`), and `Content-Security-Policy` (`frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'`).
- **CSRF Origin Guard (`src/proxy.ts`):** Next.js Proxy validates mutating `/api/*` requests (`POST`, `PUT`, `PATCH`, `DELETE`), rejecting `Sec-Fetch-Site: cross-site`, opaque `null`, or mismatched `Origin` headers with `403 CSRF_ORIGIN_MISMATCH`.
- **Auth Rate Limiting & Request Bounds:** Sliding-window rate limits (`429` + `Retry-After`) protect `/api/auth/login` (per-IP and per-account), `/api/auth/accept-invite`, and `/api/auth/bootstrap`, while `/api/ai/debug` caps conversation history at 60 messages per request.
- **SSRF, OIDC & Proxy Hardening:** Outbound AIC and OIDC requests enforce HTTPS-only DNS/IP validation (blocking private/loopback IP ranges, including OIDC `userinfo_endpoint`, plus optional `TENANT_ALLOWED_DOMAIN_SUFFIXES`), disable automatic redirects (`redirect: 'error'`) on OIDC fetches, reject OIDC accounts where `email_verified: false` to prevent account takeover, and ignore forwarded proxy headers (`X-Forwarded-*`, `X-Real-IP`) unless `TRUST_PROXY_HEADERS=true` is explicitly set. Session cookies use PostgreSQL-backed 256-bit SHA-256 hashed tokens.
- **Localhost-Only Database Binding:** `docker-compose.yml` binds PostgreSQL to `127.0.0.1:5432:5432` by default so the database port is not exposed on external network interfaces.
- **Immutable Audit Trail (`/settings/audit`):** Records authentication, tenant admin, journey sync, run lookup, trace inspection, user snapshot, and AI debug events in `audit_logs`. Target identifiers (`username`, `mail`, `userId`) are stored in plaintext by default for easier troubleshooting, or normalized and SHA-256 hashed when `AUDIT_HASH_TARGETS=true`.
- **Built-in Demo Sandbox & Onboarding:** Ships with an offline `Demo Sandbox (Synthetic)` tenant and a dismissible first-run onboarding cue to guide connecting your first live AIC tenant.

---

## First-Run Setup & Demo Sandbox Walkthrough

1. **Bootstrap the Initial Admin (`/setup`):**
   - On first launch (when the `users` table is empty), `/` redirects to `/setup`.
   - Create your initial **IAM Engineer** administrator account (no SMTP server required).
   - Once created, `/setup` locks automatically. Additional team members can be invited from **Users & Invites** (`/settings/users`) via single-use 7-day invite links.

2. **Try `Demo Sandbox (Synthetic)` Immediately:**
   - Select **Demo Sandbox (Synthetic)** from the tenant selector (preloaded by default on first run with zero outbound calls).
   - Search for `alice` (or `alice@example.com`, `usr-alice-001`, or a tracking ID) within **Last 1h**.
   - Explore the three synthetic runs on `ComplexLoginJourney` (including nested `MFA_Chooser_SubTree` drill-down):
     1. `trk-demo-script-fail-001`: `ScriptedDecisionNode` (`CheckDeviceRiskAndRoute`) throws a `TypeError` on line 18 when `deviceProfile` is `null`.
     2. `trk-demo-push-abandoned-002`: Branches into `MFA_Chooser_SubTree`, dispatches a PingOne Push challenge to an older device, and times out in `PollingWaitNode`.
     3. `trk-demo-passkey-success-003`: Branches into `MFA_Chooser_SubTree` and succeeds via Alice's `MacBook Pro Touch ID` passkey (`webauthn-alice-001`).
   - Step through with the **Replay Scrubber**, test **Compare** (`trk-demo-passkey-success-003` vs `trk-demo-push-abandoned-002`), toggle **Latency Heatmap** & **Slowest** step breakdown, search **Error / Log Text** (`trustScore`), inspect Alice's **Directory Context** & correlated passkey in **User & MFA**, bookmark a view in **Saved Views**, copy a **Copy Ticket** Markdown summary or **Copy Link** URL, and open the **AI Debugger** (when an LLM key is configured).

---

## Connecting a Real PingOne AIC Tenant

As an **IAM Engineer**, open **Tenants** (`/settings/tenants`) and add a tenant connection:

### 1. PingOne AIC Service Account (`fr:am:*`, `fr:idm:*`)

Create a Service Account in your PingOne AIC tenant admin console with read scopes:

- `fr:am:*` — reads authentication tree definitions, inner trees, nodes, and scripts (`/am/json/realms/root/realms/<realm>/realm-config/authentication/authenticationtrees/...`)
- `fr:idm:*` — resolves managed users and AM 2FA device metadata (`/openidm/managed/<realm>_user`, `/am/json/realms/root/realms/<realm>/users/<userName>/devices/...`)

Paste the **Service Account ID** and **Service Account Private JWK** JSON (`{"kty":"RSA","kid":"...","d":"..."}`) into the tenant form. The server signs short-lived `RS256`/`ES256`/`EdDSA` JWT assertions to `/am/oauth2/access_token` (`client_id=service-account`) and caches tokens in memory.

### 2. PingOne AIC Log API Credentials (`x-api-key`, `x-api-secret`)

Create an Audit/Log API key in PingOne AIC and enter the **Log API Key** and **Log API Secret** into the tenant form. JourneyTrace queries `/monitoring/logs` using `x-api-key` and `x-api-secret` headers across `am-authentication` and any enabled debug log sources.

### 3. Dev-Tenant Scheduling & Sleep (`502`/`503`/`504`) Handling

PingOne AIC dev/sandbox tenants often hibernate outside business hours and take ~20 minutes to warm up:

- Configure **Dev-Tenant Schedule** (`weekdays`, `spinUpTime`, `spinDownTime`, `timezone`, `warmupMinutes`, `onlySpinDown`, `idleSleep`) per tenant in `/settings/tenants` to show live schedule badges (`Active`, `Warming Up`, `Scheduled Asleep`, `Paused`, `Unscheduled`).
- Use **Test Connection** to probe `/am/json/serverinfo/*`.
- When AIC returns `502`, `503`, `504`, or times out, the workbench displays a **"Tenant appears asleep or warming up (~20 min after spin-up)"** banner with a retry action while previously synced journey diagrams remain viewable from PostgreSQL (`journey_cache`).

### 4. Multi-Realm Switching & OIDC SSO

- **Multi-Realm Support:** In `/settings/tenants`, add comma-separated **Additional Realms** (e.g. `bravo, root`) alongside your tenant's primary realm (`alpha`). A **Realm** switcher automatically appears in the top tenant bar, scoping journey tree sync/cache lookups, IDM managed objects (`<realm>_user` or your custom object), user snapshots, and search queries to the active realm without duplicating Service Account or Log API credentials.
- **Corporate SSO (OIDC + PKCE):** Configure either in the **SSO / OIDC** (`/settings/sso`) Admin UI (paste your IdP's `.well-known/openid-configuration` URL to auto-populate endpoints and fields) or via `.env` (`OIDC_ISSUER_URL`, `OIDC_CLIENT_ID`, `OIDC_CLIENT_SECRET`, `APP_BASE_URL`). Register `<APP_BASE_URL>/api/auth/oidc/callback` as your IdP redirect URI, and map IdP group names to `iam_engineer` / `tier2_support` via `OIDC_ENGINEER_GROUPS` and `OIDC_SUPPORT_GROUPS` (or set `OIDC_DEFAULT_ROLE=deny` to require explicit group membership).
  - **Important (Token Endpoint Authentication Method):** Set your IdP OAuth2 client's **Token Endpoint Authentication Method** to **`client_secret_post`** (not `Basic` / `client_secret_basic`). Leaving it set to `Basic` triggers `"Invalid authentication method for accessing this endpoint."` after approving consent.
  - **Built-in Federation Error Catcher & Claims Inspector:** Click **Test SSO & Inspect Claims** in `/settings/sso` to run a sandboxed OIDC test (without changing your active admin session), inspect step-by-step OAuth2/JWKS/UserInfo results, view decoded ID Token & UserInfo claims, verify whether your `groups` claim is actually present (or silently falling back to `OIDC_DEFAULT_ROLE`), and catch misconfigurations (`client_secret_post` vs `Basic`, `invalid_scope`, `redirect_uri` mismatches) with actionable remediation hints on both `/login` and `/settings/sso`.
  - Keep **Scopes** as `openid profile email` unless your IdP specifically requires an extra `groups` scope (JourneyTrace automatically reads `groups` from the ID token or `/userinfo` without needing a `groups` scope).
  - **Security & Reverse-Proxy Notes:** OIDC login rejects accounts where the IdP asserts `email_verified: false` to prevent unverified-email account takeover. When running behind a reverse proxy or load balancer, set `APP_BASE_URL` (and `TRUST_PROXY_HEADERS=true` if relying on forwarded headers).

---

## Security & Audit Log Viewer

IAM Engineers can inspect `/settings/audit` (backed by `GET /api/audit-logs`, returning `403` for `tier2_support`) to filter and review operational events (`auth.login`, `auth.oidc_login`, `user.role_update`, `sso.test`, `sso.update`, `sso.reset`, `theme.update`, `tenant.create`, `journey.sync`, `runs.search`, `runs.trace`, `user.snapshot`, `ai.debug`, etc.) by action, actor role, and tenant. Toggle `AUDIT_HASH_TARGETS=true` if your compliance policy requires one-way SHA-256 hashing of target usernames/emails.

---

## CI/CD: Automated Multi-Arch Docker Hub Builds

Every push to `main` (or version tag `v*.*.*`) triggers [`.github/workflows/docker-publish.yml`](.github/workflows/docker-publish.yml), which:

1. Runs ESLint, `tsc --noEmit`, and the Vitest suite on `ubuntu-latest`.
2. Builds `linux/amd64` on `ubuntu-latest` and `linux/arm64` on `ubuntu-24.04-arm` natively (no slow QEMU emulation).
3. Merges both architecture digests into a unified multi-arch manifest list on Docker Hub tagged with `latest`, `sha-<commit>`, and semantic version tags (`v1.2.3`, `1.2`).

**Required GitHub Repository Secrets** (`Settings → Secrets and variables → Actions`):

| Secret | Description |
| --- | --- |
| `DOCKERHUB_USERNAME` | Your Docker Hub username (image publishes to `<username>/journeytrace`). |
| `DOCKERHUB_TOKEN` | A Docker Hub Access Token with **Read & Write** scope (`Account Settings → Security → New Access Token`). |

---

## Deploying to GCP (GKE + Cloud SQL)

1. **Build and Push the Container Image to Artifact Registry:**

   ```bash
   docker buildx build --platform linux/amd64 \
     -t REGION-docker.pkg.dev/PROJECT_ID/journeytrace/journeytrace:v1 \
     --push .
   ```

2. **Provision Cloud SQL (PostgreSQL 16):**
   - Create a PostgreSQL 16 Cloud SQL instance with Private IP (or connect via the Cloud SQL Auth Proxy sidecar in your GKE Pod).
   - Set `DATABASE_URL` to the Cloud SQL connection string.
   - On container boot, `docker-entrypoint.sh` runs `scripts/migrate.mjs` against `DATABASE_URL` before starting `server.js`. When running multiple replicas, run `scripts/migrate.mjs` in a Kubernetes pre-upgrade `Job` or scale to `1` during schema upgrades.

3. **Configure Secrets & Environment Variables:**
   - Store `DATABASE_URL`, `TENANT_ENCRYPTION_KEY`, `SESSION_SECRET`, and your chosen LLM API key in Kubernetes Secrets / Secret Manager.
   - Recommended production settings:
     - `TENANT_ALLOWED_DOMAIN_SUFFIXES=forgeblocks.com`
     - `APP_BASE_URL=https://journeytrace.example.com` (for OIDC callbacks and CSRF origin verification)
     - `COOKIE_SECURE=true` (behind TLS Ingress / Cloud Load Balancing)
     - `TRUST_PROXY_HEADERS=true` (when running behind a trusted GKE Ingress / Cloud Load Balancer so real client IPs and forwarded origins are honored)

4. **Health Checks & Ingress:**
   - Configure GKE readiness and liveness probes on HTTP `GET /api/health` port `3000` (returns `200 {"ok":true,"db":"connected"}` when Postgres is reachable, `503` otherwise).
   - Terminate TLS at GKE Ingress / Cloud Load Balancer and forward `X-Forwarded-Proto: https`.

---

## Local Development & Verification

```bash
npm install
npm run db:migrate   # applies drizzle/*.sql to DATABASE_URL
npm run dev          # starts Next.js dev server on :3000

npm test             # runs Vitest unit, route, and component tests
npm run lint         # runs ESLint
npx tsc --noEmit     # runs TypeScript type checking
npm run build        # verifies production Next.js standalone build
```

---

## Contributing

JourneyTrace is public and open for community use. Issues, pull requests, and forks are welcome!
