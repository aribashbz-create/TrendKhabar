import { useCallback, useEffect, useState } from 'react';
import { AlertCircle, Check, Edit3, ExternalLink, Megaphone, Plus, Trash2 } from 'lucide-react';
import {
  deleteSponsorBannerRecord,
  getAdminSponsorBanners,
  normalizeAssetUrl,
  saveSponsorBanner,
} from '../../lib/newsStore.ts';
import type { SponsorBanner, SponsorPlacement } from '../../types/news.ts';

const PLACEMENT_OPTIONS: Array<{ value: SponsorPlacement; label: string; hint: string }> = [
  { value: 'leaderboard', label: 'Homepage Leaderboard', hint: 'Wide banner below Top Stories' },
  { value: 'in-article', label: 'In-Article Banner', hint: 'Shown midway inside long stories' },
  { value: 'sidebar-rect', label: 'Sidebar Rectangle', hint: 'Upper sidebar on Home & Articles' },
  { value: 'sidebar-tall', label: 'Sidebar Tall', hint: 'Lower sticky sidebar on Articles' },
];

const inputClass =
  'w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20';

export function SponsorsManager({ hasGoogleAdmin }: { hasGoogleAdmin: boolean }) {
  const [sponsors, setSponsors] = useState<SponsorBanner[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [title, setTitle] = useState('');
  const [placement, setPlacement] = useState<SponsorPlacement>('leaderboard');
  const [imageUrl, setImageUrl] = useState('');
  const [altText, setAltText] = useState('');
  const [targetUrl, setTargetUrl] = useState('');
  const [badgeText, setBadgeText] = useState('Sponsored');
  const [isActive, setIsActive] = useState(true);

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

  const resetForm = () => {
    setTitle('');
    setPlacement('leaderboard');
    setImageUrl('');
    setAltText('');
    setTargetUrl('');
    setBadgeText('Sponsored');
    setIsActive(true);
    setEditingId(null);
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
    setError('');
    setNotice('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await saveSponsorBanner(
        { title, placement, imageUrl, altText, targetUrl, badgeText, isActive },
        editingId,
      );
      setNotice(editingId ? 'Sponsor banner updated.' : 'Sponsor banner added.');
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

  return (
    <section className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#E5E5EA]">
        <div>
          <h3 className="text-xl font-semibold text-[#1D1D1F] flex items-center gap-2">
            <Megaphone className="w-5 h-5 text-[#0071E3]" />
            <span>Direct Sponsor Banners</span>
          </h3>
          <p className="text-sm text-[#6E6E73] mt-1">
            Google AdSense Auto Ads remain active globally. Add optional direct sponsor banners for
            specific placements below—empty placements stay hidden.
          </p>
        </div>
      </div>

      {!hasGoogleAdmin ? (
        <div className="rounded-xl bg-[#F5F5F7] border border-[#E5E5EA] px-4 py-3 text-sm text-[#6E6E73]">
          Connect an authorized Google account in the top bar to manage sponsor banners.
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

          <form onSubmit={handleSubmit} className="grid grid-cols-1 sm:grid-cols-2 gap-4 bg-[#F5F5F7]/60 border border-[#E5E5EA] rounded-xl p-4">
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Sponsor Title</label>
              <input
                type="text"
                required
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
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Banner Image URL</label>
              <input
                type="text"
                required
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://... or /api/media/..."
                className={inputClass}
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1">
                Destination URL (https://)
              </label>
              <input
                type="url"
                required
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
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 min-h-[40px] px-5 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
                >
                  <Plus className="w-4 h-4" />
                  <span>{saving ? 'Saving...' : editingId ? 'Update Sponsor' : 'Add Sponsor'}</span>
                </button>
              </div>
            </div>
          </form>

          {loading ? (
            <p className="text-sm text-[#6E6E73]">Loading sponsor banners...</p>
          ) : sponsors.length === 0 ? (
            <p className="text-sm text-[#6E6E73]">
              No sponsor banners yet. AdSense Auto Ads remain enabled automatically.
            </p>
          ) : (
            <div className="space-y-3">
              {sponsors.map((item) => {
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
