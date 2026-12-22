"""Settings and file paths used by the whole backend."""

import os
from pathlib import Path

from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent  # the "backend" folder
DATA_DIR = BASE_DIR / "data"
MASTER_DATA_FILE = DATA_DIR / "master_data.json"
COMPLAINTS_FILE = DATA_DIR / "complaints.json"
DELETIONS_FILE = DATA_DIR / "deletions.json"  # one audit line per deleted record
SAMPLE_EMAILS_FILE = DATA_DIR / "sample_emails.json"
SETTINGS_FILE = DATA_DIR / "settings.json"
DOCUMENTS_FILE = DATA_DIR / "documents.json"
INBOX_FILE = DATA_DIR / "inbox.json"
TEMPLATES_FILE = DATA_DIR / "email_templates.json"
# Fake sample PDFs of the controlled documents (safe for GitHub).
SAMPLE_DOCS_DIR = DATA_DIR / "sample_documents"
# Real company PDFs uploaded in the app: data/local/ is gitignored, so they never reach GitHub.
LOCAL_DOCS_DIR = DATA_DIR / "local" / "documents"
# Master data imported from SAP (real customers: gitignored). Used instead of the fake data when present.
LOCAL_MASTER_FILE = DATA_DIR / "local" / "master_data.json"
# Evidence and archived emails of each record (gitignored, stays on the company computer).
ATTACHMENTS_DIR = DATA_DIR / "local" / "attachments"

# Read secrets from backend/.env (never committed to Git).
load_dotenv(BASE_DIR / ".env")

OPENAI_API_KEY = os.getenv("OPENAI_API_KEY", "")
OPENAI_MODEL = os.getenv("OPENAI_MODEL", "gpt-4.1")
