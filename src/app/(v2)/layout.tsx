import type { Metadata, Viewport } from "next";
import "@fontsource-variable/fraunces";
import "../../../themes/trc.css";
import "../../v2/v2.css";

export const metadata: Metadata = { title: "TRC dashboard v2", robots: { index: false, follow: false } };
export const viewport: Viewport = { width: "device-width", initialScale: 1 };

// The mode picked last time is set before anything is drawn, so a dark page doesn't flash light. The theme file opens light.
const mode = `try{document.documentElement.dataset.theme=localStorage.getItem("trc-v2-mode")==="dark"?"dark":"light"}catch(e){}`;

/** /v2's own root layout: its styles and the current pages' never load together. */
export default function V2Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: mode }} /></head>
      <body>{children}</body>
    </html>
  );
}
