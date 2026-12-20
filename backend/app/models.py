"""Data shapes (models) for complaints and actions.

Pydantic checks every request: wrong types or missing required fields
are rejected with a clear error before our code runs.
"""

from datetime import date, datetime
from typing import Literal, Optional

from pydantic import BaseModel, Field, computed_field

Category = Literal["Quality", "Packaging", "Delivery", "Documentation", "Other"]
Severity = Literal["Incident", "Deviation", "Critical deviation"]
Status = Literal["Open", "In progress", "Closed"]


class Action(BaseModel):
    id: int
    description: str
    responsible: str
    responsible_email: str = ""
    due_date: date
    status: Literal["Open", "Done"] = "Open"
    completed_on: Optional[date] = None

    @computed_field
    @property
    def is_overdue(self) -> bool:
        return self.status == "Open" and self.due_date < date.today()


class ActionCreate(BaseModel):
    description: str = Field(min_length=3)
    responsible: str = Field(min_length=2)
    due_date: date


class ActionUpdate(BaseModel):
    description: Optional[str] = None
    responsible: Optional[str] = None
    due_date: Optional[date] = None
    status: Optional[Literal["Open", "Done"]] = None


class ComplaintBase(BaseModel):
    received_date: date = Field(default_factory=date.today)
    customer_id: str
    contact_name: str = ""
    contact_email: str = ""
    invoice_number: str = ""
    product_code: str = ""
    batch_number: str = ""
    quantity_affected: str = ""
    category: Category = "Quality"
    severity: Severity = "Incident"
    description: str = Field(min_length=5)
    root_cause: str = ""
    source: Literal["Manual", "AI"] = "Manual"


class ComplaintCreate(ComplaintBase):
    pass


class ComplaintUpdate(BaseModel):
    received_date: Optional[date] = None
    customer_id: Optional[str] = None
    contact_name: Optional[str] = None
    contact_email: Optional[str] = None
    invoice_number: Optional[str] = None
    product_code: Optional[str] = None
    batch_number: Optional[str] = None
    quantity_affected: Optional[str] = None
    category: Optional[Category] = None
    severity: Optional[Severity] = None
    description: Optional[str] = None
    root_cause: Optional[str] = None
    status: Optional[Literal["Open", "In progress"]] = None


class Complaint(ComplaintBase):
    id: str
    created_at: datetime
    customer_name: str = ""
    product_name: str = ""
    supplier_id: str = ""
    supplier_name: str = ""
    status: Status = "Open"
    closure_notes: str = ""
    closed_on: Optional[date] = None
    actions: list[Action] = []

    @computed_field
    @property
    def overdue_actions(self) -> int:
        return sum(1 for a in self.actions if a.is_overdue)


class CloseRequest(BaseModel):
    closure_notes: str = Field(min_length=5)


class ExtractRequest(BaseModel):
    email_text: str = Field(min_length=20)
