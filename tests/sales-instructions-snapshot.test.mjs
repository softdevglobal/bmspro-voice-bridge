// With no script, Tinara's greeting and full instructions must be byte-for-byte what they were before Call scripts existed.
// The fixture holds SHA-256 hashes taken BEFORE the change (tests/fixtures/sales-instructions-snapshots.json).
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {matrix, hash} from './fixtures/snapshot-matrix.mjs';
import {salesInstructions} from '../src/agents/sales/trade/tools.mjs';
import {salesGreeting} from '../src/agents/sales/trade/greeting.mjs';

const snapshot = JSON.parse(readFileSync(new URL('./fixtures/sales-instructions-snapshots.json', import.meta.url), 'utf8'));

test('instructions without a script are unchanged for every call type, style, tool set, memory, route and facts combination', () => {
  let count = 0;
  for (const row of matrix()) {
    const actual = hash(salesInstructions({available: row.available, call: row.call, planFacts: undefined, featureFacts: row.featureFacts}));
    assert.equal(actual, snapshot.instructions[row.key], `instructions changed for ${row.key}`);
    count++;
  }
  assert.equal(count, Object.keys(snapshot.instructions).length);
});

test('an empty or null script is the same as no script', () => {
  for (const row of matrix()) {
    const base = salesInstructions({available: row.available, call: row.call, planFacts: undefined, featureFacts: row.featureFacts});
    assert.equal(salesInstructions({available: row.available, call: row.call, planFacts: undefined, featureFacts: row.featureFacts, script: null}), base);
    assert.equal(salesInstructions({available: row.available, call: row.call, planFacts: undefined, featureFacts: row.featureFacts, script: {behaviourText: '  ', styleText: {}}}), base);
  }
});

test('greetings without a script are unchanged', () => {
  for (const callType of [undefined, 'intro', 'callback', 'demo_followup', 'nope']) for (const contactName of [undefined, 'Sam Smith'])
    assert.equal(salesGreeting({contactName, callType}), snapshot.greetings[`${callType ?? '-'}|${contactName ?? '-'}`]);
});
