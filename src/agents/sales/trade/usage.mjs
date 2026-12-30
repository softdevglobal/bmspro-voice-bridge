// Sends one sales call's length and token counts to Command Center for its cost record. Numbers only.
const count = value => Number.isInteger(value) && value >= 0 ? value : null;

export async function sendSalesUsage({config, record, usage, fetcher=fetch, log=()=>{}}) {
  if(config?.mode!=='sales-trade'||!config.url||!config.token)return false;
  const built=record.build();
  // Talk time starts when the call was answered; an unanswered call has none.
  const talkSeconds=built.answeredAt?Math.max(0,Math.round((Date.parse(built.endedAt)-Date.parse(built.answeredAt))/1000)):0;
  const url=new URL(config.url);
  url.pathname='/api/ai/mcp/sales/trade/usage';url.search='';url.hash='';
  const body=JSON.stringify({talkSeconds,inputTokens:count(usage?.input_tokens),outputTokens:count(usage?.output_tokens)});
  for(let attempt=0;attempt<3;attempt++){
    try{
      const response=await fetcher(url,{method:'POST',headers:{Authorization:`Bearer ${config.token}`,'Content-Type':'application/json'},body,redirect:'error',signal:AbortSignal.timeout(10000)});
      if(response.ok){
        const saved=(await response.json().catch(()=>null))?.saved===true;
        log(saved?'Sales usage: saved.':'Sales usage: not kept by Command Center.');
        return saved;
      }
      if(response.status<500){log(`Sales usage: not saved; HTTP ${response.status}.`);return false;}
    }catch{/* The same figures again: saving them twice counts once. */}
  }
  log('Sales usage: not saved after three attempts.');
  return false;
}
