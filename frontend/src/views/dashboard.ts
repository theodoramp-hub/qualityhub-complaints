// Dashboard: what needs attention today. KPI cards, records needing attention,
// the signed-in person's own actions and approvals, a 12-month trend, top causes, data status.
import { api } from "../api";
import { hasDraft } from "./complaintForm";
import { canEditRecords, currentUser } from "../session";
import type { Action, Complaint, GateState, MasterSummary, TeamMember } from "../types";
import { esc, formatDate, options } from "../ui";
import { icon, type IconName } from "../icons";

const filters = { year: String(new Date().getFullYear()), department: "", responsible: "" };
const DAY = 86_400_000;
const todayMid = () => new Date(new Date().toDateString()).getTime();
const daysTo = (iso: string) => Math.round((new Date(iso + "T00:00:00").getTime() - todayMid()) / DAY);

/** The gate waiting for a signature, if any: action plan first, then closure. */
function waitingGate(c: Complaint): { gate: string; state: GateState } | null {
  if (c.status === "Closed") return null;
  if (c.actions.length && !c.plan_gate.approved) return { gate: "Action plan", state: c.plan_gate };
  if (c.plan_gate.approved && c.actions.length && c.actions.every((a) => a.status !== "Open") && !c.closure_gate.approved)
    return { gate: "Closure", state: c.closure_gate };
  return null;
}

const priority = (sev: string) =>
  sev === "Critical deviation" ? ["High", "p-high"] : sev === "Deviation" ? ["Medium", "p-med"] : ["Low", "p-low"];

function dueLabel(iso: string): string {
  const d = daysTo(iso);
  if (d < 0) return `<span class="due due-late">${-d} day${d === -1 ? "" : "s"} overdue</span>`;
  if (d === 0) return '<span class="due due-today">Today</span>';
  if (d === 1) return '<span class="due due-soon">Tomorrow</span>';
  return `<span class="due due-later">${formatDate(iso)}</span>`;
}

export async function renderDashboard(app: HTMLElement): Promise<void> {
  const [all, master, summary] = await Promise.all([api.listComplaints({}), api.master(), api.masterSummary()]);
  const years = [...new Set(all.map((c) => c.received_date.slice(0, 4)))].sort().reverse();
  const departments = [...new Set(master.team.map((t) => t.department))].sort();
  app.innerHTML = `
    <div class="page-head">
      <div><h1>Complaints, Non-conformities &amp; H&amp;S dashboard <span class="pill">${esc(summary.source)}</span></h1>
        <p class="muted">Overview and priorities</p></div>
      <a href="#/new" class="btn btn-big">${hasDraft() ? "Continue draft record" : "+ New record"}</a>
    </div>
    <form id="dash-filters" class="dash-filters">
      <label>Period <select name="year"><option value="">All years</option>${options(years, filters.year)}</select></label>
      <label>Department <select name="department"><option value="">All</option>${options(departments, filters.department)}</select></label>
      <label>Responsible <select name="responsible"><option value="">All</option>${options(master.team.map((t) => t.name).sort(), filters.responsible)}</select></label>
    </form>
    <div id="dash-body"></div>`;
  const form = app.querySelector<HTMLFormElement>("#dash-filters")!;
  const draw = () => {
    const fd = new FormData(form);
    filters.year = String(fd.get("year") ?? "");
    filters.department = String(fd.get("department") ?? "");
    filters.responsible = String(fd.get("responsible") ?? "");
    const body = app.querySelector<HTMLElement>("#dash-body");
    if (body) body.innerHTML = dashBody(applyFilters(all, master.team), all, summary);
  };
  form.addEventListener("change", draw);
  draw();
}

function applyFilters(all: Complaint[], team: TeamMember[]): Complaint[] {
  const inDept = new Set(team.filter((t) => t.department === filters.department).map((t) => t.name));
  return all.filter((c) =>
    (!filters.year || c.received_date.startsWith(filters.year)) &&
    (!filters.department || c.actions.some((a) => inDept.has(a.responsible))) &&
    (!filters.responsible || c.actions.some((a) => a.responsible === filters.responsible)));
}

function dashBody(records: Complaint[], all: Complaint[], summary: MasterSummary): string {
  const me = currentUser()!;
  const open = records.filter((c) => c.status !== "Closed");
  const overdue = records.reduce((n, c) => n + c.overdue_actions, 0);
  const waiting = records.map((c) => ({ c, w: waitingGate(c) })).filter((x) => x.w);
  const qaWait = waiting.filter((x) => x.w!.state.next_role === "QA Admin" || x.w!.state.next_role === "QA Manager").length;
  const dirWait = waiting.filter((x) => x.w!.state.next_role === "Director").length;
  const month = new Date().toISOString().slice(0, 7);
  const closedMonth = all.filter((c) => c.closed_on?.startsWith(month)).length;

  const attention = open
    .flatMap((c) => c.actions.filter((a) => a.status === "Open").map((a) => ({ c, a })))
    .sort((x, y) => x.a.due_date.localeCompare(y.a.due_date))
    .slice(0, 6);

  type Mine = { c: Complaint; a?: Action; text: string; due?: string };
  const myActions: Mine[] = open
    .flatMap((c) => c.actions.filter((a) => a.status === "Open" && a.responsible === me.name)
      .map((a) => ({ c, a, text: a.description, due: a.due_date })))
    .sort((x, y) => x.due!.localeCompare(y.due!));
  const myApprovals: Mine[] = waiting.filter((x) => x.w!.state.next_role === me.role)
    .map((x) => ({ c: x.c, text: `Approve the ${x.w!.gate.toLowerCase()}` }));
  // External emails waiting for a reply: QA sees all, others their own (her rule, 21 Dec).
  const qaView = canEditRecords();
  // Severity suggested by the AI and not yet confirmed: a task for QA.
  if (qaView) {
    myApprovals.push(...open.filter((c) => !c.severity_confirmed_by)
      .map((c) => ({ c, text: c.severity_ai ? `Confirm the severity (AI: ${c.severity_ai})` : "Set and confirm the severity" })));
  }
  const replies = open
    .flatMap((c) => (c.follow_ups ?? []).filter((f) => f.status === "Waiting" && (qaView || f.owner === me.name)).map((f) => ({ c, f })))
    .sort((x, y) => x.f.reply_by.localeCompare(y.f.reply_by));
  const dueReplies = replies.filter((x) => x.f.is_due).length;
  window.dispatchEvent(new CustomEvent("my-count", { detail: myActions.length + myApprovals.length + dueReplies }));
  const myList = (items: Mine[], empty: string, tag: string) => items.map((m) => `<a class="my-item" href="#/complaint/${esc(m.c.id)}">
      <span class="box"></span><span>${esc(m.text)}<br><small class="muted">${esc(m.c.id)} · ${esc(m.c.product_name || m.c.report_type)}</small></span>
      ${m.due ? dueLabel(m.due) : `<span class="due due-soon">${tag}</span>`}</a>`).join("") || `<p class="empty">${empty}</p>`;

  const kpi = (ico: IconName, cls: string, label: string, n: number, href = "#/records") =>
    `<a class="kpi ${cls}" href="${href}"><span class="kpi-ico">${icon(ico)}</span>
      <span><span class="kpi-label">${label}</span><span class="kpi-num">${n}</span></span></a>`;

  return `
    <section class="kpis">
      ${kpi("doc", "k-teal", "Open records", open.length)}
      ${kpi("alert", "k-red", "Overdue actions", overdue)}
      ${kpi("user", "k-amber", "QA approval", qaWait)}
      ${kpi("users", "k-purple", "Director approval", dirWait)}
      ${kpi("check", "k-green", "Closed this month", closedMonth)}
    </section>

    <section class="dash-grid">
      <div class="panel">
        <h2 class="h-ico">${icon("target")} Needs attention</h2>
        <table class="table dash-table"><thead><tr><th>Record</th><th>Customer</th><th>Item / batch</th>
          <th>Priority</th><th>Next action</th><th>Due</th></tr></thead><tbody>
          ${attention.map(({ c, a }) => {
            const [p, pc] = priority(c.severity);
            return `<tr><td><a href="#/complaint/${esc(c.id)}"><strong>${esc(c.id)}</strong></a></td>
              <td>${esc(c.customer_name) || `<span class="muted">${esc(c.report_type)}</span>`}</td>
              <td>${esc(c.product_name) || "–"}${c.batch_number ? ` / ${esc(c.batch_number)}` : ""}</td>
              <td><span class="prio ${pc}">${p}</span></td><td>${esc(a.description)}</td><td>${dueLabel(a.due_date)}</td></tr>`;
          }).join("") || '<tr><td colspan="6" class="empty">Nothing open. Well done.</td></tr>'}
        </tbody></table>
      </div>
      <div class="my-col">
        <div class="panel">
          <h2 class="h-ico">${icon("list")} My actions <span class="count">${myActions.length}</span></h2>
          ${myList(myActions, "No open actions for you.", "")}
        </div>
        <div class="panel">
          <h2 class="h-ico">${icon("mail")} Waiting for replies <span class="count">${replies.length}</span>
            ${dueReplies ? `<span class="overdue">${dueReplies} to chase</span>` : ""}</h2>
          ${replies.map(({ c, f }) => `<a class="my-item" href="#/complaint/${esc(c.id)}">
              <span class="box"></span><span>${esc({ supplier: "Supplier", customer: "Customer", other: "Other" }[f.kind])} reply
              <br><small class="muted">${esc(c.id)} · ${esc(f.to)}${qaView && f.owner !== me.name ? ` · ${esc(f.owner)}` : ""}</small></span>
              ${f.is_due ? '<span class="due due-late">Send reminder</span>' : `<span class="due due-soon">by ${formatDate(f.reply_by)}</span>`}</a>`).join("")
            || '<p class="empty">No emails waiting for a reply.</p>'}
        </div>
        <div class="panel">
          <h2 class="h-ico">${icon("shield")} My approvals <span class="count">${myApprovals.length}</span></h2>
          ${myList(myApprovals, ["QA Admin", "QA Manager", "Director"].includes(me.role)
            ? "Nothing waiting for your signature." : "You do not sign approvals.", me.role)}
        </div>
      </div>
    </section>

    <section class="dash-grid2">
      <div class="panel"><h2 class="h-ico">${icon("trend")} Opened vs closed <span class="legend">
        <i class="l-open"></i>Opened <i class="l-closed"></i>Closed</span></h2>${trendChart(all)}</div>
      <div class="panel"><h2 class="h-ico">${icon("bars")} Main causes</h2>${causeBars(records)}</div>
    </section>

    <section class="panel data-bar">
      ${icon("db")} <span>Last data load: <strong>${formatDate(summary.loaded_at)} ${esc(summary.loaded_at.slice(11, 16))}</strong>
        <span class="muted">(${esc(summary.source)})</span></span>
      ${[["Customers", summary.customers], ["Products", summary.products], ["Batches", summary.batches],
         ["Sales", summary.sales_lines], ["Purchases", summary.purchase_lines], ["Suppliers", summary.suppliers]]
        .map(([l, n]) => `<span class="data-ok" title="${n} rows">${icon("check")} ${l}</span>`).join("")}
      <a href="#/master-data" class="small">Master data →</a>
    </section>`;
}

/** Last 12 months: records opened (received) and closed, as two lines. */
function trendChart(all: Complaint[]): string {
  const now = new Date();
  const months = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 11 + i, 1);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  });
  const opened = months.map((m) => all.filter((c) => c.received_date.startsWith(m)).length);
  const closed = months.map((m) => all.filter((c) => c.closed_on?.startsWith(m)).length);
  const W = 560, H = 190, P = 28;
  const max = Math.max(1, ...opened, ...closed);
  const x = (i: number) => P + (i * (W - 2 * P)) / 11;
  const y = (v: number) => H - P - (v * (H - 2 * P)) / max;
  const line = (vals: number[]) => vals.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join(" ");
  const dots = (vals: number[], cls: string) =>
    vals.map((v, i) => `<circle class="${cls}" cx="${x(i)}" cy="${y(v)}" r="3.5"><title>${months[i]}: ${v}</title></circle>`).join("");
  const label = (m: string) => new Date(m + "-01").toLocaleString("en-GB", { month: "short" });
  return `<svg viewBox="0 0 ${W} ${H}" class="trend">
    ${[0, Math.ceil(max / 2), max].map((v) => `<line x1="${P}" x2="${W - P}" y1="${y(v)}" y2="${y(v)}" class="grid"/>
      <text x="${P - 8}" y="${y(v) + 4}" class="axis" text-anchor="end">${v}</text>`).join("")}
    <path d="${line(opened)} L${x(11)},${H - P} L${x(0)},${H - P} Z" class="area"/>
    <path d="${line(opened)}" class="ln-open"/><path d="${line(closed)}" class="ln-closed"/>
    ${dots(opened, "dt-open")}${dots(closed, "dt-closed")}
    ${months.map((m, i) => `<text x="${x(i)}" y="${H - 8}" class="axis" text-anchor="middle">${label(m)}</text>`).join("")}
  </svg>`;
}

function causeBars(records: Complaint[]): string {
  const counts: Record<string, number> = {};
  records.forEach((c) => { const k = c.cause || "Not yet determined"; counts[k] = (counts[k] ?? 0) + 1; });
  const rows = Object.entries(counts).sort((a, b) => b[1] - a[1]).slice(0, 6);
  const max = Math.max(1, ...rows.map((r) => r[1]));
  return rows.map(([k, n]) => `<div class="cause-row"><span>${esc(k)}</span>
      <div class="cbar"><div style="width:${(n / max) * 100}%"></div></div><strong>${n}</strong></div>`).join("")
    || '<p class="empty">No records in this period.</p>';
}
