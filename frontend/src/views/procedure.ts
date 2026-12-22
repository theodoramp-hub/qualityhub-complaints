// The procedure (D03) as steps, and where the app does each one.
import { api } from "../api";
import type { Complaint } from "../types";
import { esc, formatDate, pdfLink } from "../ui";

/** The steps of the procedure, in order. `done` says if a record has passed the step. */
export const STEPS: { title: string; ref: string; who: string; app: string; done: (c: Complaint) => boolean }[] = [
  { title: "Report details", ref: "Ε04 · Δ03 §5.3", who: "QA Admin",
    app: "New record: type, dictate, drop an email or pick it from the QA inbox. The app gives the reference number and dates.",
    done: () => true },
  { title: "Description", ref: "Ε04 · Δ03 §4.0, §5.4", who: "QA Admin",
    app: "Product, batch, customer, supplier, orders, category, cause, human error and the problem. The AI fills it from the email and SAP data finds the delivery. The AI suggests the severity class; QA confirms it. Acknowledgement email drafted.",
    done: (c) => !!c.description && (!!c.severity_confirmed_by || c.status === "Closed") },
  { title: "Identification of causes", ref: "Ε04 · Δ03 §5.5", who: "QA Admin, QA Manager",
    app: "Possible causes and root cause, with AI suggestions.",
    done: (c) => !!(c.possible_causes || c.root_cause) },
  { title: "Correction and proposed corrective action", ref: "Ε04 · Δ03 §5.5", who: "QA Admin → QA Manager → Director",
    app: "Actions with type, responsible person and proposed date; action plan approval (signatures, a rejection needs a reason).",
    done: (c) => c.plan_gate.approved },
  { title: "Follow-up of correction and corrective actions", ref: "Ε04 · Δ03 §5.5, §5.6", who: "Action owners, QA Admin",
    app: "Owners record what was done, the date and evidence. Assignment emails and reminders before, on and after the due date.",
    done: (c) => c.plan_gate.approved && c.actions.some((a) => a.status === "Done") && c.actions.every((a) => a.status !== "Open") },
  { title: "Effectiveness check", ref: "Ε04 · Δ03 §5.6", who: "QA Admin",
    app: "Were the actions effective? Comments and result (Effective / Not effective).",
    done: (c) => !!c.effectiveness_check },
  { title: "Completion of the evaluation", ref: "Ε04 · Δ03 §5.6", who: "QA Admin → QA Manager → Director",
    app: "Closure notes and closure approval; the record closes and can no longer be edited.",
    done: (c) => c.closure_gate.approved },
  { title: "Customer and responsible persons informed", ref: "Ε04 · Δ03 §5.6", who: "QA Admin",
    app: "Final customer reply drafted (sender + sales person in copy) and the date recorded. Can be added after closing.",
    done: (c) => !!c.customer_informed_on },
];

/** The step to work on: the one after the furthest step done (an earlier gap is shown as "not complete"). */
export function currentStep(c: Complaint): number {
  let last = 0;
  STEPS.forEach((st, i) => { if (st.done(c)) last = i; });
  return Math.min(last + 1, STEPS.length - 1);
}

/** Where a record stands in the procedure: a small step tracker. */
export function stepTracker(c: Complaint): string {
  const current = currentStep(c);
  return `<ol class="tracker">${STEPS.map(
    (s, i) => `<li class="${s.done(c) ? "ok" : i === current ? "now" : i < current ? "missing" : ""}" title="${esc(s.app)}" data-goto="sec-${i + 1}">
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
      <div class="btn-row">${d?.pdf ? pdfLink("D03", "View full procedure (PDF)") : ""}
        ${pdfLink("E04", "Master form E04 (PDF)")} ${pdfLink("A05", "Master register A05 (PDF)")}</div>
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
