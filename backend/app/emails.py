"""Email helpers.

1. read_email_file: turn a dropped .eml or Outlook .msg file into plain text.
2. EmailPreviews: the emails the app WOULD send (shown only, never sent).
"""

import email
import re
from datetime import date, timedelta
from email import policy
from html import unescape

from .models import Complaint, EmailText
from .storage import MasterData


class EmailFileError(Exception):
    """The file is not an email we can read."""


def _html_to_text(html: str) -> str:
    text = re.sub(r"(?is)<(script|style).*?</\1>", "", html)
    text = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    return re.sub(r"\n{3,}", "\n\n", unescape(text)).strip()


def read_email_file(filename: str, content: bytes) -> EmailText:
    name = filename.lower()
    if name.endswith(".eml"):
        msg = email.message_from_bytes(content, policy=policy.default)
        part = msg.get_body(preferencelist=("plain", "html"))
        body = part.get_content() if part else ""
        if part is not None and part.get_content_type() == "text/html":
            body = _html_to_text(body)
        return EmailText(
            sender=str(msg.get("From", "")), to=str(msg.get("To", "")),
            subject=str(msg.get("Subject", "")), date=str(msg.get("Date", "")), body=body.strip(),
        )
    if name.endswith(".msg"):
        import io

        import extract_msg  # reads Outlook's own .msg format

        try:
            msg = extract_msg.Message(io.BytesIO(content))
        except Exception as e:  # the library raises many different errors
            raise EmailFileError(f"Could not read this Outlook file: {e}") from e
        try:
            body = msg.body or ""
            if not body.strip() and msg.htmlBody:
                html = msg.htmlBody
                body = _html_to_text(html.decode("utf-8", "ignore") if isinstance(html, bytes) else html)
            return EmailText(
                sender=msg.sender or "", to=msg.to or "", subject=msg.subject or "",
                date=str(msg.date or ""), body=body.strip(),
            )
        finally:
            msg.close()
    raise EmailFileError("Please drop an email file (.eml or .msg).")


class EmailPreviews:
    """Builds the emails the app would send for one record (spec FR-06, FR-07).

    Reminder rule (decided 18 Dec): 7 days before the due date, on the due date,
    and 5 days after it (that one is copied to the QA Manager).
    """

    def __init__(self, master: MasterData):
        self.master = master

    def _role_email(self, role: str) -> str:
        person = self.master.team_by_role(role)
        return person["email"] if person else ""

    def build(self, c: Complaint, today: date | None = None) -> list[dict]:
        today = today or date.today()
        qa_admin = self.master.team_by_role("QA Admin") or {"name": "QA Admin", "email": ""}
        mails: list[dict] = []
        sign = f"\n\nKind regards,\n{qa_admin['name']}\nQuality Assurance"

        if c.report_type == "Customer complaint" and c.contact_email:
            mails.append({
                "kind": "Acknowledgement to customer",
                "to": c.contact_email, "cc": "",
                "subject": f"[{c.id}] We received your complaint",
                "body": (
                    f"Dear {c.contact_name or 'customer'},\n\n"
                    f"Thank you for informing us. Your complaint is registered as {c.id}"
                    f"{f' for {c.product_name}, batch {c.batch_number}' if c.product_name else ''}.\n"
                    "We are investigating and will update you as soon as possible." + sign
                ),
            })

        for a in c.actions:
            mails.append({
                "kind": f"Assignment of action {a.id}",
                "to": a.responsible_email, "cc": "",
                "subject": f"[{c.id}] New action for you, due {a.due_date:%d/%m/%Y}",
                "body": (
                    f"Dear {a.responsible},\n\nYou are responsible for this {a.type.lower()}:\n"
                    f"  {a.description}\nDue date: {a.due_date:%d/%m/%Y}\n\n"
                    f"Record: {c.id} – {c.description}" + sign
                ),
            })
            if a.status == "Done":
                continue
            days_left = (a.due_date - today).days
            reminder = None
            if days_left == 7:
                reminder = ("Reminder: 7 days left", "")
            elif days_left == 0:
                reminder = ("Reminder: due today", "")
            elif days_left <= -5:
                reminder = (f"Overdue by {-days_left} days", self._role_email("QA Manager"))
            if reminder:
                mails.append({
                    "kind": f"{reminder[0]} (action {a.id})",
                    "to": a.responsible_email, "cc": reminder[1],
                    "subject": f"[{c.id}] {reminder[0]}: {a.description}",
                    "body": (
                        f"Dear {a.responsible},\n\nAction {a.id} of {c.id} is due on "
                        f"{a.due_date:%d/%m/%Y}:\n  {a.description}\n"
                        "Please update it in QualityHub." + sign
                    ),
                })

        if c.status == "Closed" and c.report_type == "Customer complaint" and c.contact_email:
            done = "\n".join(f"  - {a.action_taken or a.description}" for a in c.actions)
            mails.append({
                "kind": "Final reply to customer",
                "to": c.contact_email, "cc": "",
                "subject": f"[{c.id}] Result of our investigation",
                "body": (
                    f"Dear {c.contact_name or 'customer'},\n\nWe completed the investigation of {c.id}.\n\n"
                    f"Root cause: {c.root_cause or c.cause}\n\nActions taken:\n{done}\n\n"
                    f"{c.closure_notes}\n\nThank you for your feedback." + sign
                ),
            })
        return mails


def due_reminder_dates(due: date) -> list[date]:
    """The three reminder dates for an action (used in the README/tests)."""
    return [due - timedelta(days=7), due, due + timedelta(days=5)]
