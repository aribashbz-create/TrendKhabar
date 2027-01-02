-- TrendKhabar: Supabase Google-Only Auth, User Article Submissions & Admin Moderation
-- Project ref: nkmoxmdvkfrfqiyaeukq
-- Preserves existing 18-table mirror schema and server-mediated RLS baseline.
-- Author emails and private submission metadata remain inaccessible to direct anon/authenticated PostgREST calls.

-- 1. Extend public.posts for user submissions and editorial review statuses
ALTER TABLE public.posts
  ADD COLUMN IF NOT EXISTS is_user_submission boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS submitted_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS submitted_at timestamptz,
  ADD COLUMN IF NOT EXISTS reviewed_by_user_id uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at timestamptz,
  ADD COLUMN IF NOT EXISTS rejection_reason text NOT NULL DEFAULT '';

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'posts_status_check'
      AND conrelid = 'public.posts'::regclass
  ) THEN
    ALTER TABLE public.posts DROP CONSTRAINT posts_status_check;
  END IF;

  ALTER TABLE public.posts
    ADD CONSTRAINT posts_status_check
    CHECK (status IN ('draft', 'published', 'scheduled', 'pending', 'rejected'));
END $$;

CREATE INDEX IF NOT EXISTS posts_submitted_by_user_created_idx
  ON public.posts (submitted_by_user_id, created_at DESC)
  WHERE submitted_by_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS posts_user_submission_status_idx
  ON public.posts (is_user_submission, status, created_at DESC)
  WHERE is_user_submission = true;

-- 2. Admin role allowlist (server-only, preserves existing authorized admin role)
CREATE TABLE IF NOT EXISTS public.admin_role_allowlist (
  email text PRIMARY KEY CHECK (email = lower(email) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$'),
  role text NOT NULL DEFAULT 'admin' CHECK (role IN ('admin', 'editor')),
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.admin_role_allowlist
  DROP CONSTRAINT IF EXISTS admin_role_allowlist_email_check;

ALTER TABLE public.admin_role_allowlist
  ADD CONSTRAINT admin_role_allowlist_email_check
  CHECK (email = lower(email) AND email ~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$');

INSERT INTO public.admin_role_allowlist (email, role, is_active)
VALUES ('aribashbz@gmail.com', 'admin', true)
ON CONFLICT (email) DO UPDATE
SET role = EXCLUDED.role,
    is_active = EXCLUDED.is_active,
    updated_at = now();

ALTER TABLE public.admin_role_allowlist ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'admin_role_allowlist'
      AND policyname = 'deny_direct_api_access'
  ) THEN
    CREATE POLICY "deny_direct_api_access"
      ON public.admin_role_allowlist
      AS RESTRICTIVE FOR ALL
      TO anon, authenticated
      USING (false)
      WITH CHECK (false);
  END IF;
END $$;

REVOKE ALL ON TABLE public.admin_role_allowlist FROM anon, authenticated;
GRANT ALL ON TABLE public.admin_role_allowlist TO service_role;

-- Helper function for future direct-RLS admin checks (verified Supabase Google auth user)
CREATE OR REPLACE FUNCTION public.is_trendkhabar_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, auth
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM auth.users u
    JOIN public.admin_role_allowlist a
      ON lower(u.email) = a.email
    WHERE u.id = auth.uid()
      AND u.email_confirmed_at IS NOT NULL
      AND a.is_active = true
      AND a.role = 'admin'
  );
$$;

-- 3. Public-safe view of published posts (NEVER exposes author_email or internal reviewer fields)
CREATE OR REPLACE VIEW public.published_posts_public AS
SELECT
  id,
  title,
  slug,
  excerpt,
  content,
  featured_image,
  featured_image_alt,
  category_slug,
  category_name,
  tag_slugs,
  tag_names,
  author_name,
  author_bio,
  author_photo,
  status,
  is_user_submission,
  is_trending,
  trending_started_at_ms,
  trending_expires_at_ms,
  is_breaking,
  is_featured,
  editors_choice,
  seo_title,
  seo_description,
  reading_time_minutes,
  views_count,
  published_at_ms,
  created_at,
  updated_at
FROM public.posts
WHERE status = 'published';

REVOKE ALL ON TABLE public.published_posts_public FROM anon, authenticated;
GRANT SELECT ON TABLE public.published_posts_public TO service_role;

-- 4. Provision public read / server-only write Storage bucket for submitted article images
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'article-images',
  'article-images',
  true,
  409600,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE
SET public = true,
    file_size_limit = 409600,
    allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp'];

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'public_read_article_images'
  ) THEN
    CREATE POLICY "public_read_article_images"
      ON storage.objects
      FOR SELECT
      TO anon, authenticated
      USING (bucket_id = 'article-images');
  END IF;
END $$;
