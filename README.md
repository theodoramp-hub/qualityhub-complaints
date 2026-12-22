# QualityHub Complaints

A web app to record and follow up **customer complaints, non-conformities and health & safety events**
for a chemical distributor, from the first email to the signed closure.

Built for Developers Institute Hackathon #1 (20-24 Dec 2026). All data in this repository is fake.

## What it is and what problem it solves

In many small companies complaints are handled by hand. An email arrives. Someone retypes it into a Word
form. Corrective actions live in an Excel register. Reminders and approvals are chased by email, and the
evidence ends up in scattered folders. Details get lost, deadlines are missed, and an audit takes days to
prepare.

QualityHub Complaints puts the whole procedure in one place. It reads the email, fills the form, suggests
causes and actions, sends people their tasks, collects the signatures, and keeps every file, email and
decision with the record. It follows the structure of an ISO 9001 / ISO 45001 complaint procedure.

## Features

**Records**
- Three record types with their own numbering: customer complaint (CC-YYYY-NNNN), non-conformity
  (NC-) and health & safety event (HS-).
- New record by typing, by pasting an email, or by dragging an `.eml` / Outlook `.msg` file. Files
  inside the email (photos, PDFs) are kept as numbered attachments.
- The draft of a new record is kept if you leave the page.
- Linked drop-downs: customer → products this customer bought → batches delivered to them.
- QA inbox: a demo mailbox where a new email becomes a record in one click.
- Duplicate warning: earlier records with the same batch or product are shown before saving.
- Records list: click a column title to sort it.
- Delete a record entered by mistake: only the QA Manager or an Administrator, with a reason. One line
  stays in the audit trail.

**AI help (OpenAI)**
- Reads the email and fills the form, and finds the delivery in the sales data (by invoice, order,
  batch, product or "last delivery").
- Suggests possible causes and corrective actions, with a person per department.
- Reads the text inside PDF attachments (not scanned PDFs).
- Suggests the product when the name is not exactly the same, and the latest batch when none is given.
- A person always checks and saves. The app works without AI too.

**Actions and approvals**
- Actions (correction, corrective, preventive) with owner, due date, result and evidence.
- "My actions" and "My approvals" for each user. Overdue actions show in red.
- Two approval gates, action plan and closure, signed in order QA Admin → QA Manager → Director.
  Who signs each gate can be changed per record and in Settings. A rejection needs a reason.
- **Audit trail**: every signature, rejection and change is logged with date, person, role and comment,
  on the record and on an Audit trail page (filters and CSV download). Lines can never be edited.

**Emails (shown, never sent automatically)**
- Every email comes from an editable template with [Placeholders]: customer acknowledgement, progress
  update and final reply; supplier notification; action assignment, request to a colleague, reminders
  (7 days before, on the due date, 5 days late with the QA Manager in copy); approval request.
- Fixed copy (cc) rules in Settings: sales person, Directors, QA mailbox.
- "Open in Outlook" or "Copy". A sent email can be saved as evidence of an action.
- Templates have version history (document control). Only QA can edit them.

**Overview and documents**
- Dashboard: KPI cards, needs attention, opened vs closed, main causes.
- Records list and a register view like the Excel register, with Excel export.
- Printable corrective-action report and the procedure with a step tracker.
- Master data: customers, products, suppliers, deliveries; controlled documents with PDF versions.
- SAP Business One import from Excel/CSV query exports (SQL queries in `backend/sap/queries/`).

**Users and access**
- Demo sign-in: pick a fake team member (no password).
- Access levels Administrator / QA / Approver / User, checked by the server. Only an Administrator
  sees Settings, Users and SAP imports. Drop-down lists are editable in Settings.

## Tech stack

- Backend: Python, FastAPI, Pydantic
- Frontend: TypeScript (no framework), Vite
- Storage: JSON files in `backend/data/`
- AI: OpenAI API (model `gpt-4.1` by default)
- Fake data: Faker

## How to run it on your computer

### 1. Install these first

- [Git](https://git-scm.com/downloads)
- [Python](https://www.python.org/downloads/) 3.11 or newer (tested with 3.13). On Windows, tick
  "Add python.exe to PATH" in the installer.
- [Node.js](https://nodejs.org/) LTS version (tested with 22). It includes `npm`.

### 2. Get the code

```bash
git clone https://github.com/theodoramp-hub/qualityhub-complaints.git
cd qualityhub-complaints
```

### 3. Start the backend (terminal 1)

Windows PowerShell:

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m app.seed
uvicorn app.main:app --reload
```

macOS / Linux:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m app.seed
uvicorn app.main:app --reload
```

`python -m app.seed` creates the fake data (team, customers, products, deliveries, demo records).
Leave this terminal running. The API is at http://127.0.0.1:8000/docs .

If PowerShell refuses to run `Activate.ps1`, run this once and try again:
`Set-ExecutionPolicy -Scope CurrentUser RemoteSigned`

### 4. Start the frontend (terminal 2)

```bash
cd frontend
npm install
npm run dev
```

Open **http://localhost:5173** and sign in as a demo user. Ashley Walsh (QA Admin, Administrator)
can see every page.

### 5. Optional: turn on the AI

Copy `backend/.env.example` to `backend/.env`, put your own OpenAI API key in it, and restart the
backend. Without a key everything works except the AI buttons. Never commit `.env`.

### Reset the demo data

Stop the backend (Ctrl+C), run `python -m app.seed` in the `backend` folder, and start it again.

## Team members

- Theodora Petrou (solo)
