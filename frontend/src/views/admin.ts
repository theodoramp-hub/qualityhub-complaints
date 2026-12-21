// Administration pages: Users, Settings and Master Data (with controlled documents).
import { api } from "../api";
import { canEditRecords, currentUser, isAdmin } from "../session";
import { makeDropZone } from "../attachments";
import type { ControlledDocument, EditableLists, FollowUpRules, Lists, Settings, TeamMember } from "../types";
import { badge, esc, formData, formatDate, options, pdfLink, toast, today } from "../ui";

export { isAdmin };

const adminNote = () =>
  isAdmin() ? "" : '<p class="muted">Only the web administrator can change this page.</p>';

// ---------------- Users ----------------
export async function renderUsers(app: HTMLElement): Promise<void> {
  const [users, lists] = await Promise.all([api.users(), api.lists()]);
  const admin = isAdmin();
  app.innerHTML = `
    <h1>Users</h1>
    <p class="muted">Only active people can sign in, be given actions or sign approvals.
      Each person has an <strong>access level</strong> (what they can see and change) and an
      <strong>approval role</strong> (where they sign: QA Admin → QA Manager → Director).</p>
    <section class="panel access-help"><h2>Access levels</h2><dl class="details">
      ${lists.access_levels.map((l) => `<dt>${esc(l)}</dt><dd>${esc(lists.access_help[l])}</dd>`).join("")}</dl></section>
    ${adminNote()}
    ${
      admin
        ? `<section class="panel"><h2>Add a user</h2>
      <form id="user-form" class="form form-4">
        <label>Work email <input name="email" type="email" required placeholder="name@company.com" /></label>
        <label>Name <input name="name" required minlength="3" /></label>
        <label>Job title <input name="title" /></label>
        <label>Department <select name="department" required>${options(lists.departments)}</select></label>
        <label>Access level <select name="access">${options(lists.access_levels, "User")}</select></label>
        <label>Approval role <select name="role">${options(lists.roles, "Staff")}</select></label>
        <div class="form-end"><button class="btn" type="submit">Add user</button></div>
      </form></section>`
        : ""
    }
    <table class="table">
      <thead><tr><th>Name</th><th>Job title</th><th>Department</th><th>Email</th><th>Access level</th><th>Approval role</th><th>Active</th></tr></thead>
      <tbody>${users.map((u) => userRow(u, lists, admin)).join("")}</tbody>
    </table>`;

  app.querySelector<HTMLFormElement>("#user-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const added = await api.addUser(formData(e.target as HTMLFormElement));
      toast(`${added.name} added.`);
      await renderUsers(app);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
  app.querySelectorAll<HTMLElement>("[data-email]").forEach((el) =>
    el.addEventListener("change", async () => {
      const value = el instanceof HTMLInputElement && el.type === "checkbox" ? el.checked : (el as HTMLSelectElement).value;
      try {
        await api.updateUser(el.dataset.email!, { [el.dataset.field!]: value });
        toast("Saved.");
      } catch (err) {
        toast((err as Error).message, "error");
        await renderUsers(app);
      }
    }),
  );
}

function userRow(u: TeamMember, lists: Lists, admin: boolean): string {
  const me = u.email === currentUser()?.email;
  const dis = admin ? "" : "disabled";
  return `<tr class="${u.active === false ? "muted" : ""}">
    <td>${esc(u.name)} ${me ? '<span class="badge">you</span>' : ""}</td>
    <td>${esc(u.title ?? "")}</td>
    <td><select data-email="${esc(u.email)}" data-field="department" ${dis}>${options(lists.departments, u.department)}</select></td>
    <td>${esc(u.email)}</td>
    <td><select data-email="${esc(u.email)}" data-field="access" ${dis}>${options(lists.access_levels, u.access ?? "User")}</select></td>
    <td><select data-email="${esc(u.email)}" data-field="role" ${dis}>${options(lists.roles, u.role)}</select></td>
    <td><input type="checkbox" data-email="${esc(u.email)}" data-field="active" ${u.active !== false ? "checked" : ""} ${dis || (me ? "disabled" : "")} /></td>
  </tr>`;
}

// ---------------- Settings ----------------
export async function renderSettings(app: HTMLElement): Promise<void> {
  const [s, lists, editable] = await Promise.all([api.settings(), api.lists(), api.editableLists()]);
  const dis = isAdmin() ? "" : "disabled";
  app.innerHTML = `
    <h1>Settings</h1>
    <p class="muted">Company details and rules used everywhere in the app. Passwords and keys are never shown here: they stay in the .env file.</p>
    ${adminNote()}
    <form id="settings-form" class="panel form">
      <h2 class="wide">Company</h2>
      <label>Company name <input name="company_name" value="${esc(s.company_name)}" required ${dis} /></label>
      <label>QA mailbox <input name="qa_mailbox" type="email" value="${esc(s.qa_mailbox)}" required ${dis} /></label>

      <h2 class="wide">Reminders for actions</h2>
      <label>Days before the due date <input name="reminder_days_before" type="number" min="1" max="60" value="${s.reminder_days_before}" ${dis} /></label>
      <label>Days after the due date (late) <input name="reminder_days_after" type="number" min="1" max="60" value="${s.reminder_days_after}" ${dis} /></label>
      <label class="check"><input name="reminder_on_due_date" type="checkbox" ${s.reminder_on_due_date ? "checked" : ""} ${dis} /> Also on the due date</label>
      <label>Copy the late reminder to <select name="late_reminder_cc_role" ${dis}>${options(lists.roles, s.late_reminder_cc_role)}</select></label>

      <h2 class="wide">Target days per severity class</h2>
      <p class="wide muted">Procedure D03 does not set these yet. Leave empty until QA decides.</p>
      ${lists.severities
        .map(
          (sev) => `<label>${esc(sev)} <input name="target_${esc(sev)}" type="number" min="1" max="365"
            value="${s.target_days[sev] ?? ""}" placeholder="not set" ${dis} /></label>`,
        )
        .join("")}

      <h2 class="wide">AI and emails</h2>
      <label class="check"><input name="ai_enabled" type="checkbox" ${s.ai_enabled ? "checked" : ""} ${dis} /> AI email reading and suggestions on</label>
      <label>Data source <input value="${esc(s.data_source ?? "")}" disabled /></label>
      <h2 class="wide">Who approves (new records)</h2>
      <p class="wide muted">Signed in this order. QA can still change it on each record before the first signature, e.g. when the QA Manager and the Director are the same person.</p>
      <fieldset class="cc-box"><legend>1. Action plan</legend>
        ${lists.approval_chain.map((r) => ccCheck(`plan_${r}`, r, s.approval_plan_roles?.includes(r) ?? true, dis)).join("")}
      </fieldset>
      <fieldset class="cc-box"><legend>2. Closure</legend>
        ${lists.approval_chain.map((r) => ccCheck(`closure_${r}`, r, s.approval_closure_roles?.includes(r) ?? true, dis)).join("")}
      </fieldset>

      <h2 class="wide">Always copy (cc) on emails</h2>
      <p class="wide muted">Added to every email to a customer or a supplier. Internal emails (assignments, reminders, approvals) are not changed.
        "Directors" = everyone with the app role Director on the Users page.</p>
      <fieldset class="cc-box"><legend>Emails to customers</legend>
        ${ccCheck("customer_cc_sales_person", "The customer's sales person (SAP customer card)", s.customer_cc_sales_person, dis)}
        ${ccCheck("customer_cc_directors", "Directors", s.customer_cc_directors, dis)}
        ${ccCheck("customer_cc_qa_mailbox", "The QA mailbox", s.customer_cc_qa_mailbox, dis)}
        <label>Other addresses (separate with ;) <input name="customer_cc_extra" value="${esc(s.customer_cc_extra ?? "")}" ${dis} /></label>
      </fieldset>
      <fieldset class="cc-box"><legend>Emails to suppliers</legend>
        ${ccCheck("supplier_cc_sales_person", "The sales person of the record's customer", s.supplier_cc_sales_person, dis)}
        ${ccCheck("supplier_cc_directors", "Directors", s.supplier_cc_directors, dis)}
        ${ccCheck("supplier_cc_qa_mailbox", "The QA mailbox", s.supplier_cc_qa_mailbox, dis)}
        <label>Other addresses (separate with ;) <input name="supplier_cc_extra" value="${esc(s.supplier_cc_extra ?? "")}" ${dis} /></label>
      </fieldset>

      <label class="wide">Email signature <textarea name="email_signature" rows="3" ${dis}>${esc(s.email_signature)}</textarea></label>
      ${isAdmin() ? '<button class="btn wide" type="submit">Save settings</button>' : ""}
    </form>
    ${followUpPanel(s)}
    ${listsPanel(editable)}`;
  wireFollowUps(app);
  wireLists(app, editable);

  app.querySelector<HTMLFormElement>("#settings-form")!.addEventListener("submit", async (e) => {
    e.preventDefault();
    const form = e.target as HTMLFormElement;
    const d = formData(form);
    const target: Record<string, number | null> = {};
    lists.severities.forEach((sev) => (target[sev] = d[`target_${sev}`] ? Number(d[`target_${sev}`]) : null));
    try {
      await api.saveSettings({
        company_name: d.company_name,
        qa_mailbox: d.qa_mailbox,
        reminder_days_before: Number(d.reminder_days_before),
        reminder_days_after: Number(d.reminder_days_after),
        reminder_on_due_date: d.reminder_on_due_date === "on",
        late_reminder_cc_role: d.late_reminder_cc_role,
        target_days: target,
        ai_enabled: d.ai_enabled === "on",
        email_signature: d.email_signature,
        customer_cc_sales_person: d.customer_cc_sales_person === "on",
        customer_cc_directors: d.customer_cc_directors === "on",
        customer_cc_qa_mailbox: d.customer_cc_qa_mailbox === "on",
        customer_cc_extra: d.customer_cc_extra ?? "",
        approval_plan_roles: lists.approval_chain.filter((r) => d[`plan_${r}`] === "on"),
        approval_closure_roles: lists.approval_chain.filter((r) => d[`closure_${r}`] === "on"),
        supplier_cc_sales_person: d.supplier_cc_sales_person === "on",
        supplier_cc_directors: d.supplier_cc_directors === "on",
        supplier_cc_qa_mailbox: d.supplier_cc_qa_mailbox === "on",
        supplier_cc_extra: d.supplier_cc_extra ?? "",
      });
      toast("Settings saved.");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
}

function ccCheck(name: string, label: string, on: boolean, dis: string): string {
  return `<label class="check"><input name="${name}" type="checkbox" ${on !== false ? "checked" : ""} ${dis} /> ${esc(label)}</label>`;
}

// Drop-down lists the administrator can change. Lists from SAP (customers, products,
// batches, suppliers) are not here: they change only by a new SAP import.
/** Follow-up rules: the Administrator or the QA Manager (her rule, 21 Dec). */
const canSetFollowUps = () => isAdmin() || currentUser()?.role === "QA Manager";

function followUpPanel(s: Settings): string {
  const dis = canSetFollowUps() ? "" : "disabled";
  const num = (name: keyof FollowUpRules, label: string, v: number | undefined, max = 60) =>
    `<label>${label} <input name="${name}" type="number" min="1" max="${max}" value="${v ?? 3}" ${dis} /></label>`;
  return `<form id="followup-form" class="panel form">
    <h2 class="wide">Follow-up rules (replies from outside)</h2>
    <p class="wide muted">When someone sends an email to a supplier, customer or other company and ticks "Wait for a reply",
      the app waits this many days. With no reply, the sender is reminded automatically (internal email + dashboard) and
      gets a draft reminder to send. The Administrator or the QA Manager can change these rules.</p>
    ${num("followup_supplier_days", "Days to wait for a supplier", s.followup_supplier_days)}
    ${num("followup_customer_days", "Days to wait for a customer", s.followup_customer_days)}
    ${num("followup_other_days", "Days to wait for others (contractors, companies)", s.followup_other_days)}
    ${num("followup_repeat_days", "After a reminder, wait again (days)", s.followup_repeat_days)}
    ${num("followup_escalate_after", "Copy the QA Manager after this many reminders", s.followup_escalate_after, 10)}
    ${dis ? "" : '<button class="btn wide" type="submit">Save follow-up rules</button>'}
  </form>`;
}

function wireFollowUps(app: HTMLElement): void {
  app.querySelector<HTMLFormElement>("#followup-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = formData(e.target as HTMLFormElement);
    try {
      await api.saveFollowUpRules({
        followup_supplier_days: Number(d.followup_supplier_days),
        followup_customer_days: Number(d.followup_customer_days),
        followup_other_days: Number(d.followup_other_days),
        followup_repeat_days: Number(d.followup_repeat_days),
        followup_escalate_after: Number(d.followup_escalate_after),
      });
      toast("Follow-up rules saved.");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
}

function listsPanel(editable: EditableLists): string {
  const dis = isAdmin() ? "" : "disabled";
  const boxes = Object.entries(editable)
    .map(
      ([key, l]) => `<label>${esc(l.label)}
        <textarea name="${esc(key)}" rows="${Math.min(12, Math.max(4, l.values.length + 1))}" ${l.from_sap ? "disabled" : dis}>${esc(l.values.join("\n"))}</textarea>
        <small class="muted">${
          l.from_sap
            ? "Comes from SAP (customer BP Properties). Change it in SAP, then import again."
            : l.locked.length ? `Must stay: ${l.locked.map(esc).join(", ")}.` : "&nbsp;"
        }</small>
      </label>`,
    )
    .join("");
  return `
    <form id="lists-form" class="panel form">
      <h2 class="wide">Drop-down lists</h2>
      <p class="wide muted">One value per line. Removed values stay on old records; they are only no longer offered for new ones.
        Not editable here: report types (they set the CC/NC/HS numbering), the approval chain, roles and access levels,
        and everything that comes from SAP (customers, products, suppliers, batches).</p>
      ${boxes}
      ${
        isAdmin()
          ? `<div class="wide row"><button class="btn" type="submit">Save lists</button>
             <button class="btn btn-light" type="button" id="lists-reset">Restore the original lists</button></div>`
          : ""
      }
    </form>`;
}

function wireLists(app: HTMLElement, editable: EditableLists): void {
  const form = app.querySelector<HTMLFormElement>("#lists-form");
  if (!form || !isAdmin()) return;
  const save = async (data: Record<string, string[]>, message: string) => {
    try {
      const saved = await api.saveEditableLists(data);
      Object.entries(saved).forEach(([key, l]) => {
        const box = form.querySelector<HTMLTextAreaElement>(`textarea[name="${key}"]`);
        if (box) box.value = l.values.join("\n");
      });
      toast(message);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const data: Record<string, string[]> = {};
    Object.keys(editable).filter((key) => !editable[key].from_sap).forEach((key) => {
      const box = form.querySelector<HTMLTextAreaElement>(`textarea[name="${key}"]`)!;
      data[key] = box.value.split("\n").map((v) => v.trim()).filter(Boolean);
    });
    save(data, "Lists saved. New records use them now.");
  });
  form.querySelector("#lists-reset")!.addEventListener("click", () => {
    if (!confirm("Put all drop-down lists back to the original values?")) return;
    const data: Record<string, string[]> = {};
    Object.entries(editable).forEach(([key, l]) => { if (!l.from_sap) data[key] = l.default; });
    save(data, "Original lists restored.");
  });
}

// ---------------- Master Data ----------------
const TABS = ["Overview", "Customers", "Products", "Suppliers", "Sales", "Purchases", "Batches", "Controlled documents"] as const;
let tab: (typeof TABS)[number] = "Overview";

export async function renderMasterData(app: HTMLElement): Promise<void> {
  app.innerHTML = `
    <h1>Master data</h1>
    <p class="muted">The reference data behind every record: customers, products, batches and suppliers from SAP
      (fake demo data here), and the controlled documents (procedures, forms, registers) with their versions.</p>
    <nav class="tabs">${TABS.map((t) => `<button class="tab ${t === tab ? "active" : ""}" data-tab="${t}">${t}</button>`).join("")}</nav>
    <div id="tab-body"><p class="muted">Loading…</p></div>`;
  app.querySelectorAll<HTMLButtonElement>(".tab").forEach((b) =>
    b.addEventListener("click", () => {
      tab = b.dataset.tab as typeof tab;
      void renderMasterData(app);
    }),
  );
  const body = app.querySelector<HTMLDivElement>("#tab-body")!;
  if (tab === "Overview") await overview(body);
  else if (tab === "Controlled documents") await docsTab(body);
  else await dataTab(body, tab.toLowerCase());
}

async function overview(body: HTMLElement): Promise<void> {
  const m = await api.masterSummary();
  const card = (title: string, num: number, text: string) =>
    `<div class="card md-card"><h3>${title} ${badge("Loaded")}</h3><p><strong>${num}</strong> ${text}</p>
     <small>Source: ${esc(m.source)} · loaded ${formatDate(m.loaded_at)} ${esc(m.loaded_at.slice(11, 16))}</small></div>`;
  body.innerHTML = `<section class="md-cards">
    ${card("Customers", m.customers, "customers with contact and sales person")}
    ${card("Products", m.products, "products with market sector")}
    ${card("Batches", m.batches, "batches received from suppliers")}
    ${card("Suppliers", m.suppliers, "suppliers")}
    ${card("Sales lines", m.sales_lines, "invoice lines with batch (who bought which batch)")}
    ${card("Controlled documents", m.documents, "procedures, forms and registers")}
  </section>
  ${isAdmin() ? `<section class="panel"><h2>Import from SAP</h2>
    <ol class="steps">
      <li>In SAP (Query Manager) or Excel (Get Data → From SQL Server), run the 5 QualityHub queries:
        <strong>Sales deliveries</strong>, <strong>Supplier receipts</strong>, <strong>Item master</strong>,
        <strong>Batch traceability</strong>, <strong>Customer sectors</strong>. The SQL is in the project folder <code>backend/sap/queries</code>.</li>
      <li>Save each result as Excel (.xlsx) or CSV.</li>
      <li>Drop all 5 files here together. The app finds which file is which by its columns.</li>
    </ol>
    <label class="dropzone" id="sap-drop">Drop the SAP files here, or click to choose
      <input type="file" id="sap-files" multiple accept=".xlsx,.xlsm,.csv" hidden></label>
    <div id="sap-result"></div>
    <p class="muted small">The data is saved on this computer only (backend/data/local), never on GitHub.
      Next step (with a read-only SQL user from IT): a "Refresh from SAP" button that runs the same queries directly.</p>
    ${m.source.startsWith("SAP") ? '<button class="btn btn-light btn-small" id="sap-reset">Go back to the fake demo data</button>' : ""}
  </section>` : `<p class="muted">Only the web administrator can import SAP data.</p>`}`;

  const result = body.querySelector<HTMLElement>("#sap-result");
  const send = async (files: File[]) => {
    if (!files.length || !result) return;
    result.innerHTML = '<p class="muted">Importing…</p>';
    try {
      const r = await api.importSap(files);
      result.innerHTML = `<p class="ok-text">Imported: ${Object.entries(r.counts).map(([k, n]) => `${esc(k)} ${n} rows`).join(" · ")}</p>
        ${r.warnings.map((w) => `<p class="note">${esc(w)}</p>`).join("")}`;
      toast("SAP data imported.");
      setTimeout(() => void overview(body), 2500);
    } catch (err) {
      result.innerHTML = `<p class="note">${esc((err as Error).message)}</p>`;
    }
  };
  const zone = body.querySelector<HTMLElement>("#sap-drop");
  if (zone) makeDropZone(zone, (f) => void send(f));
  body.querySelector<HTMLInputElement>("#sap-files")?.addEventListener("change", (e) =>
    void send(Array.from((e.target as HTMLInputElement).files ?? [])));
  body.querySelector("#sap-reset")?.addEventListener("click", async () => {
    if (!confirm("Use the fake demo data again? The imported file is kept as a backup.")) return;
    await api.resetSap();
    toast("Back to the fake demo data.");
    await overview(body);
  });
}

async function dataTab(body: HTMLElement, name: string): Promise<void> {
  const rows = await api.masterTable(name);
  if (!rows.length) {
    body.innerHTML = '<p class="muted">No rows.</p>';
    return;
  }
  const cols = Object.keys(rows[0]).filter((k) => !["sectors"].includes(k));
  body.innerHTML = `<p class="muted">${rows.length} rows</p><div class="scroll"><table class="table small">
    <thead><tr>${cols.map((c) => `<th>${esc(c.replaceAll("_", " "))}</th>`).join("")}</tr></thead>
    <tbody>${rows.map((r) => `<tr>${cols.map((c) => `<td>${esc(r[c])}</td>`).join("")}</tr>`).join("")}</tbody>
  </table></div>`;
}

async function docsTab(body: HTMLElement): Promise<void> {
  const [docs, users] = await Promise.all([api.documents(), api.users()]);
  const names = users.filter((u) => u.active !== false).map((u) => u.name);
  body.innerHTML = `
    <p class="muted">Reports and pages print their header (number, title, version, issue date) from this list,
      so a new version is entered once. Issuing a new version keeps the history.
      Uploaded PDFs stay on this computer (never on GitHub); the demo shows fake sample PDFs.</p>
    ${docs.map(docCard).join("")}
    ${
      canEditRecords()
        ? `<section class="panel"><h2>Add a document or issue a new version</h2>
      <form id="doc-form" class="form form-4">
        <label>Doc. no. <input name="number" required placeholder="e.g. D03" /></label>
        <label>Kind <select name="kind">${options(["Procedure", "Form", "Register"])}</select></label>
        <label class="span-2">Title <input name="title" required minlength="3" /></label>
        <label>Version <input name="version" required placeholder="e.g. 10" /></label>
        <label>Issue date <input name="issue_date" type="date" value="${today()}" required /></label>
        <label>Status <select name="status">${options(["Current", "Withdrawn"])}</select></label>
        <label>Author <select name="author">${options(names)}</select></label>
        <label>Reviewer <select name="reviewer">${options(names)}</select></label>
        <label>Approver <select name="approver">${options(names)}</select></label>
        <label class="span-2">Change / reason <input name="change" required minlength="3" /></label>
        <div class="form-end"><button class="btn" type="submit">Save document</button></div>
      </form></section>`
        : ""
    }`;
  body.querySelectorAll<HTMLButtonElement>(".doc-new-version").forEach((b) =>
    b.addEventListener("click", () => {
      const d = docs.find((x) => x.number === b.dataset.number)!;
      const form = body.querySelector<HTMLFormElement>("#doc-form")!;
      for (const k of ["number", "kind", "title", "author", "reviewer", "approver"] as const)
        (form.elements.namedItem(k) as HTMLInputElement).value = d[k];
      (form.elements.namedItem("version") as HTMLInputElement).focus();
    }),
  );
  body.querySelectorAll<HTMLInputElement>(".upload-pdf input").forEach((input) =>
    input.addEventListener("change", async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        await api.uploadDocumentPdf(input.dataset.number!, input.dataset.version!, file);
        toast(`PDF saved for ${input.dataset.number} v${input.dataset.version}. It stays on this computer only.`);
        await docsTab(body);
      } catch (err) {
        toast((err as Error).message, "error");
      }
    }),
  );
  body.querySelector<HTMLFormElement>("#doc-form")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    try {
      const saved = await api.saveDocument(formData(e.target as HTMLFormElement));
      toast(`${saved.number} version ${saved.version} saved.`);
      await docsTab(body);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
}

const pdfTag = (src?: string) =>
  src === "uploaded" ? '<span class="badge badge-current">PDF uploaded</span>'
    : src === "sample" ? '<span class="badge">sample PDF</span>' : '<span class="muted small">no PDF</span>';

function pdfCell(d: ControlledDocument, version: string, src?: string): string {
  return `${src ? pdfLink(d.number, "View", version, "btn btn-small btn-light") : ""} ${pdfTag(src)}
    ${canEditRecords() ? `<label class="btn btn-small btn-light upload-pdf">Upload PDF
      <input type="file" accept="application/pdf" hidden data-number="${esc(d.number)}" data-version="${esc(version)}"></label>` : ""}`;
}

function docCard(d: ControlledDocument): string {
  return `<section class="panel doc">
    <div class="title-row"><h2>${esc(d.number)} · ${esc(d.title)} ${badge(d.status)}</h2>
      ${canEditRecords() ? `<button class="btn btn-small btn-light doc-new-version" data-number="${esc(d.number)}">New version</button>` : ""}</div>
    <p>${esc(d.kind)} · Version <strong>${esc(d.version)}</strong> · Issued ${formatDate(d.issue_date)}</p>
    <p class="muted">Author: ${esc(d.author)} · Reviewer: ${esc(d.reviewer)} · Approver: ${esc(d.approver)}</p>
    <div class="btn-row">${d.pdf ? pdfLink(d.number, `Open full document (v${d.version})`) : ""} ${pdfTag(d.pdf)}</div>
    <details><summary>Revision history and PDFs (${d.history.length})</summary>
      <table class="table small"><thead><tr><th>Version</th><th>Date</th><th>Change</th><th>PDF</th></tr></thead>
      <tbody>${d.history.map((h) => `<tr><td>${esc(h.version)}</td><td>${formatDate(h.date)}</td><td>${esc(h.change)}</td>
        <td>${pdfCell(d, h.version, h.pdf)}</td></tr>`).join("")}</tbody></table>
    </details>
  </section>`;
}
