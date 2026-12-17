import { useEffect, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Globe, LineChart, Search, X } from 'lucide-react';
import {
  extractGscVerificationContent,
  normalizeGa4MeasurementId,
} from '../GoogleIntegrationsHead.tsx';
import {
  auth,
  formatFirestoreAdminError,
  googleFirebaseSignIn,
  isAuthorizedAdminUser,
} from '../../lib/firebase.ts';
import { getAdminSettings, saveAdminSettings } from '../../lib/newsStore.ts';
import { invalidateSeoCache } from '../../lib/indexingClient.ts';
import type { SiteSettings } from '../../types/news.ts';

interface GoogleSeoSettingsModalProps {
  open: boolean;
  onClose: () => void;
  onRefreshBootstrap: () => Promise<void>;
  onSaved?: (settings: SiteSettings) => void;
}

const inputClass =
  'w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] font-tabular text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20';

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
  const [needsGoogleAuth, setNeedsGoogleAuth] = useState(false);
  const [connectingGoogle, setConnectingGoogle] = useState(false);
  const [savedNotice, setSavedNotice] = useState(false);
  const [googleAdminEmail, setGoogleAdminEmail] = useState<string | null>(() =>
    auth.currentUser && isAuthorizedAdminUser(auth.currentUser)
      ? auth.currentUser.email || 'Connected'
      : null,
  );

  useEffect(() => {
    const unsub = auth.onAuthStateChanged((user) => {
      if (user && isAuthorizedAdminUser(user)) {
        setGoogleAdminEmail(user.email || 'Connected');
        setNeedsGoogleAuth(false);
      } else {
        setGoogleAdminEmail(null);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!open) return;
    setError('');
    setNeedsGoogleAuth(false);
    setSavedNotice(false);
    setLoading(true);
    void getAdminSettings({ fromServer: true })
      .catch(() => getAdminSettings())
      .then((s) => {
        setSettings(s);
        setGa4Id(s.ga4MeasurementId || '');
        setGscTag(s.gscVerificationTag || '');
        setGscSiteUrl(s.gscSiteUrl || 'https://trendkhabar.com/');
      })
      .catch((err) => {
        setError(formatFirestoreAdminError(err).message);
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

  const handleConnectGoogleInline = async () => {
    setConnectingGoogle(true);
    setError('');
    try {
      const res = await googleFirebaseSignIn();
      if (res?.user && !isAuthorizedAdminUser(res.user)) {
        setError(
          `Signed in as ${res.user.email || 'this Google account'}. Only aribashbz@gmail.com or admin@trendkhabar.com can save settings to Cloud Firestore.`,
        );
        setNeedsGoogleAuth(true);
      } else {
        setNeedsGoogleAuth(false);
      }
    } catch (err) {
      setError(formatFirestoreAdminError(err).message);
      setNeedsGoogleAuth(true);
    } finally {
      setConnectingGoogle(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    setError('');
    setNeedsGoogleAuth(false);
    setSavedNotice(false);

    if (trimmedGa4 && !parsedGa4) {
      setError('GA4 Measurement ID should look like G-XXXXXXXXXX.');
      return;
    }

    if (trimmedGscTag && !parsedGscToken) {
      setError(
        'Enter a valid Google Search Console meta tag or verification token, or leave it empty if verified via DNS.',
      );
      return;
    }

    const cleanSiteUrl = gscSiteUrl.trim() || 'https://trendkhabar.com/';
    if (!/^(https?:\/\/.+|sc-domain:.+)$/i.test(cleanSiteUrl)) {
      setError(
        'Search Console Site URL must start with https://, http://, or sc-domain:.',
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
      const persisted = await getAdminSettings({ fromServer: true }).catch(() => next);
      await invalidateSeoCache();
      await onRefreshBootstrap();
      setSettings(persisted);
      setSavedNotice(true);
      onSaved?.(persisted);
      window.setTimeout(() => {
        onClose();
      }, 650);
    } catch (err) {
      const formatted = formatFirestoreAdminError(err);
      setError(formatted.message);
      setNeedsGoogleAuth(formatted.needsGoogleAuth);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="seo-settings-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-xl bg-white border border-[#E5E5EA] rounded-2xl shadow-xl max-h-[90vh] overflow-y-auto my-auto">
        <div className="px-6 py-4 border-b border-[#E5E5EA] flex items-center justify-between gap-4">
          <div>
            <h3
              id="seo-settings-modal-title"
              className="text-xl font-semibold text-[#1D1D1F]"
            >
              Google Analytics &amp; Search Console
            </h3>
            <p className="text-sm text-[#6E6E73] mt-0.5">
              Configure your Google Analytics ID and Search Console property URL.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-[#6E6E73] hover:text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5">
          {googleAdminEmail ? (
            <div className="flex items-center justify-between gap-3 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-4 py-2.5 text-sm font-medium text-[#15803D]">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>Google Connected ({googleAdminEmail})</span>
              </span>
            </div>
          ) : (
            !error && (
              <div className="flex flex-wrap items-center justify-between gap-3 bg-[#FFF7ED] border border-[#FED7AA] rounded-xl px-4 py-3 text-sm text-[#9A3412]">
                <span>
                  Connect an authorized Google account once to save SEO settings.
                </span>
                <button
                  type="button"
                  disabled={connectingGoogle}
                  onClick={() => void handleConnectGoogleInline()}
                  className="min-h-[34px] px-3 rounded-lg text-sm font-medium bg-white border border-[#FED7AA] text-[#9A3412] hover:bg-[#FFEDD5] cursor-pointer disabled:opacity-50"
                >
                  {connectingGoogle ? 'Connecting...' : 'Connect Google'}
                </button>
              </div>
            )
          )}

          {error && (
            <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm font-medium text-[#DC2626] space-y-2.5">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
              {needsGoogleAuth && (
                <button
                  type="button"
                  disabled={connectingGoogle}
                  onClick={() => void handleConnectGoogleInline()}
                  className="inline-flex items-center min-h-[34px] px-3 rounded-lg text-sm font-medium bg-white border border-[#FECACA] text-[#DC2626] hover:bg-[#FEE2E2] cursor-pointer disabled:opacity-50"
                >
                  {connectingGoogle ? 'Connecting...' : 'Connect Authorized Google Account'}
                </button>
              )}
            </div>
          )}

          {loading ? (
            <div className="h-44 bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl animate-pulse" />
          ) : (
            <>
              <div>
                <label
                  htmlFor="ga4-measurement-id-input"
                  className="flex items-center gap-2 text-sm font-medium text-[#1D1D1F] mb-1.5"
                >
                  <LineChart className="w-4 h-4 text-[#0071E3]" />
                  <span>Google Analytics 4 (GA4) ID</span>
                </label>
                <input
                  id="ga4-measurement-id-input"
                  type="text"
                  value={ga4Id}
                  onChange={(e) => setGa4Id(e.target.value)}
                  placeholder="G-XXXXXXXXXX"
                  className={inputClass}
                />
                <p className="text-[13px] text-[#6E6E73] mt-1">
                  {parsedGa4
                    ? `Active tag: ${parsedGa4}`
                    : 'Paste your GA4 Measurement ID to track site visitors automatically.'}
                </p>
              </div>

              <div>
                <label
                  htmlFor="gsc-site-url-input"
                  className="flex items-center gap-2 text-sm font-medium text-[#1D1D1F] mb-1.5"
                >
                  <Globe className="w-4 h-4 text-[#0071E3]" />
                  <span>Search Console Property URL</span>
                </label>
                <input
                  id="gsc-site-url-input"
                  type="text"
                  value={gscSiteUrl}
                  onChange={(e) => setGscSiteUrl(e.target.value)}
                  placeholder="https://trendkhabar.com/"
                  className={inputClass}
                />
                <p className="text-[13px] text-[#6E6E73] mt-1">
                  Domain ownership verified via DNS provider.
                </p>
              </div>

              <div>
                <label
                  htmlFor="gsc-verification-tag-input"
                  className="flex items-center gap-2 text-sm font-medium text-[#1D1D1F] mb-1.5"
                >
                  <Search className="w-4 h-4 text-[#0071E3]" />
                  <span>Search Console Verification Meta Tag (Optional)</span>
                </label>
                <input
                  id="gsc-verification-tag-input"
                  type="text"
                  value={gscTag}
                  onChange={(e) => setGscTag(e.target.value)}
                  placeholder="Optional — not required for DNS-verified properties"
                  className={inputClass}
                />
                {parsedGscToken && (
                  <p className="text-[13px] text-[#6E6E73] mt-1">
                    Token active: {parsedGscToken}
                  </p>
                )}
              </div>
            </>
          )}

          <div className="pt-3 border-t border-[#E5E5EA] flex flex-wrap items-center justify-between gap-3">
            <div>
              {savedNotice && (
                <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#15803D]">
                  <Check className="w-4 h-4" />
                  <span>Settings Saved</span>
                </span>
              )}
            </div>
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={loading || saving}
                className="min-h-[42px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Settings'}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
