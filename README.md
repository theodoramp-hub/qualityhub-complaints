# QualityHub Complaints

A small web app to record and follow up customer complaints for a chemical distributor.
Built for Developers Institute Hackathon #1 (20-24 Dec 2026).

## The problem

Complaints are often handled by hand: an email arrives, someone retypes the details into a form,
corrective actions are tracked in Excel, and follow-ups are chased by email. Details get lost and
deadlines are missed.

## What it does (planned features)

1. **AI email reading** - paste a customer email; the AI fills the complaint form
   (customer, product, batch, problem).
2. **No retyping** - customer, product and supplier details come from a fake sales/purchases export.
3. **Complaints** - create, edit and close complaints; add actions with a responsible person and due date.
4. **Dashboard** - open and closed complaints, overdue actions in red, search and filters.
5. **Email previews** - the app prepares emails to responsible persons and the customer reply
   (shown only, never sent).

All data in this repository is fake (generated with Faker).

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

### Frontend

Coming next.
