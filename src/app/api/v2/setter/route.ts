// James's weekly setter report for /v2's Sales view. Read-only, and the same rules as the Setter tab (setter-core.ts).
import { NextResponse, type NextRequest } from "next/server";
import { db, ready, serial } from "@/lib/db";
import { hasSession } from "@/lib/guard";
import { loadSetter } from "@/lib/setter-data";
import { CONTACT_LINK } from "@/lib/v2/link";
import { setterWeek } from "@/lib/v2/setter";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
const headers = { "Cache-Control": "no-store" };

export async function GET(request: NextRequest) {
  if (!(await hasSession())) return NextResponse.json({ error: "Not signed in" }, { status: 401, headers });
  try {
    await ready();
    const now = new Date(), data = await serial(() => loadSetter(db(), now)), from = new Date(process.env.SETTER_SCRIPTS_FROM?.trim() || NaN);
    return NextResponse.json(setterWeek(data, request.nextUrl.searchParams.get("week"), now, Number.isNaN(+from) ? null : from, CONTACT_LINK), { headers });
  } catch (err) {
    console.error(`[v2 setter] ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ error: "The cause is in the Vercel logs under [v2 setter]." }, { status: 500, headers });
  }
}
