import { useEffect, useState } from 'react';
import { AlertCircle, Check, CheckCircle2, Edit3, Plus, Trash2 } from 'lucide-react';
import {
  checkIsAuthorizedFirebaseAdmin,
  formatFirestoreAdminError,
  sanitizePublicEmail,
} from '../../lib/firebase.ts';
import { useAdminAuth } from './AdminAuthContext.tsx';
import {
  createNavItemRecord,
  createTagRecord,
  deleteCategoryRecord,
  deleteNavItemRecord,
  deleteTagRecord,
  getAdminNavigation,
  getAdminSettings,
  hasActiveAdminSession,
  saveAdminSettings,
  saveCategory,
  toggleNavItemActive,
  updateAdminProfileRecord,
} from '../../lib/newsStore.ts';
import { invalidateSeoCache } from '../../lib/indexingClient.ts';
import type { Category, NavItem, Profile, SiteSettings, Tag } from '../../types/news.ts';
import { normalizeGa4MeasurementId } from '../GoogleIntegrationsHead.tsx';

function ErrorAlert({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="flex items-start gap-2.5 bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-[15px] font-medium text-[#DC2626]">
      <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
      <span>{message}</span>
    </div>
  );
}

const inputClass =
  'w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20';

export function CategoriesManager({
  categories,
  onRefresh,
}: {
  categories: Category[];
  onRefresh: () => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [slug, setSlug] = useState('');
  const [description, setDescription] = useState('');
  const [displayOrder, setDisplayOrder] = useState('0');
  const [editingSlug, setEditingSlug] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const resetForm = () => {
    setName('');
    setSlug('');
    setDescription('');
    setDisplayOrder('0');
    setEditingSlug(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError('');
    setSavedNotice('');
    try {
      await saveCategory(
        {
          name,
          slug,
          description,
          displayOrder: Number(displayOrder) || 0,
        },
        editingSlug,
      );
      setSavedNotice(editingSlug ? 'Category Updated' : 'Category Added');
      resetForm();
      await onRefresh();
      window.setTimeout(() => setSavedNotice(''), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save category.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id: string) => {
    setSaving(true);
    setError('');
    try {
      await deleteCategoryRecord(id);
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete category.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4">
      <ErrorAlert message={error} />
      {savedNotice && (
        <div className="inline-flex items-center gap-2 rounded-xl bg-[#ECFDF5] border border-[#A7F3D0] px-4 py-2.5 text-[15px] font-medium text-[#15803D]">
          <Check className="w-4 h-4" />
          <span>{savedNotice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-4 bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-4"
        >
          <h2 className="text-xl font-semibold text-[#1D1D1F]">
            {editingSlug ? 'Edit Category' : 'Add Category'}
          </h2>
          <div>
            <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
              Category Name *
            </label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Technology"
              className={inputClass}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
              URL Slug
            </label>
            <input
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="Auto-generated if left blank"
              className={`${inputClass} font-tabular`}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
              Short Description
            </label>
            <textarea
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What stories belong in this section..."
              className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
              Menu Order
            </label>
            <input
              type="number"
              value={displayOrder}
              onChange={(e) => setDisplayOrder(e.target.value)}
              className={`${inputClass} font-tabular`}
            />
          </div>
          <div className="flex gap-2.5 pt-1">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 min-h-[42px] rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingSlug ? 'Save Category' : 'Add Category'}
            </button>
            {editingSlug && (
              <button
                type="button"
                onClick={resetForm}
                className="min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] cursor-pointer hover:bg-[#F5F5F7]"
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        <div className="lg:col-span-8 bg-white border border-[#E5E5EA] rounded-2xl shadow-[0_1px_2px_rgba(0,0,0,0.03)] overflow-x-auto">
          <table className="w-full text-left">
            <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73]">
              <tr>
                <th className="py-3.5 px-4">Order</th>
                <th className="py-3.5 px-4">Category</th>
                <th className="py-3.5 px-4">Page Link</th>
                <th className="py-3.5 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-10 text-center text-[#6E6E73]">
                    No news categories added yet.
                  </td>
                </tr>
              ) : (
                categories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-[#F5F5F7]/60">
                    <td className="py-4 px-4 font-tabular text-[#6E6E73]">
                      {cat.displayOrder}
                    </td>
                    <td className="py-4 px-4">
                      <div className="font-medium text-[#1D1D1F]">{cat.name}</div>
                      {cat.description && (
                        <div className="text-[13px] text-[#6E6E73] line-clamp-1">
                          {cat.description}
                        </div>
                      )}
                    </td>
                    <td className="py-4 px-4 font-tabular text-sm text-[#6E6E73]">
                      /category/{cat.slug}
                    </td>
                    <td className="py-4 px-4 text-right whitespace-nowrap">
                      {confirmDeleteId === cat.id ? (
                        <span className="inline-flex items-center gap-2">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDelete(cat.id)}
                            className="min-h-[36px] px-3 rounded-lg text-sm font-medium bg-[#DC2626] text-white cursor-pointer"
                          >
                            Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-[36px] px-3 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white cursor-pointer"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSlug(cat.slug);
                              setName(cat.name);
                              setSlug(cat.slug);
                              setDescription(cat.description);
                              setDisplayOrder(String(cat.displayOrder));
                            }}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5E5EA] text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
                            aria-label="Edit category"
                          >
                            <Edit3 className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(cat.id)}
                            className="inline-flex items-center justify-center w-9 h-9 rounded-lg border border-[#E5E5EA] text-[#6E6E73] hover:text-[#DC2626] cursor-pointer"
                            aria-label="Delete category"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function TagsManager({
  tags,
  onRefresh,
}: {
  tags: Tag[];
  onRefresh: () => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await createTagRecord(name);
      setName('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create tag.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await deleteTagRecord(id);
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete tag.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="bg-white border border-[#E5E5EA] rounded-2xl p-6 space-y-6">
      <ErrorAlert message={error} />
      <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-3 max-w-lg">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New topic tag name..."
          className={inputClass}
        />
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-4 h-4" />
          <span>{busy ? 'Adding...' : 'Add Tag'}</span>
        </button>
      </form>

      {tags.length === 0 ? (
        <p className="text-[15px] text-[#6E6E73]">No topic tags created yet.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {tags.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between border border-[#E5E5EA] rounded-xl px-4 py-3 bg-[#F5F5F7]/50"
            >
              <div>
                <div className="text-[15px] font-medium text-[#1D1D1F]">{t.name}</div>
                <div className="text-[13px] font-tabular text-[#6E6E73]">{t.slug}</div>
              </div>
              {confirmDeleteId === t.id ? (
                <span className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(t.id)}
                    className="px-2.5 py-1 rounded-lg text-[13px] font-medium bg-[#DC2626] text-white cursor-pointer"
                  >
                    Delete
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="px-2.5 py-1 rounded-lg text-[13px] border border-[#D2D2D7] bg-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDeleteId(t.id)}
                  className="p-1.5 text-[#6E6E73] hover:text-[#DC2626] cursor-pointer"
                  aria-label={`Delete tag ${t.name}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function NavigationManager({
  onRefreshBootstrap,
}: {
  onRefreshBootstrap: () => Promise<void>;
}) {
  const [items, setItems] = useState<NavItem[]>([]);
  const [label, setLabel] = useState('');
  const [href, setHref] = useState('');
  const [location, setLocation] = useState<'header' | 'footer'>('header');
  const [displayOrder, setDisplayOrder] = useState('1');
  const [busy, setBusy] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const load = async () => {
    if (!hasActiveAdminSession()) return;
    try {
      const res = await getAdminNavigation();
      setItems(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load navigation items.');
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!label.trim() || !href.trim() || busy) return;
    setBusy(true);
    setError('');
    try {
      await createNavItemRecord({
        label,
        href,
        location,
        displayOrder: Number(displayOrder) || 0,
      });
      setLabel('');
      setHref('');
      await load();
      await onRefreshBootstrap();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create navigation item.');
    } finally {
      setBusy(false);
    }
  };

  const toggleActive = async (item: NavItem) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await toggleNavItemActive(item);
      await load();
      await onRefreshBootstrap();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update navigation visibility.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await deleteNavItemRecord(id);
      setConfirmDeleteId(null);
      await load();
      await onRefreshBootstrap();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to remove navigation link.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      <ErrorAlert message={error} />
      <form
        onSubmit={handleAdd}
        className="bg-white border border-[#E5E5EA] rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Label</label>
          <input
            type="text"
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Science"
            className={inputClass}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[#1D1D1F] mb-1">URL Path</label>
          <input
            type="text"
            required
            value={href}
            onChange={(e) => setHref(e.target.value)}
            placeholder="/category/science"
            className={`${inputClass} font-tabular`}
          />
        </div>
        <div>
          <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Location</label>
          <select
            value={location}
            onChange={(e) => setLocation(e.target.value as 'header' | 'footer')}
            className={inputClass}
          >
            <option value="header">Header</option>
            <option value="footer">Footer</option>
          </select>
        </div>
        <div>
          <label className="block text-sm font-medium text-[#1D1D1F] mb-1">Order</label>
          <input
            type="number"
            value={displayOrder}
            onChange={(e) => setDisplayOrder(e.target.value)}
            className={`${inputClass} font-tabular`}
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="min-h-[42px] px-4 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
        >
          {busy ? 'Saving...' : 'Add Link'}
        </button>
      </form>

      <div className="bg-white border border-[#E5E5EA] rounded-2xl overflow-x-auto">
        <table className="w-full text-left">
          <thead className="bg-[#F5F5F7] border-b border-[#E5E5EA] text-sm font-medium text-[#6E6E73]">
            <tr>
              <th className="py-3.5 px-4">Location</th>
              <th className="py-3.5 px-4">Order</th>
              <th className="py-3.5 px-4">Label</th>
              <th className="py-3.5 px-4">URL</th>
              <th className="py-3.5 px-4">Status</th>
              <th className="py-3.5 px-4 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5E5EA] text-[15px]">
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-[#6E6E73]">
                  No navigation items configured yet.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="hover:bg-[#F5F5F7]/60">
                  <td className="py-3.5 px-4 capitalize text-[#6E6E73]">{item.location}</td>
                  <td className="py-3.5 px-4 font-tabular">{item.displayOrder}</td>
                  <td className="py-3.5 px-4 font-medium text-[#1D1D1F]">{item.label}</td>
                  <td className="py-3.5 px-4 font-tabular text-[#6E6E73]">{item.href}</td>
                  <td className="py-3.5 px-4">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleActive(item)}
                      className={`px-3 py-1 rounded-lg text-sm font-medium cursor-pointer ${
                        item.isActive
                          ? 'bg-[#ECFDF5] text-[#15803D]'
                          : 'bg-[#F5F5F7] text-[#6E6E73]'
                      }`}
                    >
                      {item.isActive ? 'Visible' : 'Hidden'}
                    </button>
                  </td>
                  <td className="py-3.5 px-4 text-right whitespace-nowrap">
                    {confirmDeleteId === item.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(item.id)}
                          className="px-2.5 py-1 rounded-lg text-[13px] font-medium bg-[#DC2626] text-white cursor-pointer"
                        >
                          Delete
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2.5 py-1 rounded-lg text-[13px] border border-[#D2D2D7] bg-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="p-1.5 text-[#6E6E73] hover:text-[#DC2626] cursor-pointer"
                        aria-label={`Remove ${item.label}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SettingsPanel({
  mode,
  onRefreshBootstrap,
  hasGoogleAdmin = false,
}: {
  mode: 'website' | 'seo' | 'comments';
  onRefreshBootstrap: () => Promise<void>;
  hasGoogleAdmin?: boolean;
}) {
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!hasActiveAdminSession()) return;
    setError('');
    void getAdminSettings({ fromServer: true })
      .catch(() => getAdminSettings())
      .then((s) => setSettings(s))
      .catch((err) => {
        setError(formatFirestoreAdminError(err).message);
      });
  }, [mode]);

  useEffect(() => {
    if (hasGoogleAdmin) {
      setError('');
    }
  }, [hasGoogleAdmin]);

  if (error && !settings) {
    return <ErrorAlert message={error} />;
  }

  if (!settings) {
    return (
      <div className="h-44 bg-white border border-[#E5E5EA] rounded-2xl animate-pulse" />
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      const rawGa4 = (settings.ga4MeasurementId || '').trim();
      const normalizedGa4 = normalizeGa4MeasurementId(rawGa4);
      if (rawGa4 && !normalizedGa4) {
        setError('GA4 Measurement ID should follow the format G-XXXXXXXXXX.');
        setSaving(false);
        return;
      }
      const next: SiteSettings = {
        ...settings,
        ga4MeasurementId: normalizedGa4,
      };
      await saveAdminSettings(next);
      const persisted = await getAdminSettings({ fromServer: true }).catch(() => next);
      setSettings(persisted);
      await invalidateSeoCache();
      setSaved(true);
      await onRefreshBootstrap();
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      const formatted = formatFirestoreAdminError(err);
      setError(formatted.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <form
        onSubmit={handleSave}
        className="bg-white border border-[#E5E5EA] rounded-2xl p-6 shadow-[0_1px_2px_rgba(0,0,0,0.03)] space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-[#E5E5EA]">
          <div className="text-sm text-[#6E6E73]">
            {hasGoogleAdmin ? (
              <span className="inline-flex items-center gap-1.5 font-medium text-[#15803D] bg-[#ECFDF5] border border-[#A7F3D0] rounded-lg px-3 py-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                <span>Verified admin session active</span>
              </span>
            ) : (
              <span className="text-[#9A3412]">
                Sign in with a verified admin account to save website &amp; SEO settings.
              </span>
            )}
          </div>
        </div>

        {error && (
          <div className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-[15px] font-medium text-[#DC2626] flex items-start gap-2.5">
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {mode === 'comments' && (
          <div className="space-y-4">
            <h2 className="text-xl font-semibold text-[#1D1D1F]">
              Reader Comments Policy
            </h2>
            <p className="text-[15px] text-[#6E6E73]">
              Reader comments are turned off by default to keep articles clean and fast.
            </p>
            <label className="flex items-center gap-3 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.commentsEnabled}
                onChange={(e) =>
                  setSettings({ ...settings, commentsEnabled: e.target.checked })
                }
                className="w-4 h-4 accent-[#0071E3]"
              />
              <span className="text-[15px] font-medium text-[#1D1D1F]">
                Enable reader comments (currently{' '}
                {settings.commentsEnabled ? 'Enabled' : 'Disabled'})
              </span>
            </label>
          </div>
        )}

        {mode === 'seo' && (
          <div className="space-y-4">
            <h2 className="text-xl font-semibold text-[#1D1D1F]">
              Search Engine &amp; Google Settings
            </h2>
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Default Website Title
              </label>
              <input
                type="text"
                value={settings.defaultSeoTitle}
                onChange={(e) =>
                  setSettings({ ...settings, defaultSeoTitle: e.target.value })
                }
                className={inputClass}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Default Website Description
              </label>
              <textarea
                rows={3}
                value={settings.defaultSeoDescription}
                onChange={(e) =>
                  setSettings({ ...settings, defaultSeoDescription: e.target.value })
                }
                className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Google Analytics 4 ID
              </label>
              <input
                type="text"
                value={settings.ga4MeasurementId || ''}
                onChange={(e) =>
                  setSettings({ ...settings, ga4MeasurementId: e.target.value })
                }
                placeholder="G-XXXXXXXXXX"
                className={`${inputClass} font-tabular`}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Search Console Property URL
              </label>
              <input
                type="text"
                value={settings.gscSiteUrl || 'https://trendkhabar.com/'}
                onChange={(e) =>
                  setSettings({ ...settings, gscSiteUrl: e.target.value })
                }
                placeholder="https://trendkhabar.com/"
                className={`${inputClass} font-tabular`}
              />
              <p className="text-[13px] text-[#6E6E73] mt-1">
                Domain ownership verified via DNS provider.
              </p>
            </div>
            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Search Console Verification Meta Tag (Optional)
              </label>
              <input
                type="text"
                value={settings.gscVerificationTag || ''}
                onChange={(e) =>
                  setSettings({ ...settings, gscVerificationTag: e.target.value })
                }
                placeholder="Optional — not required for DNS-verified properties"
                className={`${inputClass} font-tabular`}
              />
            </div>
          </div>
        )}

        {mode === 'website' && (
          <div className="space-y-5">
            <div className="pb-3 border-b border-[#E5E5EA]">
              <h2 className="text-xl font-semibold text-[#1D1D1F]">
                Site Identity &amp; Branding
              </h2>
              <p className="text-sm text-[#6E6E73] mt-1">
                Update your publication title, logo text, contact email, and footer summary.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                  Site Title
                </label>
                <input
                  type="text"
                  value={settings.siteName}
                  onChange={(e) => setSettings({ ...settings, siteName: e.target.value })}
                  placeholder="Trend Khabar"
                  className={inputClass}
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                  Header Logo Text
                </label>
                <input
                  type="text"
                  value={settings.logoText}
                  onChange={(e) => setSettings({ ...settings, logoText: e.target.value })}
                  placeholder="Trend Khabar"
                  className={inputClass}
                />
              </div>
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Tagline
              </label>
              <input
                type="text"
                value={settings.tagline}
                onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
                placeholder="Fast, clear coverage of global technology, business, and markets."
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Contact Email
              </label>
              <input
                type="email"
                value={settings.contactEmail}
                onChange={(e) =>
                  setSettings({ ...settings, contactEmail: e.target.value })
                }
                placeholder="contact@trendkhabar.com"
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Footer About Text
              </label>
              <textarea
                rows={3}
                value={settings.footerAbout}
                onChange={(e) =>
                  setSettings({ ...settings, footerAbout: e.target.value })
                }
                placeholder="Short description shown in the website footer..."
                className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Homepage Search Title
              </label>
              <input
                type="text"
                value={settings.defaultSeoTitle}
                onChange={(e) =>
                  setSettings({ ...settings, defaultSeoTitle: e.target.value })
                }
                className={inputClass}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                Homepage Search Description
              </label>
              <textarea
                rows={2}
                value={settings.defaultSeoDescription}
                onChange={(e) =>
                  setSettings({ ...settings, defaultSeoDescription: e.target.value })
                }
                className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
              />
            </div>

            <div className="pt-4 border-t border-[#E5E5EA] space-y-4">
              <div>
                <h3 className="text-base font-semibold text-[#1D1D1F]">
                  Default Author Profile
                </h3>
                <p className="text-xs text-[#6E6E73] mt-0.5">
                  Shown on article bylines and author archive pages when no custom journalist profile is set.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                    Default Author Name
                  </label>
                  <input
                    type="text"
                    value={settings.defaultAuthorName || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, defaultAuthorName: e.target.value })
                    }
                    placeholder="Tariq Mahmood"
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                    Default Author Photo URL
                  </label>
                  <input
                    type="text"
                    value={settings.defaultAuthorPhoto || ''}
                    onChange={(e) =>
                      setSettings({ ...settings, defaultAuthorPhoto: e.target.value })
                    }
                    placeholder="/author-portrait.jpg"
                    className={inputClass}
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
                  Default Author Short Bio
                </label>
                <textarea
                  rows={2}
                  maxLength={400}
                  value={settings.defaultAuthorBio || ''}
                  onChange={(e) =>
                    setSettings({ ...settings, defaultAuthorBio: e.target.value })
                  }
                  placeholder="Senior editor covering global politics, diplomacy, and economic policy."
                  className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20"
                />
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-4 pt-2">
          <button
            type="submit"
            disabled={saving}
            className="min-h-[44px] px-6 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save Settings'}
          </button>
          {saved && (
            <span className="inline-flex items-center gap-1.5 rounded-xl text-[15px] font-medium text-[#15803D] bg-[#ECFDF5] border border-[#A7F3D0] px-4 py-2">
              <Check className="w-4 h-4" />
              <span>Settings Saved</span>
            </span>
          )}
        </div>
      </form>
    </div>
  );
}

export function AdminProfileView({
  profile,
  onProfileUpdated,
}: {
  profile: Profile;
  onProfileUpdated: (p: Profile) => void;
}) {
  const [fullName, setFullName] = useState(profile.fullName);
  const [title, setTitle] = useState(profile.title);
  const [bio, setBio] = useState(profile.bio);
  const [photoURL, setPhotoURL] = useState(profile.photoURL || '');
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  const { ensureAuthReady, firebaseUser } = useAdminAuth();

  useEffect(() => {
    setFullName(profile.fullName);
    setTitle(profile.title);
    setBio(profile.bio);
    setPhotoURL(profile.photoURL || '');
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = (await ensureAuthReady()) || firebaseUser;
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setError('An active authorized admin session is required to update your profile.');
      return;
    }
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      const updated = await updateAdminProfileRecord(user, { fullName, title, bio, photoURL });
      onProfileUpdated(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="bg-white border border-[#E5E5EA] rounded-2xl p-6 space-y-4 max-w-2xl"
    >
      <div className="pb-4 border-b border-[#E5E5EA]">
        <h3 className="text-xl font-semibold text-[#1D1D1F]">Publisher Profile</h3>
        <p className="text-sm text-[#6E6E73] mt-1">
          Signed in as{' '}
          <span className="font-medium text-[#1D1D1F]">
            {sanitizePublicEmail(profile.email)}
          </span>
        </p>
      </div>
      <ErrorAlert message={error} />
      <div>
        <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">Full Name</label>
        <input
          type="text"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className={inputClass}
        />
      </div>
      <div>
        <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">Role Title</label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className={inputClass}
        />
      </div>
      <div>
        <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">Profile Photo URL</label>
        <input
          type="text"
          value={photoURL}
          onChange={(e) => setPhotoURL(e.target.value)}
          placeholder="/author-portrait.jpg"
          className={inputClass}
        />
      </div>
      <div>
        <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">Short Bio</label>
        <textarea
          rows={3}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          className="w-full rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2.5 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
        />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="min-h-[42px] px-5 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Updating...' : 'Save Profile'}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1.5 text-sm font-medium text-[#15803D] bg-[#ECFDF5] border border-[#A7F3D0] rounded-xl px-3.5 py-2">
            <Check className="w-4 h-4" />
            <span>Profile Saved</span>
          </span>
        )}
      </div>
    </form>
  );
}
