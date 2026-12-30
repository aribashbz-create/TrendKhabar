-- Durable raw-source quarantine and reconciliation ledger for Firestore migration.
-- No public API role can read/write these tables; only the server-side service_role may use them.

CREATE TABLE IF NOT EXISTS public.firestore_migration_quarantine (
  source_collection text NOT NULL,
  source_document_path text NOT NULL,
  source_document_id text NOT NULL,
  parent_document_id text,
  source_payload jsonb NOT NULL,
  source_create_time timestamptz,
  source_update_time timestamptz,
  source_sha256 text CHECK (source_sha256 IS NULL OR source_sha256 ~ '^[a-f0-9]{64}$'),
  reason text NOT NULL,
  unmapped_fields text[] NOT NULL DEFAULT '{}'::text[],
  incompatible_reasons jsonb NOT NULL DEFAULT '[]'::jsonb,
  migration_run_id text,
  target_table text,
  target_record_key text,
  review_status text NOT NULL DEFAULT 'pending' CHECK (review_status = ANY (ARRAY['pending','mapped','reviewed','excluded'])),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (source_collection, source_document_path)
);

CREATE INDEX IF NOT EXISTS firestore_migration_quarantine_status_idx
  ON public.firestore_migration_quarantine (review_status, source_collection);

CREATE TABLE IF NOT EXISTS public.firestore_migration_manifest (
  run_id text NOT NULL,
  source_collection text NOT NULL,
  source_count bigint NOT NULL DEFAULT 0 CHECK (source_count >= 0),
  mapped_count bigint NOT NULL DEFAULT 0 CHECK (mapped_count >= 0),
  imported_count bigint NOT NULL DEFAULT 0 CHECK (imported_count >= 0),
  quarantined_count bigint NOT NULL DEFAULT 0 CHECK (quarantined_count >= 0),
  failed_count bigint NOT NULL DEFAULT 0 CHECK (failed_count >= 0),
  skipped_count bigint NOT NULL DEFAULT 0 CHECK (skipped_count >= 0),
  source_sha256 text CHECK (source_sha256 IS NULL OR source_sha256 ~ '^[a-f0-9]{64}$'),
  target_sha256 text CHECK (target_sha256 IS NULL OR target_sha256 ~ '^[a-f0-9]{64}$'),
  status text NOT NULL DEFAULT 'planned' CHECK (status = ANY (ARRAY['planned','dry_run','imported','partial','failed','retained_in_firestore'])),
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  started_at timestamptz,
  finished_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (run_id, source_collection)
);

ALTER TABLE public.firestore_migration_quarantine ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.firestore_migration_manifest ENABLE ROW LEVEL SECURITY;

CREATE POLICY deny_direct_api_access ON public.firestore_migration_quarantine
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY deny_direct_api_access ON public.firestore_migration_manifest
  AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);

REVOKE ALL ON TABLE public.firestore_migration_quarantine FROM anon, authenticated;
REVOKE ALL ON TABLE public.firestore_migration_manifest FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.firestore_migration_quarantine TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.firestore_migration_manifest TO service_role;