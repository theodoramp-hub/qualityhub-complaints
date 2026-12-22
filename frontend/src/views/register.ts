// The corrective action register: one row per action, like the Excel register.
import { api } from "../api";
import { esc, formatDate, pdfLink } from "../ui";

const COLS: [string, string][] = [
  ["id", "Ref. no."], ["created", "Recorded"], ["type", "Type"], ["product", "Product / system"], ["batch", "Batch"],
  ["supplier", "Supplier"], ["customer", "Customer"], ["sector", "Sector"], ["cause", "Cause"],
  ["human_error", "Human error"], ["description", "Description"], ["action_no", "#"], ["action", "Action"],
  ["responsible", "Responsible"], ["due", "Due"], ["done", "Done"], ["completed_on", "Completed"],
  ["status", "Status"], ["effectiveness_status", "Effectiveness"], ["approved_by", "Approval"], ["closed_on", "Closed"],
];
const DATES = new Set(["created", "due", "completed_on", "closed_on"]);

export async function renderRegister(app: HTMLElement): Promise<void> {
  const reg = await api.register();
  const d = reg.document;
  app.innerHTML = `
    <div class="title-row">
      <div><h1>${esc(d.title || "Corrective action register")}</h1>
        <p class="muted">Doc. no. ${esc(d.number)} · Version ${esc(d.version)} · Issue date ${formatDate(d.issue_date)} ·
          one row per action, filled automatically from the records</p></div>
      <a class="btn" href="/api/register.xlsx">Download Excel</a> ${pdfLink("A05", "Master register (PDF)")}
    </div>
    <div class="scroll register-scroll"><table class="table small register">
      <thead><tr>${COLS.map(([, t]) => `<th>${t}</th>`).join("")}</tr></thead>
      <tbody>${reg.rows
        .map(
          (r) => `<tr class="${r.overdue ? "row-overdue" : ""}">${COLS.map(([k]) =>
            k === "id"
              ? `<td><a href="#/complaint/${esc(r.id)}">${esc(r.id)}</a></td>`
              : `<td>${DATES.has(k) ? formatDate(String(r[k] ?? "")) : esc(r[k])}</td>`,
          ).join("")}</tr>`,
        )
        .join("")}</tbody>
    </table></div>`;
}
