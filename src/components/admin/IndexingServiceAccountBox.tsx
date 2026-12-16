import { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  ExternalLink,
  Key,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  clearIndexingServiceAccount,
  fetchIndexingConfig,
  saveIndexingServiceAccount,
  type IndexingConfigSummary,
} from '../../lib/indexingClient.ts';

export function IndexingServiceAccountBox({ compact = false }: { compact?: boolean }) {
  const [summary, setSummary] = useState<IndexingConfigSummary | null>(null);
  const [jsonInput, setJsonInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadConfig = async () => {
    setLoading(true);
    try {
      const data = await fetchIndexingConfig();
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to check Indexing API status.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadConfig();
  }, []);

  const handleSaveCredentials = async () => {
    const trimmed = jsonInput.trim();
    if (!trimmed) {
      setError('Paste your Google Indexing JSON key or upload a .json file.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const next = await saveIndexingServiceAccount(trimmed);
      setSummary(next);
      setJsonInput('');
      setNotice('Instant Indexing Key Saved.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to validate Service Account JSON.');
    } finally {
      setSaving(false);
    }
  };

  const handleClearCredentials = async () => {
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const next = await clearIndexingServiceAccount();
      setSummary(next);
      setNotice('Instant Indexing Key Removed.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to clear Service Account.');
    } finally {
      setSaving(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setJsonInput(text);
      setError('');
    } catch {
      setError('Could not read the selected JSON file.');
    } finally {
      e.target.value = '';
    }
  };

  const machineEndpoints = [
    { label: 'Main Sitemap', href: '/sitemap.xml' },
    { label: 'News Sitemap (48h)', href: '/news-sitemap.xml' },
    { label: 'robots.txt', href: '/robots.txt' },
    { label: 'llms.txt', href: '/llms.txt' },
  ];

  return (
    <div
      className={
        compact
          ? 'border-t border-[#E5E5EA] pt-5 space-y-4'
          : 'bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-xl font-semibold text-[#1D1D1F]">
            <Key className="w-5 h-5 text-[#0071E3]" />
            <span>Google Instant Indexing</span>
          </h3>
          <p className="text-sm text-[#6E6E73] mt-1 leading-relaxed">
            Optional: Add your Google Service Account JSON key so Google is notified right away whenever you publish a new article.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConfig()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {summary && (
        <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-xl p-4 text-sm space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-medium text-[#1D1D1F]">
              Status:{' '}
              {summary.configured ? (
                <span className="text-[#15803D] font-semibold">
                  Connected ({summary.source === 'env' ? 'Environment Secret' : 'Saved Key'})
                </span>
              ) : (
                <span className="text-[#6E6E73]">Not configured</span>
              )}
            </span>
            {summary.configured && summary.source === 'runtime' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleClearCredentials()}
                className="inline-flex items-center gap-1.5 min-h-[34px] px-3 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white text-[#DC2626] hover:bg-[#FEF2F2] cursor-pointer"
              >
                <Trash2 className="w-4 h-4" />
                <span>Remove Key</span>
              </button>
            )}
          </div>
          {summary.configured && (
            <div className="text-[13px] font-tabular text-[#6E6E73]">
              Project: {summary.projectId} · Account: {summary.clientEmailMasked}
            </div>
          )}
          {summary.lastAttempt && (
            <div className="text-[13px] text-[#6E6E73] pt-1.5 border-t border-[#E5E5EA]">
              Last request:{' '}
              <span className={summary.lastAttempt.ok ? 'text-[#15803D] font-medium' : 'text-[#DC2626] font-medium'}>
                {summary.lastAttempt.message}
              </span>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm font-medium text-[#DC2626]">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2.5 bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-4 py-3 text-sm font-medium text-[#15803D]">
          <Check className="w-4 h-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="space-y-3">
        <textarea
          rows={compact ? 3 : 4}
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
          placeholder='Paste Google Service Account JSON here ({"type":"service_account",...})'
          className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-sm font-tabular text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
        />
        <div className="flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 min-h-[40px] px-4 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] hover:bg-[#F5F5F7] cursor-pointer">
            <Upload className="w-4 h-4 text-[#0071E3]" />
            <span>Upload .json File</span>
            <input
              type="file"
              accept=".json,application/json"
              onChange={(e) => void handleFileUpload(e)}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            disabled={saving || !jsonInput.trim()}
            onClick={() => void handleSaveCredentials()}
            className="min-h-[42px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Indexing Key'}
          </button>
        </div>
      </div>

      <div className="pt-3 border-t border-[#E5E5EA]">
        <div className="text-sm font-medium text-[#6E6E73] mb-2.5">
          Live Sitemaps &amp; Crawler Files
        </div>
        <div className="flex flex-wrap gap-2">
          {machineEndpoints.map((ep) => (
            <a
              key={ep.href}
              href={ep.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 min-h-[36px] px-3.5 rounded-xl text-sm font-medium border border-[#E5E5EA] bg-[#F5F5F7] text-[#0071E3] hover:bg-[#EFF6FF]"
            >
              <span>{ep.label}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
