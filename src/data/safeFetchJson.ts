export async function fetchJsonSafe<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const contentType = response.headers.get('content-type') ?? '';
  const bodyText = await response.text();
  const trimmed = bodyText.trimStart();

  if (trimmed.startsWith('<') || contentType.toLowerCase().includes('text/html')) {
    throw new Error(
      `Expected JSON from ${url}, but received HTML (HTTP ${response.status}, content-type: "${contentType || 'unknown'}"). ` +
        `If running locally, ensure public/movies.json exists (run "npm run seed") and use "netlify dev" for Netlify Functions.`,
    );
  }

  if (!response.ok) {
    let detail = trimmed.slice(0, 180);
    try {
      const parsed = JSON.parse(bodyText) as { error?: string; message?: string };
      if (parsed.error || parsed.message) {
        detail = parsed.error ?? parsed.message ?? detail;
      }
    } catch {
      // keep raw snippet
    }
    throw new Error(`HTTP ${response.status} from ${url}: ${detail || 'Empty error response'}`);
  }

  if (!contentType.toLowerCase().includes('json')) {
    try {
      return JSON.parse(bodyText) as T;
    } catch {
      throw new Error(
        `Expected JSON from ${url}, received "${contentType || 'unknown'}" starting with: ${trimmed.slice(0, 80)}`,
      );
    }
  }

  try {
    return JSON.parse(bodyText) as T;
  } catch (err) {
    throw new Error(
      `Invalid JSON returned by ${url}: ${err instanceof Error ? err.message : String(err)}`,
    );
  }
}
