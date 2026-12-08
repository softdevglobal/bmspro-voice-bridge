// The opening line of a Trade sales call, in one place (the bridge and the agent registry both use it).
// It always names Sophie as an AI, then asks for the intended contact BY NAME and says nothing else about the lead,
// because the person who answered may not be that contact. The call type changes only a harmless phrase: a promised
// call back says so, which is something the contact asked for. Everything else uses the standard line.
export const SALES_CALL_TYPES = Object.freeze(['intro', 'qualification', 'demo_booking', 'demo_followup', 'trial_checkin', 'payment_nudge', 'callback', 'winback']);

/** The call type if it is one we know, otherwise an empty string (the standard greeting). */
export const knownSalesCallType = value => typeof value === 'string' && SALES_CALL_TYPES.includes(value) ? value : '';

export function salesGreeting({contactName, callType} = {}) {
  const who = contactName || 'the intended contact';
  const phrase = knownSalesCallType(callType) === 'callback' ? ', calling you back' : '';
  return `Hi, this is Sophie, the AI sales assistant from BMS Pro Trade${phrase}. May I speak with ${who}?`;
}
