CREATE TABLE IF NOT EXISTS "site_settings" (
  "id" text PRIMARY KEY NOT NULL,
  "site_theme" text NOT NULL DEFAULT 'christmas',
  "ambient_effects" boolean NOT NULL DEFAULT true,
  "updated_by" uuid REFERENCES "users"("id") ON DELETE SET NULL,
  "updated_at" timestamptz NOT NULL DEFAULT now()
);
