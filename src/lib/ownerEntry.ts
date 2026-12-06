/** Flags injected by the server only when SUPER_ADMIN_LOGIN_PATH is configured. The secret path itself is never sent to the client. */
declare global {
  interface Window {
    __MF_HIDE_OWNER__?: boolean;
    __MF_OWNER_ENTRY__?: boolean;
  }
}
export const isOwnerHidden = (): boolean => typeof window !== 'undefined' && window.__MF_HIDE_OWNER__ === true;
export const isOwnerEntry = (): boolean => typeof window !== 'undefined' && window.__MF_OWNER_ENTRY__ === true;
