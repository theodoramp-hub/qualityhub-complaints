"""Create FAKE master data and demo complaints with Faker.

Run once from the backend folder:
    python -m app.seed

It writes:
- data/master_data.json   fake "sales/purchases export" (customers, products, ...)
- data/complaints.json    a few demo complaints (overwritten each run)
- data/sample_emails.json fake customer emails to try the AI feature
No real company data is used anywhere.
"""

import random
from datetime import date, datetime, timedelta

from faker import Faker

from .config import COMPLAINTS_FILE, MASTER_DATA_FILE, SAMPLE_EMAILS_FILE
from .storage import JsonStore

fake = Faker("en_GB")
Faker.seed(2026)  # same "random" data every run
random.seed(2026)

# Generic excipient/chemical names (public, generic names, not a real catalogue).
PRODUCT_NAMES = [
    "Microcrystalline Cellulose PH102",
    "Magnesium Stearate",
    "Lactose Monohydrate",
    "Corn Starch",
    "Croscarmellose Sodium",
    "Povidone K30",
    "Talc Powder",
    "Colloidal Silicon Dioxide",
    "Citric Acid Anhydrous",
    "Sodium Bicarbonate",
    "Glycerin 99.5%",
    "Titanium Dioxide",
]

TEAM_ROLES = [
    "QA Admin",
    "QA Manager",
    "Director",
    "Warehouse Supervisor",
    "Logistics Coordinator",
    "Sales Representative",
]


def make_master_data() -> dict:
    suppliers = [
        {
            "id": f"SUP-{i:03d}",
            "name": fake.company(),
            "country": fake.country(),
            "email": f"quality@supplier{i}.example.com",
        }
        for i in range(1, 7)
    ]
    products = [
        {
            "code": f"PRD-{1000 + i}",
            "name": name,
            "supplier_id": random.choice(suppliers)["id"],
            "unit": "kg",
        }
        for i, name in enumerate(PRODUCT_NAMES, start=1)
    ]
    customers = []
    for i in range(1, 16):
        contact = fake.name()
        customers.append(
            {
                "id": f"CUS-{i:03d}",
                "name": fake.company(),
                "contact_name": contact,
                "email": f"{contact.split()[0].lower()}@customer{i}.example.com",
                "phone": fake.phone_number(),
                "city": fake.city(),
            }
        )
    team = [
        {
            "name": fake.name(),
            "role": role,
            "email": f"{role.split()[0].lower()}.{i}@qualityhub.example.com",
        }
        for i, role in enumerate(TEAM_ROLES, start=1)
    ]

    # Purchases: we buy batches from suppliers.
    purchases = []
    for n in range(1, 41):
        product = random.choice(products)
        purchases.append(
            {
                "po_number": f"PO-{5000 + n}",
                "date": str(date.today() - timedelta(days=random.randint(60, 200))),
                "supplier_id": product["supplier_id"],
                "product_code": product["code"],
                "batch_number": f"B{random.randint(100000, 999999)}",
                "quantity_kg": random.choice([500, 1000, 2000, 5000]),
            }
        )

    # Sales: we sell those batches to customers.
    sales = []
    for n in range(1, 81):
        purchase = random.choice(purchases)
        sales.append(
            {
                "invoice_number": f"INV-{20000 + n}",
                "date": str(date.today() - timedelta(days=random.randint(1, 59))),
                "customer_id": random.choice(customers)["id"],
                "product_code": purchase["product_code"],
                "batch_number": purchase["batch_number"],
                "quantity_kg": random.choice([25, 50, 100, 200, 500]),
            }
        )

    return {
        "suppliers": suppliers,
        "products": products,
        "customers": customers,
        "team": team,
        "purchases": purchases,
        "sales": sales,
    }


DEMO_PROBLEMS = [
    ("Quality", "Deviation", "Material is lumpy and does not flow in the hopper."),
    ("Packaging", "Incident", "Two bags arrived torn; powder spilled on the pallet."),
    ("Documentation", "Incident", "Certificate of Analysis is missing for this batch."),
    ("Delivery", "Incident", "Delivery arrived 3 days late and blocked our production."),
    ("Quality", "Critical deviation", "Moisture result is out of specification (6.8%, limit 5.0%)."),
    ("Quality", "Deviation", "Colour is darker than the previous batch."),
    ("Packaging", "Incident", "Labels show the wrong expiry date."),
    ("Delivery", "Incident", "Wrong quantity delivered: 18 bags instead of 20."),
]

ACTION_TEXTS = [
    "Ask supplier for investigation report",
    "Quarantine remaining stock of the batch",
    "Send replacement goods to the customer",
    "Check retained sample in the laboratory",
    "Train warehouse staff on pallet wrapping",
    "Update incoming inspection checklist",
]


def make_demo_complaints(master: dict) -> list[dict]:
    today = date.today()
    complaints = []
    for n, (category, severity, problem) in enumerate(DEMO_PROBLEMS, start=1):
        sale = random.choice(master["sales"])
        customer = next(c for c in master["customers"] if c["id"] == sale["customer_id"])
        product = next(p for p in master["products"] if p["code"] == sale["product_code"])
        supplier = next(s for s in master["suppliers"] if s["id"] == product["supplier_id"])
        received = today - timedelta(days=random.randint(3, 40))
        status = ["Open", "In progress", "Closed"][n % 3]

        actions = []
        for a in range(1, random.randint(2, 3) + 1):
            person = random.choice(master["team"][3:] + master["team"][:2])
            due = received + timedelta(days=random.randint(5, 45))
            done = status == "Closed" or random.random() < 0.3
            actions.append(
                {
                    "id": a,
                    "description": random.choice(ACTION_TEXTS),
                    "responsible": person["name"],
                    "responsible_email": person["email"],
                    "due_date": str(due),
                    "status": "Done" if done else "Open",
                    "completed_on": str(min(due, today)) if done else None,
                }
            )

        complaints.append(
            {
                "id": f"CMP-{today.year}-{n:03d}",
                "created_at": datetime.combine(received, datetime.min.time()).isoformat(),
                "received_date": str(received),
                "customer_id": customer["id"],
                "customer_name": customer["name"],
                "contact_name": customer["contact_name"],
                "contact_email": customer["email"],
                "invoice_number": sale["invoice_number"],
                "product_code": product["code"],
                "product_name": product["name"],
                "batch_number": sale["batch_number"],
                "supplier_id": supplier["id"],
                "supplier_name": supplier["name"],
                "quantity_affected": f"{sale['quantity_kg']} kg",
                "category": category,
                "severity": severity,
                "description": problem,
                "root_cause": "Supplier process issue" if status == "Closed" else "",
                "source": "Manual",
                "status": status,
                "closure_notes": "Replacement sent; supplier CAPA accepted." if status == "Closed" else "",
                "closed_on": str(today - timedelta(days=1)) if status == "Closed" else None,
                "actions": actions,
            }
        )
    return complaints


def make_sample_emails(master: dict) -> list[dict]:
    """Fake customer emails, built from the fake sales, to demo the AI reading."""
    emails = []
    templates = [
        "Dear Quality team,\n\nWe received {product} (batch {batch}, invoice {invoice}) on {date}. "
        "When we opened the bags we found the powder is caked and full of lumps. "
        "About {qty} kg is affected and we cannot use it in production.\n"
        "Please investigate and advise urgently.\n\nKind regards,\n{contact}\n{company}",
        "Hello,\n\nThe Certificate of Analysis for batch {batch} of {product} was not included "
        "with our delivery (invoice {invoice}). Our QC cannot release the material without it.\n"
        "Could you send it today?\n\nThanks,\n{contact}\n{company}",
        "Hi,\n\nTwo of the drums of {product} we got under invoice {invoice} were leaking. "
        "Batch number on the label: {batch}. Roughly {qty} kg lost.\n"
        "Photos available on request.\n\nBest,\n{contact}\n{company}",
    ]
    for template in templates:
        sale = random.choice(master["sales"])
        customer = next(c for c in master["customers"] if c["id"] == sale["customer_id"])
        product = next(p for p in master["products"] if p["code"] == sale["product_code"])
        body = template.format(
            product=product["name"],
            batch=sale["batch_number"],
            invoice=sale["invoice_number"],
            date=sale["date"],
            qty=sale["quantity_kg"],
            contact=customer["contact_name"],
            company=customer["name"],
        )
        emails.append({"from": customer["email"], "subject": "Complaint", "body": body})
    return emails


def main() -> None:
    master = make_master_data()
    JsonStore(MASTER_DATA_FILE, {}).save(master)
    JsonStore(COMPLAINTS_FILE, []).save(make_demo_complaints(master))
    JsonStore(SAMPLE_EMAILS_FILE, []).save(make_sample_emails(master))
    print(
        f"Created {len(master['customers'])} customers, {len(master['products'])} products, "
        f"{len(master['suppliers'])} suppliers, {len(master['sales'])} sales lines, "
        f"{len(DEMO_PROBLEMS)} demo complaints and 3 sample emails."
    )


if __name__ == "__main__":
    main()
