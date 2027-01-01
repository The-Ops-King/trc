// Tiffany's own Stripe, read only: the nightly check's list of what was really charged (recount.ts).
import "server-only";
import { fetchJson, qs } from "./http";
import type { StripeCharge } from "./recount-core";

/** Every charge made from `from` on. A page that fails fails the whole read: half a list would look like every sale is there. */
export async function listCharges(key: string, from: Date): Promise<StripeCharge[]> {
  const out: StripeCharge[] = [];
  const signal = AbortSignal.timeout(60_000);   // for all pages together: a Stripe that never answers must not take the night's other checks with it
  for (let after: string | undefined, page = 0; page < 50; page++) {
    const r = await fetchJson<{ data: StripeCharge[]; has_more: boolean }>(
      `https://api.stripe.com/v1/charges?${qs({ limit: 100, "created[gte]": Math.floor(+from / 1000), starting_after: after })}`,
      { signal, headers: { Authorization: `Bearer ${key}`, "Stripe-Version": "2024-06-20" } },   // newer versions leave out a charge's invoice
    );
    out.push(...r.data);
    if (!r.has_more) return out;
    after = r.data.at(-1)?.id;
    if (!after) break;
  }
  throw new Error("Stripe had more charges than could be read");
}
