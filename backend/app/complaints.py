"""Business logic for complaints and their actions.

The ComplaintService class is the only place that changes complaints,
so every rule (numbering, closing, look-ups) lives here.
"""

from datetime import date, datetime
from typing import Optional

from .models import (
    Action,
    ActionCreate,
    ActionUpdate,
    Complaint,
    ComplaintCreate,
    ComplaintUpdate,
)
from .storage import JsonStore, MasterData


class NotFoundError(Exception):
    """The complaint or action does not exist."""


class RuleError(Exception):
    """A business rule was broken (message is shown to the user)."""


class ComplaintService:
    def __init__(self, store: JsonStore, master: MasterData):
        self.store = store
        self.master = master

    # ---------- reading ----------
    def _load(self) -> list[Complaint]:
        return [Complaint(**c) for c in self.store.load()]

    def _save(self, complaints: list[Complaint]) -> None:
        self.store.save([c.model_dump(mode="json", exclude={"overdue_actions"}) for c in complaints])

    def find_all(
        self,
        status: Optional[str] = None,
        category: Optional[str] = None,
        severity: Optional[str] = None,
        overdue_only: bool = False,
        search: Optional[str] = None,
    ) -> list[Complaint]:
        result = self._load()
        if status:
            result = [c for c in result if c.status == status]
        if category:
            result = [c for c in result if c.category == category]
        if severity:
            result = [c for c in result if c.severity == severity]
        if overdue_only:
            result = [c for c in result if c.overdue_actions > 0]
        if search:
            s = search.lower()
            result = [
                c
                for c in result
                if s in " ".join(
                    [c.id, c.customer_name, c.product_name, c.batch_number,
                     c.invoice_number, c.supplier_name, c.description]
                ).lower()
            ]
        return sorted(result, key=lambda c: c.id, reverse=True)

    def get(self, complaint_id: str) -> Complaint:
        for c in self._load():
            if c.id == complaint_id:
                return c
        raise NotFoundError(f"Complaint {complaint_id} was not found.")

    # ---------- look-ups from the fake sales/purchases export ----------
    def _fill_from_master(self, c: Complaint) -> None:
        customer = self.master.customer(c.customer_id)
        if not customer:
            raise RuleError(f"Customer {c.customer_id} is not in the customer list.")
        c.customer_name = customer["name"]
        c.contact_name = c.contact_name or customer["contact_name"]
        c.contact_email = c.contact_email or customer["email"]

        product = self.master.product(c.product_code) if c.product_code else None
        c.product_name = product["name"] if product else ""

        supplier = self.master.supplier_for_batch(c.batch_number) if c.batch_number else None
        if not supplier and product:
            supplier = self.master.supplier(product["supplier_id"])
        c.supplier_id = supplier["id"] if supplier else ""
        c.supplier_name = supplier["name"] if supplier else ""

    def _next_id(self, complaints: list[Complaint]) -> str:
        year = date.today().year
        prefix = f"CMP-{year}-"
        numbers = [int(c.id.split("-")[-1]) for c in complaints if c.id.startswith(prefix)]
        return f"{prefix}{max(numbers, default=0) + 1:03d}"

    # ---------- changing ----------
    def create(self, data: ComplaintCreate) -> Complaint:
        complaints = self._load()
        complaint = Complaint(
            **data.model_dump(), id=self._next_id(complaints), created_at=datetime.now()
        )
        self._fill_from_master(complaint)
        complaints.append(complaint)
        self._save(complaints)
        return complaint

    def update(self, complaint_id: str, data: ComplaintUpdate) -> Complaint:
        complaints = self._load()
        complaint = self._find(complaints, complaint_id)
        if complaint.status == "Closed":
            raise RuleError("This complaint is closed and cannot be edited.")
        for field, value in data.model_dump(exclude_unset=True).items():
            setattr(complaint, field, value)
        self._fill_from_master(complaint)
        self._save(complaints)
        return complaint

    def close(self, complaint_id: str, closure_notes: str) -> Complaint:
        complaints = self._load()
        complaint = self._find(complaints, complaint_id)
        open_actions = [a for a in complaint.actions if a.status == "Open"]
        if open_actions:
            raise RuleError(
                f"Cannot close: {len(open_actions)} action(s) are still open. "
                "Mark them as done first."
            )
        complaint.status = "Closed"
        complaint.closure_notes = closure_notes
        complaint.closed_on = date.today()
        self._save(complaints)
        return complaint

    def add_action(self, complaint_id: str, data: ActionCreate) -> Complaint:
        complaints = self._load()
        complaint = self._find(complaints, complaint_id)
        if complaint.status == "Closed":
            raise RuleError("This complaint is closed; actions cannot be added.")
        person = self.master.team_member(data.responsible)
        complaint.actions.append(
            Action(
                id=max((a.id for a in complaint.actions), default=0) + 1,
                description=data.description,
                responsible=data.responsible,
                responsible_email=person["email"] if person else "",
                due_date=data.due_date,
            )
        )
        if complaint.status == "Open":
            complaint.status = "In progress"
        self._save(complaints)
        return complaint

    def update_action(self, complaint_id: str, action_id: int, data: ActionUpdate) -> Complaint:
        complaints = self._load()
        complaint = self._find(complaints, complaint_id)
        if complaint.status == "Closed":
            raise RuleError("This complaint is closed and cannot be edited.")
        action = next((a for a in complaint.actions if a.id == action_id), None)
        if not action:
            raise NotFoundError(f"Action {action_id} was not found in {complaint_id}.")
        for field, value in data.model_dump(exclude_unset=True).items():
            setattr(action, field, value)
        if data.responsible:
            person = self.master.team_member(data.responsible)
            action.responsible_email = person["email"] if person else ""
        action.completed_on = date.today() if action.status == "Done" else None
        self._save(complaints)
        return complaint

    def stats(self) -> dict:
        complaints = self._load()
        by_category: dict[str, int] = {}
        for c in complaints:
            by_category[c.category] = by_category.get(c.category, 0) + 1
        return {
            "total": len(complaints),
            "open": sum(c.status == "Open" for c in complaints),
            "in_progress": sum(c.status == "In progress" for c in complaints),
            "closed": sum(c.status == "Closed" for c in complaints),
            "overdue_actions": sum(c.overdue_actions for c in complaints),
            "by_category": by_category,
        }

    @staticmethod
    def _find(complaints: list[Complaint], complaint_id: str) -> Complaint:
        for c in complaints:
            if c.id == complaint_id:
                return c
        raise NotFoundError(f"Complaint {complaint_id} was not found.")
