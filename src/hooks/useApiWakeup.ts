import { useCallback, useEffect, useState } from "react";
import { appConfig } from "@/config/env";
import { serviceStatus } from "@/lib/serviceStatus";

export type ApiWakeupState = "idle" | "checking" | "waking" | "stalled" | "ready";

const HEALTH_TIMEOUT_MS = 3_000;
const RETRY_INTERVAL_MS = 3_000;
const MAX_WAIT_MS = 90_000;

export function useApiWakeup(): { state: ApiWakeupState; retry: () => void } {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<ApiWakeupState>(
    appConfig.mode === "production" && appConfig.apiBaseUrl ? "checking" : "idle",
  );
  const retry = useCallback(() => {
    setState("checking");
    setAttempt((value) => value + 1);
  }, []);

  useEffect(() => {
    if (appConfig.mode !== "production" || !appConfig.apiBaseUrl) return;

    let active = true;
    let stalled = false;
    let startedAt = Date.now();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let bannerTimer: ReturnType<typeof setTimeout> | undefined;
    setState("checking");

    bannerTimer = setTimeout(() => {
      if (active && !stalled) setState((current) => current === "ready" ? current : "waking");
    }, HEALTH_TIMEOUT_MS);

    const probe = async () => {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), HEALTH_TIMEOUT_MS);
      try {
        const response = await window.fetch(`${appConfig.apiBaseUrl}/health`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        if (response.ok) {
          const body = await response.json().catch(() => null) as { maintenance?: boolean } | null;
          serviceStatus.setMaintenance(body?.maintenance === true);
          if (active) {
            setState("ready");
            if (bannerTimer !== undefined) clearTimeout(bannerTimer);
          }
          return;
        }
      } catch {
        // The API may be waking from sleep; retry until the bounded wait expires.
      } finally {
        clearTimeout(timeout);
      }

      if (!active) return;
      const elapsed = Date.now() - startedAt;
      if (elapsed >= MAX_WAIT_MS) {
        stalled = true;
        setState("stalled");
        return;
      }
      timer = setTimeout(() => void probe(), Math.min(RETRY_INTERVAL_MS, MAX_WAIT_MS - elapsed));
    };

    void probe();
    return () => {
      active = false;
      if (timer !== undefined) clearTimeout(timer);
      if (bannerTimer !== undefined) clearTimeout(bannerTimer);
      startedAt = 0;
    };
  }, [attempt]);

  return { state, retry };
}
