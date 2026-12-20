// Entry point: a tiny "router" that shows a page based on the address after #.
import "./style.css";
import { currentUser, signOut } from "./session";
import { esc } from "./ui";
import { renderDashboard } from "./views/dashboard";
import { renderNewComplaint } from "./views/complaintForm";
import { renderDetail } from "./views/complaintDetail";
import { renderLogin } from "./views/login";
import { renderMasterData, renderSettings, renderUsers } from "./views/admin";
import { renderRegister } from "./views/register";
import { renderProcedure } from "./views/procedure";
import { renderInbox } from "./views/inbox";
import { renderReport } from "./views/report";
import { renderTemplates } from "./views/templates";

const app = document.querySelector<HTMLElement>("#app")!;
const userBox = document.querySelector<HTMLElement>("#user")!;
const nav = document.querySelector<HTMLElement>("#nav")!;

function showUser(): void {
  const user = currentUser();
  nav.classList.toggle("hidden", !user);
  userBox.innerHTML = user
    ? `<span>${esc(user.name)} <small>(${esc(user.role)})</small></span>
       <button id="sign-out" class="btn btn-small btn-light">Sign out</button>`
    : "";
  userBox.querySelector("#sign-out")?.addEventListener("click", () => {
    signOut();
    location.hash = "#/";
    void route();
  });
}

async function route(): Promise<void> {
  const hash = location.hash || "#/";
  showUser();
  nav.querySelectorAll("a").forEach((a) => a.classList.toggle("active", a.getAttribute("href") === hash));
  app.innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (!currentUser()) await renderLogin(app, () => void route());
    else if (hash === "#/new") await renderNewComplaint(app);
    else if (hash.startsWith("#/complaint/")) await renderDetail(app, decodeURIComponent(hash.split("/")[2]));
    else if (hash.startsWith("#/report/")) await renderReport(app, decodeURIComponent(hash.split("/")[2]));
    else if (hash === "#/inbox") await renderInbox(app);
    else if (hash === "#/register") await renderRegister(app);
    else if (hash === "#/procedure") await renderProcedure(app);
    else if (hash === "#/master-data") await renderMasterData(app);
    else if (hash === "#/users") await renderUsers(app);
    else if (hash === "#/settings") await renderSettings(app);
    else if (hash === "#/templates") await renderTemplates(app);
    else await renderDashboard(app);
  } catch (err) {
    app.innerHTML = `<div class="panel error">
      <h2>Something went wrong</h2><p>${esc((err as Error).message)}</p>
      <p class="muted">Is the backend running? (uvicorn app.main:app --reload)</p></div>`;
  }
}

window.addEventListener("hashchange", route);
void route();
