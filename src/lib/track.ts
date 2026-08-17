/**
 * Privacy-safe analytics: event names and enumerated props only — never stat values, never
 * media data. The server whitelists both; in the demo they land in the backend log.
 */
export function track(event: string, props?: Record<string, string | number>) {
  fetch("/api/analytics", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, props }),
  }).catch(() => {});
}
