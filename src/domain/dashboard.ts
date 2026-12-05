/** Pure rules for the artist dashboard, shared by the server and the demo. */

export type NextActionKind =
  | "offer"
  | "payment_wait"
  | "event_soon"
  | "completion"
  | "payout_setup"
  | "profile"
  | "messages";

/** Most urgent first. */
export const NEXT_ACTION_ORDER: readonly NextActionKind[] = [
  "offer",
  "payment_wait",
  "event_soon",
  "completion",
  "payout_setup",
  "profile",
  "messages",
];

export const NEXT_ACTIONS_PER_KIND = 3;

export interface NextAction {
  id: string;
  kind: NextActionKind;
  title: string;
  detail: string;
  actionLabel: string;
  path: string;
  /** A deadline to count down to, when there is one. */
  dueAt: string | null;
}

/** Orders by urgency, soonest deadline first within a kind, and keeps each kind short. */
export function orderNextActions(actions: readonly NextAction[]): NextAction[] {
  return NEXT_ACTION_ORDER.flatMap((kind) => actions
    .filter((action) => action.kind === kind)
    .sort((a, b) => (a.dueAt ?? "9999").localeCompare(b.dueAt ?? "9999"))
    .slice(0, NEXT_ACTIONS_PER_KIND));
}

const REPLY_TARGETS: Record<string, { minutes: number; label: string }> = {
  within_1_hour: { minutes: 60, label: "within an hour" },
  same_day: { minutes: 1_440, label: "the same day" },
  next_day: { minutes: 2_880, label: "by the next day" },
};

export const FIRST_WEEK_DAYS = 7;
export const FIRST_WEEK_APPLICATIONS = 3;

export interface ChecklistItem {
  label: string;
  done: boolean;
  path: string;
}

/** Shown for an artist's first week, until everything on it is done. */
export function firstWeekChecklist(input: {
  profileCreatedAt: Date;
  now: Date;
  published: boolean;
  applications: number;
  replySpeed: string | null;
  medianReplyMinutes: number | null;
}): ChecklistItem[] | null {
  if (input.now.valueOf() - input.profileCreatedAt.valueOf() > FIRST_WEEK_DAYS * 86_400_000) return null;
  const target = REPLY_TARGETS[input.replySpeed ?? ""] ?? REPLY_TARGETS.same_day!;
  const items = [
    { label: "Publish your profile", done: input.published, path: "/artist/profile" },
    {
      label: `Apply to ${FIRST_WEEK_APPLICATIONS} gigs (${Math.min(input.applications, FIRST_WEEK_APPLICATIONS)} so far)`,
      done: input.applications >= FIRST_WEEK_APPLICATIONS,
      path: "/artist/gigs",
    },
    {
      label: `Reply to clients ${target.label}`,
      done: input.medianReplyMinutes !== null && input.medianReplyMinutes <= target.minutes,
      path: "/messages",
    },
  ];
  return items.every((item) => item.done) ? null : items;
}
