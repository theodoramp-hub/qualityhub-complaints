// Administration pages: Users, Settings and Master Data (with controlled documents).
import { api } from "../api";
import { currentUser } from "../session";
import type { ControlledDocument, Lists, TeamMember } from "../types";
import { badge, esc, formData, formatDate, options, toast, today } from "../ui";

const ADMIN_ROLES = ["QA Admin", "QA Manager", "Director"];
export const isAdmin = () => ADMIN_ROLES.includes(currentUser()?.role ?? "");

const adminNote = () =>
  isAdmin() ? "" : '<p class="muted">Only administrators (QA Admin, QA Manager, Director) can change this page.</p>';

// ---------------- Users ----------------
export async function renderUsers(app: HTMLElement): Promise<void> {
  const [users, lists] = await Promise.all([api.users(), api.lists()]);
  const admin = isAdmin();
  app.innerHTML = `
    <h1>Users</h1>
    <p class="muted">Only active people can sign in, be given actions or sign approvals.
      The app role decides who approves: QA Admin → QA Manager → Director.</p>
    ${adminNote()}
    ${
      admin
        ? `<section class="panel"><h2>Add a user</h2>
      <form id="user-form" class="form form-4">
        <label>Work email <input name="email" type="email" required placeholder="name@company.com" /></label>
        <label>Name <input name="name" required minlength="3" /></label>
        <label>Job title <input name="title" /></label>
        <label>Department <select name="department" required>${options(lists.departments)}</select></label>
        <label>App role <select name="role">${options(lists.roles, "Staff")}</select></label>
        <div class="form-end"><button class="btn" type="submit">Add user</button></div>
      </form></section>`
        : ""
    }
    <table class="table">
      <thead><tr><th>Name</th><th>Job title</th><th>Department</th><th>Email</th><th>App role</th><th>Active</th></tr></thead>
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
    <td><select data-email="${esc(u.email)}" data-field="role" ${dis}>${options(lists.roles, u.role)}</select></td>
    <td><input type="checkbox" data-email="${esc(u.email)}" data-field="active" ${u.active !== false ? "checked" : ""} ${dis || (me ? "disabled" : "")} /></td>
  </tr>`;
}

// ---------------- Settings ----------------
export async function renderSettings(app: HTMLElement): Promise<void> {
  const [s, lists] = await Promise.all([api.settings(), api.lists()]);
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
      <label class="wide">Email signature <textarea name="email_signature" rows="3" ${dis}>${esc(s.email_signature)}</textarea></label>
      ${isAdmin() ? '<button class="btn wide" type="submit">Save settings</button>' : ""}
    </form>`;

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
      });
      toast("Settings saved.");
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
}

// ---------------- Master Data ----------------
const TABS = ["Overview", "Customers", "Products", "Suppliers", "Sales", "Purchases", "Controlled documents"] as const;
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
  <p class="muted">Company version: these load from the SAP SQL queries ("Refresh from SAP") or from Excel exports kept on this PC only.</p>`;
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
      so a new version is entered once. Issuing a new version keeps the history.</p>
    ${docs.map(docCard).join("")}
    ${
      isAdmin()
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

function docCard(d: ControlledDocument): string {
  return `<section class="panel doc">
    <div class="title-row"><h2>${esc(d.number)} · ${esc(d.title)} ${badge(d.status)}</h2>
      ${isAdmin() ? `<button class="btn btn-small btn-light doc-new-version" data-number="${esc(d.number)}">New version</button>` : ""}</div>
    <p>${esc(d.kind)} · Version <strong>${esc(d.version)}</strong> · Issued ${formatDate(d.issue_date)}</p>
    <p class="muted">Author: ${esc(d.author)} · Reviewer: ${esc(d.reviewer)} · Approver: ${esc(d.approver)}</p>
    <details><summary>Revision history (${d.history.length})</summary>
      <table class="table small"><thead><tr><th>Version</th><th>Date</th><th>Change</th></tr></thead>
      <tbody>${d.history.map((h) => `<tr><td>${esc(h.version)}</td><td>${formatDate(h.date)}</td><td>${esc(h.change)}</td></tr>`).join("")}</tbody></table>
    </details>
  </section>`;
}
