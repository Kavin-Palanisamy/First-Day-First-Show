import { describe, expect, it } from 'vitest';
import {
  isValidFirebaseDatabaseUrl,
  normalizeFirebaseDatabaseUrl,
} from './databaseUrl';

const REGIONAL_URL =
  'https://first-day-first-show-default-rtdb.asia-southeast1.firebasedatabase.app';

describe('normalizeFirebaseDatabaseUrl', () => {
  it('preserves regional asia-southeast1.firebasedatabase.app URLs cleanly', () => {
    expect(normalizeFirebaseDatabaseUrl(REGIONAL_URL)).toBe(REGIONAL_URL);
    expect(normalizeFirebaseDatabaseUrl(`${REGIONAL_URL}/`)).toBe(REGIONAL_URL);
    expect(normalizeFirebaseDatabaseUrl(`  "${REGIONAL_URL}"  `)).toBe(REGIONAL_URL);
    expect(normalizeFirebaseDatabaseUrl(`'${REGIONAL_URL}/'`)).toBe(REGIONAL_URL);
    expect(
      normalizeFirebaseDatabaseUrl(
        'first-day-first-show-default-rtdb.asia-southeast1.firebasedatabase.app',
      ),
    ).toBe(REGIONAL_URL);
  });

  it('rejects missing, uninitialized, or malformed database URLs before SDK fatal error', () => {
    expect(() => normalizeFirebaseDatabaseUrl(undefined)).toThrow(/missing/i);
    expect(() => normalizeFirebaseDatabaseUrl('')).toThrow(/empty/i);
    expect(() => normalizeFirebaseDatabaseUrl('undefined')).toThrow(/uninitialized/i);
    expect(() => normalizeFirebaseDatabaseUrl('first-day-first-show')).toThrow(
      /full Firebase Realtime Database host/i,
    );
    expect(isValidFirebaseDatabaseUrl(REGIONAL_URL)).toBe(true);
    expect(isValidFirebaseDatabaseUrl('undefined')).toBe(false);
    expect(isValidFirebaseDatabaseUrl('first-day-first-show')).toBe(false);
  });
});
