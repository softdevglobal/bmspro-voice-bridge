import assert from 'node:assert/strict';
import test from 'node:test';
import {OFFER_RULE, SALES_TRADE_OPTIONAL_TOOLS, SALES_TRADE_TOOLS, salesInstructions} from '../src/agents/sales/trade/tools.mjs';

test('the offer tools are allowed, and the offer rule appears only when both are listed', () => {
  for (const name of ['check_offer', 'accept_offer']) assert.ok(SALES_TRADE_OPTIONAL_TOOLS.includes(name), name);
  const without = salesInstructions({available: [...SALES_TRADE_TOOLS]});
  assert.ok(!without.includes(OFFER_RULE));
  assert.ok(salesInstructions({available: [...SALES_TRADE_TOOLS, 'check_offer', 'accept_offer']}).includes(OFFER_RULE));
});
