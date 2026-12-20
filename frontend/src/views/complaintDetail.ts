// One record: details, edit, AI suggestions, actions, approval gates, email previews.
import { api } from "../api";
import { currentUser } from "../session";
import type { Complaint, GateState, Lists, MasterData, Suggestion } from "../types";
import { badge, esc, formData, formatDate, options, toast, today } from "../ui";
import { complaintFields, similarHtml, toInput, wireLinkedDropdowns } from "./complaintForm";
import { stepTracker } from "./procedure";

interface Context {
  app: HTMLElement;
  master: MasterData;
  lists: Lists;
}

export async function renderDetail(app: HTMLElement, id: string): Promise<void> {
  const [complaint, master, lists] = await Promise.all([api.getComplaint(id), api.master(), api.lists()]);
  draw({ app, master, lists }, complaint);
}

const yesNo = (v: boolean | null) => (v === true ? "Yes" : v === false ? "No" : "Not known yet");
const dash = (v: string | null | undefined) => esc(v) || "–";

/** Responsible drop-down, grouped by department. */
function teamOptions(master: MasterData, selected = ""): string {
  const departments = [...new Set(master.team.map((t) => t.department))];
  return departments
    .map(
      (d) => `<optgroup label="${esc(d)}">${master.team
        .filter((t) => t.department === d)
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

function draw(ctx: Context, c: Complaint): void {
  const { app, master } = ctx;
  const closed = c.status === "Closed";
  const openActions = c.actions.filter((a) => a.status === "Open").length;
  const flags = [
    c.potential_recall ? "Potential recall" : "",
    c.return_expected ? "Return expected" : "",
    c.retained_sample ? "Retained sample checked" : "",
  ].filter(Boolean);

  app.innerHTML = `
    <a href="#/" class="back">← Back to dashboard</a>
    <div class="title-row">
      <h1>${esc(c.id)} ${badge(c.status)} ${badge(c.severity)}</h1>
      <div class="btn-row"><a class="btn btn-light" href="#/report/${esc(c.id)}">E04 report</a>
      ${closed ? "" : '<button id="edit-btn" class="btn btn-light">Edit</button>'}</div>
    </div>
    ${stepTracker(c)}

    <section class="panel" id="details">
      <dl class="details">
        <dt>Report type</dt><dd>${esc(c.report_type)}</dd>
        ${c.customer_id ? `<dt>Customer</dt><dd>${esc(c.customer_name)} (${esc(c.customer_id)})</dd>
        <dt>Contact</dt><dd>${esc(c.contact_name)} · ${esc(c.contact_email)}</dd>` : ""}
        <dt>Received / occurred</dt><dd>${formatDate(c.received_date)} / ${formatDate(c.occurred_on) || "–"} · entered ${c.source === "AI" ? "with AI" : "manually"}</dd>
        <dt>Product / sector</dt><dd>${dash(c.product_name)} ${c.product_code ? `(${esc(c.product_code)})` : ""} / ${dash(c.sector)}</dd>
        <dt>Batch</dt><dd>${dash(c.batch_number)}</dd>
        <dt>Invoice / our order</dt><dd>${dash(c.invoice_number)} / ${dash(c.our_order_number)}</dd>
        <dt>Customer order (PO)</dt><dd>${dash(c.customer_po)}</dd>
        <dt>Supplier / supplier PO</dt><dd>${dash(c.supplier_name)} / ${dash(c.supplier_po)}</dd>
        <dt>Quantity affected</dt><dd>${dash(c.quantity_affected)}</dd>
        <dt>Category / cause</dt><dd>${esc(c.category)} / ${esc(c.cause)}</dd>
        <dt>Human error</dt><dd>${yesNo(c.human_error)}</dd>
        <dt>Flags</dt><dd>${flags.length ? flags.map((f) => `<span class="badge">${esc(f)}</span>`).join(" ") : "–"}</dd>
        <dt>Problem</dt><dd>${esc(c.description)}</dd>
        <dt>Possible causes</dt><dd class="pre">${dash(c.possible_causes)}</dd>
        <dt>Root cause</dt><dd>${dash(c.root_cause)}</dd>
        <dt>Effectiveness check</dt><dd>${dash(c.effectiveness_check)} · ${esc(c.effectiveness_status)}</dd>
        <dt>Customer informed on</dt><dd>${formatDate(c.customer_informed_on) || "–"}</dd>
        <dt>Closure notes</dt><dd>${dash(c.closure_notes)}</dd>
        ${closed ? `<dt>Closed on</dt><dd>${formatDate(c.closed_on)} · final approval by ${esc(c.approved_by)}</dd>` : ""}
      </dl>
    </section>

    ${
      closed
        ? ""
        : `<section class="panel">
      <div class="title-row">
        <h2>AI suggestions</h2>
        <button id="suggest-btn" class="btn btn-light">Suggest causes &amp; actions with AI</button>
      </div>
      <div id="suggestions" class="muted">The AI proposes; you decide what to keep.</div>
    </section>`
    }

    <section class="panel">
      <h2>Corrective actions</h2>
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
                  ${a.action_taken ? `<br><small>${esc(a.action_taken)}</small>` : ""}</td>
              <td>${
                closed
                  ? ""
                  : `<button class="btn btn-small toggle-action" data-id="${a.id}" data-status="${a.status}">
                  ${a.status === "Open" ? "Mark done" : "Reopen"}</button>`
              }</td>
            </tr>`,
            )
            .join("")}
        </tbody>
      </table>
      ${
        closed
          ? ""
          : `<form id="action-form" class="inline-form">
          <select name="type">${options(ctx.lists.action_types, "Corrective action")}</select>
          <input name="description" placeholder="New action, e.g. Ask supplier for investigation" required minlength="3" />
          <select name="responsible" required><option value="">Responsible…</option>${teamOptions(master)}</select>
          <input type="date" name="due_date" min="${today()}" required />
          <button class="btn" type="submit">Add action</button>
        </form>`
      }
    </section>

    <section class="panel">
      <h2>Approvals</h2>
      <p class="muted">Each gate is signed in order: ${ctx.lists.approval_chain.join(" → ")}. A rejection sends it back to the start.</p>
      <div class="gates">
        ${gateHtml(c, "plan", "1. Action plan", closed)}
        ${gateHtml(c, "closure", "2. Closure", closed, openActions)}
      </div>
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

  app.querySelectorAll<HTMLButtonElement>(".toggle-action").forEach((btn) =>
    btn.addEventListener("click", () => {
      const markDone = btn.dataset.status === "Open";
      const taken = markDone ? prompt("What was done? (optional)") : "";
      if (taken === null) return; // user pressed Cancel
      update(
        api.updateAction(c.id, Number(btn.dataset.id), {
          status: markDone ? "Done" : "Open",
          ...(markDone ? { action_taken: taken } : {}),
        }),
        "Action updated.",
      );
    }),
  );

  app.querySelector<HTMLFormElement>("#action-form")?.addEventListener("submit", (e) => {
    e.preventDefault();
    const d = formData(e.target as HTMLFormElement);
    update(
      api.addAction(c.id, { type: d.type, description: d.description, responsible: d.responsible, due_date: d.due_date }),
      "Action added.",
    );
  });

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

  app.querySelector<HTMLButtonElement>("#edit-btn")?.addEventListener("click", () => showEdit(ctx, c));
  app.querySelector<HTMLButtonElement>("#suggest-btn")?.addEventListener("click", (e) =>
    loadSuggestions(ctx, c, e.target as HTMLButtonElement),
  );
  showSuggestions(ctx, c);
}

/** One approval gate: who signed, who is next, and sign buttons for that person. */
function gateHtml(c: Complaint, gate: "plan" | "closure", title: string, closed: boolean, openActions = 0): string {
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
              (m) => `<details class="mail"><summary><strong>${esc(m.kind)}</strong>${m.template ? ` <small class="muted">(template: ${esc(m.template)})</small>` : ""} · to ${esc(m.to)}
                ${m.cc ? ` · cc ${esc(m.cc)}` : ""}</summary>
                <pre><strong>Subject: ${esc(m.subject)}</strong>\n\n${esc(m.body)}</pre></details>`,
            )
            .join("")
        : "No emails for this record yet.";
  } catch (err) {
    if (emailBox) emailBox.textContent = (err as Error).message;
  }
}

// The last AI suggestion stays on screen while you add actions one by one.
let lastSuggestion: { id: string; s: Suggestion; added: Set<number> } | null = null;

async function loadSuggestions(ctx: Context, c: Complaint, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  button.textContent = "Thinking…";
  try {
    lastSuggestion = { id: c.id, s: await api.suggest(c.id), added: new Set() };
    showSuggestions(ctx, c);
  } catch (err) {
    toast((err as Error).message, "error");
  } finally {
    button.disabled = false;
    button.textContent = "Suggest causes & actions with AI";
  }
}

function showSuggestions(ctx: Context, c: Complaint): void {
  const box = ctx.app.querySelector<HTMLDivElement>("#suggestions");
  if (!box || !lastSuggestion || lastSuggestion.id !== c.id) return;
  const { s, added } = lastSuggestion;
  box.classList.remove("muted");
  box.innerHTML = `
    <p><strong>Possible causes:</strong></p>
    <ol>${s.possible_causes.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>
    <p>Most likely cause category: <strong>${esc(s.most_likely_cause)}</strong>
      <button class="btn btn-small" id="use-causes">Use these causes</button></p>
    <p><strong>Suggested corrective actions:</strong></p>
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

  box.querySelector("#use-causes")!.addEventListener("click", async () => {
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

function showEdit(ctx: Context, c: Complaint): void {
  const section = ctx.app.querySelector<HTMLElement>("#details")!;
  section.innerHTML = `
    <form id="edit-form" class="form">
      ${complaintFields(ctx.master, ctx.lists, c)}
      <div class="wide">
        <button class="btn" type="submit">Save changes</button>
        <button class="btn btn-light" type="button" id="cancel-edit">Cancel</button>
      </div>
    </form>`;
  const form = section.querySelector<HTMLFormElement>("#edit-form")!;
  wireLinkedDropdowns(form, ctx.master);
  section.querySelector("#cancel-edit")!.addEventListener("click", () => draw(ctx, c));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      draw(ctx, await api.updateComplaint(c.id, toInput(formData(form))));
      toast("Changes saved.");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
}
