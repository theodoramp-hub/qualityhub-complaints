// Small helpers used by every page.

/** Make text safe to put inside HTML (stops HTML/script injection). */
export function esc(value: unknown): string {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function options(values: string[], selected = "", labels?: string[]): string {
  return values
    .map((v, i) => `<option value="${esc(v)}" ${v === selected ? "selected" : ""}>${esc(labels?.[i] ?? v)}</option>`)
    .join("");
}

export function badge(text: string): string {
  const cls = text.toLowerCase().replaceAll(" ", "-");
  return `<span class="badge badge-${cls}">${esc(text)}</span>`;
}

export function formatDate(iso: string | null): string {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

let toastTimer: number | undefined;
export function toast(message: string, kind: "ok" | "error" = "ok"): void {
  const el = document.querySelector<HTMLDivElement>("#toast")!;
  el.textContent = message;
  el.className = `toast toast-${kind}`;
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.add("hidden"), 4000);
}

/** Read all named inputs of a form into a plain object. */
export function formData(form: HTMLFormElement): Record<string, string> {
  return Object.fromEntries(
    [...new FormData(form).entries()].map(([k, v]) => [k, String(v).trim()]),
  );
}

/** Link that opens a controlled document's PDF in a new tab (current version unless one is given). */
export function pdfLink(number: string, label: string, version = "", cls = "btn btn-light"): string {
  const q = version ? `?version=${encodeURIComponent(version)}` : "";
  return `<a class="${cls}" href="/api/documents/${encodeURIComponent(number)}/pdf${q}" target="_blank" rel="noopener">📄 ${esc(label)}</a>`;
}
