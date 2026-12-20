// All calls to the backend live here. Each function uses async/await + fetch.
import type {
  Action, Complaint, ComplaintInput, EmailPreview, EmailText, ExtractResult, Lists, MasterData, Sale,
  SampleEmail, Similar, Stats, Suggestion,
} from "./types";

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  // A file upload (FormData) sets its own Content-Type; everything else is JSON.
  const headers: HeadersInit = options.body instanceof FormData ? {} : { "Content-Type": "application/json" };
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
  approve: (id: string, gate: "plan" | "closure", user: string, decision: "Approved" | "Rejected", comment = "") =>
    request<Complaint>(`/api/complaints/${id}/approve`, {
      method: "POST",
      body: json({ gate, user, decision, comment }),
    }),
  similar: (product_code: string, batch_number: string, customer_id: string, exclude = "") =>
    request<Similar[]>(`/api/similar?${new URLSearchParams({ product_code, batch_number, customer_id, exclude })}`),
  emailPreviews: (id: string) => request<EmailPreview[]>(`/api/complaints/${id}/emails`),
  suggest: (id: string) => request<Suggestion>(`/api/complaints/${id}/ai-suggest`, { method: "POST" }),

  addAction: (id: string, data: Pick<Action, "type" | "description" | "responsible" | "due_date">) =>
    request<Complaint>(`/api/complaints/${id}/actions`, { method: "POST", body: json(data) }),
  updateAction: (id: string, actionId: number, data: Partial<Action>) =>
    request<Complaint>(`/api/complaints/${id}/actions/${actionId}`, { method: "PATCH", body: json(data) }),

  extract: (email_text: string) =>
    request<ExtractResult>("/api/ai/extract", { method: "POST", body: json({ email_text }) }),
  parseEmail: (file: File) => {
    const body = new FormData();
    body.append("file", file);
    return request<EmailText>("/api/emails/parse", { method: "POST", body });
  },
};
