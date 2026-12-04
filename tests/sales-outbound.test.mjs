import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {createTradeSalesOutbound} from '../src/agents/sales/trade/outbound.mjs';

const secret='sales-control-test-secret-123456789012';
const input={id:'a'.repeat(64),leadId:'b'.repeat(64),callId:'180d0d8f-4e19-43a1-b274-dd88a238b8e3',number:'+61412345678',contactName:'Test Contact',scopeToken:'signed.'.padEnd(100,'x')};
test('Sales outbound is disabled without explicit flag',()=>{
  assert.equal(createTradeSalesOutbound({env:{},backendUrl:'https://example.com/api',hasCapacity:()=>true}),null);
});
test('authenticated Sales dispatch uses one AMI dial and one call-scoped media ticket',async t=>{
  let dials=0,mediaToken;
  const service=createTradeSalesOutbound({env:{BMSPRO_SALES_TRADE_OUTBOUND_ENABLED:'true',BMSPRO_SALES_TRADE_CONTROL_SECRET:secret,
    BMSPRO_SALES_TRADE_CALLER_ID:'61400000001',BMSPRO_CALLBACK_AMI_USER:'ami',BMSPRO_CALLBACK_AMI_SECRET:'ami-secret'},
    backendUrl:'https://example.com/api',hasCapacity:()=>true,dial:async args=>{dials++;mediaToken=args.token;assert.equal(args.number,'61412345678');assert.equal(args.did,'61400000001');return 'ANSWERED';}});
  const server=http.createServer((req,res)=>req.url?.startsWith('/status?')?service.status(req,res):service.handle(req,res));
  server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>new Promise(resolve=>server.close(resolve)));
  const url=`http://127.0.0.1:${server.address().port}`;
  const send=(body,authorization=`Bearer ${secret}`)=>fetch(url,{method:'POST',headers:{authorization,'content-type':'application/json'},body:JSON.stringify(body)});
  assert.equal((await send(input,'Bearer wrong')).status,401);
  assert.equal((await send(input)).status,200);
  assert.equal(dials,1);
  assert.equal((await send({...input,number:'+61499999999'})).status,409);
  const ticket=service.take(mediaToken);
  assert.equal(ticket.route.mode,'sales-trade');
  assert.equal(ticket.route.token,input.scopeToken);
  assert.equal(ticket.route.url,'https://example.com/api/ai/mcp/sales/trade/');
  assert.equal(ticket.leadId,input.leadId);
  assert.equal(service.take(mediaToken),undefined);
  const status=await fetch(`${url}/status?id=${input.id}`,{headers:{authorization:`Bearer ${secret}`}});
  assert.equal((await status.json()).status,'ANSWERED');
});
test('Sales MCP can use a separate loopback Command Center tunnel',()=>{
  const env={BMSPRO_SALES_TRADE_OUTBOUND_ENABLED:'true',BMSPRO_SALES_TRADE_CONTROL_SECRET:secret,
    BMSPRO_SALES_TRADE_CALLER_ID:'61400000001',BMSPRO_CALLBACK_AMI_USER:'ami',BMSPRO_CALLBACK_AMI_SECRET:'ami-secret',
    BMSPRO_SALES_TRADE_MCP_URL:'http://127.0.0.1:15050/api/ai/mcp/sales/trade/',BMSPRO_ALLOW_HTTP_FOR_LOCAL_TEST:'true'};
  const service=createTradeSalesOutbound({env,backendUrl:'https://example.com/api',hasCapacity:()=>true});
  assert.ok(service);
  assert.throws(()=>createTradeSalesOutbound({env:{...env,BMSPRO_ALLOW_HTTP_FOR_LOCAL_TEST:'false'},backendUrl:'https://example.com/api',hasCapacity:()=>true}),/Sales MCP URL/);
});
