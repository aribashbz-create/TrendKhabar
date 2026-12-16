import { useEffect, useState } from 'react';
import { Check, FolderOpen, Link as LinkIcon, Search, Trash2 } from 'lucide-react';
import {
  auth,
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
  googleWorkspaceSignIn,
  isAuthorizedAdminUser,
} from '../../lib/firebase.ts';
import {
  makeDriveFilePublicReader,
  openGoogleDriveImagePicker,
  type PickedDriveImage,
} from '../../lib/googlePicker.ts';
import {
  addAdminMediaAsset,
  deleteAdminMediaAsset,
  getAdminMedia,
  normalizeAssetUrl,
} from '../../lib/newsStore.ts';
import type { MediaItem } from '../../types/news.ts';
import { GoogleSignInButton } from '../GoogleSignInButton.tsx';

interface MediaLibraryViewProps {
  pickerMode?: boolean;
  onSelect?: (url: string, altText: string) => void;
}

export function MediaLibraryView({
  pickerMode = false,
  onSelect,
}: MediaLibraryViewProps) {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [altText, setAltText] = useState('');
  const [externalUrl, setExternalUrl] = useState('');
  const [error, setError] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [needsDriveAuth, setNeedsDriveAuth] = useState(false);
  const [pendingPublicShare, setPendingPublicShare] = useState<PickedDriveImage | null>(null);

  const loadMedia = async () => {
    if (!auth.currentUser || !isAuthorizedAdminUser(auth.currentUser)) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const media = await getAdminMedia();
      setItems(media);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load media library.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadMedia();
  }, []);

  const launchDrivePicker = async (tokenOverride?: string) => {
    const user = auth.currentUser;
    const token = tokenOverride || getWorkspaceAccessToken();
    if (!user || !token) {
      setNeedsDriveAuth(true);
      return;
    }

    setBusy(true);
    setError('');
    try {
      const picked = await openGoogleDriveImagePicker(token);
      if (!picked) return;

      await addAdminMediaAsset(user, {
        filename: picked.name,
        mimeType: picked.mimeType,
        url: picked.url,
        driveFileId: picked.fileId,
        altText: altText.trim() || picked.name.replace(/\.[^.]+$/, ''),
      });
      setAltText('');
      await loadMedia();
      setPendingPublicShare(picked);
    } catch (err) {
      if (err instanceof Error && err.message.includes('UNAUTHORIZED')) {
        clearWorkspaceAccessToken();
        setNeedsDriveAuth(true);
      }
      setError(
        err instanceof Error ? err.message : 'Unable to open Google Drive Picker.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAuthorizeDriveAndPick = async () => {
    setBusy(true);
    setError('');
    try {
      const res = await googleWorkspaceSignIn();
      if (res?.accessToken) {
        setNeedsDriveAuth(false);
        await launchDrivePicker(res.accessToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      setBusy(false);
    }
  };

  const handleConfirmPublicShare = async () => {
    if (!pendingPublicShare) return;
    const token = getWorkspaceAccessToken();
    if (!token) {
      setPendingPublicShare(null);
      setNeedsDriveAuth(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await makeDriveFilePublicReader(token, pendingPublicShare.fileId);
      setPendingPublicShare(null);
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED_DRIVE') {
        clearWorkspaceAccessToken();
        setNeedsDriveAuth(true);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Could not grant public reader permission on this Drive file.',
      );
      setPendingPublicShare(null);
    } finally {
      setBusy(false);
    }
  };

  const handleAddUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!externalUrl.trim()) return;
    const user = auth.currentUser;
    if (!user) {
      setError('Connect your authorized Google publisher account to register media URLs.');
      setNeedsDriveAuth(true);
      return;
    }
    setBusy(true);
    setError('');
    try {
      await addAdminMediaAsset(user, {
        url: externalUrl.trim(),
        altText: altText.trim() || 'Editorial photograph',
        filename: externalUrl.split('/').pop()?.split('?')[0] || 'image.jpg',
      });
      setExternalUrl('');
      setAltText('');
      await loadMedia();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save image URL.');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async (id: string) => {
    setError('');
    try {
      await deleteAdminMediaAsset(id);
      setConfirmDeleteId(null);
      setItems((prev) => prev.filter((item) => item.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete media asset.');
    }
  };

  const filteredItems = items.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      item.filename.toLowerCase().includes(q) ||
      (item.altText || '').toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6">
      <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
          <div>
            <label className="block text-xs font-semibold text-[#141210] mb-1">
              Image Alt Text / Caption (for SEO &amp; Accessibility)
            </label>
            <input
              type="text"
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              placeholder="Describe the photograph..."
              className="w-full border border-[#E5DFD5] bg-white px-3 py-2 text-sm focus:outline-none focus:border-[#6a24d2]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => void launchDrivePicker()}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold uppercase tracking-wider bg-[#6a24d2] hover:bg-[#521bb3] text-white transition-colors cursor-pointer disabled:opacity-50"
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{busy ? 'Opening Picker...' : 'Choose Image from Google Drive'}</span>
            </button>
          </div>
        </div>

        {needsDriveAuth && (
          <div className="bg-white border border-[#E5DFD5] p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#44403C]">
              Authorize your Google account session to browse images via Google Drive Picker:
            </p>
            <GoogleSignInButton
              label="Authorize Google Drive"
              disabled={busy}
              onClick={() => void handleAuthorizeDriveAndPick()}
            />
          </div>
        )}

        {pendingPublicShare && (
          <div className="bg-[#F5F0FF] border border-[#FECDD3] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-xs text-[#881337]">
              Selected <strong>{pendingPublicShare.name}</strong>. Make this Drive image readable to public website visitors?
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmPublicShare()}
                className="px-3 py-1.5 text-xs font-semibold bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer"
              >
                Make Publicly Readable
              </button>
              <button
                type="button"
                onClick={() => setPendingPublicShare(null)}
                className="px-3 py-1.5 text-xs border border-[#FECDD3] bg-white text-[#881337] cursor-pointer"
              >
                Keep Current Sharing
              </button>
            </div>
          </div>
        )}

        <form
          onSubmit={handleAddUrl}
          className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#E5DFD5]"
        >
          <input
            type="text"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="Register an existing HTTPS or static image URL..."
            className="flex-1 border border-[#E5DFD5] bg-white px-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2]"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold border border-[#E5DFD5] bg-white hover:border-[#6a24d2] text-[#141210] cursor-pointer"
          >
            <LinkIcon className="w-3.5 h-3.5" />
            <span>Save URL</span>
          </button>
        </form>

        {error && <p className="text-xs font-medium text-[#6a24d2]">{error}</p>}
      </div>

      {items.length > 0 && (
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-[#57534E] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter media by filename or alt text..."
            className="w-full border border-[#E5DFD5] bg-white pl-9 pr-3 py-2 text-xs focus:outline-none focus:border-[#6a24d2]"
          />
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          <div className="aspect-[4/3] bg-[#FFFFFF] animate-pulse" />
          <div className="aspect-[4/3] bg-[#FFFFFF] animate-pulse" />
          <div className="aspect-[4/3] bg-[#FFFFFF] animate-pulse" />
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-[#FFFFFF] border border-[#E5DFD5] p-10 text-center text-sm text-[#57534E]">
          {items.length === 0
            ? 'No media assets saved yet. Choose an image from Google Drive or register an image URL above.'
            : 'No media items match your search filter.'}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {filteredItems.map((item) => {
            const src = normalizeAssetUrl(item.url);
            return (
              <div
                key={item.id}
                className="bg-white border border-[#E5DFD5] flex flex-col overflow-hidden"
              >
                <div className="aspect-[4/3] bg-[#FFFFFF] overflow-hidden">
                  <img
                    src={src}
                    alt={item.altText || item.filename}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-3 flex-1 flex flex-col justify-between gap-2">
                  <div>
                    <p className="text-xs font-semibold text-[#141210] truncate">
                      {item.filename}
                    </p>
                    <p className="text-[11px] text-[#57534E] line-clamp-1">
                      {item.altText || 'No alt text'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E5DFD5]">
                    {pickerMode && onSelect ? (
                      <button
                        type="button"
                        onClick={() => onSelect(src, item.altText || item.filename)}
                        className="flex-1 py-1.5 text-xs font-semibold bg-[#6a24d2] hover:bg-[#521bb3] text-white cursor-pointer"
                      >
                        Select Image
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(src);
                          setCopiedId(item.id);
                          setTimeout(() => setCopiedId(null), 1500);
                        }}
                        className="text-xs font-medium text-[#57534E] hover:text-[#6a24d2] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-3 h-3 text-[#6a24d2]" />
                            <span className="text-[#6a24d2]">Copied URL</span>
                          </>
                        ) : (
                          <span>Copy URL</span>
                        )}
                      </button>
                    )}

                    {!pickerMode && (
                      confirmDeleteId === item.id ? (
                        <span className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => void handleDelete(item.id)}
                            className="px-2 py-0.5 text-[11px] font-semibold bg-[#6a24d2] text-white cursor-pointer"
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
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="p-1 text-[#57534E] hover:text-[#6a24d2] cursor-pointer"
                          aria-label="Delete media item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
