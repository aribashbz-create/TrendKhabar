import { createRoot, hydrateRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { stripChunkReloadParam, tryReloadForChunkError } from './lib/chunkRecovery.ts';
import { readClientSsrPayload } from './lib/ssrContext.tsx';

stripChunkReloadParam();

window.addEventListener('vite:preloadError', (event) => {
  if (tryReloadForChunkError()) {
    event.preventDefault();
  }
});

const rootEl = document.getElementById('root')!;
const ssrData = readClientSsrPayload();
const isAdminPath =
  window.location.pathname === '/admin' || window.location.pathname.startsWith('/admin/');

if (!isAdminPath && ssrData && rootEl.firstElementChild !== null) {
  hydrateRoot(rootEl, <App initialSsrData={ssrData} />);
} else {
  createRoot(rootEl).render(<App initialSsrData={ssrData} />);
}
