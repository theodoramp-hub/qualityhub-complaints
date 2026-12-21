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
from .admin import split_emails
from .templates import DEFAULT_TEMPLATES, fill


class EmailFileError(Exception):
    """The file is not an email we can read."""


def _html_to_text(html: str) -> str:
    text = re.sub(r"(?is)<(script|style).*?</\1>", "", html)
    text = re.sub(r"(?i)<br\s*/?>|</p>|</div>", "\n", text)
    text = re.sub(r"<[^>]+>", "", text)
    return re.sub(r"\n{3,}", "\n\n", unescape(text)).strip()


MAX_ATTACHMENT_TEXT = 4000  # characters per attachment given to the AI (keeps the cost low)


def attachment_texts(filename: str, content: bytes) -> str:
    """Text of the email's own attachments (PDF, .txt), so the AI reads them too."""
    from .attachments import _email_attachments  # here, to avoid a circular import

    parts = []
    for name, data in _email_attachments(filename, content):
        ext = name.lower().rsplit(".", 1)[-1]
        text = ""
        if ext == "pdf":
            try:
                import io

                from pypdf import PdfReader
                text = "\n".join((p.extract_text() or "") for p in PdfReader(io.BytesIO(data)).pages[:5])
                if len(text.strip()) < 20:
                    text = "(no text in this PDF: probably a scan, so the AI cannot read it)"
            except ImportError:
                text = "(PDF text not read: run 'pip install pypdf' in the backend)"
            except Exception:
                text = "(PDF could not be read: maybe a scan)"
        elif ext == "txt":
            text = data.decode("utf-8-sig", "replace")
        else:
            text = "(attached file, not read by the AI)"
        parts.append(f"--- Attachment: {name} ---\n{text.strip()[:MAX_ATTACHMENT_TEXT]}")
    return "\n\n".join(parts)


def read_email_file(filename: str, content: bytes) -> EmailText:
    mail = _read_email_file(filename, content)
    extra = attachment_texts(filename, content) if filename.lower().endswith((".eml", ".msg")) else ""
    if extra:
        mail.body = f"{mail.body}\n\n{extra}"
    return mail


def _read_email_file(filename: str, content: bytes) -> EmailText:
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
    if name.endswith(".txt"):  # a typed report (non-conformity, health & safety)
        return EmailText(sender="", to="", subject="", date="", body=content.decode("utf-8-sig", "replace").strip())
    raise EmailFileError("Please drop an email (.eml or .msg) or a typed report (.txt).")


class EmailPreviews:
    """Builds the emails the app would send for one record (spec FR-06, FR-07).

    The wording comes from the email templates (templates.py), which the QA Admin or
    QA Manager can change. Reminder rule (decided 18 Dec): 7 days before the due date,
    on the due date, and 5 days after it (that one is copied to the QA Manager).
    """

    def __init__(self, master: MasterData, settings=None, templates=None):
        self.master = master
        self.settings = settings  # SettingsService: reminder days, company name
        self.templates = templates  # TemplateService

    def _role_email(self, role: str) -> str:
        person = self.master.team_by_role(role)
        return person["email"] if person else ""

    def _mail(self, key: str, values: dict, kind: str, to: str, cc: str = "") -> dict:
        t = self.templates.get(key) if self.templates else next(d for d in DEFAULT_TEMPLATES if d["key"] == key)
        return {"kind": kind, "template": t["name"], "to": to, "cc": cc,
                "subject": fill(t["subject"], values), "body": fill(t["body"], values)}

    def _copies(self, cfg: dict, who: str, sales_email: str = "") -> str:
        """Always-copy list for emails to customers / suppliers (Settings page)."""
        emails: list[str] = []
        if cfg.get(f"{who}_cc_sales_person", True):  # the sales person of the record's customer
            emails.append(sales_email)
        if cfg.get(f"{who}_cc_directors", True):
            emails += [d.get("email", "") for d in self.master.all_by_role("Director")]
        if cfg.get(f"{who}_cc_qa_mailbox", True):
            emails.append(cfg.get("qa_mailbox", ""))
        emails += split_emails(cfg.get(f"{who}_cc_extra", ""))
        seen: list[str] = []
        for e in emails:
            if e and e.lower() not in (s.lower() for s in seen):
                seen.append(e)
        return "; ".join(seen)

    def values(self, c: Complaint, cfg: dict) -> dict:
        """The [Placeholder] values of a record, used by every template."""
        qa_admin = self.master.team_by_role("QA Admin") or {"name": "QA Admin"}
        return {
            "Complaint Reference": c.id, "Product Name": c.product_name, "Batch Number": c.batch_number,
            "Customer Name": c.customer_name or c.contact_name, "Contact Name": c.contact_name,
            "Supplier Name": c.supplier_name, "Supplier Order Number": c.supplier_po,
            "Purchase Order No": c.supplier_po, "Supplier PO Reference": c.supplier_reference,
            "Our Order Number": c.our_order_number, "Quantity Affected": c.quantity_affected,
            "Complaint Description": c.description, "Root Cause": c.root_cause or c.cause,
            "Closure Notes": c.closure_notes, "Sender Name": qa_admin["name"],
            "Company": cfg.get("company_name", "Demo Chemicals Ltd"),
            "Actions Taken": "\n".join(
                f"- {a.description}: cancelled ({a.cancel_reason})" if a.status == "Cancelled"
                else f"- {a.description}: {a.action_taken}" if a.action_taken
                else f"- {a.description}" for a in c.actions) or "-",
        }

    def build(self, c: Complaint, today: date | None = None) -> list[dict]:
        today = today or date.today()
        cfg = self.settings.get() if self.settings else {}
        before, after = cfg.get("reminder_days_before", 7), cfg.get("reminder_days_after", 5)
        on_due = cfg.get("reminder_on_due_date", True)
        cc_role = cfg.get("late_reminder_cc_role", "QA Manager")
        qa_admin = self.master.team_by_role("QA Admin") or {"name": "QA Admin"}
        customer = self.master.customer(c.customer_id) if c.customer_id else None
        supplier = self.master.supplier(c.supplier_id) if c.supplier_id else None
        customer_cc = self._copies(cfg, "customer", (customer or {}).get("sales_person_email", ""))
        base = self.values(c, cfg)
        mails: list[dict] = []
        # Customer emails: the person who wrote (contact) + the responsible sales person in copy.
        if c.report_type == "Customer complaint" and c.contact_email:
            mails.append(self._mail("customer_ack", base, "Acknowledgement to customer", c.contact_email, customer_cc))

        # Follow-ups: an external email has no reply by its date -> remind the sender (internal, automatic).
        escalate = int(cfg.get("followup_escalate_after", 2))
        boss = self.master.team_by_role("QA Manager") or {}
        for f in c.follow_ups:
            if f.status != "Waiting" or f.reply_by > today:
                continue
            owner = self.master.team_member(f.owner) or {"name": f.owner, "email": ""}
            who = {"supplier": c.supplier_name or "The supplier",
                   "customer": c.contact_name or c.customer_name or "The customer"}.get(f.kind, f.to)
            fv = {**base, "Recipient Name": owner["name"], "Original Subject": f.subject,
                  "Sent Date": f"{f.sent_on:%d/%m/%Y}", "Reply By": f"{f.reply_by:%d/%m/%Y}",
                  "Waiting For": who, "Reminders Sent": f.reminders}
            mails.append(self._mail("followup_due", fv, f"Chase a missing reply (follow-up {f.id})", owner.get("email", ""),
                                    boss.get("email", "") if f.reminders >= escalate else ""))

        # Approval request: the person whose signature is awaited (plan or closure gate).
        for gate, title in (("plan", "action plan"), ("closure", "closure")):
            state = c.gate_state(gate)
            ready = c.actions if gate == "plan" else (state["signed"] or (c.closure_notes and c.gate_state("plan")["approved"]
                                                       and all(a.status != "Open" for a in c.actions)))
            if c.status != "Closed" and not state["approved"] and ready:
                person = self.master.team_by_role(state["next_role"])
                if person:
                    values = {**base, "Approver Name": person["name"], "Approval Step": title,
                              "Approver Role": state["next_role"]}
                    mails.append(self._mail("approval_request", values,
                                            f"Approval request: {title} ({state['next_role']})", person["email"]))
                break  # one request at a time

        # Supplier emails are no longer listed here (her decision, 20 Dec): they are drafted per
        # action ("Draft email"), using the supplier template, and saved as evidence of that action.

        for a in c.actions:
            days_left = (a.due_date - today).days
            values = {**base, "Action Number": a.id, "Action Type": a.type.lower(),
                      "Action Description": a.description, "Responsible": a.responsible,
                      "Due Date": f"{a.due_date:%d/%m/%Y}", "Days Left": days_left, "Days Overdue": -days_left}
            mails.append(self._mail("action_assignment", values, f"Assignment of action {a.id}", a.responsible_email))
            if a.status != "Open":
                continue
            if days_left == before:
                mails.append(self._mail("reminder_before", values, f"Reminder: {before} days left (action {a.id})",
                                        a.responsible_email))
            elif days_left == 0 and on_due:
                mails.append(self._mail("reminder_due", values, f"Reminder: due today (action {a.id})",
                                        a.responsible_email))
            elif days_left <= -after:
                mails.append(self._mail("reminder_overdue", values, f"Overdue by {-days_left} days (action {a.id})",
                                        a.responsible_email, self._role_email(cc_role)))

        if c.status == "Closed" and c.report_type == "Customer complaint" and c.contact_email:
            mails.append(self._mail("customer_final", base, "Final reply to customer", c.contact_email, customer_cc))
        return mails


def due_reminder_dates(due: date) -> list[date]:
    """The three reminder dates for an action (used in the README/tests)."""
    return [due - timedelta(days=7), due, due + timedelta(days=5)]
