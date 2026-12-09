import { timingSafeEqual } from 'node:crypto';

export const TOKEN_HEADER_NAME = 'x-tappark-token';

/**
 * Compares a candidate token against TAPPARK_SECRET_TOKEN in constant time.
 * Fails closed when the server secret is missing or blank.
 */
export function verifySecretToken(
  candidate: string | null | undefined,
  expectedOverride?: string,
): boolean {
  const expected = (expectedOverride ?? process.env.TAPPARK_SECRET_TOKEN ?? '').trim();
  const actual = (candidate ?? '').trim();

  if (!expected || !actual) {
    return false;
  }

  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(actual, 'utf8');

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return timingSafeEqual(expectedBuf, actualBuf);
}

/**
 * Extracts the private access token from the incoming request headers.
 */
export function extractRequestToken(request: Request): string | null {
  const value = request.headers.get(TOKEN_HEADER_NAME);
  if (!value) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/**
 * Returns true if the request carries a valid TapPark access token.
 */
export function isAuthorizedRequest(request: Request): boolean {
  return verifySecretToken(extractRequestToken(request));
}
