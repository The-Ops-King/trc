import { NextResponse } from "next/server";
import { afterLogin, loginPath } from "@/lib/after-login";
import { SESSION_COOKIE, SESSION_MAX_AGE, safeEqual, sessionToken } from "@/lib/auth";
import { env } from "@/lib/env";
import { sleep } from "@/lib/http";

export async function POST(request: Request) {
  const password = env.dashboardPassword();
  const form = await request.formData();
  const attempt = String(form.get("password") ?? "");
  const next = form.get("next");
  const url = new URL(request.url);

  if (!password || !safeEqual(attempt, password)) {
    await sleep(750); // slows down guessing
    return NextResponse.redirect(new URL(loginPath(next, password ? "1" : "config"), url), 303);
  }
  const res = NextResponse.redirect(new URL(afterLogin(next), url), 303);
  res.cookies.set(SESSION_COOKIE, await sessionToken(password), {
    httpOnly: true,
    secure: url.protocol === "https:",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_MAX_AGE,
  });
  return res;
}
