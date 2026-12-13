import { describe, expect, it, vi } from 'vitest';
import { fetchJsonSafe } from './safeFetchJson';

describe('fetchJsonSafe', () => {
  it('throws a clear diagnostic error when a server returns HTML instead of JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><html><body>SPA Fallback</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        }),
      ),
    );

    await expect(fetchJsonSafe('/movies.json')).rejects.toThrow(
      /Expected JSON from \/movies\.json, but received HTML/,
    );
    vi.unstubAllGlobals();
  });

  it('parses valid JSON cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify([{ id: 'm_01', title: 'Nayagan' }]), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const result = await fetchJsonSafe<{ id: string; title: string }[]>('/movies.json');
    expect(result).toEqual([{ id: 'm_01', title: 'Nayagan' }]);
    vi.unstubAllGlobals();
  });
});
