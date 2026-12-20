// The record printed in the layout of form E04 (corrective action report). Ctrl+P makes a PDF.
import { api } from "../api";
import type { Approval, Complaint } from "../types";
import { esc, formatDate } from "../ui";

const yesNo = (v: boolean | null) => (v === true ? "Yes" : v === false ? "No" : "–");
const row = (label: string, value: string) => `<tr><th>${label}</th><td>${value || "–"}</td></tr>`;

function signatures(c: Complaint, gate: "plan" | "closure"): string {
  const signed = c.approvals.filter((a: Approval) => a.gate === gate);
  if (!signed.length) return "<p>Not signed yet.</p>";
  return `<table class="e04-grid"><tr><th>Role</th><th>Name</th><th>Decision</th><th>Date</th><th>Comment</th></tr>
    ${signed.map((a) => `<tr><td>${esc(a.role)}</td><td>${esc(a.name)}</td><td>${esc(a.decision)}</td>
      <td>${formatDate(a.at)}</td><td>${esc(a.comment)}</td></tr>`).join("")}</table>`;
}

export async function renderReport(app: HTMLElement, id: string): Promise<void> {
  const [c, docs, settings] = await Promise.all([api.getComplaint(id), api.documents(), api.settings()]);
  const d = docs.find((x) => x.number === "E04");
  const allDone = c.actions.length > 0 && c.actions.every((a) => a.status === "Done");
  app.innerHTML = `
    <div class="no-print title-row"><a href="#/complaint/${esc(c.id)}" class="back">← Back to the record</a>
      <button class="btn" onclick="window.print()">Print / save as PDF</button></div>
    <article class="e04">
      <table class="e04-head"><tr>
        <td rowspan="2" class="e04-company">${esc(settings.company_name)}</td>
        <td rowspan="2" class="e04-title">${esc(d?.title ?? "Corrective action report").toUpperCase()}</td>
        <td>Doc. no.</td><td><strong>${esc(d?.number ?? "E04")}</strong></td></tr>
        <tr><td>Version / date</td><td><strong>${esc(d?.version ?? "")}</strong> · ${formatDate(d?.issue_date ?? "")}</td></tr>
      </table>

      <h3>Report details</h3>
      <table class="e04-grid">
        ${row("Report reference no.", esc(c.id))}
        ${row("Date recorded", formatDate(c.created_at))}
        ${row("Report type", esc(c.report_type))}
        ${row("Date received", formatDate(c.received_date))}
      </table>

      <h3>Description</h3>
      <table class="e04-grid">
        ${row("Product / equipment / system", esc(c.product_name))}
        ${row("Batch no. / reference no.", esc(c.batch_number))}
        ${row("Supplier", esc(c.supplier_name))}
        ${row("Customer", esc(c.customer_name))}
        ${row("Supplier order no.", esc(c.supplier_po))}
        ${row("Our order no.", esc(c.our_order_number))}
        ${row("Date of occurrence", formatDate(c.occurred_on))}
        ${row("Quantity affected", esc(c.quantity_affected))}
        ${row("Category", esc(c.sector || c.category))}
        ${row("Cause of problem", esc(c.cause))}
        ${row("Attributed to human error", yesNo(c.human_error))}
        ${row("Description", esc(c.description))}
      </table>

      <h3>Identification of causes</h3>
      <table class="e04-grid">${row("Possible causes", `<span class="pre">${esc(c.possible_causes)}</span>`)}
        ${row("Root cause (confirmed)", esc(c.root_cause))}</table>

      <h3>Correction and proposed corrective actions</h3>
      <table class="e04-grid"><tr><th>#</th><th>Proposed action</th><th>Responsible</th><th>Proposed date</th></tr>
        ${c.actions.map((a) => `<tr><td>${a.id}</td><td>${esc(a.type)}: ${esc(a.description)}</td>
          <td>${esc(a.responsible)}</td><td>${formatDate(a.due_date)}</td></tr>`).join("") || '<tr><td colspan="4">–</td></tr>'}
      </table>
      <p class="e04-sub">Action plan approval</p>${signatures(c, "plan")}

      <h3>Follow-up of correction and corrective actions</h3>
      <table class="e04-grid"><tr><th>#</th><th>Action taken</th><th>Completed</th><th>Completion date</th></tr>
        ${c.actions.map((a) => `<tr><td>${a.id}</td><td>${esc(a.action_taken) || "–"}</td>
          <td>${a.status === "Done" ? "Yes" : "No"}</td><td>${formatDate(a.completed_on)}</td></tr>`).join("") || '<tr><td colspan="4">–</td></tr>'}
      </table>

      <h3>Effectiveness check of corrective and preventive actions (where applicable)</h3>
      <table class="e04-grid">${row("Comments", esc(c.effectiveness_check))}${row("Effectiveness status", esc(c.effectiveness_status))}</table>

      <h3>Completion of the evaluation</h3>
      <table class="e04-grid">${row("All necessary actions completed", allDone ? "Yes" : "No")}
        ${row("Comments", esc(c.closure_notes))}${row("Status", esc(c.status))}</table>
      <p class="e04-sub">Closure approval</p>${signatures(c, "closure")}

      <h3>Customer and responsible persons informed</h3>
      <table class="e04-grid">${row("Date informed", formatDate(c.customer_informed_on))}</table>

      <p class="e04-foot">Printed from QualityHub on ${formatDate(new Date().toISOString())}. Uncontrolled when printed:
        check the current version in the app before use.</p>
    </article>`;
}
