// Lightweight i18n: English strings are the keys. A missing translation falls back to
// the English text, so a gap never breaks a screen. The language is fixed for the life of
// the page (switching reloads), which keeps module-level labels consistent.
export type Lang = 'en' | 'te' | 'hi';
export const LANGS: { code: Lang; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'te', label: 'తెలుగు' },
  { code: 'hi', label: 'हिन्दी' },
];
const STORAGE_KEY = 'wt_lang';

let current: Lang = 'en';
let dict: Record<string, string> = {};

export function getLang(): Lang {
  return current;
}

export function detectLang(): Lang {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    if (v === 'te' || v === 'hi' || v === 'en') return v;
  } catch {
    /* storage unavailable */
  }
  return 'en';
}

export async function loadLocale(lang: Lang = detectLang()): Promise<void> {
  current = lang;
  try {
    document.documentElement.lang = lang;
  } catch {
    /* non-browser */
  }
  if (lang !== 'en') {
    // Inter has no Telugu/Devanagari glyphs; load a proper script font only when needed.
    try {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href =
        lang === 'te'
          ? 'https://fonts.googleapis.com/css2?family=Noto+Sans+Telugu:wght@400;500;600;700&display=swap'
          : 'https://fonts.googleapis.com/css2?family=Noto+Sans+Devanagari:wght@400;500;600;700&display=swap';
      document.head.appendChild(link);
    } catch {
      /* non-browser */
    }
  }
  if (lang === 'te') dict = (await import('./locales/te')).default;
  else if (lang === 'hi') dict = (await import('./locales/hi')).default;
  else dict = {};
}

export function setLang(lang: Lang): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, lang);
  } catch {
    /* ignore */
  }
  window.location.reload();
}

/** Translate a static English UI string. Unknown strings are returned unchanged. */
export function t(text: string): string {
  if (current === 'en') return text;
  return dict[text] ?? text;
}
