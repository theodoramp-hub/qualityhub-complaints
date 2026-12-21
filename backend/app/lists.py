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

# How the AI chooses a severity class. Δ03 only says the class depends on the impact on the
# product or the service; these short descriptions are a DRAFT for QA to confirm or reword.
SEVERITY_GUIDE = {
    "Incident": "small impact; product quality, safety and the customer's use are not affected "
                "(e.g. paperwork, labelling or documents error, small delay)",
    "Deviation": "product quality or the service is affected but it can be corrected; "
                 "no risk to health, safety or the environment",
    "Critical deviation": "risk to health, safety or the environment, product out of specification "
                          "that may be used by a pharma or food customer, possible recall, or a legal breach",
}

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
# What a person may see and change (separate from the approval role below).
ACCESS_LEVELS = ["Administrator", "QA", "Approver", "User"]
ACCESS_HELP = {
    "Administrator": "Everything, including Users, Settings and SAP / master data imports",
    "QA": "Records, actions, AI, emails, email templates, controlled documents",
    "Approver": "View everything and sign approvals",
    "User": "View, report a new problem, and record own actions (what was done + date)",
}

# Approval role: where a person signs in the Δ03 chain (job title is separate).
ROLES = ["QA Admin", "QA Manager", "Director", "Department head", "Staff"]



def default_access(role: str) -> str:
    """Starting access level for an approval role (an administrator can change it)."""
    return {"QA Admin": "Administrator", "QA Manager": "QA", "Director": "Approver"}.get(role, "User")


def access_of(person: dict | None) -> str:
    if not person:
        return ""
    return person.get("access") or default_access(person.get("role", ""))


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
        "access_levels": ACCESS_LEVELS,
        "access_help": ACCESS_HELP,
        "roles": ROLES,
    }


# ---------------- lists the administrator can edit (Settings page) ----------------
# Lists that come from SAP (customers, products, batches...) or drive the app's logic
# (record types and their numbering, approval chain, roles, access levels) are not editable here.
EDITABLE = {
    "sectors": ("Market sectors (category in the register)", SECTORS),
    "categories": ("Problem categories", CATEGORIES),
    "causes": ("Causes of the problem", CAUSES),
    "severities": ("Severity classes (Δ03 §5.3)", SEVERITIES),
    "action_types": ("Action types", ACTION_TYPES),
    "departments": ("Departments", DEPARTMENTS),
}
DEFAULTS = {key: list(values) for key, (_, values) in EDITABLE.items()}


def apply_overrides(saved: dict) -> None:
    """Put the administrator's saved lists in place. The lists are changed IN PLACE, so every
    module that imported them (checks, AI prompts) sees the new values at once."""
    for key, (_, values) in EDITABLE.items():
        if isinstance(saved.get(key), list) and saved[key]:
            values[:] = saved[key]
        else:
            values[:] = DEFAULTS[key]
