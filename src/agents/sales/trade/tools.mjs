import {Client} from '@modelcontextprotocol/sdk/client/index.js';
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js';

export const SALES_TRADE_TOOLS = Object.freeze(['get_lead_context','save_qualification','record_call_outcome','get_next_action','schedule_follow_up','suppress_contact']);
// Used when Command Center offers it (approved Super RAG sales knowledge); calls still work without it.
export const SALES_TRADE_OPTIONAL_TOOLS = Object.freeze(['search_sales_knowledge']);
const KNOWLEDGE_RULE='For questions about BMS Pro Trade plans, prices, features or terms, call search_sales_knowledge and answer only from the passages it returns. If it finds nothing or is unavailable, say you will check and offer a follow-up from a person. Never invent prices, discounts, offers or capabilities.';
const NO_KNOWLEDGE_RULE='No approved sales knowledge or offers are connected yet: do not quote prices, terms or specific capabilities.';
const decode = result => {
  const value = JSON.parse(result.content?.filter(item => item.type === 'text').map(item => item.text).join('\n') || 'null');
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid Sales tool result.');
  return result.isError ? {status:'REJECTED', ...value} : value;
};

export async function openTradeSalesSession(config) {
  if (config.mode !== 'sales-trade' || !/^\+61[23478]\d{8}$/.test(config.callerNumber || '') || !/^[a-f0-9]{64}$/.test(config.leadId || ''))
    throw new Error('Invalid outbound Sales call binding.');
  const transport = new StreamableHTTPClientTransport(new URL(config.url), {requestInit:{headers:{Authorization:`Bearer ${config.token}`},redirect:'error'},
    fetch:(url,init)=>fetch(url,{...init,redirect:'error',signal:init?.signal?AbortSignal.any([init.signal,AbortSignal.timeout(60000)]):AbortSignal.timeout(60000)}),
    reconnectionOptions:{maxRetries:0,initialReconnectionDelay:1000,maxReconnectionDelay:1000,reconnectionDelayGrowFactor:1}});
  const client = new Client({name:'bmspro-voice-sales-trade',version:'1.0.0'},{capabilities:{}});
  client.onerror=()=>{};
  let closed=false;
  const close=async()=>{if(!closed){closed=true;await client.close().catch(()=>{});}};
  try {
    await client.connect(transport,{timeout:15000});
    const listed=await client.listTools({},{timeout:15000});
    const inventory=new Map(listed.tools.map(tool=>[tool.name,tool]));
    for(const name of SALES_TRADE_TOOLS)if(!inventory.has(name))throw new Error(`Missing Sales tool: ${name}`);
    const available=Object.freeze([...SALES_TRADE_TOOLS,...SALES_TRADE_OPTIONAL_TOOLS.filter(name=>inventory.has(name))]);
    const context=decode(await client.callTool({name:'get_lead_context',arguments:{}},undefined,{timeout:15000}));
    if(context.status!=='OK'||context.lead?.id!==config.leadId||context.lead?.product!=='trade'||context.lead?.phone!==config.callerNumber)
      throw new Error('Sales lead or outbound number changed.');
    const instructions=`You are Sophie, the BMS Pro Trade AI sales assistant on an authorised test call. Ask for the intended contact before discussing lead details. If the person is unavailable, end the sales conversation. If they ask not to be called again or confirm a wrong number, call suppress_contact immediately and stop persuasion; if it fails, stop outreach and tell staff to check. ${available.includes('search_sales_knowledge')?KNOWLEDGE_RULE:NO_KNOWLEDGE_RULE} Do not ask for payment details or passwords. Use the scoped tools only for this lead. Read the current version before writes. Save only confirmed qualification and observed outcomes. Schedule a follow-up only after explicit agreement, and never claim it is saved before CONFIRMED. An uncertain tool result requires checking the saved record, never inventing success. Keep the conversation brief.`;
    return {config,profile:{businessId:config.leadId,timezone:context.lead.timezone},close,voiceInstructions:instructions,backendInstructions:instructions,
      greeting:`Introduce yourself as Sophie, the AI sales assistant from BMS Pro Trade, and ask to speak with ${JSON.stringify(config.contactName||'the intended contact')}. Do not discuss the lead with anyone else.`,
      tools:available.map(name=>({type:'function',name,description:inventory.get(name).description,parameters:inventory.get(name).inputSchema,strict:false})),
      async call(name,args){if(closed||!available.includes(name)||!args||typeof args!=='object'||Array.isArray(args))return {status:'REJECTED',message:'Tool unavailable.'};
        try{return decode(await client.callTool({name,arguments:args},undefined,{timeout:40000}));}
        catch{return {status:'UNAVAILABLE',message:'Sales result could not be verified. Check the record before retrying.'};}}
    };
  }catch(error){await close();throw error;}
}
