// A very small DOM helper. Text always goes in with textContent, never as HTML.
export interface Bar {
  root: HTMLElement;
  say(message: string): void;
  busy(on: boolean): void;
}

export const BAR_ID = "zorynto-kiten-bar";

export function mountBar(doc: Document, host: HTMLElement | null, buttons: { label: string; onClick: () => void }[]): Bar | null {
  if (!host) return null;
  doc.getElementById(BAR_ID)?.remove();
  const root = doc.createElement("div");
  root.id = BAR_ID;
  root.className = "zk-bar";
  const els: HTMLButtonElement[] = [];
  for (const b of buttons) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "zk-btn";
    btn.textContent = b.label;
    btn.addEventListener("click", b.onClick);
    root.appendChild(btn);
    els.push(btn);
  }
  const status = doc.createElement("span");
  status.className = "zk-status";
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");
  root.appendChild(status);
  host.appendChild(root);
  return {
    root,
    say: (m) => { status.textContent = m; },
    busy: (on) => { els.forEach((e) => { e.disabled = on; }); },
  };
}
