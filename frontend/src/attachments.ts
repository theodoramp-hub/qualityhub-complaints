// Attachments of a record: evidence files and archived emails, numbered "Attachment 1, 2, …".
import { api } from "./api";
import type { Attachment } from "./types";
import { esc, formatDate, toast } from "./ui";

export const attUrl = (id: string, no: number) => `/api/complaints/${encodeURIComponent(id)}/attachments/${no}`;
const ICONS: Record<string, string> = {
  "Email received": "📨", "Email sent": "📤", Photo: "🖼️", Document: "📄", "Voice note": "🎙️", Video: "🎬", Other: "📎",
};
const size = (n: number) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Links like "Att. 2" that open the file. */
export function evidenceLinks(id: string, nos: number[]): string {
  return nos.map((n) => `<a href="${attUrl(id, n)}" target="_blank" rel="noopener" class="att-chip">Att. ${n}</a>`).join(" ");
}

/** Files from a drop. Outlook does not give the browser a file when a message is dragged straight
 *  from its list, so we say what to do instead of failing silently. */
export function droppedFiles(e: DragEvent): File[] {
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (!files.length) {
    const types = Array.from(e.dataTransfer?.types ?? []).join(", ");
    toast(`No file arrived${types ? ` (the browser received: ${types})` : ""}. From Outlook: drag the email to the Desktop first, then drag that file here.`, "error");
  }
  return files;
}

/** Make an element accept dropped files (several at once). */
export function makeDropZone(zone: HTMLElement, onFiles: (files: File[]) => void): void {
  zone.addEventListener("dragover", (e) => { e.preventDefault(); zone.classList.add("over"); });
  zone.addEventListener("dragleave", () => zone.classList.remove("over"));
  zone.addEventListener("drop", (e) => {
    e.preventDefault();
    zone.classList.remove("over");
    const files = droppedFiles(e);
    if (files.length) onFiles(files);
  });
}

function row(id: string, a: Attachment): string {
  const isEmail = a.kind.startsWith("Email") && /\.(msg|eml)$/i.test(a.filename);
  const thumb = a.content_type.startsWith("image/")
    ? `<a href="${attUrl(id, a.no)}" target="_blank" rel="noopener"><img class="att-thumb" src="${attUrl(id, a.no)}" alt=""></a>` : "";
  return `<tr class="${a.parent ? "att-child" : ""}">
    <td><strong>${a.no}</strong></td>
    <td>${ICONS[a.kind] ?? "📎"} ${esc(a.kind)}</td>
    <td>${thumb}<a href="${attUrl(id, a.no)}" target="_blank" rel="noopener">${esc(a.filename)}</a>
      <small class="muted">${size(a.size)}</small>
      ${isEmail ? `<br><button type="button" class="btn btn-small btn-light show-mail" data-no="${a.no}">Show email</button>
        <pre class="mail-text hidden" id="mail-${a.no}"></pre>` : ""}</td>
    <td>${a.parent ? `From attachment ${a.parent}` : esc(a.description)}</td>
    <td><small>${esc(a.uploaded_by)}<br>${formatDate(a.uploaded_at)}</small></td>
  </tr>`;
}

/** The Attachments panel on a record. `canAdd`: QA or a person with an action here. */
export async function renderAttachments(box: HTMLElement, id: string, canAdd: boolean, onChange?: () => void): Promise<Attachment[]> {
  const { kinds, items } = await api.attachments(id);
  box.innerHTML = `
    ${canAdd ? `<div class="att-add">
      <label class="dropzone att-drop">Drop files here: emails (.msg / .eml), photos, PDFs, voice notes… several at once, or click to choose
        <input type="file" multiple hidden class="att-input"></label>
      <label>Kind <select class="att-kind"><option value="">Detect automatically</option>${kinds.map((k) => `<option>${esc(k)}</option>`).join("")}</select></label>
      <label>Note <input class="att-desc" placeholder="optional, e.g. photo of damaged bag"></label>
    </div>` : ""}
    ${items.length ? `<table class="table small att-table"><thead><tr><th>No.</th><th>Kind</th><th>File</th><th>Note</th><th>Added</th></tr></thead>
      <tbody>${items.map((a) => row(id, a)).join("")}</tbody></table>`
      : '<p class="muted">No attachments yet.</p>'}
    <p class="muted small">Archived on the company computer (not on GitHub). Emails keep their own attachments as separate numbered files.
      Refer to them as "Attachment N" in actions and in the Ε04 report.</p>`;

  const upload = async (files: File[]) => {
    const kind = box.querySelector<HTMLSelectElement>(".att-kind")?.value ?? "";
    const desc = box.querySelector<HTMLInputElement>(".att-desc")?.value ?? "";
    try {
      const added = await api.uploadAttachments(id, files, kind, desc);
      toast(`${added.length} attachment(s) added: ${added.map((a) => `Att. ${a.no}`).join(", ")}`);
      await renderAttachments(box, id, canAdd, onChange);
      onChange?.();
    } catch (err) { toast((err as Error).message, "error"); }
  };
  const zone = box.querySelector<HTMLElement>(".att-drop");
  if (zone) makeDropZone(zone, upload);
  box.querySelector<HTMLInputElement>(".att-input")?.addEventListener("change", (e) => {
    const files = Array.from((e.target as HTMLInputElement).files ?? []);
    if (files.length) void upload(files);
  });
  box.querySelectorAll<HTMLButtonElement>(".show-mail").forEach((b) =>
    b.addEventListener("click", async () => {
      const pre = box.querySelector<HTMLElement>(`#mail-${b.dataset.no}`)!;
      if (pre.classList.toggle("hidden")) return;
      try {
        const m = await api.attachmentText(id, Number(b.dataset.no));
        pre.textContent = `From: ${m.sender}\nTo: ${m.to}\nDate: ${m.date}\nSubject: ${m.subject}\n\n${m.body}`;
      } catch (err) { pre.textContent = (err as Error).message; }
    }),
  );
  return items;
}
