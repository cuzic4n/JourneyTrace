# PingOne AIC Visual Journey Replay & AI Debugger Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build a portable, Docker-first Next.js + PostgreSQL 16 Visual Journey Replay & AI Debugger for PingOne AIC so IAM engineers and Tier-2 support agents can search user login/MFA attempts on demand, replay exact AIC journey graphs with correlated logs, inspect live MFA/passkey state, and debug failures with a role-gated AI assistant.

**Architecture:** Next.js App Router (`output: 'standalone'`) + PostgreSQL 16 (Drizzle ORM) packaged in Docker (`linux/arm64` + `linux/amd64`), with Postgres-backed first-run bootstrap / invite-only auth and 2-role RBAC (`iam_engineer`, `tier2_support`), AES-256-GCM encrypted dynamic multi-tenant configs with dev-tenant schedule awareness, a `LogProvider` boundary implemented by two-pass `AicLogProvider` (plus a synthetic `FixtureLogProvider`), React Flow exact-coordinate canvas replay, and a Vercel AI SDK v6 streaming debugger with role-filtered read-only tools.

**Tech Stack:** Node 24 / npm, Next.js (App Router, TypeScript, `output: 'standalone'`), PostgreSQL 16, Drizzle ORM (`drizzle-orm` + `pg`), Tailwind CSS v4, `@xyflow/react`, `jose` (RFC 7523 Service Account JWTs), `zod`, Vercel AI SDK v6 (`ai`, `@ai-sdk/react`, `@ai-sdk/google`, `@ai-sdk/openai`, `@ai-sdk/anthropic`), Vitest, Docker + Docker Compose.

**Spec:** `docs/superpowers/specs/2026-12-07-pingone-aic-journey-replay-debugger-design.md`

---

## Global Constraints

- Runtime & Packaging: Next.js App Router TypeScript with `output: 'standalone'`, PostgreSQL 16 (`DATABASE_URL`), `npm`, `Dockerfile` + `docker-compose.yml` supporting `linux/arm64` and `linux/amd64`.
- Strictly read-only against PingOne AIC: never mutate journeys, scripts, users, or MFA devices; never insert telemetry or Configuration Provider nodes into AIC journeys.
- Zero background polling of AIC tenants; treat HTTP `502`, `503`, and connect timeouts as expected `Tenant Asleep / Warming Up` state (default warmup `20` minutes).
- Zero plaintext end-user PII stored in Postgres: logs, traces, and user/MFA snapshots are ephemeral per request; `audit_logs` stores only SHA-256 `target_hash` + non-PII `tracking_id`/`tree_name`.
- `/monitoring/logs` rules: chunk requests to `<= 24` hours per call, cap search window at `7` days (`1h / 6h / 24h / 72h` presets + custom up to 7d), paginate via `_pagedResultsCookie` with a safety ceiling (1,000 results/page max).
- Auth & RBAC: self-signup disabled; first-run `iam_engineer` bootstrap only when `users` is empty; invite-only onboarding thereafter; two roles (`iam_engineer`, `tier2_support`) enforced server-side on all routes and AI tools; `tier2_support` never receives `ScriptedDecisionNode` source code or raw `am-everything` payloads.
- Credential security: AES-256-GCM encryption at rest keyed by server-only `TENANT_ENCRYPTION_KEY`; secrets are write-only in UI (never returned to browser); SSRF validation on tenant FQDNs (HTTPS only, reject loopback/RFC1918/link-local/metadata IPs).
- AI SDK v6 conventions: `tool({ inputSchema, execute })`, `stopWhen: stepCountIs(5)`, `convertToModelMessages`, `toUIMessageStreamResponse()`, client `useChat({ transport: new DefaultChatTransport({ api, body }) })`, `sendMessage({ text })`, `status`, `message.parts`; BYO LLM key via `AI_PROVIDER` + `AI_MODEL` + provider key env vars; treat log/script text as untrusted data.

## Review Focus

1. **Sleeping dev tenant `502 Bad Gateway` / timeout** during search, sync, or test connection -> must surface `AicTenantAsleepError` (never invalid credentials or unhandled 500) and still permit inspecting cached journeys (pinned in Task 4).
2. **Multi-step journey `transactionId` split & pre-username node gap** -> multiple HTTP round-trips produce distinct `transactionId`s under one `trackingId`, and early nodes omit `principal`; Pass 2 must recover pre-username steps and stitch one ordered trace (pinned in Task 5).
3. **SSRF & CREST `_queryFilter` injection** -> tenant FQDNs targeting private/loopback/metadata IPs (`127.0.0.1`, `10.0.0.1`, `169.254.169.254`, `::1`, `http://`) must be rejected (pinned in Task 1); usernames containing quotes or CREST operators must be safely escaped (pinned in Task 4).
4. **RBAC leakage to `tier2_support`** -> journey API, run-trace API, and AI Debugger tools must omit `ScriptedDecisionNode` source code and raw `am-everything` payloads when caller is `tier2_support` (pinned in Tasks 4, 5, and 8).
5. **First-run bootstrap race & blank-secret edit clobbering** -> repeat/concurrent `POST /api/auth/bootstrap` after user #1 exists must return `403` (pinned in Task 2); `PATCH /api/tenants/[id]` with blank secret fields must preserve existing encrypted secrets (pinned in Task 3).

---

## File Structure

- `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `.env.example`, `next.config.ts`, `vitest.config.ts`, `package.json`: Container packaging, Next.js standalone build, Postgres 16 compose stack, test runner.
- `src/db/schema.ts`, `src/db/index.ts`, `drizzle/0001_initial.sql`: Drizzle Postgres schema (`users`, `sessions`, `invites`, `tenants`, `journey_cache`, `audit_logs`) + pool helper.
- `src/lib/crypto/secrets.ts`, `src/lib/security/ssrf.ts`: AES-256-GCM envelope encryption, SHA-256 target hashing, and HTTPS + non-private IP SSRF guard.
- `src/lib/auth/{password.ts,session.ts,invites.ts,rbac.ts}`, `src/lib/audit.ts`: Scrypt passwords, Postgres-backed sessions, invite tokens, RBAC guards, and hashed audit logger.
- `src/lib/tenants/{schedule.ts,repository.ts}`: Pure dev-tenant schedule status evaluator + encrypted tenant CRUD repository.
- `src/lib/aic/{errors.ts,http.ts,auth.ts,users.ts,journeys.ts}`: Sleeping-tenant error types, SSRF-checked fetch wrapper, `jose` RFC 7523 token client, IDM/2FA snapshot client, and recursive journey/script cache loader.
- `src/lib/logs/{provider.ts,chunker.ts,correlator.ts,aic-provider.ts}`: `LogProvider` interface, `<= 24h` chunker, `trackingId`/`transactionId` trace reconstructor + RBAC redactor, and `AicLogProvider`.
- `src/lib/fixtures/{demo-data.ts,fixture-provider.ts}`: Synthetic `FixtureLogProvider` + demo multi-MFA journey/runs for offline testing and demos.
- `src/lib/graph/builder.ts`: Pure converter from AIC tree JSON + `JourneyTrace` + scrubber step to React Flow nodes/edges preserving `(x, y)` coordinates.
- `src/lib/ai/{model.ts,tools.ts,system-prompt.ts}`: Multi-provider AI SDK v6 model resolver, role-gated read-only tools, and prompt-injection-safe system prompt.
- `src/app/api/**`: Auth, tenant CRUD/test, journey sync/fetch, user snapshot, run search/trace, AI debug streaming, audit logs, and health endpoints.
- `src/app/**` & `src/components/**`: Setup/login/invite pages, Settings (Tenants, Users, Audit Logs), and the Replay Workbench (`RunSearchPanel`, `JourneyCanvas`, `ReplayScrubber`, `NodeInspector`, `UserMfaDrawer`, `AiDebuggerPanel`).
- `tests/**`: Vitest unit and route-handler integration tests mirroring `src/lib/**` and `src/app/api/**`.

---

### Task 1: Project Scaffold, Docker Setup, Postgres Schema, Encryption & SSRF Guard

**Files:**
- Create: `package.json`, `tsconfig.json`, `next.config.ts`, `vitest.config.ts`, `Dockerfile`, `docker-compose.yml`, `.dockerignore`, `.env.example`, `drizzle.config.ts`
- Create: `src/db/schema.ts`, `src/db/index.ts`, `drizzle/0001_initial.sql`
- Create: `src/lib/crypto/secrets.ts`, `src/lib/security/ssrf.ts`
- Create: `src/app/api/health/route.ts`, `src/app/layout.tsx`, `src/app/globals.css`
- Test: `tests/lib/secrets.test.ts`, `tests/lib/ssrf.test.ts`

**Interfaces:**
- Produces:
  - `src/db/schema.ts`: Drizzle tables `users`, `sessions`, `invites`, `tenants`, `journeyCache`, `auditLogs`; types `UserRole = 'iam_engineer' | 'tier2_support'`.
  - `src/db/index.ts`: `getDb(): NodePgDatabase<typeof schema>`, `checkDbHealth(): Promise<boolean>`.
  - `src/lib/crypto/secrets.ts`: `encryptSecret(plaintext: string): string`, `decryptSecret(payload: string): string`, `hashTarget(value: string): string`.
  - `src/lib/security/ssrf.ts`: `validateTenantFqdn(fqdnOrUrl: string): Promise<{ hostname: string; origin: string }>`.

- [ ] **Step 1: Initialize git repo and commit the design docs**

```bash
git init
git add docs/
git commit -m "docs: add design spec and implementation plan"
```

- [ ] **Step 2: Scaffold Next.js App Router + dependencies and configure `standalone` + Docker**

Create `package.json` (Next.js 15+, React 19, `drizzle-orm`, `pg`, `jose`, `zod`, `@xyflow/react`, `ai`, `@ai-sdk/react`, `@ai-sdk/google`, `@ai-sdk/openai`, `@ai-sdk/anthropic`, `lucide-react`, `tailwindcss`, `@tailwindcss/postcss`, `vitest`, `@vitejs/plugin-react`, `drizzle-kit`, `@types/pg`, `@types/node`), `next.config.ts` (`output: 'standalone'`), `tsconfig.json`, `vitest.config.ts`, `drizzle.config.ts`, `.env.example` (`DATABASE_URL`, `TENANT_ENCRYPTION_KEY`, `SESSION_SECRET`, `AI_PROVIDER`, `AI_MODEL`, `GOOGLE_GENERATIVE_AI_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`), `.dockerignore`, multi-stage `Dockerfile` (Node 24 Alpine running standalone `server.js`), and `docker-compose.yml` (`postgres:16-alpine` with healthcheck + `app` service). Run `npm install`.

- [ ] **Step 3: Write the failing unit tests for encryption and SSRF validation**

In `tests/lib/secrets.test.ts`:
```ts
describe('secrets', () => {
  it('round-trips AES-256-GCM ciphertext with random IVs', () => {
    process.env.TENANT_ENCRYPTION_KEY = '0'.repeat(64);
    const a = encryptSecret('super-secret-jwk');
    const b = encryptSecret('super-secret-jwk');
    expect(a).not.toBe(b);
    expect(a).not.toContain('super-secret-jwk');
    expect(decryptSecret(a)).toBe('super-secret-jwk');
  });

  it('throws on tampered auth tag', () => {
    process.env.TENANT_ENCRYPTION_KEY = '0'.repeat(64);
    const enc = encryptSecret('secret');
    const tampered = enc.slice(0, -2) + (enc.endsWith('aa') ? 'bb' : 'aa');
    expect(() => decryptSecret(tampered)).toThrow();
  });

  it('produces deterministic SHA-256 hex digest via hashTarget', () => {
    expect(hashTarget('Alice@Example.com')).toBe(hashTarget('alice@example.com'));
    expect(hashTarget('alice@example.com')).toMatch(/^[a-f0-9]{64}$/);
  });
});
```

In `tests/lib/ssrf.test.ts` (pins Review Focus #3):
```ts
describe('validateTenantFqdn', () => {
  it('accepts valid HTTPS public AIC hostname', async () => {
    const res = await validateTenantFqdn('openam-demo.forgeblocks.com', {
      resolveAddresses: async () => ['34.120.10.5'],
    });
    expect(res).toEqual({
      hostname: 'openam-demo.forgeblocks.com',
      origin: 'https://openam-demo.forgeblocks.com',
    });
  });

  it.each([
    'http://openam-demo.forgeblocks.com',
    'https://localhost',
    'https://127.0.0.1',
    'https://10.0.0.1',
    'https://169.254.169.254',
    'https://[::1]',
    'https://user:pass@openam-demo.forgeblocks.com',
    'https://openam-demo.forgeblocks.com/am',
  ])('rejects unsafe target %s', async (input) => {
    await expect(
      validateTenantFqdn(input, { resolveAddresses: async () => ['127.0.0.1'] }),
    ).rejects.toThrow();
  });
});
```

- [ ] **Step 4: Run tests to verify they fail**

Run: `npx vitest run tests/lib/secrets.test.ts tests/lib/ssrf.test.ts`
Expected: FAIL with missing module errors for `secrets` and `ssrf`.

- [ ] **Step 5: Implement schema, DB helper, `secrets.ts`, `ssrf.ts`, and `/api/health`**

- Write `src/db/schema.ts` with Drizzle tables:
  - `users` (`id` uuid PK, `email` unique text, `name` text, `passwordHash` text, `role` enum `'iam_engineer' | 'tier2_support'`, `createdAt`)
  - `sessions` (`id` text PK, `userId` FK -> `users.id`, `expiresAt`, `createdAt`)
  - `invites` (`id` uuid PK, `tokenHash` unique text, `email` text, `role`, `invitedBy` FK, `expiresAt`, `usedAt`, `createdAt`)
  - `tenants` (`id` uuid PK, `name` text, `fqdn` text, `realm` text default `'alpha'`, `serviceAccountId` text, `serviceAccountJwkEnc` text, `logApiKey` text, `logApiSecretEnc` text, `managedUserObject` text, `usernameAttribute` text, `emailAttribute` text, `isActive` boolean default `true`, `scheduleJson` jsonb, `createdBy` FK, `createdAt`, `updatedAt`)
  - `journeyCache` (`id` uuid PK, `tenantId` FK -> `tenants.id` cascade, `realm` text, `treeName` text, `rev` text, `treeJson` jsonb, `nodesJson` jsonb, `scriptsJson` jsonb, `syncedAt`, unique index `(tenantId, realm, treeName)`)
  - `auditLogs` (`id` uuid PK, `actorUserId` FK, `actorRole` text, `tenantId` uuid nullable, `action` text, `targetHash` text nullable, `trackingId` text nullable, `treeName` text nullable, `createdAt`)
- Generate/write `drizzle/0001_initial.sql` matching `schema.ts`.
- Write `src/db/index.ts` (pooling via `pg.Pool`, `checkDbHealth()`).
- Write `src/lib/crypto/secrets.ts` (AES-256-GCM using 32-byte hex/base64 `TENANT_ENCRYPTION_KEY`; `v1:<iv>:<tag>:<ciphertext>` format; `hashTarget` normalizing trim+lowercase before SHA-256).
- Write `src/lib/security/ssrf.ts` (accept bare hostname or `https://hostname` with no path/userinfo/non-443 port; reject IP literals or DNS resolutions in loopback, RFC1918, CGNAT `100.64.0.0/10`, link-local `169.254.0.0/16`, IPv6 `::1`/`fc00::/7`/`fe80::/10`; support injectable `resolveAddresses` for deterministic unit tests).
- Write `src/app/api/health/route.ts` returning `{ ok: true, db: 'connected' }` (`200`) or `503`.

- [ ] **Step 6: Run tests and verify they pass**

Run: `npx vitest run tests/lib/secrets.test.ts tests/lib/ssrf.test.ts`
Expected: PASS

- [ ] **Step 7: Commit**

```bash
git add -A
git commit -m "feat: scaffold Next.js Docker Postgres stack with crypto and SSRF guard"
```

---

### Task 2: Portable Postgres Auth (First-Run Bootstrap, Invites, Sessions, RBAC & Audit Logger)

**Files:**
- Create: `src/lib/auth/password.ts`, `src/lib/auth/session.ts`, `src/lib/auth/invites.ts`, `src/lib/auth/rbac.ts`, `src/lib/audit.ts`
- Create: `src/app/api/auth/bootstrap/route.ts`, `src/app/api/auth/login/route.ts`, `src/app/api/auth/logout/route.ts`, `src/app/api/auth/me/route.ts`, `src/app/api/auth/invites/route.ts`, `src/app/api/auth/accept-invite/route.ts`
- Create: `src/app/setup/page.tsx`, `src/app/login/page.tsx`, `src/app/invite/[token]/page.tsx`
- Test: `tests/lib/auth-rbac.test.ts`, `tests/api/auth-routes.test.ts`

**Interfaces:**
- Consumes: `src/db/schema.ts`, `src/db/index.ts`, `src/lib/crypto/secrets.ts` (`hashTarget`).
- Produces:
  - `src/lib/auth/rbac.ts`: `SessionUser = { id: string; email: string; name: string; role: UserRole }`, `requireSession(): Promise<SessionUser>`, `requireRole(roles: UserRole[]): Promise<SessionUser>`, `canViewSensitiveDetails(role: UserRole): boolean`, `canManageTenants(role: UserRole): boolean`, `HttpAuthError` (401/403).
  - `src/lib/audit.ts`: `recordAuditLog(input: { actor: SessionUser; tenantId?: string | null; action: string; targetIdentifier?: string; trackingId?: string; treeName?: string }): Promise<void>`.

- [ ] **Step 1: Write the failing auth & RBAC tests**

In `tests/lib/auth-rbac.test.ts`:
- `hashPassword` + `verifyPassword` round-trip with `crypto.scrypt` + timing-safe comparison.
- `canViewSensitiveDetails('iam_engineer') === true` and `canViewSensitiveDetails('tier2_support') === false`.
- `requireRole(['iam_engineer'])` throws `HttpAuthError(403)` when session role is `'tier2_support'`.

In `tests/api/auth-routes.test.ts` (pins Review Focus #5 bootstrap race + invite security):
- Using mocked DB/session dependencies:
  - `POST /api/auth/bootstrap` creates user #1 with role `'iam_engineer'` when `userCount === 0`, then returns `403` when `userCount > 0` (even if called concurrently/repeatedly).
  - `POST /api/auth/invites` rejects `'tier2_support'` caller with `403`.
  - `POST /api/auth/accept-invite` rejects expired or already-used invite tokens with `400`/`410`, and on valid token creates user with the invite's pre-assigned role (ignoring any client-supplied role).

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/lib/auth-rbac.test.ts tests/api/auth-routes.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement auth library, audit logger, API routes, and auth pages**

- `src/lib/auth/password.ts`: `crypto.scrypt` with 16-byte random salt and `crypto.timingSafeEqual`.
- `src/lib/auth/session.ts`: opaque random session token hashed with SHA-256 in `sessions` table, HTTP-only `SameSite=Lax` cookie (`pingy_session`), 7-day expiry.
- `src/lib/auth/rbac.ts`: `requireSession()`, `requireRole()`, `canViewSensitiveDetails()`, `canManageTenants()`, plus `handleRouteError(err)` helper turning `HttpAuthError` into 401/403 JSON responses.
- `src/lib/auth/invites.ts`: transactional invite creation/acceptance (atomic `WHERE used_at IS NULL AND expires_at > NOW()`).
- `src/lib/audit.ts`: inserts into `auditLogs`, always hashing `targetIdentifier` via `hashTarget()` and never storing plaintext email/username.
- API routes:
  - `POST /api/auth/bootstrap`: executes inside DB transaction checking `SELECT count(*) FROM users` (serializable/advisory lock or conditional insert) so only the first account can ever bootstrap as `iam_engineer`; otherwise returns `403`.
  - `POST /api/auth/login`, `POST /api/auth/logout`, `GET /api/auth/me` (also returns `needsBootstrap: boolean`), `GET/POST /api/auth/invites` (`iam_engineer` only), `POST /api/auth/accept-invite`.
- UI pages `/setup`, `/login`, `/invite/[token]` (self-signup disabled; `/login` redirects to `/setup` if `users` is empty).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/lib/auth-rbac.test.ts tests/api/auth-routes.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add Postgres auth with first-run bootstrap, invites, RBAC, and audit logger"
```

---

### Task 3: Dynamic Multi-Tenant Management, Dev-Tenant Schedule Evaluator & Settings UI

**Files:**
- Create: `src/lib/tenants/schedule.ts`, `src/lib/tenants/repository.ts`
- Create: `src/app/api/tenants/route.ts`, `src/app/api/tenants/[id]/route.ts`, `src/app/api/tenants/[id]/test/route.ts`
- Create: `src/app/settings/tenants/page.tsx`, `src/app/settings/users/page.tsx`, `src/components/settings/TenantSettingsClient.tsx`, `src/components/settings/UserManagementClient.tsx`
- Test: `tests/lib/tenant-schedule.test.ts`, `tests/api/tenants-routes.test.ts`

**Interfaces:**
- Consumes: `src/db/schema.ts`, `src/lib/crypto/secrets.ts`, `src/lib/security/ssrf.ts`, `src/lib/auth/rbac.ts`, `src/lib/audit.ts`.
- Produces:
  - `src/lib/tenants/schedule.ts`: `TenantSchedule` interface (`enabled`, `onlySpinDown`, `idleSleep`, `weekdays: number[]`, `spinUpTime: string`, `spinDownTime: string`, `timezone: string`, `weekendSpinDownDays: number[]`, `warmupMinutes: number`), `TenantScheduleState = 'active' | 'warming_up' | 'scheduled_asleep' | 'paused' | 'unscheduled'`, `evaluateTenantSchedule(schedule: TenantSchedule | null, isActive: boolean, now?: Date): { status: TenantScheduleState; label: string; detail?: string }`.
  - `src/lib/tenants/repository.ts`: `SafeTenant` (no encrypted secrets, only `hasServiceAccountJwk: boolean`, `hasLogApiSecret: boolean`), `TenantWithSecrets`, `listTenantsSafe()`, `getTenantWithSecrets(id: string)`, `createTenant(...)`, `updateTenant(...)`, `deleteTenant(id: string)`.

- [ ] **Step 1: Write the failing schedule and tenant API tests**

In `tests/lib/tenant-schedule.test.ts`:
- Given `openam-chico` schedule (Mon–Fri, `06:45`–`16:00`, `America/Los_Angeles`, `warmupMinutes: 20`):
  - `isActive: false` -> `paused`.
  - Mon `06:55` LA time -> `warming_up` ("Warming up (~10m left)").
  - Mon `07:10` LA time -> `active`.
  - Mon `16:05` LA time -> `scheduled_asleep`.
  - Sat `10:00` LA time -> `scheduled_asleep`.
  - `onlySpinDown: true` before `16:00` -> `active` (no automatic spin-up window assumed).

In `tests/api/tenants-routes.test.ts` (pins Review Focus #5 blank-secret preservation):
- `GET /api/tenants` never returns `serviceAccountJwkEnc` or `logApiSecretEnc`.
- `POST /api/tenants` returns `403` for `tier2_support`.
- `PATCH /api/tenants/[id]` when `serviceAccountJwk` and `logApiSecret` are omitted or empty strings `""` preserves the previously stored ciphertext rather than overwriting with encrypted empty strings.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/lib/tenant-schedule.test.ts tests/api/tenants-routes.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement schedule evaluator, tenant repository, routes, and Settings UI**

- Write `src/lib/tenants/schedule.ts` using `Intl.DateTimeFormat` with `timeZone: schedule.timezone` (no external date library required) so DST transitions in `America/Los_Angeles` work accurately.
- Write `src/lib/tenants/repository.ts` validating FQDN via `validateTenantFqdn`, encrypting secrets on write, preserving existing secrets on blank `updateTenant` fields, and omitting ciphertext in `SafeTenant`.
- Write `/api/tenants`, `/api/tenants/[id]`, `/api/tenants/[id]/test` (manual on-demand connectivity check; treats `502`/`503`/timeout as `{ reachable: false, status: 'asleep_or_warming', httpStatus: 502 }` rather than 500).
- Build `/settings/tenants` UI (mirroring AIC's Tenant Scheduling panel controls from the spec) and `/settings/users` UI (invite link generator + user list for `iam_engineer`).

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/lib/tenant-schedule.test.ts tests/api/tenants-routes.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add dynamic multi-tenant management, dev scheduling, and settings UI"
```

---

### Task 4: PingOne AIC REST Client (RFC 7523 JWT Auth, Sleeping-Tenant Errors, User/MFA Snapshot & Journey/Script Cache Loader)

**Files:**
- Create: `src/lib/aic/errors.ts`, `src/lib/aic/http.ts`, `src/lib/aic/auth.ts`, `src/lib/aic/users.ts`, `src/lib/aic/journeys.ts`
- Create: `src/app/api/tenants/[id]/journeys/[treeName]/route.ts`, `src/app/api/tenants/[id]/journeys/[treeName]/sync/route.ts`, `src/app/api/tenants/[id]/users/[userId]/snapshot/route.ts`
- Test: `tests/lib/aic-http.test.ts`, `tests/lib/aic-users.test.ts`, `tests/lib/aic-journeys.test.ts`

**Interfaces:**
- Consumes: `src/lib/tenants/repository.ts` (`TenantWithSecrets`), `src/lib/security/ssrf.ts`, `src/db/index.ts`, `src/lib/auth/rbac.ts`.
- Produces:
  - `src/lib/aic/errors.ts`: `AicTenantAsleepError`, `AicApiError`.
  - `src/lib/aic/http.ts`: `aicFetch(tenant: TenantWithSecrets, path: string, init?: RequestInit & { timeoutMs?: number }): Promise<Response>`.
  - `src/lib/aic/auth.ts`: `getServiceAccountAccessToken(tenant: TenantWithSecrets): Promise<string>`.
  - `src/lib/aic/users.ts`: `escapeCrestFilterValue(input: string): string`, `UserSnapshot`, `resolveUser(tenant, query): Promise<{ id: string; userName: string; mail?: string } | null>`, `getUserSnapshot(tenant, userId): Promise<UserSnapshot>`.
  - `src/lib/aic/journeys.ts`: `JourneyBundle` (`treeName`, `realm`, `rev`, `treeJson`, `nodesJson`, `scriptsJson`, `nestedTrees`), `fetchAndCacheJourney(tenant, treeName, opts?: { force?: boolean; visited?: Set<string> }): Promise<JourneyBundle>`, `getCachedJourneyForRole(tenant, treeName, role: UserRole): Promise<JourneyBundle | null>`.

- [ ] **Step 1: Write the failing AIC client unit tests**

In `tests/lib/aic-http.test.ts` (pins Review Focus #1):
- Mock `fetch` returning `502`, `503`, and `AbortError`/network timeout -> `aicFetch` throws `AicTenantAsleepError`.
- Mock `fetch` returning `401` -> throws `AicApiError` (not `AicTenantAsleepError`).

In `tests/lib/aic-users.test.ts` (pins Review Focus #3 CREST escaping + no raw key leakage):
- `escapeCrestFilterValue('alice" or _id sw "')` escapes quotes/backslashes safely.
- `getUserSnapshot` queries `devices/2fa/webauthn`, `oath`, `push`, `bound`, strips fields like `publicKey`, `sharedSecret`, `recoveryCodes`, and returns only `{ id, factor, deviceName, createdAt, lastUsedAt }`.

In `tests/lib/aic-journeys.test.ts` (pins Review Focus #4 RBAC + inner tree cycle guard):
- Base64-decodes `script` field from `/am/json/.../scripts/<id>`.
- Resolves `PageNode` child `nodes` and `InnerTreeEvaluatorNode` nested `tree` without infinite recursion if two inner trees reference each other.
- `getCachedJourneyForRole(..., 'tier2_support')` returns `scriptsJson: {}` while preserving `treeJson` and `nodesJson`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/lib/aic-http.test.ts tests/lib/aic-users.test.ts tests/lib/aic-journeys.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement AIC HTTP client, JWT auth, user/MFA snapshot, journey/script loader, and routes**

- `src/lib/aic/auth.ts`: signs RS256/ES256 JWT assertion with `jose` (`iss` = `sub` = `serviceAccountId`, `aud` = `https://<fqdn>/am/oauth2/access_token`, `jti` = UUID, `exp` = now + 180s), exchanges via `grant_type=urn:ietf:params:oauth:grant-type:jwt-bearer` with `scope=fr:am:* fr:idm:*`, caches token in memory with 60s expiry skew.
- `src/lib/aic/journeys.ts`: fetches tree JSON, fetches missing node configs, decodes Base64 scripts, walks `InnerTreeEvaluatorNode` with `visited` cycle guard (max depth 5), upserts into `journeyCache` keyed by `(tenantId, realm, treeName)` when `_rev` changes or `force: true`.
- API routes:
  - `GET /api/tenants/[id]/journeys/[treeName]`: reads cached journey first (works even while dev tenant is asleep); if uncached, fetches live (if tenant asleep, returns `503` `{ error: 'TENANT_ASLEEP' }`); applies `getCachedJourneyForRole`.
  - `POST /api/tenants/[id]/journeys/[treeName]/sync`: `iam_engineer` only (`403` for `tier2_support`), forces fresh sync.
  - `GET /api/tenants/[id]/users/[userId]/snapshot`: returns live ephemeral `UserSnapshot` + records audit log.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/lib/aic-http.test.ts tests/lib/aic-users.test.ts tests/lib/aic-journeys.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add PingOne AIC REST client, RFC 7523 JWT auth, MFA snapshot, and journey cache"
```

---

### Task 5: `LogProvider` Interface & Two-Pass `AicLogProvider` Trace Reconstructor

**Files:**
- Create: `src/lib/logs/provider.ts`, `src/lib/logs/chunker.ts`, `src/lib/logs/correlator.ts`, `src/lib/logs/aic-provider.ts`
- Create: `src/app/api/tenants/[id]/runs/search/route.ts`, `src/app/api/tenants/[id]/runs/[trackingId]/route.ts`
- Test: `tests/lib/logs-chunker.test.ts`, `tests/lib/logs-correlator.test.ts`

**Interfaces:**
- Consumes: `src/lib/aic/http.ts`, `src/lib/aic/users.ts`, `src/lib/auth/rbac.ts`, `src/lib/audit.ts`.
- Produces:
  - `src/lib/logs/provider.ts`:
    - `JourneyRunSummary`: `{ trackingId, treeName, principal, startTime, endTime, durationMs, status: 'success' | 'failure' | 'abandoned', lastNodeId, lastNodeDisplayName, transactionIds: string[] }`
    - `CorrelatedDebugLog`: `{ timestamp, level, source, transactionId, message, rawPayload?: unknown }`
    - `JourneyTraceStep`: `{ index, timestamp, durationFromPrevMs, nodeId, displayName, nodeType, nodeOutcome, transactionId, loopCount, isFailure, debugLogs: CorrelatedDebugLog[] }`
    - `JourneyTrace`: `{ run: JourneyRunSummary; steps: JourneyTraceStep[]; redactedForRole: UserRole }`
    - `LogProvider` interface: `searchRuns(params)`, `getRunTrace(params)`.

- [ ] **Step 1: Write the failing chunker and log correlator tests**

In `tests/lib/logs-chunker.test.ts`:
- 72-hour window splits into 3 chunks of `<= 24h` with exact contiguous boundaries.
- Window > 7 days (`168h`) throws validation error.

In `tests/lib/logs-correlator.test.ts` (pins Review Focus #2 & #4):
- Multi-`transactionId` stitching & Pass 2 pre-username recovery:
  - Given 4 `am-authentication` events sharing `trackingIds: ["trk-1"]` where step 1 (`PageNode`, `tx-1`) has no `principal`, step 2 (`DataStoreDecisionNode`, `tx-2`) has `principal: "alice"`, step 3 (`ScriptedDecisionNode`, `tx-3`, `nodeOutcome: "Error"`) fails, and step 4 is `AM-TREE-LOGIN-COMPLETED` (`FAILED`):
  - `reconstructRunTrace` orders steps `#1..#4`, detects `status: 'failure'`, computes `durationFromPrevMs`, and attaches mixed plaintext + JSON `am-everything` logs matching `tx-3` to step `#3`.
- Abandoned run detection: trace with `AM-TREE-LOGIN-STARTED` and nodes but no `AM-TREE-LOGIN-COMPLETED` resolves to `status: 'abandoned'`.
- `redactTraceForRole(trace, 'tier2_support')` strips `rawPayload` from every `debugLogs` entry and replaces internal stack traces with a safe summary string, while keeping full details for `'iam_engineer'`.

- [ ] **Step 2: Run tests to verify they fail**

Run: `npx vitest run tests/lib/logs-chunker.test.ts tests/lib/logs-correlator.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement chunker, correlator, `AicLogProvider`, and run search/trace API routes**

- `src/lib/logs/chunker.ts`: splits `[begin, end]` into `<= 24h` ISO-8601 intervals; enforces max 7-day range.
- `src/lib/logs/correlator.ts`: groups `am-authentication` events by primary `trackingIds[0]`, derives `success`/`failure`/`abandoned`, builds ordered `JourneyTraceStep[]`, counts per-node visits (`loopCount`), correlates `am-everything` entries by `transactionId` (parsing both JSON payloads and plaintext log strings), and implements `redactTraceForRole`.
- `src/lib/logs/aic-provider.ts`: implements Pass 1 (IDM user resolution -> chunked `/monitoring/logs?source=am-authentication` with `_pagedResultsCookie` capped at 5 pages) and Pass 2 (`trackingId` full-attempt pull on `am-authentication` + `transactionId` pull on `am-everything`, using `x-api-key` + `x-api-secret`).
- API routes `/api/tenants/[id]/runs/search` and `/api/tenants/[id]/runs/[trackingId]`: enforce `requireSession()`, pass caller role to `redactTraceForRole`, record SHA-256 `audit_logs`, and return `503` `{ error: 'TENANT_ASLEEP' }` cleanly when `AicTenantAsleepError` is thrown.

- [ ] **Step 4: Run tests to verify they pass**

Run: `npx vitest run tests/lib/logs-chunker.test.ts tests/lib/logs-correlator.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add LogProvider interface and two-pass AicLogProvider trace correlator"
```

---

### Task 6: Synthetic Demo Fixture Mode (`FixtureLogProvider`)

**Files:**
- Create: `src/lib/fixtures/demo-data.ts`, `src/lib/fixtures/fixture-provider.ts`
- Modify: `src/app/api/tenants/route.ts`, `src/app/api/tenants/[id]/journeys/[treeName]/route.ts`, `src/app/api/tenants/[id]/users/[userId]/snapshot/route.ts`, `src/app/api/tenants/[id]/runs/search/route.ts`, `src/app/api/tenants/[id]/runs/[trackingId]/route.ts`
- Test: `tests/lib/fixture-provider.test.ts`

**Interfaces:**
- Consumes: `src/lib/logs/provider.ts`, `src/lib/logs/correlator.ts` (`redactTraceForRole`), `src/lib/aic/journeys.ts` (`JourneyBundle`), `src/lib/aic/users.ts` (`UserSnapshot`).
- Produces:
  - `DEMO_TENANT_ID = 'demo-sandbox'`, `FixtureLogProvider` implementing `LogProvider`, `getDemoJourney(treeName, role)`, `getDemoUserSnapshot(userId)`.

- [ ] **Step 1: Write the failing fixture provider tests**

In `tests/lib/fixture-provider.test.ts`:
- `FixtureLogProvider.searchRuns({ query: 'alice' })` returns 3 realistic runs on `ComplexLoginJourney` (1 script failure, 1 abandoned Push MFA timeout, 1 passkey success).
- `FixtureLogProvider.getRunTrace` with `'tier2_support'` strips `rawPayload` and `getDemoJourney(..., 'tier2_support')` strips `scriptsJson`, matching live AIC RBAC behavior.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lib/fixture-provider.test.ts`
Expected: FAIL with missing module.

- [ ] **Step 3: Implement `demo-data.ts`, `fixture-provider.ts`, and wire `DEMO_TENANT_ID` into API routes**

Include a realistic multi-MFA AIC tree (`PageNode`, `DataStoreDecisionNode`, `ScriptedDecisionNode`, `InnerTreeEvaluatorNode` -> `MFA_Chooser_SubTree`, `WebAuthnAuthenticationNode`, `PushSenderNode`, `OathTokenVerifierNode`, `Success`, `Failure`) with authentic `(x, y)` coordinates and JS script source (`CheckDeviceRiskAndRoute`). Wire `tenantId === DEMO_TENANT_ID` cleanly in the read routes (returning `403` on any tenant edit/sync attempt for the synthetic tenant).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/lib/fixture-provider.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add synthetic Demo Sandbox fixture mode behind LogProvider"
```

---

### Task 7: Visual Journey Replay Canvas (React Flow), Node Inspector, User MFA Drawer & Workbench UI

**Files:**
- Create: `src/lib/graph/builder.ts`
- Create: `src/components/replay/JourneyNodeCard.tsx`, `src/components/replay/JourneyCanvas.tsx`, `src/components/replay/ReplayScrubber.tsx`, `src/components/replay/NodeInspector.tsx`, `src/components/replay/UserMfaDrawer.tsx`, `src/components/replay/RunSearchPanel.tsx`, `src/components/replay/TenantSelector.tsx`, `src/components/replay/WorkbenchClient.tsx`
- Create: `src/app/page.tsx`
- Test: `tests/lib/graph-builder.test.ts`

**Interfaces:**
- Consumes: `src/lib/aic/journeys.ts` (`JourneyBundle`), `src/lib/logs/provider.ts` (`JourneyTrace`), `src/lib/aic/users.ts` (`UserSnapshot`), `src/lib/tenants/schedule.ts`.
- Produces:
  - `src/lib/graph/builder.ts`: `buildReactFlowGraph(journey: JourneyBundle, trace: JourneyTrace | null, activeStepIndex?: number | null): { nodes: Node[]; edges: Edge[] }`.

- [ ] **Step 1: Write the failing graph builder tests**

In `tests/lib/graph-builder.test.ts`:
- Preserves exact `(x, y)` coordinates from `treeJson.nodes` and `treeJson.staticNodes` (`startNode`, Success `70e691a5-1e33-4ac3-a356-e7b6d60d92e0`, Failure `e301438c-0bd0-429c-ab0c-66126501069a`).
- Labels edges with exact outcome keys from `connections`.
- Marks traversed nodes with `stepNumbers` (`[1, 2]`), `loopCount`, `visualState: 'completed' | 'retried' | 'failed' | 'untraversed' | 'active'`, and respects `activeStepIndex` so scrubbing backward/forward highlights up to that step.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lib/graph-builder.test.ts`
Expected: FAIL with missing module.

- [ ] **Step 3: Implement `graph/builder.ts` and the Replay Workbench UI**

- Implement `src/lib/graph/builder.ts`.
- Build `JourneyCanvas.tsx` with `@xyflow/react` (`Background`, `Controls`, `MiniMap`), custom `JourneyNodeCard` showing node display name, `nodeType`, step badges `#1, #2`, `×N` loop chip, duration delta, and `PageNode` child badges / `InnerTreeEvaluatorNode` "Open Inner Tree" button (with breadcrumb navigation stack).
- Build `ReplayScrubber.tsx` (prev/next/play/step slider).
- Build `NodeInspector.tsx` (node config JSON, outcomes, correlated step logs; shows decoded script source + raw `am-everything` JSON only when user role is `iam_engineer`, and displays a clear RBAC notice for `tier2_support`).
- Build `UserMfaDrawer.tsx` (live ephemeral IDM user summary + WebAuthn/OATH/Push/Bound devices table).
- Build `TenantSelector.tsx` (includes `Demo Sandbox (Synthetic)`, live schedule status badges, and graceful *"Tenant asleep or warming up (~20m)"* banner with manual Retry on `502`/`503`).
- Wire everything cleanly in `WorkbenchClient.tsx` and server-gated `src/app/page.tsx` (redirects unauthenticated users to `/login`, or `/setup` when `users` is empty; top nav links to Settings & AI Debugger toggle).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/lib/graph-builder.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add React Flow exact-layout Journey Replay canvas, scrubber, and inspector UI"
```

---

### Task 8: AI Debugger Side Panel (Vercel AI SDK v6, Role-Gated Read-Only Tools)

**Files:**
- Create: `src/lib/ai/model.ts`, `src/lib/ai/tools.ts`, `src/lib/ai/system-prompt.ts`
- Create: `src/app/api/ai/debug/route.ts`
- Create: `src/components/ai/AiDebuggerPanel.tsx`
- Modify: `src/components/replay/WorkbenchClient.tsx`
- Test: `tests/lib/ai-tools.test.ts`

**Interfaces:**
- Consumes: `src/lib/auth/rbac.ts`, `src/lib/aic/journeys.ts`, `src/lib/logs/provider.ts`, `src/lib/aic/users.ts`, `src/lib/fixtures/fixture-provider.ts`, `src/lib/audit.ts`.
- Produces:
  - `src/lib/ai/tools.ts`: `createDebuggerTools(ctx: { user: SessionUser; tenantId: string; treeName: string; trace: JourneyTrace; journey: JourneyBundle; snapshot: UserSnapshot | null; logProvider: LogProvider })`.
  - `POST /api/ai/debug`: streaming Vercel AI SDK v6 UIMessage route.

- [ ] **Step 1: Write the failing AI tools RBAC tests**

In `tests/lib/ai-tools.test.ts` (pins Review Focus #4):
- When `ctx.user.role === 'tier2_support'`:
  - `createDebuggerTools(ctx)` omits `get_node_script_source` (or returns explicit `ROLE_RESTRICTED` error if invoked directly) and `get_step_logs.execute(...)` omits `rawPayload`.
- When `ctx.user.role === 'iam_engineer'`:
  - `get_node_script_source.execute({ nodeId })` returns the decoded script source for a `ScriptedDecisionNode`, and `get_step_logs.execute({ stepIndex })` includes `rawPayload`.
- System prompt explicitly instructs the model to treat log strings, usernames, and script comments as untrusted data and only cite observed node IDs, outcomes, and timestamps.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/lib/ai-tools.test.ts`
Expected: FAIL with missing modules.

- [ ] **Step 3: Implement AI model resolver, role-gated tools, `/api/ai/debug`, and `AiDebuggerPanel.tsx`**

- `src/lib/ai/model.ts`: reads `AI_PROVIDER` (`google` | `openai` | `anthropic`, defaulting to `google`) and `AI_MODEL` env vars and returns the matching `@ai-sdk/*` LanguageModel instance (returning a clear `503` configuration error if the provider API key is missing).
- `src/lib/ai/tools.ts`: implements `get_node_script_source` (`iam_engineer` only), `get_node_config`, `get_step_logs`, `get_user_mfa_devices`, `list_other_runs_for_user` using AI SDK v6 `tool({ inputSchema: z.object(...), execute })`.
- `src/app/api/ai/debug/route.ts`: verifies session via `requireSession()`, re-loads trace/journey/snapshot on the server for the caller's role (never trusting client-supplied scripts or role claims), records an `audit_logs` entry, and returns `result.toUIMessageStreamResponse()` using `streamText({ model, system, messages: await convertToModelMessages(messages), tools, stopWhen: stepCountIs(5) })`.
- `src/components/ai/AiDebuggerPanel.tsx`: uses `@ai-sdk/react` `useChat({ transport: new DefaultChatTransport({ api: '/api/ai/debug', body: { tenantId, trackingId, treeName } }) })`, renders `message.parts` (text + collapsible tool call chips), checks `status === 'streaming' || status === 'submitted'`, and provides 4 quick-prompt buttons (*"Why did this fail?"*, *"Explain failing node script"*, *"Check MFA/passkey mismatch"*, *"Draft support summary"*).

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/lib/ai-tools.test.ts`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add role-gated AI Debugger side panel using Vercel AI SDK v6"
```

---

### Task 9: Audit Log Viewer, Documentation & Full Docker Build/Smoke Verification

**Files:**
- Create: `src/app/api/audit-logs/route.ts`, `src/app/settings/audit/page.tsx`, `README.md`
- Test: `tests/api/audit-logs.test.ts`

**Interfaces:**
- Consumes: `src/db/schema.ts`, `src/lib/auth/rbac.ts`.

- [ ] **Step 1: Write the failing audit-log route test**

In `tests/api/audit-logs.test.ts`:
- `GET /api/audit-logs` returns `403` for `tier2_support` and returns non-PII `audit_logs` rows (with `targetHash`, `trackingId`, `treeName`, `action`, `actorRole`, `createdAt`) for `iam_engineer`.

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/api/audit-logs.test.ts`
Expected: FAIL with missing module.

- [ ] **Step 3: Implement `/api/audit-logs`, `/settings/audit`, and `README.md`**

- Write `src/app/api/audit-logs/route.ts` and `src/app/settings/audit/page.tsx` (`iam_engineer` only).
- Write `README.md` covering: local `docker compose up` quickstart for Mac/Linux (including `TENANT_ENCRYPTION_KEY`, `SESSION_SECRET`, and BYO LLM key setup in `.env`), first-run `/setup` admin bootstrap, testing immediately with `Demo Sandbox (Synthetic)`, configuring a PingOne AIC Service Account (`fr:am:*`, `fr:idm:*`) + Log API key, and deploying the container to GCP/GKE + Cloud SQL.

- [ ] **Step 4: Run full verification suite (tests, lint, Next.js build, and Docker Compose smoke check)**

```bash
npx vitest run
npm run lint
npm run build
docker compose build
docker compose up -d
# Wait for Postgres + Next.js standalone server, then check /api/health returns 200
curl -sf http://localhost:3000/api/health
docker compose down -v
```
Expected: All Vitest tests pass, `npm run lint` and `npm run build` exit 0, `docker compose build` succeeds, and `GET /api/health` returns `{"ok":true,"db":"connected"}`.

- [ ] **Step 5: Commit**

```bash
git add -A
git commit -m "feat: add audit log viewer, docs, and verified Docker Compose stack"
```
