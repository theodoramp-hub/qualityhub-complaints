"""QualityHub Complaints - backend entry point.

FastAPI turns the Python functions below into web addresses (API endpoints)
that the browser can call. Open http://127.0.0.1:8000/docs to try them.
"""

from typing import Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware

from .complaints import ComplaintService, NotFoundError, RuleError
from .config import COMPLAINTS_FILE, MASTER_DATA_FILE, SAMPLE_EMAILS_FILE
from .models import (
    ActionCreate,
    ActionUpdate,
    CloseRequest,
    Complaint,
    ComplaintCreate,
    ComplaintUpdate,
)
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


def run(fn, *args):
    """Call the service and turn our errors into clear HTTP answers."""
    try:
        return fn(*args)
    except NotFoundError as e:
        raise HTTPException(status_code=404, detail=str(e))
    except RuleError as e:
        raise HTTPException(status_code=400, detail=str(e))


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
        "team": master.team,
    }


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
    status: Optional[str] = None,
    category: Optional[str] = None,
    severity: Optional[str] = None,
    overdue: bool = False,
    q: Optional[str] = Query(None, description="Search text"),
):
    return service.find_all(status, category, severity, overdue, q)


@app.get("/api/complaints/{complaint_id}", response_model=Complaint)
def get_complaint(complaint_id: str):
    return run(service.get, complaint_id)


@app.post("/api/complaints", response_model=Complaint, status_code=201)
def create_complaint(data: ComplaintCreate):
    return run(service.create, data)


@app.patch("/api/complaints/{complaint_id}", response_model=Complaint)
def update_complaint(complaint_id: str, data: ComplaintUpdate):
    return run(service.update, complaint_id, data)


@app.post("/api/complaints/{complaint_id}/close", response_model=Complaint)
def close_complaint(complaint_id: str, data: CloseRequest):
    return run(service.close, complaint_id, data.closure_notes)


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
