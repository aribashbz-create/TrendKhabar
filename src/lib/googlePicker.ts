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
  load: (api: string, opts: { callback: () => void; onerror?: () => void }) => void;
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
      setCallback: (cb: (data: GooglePickerResponse) => void) => unknown;
      build: () => { setVisible: (visible: boolean) => void };
    };
  };
}

function loadPickerLibrary(): Promise<void> {
  return new Promise((resolve, reject) => {
    const win = window as unknown as {
      gapi?: GapiGlobal;
      google?: GooglePickerGlobal;
    };

    if (win.google?.picker?.PickerBuilder) {
      resolve();
      return;
    }

    const waitForGapi = (attempt = 0) => {
      if (win.gapi?.load) {
        win.gapi.load('picker', {
          callback: () => resolve(),
          onerror: () => reject(new Error('Failed to load Google Picker API.')),
        });
        return;
      }
      if (attempt >= 30) {
        reject(new Error('Google Picker script did not initialize. Please reload and try again.'));
        return;
      }
      setTimeout(() => waitForGapi(attempt + 1), 150);
    };

    waitForGapi();
  });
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

  const pickerOrigin =
    (window.location as unknown as { ancestorOrigins?: DOMStringList })
      .ancestorOrigins?.[0] ?? window.location.origin;

  return new Promise((resolve) => {
    const view = new pickerApi.DocsView(pickerApi.ViewId.DOCS_IMAGES);
    view.setIncludeFolders(true);
    view.setMimeTypes('image/png,image/jpeg,image/webp,image/gif');

    const builder = new pickerApi.PickerBuilder();
    builder.addView(view);
    builder.setOAuthToken(accessToken);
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

export async function makeDriveFilePublicReader(
  accessToken: string,
  fileId: string,
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}/permissions`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        role: 'reader',
        type: 'anyone',
      }),
    },
  );
  if (res.status === 401) {
    throw new Error('UNAUTHORIZED_DRIVE');
  }
  if (!res.ok) {
    const errJson = await res.json().catch(() => ({}));
    throw new Error(
      errJson?.error?.message || 'Unable to grant public viewer access for Drive image.',
    );
  }
}
