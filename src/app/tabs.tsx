// The dashboard's tabs: the webinar funnel, the sales tracker (Tyler, 2026-11-20: "a separate tab") and the setter report (James, 2026-12-08).
export function Tabs({ active }: { active: "webinar" | "sales" | "setter" }) {
  return (
    <nav className="seg tabs" aria-label="Dashboard">
      <a href="/" className={active === "webinar" ? "active" : ""}>Webinar</a>
      <a href="/sales" className={active === "sales" ? "active" : ""}>Sales tracker</a>
      <a href="/setter" className={active === "setter" ? "active" : ""}>Setter</a>
    </nav>
  );
}
