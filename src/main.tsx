import {createRoot} from 'react-dom/client';
import { loadLocale } from './i18n';
import './index.css';
import './glass-theme.css';
import { getFirebaseApp } from './lib/firebaseClient';

// Initialize Firebase Web App (and guarded Analytics) at startup using medflow-ai-d2e10 env config
getFirebaseApp();

// Click ripple on gradient buttons (cosmetic only; never blocks the click)
document.addEventListener('pointerdown', (ev) => {
  const el = (ev.target as HTMLElement | null)?.closest?.('.mf-btn-primary, .mf-btn-fill') as HTMLElement | null;
  if (!el || (el as HTMLButtonElement).disabled) return;
  const r = el.getBoundingClientRect();
  const size = Math.max(r.width, r.height);
  const dot = document.createElement('span');
  dot.className = 'mf-ripple';
  dot.style.cssText = `width:${size}px;height:${size}px;left:${ev.clientX - r.left - size / 2}px;top:${ev.clientY - r.top - size / 2}px`;
  el.appendChild(dot);
  window.setTimeout(() => dot.remove(), 650);
});

// Load the chosen language first: module-level labels call t() when App's modules evaluate.
void loadLocale().then(async () => {
  const { default: App } = await import('./App.tsx');
  createRoot(document.getElementById('root')!).render(<App />);
});
