"""QualityHub Complaints - backend entry point.

FastAPI turns the Python functions below into web addresses (API endpoints)
that the browser can call. Open http://127.0.0.1:8000/docs to try them.
"""

from typing import Optional

from fastapi import FastAPI, File, Header, HTTPException, Query, UploadFile
from fastapi.responses import Response
from fastapi.middleware.cors import CORSMiddleware

from .admin import (
    DocumentIn, DocumentService, PermissionError_, RuleError_, SettingsIn, SettingsService,
    UserIn, UserService, UserUpdate, is_admin,
)
from .ai import AIError, EmailExtractor
from .register import register_rows, register_xlsx
from .complaints import ComplaintService, NotFoundError, RuleError
from .emails import EmailFileError, EmailPreviews, read_email_file
from .templates import PLACEHOLDERS, TemplateError, TemplateIn, TemplateService
from .config import (
    COMPLAINTS_FILE,
    DOCUMENTS_FILE,
    INBOX_FILE,
    MASTER_DATA_FILE,
    SETTINGS_FILE,
    TEMPLATES_FILE,
    OPENAI_API_KEY,
    OPENAI_MODEL,
    SAMPLE_EMAILS_FILE,
)
from .models import (
    ActionCreate,
    ActionUpdate,
    ApprovalRequest,
    Complaint,
    ComplaintCreate,
    ComplaintUpdate,
    EmailText,
    ExtractRequest,
)
from .lists import all_lists
from .storage import JsonStore, MasterData

app = FastAPI(title="QualityHub Complaints API", version="0.1.0")

# CORS: lets the frontend (running on another port, 5173) call this API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

master = MasterData(JsonStore(MASTER_DATA_FILE, {}))
service = ComplaintService(JsonStore(COMPLAINTS_FILE, []), master)
extractor = EmailExtractor(master, OPENAI_API_KEY, OPENAI_MODEL)
settings = SettingsService(JsonStore(SETTINGS_FILE, {}))
documents = DocumentService(JsonStore(DOCUMENTS_FILE, []))
users = UserService(master)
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


def admin_user(x_user: Optional[str]) -> dict:
    """The signed-in person (sent by the frontend in the X-User header) must be an administrator.

    Demo only: a real version checks the Microsoft 365 sign-in instead of trusting a header.
    """
    person = master.team_member(x_user or "")
    if not is_admin(person):
        raise HTTPException(status_code=403, detail="Only administrators (QA Admin, QA Manager, Director) can do this.")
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
    batches = {p["batch_number"] for p in master.purchases}
    return {
        "source": settings.get()["data_source"],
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
              "sales": master.sales, "purchases": master.purchases}
    if name not in tables:
        raise HTTPException(status_code=404, detail="Unknown table.")
    return tables[name]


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


@app.get("/api/settings")
def get_settings() -> dict:
    return settings.get()


@app.put("/api/settings")
def save_settings(data: SettingsIn, x_user: Optional[str] = Header(None)) -> dict:
    admin_user(x_user)
    return run(settings.save, data)


@app.get("/api/documents")
def list_documents() -> list[dict]:
    """Controlled documents: procedures, forms, registers, with versions."""
    return documents.all()


@app.post("/api/documents")
def save_document(data: DocumentIn, x_user: Optional[str] = Header(None)) -> dict:
    admin_user(x_user)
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
    return all_lists()


@app.get("/api/sales")
def get_sales(customer_id: str) -> list[dict]:
    """Sales lines (invoice, product, batch) of one customer."""
    return master.sales_for_customer(customer_id)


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
def create_complaint(data: ComplaintCreate):
    return run(service.create, data)


@app.patch("/api/complaints/{complaint_id}", response_model=Complaint)
def update_complaint(complaint_id: str, data: ComplaintUpdate):
    return run(service.update, complaint_id, data)


@app.post("/api/complaints/{complaint_id}/approve", response_model=Complaint)
def approve(complaint_id: str, data: ApprovalRequest):
    """Sign a gate (plan or closure): QA Admin -> QA Manager -> Director."""
    return run(service.approve, complaint_id, data)


@app.get("/api/similar")
def similar(product_code: str = "", batch_number: str = "", customer_id: str = "", exclude: str = "") -> list[dict]:
    """Earlier records with the same batch or product (duplicate warning)."""
    return service.similar(product_code, batch_number, customer_id, exclude)


@app.get("/api/complaints/{complaint_id}/emails")
def complaint_emails(complaint_id: str) -> list[dict]:
    """Emails the app WOULD send for this record. Shown only, never sent."""
    return previews.build(run(service.get, complaint_id))


@app.post("/api/complaints/{complaint_id}/actions", response_model=Complaint, status_code=201)
def add_action(complaint_id: str, data: ActionCreate):
    return run(service.add_action, complaint_id, data)


@app.patch("/api/complaints/{complaint_id}/actions/{action_id}", response_model=Complaint)
def update_action(complaint_id: str, action_id: int, data: ActionUpdate):
    return run(service.update_action, complaint_id, action_id, data)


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
def ai_suggest(complaint_id: str) -> dict:
    """AI suggests possible causes and corrective actions (nothing is saved)."""
    complaint = run(service.get, complaint_id)
    return run(extractor.suggest, complaint.model_dump())


# ---------- email files ----------
@app.post("/api/emails/parse", response_model=EmailText)
async def parse_email(file: UploadFile = File(...)):
    """Read a dropped .eml or Outlook .msg file and return its text."""
    content = await file.read()
    if len(content) > 15 * 1024 * 1024:
        raise HTTPException(status_code=400, detail="This file is bigger than 15 MB.")
    return run(read_email_file, file.filename or "", content)
