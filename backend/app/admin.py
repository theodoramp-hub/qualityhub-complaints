"""Administration: users, settings and controlled documents.

- UserService: the Users page (add people, change role/department, switch active).
- SettingsService: the Settings page (company, reminders, target days, ...).
- DocumentService: controlled documents (procedures, forms, registers) with versions.
"""

import re
from datetime import date
from pathlib import Path
from typing import Optional

from pydantic import BaseModel, Field

EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"  # simple email check


def split_emails(text: str) -> list[str]:
    """'a@x.com; b@y.com' or one per line -> ['a@x.com', 'b@y.com']."""
    return [e.strip() for e in re.split(r"[;,\s]+", text or "") if e.strip()]

from .lists import ACCESS_LEVELS, APPROVAL_CHAIN, DEPARTMENTS, ROLES, access_of
from .storage import JsonStore, MasterData


class PermissionError_(Exception):
    """The signed-in person may not do this."""


class RuleError_(Exception):
    """The request breaks a rule (shown to the user)."""


ADMIN_ROLES = {"QA Admin", "QA Manager", "Director"}


def is_admin(person: Optional[dict]) -> bool:
    """Web administrator: Users, Settings, SAP / master data imports."""
    return access_of(person) == "Administrator"


def can_edit_records(person: Optional[dict]) -> bool:
    """QA work: edit records, assign actions, AI, emails, controlled documents."""
    return access_of(person) in ("Administrator", "QA")


# ---------------- users ----------------
class UserIn(BaseModel):
    name: str = Field(min_length=3)
    email: str = Field(pattern=EMAIL)
    title: str = ""
    role: str = "Staff"
    access: str = "User"
    department: str
    sectors: list[str] = []
    active: bool = True


class UserUpdate(BaseModel):
    title: Optional[str] = None
    role: Optional[str] = None
    access: Optional[str] = None
    department: Optional[str] = None
    sectors: Optional[list[str]] = None
    active: Optional[bool] = None


class UserService:
    def __init__(self, master: MasterData):
        self.master = master

    def _check(self, role: Optional[str], department: Optional[str], access: Optional[str] = None) -> None:
        if access is not None and access not in ACCESS_LEVELS:
            raise RuleError_(f"Access level must be one of: {', '.join(ACCESS_LEVELS)}.")
        if role is not None and role not in ROLES:
            raise RuleError_(f"Role must be one of: {', '.join(ROLES)}.")
        if department is not None and department not in DEPARTMENTS:
            raise RuleError_(f"Department must be one of: {', '.join(DEPARTMENTS)}.")

    def add(self, data: UserIn) -> dict:
        self._check(data.role, data.department, data.access)
        if any(t["email"].lower() == data.email.lower() for t in self.master.team):
            raise RuleError_("A user with this email already exists.")
        if any(t["name"] == data.name for t in self.master.team):
            raise RuleError_("A user with this name already exists.")
        person = data.model_dump()
        self.master.team.append(person)
        self.master.save_team()
        return person

    def update(self, email: str, data: UserUpdate, by: dict) -> dict:
        self._check(data.role, data.department, data.access)
        person = next((t for t in self.master.team if t["email"].lower() == email.lower()), None)
        if not person:
            raise RuleError_("User not found.")
        if person["email"] == by.get("email") and data.active is False:
            raise RuleError_("You cannot switch yourself off.")
        if person["email"] == by.get("email") and data.access not in (None, "Administrator"):
            raise RuleError_("You cannot remove your own administrator access. Ask another administrator.")
        for field, value in data.model_dump(exclude_unset=True).items():
            person[field] = value
        self.master.save_team()
        return person


# ---------------- settings ----------------
DEFAULT_SETTINGS = {
    "company_name": "Demo Chemicals Ltd",
    "qa_mailbox": "qa@qualityhub.example.com",
    "reminder_days_before": 7,
    "reminder_on_due_date": True,
    "reminder_days_after": 5,
    "late_reminder_cc_role": "QA Manager",
    # Target days per severity class: Δ03 v09 gives none, so they start empty.
    "target_days": {"Incident": None, "Deviation": None, "Critical deviation": None},
    "ai_enabled": True,
    "email_signature": "Quality Assurance\nDemo Chemicals Ltd",
    "data_source": "Fake demo data",
    # Who is always copied on emails to customers and to suppliers (her rule, 20 Dec).
    "customer_cc_sales_person": True,
    "customer_cc_directors": True,
    "customer_cc_qa_mailbox": True,
    "customer_cc_extra": "",
    # Who signs each gate on new records (each record can still be changed before the first signature).
    "approval_plan_roles": ["QA Admin", "QA Manager", "Director"],
    "approval_closure_roles": ["QA Admin", "QA Manager", "Director"],
    "supplier_cc_sales_person": True,
    "supplier_cc_directors": True,
    "supplier_cc_qa_mailbox": True,
    "supplier_cc_extra": "",
    # Follow-up rules (Administrator or QA Manager): days to wait for a reply before the sender is
    # reminded to chase, how often to repeat, and when the QA Manager is copied.
    "followup_supplier_days": 3,
    "followup_customer_days": 3,
    "followup_other_days": 3,
    "followup_repeat_days": 3,
    "followup_escalate_after": 2,
}


class SettingsIn(BaseModel):
    company_name: str = Field(min_length=2)
    qa_mailbox: str = Field(pattern=EMAIL)
    reminder_days_before: int = Field(ge=1, le=60)
    reminder_on_due_date: bool
    reminder_days_after: int = Field(ge=1, le=60)
    late_reminder_cc_role: str
    target_days: dict[str, Optional[int]]
    ai_enabled: bool
    email_signature: str
    customer_cc_sales_person: bool = True
    customer_cc_directors: bool = True
    customer_cc_qa_mailbox: bool = True
    customer_cc_extra: str = ""
    approval_plan_roles: list[str] = ["QA Admin", "QA Manager", "Director"]
    approval_closure_roles: list[str] = ["QA Admin", "QA Manager", "Director"]
    supplier_cc_sales_person: bool = True
    supplier_cc_directors: bool = True
    supplier_cc_qa_mailbox: bool = True
    supplier_cc_extra: str = ""


class FollowUpRulesIn(BaseModel):
    followup_supplier_days: int = Field(ge=1, le=60)
    followup_customer_days: int = Field(ge=1, le=60)
    followup_other_days: int = Field(ge=1, le=60)
    followup_repeat_days: int = Field(ge=1, le=60)
    followup_escalate_after: int = Field(ge=1, le=10)


class SettingsService:
    def __init__(self, store: JsonStore):
        self.store = store

    def get(self) -> dict:
        return {**DEFAULT_SETTINGS, **self.store.load()}

    def save(self, data: SettingsIn) -> dict:
        if data.late_reminder_cc_role not in ROLES:
            raise RuleError_(f"Copy role must be one of: {', '.join(ROLES)}.")
        for label, roles in (("action plan", data.approval_plan_roles), ("closure", data.approval_closure_roles)):
            if not roles or any(r not in APPROVAL_CHAIN for r in roles):
                raise RuleError_(f"Approvers of the {label}: choose at least one of {', '.join(APPROVAL_CHAIN)}.")
        for label, extra in (("customers", data.customer_cc_extra), ("suppliers", data.supplier_cc_extra)):
            bad = [e for e in split_emails(extra) if not re.match(EMAIL, e)]
            if bad:
                raise RuleError_(f"Extra copy for {label}: '{bad[0]}' is not an email address.")
        settings = {**self.get(), **data.model_dump()}
        self.store.save(settings)
        return settings

    def save_follow_up_rules(self, data: FollowUpRulesIn) -> dict:
        settings = {**self.get(), **data.model_dump()}
        self.store.save(settings)
        return settings


# ---------------- controlled documents ----------------
class Revision(BaseModel):
    version: str
    date: date
    change: str = Field(min_length=3)


class DocumentIn(BaseModel):
    number: str = Field(min_length=2)
    kind: str  # Procedure, Form, Register
    title: str = Field(min_length=3)
    version: str
    issue_date: date
    author: str = ""
    reviewer: str = ""
    approver: str = ""
    status: str = "Current"  # Current, Withdrawn
    change: str = "New document"


DOC_KINDS = ["Procedure", "Form", "Register"]


class DocumentService:
    """Controlled documents. Each version can have a PDF:
    an uploaded one (local, gitignored) wins over the fake sample shipped with the demo."""

    MAX_PDF = 20 * 1024 * 1024

    def __init__(self, store: JsonStore, sample_dir: Optional[Path] = None, local_dir: Optional[Path] = None):
        self.store = store
        self.sample_dir = sample_dir
        self.local_dir = local_dir

    def pdf_path(self, number: str, version: str) -> Optional[Path]:
        if not re.fullmatch(r"[A-Za-z0-9]{1,10}", number) or not re.fullmatch(r"[A-Za-z0-9.]{1,10}", version):
            return None  # only plain numbers, so a name can never point outside the folders
        if self.local_dir and (self.local_dir / f"{number}_v{version}.pdf").exists():
            return self.local_dir / f"{number}_v{version}.pdf"
        if self.sample_dir:
            found = sorted(self.sample_dir.glob(f"{number}-*-v{version}-SAMPLE.pdf"))
            if found:
                return found[0]
        return None

    def pdf_source(self, number: str, version: str) -> str:
        path = self.pdf_path(number, version)
        if not path:
            return ""
        return "uploaded" if self.local_dir and path.parent == self.local_dir else "sample"

    def save_pdf(self, number: str, version: str, content: bytes) -> dict:
        doc = self.get(number)
        if not doc or (version != doc["version"] and all(h["version"] != version for h in doc["history"])):
            raise RuleError_(f"{number} has no version {version}. Add the version first.")
        if not content.startswith(b"%PDF"):
            raise RuleError_("Please upload a PDF file.")
        if len(content) > self.MAX_PDF:
            raise RuleError_("The PDF is bigger than 20 MB.")
        self.local_dir.mkdir(parents=True, exist_ok=True)
        (self.local_dir / f"{number}_v{version}.pdf").write_bytes(content)
        return self.with_pdfs(doc)

    def with_pdfs(self, doc: dict) -> dict:
        """The document plus, for each version, whether a PDF exists and where it comes from."""
        out = {**doc, "pdf": self.pdf_source(doc["number"], doc["version"])}
        out["history"] = [{**h, "pdf": self.pdf_source(doc["number"], h["version"])} for h in doc.get("history", [])]
        return out

    def all(self) -> list[dict]:
        return self.store.load()

    def all_with_pdfs(self) -> list[dict]:
        return [self.with_pdfs(d) for d in self.all()]

    def get(self, number: str) -> Optional[dict]:
        return next((d for d in self.all() if d["number"] == number), None)

    def header(self, number: str) -> dict:
        """What a report or page prints in its header (number, title, version, date)."""
        doc = self.get(number) or {"number": number, "title": "", "version": "", "issue_date": ""}
        return {k: doc.get(k, "") for k in ("number", "title", "version", "issue_date")}

    def save(self, data: DocumentIn) -> dict:
        """Add a document, or issue a new version of an existing one (history kept)."""
        if data.kind not in DOC_KINDS:
            raise RuleError_(f"Kind must be one of: {', '.join(DOC_KINDS)}.")
        docs = self.all()
        doc = next((d for d in docs if d["number"] == data.number), None)
        new = data.model_dump(exclude={"change"}, mode="json")
        if doc:
            if data.version != doc["version"] and any(h["version"] == data.version for h in doc["history"]):
                raise RuleError_(f"Version {data.version} already exists for {data.number}.")
            history = doc["history"]
            if data.version != doc["version"]:
                history.insert(0, {"version": data.version, "date": new["issue_date"], "change": data.change})
            doc.update(new)
            doc["history"] = history
        else:
            new["history"] = [{"version": data.version, "date": new["issue_date"], "change": data.change}]
            docs.append(new)
            doc = new
        docs.sort(key=lambda d: (DOC_KINDS.index(d["kind"]), d["number"]))
        self.store.save(docs)
        return doc
