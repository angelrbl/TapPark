import { NextResponse } from 'next/server';
import { resolveStorageBackend, resolveUpstashCredentials } from '@/lib/storage';

export const dynamic = 'force-dynamic';

export async function GET() {
  const hasUpstash = resolveUpstashCredentials() !== null;
  const hasSecret = Boolean(process.env.TAPPARK_SECRET_TOKEN?.trim());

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
    ok: storage !== 'misconfigured' && hasSecret,
    storage,
    hasSecret,
  });
}
