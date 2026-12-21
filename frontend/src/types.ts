// The shapes of the data the backend sends us (same as backend/app/models.py).

export type Status = "Open" | "In progress" | "Closed";
export const STATUSES: Status[] = ["Open", "In progress", "Closed"];

/** Drop-down values, loaded from the backend (/api/lists). */
export interface Lists {
  report_types: string[];
  sectors: string[];
  categories: string[];
  severities: string[];
  causes: string[];
  departments: string[];
  action_types: string[];
  roles: string[];
  access_levels: string[];
  access_help: Record<string, string>;
  approval_chain: string[];
}

export interface Action {
  id: number;
  type: string;
  description: string;
  responsible: string;
  responsible_email: string;
  due_date: string;
  status: "Open" | "Done" | "Cancelled";
  cancel_reason?: string;
  completed_on: string | null;
  action_taken: string;
  evidence: number[];
  is_overdue: boolean;
}

export interface Complaint {
  id: string;
  created_at: string;
  report_type: string;
  received_date: string;
  occurred_on: string | null;
  customer_id: string;
  customer_name: string;
  contact_name: string;
  contact_email: string;
  invoice_number: string;
  customer_po: string;
  our_order_number: string;
  product_code: string;
  product_name: string;
  batch_number: string;
  sector: string;
  supplier_id: string;
  supplier_name: string;
  supplier_po: string; // Purchase Order No (ours, to the supplier)
  supplier_reference: string; // Supplier PO Reference
  duplicate_of?: string;
  quantity_affected: string;
  category: string;
  severity: string;
  severity_ai?: string;
  severity_ai_reason?: string;
  severity_confirmed_by?: string;
  severity_confirmed_on?: string | null;
  cause: string;
  human_error: boolean | null;
  description: string;
  possible_causes: string;
  root_cause: string;
  effectiveness_check: string;
  customer_informed_on: string | null;
  approved_by: string;
  potential_recall: boolean;
  return_expected: boolean;
  retained_sample: boolean;
  approvals: Approval[];
  email_id: string;
  effectiveness_status: "Not checked" | "Effective" | "Not effective";
  plan_gate: GateState;
  closure_gate: GateState;
  source: "Manual" | "AI";
  status: Status;
  closure_notes: string;
  closed_on: string | null;
  actions: Action[];
  overdue_actions: number;
  history?: HistoryEntry[];
  follow_ups?: FollowUp[];
}

/** What the form sends. Values are text; the backend converts dates and yes/no. */
export type ComplaintInput = Record<string, string | boolean | null>;

export interface Customer {
  id: string; name: string; contact_name: string; email: string; city: string;
  sales_person?: string; sales_person_email?: string;
}
export interface Product { code: string; name: string; supplier_id: string; unit: string; }
export interface Supplier { id: string; name: string; country: string; email: string; }
export interface TeamMember { name: string; title?: string; role: string; access?: string; department: string; email: string; sectors?: string[]; active?: boolean; }

export interface MasterData {
  customers: Customer[];
  products: Product[];
  suppliers: Supplier[];
  team: TeamMember[];
}

export interface Sale {
  invoice_number: string;
  order_number: string;
  customer_po: string;
  date: string;
  customer_id: string;
  product_code: string;
  batch_number: string;
  quantity_kg: number;
}

/** One supplier receipt line: which batch came on which of our purchase orders. */
export interface Purchase {
  po_number: string;
  date: string;
  supplier_id: string;
  supplier_name: string;
  product_code: string;
  batch_number: string;
  quantity_kg: number;
}

export interface Stats {
  total: number;
  open: number;
  in_progress: number;
  closed: number;
  overdue_actions: number;
  by_category: Record<string, number>;
  by_type: Record<string, number>;
  by_cause: Record<string, number>;
  by_year: Record<string, Record<string, number>>;
}

export interface Candidate extends Sale { product_name: string; }

export interface ExtractResult {
  fields: Record<string, string>;
  matched_by: string;
  candidates: Candidate[];
  warnings: string[];
}

export interface SuggestedAction {
  description: string;
  department: string;
  suggested_responsible: string;
  days_to_complete: number;
}

export interface Suggestion {
  possible_causes: string[];
  most_likely_cause: string;
  corrective_actions: SuggestedAction[];
}

export interface SampleEmail { from: string; subject: string; body: string; }

/** One signature on an approval gate. */
export interface Approval {
  gate: "plan" | "closure";
  role: string;
  name: string;
  decision: "Approved" | "Rejected";
  comment: string;
  at: string;
}

/** Where a gate stands: who signed, who signs next, last rejection. */
export interface GateState {
  approved: boolean;
  chain: string[];
  signed: { role: string; name: string; at: string; comment: string }[];
  next_role: string | null;
  last_rejection: { name: string; comment: string; at: string } | null;
}

/** An earlier record with the same batch or product. */
export interface Similar {
  id: string;
  status: Status;
  received_date: string;
  customer_name: string;
  batch_number: string;
  description: string;
  same_batch: boolean;
  same_customer: boolean;
  possible_duplicate: boolean;
}

/** A dropped .eml/.msg file, turned into text by the backend. */
export interface EmailText { sender: string; to: string; subject: string; date: string; body: string; }

/** An email the app would send (shown only, never sent). */
export interface EmailPreview { kind: string; template?: string; to: string; cc: string; subject: string; body: string; }

export interface TemplateVersion { version: number; subject: string; body: string; updated_by: string; updated_at: string; }
export interface EmailTemplate extends TemplateVersion {
  key: string; name: string; when: string; to: string; audience?: string; history: TemplateVersion[];
}
export interface TemplateList { templates: EmailTemplate[]; placeholders: Record<string, string>; }

/** An external email waiting for a reply (the sender is reminded to chase). */
export interface FollowUp {
  id: number;
  kind: "supplier" | "customer" | "other";
  to: string;
  cc: string;
  subject: string;
  owner: string;
  sent_on: string;
  reply_by: string;
  status: "Waiting" | "Replied" | "No reply needed";
  reminders: number;
  attachment_no: number | null;
  action_id: number | null;
  closed_on: string | null;
  is_due: boolean;
}

export interface FollowUpRules {
  followup_supplier_days: number;
  followup_customer_days: number;
  followup_other_days: number;
  followup_repeat_days: number;
  followup_escalate_after: number;
}

export interface Settings extends Partial<FollowUpRules> {
  company_name: string;
  qa_mailbox: string;
  reminder_days_before: number;
  reminder_on_due_date: boolean;
  reminder_days_after: number;
  late_reminder_cc_role: string;
  target_days: Record<string, number | null>;
  ai_enabled: boolean;
  email_signature: string;
  data_source?: string;
  customer_cc_sales_person: boolean;
  customer_cc_directors: boolean;
  customer_cc_qa_mailbox: boolean;
  customer_cc_extra: string;
  approval_plan_roles: string[];
  approval_closure_roles: string[];
  supplier_cc_sales_person: boolean;
  supplier_cc_directors: boolean;
  supplier_cc_qa_mailbox: boolean;
  supplier_cc_extra: string;
}

export interface ControlledDocument {
  number: string; kind: string; title: string; version: string; issue_date: string;
  author: string; reviewer: string; approver: string; status: string;
  /** "uploaded" (real PDF on this PC), "sample" (fake demo PDF) or "" (none). */
  pdf?: string;
  history: { version: string; date: string; change: string; pdf?: string }[];
}

export interface InboxMail { id: string; from: string; subject: string; received: string; body: string; record_id: string; }

export interface DocHeader { number: string; title: string; version: string; issue_date: string; }

export interface RegisterData { document: DocHeader; rows: Record<string, string | number | boolean>[]; }

export interface MasterSummary {
  source: string; loaded_at: string; customers: number; products: number; batches: number;
  suppliers: number; sales_lines: number; purchase_lines: number; documents: number;
}

export interface Attachment {
  no: number; filename: string; content_type: string; kind: string; description: string; size: number;
  parent: number | null; uploaded_by: string; uploaded_at: string;
}
export interface AttachmentList { kinds: string[]; items: Attachment[]; }

/** A drop-down list the administrator can edit (Settings page). */
export interface EditableList {
  label: string;
  values: string[];
  default: string[];
  locked: string[];
  from_sap: boolean;
}
export type EditableLists = Record<string, EditableList>;

/** A draft email that carries out one corrective action (never sent by the app). */
export interface ActionEmailDraft {
  to: string;
  cc: string;
  subject: string;
  body: string;
  template: string;
  version: number;
  action_id: number | null;
}

/** One line of a record's audit trail. */
export interface HistoryEntry { at: string; by: string; role: string; event: string; detail: string; }
export interface AuditRow extends HistoryEntry { record: string; record_type: string; }
