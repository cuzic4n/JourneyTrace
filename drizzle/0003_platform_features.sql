ALTER TABLE "tenants" ADD COLUMN IF NOT EXISTS "additional_realms" jsonb;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "saved_queries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" text NOT NULL,
  "name" text NOT NULL,
  "query" text NOT NULL DEFAULT '',
  "query_type" text NOT NULL DEFAULT 'auto',
  "preset" text NOT NULL DEFAULT '15m',
  "tree_name" text,
  "error_text" text,
  "status_filter" text NOT NULL DEFAULT 'all',
  "is_shared" boolean NOT NULL DEFAULT true,
  "created_by" uuid NOT NULL REFERENCES "users"("id") ON DELETE CASCADE,
  "created_at" timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "alert_rules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "tenant_id" uuid NOT NULL REFERENCES "tenants"("id") ON DELETE CASCADE,
  "name" text NOT NULL,
  "tree_name" text,
  "window_minutes" integer NOT NULL DEFAULT 15,
  "failure_rate_threshold_pct" integer NOT NULL DEFAULT 25,
  "min_runs" integer NOT NULL DEFAULT 5,
  "webhook_url_enc" text NOT NULL,
  "enabled" boolean NOT NULL DEFAULT true,
  "last_evaluated_at" timestamptz,
  "last_triggered_at" timestamptz,
  "last_status" text,
  "last_summary" text,
  "created_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "created_at" timestamptz NOT NULL DEFAULT now(),
  "updated_at" timestamptz NOT NULL DEFAULT now()
);