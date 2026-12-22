"""Data shapes (models) for complaints and actions.

Pydantic checks every request: wrong types or missing required fields
are rejected with a clear error before our code runs.
"""

from datetime import date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, computed_field

from .lists import APPROVAL_CHAIN

# Drop-down values are checked against app/lists.py by the ComplaintService.
Status = Literal["Open", "In progress", "Closed"]


class HistoryEntry(BaseModel):
    """One line of the record's audit trail: who did what, and when. Never edited or deleted."""

    at: datetime
    by: str
    role: str = ""
    event: str
    detail: str = ""


class Approval(BaseModel):
    """One signature at an approval gate (plan or closure)."""

    gate: Literal["plan", "closure"]
    role: str
    name: str
    decision: Literal["Approved", "Rejected"]
    comment: str = ""
    at: datetime


class FollowUp(BaseModel):
    """An external email that waits for a reply (supplier, customer, other company).
    When the reply-by date passes, the owner is reminded to chase (internal reminder, automatic)."""

    id: int
    kind: Literal["supplier", "customer", "other"] = "other"
    to: str
    cc: str = ""
    subject: str
    owner: str  # who sent it and must chase (QA Admin or the action's responsible person)
    sent_on: date
    reply_by: date
    status: Literal["Waiting", "Replied", "No reply needed"] = "Waiting"
    reminders: int = 0  # reminder emails sent to the outside party
    attachment_no: Optional[int] = None  # the archived email
    action_id: Optional[int] = None
    closed_on: Optional[date] = None

    @computed_field
    @property
    def is_due(self) -> bool:
        return self.status == "Waiting" and self.reply_by <= date.today()


class FollowUpUpdate(BaseModel):
    reply_by: Optional[date] = None
    status: Optional[Literal["Waiting", "Replied", "No reply needed"]] = None


class ApprovalRequest(BaseModel):
    gate: Literal["plan", "closure"]
    user: str  # name of the signed-in (demo) user
    decision: Literal["Approved", "Rejected"]
    comment: str = ""


class Action(BaseModel):
    id: int
    type: str = "Corrective action"
    description: str
    responsible: str
    responsible_email: str = ""
    due_date: date
    status: Literal["Open", "Done", "Cancelled"] = "Open"
    completed_on: Optional[date] = None
    cancel_reason: str = ""  # why an approved action was cancelled (it stays on the record)
    action_taken: str = ""  # what was actually done (filled when closing the action)
    evidence: list[int] = []  # attachment numbers that prove it ("see Attachment 3")

    @computed_field
    @property
    def is_overdue(self) -> bool:
        return self.status == "Open" and self.due_date < date.today()


class ActionCreate(BaseModel):
    type: str = "Corrective action"
    description: str = Field(min_length=3)
    responsible: str = Field(min_length=2)
    due_date: date


class ActionUpdate(BaseModel):
    type: Optional[str] = None
    description: Optional[str] = None
    responsible: Optional[str] = None
    due_date: Optional[date] = None
    status: Optional[Literal["Open", "Done", "Cancelled"]] = None
    cancel_reason: Optional[str] = None
    action_taken: Optional[str] = None
    completed_on: Optional[date] = None
    evidence: Optional[list[int]] = None


class ComplaintBase(BaseModel):
    report_type: str = "Customer complaint"
    received_date: date = Field(default_factory=date.today)
    occurred_on: Optional[date] = None
    customer_id: str = ""  # required for customer complaints only
    contact_name: str = ""
    contact_email: str = ""
    invoice_number: str = ""
    customer_po: str = ""
    product_code: str = ""
    batch_number: str = ""
    # Supplier links: our purchase order to the supplier and the supplier's own reference.
    # Empty = filled from the batch (supplier receipts) when the record is saved.
    supplier_id: str = ""
    supplier_po: str = ""  # Purchase Order No (ours, to the supplier)
    supplier_reference: str = ""  # Supplier PO Reference (supplier's order / confirmation no.)
    quantity_affected: str = ""
    category: str = "Quality defect"
    severity: str = "Incident"
    severity_ai: str = ""  # what the AI suggested (QA confirms or changes it)
    severity_ai_reason: str = ""
    cause: str = "Not yet determined"
    human_error: Optional[bool] = None
    potential_recall: bool = False
    return_expected: bool = False
    retained_sample: bool = False
    description: str = Field(min_length=5)
    possible_causes: str = ""
    root_cause: str = ""
    effectiveness_check: str = ""
    customer_informed_on: Optional[date] = None
    source: Literal["Manual", "AI"] = "Manual"
    email_id: str = ""  # the QA-inbox message this record came from, if any
    effectiveness_status: Literal["Not checked", "Effective", "Not effective"] = "Not checked"


class ComplaintCreate(ComplaintBase):
    pass


class ComplaintUpdate(BaseModel):
    effectiveness_status: Optional[Literal["Not checked", "Effective", "Not effective"]] = None
    report_type: Optional[str] = None
    received_date: Optional[date] = None
    occurred_on: Optional[date] = None
    customer_id: Optional[str] = None
    contact_name: Optional[str] = None
    contact_email: Optional[str] = None
    invoice_number: Optional[str] = None
    customer_po: Optional[str] = None
    product_code: Optional[str] = None
    batch_number: Optional[str] = None
    supplier_id: Optional[str] = None
    supplier_po: Optional[str] = None
    supplier_reference: Optional[str] = None
    quantity_affected: Optional[str] = None
    category: Optional[str] = None
    severity: Optional[str] = None
    cause: Optional[str] = None
    human_error: Optional[bool] = None
    potential_recall: Optional[bool] = None
    return_expected: Optional[bool] = None
    retained_sample: Optional[bool] = None
    closure_notes: Optional[str] = None
    description: Optional[str] = None
    possible_causes: Optional[str] = None
    root_cause: Optional[str] = None
    effectiveness_check: Optional[str] = None
    customer_informed_on: Optional[date] = None
    status: Optional[Literal["Open", "In progress"]] = None


class Complaint(ComplaintBase):
    id: str
    created_at: datetime
    customer_name: str = ""
    product_name: str = ""
    sector: str = ""
    supplier_name: str = ""
    our_order_number: str = ""
    status: Status = "Open"
    closure_notes: str = ""
    closed_on: Optional[date] = None
    duplicate_of: str = ""  # set when QA closed this record as a duplicate of another one
    approved_by: str = ""
    actions: list[Action] = []
    approvals: list[Approval] = []
    # Who signs each gate on this record, in order (subset of the approval chain). Empty = all.
    approval_roles: dict[str, list[str]] = {}
    severity_confirmed_by: str = ""  # QA person who confirmed the severity class
    severity_confirmed_on: Optional[datetime] = None
    follow_ups: list[FollowUp] = []  # external emails waiting for a reply
    history: list[HistoryEntry] = []  # audit trail (ISO 9001 7.5.3: who changed what, when)

    def chain(self, gate: str) -> list[str]:
        roles = [r for r in APPROVAL_CHAIN if r in self.approval_roles.get(gate, [])]
        return roles or list(APPROVAL_CHAIN)

    @computed_field
    @property
    def overdue_actions(self) -> int:
        return sum(1 for a in self.actions if a.is_overdue)

    def gate_state(self, gate: str) -> dict:
        """Who signed this gate (since the last rejection) and who signs next."""
        signed: list[Approval] = []
        last_rejection: Optional[Approval] = None
        for a in self.approvals:
            if a.gate != gate:
                continue
            if a.decision == "Rejected":
                signed, last_rejection = [], a
            else:
                signed.append(a)
        chain = self.chain(gate)
        done = len(signed) >= len(chain)
        return {
            "approved": done,
            "chain": chain,
            "signed": [{"role": a.role, "name": a.name, "at": a.at, "comment": a.comment} for a in signed],
            "next_role": None if done else chain[len(signed)],
            "last_rejection": (
                {"name": last_rejection.name, "comment": last_rejection.comment, "at": last_rejection.at}
                if last_rejection else None
            ),
        }

    @computed_field
    @property
    def plan_gate(self) -> dict:
        return self.gate_state("plan")

    @computed_field
    @property
    def closure_gate(self) -> dict:
        return self.gate_state("closure")


class ExtractRequest(BaseModel):
    email_text: str = Field(min_length=20)


class EmailText(BaseModel):
    """A dropped email file, turned into text."""

    sender: str = ""
    to: str = ""
    subject: str = ""
    date: str = ""
    body: str = ""
