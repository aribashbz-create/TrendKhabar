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
      setError('Paste your Google Indexing API Service Account JSON or upload a .json key file.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      const next = await saveIndexingServiceAccount(trimmed);
      setSummary(next);
      setJsonInput('');
      setNotice(
        `Service Account (${next.clientEmailMasked}) stored securely on server for Instant News Indexing.`,
      );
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
      setNotice('Runtime Service Account credentials cleared.');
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
    { label: 'llms-full.txt', href: '/llms-full.txt' },
  ];

  return (
    <div
      className={
        compact
          ? 'border-t border-[#E5DFD5] pt-4 space-y-3'
          : 'bg-white border border-[#E5DFD5] p-6 space-y-4 max-w-3xl'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#141210]">
            <Key className="w-3.5 h-3.5 text-[#6a24d2]" />
            <span>Google Indexing API Service Account JSON</span>
          </h4>
          <p className="text-[11px] text-[#57534E] mt-1 leading-relaxed">
            Stored securely on the Express backend (never exposed to browsers or Firestore) to automatically notify Google when articles are published or updated.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadConfig()}
          disabled={loading}
          className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#E5DFD5] bg-white text-[#44403C] hover:border-[#6a24d2] cursor-pointer disabled:opacity-50"
        >
          <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
          <span>Refresh</span>
        </button>
      </div>

      {summary && (
        <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-3 text-xs space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-[#141210]">
              Status:{' '}
              {summary.configured ? (
                <span className="text-emerald-700">
                  Configured ({summary.source === 'env' ? 'Environment Secret' : 'Server Runtime'})
                </span>
              ) : (
                <span className="text-[#57534E]">Not configured yet</span>
              )}
            </span>
            {summary.configured && summary.source === 'runtime' && (
              <button
                type="button"
                disabled={saving}
                onClick={() => void handleClearCredentials()}
                className="inline-flex items-center gap-1 px-2 py-0.5 text-[11px] font-semibold border border-[#E5DFD5] text-[#57534E] hover:text-[#6a24d2] hover:border-[#6a24d2] cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Clear</span>
              </button>
            )}
          </div>
          {summary.configured && (
            <div className="text-[11px] font-tabular text-[#57534E]">
              Project: {summary.projectId} · Account: {summary.clientEmailMasked}
            </div>
          )}
          {summary.lastAttempt && (
            <div className="text-[11px] text-[#57534E] pt-1 border-t border-[#E5DFD5] mt-1">
              Last ping ({summary.lastAttempt.type}):{' '}
              <span className={summary.lastAttempt.ok ? 'text-emerald-700 font-semibold' : 'text-[#881337] font-semibold'}>
                {summary.lastAttempt.message}
              </span>
            </div>
          )}
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 bg-[#F5F0FF] border border-[#FECDD3] px-3 py-2 text-[11px] font-medium text-[#881337]">
          <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#6a24d2]" />
          <span>{error}</span>
        </div>
      )}

      {notice && (
        <div className="flex items-center gap-2 bg-[#F5F0FF] border border-[#E5DFD5] px-3 py-2 text-[11px] font-semibold text-[#141210]">
          <Check className="w-3.5 h-3.5 text-[#6a24d2] shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="space-y-2">
        <textarea
          rows={compact ? 3 : 4}
          value={jsonInput}
          onChange={(e) => setJsonInput(e.target.value)}
          placeholder='Paste Service Account JSON here ({"type":"service_account","project_id":"...","private_key":"...","client_email":"..."})'
          className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-[11px] font-tabular focus:outline-none focus:border-[#6a24d2] focus:bg-white"
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-1.5 px-3 py-1.5 text-[11px] font-semibold border border-[#E5DFD5] bg-white text-[#141210] hover:border-[#6a24d2] cursor-pointer">
            <Upload className="w-3.5 h-3.5 text-[#6a24d2]" />
            <span>Upload .json Key File</span>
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
            className="px-4 py-1.5 text-[11px] font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Validating...' : 'Save Service Account JSON'}
          </button>
        </div>
      </div>

      <div className="pt-2 border-t border-[#E5DFD5]">
        <div className="text-[11px] font-bold uppercase tracking-wider text-[#57534E] mb-2">
          Live Search &amp; AI Crawler Endpoints
        </div>
        <div className="flex flex-wrap gap-2">
          {machineEndpoints.map((ep) => (
            <a
              key={ep.href}
              href={ep.href}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-semibold border border-[#E5DFD5] bg-[#FFFFFF] text-[#6a24d2] hover:border-[#6a24d2]"
            >
              <span>{ep.label}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          ))}
        </div>
      </div>
    </div>
  );
}
