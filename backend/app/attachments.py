"""Evidence and archived emails for a record (spec F20).

Every file gets a number inside its record ("Attachment 3"), so the Ε04 report and the
actions can refer to it ("see Attachment 3"). Files are archived on the company's own
computer/server under data/local/attachments/ (gitignored: real evidence never goes to GitHub),
so they do not have to be filed again in M-Files.

An Outlook .msg or .eml file is kept as it is AND its attachments (CoA, photos, forms...) are
saved as their own numbered attachments, linked to the email they came from. Small logos inside
email signatures (hidden inline images) are skipped.
"""
import email
import io
import json
import mimetypes
import re
from datetime import datetime
from email import policy
from email.message import EmailMessage
from pathlib import Path
from typing import Optional

from pydantic import BaseModel, Field

ALLOWED = {
    ".pdf", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".msg", ".eml", ".docx", ".doc", ".xlsx", ".xls",
    ".csv", ".txt", ".mp3", ".m4a", ".wav", ".webm", ".ogg", ".mp4", ".mov", ".zip",
}
MAX_FILE = 25 * 1024 * 1024
KINDS = ["Email received", "Email sent", "Photo", "Document", "Voice note", "Video", "Other"]


class AttachmentError(Exception):
    pass


class SentEmail(BaseModel):
    """An email the QA Admin sent from Outlook, archived in the record."""
    to: str = Field(min_length=3)
    cc: str = ""
    subject: str = Field(min_length=1)
    body: str = Field(min_length=1)
    sent_on: Optional[str] = None  # ISO date; today if empty
    action_id: Optional[int] = None  # if set, the email becomes evidence of this action
    audience: str = ""  # customer / supplier / colleague / other (from the template used)
    expect_reply: bool = False  # True: a follow-up waits for the reply and reminds the sender to chase


def _kind(name: str, content_type: str) -> str:
    ext = Path(name).suffix.lower()
    if ext in (".msg", ".eml"):
        return "Email received"
    if content_type.startswith("image/"):
        return "Photo"
    if content_type.startswith("audio/") or ext in (".m4a", ".wav", ".mp3", ".ogg"):
        return "Voice note"
    if content_type.startswith("video/"):
        return "Video"
    return "Document"


def _safe_name(name: str) -> str:
    """Keep only a plain file name: no folders, no odd characters."""
    name = Path(name.replace("\\", "/")).name
    name = re.sub(r"[^\w.\- ()]+", "_", name).strip(" .") or "file"
    return name[:120]


class AttachmentStore:
    def __init__(self, root: Path):
        self.root = root

    def _dir(self, record_id: str) -> Path:
        if not re.fullmatch(r"[A-Z]{2}-\d{4}-\d{3,5}", record_id):
            raise AttachmentError("Unknown record number.")
        return self.root / record_id

    def _index(self, record_id: str) -> list[dict]:
        f = self._dir(record_id) / "index.json"
        return json.loads(f.read_text(encoding="utf-8")) if f.exists() else []

    def _save_index(self, record_id: str, items: list[dict]) -> None:
        d = self._dir(record_id)
        d.mkdir(parents=True, exist_ok=True)
        tmp = d / "index.tmp"
        tmp.write_text(json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8")
        tmp.replace(d / "index.json")

    def delete_all(self, record_id: str) -> int:
        """Remove every file of a deleted record. Returns how many files were removed."""
        import shutil

        d = self._dir(record_id)
        count = len(self._index(record_id)) if d.exists() else 0
        if d.exists():
            shutil.rmtree(d)
        return count

    def all(self, record_id: str) -> list[dict]:
        return self._index(record_id)

    def get(self, record_id: str, no: int) -> tuple[dict, Path]:
        item = next((a for a in self._index(record_id) if a["no"] == no), None)
        if not item:
            raise AttachmentError(f"Attachment {no} was not found.")
        return item, self._dir(record_id) / item["stored_as"]

    def _add(self, record_id: str, items: list[dict], name: str, content: bytes, by: str,
             kind: str = "", description: str = "", parent: Optional[int] = None) -> dict:
        name = _safe_name(name)
        content_type = mimetypes.guess_type(name)[0] or "application/octet-stream"
        no = max((a["no"] for a in items), default=0) + 1
        stored = f"{no:03d}_{name}"
        d = self._dir(record_id)
        d.mkdir(parents=True, exist_ok=True)
        (d / stored).write_bytes(content)
        item = {
            "no": no, "filename": name, "stored_as": stored, "content_type": content_type,
            "kind": kind or _kind(name, content_type), "description": description, "size": len(content),
            "parent": parent, "uploaded_by": by, "uploaded_at": datetime.now().isoformat(timespec="minutes"),
        }
        items.append(item)
        return item

    def add_files(self, record_id: str, files: list[tuple[str, bytes]], by: str, kind: str = "",
                  description: str = "") -> list[dict]:
        if kind and kind not in KINDS:
            raise AttachmentError(f"Kind must be one of: {', '.join(KINDS)}.")
        for name, content in files:
            if Path(name).suffix.lower() not in ALLOWED:
                raise AttachmentError(f"{name}: this file type is not allowed.")
            if len(content) > MAX_FILE:
                raise AttachmentError(f"{name} is bigger than 25 MB.")
        items = self._index(record_id)
        added = []
        for name, content in files:
            item = self._add(record_id, items, name, content, by, kind, description)
            added.append(item)
            if Path(name).suffix.lower() in (".msg", ".eml"):  # whatever kind was chosen for the email
                for inner_name, inner in _email_attachments(name, content):
                    added.append(self._add(record_id, items, inner_name, inner, by,
                                           description=f"From attachment {item['no']} ({item['filename']})",
                                           parent=item["no"]))
        self._save_index(record_id, items)
        return added

    def add_sent_email(self, record_id: str, mail: SentEmail, by: str, sender: str) -> dict:
        """Archive an email that was sent from Outlook, as a standard .eml file."""
        msg = EmailMessage()
        msg["From"], msg["To"], msg["Subject"] = sender, mail.to, mail.subject
        if mail.cc:
            msg["Cc"] = mail.cc
        msg["Date"] = mail.sent_on or datetime.now().strftime("%Y-%m-%d")
        msg.set_content(mail.body)
        items = self._index(record_id)
        day = (mail.sent_on or datetime.now().strftime("%Y-%m-%d"))
        item = self._add(record_id, items, f"Sent {day} - {mail.subject[:60]}.eml", bytes(msg), by,
                         kind="Email sent", description=f"To {mail.to}" + (f", cc {mail.cc}" if mail.cc else ""))
        self._save_index(record_id, items)
        return item


def _email_attachments(name: str, content: bytes) -> list[tuple[str, bytes]]:
    """The real attachments of an email (not the hidden logos in the signature)."""
    out: list[tuple[str, bytes]] = []
    try:
        if name.lower().endswith(".msg"):
            import extract_msg
            msg = extract_msg.Message(io.BytesIO(content))
            try:
                for a in msg.attachments:
                    data = getattr(a, "data", None)
                    if getattr(a, "hidden", False) or not isinstance(data, (bytes, bytearray)):
                        continue  # inline signature image, or an attached email (kept inside the .msg)
                    out.append((a.longFilename or a.shortFilename or "attachment", bytes(data)))
            finally:
                msg.close()
        elif name.lower().endswith(".eml"):
            msg = email.message_from_bytes(content, policy=policy.default)
            for part in msg.iter_attachments():
                if part.get_content_disposition() == "inline" and part.get_content_maintype() == "image":
                    continue
                data = part.get_payload(decode=True)
                if data:
                    out.append((part.get_filename() or "attachment", data))
    except Exception:
        return []  # the email itself is still archived; its parts can be added by hand
    return out
