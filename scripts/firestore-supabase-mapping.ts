/**
 * Canonical 18-collection Firestore -> Supabase PostgreSQL mapping definition.
 *
 * IMPORTANT:
 * This mapping is aligned to the applied SQL migration
 * `20261224074508_trendkhabar_parallel_firestore_schema` and the live
 * Supabase public schema. Collection table names, row columns, primary keys,
 * and conflict targets have been checked against the project schema.
 */

export const SCHEMA_ALIGNMENT_STATUS = {
  verifiedAgainstPr36Sql: true,
  note: 'Verified against migration 20261224074508_trendkhabar_parallel_firestore_schema and the live Supabase public schema on 2026-12-28.',
} as const;

export const FIRESTORE_COLLECTIONS = [
  'posts',
  'categories',
  'tags',
  'navigation',
  'settings',
  'media',
  'uploaded_images',
  'contactInquiries',
  'subscribers',
  'newsletterSignups',
  'sponsors',
  'comments',
  'admins',
  'users',
  'bookmarks',
  'activeSessions',
  'pageVisits',
  'seo_reports',
] as const;

export type FirestoreCollectionKey = (typeof FIRESTORE_COLLECTIONS)[number];

export type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string | number }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null | string }
  | { bytesValue: string }
  | { referenceValue: string }
  | { geoPointValue: { latitude?: number; longitude?: number } }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export interface RawFirestoreDocument {
  /** Full resource name, e.g. projects/<id>/databases/<db>/documents/users/<uid>/bookmarks/<slug> */
  name: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

export interface PlainFirestoreDoc {
  id: string;
  /** Present for subcollection documents (e.g. `users/{userId}/bookmarks/{id}`). */
  parentUserId?: string;
  data: Record<string, unknown>;
  createTime?: string;
  updateTime?: string;
}

export interface CollectionMappingSpec {
  key: FirestoreCollectionKey;
  /** Firestore collection ID (for `bookmarks`, queried as subcollection group `bookmarks` under `users/{userId}`). */
  firestorePath: string;
  isSubcollectionGroup: boolean;
  /** Target Supabase PostgreSQL table name (verify against PR #36 SQL DDL). */
  supabaseTable: string;
  /** Upsert conflict target columns in PostgreSQL. */
  conflictColumns: readonly string[];
  /** Whether the table contains private/admin/PII data. */
  containsPrivateData: boolean;
  /** Exact Firestore source field names defined in firebase-blueprint.json / firestore.rules. */
  knownSourceFields: readonly string[];
  /** Transform a decoded Firestore document into a PostgreSQL row payload. */
  transform: (doc: PlainFirestoreDoc) => {
    row: Record<string, unknown>;
    unmappedFields: string[];
    warnings: string[];
  };
}

export function decodeFirestoreValue(val: FirestoreValue | undefined): unknown {
  if (!val || typeof val !== 'object') return null;
  if ('stringValue' in val) return val.stringValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('timestampValue' in val) return val.timestampValue;
  if ('nullValue' in val) return null;
  if ('bytesValue' in val) return val.bytesValue;
  if ('referenceValue' in val) return val.referenceValue;
  if ('integerValue' in val) {
    const num = Number(val.integerValue);
    return Number.isSafeInteger(num) ? num : String(val.integerValue);
  }
  if ('doubleValue' in val) {
    return typeof val.doubleValue === 'number' && Number.isFinite(val.doubleValue)
      ? val.doubleValue
      : null;
  }
  if ('geoPointValue' in val) {
    return {
      latitude: val.geoPointValue?.latitude ?? 0,
      longitude: val.geoPointValue?.longitude ?? 0,
    };
  }
  if ('arrayValue' in val) {
    const items = Array.isArray(val.arrayValue?.values) ? val.arrayValue.values : [];
    return items.map((item) => decodeFirestoreValue(item));
  }
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    const fields = val.mapValue?.fields;
    if (fields && typeof fields === 'object') {
      for (const [k, v] of Object.entries(fields)) {
        out[k] = decodeFirestoreValue(v);
      }
    }
    return out;
  }
  return null;
}

export function decodeFirestoreDocument(raw: RawFirestoreDocument): PlainFirestoreDoc {
  const parts = (raw.name || '').split('/').filter(Boolean);
  const id = parts[parts.length - 1] || '';
  const docsIdx = parts.indexOf('documents');
  const relPath = docsIdx >= 0 ? parts.slice(docsIdx + 1) : [];
  // Subcollection pattern: users/{userId}/bookmarks/{bookmarkId}
  const parentUserId =
    relPath.length === 4 && relPath[0] === 'users' && relPath[2] === 'bookmarks'
      ? relPath[1]
      : undefined;

  const data: Record<string, unknown> = {};
  if (raw.fields && typeof raw.fields === 'object') {
    for (const [key, val] of Object.entries(raw.fields)) {
      data[key] = decodeFirestoreValue(val);
    }
  }
  return {
    id,
    ...(parentUserId ? { parentUserId } : {}),
    data,
    ...(raw.createTime ? { createTime: raw.createTime } : {}),
    ...(raw.updateTime ? { updateTime: raw.updateTime } : {}),
  };
}

function asString(val: unknown, fallback = ''): string {
  return typeof val === 'string' ? val : fallback;
}

function asNullableString(val: unknown): string | null {
  return typeof val === 'string' ? val : null;
}

function asBoolean(val: unknown, fallback = false): boolean {
  return typeof val === 'boolean' ? val : fallback;
}

function asInteger(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return Math.trunc(val);
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return fallback;
}

function asNullableInteger(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number' && Number.isFinite(val)) return Math.trunc(val);
  if (typeof val === 'string' && val.trim() !== '') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return Math.trunc(parsed);
  }
  return null;
}

function asStringArray(val: unknown): string[] {
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is string => typeof item === 'string');
}

function asIsoTimestamp(val: unknown, fallback?: string): string | null {
  if (typeof val === 'string' && val.trim() !== '') {
    const ms = Date.parse(val);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
    return val;
  }
  if (val && typeof val === 'object') {
    const seconds = (val as { seconds?: unknown; _seconds?: unknown }).seconds ??
      (val as { _seconds?: unknown })._seconds;
    const nanos = (val as { nanoseconds?: unknown; _nanoseconds?: unknown }).nanoseconds ??
      (val as { _nanoseconds?: unknown })._nanoseconds ?? 0;
    if (typeof seconds === 'number' && Number.isFinite(seconds)) {
      const ms = seconds * 1000 + (typeof nanos === 'number' ? Math.floor(nanos / 1_000_000) : 0);
      return new Date(ms).toISOString();
    }
  }
  if (fallback) {
    const ms = Date.parse(fallback);
    if (Number.isFinite(ms)) return new Date(ms).toISOString();
  }
  return null;
}

function asPlainObject(val: unknown): Record<string, unknown> {
  if (val && typeof val === 'object' && !Array.isArray(val)) {
    return val as Record<string, unknown>;
  }
  return {};
}

function findUnmappedFields(data: Record<string, unknown>, known: readonly string[]): string[] {
  const knownSet = new Set(known);
  return Object.keys(data).filter((k) => !knownSet.has(k));
}

export const COLLECTION_MAPPINGS: Record<FirestoreCollectionKey, CollectionMappingSpec> = {
  posts: {
    key: 'posts',
    firestorePath: 'posts',
    isSubcollectionGroup: false,
    supabaseTable: 'posts',
    conflictColumns: ['id'],
    containsPrivateData: true, // Contains drafts, scheduled posts, and authorEmail
    knownSourceFields: [
      'title', 'slug', 'excerpt', 'content', 'featuredImage', 'featuredImageAlt',
      'categorySlug', 'categoryName', 'tagSlugs', 'tagNames',
      'authorUid', 'authorName', 'authorBio', 'authorPhoto', 'authorEmail',
      'status', 'isTrending', 'trendingStartedAtMs', 'trendingExpiresAtMs',
      'isBreaking', 'isFeatured', 'editorsChoice',
      'seoTitle', 'seoDescription', 'readingTimeMinutes', 'viewsCount',
      'scheduledForMs', 'publishedAtMs', 'createdAt', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      const warnings: string[] = [];
      if (d.viewsCount === null || d.viewsCount === undefined) {
        warnings.push('viewsCount missing/null; defaulted to 0');
      }
      const slug = asString(d.slug, doc.id);
      if (slug !== doc.id) {
        warnings.push('slug differs from document ID');
      }
      return {
        row: {
          id: doc.id,
          title: asString(d.title),
          slug,
          excerpt: asString(d.excerpt),
          content: asString(d.content),
          featured_image: asString(d.featuredImage),
          featured_image_alt: asString(d.featuredImageAlt),
          category_slug: asString(d.categorySlug),
          category_name: asString(d.categoryName),
          tag_slugs: asStringArray(d.tagSlugs),
          tag_names: asStringArray(d.tagNames),
          author_uid: asString(d.authorUid),
          author_name: asString(d.authorName),
          author_bio: asNullableString(d.authorBio),
          author_photo: asNullableString(d.authorPhoto),
          author_email: asString(d.authorEmail),
          status: asString(d.status, 'draft'),
          is_trending: asBoolean(d.isTrending),
          trending_started_at_ms: asInteger(d.trendingStartedAtMs),
          trending_expires_at_ms: asInteger(d.trendingExpiresAtMs),
          is_breaking: asBoolean(d.isBreaking),
          is_featured: asBoolean(d.isFeatured),
          editors_choice: asBoolean(d.editorsChoice),
          seo_title: asString(d.seoTitle),
          seo_description: asString(d.seoDescription),
          reading_time_minutes: asInteger(d.readingTimeMinutes, 1),
          views_count: asInteger(d.viewsCount, 0),
          scheduled_for_ms: asInteger(d.scheduledForMs),
          published_at_ms: asInteger(d.publishedAtMs),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.posts.knownSourceFields),
        warnings,
      };
    },
  },
  categories: {
    key: 'categories',
    firestorePath: 'categories',
    isSubcollectionGroup: false,
    supabaseTable: 'categories',
    conflictColumns: ['id'],
    containsPrivateData: false,
    knownSourceFields: ['name', 'slug', 'description', 'displayOrder', 'createdAt', 'updatedAt'],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          name: asString(d.name),
          slug: asString(d.slug, doc.id),
          description: asString(d.description),
          display_order: asInteger(d.displayOrder),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.categories.knownSourceFields),
        warnings: [],
      };
    },
  },
  tags: {
    key: 'tags',
    firestorePath: 'tags',
    isSubcollectionGroup: false,
    supabaseTable: 'tags',
    conflictColumns: ['id'],
    containsPrivateData: false,
    knownSourceFields: ['name', 'slug', 'createdAt', 'updatedAt'],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          name: asString(d.name),
          slug: asString(d.slug, doc.id),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.tags.knownSourceFields),
        warnings: [],
      };
    },
  },
  navigation: {
    key: 'navigation',
    firestorePath: 'navigation',
    isSubcollectionGroup: false,
    supabaseTable: 'navigation',
    conflictColumns: ['id'],
    containsPrivateData: false,
    knownSourceFields: ['label', 'href', 'location', 'displayOrder', 'isActive', 'createdAt', 'updatedAt'],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          label: asString(d.label),
          href: asString(d.href),
          location: asString(d.location, 'header'),
          display_order: asInteger(d.displayOrder),
          is_active: asBoolean(d.isActive, true),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.navigation.knownSourceFields),
        warnings: [],
      };
    },
  },
  settings: {
    key: 'settings',
    firestorePath: 'settings',
    isSubcollectionGroup: false,
    supabaseTable: 'site_settings',
    conflictColumns: ['id'],
    containsPrivateData: false,
    knownSourceFields: [
      'siteName', 'tagline', 'logoText', 'contactEmail',
      'defaultSeoTitle', 'defaultSeoDescription', 'twitterHandle',
      'commentsEnabled', 'newsletterHeading', 'newsletterSubheading',
      'tickerText', 'footerAbout', 'socialLinksJson',
      'ga4MeasurementId', 'gscVerificationTag', 'gscSiteUrl',
      'defaultAuthorName', 'defaultAuthorBio', 'defaultAuthorPhoto',
      'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      const warnings: string[] = [];
      if (doc.id !== 'site') throw new Error('settings/site is the only supported site_settings document.');
      for (const field of ['ga4MeasurementId', 'gscVerificationTag', 'gscSiteUrl'] as const) {
        if (!(field in d)) {
          warnings.push(`${field} omitted in source doc (blueprint marks required, firestore.rules allows optional)`);
        }
      }
      return {
        row: {
          id: doc.id,
          site_name: asString(d.siteName),
          tagline: asString(d.tagline),
          logo_text: asString(d.logoText),
          contact_email: asString(d.contactEmail),
          default_seo_title: asString(d.defaultSeoTitle),
          default_seo_description: asString(d.defaultSeoDescription),
          twitter_handle: asString(d.twitterHandle),
          comments_enabled: asBoolean(d.commentsEnabled),
          newsletter_heading: asString(d.newsletterHeading),
          newsletter_subheading: asString(d.newsletterSubheading),
          ticker_text: asString(d.tickerText),
          footer_about: asString(d.footerAbout),
          social_links_json: asString(d.socialLinksJson, '{}'),
          ga4_measurement_id: asString(d.ga4MeasurementId),
          gsc_verification_tag: asString(d.gscVerificationTag),
          gsc_site_url: asString(d.gscSiteUrl),
          default_author_name: asString(d.defaultAuthorName),
          default_author_bio: asString(d.defaultAuthorBio),
          default_author_photo: asString(d.defaultAuthorPhoto),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.settings.knownSourceFields),
        warnings,
      };
    },
  },
  media: {
    key: 'media',
    firestorePath: 'media',
    isSubcollectionGroup: false,
    supabaseTable: 'media_assets',
    conflictColumns: ['id'],
    containsPrivateData: true, // Admin-only list/get in firestore.rules
    knownSourceFields: [
      'filename', 'mimeType', 'url', 'driveFileId', 'altText', 'caption', 'ownerUid',
      'createdAt', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          filename: asString(d.filename),
          mime_type: asString(d.mimeType),
          url: asString(d.url),
          drive_file_id: asNullableString(d.driveFileId),
          alt_text: asString(d.altText),
          caption: asString(d.caption),
          owner_uid: asString(d.ownerUid),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.media.knownSourceFields),
        warnings: [],
      };
    },
  },
  uploaded_images: {
    key: 'uploaded_images',
    firestorePath: 'uploaded_images',
    isSubcollectionGroup: false,
    supabaseTable: 'uploaded_images',
    conflictColumns: ['id'],
    containsPrivateData: false, // Public get by ID; admin list
    knownSourceFields: [
      'filename', 'mimeType', 'sizeBytes', 'dataBase64', 'ownerUid', 'createdAt', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      const warnings: string[] = [];
      const b64 = asString(d.dataBase64);
      if (b64.length > 0 && asInteger(d.sizeBytes) === 0) {
        warnings.push('sizeBytes missing/zero despite non-empty dataBase64');
      }
      return {
        row: {
          id: doc.id,
          filename: asString(d.filename),
          mime_type: asString(d.mimeType),
          size_bytes: asInteger(d.sizeBytes),
          data_base64: b64,
          owner_uid: asString(d.ownerUid),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.uploaded_images.knownSourceFields),
        warnings,
      };
    },
  },
  contactInquiries: {
    key: 'contactInquiries',
    firestorePath: 'contactInquiries',
    isSubcollectionGroup: false,
    supabaseTable: 'contact_inquiries',
    conflictColumns: ['id'],
    containsPrivateData: true,
    knownSourceFields: [
      'ownerId', 'senderName', 'senderEmail', 'subject', 'message', 'sentViaGmail', 'createdAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          owner_id: asString(d.ownerId),
          sender_name: asString(d.senderName),
          sender_email: asString(d.senderEmail),
          subject: asString(d.subject),
          message: asString(d.message),
          sent_via_gmail: asBoolean(d.sentViaGmail),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.contactInquiries.knownSourceFields),
        warnings: [],
      };
    },
  },
  subscribers: {
    key: 'subscribers',
    firestorePath: 'subscribers',
    isSubcollectionGroup: false,
    supabaseTable: 'newsletter_subscribers',
    conflictColumns: ['id'],
    containsPrivateData: true,
    knownSourceFields: ['ownerId', 'email', 'createdAt'],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          owner_id: asString(d.ownerId, doc.id),
          email: asString(d.email),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.subscribers.knownSourceFields),
        warnings: [],
      };
    },
  },
  newsletterSignups: {
    key: 'newsletterSignups',
    firestorePath: 'newsletterSignups',
    isSubcollectionGroup: false,
    supabaseTable: 'newsletter_signups',
    conflictColumns: ['email_hash'],
    containsPrivateData: true,
    knownSourceFields: ['emailHash', 'email', 'source', 'createdAt'],
    transform: (doc) => {
      const d = doc.data;
      const warnings: string[] = [];
      const emailHash = asString(d.emailHash, doc.id);
      if (!/^[a-f0-9]{64}$/.test(emailHash)) {
        throw new Error('newsletterSignups email hash must be a 64-character lowercase SHA-256 hex value.');
      }
      if (emailHash !== doc.id) {
        warnings.push('emailHash differs from document ID');
      }
      return {
        row: {
          email_hash: emailHash,
          email: asString(d.email),
          source: asString(d.source, 'homepage'),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.newsletterSignups.knownSourceFields),
        warnings,
      };
    },
  },
  sponsors: {
    key: 'sponsors',
    firestorePath: 'sponsors',
    isSubcollectionGroup: false,
    supabaseTable: 'sponsors',
    conflictColumns: ['id'],
    containsPrivateData: true, // Inactive banners and notes are admin-only
    knownSourceFields: [
      'title', 'placement', 'imageUrl', 'altText', 'targetUrl', 'badgeText', 'isActive',
      'advertiserName', 'durationDays', 'startAtMs', 'endAtMs', 'priority', 'notes',
      'createdAt', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          title: asString(d.title),
          placement: asString(d.placement, 'leaderboard'),
          image_url: asString(d.imageUrl),
          alt_text: asString(d.altText),
          target_url: asString(d.targetUrl),
          badge_text: asString(d.badgeText, 'Sponsored'),
          is_active: asBoolean(d.isActive),
          advertiser_name: asNullableString(d.advertiserName),
          duration_days: asNullableInteger(d.durationDays),
          start_at_ms: asNullableInteger(d.startAtMs),
          end_at_ms: asNullableInteger(d.endAtMs),
          priority: asNullableInteger(d.priority),
          notes: asNullableString(d.notes),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.sponsors.knownSourceFields),
        warnings: [],
      };
    },
  },
  comments: {
    key: 'comments',
    firestorePath: 'comments',
    isSubcollectionGroup: false,
    supabaseTable: 'comments',
    conflictColumns: ['id'],
    containsPrivateData: true, // Pending/rejected comments are admin-only
    knownSourceFields: [
      'postSlug', 'postTitle', 'authorName', 'body', 'status', 'createdAt', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          post_slug: asString(d.postSlug),
          post_title: asString(d.postTitle),
          author_name: asString(d.authorName),
          body: asString(d.body),
          status: asString(d.status, 'pending'),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.comments.knownSourceFields),
        warnings: [],
      };
    },
  },
  admins: {
    key: 'admins',
    firestorePath: 'admins',
    isSubcollectionGroup: false,
    supabaseTable: 'admin_profiles',
    conflictColumns: ['uid'],
    containsPrivateData: true,
    knownSourceFields: ['uid', 'email', 'fullName', 'title', 'bio', 'photoURL', 'createdAt', 'updatedAt'],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          uid: asString(d.uid, doc.id),
          email: asString(d.email),
          full_name: asString(d.fullName),
          title: asString(d.title),
          bio: asString(d.bio),
          photo_url: asNullableString(d.photoURL),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.admins.knownSourceFields),
        warnings: [],
      };
    },
  },
  users: {
    key: 'users',
    firestorePath: 'users',
    isSubcollectionGroup: false,
    supabaseTable: 'user_profiles',
    conflictColumns: ['uid'],
    containsPrivateData: true,
    knownSourceFields: ['uid', 'email', 'displayName', 'createdAt', 'updatedAt'],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          uid: asString(d.uid, doc.id),
          email: asString(d.email),
          display_name: asString(d.displayName),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.users.knownSourceFields),
        warnings: [],
      };
    },
  },
  bookmarks: {
    key: 'bookmarks',
    firestorePath: 'bookmarks',
    isSubcollectionGroup: true,
    supabaseTable: 'user_bookmarks',
    conflictColumns: ['user_id', 'id'],
    containsPrivateData: true,
    knownSourceFields: ['ownerId', 'articleSlug', 'articleTitle', 'categoryName', 'createdAt'],
    transform: (doc) => {
      const d = doc.data;
      const warnings: string[] = [];
      const ownerId = asString(d.ownerId, doc.parentUserId || '');
      if (!ownerId) {
        throw new Error('Bookmark owner UID is missing.');
      }
      if (doc.parentUserId && ownerId !== doc.parentUserId) {
        throw new Error('Bookmark owner UID does not match its users/{uid} parent path.');
      }
      return {
        row: {
          user_id: ownerId,
          id: doc.id,
          owner_id: ownerId,
          article_slug: asString(d.articleSlug, doc.id),
          article_title: asString(d.articleTitle),
          category_name: asString(d.categoryName),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.bookmarks.knownSourceFields),
        warnings,
      };
    },
  },
  activeSessions: {
    key: 'activeSessions',
    firestorePath: 'activeSessions',
    isSubcollectionGroup: false,
    supabaseTable: 'active_sessions',
    conflictColumns: ['session_id'],
    containsPrivateData: true,
    knownSourceFields: [
      'sessionId', 'path', 'articleSlug', 'articleTitle', 'country', 'countryCode',
      'city', 'source', 'deviceType', 'lastSeenMs', 'createdAt', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          session_id: doc.id,
          path: asString(d.path, '/'),
          article_slug: asString(d.articleSlug),
          article_title: asString(d.articleTitle),
          country: asString(d.country, 'Unknown'),
          country_code: asString(d.countryCode, 'XX'),
          city: asString(d.city, 'Unknown'),
          source: asString(d.source, 'Direct'),
          device_type: asString(d.deviceType, 'Desktop'),
          last_seen_ms: asInteger(d.lastSeenMs),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.activeSessions.knownSourceFields),
        warnings: [],
      };
    },
  },
  pageVisits: {
    key: 'pageVisits',
    firestorePath: 'pageVisits',
    isSubcollectionGroup: false,
    supabaseTable: 'page_visits',
    conflictColumns: ['id'],
    containsPrivateData: true,
    knownSourceFields: [
      'sessionId', 'path', 'articleSlug', 'articleTitle', 'country', 'countryCode',
      'city', 'source', 'deviceType', 'dwellSeconds', 'visitedAtMs', 'createdAt', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          session_id: asString(d.sessionId),
          path: asString(d.path, '/'),
          article_slug: asString(d.articleSlug),
          article_title: asString(d.articleTitle),
          country: asString(d.country, 'Unknown'),
          country_code: asString(d.countryCode, 'XX'),
          city: asString(d.city, 'Unknown'),
          source: asString(d.source, 'Direct'),
          device_type: asString(d.deviceType, 'Desktop'),
          dwell_seconds: asInteger(d.dwellSeconds),
          visited_at_ms: asInteger(d.visitedAtMs),
          created_at: (asIsoTimestamp(d.createdAt, doc.createTime) ?? undefined),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.pageVisits.knownSourceFields),
        warnings: [],
      };
    },
  },
  seo_reports: {
    key: 'seo_reports',
    firestorePath: 'seo_reports',
    isSubcollectionGroup: false,
    supabaseTable: 'seo_reports',
    conflictColumns: ['id'],
    containsPrivateData: true,
    knownSourceFields: [
      'reportType', 'status', 'syncedAtMs', 'dateRange', 'message', 'data', 'updatedAt',
    ],
    transform: (doc) => {
      const d = doc.data;
      return {
        row: {
          id: doc.id,
          report_type: asString(d.reportType, doc.id),
          status: asString(d.status, 'unconfigured'),
          synced_at_ms: asInteger(d.syncedAtMs),
          date_range: asString(d.dateRange),
          message: asString(d.message),
          data: asPlainObject(d.data),
          updated_at: (asIsoTimestamp(d.updatedAt, doc.updateTime) ?? undefined),
        },
        unmappedFields: findUnmappedFields(d, COLLECTION_MAPPINGS.seo_reports.knownSourceFields),
        warnings: [],
      };
    },
  },
};

export const SUPABASE_TABLE_ALLOWLIST = new Set<string>(
  FIRESTORE_COLLECTIONS.map((key) => COLLECTION_MAPPINGS[key].supabaseTable),
);

/**
 * Redacts potential secrets, email addresses, and base64 image blobs from error messages
 * before writing them to logs or reconciliation reports.
 */
export function sanitizeMigrationError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || 'Unknown error');
  return raw
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/AIza[0-9A-Za-z\-_]{20,}/g, '[REDACTED_API_KEY]')
    .replace(/eyJ[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]+\.[A-Za-z0-9\-_]*/g, '[REDACTED_JWT]')
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/"dataBase64"\s*:\s*"[^"]+"/gi, '"dataBase64":"[REDACTED]"')
    .slice(0, 400);
}
