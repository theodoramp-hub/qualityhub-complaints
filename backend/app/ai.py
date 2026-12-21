"""AI email reading: turn a pasted customer email into complaint fields.

Steps:
1. Send the email text to OpenAI and ask for a JSON answer with fixed keys.
2. Find the customer, then find WHICH DELIVERY (sales line) the complaint is
   about, using every clue: invoice, customer order (PO), batch, product,
   "last delivery". Our own data wins over the AI's guess.
3. Return pre-filled fields, the possible deliveries, and warnings.
   A person always checks them before saving (the AI never saves anything).
"""

import json
from datetime import date
from difflib import get_close_matches
from typing import Optional

from openai import OpenAI, OpenAIError

from .lists import CATEGORIES, CAUSES, DEPARTMENTS, SEVERITIES, SEVERITY_GUIDE
from .storage import MasterData
MAX_CANDIDATES = 5

SYSTEM_PROMPT_TEMPLATE = """You read emails and typed reports about quality events for a chemical distributor:
customer complaints, internal non-conformities (e.g. a problem found at goods receipt) and
health & safety events. Return ONLY a JSON object with these keys (use "" or false when the email does not say):
- customer_name: the customer's COMPANY name (from the signature, letterhead or email domain),
  never a person's name
- contact_name: the person who wrote the email
- contact_email: the sender's email address
- invoice_number: our invoice number, if given
- customer_po: the CUSTOMER's own order / purchase order number, if given. Never put here a
  purchase order that we (the distributor) placed with a supplier.
- supplier_name: the supplier / manufacturer company, if named
- our_po: OUR purchase order number to the supplier (e.g. "PO-5043"), if given
- supplier_reference: the SUPPLIER's own order number, order confirmation or reference
  (if several, join them with " / ")
- occurred_on: the date the problem happened or was found, as YYYY-MM-DD, if given
- human_error: "yes" or "no" if the text says whether a person's mistake caused it, else ""
- cause: only if the text states the cause, exactly one of {causes}; else ""
- product_name: the product, as written in the email
- batch_number: batch or lot number, if given
- quantity_affected: amount with unit, e.g. "50 kg"
- refers_to_last_delivery: true if the customer means their latest/last delivery
- product_related: false if the complaint is about service only
  (e.g. driver behaviour, late delivery, invoicing) and not about a product
- category: one of {categories}
- description: the problem in 1-3 short, neutral sentences
- severity: your suggested severity class, exactly one of:
{severities}
- severity_reason: one short sentence saying why
Never invent values that are not in the email."""

SEVERITY_PROMPT_TEMPLATE = """You classify quality records at a distributor of chemical raw materials and
pharmaceutical excipients (it does not manufacture). You receive one record as JSON.
Return ONLY a JSON object with:
- severity: exactly one of:
{severities}
- severity_reason: one short sentence saying why
Base it only on the facts given. A person from QA confirms or changes your choice."""


def severity_lines() -> str:
    return "\n".join(f"  {s}: {SEVERITY_GUIDE.get(s, '')}" for s in SEVERITIES)


SUGGEST_PROMPT_TEMPLATE = """You are a quality assurance expert (ISO 9001) at a distributor of
chemical raw materials and pharmaceutical excipients. The distributor does not manufacture:
it buys, stores, repacks only if needed, and delivers.
You receive one complaint as JSON. Return ONLY a JSON object with:
- possible_causes: list of 2-4 short possible root causes, most likely first
- most_likely_cause: exactly one of {causes}
- corrective_actions: list of 2-4 objects with
  description (short, starts with a verb),
  department (exactly one of {departments}),
  days_to_complete (number)
The record can be a customer complaint, an internal non-conformity or a health & safety event.
Include containment first (e.g. quarantine stock of the batch) when product quality is affected,
a supplier action when the cause may be at the supplier, and for health & safety events
an immediate safety measure plus a check of the risk assessment.
Be practical and specific; do not invent facts that are not in the complaint."""


def system_prompt_now() -> str:
    """Built each time, so lists edited by the administrator reach the AI at once."""
    return (SYSTEM_PROMPT_TEMPLATE.replace("{categories}", ", ".join(CATEGORIES))
            .replace("{causes}", ", ".join(CAUSES))
            .replace("{severities}", severity_lines()))


def suggest_prompt() -> str:
    return SUGGEST_PROMPT_TEMPLATE.replace("{causes}", str(CAUSES)).replace("{departments}", str(DEPARTMENTS))


class AIError(Exception):
    """The AI is not set up or did not answer properly."""


class EmailExtractor:
    def __init__(self, master: MasterData, api_key: str, model: str):
        self.master = master
        self.api_key = api_key
        self.model = model

    def extract(self, email_text: str) -> dict:
        ai_fields = self._ask_ai(email_text)
        return self.match_to_master(ai_fields)

    # ---------- suggestions for an existing complaint ----------
    def suggest(self, complaint: dict) -> dict:
        """Ask the AI for possible causes and corrective actions.

        Only suggestions: the person accepts, edits or ignores each one.
        """
        facts = {k: complaint.get(k) for k in (
            "report_type", "category", "sector", "severity", "product_name", "batch_number",
            "supplier_name", "quantity_affected", "description",
        )}
        answer = self._ask_ai(json.dumps(facts, default=str), suggest_prompt())
        cause = answer.get("most_likely_cause")
        if cause not in CAUSES:
            cause = "Not yet determined"
        actions = []
        for a in answer.get("corrective_actions", [])[:5]:
            department = a.get("department") if a.get("department") in DEPARTMENTS else "Quality, Safety & Health"
            people = [t for t in self.master.team if t.get("department") == department and t.get("active", True)]
            # Prefer the head of the department; for Sales, the manager of the product's sector.
            sector = complaint.get("sector", "")
            person = (
                next((t for t in people if sector and sector in t.get("sectors", [])), None)
                or next((t for t in people if t.get("role") in ("Department head", "QA Manager", "QA Admin", "Director")), None)
                or (people[0] if people else None)
            )
            actions.append({
                "description": str(a.get("description", "")).strip(),
                "department": department,
                "suggested_responsible": person["name"] if person else "",
                "days_to_complete": int(a.get("days_to_complete") or 14),
            })
        return {
            "possible_causes": [str(c) for c in answer.get("possible_causes", [])][:5],
            "most_likely_cause": cause,
            "corrective_actions": [a for a in actions if a["description"]],
        }

    def suggest_severity(self, complaint: dict) -> dict:
        """AI suggests a severity class with a reason (QA confirms it on the record)."""
        facts = {k: complaint.get(k) for k in (
            "report_type", "category", "sector", "product_name", "batch_number", "quantity_affected",
            "cause", "potential_recall", "description",
        )}
        prompt = SEVERITY_PROMPT_TEMPLATE.replace("{severities}", severity_lines())
        return self._severity(self._ask_ai(json.dumps(facts, default=str), prompt))

    @staticmethod
    def _severity(ai: dict) -> dict:
        severity = str(ai.get("severity") or "").strip()
        if severity not in SEVERITIES:
            return {"severity": "", "reason": ""}
        return {"severity": severity, "reason": str(ai.get("severity_reason") or "").strip()}

    # ---------- 1. ask OpenAI ----------
    def _ask_ai(self, email_text: str, system_prompt: str = "") -> dict:
        if not self.api_key or self.api_key == "your-key-here":
            raise AIError("AI is not set up: put your OPENAI_API_KEY in backend/.env and restart.")
        client = OpenAI(api_key=self.api_key)
        try:
            response = client.chat.completions.create(
                model=self.model,
                temperature=0,
                response_format={"type": "json_object"},
                messages=[
                    {"role": "system", "content": system_prompt or system_prompt_now()},
                    {"role": "user", "content": email_text},
                ],
            )
            return json.loads(response.choices[0].message.content or "{}")
        except (OpenAIError, json.JSONDecodeError) as e:
            raise AIError(f"The AI could not read this email: {e}") from e

    # ---------- 2. match to our data ----------
    def match_to_master(self, ai: dict) -> dict:
        def get(key: str) -> str:
            return str(ai.get(key) or "").strip()

        warnings: list[str] = []
        invoice, po, batch = get("invoice_number"), get("customer_po"), get("batch_number")
        email_batch = batch  # keep what the email said, before we fill it from our data
        product_related = ai.get("product_related", True) is not False

        # a) Customer: from invoice/PO/batch, else email address, else similar name.
        customer, note = self._find_customer(get("contact_email"), get("customer_name"))
        if note:
            warnings.append(note)
        exact = self._sale_by(invoice_number=invoice) or self._sale_by(customer_po=po)
        if exact:
            customer = self.master.customer(exact["customer_id"])
        if not customer and batch:
            batch_sales = [s for s in self.master.sales if s["batch_number"] == batch]
            if len({s["customer_id"] for s in batch_sales}) == 1:
                customer = self.master.customer(batch_sales[0]["customer_id"])
        if not customer and (get("customer_name") or invoice or po):
            warnings.append("Customer not recognised. Please choose it from the list.")
        elif not customer:
            warnings.append("No customer in the text: saved as an internal record unless you choose one.")

        # b) Product named in the email (if any).
        product = self._closest(self.master.products, "name", get("product_name"))
        if get("product_name") and not product:
            product = self._similar_product(get("product_name"), customer)
            if product:
                warnings.append(f"Product guessed from a similar name: '{get('product_name')}' -> "
                                f"{product['name']}. Please check.")
        if get("product_name") and not product:
            warnings.append(f"Product '{get('product_name')}' not recognised. Please choose it.")

        # c) Which delivery? Narrow the customer's sales step by step.
        candidates: list[dict] = []
        chosen: Optional[dict] = exact
        if invoice and not exact:
            warnings.append(f"Invoice {invoice} was not found in the sales export.")
        if po and not exact:
            warnings.append(f"Customer order {po} was not found in the sales export.")

        if not chosen and customer and product_related:
            candidates = self.master.sales_for_customer(customer["id"])
            candidates = self._narrow(candidates, "batch_number", batch)
            if product:
                candidates = self._narrow(candidates, "product_code", product["code"])
            candidates.sort(key=lambda s: s["date"], reverse=True)
            if len(candidates) == 1 or (candidates and ai.get("refers_to_last_delivery")):
                chosen = candidates[0]
            elif candidates and not batch and product:
                chosen = candidates[0]  # no batch in the email: suggest the latest delivery of this product
                warnings.append(f"No batch in the email: the latest delivery is suggested (batch "
                                f"{chosen['batch_number']}, {chosen['date']}). Please check.")
            elif candidates:
                warnings.append(
                    f"{len(candidates)} possible deliveries found. Please choose the right one."
                )
            if batch and not any(s["batch_number"] == batch for s in candidates):
                warnings.append(f"Batch {batch} was not sold to this customer. Please check.")

        if chosen:
            product = self.master.product(chosen["product_code"])
            already_warned = any("was not sold" in w for w in warnings)
            if batch and batch != chosen["batch_number"] and not already_warned:
                warnings.append(
                    f"Batch {batch} in the email is not the batch delivered "
                    f"({chosen['batch_number']}). Please check."
                )
            batch = chosen["batch_number"]
        if not product_related:
            warnings.append("Not about a product (service complaint): no delivery linked.")

        # d) Supplier side: which receipt (batch / our PO) and which supplier?
        our_po = get("our_po")
        purchase = self.master.purchase_for_batch(batch) if batch else None
        if not purchase and our_po:
            purchase = self.master.purchase_by_po(our_po, product["code"] if product else "")
        if purchase:
            if not product:
                product = self.master.product(purchase["product_code"])
            if not batch and product and purchase["product_code"] == product["code"]:
                batch = purchase["batch_number"]
            if our_po and our_po.lower() != purchase["po_number"].lower():
                warnings.append(f"Purchase order {our_po} in the text is not the one in our receipts for batch "
                                f"{purchase['batch_number']} ({purchase['po_number']}). Please check.")
        elif (batch or our_po) and not customer:
            warnings.append("Batch / purchase order not found in the supplier receipts. Please check.")
        # Supplier from OUR data (batch receipt, else the product's supplier), not from what the text says.
        supplier = self.master.supplier(purchase["supplier_id"]) if purchase else None
        source = "batch"
        if not supplier and product:
            supplier, source = self.master.supplier(product.get("supplier_id", "")), "product"
        named = self._closest(self.master.suppliers, "name", get("supplier_name"))
        if named and supplier and named["id"] != supplier["id"]:
            warnings.append(f"The text says supplier '{get('supplier_name')}', but our data for this {source} says "
                            f"{supplier['name']}. Our data is used. Please check.")
        elif named and not supplier:
            warnings.append(f"Supplier {named['name']} taken from the text only (no product or batch to check it). "
                            "Please check.")
        supplier = supplier or named
        if get("supplier_name") and not supplier:
            warnings.append(f"Supplier '{get('supplier_name')}' not recognised. Please choose it.")
        occurred = get("occurred_on")
        try:
            occurred = date.fromisoformat(occurred).isoformat() if occurred else ""
        except ValueError:
            occurred = ""
        human_error = get("human_error").lower()
        cause = get("cause") if get("cause") in CAUSES else ""

        category = get("category") if get("category") in CATEGORIES else "Other"
        sev = self._severity(ai)
        if sev["severity"]:
            warnings.append(f"AI suggests severity: {sev['severity']} ({sev['reason']}). QA confirms it on the record.")
        else:
            warnings.append("The AI could not suggest a severity: QA must classify the record.")

        return {
            "fields": {
                "customer_id": customer["id"] if customer else "",
                "contact_name": get("contact_name") or (customer or {}).get("contact_name", ""),
                "contact_email": get("contact_email") or (customer or {}).get("email", ""),
                "invoice_number": chosen["invoice_number"] if chosen else invoice,
                "customer_po": chosen["customer_po"] if chosen else po,
                "product_code": product["code"] if product else "",
                "batch_number": batch,
                "supplier_id": supplier["id"] if supplier else "",
                "supplier_po": our_po or (purchase["po_number"] if purchase else ""),
                "supplier_reference": get("supplier_reference"),
                "occurred_on": occurred,
                **({"human_error": human_error} if human_error in ("yes", "no") else {}),
                **({"cause": cause} if cause else {}),
                "quantity_affected": get("quantity_affected"),
                "category": category,
                "description": get("description"),
                **({"severity": sev["severity"]} if sev["severity"] else {}),
                "severity_ai": sev["severity"],
                "severity_ai_reason": sev["reason"],
                "source": "AI",
            },
            "matched_by": self._matched_by(chosen, invoice, po, email_batch, ai),
            "candidates": [self._describe(s) for s in candidates[:MAX_CANDIDATES]] if not chosen else [],
            "ai_raw": ai,
            "warnings": warnings,
        }

    # ---------- helpers ----------
    def _find_customer(self, email: str, name: str) -> tuple[Optional[dict], str]:
        """The company named in the email (signature) wins over a customer account that only
        shares the sender's address (e.g. a person who also buys privately). Returns (customer, note)."""
        email = email.lower()
        by_email = next((c for c in self.master.customers if email and c["email"].lower() == email), None)
        named = self._closest(self.master.customers, "name", name)
        if named:
            note = ""
            if by_email and by_email["id"] != named["id"]:
                note = (f"The sender's address is also on customer {by_email['name']}; "
                        f"the company in the email is {named['name']}. Please check.")
            return named, note
        if by_email:
            return by_email, ""
        # Same company domain (e.g. someone else from the same customer wrote).
        domain = email.split("@")[-1] if "@" in email else ""
        by_domain = next(
            (c for c in self.master.customers if domain and c["email"].lower().endswith("@" + domain)),
            None,
        )
        return by_domain, ""

    def _sale_by(self, **criteria: str) -> Optional[dict]:
        key, value = next(iter(criteria.items()))
        if not value:
            return None
        return next((s for s in self.master.sales if s.get(key, "").lower() == value.lower()), None)

    @staticmethod
    def _narrow(sales: list[dict], key: str, value: str) -> list[dict]:
        """Keep only matching sales, but never narrow down to nothing."""
        if not value:
            return sales
        narrowed = [s for s in sales if s[key] == value]
        return narrowed or sales

    def _describe(self, sale: dict) -> dict:
        product = self.master.product(sale["product_code"]) or {}
        return {**sale, "product_name": product.get("name", "")}

    @staticmethod
    def _matched_by(chosen: Optional[dict], invoice: str, po: str, batch: str, ai: dict) -> str:
        if not chosen:
            return ""
        if invoice and chosen["invoice_number"] == invoice:
            return "invoice number"
        if po and chosen["customer_po"].lower() == po.lower():
            return "customer order number"
        if batch and chosen["batch_number"] == batch:
            return "batch number"
        if ai.get("refers_to_last_delivery"):
            return "latest delivery of this product"
        return "only matching delivery"

    def _similar_product(self, text: str, customer: Optional[dict]) -> Optional[dict]:
        """Name not exact (e.g. "PEG 400 (BASF)" for "LUTROL 400 - KOLLISOLV PEG 400"): count the
        email's words found in the product name + its supplier, preferring products this customer bought."""
        def words(t: str) -> set[str]:
            return {w for w in "".join(ch if ch.isalnum() else " " for ch in t.lower()).split() if len(w) > 1}

        wanted = words(text)
        if not wanted:
            return None
        bought = {s["product_code"] for s in self.master.sales if customer and s["customer_id"] == customer["id"]}
        suppliers = {s["id"]: s["name"] for s in self.master.suppliers}
        best, best_score = None, 0.0
        for p in self.master.products:
            have = words(f"{p['name']} {suppliers.get(p.get('supplier_id', ''), '')}")
            score = len(wanted & have) / len(wanted) + (0.25 if p["code"] in bought else 0)
            if score > best_score:
                best, best_score = p, score
        return best if best_score >= 0.6 else None

    @staticmethod
    def _closest(items: list[dict], key: str, value: str) -> Optional[dict]:
        if not value:
            return None
        names = [i[key] for i in items]
        match = get_close_matches(value, names, n=1, cutoff=0.6)
        if not match:  # e.g. "the stearate" -> "Magnesium Stearate"
            match = [n for n in names if value.lower() in n.lower()][:1]
        return next((i for i in items if i[key] == match[0]), None) if match else None
