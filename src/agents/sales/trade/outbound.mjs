import {createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {dirname, resolve} from 'node:path';
import {originate} from '../../trade/trade-sophie-callback.mjs';
import {knownSalesCallType} from './greeting.mjs';
import {parseScript, scriptsEnabled} from './call-script.mjs';

const RECEIPT_TTL_MS = 24 * 60 * 60_000;
const ID = /^[a-f0-9]{64}$/;
const numberHash = (key, number) => createHmac('sha256', key).update(number).digest('hex');

/**
 * Receipts of Sales dial attempts, kept in a private file so they survive a bridge restart for a day. Each holds
 * the plan id, lead id, call id, a keyed hash of the number (never the number or the name), the result, its code and
 * when it was recorded. A receipt that was still dialling when the bridge stopped is loaded as UNKNOWN
 * (BRIDGE_RESTARTED_DURING_DIAL): the phone may or may not have rung, so the plan is never dialled again and a
 * person sets its outcome in Trade Sales. set() returns false when the file could not be written.
 */
export function createSalesReceipts({file, now = Date.now}) {
  const path = resolve(file);
  const receipts = new Map();
  // Completed media timing remains available for the recording history for 90 days, but only when Command Center said
  // recording is approved for the call. Otherwise a receipt is kept for the usual day and holds no recording details.
  const live = receipt => receipt && now() - receipt.at <= (receipt.endedAt && receipt.recordingAllowed ? 90 * RECEIPT_TTL_MS : RECEIPT_TTL_MS) ? receipt : undefined;
  const save = () => {
    try {
      for (const [id, receipt] of receipts) if (!live(receipt)) receipts.delete(id);
      mkdirSync(dirname(path), {recursive:true, mode:0o700});
      const temporary = `${path}.${process.pid}.tmp`;
      writeFileSync(temporary, JSON.stringify({version:1, receipts:Object.fromEntries(receipts)}), {mode:0o600});
      renameSync(temporary, path);
      return true;
    } catch {
      console.warn('[sales] Dial receipts could not be saved');
      return false;
    }
  };
  let restarted = false;
  try {
    const stored = JSON.parse(readFileSync(path, 'utf8'))?.receipts ?? {};
    for (const [id, receipt] of Object.entries(stored)) {
      if (!ID.test(id) || typeof receipt?.at !== 'number' || !live(receipt)) continue;
      if (receipt.status === 'DIAL_REQUESTED') restarted = true;
      receipts.set(id, receipt.status === 'DIAL_REQUESTED' ? {...receipt, status:'UNKNOWN', code:'BRIDGE_RESTARTED_DURING_DIAL'} : receipt);
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') console.warn('[sales] Dial receipts could not be read; starting without them');
  }
  if (restarted) save();
  return {
    get: id => live(receipts.get(id)),
    set(id, receipt) { receipts.set(id, {...receipt, at:now()}); return save(); },
    delete(id) { receipts.delete(id); save(); },
    /** Receipts recorded within the last `ms`. */
    recent: ms => [...receipts.values()].filter(receipt => now() - receipt.at <= ms).length,
  };
}

const send = (res, status, body) => { if (!res.destroyed) { res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(body)); } };
const readBody = async req => {
  let body = '';
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    body += chunk.toString();
    if (Buffer.byteLength(body) > 4096) throw new Error('BODY_TOO_LARGE');
  }
  return JSON.parse(body);
};

/**
 * Only the Command Center Sales worker may submit a scoped outbound call. Every attempt is recorded in the
 * receipts file (BMSPRO_SALES_TRADE_RECEIPTS_FILE, default ./state/sales-trade-receipts.json) before it is
 * dialled, and a plan id with a receipt is never dialled again, also after a restart.
 */
export function createTradeSalesOutbound({env, backendUrl, hasCapacity, dial = originate, prepareSession, prepareGreeting, receiptsFile, now = Date.now}) {
  if (env.BMSPRO_SALES_TRADE_OUTBOUND_ENABLED !== 'true') return null;
  const secret = env.BMSPRO_SALES_TRADE_CONTROL_SECRET?.trim() || '';
  const callerId = env.BMSPRO_SALES_TRADE_CALLER_ID?.trim() || '';
  const username = env.BMSPRO_CALLBACK_AMI_USER?.trim() || '';
  const amiSecret = env.BMSPRO_CALLBACK_AMI_SECRET?.trim() || '';
  const prefix = env.BMSPRO_SALES_TRADE_DIAL_PREFIX?.trim() || '';
  if (secret.length < 32 || secret === env.BMSPRO_BRIDGE_SECRET?.trim() || secret === env.BMSPRO_TRADE_BRIDGE_SECRET?.trim() || secret === env.BMSPRO_ONBOARDING_BRIDGE_SECRET?.trim() ||
      !/^\+?\d{6,15}$/.test(callerId) || !username || !amiSecret || /[\r\n]/.test(username + amiSecret) || !/^\d{0,6}$/.test(prefix))
    throw new Error('Configure separate Sales control secret, outbound caller ID and Asterisk AMI credentials.');
  const expected = Buffer.from(`Bearer ${secret}`);
  const configuredSalesUrl = env.BMSPRO_SALES_TRADE_MCP_URL?.trim();
  const url = new URL(configuredSalesUrl || backendUrl);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.username || url.password || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback && env.BMSPRO_ALLOW_HTTP_FOR_LOCAL_TEST === 'true')) ||
      (configuredSalesUrl && !/^\/api\/ai\/mcp\/sales\/trade\/?$/.test(url.pathname)))
    throw new Error('Sales MCP URL must use HTTPS, or explicitly enabled loopback HTTP for testing, and end in /api/ai/mcp/sales/trade.');
  url.pathname = '/api/ai/mcp/sales/trade/'; url.search = ''; url.hash = '';
  const receipts = createSalesReceipts({file:receiptsFile || env.BMSPRO_SALES_TRADE_RECEIPTS_FILE?.trim() || './state/sales-trade-receipts.json', now});
  const media = new Map(), inflight = new Map();
  let dialing = false;
  const authorised = req => { const actual = Buffer.from(req.headers.authorization || ''); return actual.length === expected.length && timingSafeEqual(actual, expected); };
  return {
    take(token) { const entry = media.get(token); media.delete(token); return entry; },
    mediaStarted(id, callId) {
      const receipt = receipts.get(id);
      if (receipt?.callId === callId) receipts.set(id, {...receipt, callerId, dialPrefix:prefix, answeredAt:now()});
    },
    mediaEnded(id, callId) {
      const receipt = receipts.get(id);
      if (receipt?.callId === callId && receipt.answeredAt) receipts.set(id, {...receipt, endedAt:now()});
    },
    /**
     * The person asked to stop recording and Command Center confirmed it. From now on the status answer carries no
     * recording details for this call (no times, caller ID or number hash), so nothing can be used to look its audio up.
     * The audio itself sits in the phone system; Command Center asks staff to remove it.
     */
    recordingDeclined(id, callId) {
      const receipt = receipts.get(id);
      if (receipt?.callId === callId && !receipt.recordingDeclined) receipts.set(id, {...receipt, recordingDeclined:true});
    },
    status(req, res) {
      if (req.method !== 'GET') return send(res, 405, {});
      if (!authorised(req)) return send(res, 401, {});
      const id = new URL(req.url, 'http://localhost').searchParams.get('id');
      if (!ID.test(id || '')) return send(res, 400, {});
      const receipt = receipts.get(id);
      return receipt ? send(res, 200, {id, status:receipt.status, code:receipt.code ?? null, ...(receipt.recordingDeclined ? {recordingDeclined:true} : receipt.endedAt && receipt.recordingAllowed ? {recordingContext:{leadId:receipt.leadId, callId:receipt.callId, numberHash:receipt.numberHash, callerId:receipt.callerId, dialPrefix:receipt.dialPrefix, answeredAt:receipt.answeredAt, endedAt:receipt.endedAt}} : {})}) : send(res, 404, {status:'NOT_FOUND'});
    },
    async handle(req, res) {
      if (req.method !== 'POST') return send(res, 405, {});
      if (!authorised(req)) return send(res, 401, {});
      let body;
      try { body = await readBody(req); } catch { return send(res, 400, {}); }
      if (!/^[a-f0-9]{64}$/.test(body?.id || '') || !/^[a-f0-9]{64}$/.test(body?.leadId || '') ||
          !/^[0-9a-f-]{36}$/i.test(body?.callId || '') || !/^\+61[23478]\d{8}$/.test(body?.number || '') ||
          typeof body?.scopeToken !== 'string' || body.scopeToken.length < 80 || body.scopeToken.length > 4096 ||
          typeof body?.contactName !== 'string' || body.contactName.length > 120) return send(res, 400, {});
      // The last-mile check: Command Center names the latest moment this call may be placed. A request without one is
      // refused, so an older backend cannot dial without the check.
      const dispatchBy = typeof body?.dispatchBy === 'string' ? Date.parse(body.dispatchBy) : NaN;
      if (!Number.isFinite(dispatchBy)) return send(res, 400, {code:'DISPATCH_WINDOW_REQUIRED'});
      const previous = receipts.get(body.id);
      if (previous) {
        if (previous.leadId !== body.leadId || previous.numberHash !== numberHash(secret, body.number) || previous.callId !== body.callId) return send(res, 409, {});
        // The same request again, also after a restart: never dial twice; answer with what is known.
        return send(res, 200, inflight.has(body.id) ? await inflight.get(body.id) : {status:previous.status, code:previous.code ?? null});
      }
      // Only a new dial is held to the deadline; asking again about a call already known (above) is always answered.
      if (now() > dispatchBy) return send(res, 409, {status:'REJECTED', code:'DISPATCH_WINDOW_PASSED'});
      if (dialing || !hasCapacity() || receipts.recent(60 * 60_000) >= 100) return send(res, 429, {status:'BUSY'});
      // recordingAllowed is true only when the backend says so; a missing or any other value means no recording details are kept.
      const receipt = {leadId:body.leadId, numberHash:numberHash(secret, body.number), callId:body.callId, recordingAllowed:body.recording === true};
      // No receipt, no dial: a call the bridge could not account for after a restart is never placed.
      if (!receipts.set(body.id, {...receipt, status:'DIAL_REQUESTED', code:null})) {
        receipts.delete(body.id);
        return send(res, 429, {status:'BUSY', code:'RECEIPTS_UNAVAILABLE'});
      }
      dialing = true;
      const attempt = (async () => {
        const token = randomBytes(24).toString('hex');
        // Only the short opening travels in the dial request (this endpoint accepts at most 4096 bytes). Re-checked here; invalid or off means the standard greeting.
        const script = scriptsEnabled(env) ? parseScript(body.script) : null;
        const route={mode:'sales-trade', url:url.toString(), token:body.scopeToken, did:callerId,
          leadId:body.leadId, callerNumber:body.number, contactName:body.contactName,
          callType:knownSalesCallType(body.callType), script};
        let preparedSession;
        if (prepareSession) {
          try { preparedSession=await prepareSession(route); }
          catch { return {status:'FAILED',code:'SALES_MCP_UNAVAILABLE'}; }
        }
        let preparedGreetingAudio;
        if (prepareGreeting) {
          try { preparedGreetingAudio=await prepareGreeting(route); }
          catch { /* Keep the existing live greeting if pre-rendering is unavailable. */ }
        }
        const entry={purpose:'sales_trade', route, preparedSession, preparedGreetingAudio, number:body.number,
          leadId:body.leadId, callId:body.callId, attemptId:body.id, contactName:body.contactName,
          // Optional and never trusted as free text: only a known call type is kept, anything else means the standard greeting.
          callType:knownSalesCallType(body.callType),
          script};
        media.set(token,entry);
        setTimeout(() => {if(media.get(token)===entry){media.delete(token);void preparedSession?.close();}},45_000).unref();
        let code;
        let status;
        try { status = await dial({username, secret:amiSecret, number:body.number.slice(1), did:callerId, token, prefix, report:(value, reason) => {
          const numericReason = /^\d{1,3}$/.test(reason ?? '') ? reason : null;
          code = value === 'PBX_ORIGINATE_FAILED' && numericReason ? `PBX_ORIGINATE_FAILED_REASON_${numericReason}` : value;
          if (value === 'PBX_ORIGINATE_FAILED') console.warn('[sales] Asterisk originate failed', {reason: numericReason ?? 'unavailable'});
        }}); }
        catch (error) { media.delete(token); await preparedSession?.close(); throw error; }
        if (status === 'FAILED' || status === 'NO_ANSWER') {media.delete(token);await preparedSession?.close();}
        // Only reported when the backend sent a script: true when it was accepted, false when it was rejected or switched off (then the standard greeting is used).
        return body.script === undefined ? {status, code} : {status, code, scriptApplied:Boolean(script)};
      })().catch(() => ({status:'UNKNOWN', code:'SALES_DIAL_UNVERIFIED'})).then(result => {
        // Kept in memory even if the file cannot be written; the dial's answer still goes back to the worker.
        receipts.set(body.id, {...receipt, ...receipts.get(body.id), status:result.status, code:result.code ?? null});
        return result;
      }).finally(() => { dialing = false; inflight.delete(body.id); });
      inflight.set(body.id, attempt);
      return send(res, 200, await attempt);
    },
  };
}
