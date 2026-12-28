/**
 * Normalizes and validates a Firebase Realtime Database URL for both
 * browser SDK (`firebase/database`) and Admin SDK (`firebase-admin/database`).
 * Supports regional RTDB URLs such as:
 *   https://<project>-default-rtdb.asia-southeast1.firebasedatabase.app
 */
export function normalizeFirebaseDatabaseUrl(
  rawUrl: string | undefined | null,
  envVarName = 'FIREBASE_DATABASE_URL',
): string {
  if (typeof rawUrl !== 'string') {
    throw new Error(
      `${envVarName} is missing. Set it to https://first-day-first-show-default-rtdb.asia-southeast1.firebasedatabase.app`,
    );
  }

  let cleaned = rawUrl.trim();
  // Strip accidental surrounding quotes from env UI / dotenv copy-paste
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }

  if (!cleaned || cleaned === 'undefined' || cleaned === 'null') {
    throw new Error(
      `${envVarName} is empty or uninitialized. Set it to https://first-day-first-show-default-rtdb.asia-southeast1.firebasedatabase.app`,
    );
  }

  if (!/^https?:\/\//i.test(cleaned)) {
    const isLocal = /^(localhost|127\.0\.0\.1)(:|\/|$)/i.test(cleaned);
    cleaned = `${isLocal ? 'http' : 'https'}://${cleaned}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(cleaned);
  } catch {
    throw new Error(
      `${envVarName} is not a valid URL. Expected https://first-day-first-show-default-rtdb.asia-southeast1.firebasedatabase.app`,
    );
  }

  const hostname = parsed.hostname.toLowerCase();
  const isLocalhost = hostname === 'localhost' || hostname === '127.0.0.1';
  const labels = hostname.split('.').filter(Boolean);

  if (!isLocalhost && labels.length < 3) {
    throw new Error(
      `${envVarName} must include the full Firebase Realtime Database host (e.g. https://first-day-first-show-default-rtdb.asia-southeast1.firebasedatabase.app).`,
    );
  }

  // Return origin without trailing slash so @firebase/database parseDatabaseURL extracts namespace cleanly
  return parsed.origin;
}

export function isValidFirebaseDatabaseUrl(rawUrl: string | undefined | null): boolean {
  try {
    normalizeFirebaseDatabaseUrl(rawUrl);
    return true;
  } catch {
    return false;
  }
}
