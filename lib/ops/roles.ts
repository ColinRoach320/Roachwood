/**
 * Access roles.
 *
 * The business roles Colin asked for are `owner` and `client`.
 * `owner` is a business operator (Colin or his partner) and is treated
 * like the existing super-admin for workshop access.
 *
 * `admin` and `super_admin` stay so accounts created before the owner
 * role keep working. `staff` may open the workshop UI but is not an
 * operator: database policies still deny staff writes.
 */
export const OPERATOR_ROLES = ["owner", "super_admin", "admin"] as const;

export type OperatorRole = (typeof OPERATOR_ROLES)[number];

export function isOperator(role: string | null | undefined): boolean {
  return role === "owner" || role === "super_admin" || role === "admin";
}

/** Workshop shell: operators plus read-only staff. */
export function canEnterAdmin(role: string | null | undefined): boolean {
  return isOperator(role) || role === "staff";
}

/** Team invites and role changes. */
export function canManageTeam(role: string | null | undefined): boolean {
  return role === "owner" || role === "super_admin";
}
