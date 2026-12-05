import type { DomainErrorCode } from "./errors";

export const HTTP_STATUS_BY_DOMAIN_CODE: Record<DomainErrorCode, number> = {
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  invalid_input: 400,
  invalid_transition: 409,
  stale_proposal: 409,
  own_proposal: 403,
  already_accepted: 409,
  duplicate: 409,
  expired: 410,
  not_configured: 503,
  conflict: 409,
  rate_limited: 429,
  unavailable: 503,
  maintenance: 503,
  internal_error: 500,
};
