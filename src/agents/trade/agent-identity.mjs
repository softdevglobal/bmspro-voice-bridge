export const DEFAULT_AGENT_NAME = 'Sophie';
export const DEFAULT_AGENT_VOICE = 'aura-2-asteria-en';
export const AGENT_VOICES = new Set([
  DEFAULT_AGENT_VOICE, 'aura-2-thalia-en', 'aura-2-luna-en',
  'aura-2-apollo-en', 'aura-2-arcas-en', 'aura-2-aries-en', 'aura-2-orion-en', 'aura-2-zeus-en',
]);
export function agentName(value) {
  return typeof value === 'string' && /^[A-Za-z][A-Za-z -]{1,23}$/.test(value.trim())
    ? value.trim() : DEFAULT_AGENT_NAME;
}
export function agentVoice(value) {
  return AGENT_VOICES.has(value) ? value : DEFAULT_AGENT_VOICE;
}
