-- TrendKhabar: server-mediated access baseline.
-- Applied to production Supabase as migration 20261228132204_trendkhabar_server_mediated_rls_baseline.
-- Firebase Authentication remains the identity provider. Application requests pass through server
-- endpoints that verify Firebase ID tokens. The Supabase secret key is server-only and bypasses RLS.
-- Until table-specific public/user policies are deliberately designed, block direct PostgREST access
-- from anon/authenticated roles. Do NOT add permissive allow-all policies to work around this baseline.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon')
     OR NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'Expected Supabase API roles anon and authenticated are missing';
  END IF;
END
$$;

CREATE POLICY "deny_direct_api_access" ON public.posts AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.categories AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.tags AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.navigation AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.site_settings AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.media_assets AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.uploaded_images AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.contact_inquiries AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.admin_profiles AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.user_profiles AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.user_bookmarks AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.newsletter_subscribers AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.newsletter_signups AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.sponsors AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.comments AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.active_sessions AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.page_visits AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);
CREATE POLICY "deny_direct_api_access" ON public.seo_reports AS RESTRICTIVE FOR ALL TO anon, authenticated USING (false) WITH CHECK (false);