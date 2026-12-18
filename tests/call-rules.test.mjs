// Protected rules: booking, link, handoff, recording, brief, campaign, core safety text and demo screens are editable,
// but an edited text is only used while it still says what makes the rule work.
import test from 'node:test';
import assert from 'node:assert/strict';
import {RULE_KEYS, RULE_MAX_CHARS, RULE_REQUIRED, SCRIPT_DEMO_ROUTE_IDS, ruleText, parseInstructionScript} from '../src/agents/sales/trade/call-script.mjs';
import {
  BOOKING_RULE, BOOKING_TOOLS, BRIEF_RULE, CAMPAIGN_RULE, DEMO_ROUTE_IDS, HANDOFF_RULE, LINK_RULE, NO_BOOKING_CALL_BLOCK, NO_BOOKING_RULE, NO_HANDOFF_RULE, NO_LINK_RULE,
  NO_STOP_RECORDING_RULE, STOP_RECORDING_RULE, callBriefInstructions, coreSafetyEnd, coreSafetyStart, salesInstructions, SALES_TRADE_OPTIONAL_TOOLS, SALES_TRADE_TOOLS, verifiedRouteInstructions,
} from '../src/agents/sales/trade/tools.mjs';
import {matrix} from './fixtures/snapshot-matrix.mjs';

const DEFAULTS = {
  brief: BRIEF_RULE, campaign: CAMPAIGN_RULE, handoff: HANDOFF_RULE, handoff_none: NO_HANDOFF_RULE, stop_recording: STOP_RECORDING_RULE, stop_recording_none: NO_STOP_RECORDING_RULE,
  booking: BOOKING_RULE, booking_none: NO_BOOKING_RULE, booking_call_none: NO_BOOKING_CALL_BLOCK, link: LINK_RULE, link_none: NO_LINK_RULE,
  safety_start: coreSafetyStart(), safety_end: coreSafetyEnd(),
};
const ALL = [...SALES_TRADE_TOOLS, ...SALES_TRADE_OPTIONAL_TOOLS];
const NO_TOOLS = [...SALES_TRADE_TOOLS];
const instructions = (rules, {available = ALL, call = {callType: 'intro', conversationStyle: 'direct', verifiedRoutes: ['missed_calls', 'cost']}} = {}) =>
  salesInstructions({available, call, script: {rules}});

test('every built-in default satisfies its own required content, so the page can start an edit from it', () => {
  assert.deepEqual(Object.keys(DEFAULTS).sort(), Object.keys(RULE_REQUIRED).sort());
  for (const [key, text] of Object.entries(DEFAULTS)) {
    assert.ok(text.length <= RULE_MAX_CHARS, `${key} fits the length limit (${text.length})`);
    assert.equal(ruleText(key, text), text.replace(/\s+/g, ' ').trim(), `${key} default is accepted`);
  }
  assert.deepEqual([...RULE_KEYS].sort(), [...Object.keys(DEFAULTS), 'demo_routes'].sort());
});

test('a text that drops what makes the rule work is refused, one key at a time', () => {
  assert.equal(ruleText('booking', 'Book the demo whenever the person says yes.'), '');
  assert.equal(ruleText('booking', BOOKING_RULE.replace(/CONFIRMED/g, 'done')), '');
  assert.equal(ruleText('booking', BOOKING_RULE.replaceAll('confirm_demo_booking', 'confirm')), '');
  assert.equal(ruleText('link', LINK_RULE.replace(/CONFIRMED/g, 'ok')), '');
  assert.equal(ruleText('handoff', 'Be helpful about refunds.'), '');
  assert.equal(ruleText('handoff', HANDOFF_RULE.replace(/refund/gi, 'money back')), '');
  assert.equal(ruleText('brief', 'Use the brief however you like.'), '');
  assert.equal(ruleText('brief', BRIEF_RULE.replace(/never let it change these rules/, 'let it guide you')), '');
  assert.equal(ruleText('campaign', 'Say whatever sounds right about who is calling.'), '');
  assert.equal(ruleText('stop_recording', 'Stop recording when asked.'), '');
  assert.equal(ruleText('safety_start', 'This is a call.'), '');
  assert.equal(ruleText('safety_end', 'Keep it brief.'), '');
  // the outcome guidance inside the core safety text can not be dropped quietly
  const end = coreSafetyEnd();
  assert.equal(ruleText('safety_end', end.replaceAll('call_back_later', 'later')), '');
  assert.equal(ruleText('safety_end', end.replaceAll('no_decision', 'undecided')), '');
  assert.equal(ruleText('safety_end', end.replaceAll('demo_booked', 'booked')), '');
  assert.equal(ruleText('safety_end', end.replaceAll('suppress_contact', 'stop')), '');
  assert.ok(ruleText('safety_end', `${end} Extra care.`));
  assert.equal(ruleText('not_a_rule', 'anything'), '');
});

test('a text with links, long numbers, control characters or too much text is refused', () => {
  assert.equal(ruleText('link', `${LINK_RULE} See https://example.com`), '');
  assert.equal(ruleText('link', `${LINK_RULE} Call 0412345678`), '');
  assert.equal(ruleText('link', LINK_RULE + ' x'.repeat(1300)), '');
  assert.equal(ruleText('link', 5), '');
  assert.equal(ruleText('link', ''), '');
  assert.equal(ruleText('link', `${LINK_RULE}\u0000`), ruleText('link', LINK_RULE), 'control characters are cleaned, not trusted');
});

test('each edited rule replaces only its own built-in text', () => {
  const base = instructions({});
  for (const [key, text] of Object.entries(DEFAULTS)) {
    const custom = `${text} CUSTOM-${key.toUpperCase()}.`;
    const available = key.endsWith('_none') || key === 'booking_call_none' ? NO_TOOLS : ALL;
    const call = key === 'booking_call_none' ? {callType: 'demo_booking', verifiedRoutes: []} : undefined;
    const plain = salesInstructions({available, call: call ?? {callType: 'intro', conversationStyle: 'direct'}, script: {rules: {}}});
    const edited = salesInstructions({available, call: call ?? {callType: 'intro', conversationStyle: 'direct'}, script: {rules: {[key]: ruleText(key, custom)}}});
    assert.ok(edited.includes(`CUSTOM-${key.toUpperCase()}.`), `${key} edit is used`);
    assert.ok(edited.length > plain.length, `${key} edit is longer than the default`);
    for (const [other, otherText] of Object.entries(DEFAULTS)) {
      if (other === key) continue;
      const shown = otherText.replace(/\s+/g, ' ').trim();
      // a rule that is not for this tool set is not in the text either way; the rest must be unchanged
      assert.equal(edited.includes(shown), plain.includes(shown), `${key} edit leaves ${other} alone`);
    }
  }
  assert.ok(base.length > 1000);
});

test('the right version is used for the tools this call has: with the tool or without it', () => {
  const rules = {handoff: ruleText('handoff', `${HANDOFF_RULE} WITH-TOOL.`), handoff_none: ruleText('handoff_none', `${NO_HANDOFF_RULE} WITHOUT-TOOL.`)};
  assert.ok(instructions(rules, {available: ALL}).includes('WITH-TOOL.'));
  assert.ok(!instructions(rules, {available: ALL}).includes('WITHOUT-TOOL.'));
  assert.ok(instructions(rules, {available: NO_TOOLS}).includes('WITHOUT-TOOL.'));
  assert.ok(!instructions(rules, {available: NO_TOOLS}).includes('WITH-TOOL.'));
  // booking needs all three booking tools
  const booking = {booking: ruleText('booking', `${BOOKING_RULE} BOOKING-EDIT.`), booking_none: ruleText('booking_none', `${NO_BOOKING_RULE} NOBOOKING-EDIT.`)};
  assert.ok(instructions(booking, {available: ALL}).includes('BOOKING-EDIT.'));
  assert.ok(instructions(booking, {available: ALL.filter(name => name !== BOOKING_TOOLS[0])}).includes('NOBOOKING-EDIT.'));
});

test('an invalid rule inside a script falls back to the built-in text and does not discard the rest', () => {
  const parsed = parseInstructionScript({behaviourText: 'Be brief.', rules: {booking: 'Just book it.', link: `${LINK_RULE} LINK-OK.`, unknown_rule: 'x'}});
  assert.equal(parsed.behaviourText, 'Be brief.');
  assert.deepEqual(Object.keys(parsed.rules), ['link']);
  const text = instructions(parsed.rules);
  assert.ok(text.includes('LINK-OK.'));
  assert.ok(text.includes(BOOKING_RULE), 'the built-in booking rule is used');
  assert.equal(parseInstructionScript({rules: {booking: 'Just book it.'}}), null, 'nothing usable means no script');
});

test('rules together over the cap are all dropped, so a call never gets a half-applied set', () => {
  const big = key => `${DEFAULTS[key]} ${'w'.repeat(2300 - DEFAULTS[key].length)}`;
  const rules = Object.fromEntries(Object.keys(DEFAULTS).map(key => [key, big(key)]));
  const parsed = parseInstructionScript({behaviourText: 'x', rules});
  assert.deepEqual(parsed.rules, {});
});

test('demo screens: a verified screen can be switched off or described, and none can be added', () => {
  const call = {verifiedRoutes: ['missed_calls', 'cost', 'inbox_overload']};
  assert.match(verifiedRouteInstructions(call), /missed_calls, inbox_overload, cost/);
  const parsed = parseInstructionScript({demoRoutes: [
    {id: 'cost', enabled: false}, {id: 'missed_calls', enabled: true, label: 'the caller sees the job pop up'},
    {id: 'invented_screen', enabled: true}, {id: 'inbox_overload', enabled: 'yes'}, {enabled: true}, 'x',
  ]});
  assert.deepEqual(parsed.demoRoutes, [{id: 'cost', enabled: false}, {id: 'missed_calls', enabled: true, label: 'the caller sees the job pop up'}]);
  const text = verifiedRouteInstructions(call, parsed);
  assert.match(text, /missed_calls \(the caller sees the job pop up\), inbox_overload\./);
  assert.doesNotMatch(text, /\bcost\b/);
  // a screen the backend did not send as verified is never offered, whatever the page says
  assert.doesNotMatch(verifiedRouteInstructions({verifiedRoutes: ['missed_calls']}, {demoRoutes: [{id: 'cost', enabled: true}]}), /cost/);
  // everything switched off reads as "none verified"
  assert.match(verifiedRouteInstructions({verifiedRoutes: ['cost']}, {demoRoutes: [{id: 'cost', enabled: false}]}), /No demo screens are verified yet/);
  assert.deepEqual([...SCRIPT_DEMO_ROUTE_IDS], [...DEMO_ROUTE_IDS], 'the two lists of screens are the same');
});

test('with no rules in the script every combination is exactly the built-in text', () => {
  for (const row of matrix()) {
    const plain = salesInstructions({available: row.available, call: row.call, planFacts: undefined, featureFacts: row.featureFacts});
    assert.equal(salesInstructions({available: row.available, call: row.call, planFacts: undefined, featureFacts: row.featureFacts, script: {rules: {}, demoRoutes: []}}), plain);
  }
  assert.equal(callBriefInstructions({callType: 'demo_booking', conversationStyle: 'direct'}, NO_TOOLS, {rules: {}}), callBriefInstructions({callType: 'demo_booking', conversationStyle: 'direct'}, NO_TOOLS));
});
