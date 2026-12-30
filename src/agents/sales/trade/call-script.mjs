// Editable call scripts (Command Center, Sophie Inbox > Call scripts).
// Everything here only ever REPLACES a built-in default when the text is valid. Anything missing or invalid gives null or '',
// and the caller then uses the built-in default, so a bad script can never break or silently change a call.
const BAD_OPENING_CHARS = /["\\\u0000-\u001f]/; // a quote or newline would break the quoted greeting instruction
const PLACEHOLDER = /\{(\w+)\}/g;
const ALLOWED_PLACEHOLDERS = new Set(['contactName', 'callbackPhrase', 'ask']);
const MAX_OPENING_CHARS = 300;
// Same list as DEMO_ROUTE_IDS in tools.mjs (a test keeps them equal). Kept here so this module has no imports.
export const SCRIPT_DEMO_ROUTE_IDS = ['missed_calls','inbox_overload','quote_writing','stale_quotes','overdue_payments','rescheduling','existing_receptionist','existing_software','cost','busy_send_info'];
const MAX_OPENING_BYTES = 900;
const MAX_TEXT = 1500;
const MAX_NOTES = 800;
const MAX_TOTAL_CHARS = 12_000;
const MAX_LESSON = 1200;
const MAX_LESSONS_CHARS = 6000;
const LINK_OR_LONG_NUMBER = /https?:\/\/|www\.|\b\d{8,}\b/i;

// ---- Protected rules -------------------------------------------------------------------------------------------------------
// The rules that used to be fixed (booking, link, handoff, recording, brief, campaign, core safety) are editable, but an edited text is only
// used when it still says what makes the rule work. These patterns are the single source: the backend's copy is generated from here
// (call-script-defaults.ts) and refuses to publish a text that fails them; the bridge checks again and falls back to the built-in text.
const need = (re, message) => ({source: re.source, flags: re.flags, message});
export const RULE_MAX_CHARS = 2500;
export const RULES_TOTAL_MAX_CHARS = 12_000;
export const RULE_REQUIRED = Object.freeze({
  brief: [need(/\bdata\b/i, 'Say the call brief is data.'), need(/things to avoid/i, 'Say to follow its things to avoid.'), need(/never[^.]*\b(?:change|override)\b[^.]*\brules\b/i, 'Say the brief can never change these rules.')],
  campaign: [need(/campaign/i, 'Say to answer from the campaign.'), need(/call brief/i, 'Name the call brief as the source.'), need(/(?:do not|never|don't) guess/i, 'Say never to guess.')],
  handoff: [need(/request_human_handoff/, 'Name the tool request_human_handoff.'), need(/CONFIRMED/, 'Say to speak only after CONFIRMED.'), need(/cancel/i, 'Cover cancelling.'), need(/refund/i, 'Cover refunds.'), need(/discount/i, 'Cover discounts.'), need(/port/i, 'Cover keeping or porting a number.')],
  handoff_none: [need(/cancel/i, 'Cover cancelling.'), need(/refund/i, 'Cover refunds.'), need(/\bperson\b/i, 'Say a person will follow up.')],
  stop_recording: [need(/stop_recording/, 'Name the tool stop_recording.'), need(/CONFIRMED/, 'Say to act only after CONFIRMED.'), need(/end the call/i, 'Say to end the call.')],
  stop_recording_none: [need(/cannot|can't|unable/i, 'Say recording can not be changed.'), need(/\bperson\b/i, 'Offer a person to follow up.')],
  booking: [need(/offer_demo_slots/, 'Name offer_demo_slots.'), need(/hold_demo_slot/, 'Name hold_demo_slot.'), need(/confirm_demo_booking/, 'Name confirm_demo_booking.'), need(/CONFIRMED/, 'Say a demo is booked only when the result is CONFIRMED.'), need(/demo_booked/, 'Name the outcome demo_booked.')],
  booking_none: [need(/cannot|can't|unable/i, 'Say Tinara can not book a demo.'), need(/\bperson\b/i, 'Say a person will follow up.'), need(/demo_booked/, 'Say never to record demo_booked.')],
  booking_call_none: [need(/cannot|can't|unable/i, 'Say Tinara can not book a demo.'), need(/\bperson\b/i, 'Say a person will follow up.')],
  link: [need(/send_demo_link/, 'Name the tool send_demo_link.'), need(/CONFIRMED/, 'Say it was sent only when the result is CONFIRMED.')],
  link_none: [need(/cannot|can't|unable/i, 'Say Tinara can not send a link.'), need(/\bperson\b/i, 'Say a person will send it.')],
  safety_start: [need(/suppress_contact/, 'Name the tool suppress_contact.'), need(/intended contact/i, 'Ask for the intended contact first.'), need(/wrong number/i, 'Cover a wrong number.')],
  safety_end: [need(/record_call_outcome/, 'Name record_call_outcome.'), need(/CONFIRMED/, 'Say never to claim a follow-up is saved before CONFIRMED.'), need(/payment details|passwords/i, 'Say never to ask for payment details or passwords.'),
    // The result groups are what the sales team reads afterwards, so the guidance for each one has to stay.
    need(/\binterested\b/, 'Keep the outcome group interested.'), need(/not_interested/, 'Keep the outcome group not_interested.'), need(/call_back_later/, 'Keep the outcome group call_back_later.'),
    need(/no_decision/, 'Keep the outcome group no_decision.'), need(/demo_booked/, 'Keep the rule for demo_booked.'), need(/suppress_contact/, 'Keep that an opt-out needs suppress_contact.')],
});
export const RULE_KEYS = Object.freeze([...Object.keys(RULE_REQUIRED), 'demo_routes']);
const TEXT_RULE_KEYS = Object.keys(RULE_REQUIRED);

/** One protected rule text, or '' when it is not usable (then the built-in text applies). */
export function ruleText(key, value) {
  const required = RULE_REQUIRED[key];
  const text = setting(value, RULE_MAX_CHARS);
  return required && text && required.every(item => new RegExp(item.source, item.flags).test(text)) ? text : '';
}

export const scriptsEnabled = env => (env ?? process.env).SALES_CALL_SCRIPTS_ENABLED === 'true';

/** The opening from the dial request, or null. Re-checks everything: the bridge never trusts the backend's text blindly. */
export function parseScript(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const opening = typeof raw.opening === 'string' ? raw.opening.trim() : '';
  if (!opening || opening.length > MAX_OPENING_CHARS || Buffer.byteLength(opening) > MAX_OPENING_BYTES || BAD_OPENING_CHARS.test(opening)) return null;
  if (!/Tinara/i.test(opening) || !/\bAI\b/.test(opening) || !/BMS Pro Trade/i.test(opening)) return null;
  for (const [, name] of opening.matchAll(PLACEHOLDER)) if (!ALLOWED_PLACEHOLDERS.has(name)) return null;
  if (opening.includes('{contactName}') && opening.includes('{ask}')) return null; // the name would be said twice
  return {version: Number.isInteger(raw.version) && raw.version >= 0 ? raw.version : 0, opening, askForContact: raw.askForContact !== false};
}

/** The spoken opening. One pass, so text inside a value (such as a contact name) is never expanded again. */
export function renderOpening(script, {contactName, isCallback = false} = {}) {
  if (!script?.opening) return null;
  const who = (typeof contactName === 'string' ? contactName.replace(/["\\\u0000-\u001f{}]/g, '').trim() : '') || 'the intended contact';
  const values = {contactName: who, callbackPhrase: isCallback ? ', calling you back' : '', ask: script.askForContact === false ? '' : `May I speak with ${who}?`};
  const text = script.opening.replace(/\{(contactName|callbackPhrase|ask)\}/g, (_, key) => values[key]).replace(/\s+/g, ' ').trim();
  return text || null;
}

/** One free-text setting: a clean one-line string within the limit, or ''. Empty means "use the default". */
function setting(value, max) {
  if (typeof value !== 'string') return '';
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim();
  return text && text.length <= max && !LINK_OR_LONG_NUMBER.test(text) ? text : '';
}

/**
 * The longer text from the setup-only get_call_script tool. Every field is optional; a field that fails a check is dropped
 * (so that part uses its default). Returns null when nothing usable is left.
 */
export function parseInstructionScript(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const styleText = {};
  for (const key of ['direct', 'consultative']) {
    const text = setting(raw.styleText?.[key], MAX_TEXT);
    if (text) styleText[key] = text;
  }
  const rules = {};
  for (const key of TEXT_RULE_KEYS) {
    const text = ruleText(key, raw.rules?.[key]);
    if (text) rules[key] = text;
  }
  if (Object.values(rules).reduce((sum, text) => sum + text.length, 0) > RULES_TOTAL_MAX_CHARS) for (const key of Object.keys(rules)) delete rules[key];
  // Which verified demo screens may be offered (the page can switch one off or describe it, never add one).
  const demoRoutes = Array.isArray(raw.demoRoutes) ? raw.demoRoutes.slice(0, 20).flatMap(route => {
    const id = typeof route?.id === 'string' ? route.id : '';
    if (!SCRIPT_DEMO_ROUTE_IDS.includes(id) || typeof route.enabled !== 'boolean') return [];
    const label = setting(route.label, 80);
    return [{id, enabled: route.enabled, ...(label ? {label} : {})}];
  }) : [];
  // Approved coaching lessons have their own limit, so they never push out the script.
  let lessonChars = 0;
  const lessons = (Array.isArray(raw.lessons) ? raw.lessons : []).map(item => setting(item, MAX_LESSON))
    .filter(text => text && (lessonChars += text.length) <= MAX_LESSONS_CHARS);
  const result = {
    rules, demoRoutes,
    behaviourText: setting(raw.behaviourText, MAX_TEXT), behaviourNotes: setting(raw.behaviourNotes, MAX_TEXT),
    sharedTone: setting(raw.sharedTone, MAX_NOTES), demoOfferText: setting(raw.demoOfferText, MAX_TEXT),
    structureText: setting(raw.structureText, MAX_TEXT), structureReturningText: setting(raw.structureReturningText, MAX_TEXT),
    styleText, offerDemo: typeof raw.offerDemo === 'boolean' ? raw.offerDemo : null,
    version: Number.isInteger(raw.version) && raw.version >= 0 ? raw.version : 0,
  };
  const total = [result.behaviourText, result.behaviourNotes, result.sharedTone, result.demoOfferText, result.structureText, result.structureReturningText, ...Object.values(styleText)]
    .reduce((sum, text) => sum + text.length, 0);
  if (total > MAX_TOTAL_CHARS) return null;
  if (lessons.length) result.lessons = lessons;
  const hasAnything = total > 0 || result.offerDemo !== null || Object.keys(rules).length > 0 || demoRoutes.length > 0 || lessons.length > 0;
  return hasAnything ? result : null;
}

/** Use the override when it has text, otherwise the built-in default. */
export const pick = (override, fallback) => (typeof override === 'string' && override.trim()) || fallback;
