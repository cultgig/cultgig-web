import { QueryClient } from "@tanstack/react-query";
import { isDomainError, type DomainErrorCode } from "@/domain/errors";

const nonRetryableDomainErrors = new Set<DomainErrorCode>([
  "unauthenticated",
  "forbidden",
  "not_found",
  "invalid_input",
  "invalid_transition",
  "stale_proposal",
  "own_proposal",
  "already_accepted",
  "duplicate",
  "expired",
  "conflict",
  "rate_limited",
]);

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        retry: (failureCount, error) => {
          if (isDomainError(error) && nonRetryableDomainErrors.has(error.code)) return false;
          return failureCount < 1;
        },
        refetchOnWindowFocus: true,
        staleTime: 30_000,
        gcTime: 5 * 60_000,
      },
    },
  });
}

export const queryClient = createQueryClient();
