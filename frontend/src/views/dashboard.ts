// Dashboard: numbers at the top, filters, and the complaints table.
import { api } from "../api";
import { STATUSES, type Complaint, type Stats } from "../types";
import { badge, esc, formatDate, options } from "../ui";

// Filters are kept in memory so they stay when you come back to the dashboard.
const filters = { q: "", type: "", status: "", category: "", severity: "", overdue: "" };

export async function renderDashboard(app: HTMLElement): Promise<void> {
  const [stats, lists] = await Promise.all([api.stats(), api.lists()]);
  app.innerHTML = `
    <section class="cards">
      <div class="card"><div class="card-num">${stats.total}</div><div>Total records</div><small>${Object.entries(stats.by_type).map(([t, n]) => `${esc(t)}: ${n}`).join(" · ")}</small></div>
      <div class="card card-open"><div class="card-num">${stats.open}</div><div>Open</div></div>
      <div class="card card-progress"><div class="card-num">${stats.in_progress}</div><div>In progress</div></div>
      <div class="card card-closed"><div class="card-num">${stats.closed}</div><div>Closed</div></div>
      <div class="card card-overdue"><div class="card-num">${stats.overdue_actions}</div><div>Overdue actions</div></div>
    </section>
    ${summary(stats)}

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

/** Summary boxes: records per year and type, and the most common causes. */
function summary(stats: Stats): string {
  const types = Object.keys(stats.by_type);
  const max = Math.max(1, ...Object.values(stats.by_cause));
  return `<section class="two-col summary">
    <div class="panel"><h2>Records per year</h2>
      <table class="table small"><thead><tr><th>Year</th>${types.map((t) => `<th>${esc(t)}</th>`).join("")}<th>Total</th></tr></thead>
      <tbody>${Object.entries(stats.by_year)
        .map(([y, row]) => `<tr><td>${y}</td>${types.map((t) => `<td>${row[t] ?? 0}</td>`).join("")}
          <td><strong>${Object.values(row).reduce((a, b) => a + b, 0)}</strong></td></tr>`)
        .join("")}</tbody></table></div>
    <div class="panel"><h2>Causes</h2>
      ${Object.entries(stats.by_cause)
        .map(([cause, n]) => `<div class="bar-row"><span>${esc(cause)}</span>
          <div class="bar"><div style="width:${(n / max) * 100}%"></div></div><strong>${n}</strong></div>`)
        .join("")}</div>
  </section>`;
}
