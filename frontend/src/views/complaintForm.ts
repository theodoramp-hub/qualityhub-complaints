// New complaint page: AI email reading on the left, the form on the right.
import { api } from "../api";
import type { Candidate, Complaint, ComplaintInput, Lists, MasterData, Purchase, Sale, Similar } from "../types";
import { esc, formatDate, formData, options, toast, today } from "../ui";
import { micButton } from "../speech";
import { makeDropZone } from "../attachments";
import { PICKED_EMAIL_KEY } from "./inbox";

// ---------- draft of the record being written ----------
// Kept while you visit other pages (and in the browser's storage, so it also survives a refresh).
// Dropped files are kept only while the app stays open: after a refresh they must be dropped again.
interface Draft { fields: Record<string, string>; email: string; files: File[]; fileNames: string[]; savedAt: string }
const DRAFT_KEY = "qh-new-record-draft";
let draft: Draft | null = null;

function loadDraft(): Draft | null {
  if (draft) return draft;
  try {
    const stored = JSON.parse(localStorage.getItem(DRAFT_KEY) ?? "null") as Draft | null;
    return stored ? { ...stored, files: [] } : null;
  } catch {
    return null;
  }
}

function saveDraft(d: Draft | null): void {
  draft = d;
  if (d) localStorage.setItem(DRAFT_KEY, JSON.stringify({ ...d, files: [] }));
  else localStorage.removeItem(DRAFT_KEY);
}

/** True when a record is being written (shown in the menu). */
export function hasDraft(): boolean {
  return Boolean(loadDraft());
}

export async function renderNewComplaint(app: HTMLElement): Promise<void> {
  const [master, lists, samples] = await Promise.all([api.master(), api.lists(), api.sampleEmails()]);

  app.innerHTML = `
    <h1>New record</h1>
    <div id="draft-note" class="draft-note hidden"></div>
    <div class="two-col">
      <section class="panel">
        <h2>1. Customer email (optional)</h2>
        <label id="dropzone" class="dropzone">
          Drop the email (.msg / .eml) or typed report (.txt) and any photos or PDFs here, several at once, or click to choose
          <input type="file" id="email-file" multiple hidden />
        </label>
        <div id="queued" class="queued"></div>
        <select id="sample">
          <option value="">Load a sample email (fake)…</option>
          ${samples.map((s, i) => `<option value="${i}">Sample ${i + 1}: ${esc(s.from)}</option>`).join("")}
        </select>
        <textarea id="email" rows="14" placeholder="Paste the email text here, or dictate what the customer said…"></textarea>
        <div class="mic-row">
          <button type="button" id="mic" class="btn btn-light btn-small">🎤 Dictate</button>
          <select id="mic-lang" class="small-select">
            <option value="en-GB">English</option><option value="el-GR">Greek</option>
          </select>
          <small class="muted">Chrome or Edge. The AI reads Greek and English.</small>
        </div>
        <button id="read-ai" class="btn">Read email with AI</button>
        <p id="matched" class="muted"></p>
        <div id="candidates"></div>
        <ul id="warnings" class="warnings"></ul>
      </section>

      <section class="panel">
        <h2>2. Check and save</h2>
        <p class="muted">For a non-conformity or a health &amp; safety event, skip the email and fill the form.</p>
        <form id="complaint-form" class="form">
          ${complaintFields(master, lists)}
          <div id="similar" class="wide"></div>
          <input type="hidden" name="source" value="Manual" />
          <input type="hidden" name="email_id" value="" />
          <input type="hidden" name="severity_ai" value="" />
          <input type="hidden" name="severity_ai_reason" value="" />
          <div class="wide form-buttons">
            <button class="btn" type="submit">Save record</button>
            <button class="btn btn-light" type="button" id="keep-draft">Keep as draft</button>
            <button class="btn btn-light" type="button" id="discard">Discard</button>
          </div>
        </form>
      </section>
    </div>`;

  const form = app.querySelector<HTMLFormElement>("#complaint-form")!;
  const emailBox = app.querySelector<HTMLTextAreaElement>("#email")!;
  const queued: File[] = []; // files to archive as attachments once the record is saved
  const linked = wireLinkedDropdowns(form, master);
  micButton(emailBox, app.querySelector<HTMLButtonElement>("#mic")!, app.querySelector<HTMLSelectElement>("#mic-lang")!);

  // Coming from the QA inbox: put that email in the box and remember which message it was.
  const picked = sessionStorage.getItem(PICKED_EMAIL_KEY);
  if (picked) {
    sessionStorage.removeItem(PICKED_EMAIL_KEY);
    const { id, text } = JSON.parse(picked) as { id: string; text: string };
    emailBox.value = text;
    (form.elements.namedItem("email_id") as HTMLInputElement).value = id;
    toast("Email loaded from the QA inbox. Press Read email with AI.");
  }

  // Bring back the record you were writing before you left this page.
  const draftNote = app.querySelector<HTMLDivElement>("#draft-note")!;
  const earlier = picked ? null : loadDraft();
  if (earlier) {
    emailBox.value = earlier.email;
    await linked.fill(earlier.fields);
    for (const [name, value] of Object.entries(earlier.fields)) {
      const el = form.elements.namedItem(name) as HTMLInputElement | null;
      if (!el) continue;
      if (el.type === "checkbox") el.checked = value === "on";
      else el.value = value;
    }
    queued.push(...earlier.files);
    const lostFiles = earlier.fileNames.length > earlier.files.length;
    draftNote.innerHTML = `<strong>Draft restored</strong> (last change ${new Date(earlier.savedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}).
      ${lostFiles ? `The page was refreshed, so please drop these files again: ${earlier.fileNames.map(esc).join(", ")}.` : ""}
      <button type="button" class="btn btn-small btn-light" id="discard-draft">Discard draft</button>`;
    draftNote.classList.remove("hidden");
    draftNote.querySelector("#discard-draft")!.addEventListener("click", () => {
      if (!confirm("Delete this draft and start an empty record?")) return;
      saveDraft(null);
      void renderNewComplaint(app);
    });
  }
  const keepDraft = () => {
    const fields = formData(form);
    const typed = emailBox.value.trim() || queued.length ||
      Object.entries(fields).some(([k, v]) => v && !["source", "email_id", "occurred_on", "report_type", "severity", "cause", "category"].includes(k));
    saveDraft(typed ? { fields, email: emailBox.value, files: [...queued], fileNames: queued.map((f) => f.name), savedAt: new Date().toISOString() } : null);
  };
  form.addEventListener("input", keepDraft);
  form.addEventListener("change", keepDraft);
  emailBox.addEventListener("input", keepDraft);

  app.querySelector<HTMLSelectElement>("#sample")!.addEventListener("change", (e) => {
    const i = (e.target as HTMLSelectElement).value;
    emailBox.value = i === "" ? "" : `From: ${samples[+i].from}\n\n${samples[+i].body}`;
    keepDraft();
  });
  // The draft is also kept automatically while you type; this button just says so clearly.
  app.querySelector("#keep-draft")!.addEventListener("click", () => {
    keepDraft();
    toast(loadDraft() ? "Draft kept on this computer. Open New record to continue it." : "Nothing typed yet: no draft to keep.");
  });
  // Clear everything (e.g. a similar earlier record already covers it). Nothing was saved.
  app.querySelector("#discard")!.addEventListener("click", () => {
    if (!confirm("Discard this new record? Nothing is saved and the form is cleared.")) return;
    saveDraft(null);
    toast("New record discarded.");
    void renderNewComplaint(app);
  });

  // Drag & drop (or choose) files. The first email is read into the text box; every file
  // (the email itself, photos, PDFs) is kept and archived as an attachment when the record is saved.
  const dropzone = app.querySelector<HTMLLabelElement>("#dropzone")!;
  const queuedBox = app.querySelector<HTMLDivElement>("#queued")!;
  const showQueue = () => {
    queuedBox.innerHTML = queued.length
      ? `<strong>Will be attached when you save:</strong> ${queued.map((f, n) =>
          `<span class="att-chip">${esc(f.name)} <button type="button" data-n="${n}" title="Remove">×</button></span>`).join(" ")}`
      : "";
    queuedBox.querySelectorAll<HTMLButtonElement>("button").forEach((b) =>
      b.addEventListener("click", () => { queued.splice(Number(b.dataset.n), 1); showQueue(); keepDraft(); }));
  };
  const readFiles = async (files: File[]) => {
    queued.push(...files);
    showQueue();
    keepDraft();
    const mailFile = files.find((f) => /\.(eml|msg|txt)$/i.test(f.name));
    if (!mailFile) return;
    try {
      const mail = await api.parseEmail(mailFile);
      emailBox.value = `From: ${mail.sender}\nTo: ${mail.to}\nDate: ${mail.date}\nSubject: ${mail.subject}\n\n${mail.body}`;
      keepDraft();
      toast(`Email "${mail.subject || mailFile.name}" loaded. Its attachments are archived with it when you save. Now press Read email with AI.`);
    } catch (err) {
      toast((err as Error).message, "error");
    }
  };
  makeDropZone(dropzone, (files) => void readFiles(files));
  if (queued.length) showQueue();
  app.querySelector<HTMLInputElement>("#email-file")!.addEventListener("change", (e) => {
    const input = e.target as HTMLInputElement;
    void readFiles(Array.from(input.files ?? []));
    input.value = "";
  });

  // Duplicate check: earlier records with the same batch or product.
  let similar: Similar[] = [];
  const checkSimilar = async () => {
    const d = formData(form);
    const box = app.querySelector<HTMLDivElement>("#similar")!;
    similar = d.product_code || d.batch_number ? await api.similar(d.product_code, d.batch_number, d.customer_id) : [];
    box.innerHTML = similarHtml(similar);
  };
  form.addEventListener("change", (e) => {
    const name = (e.target as HTMLInputElement).name;
    if (["customer_id", "product_code", "batch_number"].includes(name)) void checkSimilar();
  });

  const aiButton = app.querySelector<HTMLButtonElement>("#read-ai")!;
  aiButton.addEventListener("click", async () => {
    aiButton.disabled = true;
    aiButton.textContent = "Reading…";
    try {
      const result = await api.extract(emailBox.value);
      await linked.fill(result.fields);
      (form.elements.namedItem("source") as HTMLInputElement).value = "AI";
      void checkSimilar();
      app.querySelector("#matched")!.textContent = result.matched_by
        ? `Delivery found by ${result.matched_by}.`
        : "";
      showCandidates(app, result.candidates, async (f) => {
        await linked.fill(f);
        void checkSimilar();
      });
      app.querySelector("#warnings")!.innerHTML = result.warnings.map((w) => `<li>${esc(w)}</li>`).join("");
      keepDraft();
      toast("AI filled the form. Please check every field before saving.");
    } catch (err) {
      toast((err as Error).message, "error");
    } finally {
      aiButton.disabled = false;
      aiButton.textContent = "Read email with AI";
    }
  });

  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const dup = similar.find((s) => s.possible_duplicate);
    if (dup && !confirm(`${dup.id} is still open for the same customer and batch. Save a new record anyway?`)) return;
    try {
      const created = await api.createComplaint(toInput(formData(form)));
      saveDraft(null);
      if (queued.length) {
        try {
          const added = await api.uploadAttachments(created.id, queued);
          toast(`${added.length} attachment(s) archived in ${created.id}.`);
        } catch (err) {
          toast(`Record saved, but the files were not attached: ${(err as Error).message}`, "error");
        }
      }
      toast(`Record ${created.id} saved.`);
      location.hash = `#/complaint/${created.id}`;
    } catch (err) {
      toast((err as Error).message, "error");
    }
  });
}

/** When several deliveries are possible, the user clicks the right one. */
function showCandidates(
  app: HTMLElement,
  candidates: Candidate[],
  fill: (fields: Record<string, string>) => Promise<void>,
): void {
  const box = app.querySelector<HTMLDivElement>("#candidates")!;
  if (candidates.length === 0) {
    box.innerHTML = "";
    return;
  }
  box.innerHTML = `
    <p><strong>Which delivery is it?</strong> Click one:</p>
    ${candidates
      .map(
        (c, i) => `<button type="button" class="candidate" data-i="${i}">
          ${formatDate(c.date)} · ${esc(c.product_name)} · batch ${esc(c.batch_number)} · ${esc(c.invoice_number)}
        </button>`,
      )
      .join("")}`;
  box.querySelectorAll<HTMLButtonElement>(".candidate").forEach((btn) =>
    btn.addEventListener("click", async () => {
      const c = candidates[Number(btn.dataset.i)];
      await fill({ product_code: c.product_code, batch_number: c.batch_number });
      box.querySelectorAll(".candidate").forEach((b) => b.classList.remove("chosen"));
      btn.classList.add("chosen");
    }),
  );
}

/** A list sorted A-Z by name, for the drop-downs. */
const byName = <T extends { name: string }>(items: T[]): T[] => [...items].sort((a, b) => a.name.localeCompare(b.name));

/** The complaint fields, shared by "new" and "edit". */
export function complaintFields(master: MasterData, lists: Lists, c: Partial<Complaint> = {}): string {
  const humanError = c.human_error === true ? "yes" : c.human_error === false ? "no" : "";
  return `
    <label>Report type <select name="report_type">${options(lists.report_types, c.report_type)}</select></label>
    <label>Received on <input type="date" name="received_date" value="${esc(c.received_date ?? today())}" required /></label>
    <label>Customer (needed for customer complaints)
      <select name="customer_id">
        <option value="">No customer (internal record)</option>
        ${options(byName(master.customers).map((x) => x.id), c.customer_id, byName(master.customers).map((x) => x.name))}
      </select>
    </label>
    <label>Occurred on <input type="date" name="occurred_on" value="${esc(c.occurred_on)}" /></label>
    <label>Contact name <input name="contact_name" value="${esc(c.contact_name)}" /></label>
    <label>Contact email <input type="email" name="contact_email" value="${esc(c.contact_email)}" /></label>
    <label>Product <small>(customer: products sold to them · no customer: all products)</small>
      <select name="product_code" data-value="${esc(c.product_code)}"><option value="">No product</option></select>
    </label>
    <label>Batch <small>(customer: batches delivered · no customer: batches received from suppliers)</small>
      <select name="batch_number" data-value="${esc(c.batch_number)}"><option value="">Choose product first</option></select>
    </label>
    <label>Supplier <small>(empty = from the batch)</small>
      <select name="supplier_id">
        <option value="">Not known / from the batch</option>
        ${options(byName(master.suppliers).map((x) => x.id), c.supplier_id, byName(master.suppliers).map((x) => x.name))}
      </select>
    </label>
    <label>Purchase Order No (ours, to the supplier) <input name="supplier_po" value="${esc(c.supplier_po)}" /></label>
    <label>Supplier PO Reference <input name="supplier_reference" value="${esc(c.supplier_reference)}"
      placeholder="supplier's order / confirmation no." /></label>
    <label>Invoice <input name="invoice_number" value="${esc(c.invoice_number)}" /></label>
    <label>Customer order (PO) <input name="customer_po" value="${esc(c.customer_po)}" /></label>
    <label>Quantity affected <input name="quantity_affected" value="${esc(c.quantity_affected)}" placeholder="e.g. 50 kg" /></label>
    <label>Category <select name="category">${options(lists.categories, c.category)}</select></label>
    <label>Severity (AI suggests, QA confirms) <select name="severity">${options(lists.severities, c.severity)}</select></label>
    <label>Cause of problem <select name="cause">${options(lists.causes, c.cause ?? "Not yet determined")}</select></label>
    <label>Human error?
      <select name="human_error">${options(["", "yes", "no"], humanError, ["Not known yet", "Yes", "No"])}</select>
    </label>
    <label class="wide">Problem description *
      <textarea name="description" rows="4" required minlength="5">${esc(c.description)}</textarea>
    </label>
    <div class="wide flags">
      <label><input type="checkbox" name="potential_recall" ${c.potential_recall ? "checked" : ""} /> Potential recall</label>
      <label><input type="checkbox" name="return_expected" ${c.return_expected ? "checked" : ""} /> Return of goods expected</label>
      <label><input type="checkbox" name="retained_sample" ${c.retained_sample ? "checked" : ""} /> Retained sample checked</label>
    </div>
    <!-- Possible causes and root cause are filled in step 3 of the record only. -->
    ${
      c.id
        ? `<label class="wide">Effectiveness check <textarea name="effectiveness_check" rows="2">${esc(c.effectiveness_check)}</textarea></label>
           <label>Effectiveness status <select name="effectiveness_status">${options(["Not checked", "Effective", "Not effective"], c.effectiveness_status)}</select></label>
           <label>Customer &amp; responsible persons informed on
             <input type="date" name="customer_informed_on" value="${esc(c.customer_informed_on)}" /></label>
           <label class="wide">Closure notes (needed before closure approval)
             <textarea name="closure_notes" rows="2">${esc(c.closure_notes)}</textarea></label>`
        : ""
    }`;
}

/**
 * Linked drop-downs. With a customer: products this customer bought -> batches delivered
 * to them; choosing a batch fills invoice and customer PO. With no customer (internal
 * record): all products -> batches received from suppliers. In both cases the batch's
 * supplier receipt fills Supplier and our Purchase Order No.
 */
export function wireLinkedDropdowns(form: HTMLFormElement, master: MasterData) {
  let sales: Sale[] = [];
  let purchases: Purchase[] = [];
  const purchasesLoaded = api.purchases().then((p) => (purchases = p)).catch(() => (purchases = []));
  const field = <T extends HTMLElement>(name: string) => form.elements.namedItem(name) as T;
  const customer = field<HTMLSelectElement>("customer_id");
  const product = field<HTMLSelectElement>("product_code");
  const batch = field<HTMLSelectElement>("batch_number");

  const fillProducts = (selected = "") => {
    const codes = customer.value ? [...new Set(sales.map((s) => s.product_code))] : master.products.map((p) => p.code);
    if (selected && !codes.includes(selected)) codes.push(selected);
    const nameOf = (code: string) => master.products.find((p) => p.code === code)?.name ?? code;
    codes.sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    const names = codes.map((code) => `${code} – ${master.products.find((p) => p.code === code)?.name ?? ""}`);
    product.innerHTML = `<option value="">No product (service complaint)</option>${options(codes, selected, names)}`;
  };

  const fillBatches = (selected = "") => {
    if (!customer.value) return fillReceivedBatches(selected);
    const lines = sales
      .filter((s) => s.product_code === product.value)
      .sort((a, b) => b.date.localeCompare(a.date));
    const unique = [...new Map(lines.map((s) => [s.batch_number, s])).values()]
      .sort((a, b) => a.batch_number.localeCompare(b.batch_number));
    const values = unique.map((s) => s.batch_number);
    const labels = unique.map((s) => `${s.batch_number} · delivered ${formatDate(s.date)} · ${s.invoice_number}`);
    if (selected && !values.includes(selected)) {
      values.push(selected); // keep a batch from the email even if we did not find it
      labels.push(`${selected} (not found in deliveries to this customer)`);
    }
    batch.innerHTML = `<option value="">${product.value ? "Choose batch…" : "Choose product first"}</option>${options(
      values,
      selected,
      labels,
    )}`;
  };

  /** No customer: batches of this product received from suppliers, newest first. */
  const fillReceivedBatches = (selected = "") => {
    const lines = purchases.filter((p) => p.product_code === product.value);
    const unique = [...new Map(lines.map((p) => [p.batch_number, p])).values()]
      .sort((a, b) => a.batch_number.localeCompare(b.batch_number));
    const values = unique.map((p) => p.batch_number);
    const labels = unique.map((p) => `${p.batch_number} · ${p.po_number} · ${p.supplier_name} · ${formatDate(p.date)}`);
    if (selected && !values.includes(selected)) {
      values.push(selected);
      labels.push(`${selected} (not found in supplier receipts)`);
    }
    batch.innerHTML = `<option value="">${product.value ? "Choose batch…" : "Choose product first"}</option>${options(
      values,
      selected,
      labels,
    )}`;
  };

  /** The supplier receipt of the batch fills Supplier and our Purchase Order No. */
  const fillFromReceipt = () => {
    const receipt = purchases.find((p) => p.batch_number === batch.value);
    if (!receipt) return;
    field<HTMLSelectElement>("supplier_id").value = receipt.supplier_id;
    field<HTMLInputElement>("supplier_po").value = receipt.po_number;
  };

  const fillFromBatch = () => {
    fillFromReceipt();
    const sale = sales
      .filter((s) => s.product_code === product.value && s.batch_number === batch.value)
      .sort((a, b) => b.date.localeCompare(a.date))[0];
    if (!sale) return;
    field<HTMLInputElement>("invoice_number").value = sale.invoice_number;
    field<HTMLInputElement>("customer_po").value = sale.customer_po;
  };

  const loadCustomer = async (productCode = "", batchNumber = "") => {
    await purchasesLoaded;
    sales = customer.value ? await api.sales(customer.value) : [];
    fillProducts(productCode);
    fillBatches(batchNumber);
    const c = master.customers.find((x) => x.id === customer.value);
    const contactName = field<HTMLInputElement>("contact_name");
    const contactEmail = field<HTMLInputElement>("contact_email");
    if (c && !contactName.value) contactName.value = c.contact_name;
    if (c && !contactEmail.value) contactEmail.value = c.email;
  };

  customer.addEventListener("change", () => void loadCustomer());
  product.addEventListener("change", () => fillBatches());
  batch.addEventListener("change", fillFromBatch);

  // Edit page: start with the saved values.
  void loadCustomer(product.dataset.value, batch.dataset.value);

  /** Put values (e.g. from the AI) into the form, keeping the drop-downs linked. */
  const fill = async (fields: Record<string, string>) => {
    for (const [name, value] of Object.entries(fields)) {
      const el = form.elements.namedItem(name) as HTMLInputElement | null;
      if (el && value && !["customer_id", "product_code", "batch_number"].includes(name)) el.value = value;
    }
    // A supplier / PO the AI read in the text wins over the one from the batch receipt.
    const keep = { supplier_id: fields.supplier_id, supplier_po: fields.supplier_po };
    if (fields.customer_id) customer.value = fields.customer_id;
    if (fields.customer_id || !sales.length) await loadCustomer(fields.product_code, fields.batch_number);
    else {
      fillProducts(fields.product_code ?? product.value);
      fillBatches(fields.batch_number ?? batch.value);
    }
    if (fields.batch_number) fillFromBatch();
    if (keep.supplier_id) field<HTMLSelectElement>("supplier_id").value = keep.supplier_id;
    if (keep.supplier_po) field<HTMLInputElement>("supplier_po").value = keep.supplier_po;
  };
  return { fill };
}

const FLAGS = ["potential_recall", "return_expected", "retained_sample"];

/** Earlier records with the same batch/product, shown as a warning box. */
export function similarHtml(list: Similar[]): string {
  if (list.length === 0) return "";
  return `<div class="dup"><strong>Similar earlier records</strong>
    <ul>${list
      .map(
        (s) => `<li><a href="#/complaint/${esc(s.id)}" target="_blank">${esc(s.id)}</a> · ${formatDate(s.received_date)} ·
          ${esc(s.customer_name || "internal")} · batch ${esc(s.batch_number || "–")} · ${esc(s.status)}
          ${s.possible_duplicate ? "<strong>· possible duplicate</strong>" : s.same_batch ? "· same batch" : "· same product"}
          <br><small>${esc(s.description)}</small></li>`,
      )
      .join("")}</ul></div>`;
}

/** Convert form text into what the backend expects. */
export function toInput(data: Record<string, string>): ComplaintInput {
  const input: ComplaintInput = { ...data };
  for (const flag of FLAGS) input[flag] = data[flag] === "on"; // unticked boxes are not sent by the form
  input.human_error = data.human_error === "yes" ? true : data.human_error === "no" ? false : null;
  if (!data.occurred_on) input.occurred_on = null;
  if ("customer_informed_on" in data && !data.customer_informed_on) input.customer_informed_on = null;
  if (!data.received_date) delete input.received_date;
  return input;
}
