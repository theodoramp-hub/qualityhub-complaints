// One record: details, edit, AI suggestions, actions, approval gates, email previews.
import { api } from "../api";
import { canEditRecords, currentUser, isAdmin } from "../session";
import type { Complaint, EmailTemplate, GateState, Lists, MasterData, Suggestion } from "../types";
import { badge, esc, formData, formatDate, options, toast, today } from "../ui";
import { complaintFields, similarHtml, toInput, wireLinkedDropdowns } from "./complaintForm";
import { STEPS, currentStep, stepTracker } from "./procedure";
import { evidenceLinks, renderAttachments } from "../attachments";
import type { Attachment } from "../types";
import { auditTime } from "./audit";

interface Context {
  app: HTMLElement;
  master: MasterData;
  lists: Lists;
  templates: EmailTemplate[];
}

export async function renderDetail(app: HTMLElement, id: string): Promise<void> {
  const [complaint, master, lists, tpl] = await Promise.all([api.getComplaint(id), api.master(), api.lists(), api.templates()]);
  draw({ app, master, lists, templates: tpl.templates }, complaint);
}

const yesNo = (v: boolean | null) => (v === true ? "Yes" : v === false ? "No" : "Not known yet");
const dash = (v: string | null | undefined) => esc(v) || "–";

/** Responsible drop-down, grouped by department. */
/** First choice of template, from the words of the action. */
function guessTemplate(text: string): string {
  const t = text.toLowerCase();
  if (/supplier|manufacturer|producer|vendor/.test(t)) return "supplier_complaint";
  if (/customer|client/.test(t)) return "customer_update";
  return "action_assignment";
}

const AUDIENCE = { customer: "To the customer", supplier: "To the supplier", colleague: "To a colleague" } as const;

/** The Email templates that can be used for an action, grouped by who they go to. */
function templateOptions(all: EmailTemplate[], selected: string): string {
  return (Object.keys(AUDIENCE) as (keyof typeof AUDIENCE)[])
    .map((aud) => `<optgroup label="${AUDIENCE[aud]}">${all
      .filter((t) => t.audience === aud)
      .map((t) => `<option value="${esc(t.key)}" data-aud="${aud}" ${t.key === selected ? "selected" : ""}>${esc(t.name)} (v${t.version})</option>`)
      .join("")}</optgroup>`)
    .join("");
}

function teamOptions(master: MasterData, selected = ""): string {
  const departments = [...new Set(master.team.map((t) => t.department))].sort((a, b) => a.localeCompare(b));
  return departments
    .map(
      (d) => `<optgroup label="${esc(d)}">${master.team
        .filter((t) => t.department === d)
        .sort((a, b) => a.name.localeCompare(b.name))
        .map((t) => `<option value="${esc(t.name)}" ${t.name === selected ? "selected" : ""}>${esc(t.name)} – ${esc(t.title ?? t.role)}</option>`)
        .join("")}</optgroup>`,
    )
    .join("");
}

function addDays(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

/** External emails waiting for a reply: date (= reminder date), reminders, and what to do. */
function followUpsHtml(c: Complaint, qa: boolean, me: string): string {
  const items = c.follow_ups ?? [];
  if (!items.length) return "";
  const kind = { supplier: "Supplier", customer: "Customer", other: "Other" } as const;
  return `<section class="panel" id="follow-ups">
    <h2>Waiting for replies</h2>
    <p class="muted small">External emails that need an answer. If no reply arrives by the date, the sender is reminded
      automatically to chase (see <em>Emails</em>). The reminder to the outside company is always sent by a person.</p>
    <table class="table"><thead><tr><th>#</th><th>To</th><th>Email</th><th>Sent</th><th>Reply by</th><th>Reminders</th><th>Status</th><th></th></tr></thead>
    <tbody>${items.map((f) => {
      const mine = qa || f.owner === me;
      const waiting = f.status === "Waiting";
      return `<tr class="${f.is_due ? "row-overdue" : ""}">
        <td>${f.id}</td><td>${kind[f.kind]}<br><small>${esc(f.to)}</small></td>
        <td>${esc(f.subject)}<br><small>by ${esc(f.owner)}${f.attachment_no ? ` · Attachment ${f.attachment_no}` : ""}</small></td>
        <td>${formatDate(f.sent_on)}</td>
        <td>${waiting && mine ? `<input type="date" class="fu-date" data-id="${f.id}" value="${f.reply_by}" min="${f.sent_on}">` : formatDate(f.reply_by)}
          ${f.is_due ? '<br><span class="overdue">NO REPLY</span>' : ""}</td>
        <td>${f.reminders}</td>
        <td>${badge(f.status)}${f.closed_on ? ` <small>${formatDate(f.closed_on)}</small>` : ""}</td>
        <td>${waiting && mine ? `<button class="btn btn-small fu-remind" data-id="${f.id}">Draft reminder</button>
            <button class="btn btn-small btn-light fu-close" data-id="${f.id}" data-status="Replied">Reply received</button>
            <button class="btn btn-small btn-light fu-close" data-id="${f.id}" data-status="No reply needed">No reply needed</button>`
          : !waiting && mine ? `<button class="btn btn-small btn-light fu-close" data-id="${f.id}" data-status="Waiting">Reopen</button>` : ""}</td>
      </tr>
      <tr class="result-row hidden" id="fu-mail-${f.id}"><td></td><td colspan="7"><div class="am-draft">
        <label>To <input class="fu-to"></label><label>Cc <input class="fu-cc"></label>
        <label>Subject <input class="fu-subject"></label><label>Text <textarea class="fu-body" rows="9"></textarea></label>
        <div class="btn-row"><button type="button" class="btn btn-small btn-light fu-outlook">Open in Outlook</button>
          <button type="button" class="btn btn-small fu-sent" data-id="${f.id}">I sent it: save the reminder</button></div>
      </div></td></tr>`;
    }).join("")}</tbody></table>
  </section>`;
}

/** A closure note built from what the record already holds (Tab takes it; the user edits it). */
function closureSuggestion(c: Complaint): string {
  const done = c.actions.filter((a) => a.status === "Done");
  const cancelled = c.actions.filter((a) => a.status === "Cancelled");
  const open = c.actions.filter((a) => a.status === "Open");
  const t = (x: string) => x.trim().replace(/\.+$/, "");
  return [
    c.root_cause ? `Root cause: ${t(c.root_cause)}.` : "",
    done.length ? `Actions completed: ${done.map((a) => `${a.id}. ${t(a.action_taken || a.description)}`).join("; ")}.` : "",
    cancelled.length ? `Cancelled: ${cancelled.map((a) => `${a.id} (${t(a.cancel_reason ?? "")})`).join("; ")}.` : "",
    open.length ? `Still open: ${open.map((a) => a.id).join(", ")}.` : "",
    c.effectiveness_check ? `Effectiveness check: ${t(c.effectiveness_check)} (${c.effectiveness_status}).` : "",
    open.length ? "" : "All necessary actions are completed; the record can be closed.",
  ].filter(Boolean).join(" ");
}

/** AI suggestion box at the top of a section (causes in step 3, actions in step 4). */
function aiBox(kind: "causes" | "actions", label: string): string {
  return `<div class="ai-box"><div class="title-row"><strong>AI suggestions</strong>
    <button class="btn btn-light btn-small suggest-btn" data-kind="${kind}">${label}</button></div>
    <div class="ai-out muted" id="ai-${kind}">The AI proposes; you decide what to keep.</div></div>`;
}

function draw(ctx: Context, c: Complaint): void {
  const { app, master } = ctx;
  const closed = c.status === "Closed";
  const qa = canEditRecords();
  const me = currentUser()!.name;
  const openActions = c.actions.filter((a) => a.status === "Open").length;
  const flags = [
    c.potential_recall ? "Potential recall" : "",
    c.return_expected ? "Return expected" : "",
    c.retained_sample ? "Retained sample checked" : "",
  ].filter(Boolean);
  const editable = qa && !closed;
  // Before the first plan signature an action can be removed; after that only cancelled with a reason.
  const planUnsigned = !c.plan_gate.approved && c.plan_gate.signed.length === 0;
  // The page follows the 8 sections of form E04: done, current (open) or later (folded).
  const current = currentStep(c);
  const sec = (i: number, body: string): string => {
    const state = STEPS[i].done(c) ? "done" : i === current ? "now" : i < current ? "missing" : "later";
    return `<section class="panel step-sec step-${state}" id="sec-${i + 1}">
      <div class="step-head"><h2><span class="step-no">${i + 1}</span>${esc(STEPS[i].title)}</h2>
        ${state === "done" ? '<span class="badge badge-done">✓ Done</span>' : state === "now" ? '<span class="badge badge-now">Current step</span>'
          : state === "missing" ? '<span class="badge badge-missing">Not complete</span>' : ""}
        <span class="muted small step-who">${esc(STEPS[i].who)}</span></div>
      ${state === "later"
        ? `<p class="muted small">Comes after step ${current + 1}. <button type="button" class="link-btn show-step">Show it now</button></p>
           <div class="step-body hidden">${body}</div>`
        : `<div class="step-body">${body}</div>`}
    </section>`;
  };

  app.innerHTML = `
    <a href="#/records" class="back">← Back to records</a>
    <div class="title-row">
      <h1>${esc(c.id)} ${badge(c.status)} ${badge(c.severity)}</h1>
      <div class="btn-row"><a class="btn btn-light" href="#/report/${esc(c.id)}">E04 report</a>
        ${!closed && qa ? `<button type="button" class="btn btn-light" id="close-duplicate">Close as duplicate</button>` : ""}
        ${isAdmin() || currentUser()?.role === "QA Manager" ? `<button type="button" class="btn btn-danger" id="delete-record">Delete record</button>` : ""}</div>
      ${c.duplicate_of ? `<p class="rejected">Closed as duplicate of <a href="#/complaint/${esc(c.duplicate_of)}">${esc(c.duplicate_of)}</a>.</p>` : ""}
    </div>
    ${stepTracker(c)}

    ${qa ? "" : '<p class="note">View only. You can record the result of actions assigned to you. Ask QA for other changes.</p>'}

    ${sec(0, `<dl class="details">
        <dt>Report reference no.</dt><dd>${esc(c.id)}</dd>
        <dt>Date recorded</dt><dd>${formatDate(c.created_at)} · entered ${c.source === "AI" ? "with AI" : "manually"}</dd>
        <dt>Report type</dt><dd>${esc(c.report_type)}</dd>
        <dt>Date received</dt><dd>${formatDate(c.received_date)}</dd>
        ${c.customer_id ? `<dt>Contact</dt><dd>${esc(c.contact_name)} · ${esc(c.contact_email)}</dd>` : ""}
        ${closed ? `<dt>Closed on</dt><dd>${formatDate(c.closed_on)} · final approval by ${esc(c.approved_by)}</dd>` : ""}
      </dl>
      ${closed || !qa ? "" : '<button class="btn btn-light btn-small edit-step" data-step="1">Edit section 1</button>'}`)}

    ${sec(1, `<div id="details"><dl class="details">
        <dt>Product</dt><dd>${dash(c.product_name)} ${c.product_code ? `(${esc(c.product_code)})` : ""}</dd>
        <dt>Batch no.</dt><dd>${dash(c.batch_number)}</dd>
        <dt>Supplier</dt><dd>${dash(c.supplier_name)}</dd>
        ${c.customer_id ? `<dt>Customer</dt><dd>${esc(c.customer_name)} (${esc(c.customer_id)})</dd>` : ""}
        <dt>Purchase Order No (ours)</dt><dd>${dash(c.supplier_po)}</dd>
        <dt>Supplier PO Reference</dt><dd>${dash(c.supplier_reference)}</dd>
        <dt>Our order no. / invoice</dt><dd>${dash(c.our_order_number)} / ${dash(c.invoice_number)}</dd>
        <dt>Customer order (PO)</dt><dd>${dash(c.customer_po)}</dd>
        <dt>Date of occurrence</dt><dd>${formatDate(c.occurred_on) || "–"}</dd>
        <dt>Quantity affected</dt><dd>${dash(c.quantity_affected)}</dd>
        <dt>Category / sector</dt><dd>${esc(c.category)} / ${dash(c.sector)}</dd>
        <dt>Cause of problem</dt><dd>${esc(c.cause)}</dd>
        <dt>Human error</dt><dd>${yesNo(c.human_error)}</dd>
        <dt>Severity class</dt><dd>${severityHtml(c, qa && !closed, ctx.lists.severities)}</dd>
        <dt>Flags</dt><dd>${flags.length ? flags.map((f) => `<span class="badge">${esc(f)}</span>`).join(" ") : "–"}</dd>
        <dt>Description</dt><dd>${esc(c.description)}</dd>
      </dl>
      ${closed || !qa ? "" : '<button class="btn btn-light btn-small edit-step" data-step="2">Edit section 2</button>'}
      <p class="muted small">Acknowledgement email to the customer: see <em>Emails</em> at the bottom of the page.</p></div>`)}

    ${sec(2, `${
      editable
        ? `${aiBox("causes", "Suggest possible causes with AI")}
          <form class="step-form form" data-step="3">
          <label class="wide">Possible causes <textarea name="possible_causes" rows="3">${esc(c.possible_causes)}</textarea></label>
          <label class="wide">Root cause <textarea name="root_cause" rows="2">${esc(c.root_cause)}</textarea></label>
          <div class="wide"><button class="btn">Save step 3</button></div></form>`
        : `<dl class="details"><dt>Possible causes</dt><dd class="pre">${dash(c.possible_causes)}</dd>
          <dt>Root cause</dt><dd>${dash(c.root_cause)}</dd></dl>`
    }`)}

    ${sec(3, `${editable ? aiBox("actions", "Suggest corrective actions with AI") : ""}
      <table class="table">
        <thead><tr><th>#</th><th>Type</th><th>Proposed corrective action</th><th>Responsible</th><th>Proposed date</th><th></th></tr></thead>
        <tbody>${c.actions.length === 0 ? '<tr><td colspan="6" class="empty">No actions yet.</td></tr>' : ""}
          ${c.actions.map((a) => `<tr class="${a.status === "Cancelled" ? "row-cancelled" : ""}"><td>${a.id}</td><td>${esc(a.type)}</td>
            <td>${esc(a.description)}${a.status === "Cancelled" ? `<br><small>Cancelled: ${esc(a.cancel_reason ?? "")}</small>` : ""}</td>
            <td>${esc(a.responsible)}</td><td>${formatDate(a.due_date)}</td>
            <td>${!editable ? ""
              : a.status !== "Open" ? ""
              : `<button class="btn btn-small btn-light edit-action" data-id="${a.id}">Edit</button>
                 ${planUnsigned ? `<button class="btn btn-small btn-light remove-action" data-id="${a.id}">Remove</button>`
                   : `<button class="btn btn-small btn-light cancel-action" data-id="${a.id}">Cancel action</button>`}`}</td></tr>`).join("")}</tbody>
      </table>
      ${
        closed || !qa
          ? ""
          : `<form id="action-form" class="inline-form">
          <select name="type">${options(ctx.lists.action_types, "Corrective action")}</select>
          <input name="description" placeholder="New action, e.g. Ask supplier for investigation" required minlength="3" />
          <select name="responsible" required><option value="">Responsible…</option>${teamOptions(master)}</select>
          <input type="date" name="due_date" min="${today()}" required />
          <button class="btn" type="submit">Add action</button>
        </form>`
      }
      <h3 class="sub">Approval of the action plan</h3>
      <div class="gates">${gateHtml(c, "plan", "Action plan", closed, 0, ctx.lists.approval_chain)}</div>`)}

    ${sec(4, `
      <table class="table">
        <thead><tr><th>#</th><th>Type</th><th>Action</th><th>Responsible</th><th>Due</th><th>Status / what was done</th><th></th></tr></thead>
        <tbody>
          ${c.actions.length === 0 ? '<tr><td colspan="7" class="empty">No actions yet.</td></tr>' : ""}
          ${c.actions
            .map(
              (a) => `
            <tr class="${a.is_overdue ? "row-overdue" : ""}">
              <td>${a.id}</td>
              <td>${esc(a.type)}</td>
              <td>${esc(a.description)}</td>
              <td>${esc(a.responsible)}<br><small>${esc(a.responsible_email)}</small></td>
              <td>${formatDate(a.due_date)} ${a.is_overdue ? '<span class="overdue">OVERDUE</span>' : ""}</td>
              <td>${badge(a.status)}${a.completed_on ? ` <small>${formatDate(a.completed_on)}</small>` : ""}
                  ${a.action_taken ? `<br><small>${esc(a.action_taken)}</small>` : ""}
                  ${a.status === "Cancelled" ? `<br><small>${esc(a.cancel_reason ?? "")}</small>` : ""}
                  ${a.evidence?.length ? `<br>${evidenceLinks(c.id, a.evidence)}` : ""}</td>
              <td>${
                closed || !(qa || a.responsible === me)
                  ? ""
                  : a.status === "Open"
                    ? `<button class="btn btn-small record-action" data-id="${a.id}">Record result</button>
                       <button class="btn btn-small btn-light draft-action-mail" data-id="${a.id}">Draft email</button>`
                    : `<button class="btn btn-small btn-light reopen-action" data-id="${a.id}">Reopen</button>`
              }</td>
            </tr>
            <tr class="result-row hidden" id="mail-${a.id}"><td></td><td colspan="6">
              <div class="action-mail" data-id="${a.id}">
                <div class="inline-form">
                  <label>Template <select class="am-to">${templateOptions(ctx.templates, guessTemplate(a.description))}</select></label>
                  <label class="am-mate hidden">Colleague <select class="am-colleague">${teamOptions(master, a.responsible)}</select></label>
                  <button type="button" class="btn btn-small am-write">Write draft</button>
                  <small class="muted">The draft is made from your Email templates. You check it, send it from Outlook, then save it as evidence.</small>
                </div>
                <div class="am-draft hidden">
                  <label>To <input class="am-to-addr"></label>
                  <label>Cc <input class="am-cc"></label>
                  <label>Subject <input class="am-subject"></label>
                  <label>Text <textarea class="am-body" rows="10"></textarea></label>
                  <label class="check am-wait hidden"><input type="checkbox" class="am-expect"> Wait for a reply: remind me to chase if there is no reply in time</label>
                  <div class="btn-row">
                    <button type="button" class="btn btn-small btn-light am-outlook">Open in Outlook</button>
                    <button type="button" class="btn btn-small btn-light am-copy">Copy text</button>
                    <button type="button" class="btn btn-small am-archive">I sent it: save as evidence of action ${a.id}</button>
                  </div>
                </div>
              </div></td></tr>
            <tr class="result-row hidden" id="result-${a.id}"><td></td><td colspan="6">
              <form class="result-form" data-id="${a.id}">
                <label>What was done <small class="muted">(Tab = use the grey suggestion)</small>
                  <textarea name="action_taken" rows="2" required minlength="3" data-tab-fill="${esc(`Done as planned: ${a.description}`)}"
                  placeholder="${esc(`Done as planned: ${a.description}`)}">${esc(a.action_taken)}</textarea></label>
                <label>Completion date <small>(today or earlier)</small> <input type="date" name="completed_on" value="${today()}" required></label>
                <div class="ev-box wide"><strong>Evidence</strong> <small class="muted">(tick attachments, or add new files)</small>
                  <div class="ev-pick" data-id="${a.id}"></div>
                  <input type="file" multiple class="ev-files"></div>
                <div class="btn-row"><button class="btn">Save as done</button>
                  <button type="button" class="btn btn-light cancel-result">Cancel</button></div>
              </form></td></tr>`,
            )
            .join("")}
        </tbody>
      </table>
      <p class="muted small">Assignment emails and reminders: use <em>Draft email</em> on each action, or see <em>Emails</em> at the bottom.</p>`)}

    ${sec(5, `${
      editable
        ? `<form class="step-form form" data-step="6">
          <label class="wide">Comments <small class="muted">(Tab = use the grey suggestion)</small>
            <textarea name="effectiveness_check" rows="3" data-tab-fill="No new complaint on the next 3 deliveries."
            placeholder="No new complaint on the next 3 deliveries.">${esc(c.effectiveness_check)}</textarea></label>
          <label>Result <select name="effectiveness_status">${options(["Not checked", "Effective", "Not effective"], c.effectiveness_status)}</select></label>
          <div class="wide"><button class="btn">Save step 6</button></div></form>`
        : `<dl class="details"><dt>Comments</dt><dd>${dash(c.effectiveness_check)}</dd><dt>Result</dt><dd>${esc(c.effectiveness_status)}</dd></dl>`
    }`)}

    ${sec(6, `<dl class="details"><dt>All necessary actions completed</dt><dd>${c.actions.length && !openActions ? "Yes" : `No (${openActions} open)`}</dd></dl>
      ${
        editable
          ? `<form class="step-form form" data-step="7">
          <label class="wide">Comments (closure notes) <small class="muted">(Tab = use the grey suggestion)</small>
            <textarea name="closure_notes" rows="3" data-tab-fill="${esc(closureSuggestion(c))}"
            placeholder="${esc(closureSuggestion(c))}">${esc(c.closure_notes)}</textarea></label>
          <div class="wide"><button class="btn">Save step 7</button></div></form>`
          : `<dl class="details"><dt>Comments</dt><dd>${dash(c.closure_notes)}</dd></dl>`
      }
      <h3 class="sub">Approval of the closure</h3>
      <div class="gates">${gateHtml(c, "closure", "Closure", closed, openActions, ctx.lists.approval_chain)}</div>`)}

    ${sec(7, `${
      qa
        ? `<form class="step-form form" data-step="8">
          <label>Date customer &amp; responsible persons informed <input type="date" name="customer_informed_on" value="${c.customer_informed_on ?? ""}" max="${today()}"></label>
          <div class="wide"><button class="btn">Save step 8</button></div></form>`
        : `<dl class="details"><dt>Date informed</dt><dd>${formatDate(c.customer_informed_on) || "–"}</dd></dl>`
    }
      ${qa ? `<h3 class="sub">Suggested emails</h3>
      <div class="action-mail" data-record="1">
        <div class="inline-form">
          <label>Template <select class="am-to">${templateOptions(ctx.templates, c.customer_id ? "customer_final" : "closure_notice")}</select></label>
          <label class="am-mate hidden">To <select class="am-colleague"><option value="__all__">All responsible persons of this record</option>${teamOptions(master)}</select></label>
          <button type="button" class="btn btn-small am-write">Write draft</button>
          <small class="muted">Final reply to the customer, or the result to the responsible persons. Made from your Email templates; send it from Outlook, then save it.</small>
        </div>
        <div class="am-draft hidden">
          <label>To <input class="am-to-addr"></label>
          <label>Cc <input class="am-cc"></label>
          <label>Subject <input class="am-subject"></label>
          <label>Text <textarea class="am-body" rows="10"></textarea></label>
          <label class="check am-wait hidden"><input type="checkbox" class="am-expect"> Wait for a reply: remind me to chase if there is no reply in time</label>
          <div class="btn-row">
            <button type="button" class="btn btn-small btn-light am-outlook">Open in Outlook</button>
            <button type="button" class="btn btn-small btn-light am-copy">Copy text</button>
            <button type="button" class="btn btn-small am-archive">I sent it: save it to the record</button>
          </div>
        </div>
      </div>` : ""}`)}

    ${followUpsHtml(c, qa, me)}

    <section class="panel">
      <h2>Attachments and evidence</h2>
      <div id="att-box" class="muted">Loading…</div>
    </section>

    <section class="panel">
      <h2>History (audit trail)</h2>
      <p class="muted">Who did what, and when. Added automatically; it cannot be edited.</p>
      <div class="scroll"><table class="table small"><thead><tr><th>Date and time</th><th>Who</th><th>Role</th><th>What</th><th>Details</th></tr></thead>
        <tbody>${(c.history ?? []).length
          ? [...(c.history ?? [])].reverse().map((h) => `<tr><td>${auditTime(h.at)}</td><td>${esc(h.by)}</td><td>${esc(h.role)}</td>
              <td>${esc(h.event)}</td><td>${esc(h.detail)}</td></tr>`).join("")
          : '<tr><td colspan="5" class="empty">No history yet.</td></tr>'}</tbody></table></div>
    </section>

    <section class="panel">
      <h2>Related records</h2>
      <div id="similar-list" class="muted">Looking…</div>
    </section>

    <section class="panel">
      <h2>Emails (shown only, never sent)</h2>
      <div id="emails" class="muted">Loading…</div>
    </section>`;

  // Re-draw the page with the updated complaint the backend sends back.
  const update = async (call: Promise<Complaint>, message: string) => {
    try {
      draw(ctx, await call);
      toast(message);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };

  // Follow-ups: change the reply-by date, close, draft and save a reminder to the outside company.
  app.querySelectorAll<HTMLInputElement>(".fu-date").forEach((inp) =>
    inp.addEventListener("change", () =>
      update(api.updateFollowUp(c.id, Number(inp.dataset.id), { reply_by: inp.value }), "Reply-by date changed."),
    ),
  );
  app.querySelectorAll<HTMLButtonElement>(".fu-close").forEach((btn) =>
    btn.addEventListener("click", () =>
      update(api.updateFollowUp(c.id, Number(btn.dataset.id), { status: btn.dataset.status! }),
        btn.dataset.status === "Waiting" ? "Waiting for the reply again." : `Marked: ${btn.dataset.status}.`),
    ),
  );
  app.querySelectorAll<HTMLButtonElement>(".fu-remind").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const row = app.querySelector<HTMLElement>(`#fu-mail-${btn.dataset.id}`)!;
      try {
        const d = await api.followUpReminderDraft(c.id, Number(btn.dataset.id));
        row.querySelector<HTMLInputElement>(".fu-to")!.value = d.to;
        row.querySelector<HTMLInputElement>(".fu-cc")!.value = d.cc;
        row.querySelector<HTMLInputElement>(".fu-subject")!.value = d.subject;
        row.querySelector<HTMLTextAreaElement>(".fu-body")!.value = d.body;
        row.classList.remove("hidden");
        toast(`Reminder drafted from the template "${d.template}" (v${d.version}).`);
      } catch (err) {
        toast((err as Error).message, "error");
      }
    }),
  );
  app.querySelectorAll<HTMLElement>("[id^=fu-mail-]").forEach((row) => {
    const val = (sel: string) => row.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel)!.value;
    const mail = () => ({ to: val(".fu-to"), cc: val(".fu-cc"), subject: val(".fu-subject"), body: val(".fu-body") });
    row.querySelector(".fu-outlook")!.addEventListener("click", () => {
      const m = mail();
      window.location.href = `mailto:${encodeURIComponent(m.to)}?cc=${encodeURIComponent(m.cc)}&subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;
    });
    row.querySelector<HTMLButtonElement>(".fu-sent")!.addEventListener("click", (e) => {
      const id = Number((e.target as HTMLButtonElement).dataset.id);
      if (!confirm("Save this reminder as sent? Send it from Outlook first.")) return;
      update(api.followUpReminderSent(c.id, id, mail()), "Reminder saved. The app waits for the reply again.");
    });
  });

  // Inline forms of steps 3, 6, 7 and 8: save only that step's fields.
  app.querySelectorAll<HTMLFormElement>(".step-form").forEach((form) =>
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const d = formData(form);
      const data: Record<string, string | null> = {};
      for (const [k, v] of Object.entries(d)) data[k] = k.endsWith("_on") && !v ? null : String(v);
      update(api.updateComplaint(c.id, data), `Step ${form.dataset.step} saved.`);
    }),
  );
  // Tab on an empty box takes the grey suggestion (like autocomplete); type over it to write your own.
  app.querySelectorAll<HTMLTextAreaElement | HTMLInputElement>("[data-tab-fill]").forEach((box) =>
    box.addEventListener("keydown", (e) => {
      const ev = e as KeyboardEvent;
      if (ev.key === "Tab" && !ev.shiftKey && !box.value.trim() && box.dataset.tabFill) {
        ev.preventDefault();
        box.value = box.dataset.tabFill;
      }
    }),
  );
  app.querySelectorAll<HTMLButtonElement>(".show-step").forEach((btn) =>
    btn.addEventListener("click", () => {
      btn.closest(".step-sec")?.querySelector(".step-body")?.classList.remove("hidden");
      btn.parentElement?.remove();
    }),
  );
  app.querySelectorAll<HTMLElement>(".tracker [data-goto]").forEach((li) =>
    li.addEventListener("click", () => {
      const target = app.querySelector<HTMLElement>(`#${li.dataset.goto}`);
      target?.querySelector(".step-body")?.classList.remove("hidden");
      target?.querySelector(".show-step")?.parentElement?.remove();
      target?.scrollIntoView({ behavior: "smooth", block: "start" });
    }),
  );

  // Record the result of an action: what was done + completion date (owner or QA).
  app.querySelectorAll<HTMLButtonElement>(".record-action").forEach((btn) =>
    btn.addEventListener("click", () => app.querySelector(`#result-${btn.dataset.id}`)?.classList.toggle("hidden")),
  );
  app.querySelectorAll<HTMLButtonElement>(".draft-action-mail").forEach((btn) =>
    btn.addEventListener("click", () => app.querySelector(`#mail-${btn.dataset.id}`)?.classList.toggle("hidden")),
  );
  app.querySelectorAll<HTMLElement>(".action-mail").forEach((box) => {
    const actionId = Number(box.dataset.id);
    const isRecord = box.dataset.record === "1"; // step 8: record-level email, not tied to an action
    const q = <T extends HTMLElement>(sel: string) => box.querySelector<T>(sel)!;
    const to = q<HTMLSelectElement>(".am-to");
    const showMate = () => {
      const aud = to.selectedOptions[0]?.dataset.aud ?? "";
      q(".am-mate").classList.toggle("hidden", aud !== "colleague");
      // External emails can wait for a reply (follow-up); suppliers by default (her rule, 21 Dec).
      q(".am-wait").classList.toggle("hidden", aud === "colleague");
      q<HTMLInputElement>(".am-expect").checked = aud === "supplier";
    };
    to.addEventListener("change", showMate);
    showMate();
    const mail = () => ({
      to: q<HTMLInputElement>(".am-to-addr").value.trim(), cc: q<HTMLInputElement>(".am-cc").value.trim(),
      subject: q<HTMLInputElement>(".am-subject").value.trim(), body: q<HTMLTextAreaElement>(".am-body").value,
    });
    q(".am-write").addEventListener("click", async () => {
      const button = q<HTMLButtonElement>(".am-write");
      button.disabled = true;
      button.textContent = "Writing…";
      try {
        const mate = q<HTMLSelectElement>(".am-colleague").value;
        const d = isRecord ? await api.recordEmailDraft(c.id, to.value, mate) : await api.actionEmailDraft(c.id, actionId, to.value, mate);
        q<HTMLInputElement>(".am-to-addr").value = d.to;
        q<HTMLInputElement>(".am-cc").value = d.cc;
        q<HTMLInputElement>(".am-subject").value = d.subject;
        q<HTMLTextAreaElement>(".am-body").value = d.body;
        q(".am-draft").classList.remove("hidden");
        if (!d.to) toast("No email address on file for this recipient: please type it in the To box.", "error");
        else toast(`Draft made from the template "${d.template}" (v${d.version}).`);
      } catch (err) {
        toast((err as Error).message, "error");
      } finally {
        button.disabled = false;
        button.textContent = "Write draft";
      }
    });
    q(".am-outlook").addEventListener("click", () => {
      const m = mail();
      window.location.href = `mailto:${encodeURIComponent(m.to)}?cc=${encodeURIComponent(m.cc)}&subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;
    });
    q(".am-copy").addEventListener("click", async () => {
      const m = mail();
      await navigator.clipboard?.writeText(`Subject: ${m.subject}\n\n${m.body}`).catch(() => undefined);
      toast("Email text copied. Paste it into Outlook.");
    });
    q(".am-archive").addEventListener("click", async () => {
      const m = mail();
      const what = isRecord ? "to the record's attachments" : `as evidence of action ${actionId}`;
      if (!confirm(`Save this email to ${m.to} ${what}? Send it from Outlook first.`)) return;
      update(
        api.archiveSentEmail(c.id, {
          ...m, ...(isRecord ? {} : { action_id: actionId }),
          audience: to.selectedOptions[0]?.dataset.aud ?? "",
          expect_reply: q<HTMLInputElement>(".am-expect").checked,
        }).then(() => api.getComplaint(c.id)),
        `Email saved ${what}.`,
      );
    });
  });
  app.querySelectorAll<HTMLButtonElement>(".cancel-result").forEach((btn) =>
    btn.addEventListener("click", () => btn.closest(".result-row")?.classList.add("hidden")),
  );
  app.querySelectorAll<HTMLFormElement>(".result-form").forEach((form) =>
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const d = formData(form);
      const ticked = Array.from(form.querySelectorAll<HTMLInputElement>(".ev-pick input:checked")).map((i) => Number(i.value));
      const files = Array.from(form.querySelector<HTMLInputElement>(".ev-files")?.files ?? []);
      update(
        (async () => {
          const added = files.length ? await api.uploadAttachments(c.id, files, "", `Evidence for action ${form.dataset.id}`) : [];
          const evidence = [...ticked, ...added.filter((x) => !x.parent).map((x) => x.no)];
          return api.updateAction(c.id, Number(form.dataset.id), {
            status: "Done", action_taken: d.action_taken, completed_on: d.completed_on, evidence,
          });
        })(),
        "Action recorded as done.",
      );
    }),
  );
  app.querySelectorAll<HTMLButtonElement>(".remove-action").forEach((btn) =>
    btn.addEventListener("click", () => {
      if (!confirm(`Remove action ${btn.dataset.id}? The plan is not signed yet, so it is deleted (the history keeps a line).`)) return;
      update(api.removeAction(c.id, Number(btn.dataset.id)), "Action removed.");
    }),
  );
  app.querySelector("#delete-record")?.addEventListener("click", async () => {
    if (!confirm(`Delete ${c.id} completely? The record and all its files are removed. This cannot be undone.\n` +
      "Only one line stays in the Audit trail. For a double entry, 'Close as duplicate' keeps the record instead.")) return;
    const reason = prompt("Why is it deleted? (e.g. entered by mistake)");
    if (!reason?.trim()) return;
    try {
      await api.deleteRecord(c.id, reason.trim());
      toast(`${c.id} deleted. One line was kept in the Audit trail.`);
      location.hash = "#/records";
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
  app.querySelector("#close-duplicate")?.addEventListener("click", () => {
    const original = prompt("This record was entered twice. Number of the ORIGINAL record (e.g. CC-2026-0001):");
    if (!original?.trim()) return;
    const reason = prompt("Why is it a duplicate? (The record is kept and closed, not deleted.)");
    if (!reason?.trim()) return;
    update(api.closeAsDuplicate(c.id, original.trim(), reason.trim()), "Record closed as duplicate.");
  });
  // Edit an open action (wording, responsible, date). Every change is logged in the history.
  app.querySelectorAll<HTMLButtonElement>(".edit-action").forEach((btn) =>
    btn.addEventListener("click", () => {
      const a = c.actions.find((x) => x.id === Number(btn.dataset.id));
      const row = btn.closest("tr");
      if (!a || !row) return;
      row.innerHTML = `<td>${a.id}</td><td>${esc(a.type)}</td>
        <td><input class="ea-desc" value="${esc(a.description)}" minlength="3" /></td>
        <td><select class="ea-person">${teamOptions(master, a.responsible)}</select></td>
        <td><input type="date" class="ea-due" value="${esc(a.due_date ?? "")}" /></td>
        <td><button class="btn btn-small ea-save">Save</button> <button class="btn btn-small btn-light ea-cancel">Cancel</button></td>`;
      row.querySelector(".ea-cancel")!.addEventListener("click", () => draw(ctx, c));
      row.querySelector(".ea-save")!.addEventListener("click", () => {
        const description = row.querySelector<HTMLInputElement>(".ea-desc")!.value.trim();
        if (description.length < 3) return toast("Please describe the action.", "error");
        update(api.updateAction(c.id, a.id, {
          description,
          responsible: row.querySelector<HTMLSelectElement>(".ea-person")!.value,
          due_date: row.querySelector<HTMLInputElement>(".ea-due")!.value || a.due_date,
        }), `Action ${a.id} changed (logged in the history).`);
      });
    }),
  );
  app.querySelectorAll<HTMLButtonElement>(".cancel-action").forEach((btn) =>
    btn.addEventListener("click", () => {
      const reason = prompt(`Why is action ${btn.dataset.id} cancelled? (The plan is already approved, so it stays on the record as cancelled.)`);
      if (!reason?.trim()) return;
      update(api.updateAction(c.id, Number(btn.dataset.id), { status: "Cancelled", cancel_reason: reason.trim() }), "Action cancelled.");
    }),
  );
  app.querySelectorAll<HTMLButtonElement>(".reopen-action").forEach((btn) =>
    btn.addEventListener("click", () => update(api.updateAction(c.id, Number(btn.dataset.id), { status: "Open" }), "Action reopened.")),
  );

  app.querySelector<HTMLFormElement>("#action-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const d = formData(e.target as HTMLFormElement);
    update(
      api.addAction(c.id, { type: d.type, description: d.description, responsible: d.responsible, due_date: d.due_date }),
      "Action added.",
    );
  });

  app.querySelectorAll<HTMLButtonElement>(".change-approvers").forEach((btn) =>
    btn.addEventListener("click", () =>
      app.querySelector(`.approver-form[data-gate="${btn.dataset.gate}"]`)?.classList.toggle("hidden")),
  );
  app.querySelectorAll<HTMLFormElement>(".approver-form").forEach((form) =>
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const roles = Array.from(form.querySelectorAll<HTMLInputElement>("input:checked")).map((i) => i.value);
      update(api.setApprovers(c.id, form.dataset.gate as "plan" | "closure", roles), "Approvers changed for this record.");
    }),
  );
  app.querySelectorAll<HTMLButtonElement>(".sign").forEach((btn) =>
    btn.addEventListener("click", () => {
      const gate = btn.dataset.gate as "plan" | "closure";
      const reject = btn.dataset.decision === "Rejected";
      const comment = reject ? prompt("Why do you reject it?") : "";
      if (comment === null) return; // Cancel
      update(
        api.approve(c.id, gate, currentUser()!.name, reject ? "Rejected" : "Approved", comment),
        reject ? "Sent back for changes." : "Signed.",
      );
    }),
  );

  void loadExtras(ctx, c);

  app.querySelectorAll<HTMLButtonElement>(".edit-step").forEach((btn) =>
    btn.addEventListener("click", () => showEdit(ctx, c, Number(btn.dataset.step) as 1 | 2)));
  app.querySelectorAll<HTMLButtonElement>(".suggest-btn").forEach((btn) => btn.addEventListener("click", () =>
    loadSuggestions(ctx, c, btn)),
  );
  showSuggestions(ctx, c);

  // Severity: AI suggests, QA confirms (her rule, 21 Dec).
  app.querySelector<HTMLButtonElement>("#sev-confirm")?.addEventListener("click", () => {
    const sel = app.querySelector<HTMLSelectElement>("#sev-select")!;
    update(api.confirmSeverity(c.id, sel.value), `Severity confirmed: ${sel.value}.`);
  });
  app.querySelector<HTMLButtonElement>("#sev-ai")?.addEventListener("click", (e) => {
    const btn = e.currentTarget as HTMLButtonElement;
    btn.disabled = true;
    btn.textContent = "Asking the AI…";
    update(api.aiSeverity(c.id), "AI suggestion added. Please confirm or change it.");
  });
}

/** Severity class with the AI's suggestion and QA's confirmation. */
function severityHtml(c: Complaint, canConfirm: boolean, severities: string[]): string {
  const ai = c.severity_ai
    ? `<br><small class="muted">AI suggested <strong>${esc(c.severity_ai)}</strong>${c.severity_ai_reason ? `: ${esc(c.severity_ai_reason)}` : ""}</small>`
    : "";
  if (c.severity_confirmed_by) {
    return `${esc(c.severity)} <span class="badge badge-done">✓ Confirmed by ${esc(c.severity_confirmed_by)}, ${formatDate(c.severity_confirmed_on ?? null)}</span>${ai}`;
  }
  const controls = canConfirm
    ? `<div class="sev-row"><select id="sev-select">${options(severities, c.severity)}</select>
        <button id="sev-confirm" class="btn btn-small">Confirm severity</button>
        ${c.severity_ai ? "" : '<button id="sev-ai" class="btn btn-small btn-light">Ask AI to suggest</button>'}</div>`
    : "";
  return `${esc(c.severity)} <span class="badge badge-missing">Not confirmed by QA</span>${ai}${controls}`;
}

/** One approval gate: who signed, who is next, and sign buttons for that person. */
function gateHtml(c: Complaint, gate: "plan" | "closure", title: string, closed: boolean, openActions = 0, allRoles: string[] = []): string {
  const state: GateState = gate === "plan" ? c.plan_gate : c.closure_gate;
  const user = currentUser();
  const myTurn = !closed && !state.approved && user?.role === state.next_role;
  const blocked =
    gate === "plan"
      ? c.actions.length === 0 ? "Add at least one action first." : ""
      : !c.plan_gate.approved ? "The action plan must be approved first."
      : openActions ? `${openActions} action(s) still open.`
      : !c.closure_notes ? "Write the closure notes first (Edit)." : "";
  return `<div class="gate ${state.approved ? "done" : ""}">
    <h3>${title} ${state.approved ? badge("Done") : ""}</h3>
    <p class="muted small">Signed by: ${state.chain.map(esc).join(" → ")}
      ${!closed && !state.approved && !state.signed.length && canEditRecords()
        ? `<button type="button" class="btn btn-small btn-light change-approvers" data-gate="${gate}">Change who signs</button>` : ""}</p>
    ${!closed && !state.approved && state.signed.length ? `<p class="muted small">Who signs can be changed only before the first signature.</p>` : ""}
    <form class="approver-form hidden" data-gate="${gate}">
      <p class="muted small">Untick a role to skip it on this record only (e.g. untick QA Manager), then click Save approvers.</p>
      ${allRoles.map((r) => `<label class="check"><input type="checkbox" value="${esc(r)}" ${state.chain.includes(r) ? "checked" : ""}> ${esc(r)}</label>`).join("")}
      <button class="btn btn-small">Save approvers</button>
    </form>
    <ul class="steps">
      ${state.signed.map((s) => `<li class="ok">✓ ${esc(s.role)}: ${esc(s.name)} · ${formatDate(s.at)}</li>`).join("")}
      ${state.next_role ? `<li class="next">○ Waiting for ${esc(state.next_role)}</li>` : ""}
    </ul>
    ${state.last_rejection ? `<p class="rejected">Rejected by ${esc(state.last_rejection.name)}: ${esc(state.last_rejection.comment)}</p>` : ""}
    ${blocked && !state.approved && !closed ? `<p class="muted">${esc(blocked)}</p>` : ""}
    ${
      myTurn
        ? `<button class="btn btn-small sign" data-gate="${gate}" data-decision="Approved" ${blocked ? "disabled" : ""}>Approve as ${esc(user!.role)}</button>
           <button class="btn btn-small btn-danger sign" data-gate="${gate}" data-decision="Rejected">Reject</button>`
        : !state.approved && !closed && state.next_role
          ? `<p class="muted">Sign in as the ${esc(state.next_role)} to sign.</p>`
          : ""
    }
  </div>`;
}

/** Similar records and email previews load after the page is shown. */
async function loadExtras(ctx: Context, c: Complaint): Promise<void> {
  const me = currentUser()!.name;
  const canAdd = canEditRecords() || c.actions.some((a) => a.responsible === me);
  const attBox = ctx.app.querySelector<HTMLElement>("#att-box");
  const fillPickers = (items: Attachment[]) =>
    ctx.app.querySelectorAll<HTMLElement>(".ev-pick").forEach((el) => {
      const action = c.actions.find((a) => a.id === Number(el.dataset.id));
      el.innerHTML = items.map((x) => `<label class="check"><input type="checkbox" value="${x.no}"
        ${action?.evidence?.includes(x.no) ? "checked" : ""}> Att. ${x.no}: ${esc(x.filename)}</label>`).join("") || '<span class="muted small">No attachments yet.</span>';
    });
  if (attBox) {
    const refresh = async () => fillPickers(await renderAttachments(attBox, c.id, canAdd && c.status !== "Closed", () => void refresh()));
    void refresh().catch((err) => (attBox.textContent = (err as Error).message));
  }
  const similarBox = ctx.app.querySelector<HTMLDivElement>("#similar-list");
  const emailBox = ctx.app.querySelector<HTMLDivElement>("#emails");
  try {
    const [similar, mails] = await Promise.all([
      c.product_code || c.batch_number ? api.similar(c.product_code, c.batch_number, c.customer_id, c.id) : [],
      api.emailPreviews(c.id),
    ]);
    if (similarBox) similarBox.innerHTML = similarHtml(similar) || "No similar records.";
    if (emailBox)
      emailBox.innerHTML = mails.length
        ? mails
            .map(
              (m, i) => `<details class="mail"><summary><strong>${esc(m.kind)}</strong>${m.template ? ` <small class="muted">(template: ${esc(m.template)})</small>` : ""} · to ${esc(m.to)}
                ${m.cc ? ` · cc ${esc(m.cc)}` : ""}</summary>
                <pre><strong>Subject: ${esc(m.subject)}</strong>\n\n${esc(m.body)}</pre>
                ${canEditRecords() ? `<div class="btn-row mail-actions" data-i="${i}">
                  <a class="btn btn-small btn-light" href="mailto:${encodeURIComponent(m.to)}?cc=${encodeURIComponent(m.cc)}&subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}">Open in Outlook</a>
                  <button type="button" class="btn btn-small btn-light copy-mail">Copy text</button>
                  <button type="button" class="btn btn-small archive-mail">I sent it: archive in the record</button></div>` : ""}</details>`,
            )
            .join("")
        : "No emails for this record yet.";
    emailBox?.querySelectorAll<HTMLElement>(".mail-actions").forEach((row) => {
      const m = mails[Number(row.dataset.i)];
      row.querySelector(".copy-mail")?.addEventListener("click", async () => {
        await navigator.clipboard?.writeText(`Subject: ${m.subject}\n\n${m.body}`).catch(() => undefined);
        toast("Email text copied. Paste it into Outlook.");
      });
      row.querySelector(".archive-mail")?.addEventListener("click", async () => {
        if (!confirm(`Archive this email as sent to ${m.to}? Send it from Outlook first.`)) return;
        try {
          const a = await api.archiveSentEmail(c.id, { to: m.to, cc: m.cc, subject: m.subject, body: m.body });
          toast(`Archived as Attachment ${a.no}.`);
          if (attBox) fillPickers(await renderAttachments(attBox, c.id, canAdd, undefined));
        } catch (err) { toast((err as Error).message, "error"); }
      });
    });
  } catch (err) {
    if (emailBox) emailBox.textContent = (err as Error).message;
  }
}

// The last AI suggestion stays on screen while you add actions one by one.
let lastSuggestion: { id: string; s: Suggestion; added: Set<number> } | null = null;

async function loadSuggestions(ctx: Context, c: Complaint, button: HTMLButtonElement): Promise<void> {
  const label = button.textContent ?? "";
  button.disabled = true;
  button.textContent = "Thinking…";
  try {
    lastSuggestion = { id: c.id, s: await api.suggest(c.id), added: new Set() };
    showSuggestions(ctx, c);
  } catch (err) {
    toast((err as Error).message, "error");
  } finally {
    button.disabled = false;
    button.textContent = label;
  }
}

function showSuggestions(ctx: Context, c: Complaint): void {
  if (!lastSuggestion || lastSuggestion.id !== c.id) return;
  const { s, added } = lastSuggestion;
  const causes = ctx.app.querySelector<HTMLDivElement>("#ai-causes");
  if (causes) {
    causes.classList.remove("muted");
    causes.innerHTML = `
      <ol>${s.possible_causes.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>
      <p>Most likely cause category: <strong>${esc(s.most_likely_cause)}</strong>
        <button class="btn btn-small" id="use-causes">Use these causes</button></p>`;
    causes.querySelector("#use-causes")!.addEventListener("click", async () => {
      try {
        const updated = await api.updateComplaint(c.id, {
          possible_causes: s.possible_causes.map((p, i) => `${i + 1}. ${p}`).join("\n"),
          cause: s.most_likely_cause,
        });
        draw(ctx, updated);
        toast("Possible causes saved. Confirm the root cause after the investigation.");
      } catch (err) {
        toast((err as Error).message, "error");
      }
    });
  }
  const box = ctx.app.querySelector<HTMLDivElement>("#ai-actions");
  if (!box) return;
  box.classList.remove("muted");
  box.innerHTML = `
    <table class="table">
      ${s.corrective_actions
        .map(
          (a, i) => `<tr>
            <td>${esc(a.description)}<br><small>${esc(a.department)}</small></td>
            <td><select data-i="${i}" class="sugg-person">${teamOptions(ctx.master, a.suggested_responsible)}</select></td>
            <td><input type="date" class="sugg-date" data-i="${i}" value="${addDays(a.days_to_complete)}" min="${today()}" /></td>
            <td><button class="btn btn-small add-sugg" data-i="${i}" ${added.has(i) ? "disabled" : ""}>
              ${added.has(i) ? "Added ✓" : "Add"}</button></td>
          </tr>`,
        )
        .join("")}
    </table>`;
  box.querySelectorAll<HTMLButtonElement>(".add-sugg").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const i = Number(btn.dataset.i);
      try {
        const updated = await api.addAction(c.id, {
          type: "Corrective action",
          description: s.corrective_actions[i].description,
          responsible: box.querySelector<HTMLSelectElement>(`.sugg-person[data-i="${i}"]`)!.value,
          due_date: box.querySelector<HTMLInputElement>(`.sugg-date[data-i="${i}"]`)!.value,
        });
        added.add(i);
        draw(ctx, updated);
        toast("Action added.");
      } catch (err) {
        toast((err as Error).message, "error");
      }
    }),
  );
}

// Fields of E04 section 1; the other steps (3, 6, 7, 8) have their own forms on the page.
const SECTION_1 = ["report_type", "received_date"];
const OWN_STEP = ["possible_causes", "root_cause", "effectiveness_check", "effectiveness_status", "customer_informed_on", "closure_notes"];

/** Edit E04 section 1 or 2 in place: the full record form, showing only that section's fields. */
function showEdit(ctx: Context, c: Complaint, step: 1 | 2): void {
  const section = ctx.app.querySelector<HTMLElement>(`#sec-${step} .step-body`)!;
  section.innerHTML = `
    <form id="edit-form" class="form">
      ${complaintFields(ctx.master, ctx.lists, c)}
      <div class="wide">
        <button class="btn" type="submit">Save section ${step}</button>
        <button class="btn btn-light" type="button" id="cancel-edit">Cancel</button>
      </div>
    </form>`;
  const form = section.querySelector<HTMLFormElement>("#edit-form")!;
  form.querySelectorAll<HTMLElement>("[name]").forEach((el) => {
    const name = el.getAttribute("name")!;
    const mine = step === 1 ? SECTION_1.includes(name) : !SECTION_1.includes(name) && !OWN_STEP.includes(name);
    const box = el.closest<HTMLElement>(".flags") ?? el.closest<HTMLElement>("label");
    if (!mine && el.getAttribute("type") !== "hidden" && box) box.style.display = "none";
  });
  wireLinkedDropdowns(form, ctx.master);
  section.querySelector("#cancel-edit")!.addEventListener("click", () => draw(ctx, c));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      draw(ctx, await api.updateComplaint(c.id, toInput(formData(form))));
      toast(`Section ${step} saved.`);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
}
