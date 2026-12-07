import { useEffect } from 'react';
import { knockOwnerEntryApi } from '../services/apiClient';
import { markOwnerUnlockedClient } from './ownerEntry';

const MIN_LEN = 12;
const MAX_LEN = 128;
const IDLE_MS = 8000;

/**
 * Invisible owner entrance. While the public page is showing and no input is focused, keystrokes are collected in
 * memory only; pressing Enter sends the collected text to the server, which silently decides if it is the owner's
 * secret phrase. Nothing is rendered, stored, logged or put in the URL, and short or non-matching input is ignored.
 */
export function useOwnerKnock(onUnlocked: () => void, enabled = true): void {
  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;
    let buffer = '';
    let timer: number | undefined;
    let busy = false;

    const reset = () => {
      buffer = '';
      if (timer) window.clearTimeout(timer);
      timer = undefined;
    };

    const onKey = async (e: KeyboardEvent) => {
      const el = document.activeElement as HTMLElement | null;
      const tag = el?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el?.isContentEditable) return;
      if (e.ctrlKey || e.metaKey || e.altKey) return;

      if (e.key === 'Enter') {
        const candidate = buffer;
        reset();
        if (busy || candidate.length < MIN_LEN) return;
        busy = true;
        try {
          if (await knockOwnerEntryApi(candidate)) {
            markOwnerUnlockedClient();
            onUnlocked();
          }
        } finally {
          busy = false;
        }
        return;
      }
      if (e.key.length === 1 && buffer.length < MAX_LEN) {
        buffer += e.key;
        if (timer) window.clearTimeout(timer);
        timer = window.setTimeout(reset, IDLE_MS);
      } else if (e.key === 'Backspace') {
        buffer = buffer.slice(0, -1);
      } else if (e.key === 'Escape') {
        reset();
      }
    };

    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      reset();
    };
  }, [onUnlocked, enabled]);
}
