"""Make the FAKE sample PDFs of the controlled documents (D03, E04, A05) for the public demo.

The company's real documents contain real names, so they never go to GitHub: on a real PC they
are uploaded in the app and stored in backend/data/local/ (gitignored). These samples only
show the same structure, in English.

Run once (needs reportlab, a dev-only tool):  pip install reportlab && python tools/make_sample_pdfs.py
"""
from pathlib import Path

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import getSampleStyleSheet
from reportlab.lib.units import mm
from reportlab.platypus import Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

OUT = Path(__file__).resolve().parents[1] / "data" / "sample_documents"
COMPANY = "Demo Chemicals Ltd"
ss = getSampleStyleSheet()
H = ss["Heading3"]
P = ss["BodyText"]
SMALL = ss["BodyText"].clone("small", fontSize=7.5, leading=9)
GRID = TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                   ("FONTSIZE", (0, 0), (-1, -1), 8.5)])
SHADE = colors.HexColor("#e6f4f1")


def header(title, number, version, date, width):
    t = Table([[COMPANY, Paragraph(f"<b>{title.upper()}</b>", P), "Doc. no.", number],
               ["", "", "Version", version], ["", "", "Date", date]],
              colWidths=[width * 0.22, width * 0.48, width * 0.14, width * 0.16])
    t.setStyle(TableStyle([("GRID", (0, 0), (-1, -1), 0.5, colors.grey), ("SPAN", (0, 0), (0, 2)),
                           ("SPAN", (1, 0), (1, 2)), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                           ("FONTNAME", (0, 0), (0, 0), "Helvetica-Bold"), ("FONTSIZE", (0, 0), (-1, -1), 9)]))
    return [t, Spacer(1, 6 * mm)]


def footer(name):
    def draw(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 7)
        canvas.drawString(15 * mm, 10 * mm, f"File name: {name}   ·   Page {doc.page}")
        canvas.drawString(15 * mm, 6 * mm,
                               "CONFIDENTIAL · FAKE DEMO DOCUMENT · Users must check this is the latest version before use")
        canvas.restoreState()
    return draw


def section(title, width):
    t = Table([[title]], colWidths=[width])
    t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, -1), SHADE), ("FONTNAME", (0, 0), (-1, -1), "Helvetica-Bold"),
                           ("FONTSIZE", (0, 0), (-1, -1), 9)]))
    return t


def d03():
    name = "D03-Procedure-v09-SAMPLE.pdf"
    doc = SimpleDocTemplate(str(OUT / name), pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=15 * mm, bottomMargin=18 * mm)
    w = A4[0] - 30 * mm
    s = header("Non-conformities, complaints, change control and recall", "D03", "09", "18.11.2026", w)
    body = [
        ("1. Purpose", "To describe how the company records, investigates, corrects and closes customer complaints, "
         "non-conformities and health & safety events, so that causes are removed and they do not happen again "
         "(ISO 9001:2015 §10.2, ISO 45001:2018 §10.2, Good Distribution Practice)."),
        ("2. Scope", "Customer complaints, internal and supplier non-conformities, and health & safety incidents. "
         "Change control and recall are covered in separate sections of the full procedure."),
        ("3. Definitions", "<b>Incident</b>: a minor event with no effect on product quality or safety. "
         "<b>Deviation</b>: a departure from a requirement that may affect quality or safety. "
         "<b>Critical deviation</b>: a deviation with a likely effect on product quality, safety or compliance, "
         "which may lead to a recall."),
        ("4. Responsibilities", "<b>QA Admin</b>: records and classifies events, coordinates actions and follow-up, "
         "keeps the register. <b>QA Manager</b>: reviews causes and the action plan, approves plans and closures. "
         "<b>Director</b>: final approval of plans and closures; provides resources. <b>Department heads and staff</b>: "
         "carry out assigned actions by the due date and record what was done."),
    ]
    for t, txt in body:
        s += [Paragraph(t, H), Paragraph(txt, P)]
    s.append(Paragraph("5. Procedure", H))
    steps = [
        ("1", "Record the event", "QA Admin", "Record on form E04 with product, batch, customer/supplier and description."),
        ("2", "Acknowledge and classify", "QA Admin", "Acknowledge the customer; classify as incident, deviation or critical deviation; set category and cause."),
        ("3", "Contain", "QA Admin", "Consider recall, returns and retained samples; block the batch in the ERP and remove its CoA where needed."),
        ("4", "Decide corrective actions", "QA Manager, Director, department head", "Identify possible causes; propose corrections and corrective actions with owners and dates."),
        ("5", "Approve the action plan", "QA Admin → QA Manager → Director", "The plan is approved in this order; a rejection returns it with a reason."),
        ("6", "Inform owners and follow up", "QA Admin", "Owners are informed; reminders 7 days before, on, and 5 days after the due date (QA Manager copied)."),
        ("7", "Verify and check effectiveness", "QA Admin", "Owners record what was done; QA checks effectiveness where applicable."),
        ("8", "Approve closure", "QA Admin → QA Manager → Director", "Closure is approved when all actions are completed."),
        ("9", "Inform the customer and register", "QA Admin", "The customer and those responsible are informed; the event is kept in register A05."),
    ]
    t = Table([["#", "Step", "Who", "What"]] + [[a, Paragraph(b, SMALL), Paragraph(c, SMALL), Paragraph(d, SMALL)] for a, b, c, d in steps],
              colWidths=[8 * mm, 38 * mm, 40 * mm, w - 86 * mm])
    t.setStyle(GRID); t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), SHADE)]))
    s += [t, Paragraph("6. Records", H),
          Paragraph("E04 Corrective action report (one per event); A05 Corrective action register (all events). "
                    "Records are kept for at least 5 years.", P),
          Paragraph("7. Revision history", H)]
    hist = [["Version", "Date", "Change"], ["09", "18.11.2026", "Rejected products section revised; one form withdrawn"],
            ["08", "08.08.2025", "Note added on handling rejected products"], ["07", "07.11.2024", "Corrective action handling revised"],
            ["04", "21.12.2020", "Upgraded to ISO 45001:2018"], ["01", "11.12.2017", "New document"]]
    t = Table(hist, colWidths=[20 * mm, 25 * mm, w - 45 * mm]); t.setStyle(GRID)
    s += [t, Spacer(1, 4 * mm), Paragraph("<i>Sample written for the hackathon demo. Names and content are fictional.</i>", SMALL)]
    doc.build(s, onFirstPage=footer(name), onLaterPages=footer(name))


def e04():
    name = "E04-Corrective-action-report-v04-SAMPLE.pdf"
    doc = SimpleDocTemplate(str(OUT / name), pagesize=A4, leftMargin=15 * mm, rightMargin=15 * mm, topMargin=15 * mm, bottomMargin=18 * mm)
    w = A4[0] - 30 * mm
    s = header("Corrective action report", "E04", "04", "03.03.2023", w)

    def rows(pairs, label_w=0.38):
        t = Table([[Paragraph(a, P), b] for a, b in pairs], colWidths=[w * label_w, w * (1 - label_w)], rowHeights=None)
        t.setStyle(GRID); return t

    s += [section("REPORT DETAILS", w),
          rows([("Report reference no.", ""), ("Date recorded", ""), ("Report type", ""), ("Date received", "")]),
          Spacer(1, 3 * mm), section("DESCRIPTION", w),
          rows([("Product / equipment / system", ""), ("Batch no. / reference no.", ""), ("Supplier", ""), ("Customer", ""),
                ("Supplier order no.", ""), (f"{COMPANY} order no.", ""), ("Date of occurrence", ""), ("Quantity affected", ""),
                ("Category", ""), ("Cause of problem / change", ""), ("Attributed to human error", ""),
                ("Description (give a short description of the problem)", "\n\n")]),
          Spacer(1, 3 * mm), section("IDENTIFICATION OF CAUSES", w), rows([("Possible causes", "1.\n\n")]),
          Spacer(1, 3 * mm), section("CORRECTION AND PROPOSED CORRECTIVE ACTION", w)]
    t = Table([["Proposed corrective actions", "Responsible", "Proposed date"], ["1.", "", ""], ["", "", ""]],
              colWidths=[w * 0.6, w * 0.22, w * 0.18]); t.setStyle(GRID)
    s += [t, Spacer(1, 3 * mm), section("FOLLOW-UP OF CORRECTION AND CORRECTIVE ACTIONS", w)]
    t = Table([["Corrective / preventive actions taken", "Completed", "Completion date"], ["1.", "", ""], ["", "", ""]],
              colWidths=[w * 0.6, w * 0.18, w * 0.22]); t.setStyle(GRID)
    s += [t, Spacer(1, 3 * mm), section("EFFECTIVENESS CHECK OF CORRECTIVE AND PREVENTIVE ACTIONS (WHERE APPLICABLE)", w),
          rows([("Comments", "1.\n")]), Spacer(1, 3 * mm), section("COMPLETION OF THE NON-CONFORMITY EVALUATION", w),
          rows([("All necessary actions completed", ""), ("Comments", "\n"), ("Approval", ""), ("Date", "")]),
          Spacer(1, 3 * mm), section("CUSTOMER AND RESPONSIBLE PERSONS INFORMED", w),
          rows([("Date customer & responsible persons informed", "")]),
          Spacer(1, 4 * mm), Paragraph("<i>Blank sample form for the hackathon demo. Uncontrolled copy if the stamp is not blue.</i>", SMALL)]
    doc.build(s, onFirstPage=footer(name), onLaterPages=footer(name))


def a05():
    name = "A05-Corrective-action-register-v02-SAMPLE.pdf"
    page = landscape(A4)
    doc = SimpleDocTemplate(str(OUT / name), pagesize=page, leftMargin=10 * mm, rightMargin=10 * mm, topMargin=12 * mm, bottomMargin=16 * mm)
    w = page[0] - 20 * mm
    s = header("Corrective action register", "A05", "02", "03.03.2023", w)
    cols = ["Year", "Ref. no.", "Date", "Type", "Product", "Batch", "Customer", "Category", "Cause", "Human error",
            "Description", "Corrective action", "Responsible", "Due", "Done", "Completed", "Status", "Effectiveness"]
    demo = [["2026", "CC-2026-0001", "12/11/26", "Customer complaint", "Citric Acid", "B309544", "Customer A", "Food",
             "Supplies", "No", "Lumps in powder", "Ask supplier for investigation", "QA Admin", "20/11/26", "Yes", "19/11/26",
             "Closed", "Effective"],
            ["2026", "NC-2026-0001", "23/11/26", "Non-conformity", "–", "–", "–", "General", "Facilities", "No",
             "Goods received without CoA", "Train receiving staff", "Warehouse Mgr", "15/12/26", "No", "", "In progress", "Not checked"]]
    data = [[Paragraph(f"<b>{c}</b>", SMALL) for c in cols]] + [[Paragraph(v, SMALL) for v in r] for r in demo]
    t = Table(data, colWidths=[w / len(cols)] * len(cols), repeatRows=1)
    t.setStyle(GRID); t.setStyle(TableStyle([("BACKGROUND", (0, 0), (-1, 0), SHADE)]))
    s += [t, Spacer(1, 4 * mm), Paragraph("<i>Sample with fictional rows. The live register is in the app (Register page) "
                                          "and can be downloaded as Excel.</i>", SMALL)]
    doc.build(s, onFirstPage=footer(name), onLaterPages=footer(name))


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    d03(); e04(); a05()
    print("Sample PDFs written to", OUT)
