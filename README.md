# JourneyTrace — AIC Journey Replay & Debugger

A Docker-first visual authentication debugger for **PingOne Advanced Identity Cloud (AIC)** journeys. Designed for IAM Engineers and Tier-2 Support analysts to search authentication runs, correlate `am-authentication` and `am-everything` logs, replay exact journey topologies step-by-step, inspect user lockout/MFA device state, and troubleshoot failures with an RBAC-guarded AI Debugger.

---

## Key Capabilities & Architecture

- **Next.js 16 (App Router, Standalone) + PostgreSQL 16 + Drizzle ORM:** Single self-contained container (`Dockerfile`) paired with PostgreSQL 16 (`docker-compose.yml`). On container startup, `docker-entrypoint.sh` runs `scripts/migrate.mjs` to apply `drizzle/*.sql` before launching the standalone server.
- **Role-Based Access Control (RBAC):**
  - `iam_engineer`: Full administrative access — manage AIC tenants & schedules (`/settings/tenants`), invite users (`/settings/users`), view audit logs (`/settings/audit`), sync journey trees, and view decoded `ScriptedDecisionNode` source & raw debug payloads.
  - `tier2_support`: Operational troubleshooting — search runs, replay journeys, inspect user account & MFA device status, and use the AI Debugger with server-side redaction (script source code, raw diagnostic snapshots, and tenant secrets are stripped).
- **Immutable Audit Trail:** Every authentication, tenant admin, journey sync, run lookup, user snapshot, and AI debug request logs an immutable record in `audit_logs`. Target identifiers (`username`, `mail`, `userId`) are recorded in plaintext by default for easier troubleshooting, or normalized and SHA-256 hashed when `AUDIT_HASH_TARGETS=true` is enabled.
- **Encrypted Multi-Tenant Storage:** PingOne AIC Service Account JWKs and Log API secrets are encrypted at rest with AES-256-GCM (`TENANT_ENCRYPTION_KEY`) and are write-only via API/UI.
- **Built-in Demo Sandbox:** Includes an offline `Demo Sandbox (Synthetic)` provider with zero outbound network calls so teams can evaluate the full workbench immediately after first-run setup.
- **Bring-Your-Own LLM AI Debugger:** Powered by Vercel AI SDK v6 (`google`, `openai`, or `anthropic` via environment variables) with server-side RBAC-enforced tools.

---

## Quickstart with Docker Compose (Mac & Linux)

The container images (`node:24-alpine` and `postgres:16-alpine`) are multi-architecture and run natively on both **macOS Apple Silicon (`linux/arm64`)** and **Linux (`linux/amd64`)**.

### 1. Configure Environment Variables

Copy `.env.example` to `.env` and populate your secrets:

```bash
cp .env.example .env
```

Generate 32-byte hex keys for `TENANT_ENCRYPTION_KEY` and `SESSION_SECRET`:

```bash
# Run twice and paste each value into .env
openssl rand -hex 32
```

Required and optional `.env` variables:

| Variable | Required | Description |
| --- | --- | --- |
| `TENANT_ENCRYPTION_KEY` | **Yes** | 32-byte key (64 hex chars or base64) used for AES-256-GCM encryption of tenant JWKs and Log API secrets. |
| `SESSION_SECRET` | **Yes** | 32-byte random secret reserved for deployment secret parity alongside PostgreSQL-backed 256-bit hashed sessions. |
| `AI_PROVIDER` | No | `google` (default), `openai`, or `anthropic`. |
| `AI_MODEL` | No | Optional default model override (defaults: `gemini-4-hydrogen`, `gpt-4.1-mini`, `claude-sonnet-4-5`). Engineers can also switch between configured models (e.g., `gemini-4-hydrogen`, `gemini-4-argon`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-3.5-flash-lite`) live inside the AI Debugger panel. |
| `GOOGLE_GENERATIVE_AI_API_KEY` | For AI (`google`) | API key when `AI_PROVIDER=google`. |
| `OPENAI_API_KEY` | For AI (`openai`) | API key when `AI_PROVIDER=openai`. |
| `ANTHROPIC_API_KEY` | For AI (`anthropic`) | API key when `AI_PROVIDER=anthropic`. |
| `TENANT_ALLOWED_DOMAIN_SUFFIXES` | No | Optional comma-separated allowlist of allowed AIC host suffixes (e.g. `forgeblocks.com,id.company.com`) for SSRF hardening. |
| `COOKIE_SECURE` | No | Optional `true`/`false` override for session cookie `Secure` flag (auto-detected from HTTPS / `x-forwarded-proto`). |

### 2. Build & Start the Stack

```bash
docker compose build
docker compose up -d
```

Verify the database migration and server health:

```bash
curl -sf http://localhost:3000/api/health
# {"ok":true,"db":"connected"}

curl -sf http://localhost:3000/api/auth/me
# {"authenticated":false,"needsBootstrap":true,"user":null}
```

Open **http://localhost:3000** in your browser.

---

## First-Run Setup & Demo Sandbox Walkthrough

1. **Bootstrap the Initial Admin (`/setup`):**
   - On first launch (when the `users` table is empty), navigating to `/` redirects to `/setup`.
   - Create your initial **IAM Engineer** administrator account (no SMTP server is needed).
   - Once created, `/setup` locks automatically. Additional team members can be onboarded from **Users & Invites** (`/settings/users`) using single-use 7-day invite links.

2. **Try `Demo Sandbox (Synthetic)` Immediately:**
   - Select **Demo Sandbox (Synthetic)** from the tenant bar at the top of the workbench.
   - Search for `alice` (or `alice@example.com`, `usr-alice-001`, or a specific tracking ID) within the **Last 1h** preset.
   - Explore the three synthetic authentication runs on `ComplexLoginJourney` (including nested `MFA_Chooser_SubTree` drill-down):
     1. `trk-demo-script-fail-001`: `ScriptedDecisionNode` (`CheckDeviceRiskAndRoute`) throws a `TypeError` on line 18 when `deviceProfile` is `null`.
     2. `trk-demo-push-abandoned-002`: Branches into `MFA_Chooser_SubTree`, sends a PingOne Push challenge to an older device, and times out in `PollingWaitNode`.
     3. `trk-demo-passkey-success-003`: Branches into `MFA_Chooser_SubTree` and completes via WebAuthn passkey.
   - Use the **Replay Scrubber** (`Prev` / `Next` / step timeline) to walk node-by-node across the React Flow graph, open **User & MFA** to inspect Alice's account status and enrolled MFA factors, and open the **AI Debugger** side panel (if an LLM key is configured) to ask for root-cause analysis.

---

## Connecting a Real PingOne AIC Tenant

As an **IAM Engineer**, open **Tenants** (`/settings/tenants`) and add a tenant connection:

### 1. PingOne AIC Service Account (`fr:am:*`, `fr:idm:*`)

Create a Service Account in your PingOne AIC tenant admin console with read scopes:

- `fr:am:*` — reads authentication tree definitions, nodes, and scripts (`/am/json/realms/root/realms/<realm>/realm-config/authentication/authenticationtrees/...`)
- `fr:idm:*` — resolves managed users and MFA device metadata (`/openidm/managed/<realm>_user`, `/am/json/realms/root/realms/<realm>/users/<userName>/devices/...`)

Paste the **Service Account ID** and the **Service Account Private JWK** JSON (`{"kty":"RSA","kid":"...","d":"..."}`) into the tenant form. The server signs short-lived `RS256`/`ES256`/`EdDSA` JWT assertions to `/am/oauth2/access_token` and caches tokens in memory.

### 2. PingOne AIC Log API Credentials (`x-api-key`, `x-api-secret`)

Create an Audit/Log API key in PingOne AIC and enter the **Log API Key** and **Log API Secret** into the tenant form. JourneyTrace queries `/monitoring/logs` across `am-authentication` and `am-everything` using `x-api-key` and `x-api-secret` headers, automatically chunking wide time ranges to respect AIC query limits.

### 3. Dev-Tenant Scheduling & Sleep (`502`/`503`/`504`) Handling

PingOne AIC dev/sandbox tenants often hibernate outside business hours and require ~20 minutes to warm up:

- Configure **Dev-Tenant Schedule** (`weekdays`, `spinUpTime`, `spinDownTime`, `timezone`, `warmupMinutes`, `onlySpinDown`, `idleSleep`) per tenant in `/settings/tenants` to display live schedule badges (`Active`, `Warming Up`, `Scheduled Asleep`, `Paused`, `Unscheduled`).
- Use **Test Connection** to probe `/am/json/serverinfo/*` (protected against SSRF via HTTPS-only DNS/IP validation).
- When AIC returns `502`, `503`, `504`, or times out, the workbench displays a clear **"Tenant appears asleep or warming up (~20 min after spin-up)"** banner with a retry action, while previously cached journey diagrams remain viewable from PostgreSQL (`journey_cache`).

---

## Security & Audit Log Viewer

IAM Engineers can inspect `/settings/audit` (backed by `GET /api/audit-logs`, returning `403` for `tier2_support`) to filter and review operational events (`auth.login`, `tenant.create`, `journey.sync`, `runs.search`, `runs.trace`, `user.snapshot`, `ai.debug`, etc.) by action, actor role, and tenant without exposing plaintext customer PII.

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
   - Set `DATABASE_URL` to the Cloud SQL connection string (e.g. `postgresql://journeytrace:PASSWORD@127.0.0.1:5432/journeytrace` with the Auth Proxy sidecar, or the Private IP address).
   - On container boot, `docker-entrypoint.sh` automatically runs `scripts/migrate.mjs` against `DATABASE_URL` before starting `server.js`. If running multiple replicas, ensure `scripts/migrate.mjs` runs as a Kubernetes pre-upgrade `Job` or init step, or scale to `1` during schema upgrades.

3. **Configure Secrets & Environment Variables:**
   - Store `DATABASE_URL`, `TENANT_ENCRYPTION_KEY`, `SESSION_SECRET`, and your chosen LLM key (`GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, or `ANTHROPIC_API_KEY`) in Kubernetes Secrets / Secret Manager.
   - Recommended production settings:
     - `TENANT_ALLOWED_DOMAIN_SUFFIXES=forgeblocks.com` (restricts outbound AIC tenant FQDNs to approved domains)
     - `COOKIE_SECURE=true` (when served behind HTTPS Ingress / Cloud Load Balancing; `x-forwarded-proto: https` is also honored automatically)

4. **Health Checks & Ingress:**
   - Configure GKE readiness and liveness probes on HTTP `GET /api/health` port `3000` (returns `200 {"ok":true,"db":"connected"}` when Postgres is reachable, `503` otherwise).
   - Terminate TLS at GKE Ingress / Cloud Load Balancer and forward `X-Forwarded-Proto: https`.

---

## Local Development & Verification

```bash
npm install
npm run db:migrate   # applies drizzle/*.sql to DATABASE_URL
npm run dev          # starts Next.js dev server on :3000

npm test             # runs Vitest unit & route tests
npm run lint         # runs ESLint
npx tsc --noEmit     # runs TypeScript type checking
npm run build        # verifies production Next.js standalone build
```
