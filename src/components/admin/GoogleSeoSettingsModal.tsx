import { useEffect, useState } from 'react';
import { AlertCircle, Check, Globe, LineChart, Search, X } from 'lucide-react';
import {
  extractGscVerificationContent,
  normalizeGa4MeasurementId,
} from '../GoogleIntegrationsHead.tsx';
import { getAdminSettings, saveAdminSettings } from '../../lib/newsStore.ts';
import { invalidateSeoCache } from '../../lib/indexingClient.ts';
import type { SiteSettings } from '../../types/news.ts';
import { IndexingServiceAccountBox } from './IndexingServiceAccountBox.tsx';

interface GoogleSeoSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onRefreshBootstrap: () => Promise<void>;
  onSaved?: (settings: SiteSettings) => void;
}

export function GoogleSeoSettingsModal({
  open,
  onClose,
  onRefreshBootstrap,
  onSaved,
}: GoogleSeoSettingsModalProps) {
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [ga4Id, setGa4Id] = useState('');
  const [gscTag, setGscTag] = useState('');
  const [gscSiteUrl, setGscSiteUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [savedNotice, setSavedNotice] = useState(false);

  useEffect(() => {
    if (!open) return;
    setError('');
    setSavedNotice(false);
    setLoading(true);
    void getAdminSettings()
      .then((s) => {
        setSettings(s);
        setGa4Id(s.ga4MeasurementId || '');
        setGscTag(s.gscVerificationTag || '');
        setGscSiteUrl(s.gscSiteUrl || '');
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load Google SEO settings.');
      })
      .finally(() => setLoading(false));
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const trimmedGa4 = ga4Id.trim();
  const parsedGa4 = normalizeGa4MeasurementId(trimmedGa4);
  const trimmedGscTag = gscTag.trim();
  const parsedGscToken = extractGscVerificationContent(trimmedGscTag);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setError('');
    setSavedNotice(false);

    if (trimmedGa4 && !parsedGa4) {
      setError('GA4 Measurement ID must follow the format G-XXXXXXXXXX.');
      return;
    }

    if (trimmedGscTag && !parsedGscToken) {
      setError(
        'Enter a valid Google Search Console meta tag (<meta name="google-site-verification" content="..." />) or verification token.',
      );
      return;
    }

    const cleanSiteUrl = gscSiteUrl.trim();
    if (
      cleanSiteUrl &&
      !/^(https?:\/\/.+|sc-domain:.+)$/i.test(cleanSiteUrl)
    ) {
      setError(
        'Search Console Property URL must start with https://, http://, or sc-domain:.',
      );
      return;
    }

    setSaving(true);
    try {
      const next: SiteSettings = {
        ...settings,
        ga4MeasurementId: parsedGa4,
        gscVerificationTag: trimmedGscTag,
        gscSiteUrl: cleanSiteUrl,
      };
      await saveAdminSettings(next);
      await invalidateSeoCache();
      await onRefreshBootstrap();
      setSettings(next);
      setSavedNotice(true);
      onSaved?.(next);
      window.setTimeout(() => {
        onClose();
      }, 650);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save Google SEO settings.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="seo-settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-white border border-[#E5DFD5] border-t-4 border-t-[#6a24d2] shadow-xl max-h-[90vh] overflow-y-auto my-auto">
        <div className="px-6 py-4 border-b border-[#E5DFD5] flex items-center justify-between gap-4">
          <div>
            <h3
              id="seo-settings-modal-title"
              className="font-serif-headline text-xl font-bold text-[#141210]"
            >
              SEO &amp; Google Integrations
            </h3>
            <p className="text-xs text-[#57534E] mt-0.5">
              Changes inject directly into the live website &lt;head&gt; across every route.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 text-[#57534E] hover:text-[#141210] border border-[#E5DFD5] cursor-pointer"
            aria-label="Close SEO settings"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5">
          {error && (
            <div className="flex items-start gap-2 bg-[#F5F0FF] border border-[#FECDD3] px-4 py-3 text-xs font-medium text-[#881337]">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#6a24d2]" />
              <span>{error}</span>
            </div>
          )}

          {loading ? (
            <div className="h-44 bg-[#F9F8FC] border border-[#E5DFD5] animate-pulse" />
          ) : (
            <>
              <div>
                <label
                  htmlFor="ga4-measurement-id-input"
                  className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#141210] mb-1.5"
                >
                  <LineChart className="w-3.5 h-3.5 text-[#6a24d2]" />
                  <span>Google Analytics 4 (GA4) Measurement ID</span>
                </label>
                <input
                  id="ga4-measurement-id-input"
                  type="text"
                  value={ga4Id}
                  onChange={(e) => setGa4Id(e.target.value)}
                  placeholder="G-XXXXXXXXXX"
                  className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2]"
                />
                <p className="text-[11px] text-[#57534E] mt-1">
                  {parsedGa4
                    ? `Active tag preview: gtag('config', '${parsedGa4}')`
                    : 'Paste your GA4 Measurement ID to load Google tag (gtag.js) automatically.'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="gsc-verification-tag-input"
                  className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#141210] mb-1.5"
                >
                  <Search className="w-3.5 h-3.5 text-[#6a24d2]" />
                  <span>Google Search Console Verification Meta Tag</span>
                </label>
                <input
                  id="gsc-verification-tag-input"
                  type="text"
                  value={gscTag}
                  onChange={(e) => setGscTag(e.target.value)}
                  placeholder='<meta name="google-site-verification" content="your-token" />'
                  className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2]"
                />
                <p className="text-[11px] text-[#57534E] mt-1">
                  {parsedGscToken
                    ? `Parsed content token: ${parsedGscToken}`
                    : 'Paste either the full HTML meta tag or just the verification content token.'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="gsc-site-url-input"
                  className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#141210] mb-1.5"
                >
                  <Globe className="w-3.5 h-3.5 text-[#6a24d2]" />
                  <span>Search Console Property URL (Optional for API Sync)</span>
                </label>
                <input
                  id="gsc-site-url-input"
                  type="text"
                  value={gscSiteUrl}
                  onChange={(e) => setGscSiteUrl(e.target.value)}
                  placeholder="https://trendkhabar.com/ or sc-domain:trendkhabar.com"
                  className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2]"
                />
                <p className="text-[11px] text-[#57534E] mt-1">
                  Used to query live clicks, impressions, keywords, and page metrics from Search Console.
                </p>
              </div>
            </>
          )}

          <div className="pt-2 border-t border-[#E5DFD5] flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs">
              {savedNotice && (
                <span className="inline-flex items-center gap-1 font-semibold text-emerald-700">
                  <Check className="w-3.5 h-3.5" />
                  Saved &amp; injected into live &lt;head&gt;
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white text-[#44403C] hover:border-[#141210] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || saving}
                className="px-5 py-2 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save & Apply Live'}
              </button>
            </div>
          </div>
        </form>
        <div className="px-6 pb-6">
          <IndexingServiceAccountBox compact />
        </div>
      </div>
    </div>
  );
}
