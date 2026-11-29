// Response and request-body helpers.

import type { ErrorResponse, SyncErrorCode } from '../../src/core/syncProtocol.ts';

const STATUS: Record<SyncErrorCode, number> = {
  not_found: 404,
  bad_request: 400,
  invalid_progress: 400,
  conflict: 409,
  too_large: 413,
  unsupported_media_type: 415,
  method_not_allowed: 405,
  rate_limited: 429,
  forbidden: 403,
  unavailable: 503,
};

/** JSON that is never cached, never sniffed as another type, and never sent on as a referrer. */
export function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      ...extra,
    },
  });
}

export function fail(error: SyncErrorCode, extra: Record<string, string> = {}): Response {
  return json({ error } satisfies ErrorResponse, STATUS[error], extra);
}

export type Body = { ok: true; value: unknown } | { ok: false; response: Response };

/**
 * Reads a JSON request body of at most `maxBytes`, counting as it streams so an oversized body is
 * dropped without being buffered. Anything that isn't JSON content, UTF-8, or parseable is refused.
 */
export async function readJson(request: Request, maxBytes: number): Promise<Body> {
  if (!(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) {
    return { ok: false, response: fail('unsupported_media_type') };
  }
  const declared = Number(request.headers.get('Content-Length'));
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, response: fail('too_large') };

  const chunks: Uint8Array[] = [];
  let total = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel().catch(() => undefined);
      return { ok: false, response: fail('too_large') };
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    bytes.set(c, at);
    at += c.byteLength;
  }
  try {
    return { ok: true, value: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) };
  } catch {
    return { ok: false, response: fail('bad_request') };
  }
}
