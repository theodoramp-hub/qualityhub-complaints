// Demo login: the user picks a fake team member. Kept in the browser (localStorage).
// Not real security: a real version would use Microsoft 365 sign-in.
import type { TeamMember } from "./types";

const KEY = "qualityhub-user";

export function currentUser(): TeamMember | null {
  const saved = localStorage.getItem(KEY);
  return saved ? (JSON.parse(saved) as TeamMember) : null;
}

export function signIn(user: TeamMember): void {
  localStorage.setItem(KEY, JSON.stringify(user));
}

export function signOut(): void {
  localStorage.removeItem(KEY);
}

/** Access level: Administrator, QA, Approver or User. Older saved sign-ins fall back to the approval role. */
export function accessLevel(user: TeamMember | null = currentUser()): string {
  if (!user) return "";
  if (user.access) return user.access;
  return ({ "QA Admin": "Administrator", "QA Manager": "QA", Director: "Approver" } as Record<string, string>)[user.role] ?? "User";
}
/** Web administrator: Users, Settings, SAP / master data imports. */
export const isAdmin = () => accessLevel() === "Administrator";
/** QA work: edit records, assign actions, AI, emails, controlled documents. */
export const canEditRecords = () => ["Administrator", "QA"].includes(accessLevel());
