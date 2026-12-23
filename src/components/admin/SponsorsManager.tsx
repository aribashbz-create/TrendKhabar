import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  CalendarClock,
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  Layers,
  Link2,
  Megaphone,
  Pause,
  Play,
  Plus,
  Rocket,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { invalidateSeoCache } from '../../lib/indexingClient.ts';
import { checkIsAuthorizedFirebaseAdmin } from '../../lib/firebase.ts';
import {
  getAdminImageUploadErrorMessage,
  MAX_ADMIN_IMAGE_BYTES,
  uploadAdminImageFile,
} from '../../lib/mediaStorage.ts';
import {
  addAdminMediaAsset,
  deleteSponsorBannerRecord,
  getAdminMedia,
  getAdminSponsorBanners,
  normalizeAssetUrl,
  saveSponsorBanner,
} from '../../lib/newsStore.ts';
import type { MediaItem, SponsorBanner, SponsorPlacement } from '../../types/news.ts';
import { useAdminAuth } from './AdminAuthContext.tsx';

type ImageSourceMode = 'upload' | 'url' | 'library';
type CampaignStatus = 'live' | 'scheduled' | 'paused' | 'expired';
type DurationMode = '1' | '3' | '7' | '14' | '30' | '90' | 'custom' | 'always';

const DAY_MS = 24 * 60 * 60 * 1000;

const PLACEMENT_OPTIONS: Array<{
  value: SponsorPlacement;
  label: string;
  shortLabel: string;
  hint: string;
  recommendedSize: string;
  previewAspect: string;
}> = [
  {
    value: 'top-banner',
    label: 'Top Website Banner',
    shortLabel: 'Top Banner',
    hint: 'Top of every page, right below the main header',
    recommendedSize: '1200 × 120 px (10:1)',
    previewAspect: 'aspect-[970/90] sm:aspect-[10/1] max-h-[112px]',
  },
  {
    value: 'leaderboard',
    label: 'Homepage Leaderboard',
    shortLabel: 'Leaderboard',
    hint: 'Wide banner below Top Stories & section pages',
    recommendedSize: '728 × 90 px (or 1456 × 180 retina)',
    previewAspect: 'aspect-[728/90] max-h-[110px]',
  },
  {
    value: 'in-article',
    label: 'In-Article Banner',
    shortLabel: 'In-Article',
    hint: 'Midway inside long-form articles',
    recommendedSize: '1200 × 375 px (16:5)',
    previewAspect: 'aspect-[16/5] max-h-[170px]',
  },
  {
    value: 'sidebar-rect',
    label: 'Sidebar Rectangle',
    shortLabel: 'Sidebar Rect',
    hint: 'Upper sidebar on Home & Article pages',
    recommendedSize: '300 × 250 px (6:5)',
    previewAspect: 'aspect-[6/5] max-h-[210px] max-w-[252px]',
  },
  {
    value: 'sidebar-tall',
    label: 'Sidebar Tall',
    shortLabel: 'Sidebar Tall',
    hint: 'Lower sticky sidebar on Category & Article pages',
    recommendedSize: '300 × 600 px (1:2)',
    previewAspect: 'aspect-[300/600] max-h-[290px] max-w-[145px]',
  },
];

const DURATION_PRESETS: Array<{ value: DurationMode; label: string }> = [
  { value: '1', label: '1 Day' },
  { value: '3', label: '3 Days' },
  { value: '7', label: '7 Days' },
  { value: '14', label: '14 Days' },
  { value: '30', label: '30 Days' },
  { value: '90', label: '90 Days' },
  { value: 'custom', label: 'Custom' },
  { value: 'always', label: 'Always On' },
];

const BADGE_PRESETS = ['Sponsored', 'Advertisement', 'Partner', 'Featured'];

const inputClass =
  'w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20';

function readAdSenseAccountId(): string {
  if (typeof document === 'undefined') return '';
  const meta = document.head.querySelector('meta[name="google-adsense-account"]');
  return meta?.getAttribute('content')?.trim() || '';
}

function getCampaignStatus(item: SponsorBanner, nowMs: number): CampaignStatus {
  if (!item.isActive) return 'paused';
  if (item.startAtMs && item.startAtMs > nowMs) return 'scheduled';
  if (item.endAtMs && item.endAtMs < nowMs) return 'expired';
  return 'live';
}

function formatDateTime(ms: number): string {
  return new Date(ms).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function toDatetimeLocalValue(ms: number): string {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function formatRelativeDuration(msDiff: number): string {
  const abs = Math.abs(msDiff);
  const days = Math.floor(abs / DAY_MS);
  const hours = Math.floor((abs % DAY_MS) / (60 * 60 * 1000));
  const mins = Math.max(1, Math.floor((abs % (60 * 60 * 1000)) / (60 * 1000)));
  if (days >= 1) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
  if (hours >= 1) return `${hours}h`;
  return `${mins}m`;
}

function getScheduleBadgeText(item: SponsorBanner, status: CampaignStatus, nowMs: number): string {
  if (status === 'paused') return 'Paused';
  if (status === 'scheduled' && item.startAtMs) {
    return `Starts in ${formatRelativeDuration(item.startAtMs - nowMs)}`;
  }
  if (status === 'expired' && item.endAtMs) {
    return `Ended ${formatRelativeDuration(nowMs - item.endAtMs)} ago`;
  }
  if (item.endAtMs && item.endAtMs > nowMs) {
    return `${formatRelativeDuration(item.endAtMs - nowMs)} left`;
  }
  return 'Always on';
}

function deriveDurationMode(days?: number, endAtMs?: number): { mode: DurationMode; custom: string } {
  if (!endAtMs || endAtMs <= 0) return { mode: 'always', custom: '7' };
  const safeDays = Math.max(1, Math.round(days || 0));
  if (['1', '3', '7', '14', '30', '90'].includes(String(safeDays))) {
    return { mode: String(safeDays) as DurationMode, custom: String(safeDays) };
  }
  return { mode: 'custom', custom: String(safeDays || 7) };
}

function appendUtmParams(rawUrl: string, campaignTitle: string): string {
  const trimmed = rawUrl.trim();
  if (!/^https:\/\/.+/.test(trimmed)) return trimmed;
  try {
    const parsed = new URL(trimmed);
    if (!parsed.searchParams.has('utm_source')) {
      parsed.searchParams.set('utm_source', 'trendkhabar');
    }
    if (!parsed.searchParams.has('utm_medium')) {
      parsed.searchParams.set('utm_medium', 'sponsor_banner');
    }
    if (!parsed.searchParams.has('utm_campaign')) {
      const slug = campaignTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '')
        .slice(0, 48);
      parsed.searchParams.set('utm_campaign', slug || 'direct-sponsor');
    }
    return parsed.toString();
  } catch {
    return trimmed;
  }
}

interface SponsorsManagerProps {
  hasGoogleAdmin: boolean;
  compact?: boolean;
}

export function SponsorsManager({
  hasGoogleAdmin,
}: SponsorsManagerProps) {
  const [sponsors, setSponsors] = useState<SponsorBanner[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | CampaignStatus>('all');
  const [placementFilter, setPlacementFilter] = useState<'all' | SponsorPlacement>('all');
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [nowMs, setNowMs] = useState(() => Date.now());

  const [sourceMode, setSourceMode] = useState<ImageSourceMode>('upload');
  const [mediaLibrary, setMediaLibrary] = useState<MediaItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [failedImageUrls, setFailedImageUrls] = useState<Record<string, boolean>>({});
  const markImageFailed = (url: string) => {
    setFailedImageUrls((prev) => (prev[url] ? prev : { ...prev, [url]: true }));
  };
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const formTopRef = useRef<HTMLFormElement | null>(null);

  const [title, setTitle] = useState('');
  const [advertiserName, setAdvertiserName] = useState('');
  const [placement, setPlacement] = useState<SponsorPlacement>('top-banner');
  const [imageUrl, setImageUrl] = useState('');
  const [altText, setAltText] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [badgeText, setBadgeText] = useState('Sponsored');
  const [priority, setPriority] = useState('50');
  const [notes, setNotes] = useState('');
  const [startMode, setStartMode] = useState<'now' | 'scheduled'>('now');
  const [startDateInput, setStartDateInput] = useState(() =>
    toDatetimeLocalValue(Date.now() + 60 * 60 * 1000),
  );
  const [durationMode, setDurationMode] = useState<DurationMode>('7');
  const [customDays, setCustomDays] = useState('7');

  const adSenseId = useMemo(() => readAdSenseAccountId(), []);

  // Keep relative countdowns gently updated once per minute while open.
  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(timer);
  }, []);

  const selectedPlacement = useMemo(
    () => PLACEMENT_OPTIONS.find((opt) => opt.value === placement) || PLACEMENT_OPTIONS[0],
    [placement],
  );

  const enrichedSponsors = useMemo(
    () =>
      sponsors.map((item) => ({
        item,
        status: getCampaignStatus(item, nowMs),
      })),
    [sponsors, nowMs],
  );

  const stats = useMemo(() => {
    const live = enrichedSponsors.filter((s) => s.status === 'live');
    const scheduled = enrichedSponsors.filter((s) => s.status === 'scheduled');
    const pausedOrExpired = enrichedSponsors.filter(
      (s) => s.status === 'paused' || s.status === 'expired',
    );
    const coveredSlots = new Set(live.map((s) => s.item.placement)).size;
    return {
      live: live.length,
      scheduled: scheduled.length,
      pausedOrExpired: pausedOrExpired.length,
      coveredSlots,
      totalSlots: PLACEMENT_OPTIONS.length,
    };
  }, [enrichedSponsors]);

  const visibleSponsors = useMemo(
    () =>
      enrichedSponsors.filter(({ item, status }) => {
        if (statusFilter !== 'all' && status !== statusFilter) return false;
        if (placementFilter !== 'all' && item.placement !== placementFilter) return false;
        return true;
      }),
    [enrichedSponsors, statusFilter, placementFilter],
  );

  const computedSchedule = useMemo(() => {
    const effectiveDays =
      durationMode === 'always'
        ? 0
        : durationMode === 'custom'
          ? Math.min(3650, Math.max(1, Math.round(Number(customDays) || 1)))
          : Number(durationMode);

    let startAtMs = nowMs;
    if (startMode === 'scheduled') {
      const parsed = Date.parse(startDateInput);
      startAtMs = Number.isFinite(parsed) && parsed > 0 ? parsed : nowMs;
    }

    const endAtMs = effectiveDays > 0 ? startAtMs + effectiveDays * DAY_MS : 0;
    return {
      durationDays: effectiveDays,
      startAtMs: startMode === 'scheduled' ? startAtMs : editingId ? startAtMs : 0,
      effectiveStartMs: startAtMs,
      endAtMs,
    };
  }, [durationMode, customDays, startMode, startDateInput, nowMs, editingId]);

  const loadSponsors = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const items = await getAdminSponsorBanners();
      setSponsors(items);
      setNowMs(Date.now());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load ad campaigns.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!hasGoogleAdmin) {
      setLoading(false);
      setSponsors([]);
      return;
    }
    void loadSponsors();
  }, [hasGoogleAdmin, loadSponsors]);

  const loadLibrary = useCallback(async () => {
    if (!hasGoogleAdmin || loadingLibrary) return;
    setLoadingLibrary(true);
    setError('');
    try {
      const items = await getAdminMedia();
      setMediaLibrary(items);
      setLibraryLoaded(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Media Library.');
    } finally {
      setLoadingLibrary(false);
    }
  }, [hasGoogleAdmin, loadingLibrary]);

  const handleSourceModeChange = (mode: ImageSourceMode) => {
    setSourceMode(mode);
    if (mode === 'library' && !libraryLoaded) {
      void loadLibrary();
    }
  };

  const resetForm = () => {
    setTitle('');
    setAdvertiserName('');
    setPlacement('top-banner');
    setImageUrl('');
    setAltText('');
    setTargetUrl('');
    setBadgeText('Sponsored');
    setPriority('50');
    setNotes('');
    setStartMode('now');
    setStartDateInput(toDatetimeLocalValue(Date.now() + 60 * 60 * 1000));
    setDurationMode('7');
    setCustomDays('7');
    setEditingId(null);
    setSourceMode('upload');
    setUploadProgress(null);
    setShowAdvanced(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const populateFormFromBanner = (item: SponsorBanner, isDuplicate = false) => {
    setEditingId(isDuplicate ? null : item.id);
    setTitle(isDuplicate ? `${item.title} (Copy)`.slice(0, 120) : item.title);
    setAdvertiserName(item.advertiserName || '');
    setPlacement(item.placement);
    setImageUrl(item.imageUrl);
    setAltText(item.altText);
    setTargetUrl(item.targetUrl);
    setBadgeText(item.badgeText || 'Sponsored');
    setPriority(String(item.priority ?? 50));
    setNotes(item.notes || '');
    setSourceMode(item.imageUrl.startsWith('/api/media/') ? 'upload' : 'url');

    if (!isDuplicate && item.startAtMs && item.startAtMs > Date.now()) {
      setStartMode('scheduled');
      setStartDateInput(toDatetimeLocalValue(item.startAtMs));
    } else {
      setStartMode('now');
      setStartDateInput(toDatetimeLocalValue(Date.now() + 60 * 60 * 1000));
    }

    const dur = deriveDurationMode(item.durationDays, item.endAtMs);
    setDurationMode(dur.mode);
    setCustomDays(dur.custom);
    if (item.notes || (item.priority && item.priority !== 50) || item.altText) {
      setShowAdvanced(true);
    }
    setError('');
    setNotice('');
    formTopRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const { firebaseUser, ensureAuthReady } = useAdminAuth();

  const handleBannerUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || uploading) return;

    const user = (await ensureAuthReady()) || firebaseUser;
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setError('An active authorized admin session is required to upload a banner image.');
      input.value = '';
      return;
    }

    if (file.size > MAX_ADMIN_IMAGE_BYTES) {
      setError('Banner image must be 8 MB or smaller.');
      input.value = '';
      return;
    }

    setUploading(true);
    setUploadProgress(5);
    setError('');
    setNotice('');
    try {
      const uploaded = await uploadAdminImageFile(user, file, setUploadProgress);
      const fallbackAlt = altText.trim() || title.trim() || file.name.replace(/\.[^.]+$/, '');
      setImageUrl(uploaded.url);
      if (!altText.trim()) setAltText(fallbackAlt.slice(0, 240));
      setLibraryLoaded(false);
      try {
        await addAdminMediaAsset(user, {
          filename: file.name,
          mimeType: uploaded.mimeType,
          url: uploaded.url,
          altText: fallbackAlt,
          caption: 'Sponsor banner creative',
        });
        setNotice('Banner uploaded. Check the preview below and publish when ready.');
        window.setTimeout(() => setNotice(''), 4000);
      } catch (metaErr) {
        setError(
          `Banner uploaded and attached to this campaign, but could not add it to the Media Library index: ${
            metaErr instanceof Error ? metaErr.message : 'Unknown error.'
          }`,
        );
      }
    } catch (err) {
      setError(getAdminImageUploadErrorMessage(err));
    } finally {
      setUploading(false);
      setUploadProgress(null);
      input.value = '';
    }
  };

  const handleSelectLibraryAsset = (asset: MediaItem) => {
    setImageUrl(asset.url);
    if (!altText.trim() && asset.altText) {
      setAltText(asset.altText.slice(0, 240));
    }
    setNotice('Selected image from Media Library.');
    window.setTimeout(() => setNotice(''), 2500);
  };

  const persistCampaign = async (publishActive: boolean) => {
    if (!title.trim()) {
      setError('Enter a campaign title.');
      return;
    }
    if (!imageUrl.trim() || !/^(https?:\/\/|\/)/i.test(imageUrl.trim())) {
      setError('Upload a banner image, pick from Library, or paste a valid https:// image URL.');
      return;
    }
    if (!/^https:\/\/.+/.test(targetUrl.trim())) {
      setError('Enter a valid redirect URL starting with https://');
      return;
    }

    const now = Date.now();
    let startAtMs = 0;
    if (startMode === 'scheduled') {
      const parsed = Date.parse(startDateInput);
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setError('Pick a valid start date and time.');
        return;
      }
      startAtMs = Math.round(parsed);
    } else if (publishActive) {
      startAtMs = now;
    }

    const durationDays =
      durationMode === 'always'
        ? 0
        : durationMode === 'custom'
          ? Math.min(3650, Math.max(1, Math.round(Number(customDays) || 1)))
          : Number(durationMode);

    const endAtMs = durationDays > 0 ? (startAtMs || now) + durationDays * DAY_MS : 0;

    setSaving(true);
    setError('');
    setNotice('');
    try {
      await saveSponsorBanner(
        {
          title,
          advertiserName,
          placement,
          imageUrl,
          altText,
          targetUrl,
          badgeText,
          isActive: publishActive,
          durationDays,
          startAtMs,
          endAtMs,
          priority: Math.min(100, Math.max(1, Math.round(Number(priority) || 50))),
          notes,
        },
        editingId,
      );
      setNotice(
        editingId
          ? 'Ad campaign updated.'
          : publishActive
            ? startMode === 'scheduled'
              ? 'Ad campaign scheduled successfully.'
              : 'Ad campaign is now live on your website!'
            : 'Ad campaign saved as paused draft.',
      );
      resetForm();
      void invalidateSeoCache({ trigger: 'sponsor-save' });
      await loadSponsors();
      window.setTimeout(() => setNotice(''), 4000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save ad campaign.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: SponsorBanner) => {
    setSaving(true);
    setError('');
    try {
      const now = Date.now();
      const willActivate = !item.isActive;
      // If reactivating an expired campaign that has a duration, restart it for that many days from now.
      const isExpired = Boolean(item.endAtMs && item.endAtMs < now);
      const nextStartAtMs = willActivate && isExpired ? now : item.startAtMs || 0;
      const nextEndAtMs =
        willActivate && isExpired && item.durationDays && item.durationDays > 0
          ? now + item.durationDays * DAY_MS
          : item.endAtMs || 0;

      await saveSponsorBanner(
        {
          title: item.title,
          advertiserName: item.advertiserName,
          placement: item.placement,
          imageUrl: item.imageUrl,
          altText: item.altText,
          targetUrl: item.targetUrl,
          badgeText: item.badgeText,
          isActive: willActivate,
          durationDays: item.durationDays || 0,
          startAtMs: nextStartAtMs,
          endAtMs: nextEndAtMs,
          priority: item.priority || 50,
          notes: item.notes || '',
        },
        item.id,
      );
      setNotice(
        willActivate
          ? isExpired
            ? 'Campaign renewed and published live.'
            : 'Campaign resumed live.'
          : 'Campaign paused.',
      );
      void invalidateSeoCache({ trigger: 'sponsor-toggle' });
      await loadSponsors();
      window.setTimeout(() => setNotice(''), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update campaign status.');
    } finally {
      setSaving(false);
    }
  };

  const handleExtendDays = async (item: SponsorBanner, extraDays: number) => {
    setSaving(true);
    setError('');
    try {
      const now = Date.now();
      const baseMs = item.endAtMs && item.endAtMs > now ? item.endAtMs : now;
      const nextEndAtMs = baseMs + extraDays * DAY_MS;
      const nextDurationDays = Math.min(3650, (item.durationDays || 0) + extraDays);

      await saveSponsorBanner(
        {
          title: item.title,
          advertiserName: item.advertiserName,
          placement: item.placement,
          imageUrl: item.imageUrl,
          altText: item.altText,
          targetUrl: item.targetUrl,
          badgeText: item.badgeText,
          isActive: true,
          durationDays: nextDurationDays,
          startAtMs: item.startAtMs || now,
          endAtMs: nextEndAtMs,
          priority: item.priority || 50,
          notes: item.notes || '',
        },
        item.id,
      );
      setNotice(`Extended "${item.title}" by ${extraDays} days.`);
      void invalidateSeoCache({ trigger: 'sponsor-extend' });
      await loadSponsors();
      window.setTimeout(() => setNotice(''), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to extend campaign.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setSaving(true);
    setError('');
    try {
      await deleteSponsorBannerRecord(id);
      setConfirmDeleteId(null);
      if (editingId === id) resetForm();
      void invalidateSeoCache({ trigger: 'sponsor-delete' });
      await loadSponsors();
      setNotice('Ad campaign deleted.');
      window.setTimeout(() => setNotice(''), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete ad campaign.');
    } finally {
      setSaving(false);
    }
  };

  const previewSrc = normalizeAssetUrl(imageUrl);
  const canPreviewImage = /^(https?:\/\/|\/)/i.test(previewSrc);
  const previewLabel = advertiserName.trim()
    ? `${advertiserName.trim()} · ${title.trim() || 'Campaign Preview'}`
    : title.trim() || 'Campaign Preview';

  return (
    <div className="space-y-6 max-w-5xl">
      {/* Top KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#6E6E73]">
            <span>Live Campaigns</span>
            <span className="w-2 h-2 rounded-full bg-[#15803D]" />
          </div>
          <div className="text-3xl font-semibold text-[#1D1D1F] mt-2 tabular-nums">
            {stats.live}
          </div>
          <p className="text-xs text-[#6E6E73] mt-1">Showing on site right now</p>
        </div>

        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#6E6E73]">
            <span>Scheduled</span>
            <CalendarClock className="w-4 h-4 text-[#0071E3]" />
          </div>
          <div className="text-3xl font-semibold text-[#1D1D1F] mt-2 tabular-nums">
            {stats.scheduled}
          </div>
          <p className="text-xs text-[#6E6E73] mt-1">Waiting for start time</p>
        </div>

        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#6E6E73]">
            <span>Paused / Expired</span>
            <Pause className="w-4 h-4 text-[#86868B]" />
          </div>
          <div className="text-3xl font-semibold text-[#1D1D1F] mt-2 tabular-nums">
            {stats.pausedOrExpired}
          </div>
          <p className="text-xs text-[#6E6E73] mt-1">Ready to renew or edit</p>
        </div>

        <div className="bg-white border border-[#E5E5EA] rounded-2xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.03)]">
          <div className="flex items-center justify-between text-xs font-medium text-[#6E6E73]">
            <span>Slots Filled</span>
            <Layers className="w-4 h-4 text-[#0071E3]" />
          </div>
          <div className="text-3xl font-semibold text-[#1D1D1F] mt-2 tabular-nums">
            {stats.coveredSlots}
            <span className="text-lg font-normal text-[#86868B]">/{stats.totalSlots}</span>
          </div>
          <p className="text-xs text-[#6E6E73] mt-1">Empty slots stay hidden</p>
        </div>
      </div>

      {/* Main Campaign Studio Card */}
      <section className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E5E5EA]">
          <div>
            <h2 className="text-xl font-semibold text-[#1D1D1F] flex items-center gap-2">
              <Megaphone className="w-5 h-5 text-[#0071E3]" />
              <span>{editingId ? 'Edit Ad Campaign' : 'Create Sponsored Ad Banner'}</span>
            </h2>
            <p className="text-sm text-[#6E6E73] mt-1">
              Upload a banner or paste an image URL, set the clickable redirect link, choose how
              many days it runs, and publish live on Trend Khabar.
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-3 py-1.5 text-xs font-medium text-[#15803D]">
            <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            <span>
              AdSense Auto Ads Active{adSenseId ? ` · ${adSenseId}` : ''}
            </span>
          </div>
        </div>

        {!hasGoogleAdmin ? (
          <div className="rounded-xl bg-[#FFF7ED] border border-[#FED7AA] px-4 py-5 space-y-1">
            <p className="text-sm font-semibold text-[#7C2D12]">
              Verified admin session required
            </p>
            <p className="text-xs text-[#9A3412] leading-relaxed">
              Sign in with a verified admin account to upload banner creatives, schedule campaigns,
              and publish sponsors.
            </p>
          </div>
        ) : (
          <>
            {error && (
              <div className="flex items-start gap-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm font-medium text-[#DC2626]">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {notice && (
              <div className="flex items-center gap-2 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-4 py-3 text-sm font-medium text-[#15803D]">
                <Check className="w-4 h-4 shrink-0" />
                <span>{notice}</span>
              </div>
            )}

            <form
              ref={formTopRef}
              onSubmit={(e) => {
                e.preventDefault();
                void persistCampaign(true);
              }}
              className="space-y-6"
            >
              {/* Step 1: Placement Selector Cards */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <label className="text-sm font-semibold text-[#1D1D1F]">
                    1. Choose Ad Placement
                  </label>
                  <span className="text-xs text-[#6E6E73]">
                    Recommended: {selectedPlacement.recommendedSize}
                  </span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5">
                  {PLACEMENT_OPTIONS.map((opt) => {
                    const active = placement === opt.value;
                    const liveInSlot = enrichedSponsors.filter(
                      (s) => s.item.placement === opt.value && s.status === 'live',
                    ).length;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => setPlacement(opt.value)}
                        className={`text-left rounded-xl border p-3 transition-all cursor-pointer ${
                          active
                            ? 'border-[#0071E3] bg-[#EFF6FF] ring-2 ring-[#0071E3]/15'
                            : 'border-[#E5E5EA] bg-[#F5F5F7]/50 hover:border-[#C7C7CC] hover:bg-white'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span
                            className={`text-xs font-semibold ${
                              active ? 'text-[#0071E3]' : 'text-[#1D1D1F]'
                            }`}
                          >
                            {opt.shortLabel}
                          </span>
                          {liveInSlot > 0 && (
                            <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-[#ECFDF5] text-[#15803D]">
                              {liveInSlot} live
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-[#6E6E73] mt-1 leading-snug line-clamp-2">
                          {opt.hint}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Step 2: Banner Creative */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-semibold text-[#1D1D1F]">
                    2. Banner Image (Upload or URL)
                  </label>
                  <div className="inline-flex rounded-lg border border-[#D2D2D7] bg-[#F5F5F7] p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => handleSourceModeChange('upload')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                        sourceMode === 'upload'
                          ? 'bg-white text-[#1D1D1F] shadow-sm'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                      }`}
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>Upload Image</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSourceModeChange('url')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                        sourceMode === 'url'
                          ? 'bg-white text-[#1D1D1F] shadow-sm'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                      }`}
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      <span>Image URL Only</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSourceModeChange('library')}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                        sourceMode === 'library'
                          ? 'bg-white text-[#1D1D1F] shadow-sm'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                      }`}
                    >
                      <ImageIcon className="w-3.5 h-3.5" />
                      <span>Media Library</span>
                    </button>
                  </div>
                </div>

                {sourceMode === 'upload' && (
                  <div className="rounded-xl border border-dashed border-[#C7C7CC] bg-[#F5F5F7]/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-0.5">
                      <p className="text-sm font-medium text-[#1D1D1F]">
                        {uploading
                          ? `Optimizing & uploading... ${uploadProgress ?? 0}%`
                          : imageUrl && imageUrl.startsWith('/api/media/')
                            ? 'Uploaded banner creative attached'
                            : 'Choose your banner image file'}
                      </p>
                      <p className="text-xs text-[#6E6E73]">
                        JPG, PNG, WebP, or GIF up to 8 MB · Ideal size: {selectedPlacement.recommendedSize}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/jpeg,image/png,image/webp,image/gif"
                        onChange={handleBannerUpload}
                        disabled={uploading || saving}
                        className="hidden"
                      />
                      <button
                        type="button"
                        disabled={uploading || saving}
                        onClick={() => fileInputRef.current?.click()}
                        className="inline-flex items-center gap-1.5 min-h-[40px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
                      >
                        <Upload className="w-4 h-4" />
                        <span>{uploading ? 'Uploading...' : imageUrl ? 'Replace Image' : 'Upload File'}</span>
                      </button>
                    </div>
                  </div>
                )}

                {sourceMode === 'upload' && uploading && (
                  <div className="w-full h-1.5 rounded-full bg-[#E5E5EA] overflow-hidden">
                    <div
                      className="h-full bg-[#0071E3] transition-all duration-200"
                      style={{ width: `${Math.min(100, Math.max(8, uploadProgress ?? 8))}%` }}
                    />
                  </div>
                )}

                {sourceMode === 'url' && (
                  <input
                    type="text"
                    value={imageUrl}
                    onChange={(e) => setImageUrl(e.target.value)}
                    placeholder="https://cdn.example.com/sponsor-banner.webp"
                    className={inputClass}
                  />
                )}

                {sourceMode === 'library' && (
                  <div className="rounded-xl border border-[#E5E5EA] bg-[#F5F5F7]/50 p-3">
                    {loadingLibrary ? (
                      <p className="text-xs text-[#6E6E73] py-2">Loading Media Library...</p>
                    ) : mediaLibrary.length === 0 ? (
                      <p className="text-xs text-[#6E6E73] py-2">
                        No uploaded images yet. Use Upload Image to add your first creative.
                      </p>
                    ) : (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 max-h-44 overflow-y-auto pr-1">
                        {mediaLibrary.slice(0, 24).map((asset) => {
                          const selected = imageUrl === asset.url;
                          return (
                            <button
                              key={asset.id}
                              type="button"
                              onClick={() => handleSelectLibraryAsset(asset)}
                              className={`relative aspect-[4/3] rounded-lg overflow-hidden border-2 cursor-pointer bg-white transition-all ${
                                selected
                                  ? 'border-[#0071E3] ring-2 ring-[#0071E3]/25'
                                  : 'border-[#E5E5EA] hover:border-[#86868B]'
                              }`}
                              title={asset.filename}
                            >
                              {failedImageUrls[normalizeAssetUrl(asset.url)] ? (
                                <span className="flex items-center justify-center w-full h-full text-[10px] text-[#6E6E73] px-1 text-center">
                                  No preview
                                </span>
                              ) : (
                                <img
                                  src={normalizeAssetUrl(asset.url)}
                                  alt={asset.altText || asset.filename}
                                  loading="lazy"
                                  decoding="async"
                                  referrerPolicy="no-referrer"
                                  onError={() => markImageFailed(normalizeAssetUrl(asset.url))}
                                  className="w-full h-full object-cover"
                                />
                              )}
                              {selected && (
                                <span className="absolute top-1 right-1 w-4 h-4 rounded-full bg-[#0071E3] text-white flex items-center justify-center">
                                  <Check className="w-2.5 h-2.5" />
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                {/* Live Website Preview */}
                {canPreviewImage && (
                  <div className="rounded-xl border border-[#E5E5EA] bg-[#FAF9FD] p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-[#6E6E73]">
                        Live preview · {selectedPlacement.label}
                      </span>
                      <button
                        type="button"
                        onClick={() => setImageUrl('')}
                        className="inline-flex items-center gap-1 text-xs text-[#6E6E73] hover:text-[#DC2626] cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                        <span>Remove image</span>
                      </button>
                    </div>
                    <div className="tk-ad-surface group overflow-hidden rounded-2xl border border-black/8 bg-white shadow-sm">
                      <div className="relative z-[4] flex items-center justify-between gap-3 px-3 py-1.5 border-b border-black/6 bg-[#FAF9FD]">
                        <span className="tk-ad-badge-shimmer text-[10px] font-bold uppercase tracking-widest text-[#777489]">
                          {badgeText.trim() || 'Sponsored'}
                        </span>
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#777489] group-hover:text-[#17152B] truncate max-w-[75%] transition-colors">
                          <span className="truncate">{previewLabel}</span>
                          <ExternalLink className="tk-ad-ext-icon w-3 h-3 shrink-0 opacity-60" />
                        </span>
                      </div>
                      <div
                        className={`relative z-[1] w-full ${selectedPlacement.previewAspect} overflow-hidden bg-[#F5F5F7]`}
                      >
                        {failedImageUrls[previewSrc] ? (
                          <div className="w-full h-full flex items-center justify-center text-xs text-[#6E6E73]">
                            Banner preview unavailable
                          </div>
                        ) : (
                          <img
                            src={previewSrc}
                            alt={altText || title || 'Banner preview'}
                            loading="lazy"
                            decoding="async"
                            referrerPolicy="no-referrer"
                            onError={() => markImageFailed(previewSrc)}
                            className="tk-ad-media w-full h-full object-cover"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Step 3: Campaign Details & Redirect URL */}
              <div className="space-y-3">
                <label className="text-sm font-semibold text-[#1D1D1F] block">
                  3. Campaign Details &amp; Clickable Redirect URL
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                      Campaign Title *
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                      placeholder="e.g. Winter Sale Top Banner"
                      className={inputClass}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                      Advertiser / Brand Name
                    </label>
                    <input
                      type="text"
                      maxLength={120}
                      value={advertiserName}
                      onChange={(e) => setAdvertiserName(e.target.value)}
                      placeholder="e.g. Summit Energy"
                      className={inputClass}
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                      <label className="block text-xs font-medium text-[#6E6E73]">
                        Redirect URL (opens when reader clicks the ad) *
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          if (!/^https:\/\/.+/.test(targetUrl.trim())) {
                            setError('Enter an https:// redirect URL first, then add UTM tracking.');
                            return;
                          }
                          setTargetUrl(appendUtmParams(targetUrl, title));
                        }}
                        className="inline-flex items-center gap-1 text-xs font-medium text-[#0071E3] hover:underline cursor-pointer"
                      >
                        <Sparkles className="w-3 h-3" />
                        <span>Add UTM Tracking</span>
                      </button>
                    </div>
                    <input
                      type="url"
                      required
                      maxLength={1000}
                      value={targetUrl}
                      onChange={(e) => setTargetUrl(e.target.value)}
                      placeholder="https://sponsor-website.example/landing-page"
                      className={inputClass}
                    />
                  </div>

                  <div className="sm:col-span-2 flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[#6E6E73] mr-1">Badge label:</span>
                    {BADGE_PRESETS.map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setBadgeText(preset)}
                        className={`min-h-[30px] px-3 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                          badgeText === preset
                            ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                            : 'bg-white text-[#6E6E73] border-[#D2D2D7] hover:border-[#86868B]'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              {/* Step 4: Schedule & Duration */}
              <div className="space-y-3 rounded-xl border border-[#E5E5EA] bg-[#F5F5F7]/60 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className="text-sm font-semibold text-[#1D1D1F] flex items-center gap-2">
                    <CalendarClock className="w-4 h-4 text-[#0071E3]" />
                    <span>4. Schedule &amp; Duration (Auto-Expiry)</span>
                  </label>
                  <div className="inline-flex rounded-lg border border-[#D2D2D7] bg-white p-0.5 text-xs font-medium">
                    <button
                      type="button"
                      onClick={() => setStartMode('now')}
                      className={`px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                        startMode === 'now'
                          ? 'bg-[#1D1D1F] text-white'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                      }`}
                    >
                      Start Immediately
                    </button>
                    <button
                      type="button"
                      onClick={() => setStartMode('scheduled')}
                      className={`px-3 py-1.5 rounded-md cursor-pointer transition-colors ${
                        startMode === 'scheduled'
                          ? 'bg-[#1D1D1F] text-white'
                          : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                      }`}
                    >
                      Schedule Start
                    </button>
                  </div>
                </div>

                {startMode === 'scheduled' && (
                  <div className="max-w-xs">
                    <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                      Go live date &amp; time
                    </label>
                    <input
                      type="datetime-local"
                      value={startDateInput}
                      onChange={(e) => setStartDateInput(e.target.value)}
                      className={inputClass}
                    />
                  </div>
                )}

                <div className="space-y-2">
                  <span className="block text-xs font-medium text-[#6E6E73]">
                    How many days should this ad stay live?
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    {DURATION_PRESETS.map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => setDurationMode(preset.value)}
                        className={`min-h-[36px] px-3.5 rounded-xl text-xs font-semibold border cursor-pointer transition-colors ${
                          durationMode === preset.value
                            ? 'bg-[#0071E3] text-white border-[#0071E3]'
                            : 'bg-white text-[#1D1D1F] border-[#D2D2D7] hover:border-[#0071E3]'
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  {durationMode === 'custom' && (
                    <div className="flex items-center gap-2 max-w-[200px] pt-1">
                      <input
                        type="number"
                        min={1}
                        max={3650}
                        value={customDays}
                        onChange={(e) => setCustomDays(e.target.value)}
                        className={inputClass}
                      />
                      <span className="text-sm font-medium text-[#6E6E73] shrink-0">days</span>
                    </div>
                  )}
                </div>

                <div className="text-xs font-medium text-[#1D1D1F] bg-white border border-[#E5E5EA] rounded-lg px-3 py-2">
                  {startMode === 'scheduled'
                    ? `Starts ${formatDateTime(computedSchedule.effectiveStartMs)}`
                    : 'Starts immediately upon publish'}
                  {' · '}
                  {computedSchedule.endAtMs > 0
                    ? `Runs for ${computedSchedule.durationDays} ${computedSchedule.durationDays === 1 ? 'day' : 'days'} · Auto-stops ${formatDateTime(computedSchedule.endAtMs)}`
                    : 'Runs continuously until manually paused'}
                </div>
              </div>

              {/* Optional Advanced Settings */}
              <div className="border-t border-[#E5E5EA] pt-3">
                <button
                  type="button"
                  onClick={() => setShowAdvanced((prev) => !prev)}
                  className="text-xs font-semibold text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
                >
                  {showAdvanced ? '− Hide advanced options' : '+ Advanced options (priority, alt text, internal notes)'}
                </button>
                {showAdvanced && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 mt-3">
                    <div>
                      <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                        Display Priority (1–100)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={100}
                        value={priority}
                        onChange={(e) => setPriority(e.target.value)}
                        className={inputClass}
                      />
                      <p className="text-[11px] text-[#86868B] mt-1">
                        Higher shows first in the same slot.
                      </p>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                        Image Alt Text (SEO &amp; accessibility)
                      </label>
                      <input
                        type="text"
                        maxLength={240}
                        value={altText}
                        onChange={(e) => setAltText(e.target.value)}
                        placeholder="Short description of the ad banner"
                        className={inputClass}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <label className="block text-xs font-medium text-[#6E6E73] mb-1">
                        Internal Notes (only visible to admins)
                      </label>
                      <input
                        type="text"
                        maxLength={500}
                        value={notes}
                        onChange={(e) => setNotes(e.target.value)}
                        placeholder="e.g. Invoice #1042, paid for 30 days, contact via email"
                        className={inputClass}
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* Publish Actions */}
              <div className="flex flex-wrap items-center justify-end gap-3 pt-2 border-t border-[#E5E5EA]">
                {editingId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="min-h-[42px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
                  >
                    Cancel Edit
                  </button>
                )}
                <button
                  type="button"
                  disabled={saving || uploading}
                  onClick={() => void persistCampaign(false)}
                  className="inline-flex items-center gap-1.5 min-h-[42px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
                >
                  <Pause className="w-4 h-4" />
                  <span>{editingId ? 'Save Paused' : 'Save Draft'}</span>
                </button>
                <button
                  type="submit"
                  disabled={saving || uploading}
                  className="inline-flex items-center gap-2 min-h-[42px] px-6 rounded-xl text-sm font-semibold bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50 shadow-sm"
                >
                  <Rocket className="w-4 h-4" />
                  <span>
                    {saving
                      ? 'Publishing...'
                      : editingId
                        ? 'Update & Keep Live'
                        : startMode === 'scheduled'
                          ? 'Schedule Campaign'
                          : 'Publish Ad Live'}
                  </span>
                </button>
              </div>
            </form>
          </>
        )}
      </section>

      {/* Active & Past Campaigns Table / Cards */}
      {hasGoogleAdmin && (
        <section className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
            <h3 className="text-lg font-semibold text-[#1D1D1F]">
              All Ad Campaigns ({sponsors.length})
            </h3>
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={placementFilter}
                onChange={(e) => setPlacementFilter(e.target.value as 'all' | SponsorPlacement)}
                className="min-h-[36px] rounded-xl border border-[#D2D2D7] bg-white px-3 text-xs font-medium text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
              >
                <option value="all">All placements</option>
                {PLACEMENT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                ['all', `All (${enrichedSponsors.length})`],
                ['live', `Live (${stats.live})`],
                ['scheduled', `Scheduled (${stats.scheduled})`],
                [
                  'paused',
                  `Paused (${enrichedSponsors.filter((s) => s.status === 'paused').length})`,
                ],
                [
                  'expired',
                  `Expired (${enrichedSponsors.filter((s) => s.status === 'expired').length})`,
                ],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`min-h-[32px] px-3 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                  statusFilter === key
                    ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                    : 'bg-white text-[#6E6E73] border-[#E5E5EA] hover:border-[#C7C7CC]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {loading ? (
            <p className="text-sm text-[#6E6E73] py-4">Loading ad campaigns...</p>
          ) : visibleSponsors.length === 0 ? (
            <div className="text-center py-8 border border-dashed border-[#E5E5EA] rounded-xl">
              <p className="text-sm text-[#6E6E73]">
                {sponsors.length === 0
                  ? 'No ad campaigns created yet. Use the studio above to launch your first banner.'
                  : 'No campaigns match this filter.'}
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {visibleSponsors.map(({ item, status }) => {
                const slotMeta = PLACEMENT_OPTIONS.find((p) => p.value === item.placement);
                const badgeClass =
                  status === 'live'
                    ? 'bg-[#ECFDF5] text-[#15803D]'
                    : status === 'scheduled'
                      ? 'bg-[#EFF6FF] text-[#0071E3]'
                      : status === 'expired'
                        ? 'bg-[#FEF3C7] text-[#B45309]'
                        : 'bg-[#F5F5F7] text-[#6E6E73]';
                const statusLabel =
                  status === 'live'
                    ? 'Live'
                    : status === 'scheduled'
                      ? 'Scheduled'
                      : status === 'expired'
                        ? 'Expired'
                        : 'Paused';
                const timeBadge = getScheduleBadgeText(item, status, nowMs);

                return (
                  <div
                    key={item.id}
                    className="flex flex-col lg:flex-row lg:items-center gap-4 border border-[#E5E5EA] rounded-xl p-4 hover:border-[#D2D2D7] transition-colors"
                  >
                    <a
                      href={item.targetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0"
                      title="Open redirect URL"
                    >
                      {failedImageUrls[normalizeAssetUrl(item.imageUrl)] ? (
                        <div className="w-full lg:w-36 h-16 rounded-lg border border-[#E5E5EA] bg-[#F5F5F7] flex items-center justify-center text-[11px] text-[#6E6E73]">
                          No preview
                        </div>
                      ) : (
                        <img
                          src={normalizeAssetUrl(item.imageUrl)}
                          alt={item.altText || item.title}
                          loading="lazy"
                          decoding="async"
                          referrerPolicy="no-referrer"
                          onError={() => markImageFailed(normalizeAssetUrl(item.imageUrl))}
                          className="w-full lg:w-36 h-16 object-cover rounded-lg border border-[#E5E5EA] bg-[#F5F5F7]"
                        />
                      )}
                    </a>

                    <div className="min-w-0 flex-1 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#1D1D1F] truncate">
                          {item.title}
                        </span>
                        {item.advertiserName && (
                          <span className="text-xs text-[#6E6E73]">by {item.advertiserName}</span>
                        )}
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${badgeClass}`}>
                          {statusLabel}
                        </span>
                        <span className="text-xs font-medium text-[#6E6E73] bg-[#F5F5F7] px-2 py-0.5 rounded-full">
                          {timeBadge}
                        </span>
                      </div>

                      <div className="text-xs text-[#6E6E73] flex flex-wrap items-center gap-x-2.5 gap-y-1">
                        <span className="font-medium text-[#1D1D1F]">
                          {slotMeta?.label || item.placement}
                        </span>
                        <span>·</span>
                        <span>Priority {item.priority ?? 50}</span>
                        <span>·</span>
                        <a
                          href={item.targetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#0071E3] hover:underline truncate max-w-[260px]"
                        >
                          <span className="truncate">{item.targetUrl}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      </div>

                      {item.endAtMs ? (
                        <div className="text-[11px] text-[#86868B]">
                          Expires {formatDateTime(item.endAtMs)}
                          {item.notes ? ` · ${item.notes}` : ''}
                        </div>
                      ) : item.notes ? (
                        <div className="text-[11px] text-[#86868B]">{item.notes}</div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleExtendDays(item, 7)}
                        title="Extend campaign by 7 days"
                        className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg text-xs font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>7d</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleExtendDays(item, 30)}
                        title="Extend campaign by 30 days"
                        className="inline-flex items-center gap-1 min-h-[34px] px-2.5 rounded-lg text-xs font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer"
                      >
                        <Plus className="w-3 h-3" />
                        <span>30d</span>
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleToggleActive(item)}
                        className="inline-flex items-center gap-1 min-h-[34px] px-3 rounded-lg text-xs font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] cursor-pointer"
                      >
                        {item.isActive ? (
                          <>
                            <Pause className="w-3.5 h-3.5" />
                            <span>Pause</span>
                          </>
                        ) : (
                          <>
                            <Play className="w-3.5 h-3.5" />
                            <span>{status === 'expired' ? 'Restart' : 'Resume'}</span>
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => populateFormFromBanner(item, true)}
                        aria-label="Duplicate campaign"
                        title="Duplicate campaign"
                        className="p-2 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
                      >
                        <Copy className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => populateFormFromBanner(item, false)}
                        aria-label="Edit campaign"
                        title="Edit campaign"
                        className="p-2 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      {confirmDeleteId === item.id ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDelete(item.id)}
                          className="min-h-[34px] px-3 rounded-lg text-xs font-medium bg-[#DC2626] text-white cursor-pointer"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label="Delete campaign"
                          title="Delete campaign"
                          className="p-2 rounded-lg text-[#6E6E73] hover:text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
