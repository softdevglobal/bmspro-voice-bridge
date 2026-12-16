// Lets Sophie end the call politely, like a receptionist would: after the caller
// has clearly finished, she says a short goodbye and the bridge hangs up once
// that goodbye has finished playing. Handled entirely in the bridge (no backend).

export const END_CALL_TOOL = Object.freeze({
  type: 'function', name: 'end_call', strict: false,
  description: 'End the phone call. Use only when the caller has clearly finished: they said goodbye, thanked you and confirmed nothing else is needed, or asked you to hang up. Never use it mid-task, while a request is still being prepared or saved, because the caller is frustrated, or because of silence. After calling it, say one short goodbye; the call ends once that goodbye has been heard.',
  parameters: {type: 'object', properties: {}, required: [], additionalProperties: false},
});

export const END_CALL_VOICE_RULE =
  'You can end the call. When the caller says goodbye, says they will hang up, or asks you to hang up, give one short warm goodbye and request the backend end the call. ' +
  'Do not keep the caller on the line with extra questions once they are done, and never say you will end the call unless it is being ended. If they still have a question, answer it first.';

export const END_CALL_BACKEND_RULE =
  'Call end_call only when the caller has clearly finished (goodbye, "that is all", or a request to hang up). Never call it in the middle of a booking, while a write is pending, or to end an unfinished conversation. ' +
  'Any confirmed request must already be submitted or explicitly abandoned by the caller first.';

// Sales calls are outbound: Tinara closes the call herself, often before the person says goodbye.
export const SALES_END_CALL_TOOL = Object.freeze({...END_CALL_TOOL,
  description: 'End this sales call. Use it as soon as the conversation is over: after your closing line, a "no", "not a good time", a wrong person, voicemail, an agreed next step, a do-not-call request or a goodbye. Do not wait for the person to say goodbye.',
});
export const SALES_END_CALL_VOICE_RULE =
  'You end this call yourself. As soon as the conversation is over (they say no or not now, it is the wrong person or voicemail, the next step is agreed, they ask not to be called, or they say goodbye), say your closing line out loud and only then request the backend end the call. The closing line says what happens next only when a next step was agreed (for example that the demo link is on its way), never that nothing was arranged, and always ends with a short warm goodbye; never go quiet or let the call end without it, even right after they say yes. Do not wait for them to hang up or to say goodbye. But if their last words were a question or a request, or they are still talking, answer it first and close only after you have answered; never say goodbye in the same reply that answers a question.';
export const SALES_END_CALL_BACKEND_RULE =
  'You end this call yourself. As soon as the conversation is over (a no, not a good time, wrong person, voicemail, agreed next step, do-not-call request or goodbye), save the result with record_call_outcome and then call end_call. Do not wait for the person to say goodbye or hang up, but never call end_call while the last thing the person said is an unanswered question or request, and never before your closing line (what happens next, then a short goodbye) has been said. A confirmed suppress_contact already counts as the saved result.';

export const SALES_ENDING_MESSAGE = 'The call will end now. If you have not said goodbye yet, say one short line such as "Thanks for your time, have a good day." Do not repeat a goodbye you already said, and do not ask anything else.';

// Words that only close a conversation. Hearing these after end_call is no reason to stay on the line.
const CLOSING_WORDS = new Set('a all alright and awesome bye byebye care cheers cool day evening good goodbye great have hmm k later lot mate mm much nice night no nope ok okay one right see so sure take thank thanks that then too very weekend worries ya yeah yep yes you your'.split(' '));

const ENDING_MESSAGE = 'The call will end after your goodbye. Say one short, warm goodbye now (for example "Thanks for calling, have a great day!") and nothing else. If the caller starts speaking again, the hang-up is cancelled and you should help them.';

/**
 * True when a whole caller phrase is only a farewell ("okay, thank you, bye"). The bridge hangs up on
 * these itself, so a call never stays open after the person has said goodbye because the agent
 * did not call end_call (or an earlier hang-up was cancelled).
 */
export function isFarewell(phrase) {
  const words = String(phrase ?? '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || [];
  return words.length > 0 && words.length <= 6 && words.every(word => CLOSING_WORDS.has(word)) &&
    words.some(word => ['bye', 'byebye', 'goodbye'].includes(word));
}

/**
 * Decides when to hang up after end_call: once Sophie's goodbye has played and
 * a short pause has passed. Falls back to a time limit if no goodbye is heard.
 */
export function createHangupController({
  minWaitMs = 1500,            // never hang up sooner than this after the request
  quietAfterSpeechMs = 1200,   // pause after the goodbye finishes
  noGoodbyeTimeoutMs = 5000,   // hang up anyway if no goodbye audio arrives
  maxWaitMs = 15000,           // absolute cap
} = {}) {
  let requestedAt = null, heardGoodbye = false, said = '';
  return {
    get pending() { return requestedAt !== null; },
    request(now, message = ENDING_MESSAGE) {
      if (requestedAt === null) { requestedAt = now; heardGoodbye = false; said = ''; }
      return {status: 'ENDING', message};
    },
    /** The caller spoke again: stay on the line. Returns true if a hang-up was cancelled. */
    cancel() {
      const was = requestedAt !== null;
      requestedAt = null; heardGoodbye = false;
      return was;
    },
    /**
     * Sales calls: a "bye, thanks" back keeps the hang-up; anything more cancels it.
     * Takes the caller's transcript fragments. Returns true if a hang-up was cancelled.
     */
    callerSaid(fragment) {
      if (requestedAt === null) return false;
      said += fragment;
      // The last word may still be arriving ("by" then "e"), so count only finished words.
      const finished = said.toLowerCase().replace(/[\p{L}\p{N}]+$/u, '');
      const other = (finished.match(/[\p{L}\p{N}]+/gu) || []).filter(word => !CLOSING_WORDS.has(word));
      if (other.length < 2 && !/\bwait\b/i.test(said) && !said.includes('?')) return false;
      return this.cancel();
    },
    /** Called every audio tick. Returns true when the bridge should hang up now. */
    shouldHangUp({now, queuedBytes, lastSpeechPlaybackAt}) {
      if (requestedAt === null) return false;
      const elapsed = now - requestedAt;
      if (lastSpeechPlaybackAt > requestedAt) heardGoodbye = true;
      if (elapsed >= maxWaitMs) return true;
      if (elapsed < minWaitMs || queuedBytes > 0) return false;
      if (heardGoodbye) return now - lastSpeechPlaybackAt >= quietAfterSpeechMs;
      return elapsed >= noGoodbyeTimeoutMs;
    },
  };
}
