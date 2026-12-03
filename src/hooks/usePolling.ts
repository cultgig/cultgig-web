import { useEffect, useRef } from "react";

interface PollingOptions {
  enabled: boolean;
}

const MAX_BACKOFF_MULTIPLIER = 8;

export function usePolling(fn: () => void | Promise<void>, intervalMs: number, { enabled }: PollingOptions): void {
  const callback = useRef(fn);
  callback.current = fn;

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;

    let timer: ReturnType<typeof setTimeout> | undefined;
    let running = false;
    let failures = 0;
    let disposed = false;

    const clearTimer = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };

    const schedule = (delay: number) => {
      clearTimer();
      if (disposed || document.visibilityState === "hidden") return;
      timer = setTimeout(() => void poll(), delay);
    };

    const poll = async () => {
      if (disposed || running || document.visibilityState === "hidden") return;
      running = true;
      try {
        await callback.current();
        failures = 0;
        schedule(intervalMs);
      } catch {
        failures += 1;
        schedule(intervalMs * Math.min(2 ** failures, MAX_BACKOFF_MULTIPLIER));
      } finally {
        running = false;
      }
    };

    const resume = () => {
      if (document.visibilityState === "hidden") return;
      void poll();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") clearTimer();
      else resume();
    };

    schedule(intervalMs);
    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", resume);

    return () => {
      disposed = true;
      clearTimer();
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", resume);
    };
  }, [enabled, intervalMs]);
}
