// All calls to the backend live here. Each function uses async/await + fetch.
import { currentUser } from "./session";
import type {
  Action, ActionEmailDraft, AuditRow, Complaint, EditableLists, ComplaintInput, EmailPreview, EmailText, ExtractResult, Lists, MasterData, Purchase, Sale,
  SampleEmail, Similar, Stats, Suggestion, TeamMember, Settings, ControlledDocument, InboxMail,
  RegisterData, MasterSummary, EmailTemplate, TemplateList, Attachment, AttachmentList, FollowUpRules } from "./types";

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  // A file upload (FormData) sets its own Content-Type; everything else is JSON.
  const headers: Record<string, string> = options.body instanceof FormData ? {} : { "Content-Type": "application/json" };
  // Demo sign-in: tell the backend who is acting (a real version uses the Microsoft 365 token).
  const user = currentUser();
  if (user) headers["X-User"] = user.name;
  const response = await fetch(url, { headers, ...options });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    // FastAPI sends errors as {"detail": "..."} or a list of validation problems.
    const detail = body.detail;
    const message = Array.isArray(detail)
      ? detail.map((d: { loc: string[]; msg: string }) => `${d.loc.at(-1)}: ${d.msg}`).join("; ")
      : detail ?? `Error ${response.status}`;
    throw new Error(message);
  }
  return body as T;
}

const json = (data: unknown) => JSON.stringify(data);

export const api = {
  master: () => request<MasterData>("/api/master"),
  lists: () => request<Lists>("/api/lists"),
  sales: (customerId: string) => request<Sale[]>(`/api/sales?customer_id=${encodeURIComponent(customerId)}`),
  purchases: () => request<Purchase[]>("/api/purchases"),
  sampleEmails: () => request<SampleEmail[]>("/api/sample-emails"),
  stats: () => request<Stats>("/api/stats"),

  listComplaints: (filters: Record<string, string>) => {
    const params = new URLSearchParams(Object.entries(filters).filter(([, v]) => v !== ""));
    return request<Complaint[]>(`/api/complaints?${params}`);
  },
  getComplaint: (id: string) => request<Complaint>(`/api/complaints/${id}`),
  createComplaint: (data: ComplaintInput) =>
    request<Complaint>("/api/complaints", { method: "POST", body: json(data) }),
  updateComplaint: (id: string, data: ComplaintInput) =>
    request<Complaint>(`/api/complaints/${id}`, { method: "PATCH", body: json(data) }),
  audit: () => request<AuditRow[]>("/api/audit"),
  setApprovers: (id: string, gate: "plan" | "closure", roles: string[]) =>
    request<Complaint>(`/api/complaints/${id}/approvers`, { method: "PUT", body: json({ gate, roles }) }),
  approve: (id: string, gate: "plan" | "closure", user: string, decision: "Approved" | "Rejected", comment = "") =>
    request<Complaint>(`/api/complaints/${id}/approve`, {
      method: "POST",
      body: json({ gate, user, decision, comment }),
    }),
  similar: (product_code: string, batch_number: string, customer_id: string, exclude = "") =>
    request<Similar[]>(`/api/similar?${new URLSearchParams({ product_code, batch_number, customer_id, exclude })}`),
  emailPreviews: (id: string) => request<EmailPreview[]>(`/api/complaints/${id}/emails`),
  suggest: (id: string) => request<Suggestion>(`/api/complaints/${id}/ai-suggest`, { method: "POST" }),

  confirmSeverity: (id: string, severity: string) =>
    request<Complaint>(`/api/complaints/${id}/severity`, { method: "POST", body: json({ severity }) }),
  deleteRecord: (id: string, reason: string) =>
    request<{ deleted: string }>(`/api/complaints/${id}/delete`, { method: "POST", body: json({ reason }) }),
  closeAsDuplicate: (id: string, duplicate_of: string, reason: string) =>
    request<Complaint>(`/api/complaints/${id}/duplicate`, { method: "POST", body: json({ duplicate_of, reason }) }),
  aiSeverity: (id: string) => request<Complaint>(`/api/complaints/${id}/ai-severity`, { method: "POST" }),
  removeAction: (id: string, actionId: number) =>
    request<Complaint>(`/api/complaints/${id}/actions/${actionId}`, { method: "DELETE" }),
  addAction: (id: string, data: Pick<Action, "type" | "description" | "responsible" | "due_date">) =>
    request<Complaint>(`/api/complaints/${id}/actions`, { method: "POST", body: json(data) }),
  updateAction: (id: string, actionId: number, data: Partial<Action>) =>
    request<Complaint>(`/api/complaints/${id}/actions/${actionId}`, { method: "PATCH", body: json(data) }),

  extract: (email_text: string) =>
    request<ExtractResult>("/api/ai/extract", { method: "POST", body: json({ email_text }) }),
  users: () => request<TeamMember[]>("/api/users"),
  addUser: (data: Partial<TeamMember>) => request<TeamMember>("/api/users", { method: "POST", body: json(data) }),
  updateUser: (email: string, data: Partial<TeamMember>) =>
    request<TeamMember>(`/api/users/${encodeURIComponent(email)}`, { method: "PATCH", body: json(data) }),
  settings: () => request<Settings>("/api/settings"),
  templates: () => request<TemplateList>("/api/templates"),
  saveTemplate: (key: string, data: { subject: string; body: string }) =>
    request<EmailTemplate>(`/api/templates/${key}`, { method: "PUT", body: json(data) }),
  resetTemplate: (key: string) => request<EmailTemplate>(`/api/templates/${key}/reset`, { method: "POST" }),
  editableLists: () => request<EditableLists>("/api/settings/lists"),
  saveEditableLists: (data: Record<string, string[]>) =>
    request<EditableLists>("/api/settings/lists", { method: "PUT", body: json(data) }),
  saveSettings: (data: Settings) => request<Settings>("/api/settings", { method: "PUT", body: json(data) }),
  documents: () => request<ControlledDocument[]>("/api/documents"),
  saveDocument: (data: Record<string, string>) =>
    request<ControlledDocument>("/api/documents", { method: "POST", body: json(data) }),
  attachments: (id: string) => request<AttachmentList>(`/api/complaints/${id}/attachments`),
  uploadAttachments: (id: string, files: File[], kind = "", description = "") => {
    const body = new FormData();
    files.forEach((f) => body.append("files", f));
    const q = new URLSearchParams({ kind, description });
    return request<Attachment[]>(`/api/complaints/${id}/attachments?${q}`, { method: "POST", body });
  },
  recordEmailDraft: (id: string, template: string, colleague = "") =>
    request<ActionEmailDraft>(`/api/complaints/${id}/email-draft`, { method: "POST", body: json({ template, colleague }) }),
  actionEmailDraft: (id: string, actionId: number, template: string, colleague = "") =>
    request<ActionEmailDraft>(`/api/complaints/${id}/actions/${actionId}/email-draft`, {
      method: "POST", body: json({ template, colleague }),
    }),
  updateFollowUp: (id: string, fid: number, data: { reply_by?: string; status?: string }) =>
    request<Complaint>(`/api/complaints/${id}/follow-ups/${fid}`, { method: "PATCH", body: json(data) }),
  followUpReminderDraft: (id: string, fid: number) =>
    request<ActionEmailDraft>(`/api/complaints/${id}/follow-ups/${fid}/reminder-draft`, { method: "POST" }),
  followUpReminderSent: (id: string, fid: number, mail: { to: string; cc: string; subject: string; body: string }) =>
    request<Complaint>(`/api/complaints/${id}/follow-ups/${fid}/reminder-sent`, { method: "POST", body: json(mail) }),
  saveFollowUpRules: (rules: FollowUpRules) =>
    request<Settings>("/api/settings/follow-ups", { method: "PUT", body: json(rules) }),
  archiveSentEmail: (id: string, mail: { to: string; cc: string; subject: string; body: string; action_id?: number;
    audience?: string; expect_reply?: boolean }) =>
    request<Attachment>(`/api/complaints/${id}/attachments/sent-email`, { method: "POST", body: json(mail) }),
  attachmentText: (id: string, no: number) => request<EmailText>(`/api/complaints/${id}/attachments/${no}/text`),
  uploadDocumentPdf: (number: string, version: string, file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<ControlledDocument>(`/api/documents/${number}/pdf?version=${encodeURIComponent(version)}`, { method: "POST", body });
  },
  importSap: (files: File[]) => {
    const body = new FormData();
    files.forEach((f) => body.append("files", f));
    return request<{ counts: Record<string, number>; warnings: string[] }>("/api/master/import", { method: "POST", body });
  },
  resetSap: () => request<MasterSummary>("/api/master/import", { method: "DELETE" }),
  masterSummary: () => request<MasterSummary>("/api/master/summary"),
  masterTable: (name: string) => request<Record<string, unknown>[]>(`/api/master/table/${name}`),
  register: () => request<RegisterData>("/api/register"),
  inbox: () => request<InboxMail[]>("/api/inbox"),
  parseEmail: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<EmailText>("/api/emails/parse", { method: "POST", body });
  },
};
