import { useQuery } from "@tanstack/react-query";

/**
 * Runs `refresh` on an interval through TanStack Query's own `refetchInterval`, so a hidden tab
 * pauses (refetchIntervalInBackground is off) and the tab catching up on return is the library's
 * job, not ours. `refresh` does its own state updates; the query only keeps time.
 *
 * Seeded as fresh, so mounting does not refresh at once (the screen already has its data); the first
 * run comes one interval later, as before. After a failed run the next one waits twice as long, and
 * a success returns to the normal interval.
 */
export function usePollQuery(
  name: readonly unknown[],
  refresh: () => void | Promise<void>,
  intervalMs: number,
  { enabled }: { enabled: boolean },
) {
  return useQuery({
    queryKey: ["poll", ...name],
    queryFn: async () => {
      await refresh();
      return Date.now();
    },
    enabled: enabled && intervalMs > 0,
    initialData: () => Date.now(),
    initialDataUpdatedAt: () => Date.now(),
    staleTime: intervalMs,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: true,
    refetchInterval: (query) => (query.state.status === "error" ? intervalMs * 2 : intervalMs),
    refetchIntervalInBackground: false,
  });
}
