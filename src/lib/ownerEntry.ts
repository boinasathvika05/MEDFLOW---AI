/** Flags injected by the server as meta tags only when SUPER_ADMIN_LOGIN_PATH is configured. The secret path itself is never sent to the client. */
declare global {
  interface Window {
    __MF_HIDE_OWNER__?: boolean;
    __MF_OWNER_ENTRY__?: boolean;
  }
}

function readMetaFlag(name: string): boolean {
  if (typeof document === 'undefined') return false;
  const el = document.querySelector(`meta[name="${name}"]`);
  return el?.getAttribute('content') === '1';
}

export const isOwnerHidden = (): boolean =>
  readMetaFlag('mf-hide-owner') || (typeof window !== 'undefined' && window.__MF_HIDE_OWNER__ === true);
export const isOwnerEntry = (): boolean =>
  readMetaFlag('mf-owner-entry') || (typeof window !== 'undefined' && window.__MF_OWNER_ENTRY__ === true);

/* ---- "Type to unlock" (owner secret phrase) ---- */
let ownerUnlockedClient = false;
export const isOwnerUnlockedClient = (): boolean => ownerUnlockedClient;
export const markOwnerUnlockedClient = (): void => {
  ownerUnlockedClient = true;
};
