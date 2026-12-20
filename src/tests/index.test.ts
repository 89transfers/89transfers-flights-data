import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createJsonResponse, getCorsOrigin } from '../utils';
import { getFlights, refreshAllFlightData } from '../service';

// Mock KV and service module
vi.mock('../service', () => ({
  getFlights: vi.fn().mockResolvedValue([]),
  refreshAllFlightData: vi.fn().mockResolvedValue(undefined),
}));

function createMockKV(): KVNamespace {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(),
    delete: vi.fn(),
    list: vi.fn(),
    getWithMetadata: vi.fn(),
  } as unknown as KVNamespace;
}

function createMockEnv(overrides: { REFRESH_TOKEN?: string } = {}) {
  return { FLIGHTS_KV: createMockKV(), ...overrides };
}

function createMockCtx(): ExecutionContext {
  return {
    waitUntil: vi.fn(),
    passThroughOnException: vi.fn(),
  } as unknown as ExecutionContext;
}

describe('Worker handler - date rollover validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getFlights).mockResolvedValue([]);
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 6)); // March 6, 2026
  });

  it('should return 400 for Feb 30 (silently rolls over to Mar 2)', async () => {
    const worker = (await import('../index')).default;
    const request = new Request(
      'https://worker.test/flights?origin=MAD&destination=PMI&date=2026-02-30'
    );
    const response = await worker.fetch(request, createMockEnv(), createMockCtx());

    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toContain('Invalid date');
  });

  it('should return 400 for Feb 31 (silently rolls over to Mar 3)', async () => {
    const worker = (await import('../index')).default;
    const request = new Request(
      'https://worker.test/flights?origin=MAD&destination=PMI&date=2026-02-31'
    );
    const response = await worker.fetch(request, createMockEnv(), createMockCtx());

    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toContain('Invalid date');
  });

  it('should return 400 for Apr 31 (silently rolls over to May 1)', async () => {
    const worker = (await import('../index')).default;
    const request = new Request(
      'https://worker.test/flights?origin=MAD&destination=PMI&date=2026-04-31'
    );
    const response = await worker.fetch(request, createMockEnv(), createMockCtx());

    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toContain('Invalid date');
  });

  it('should accept a valid date like Mar 06', async () => {
    const worker = (await import('../index')).default;
    const request = new Request(
      'https://worker.test/flights?origin=MAD&destination=PMI&date=2026-03-06'
    );
    const response = await worker.fetch(request, createMockEnv(), createMockCtx());

    // Should NOT be 400 (it may be 200 with empty flights from mock)
    expect(response.status).toBe(200);
  });

  it('should accept the max range boundary of today plus 3 days (FlightStats horizon)', async () => {
    const worker = (await import('../index')).default;
    const request = new Request(
      'https://worker.test/flights?origin=MAD&destination=PMI&date=2026-03-09'
    );
    const response = await worker.fetch(request, createMockEnv(), createMockCtx());

    expect(response.status).toBe(200);
  });

  it('should reject today plus 4 days so the caller can use the route-search fallback', async () => {
    const worker = (await import('../index')).default;
    const request = new Request(
      'https://worker.test/flights?origin=MAD&destination=PMI&date=2026-03-10'
    );
    const response = await worker.fetch(request, createMockEnv(), createMockCtx());

    expect(response.status).toBe(400);
    const body = await response.json() as { error: string };
    expect(body.error).toContain('Date must be between 2026-03-06 and 2026-03-09');
  });
});

describe('CORS headers', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 6));
  });

  it('OPTIONS response should use specific origin instead of wildcard', async () => {
    const worker = (await import('../index')).default;
    const request = new Request('https://worker.test/flights', {
      method: 'OPTIONS',
    });
    const response = await worker.fetch(request, createMockEnv(), createMockCtx());

    expect(response.headers.get('Access-Control-Allow-Origin')).toBe('https://89transfers.com');
    expect(response.headers.get('Vary')).toBe('Origin');
  });

  it('JSON responses from createJsonResponse should use specific origin', () => {
    const response = createJsonResponse({ ok: true });

    expect(response.headers.get('access-control-allow-origin')).toBe('https://89transfers.com');
    expect(response.headers.get('vary')).toBe('Origin');
  });

  it('JSON responses should NOT use wildcard CORS', () => {
    const response = createJsonResponse({ ok: true });

    expect(response.headers.get('access-control-allow-origin')).not.toBe('*');
  });

  it('requires https scheme and single-label subdomain for pages.dev preview origins', () => {
    expect(
      getCorsOrigin(new Request('https://worker.test/flights', { headers: { Origin: 'https://abc-123.v3-team-2025.pages.dev' } }))
    ).toBe('https://abc-123.v3-team-2025.pages.dev');

    expect(
      getCorsOrigin(new Request('https://worker.test/flights', { headers: { Origin: 'http://abc.v3-team-2025.pages.dev' } }))
    ).toBe('https://89transfers.com');

    expect(
      getCorsOrigin(new Request('https://worker.test/flights', { headers: { Origin: 'https://evil.com/.v3-team-2025.pages.dev' } }))
    ).toBe('https://89transfers.com');

    expect(
      getCorsOrigin(new Request('https://worker.test/flights', { headers: { Origin: 'https://a.b.v3-team-2025.pages.dev' } }))
    ).toBe('https://89transfers.com');
  });
});

describe('/refresh-data authentication and error suppression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 2, 6));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('rejects GET /refresh-data with 405 Method Not Allowed', async () => {
    const worker = (await import('../index')).default;
    const res = await worker.fetch(
      new Request('https://worker.test/refresh-data', { method: 'GET' }),
      createMockEnv({ REFRESH_TOKEN: 'secret-token' }),
      createMockCtx()
    );
    expect(res.status).toBe(405);
    expect(refreshAllFlightData).not.toHaveBeenCalled();
  });

  it('returns 503 when REFRESH_TOKEN is not configured', async () => {
    const worker = (await import('../index')).default;
    const res = await worker.fetch(
      new Request('https://worker.test/refresh-data', {
        method: 'POST',
        headers: { Authorization: 'Bearer anything' },
      }),
      createMockEnv(),
      createMockCtx()
    );
    expect(res.status).toBe(503);
    expect(refreshAllFlightData).not.toHaveBeenCalled();
  });

  it('returns 401 for missing or invalid Bearer token on POST /refresh-data', async () => {
    const worker = (await import('../index')).default;
    const env = createMockEnv({ REFRESH_TOKEN: 'secret-token' });

    const missing = await worker.fetch(
      new Request('https://worker.test/refresh-data', { method: 'POST' }),
      env,
      createMockCtx()
    );
    expect(missing.status).toBe(401);

    const wrong = await worker.fetch(
      new Request('https://worker.test/refresh-data', {
        method: 'POST',
        headers: { Authorization: 'Bearer wrong-token' },
      }),
      env,
      createMockCtx()
    );
    expect(wrong.status).toBe(401);

    const queryOnly = await worker.fetch(
      new Request('https://worker.test/refresh-data?token=secret-token', { method: 'POST' }),
      env,
      createMockCtx()
    );
    expect(queryOnly.status).toBe(401);
    expect(refreshAllFlightData).not.toHaveBeenCalled();
  });

  it('allows POST /refresh-data with valid Bearer token', async () => {
    const worker = (await import('../index')).default;
    const res = await worker.fetch(
      new Request('https://worker.test/refresh-data', {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-token' },
      }),
      createMockEnv({ REFRESH_TOKEN: 'secret-token' }),
      createMockCtx()
    );
    expect(res.status).toBe(200);
    expect(refreshAllFlightData).toHaveBeenCalledTimes(1);
  });

  it('suppresses raw error.message on HTTP 500', async () => {
    const worker = (await import('../index')).default;
    vi.mocked(getFlights).mockRejectedValueOnce(new Error('Sensitive KV internal stack detail'));
    const res = await worker.fetch(
      new Request('https://worker.test/flights?origin=MAD&destination=PMI&date=2026-03-06'),
      createMockEnv(),
      createMockCtx()
    );
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Internal server error');
    expect(body.error).not.toContain('Sensitive');
  });
});
