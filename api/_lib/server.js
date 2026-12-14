// Shared HTTP + Supabase helpers for wallet ownership endpoints (not a deployed function).
// SUPABASE_SERVICE_ROLE_KEY is read only here, server-side, from Vercel environment variables.
import { normalizeDomain } from './wallet-ownership.js';

const BEARER_PATTERN = /^Bearer [A-Za-z0-9._~-]{20,}$/;
const SUPABASE_URL_PATTERN = /^https:\/\/[a-z0-9-]+\.supabase\.co$/;
const SECRET_KEY_PATTERN = /^(?:sb_secret_[A-Za-z0-9_-]{10,}|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+)$/;
const USER_ID_PATTERN = /^[0-9a-f-]{36}$/i;

export function reply(res, status, payload) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(payload));
}

export async function checkedFetch(url, options = {}, timeoutMs = 8000) {
  // redirect: 'error' so a compromised or misconfigured upstream cannot bounce credentials elsewhere.
  return fetch(url, { ...options, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) });
}

/** Common preflight: method, same-origin, body size and JSON parsing. Returns { body } or { error: [status, message] }. */
export function preflight(req, maxBytes) {
  if (req.method !== 'POST') return { error: [405, 'Metodo no permitido.'], allow: 'POST' };
  const origin = req.headers?.origin;
  if (origin) {
    try {
      const site = new URL(origin);
      const host = String(req.headers?.['x-forwarded-host'] || req.headers?.host || '');
      const local = site.hostname === 'localhost' || site.hostname === '127.0.0.1';
      if ((site.protocol !== 'https:' && !local) || site.host !== host) return { error: [403, 'Origen no permitido.'] };
    } catch {
      return { error: [403, 'Origen no permitido.'] };
    }
  }
  if (Number(req.headers?.['content-length'] || 0) > maxBytes) return { error: [413, 'Solicitud demasiado grande.'] };
  let body = req.body;
  try {
    if (Buffer.isBuffer(body)) body = body.toString('utf8');
    if (typeof body === 'string') {
      if (body.length > maxBytes) return { error: [413, 'Solicitud demasiado grande.'] };
      body = JSON.parse(body);
    }
  } catch {
    return { error: [400, 'Solicitud JSON no valida.'] };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: [400, 'Solicitud JSON no valida.'] };
  return { body };
}

export function bearerFrom(req) {
  const authorization = String(req.headers?.authorization || '');
  return BEARER_PATTERN.test(authorization) ? authorization : '';
}

/** Reads server configuration. The service-role key is mandatory and must differ from the publishable key. */
export function serverConfig(env = process.env) {
  const url = String(env.SUPABASE_URL || '').replace(/\/$/, '');
  const publishableKey = String(env.SUPABASE_PUBLISHABLE_KEY || '');
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '');
  if (!SUPABASE_URL_PATTERN.test(url)) return null;
  if (!(publishableKey.startsWith('sb_publishable_') || publishableKey.startsWith('eyJ'))) return null;
  if (!SECRET_KEY_PATTERN.test(serviceKey) || serviceKey === publishableKey) return null;
  return { url, publishableKey, serviceKey };
}

export function serviceHeaders(config, extra = {}) {
  // New sb_secret_ keys are not JWTs: send them only as apikey. Legacy service_role JWTs also go as Bearer.
  const base = { apikey: config.serviceKey, Accept: 'application/json' };
  if (config.serviceKey.startsWith('eyJ')) base.Authorization = 'Bearer ' + config.serviceKey;
  return { ...base, ...extra };
}

export function userHeaders(config, authorization) {
  return { Authorization: authorization, apikey: config.publishableKey, Accept: 'application/json' };
}

/** Validates the caller's Supabase JWT against /auth/v1/user. Returns { id, email } or null when invalid. */
export async function authenticate(config, authorization) {
  const response = await checkedFetch(config.url + '/auth/v1/user', { headers: userHeaders(config, authorization) });
  if (!response.ok) return null;
  const user = await response.json();
  const id = String(user?.id || '');
  if (!USER_ID_PATTERN.test(id)) return null;
  return { id: id.toLowerCase(), email: typeof user?.email === 'string' ? user.email : '' };
}

export const DOMAIN_MISSING_MESSAGE = 'La verificacion de billeteras no esta configurada: falta el dominio de la aplicacion.';

/**
 * Domain embedded in challenges: AYNQORA_APP_DOMAIN when pinned. In production (VERCEL_ENV=production)
 * the pin is mandatory and '' is returned without it; preview/dev fall back to the request host.
 */
export function expectedDomain(req, env = process.env) {
  const pinned = normalizeDomain(env.AYNQORA_APP_DOMAIN);
  if (pinned) return pinned;
  if (env.VERCEL_ENV === 'production') return '';
  return normalizeDomain(req.headers?.['x-forwarded-host'] || req.headers?.host);
}
