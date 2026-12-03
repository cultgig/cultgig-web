import { appConfig, getMissingRequiredConfiguration } from "../../config/env";
import type { Backend } from "./types";

export type { Backend, MarketplaceSnapshot } from "./types";

export type BackendInit = { ok: true; backend: Backend } | { ok: false; reason: string };

/**
 * Select the backend for the configured mode. Production never silently falls back to demo mode:
 * an unavailable API shows a configuration error instead.
 */
export async function initBackend(): Promise<BackendInit> {
  try {
    if (appConfig.mode === "demo") {
      const [{ createDemoBackend }, { createBrowserStore }] = await Promise.all([import("./demoBackend"), import("../storage")]);
      return { ok: true, backend: createDemoBackend({ store: createBrowserStore() }) };
    }
    const missingConfiguration = getMissingRequiredConfiguration();
    if (missingConfiguration.length > 0) {
      return {
        ok: false,
        reason: `Missing required production configuration: ${missingConfiguration.join(", ")}.`,
      };
    }
    const { createApiBackend } = await import("./apiBackend");
    return { ok: true, backend: createApiBackend({ baseUrl: appConfig.apiBaseUrl }) };
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "Backend configuration is invalid." };
  }
}
