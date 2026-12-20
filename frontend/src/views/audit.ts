// Audit trail: who did what, and when, in every record (who approved what, who changed what).
import { api } from "../api";
import type { AuditRow } from "../types";
import { esc, options } from "../ui";

const KINDS: Record<string, (r: AuditRow) => boolean> = {
  "All events": () => true,
  "Approvals and rejections": (r) => ["Approved", "Rejected", "Approvers changed", "Record closed"].includes(r.event),
  "Actions": (r) => r.event.startsWith("Action"),
  "Record created or edited": (r) => r.event.startsWith("Record"),
  "Emails and attachments": (r) => r.event.startsWith("Email") || r.event.startsWith("Attachment"),
};

export function auditTime(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" });
}

export async function renderAudit(app: HTMLElement): Promise<void> {
  const rows = await api.audit();
  const people = [...new Set(rows.map((r) => r.by))].sort();
  app.innerHTML = `
    <h1>Audit trail</h1>
    <p class="muted">Every signature, rejection and change in every record: who, what and when. Lines are added automatically and can never be edited or deleted.</p>
    <div class="filters panel">
      <select id="au-kind">${options(Object.keys(KINDS), "Approvals and rejections")}</select>
      <select id="au-person"><option value="">Everyone</option>${options(people)}</select>
      <input id="au-q" placeholder="Record no. or text…" />
      <button class="btn btn-light btn-small" id="au-csv">Download CSV</button>
    </div>
    <div class="scroll register-scroll"><table class="table small register"><thead><tr>
      <th>Date and time</th><th>Record</th><th>Who</th><th>Role</th><th>What</th><th>Details</th></tr></thead>
      <tbody id="au-body"></tbody></table></div>`;
  const kind = app.querySelector<HTMLSelectElement>("#au-kind")!;
  const person = app.querySelector<HTMLSelectElement>("#au-person")!;
  const q = app.querySelector<HTMLInputElement>("#au-q")!;
  const shown = () => {
    const text = q.value.trim().toLowerCase();
    return rows.filter((r) => KINDS[kind.value](r) && (!person.value || r.by === person.value) &&
      (!text || `${r.record} ${r.event} ${r.detail}`.toLowerCase().includes(text)));
  };
  const draw = () => {
    const list = shown();
    app.querySelector("#au-body")!.innerHTML = list.length
      ? list.map((r) => `<tr><td>${auditTime(r.at)}</td><td><a href="#/complaint/${esc(r.record)}">${esc(r.record)}</a></td>
          <td>${esc(r.by)}</td><td>${esc(r.role)}</td><td>${esc(r.event)}</td><td>${esc(r.detail)}</td></tr>`).join("")
      : '<tr><td colspan="6" class="empty">Nothing found.</td></tr>';
  };
  [kind, person].forEach((el) => el.addEventListener("change", draw));
  q.addEventListener("input", draw);
  app.querySelector("#au-csv")!.addEventListener("click", () => {
    const cell = (v: string) => `"${String(v).replace(/"/g, '""')}"`;
    const csv = ["Date and time,Record,Who,Role,What,Details",
      ...shown().map((r) => [auditTime(r.at), r.record, r.by, r.role, r.event, r.detail].map(cell).join(","))].join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
    link.download = "audit-trail.csv";
    link.click();
  });
  draw();
}
