export const CLIENT_NEXT_ACTION_ORDER = [
  "offer",
  "payment",
  "event",
  "completion",
  "review",
  "draft",
  "expiring",
  "messages",
] as const;

export type ClientNextActionKind = (typeof CLIENT_NEXT_ACTION_ORDER)[number];

export interface ClientNextAction {
  id: string;
  kind: ClientNextActionKind;
  title: string;
  detail: string;
  actionLabel: string;
  path: string;
  dueAt: string | null;
}

export const CLIENT_NEXT_ACTIONS_PER_KIND = 3;

export function orderClientNextActions(actions: readonly ClientNextAction[]): ClientNextAction[] {
  return CLIENT_NEXT_ACTION_ORDER.flatMap((kind) => actions
    .filter((action) => action.kind === kind)
    .sort((left, right) => (left.dueAt ?? "9999").localeCompare(right.dueAt ?? "9999"))
    .slice(0, CLIENT_NEXT_ACTIONS_PER_KIND));
}
