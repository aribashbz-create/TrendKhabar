import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

const CHUNK_RELOAD_KEY = 'tk_chunk_reload_ts';
const CHUNK_RELOAD_COOLDOWN_MS = 15_000;

window.addEventListener('vite:preloadError', (event) => {
  try {
    const lastAttempt = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
    if (!lastAttempt || Date.now() - lastAttempt > CHUNK_RELOAD_COOLDOWN_MS) {
      event.preventDefault();
      window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
      window.location.reload();
    }
  } catch {
    event.preventDefault();
    window.location.reload();
  }
});

createRoot(document.getElementById('root')!).render(<App />);
