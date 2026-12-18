// What each clickable card's popup lists (Tyler, 2026-11-30): the people behind welcome calls attended, high-ticket buyers from
// calls, high-ticket cash and the high-ticket purchase rate. Every list is made from the rows its card is counted from
// (lib/funnel.ts), so its total row is the card's number.
import type { ReactNode } from "react";
import { closerLabel, type Closer } from "@/lib/roster-core";
import { GROUP_LABEL, TYPE_LABEL, num, usd } from "@/lib/format";
import { attendedPeople, buyersFromCalls, cashByPerson, type FunnelRows, type PeriodFunnel } from "@/lib/funnel";
import { Drill } from "./ui";

export const DRILL = { attended: "drill-attended", fromCalls: "drill-from-calls", rate: "drill-rate", cash: "drill-cash" } as const;

const fmt = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-US", { timeZone: "America/Los_Angeles", ...o });
const day = (d: Date) => fmt({ weekday: "short", month: "short", day: "numeric" }).format(d);
const dayTime = (d: Date) => `${day(d)}, ${fmt({ hour: "numeric", minute: "2-digit" }).format(d).replace(":00", "")}`;
const offer = (g: string) => GROUP_LABEL[g] ?? g;

/** A host or closer, by GHL user id or by the Sales Call's closer key. A booking from before the round robin has no host. */
function closerName(v: string | null, roster: ReadonlyArray<Closer>): ReactNode {
  if (!v) return <span className="muted">none assigned</span>;
  return closerLabel(v, roster) ?? <span className="muted">{v}</span>;
}

type Ctx = { contactUrl: (id: string | null) => string | null; roster: ReadonlyArray<Closer> };

function Person({ name, email, contactId, ctx }: { name: string | null; email: string; contactId: string | null; ctx: Ctx }) {
  const href = ctx.contactUrl(contactId);
  const label = name ?? (email.startsWith("contact:") || email.startsWith("sales_call:") || email.startsWith("ghl_payment:") ? "No name or email in GHL" : email);
  return (
    <>
      {href ? <a href={href} target="_blank" rel="noopener noreferrer">{label}</a> : label}
      {name && !email.includes(":") && <div className="muted small">{email}</div>}
    </>
  );
}

function AttendedTable({ rows, ctx }: { rows: FunnelRows; ctx: Ctx }) {
  const people = attendedPeople(rows.calls);
  const bought = people.filter((p) => p.bought).length;
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Person</th><th>Showed to</th><th>With</th><th>Bought high ticket after</th></tr></thead>
        <tbody>
          {people.length === 0 && <tr><td colSpan={4} className="muted">Nobody showed to a welcome call in these dates.</td></tr>}
          {people.map((p) => {
            const first = p.calls[0]!;
            return (
              <tr key={p.email_key}>
                <td><Person name={p.name} email={p.email_key} contactId={p.contact_id} ctx={ctx} /></td>
                <td>{dayTime(first.start_at)}{p.calls.length > 1 && <span className="muted small"> + {p.calls.length - 1} more</span>}</td>
                <td>{closerName(first.host_user_id, ctx.roster)}</td>
                <td>{p.bought ? <>{offer(p.bought.group)} · {usd(p.bought.cash)} <span className="muted small">· {day(p.bought.at)}</span></> : <span className="muted">not yet</span>}</td>
              </tr>
            );
          })}
        </tbody>
        <tfoot><tr><td>{num(people.length)} {people.length === 1 ? "person" : "people"}</td><td /><td /><td>{num(bought)} bought</td></tr></tfoot>
      </table>
    </div>
  );
}

function FromCallsTable({ rows, ctx }: { rows: FunnelRows; ctx: Ctx }) {
  const buyers = buyersFromCalls(rows.purchases);
  // Who closed each purchase (Tyler, 2026-11-30: "see who they were and who closed them"): its first payment's closer, which is the
  // Shop Pay Sales Call's closer, else the host of the last call they showed to. Not the same as "With": Jody's welcome call was
  // Nick's and Tiffany closed her.
  const closerOf = (email: string, group: string) => rows.payments
    .filter((p) => p.email_key === email && p.product_group === group)
    .sort((a, b) => +a.paid_at - +b.paid_at)[0]?.closer ?? null;
  const cash = buyers.reduce((a, b) => a + b.cash, 0);
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Buyer</th><th>Showed to</th><th>With</th><th>Closed by</th><th>Offer</th><th>First paid</th><th>Cash so far</th><th>How they paid</th></tr></thead>
        <tbody>
          {buyers.length === 0 && <tr><td colSpan={8} className="muted">No high-ticket buyer in these dates showed to a welcome call before paying.</td></tr>}
          {buyers.map((b) => (
            <tr key={b.email_key}>
              <td><Person name={b.name} email={b.email_key} contactId={b.contact_id} ctx={ctx} /></td>
              <td>{dayTime(b.call_at)}</td>
              <td>{closerName(b.call_host_user_id, ctx.roster)}</td>
              <td>{b.purchases.map((p) => <div key={p.product_group}>{closerName(closerOf(b.email_key, p.product_group), ctx.roster)}</div>)}</td>
              <td>{b.purchases.map((p) => <div key={p.product_group}>{offer(p.product_group)}</div>)}</td>
              <td>{b.purchases.map((p) => <div key={p.product_group}>{day(p.first_paid_at)}</div>)}</td>
              <td>{b.purchases.map((p) => <div key={p.product_group}>{usd(p.cash_usd)}</div>)}</td>
              <td>{b.purchases.map((p) => <div key={p.product_group}>{TYPE_LABEL[p.payment_type] ?? p.payment_type} · {p.shop_pay ? "Shop Pay" : p.stripe ? "Stripe" : "Whop"}</div>)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>{num(buyers.length)} {buyers.length === 1 ? "buyer" : "buyers"}</td><td /><td /><td /><td /><td /><td>{usd(cash)}</td><td /></tr></tfoot>
      </table>
    </div>
  );
}

function CashTable({ rows, ctx, total }: { rows: FunnelRows; ctx: Ctx; total: number }) {
  const pays = rows.payments.slice().sort((a, b) => +b.paid_at - +a.paid_at);
  return (
    <div className="table-wrap">
      <table>
        <thead><tr><th>Buyer</th><th>Paid</th><th>Offer</th><th>Amount</th><th>How they paid</th><th>Closer</th></tr></thead>
        <tbody>
          {pays.length === 0 && <tr><td colSpan={6} className="muted">No high-ticket payments in these dates.</td></tr>}
          {pays.map((p) => (
            <tr key={p.id}>
              <td><Person name={p.name} email={p.email_key} contactId={p.contact_id} ctx={ctx} /></td>
              <td>{day(p.paid_at)}</td>
              <td>{offer(p.product_group)}</td>
              <td>{usd(p.net_usd, p.net_usd % 1 ? 2 : 0)}</td>
              <td>{p.payment_type ? TYPE_LABEL[p.payment_type] ?? p.payment_type : "—"} · {p.source === "shop_pay" ? "Shop Pay" : p.source === "stripe" ? "Stripe" : "Whop"}</td>
              <td>{p.closer || p.call_at ? closerName(p.closer, ctx.roster) : <span className="muted">no call before paying</span>}</td>
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td>{num(pays.length)} payment{pays.length === 1 ? "" : "s"}</td><td /><td /><td>{usd(total)}</td><td /><td /></tr></tfoot>
      </table>
    </div>
  );
}

/** The names behind a cash card, printed under its number: each buyer and their cash in the period, adding up to the card. */
export function CashNames({ rows, contactUrl }: { rows: FunnelRows; contactUrl: (id: string | null) => string | null }) {
  const people = cashByPerson(rows.payments);
  if (people.length === 0) return null;
  return (
    <ul className="cash-names">
      {people.map((p) => {
        const href = contactUrl(p.contact_id);
        const label = p.name ?? (p.email_key.includes(":") ? "No name in GHL" : p.email_key);
        return (
          <li key={p.email_key}>
            <span>{href ? <a href={href} target="_blank" rel="noopener noreferrer">{label}</a> : label}</span>
            <span>{usd(p.cash, p.cash % 1 ? 2 : 0)}</span>
          </li>
        );
      })}
    </ul>
  );
}

/** The four popups, once each on the page; every card that shows one of these numbers opens the same one. */
export function FunnelDrills({ rows, funnel, periodLabel, hostName, contactUrl, roster }: {
  rows: FunnelRows; funnel: PeriodFunnel; periodLabel: string; hostName: string | null; contactUrl: (id: string | null) => string | null;
  roster: ReadonlyArray<Closer>;
}) {
  const aCall = hostName ? `one of ${hostName}'s welcome calls` : "a welcome call";
  const ctx: Ctx = { contactUrl, roster };
  const others = funnel.ht_buyers - funnel.ht_after_onb_attended;
  const rate = funnel.onb_attended ? `${((funnel.ht_after_onb_attended / funnel.onb_attended) * 100).toFixed(1)}%` : "—";
  return (
    <>
      <Drill id={DRILL.attended} title="Welcome calls attended"
        summary={<>{num(funnel.onb_attended)} people who showed to {aCall} in {periodLabel}, each once, by the day of the call. &quot;Bought high ticket after&quot; is their first Ignite or Mastermind purchase after the call, whenever it was paid.</>}>
        <AttendedTable rows={rows} ctx={ctx} />
      </Drill>

      <Drill id={DRILL.fromCalls} title="High-ticket buyers from calls"
        summary={<>{num(funnel.ht_after_onb_attended)} of the {num(funnel.ht_buyers)} high-ticket buyers whose first payment is in {periodLabel} showed to {aCall} before paying. The call is the last one they showed to before paying, and can be before these dates. Closed by is the Shop Pay Sales Call&apos;s closer, otherwise whoever hosted that call.</>}>
        <FromCallsTable rows={rows} ctx={ctx} />
        {others > 0 && <p className="note">The other {num(others)} high-ticket buyer{others === 1 ? "" : "s"} in these dates didn&apos;t show to {hostName ? `one of ${hostName}'s` : "a"} welcome call before paying. Everyone is in the High-ticket buyers table further down the page.</p>}
      </Drill>

      <Drill id={DRILL.rate} title="High ticket purchase rate"
        summary={<>{rate} = {num(funnel.ht_after_onb_attended)} high-ticket buyers from calls ÷ {num(funnel.onb_attended)} people who showed to {aCall}, {periodLabel}.</>}>
        <h3>Bought after a call · {num(funnel.ht_after_onb_attended)}</h3>
        <FromCallsTable rows={rows} ctx={ctx} />
        <h3>Showed to a call · {num(funnel.onb_attended)}</h3>
        <AttendedTable rows={rows} ctx={ctx} />
        <p className="note">Buyers are counted by the day they first paid, calls by the day of the call. So a buyer whose call was before these dates is in the first list and not the second, and someone who showed in these dates and buys later is in the second only.</p>
      </Drill>

      <Drill id={DRILL.cash} title="High-ticket cash collected"
        summary={<>{usd(funnel.ht_cash)} in Ignite and Mastermind payments in {periodLabel}, net of refunds, by payment date: Whop, plus Shop Pay sales from the Sales Calls. Everyone&apos;s: the Calls toggle doesn&apos;t change this number. Closer is the Shop Pay Sales Call&apos;s, otherwise whoever hosted the last welcome call the buyer showed to before paying.</>}>
        <CashTable rows={rows} ctx={ctx} total={funnel.ht_cash} />
      </Drill>
    </>
  );
}
