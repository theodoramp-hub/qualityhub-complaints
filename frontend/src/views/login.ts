// Sign-in page in the style of the Intrastat app. Step 1: a "Sign in with Microsoft" card.
// Step 2 (demo only): an account picker with the fake team. A real version swaps step 2 for
// Microsoft 365 sign-in (Entra ID), so no password is ever typed into this app.
import { api } from "../api";
import { signIn } from "../session";
import { esc } from "../ui";

const MS_LOGO = `<svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
  <rect x="1" y="1" width="9" height="9" fill="#f25022"/><rect x="11" y="1" width="9" height="9" fill="#7fba00"/>
  <rect x="1" y="11" width="9" height="9" fill="#00a4ef"/><rect x="11" y="11" width="9" height="9" fill="#ffb900"/></svg>`;

const APP_ICON = `<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="2"
  stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
  <path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>`;

const initials = (name: string) => name.split(" ").map((p) => p[0]).slice(0, 2).join("").toUpperCase();

export async function renderLogin(app: HTMLElement, onDone: () => void): Promise<void> {
  const master = await api.master();
  // Approvers first (QA Admin, QA Manager, Director), so the demo roles are easy to find.
  const order = ["QA Admin", "QA Manager", "Director"];
  const rank = (role: string) => (order.includes(role) ? order.indexOf(role) : order.length);
  master.team.sort((a, b) => rank(a.role) - rank(b.role));
  app.innerHTML = `
    <div class="signin-page">
      <section class="signin-card" id="step1">
        <div class="signin-icon">${APP_ICON}</div>
        <h1>QualityHub Complaints</h1>
        <p class="muted">Complaints, non-conformities and health &amp; safety events</p>
        <button class="signin-btn" id="ms">${MS_LOGO}<span>Sign in with Microsoft</span></button>
        <p class="signin-note">Demo: you choose a fake account. No password is asked.</p>
      </section>
      <section class="signin-card picker" id="step2" hidden>
        <div class="picker-head">${MS_LOGO}<span>Pick an account</span><span class="demo-tag">DEMO</span></div>
        <div class="picker-list">
          ${master.team
            .map(
              (t, i) => `<button class="picker-item" data-i="${i}">
                <span class="avatar">${esc(initials(t.name))}</span>
                <span><strong>${esc(t.name)}</strong><br><small>${esc(t.email)}</small><br>
                <small class="muted">${esc(t.title ?? t.role)} · ${esc(t.access ?? "")}${["QA Admin", "QA Manager", "Director"].includes(t.role) ? ` · signs as ${esc(t.role)}` : ""}</small></span></button>`,
            )
            .join("")}
        </div>
        <button class="btn btn-light btn-small" id="back">← Back</button>
      </section>
    </div>`;
  const step1 = app.querySelector<HTMLElement>("#step1")!;
  const step2 = app.querySelector<HTMLElement>("#step2")!;
  app.querySelector("#ms")!.addEventListener("click", () => { step1.hidden = true; step2.hidden = false; });
  app.querySelector("#back")!.addEventListener("click", () => { step2.hidden = true; step1.hidden = false; });
  app.querySelectorAll<HTMLButtonElement>(".picker-item").forEach((btn) =>
    btn.addEventListener("click", () => {
      signIn(master.team[Number(btn.dataset.i)]);
      onDone();
    }),
  );
}
