"""QualityHub Complaints - backend entry point.

FastAPI turns the Python functions below into web addresses (API endpoints)
that the browser can call. Open http://127.0.0.1:8000/docs to try them.
"""

from datetime import date, datetime, timedelta
from typing import Optional

from fastapi import FastAPI, File, Header, HTTPException, Query, UploadFile
from fastapi.responses import FileResponse, Response
from fastapi.middleware.cors import CORSMiddleware

from .admin import (
    DocumentIn, DocumentService, FollowUpRulesIn, PermissionError_, RuleError_, SettingsIn, SettingsService,
    UserIn, UserService, UserUpdate, can_edit_records, is_admin,
)
from .ai import AIError, EmailExtractor
from .register import register_rows, register_xlsx
from .complaints import ComplaintService, NotFoundError, RuleError
from .emails import EmailFileError, EmailPreviews, read_email_file
from .attachments import KINDS as ATTACHMENT_KINDS, AttachmentError, AttachmentStore, SentEmail
from .sap_import import ImportError_, import_files
from .templates import fill, PLACEHOLDERS, TemplateError, TemplateIn, TemplateService
from .config import (
    COMPLAINTS_FILE,
    DELETIONS_FILE,
    DOCUMENTS_FILE,
    INBOX_FILE,
    MASTER_DATA_FILE,
    SETTINGS_FILE,
    TEMPLATES_FILE,
    SAMPLE_DOCS_DIR,
    LOCAL_DOCS_DIR,
    ATTACHMENTS_DIR,
    LOCAL_MASTER_FILE,
    OPENAI_API_KEY,
    OPENAI_MODEL,
    SAMPLE_EMAILS_FILE,
)
from pydantic import BaseModel
from .models import (
    ActionCreate,
    ActionUpdate,
    ApprovalRequest,
    Complaint,
    ComplaintCreate,
    ComplaintUpdate,
    EmailText,
    ExtractRequest,
    FollowUpUpdate,
)
from .lists import APPROVAL_CHAIN, DEFAULTS, EDITABLE, all_lists, apply_overrides
from .storage import JsonStore, MasterData

app = FastAPI(title="QualityHub Complaints API", version="0.1.0")

# CORS: lets the frontend (running on another port, 5173) call this API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

# Real SAP data (local import) wins over the fake demo data when it exists.
master = MasterData(JsonStore(LOCAL_MASTER_FILE if LOCAL_MASTER_FILE.exists() else MASTER_DATA_FILE, {}))
service = ComplaintService(JsonStore(COMPLAINTS_FILE, []), master)
extractor = EmailExtractor(master, OPENAI_API_KEY, OPENAI_MODEL)
settings = SettingsService(JsonStore(SETTINGS_FILE, {}))
documents = DocumentService(JsonStore(DOCUMENTS_FILE, []), SAMPLE_DOCS_DIR, LOCAL_DOCS_DIR)
users = UserService(master)
attachments = AttachmentStore(ATTACHMENTS_DIR)
apply_overrides(settings.store.load().get("lists", {}))  # administrator's saved drop-down lists
templates = TemplateService(JsonStore(TEMPLATES_FILE, []))
previews = EmailPreviews(master, settings, templates)


def run(fn, *args):
    """Call the service and turn our errors into clear HTTP answers."""
    try:
        return fn(*args)
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except RuleError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except AIError as e:
        raise HTTPException(status_code=503, detail=str(e))
    except (EmailFileError, RuleError_) as e:
        raise HTTPException(status_code=400, detail=str(e))
    except PermissionError_ as e:
        raise HTTPException(status_code=403, detail=str(e))


def signed_in(x_user: Optional[str]) -> dict:
    """The signed-in person (demo: from the X-User header; real version: Microsoft 365 token)."""
    person = master.team_member(x_user or "")
    if not person:
        raise HTTPException(status_code=401, detail="Please sign in.")
    return person


def qa_user(x_user: Optional[str]) -> dict:
    person = signed_in(x_user)
    if not can_edit_records(person):
        raise HTTPException(status_code=403, detail="Only QA (QA Admin, QA Manager) or an administrator can change records.")
    return person


def admin_user(x_user: Optional[str]) -> dict:
    """The signed-in person (sent by the frontend in the X-User header) must be an administrator.

    Demo only: a real version checks the Microsoft 365 sign-in instead of trusting a header.
    """
    person = master.team_member(x_user or "")
    if not is_admin(person):
        raise HTTPException(status_code=403, detail="Only the web administrator can do this.")
    return person


@app.get("/api/health")
def health() -> dict:
    """Simple check that the backend is running."""
    return {"status": "ok", "customers_loaded": len(master.customers)}


# ---------- fake sales/purchases export ----------
@app.get("/api/master")
def get_master_data() -> dict:
    """Customers, products, suppliers and team, for drop-down lists."""
    return {
        "customers": master.customers,
        "products": master.products,
        "suppliers": master.suppliers,
        "team": master.active_team(),
    }


@app.get("/api/master/summary")
def master_summary() -> dict:
    """Numbers for the Master Data overview cards."""
    batches = {p["batch_number"] for p in master.purchases} | {b["batch_number"] for b in master.batches}
    return {
        "source": master.source,
        "loaded_at": master.loaded_at,
        "customers": len(master.customers),
        "products": len(master.products),
        "batches": len(batches),
        "suppliers": len(master.suppliers),
        "sales_lines": len(master.sales),
        "purchase_lines": len(master.purchases),
        "documents": len(documents.all()),
    }


@app.get("/api/master/table/{name}")
def master_table(name: str) -> list[dict]:
    """One master-data table for the Master Data tabs."""
    tables = {"customers": master.customers, "products": master.products, "suppliers": master.suppliers,
              "sales": master.sales, "purchases": master.purchases, "batches": master.batches}
    if name not in tables:
        raise HTTPException(status_code=404, detail="Unknown table.")
    return tables[name]


@app.post("/api/master/import")
async def import_sap(files: list[UploadFile] = File(...), x_user: Optional[str] = Header(None)) -> dict:
    """Administrator uploads the 4 SAP query results (Excel/CSV). Saved locally, never on GitHub."""
    admin_user(x_user)
    data = [(f.filename or "file", await f.read()) for f in files]
    try:
        result, counts, warnings = import_files(data, master.team)
    except ImportError_ as e:
        raise HTTPException(status_code=400, detail=str(e))
    store = JsonStore(LOCAL_MASTER_FILE, {})
    store.save(result)
    master.use(store)
    return {"counts": counts, "warnings": warnings, "summary": master_summary()}


@app.delete("/api/master/import")
def back_to_demo_data(x_user: Optional[str] = Header(None)) -> dict:
    """Go back to the fake demo data (the local SAP file is renamed, not deleted)."""
    admin_user(x_user)
    if LOCAL_MASTER_FILE.exists():
        LOCAL_MASTER_FILE.replace(LOCAL_MASTER_FILE.with_suffix(f".{datetime.now():%Y%m%d-%H%M%S}.bak"))
    master.use(JsonStore(MASTER_DATA_FILE, {}))
    return master_summary()


# ---------- users, settings, documents ----------
@app.get("/api/users")
def list_users() -> list[dict]:
    """Everyone, active or not (the Users page)."""
    return master.team


@app.post("/api/users", status_code=201)
def add_user(data: UserIn, x_user: Optional[str] = Header(None)) -> dict:
    admin_user(x_user)
    return run(users.add, data)


@app.patch("/api/users/{email}")
def update_user(email: str, data: UserUpdate, x_user: Optional[str] = Header(None)) -> dict:
    return run(users.update, email, data, admin_user(x_user))


@app.get("/api/templates")
def list_templates() -> dict:
    """Email templates and the placeholders they can use."""
    return {"templates": templates.all(), "placeholders": PLACEHOLDERS}


def _template_call(fn, *args):
    try:
        return fn(*args)
    except PermissionError as e:
        raise HTTPException(status_code=403, detail=str(e))
    except TemplateError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.put("/api/templates/{key}")
def save_template(key: str, data: TemplateIn, x_user: Optional[str] = Header(None)) -> dict:
    """Only the QA Admin or QA Manager. Each save raises the version and keeps the old text."""
    person = master.team_member(x_user or "") or {}
    return _template_call(templates.save, key, data, person)


@app.post("/api/templates/{key}/reset")
def reset_template(key: str, x_user: Optional[str] = Header(None)) -> dict:
    person = master.team_member(x_user or "") or {}
    return _template_call(templates.reset, key, person)


# ---------- drop-down lists (administrator) ----------
LOCKED_VALUES = {  # values the app's own rules use, so they cannot be removed
    "causes": ["Not yet determined", "Supplies (supplier)"],
    "departments": ["Quality, Safety & Health"],
    "severities": ["Incident", "Deviation", "Critical deviation"],
    "action_types": ["Corrective action"],
}


def _lists_view() -> dict:
    view = {key: {"label": label, "values": list(values), "default": DEFAULTS[key],
                  "locked": LOCKED_VALUES.get(key, []), "from_sap": False}
            for key, (label, values) in EDITABLE.items()}
    if master.sectors:
        view["sectors"].update(values=list(master.sectors), from_sap=True)
    return view


@app.get("/api/settings/lists")
def get_editable_lists() -> dict:
    return _lists_view()


@app.put("/api/settings/lists")
def save_editable_lists(data: dict[str, list[str]], x_user: Optional[str] = Header(None)) -> dict:
    """Administrator changes the drop-down lists. Old records keep their old values."""
    admin_user(x_user)
    clean: dict[str, list[str]] = {}
    for key, values in data.items():
        if key not in EDITABLE:
            raise HTTPException(status_code=400, detail=f"The list '{key}' cannot be edited here.")
        if key == "sectors" and master.sectors:
            continue  # comes from SAP: change the BP Properties in SAP and import again
        items = [v.strip() for v in values if v and v.strip()]
        if not items:
            raise HTTPException(status_code=400, detail=f"{EDITABLE[key][0]}: the list cannot be empty.")
        if len(set(i.lower() for i in items)) != len(items):
            raise HTTPException(status_code=400, detail=f"{EDITABLE[key][0]}: a value appears twice.")
        if any(len(i) > 60 for i in items):
            raise HTTPException(status_code=400, detail=f"{EDITABLE[key][0]}: keep each value under 60 characters.")
        for keep in LOCKED_VALUES.get(key, []):
            if keep not in items:
                raise HTTPException(status_code=400, detail=f"{EDITABLE[key][0]}: '{keep}' is needed by the app and must stay.")
        clean[key] = items
    current = settings.store.load()
    current["lists"] = {**current.get("lists", {}), **clean}
    settings.store.save(current)
    apply_overrides(current["lists"])
    return _lists_view()


@app.get("/api/settings")
def get_settings() -> dict:
    return settings.get()


@app.put("/api/settings")
def save_settings(data: SettingsIn, x_user: Optional[str] = Header(None)) -> dict:
    admin_user(x_user)
    return run(settings.save, data)


@app.put("/api/settings/follow-ups")
def save_follow_up_rules(data: FollowUpRulesIn, x_user: Optional[str] = Header(None)) -> dict:
    """Follow-up rules: the web Administrator or the QA Manager (her rule, 21 Dec)."""
    person = signed_in(x_user)
    if not is_admin(person) and person.get("role") != "QA Manager":
        raise HTTPException(status_code=403, detail="Only the Administrator or the QA Manager can change the follow-up rules.")
    return run(settings.save_follow_up_rules, data)


@app.get("/api/documents")
def list_documents() -> list[dict]:
    """Controlled documents: procedures, forms, registers, with versions (and which have a PDF)."""
    return documents.all_with_pdfs()


@app.get("/api/documents/{number}/pdf")
def document_pdf(number: str, version: str = ""):
    """Open the full document as a PDF in the browser (current version unless one is given)."""
    doc = documents.get(number)
    if not doc:
        raise HTTPException(status_code=404, detail=f"No document {number}.")
    path = documents.pdf_path(number, version or doc["version"])
    if not path:
        raise HTTPException(status_code=404, detail=f"No PDF for {number} version {version or doc['version']} yet.")
    return FileResponse(path, media_type="application/pdf", filename=f"{number}-v{version or doc['version']}.pdf",
                        content_disposition_type="inline")


@app.post("/api/documents/{number}/pdf")
async def upload_document_pdf(number: str, version: str, file: UploadFile = File(...),
                              x_user: Optional[str] = Header(None)) -> dict:
    """QA uploads the PDF of one version. Stored in data/local/ (never pushed to GitHub)."""
    qa_user(x_user)
    content = await file.read()
    return run(documents.save_pdf, number, version, content)


@app.post("/api/documents")
def save_document(data: DocumentIn, x_user: Optional[str] = Header(None)) -> dict:
    qa_user(x_user)
    return run(documents.save, data)


@app.get("/api/inbox")
def inbox() -> list[dict]:
    """The QA mailbox. Demo: fake emails. Later: Microsoft Graph when .env has the M365 settings."""
    mails = JsonStore(INBOX_FILE, []).load()
    used = {c.email_id: c.id for c in service.find_all() if c.email_id}
    return [{**m, "record_id": used.get(m["id"], "")} for m in sorted(mails, key=lambda m: m["received"], reverse=True)]


# ---------- register (like the Excel register) ----------
@app.get("/api/register")
def get_register() -> dict:
    return {"document": documents.header("A05"), "rows": register_rows(service.find_all())}


@app.get("/api/register.xlsx")
def get_register_xlsx() -> Response:
    data = register_xlsx(service.find_all(), documents.header("A05"), settings.get()["company_name"])
    return Response(
        content=data,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": 'attachment; filename="corrective-action-register.xlsx"'},
    )


@app.get("/api/lists")
def get_lists() -> dict:
    """Drop-down values: report types, categories, severities, causes, departments."""
    lists = all_lists()
    if master.sectors:  # after a SAP import the sectors are SAP's BP Properties
        lists = {**lists, "sectors": master.sectors}
    return lists


@app.get("/api/sales")
def get_sales(customer_id: str) -> list[dict]:
    """Sales lines (invoice, product, batch) of one customer."""
    return master.sales_for_customer(customer_id)


@app.get("/api/purchases")
def get_purchases(product_code: str = "") -> list[dict]:
    """Supplier receipts (batch, our PO, supplier, date), for records with no customer."""
    return master.purchases_list(product_code)


@app.get("/api/sample-emails")
def get_sample_emails() -> list[dict]:
    """Fake customer emails to demo the AI reading."""
    return JsonStore(SAMPLE_EMAILS_FILE, []).load()


# ---------- complaints ----------
@app.get("/api/complaints", response_model=list[Complaint])
def list_complaints(
    type: Optional[str] = Query(None, description="Report type"),
    status: Optional[str] = None,
    category: Optional[str] = None,
    severity: Optional[str] = None,
    overdue: bool = False,
    q: Optional[str] = Query(None, description="Search text"),
):
    return service.find_all(type, status, category, severity, overdue, q)


@app.get("/api/complaints/{complaint_id}", response_model=Complaint)
def get_complaint(complaint_id: str):
    return run(service.get, complaint_id)


@app.post("/api/complaints", response_model=Complaint, status_code=201)
def create_complaint(data: ComplaintCreate, x_user: Optional[str] = Header(None)):
    """Anyone signed in may report a problem (ISO 45001: everyone can report). QA classifies it."""
    person = signed_in(x_user)
    cfg = settings.get()
    roles = {"plan": cfg.get("approval_plan_roles", []), "closure": cfg.get("approval_closure_roles", [])}
    created = run(service.create, data, roles)
    return service.log(created.id, person, "Record created", f"{created.report_type}, source: {created.source}")


def _label(field: str) -> str:
    return field.replace("_", " ").capitalize()


class ApproversIn(BaseModel):
    gate: str
    roles: list[str]


@app.put("/api/complaints/{complaint_id}/approvers", response_model=Complaint)
def set_approvers(complaint_id: str, data: ApproversIn, x_user: Optional[str] = Header(None)):
    """QA chooses who signs a gate on this record, before the first signature."""
    person = qa_user(x_user)
    run(service.set_approvers, complaint_id, data.gate, data.roles)
    step = "action plan" if data.gate == "plan" else "closure"
    return service.log(complaint_id, person, "Approvers changed", f"{step}: {' -> '.join(r for r in APPROVAL_CHAIN if r in data.roles)}")


@app.patch("/api/complaints/{complaint_id}", response_model=Complaint)
def update_complaint(complaint_id: str, data: ComplaintUpdate, x_user: Optional[str] = Header(None)):
    person = qa_user(x_user)
    before = run(service.get, complaint_id)
    after = run(service.update, complaint_id, data)
    changed = [f for f in data.model_dump(exclude_unset=True) if getattr(before, f, None) != getattr(after, f, None)]
    if not changed:
        return after
    after = service.log(complaint_id, person, "Record edited", "Changed: " + ", ".join(_label(f) for f in changed))
    if "severity" in changed:  # a QA person chose the class: that is the confirmation
        run(service.confirm_severity, complaint_id, after.severity, person["name"])
        after = service.log(complaint_id, person, "Severity confirmed", _severity_detail(after))
    return after


def _severity_detail(c: Complaint) -> str:
    return c.severity + (f" (AI suggested {c.severity_ai})" if c.severity_ai else "")


class SeverityIn(BaseModel):
    severity: str


@app.post("/api/complaints/{complaint_id}/severity", response_model=Complaint)
def confirm_severity(complaint_id: str, data: SeverityIn, x_user: Optional[str] = Header(None)):
    """QA confirms the severity class (the AI only suggests it)."""
    person = qa_user(x_user)
    after = run(service.confirm_severity, complaint_id, data.severity, person["name"])
    return service.log(complaint_id, person, "Severity confirmed", _severity_detail(after))


class DuplicateIn(BaseModel):
    duplicate_of: str
    reason: str


@app.post("/api/complaints/{complaint_id}/duplicate", response_model=Complaint)
def close_as_duplicate(complaint_id: str, data: DuplicateIn, x_user: Optional[str] = Header(None)):
    """QA closes a record entered twice. It is kept, not deleted (ISO 9001 7.5.3)."""
    person = qa_user(x_user)
    after = run(service.close_as_duplicate, complaint_id, data.duplicate_of, data.reason, person["name"])
    return service.log(complaint_id, person, "Closed as duplicate", after.closure_notes)


@app.post("/api/complaints/{complaint_id}/ai-severity", response_model=Complaint)
def ai_severity(complaint_id: str, x_user: Optional[str] = Header(None)):
    """Ask the AI to suggest a severity class for a record typed by hand."""
    person = qa_user(x_user)
    complaint = run(service.get, complaint_id)
    answer = run(extractor.suggest_severity, complaint.model_dump())
    if not answer["severity"]:
        raise HTTPException(status_code=400, detail="The AI could not suggest a severity. Please choose it yourself.")
    run(service.set_ai_severity, complaint_id, answer["severity"], answer["reason"])
    return service.log(complaint_id, person, "AI suggested severity", f"{answer['severity']}: {answer['reason']}")


@app.post("/api/complaints/{complaint_id}/approve", response_model=Complaint)
def approve(complaint_id: str, data: ApprovalRequest, x_user: Optional[str] = Header(None)):
    """Sign a gate (plan or closure): QA Admin -> QA Manager -> Director."""
    person = signed_in(x_user)
    if person["name"] != data.user:
        raise HTTPException(status_code=403, detail="You can only sign with your own name.")
    after = run(service.approve, complaint_id, data)
    step = "action plan" if data.gate == "plan" else "closure"
    detail = f"{step} as {person['role']}" + (f": {data.comment}" if data.comment else "")
    after = service.log(complaint_id, person, data.decision, detail)
    if data.gate == "closure" and after.status == "Closed":
        after = service.log(complaint_id, person, "Record closed", "all closure signatures complete")
    return after


@app.get("/api/similar")
def similar(product_code: str = "", batch_number: str = "", customer_id: str = "", exclude: str = "") -> list[dict]:
    """Earlier records with the same batch or product (duplicate warning)."""
    return service.similar(product_code, batch_number, customer_id, exclude)


@app.get("/api/complaints/{complaint_id}/emails")
def complaint_emails(complaint_id: str) -> list[dict]:
    """Emails the app WOULD send for this record. Shown only, never sent."""
    return previews.build(run(service.get, complaint_id))


@app.post("/api/complaints/{complaint_id}/actions", response_model=Complaint, status_code=201)
def add_action(complaint_id: str, data: ActionCreate, x_user: Optional[str] = Header(None)):
    person = qa_user(x_user)
    after = run(service.add_action, complaint_id, data)
    a = after.actions[-1]
    return service.log(complaint_id, person, f"Action {a.id} added",
                       f"{a.type}: {a.description} - {a.responsible}, due {a.due_date:%d/%m/%Y}")


@app.patch("/api/complaints/{complaint_id}/actions/{action_id}", response_model=Complaint)
def update_action(complaint_id: str, action_id: int, data: ActionUpdate, x_user: Optional[str] = Header(None)):
    """QA may change anything. The person responsible may record only their own result:
    status, what was done, and the completion date."""
    person = signed_in(x_user)
    if not can_edit_records(person):
        action = next((a for a in run(service.get, complaint_id).actions if a.id == action_id), None)
        if not action or action.responsible != person["name"]:
            raise HTTPException(status_code=403, detail="You can only update actions assigned to you.")
        extra = set(data.model_dump(exclude_unset=True)) - {"status", "action_taken", "completed_on", "evidence"}
        if extra or data.status == "Cancelled":
            raise HTTPException(status_code=403, detail="You can record only what was done and the date. Ask QA for other changes.")
    after = run(service.update_action, complaint_id, action_id, data)
    a = next(x for x in after.actions if x.id == action_id)
    fields = data.model_dump(exclude_unset=True)
    if fields.get("status") == "Done":
        event, detail = f"Action {action_id} done", f"{a.action_taken} ({a.completed_on:%d/%m/%Y})" + (
            f", evidence: Att. {', '.join(map(str, a.evidence))}" if a.evidence else "")
    elif fields.get("status") == "Cancelled":
        event, detail = f"Action {action_id} cancelled", a.cancel_reason
    elif fields.get("status") == "Open":
        event, detail = f"Action {action_id} reopened", ""
    else:
        event, detail = f"Action {action_id} changed", "Changed: " + ", ".join(_label(f) for f in fields)
    return service.log(complaint_id, person, event, detail)


@app.delete("/api/complaints/{complaint_id}/actions/{action_id}", response_model=Complaint)
def remove_action(complaint_id: str, action_id: int, x_user: Optional[str] = Header(None)):
    """QA removes a proposed action, before the action plan is signed."""
    person = qa_user(x_user)
    before = next((a for a in run(service.get, complaint_id).actions if a.id == action_id), None)
    run(service.remove_action, complaint_id, action_id)
    return service.log(complaint_id, person, f"Action {action_id} removed",
                       before.description if before else "")


class DeleteIn(BaseModel):
    reason: str


@app.post("/api/complaints/{complaint_id}/delete")
def delete_record(complaint_id: str, data: DeleteIn, x_user: Optional[str] = Header(None)) -> dict:
    """Delete a record entered by mistake (Administrator or QA Manager only). The record and its
    files are removed; one line stays in the audit trail (ISO 9001 7.5.3: deletions are traceable)."""
    person = signed_in(x_user)
    if not (is_admin(person) or person.get("role") == "QA Manager"):
        raise HTTPException(status_code=403, detail="Only the QA Manager or an administrator can delete a record.")
    if len(data.reason.strip()) < 5:
        raise HTTPException(status_code=400, detail="Please write why the record is deleted.")
    gone = run(service.delete, complaint_id)
    files = _att(attachments.delete_all, complaint_id)
    log = JsonStore(DELETIONS_FILE, [])
    log.save(log.load() + [{
        "record": gone.id, "record_type": gone.report_type, "at": datetime.now().isoformat(timespec="seconds"),
        "by": person["name"], "role": person.get("role", ""), "event": "Record deleted",
        "detail": f"{data.reason.strip()} ({len(gone.history)} history lines, {files} file(s) removed)",
    }])
    return {"deleted": gone.id}


@app.get("/api/audit")
def audit_trail(x_user: Optional[str] = Header(None)) -> list[dict]:
    """Every audit-trail line of every record, newest first (who approved what, who changed what)."""
    signed_in(x_user)
    rows = [{"record": c.id, "record_type": c.report_type, **h.model_dump(mode="json")}
            for c in service.find_all() for h in c.history]
    rows += JsonStore(DELETIONS_FILE, []).load()  # deleted records keep one line here
    return sorted(rows, key=lambda r: r["at"], reverse=True)


@app.get("/api/stats")
def get_stats() -> dict:
    """Numbers for the dashboard cards."""
    return service.stats()


# ---------- AI ----------
@app.post("/api/ai/extract")
def ai_extract(data: ExtractRequest) -> dict:
    """Read a pasted customer email and return pre-filled complaint fields.

    Nothing is saved: the user checks the fields and then saves the complaint.
    """
    return run(extractor.extract, data.email_text)


@app.post("/api/complaints/{complaint_id}/ai-suggest")
def ai_suggest(complaint_id: str, x_user: Optional[str] = Header(None)) -> dict:
    qa_user(x_user)
    """AI suggests possible causes and corrective actions (nothing is saved)."""
    complaint = run(service.get, complaint_id)
    return run(extractor.suggest, complaint.model_dump())


class ActionEmailIn(BaseModel):
    template: str  # template key, e.g. "supplier_complaint", "customer_update", "action_assignment"
    colleague: str = ""  # team member name, for colleague templates


def _may_work_on_action(person: dict, complaint, action_id: int):
    action = next((a for a in complaint.actions if a.id == action_id), None)
    if not action:
        raise HTTPException(status_code=404, detail=f"Action {action_id} was not found.")
    if not can_edit_records(person) and action.responsible != person["name"]:
        raise HTTPException(status_code=403, detail="Only QA or the person responsible for this action can do this.")
    return action


@app.post("/api/complaints/{complaint_id}/actions/{action_id}/email-draft")
def action_email_draft(complaint_id: str, action_id: int, data: ActionEmailIn,
                       x_user: Optional[str] = Header(None)) -> dict:
    """Draft the email that carries out an action, from one of the Email templates (so every
    email the app proposes follows the approved wording). Nothing is sent: the person checks it,
    sends it from Outlook and saves it as evidence of the action."""
    person = signed_in(x_user)
    c = run(service.get, complaint_id)
    action = _may_work_on_action(person, c, action_id)
    try:
        t = templates.get(data.template)
    except TemplateError as e:
        raise HTTPException(status_code=404, detail=str(e))
    audience = t.get("audience", "")
    if audience not in ("customer", "supplier", "colleague"):
        raise HTTPException(status_code=400, detail=f"'{t['name']}' is not used for action emails.")
    cfg = settings.get()
    customer = master.customer(c.customer_id) if c.customer_id else None
    supplier = master.supplier(c.supplier_id) if c.supplier_id else None
    sales = (customer or {}).get("sales_person_email", "")
    if audience == "supplier":
        # No supplier in the master data (e.g. not imported yet): the person types the address.
        name = supplier["name"] if supplier else (c.supplier_name or "[Supplier Name]")
        to, cc = (supplier or {}).get("email", ""), previews._copies(cfg, "supplier", sales)
    elif audience == "customer":
        name = c.contact_name or c.customer_name or "[Contact Name]"
        to, cc = c.contact_email, previews._copies(cfg, "customer", sales)
    else:
        mate = master.team_member(data.colleague or action.responsible)
        if not mate:
            raise HTTPException(status_code=400, detail="Please choose a colleague.")
        name, to = mate["name"], mate["email"]
        boss = master.team_by_role(cfg.get("late_reminder_cc_role", "QA Manager")) or {}
        cc = boss.get("email", "") if data.template == "reminder_overdue" else ""
    days_left = (action.due_date - date.today()).days
    values = {
        **previews.values(c, cfg),
        "Action Number": action.id, "Action Type": action.type.lower(), "Action Description": action.description,
        "Responsible": action.responsible, "Due Date": f"{action.due_date:%d/%m/%Y}",
        "Days Left": days_left, "Days Overdue": -days_left, "Recipient Name": name,
    }
    if audience == "supplier":
        values["Supplier Name"] = name
    return {"to": to, "cc": cc, "subject": fill(t["subject"], values), "body": fill(t["body"], values),
            "template": t["name"], "version": t.get("version", 1), "action_id": action.id}


ALL_RESPONSIBLE = "__all__"


@app.post("/api/complaints/{complaint_id}/email-draft")
def record_email_draft(complaint_id: str, data: ActionEmailIn, x_user: Optional[str] = Header(None)) -> dict:
    """Draft a record-level email (E04 step 8: final reply to the customer, result to the responsible
    persons) from an Email template. Shown only: the person sends it from Outlook and saves it."""
    qa_user(x_user)
    c = run(service.get, complaint_id)
    try:
        t = templates.get(data.template)
    except TemplateError as e:
        raise HTTPException(status_code=404, detail=str(e))
    audience = t.get("audience", "")
    if audience not in ("customer", "supplier", "colleague"):
        raise HTTPException(status_code=400, detail=f"'{t['name']}' is not used here.")
    cfg = settings.get()
    customer = master.customer(c.customer_id) if c.customer_id else None
    supplier = master.supplier(c.supplier_id) if c.supplier_id else None
    sales = (customer or {}).get("sales_person_email", "")
    if audience == "customer":
        name, to, cc = c.contact_name or c.customer_name or "[Contact Name]", c.contact_email, previews._copies(cfg, "customer", sales)
    elif audience == "supplier":
        name = supplier["name"] if supplier else (c.supplier_name or "[Supplier Name]")
        to, cc = (supplier or {}).get("email", ""), previews._copies(cfg, "supplier", sales)
    elif data.colleague and data.colleague != ALL_RESPONSIBLE:
        mate = master.team_member(data.colleague)
        if not mate:
            raise HTTPException(status_code=400, detail="Please choose a colleague.")
        name, to, cc = mate["name"], mate["email"], ""
    else:
        # Everyone responsible for an action in this record, plus the customer's sales person.
        emails = [a.responsible_email for a in c.actions if a.responsible_email] + ([sales] if sales else [])
        name, to, cc = "colleagues", "; ".join(dict.fromkeys(emails)), ""
    values = {**previews.values(c, cfg), "Recipient Name": name}
    if audience == "supplier":
        values["Supplier Name"] = name
    return {"to": to, "cc": cc, "subject": fill(t["subject"], values), "body": fill(t["body"], values),
            "template": t["name"], "version": t.get("version", 1), "action_id": None}


# ---------- attachments (evidence, emails received and sent) ----------
def _att(fn, *args):
    try:
        return fn(*args)
    except AttachmentError as e:
        raise HTTPException(status_code=400, detail=str(e))


def _may_add_evidence(person: dict, complaint_id: str) -> None:
    """QA, or a person with an action in this record (to add proof of their own action)."""
    if can_edit_records(person):
        return
    if not any(a.responsible == person["name"] for a in run(service.get, complaint_id).actions):
        raise HTTPException(status_code=403, detail="Only QA or people with an action in this record can add files.")


@app.get("/api/complaints/{complaint_id}/attachments")
def list_attachments(complaint_id: str) -> dict:
    run(service.get, complaint_id)
    return {"kinds": ATTACHMENT_KINDS, "items": _att(attachments.all, complaint_id)}


@app.post("/api/complaints/{complaint_id}/attachments", status_code=201)
async def upload_attachments(complaint_id: str, files: list[UploadFile] = File(...), kind: str = "",
                             description: str = "", x_user: Optional[str] = Header(None)) -> list[dict]:
    """Add one or more files. Emails (.msg/.eml) also add their own attachments."""
    person = signed_in(x_user)
    _may_add_evidence(person, complaint_id)
    data = [(f.filename or "file", await f.read()) for f in files]
    added = _att(attachments.add_files, complaint_id, data, person["name"], kind, description)
    if added:
        service.log(complaint_id, person, "Attachments added",
                    ", ".join(f"Att. {x['no']} {x['filename']}" for x in added))
    return added


@app.post("/api/complaints/{complaint_id}/attachments/sent-email", status_code=201)
def archive_sent_email(complaint_id: str, mail: SentEmail, x_user: Optional[str] = Header(None)) -> dict:
    """An email was sent from Outlook: keep a copy in the record. With action_id, it is also
    linked to that action as evidence (QA or the person responsible for the action)."""
    if mail.action_id is None:
        person = qa_user(x_user)
        run(service.get, complaint_id)
    else:
        person = signed_in(x_user)
        action = _may_work_on_action(person, run(service.get, complaint_id), mail.action_id)
    sender = person.get("email") or settings.get().get("qa_mailbox", "")
    item = _att(attachments.add_sent_email, complaint_id, mail, person["name"], sender)
    if mail.action_id is not None:
        run(service.update_action, complaint_id, mail.action_id,
            ActionUpdate(evidence=[*action.evidence, item["no"]]))
    service.log(complaint_id, person, "Email sent and archived",
                f"Att. {item['no']} to {mail.to}: {mail.subject}" + (f" (evidence of action {mail.action_id})" if mail.action_id else ""))
    if mail.expect_reply:
        kind = mail.audience if mail.audience in ("supplier", "customer") else "other"
        days = int(settings.get().get(f"followup_{kind}_days", 3))
        after = service.add_follow_up(complaint_id, kind=kind, to=mail.to, cc=mail.cc, subject=mail.subject,
                                      owner=person["name"], sent_on=date.today(),
                                      reply_by=date.today() + timedelta(days=days),
                                      attachment_no=item["no"], action_id=mail.action_id)
        f = after.follow_ups[-1]
        service.log(complaint_id, person, f"Waiting for reply {f.id}", f"from {mail.to}, by {f.reply_by:%d/%m/%Y}")
    return item


# ---------- follow-ups: external emails waiting for a reply ----------
def _may_follow_up(person: dict, c: Complaint, follow_up_id: int):
    f = next((x for x in c.follow_ups if x.id == follow_up_id), None)
    if not f:
        raise HTTPException(status_code=404, detail=f"Follow-up {follow_up_id} was not found.")
    if not can_edit_records(person) and f.owner != person["name"]:
        raise HTTPException(status_code=403, detail="Only QA or the person who sent this email can change it.")
    return f


@app.patch("/api/complaints/{complaint_id}/follow-ups/{follow_up_id}", response_model=Complaint)
def update_follow_up(complaint_id: str, follow_up_id: int, data: FollowUpUpdate, x_user: Optional[str] = Header(None)):
    """Change the reply-by date (= the reminder date), or close it: reply received / no reply needed."""
    person = signed_in(x_user)
    _may_follow_up(person, run(service.get, complaint_id), follow_up_id)
    after = run(service.update_follow_up, complaint_id, follow_up_id, data)
    f = next(x for x in after.follow_ups if x.id == follow_up_id)
    if data.status and data.status != "Waiting":
        event, detail = f"Follow-up {follow_up_id}: {data.status.lower()}", f"{f.to}: {f.subject}"
    else:
        event, detail = f"Follow-up {follow_up_id}: reply-by date changed", f"new date {f.reply_by:%d/%m/%Y}"
    return service.log(complaint_id, person, event, detail)


def _follow_up_values(c: Complaint, f) -> dict:
    cfg = settings.get()
    supplier = master.supplier(c.supplier_id) if c.supplier_id else None
    who = {"supplier": (supplier or {}).get("name") or c.supplier_name or "the supplier",
           "customer": c.contact_name or c.customer_name or "the customer"}.get(f.kind, f.to)
    return {**previews.values(c, cfg), "Original Subject": f.subject, "Sent Date": f"{f.sent_on:%d/%m/%Y}",
            "Reply By": f"{f.reply_by:%d/%m/%Y}", "Waiting For": who, "Reminders Sent": f.reminders,
            "Recipient Name": who}


@app.post("/api/complaints/{complaint_id}/follow-ups/{follow_up_id}/reminder-draft")
def follow_up_reminder_draft(complaint_id: str, follow_up_id: int, x_user: Optional[str] = Header(None)) -> dict:
    """Draft the reminder to the outside party (from the template). A person checks and sends it."""
    person = signed_in(x_user)
    c = run(service.get, complaint_id)
    f = _may_follow_up(person, c, follow_up_id)
    t = templates.get("followup_reminder")
    values = _follow_up_values(c, f)
    values["Reply By"] = f"{date.today() + timedelta(days=int(settings.get().get('followup_repeat_days', 3))):%d/%m/%Y}"
    return {"to": f.to, "cc": f.cc, "subject": fill(t["subject"], values), "body": fill(t["body"], values),
            "template": t["name"], "version": t.get("version", 1), "action_id": f.action_id}


class ReminderSentIn(BaseModel):
    to: str
    cc: str = ""
    subject: str
    body: str


@app.post("/api/complaints/{complaint_id}/follow-ups/{follow_up_id}/reminder-sent", response_model=Complaint)
def follow_up_reminder_sent(complaint_id: str, follow_up_id: int, mail: ReminderSentIn, x_user: Optional[str] = Header(None)):
    """The reminder was sent from Outlook: archive it, count it, and wait again (repeat days from Settings)."""
    person = signed_in(x_user)
    f = _may_follow_up(person, run(service.get, complaint_id), follow_up_id)
    sender = person.get("email") or settings.get().get("qa_mailbox", "")
    item = _att(attachments.add_sent_email, complaint_id,
                SentEmail(to=mail.to, cc=mail.cc, subject=mail.subject, body=mail.body), person["name"], sender)
    nxt = date.today() + timedelta(days=int(settings.get().get("followup_repeat_days", 3)))
    run(service.update_follow_up, complaint_id, follow_up_id, FollowUpUpdate(), nxt)
    return service.log(complaint_id, person, f"Follow-up {follow_up_id}: reminder {f.reminders + 1} sent",
                       f"Att. {item['no']} to {mail.to}; next reply-by {nxt:%d/%m/%Y}")


@app.get("/api/complaints/{complaint_id}/attachments/{no}")
def get_attachment(complaint_id: str, no: int, download: bool = False):
    item, path = _att(attachments.get, complaint_id, no)
    inline = not download and (item["content_type"].startswith(("image/", "audio/", "video/"))
                               or item["content_type"] in ("application/pdf", "text/plain"))
    return FileResponse(path, media_type=item["content_type"], filename=item["filename"],
                        content_disposition_type="inline" if inline else "attachment")


@app.get("/api/complaints/{complaint_id}/attachments/{no}/text")
def attachment_email_text(complaint_id: str, no: int) -> dict:
    """Show an archived email (.msg/.eml) as text in the app."""
    item, path = _att(attachments.get, complaint_id, no)
    mail = run(read_email_file, item["filename"], path.read_bytes())
    return mail.model_dump()


# ---------- email files ----------
@app.post("/api/emails/parse", response_model=EmailText)
async def parse_email(file: UploadFile = File(...)):
    """Read a dropped .eml or Outlook .msg file and return its text."""
    content = await file.read()
    if len(content) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="This file is bigger than 15 MB.")
    return run(read_email_file, file.filename or "", content)
