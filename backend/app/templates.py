"""Email templates (her two templates + the ones the workflow needs).

Placeholders are written in square brackets, e.g. [Complaint Reference], the same way the
QA team writes them in Word. Only the QA Admin and the QA Manager may change a template.
Every change raises the template's version and records who changed it and when, so the
history can be shown in an audit (ISO 9001 §7.5 control of documented information).
"""
import re
from datetime import datetime

from pydantic import BaseModel, Field

from .storage import JsonStore

EDITOR_ROLES = {"QA Admin", "QA Manager"}

PLACEHOLDERS = {
    "Complaint Reference": "Record number, e.g. CC-2026-0001",
    "Product Name": "Product of the record",
    "Batch Number": "Batch of the record",
    "Customer Name": "Customer company",
    "Contact Name": "Person who sent the complaint",
    "Supplier Name": "Supplier company",
    "Purchase Order No": "Our purchase order to the supplier",
    "Supplier PO Reference": "The supplier's own order / reference number",
    "Supplier Order Number": "Our purchase order to the supplier (old name, same value)",
    "Our Order Number": "Our sales order / invoice",
    "Quantity Affected": "Quantity affected",
    "Complaint Description": "Description of the problem",
    "Root Cause": "Confirmed root cause (or cause)",
    "Actions Taken": "List of actions taken",
    "Closure Notes": "Closure comments",
    "Action Number": "Action number in the record",
    "Action Type": "Correction / Corrective action / Preventive action",
    "Action Description": "What must be done",
    "Responsible": "Person responsible for the action",
    "Due Date": "Due date of the action",
    "Days Left": "Days until the due date",
    "Days Overdue": "Days after the due date",
    "Approver Name": "Person whose approval is awaited",
    "Approval Step": "Action plan or closure",
    "Approver Role": "QA Admin / QA Manager / Director",
    "Sender Name": "QA Admin who sends the email",
    "Original Subject": "Subject of the email that waits for a reply (follow-ups)",
    "Sent Date": "Date that email was sent (follow-ups)",
    "Reply By": "Date the reply is expected (follow-ups)",
    "Waiting For": "Who has not replied yet (follow-ups)",
    "Reminders Sent": "How many reminders were sent (follow-ups)",
    "Recipient Name": "Person the email is written to (Draft email of an action or of step 8)",
    "Company": "Company name from Settings",
}

_SIGN = "\n\nBest regards,\n[Company] QA"

DEFAULT_TEMPLATES: list[dict] = [
    {
        "key": "customer_ack", "audience": "customer", "name": "Customer complaint acknowledgement",
        "when": "When a customer complaint is recorded", "to": "Customer contact; sales person in cc",
        "subject": "CUSTOMER COMPLAINT - [Complaint Reference] - [Product Name]",
        "body": (
            "Dear [Customer Name],\n\n"
            "We acknowledge receipt of your complaint regarding [Product Name], Batch No. [Batch Number].\n\n"
            "Please be informed that we have forwarded your complaint to our supplier for investigation.\n\n"
            "We will keep you updated and provide feedback as soon as we receive their response.\n\n"
            "Thank you for your cooperation." + _SIGN
        ),
    },
    {
        "key": "supplier_complaint", "audience": "supplier", "name": "Complaint notification to supplier",
        "when": "Draft email of an action, to the supplier (the person checks and sends it)", "to": "Supplier contact",
        "subject": "CUSTOMER COMPLAINT - [Complaint Reference] - [Product Name] / Batch [Batch Number]",
        "body": (
            "Dear [Supplier Name],\n\n"
            "We are submitting a product complaint received from one of our customers and kindly request "
            "your investigation.\n\nComplaint details:\n"
            "* [Company] Complaint Reference: [Complaint Reference]\n"
            "* Product Name: [Product Name]\n"
            "* Batch Number: [Batch Number]\n"
            "* [Company] Purchase Order No: [Purchase Order No]\n"
            "* Supplier PO Reference: [Supplier PO Reference]\n"
            "* [Company] Order Number: [Our Order Number]\n"
            "* Quantity Affected: [Quantity Affected]\n"
            "* Complaint Description: [Complaint Description]\n\n"
            "We kindly request your Quality Department to investigate the matter and provide:\n"
            "1. Investigation findings.\n2. Root cause analysis.\n"
            "3. Details of any relevant production or packaging deviations.\n"
            "4. Corrective and preventive actions (CAPA).\n"
            "5. Expected timeline for completion of the investigation.\n\n"
            "Please find attached the relevant supporting documentation.\n"
            "We look forward to receiving your feedback." + _SIGN
        ),
    },
    {
        "key": "approval_request", "audience": "approver", "name": "Approval request",
        "when": "When the action plan or the closure waits for a signature", "to": "Next approver",
        "subject": "APPROVAL NEEDED - [Complaint Reference] - [Approval Step]",
        "body": (
            "Dear [Approver Name],\n\n"
            "The [Approval Step] of [Complaint Reference] is waiting for your approval as [Approver Role].\n\n"
            "Product: [Product Name], Batch No. [Batch Number]\nDescription: [Complaint Description]\n\n"
            "Please open the record in QualityHub and approve it, or reject it with a reason." + _SIGN
        ),
    },
    {
        "key": "action_assignment", "audience": "colleague", "name": "Assignment of an action",
        "when": "When the action plan is approved", "to": "Person responsible",
        "subject": "ACTION ASSIGNED - [Complaint Reference] - due [Due Date]",
        "body": (
            "Dear [Responsible],\n\n"
            "You have been assigned the following [Action Type] for [Complaint Reference]:\n\n"
            "Action [Action Number]: [Action Description]\nDue date: [Due Date]\n\n"
            "Related record: [Product Name], Batch No. [Batch Number]\n[Complaint Description]\n\n"
            "Please complete the action by the due date and record what was done in QualityHub. "
            "If you cannot meet the date, please inform QA before it expires." + _SIGN
        ),
    },
    {
        "key": "reminder_before", "audience": "colleague", "name": "Reminder before the due date",
        "when": "Days before the due date (see Settings)", "to": "Person responsible",
        "subject": "REMINDER - [Complaint Reference] - action due in [Days Left] days",
        "body": (
            "Dear [Responsible],\n\n"
            "This is a reminder that the following action is due on [Due Date] ([Days Left] days left):\n\n"
            "Action [Action Number]: [Action Description]\n\n"
            "Please update the action in QualityHub once it is completed." + _SIGN
        ),
    },
    {
        "key": "reminder_due", "audience": "colleague", "name": "Reminder on the due date",
        "when": "On the due date", "to": "Person responsible",
        "subject": "DUE TODAY - [Complaint Reference] - action [Action Number]",
        "body": (
            "Dear [Responsible],\n\n"
            "The following action is due today, [Due Date]:\n\n"
            "Action [Action Number]: [Action Description]\n\n"
            "Please complete it and record it in QualityHub today." + _SIGN
        ),
    },
    {
        "key": "reminder_overdue", "audience": "colleague", "name": "Overdue action (escalation)",
        "when": "Days after the due date (see Settings)", "to": "Person responsible; QA Manager in cc",
        "subject": "OVERDUE - [Complaint Reference] - action [Action Number] ([Days Overdue] days late)",
        "body": (
            "Dear [Responsible],\n\n"
            "The following action was due on [Due Date] and is now [Days Overdue] days overdue:\n\n"
            "Action [Action Number]: [Action Description]\n\n"
            "Please complete it as a priority, or inform QA of the new expected date. "
            "The Quality Manager is copied on this email." + _SIGN
        ),
    },
    {
        "key": "customer_update", "audience": "customer", "name": "Progress update to the customer",
        "when": "Draft email of an action, to the customer (the person checks and sends it)",
        "to": "Customer contact; sales person in cc",
        "subject": "CUSTOMER COMPLAINT - [Complaint Reference] - progress update",
        "body": (
            "Dear [Contact Name],\n\n"
            "Further to your complaint regarding [Product Name], Batch No. [Batch Number], "
            "we would like to update you on our progress.\n\n"
            "Action in progress: [Action Description]\nExpected completion: [Due Date]\n\n"
            "We will keep you informed and send you our final reply once the investigation is completed.\n\n"
            "Thank you for your patience." + _SIGN
        ),
    },
    {
        "key": "colleague_request", "audience": "colleague", "name": "Request to a colleague",
        "when": "Draft email of an action, to a colleague who must help (the person checks and sends it)",
        "to": "Chosen colleague",
        "subject": "REQUEST - [Complaint Reference] - action [Action Number] - by [Due Date]",
        "body": (
            "Dear [Recipient Name],\n\n"
            "For [Complaint Reference] ([Product Name], Batch No. [Batch Number]) we need your help with "
            "the following [Action Type]:\n\n"
            "Action [Action Number]: [Action Description]\nNeeded by: [Due Date]\n"
            "Responsible for the action: [Responsible]\n\n"
            "Please reply to this email when it is done, or if you cannot meet the date." + _SIGN
        ),
    },
    {
        "key": "customer_final", "audience": "customer", "name": "Final reply to the customer",
        "when": "When the record is closed", "to": "Customer contact; sales person in cc",
        "subject": "CUSTOMER COMPLAINT - [Complaint Reference] - investigation result",
        "body": (
            "Dear [Customer Name],\n\n"
            "Further to your complaint regarding [Product Name], Batch No. [Batch Number], "
            "we have completed our investigation.\n\n"
            "Root cause: [Root Cause]\n\nActions taken:\n[Actions Taken]\n\n[Closure Notes]\n\n"
            "Thank you for bringing this matter to our attention." + _SIGN
        ),
    },
    {
        "key": "followup_reminder", "audience": "followup", "name": "Reminder: no reply yet",
        "when": "A supplier, customer or other company has not replied by the reply-by date (sent by a person)",
        "to": "The person the first email went to; same copies",
        "subject": "REMINDER - [Original Subject]",
        "body": (
            "Dear [Recipient Name],\n\n"
            "On [Sent Date] we sent you our email \"[Original Subject]\" about our record [Complaint Reference] "
            "([Product Name], Batch No. [Batch Number]). We have not received your reply yet.\n\n"
            "Could you please reply by [Reply By]?\n\nThank you in advance." + _SIGN
        ),
    },
    {
        "key": "followup_due", "audience": "internal", "name": "Chase a missing reply (internal, automatic)",
        "when": "Automatically, when an external email has no reply by its reply-by date",
        "to": "The person who sent the email; QA Manager in cc after the set number of reminders",
        "subject": "Waiting for a reply: [Complaint Reference] - [Original Subject]",
        "body": (
            "Dear [Recipient Name],\n\n"
            "[Waiting For] has not replied to the email \"[Original Subject]\" sent on [Sent Date] "
            "(record [Complaint Reference]). The reply was expected by [Reply By]. Reminders sent so far: [Reminders Sent].\n\n"
            "Please open the record in QualityHub and send a reminder (a draft is ready), "
            "or mark the reply as received." + _SIGN
        ),
    },
    {
        "key": "closure_notice", "audience": "colleague", "name": "Result to the responsible persons",
        "when": "When the record is closed (E04 step 8)", "to": "Action owners and the sales person",
        "subject": "[Complaint Reference] closed - result of the investigation",
        "body": (
            "Dear [Recipient Name],\n\n"
            "Record [Complaint Reference] ([Product Name], Batch No. [Batch Number], [Customer Name]) is now closed.\n\n"
            "Root cause: [Root Cause]\n\nActions taken:\n[Actions Taken]\n\n[Closure Notes]\n\n"
            "Thank you for your help." + _SIGN
        ),
    },
]

_TOKEN = re.compile(r"\[([A-Za-z ]+)\]")


def fill(text: str, values: dict) -> str:
    """Replace [Placeholder] with its value. Unknown text in brackets stays as it is."""
    def swap(m: re.Match) -> str:
        key = m.group(1)
        if key in values:
            v = values[key]
            return str(v) if v not in (None, "") else "-"
        return m.group(0)
    return _TOKEN.sub(swap, text)


class TemplateIn(BaseModel):
    subject: str = Field(min_length=3)
    body: str = Field(min_length=10)


class TemplateError(Exception):
    pass


class TemplateService:
    def __init__(self, store: JsonStore):
        self.store = store

    def all(self) -> list[dict]:
        saved = {t["key"]: t for t in self.store.load()}
        out = []
        for d in DEFAULT_TEMPLATES:
            t = {**d, "version": 1, "updated_by": "", "updated_at": "", "history": []}
            t.update(saved.get(d["key"], {}))
            out.append(t)
        return out

    def get(self, key: str) -> dict:
        for t in self.all():
            if t["key"] == key:
                return t
        raise TemplateError(f"No template called {key}.")

    def save(self, key: str, data: TemplateIn, person: dict) -> dict:
        if person.get("role") not in EDITOR_ROLES:
            raise PermissionError("Only the QA Admin or the QA Manager can change email templates.")
        current = self.get(key)
        unknown = sorted({m for m in _TOKEN.findall(data.subject + data.body)} - set(PLACEHOLDERS))
        if unknown:
            raise TemplateError("Unknown placeholder(s): " + ", ".join(f"[{u}]" for u in unknown)
                                + ". Pick one from the list.")
        history = [{"version": current["version"], "subject": current["subject"], "body": current["body"],
                    "updated_by": current["updated_by"], "updated_at": current["updated_at"]}] + current["history"]
        saved = [t for t in self.store.load() if t["key"] != key]
        new = {"key": key, "subject": data.subject, "body": data.body, "version": current["version"] + 1,
               "updated_by": person["name"], "updated_at": datetime.now().isoformat(timespec="minutes"),
               "history": history[:20]}
        self.store.save(saved + [new])
        return self.get(key)

    def reset(self, key: str, person: dict) -> dict:
        default = next((d for d in DEFAULT_TEMPLATES if d["key"] == key), None)
        if not default:
            raise TemplateError(f"No template called {key}.")
        return self.save(key, TemplateIn(subject=default["subject"], body=default["body"]), person)
