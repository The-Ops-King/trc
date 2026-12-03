// The dashboard's tabs: the webinar funnel, the sales tracker (Tyler, 2026-11-20: "a separate tab") and the prospects' own words
// from closer calls (2026-12-03).
export function Tabs({ active }: { active: "webinar" | "sales" | "words" }) {
  return (
    <nav className="seg tabs" aria-label="Dashboard">
      <a href="/" className={active === "webinar" ? "active" : ""}>Webinar</a>
      <a href="/sales" className={active === "sales" ? "active" : ""}>Sales tracker</a>
      <a href="/words" className={active === "words" ? "active" : ""}>Their words</a>
    </nav>
  );
}
