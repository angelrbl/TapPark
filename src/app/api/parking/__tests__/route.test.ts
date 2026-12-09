import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockBackendHolder } = vi.hoisted(() => ({
  mockBackendHolder: {
    backend: null as null | import('@/lib/storage').MemoryParkingBackend,
  },
}));

vi.mock('@/lib/storage', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/storage')>();
  mockBackendHolder.backend = new actual.MemoryParkingBackend();
  return {
    ...actual,
    createParkingRepository: () => {
      if (!mockBackendHolder.backend) {
        mockBackendHolder.backend = new actual.MemoryParkingBackend();
      }
      return actual.createParkingRepository(mockBackendHolder.backend);
    },
  };
});

import { DELETE, GET, PATCH, POST } from '../route';
import { POST as UNDO_POST } from '../undo/route';
import { EMPTY_PARKING_STATE } from '@/lib/storage';

const TEST_TOKEN = 'test-secret-token-xyz';

function authedRequest(url: string, init: RequestInit = {}) {
  return new Request(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      'x-tappark-token': TEST_TOKEN,
      ...(init.headers ?? {}),
    },
  });
}

describe('/api/parking route handlers', () => {
  beforeEach(async () => {
    process.env.TAPPARK_SECRET_TOKEN = TEST_TOKEN;
    await mockBackendHolder.backend?.writeState(EMPTY_PARKING_STATE);
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await GET(new Request('http://localhost/api/parking'));
    expect(res.status).toBe(401);
  });

  it('rejects malformed coordinates with 400', async () => {
    const res = await POST(
      authedRequest('http://localhost/api/parking', {
        method: 'POST',
        body: JSON.stringify({ lat: 120, lng: 10 }),
      }),
    );
    expect(res.status).toBe(400);
  });

  it('supports full park -> edit notes -> overwrite -> undo -> clear lifecycle', async () => {
    const create1 = await POST(
      authedRequest('http://localhost/api/parking', {
        method: 'POST',
        body: JSON.stringify({
          lat: 40.4168,
          lng: -3.7038,
          accuracyMeters: 10,
          notes: 'Street parking',
        }),
      }),
    );
    expect(create1.status).toBe(201);

    const create2 = await POST(
      authedRequest('http://localhost/api/parking', {
        method: 'POST',
        body: JSON.stringify({
          lat: null,
          lng: null,
          notes: 'Underground spot',
        }),
      }),
    );
    expect(create2.status).toBe(201);

    const patchRes = await PATCH(
      authedRequest('http://localhost/api/parking', {
        method: 'PATCH',
        body: JSON.stringify({ floor: 'B2', spotNumber: '42' }),
      }),
    );
    expect(patchRes.status).toBe(200);
    const patchedJson = (await patchRes.json()) as {
      state: { current: { floor: string; spotNumber: string } };
    };
    expect(patchedJson.state.current.floor).toBe('B2');
    expect(patchedJson.state.current.spotNumber).toBe('42');

    const undoRes = await UNDO_POST(
      authedRequest('http://localhost/api/parking/undo', { method: 'POST' }),
    );
    expect(undoRes.status).toBe(200);
    const undoJson = (await undoRes.json()) as {
      state: { current: { notes: string } };
    };
    expect(undoJson.state.current.notes).toBe('Street parking');

    const delRes = await DELETE(
      authedRequest('http://localhost/api/parking', { method: 'DELETE' }),
    );
    expect(delRes.status).toBe(200);
    const delJson = (await delRes.json()) as {
      state: { current: null; previous: { notes: string } };
    };
    expect(delJson.state.current).toBeNull();
    expect(delJson.state.previous.notes).toBe('Street parking');
  });
});
