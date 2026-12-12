import { NextResponse } from 'next/server';
import { isAuthorizedRequest } from '@/lib/auth';
import {
  createParkingRepository,
  getStorageServerErrorMessage,
} from '@/lib/storage';
import {
  validateCreateParkingPayload,
  validateUpdateParkingPayload,
} from '@/lib/validation';

export const dynamic = 'force-dynamic';

function unauthorizedResponse() {
  return NextResponse.json(
    { error: 'Unauthorized: invalid or missing TapPark access token.' },
    { status: 401 },
  );
}

async function readJsonBody(request: Request): Promise<{ ok: true; data: unknown } | { ok: false }> {
  try {
    const data: unknown = await request.json();
    return { ok: true, data };
  } catch {
    return { ok: false };
  }
}

export async function GET(request: Request) {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  try {
    const repo = createParkingRepository();
    const state = await repo.getState();
    return NextResponse.json({ state });
  } catch (error) {
    console.error('GET /api/parking failed:', error);
    return NextResponse.json(
      { error: getStorageServerErrorMessage(error, 'Failed to load parking state.') },
      { status: 500 },
    );
  }
}

export async function POST(request: Request) {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const validation = validateCreateParkingPayload(parsedBody.data);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  try {
    const repo = createParkingRepository();
    const result = await repo.saveNewSpot(validation.data);
    return NextResponse.json(
      { state: result.state, staleIgnored: result.staleIgnored },
      { status: result.staleIgnored ? 200 : 201 },
    );
  } catch (error) {
    console.error('POST /api/parking failed:', error);
    return NextResponse.json(
      { error: getStorageServerErrorMessage(error, 'Failed to save parking location.') },
      { status: 500 },
    );
  }
}

export async function PATCH(request: Request) {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  const parsedBody = await readJsonBody(request);
  if (!parsedBody.ok) {
    return NextResponse.json({ error: 'Invalid JSON request body.' }, { status: 400 });
  }

  const validation = validateUpdateParkingPayload(parsedBody.data);
  if (!validation.ok) {
    return NextResponse.json({ error: validation.error }, { status: 400 });
  }

  try {
    const repo = createParkingRepository();
    const state = await repo.updateCurrentSpot(validation.data);
    if (!state) {
      return NextResponse.json(
        { error: 'No active parking spot found to update.' },
        { status: 404 },
      );
    }
    return NextResponse.json({ state });
  } catch (error) {
    console.error('PATCH /api/parking failed:', error);
    return NextResponse.json(
      { error: getStorageServerErrorMessage(error, 'Failed to update parking spot.') },
      { status: 500 },
    );
  }
}

export async function DELETE(request: Request) {
  if (!isAuthorizedRequest(request)) {
    return unauthorizedResponse();
  }

  try {
    const repo = createParkingRepository();
    const state = await repo.clearCurrentSpot();
    return NextResponse.json({ state });
  } catch (error) {
    console.error('DELETE /api/parking failed:', error);
    return NextResponse.json(
      { error: getStorageServerErrorMessage(error, 'Failed to clear parking spot.') },
      { status: 500 },
    );
  }
}
