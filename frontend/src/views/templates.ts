// Email templates page. Everyone can read them; only the QA Admin and QA Manager can change them.
// Each save raises the version and keeps the previous text (document control).
import { api } from "../api";
import { currentUser } from "../session";
import type { EmailTemplate } from "../types";
import { esc, formatDate, toast } from "../ui";

const EDITORS = ["QA Admin", "QA Manager"];

export async function renderTemplates(app: HTMLElement): Promise<void> {
  const { templates, placeholders } = await api.templates();
  const canEdit = EDITORS.includes(currentUser()?.role ?? "");
  app.innerHTML = `
    <h1>Email templates</h1>
    <p class="muted">The app fills these templates for every record. Words in [square brackets] are replaced
      with the record's data. ${canEdit ? "You can change them: each save creates a new version."
        : "Only the QA Admin or the QA Manager can change them."}</p>
    <div class="tpl-layout">
      <div>${templates.map((t) => card(t, canEdit)).join("")}</div>
      <aside class="panel tpl-help"><h2>Placeholders</h2>
        <p class="muted small">${canEdit ? "Drag one into the subject or text, or click the text where you want it and then click the placeholder." : "These are replaced with the record's data."}</p>
        ${Object.entries(placeholders).map(([k, v]) =>
          `<button type="button" class="ph" draggable="true" data-ph="[${esc(k)}]" title="${esc(v)}">[${esc(k)}]</button>`).join("")}
      </aside>
    </div>`;

  // Placeholders: drag into a field (the browser drops the text where the mouse is),
  // or click to insert at the cursor of the field used last.
  let lastField: HTMLInputElement | HTMLTextAreaElement | null = null;
  app.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("form.tpl input, form.tpl textarea").forEach((f) =>
    f.addEventListener("focus", () => (lastField = f)),
  );
  app.querySelectorAll<HTMLButtonElement>(".ph").forEach((b) => {
    b.addEventListener("dragstart", (e) => e.dataTransfer?.setData("text/plain", b.dataset.ph!));
    b.addEventListener("click", () => {
      const f = lastField;
      if (!f || f.readOnly) { toast("Click in the subject or text first, where the placeholder should go."); return; }
      const at = f.selectionStart ?? f.value.length;
      f.setRangeText(b.dataset.ph!, at, f.selectionEnd ?? at, "end");
      f.focus();
    });
  });
  app.querySelectorAll<HTMLFormElement>("form.tpl").forEach((form) => {
    const key = form.dataset.key!;
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      const subject = (form.elements.namedItem("subject") as HTMLInputElement).value;
      const body = (form.elements.namedItem("body") as HTMLTextAreaElement).value;
      try {
        const t = await api.saveTemplate(key, { subject, body });
        toast(`Saved as version ${t.version}`);
        await renderTemplates(app);
      } catch (err) { toast((err as Error).message, "error"); }
    });
    form.querySelector(".reset")?.addEventListener("click", async () => {
      if (!confirm("Put back the original text? The current text is kept in the history.")) return;
      try { await api.resetTemplate(key); toast("Original text restored"); await renderTemplates(app); }
      catch (err) { toast((err as Error).message, "error"); }
    });
  });
}

function card(t: EmailTemplate, canEdit: boolean): string {
  const ro = canEdit ? "" : "readonly";
  return `<details class="panel tpl-card">
    <summary><strong>${esc(t.name)}</strong> <span class="muted small">v${t.version}
      ${t.updated_by ? `· changed by ${esc(t.updated_by)} on ${formatDate(t.updated_at)}` : "· original"}</span>
      <br><small class="muted">When: ${esc(t.when)} · To: ${esc(t.to)}</small></summary>
    <form class="tpl form" data-key="${esc(t.key)}">
      <label class="wide">Subject <input name="subject" value="${esc(t.subject)}" ${ro} required></label>
      <label class="wide">Text <textarea name="body" rows="14" ${ro} required>${esc(t.body)}</textarea></label>
      ${canEdit ? `<div class="btn-row wide"><button class="btn">Save new version</button>
        <button type="button" class="btn btn-light reset">Restore original</button></div>` : ""}
    </form>
    ${t.history.length ? `<details class="tpl-history"><summary>Earlier versions (${t.history.length})</summary>
      ${t.history.map((h) => `<div class="hist"><strong>v${h.version}</strong>
        ${h.updated_by ? `· ${esc(h.updated_by)} · ${formatDate(h.updated_at)}` : "· original"}
        <pre>${esc(h.subject)}\n\n${esc(h.body)}</pre></div>`).join("")}</details>` : ""}
  </details>`;
}
