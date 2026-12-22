"""Reading and saving data in JSON files.

Two classes:
- JsonStore: reads/writes one JSON file safely.
- MasterData: the fake sales/purchases export (customers, products, ...).
"""

import json
import os
from pathlib import Path
from typing import Any, Optional


class JsonStore:
    """One JSON file on disk that holds a list or a dict."""

    def __init__(self, path: Path, default: Any):
        self.path = path
        self.default = default

    def load(self) -> Any:
        if not self.path.exists():
            return self.default
        with self.path.open(encoding="utf-8") as f:
            return json.load(f)

    def save(self, data: Any) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        # Write to a temporary file first, then swap it in.
        # If the app crashes halfway, the old file is still intact.
        tmp = self.path.with_suffix(".tmp")
        with tmp.open("w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False, default=str)
        os.replace(tmp, self.path)


class MasterData:
    """Customers, products, suppliers, team, sales and purchases (all fake)."""

    def __init__(self, store: JsonStore):
        self.use(store)

    def use(self, store: JsonStore) -> None:
        """(Re)load from a file: the fake demo data, or a local SAP import."""
        self.store = store
        data = store.load()
        self.source: str = data.get("source", "Fake demo data")
        self.batches: list[dict] = data.get("batches", [])
        self.sectors: list[str] = data.get("sectors", [])  # from SAP BP Properties, if imported
        self.loaded_at: str = data.get("generated_at", "")
        self.customers: list[dict] = data.get("customers", [])
        self.products: list[dict] = data.get("products", [])
        self.suppliers: list[dict] = data.get("suppliers", [])
        self.team: list[dict] = data.get("team", [])
        self.sales: list[dict] = data.get("sales", [])
        self.purchases: list[dict] = data.get("purchases", [])

    def save_team(self) -> None:
        """Write the team (Users page changes) back to the master data file."""
        data = self.store.load()
        data["team"] = self.team
        self.store.save(data)

    def active_team(self) -> list[dict]:
        return [t for t in self.team if t.get("active", True)]

    @staticmethod
    def _find(items: list[dict], key: str, value: str) -> Optional[dict]:
        return next((i for i in items if i.get(key) == value), None)

    def customer(self, customer_id: str) -> Optional[dict]:
        return self._find(self.customers, "id", customer_id)

    def product(self, code: str) -> Optional[dict]:
        return self._find(self.products, "code", code)

    def supplier(self, supplier_id: str) -> Optional[dict]:
        return self._find(self.suppliers, "id", supplier_id)

    def team_member(self, name: str) -> Optional[dict]:
        """An ACTIVE team member by name (inactive people cannot act or sign)."""
        return self._find(self.active_team(), "name", name)

    def all_by_role(self, role: str) -> list[dict]:
        return [t for t in self.active_team() if t.get("role") == role]

    def team_by_role(self, role: str) -> Optional[dict]:
        return self._find(self.active_team(), "role", role)

    def purchase_for_batch(self, batch: str) -> Optional[dict]:
        """A batch number tells us which purchase (supplier PO) it came from."""
        return self._find(self.purchases, "batch_number", batch)

    def purchase_by_po(self, po: str, product_code: str = "") -> Optional[dict]:
        """Our purchase order to a supplier (same product first, if one is given)."""
        lines = [p for p in self.purchases if p["po_number"].lower() == po.strip().lower()]
        same = [p for p in lines if p["product_code"] == product_code]
        return (same or lines or [None])[0]

    def purchases_list(self, product_code: str = "") -> list[dict]:
        """Supplier receipts (newest first) with the supplier name, for the batch drop-down."""
        rows = [p for p in self.purchases if not product_code or p["product_code"] == product_code]
        names = {s["id"]: s["name"] for s in self.suppliers}
        return sorted(({**p, "supplier_name": names.get(p["supplier_id"], "")} for p in rows),
                      key=lambda p: p["date"], reverse=True)

    def supplier_for_batch(self, batch: str) -> Optional[dict]:
        purchase = self.purchase_for_batch(batch)
        return self.supplier(purchase["supplier_id"]) if purchase else None

    def find_sale(self, customer_id: str, invoice: str, batch: str) -> Optional[dict]:
        """The sales line of a complaint: by invoice, else by customer + batch (latest)."""
        if invoice:
            sale = self._find(self.sales, "invoice_number", invoice)
            if sale:
                return sale
        if batch:
            matches = [s for s in self.sales if s["customer_id"] == customer_id and s["batch_number"] == batch]
            return max(matches, key=lambda s: s["date"]) if matches else None
        return None

    def sales_for_customer(self, customer_id: str) -> list[dict]:
        return [s for s in self.sales if s["customer_id"] == customer_id]
