/**
 * Cloudflare Access check. Cloudflare signs every request that passes Access
 * with a JWT in the `Cf-Access-Jwt-Assertion` header; verifying it means a
 * request that reaches the container without going through Cloudflare (for
 * example from another container on the `web` network) is rejected.
 *
 * Two kinds of caller pass Access (#68):
 * - a person who signed in through the browser: the JWT carries `email`;
 * - a script or agent with a Cloudflare Access service token (it sends
 *   `CF-Access-Client-Id` and `CF-Access-Client-Secret` to Cloudflare, which
 *   swaps them for a JWT): the JWT carries `common_name` (the Client ID) and
 *   no email.
 * Both are verified the same way (signature, issuer, audience) and get the
 * same access; only the caller label in the logs differs.
 */
import type { FastifyReply, FastifyRequest } from 'fastify';
import { createRemoteJWKSet, jwtVerify, type JWTPayload, type JWTVerifyGetKey } from 'jose';
import type { AccessConfig } from './config.js';

export const ACCESS_HEADER = 'cf-access-jwt-assertion';

/** Paths that skip the check: the container health check only. */
const PUBLIC_PATHS = new Set(['/api/health']);

declare module 'fastify' {
  interface FastifyRequest {
    /** Who made the request: `user:<email>`, `service:<client id>`, or `local` when the Access check is off. */
    caller?: string;
  }
}

export function remoteKeys(cfg: AccessConfig): JWTVerifyGetKey {
  return createRemoteJWKSet(new URL(`https://${cfg.teamDomain}/cdn-cgi/access/certs`));
}

/** The caller label for a verified Access JWT. */
export function callerOf(payload: JWTPayload): string {
  const email = typeof payload.email === 'string' ? payload.email : '';
  if (email) return `user:${email}`;
  const commonName = typeof payload.common_name === 'string' ? payload.common_name : '';
  if (commonName) return `service:${commonName}`;
  return 'unknown';
}

/**
 * Returns a Fastify onRequest hook that rejects /api requests without a valid
 * Access JWT. Static files (the React app shell) are not data and are served
 * without it; Cloudflare Access still guards them at the edge.
 */
export function accessGuard(cfg: AccessConfig, keys: JWTVerifyGetKey = remoteKeys(cfg)) {
  const issuer = `https://${cfg.teamDomain}`;
  return async function checkAccess(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const path = req.url.split('?')[0] ?? '';
    if (!(path === '/api' || path.startsWith('/api/')) || PUBLIC_PATHS.has(path)) return;

    const token = req.headers[ACCESS_HEADER];
    if (typeof token !== 'string' || token.length === 0) {
      return reply.code(401).send({ error: 'unauthorized', message: 'Missing Cloudflare Access token.' });
    }
    try {
      const { payload } = await jwtVerify(token, keys, { issuer, audience: cfg.audience });
      req.caller = callerOf(payload);
    } catch (err) {
      req.log.warn({ err: (err as Error).message }, 'Rejected request with invalid Access token');
      return reply.code(401).send({ error: 'unauthorized', message: 'Invalid Cloudflare Access token.' });
    }
  };
}

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Returns a Fastify onResponse hook that logs every /api write with who made
 * it (#68), so changes made by a script or agent can be told apart from Bob's.
 */
export function writeLogger() {
  return async function logWrite(req: FastifyRequest, reply: FastifyReply): Promise<void> {
    const path = req.url.split('?')[0] ?? '';
    if (READ_METHODS.has(req.method) || !path.startsWith('/api/')) return;
    req.log.info({ caller: req.caller ?? 'local', method: req.method, path, status: reply.statusCode }, 'API write');
  };
}
