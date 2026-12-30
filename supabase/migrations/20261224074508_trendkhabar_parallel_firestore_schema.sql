-- Applied to Supabase project nkmoxmdvkfrfqiyaeukq as migration 20261224074508.
-- Empty parallel mirror only. Firebase remains the production database.
-- No Firebase records are read or altered by this migration.

create table if not exists public.posts (
 id text primary key, title text not null, slug text not null unique,
 excerpt text not null default '', content text not null,
 featured_image text not null default '', featured_image_alt text not null default '',
 category_slug text not null default '', category_name text not null default '',
 tag_slugs text[] not null default '{}', tag_names text[] not null default '{}',
 author_uid text not null, author_name text not null, author_bio text, author_photo text,
 author_email text not null, status text not null check (status in ('draft','published','scheduled')),
 is_trending boolean not null default false, trending_started_at_ms bigint not null default 0,
 trending_expires_at_ms bigint not null default 0, is_breaking boolean not null default false,
 is_featured boolean not null default false, editors_choice boolean not null default false,
 seo_title text not null default '', seo_description text not null default '',
 reading_time_minutes integer not null default 1 check (reading_time_minutes between 1 and 120),
 views_count bigint not null default 0 check (views_count >= 0),
 scheduled_for_ms bigint not null default 0, published_at_ms bigint not null default 0,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists posts_status_published_at_idx on public.posts(status,published_at_ms desc);
create index if not exists posts_category_published_at_idx on public.posts(category_slug,published_at_ms desc);
create index if not exists posts_trending_idx on public.posts(is_trending,trending_expires_at_ms desc);
create index if not exists posts_featured_idx on public.posts(is_featured,published_at_ms desc);

create table if not exists public.categories (
 id text primary key, name text not null, slug text not null unique, description text not null default '',
 display_order integer not null default 0 check(display_order between 0 and 1000),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists categories_display_order_idx on public.categories(display_order,name);

create table if not exists public.tags (
 id text primary key, name text not null, slug text not null unique,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.navigation (
 id text primary key, label text not null, href text not null,
 location text not null check(location in ('header','footer')),
 display_order integer not null default 0 check(display_order between 0 and 1000),
 is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists navigation_location_order_idx on public.navigation(location,display_order);

create table if not exists public.site_settings (
 id text primary key default 'site' check(id='site'),
 site_name text not null default '', tagline text not null default '', logo_text text not null default '',
 contact_email text not null default '', default_seo_title text not null default '',
 default_seo_description text not null default '', twitter_handle text not null default '',
 comments_enabled boolean not null default false, newsletter_heading text not null default '',
 newsletter_subheading text not null default '', ticker_text text not null default '',
 footer_about text not null default '', social_links_json text not null default '{}',
 ga4_measurement_id text not null default '', gsc_verification_tag text not null default '',
 gsc_site_url text not null default '', default_author_name text not null default '',
 default_author_bio text not null default '', default_author_photo text not null default '',
 updated_at timestamptz not null default now()
);

create table if not exists public.media_assets (
 id text primary key, filename text not null, mime_type text not null, url text not null,
 drive_file_id text, alt_text text not null default '', caption text not null default '',
 owner_uid text not null, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create table if not exists public.uploaded_images (
 id text primary key, filename text not null,
 mime_type text not null check(mime_type in ('image/jpeg','image/png','image/webp','image/gif')),
 size_bytes bigint not null check(size_bytes between 1 and 675000), data_base64 text not null,
 owner_uid text not null, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create table if not exists public.contact_inquiries (
 id text primary key, owner_id text not null, sender_name text not null,
 sender_email text not null, subject text not null, message text not null,
 sent_via_gmail boolean not null default false, created_at timestamptz not null default now()
);
create index if not exists contact_inquiries_created_at_idx on public.contact_inquiries(created_at desc);

create table if not exists public.admin_profiles (
 uid text primary key, email text not null, full_name text not null, title text not null default '',
 bio text not null default '', photo_url text, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);

create table if not exists public.user_profiles (
 uid text primary key, email text not null, display_name text not null,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);

create table if not exists public.user_bookmarks (
 user_id text not null, id text not null, owner_id text not null, article_slug text not null,
 article_title text not null, category_name text not null, created_at timestamptz not null default now(),
 primary key(user_id,id), check(user_id=owner_id)
);
create index if not exists user_bookmarks_created_at_idx on public.user_bookmarks(user_id,created_at desc);

create table if not exists public.newsletter_subscribers (
 id text primary key, owner_id text not null, email text not null, created_at timestamptz not null default now()
);

create table if not exists public.newsletter_signups (
 email_hash text primary key check(email_hash ~ '^[a-f0-9]{64}$'), email text not null,
 source text not null check(source in ('homepage','footer','article')),
 created_at timestamptz not null default now()
);

create table if not exists public.sponsors (
 id text primary key, title text not null,
 placement text not null check(placement in ('top-banner','leaderboard','sidebar-rect','sidebar-tall','in-article')),
 image_url text not null, alt_text text not null default '', target_url text not null,
 badge_text text not null, is_active boolean not null default false, advertiser_name text,
 duration_days integer check(duration_days between 0 and 3650),
 start_at_ms bigint not null default 0, end_at_ms bigint not null default 0,
 priority integer check(priority between 1 and 100), notes text,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists sponsors_active_placement_idx on public.sponsors(is_active,placement,priority);

create table if not exists public.comments (
 id text primary key, post_slug text not null, post_title text not null, author_name text not null,
 body text not null, status text not null check(status in ('pending','approved','rejected')),
 created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists comments_post_status_created_idx on public.comments(post_slug,status,created_at desc);

create table if not exists public.active_sessions (
 session_id text primary key, path text not null, article_slug text not null default '',
 article_title text not null default '', country text not null default '', country_code text not null default '',
 city text not null default '', source text not null default '',
 device_type text not null check(device_type in ('Mobile','Desktop')),
 last_seen_ms bigint not null default 0, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists active_sessions_last_seen_idx on public.active_sessions(last_seen_ms desc);

create table if not exists public.page_visits (
 id text primary key, session_id text not null, path text not null, article_slug text not null default '',
 article_title text not null default '', country text not null default '', country_code text not null default '',
 city text not null default '', source text not null default '',
 device_type text not null check(device_type in ('Mobile','Desktop')),
 dwell_seconds integer not null default 0 check(dwell_seconds between 0 and 7200),
 visited_at_ms bigint not null default 0, created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index if not exists page_visits_created_at_idx on public.page_visits(created_at desc);
create index if not exists page_visits_article_idx on public.page_visits(article_slug,visited_at_ms desc);

create table if not exists public.seo_reports (
 id text primary key, report_type text not null check(report_type in ('summary','traffic','search','indexing','sitemaps','submission-log')),
 status text not null check(status in ('ok','partial','unconfigured','error')),
 synced_at_ms bigint not null default 0, date_range text not null default '',
 message text not null default '', data jsonb not null default '{}'::jsonb,
 updated_at timestamptz not null default now()
);
create index if not exists seo_reports_type_updated_idx on public.seo_reports(report_type,updated_at desc);

-- Mirror data remains inaccessible through the public Data API until explicit
-- Firebase identity checks and per-table RLS policies are added.
do $$
declare t text;
begin
 foreach t in array array[
  'posts','categories','tags','navigation','site_settings','media_assets','uploaded_images',
  'contact_inquiries','admin_profiles','user_profiles','user_bookmarks','newsletter_subscribers',
  'newsletter_signups','sponsors','comments','active_sessions','page_visits','seo_reports'
 ] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on table public.%I from anon, authenticated',t);
  execute format('grant all on table public.%I to service_role',t);
 end loop;
end $$;
