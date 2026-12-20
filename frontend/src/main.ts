// Entry point: a tiny "router" that shows a page based on the address after #.
import "./style.css";
import { currentUser, signOut } from "./session";
import { esc } from "./ui";
import { renderDashboard } from "./views/dashboard";
import { renderNewComplaint } from "./views/complaintForm";
import { renderDetail } from "./views/complaintDetail";
import { renderLogin } from "./views/login";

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
  app.innerHTML = '<p class="muted">Loading…</p>';
  try {
    if (!currentUser()) await renderLogin(app, () => void route());
    else if (hash === "#/new") await renderNewComplaint(app);
    else if (hash.startsWith("#/complaint/")) await renderDetail(app, decodeURIComponent(hash.split("/")[2]));
    else await renderDashboard(app);
  } catch (err) {
    app.innerHTML = `<div class="panel error">
      <h2>Something went wrong</h2><p>${esc((err as Error).message)}</p>
      <p class="muted">Is the backend running? (uvicorn app.main:app --reload)</p></div>`;
  }
}

window.addEventListener("hashchange", route);
void route();
