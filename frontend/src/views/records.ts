// Records page: every record with search and filters (the old dashboard table).
import { api } from "../api";
import { hasDraft } from "./complaintForm";
import { STATUSES, type Complaint } from "../types";
import { badge, esc, formatDate, options } from "../ui";

// Filters are kept in memory so they stay when you come back to the dashboard.
const filters = { q: "", type: "", status: "", category: "", severity: "", overdue: "" };

export async function renderRecords(app: HTMLElement): Promise<void> {
  const [stats, lists] = await Promise.all([api.stats(), api.lists()]);
  app.innerHTML = `
    <div class="page-head"><div><h1>Records</h1><p class="muted">Complaints, non-conformities and health &amp; safety events</p></div>
      <a href="#/new" class="btn">${hasDraft() ? "Continue draft record" : "+ New record"}</a></div>
    <section class="cards">
      <div class="card"><div class="card-num">${stats.total}</div><div>Total records</div><small>${Object.entries(stats.by_type).map(([t, n]) => `${esc(t)}: ${n}`).join(" · ")}</small></div>
      <div class="card card-open"><div class="card-num">${stats.open}</div><div>Open</div></div>
      <div class="card card-progress"><div class="card-num">${stats.in_progress}</div><div>In progress</div></div>
      <div class="card card-closed"><div class="card-num">${stats.closed}</div><div>Closed</div></div>
      <div class="card card-overdue"><div class="card-num">${stats.overdue_actions}</div><div>Overdue actions</div></div>
    </section>

    <form id="filters" class="filters">
      <input name="q" type="search" placeholder="Search number, customer, product, batch, invoice, text…" value="${esc(filters.q)}" />
      <select name="type"><option value="">All record types</option>${options(lists.report_types, filters.type)}</select>
      <select name="status"><option value="">All statuses</option>${options(STATUSES, filters.status)}</select>
      <select name="category"><option value="">All categories</option>${options(lists.categories, filters.category)}</select>
      <select name="severity"><option value="">All severities</option>${options(lists.severities, filters.severity)}</select>
      <label class="check"><input name="overdue" type="checkbox" ${filters.overdue ? "checked" : ""}/> Only overdue</label>
    </form>

    <table class="table">
      <thead><tr>
        <th>No.</th><th>Type</th><th>Received</th><th>Customer</th><th>Product / batch</th>
        <th>Category</th><th>Severity</th><th>Status</th><th>Actions</th>
      </tr></thead>
      <tbody id="rows"></tbody>
    </table>`;

  const form = app.querySelector<HTMLFormElement>("#filters")!;
  const reload = async () => {
    const fd = new FormData(form);
    filters.q = String(fd.get("q") ?? "");
    filters.type = String(fd.get("type") ?? "");
    filters.status = String(fd.get("status") ?? "");
    filters.category = String(fd.get("category") ?? "");
    filters.severity = String(fd.get("severity") ?? "");
    filters.overdue = fd.get("overdue") ? "true" : "";
    renderRows(app, await api.listComplaints(filters));
  };
  form.addEventListener("input", reload);
  form.addEventListener("submit", (e) => e.preventDefault());
  await reload();
}

function renderRows(app: HTMLElement, complaints: Complaint[]): void {
  const tbody = app.querySelector<HTMLTableSectionElement>("#rows");
  if (!tbody) return; // the user already left the dashboard
  if (complaints.length === 0) {
    tbody.innerHTML = `<tr><td colspan="9" class="empty">No complaints match these filters.</td></tr>`;
    return;
  }
  tbody.innerHTML = complaints
    .map((c) => {
      const open = c.actions.filter((a) => a.status === "Open").length;
      const actionsText = c.overdue_actions
        ? `<span class="overdue">${c.overdue_actions} overdue</span> / ${open} open`
        : `${open} open / ${c.actions.length}`;
      return `
      <tr class="${c.overdue_actions ? "row-overdue" : ""}" data-id="${esc(c.id)}">
        <td><a href="#/complaint/${esc(c.id)}">${esc(c.id)}</a>${c.source === "AI" ? ' <span class="ai-tag">AI</span>' : ""}</td>
        <td>${esc(c.report_type)}</td>
        <td>${formatDate(c.received_date)}</td>
        <td>${esc(c.customer_name) || "–"}</td>
        <td>${esc(c.product_name)}<br><small>${esc(c.batch_number)}</small></td>
        <td>${esc(c.category)}</td>
        <td>${badge(c.severity)}</td>
        <td>${badge(c.status)}</td>
        <td>${actionsText}</td>
      </tr>`;
    })
    .join("");
  tbody.querySelectorAll<HTMLTableRowElement>("tr[data-id]").forEach((row) =>
    row.addEventListener("click", () => (location.hash = `#/complaint/${row.dataset.id}`)),
  );
}

