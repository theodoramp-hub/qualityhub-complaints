"""QualityHub Complaints - backend entry point.

FastAPI turns the Python functions below into web addresses (API endpoints)
that the browser can call.
"""

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

app = FastAPI(title="QualityHub Complaints API", version="0.1.0")

# CORS: lets the frontend (running on another port, 5173) call this API.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
def health() -> dict:
    """Simple check that the backend is running."""
    return {"status": "ok"}
