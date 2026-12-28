/**
 * Session mode helpers for HisabVoice.
 *
 * Anonymous demo sessions are issued, HMAC-signed, and validated exclusively by the
 * FastAPI backend via an HttpOnly, SameSite=Lax cookie (`hisab_session`).
 * The browser never generates or self-asserts session ownership identifiers.
 *
 * Local development only: `?mode=personal` sends an opt-in hint that the backend
 * honors strictly on loopback when `HISAB_ALLOW_PERSONAL_MODE=1` and `HISAB_ENV!=production`.
 */

export function isPersonalModeRequested(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const params = new URLSearchParams(window.location.search);
    return params.get("mode") === "personal";
  } catch {
    return false;
  }
}
