// QA inbox: the emails sent to the QA mailbox. Demo: fake emails. Later: Microsoft 365.
import { api } from "../api";
import { esc, formatDate } from "../ui";

export const PICKED_EMAIL_KEY = "qualityhub-picked-email";

export async function renderInbox(app: HTMLElement): Promise<void> {
  const mails = await api.inbox();
  app.innerHTML = `
    <h1>QA inbox</h1>
    <p class="muted">Demo mailbox with fake emails. The company version reads the real QA mailbox through Microsoft 365
      after IT approval.</p>
    <div class="inbox">
      ${mails
        .map(
          (m, i) => `<article class="mail-item ${m.record_id ? "done" : ""}">
          <div class="title-row">
            <div><strong>${esc(m.subject)}</strong><br><small>${esc(m.from)} · ${formatDate(m.received)} ${esc(m.received.slice(11, 16))}</small></div>
            ${
              m.record_id
                ? `<a class="btn btn-small btn-light" href="#/complaint/${esc(m.record_id)}">Open ${esc(m.record_id)}</a>`
                : `<button class="btn btn-small make" data-i="${i}">Create record</button>`
            }
          </div>
          <details><summary>Read email</summary><pre>${esc(m.body)}</pre></details>
        </article>`,
        )
        .join("")}
    </div>`;
  app.querySelectorAll<HTMLButtonElement>(".make").forEach((b) =>
    b.addEventListener("click", () => {
      const m = mails[Number(b.dataset.i)];
      sessionStorage.setItem(
        PICKED_EMAIL_KEY,
        JSON.stringify({ id: m.id, text: `From: ${m.from}\nSubject: ${m.subject}\n\n${m.body}` }),
      );
      location.hash = "#/new";
    }),
  );
}
