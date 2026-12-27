import { NextResponse, type NextRequest } from "next/server";
import { loginPath } from "./lib/after-login";
import { SESSION_COOKIE, isValidSession } from "./lib/auth";

// First line of defense. Every page and API route re-checks the session itself.
export async function proxy(request: NextRequest) {
  const ok = await isValidSession(request.cookies.get(SESSION_COOKIE)?.value, process.env.DASHBOARD_PASSWORD?.trim() || null);
  if (ok) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.redirect(new URL(loginPath(request.nextUrl.pathname + request.nextUrl.search), request.url));
}

export const config = {
  // Everything except static assets, the login flow, the cron endpoints (CRON_SECRET) and the webhooks (each checks its sender's
  // signature, e.g. Zoom's).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logo.png|login|api/login|api/cron/|api/webhooks/).*)"],
};
