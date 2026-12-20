"""Administration: users, settings and controlled documents.

- UserService: the Users page (add people, change role/department, switch active).
- SettingsService: the Settings page (company, reminders, target days, ...).
- DocumentService: controlled documents (procedures, forms, registers) with versions.
"""

from datetime import date
from typing import Optional

from pydantic import BaseModel, Field

EMAIL = r"^[^@\s]+@[^@\s]+\.[^@\s]+$"  # simple email check

from .lists import DEPARTMENTS, ROLES
from .storage import JsonStore, MasterData


class PermissionError_(Exception):
    """The signed-in person may not do this."""


class RuleError_(Exception):
    """The request breaks a rule (shown to the user)."""


ADMIN_ROLES = {"QA Admin", "QA Manager", "Director"}


def is_admin(person: Optional[dict]) -> bool:
    return bool(person) and (person.get("admin") or person.get("role") in ADMIN_ROLES)


# ---------------- users ----------------
class UserIn(BaseModel):
    name: str = Field(min_length=3)
    email: str = Field(pattern=EMAIL)
    title: str = ""
    role: str = "Staff"
    department: str
    sectors: list[str] = []
    active: bool = True


class UserUpdate(BaseModel):
    title: Optional[str] = None
    role: Optional[str] = None
    department: Optional[str] = None
    sectors: Optional[list[str]] = None
    active: Optional[bool] = None


class UserService:
    def __init__(self, master: MasterData):
        self.master = master

    def _check(self, role: Optional[str], department: Optional[str]) -> None:
        if role is not None and role not in ROLES:
            raise RuleError_(f"Role must be one of: {', '.join(ROLES)}.")
        if department is not None and department not in DEPARTMENTS:
            raise RuleError_(f"Department must be one of: {', '.join(DEPARTMENTS)}.")

    def add(self, data: UserIn) -> dict:
        self._check(data.role, data.department)
        if any(t["email"].lower() == data.email.lower() for t in self.master.team):
            raise RuleError_("A user with this email already exists.")
        if any(t["name"] == data.name for t in self.master.team):
            raise RuleError_("A user with this name already exists.")
        person = data.model_dump()
        self.master.team.append(person)
        self.master.save_team()
        return person

    def update(self, email: str, data: UserUpdate, by: dict) -> dict:
        self._check(data.role, data.department)
        person = next((t for t in self.master.team if t["email"].lower() == email.lower()), None)
        if not person:
            raise RuleError_("User not found.")
        if person["email"] == by.get("email") and data.active is False:
            raise RuleError_("You cannot switch yourself off.")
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


class SettingsService:
    def __init__(self, store: JsonStore):
        self.store = store

    def get(self) -> dict:
        return {**DEFAULT_SETTINGS, **self.store.load()}

    def save(self, data: SettingsIn) -> dict:
        if data.late_reminder_cc_role not in ROLES:
            raise RuleError_(f"Copy role must be one of: {', '.join(ROLES)}.")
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
    def __init__(self, store: JsonStore):
        self.store = store

    def all(self) -> list[dict]:
        return self.store.load()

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
