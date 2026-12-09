CREATE TABLE IF NOT EXISTS "oidc_settings" (
  "id" text PRIMARY KEY NOT NULL,
  "enabled" boolean NOT NULL DEFAULT false,
  "issuer_url" text NOT NULL DEFAULT '',
  "client_id" text NOT NULL DEFAULT '',
  "client_secret_enc" text NOT NULL DEFAULT '',
  "scopes" text NOT NULL DEFAULT 'openid profile email groups',
  "groups_claim" text NOT NULL DEFAULT 'groups',
  "engineer_groups" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "support_groups" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "default_role" text NOT NULL DEFAULT 'tier2_support',
  "provider_label" text NOT NULL DEFAULT 'Single Sign-On (OIDC)',
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
