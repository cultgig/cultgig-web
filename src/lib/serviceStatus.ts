import { useSyncExternalStore } from "react";

/** What the app has noticed about the services behind it. In memory, per tab. */
export interface ServiceStatus {
  /** The API answered "try again later". */
  unavailable: boolean;
  maintenance: boolean;
  uploadsPausedUntil: number;
}

const HEALTHY: ServiceStatus = { unavailable: false, maintenance: false, uploadsPausedUntil: 0 };
export const UPLOAD_PAUSE_MS = 10 * 60 * 1_000;

let status = HEALTHY;
const listeners = new Set<() => void>();

function update(patch: Partial<ServiceStatus>): void {
  if (Object.entries(patch).every(([key, value]) => status[key as keyof ServiceStatus] === value)) return;
  status = { ...status, ...patch };
  for (const listener of listeners) listener();
}

export const serviceStatus = {
  get: () => status,
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  reportUnavailable: () => update({ unavailable: true }),
  /** A request got through, so any outage is over. Says nothing about maintenance: reads work then too. */
  reportReachable: () => update({ unavailable: false }),
  setMaintenance: (maintenance: boolean) => update({ maintenance }),
  pauseUploads: (now = Date.now()) => update({ uploadsPausedUntil: now + UPLOAD_PAUSE_MS }),
  resumeUploads: () => update({ uploadsPausedUntil: 0 }),
  reset: () => update(HEALTHY),
};

export function useServiceStatus(): ServiceStatus {
  return useSyncExternalStore(serviceStatus.subscribe, serviceStatus.get);
}
