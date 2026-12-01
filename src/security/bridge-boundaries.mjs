import {isIP} from 'node:net';
import {timingSafeEqual} from 'node:crypto';

const normalizePeer = value => typeof value === 'string' && value.startsWith('::ffff:') ? value.slice(7) : value;
const loopback = new Set(['127.0.0.1', '::1']);

/** Asterisk is a private service peer, never a browser or a forwarded IP header. */
export function createMediaAccessPolicy(env = process.env) {
  const peers = (env.BMSPRO_MEDIA_ALLOWED_PEERS || '127.0.0.1,::1').split(',').map(x => normalizePeer(x.trim()));
  if (!peers.length || peers.some(peer => !isIP(peer) || peer === '0.0.0.0' || peer === '::'))
    throw new Error('BMSPRO_MEDIA_ALLOWED_PEERS must contain exact peer IP addresses.');
  const token = env.BMSPRO_MEDIA_TOKEN?.trim();
  if ((token !== undefined && (token.length < 32 || /[\r\n]/.test(token))) ||
      (peers.some(peer => !loopback.has(peer)) && !token))
    throw new Error('Non-loopback media peers require a dedicated BMSPRO_MEDIA_TOKEN of at least 32 characters.');
  return req => {
    if (req.headers.origin !== undefined || !peers.includes(normalizePeer(req.socket?.remoteAddress))) return false;
    if (!token) return true;
    const actual = Buffer.from(req.headers['x-bmspro-media-token'] || '');
    const expected = Buffer.from(token);
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  };
}

/** Bounded token bucket; state belongs to one session, never shared between tenants. */
export function createRateBudget({rate, burst, now = Date.now}) {
  let remaining = burst, updated = now();
  return amount => {
    const current = now();
    remaining = Math.min(burst, remaining + Math.max(0, current - updated) * rate / 1000);
    updated = current;
    if (!Number.isFinite(amount) || amount < 0 || amount > remaining) return false;
    remaining -= amount;
    return true;
  };
}

export function boundedInteger(env, name, fallback, min, max) {
  const value = Number(env[name] ?? fallback);
  if (!Number.isInteger(value) || value < min || value > max) throw new Error(`${name} must be an integer from ${min} to ${max}.`);
  return value;
}

export const localTranscriptsEnabled = (env = process.env) => env.BMSPRO_TRANSCRIPTS_ENABLED === 'true';
