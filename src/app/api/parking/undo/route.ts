import { NextResponse } from 'next/server';
import { isAuthorizedRequest } from '@/lib/auth';
import {
  createParkingRepository,
  getStorageServerErrorMessage,
} from '@/lib/storage';

export const dynamic = 'force-dynamic';

export async function POST(request: Request) {
  if (!isAuthorizedRequest(request)) {
    return NextResponse.json(
      { error: 'Unauthorized: invalid or missing TapPark access token.' },
      { status: 401 },
    );
  }

  try {
    const repo = createParkingRepository();
    const result = await repo.undoLastChange();
    if (!result.restored) {
      return NextResponse.json(
        { error: 'No previous parking spot available to restore.', state: result.state },
        { status: 409 },
      );
    }
    return NextResponse.json({ state: result.state, restored: true });
  } catch (error) {
    console.error('POST /api/parking/undo failed:', error);
    return NextResponse.json(
      {
        error: getStorageServerErrorMessage(
          error,
          'Failed to restore previous parking spot.',
        ),
      },
      { status: 500 },
    );
  }
}
