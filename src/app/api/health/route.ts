import { NextResponse } from 'next/server';
import { resolveStorageBackend } from '@/lib/storage';

export const dynamic = 'force-dynamic';

export async function GET() {
  const hasUpstash = Boolean(
    process.env.UPSTASH_REDIS_REST_URL?.trim() &&
      process.env.UPSTASH_REDIS_REST_TOKEN?.trim(),
  );

  let storage: string = hasUpstash ? 'upstash' : 'local-dev';
  if (!hasUpstash && process.env.NODE_ENV === 'production') {
    storage = 'misconfigured';
  } else {
    try {
      storage = resolveStorageBackend().kind;
    } catch {
      storage = 'misconfigured';
    }
  }

  return NextResponse.json({
    ok: storage !== 'misconfigured',
    storage,
  });
}
