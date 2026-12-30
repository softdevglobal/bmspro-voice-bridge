import assert from 'node:assert/strict';
import test from 'node:test';
import {sendSalesUsage} from '../src/agents/sales/trade/usage.mjs';

const config = {mode: 'sales-trade', url: 'https://backend.example.test/api/ai/mcp/sales/trade', token: 'scope'};
const record = {build: () => ({answeredAt: '2026-12-07T00:00:00.000Z', endedAt: '2026-12-07T00:02:00.000Z'})};

test('a sales call reports its talk time and token counts, and nothing else', async () => {
  const sent = [];
  assert.equal(await sendSalesUsage({config, record, usage: {input_tokens: 10, output_tokens: 5}, fetcher: async (url, init) => { sent.push([url.pathname, JSON.parse(init.body)]); return {ok: true, json: async () => ({saved: true})}; }}), true);
  assert.deepEqual(sent, [['/api/ai/mcp/sales/trade/usage', {talkSeconds: 120, inputTokens: 10, outputTokens: 5}]]);
});

test('missing counts are sent as unknown, and other calls send nothing', async () => {
  const sent = [];
  const fetcher = async (url, init) => { sent.push(JSON.parse(init.body)); return {ok: true, json: async () => ({saved: true})}; };
  await sendSalesUsage({config, record, usage: {}, fetcher});
  assert.equal(await sendSalesUsage({config: {...config, mode: 'trade'}, record, usage: {}, fetcher}), false);
  assert.deepEqual(sent, [{talkSeconds: 120, inputTokens: null, outputTokens: null}]);
});
