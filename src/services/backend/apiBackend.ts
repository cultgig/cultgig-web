import { DomainError } from "../../domain/errors";
import type { Backend } from "./types";

export function createApiBackend(): Backend {
  throw new DomainError("not_configured", "API backend not wired yet");
}
