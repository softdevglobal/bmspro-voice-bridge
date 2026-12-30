import assert from 'node:assert/strict';
import test from 'node:test';
import {parseInstructionScript} from '../src/agents/sales/trade/call-script.mjs';
import {salesInstructions} from '../src/agents/sales/trade/tools.mjs';

const LESSON = 'If the person says they are busy or driving, stop and offer to call later.';
const build = script => salesInstructions({available: [], call: {callType: 'intro'}, script});

test('an approved lesson reaches the call instructions as lower priority guidance', () => {
  const text = build(parseInstructionScript({version: 0, lessons: [LESSON]}));
  assert.ok(text.includes(LESSON));
  assert.match(text, /Approved coaching from earlier calls \(lower priority/);
});

test('with no lessons the instructions are unchanged, and unusable lessons are dropped', () => {
  assert.equal(build(parseInstructionScript({version: 0, lessons: []})), build(undefined));
  assert.equal(parseInstructionScript({version: 0, lessons: [42, 'See www.example.com']}), null);
  assert.equal(parseInstructionScript({lessons: Array(8).fill('a'.repeat(1000))}).lessons.length, 6);
});
