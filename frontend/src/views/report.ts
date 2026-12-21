// The record printed in the layout of form E04 (corrective action report). Ctrl+P makes a PDF.
import { api } from "../api";
import type { Approval, Complaint } from "../types";
import { esc, formatDate, pdfLink } from "../ui";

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
  const [c, docs, settings, att] = await Promise.all([api.getComplaint(id), api.documents(), api.settings(), api.attachments(id)]);
  const d = docs.find((x) => x.number === "E04");
  const allDone = c.actions.length > 0 && c.actions.every((a) => a.status !== "Open");
  // E04 has one "Approval" line: the last (final) closure signature.
  const closureSigns = c.closure_gate.approved ? c.closure_gate.signed : [];
  const finalSign = closureSigns[closureSigns.length - 1];
  app.innerHTML = `
    <div class="no-print title-row"><a href="#/complaint/${esc(c.id)}" class="back">← Back to the record</a>
      <div class="btn-row">${pdfLink("E04", "Blank master form (PDF)")}
      <button class="btn" onclick="window.print()">Print / save as PDF</button></div></div>
    <article class="e04">
      <table class="e04-head"><tr>
        <td rowspan="3" class="e04-company">${esc(settings.company_name)}</td>
        <td rowspan="3" class="e04-title">${esc(d?.title ?? "Corrective action report").toUpperCase()}</td>
        <td>Doc. no.</td><td><strong>${esc(d?.number ?? "E04")}</strong></td></tr>
        <tr><td>Version</td><td><strong>${esc(d?.version ?? "")}</strong></td></tr>
        <tr><td>Date</td><td><strong>${formatDate(d?.issue_date ?? "")}</strong></td></tr>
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
        ${row(`${esc(settings.company_name)} Purchase Order No`, esc(c.supplier_po))}
        ${row("Supplier PO Reference", esc(c.supplier_reference))}
        ${row(`${esc(settings.company_name)} order no.`, esc(c.our_order_number))}
        ${row("Date of occurrence", formatDate(c.occurred_on))}
        ${row("Quantity affected", esc(c.quantity_affected))}
        ${row("Category", esc(c.sector || c.category))}
        ${row("Cause of problem / change", esc(c.cause))}
        ${row("Attributed to human error", yesNo(c.human_error))}
        ${row("Description (short description of the problem)", esc(c.description))}
      </table>

      <h3>Identification of causes</h3>
      <table class="e04-grid">${row("Possible causes", `<span class="pre">${esc(c.possible_causes)}</span>`)}</table>

      <h3>Correction and proposed corrective action</h3>
      <table class="e04-grid"><tr><th>Proposed corrective actions</th><th>Responsible</th><th>Proposed date</th></tr>
        ${c.actions.map((a) => `<tr><td>${a.id}. ${esc(a.description)}</td>
          <td>${esc(a.responsible)}</td><td>${formatDate(a.due_date)}</td></tr>`).join("") || '<tr><td colspan="3">–</td></tr>'}
      </table>

      <h3>Follow-up of correction and corrective actions</h3>
      <table class="e04-grid"><tr><th>Corrective / preventive actions taken</th><th>Completed</th><th>Completion date</th></tr>
        ${c.actions.map((a) => `<tr><td>${a.id}. ${esc(a.action_taken) || "–"}${a.evidence?.length ? ` (see ${a.evidence.map((n) => `Attachment ${n}`).join(", ")})` : ""}</td>
          <td>${a.status === "Done" ? "Yes" : a.status === "Cancelled" ? `Cancelled: ${esc(a.cancel_reason ?? "")}` : "No"}</td><td>${formatDate(a.completed_on)}</td></tr>`).join("") || '<tr><td colspan="3">–</td></tr>'}
      </table>

      <h3>Effectiveness check of corrective and preventive actions (where applicable)</h3>
      <table class="e04-grid">${row("Comments", esc(c.effectiveness_check))}</table>

      <h3>Completion of the non-conformity evaluation</h3>
      <table class="e04-grid">${row("All necessary actions completed", allDone ? "Yes" : "No")}
        ${row("Comments", esc(c.closure_notes))}
        ${row("Approval", esc(finalSign?.name ?? ""))}
        ${row("Date", formatDate(finalSign?.at ?? null))}</table>

      <h3>Customer and responsible persons informed</h3>
      <table class="e04-grid">${row("Date customer &amp; responsible persons informed", formatDate(c.customer_informed_on))}</table>

      <p class="e04-foot">CONFIDENTIAL DOCUMENT · It is the user's responsibility to confirm this is the latest version before use ·
        Uncontrolled copy when printed · Printed from QualityHub on ${formatDate(new Date().toISOString())}</p>

      ${att.items.length ? `<section class="e04-appendix">
        <h3>Appendix: attachments</h3>
        <table class="e04-grid"><tr><th>No.</th><th>Kind</th><th>File</th><th>Note</th><th>Added</th></tr>
          ${att.items.map((a) => `<tr><td>Attachment ${a.no}</td><td>${esc(a.kind)}</td><td>${esc(a.filename)}</td>
            <td>${a.parent ? `From attachment ${a.parent}` : esc(a.description)}</td>
            <td>${esc(a.uploaded_by)}, ${formatDate(a.uploaded_at)}</td></tr>`).join("")}</table>
      </section>` : ""}

      <section class="e04-extra">
        <h3>QualityHub additions (not in form ${esc(d?.number ?? "E04")} v${esc(d?.version ?? "")})</h3>
        <p class="muted small">Extra fields the app records. Proposed for the next version of the form.</p>
        <table class="e04-grid">
          ${row("Severity class (Δ03 §5.3)", esc(c.severity))}
          ${row("Root cause (confirmed)", esc(c.root_cause))}
          ${row("Action types", c.actions.map((a) => `${a.id}. ${esc(a.type)}`).join("<br>"))}
          ${row("Effectiveness status", esc(c.effectiveness_status))}
          ${row("Record status", esc(c.status))}
        </table>
        <p class="e04-sub">Action plan approval</p>${signatures(c, "plan")}
        <p class="e04-sub">Closure approval (all signatures)</p>${signatures(c, "closure")}
      </section>
    </article>`;
}
