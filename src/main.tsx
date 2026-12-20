import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { stripChunkReloadParam, tryReloadForChunkError } from './lib/chunkRecovery.ts';

stripChunkReloadParam();

window.addEventListener('vite:preloadError', (event) => {
  if (tryReloadForChunkError()) {
    event.preventDefault();
  }
});

createRoot(document.getElementById('root')!).render(<App />);
