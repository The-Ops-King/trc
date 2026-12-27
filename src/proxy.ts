import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, isValidSession } from "./lib/auth";

// First line of defense. Every page and API route re-checks the session itself.
export async function proxy(request: NextRequest) {
  // TEMPORARY (removed with api/preview-rows): rows with no one's name in them, on previews only, behind Vercel's own login
  if (process.env.VERCEL_ENV === "preview" && request.nextUrl.pathname === "/api/preview-rows") return NextResponse.next();
  const ok = await isValidSession(request.cookies.get(SESSION_COOKIE)?.value, process.env.DASHBOARD_PASSWORD?.trim() || null);
  if (ok) return NextResponse.next();
  if (request.nextUrl.pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  return NextResponse.redirect(new URL("/login", request.url));
}

export const config = {
  // Everything except static assets, the login flow, the cron endpoints (CRON_SECRET) and the webhooks (each checks its sender's
  // signature, e.g. Zoom's).
  matcher: ["/((?!_next/static|_next/image|favicon.ico|logo.png|login|api/login|api/cron/|api/webhooks/).*)"],
};
