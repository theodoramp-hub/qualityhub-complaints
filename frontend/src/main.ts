// Entry point: a tiny "router" that shows a page based on the address after #.
import "./style.css";
import { accessLevel, currentUser, isAdmin, signOut } from "./session";
import { esc } from "./ui";
import { renderDashboard } from "./views/dashboard";
import { renderRecords } from "./views/records";
import { icon, type IconName } from "./icons";
import { api } from "./api";
import { renderNewComplaint } from "./views/complaintForm";
import { renderDetail } from "./views/complaintDetail";
import { renderLogin } from "./views/login";
import { renderMasterData, renderSettings, renderUsers } from "./views/admin";
import { renderRegister } from "./views/register";
import { renderProcedure } from "./views/procedure";
import { renderInbox } from "./views/inbox";
import { renderReport } from "./views/report";
import { renderTemplates } from "./views/templates";
import { renderAudit } from "./views/audit";

const app = document.querySelector<HTMLElement>("#app")!;
const sidebar = document.querySelector<HTMLElement>("#sidebar")!;

// [address, label, icon, admin only]
const NAV: [string, string, IconName, boolean?][] = [
  ["#/", "Dashboard", "home"],
  ["#/records", "Records", "doc"],
  ["#/inbox", "QA inbox", "inbox"],
  ["#/register", "Register", "table"],
  ["#/procedure", "Procedure", "book"],
  ["#/audit", "Audit trail", "shield"],
  ["#/templates", "Email templates", "mail"],
  ["#/master-data", "Master data", "db"],
  ["#/users", "Users", "users", true],
  ["#/settings", "Settings", "gear", true],
];
let company = "";
let myCount = 0;
/** The dashboard tells the menu (with a "my-count" event) how many open items the person has. */
window.addEventListener("my-count", (e) => {
  const n = (e as CustomEvent<number>).detail;
  myCount = n;
  const a = sidebar.querySelector('nav a[href="#/"]');
  a?.querySelector(".nav-badge")?.remove();
  if (n && a) a.insertAdjacentHTML("beforeend", `<b class="nav-badge">${n}</b>`);
});

/** Left menu: app name, company, pages, and the signed-in person at the bottom. */
async function showSidebar(hash: string): Promise<void> {
  const user = currentUser();
  sidebar.classList.toggle("hidden", !user);
  if (!user) return;
  if (!company) company = (await api.settings().catch(() => ({ company_name: "" }))).company_name;
  const current = hash.startsWith("#/complaint/") || hash.startsWith("#/report/") || hash === "#/new" ? "#/records" : hash;
  sidebar.innerHTML = `
    <a href="#/" class="side-brand">${icon("flask")}<span>QualityHub</span></a>
    <div class="side-company"><strong>${esc(company)}</strong><small>Chemical distributor</small></div>
    <nav>${NAV.filter(([h, , , adminOnly]) => !adminOnly || isAdmin() || (h === "#/settings" && user.role === "QA Manager")).map(([h, label, ic]) =>
      `<a href="${h}" class="${h === current ? "active" : ""}">${icon(ic)}<span>${label}</span>${
        h === "#/" && myCount ? `<b class="nav-badge" title="My open actions and approvals">${myCount}</b>` : ""}</a>`).join("")}</nav>
    <div class="side-user"><span class="avatar">${esc(user.name.split(" ").map((p) => p[0]).join("").slice(0, 2))}</span>
      <span><strong>${esc(user.name)}</strong><small>${esc(accessLevel())}${["QA Admin", "QA Manager", "Director"].includes(user.role) ? ` · ${esc(user.role)}` : ""}</small></span>
      <button id="sign-out" class="btn btn-small btn-ghost" title="Sign out">Sign out</button></div>`;
  sidebar.querySelector("#sign-out")?.addEventListener("click", () => {
    signOut();
    location.hash = "#/";
    void route();
  });
}

async function route(): Promise<void> {
  const hash = location.hash || "#/";
  await showSidebar(hash);
  app.innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (!currentUser()) await renderLogin(app, () => void route());
    else if (hash === "#/new") await renderNewComplaint(app);
    else if (hash.startsWith("#/complaint/")) await renderDetail(app, decodeURIComponent(hash.split("/")[2]));
    else if (hash.startsWith("#/report/")) await renderReport(app, decodeURIComponent(hash.split("/")[2]));
    else if (hash === "#/inbox") await renderInbox(app);
    else if (hash === "#/register") await renderRegister(app);
    else if (hash === "#/procedure") await renderProcedure(app);
    else if (hash === "#/audit") await renderAudit(app);
    else if (hash === "#/master-data") await renderMasterData(app);
    else if ((hash === "#/users" && !isAdmin()) || (hash === "#/settings" && !isAdmin() && currentUser()?.role !== "QA Manager"))
      app.innerHTML = '<div class="panel"><h2>No access</h2><p>Only the web administrator can open this page.</p></div>';
    else if (hash === "#/users") await renderUsers(app);
    else if (hash === "#/settings") await renderSettings(app);
    else if (hash === "#/templates") await renderTemplates(app);
    else if (hash === "#/records") await renderRecords(app);
    else await renderDashboard(app);
  } catch (err) {
    app.innerHTML = `<div class="panel error">
      <h2>Something went wrong</h2><p>${esc((err as Error).message)}</p>
      <p class="muted">Is the backend running? (uvicorn app.main:app --reload)</p></div>`;
  }
}

window.addEventListener("hashchange", route);
void route();
