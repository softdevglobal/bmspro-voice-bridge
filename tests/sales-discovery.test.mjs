// G03 discovery. These check what Tinara is told. Whether she keeps to three questions on a real call needs test calls.
import test from 'node:test';
import assert from 'node:assert/strict';
import {salesInstructions, DISCOVERY_APPROVED, DISCOVERY_BAN, DISCOVERY_RULE} from '../src/agents/sales/trade/tools.mjs';

const call = {callType: 'intro', conversationStyle: 'direct'};

test('discovery stays off until DISCOVERY-V1 is approved', () => {
  assert.equal(DISCOVERY_APPROVED, false);
  const text = salesInstructions({available: [], call});
  assert.ok(text.includes(DISCOVERY_BAN));
  assert.ok(!text.includes(DISCOVERY_RULE));
});

test('switched on, only the blanket ban is replaced, and permission, the limit and the stop rules are given', () => {
  const off = salesInstructions({available: [], call, discovery: false});
  const on = salesInstructions({available: [], call, discovery: true});
  assert.ok(!on.includes('Do not run discovery questions'));
  assert.equal(on, `${off.replace(DISCOVERY_BAN, 'Do not use urgency')} ${DISCOVERY_RULE}`);
  for (const rule of [/ask permission/, /one question at a time/, /at most three/, /answer it before you ask/, /busy or driving/, /stop at once/, /save_qualification/]) assert.match(DISCOVERY_RULE, rule);
});
