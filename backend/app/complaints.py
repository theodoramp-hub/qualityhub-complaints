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
    Approval,
    ApprovalRequest,
    Complaint,
    ComplaintCreate,
    ComplaintUpdate,
    FollowUp,
    FollowUpUpdate,
    HistoryEntry,
)
from .lists import ACTION_TYPES, APPROVAL_CHAIN, CATEGORIES, CAUSES, PREFIXES, REPORT_TYPES, SEVERITIES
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
        computed = {"overdue_actions", "plan_gate", "closure_gate"}
        self.store.save([c.model_dump(mode="json", exclude=computed) for c in complaints])

    def find_all(
        self,
        report_type: Optional[str] = None,
        status: Optional[str] = None,
        category: Optional[str] = None,
        severity: Optional[str] = None,
        overdue_only: bool = False,
        search: Optional[str] = None,
    ) -> list[Complaint]:
        result = self._load()
        if report_type:
            result = [c for c in result if c.report_type == report_type]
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
                    [c.id, c.report_type, c.customer_name, c.product_name, c.batch_number,
                     c.invoice_number, c.supplier_name, c.description]
                ).lower()
            ]
        return sorted(result, key=lambda c: c.id, reverse=True)

    def get(self, complaint_id: str) -> Complaint:
        for c in self._load():
            if c.id == complaint_id:
                return c
        raise NotFoundError(f"Complaint {complaint_id} was not found.")

    # ---------- checks and look-ups from the fake sales/purchases export ----------
    @staticmethod
    def _check_lists(c: Complaint, before: Optional[Complaint] = None) -> None:
        """Values must be in the lists. A value an administrator later removed from a list
        is still accepted on an old record if it did not change."""
        for label, value, allowed in [
            ("Report type", c.report_type, REPORT_TYPES),
            ("Category", c.category, CATEGORIES),
            ("Severity", c.severity, SEVERITIES),
            ("Cause", c.cause, CAUSES),
        ]:
            old = getattr(before, {"Report type": "report_type", "Category": "category", "Severity": "severity",
                                   "Cause": "cause"}[label], None) if before else None
            if value not in allowed and value != old:
                raise RuleError(f"{label} '{value}' is not in the list: {', '.join(allowed)}.")

    @staticmethod
    def _sector(customer: Optional[dict], product: Optional[dict]) -> str:
        """Market sector: the customer's sector (SAP BP Properties). If the customer has
        several, the one that matches the product's group; else the first. No customer
        sectors: the product's group."""
        product_sector = product["sector"] if product else ""
        sectors = (customer or {}).get("sectors") or []
        if not sectors:
            return product_sector
        match = next((s for s in sectors if s.lower() == product_sector.lower()), None)
        return match or sectors[0]

    def _fill_from_master(self, c: Complaint, before: Optional[Complaint] = None) -> None:
        self._check_lists(c, before)
        if c.report_type == "Customer complaint" and not c.customer_id:
            raise RuleError("A customer complaint needs a customer.")
        customer = self.master.customer(c.customer_id) if c.customer_id else None
        if c.customer_id and not customer:
            raise RuleError(f"Customer {c.customer_id} is not in the customer list.")
        c.customer_name = customer["name"] if customer else ""
        if customer:
            c.contact_name = c.contact_name or customer["contact_name"]
            c.contact_email = c.contact_email or customer["email"]

        product = self.master.product(c.product_code) if c.product_code else None
        c.product_name = product["name"] if product else ""
        c.sector = self._sector(customer, product)

        # The batch (or our purchase order) tells us the purchase: supplier + our PO.
        # A value the person typed or chose wins; empty boxes are filled from our data.
        if before and c.batch_number != before.batch_number:
            if c.supplier_id == before.supplier_id:
                c.supplier_id = ""  # batch changed: find the supplier again
            if c.supplier_po == before.supplier_po:
                c.supplier_po = ""
        purchase = self.master.purchase_for_batch(c.batch_number) if c.batch_number else None
        if not purchase and c.supplier_po:
            purchase = self.master.purchase_by_po(c.supplier_po, c.product_code)
        if purchase and not c.product_code:
            c.product_code = purchase["product_code"]
            product = self.master.product(c.product_code)
            c.product_name = product["name"] if product else ""
            c.sector = self._sector(customer, product)
        supplier = self.master.supplier(c.supplier_id) if c.supplier_id else None
        if c.supplier_id and not supplier:
            raise RuleError(f"Supplier {c.supplier_id} is not in the supplier list.")
        if not supplier and purchase:
            supplier = self.master.supplier(purchase["supplier_id"])
        if not supplier and product:
            supplier = self.master.supplier(product["supplier_id"])
        c.supplier_id = supplier["id"] if supplier else ""
        c.supplier_name = supplier["name"] if supplier else ""
        c.supplier_po = c.supplier_po.strip() or (purchase["po_number"] if purchase else "")
        c.supplier_reference = c.supplier_reference.strip()

        # The invoice (or customer + batch) tells us our sales order.
        sale = self.master.find_sale(c.customer_id, c.invoice_number, c.batch_number)
        c.our_order_number = sale["order_number"] if sale else ""
        if sale and not c.customer_po:
            c.customer_po = sale["customer_po"]

    @staticmethod
    def _next_id(complaints: list[Complaint], report_type: str) -> str:
        """CC-2026-0001 for complaints, NC- for non-conformities, HS- for health & safety."""
        prefix = f"{PREFIXES.get(report_type, 'QE')}-{date.today().year}-"
        numbers = [int(c.id.split("-")[-1]) for c in complaints if c.id.startswith(prefix)]
        return f"{prefix}{max(numbers, default=0) + 1:04d}"

    # ---------- changing ----------
    def create(self, data: ComplaintCreate, approval_roles: Optional[dict] = None) -> Complaint:
        complaints = self._load()
        complaint = Complaint(
            **data.model_dump(), id=self._next_id(complaints, data.report_type), created_at=datetime.now(),
            approval_roles=approval_roles or {},
        )
        self._fill_from_master(complaint)
        complaints.append(complaint)
        self._save(complaints)
        return complaint

    def update(self, complaint_id: str, data: ComplaintUpdate) -> Complaint:
        complaints = self._load()
        complaint = self._find(complaints, complaint_id)
        if complaint.status == "Closed" and set(data.model_dump(exclude_unset=True)) - {"customer_informed_on"}:
            # E04 last section: the customer is often informed after the closure signatures.
            raise RuleError("This complaint is closed and cannot be edited (only the date the customer was informed).")
        before = complaint.model_copy()
        for field, value in data.model_dump(exclude_unset=True).items():
            setattr(complaint, field, value)
        self._fill_from_master(complaint, before)
        self._save(complaints)
        return complaint

    def close_as_duplicate(self, complaint_id: str, original_id: str, reason: str, person_name: str) -> Complaint:
        """A record entered twice: close it, pointing to the original. It is kept (audit trail)."""
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        original_id = original_id.strip().upper()
        if c.status == "Closed":
            raise RuleError("This record is already closed.")
        if original_id == c.id:
            raise RuleError("A record cannot be a duplicate of itself.")
        if not any(x.id == original_id for x in complaints):
            raise RuleError(f"Record {original_id} was not found. Please check the number.")
        if not reason.strip():
            raise RuleError("Please write why this record is a duplicate.")
        for a in c.actions:
            if a.status == "Open":
                a.status, a.cancel_reason = "Cancelled", f"Record closed as duplicate of {original_id}"
        c.duplicate_of = original_id
        c.status = "Closed"
        c.closed_on = date.today()
        c.approved_by = person_name
        c.closure_notes = f"Duplicate of {original_id}: {reason.strip()}"
        self._save(complaints)
        return c

    def confirm_severity(self, complaint_id: str, severity: str, person_name: str) -> Complaint:
        """QA confirms (or changes) the severity class. The AI only suggests."""
        if severity not in SEVERITIES:
            raise RuleError(f"Severity must be one of: {', '.join(SEVERITIES)}.")
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        if c.status == "Closed":
            raise RuleError("This record is closed.")
        c.severity = severity
        c.severity_confirmed_by = person_name
        c.severity_confirmed_on = datetime.now()
        self._save(complaints)
        return c

    def set_ai_severity(self, complaint_id: str, severity: str, reason: str) -> Complaint:
        """Store the AI's suggestion. Until QA confirms, the record shows the AI's class."""
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        c.severity_ai, c.severity_ai_reason = severity, reason
        if severity and not c.severity_confirmed_by:
            c.severity = severity
        self._save(complaints)
        return c

    def log(self, complaint_id: str, person: dict, event: str, detail: str = "") -> Complaint:
        """Add a line to the record's audit trail."""
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        c.history.append(HistoryEntry(at=datetime.now(), by=person.get("name", ""), role=person.get("role", ""),
                                      event=event, detail=detail))
        self._save(complaints)
        return c

    def delete(self, complaint_id: str) -> Complaint:
        """Remove a record entered by mistake. The caller keeps an audit line (deletions file)."""
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        self._save([x for x in complaints if x.id != complaint_id])
        return c

    def set_approvers(self, complaint_id: str, gate: str, roles: list[str]) -> Complaint:
        """Choose who signs a gate on this record (e.g. QA Manager and Director are the same person).
        Allowed only before anyone has signed that gate."""
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        if c.status == "Closed":
            raise RuleError("This record is closed.")
        if gate not in ("plan", "closure"):
            raise RuleError("Gate must be plan or closure.")
        state = c.gate_state(gate)
        if state["approved"] or state["signed"]:
            raise RuleError("Someone has already signed this step. Reject it first to change the approvers.")
        unknown = [r for r in roles if r not in APPROVAL_CHAIN]
        if unknown or not roles:
            raise RuleError(f"Choose at least one of: {', '.join(APPROVAL_CHAIN)}.")
        c.approval_roles = {**c.approval_roles, gate: [r for r in APPROVAL_CHAIN if r in roles]}
        self._save(complaints)
        return c

    def approve(self, complaint_id: str, req: ApprovalRequest) -> Complaint:
        """Sign an approval gate: QA Admin, then QA Manager, then Director.

        plan gate    = the CAPA plan (actions) is approved
        closure gate = all actions done, closure notes written -> record is closed
        A rejection sends the gate back to the first signer.
        """
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        if c.status == "Closed":
            raise RuleError("This record is already closed.")
        user = self.master.team_member(req.user)
        if not user:
            raise RuleError("Please sign in first.")
        state = c.gate_state(req.gate)
        if state["approved"]:
            raise RuleError(f"The {req.gate} gate is already approved.")
        if user["role"] != state["next_role"]:
            raise RuleError(f"Waiting for the {state['next_role']} to sign. You are {user['role']}.")
        if req.decision == "Rejected" and not req.comment.strip():
            raise RuleError("Please write why you reject it.")

        if req.gate == "plan" and not [a for a in c.actions if a.status != "Cancelled"]:
            raise RuleError("Add at least one action before approving the plan.")
        if req.gate == "closure" and req.decision == "Approved":
            if not c.gate_state("plan")["approved"]:
                raise RuleError("The action plan must be approved first.")
            open_actions = [a for a in c.actions if a.status == "Open"]
            if open_actions:
                raise RuleError(f"{len(open_actions)} action(s) are still open. Mark them done first.")
            if not c.closure_notes.strip():
                raise RuleError("Write the closure notes first (Edit).")

        c.approvals.append(
            Approval(gate=req.gate, role=user["role"], name=user["name"],
                     decision=req.decision, comment=req.comment, at=datetime.now())
        )
        if c.gate_state("plan")["approved"] and c.status == "Open":
            c.status = "In progress"
        if req.gate == "closure" and c.gate_state("closure")["approved"]:
            c.status = "Closed"
            c.closed_on = date.today()
            c.approved_by = user["name"]
        self._save(complaints)
        return c

    def similar(self, product_code: str, batch_number: str, customer_id: str, exclude: str = "") -> list[dict]:
        """Other records on the same batch or product (duplicate and trend check)."""
        result = []
        for c in self._load():
            if c.id == exclude:
                continue
            same_batch = bool(batch_number) and c.batch_number == batch_number
            same_product = bool(product_code) and c.product_code == product_code
            if not (same_batch or same_product):
                continue
            result.append({
                "id": c.id, "status": c.status, "received_date": c.received_date,
                "customer_name": c.customer_name, "batch_number": c.batch_number,
                "description": c.description,
                "same_batch": same_batch,
                "same_customer": bool(customer_id) and c.customer_id == customer_id,
                "possible_duplicate": same_batch and c.customer_id == customer_id and c.status != "Closed",
            })
        result.sort(key=lambda r: str(r["received_date"]), reverse=True)  # newest first
        result.sort(key=lambda r: not r["same_batch"])  # same batch on top (sort is stable)
        return result[:10]

    def add_action(self, complaint_id: str, data: ActionCreate) -> Complaint:
        complaints = self._load()
        complaint = self._find(complaints, complaint_id)
        if complaint.status == "Closed":
            raise RuleError("This complaint is closed; actions cannot be added.")
        if data.type not in ACTION_TYPES:
            raise RuleError(f"Action type must be one of: {', '.join(ACTION_TYPES)}.")
        person = self.master.team_member(data.responsible)
        complaint.actions.append(
            Action(
                id=max((a.id for a in complaint.actions), default=0) + 1,
                type=data.type,
                description=data.description,
                responsible=data.responsible,
                responsible_email=person["email"] if person else "",
                due_date=data.due_date,
            )
        )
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
        if data.completed_on and data.completed_on > date.today():
            raise RuleError("The completion date cannot be in the future.")
        if data.status == "Done" and not (data.action_taken or action.action_taken or "").strip():
            raise RuleError("Please describe what was done before marking the action as done.")
        if data.status == "Cancelled" and not (data.cancel_reason or "").strip():
            raise RuleError("Please write why the action is cancelled.")
        for field, value in data.model_dump(exclude_unset=True).items():
            setattr(action, field, value)
        if data.responsible:
            person = self.master.team_member(data.responsible)
            action.responsible_email = person["email"] if person else ""
        if action.status == "Done" and not action.completed_on:
            action.completed_on = date.today()
        if action.status == "Open":
            action.completed_on = None
            action.cancel_reason = ""
        self._save(complaints)
        return complaint

    def add_follow_up(self, complaint_id: str, **fields) -> Complaint:
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        c.follow_ups.append(FollowUp(id=max((f.id for f in c.follow_ups), default=0) + 1, **fields))
        self._save(complaints)
        return c

    def update_follow_up(self, complaint_id: str, follow_up_id: int, data: FollowUpUpdate,
                         reminded_next: Optional[date] = None) -> Complaint:
        """Change the reply-by date, close it (reply received / no reply needed), or count a reminder sent."""
        complaints = self._load()
        c = self._find(complaints, complaint_id)
        f = next((x for x in c.follow_ups if x.id == follow_up_id), None)
        if not f:
            raise NotFoundError(f"Follow-up {follow_up_id} was not found in {complaint_id}.")
        if data.reply_by is not None:
            if data.reply_by < f.sent_on:
                raise RuleError("The reply-by date cannot be before the email was sent.")
            f.reply_by = data.reply_by
        if data.status is not None:
            f.status = data.status
            f.closed_on = None if data.status == "Waiting" else date.today()
        if reminded_next is not None:
            f.reminders += 1
            f.reply_by = reminded_next
        self._save(complaints)
        return c

    def remove_action(self, complaint_id: str, action_id: int) -> Complaint:
        """Delete a proposed action. Only before anyone has signed the action plan;
        after that the action is cancelled with a reason instead (it stays on the record)."""
        complaints = self._load()
        complaint = self._find(complaints, complaint_id)
        if complaint.status == "Closed":
            raise RuleError("This complaint is closed and cannot be edited.")
        if complaint.gate_state("plan")["signed"] or complaint.gate_state("plan")["approved"]:
            raise RuleError("The action plan is already signed. Cancel the action instead and give a reason.")
        if not any(a.id == action_id for a in complaint.actions):
            raise NotFoundError(f"Action {action_id} was not found in {complaint_id}.")
        complaint.actions = [a for a in complaint.actions if a.id != action_id]
        self._save(complaints)
        return complaint

    def stats(self) -> dict:
        complaints = self._load()
        by_category: dict[str, int] = {}
        by_type: dict[str, int] = {}
        by_cause: dict[str, int] = {}
        by_year: dict[str, dict[str, int]] = {}
        for c in complaints:
            by_category[c.category] = by_category.get(c.category, 0) + 1
            by_type[c.report_type] = by_type.get(c.report_type, 0) + 1
            by_cause[c.cause] = by_cause.get(c.cause, 0) + 1
            year = by_year.setdefault(str(c.received_date.year), {})
            year[c.report_type] = year.get(c.report_type, 0) + 1
        return {
            "total": len(complaints),
            "open": sum(c.status == "Open" for c in complaints),
            "in_progress": sum(c.status == "In progress" for c in complaints),
            "closed": sum(c.status == "Closed" for c in complaints),
            "overdue_actions": sum(c.overdue_actions for c in complaints),
            "by_category": by_category,
            "by_type": by_type,
            "by_cause": dict(sorted(by_cause.items(), key=lambda kv: -kv[1])),
            "by_year": dict(sorted(by_year.items())),
        }

    @staticmethod
    def _find(complaints: list[Complaint], complaint_id: str) -> Complaint:
        for c in complaints:
            if c.id == complaint_id:
                return c
        raise NotFoundError(f"Complaint {complaint_id} was not found.")
