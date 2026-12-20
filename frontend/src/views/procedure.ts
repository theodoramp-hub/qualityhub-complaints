// The procedure (D03) as steps, and where the app does each one.
import { api } from "../api";
import type { Complaint } from "../types";
import { esc, formatDate } from "../ui";

/** The steps of the procedure, in order. `done` says if a record has passed the step. */
export const STEPS: { title: string; ref: string; who: string; app: string; done: (c: Complaint) => boolean }[] = [
  { title: "Record the event", ref: "§5.3, §5.4", who: "QA Admin",
    app: "New record: type, dictate, drop an email or pick it from the QA inbox; the AI fills the form and SAP data finds the delivery.",
    done: () => true },
  { title: "Acknowledge and classify", ref: "§4.0, §5.4", who: "QA Admin",
    app: "Acknowledgement email drafted; severity (incident / deviation / critical deviation), category and cause chosen.",
    done: (c) => c.severity !== "" },
  { title: "Contain", ref: "§5.5 notes", who: "QA Admin",
    app: "Flags: potential recall, return expected, retained sample. Batch block in ERP and CoA removal are planned checklist items.",
    done: (c) => c.actions.length > 0 },
  { title: "Decide corrective actions", ref: "§5.5", who: "QA Manager, Director, department head",
    app: "AI suggests causes, actions, owners and deadlines; actions added with type, owner and due date.",
    done: (c) => c.actions.length > 0 },
  { title: "Approve the action plan", ref: "§5.5", who: "QA Admin → QA Manager → Director",
    app: "Approval gate 1 with signatures; a rejection needs a reason. Approval-request email drafted.",
    done: (c) => c.plan_gate.approved },
  { title: "Inform owners and follow up", ref: "§5.5, §5.6", who: "QA Admin",
    app: "Assignment emails; reminders before, on and after the due date; overdue actions in red.",
    done: (c) => c.plan_gate.approved && c.actions.every((a) => a.status === "Done") },
  { title: "Verify and check effectiveness", ref: "§5.6", who: "QA Admin",
    app: "Owners mark actions done with what was done; effectiveness check and closure notes.",
    done: (c) => !!c.closure_notes },
  { title: "Approve closure", ref: "Ε04 closure", who: "QA Admin → QA Manager → Director",
    app: "Approval gate 2; the record closes and can no longer be edited.",
    done: (c) => c.closure_gate.approved },
  { title: "Inform the customer and register", ref: "§5.6", who: "QA Admin",
    app: "Final customer reply drafted (sender + sales person in copy); the register updates by itself.",
    done: (c) => c.status === "Closed" && !!c.customer_informed_on },
];

/** Where a record stands in the procedure: a small step tracker. */
export function stepTracker(c: Complaint): string {
  const current = STEPS.findIndex((s) => !s.done(c));
  return `<ol class="tracker">${STEPS.map(
    (s, i) => `<li class="${current === -1 || i < current ? "ok" : i === current ? "now" : ""}" title="${esc(s.app)}">
      <span>${i + 1}</span>${esc(s.title)}</li>`,
  ).join("")}</ol>`;
}

export async function renderProcedure(app: HTMLElement): Promise<void> {
  const docs = await api.documents();
  const d = docs.find((x) => x.number === "D03");
  app.innerHTML = `
    <section class="panel doc-header">
      <table><tr>
        <td><strong>${esc(d?.title ?? "Procedure")}</strong></td>
        <td>Doc. no. <strong>${esc(d?.number ?? "")}</strong></td>
        <td>Version <strong>${esc(d?.version ?? "")}</strong></td>
        <td>Issue date <strong>${formatDate(d?.issue_date ?? "")}</strong></td>
      </tr></table>
      <p class="muted">Author ${esc(d?.author ?? "")} · Reviewer ${esc(d?.reviewer ?? "")} · Approver ${esc(d?.approver ?? "")}</p>
    </section>
    <h1>How the app follows the procedure</h1>
    <p class="muted">Each step of the procedure for non-conformities and complaints, who does it, and where the app does it.
      Every record shows the same steps as a tracker.</p>
    <table class="table">
      <thead><tr><th>#</th><th>Step</th><th>Procedure</th><th>Who</th><th>In the app</th></tr></thead>
      <tbody>${STEPS.map(
        (s, i) => `<tr><td>${i + 1}</td><td><strong>${esc(s.title)}</strong></td><td>${esc(s.ref)}</td>
          <td>${esc(s.who)}</td><td>${esc(s.app)}</td></tr>`,
      ).join("")}</tbody>
    </table>`;
}
