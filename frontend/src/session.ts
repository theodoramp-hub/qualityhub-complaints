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
