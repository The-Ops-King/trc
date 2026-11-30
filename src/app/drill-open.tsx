"use client";
// The one piece of client JavaScript on the page: a card's number opens its popup (a native <dialog>, rendered by the server with
// the rows already in it). Closing needs no script: Esc, or the Close button (a form with method="dialog"). A click on the dimmed
// backdrop closes it too.
import type { ReactNode } from "react";

export function DrillOpen({ target, label, children }: { target: string; label: string; children: ReactNode }) {
  const open = () => {
    const d = document.getElementById(target);
    if (!(d instanceof HTMLDialogElement)) return;
    if (!d.dataset.backdrop) {
      d.dataset.backdrop = "1";
      d.addEventListener("click", (e) => { if (e.target === d) d.close(); });
    }
    d.showModal();
  };
  return (
    <button type="button" className="drill-open" onClick={open} aria-haspopup="dialog" aria-controls={target} title={label}>
      {children}
    </button>
  );
}
