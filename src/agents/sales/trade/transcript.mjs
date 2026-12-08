// Sends observed speech directly after hangup; the model never supplies the transcript.
export async function sendSalesTranscript({outbound, record, fetcher=fetch, log=()=>{}}) {
  if(outbound?.purpose!=='sales_trade'||!outbound.route?.url||!outbound.route?.token)return false;
  const built=record.build();
  const url=new URL(outbound.route.url);
  url.pathname='/api/ai/mcp/sales/trade/transcript';url.search='';url.hash='';
  const body=JSON.stringify({turns:built.transcript,endedAt:built.endedAt});
  for(let attempt=0;attempt<3;attempt++){
    try{
      const response=await fetcher(url,{method:'POST',headers:{Authorization:`Bearer ${outbound.route.token}`,'Content-Type':'application/json'},body,redirect:'error',signal:AbortSignal.timeout(10000)});
      if(response.ok){log('Sales transcript: saved.');return true;}
      if(response.status<500){log(`Sales transcript: not saved; HTTP ${response.status}.`);return false;}
    }catch{/* Retry this same immutable payload, never redial. */}
  }
  log('Sales transcript: not saved after three attempts. Check Command Center transcript storage.');
  return false;
}
