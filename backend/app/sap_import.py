"""Import the SAP Business One query results (spec F21).

The five queries are in backend/sap/queries/. Today: run them in SAP (Query Manager or Excel
"Get Data > From SQL Server"), save each result as Excel or CSV, and upload them on the
Master data page. Later the same SQL runs directly with a read-only SQL user ("Refresh from SAP").

The result is written to data/local/master_data.json (gitignored: real customer data never
goes to GitHub). The team (users) is kept from the current master data.
"""
import csv
import io
from collections import Counter
from datetime import date, datetime
from typing import Any

COLUMNS = {
    "sales": {"InvoiceNo", "InvoiceDate", "CustomerCode", "CustomerName", "ItemCode", "BatchNo", "Quantity"},
    "purchases": {"PONo", "PODate", "SupplierCode", "SupplierName", "ItemCode", "BatchNo", "Quantity"},
    "items": {"ItemCode", "ItemName", "ItemGroup"},
    "batches": {"ItemCode", "BatchNo", "ReceivedDate", "ExpiryDate"},
    "sectors": {"CustomerCode", "Sector"},
}
# SAP's "Export to Excel" may rename a column to its screen caption (e.g. ItemCode -> "Item No.").
ALIASES = {"itemno": "ItemCode", "itemnumber": "ItemCode", "itemdescription": "ItemName",
           "batchnumber": "BatchNo", "batch": "BatchNo", "documentnumber": "InvoiceNo"}


def _canonical(name: str) -> str:
    """Our column name for a header, ignoring capitals, spaces, dots and underscores."""
    key = "".join(ch for ch in name.lower() if ch.isalnum())
    known = {"".join(ch for ch in c.lower() if ch.isalnum()): c for c in set().union(*COLUMNS.values())}
    return known.get(key) or ALIASES.get(key) or name


NAMES = {"sales": "Sales deliveries", "purchases": "Supplier receipts", "items": "Item master",
         "batches": "Batch traceability", "sectors": "Customer sectors"}


class ImportError_(Exception):
    pass


def _text(v: Any) -> str:
    if v is None:
        return ""
    if isinstance(v, (datetime, date)):
        return v.strftime("%Y-%m-%d")
    if isinstance(v, float) and v.is_integer():
        return str(int(v))
    return str(v).strip()


def _num(v: Any) -> float:
    try:
        return float(str(v).replace(",", "")) if v not in (None, "") else 0.0
    except ValueError:
        return 0.0


def read_table(filename: str, content: bytes) -> list[dict]:
    """Rows of an .xlsx or .csv file, using the first row that holds the column names."""
    name = filename.lower()
    if name.endswith(".csv"):
        text = content.decode("utf-8-sig", errors="replace")
        dialect = csv.Sniffer().sniff(text[:4096], delimiters=",;\t")
        rows = list(csv.reader(io.StringIO(text), dialect))
    elif name.endswith((".xlsx", ".xlsm")):
        from openpyxl import load_workbook
        book = load_workbook(io.BytesIO(content), read_only=True, data_only=True)
        sheets = []
        for ws in book.worksheets:
            ws.reset_dimensions()  # some exports store a wrong sheet size: read every row and column
            sheets.append([list(r) for r in ws.iter_rows(values_only=True)])
        found: list[str] = []
        for rows in sheets:  # the query result may not be on the first sheet
            try:
                return _rows_with_header(filename, rows)
            except ImportError_ as e:
                found.append(str(e))
        raise ImportError_(found[0] if found else f"{filename}: the file is empty.")
    else:
        raise ImportError_(f"{filename}: please upload Excel (.xlsx) or CSV.")
    return _rows_with_header(filename, rows)


def _rows_with_header(filename: str, rows: list[list]) -> list[dict]:
    known = set().union(*COLUMNS.values())
    for i, r in enumerate(rows[:15]):  # SAP exports may have a title row or two
        head = [_canonical(_text(c)) for c in r]
        if len(known.intersection(head)) >= 2:
            return [dict(zip(head, (_text(c) if not isinstance(c, (int, float)) else c for c in row)))
                    for row in rows[i + 1:] if any(c not in (None, "") for c in row)]
    raise ImportError_(f"{filename}: no header row with the query's column names (e.g. ItemCode, BatchNo).")


def _sector(v: Any) -> str:
    """SAP property names are in capitals ("WATER TREATMENT"): show them as "Water Treatment"."""
    text = _text(v)
    return " ".join(w if w == "&" else w.capitalize() for w in text.split()) if text.isupper() else text


def detect(rows: list[dict]) -> str:
    cols = set(rows[0]) if rows else set()
    for kind in ("sales", "purchases", "batches", "items", "sectors"):  # most specific first
        if COLUMNS[kind] <= cols:
            return kind
    return ""


def build(tables: dict[str, list[dict]], team: list[dict]) -> tuple[dict, list[str]]:
    """Turn the query results into the app's master data. Returns (data, warnings)."""
    warnings: list[str] = []
    for kind in ("sales", "purchases"):
        if kind not in tables:
            raise ImportError_(f"The {NAMES[kind]} file is needed.")
    items = {r["ItemCode"]: r for r in tables.get("items", [])}
    for kind in ("items", "batches"):
        if kind not in tables:
            warnings.append(f"No {NAMES[kind]} file: built from the other files.")

    sales, customers, contacts = [], {}, {}
    for r in tables["sales"]:
        code = _text(r.get("CustomerCode"))
        customers.setdefault(code, {"id": code, "name": _text(r.get("CustomerName")), "contact_name": "",
                                    "email": _text(r.get("CustomerEmail")), "phone": "", "city": "",
                                    "sales_person": "", "sales_person_email": "", "sectors": []})
        sp = _text(r.get("SalesPersonName"))
        if sp and not sp.startswith("-No "):  # SAP shows "-No Sales Employee / Buyer-"
            customers[code]["sales_person"] = sp
            customers[code]["sales_person_email"] = _text(r.get("SalesPersonEmail"))
        if _text(r.get("ContactName")):
            contacts.setdefault(code, Counter())[_text(r.get("ContactName"))] += 1
        item = _text(r.get("ItemCode"))
        items.setdefault(item, {"ItemCode": item, "ItemName": _text(r.get("ItemName")), "ItemGroup": _text(r.get("ItemGroup"))})
        sales.append({"invoice_number": _text(r.get("InvoiceNo")), "order_number": _text(r.get("OrderNo")),
                      "customer_po": _text(r.get("CustomerPO")), "date": _text(r.get("InvoiceDate"))[:10],
                      "customer_id": code, "product_code": item, "batch_number": _text(r.get("BatchNo")),
                      "quantity_kg": _num(r.get("Quantity")), "contact_name": _text(r.get("ContactName"))})
    for code, names in contacts.items():
        customers[code]["contact_name"] = names.most_common(1)[0][0]
    if "SalesPersonName" not in (tables["sales"][0] if tables["sales"] else {}):
        warnings.append("No sales person in the sales file: customer emails will have no sales person in copy.")

    purchases, suppliers = [], {}
    for r in tables["purchases"]:
        code = _text(r.get("SupplierCode"))
        suppliers.setdefault(code, {"id": code, "name": _text(r.get("SupplierName")), "country": "",
                                    "email": _text(r.get("SupplierEmail"))})
        item = _text(r.get("ItemCode"))
        items.setdefault(item, {"ItemCode": item, "ItemName": item, "ItemGroup": ""})
        purchases.append({"po_number": _text(r.get("PONo")), "date": _text(r.get("PODate"))[:10],
                          "supplier_id": code, "product_code": item, "batch_number": _text(r.get("BatchNo")),
                          "quantity_kg": _num(r.get("Quantity"))})

    # Default supplier of an item: the item card, else the supplier it was bought from most.
    bought = Counter((p["product_code"], p["supplier_id"]) for p in purchases)
    products = []
    for code, r in sorted(items.items()):
        sup = _text(r.get("SupplierCode")) or next((s for (i, s), _ in bought.most_common() if i == code), "")
        products.append({"code": code, "name": _text(r.get("ItemName")) or code, "sector": _text(r.get("ItemGroup")),
                         "supplier_id": sup, "unit": "kg"})

    # Customer sectors = ticked BP Properties (query 05). A customer can have several.
    sector_names: set[str] = set()
    for r in tables.get("sectors", []):
        code, sector = _text(r.get("CustomerCode")), _sector(r.get("Sector"))
        if code in customers and sector and sector not in customers[code]["sectors"]:
            customers[code]["sectors"].append(sector)
        if sector:
            sector_names.add(sector)
    if "sectors" not in tables:
        warnings.append("No customer sectors file: the sector is taken from the item group.")

    batches = {}
    for r in tables.get("batches", []):
        key = (_text(r.get("ItemCode")), _text(r.get("BatchNo")))
        batches.setdefault(key, {"product_code": key[0], "batch_number": key[1],
                                 "supplier_batch": _text(r.get("SupplierBatchNo")),
                                 "supplier_id": _text(r.get("SupplierCode")), "received": _text(r.get("ReceivedDate"))[:10],
                                 "mfg_date": _text(r.get("MfgDate"))[:10], "expiry_date": _text(r.get("ExpiryDate"))[:10]})

    data = {
        "generated_at": datetime.now().isoformat(timespec="seconds"),
        "source": "SAP export (uploaded)",
        "customers": sorted(customers.values(), key=lambda c: c["name"]),
        "products": products, "suppliers": sorted(suppliers.values(), key=lambda s: s["name"]),
        "sectors": sorted(sector_names), "team": team, "sales": sales, "purchases": purchases, "batches": list(batches.values()),
    }
    return data, warnings


def import_files(files: list[tuple[str, bytes]], team: list[dict]) -> tuple[dict, dict, list[str]]:
    tables: dict[str, list[dict]] = {}
    for name, content in files:
        rows = read_table(name, content)
        kind = detect(rows)
        if not kind:
            cols = ", ".join(c for c in (rows[0] if rows else {}) if c and c != "#") or "none"
            raise ImportError_(f"{name}: columns do not match any of the 5 QualityHub queries. "
                               f"Columns found: {cols}.")
        tables[kind] = rows
    data, warnings = build(tables, team)
    counts = {NAMES[k]: len(v) for k, v in tables.items()}
    return data, counts, warnings
