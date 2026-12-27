/**
 * Where signing in goes: back to /v2 when that's the page someone asked for, else the current dashboard, as always. Only /v2 on this
 * site is ever accepted, so a link can't send anyone elsewhere after they sign in.
 */
export function afterLogin(next: unknown): string {
  return typeof next === "string" && /^\/v2(\?[^\\\s]*)?$/.test(next) ? next : "/";
}

/** The login page's address, keeping the /v2 page someone asked for. */
export function loginPath(next: unknown, error?: "1" | "config"): string {
  const to = afterLogin(next), q = new URLSearchParams();
  if (error) q.set("error", error);
  if (to !== "/") q.set("next", to);
  return q.size ? `/login?${q}` : "/login";
}
