import {
  boolean,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';
import type { DebugLogSource } from '@/lib/logs/sources';

export const userRoleEnum = pgEnum('user_role', ['iam_engineer', 'tier2_support']);

export type UserRole = (typeof userRoleEnum.enumValues)[number];

export interface TenantScheduleRecord {
  enabled: boolean;
  onlySpinDown: boolean;
  idleSleep: boolean;
  weekdays: number[];
  spinUpTime: string;
  spinDownTime: string;
  timezone: string;
  weekendSpinDownDays: number[];
  warmupMinutes: number;
}

export const users = pgTable('users', {
  id: uuid('id').defaultRandom().primaryKey(),
  email: text('email').notNull().unique(),
  name: text('name').notNull(),
  passwordHash: text('password_hash').notNull(),
  role: userRoleEnum('role').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const sessions = pgTable('sessions', {
  id: text('id').primaryKey(),
  userId: uuid('user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const invites = pgTable('invites', {
  id: uuid('id').defaultRandom().primaryKey(),
  tokenHash: text('token_hash').notNull().unique(),
  email: text('email').notNull(),
  role: userRoleEnum('role').notNull(),
  invitedBy: uuid('invited_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  usedAt: timestamp('used_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const tenants = pgTable('tenants', {
  id: uuid('id').defaultRandom().primaryKey(),
  name: text('name').notNull(),
  fqdn: text('fqdn').notNull(),
  realm: text('realm').notNull().default('alpha'),
  serviceAccountId: text('service_account_id').notNull(),
  serviceAccountJwkEnc: text('service_account_jwk_enc').notNull(),
  logApiKey: text('log_api_key').notNull(),
  logApiSecretEnc: text('log_api_secret_enc').notNull(),
  managedUserObject: text('managed_user_object'),
  usernameAttribute: text('username_attribute'),
  emailAttribute: text('email_attribute'),
  isActive: boolean('is_active').notNull().default(true),
  scheduleJson: jsonb('schedule_json').$type<TenantScheduleRecord | null>(),
  logSources: jsonb('log_sources').$type<DebugLogSource[] | null>(),
  additionalRealms: jsonb('additional_realms').$type<string[] | null>(),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const journeyCache = pgTable(
  'journey_cache',
  {
    id: uuid('id').defaultRandom().primaryKey(),
    tenantId: uuid('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    realm: text('realm').notNull(),
    treeName: text('tree_name').notNull(),
    rev: text('rev').notNull(),
    treeJson: jsonb('tree_json').$type<Record<string, unknown>>().notNull(),
    nodesJson: jsonb('nodes_json').$type<Record<string, unknown>>().notNull(),
    scriptsJson: jsonb('scripts_json').$type<Record<string, unknown>>().notNull(),
    syncedAt: timestamp('synced_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('journey_cache_tenant_realm_tree_idx').on(
      table.tenantId,
      table.realm,
      table.treeName,
    ),
  ],
);

export const auditLogs = pgTable('audit_logs', {
  id: uuid('id').defaultRandom().primaryKey(),
  actorUserId: uuid('actor_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  actorRole: text('actor_role').notNull(),
  tenantId: uuid('tenant_id'),
  action: text('action').notNull(),
  targetHash: text('target_hash'),
  trackingId: text('tracking_id'),
  treeName: text('tree_name'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const savedQueries = pgTable('saved_queries', {
  id: uuid('id').defaultRandom().primaryKey(),
  tenantId: text('tenant_id').notNull(),
  name: text('name').notNull(),
  query: text('query').notNull().default(''),
  queryType: text('query_type').notNull().default('auto'),
  preset: text('preset').notNull().default('15m'),
  treeName: text('tree_name'),
  errorText: text('error_text'),
  statusFilter: text('status_filter').notNull().default('all'),
  isShared: boolean('is_shared').notNull().default(true),
  createdBy: uuid('created_by')
    .notNull()
    .references(() => users.id, { onDelete: 'cascade' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

export const alertRules = pgTable('alert_rules', {
  id: uuid('id').defaultRandom().primaryKey(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  treeName: text('tree_name'),
  windowMinutes: integer('window_minutes').notNull().default(15),
  failureRateThresholdPct: integer('failure_rate_threshold_pct').notNull().default(25),
  minRuns: integer('min_runs').notNull().default(5),
  webhookUrlEnc: text('webhook_url_enc').notNull(),
  enabled: boolean('enabled').notNull().default(true),
  lastEvaluatedAt: timestamp('last_evaluated_at', { withTimezone: true }),
  lastTriggeredAt: timestamp('last_triggered_at', { withTimezone: true }),
  lastStatus: text('last_status'),
  lastSummary: text('last_summary'),
  createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const oidcSettings = pgTable('oidc_settings', {
  id: text('id').primaryKey(),
  enabled: boolean('enabled').notNull().default(false),
  issuerUrl: text('issuer_url').notNull().default(''),
  clientId: text('client_id').notNull().default(''),
  clientSecretEnc: text('client_secret_enc').notNull().default(''),
  scopes: text('scopes').notNull().default('openid profile email groups'),
  groupsClaim: text('groups_claim').notNull().default('groups'),
  engineerGroups: jsonb('engineer_groups').$type<string[]>().notNull().default([]),
  supportGroups: jsonb('support_groups').$type<string[]>().notNull().default([]),
  defaultRole: text('default_role').notNull().default('tier2_support'),
  providerLabel: text('provider_label').notNull().default('Single Sign-On (OIDC)'),
  updatedBy: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
