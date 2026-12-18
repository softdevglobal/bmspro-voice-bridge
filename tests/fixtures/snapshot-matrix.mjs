// Shared by the generator and the test: every combination whose output must stay identical when there is no script.
import {createHash} from 'node:crypto';
export const CALL_TYPES = [undefined, 'intro', 'qualification', 'demo_booking', 'demo_followup', 'trial_checkin', 'payment_nudge', 'callback', 'winback', 'unknown_type'];
export const STYLES = [undefined, 'direct', 'consultative'];
const ALL = ['get_lead_context','save_qualification','record_call_outcome','get_next_action','schedule_follow_up','suppress_contact','search_sales_knowledge','get_plan_facts','stop_recording','request_human_handoff','send_demo_link','offer_demo_slots','hold_demo_slot','confirm_demo_booking'];
export const TOOLSETS = {all: ALL, base: ALL.slice(0, 6), noBooking: ALL.filter(n => !['offer_demo_slots','hold_demo_slot','confirm_demo_booking'].includes(n)), noLink: ALL.filter(n => n !== 'send_demo_link')};
export const MEMORIES = {none: undefined, some: {summary: 'Asked about quotes.', interests: 'quotes', objections: 'price', nextStep: 'send link', lastCallAt: '2026-01-02T00:00:00Z'}};
export const ROUTES = {none: undefined, some: ['missed_calls', 'cost']};
export const FACTS = {none: undefined, found: {status: 'FOUND', entries: [{title: 'Overview', text: 'It runs a trade business.'}]}};
export const hash = text => createHash('sha256').update(text).digest('hex');
export function* matrix() {
  for (const callType of CALL_TYPES) for (const conversationStyle of STYLES) for (const [tk, available] of Object.entries(TOOLSETS))
    for (const [mk, memory] of Object.entries(MEMORIES)) for (const [rk, verifiedRoutes] of Object.entries(ROUTES)) for (const [fk, featureFacts] of Object.entries(FACTS))
      yield {key: [callType ?? '-', conversationStyle ?? '-', tk, mk, rk, fk].join('|'), available, call: {callType, conversationStyle, memory, verifiedRoutes}, featureFacts};
}
