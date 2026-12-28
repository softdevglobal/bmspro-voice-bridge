/** The backend alone decides whether an incoming number identifies one Sales lead. */
export async function resolveSalesInbound(route, callerNumber, callId, fetcher = fetch) {
  const number = String(callerNumber ?? '').trim().replace(/[\s().-]/g, '');
  if (!/^(?:0[23478]\d{8}|(?:\+?61|0061)[23478]\d{8})$/.test(number)) return {status:'UNKNOWN'};
  const response = await fetcher(route.url, {
    method:'POST', redirect:'error', signal:AbortSignal.timeout(12000),
    headers:{Authorization:`Bearer ${route.secret}`, 'Content-Type':'application/json'},
    body:JSON.stringify({phone:number,callId}),
  });
  if (!response.ok) throw new Error('Sales inbound lookup failed.');
  const result = await response.json();
  if (result?.status === 'UNKNOWN') return {status:'UNKNOWN',phone:number.startsWith('0')&&!number.startsWith('0061')?`+61${number.slice(1)}`:number.startsWith('0061')?`+${number.slice(2)}`:number.startsWith('+')?number:`+${number}`};
  if (result?.status === 'AMBIGUOUS') return {status:'AMBIGUOUS'};
  if (result?.status !== 'MATCHED' || !/^[a-f0-9]{64}$/.test(result.leadId) ||
      !/^\+61[23478]\d{8}$/.test(result.phone) || typeof result.scopeToken !== 'string' ||
      result.scopeToken.length > 4096 || typeof result.contactName !== 'string' ||
      result.contactName.length > 120 || /[\r\n\x00-\x1f]/.test(result.contactName) ||
      typeof result.businessName !== 'string' || result.businessName.length > 160 ||
      /[\r\n\x00-\x1f]/.test(result.businessName))
    throw new Error('Invalid Sales inbound binding.');
  const url = new URL(route.url);
  url.pathname = '/api/ai/mcp/sales/trade/';
  return {status:'MATCHED', config:{mode:'sales-trade', did:route.did, url:url.toString(), token:result.scopeToken,
    leadId:result.leadId, callerNumber:result.phone, contactName:result.contactName, businessName:result.businessName, callType:'callback', inbound:true}};
}
