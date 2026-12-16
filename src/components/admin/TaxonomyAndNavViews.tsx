import { useEffect, useState } from 'react';
import { AlertCircle, Check, Edit3, Plus, Trash2 } from 'lucide-react';
import { auth, sanitizePublicEmail } from '../../lib/firebase.ts';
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
import { IndexingServiceAccountBox } from './IndexingServiceAccountBox.tsx';

function ErrorAlert({ message }: { message: string }) {
  if (!message) return null;
  return (
    <div className="flex items-start gap-2 bg-[#F5F0FF] border border-[#FECDD3] px-4 py-3 text-xs font-medium text-[#881337]">
      <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-[#6a24d2]" />
      <span>{message}</span>
    </div>
  );
}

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
      resetForm();
      await onRefresh();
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
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <form
          onSubmit={handleSubmit}
          className="lg:col-span-4 bg-white border border-[#E5DFD5] p-5 space-y-4"
        >
          <h3 className="text-sm font-bold uppercase tracking-wider text-[#141210]">
            {editingSlug ? 'Edit Category' : 'Add Category'}
          </h3>
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">Name *</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">Slug</label>
            <input
              type="text"
              value={slug}
              onChange={(e) => setSlug(e.target.value)}
              placeholder="Auto-generated from name"
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">Description</label>
            <textarea
              rows={3}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">Sort Order</label>
            <input
              type="number"
              value={displayOrder}
              onChange={(e) => setDisplayOrder(e.target.value)}
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={saving}
              className="flex-1 py-2.5 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
            >
              {saving ? 'Saving...' : editingSlug ? 'Save Category' : 'Create Category'}
            </button>
            {editingSlug && (
              <button
                type="button"
                onClick={resetForm}
                className="px-3 py-2 text-xs border border-[#E5DFD5] cursor-pointer hover:border-[#141210]"
              >
                Cancel
              </button>
            )}
          </div>
        </form>

        <div className="lg:col-span-8 bg-white border border-[#E5DFD5] overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-[#FFFFFF] border-b border-[#E5DFD5] text-[#57534E]">
              <tr>
                <th className="py-3 px-4 font-bold uppercase tracking-wider">Order</th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider">Category</th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider">Slug</th>
                <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5DFD5]">
              {categories.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-8 text-center text-[#57534E]">
                    No editorial categories created yet.
                  </td>
                </tr>
              ) : (
                categories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-[#FFFFFF]/60">
                    <td className="py-3 px-4 font-tabular text-[#57534E]">
                      {cat.displayOrder}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#141210]">{cat.name}</div>
                      <div className="text-[11px] text-[#57534E] line-clamp-1">
                        {cat.description}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-tabular text-[#57534E]">
                      /category/{cat.slug}
                    </td>
                    <td className="py-3 px-4 text-right space-x-2 whitespace-nowrap">
                      {confirmDeleteId === cat.id ? (
                        <span className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => void handleDelete(cat.id)}
                            className="px-2 py-1 text-[11px] font-semibold bg-[#6a24d2] text-white cursor-pointer"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1 text-[11px] border border-[#E5DFD5] bg-white cursor-pointer"
                          >
                            Cancel
                          </button>
                        </span>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSlug(cat.slug);
                              setName(cat.name);
                              setSlug(cat.slug);
                              setDescription(cat.description);
                              setDisplayOrder(String(cat.displayOrder));
                            }}
                            className="p-1.5 text-[#57534E] hover:text-[#141210] cursor-pointer"
                            aria-label="Edit category"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(cat.id)}
                            className="p-1.5 text-[#57534E] hover:text-[#6a24d2] cursor-pointer"
                            aria-label="Delete category"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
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
    <div className="bg-white border border-[#E5DFD5] p-6 space-y-6">
      <ErrorAlert message={error} />
      <form onSubmit={handleAdd} className="flex flex-col sm:flex-row gap-3 max-w-lg">
        <input
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="New topic tag name..."
          className="flex-1 border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
        />
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>{busy ? 'Adding...' : 'Add Tag'}</span>
        </button>
      </form>

      {tags.length === 0 ? (
        <p className="text-xs text-[#57534E]">No topic tags created yet.</p>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
          {tags.map((t) => (
            <div
              key={t.id}
              className="flex items-center justify-between border border-[#E5DFD5] px-3.5 py-2.5 bg-[#FFFFFF]"
            >
              <div>
                <div className="text-xs font-semibold text-[#141210]">{t.name}</div>
                <div className="text-[11px] font-tabular text-[#57534E]">{t.slug}</div>
              </div>
              {confirmDeleteId === t.id ? (
                <span className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleDelete(t.id)}
                    className="px-2 py-0.5 text-[11px] font-semibold bg-[#6a24d2] text-white cursor-pointer disabled:opacity-50"
                  >
                    Confirm
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(null)}
                    className="px-2 py-0.5 text-[11px] border border-[#E5DFD5] bg-white cursor-pointer"
                  >
                    Cancel
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setConfirmDeleteId(t.id)}
                  className="p-1 text-[#57534E] hover:text-[#6a24d2] cursor-pointer disabled:opacity-50"
                  aria-label={`Delete tag ${t.name}`}
                >
                  <Trash2 className="w-3.5 h-3.5" />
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
        className="bg-[#FFFFFF] border border-[#E5DFD5] p-5 grid grid-cols-1 sm:grid-cols-5 gap-3 items-end"
      >
        <div>
          <label className="block text-xs font-semibold text-[#141210] mb-1">Label</label>
          <input
            type="text"
            required
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            placeholder="e.g. Science"
            className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2]"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#141210] mb-1">
            Destination Path
          </label>
          <input
            type="text"
            required
            value={href}
            onChange={(e) => setHref(e.target.value)}
            placeholder="/category/science"
            className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2]"
          />
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#141210] mb-1">Placement</label>
          <select
            value={location}
            onChange={(e) => setLocation(e.target.value as 'header' | 'footer')}
            className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2]"
          >
            <option value="header">Header Nav</option>
            <option value="footer">Footer Links</option>
          </select>
        </div>
        <div>
          <label className="block text-xs font-semibold text-[#141210] mb-1">Order</label>
          <input
            type="number"
            value={displayOrder}
            onChange={(e) => setDisplayOrder(e.target.value)}
            className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2]"
          />
        </div>
        <button
          type="submit"
          disabled={busy}
          className="py-2.5 px-4 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
        >
          {busy ? 'Saving...' : 'Add Link'}
        </button>
      </form>

      <div className="bg-white border border-[#E5DFD5] overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="bg-[#FFFFFF] border-b border-[#E5DFD5] text-[#57534E]">
            <tr>
              <th className="py-3 px-4 font-bold uppercase tracking-wider">Location</th>
              <th className="py-3 px-4 font-bold uppercase tracking-wider">Order</th>
              <th className="py-3 px-4 font-bold uppercase tracking-wider">Label</th>
              <th className="py-3 px-4 font-bold uppercase tracking-wider">URL</th>
              <th className="py-3 px-4 font-bold uppercase tracking-wider">Status</th>
              <th className="py-3 px-4 font-bold uppercase tracking-wider text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#E5DFD5]">
            {items.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-8 text-center text-[#57534E]">
                  No navigation items configured yet.
                </td>
              </tr>
            ) : (
              items.map((item) => (
                <tr key={item.id} className="hover:bg-[#FFFFFF]/60">
                  <td className="py-3 px-4 uppercase font-semibold text-[11px] text-[#57534E]">
                    {item.location}
                  </td>
                  <td className="py-3 px-4 font-tabular">{item.displayOrder}</td>
                  <td className="py-3 px-4 font-semibold text-[#141210]">{item.label}</td>
                  <td className="py-3 px-4 font-tabular text-[#57534E]">{item.href}</td>
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void toggleActive(item)}
                      className={`px-2.5 py-0.5 text-[11px] font-semibold cursor-pointer ${
                        item.isActive
                          ? 'bg-[#F5F0FF] text-[#881337] border border-[#FECDD3]'
                          : 'bg-[#FFFFFF] text-[#57534E] border border-[#E5DFD5]'
                      }`}
                    >
                      {item.isActive ? 'Visible' : 'Hidden'}
                    </button>
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    {confirmDeleteId === item.id ? (
                      <span className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleDelete(item.id)}
                          className="px-2 py-0.5 text-[11px] font-semibold bg-[#6a24d2] text-white cursor-pointer disabled:opacity-50"
                        >
                          Confirm
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="px-2 py-0.5 text-[11px] border border-[#E5DFD5] bg-white cursor-pointer"
                        >
                          Cancel
                        </button>
                      </span>
                    ) : (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="p-1 text-[#57534E] hover:text-[#6a24d2] cursor-pointer disabled:opacity-50"
                        aria-label={`Remove ${item.label}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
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
}: {
  mode: 'website' | 'seo' | 'comments';
  onRefreshBootstrap: () => Promise<void>;
}) {
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!hasActiveAdminSession()) return;
    setError('');
    void getAdminSettings()
      .then((s) => setSettings(s))
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Unable to load website settings.');
      });
  }, [mode]);

  if (error && !settings) {
    return <ErrorAlert message={error} />;
  }

  if (!settings) {
    return (
      <div className="h-40 bg-[#FFFFFF] border border-[#E5DFD5] animate-pulse" />
    );
  }

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      await saveAdminSettings(settings);
      await invalidateSeoCache();
      setSaved(true);
      await onRefreshBootstrap();
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save settings to Firestore.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-6 max-w-3xl">
      <form
        onSubmit={handleSave}
        className="bg-white border border-[#E5DFD5] p-6 space-y-5"
      >
      <ErrorAlert message={error} />

      {mode === 'comments' && (
        <div className="space-y-4">
          <h3 className="font-serif-headline text-xl font-bold text-[#141210]">
            Reader Comments Policy
          </h3>
          <p className="text-sm text-[#57534E]">
            Reader comments are disabled by default to preserve editorial focus and single-publisher quality.
          </p>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.commentsEnabled}
              onChange={(e) =>
                setSettings({ ...settings, commentsEnabled: e.target.checked })
              }
              className="accent-[#6a24d2]"
            />
            <span className="text-sm font-medium text-[#141210]">
              Enable Comments Module (currently{' '}
              {settings.commentsEnabled ? 'Enabled' : 'Disabled'})
            </span>
          </label>
        </div>
      )}

      {mode === 'seo' && (
        <div className="space-y-4">
          <h3 className="font-serif-headline text-xl font-bold text-[#141210]">
            Global SEO &amp; Structured Metadata Settings
          </h3>
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Default Meta Title
            </label>
            <input
              type="text"
              value={settings.defaultSeoTitle}
              onChange={(e) =>
                setSettings({ ...settings, defaultSeoTitle: e.target.value })
              }
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Default Meta Description
            </label>
            <textarea
              rows={3}
              value={settings.defaultSeoDescription}
              onChange={(e) =>
                setSettings({ ...settings, defaultSeoDescription: e.target.value })
              }
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Twitter / X Publication Handle
            </label>
            <input
              type="text"
              value={settings.twitterHandle}
              onChange={(e) =>
                setSettings({ ...settings, twitterHandle: e.target.value })
              }
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
          <div className="pt-3 border-t border-[#E5DFD5] space-y-4">
            <h4 className="text-xs font-bold uppercase tracking-wider text-[#141210]">
              Google Analytics 4 &amp; Search Console
            </h4>
            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                GA4 Measurement ID (G-XXXXXXXXXX)
              </label>
              <input
                type="text"
                value={settings.ga4MeasurementId || ''}
                onChange={(e) =>
                  setSettings({ ...settings, ga4MeasurementId: e.target.value })
                }
                placeholder="G-XXXXXXXXXX"
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Google Search Console Verification Meta Tag
              </label>
              <input
                type="text"
                value={settings.gscVerificationTag || ''}
                onChange={(e) =>
                  setSettings({ ...settings, gscVerificationTag: e.target.value })
                }
                placeholder='<meta name="google-site-verification" content="your-token" />'
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Search Console Site Property URL
              </label>
              <input
                type="text"
                value={settings.gscSiteUrl || ''}
                onChange={(e) =>
                  setSettings({ ...settings, gscSiteUrl: e.target.value })
                }
                placeholder="https://trendkhabar.com/ or sc-domain:trendkhabar.com"
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs font-tabular focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>
          </div>
          <div className="pt-2 border-t border-[#E5DFD5] text-xs text-[#57534E] space-y-1">
            <p>
              Canonical Article Route Pattern:{' '}
              <span className="font-tabular font-medium text-[#6a24d2]">/post/[slug]</span>
            </p>
            <p>
              Robots Policy:{' '}
              <a
                href="/robots.txt"
                target="_blank"
                rel="noreferrer"
                className="underline text-[#6a24d2] font-medium"
              >
                /robots.txt
              </a>
            </p>
          </div>
        </div>
      )}

      {mode === 'website' && (
        <div className="space-y-4">
          <h3 className="font-serif-headline text-xl font-bold text-[#141210]">
            Publication Identity &amp; Masthead Settings
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Publication Name
              </label>
              <input
                type="text"
                value={settings.siteName}
                onChange={(e) => setSettings({ ...settings, siteName: e.target.value })}
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#141210] mb-1">
                Header Wordmark
              </label>
              <input
                type="text"
                value={settings.logoText}
                onChange={(e) => setSettings({ ...settings, logoText: e.target.value })}
                className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Publication Tagline
            </label>
            <input
              type="text"
              value={settings.tagline}
              onChange={(e) => setSettings({ ...settings, tagline: e.target.value })}
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Top News Wire Copy
            </label>
            <input
              type="text"
              value={settings.tickerText}
              onChange={(e) => setSettings({ ...settings, tickerText: e.target.value })}
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Editorial Contact Email
            </label>
            <input
              type="email"
              value={settings.contactEmail}
              onChange={(e) =>
                setSettings({ ...settings, contactEmail: e.target.value })
              }
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Newsletter Heading
            </label>
            <input
              type="text"
              value={settings.newsletterHeading}
              onChange={(e) =>
                setSettings({ ...settings, newsletterHeading: e.target.value })
              }
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Newsletter Subheading
            </label>
            <input
              type="text"
              value={settings.newsletterSubheading}
              onChange={(e) =>
                setSettings({ ...settings, newsletterSubheading: e.target.value })
              }
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Footer About Text
            </label>
            <textarea
              rows={3}
              value={settings.footerAbout}
              onChange={(e) =>
                setSettings({ ...settings, footerAbout: e.target.value })
              }
              className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
            />
          </div>
        </div>
      )}

      <div className="flex items-center gap-4 pt-2">
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Saving...' : 'Save Settings'}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#881337] bg-[#F5F0FF] border border-[#FECDD3] px-3 py-1">
            <Check className="w-3.5 h-3.5" />
            Saved to Firestore
          </span>
        )}
      </div>
      </form>
      {mode === 'seo' && <IndexingServiceAccountBox />}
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
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setFullName(profile.fullName);
    setTitle(profile.title);
    setBio(profile.bio);
  }, [profile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const user = auth.currentUser;
    if (!user) {
      setError('Connect your authorized Google publisher account to update your Firestore profile.');
      return;
    }
    setSaving(true);
    setSaved(false);
    setError('');
    try {
      const updated = await updateAdminProfileRecord(user, { fullName, title, bio });
      onProfileUpdated(updated);
      setSaved(true);
      setTimeout(() => setSaved(false), 3000);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update publisher profile.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      onSubmit={handleSave}
      className="bg-white border border-[#E5DFD5] p-6 space-y-4 max-w-2xl"
    >
      <div className="pb-4 border-b border-[#E5DFD5]">
        <h3 className="font-serif-headline text-xl font-bold text-[#141210]">
          Publisher Profile
        </h3>
        <p className="text-xs text-[#57534E] mt-1">
          Signed in as{' '}
          <span className="font-medium text-[#141210]">
            {sanitizePublicEmail(profile.email)}
          </span>{' '}
          (Role: {profile.role})
        </p>
      </div>
      <ErrorAlert message={error} />
      <div>
        <label className="block text-xs font-semibold text-[#141210] mb-1">Full Name</label>
        <input
          type="text"
          required
          value={fullName}
          onChange={(e) => setFullName(e.target.value)}
          className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-[#141210] mb-1">
          Editorial Title
        </label>
        <input
          type="text"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
        />
      </div>
      <div>
        <label className="block text-xs font-semibold text-[#141210] mb-1">
          Editorial Bio
        </label>
        <textarea
          rows={3}
          value={bio}
          onChange={(e) => setBio(e.target.value)}
          className="w-full border border-[#E5DFD5] bg-[#FFFFFF] px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2] focus:bg-white"
        />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="submit"
          disabled={saving}
          className="px-5 py-2.5 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer disabled:opacity-50"
        >
          {saving ? 'Updating...' : 'Update Profile'}
        </button>
        {saved && (
          <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#881337] bg-[#F5F0FF] border border-[#FECDD3] px-2.5 py-1">
            <Check className="w-3.5 h-3.5" />
            Profile updated
          </span>
        )}
      </div>
    </form>
  );
}
