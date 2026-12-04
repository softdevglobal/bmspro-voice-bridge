import {randomBytes, timingSafeEqual} from 'node:crypto';
import {originate} from '../../trade/trade-sophie-callback.mjs';

const send = (res, status, body) => { if (!res.destroyed) { res.writeHead(status, {'Content-Type':'application/json','Cache-Control':'no-store'}); res.end(JSON.stringify(body)); } };
const readBody = async req => {
  let body = '';
  for await (const chunk of req.iterator({destroyOnReturn:false})) {
    body += chunk.toString();
    if (Buffer.byteLength(body) > 4096) throw new Error('BODY_TOO_LARGE');
  }
  return JSON.parse(body);
};

/** Only the Command Center Sales worker may submit a scoped outbound test call. */
export function createTradeSalesOutbound({env, backendUrl, hasCapacity, dial = originate}) {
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
  const media = new Map(), attempts = new Map(), results = new Map();
  let dialing = false;
  const authorised = req => { const actual = Buffer.from(req.headers.authorization || ''); return actual.length === expected.length && timingSafeEqual(actual, expected); };
  return {
    take(token) { const entry = media.get(token); media.delete(token); return entry; },
    status(req, res) {
      if (req.method !== 'GET') return send(res, 405, {});
      if (!authorised(req)) return send(res, 401, {});
      const id = new URL(req.url, 'http://localhost').searchParams.get('id');
      if (!/^[a-f0-9]{64}$/.test(id || '')) return send(res, 400, {});
      const result = results.get(id);
      return result ? send(res, 200, {id, ...result}) : send(res, 404, {status:'NOT_FOUND'});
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
      if (attempts.has(body.id)) {
        const previous = results.get(body.id);
        if (previous?.leadId !== body.leadId || previous?.number !== body.number || previous?.callId !== body.callId) return send(res, 409, {});
        return send(res, 200, await attempts.get(body.id));
      }
      if (dialing || !hasCapacity() || attempts.size >= 100) return send(res, 429, {status:'BUSY'});
      dialing = true;
      const attempt = (async () => {
        const token = randomBytes(24).toString('hex');
        media.set(token, {purpose:'sales_trade', route:{mode:'sales-trade', url:url.toString(), token:body.scopeToken, did:callerId}, number:body.number,
          leadId:body.leadId, callId:body.callId, attemptId:body.id, contactName:body.contactName});
        setTimeout(() => media.delete(token), 45_000).unref();
        let code;
        const status = await dial({username, secret:amiSecret, number:body.number.slice(1), did:callerId, token, prefix, report:value => { code = value; }});
        if (status === 'FAILED' || status === 'NO_ANSWER') media.delete(token);
        return {status, code};
      })().catch(() => ({status:'UNKNOWN', code:'SALES_DIAL_UNVERIFIED'})).then(result => {
        results.set(body.id, {leadId:body.leadId, number:body.number, callId:body.callId, ...result});
        return result;
      }).finally(() => { dialing = false; });
      attempts.set(body.id, attempt);
      results.set(body.id, {leadId:body.leadId, number:body.number, callId:body.callId, status:'DIAL_REQUESTED'});
      setTimeout(() => { attempts.delete(body.id); results.delete(body.id); }, 60 * 60_000).unref();
      return send(res, 200, await attempt);
    },
  };
}
