import { DomainError } from "../lib/errors";
import type { AuthenticatedUser } from "../middleware/auth";

export function assertOwns(
  resource: { ownerUserId?: unknown; ownerUserIds?: readonly unknown[] },
  user: AuthenticatedUser,
): void {
  if (user.isAdmin) return;

  const owners = [
    ...(resource.ownerUserId === undefined ? [] : [resource.ownerUserId]),
    ...(resource.ownerUserIds ?? []),
  ].map(String);

  if (!owners.includes(user.id)) {
    throw new DomainError("forbidden", "You don't have permission to access this resource.");
  }
}
