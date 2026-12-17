import firebaseConfig from '../../firebase-applet-config.json';

export interface PickedDriveImage {
  fileId: string;
  name: string;
  mimeType: string;
  url: string;
  webViewLink?: string;
}

interface GooglePickerDoc {
  id: string;
  name?: string;
  mimeType?: string;
  url?: string;
}

interface GooglePickerResponse {
  action: string;
  docs?: GooglePickerDoc[];
}

interface GapiGlobal {
  load: (
    api: string,
    opts: {
      callback: () => void;
      onerror?: () => void;
      ontimeout?: () => void;
      timeout?: number;
    },
  ) => void;
}

interface GooglePickerGlobal {
  picker: {
    Action: { PICKED: string; CANCEL: string };
    ViewId: { DOCS_IMAGES: string };
    Feature: { NAV_HIDDEN: string };
    DocsView: new (viewId: string) => {
      setIncludeFolders: (val: boolean) => unknown;
      setMimeTypes: (mimeTypes: string) => unknown;
    };
    PickerBuilder: new () => {
      addView: (view: unknown) => unknown;
      setOAuthToken: (token: string) => unknown;
      setOrigin: (origin: string) => unknown;
      setTitle: (title: string) => unknown;
      setDeveloperKey: (key: string) => unknown;
      setAppId: (appId: string) => unknown;
      setSelectableMimeTypes: (mimeTypes: string) => unknown;
      setCallback: (cb: (data: GooglePickerResponse) => void) => unknown;
      build: () => { setVisible: (visible: boolean) => void };
    };
  };
}

let pickerLibraryPromise: Promise<void> | null = null;

function loadPickerLibrary(): Promise<void> {
  const win = window as unknown as {
    gapi?: GapiGlobal;
    google?: GooglePickerGlobal;
  };

  if (win.google?.picker?.PickerBuilder) return Promise.resolve();
  if (pickerLibraryPromise) return pickerLibraryPromise;

  const pending = new Promise<void>((resolve, reject) => {
    let attempts = 0;
    const waitForGapi = () => {
      if (win.google?.picker?.PickerBuilder) {
        resolve();
        return;
      }

      if (win.gapi?.load) {
        win.gapi.load('picker', {
          callback: () => {
            if (win.google?.picker?.PickerBuilder) {
              resolve();
            } else {
              reject(
                new Error(
                  'Google Picker loaded without its Builder. Check that the Google Picker API is enabled.',
                ),
              );
            }
          },
          onerror: () => reject(new Error('Failed to load Google Picker API.')),
          ontimeout: () => reject(new Error('Google Picker API timed out while loading.')),
          timeout: 10_000,
        });
        return;
      }

      attempts += 1;
      if (attempts >= 120) {
        reject(
          new Error(
            'Google API did not initialize. Check the Google API script and reload the Admin Panel.',
          ),
        );
        return;
      }
      window.setTimeout(waitForGapi, 100);
    };

    waitForGapi();
  });

  const guarded = pending.catch((error: unknown) => {
    pickerLibraryPromise = null;
    throw error;
  });
  pickerLibraryPromise = guarded;
  return guarded;
}

export async function openGoogleDriveImagePicker(
  accessToken: string,
): Promise<PickedDriveImage | null> {
  await loadPickerLibrary();

  const win = window as unknown as { google?: GooglePickerGlobal };
  const pickerApi = win.google?.picker;
  if (!pickerApi) {
    throw new Error('Google Picker is unavailable right now.');
  }

  const apiKey = firebaseConfig.apiKey;
  const cloudProjectNumber = firebaseConfig.messagingSenderId;
  if (!apiKey || !cloudProjectNumber) {
    throw new Error('Google Drive Picker is missing its API key or Cloud project number configuration.');
  }

  const pickerOrigin =
    (window.location as unknown as { ancestorOrigins?: DOMStringList })
      .ancestorOrigins?.[0] ?? window.location.origin;

  return new Promise((resolve) => {
    const view = new pickerApi.DocsView(pickerApi.ViewId.DOCS_IMAGES);
    view.setIncludeFolders(false);

    const builder = new pickerApi.PickerBuilder();
    builder.addView(view);
    builder.setOAuthToken(accessToken);
    builder.setDeveloperKey(apiKey);
    builder.setAppId(cloudProjectNumber);
    builder.setSelectableMimeTypes('image/png,image/jpeg,image/webp,image/gif');
    builder.setOrigin(pickerOrigin);
    builder.setTitle('Select Featured Image from Google Drive');
    builder.setCallback((data: GooglePickerResponse) => {
      if (data.action === pickerApi.Action.PICKED && data.docs?.[0]) {
        const picked = data.docs[0];
        const fileId = picked.id;
        resolve({
          fileId,
          name: picked.name || 'drive-image.jpg',
          mimeType: picked.mimeType || 'image/jpeg',
          // Drive thumbnail CDN format renders reliably for public and preview readers
          url: `https://drive.google.com/thumbnail?id=${encodeURIComponent(fileId)}&sz=w1600`,
          webViewLink: picked.url,
        });
      } else if (data.action === pickerApi.Action.CANCEL) {
        resolve(null);
      }
    });

    const picker = builder.build();
    picker.setVisible(true);
  });
}

async function hasAnyoneReaderPermission(
  accessToken: string,
  fileId: string,
): Promise<boolean> {
  const url = new URL(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions`,
  );
  url.searchParams.set('supportsAllDrives', 'true');
  url.searchParams.set('fields', 'permissions(id,type,role)');

  const response = await fetch(url, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (response.status === 401) throw new Error('UNAUTHORIZED_DRIVE');
  if (!response.ok) return false;

  const data = (await response.json().catch(() => ({}))) as {
    permissions?: { type?: string; role?: string }[];
  };
  return Boolean(
    data.permissions?.some(
      (permission) => permission.type === 'anyone' && permission.role === 'reader',
    ),
  );
}

export async function makeDriveFilePublicReader(
  accessToken: string,
  fileId: string,
): Promise<void> {
  if (await hasAnyoneReaderPermission(accessToken, fileId)) return;

  const url = new URL(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions`,
  );
  url.searchParams.set('supportsAllDrives', 'true');

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ role: 'reader', type: 'anyone' }),
  });

  if (response.status === 401) throw new Error('UNAUTHORIZED_DRIVE');
  if (response.status === 409 && (await hasAnyoneReaderPermission(accessToken, fileId))) {
    return;
  }
  if (!response.ok) {
    const errorJson = (await response.json().catch(() => ({}))) as {
      error?: { message?: string };
    };
    throw new Error(
      errorJson.error?.message ||
        'Google Drive could not make this image public. Check the file owner and your organisation sharing policy.',
    );
  }
}
