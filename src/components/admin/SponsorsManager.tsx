import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Edit3,
  ExternalLink,
  Image as ImageIcon,
  Link2,
  Megaphone,
  Plus,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { auth, isAuthorizedAdminUser } from '../../lib/firebase.ts';
import {
  deleteUploadedAdminImage,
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

type ImageSourceMode = 'upload' | 'url' | 'library';

const PLACEMENT_OPTIONS: Array<{
  value: SponsorPlacement;
  label: string;
  hint: string;
  recommendedSize: string;
  previewAspect: string;
}> = [
  {
    value: 'leaderboard',
    label: 'Homepage Leaderboard',
    hint: 'Wide banner below Top Stories and on section pages',
    recommendedSize: '728 × 90 px (or 1456 × 180 px retina)',
    previewAspect: 'aspect-[728/90] max-h-[110px]',
  },
  {
    value: 'in-article',
    label: 'In-Article Banner',
    hint: 'Shown midway inside long-form articles',
    recommendedSize: '1200 × 375 px (16:5 wide)',
    previewAspect: 'aspect-[16/5] max-h-[180px]',
  },
  {
    value: 'sidebar-rect',
    label: 'Sidebar Rectangle',
    hint: 'Upper sidebar on Home & Article pages',
    recommendedSize: '300 × 250 px (6:5)',
    previewAspect: 'aspect-[6/5] max-h-[220px] max-w-[264px]',
  },
  {
    value: 'sidebar-tall',
    label: 'Sidebar Tall',
    hint: 'Lower sticky sidebar on Category & Article pages',
    recommendedSize: '300 × 600 px (1:2 half-page)',
    previewAspect: 'aspect-[300/600] max-h-[300px] max-w-[150px]',
  },
];

const inputClass =
  'w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20';

function readAdSenseAccountId(): string {
  if (typeof document === 'undefined') return '';
  const meta = document.head.querySelector('meta[name="google-adsense-account"]');
  return meta?.getAttribute('content')?.trim() || '';
}

interface SponsorsManagerProps {
  hasGoogleAdmin: boolean;
  connectingGoogle?: boolean;
  onConnectGoogle?: () => void | Promise<void>;
}

export function SponsorsManager({
  hasGoogleAdmin,
  connectingGoogle = false,
  onConnectGoogle,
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
  const [placementFilter, setPlacementFilter] = useState<'all' | SponsorPlacement>('all');

  const [sourceMode, setSourceMode] = useState<ImageSourceMode>('upload');
  const [mediaLibrary, setMediaLibrary] = useState<MediaItem[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(false);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [title, setTitle] = useState('');
  const [placement, setPlacement] = useState<SponsorPlacement>('leaderboard');
  const [imageUrl, setImageUrl] = useState('');
  const [altText, setAltText] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [badgeText, setBadgeText] = useState('Sponsored');
  const [isActive, setIsActive] = useState(true);

  const adSenseId = useMemo(() => readAdSenseAccountId(), []);
  const selectedPlacement = useMemo(
    () => PLACEMENT_OPTIONS.find((opt) => opt.value === placement) || PLACEMENT_OPTIONS[0],
    [placement],
  );
  const activeCount = useMemo(() => sponsors.filter((item) => item.isActive).length, [sponsors]);
  const visibleSponsors = useMemo(
    () =>
      placementFilter === 'all'
        ? sponsors
        : sponsors.filter((item) => item.placement === placementFilter),
    [sponsors, placementFilter],
  );

  const loadSponsors = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const items = await getAdminSponsorBanners();
      setSponsors(items);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load sponsor banners.');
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
    setPlacement('leaderboard');
    setImageUrl('');
    setAltText('');
    setTargetUrl('');
    setBadgeText('Sponsored');
    setIsActive(true);
    setEditingId(null);
    setSourceMode('upload');
    setUploadProgress(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleEdit = (item: SponsorBanner) => {
    setEditingId(item.id);
    setTitle(item.title);
    setPlacement(item.placement);
    setImageUrl(item.imageUrl);
    setAltText(item.altText);
    setTargetUrl(item.targetUrl);
    setBadgeText(item.badgeText || 'Sponsored');
    setIsActive(item.isActive);
    setSourceMode(item.imageUrl.startsWith('/api/media/') ? 'upload' : 'url');
    setError('');
    setNotice('');
  };

  const handleBannerUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file) return;

    const user = auth.currentUser;
    if (!user || !isAuthorizedAdminUser(user)) {
      setError('Connect an authorized Google account before uploading a banner image.');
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
    let uploadedUrl = '';
    try {
      uploadedUrl = await uploadAdminImageFile(user, file, setUploadProgress);
      const fallbackAlt = altText.trim() || title.trim() || file.name.replace(/\.[^.]+$/, '');
      await addAdminMediaAsset(user, {
        filename: file.name,
        mimeType: file.type || 'image/jpeg',
        url: uploadedUrl,
        altText: fallbackAlt,
        caption: 'Sponsor banner creative',
      });
      setImageUrl(uploadedUrl);
      if (!altText.trim()) setAltText(fallbackAlt.slice(0, 240));
      setLibraryLoaded(false);
      setNotice('Banner image uploaded. Review the preview and click Add Sponsor to publish.');
      window.setTimeout(() => setNotice(''), 4000);
    } catch (err) {
      if (uploadedUrl) {
        await deleteUploadedAdminImage(uploadedUrl).catch(() => undefined);
      }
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageUrl.trim()) {
      setError('Upload a banner image, choose one from the Media Library, or paste an image URL.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await saveSponsorBanner(
        { title, placement, imageUrl, altText, targetUrl, badgeText, isActive },
        editingId,
      );
      setNotice(editingId ? 'Sponsor banner updated.' : 'Sponsor banner saved.');
      resetForm();
      await loadSponsors();
      window.setTimeout(() => setNotice(''), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save sponsor banner.');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleActive = async (item: SponsorBanner) => {
    setSaving(true);
    setError('');
    try {
      await saveSponsorBanner(
        {
          title: item.title,
          placement: item.placement,
          imageUrl: item.imageUrl,
          altText: item.altText,
          targetUrl: item.targetUrl,
          badgeText: item.badgeText,
          isActive: !item.isActive,
        },
        item.id,
      );
      await loadSponsors();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update sponsor status.');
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
      await loadSponsors();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete sponsor banner.');
    } finally {
      setSaving(false);
    }
  };

  const previewSrc = normalizeAssetUrl(imageUrl);
  const canPreviewImage = /^(https?:\/\/|\/)/i.test(previewSrc);

  return (
    <section className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E5E5EA]">
        <div>
          <h3 className="text-xl font-semibold text-[#1D1D1F] flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[#0071E3]" />
            <span>Advertising &amp; Sponsor Banners</span>
          </h3>
          <p className="text-sm text-[#6E6E73] mt-1">
            Run custom sponsored ad banners alongside Google AdSense Auto Ads. Upload a creative or
            link an external image URL for any placement—empty slots stay hidden.
          </p>
        </div>
        {hasGoogleAdmin && sponsors.length > 0 && (
          <div className="text-xs font-medium text-[#6E6E73] bg-[#F5F5F7] border border-[#E5E5EA] rounded-lg px-3 py-1.5">
            {activeCount} active · {sponsors.length} total
          </div>
        )}
      </div>

      {/* Google AdSense Coexistence Status */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-[#F5F5F7]/80 border border-[#E5E5EA] px-4 py-3">
        <div className="flex items-start gap-2.5 min-w-0">
          <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
          <div className="text-sm">
            <span className="font-medium text-[#1D1D1F]">Google AdSense Auto Ads active</span>
            {adSenseId ? (
              <span className="text-[#6E6E73] ml-1.5 font-mono text-xs">{adSenseId}</span>
            ) : null}
            <p className="text-xs text-[#6E6E73] mt-0.5">
              AdSense continues serving automatically across the site. Direct sponsor banners fill
              dedicated placements and automatically include <code className="font-mono">rel=&quot;sponsored&quot;</code>.
            </p>
          </div>
        </div>
      </div>

      {!hasGoogleAdmin ? (
        <div className="rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] px-4 py-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[#6E6E73]">
            Connect an authorized Google account to upload and manage custom sponsor banners.
          </p>
          {onConnectGoogle && (
            <button
              type="button"
              disabled={connectingGoogle}
              onClick={() => void onConnectGoogle()}
              className="min-h-[38px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
            >
              {connectingGoogle ? 'Connecting...' : 'Connect Google Account'}
            </button>
          )}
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
            onSubmit={handleSubmit}
            className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F5F5F7]/60 border border-[#E5E5EA] rounded-xl p-4"
          >
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Sponsor Title</label>
              <input
                type="text"
                required
                maxLength={120}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Summit Energy Campaign"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Placement</label>
              <select
                value={placement}
                onChange={(e) => setPlacement(e.target.value as SponsorPlacement)}
                className={inputClass}
              >
                {PLACEMENT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="text-xs text-[#6E6E73] mt-1">
                {selectedPlacement.hint} · Recommended: {selectedPlacement.recommendedSize}
              </p>
            </div>

            {/* Banner Creative Source (Upload / Link URL / Media Library) */}
            <div className="sm:col-span-2 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="block text-sm font-medium text-[#1D1D1F]">Banner Creative</label>
                <div className="inline-flex rounded-lg border border-[#D2D2D7] bg-white p-0.5 text-xs font-medium">
                  <button
                    type="button"
                    onClick={() => handleSourceModeChange('upload')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                      sourceMode === 'upload'
                        ? 'bg-[#1D1D1F] text-white'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSourceModeChange('url')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                      sourceMode === 'url'
                        ? 'bg-[#1D1D1F] text-white'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    <Link2 className="w-3.5 h-3.5" />
                    <span>Image URL</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSourceModeChange('library')}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md cursor-pointer transition-colors ${
                      sourceMode === 'library'
                        ? 'bg-[#1D1D1F] text-white'
                        : 'text-[#6E6E73] hover:text-[#1D1D1F]'
                    }`}
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>Library</span>
                  </button>
                </div>
              </div>

              {sourceMode === 'upload' && (
                <div className="rounded-xl border border-dashed border-[#C7C7CC] bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="space-y-0.5">
                    <p className="text-sm font-medium text-[#1D1D1F]">
                      {uploading
                        ? `Uploading banner... ${uploadProgress ?? 0}%`
                        : imageUrl && imageUrl.startsWith('/api/media/')
                          ? 'Uploaded banner attached'
                          : 'Upload a custom banner image'}
                    </p>
                    <p className="text-xs text-[#6E6E73]">
                      JPG, PNG, WebP, or GIF up to 8 MB. Auto-optimized and saved to your Media Library.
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
                      className="inline-flex items-center gap-1.5 min-h-[38px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-[#F5F5F7] hover:bg-[#E5E5EA] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
                    >
                      <Upload className="w-4 h-4" />
                      <span>{uploading ? 'Uploading...' : imageUrl ? 'Replace Image' : 'Choose File'}</span>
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
                  placeholder="https://cdn.example.com/banner.webp or /api/media/..."
                  className={inputClass}
                />
              )}

              {sourceMode === 'library' && (
                <div className="rounded-xl border border-[#E5E5EA] bg-white p-3 space-y-2.5">
                  {loadingLibrary ? (
                    <p className="text-xs text-[#6E6E73] py-2">Loading Media Library...</p>
                  ) : mediaLibrary.length === 0 ? (
                    <p className="text-xs text-[#6E6E73] py-2">
                      No uploaded images found in your Media Library yet. Use the Upload tab to add one.
                    </p>
                  ) : (
                    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 max-h-44 overflow-y-auto pr-1">
                      {mediaLibrary.slice(0, 20).map((asset) => {
                        const selected = imageUrl === asset.url;
                        return (
                          <button
                            key={asset.id}
                            type="button"
                            onClick={() => handleSelectLibraryAsset(asset)}
                            className={`relative aspect-[4/3] rounded-lg overflow-hidden border-2 cursor-pointer transition-all bg-[#F5F5F7] ${
                              selected
                                ? 'border-[#0071E3] ring-2 ring-[#0071E3]/25'
                                : 'border-[#E5E5EA] hover:border-[#86868B]'
                            }`}
                            title={asset.filename}
                          >
                            <img
                              src={normalizeAssetUrl(asset.url)}
                              alt={asset.altText || asset.filename}
                              referrerPolicy="no-referrer"
                              className="w-full h-full object-cover"
                            />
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

              {/* Live Placement Preview */}
              {canPreviewImage && (
                <div className="rounded-xl border border-[#E5E5EA] bg-white p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-[#6E6E73]">
                      Live preview ({selectedPlacement.label})
                    </span>
                    <button
                      type="button"
                      onClick={() => setImageUrl('')}
                      className="inline-flex items-center gap-1 text-xs text-[#6E6E73] hover:text-[#DC2626] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                      <span>Clear image</span>
                    </button>
                  </div>
                  <div className="overflow-hidden rounded-xl border border-black/8 bg-white shadow-sm">
                    <div className="flex items-center justify-between px-3 py-1 border-b border-black/6 bg-[#FAF9FD]">
                      <span className="text-[10px] font-bold uppercase tracking-widest text-[#777489]">
                        {badgeText.trim() || 'Sponsored'}
                      </span>
                      <span className="text-[11px] font-medium text-[#777489] truncate max-w-[70%]">
                        {title.trim() || 'Sponsor title preview'}
                      </span>
                    </div>
                    <div className={`w-full ${selectedPlacement.previewAspect} overflow-hidden bg-[#F5F5F7]`}>
                      <img
                        src={previewSrc}
                        alt={altText || title || 'Sponsor banner preview'}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">
                Destination URL (https://)
              </label>
              <input
                type="url"
                required
                maxLength={1000}
                value={targetUrl}
                onChange={(e) => setTargetUrl(e.target.value)}
                placeholder="https://sponsor-website.example/campaign"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Badge Label</label>
              <input
                type="text"
                maxLength={32}
                value={badgeText}
                onChange={(e) => setBadgeText(e.target.value)}
                placeholder="Sponsored"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Alt Text</label>
              <input
                type="text"
                maxLength={240}
                value={altText}
                onChange={(e) => setAltText(e.target.value)}
                placeholder="Short accessible description"
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2 text-sm font-medium text-[#1D1D1F] cursor-pointer">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="w-4 h-4 rounded border-[#D2D2D7] accent-[#0071E3]"
                />
                <span>Active on public site</span>
              </label>

              <div className="flex items-center gap-2">
                {editingId && (
                  <button
                    type="button"
                    onClick={resetForm}
                    className="min-h-[40px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
                <button
                  type="submit"
                  disabled={saving || uploading}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{saving ? 'Saving...' : editingId ? 'Update Sponsor' : 'Add Sponsor'}</span>
                </button>
              </div>
            </div>
          </form>

          {sponsors.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {(['all', ...PLACEMENT_OPTIONS.map((p) => p.value)] as const).map((key) => {
                const label =
                  key === 'all'
                    ? `All (${sponsors.length})`
                    : `${PLACEMENT_OPTIONS.find((p) => p.value === key)?.label || key} (${sponsors.filter((s) => s.placement === key).length})`;
                const active = placementFilter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPlacementFilter(key)}
                    className={`min-h-[32px] px-3 rounded-lg text-xs font-medium border cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#1D1D1F] text-white border-[#1D1D1F]'
                        : 'bg-white text-[#6E6E73] border-[#E5E5EA] hover:border-[#C7C7CC]'
                    }`}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          )}

          {loading ? (
            <p className="text-sm text-[#6E6E73]">Loading sponsor banners...</p>
          ) : sponsors.length === 0 ? (
            <p className="text-sm text-[#6E6E73]">
              No sponsor banners configured yet. Google AdSense Auto Ads remain enabled automatically.
            </p>
          ) : visibleSponsors.length === 0 ? (
            <p className="text-sm text-[#6E6E73]">
              No sponsor banners assigned to this placement yet.
            </p>
          ) : (
            <div className="space-y-3">
              {visibleSponsors.map((item) => {
                const slotMeta = PLACEMENT_OPTIONS.find((p) => p.value === item.placement);
                return (
                  <div
                    key={item.id}
                    className="flex flex-col sm:flex-row sm:items-center gap-4 border border-[#E5E5EA] rounded-xl p-3.5"
                  >
                    <img
                      src={normalizeAssetUrl(item.imageUrl)}
                      alt={item.altText || item.title}
                      referrerPolicy="no-referrer"
                      className="w-full sm:w-28 h-16 object-cover rounded-lg border border-[#E5E5EA] shrink-0 bg-[#F5F5F7]"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[15px] font-semibold text-[#1D1D1F] truncate">
                          {item.title}
                        </span>
                        <span
                          className={`text-xs font-medium px-2 py-0.5 rounded-full ${
                            item.isActive
                              ? 'bg-[#ECFDF5] text-[#15803D]'
                              : 'bg-[#F5F5F7] text-[#6E6E73]'
                          }`}
                        >
                          {item.isActive ? 'Active' : 'Paused'}
                        </span>
                      </div>
                      <div className="text-xs text-[#6E6E73] flex flex-wrap items-center gap-2">
                        <span>{slotMeta?.label || item.placement}</span>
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
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void handleToggleActive(item)}
                        className="min-h-[36px] px-3 rounded-lg text-xs font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] cursor-pointer"
                      >
                        {item.isActive ? 'Pause' : 'Activate'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleEdit(item)}
                        aria-label="Edit sponsor"
                        className="p-2 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      {confirmDeleteId === item.id ? (
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => void handleDelete(item.id)}
                          className="min-h-[36px] px-3 rounded-lg text-xs font-medium bg-[#DC2626] text-white cursor-pointer"
                        >
                          Confirm
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(item.id)}
                          aria-label="Delete sponsor"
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
        </>
      )}
    </section>
  );
}
