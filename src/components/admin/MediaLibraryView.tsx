import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, FolderOpen, Link as LinkIcon, Search, Trash2, Upload } from 'lucide-react';
import {
  checkIsAuthorizedFirebaseAdmin,
  clearWorkspaceAccessToken,
  getWorkspaceAccessToken,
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
import {
  getAdminImageUploadErrorMessage,
  uploadAdminImageFile,
} from '../../lib/mediaStorage.ts';
import type { MediaItem } from '../../types/news.ts';
import { GoogleSignInButton } from '../GoogleSignInButton.tsx';
import { useAdminAuth } from './AdminAuthContext.tsx';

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
  const [uploadProgress, setUploadProgress] = useState<number | null>(null);
  const localFileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    authReady,
    firebaseUser,
    hasGoogleAdmin,
    signingIn,
    connectGoogle,
    connectDrivePicker,
    ensureAuthReady,
  } = useAdminAuth();

  const [authBlocked, setAuthBlocked] = useState(false);

  const loadMedia = useCallback(async () => {
    if (!authReady) {
      setLoading(true);
      return;
    }
    if (!hasGoogleAdmin || !firebaseUser) {
      setAuthBlocked(true);
      setItems([]);
      setLoading(false);
      return;
    }
    setAuthBlocked(false);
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
  }, [authReady, hasGoogleAdmin, firebaseUser]);

  useEffect(() => {
    void loadMedia();
  }, [loadMedia]);

  const launchDrivePicker = async (tokenOverride?: string) => {
    const user = (await ensureAuthReady()) || firebaseUser;
    const token = tokenOverride || getWorkspaceAccessToken();
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user)) || !token) {
      setNeedsDriveAuth(true);
      return;
    }

    setBusy(true);
    setError('');
    try {
      const picked = await openGoogleDriveImagePicker(token);
      if (picked) setPendingPublicShare(picked);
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
      const res = await connectDrivePicker();
      if (res?.accessToken) {
        setNeedsDriveAuth(false);
        await launchDrivePicker(res.accessToken);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google Drive connection failed.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirmPublicShare = async () => {
    if (!pendingPublicShare) return;
    const token = getWorkspaceAccessToken();
    const user = (await ensureAuthReady()) || firebaseUser;
    if (!token) {
      setNeedsDriveAuth(true);
      return;
    }
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setError('Your admin session is not ready yet. Please try again or sign in with an authorized account.');
      return;
    }

    setBusy(true);
    setError('');
    try {
      await makeDriveFilePublicReader(token, pendingPublicShare.fileId);
      const alt = altText.trim() || pendingPublicShare.name.replace(/\.[^.]+$/, '');
      await addAdminMediaAsset(user, {
        filename: pendingPublicShare.name,
        mimeType: pendingPublicShare.mimeType || 'image/jpeg',
        url: pendingPublicShare.url,
        driveFileId: pendingPublicShare.fileId,
        altText: alt,
      });
      setPendingPublicShare(null);
      setAltText('');
      if (pickerMode && onSelect) onSelect(pendingPublicShare.url, alt);
      else await loadMedia();
    } catch (err) {
      if (err instanceof Error && err.message === 'UNAUTHORIZED_DRIVE') {
        clearWorkspaceAccessToken();
        setNeedsDriveAuth(true);
      }
      setError(
        err instanceof Error
          ? err.message
          : 'Could not update Google Drive file sharing permissions.',
      );
    } finally {
      setBusy(false);
    }
  };

  const handleAddUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanUrl = externalUrl.trim();
    if (!cleanUrl || busy) return;
    const user = (await ensureAuthReady()) || firebaseUser;
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setAuthBlocked(true);
      setError(
        'An active admin session is required to save image URLs. Sign in with an authorized account below.',
      );
      return;
    }
    setBusy(true);
    setError('');
    try {
      await addAdminMediaAsset(user, {
        url: cleanUrl,
        altText: altText.trim() || 'News photo',
        filename: cleanUrl.split('/').pop()?.split('?')[0] || 'image.jpg',
        mimeType: 'image/jpeg',
      });
      const savedAlt = altText.trim() || 'News photo';
      setExternalUrl('');
      setAltText('');
      if (pickerMode && onSelect) onSelect(cleanUrl, savedAlt);
      else await loadMedia();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save image URL.');
    } finally {
      setBusy(false);
    }
  };

  const handleLocalFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (!file || busy) return;
    const user = (await ensureAuthReady()) || firebaseUser;
    if (!user || !(await checkIsAuthorizedFirebaseAdmin(user))) {
      setAuthBlocked(true);
      setError(
        'An active admin session is required to upload images from your device. Sign in with an authorized account below.',
      );
      input.value = '';
      return;
    }

    setBusy(true);
    setError('');
    setUploadProgress(0);
    let uploadedResult: { url: string; mimeType: string } | null = null;
    try {
      uploadedResult = await uploadAdminImageFile(user, file, setUploadProgress);
      const alt = altText.trim() || file.name.replace(/\.[^.]+$/, '');
      try {
        await addAdminMediaAsset(user, {
          filename: file.name,
          mimeType: uploadedResult.mimeType,
          url: uploadedResult.url,
          altText: alt,
        });
      } catch (metaErr) {
        setError(
          `Image uploaded successfully, but could not add it to the Media Library index: ${
            metaErr instanceof Error ? metaErr.message : 'Unknown error.'
          }`,
        );
        if (pickerMode && onSelect) onSelect(uploadedResult.url, alt);
        return;
      }
      setAltText('');
      if (pickerMode && onSelect) onSelect(uploadedResult.url, alt);
      else await loadMedia();
    } catch (err) {
      setError(getAdminImageUploadErrorMessage(err));
    } finally {
      setBusy(false);
      setUploadProgress(null);
      input.value = '';
    }
  };

  const handleDelete = async (id: string) => {
    setError('');
    const item = items.find((mediaItem) => mediaItem.id === id);
    try {
      await deleteAdminMediaAsset(id);
      if (item) {
        const { deleteUploadedAdminImage } = await import('../../lib/mediaStorage.ts');
        await deleteUploadedAdminImage(item.url).catch(() => {
          setError('Media entry was removed, but its underlying file could not be deleted.');
        });
      }
      setConfirmDeleteId(null);
      setItems((prev) => prev.filter((mediaItem) => mediaItem.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete image.');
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
      <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-2xl p-5 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-end">
          <div>
            <label className="block text-sm font-medium text-[#1D1D1F] mb-1.5">
              Image Description / Alt Text
            </label>
            <input
              type="text"
              value={altText}
              onChange={(e) => setAltText(e.target.value)}
              placeholder="Describe what is in the photo..."
              className="w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={localFileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              className="hidden"
              onChange={(event) => void handleLocalFileUpload(event)}
            />
            <button
              type="button"
              disabled={busy}
              onClick={() => void launchDrivePicker()}
              className="inline-flex items-center gap-2 min-h-[42px] px-3.5 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
            >
              <FolderOpen className="w-4 h-4" />
              <span>Google Drive</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => localFileInputRef.current?.click()}
              className="inline-flex items-center gap-2 min-h-[42px] px-3.5 rounded-xl text-sm font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer disabled:opacity-50"
            >
              <Upload className="w-4 h-4" />
              <span>Upload from device</span>
            </button>
          </div>
        </div>

        {needsDriveAuth && (
          <div className="bg-white border border-[#E5E5EA] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-[#6E6E73]">
              Sign in with Google to browse your Google Drive photos:
            </p>
            <GoogleSignInButton
              label="Connect Google Drive"
              disabled={busy}
              onClick={() => void handleAuthorizeDriveAndPick()}
            />
          </div>
        )}

        {uploadProgress !== null && (
          <div className="space-y-1">
            <div className="flex justify-between text-xs text-[#6E6E73]">
              <span>Uploading image…</span>
              <span>{uploadProgress}%</span>
            </div>
            <div className="h-1.5 rounded-full bg-[#E5E5EA] overflow-hidden">
              <div className="h-full bg-[#0071E3] transition-[width]" style={{ width: `${uploadProgress}%` }} />
            </div>
          </div>
        )}

        {pendingPublicShare && (
          <div className="bg-[#EFF6FF] border border-[#BFDBFE] rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <p className="text-sm text-[#1D1D1F]">
              <strong>{pendingPublicShare.name}</strong> must be public so website readers can view it.
            </p>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConfirmPublicShare()}
                className="min-h-[38px] px-4 rounded-lg text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
              >
                Make Public &amp; Use
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setPendingPublicShare(null)}
                className="min-h-[38px] px-4 rounded-lg text-sm font-medium border border-[#D2D2D7] bg-white text-[#1D1D1F] cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        <form
          onSubmit={handleAddUrl}
          className="flex flex-col sm:flex-row gap-2.5 pt-3 border-t border-[#E5E5EA]"
        >
          <input
            type="text"
            value={externalUrl}
            onChange={(e) => setExternalUrl(e.target.value)}
            placeholder="Or paste an image URL (https://...)..."
            className="flex-1 min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
          />
          <button
            type="submit"
            disabled={busy}
            className="inline-flex items-center justify-center gap-1.5 min-h-[42px] px-4 rounded-xl text-[15px] font-medium border border-[#D2D2D7] bg-white hover:bg-[#F5F5F7] text-[#1D1D1F] cursor-pointer"
          >
            <LinkIcon className="w-4 h-4" />
            <span>Add URL</span>
          </button>
        </form>

        {error && <p className="text-sm font-medium text-[#DC2626]">{error}</p>}
      </div>

      {items.length > 0 && (
        <div className="relative max-w-sm">
          <Search className="w-4 h-4 text-[#6E6E73] absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search saved photos..."
            className="w-full min-h-[42px] rounded-xl border border-[#D2D2D7] bg-white pl-10 pr-3.5 py-2 text-[15px] text-[#1D1D1F] focus:outline-none focus:border-[#0071E3]"
          />
        </div>
      )}

      {loading ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          <div className="aspect-[4/3] rounded-xl bg-[#F5F5F7] animate-pulse" />
          <div className="aspect-[4/3] rounded-xl bg-[#F5F5F7] animate-pulse" />
          <div className="aspect-[4/3] rounded-xl bg-[#F5F5F7] animate-pulse" />
        </div>
      ) : authBlocked && items.length === 0 ? (
        <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-2xl p-10 text-center space-y-3 text-[15px] text-[#6E6E73]">
          <p>
            Saved photos require an active authorized admin Firebase session to load and manage.
          </p>
          <button
            type="button"
            disabled={signingIn}
            onClick={() => void connectGoogle().catch(() => undefined)}
            className="inline-flex items-center min-h-[38px] px-4 rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer disabled:opacity-50"
          >
            {signingIn ? 'Connecting...' : 'Connect Authorized Account'}
          </button>
        </div>
      ) : error && items.length === 0 ? (
        <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-2xl p-10 text-center text-[15px] text-[#6E6E73]">
          Data unavailable — Unable to load saved photos from Firestore.
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="bg-[#F5F5F7] border border-[#E5E5EA] rounded-2xl p-10 text-center text-[15px] text-[#6E6E73]">
          {items.length === 0
            ? 'No saved photos yet. Upload from your device, pick from Google Drive, or add an image URL above.'
            : 'No photos match your search.'}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
          {filteredItems.map((item) => {
            const src = normalizeAssetUrl(item.url);
            return (
              <div
                key={item.id}
                className="bg-white border border-[#E5E5EA] rounded-2xl flex flex-col overflow-hidden"
              >
                <div className="aspect-[4/3] bg-[#F5F5F7] overflow-hidden">
                  <img
                    src={src}
                    alt={item.altText || item.filename}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </div>
                <div className="p-3.5 flex-1 flex flex-col justify-between gap-2.5">
                  <div>
                    <p className="text-sm font-medium text-[#1D1D1F] truncate">
                      {item.filename}
                    </p>
                    <p className="text-[13px] text-[#6E6E73] line-clamp-1">
                      {item.altText || 'No description'}
                    </p>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E5E5EA]">
                    {pickerMode && onSelect ? (
                      <button
                        type="button"
                        onClick={() => onSelect(src, item.altText || item.filename)}
                        className="flex-1 min-h-[38px] rounded-xl text-sm font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white cursor-pointer"
                      >
                        Use Image
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard.writeText(src);
                          setCopiedId(item.id);
                          setTimeout(() => setCopiedId(null), 1500);
                        }}
                        className="text-sm font-medium text-[#6E6E73] hover:text-[#0071E3] inline-flex items-center gap-1 cursor-pointer"
                      >
                        {copiedId === item.id ? (
                          <>
                            <Check className="w-4 h-4 text-[#15803D]" />
                            <span className="text-[#15803D]">Copied</span>
                          </>
                        ) : (
                          <span>Copy URL</span>
                        )}
                      </button>
                    )}

                    {!pickerMode &&
                      (confirmDeleteId === item.id ? (
                        <span className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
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
                          onClick={() => setConfirmDeleteId(item.id)}
                          className="p-1.5 rounded-lg text-[#6E6E73] hover:text-[#DC2626] cursor-pointer"
                          aria-label="Delete photo"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ))}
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
