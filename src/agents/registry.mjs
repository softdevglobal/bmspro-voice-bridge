// Agent registry: one place that maps a call mode to its agent.
// Each agent opens a call-scoped backend (MCP) session and has a fixed greeting.
import {openBusinessSession} from './black/business-tools.mjs';
import {openOnboardingSession} from './onboarding/onboarding-tools.mjs';
import {openTradeSession, tradeOpeningQuestion} from './trade/trade-tools.mjs';
import {openPinkSession} from './pink/pink-tools.mjs';
import {agentName} from './trade/agent-identity.mjs';
import {openTradeSalesSession} from './sales/trade/tools.mjs';
import {salesGreeting} from './sales/trade/greeting.mjs';

// Modes come from tenant-routing.mjs. Black uses 'receptionist'.
export const AGENT_MODES = Object.freeze(['receptionist', 'trade', 'pink', 'onboarding', 'sales-trade']);

/** Open the backend session for this call's mode. Unknown modes fall back to Black, as before. */
export function openAgentSession(config, timing) {
  if (config.mode === 'sales-trade') return openTradeSalesSession(config);
  if (config.mode === 'sales-trade-unknown') {
    const instructions = 'You are Tinara, the BMS Pro Trade AI sales assistant. The incoming number did not identify a unique customer. Greet the caller and ask how you can help. Do not claim to know their account, call history, price, or product details. You cannot access or save customer records on this call. If they need account help or a callback, explain that the team must verify their details and ask them to contact the sales team through their usual channel. Do not promise a callback or say a request was saved.';
    return {config, tools:[], close:async()=>{}, profile:{timezone:'Australia/Melbourne'}, voiceInstructions:instructions, backendInstructions:instructions};
  }
  if (config.mode === 'onboarding') return openOnboardingSession(config);
  if (config.mode === 'trade') return openTradeSession(config, timing);
  if (config.mode === 'pink') return openPinkSession(config, timing);
  return openBusinessSession(config, timing);
}

const greetingRules =
  'Pronounce Sophie as SOH-fee. Then pause and listen. Do not call a tool before greeting.';
const speak = (sentence, name='Sophie') =>
  `Speak this greeting in English, preserving the complete sentence "My name is ${name}": "${sentence}" ${name === 'Sophie' ? greetingRules : 'Then pause and listen. Do not call a tool before greeting.'}`;

/** The fixed opening line the agent must say for this mode. */
export function openingGreeting(config) {
  if (config.mode === 'sales-trade-unknown') return speak('Hi, thanks for calling BMS Pro Trade. My name is Tinara, the AI sales assistant. How can I help?', 'Tinara');
  if (config.mode === 'sales-trade')
    return speak(config.inbound
      ? `Hi, thanks for calling BMS Pro Trade. My name is Tinara, the AI sales assistant. Is this ${config.contactName || 'the contact'} from ${config.businessName || 'the business'}?`
      : salesGreeting({contactName: config.contactName, callType: config.callType, script: config.script}), 'Tinara');
  if (config.mode === 'onboarding')
    return speak(
      'Hi, thanks for calling BMS Pro. My name is Sophie, your AI assistant. Shall we get your business set up?',
    );
  if (config.mode === 'pink')
    return speak(
      `Hello, thank you for calling ${JSON.stringify(config.businessName)}, ${JSON.stringify(config.branch)}. My name is Sophie, your AI receptionist. How can I help?`,
    );
  if (config.mode === 'trade')
    return speak(
      `Hi, thanks for calling ${JSON.stringify(config.businessName)}. My name is ${agentName(config.agentName)}, your AI receptionist. ${tradeOpeningQuestion(config)}`,
      agentName(config.agentName),
    );
  return speak(
    `Hello, thank you for calling ${JSON.stringify(config.workshop)}, ${JSON.stringify(config.branch)}. My name is Sophie, your AI receptionist. How can I help?`,
  );
}
