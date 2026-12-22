"""The corrective action register: one row per action, like the Excel register.

A record with no actions still gets one row, so nothing is missing from the list.
"""

from io import BytesIO

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter

from .models import Complaint

COLUMNS = [
    ("year", "Year"), ("id", "Reference no."), ("created", "Date recorded"), ("type", "Report type"),
    ("product", "Product / equipment / system"), ("batch", "Batch / reference no."), ("supplier", "Supplier"),
    ("customer", "Customer"), ("supplier_po", "Purchase Order No (ours)"),
    ("supplier_reference", "Supplier PO Reference"), ("our_order", "Our order no."),
    ("quantity", "Quantity"), ("sector", "Category (sector)"), ("cause", "Cause of problem"),
    ("human_error", "Human error"), ("description", "Description"), ("action_no", "Action no."),
    ("possible_causes", "Possible causes"), ("action", "Corrective action"), ("responsible", "Responsible"),
    ("due", "Proposed completion date"), ("action_taken", "Action taken"), ("done", "Completed (yes/no)"),
    ("completed_on", "Completion date"), ("customer_informed", "Customer informed on"),
    ("all_done", "All actions completed"), ("status", "Status"), ("effectiveness", "Effectiveness check"),
    ("effectiveness_status", "Effectiveness status"), ("approved_by", "Approval"), ("closed_on", "Date"),
]


def _yes_no(value) -> str:
    return "" if value is None else ("Yes" if value else "No")


def register_rows(complaints: list[Complaint]) -> list[dict]:
    rows = []
    for c in sorted(complaints, key=lambda c: (c.received_date, c.id)):
        base = {
            "year": c.received_date.year, "id": c.id, "created": str(c.created_at.date()),
            "type": c.report_type, "product": c.product_name, "batch": c.batch_number,
            "supplier": c.supplier_name, "customer": c.customer_name, "supplier_po": c.supplier_po,
            "supplier_reference": c.supplier_reference,
            "our_order": c.our_order_number, "quantity": c.quantity_affected, "sector": c.sector,
            "cause": c.cause, "human_error": _yes_no(c.human_error), "description": c.description,
            "possible_causes": c.possible_causes,
            "customer_informed": str(c.customer_informed_on or ""),
            "all_done": _yes_no(bool(c.actions) and all(a.status != "Open" for a in c.actions)),
            "status": c.status, "effectiveness": c.effectiveness_check,
            "effectiveness_status": c.effectiveness_status,
            "approved_by": c.approved_by, "closed_on": str(c.closed_on or ""),
        }
        for a in c.actions or [None]:
            rows.append({**base, **({
                "action_no": a.id, "action": f"{a.type}: {a.description}", "responsible": a.responsible,
                "due": str(a.due_date), "action_taken": a.action_taken, "done": "Cancelled" if a.status == "Cancelled" else _yes_no(a.status == "Done"),
                "completed_on": str(a.completed_on or ""), "overdue": a.is_overdue,
            } if a else {"action_no": "", "action": "", "responsible": "", "due": "", "action_taken": "",
                         "done": "", "completed_on": "", "overdue": False})})
    return rows


def register_xlsx(complaints: list[Complaint], doc: dict, company: str) -> bytes:
    """The register as an Excel file, with the document-control header on top."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Register"
    ws["A1"] = f"{company} - {doc.get('title') or 'Corrective action register'}"
    ws["A1"].font = Font(bold=True, size=13)
    ws["A2"] = f"Doc. no. {doc.get('number', '')} · Version {doc.get('version', '')} · Issue date {doc.get('issue_date', '')}"
    header_row = 4
    fill = PatternFill("solid", fgColor="DCE6F1")
    for col, (_, title) in enumerate(COLUMNS, start=1):
        cell = ws.cell(row=header_row, column=col, value=title)
        cell.font, cell.fill = Font(bold=True), fill
        cell.alignment = Alignment(wrap_text=True, vertical="top")
        ws.column_dimensions[get_column_letter(col)].width = 18
    for r, row in enumerate(register_rows(complaints), start=header_row + 1):
        for col, (key, _) in enumerate(COLUMNS, start=1):
            ws.cell(row=r, column=col, value=row.get(key, ""))
    ws.freeze_panes = ws.cell(row=header_row + 1, column=3)
    ws.auto_filter.ref = f"A{header_row}:{get_column_letter(len(COLUMNS))}{ws.max_row}"
    out = BytesIO()
    wb.save(out)
    return out.getvalue()
