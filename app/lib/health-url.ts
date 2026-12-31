export function healthUrl(instance: string, endpoint = ""): string {
  const base = new URL(instance.includes("://") ? instance.trim() : `https://${instance.trim()}`);
  const url = endpoint.trim() ? new URL(endpoint.trim(), base) : base;
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname) {
    throw new Error("Use an HTTP or HTTPS URL without credentials.");
  }
  url.hash = "";
  return url.href;
}

// Query values may carry credentials, so public responses and rendered links
// keep parameter names but never expose their values.
export function redactUrlQuery(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return value.replace(/\?[\s\S]*$/, "?REDACTED");
  }
  if (!url.search) return value;
  for (const key of new Set(url.searchParams.keys())) url.searchParams.set(key, "REDACTED");
  return url.href;
}
