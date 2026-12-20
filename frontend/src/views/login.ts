// Demo login page: choose who you are. Roles decide who can approve.
import { api } from "../api";
import { signIn } from "../session";
import { esc } from "../ui";

export async function renderLogin(app: HTMLElement, onDone: () => void): Promise<void> {
  const master = await api.master();
  app.innerHTML = `
    <section class="panel login">
      <h1>Sign in (demo)</h1>
      <p class="muted">Hackathon demo: pick a fake team member. A real version would use Microsoft 365 sign-in.</p>
      <div class="login-list">
        ${master.team
          .map(
            (t, i) => `<button class="candidate login-user" data-i="${i}">
              <strong>${esc(t.name)}</strong><br><small>${esc(t.role)} · ${esc(t.department)}</small></button>`,
          )
          .join("")}
      </div>
    </section>`;
  app.querySelectorAll<HTMLButtonElement>(".login-user").forEach((btn) =>
    btn.addEventListener("click", () => {
      signIn(master.team[Number(btn.dataset.i)]);
      onDone();
    }),
  );
}
