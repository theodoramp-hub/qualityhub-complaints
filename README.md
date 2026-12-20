# QualityHub Complaints

A small web app to record and follow up customer complaints for a chemical distributor.
Built for Developers Institute Hackathon #1 (20-24 Dec 2026).

## The problem

Complaints are often handled by hand: an email arrives, someone retypes the details into a form,
corrective actions are tracked in Excel, and follow-ups are chased by email. Details get lost and
deadlines are missed.

## What it does

It records what a quality register tracks: **customer complaints (CC)**, **non-conformities (NC)**
and **health & safety events (HS)**.

1. **Demo sign-in** - pick a fake team member; the role decides who can approve.
2. **Email in** - paste a customer email, or drag & drop an `.eml` / Outlook `.msg` file.
3. **AI email reading** - the AI fills the form and finds the delivery in the fake sales data
   (by invoice, customer order, batch, product or "last delivery").
4. **Linked drop-downs** - customer -> products this customer bought -> batches delivered to them.
5. **Duplicate warning** - earlier records with the same batch or product are shown before saving.
6. **AI suggestions** - possible causes and corrective actions, with a suggested person per department.
7. **Actions** - correction / corrective / preventive, with responsible person and due date;
   overdue actions in red.
8. **Two approval gates** - the action plan and the closure are each signed by
   QA Admin -> QA Manager -> Director. A rejection needs a reason and starts the gate again.
9. **Dashboard** - totals by status and type, search and filters.
10. **Email previews** - acknowledgement, assignment, reminders (7 days before, on the due date,
    5 days late with the QA Manager in copy) and the final customer reply. Shown only, never sent.

All data in this repository is fake (generated with Faker).

## Team members

- Theodora Petrou (solo)

## Tech stack

- Backend: Python, FastAPI
- Frontend: TypeScript, Vite
- Storage: JSON files
- AI: OpenAI API

## How to run

### Backend (Windows PowerShell)

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python -m app.seed
uvicorn app.main:app --reload
```

`python -m app.seed` creates the fake data (customers, products, suppliers, sales, demo complaints).
Run it again any time to reset the demo data.

Open http://127.0.0.1:8000/docs to see the API.

For the AI feature, copy `backend/.env.example` to `backend/.env` and put your own OpenAI key in it.
The `.env` file is never committed.

### Frontend (second terminal, keep the backend running)

```powershell
cd frontend
npm install
npm run dev
```

Open http://localhost:5173 . The page sends every `/api/...` call to the backend on port 8000.

To start again with clean demo data, stop the backend and run `python -m app.seed` in the `backend` folder.
