"""Drop-down lists used by the complaint form (based on the corrective-action form).

Values follow the structure of the corrective-action register (English names).
They live in one place so the backend and the web page always agree.
"""

# The three kinds of record kept in the corrective-action register.
REPORT_TYPES = ["Customer complaint", "Non-conformity", "Health & safety"]

# Market sector of the product (filled from the product master data).
SECTORS = [
    "General",
    "Pharmaceuticals",
    "Food",
    "Cosmetics & detergents",
    "Paints & construction",
    "Plastics",
    "Water treatment",
    "Fragrance",
    "Fertilizers",
]

# Number prefix per record type (spec FR-02 style: CC-2026-0001).
PREFIXES = {"Customer complaint": "CC", "Non-conformity": "NC", "Health & safety": "HS"}

# What kind of problem it is (spec FR-02 categories + Safety for H&S events).
CATEGORIES = [
    "Quality defect",
    "Packaging",
    "Labelling",
    "Delivery",
    "Documentation",
    "Suspected falsified product",
    "Safety",
    "Other",
]

ACTION_TYPES = ["Correction", "Corrective action", "Preventive action"]

# Who signs each approval gate, in this order (spec FR-05).
APPROVAL_CHAIN = ["QA Admin", "QA Manager", "Director"]

SEVERITIES = ["Incident", "Deviation", "Critical deviation"]

# Where the problem came from.
CAUSES = [
    "Not yet determined",
    "Supplies (supplier)",
    "Facilities",
    "Order preparation",
    "Storage",
    "Other",
]

DEPARTMENTS = [
    "Quality, Safety & Health", "Management", "Purchasing & Logistics", "Customer Service",
    "Sales", "Warehouse", "Drivers", "Accounts",
]
# App roles: what a person may do. The job title is separate (team member "title").
ROLES = ["QA Admin", "QA Manager", "Director", "Department head", "Staff"]


def all_lists() -> dict:
    return {
        "report_types": REPORT_TYPES,
        "sectors": SECTORS,
        "categories": CATEGORIES,
        "severities": SEVERITIES,
        "causes": CAUSES,
        "departments": DEPARTMENTS,
        "action_types": ACTION_TYPES,
        "approval_chain": APPROVAL_CHAIN,
        "roles": ROLES,
    }
