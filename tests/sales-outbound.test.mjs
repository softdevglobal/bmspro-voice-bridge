import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {mkdtempSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTradeSalesOutbound} from '../src/agents/sales/trade/outbound.mjs';

const receiptsPath = () => join(mkdtempSync(join(tmpdir(), 'sales-receipts-')), 'state', 'receipts.json');

const secret='sales-control-test-secret-123456789012';
const input={id:'a'.repeat(64),leadId:'b'.repeat(64),callId:'180d0d8f-4e19-43a1-b274-dd88a238b8e3',number:'+61412345678',contactName:'Test Contact',scopeToken:'signed.'.padEnd(100,'x')};
test('Sales outbound is disabled without explicit flag',()=>{
  assert.equal(createTradeSalesOutbound({env:{},backendUrl:'https://example.com/api',hasCapacity:()=>true}),null);
});
test('authenticated Sales dispatch uses one AMI dial and one call-scoped media ticket',async t=>{
  let dials=0,mediaToken;
  const service=createTradeSalesOutbound({env:{BMSPRO_SALES_TRADE_OUTBOUND_ENABLED:'true',BMSPRO_SALES_TRADE_CONTROL_SECRET:secret,
    BMSPRO_SALES_TRADE_CALLER_ID:'61400000001',BMSPRO_CALLBACK_AMI_USER:'ami',BMSPRO_CALLBACK_AMI_SECRET:'ami-secret'},
    backendUrl:'https://example.com/api',hasCapacity:()=>true,receiptsFile:receiptsPath(),dial:async args=>{dials++;mediaToken=args.token;assert.equal(args.number,'61412345678');assert.equal(args.did,'61400000001');return 'ANSWERED';}});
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

const env={BMSPRO_SALES_TRADE_OUTBOUND_ENABLED:'true',BMSPRO_SALES_TRADE_CONTROL_SECRET:secret,
  BMSPRO_SALES_TRADE_CALLER_ID:'61400000001',BMSPRO_CALLBACK_AMI_USER:'ami',BMSPRO_CALLBACK_AMI_SECRET:'ami-secret'};
async function serve(t,options){
  const service=createTradeSalesOutbound({env,backendUrl:'https://example.com/api',hasCapacity:()=>true,...options});
  const server=http.createServer((req,res)=>req.url?.startsWith('/status?')?service.status(req,res):service.handle(req,res));
  server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const url=`http://127.0.0.1:${server.address().port}`;
  return {
    send:body=>fetch(url,{method:'POST',headers:{authorization:`Bearer ${secret}`,'content-type':'application/json'},body:JSON.stringify(body)}),
    status:async id=>{const response=await fetch(`${url}/status?id=${id}`,{headers:{authorization:`Bearer ${secret}`}});return {code:response.status,body:await response.json()};},
  };
}

test('a dial receipt survives a restart, and the same plan is never dialled twice',async t=>{
  const file=receiptsPath();
  let dials=0;
  const first=await serve(t,{receiptsFile:file,dial:async()=>{dials++;return 'NO_ANSWER';}});
  assert.deepEqual(await (await first.send(input)).json(),{status:'NO_ANSWER'});
  const restarted=await serve(t,{receiptsFile:file,dial:async()=>{dials++;return 'ANSWERED';}});
  assert.deepEqual((await restarted.status(input.id)).body,{id:input.id,status:'NO_ANSWER',code:null});
  assert.deepEqual(await (await restarted.send(input)).json(),{status:'NO_ANSWER',code:null},'answered from the receipt');
  assert.equal((await restarted.send({...input,number:'+61499999999'})).status,409);
  assert.equal(dials,1);
  // The file holds ids, a keyed hash and codes only: never the number, the name or the scope token.
  const raw=readFileSync(file,'utf8');
  for(const value of ['61412345678','Test Contact',input.scopeToken]) assert.equal(raw.includes(value),false);
  assert.equal(statSync(file).mode&0o777,0o600);
});

test('a dial still in progress when the bridge stopped is unknown after the restart and is not dialled again',async t=>{
  const file=receiptsPath();
  let release,dials=0;
  const first=await serve(t,{receiptsFile:file,dial:()=>{dials++;return new Promise(resolve=>{release=resolve;});}});
  const pending=first.send(input);
  while(!release) await new Promise(resolve=>setTimeout(resolve,5));
  assert.deepEqual((await first.status(input.id)).body,{id:input.id,status:'DIAL_REQUESTED',code:null});
  // The bridge restarts while the phone may be ringing.
  const restarted=await serve(t,{receiptsFile:file,dial:async()=>{dials++;return 'ANSWERED';}});
  assert.deepEqual((await restarted.status(input.id)).body,{id:input.id,status:'UNKNOWN',code:'BRIDGE_RESTARTED_DURING_DIAL'});
  assert.deepEqual(await (await restarted.send(input)).json(),{status:'UNKNOWN',code:'BRIDGE_RESTARTED_DURING_DIAL'});
  assert.equal(dials,1);
  release('ANSWERED');
  await (await pending).json();
});

test('receipts expire after a day, and no dial is placed when its receipt cannot be saved',async t=>{
  const file=receiptsPath();
  let clock=Date.parse('2026-12-07T00:00:00Z');
  const first=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=>'ANSWERED'});
  await first.send(input);
  clock+=25*60*60_000;
  const later=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=>'ANSWERED'});
  assert.equal((await later.status(input.id)).code,404);

  const blocker=join(mkdtempSync(join(tmpdir(),'sales-receipts-')),'not-a-folder');
  writeFileSync(blocker,'');
  let dials=0;
  const broken=await serve(t,{receiptsFile:join(blocker,'receipts.json'),dial:async()=>{dials++;return 'ANSWERED';}});
  const refused=await broken.send(input);
  assert.deepEqual([refused.status,await refused.json()],[429,{status:'BUSY',code:'RECEIPTS_UNAVAILABLE'}]);
  assert.equal(dials,0);
  assert.equal((await broken.status(input.id)).code,404);
});


test('recording timing is bound to a Sales call and survives restart beyond one day', async t => {
  const file=receiptsPath(); let clock=100000;
  const first=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=> 'ANSWERED'});
  await first.send(input);
  // Access the same service through a separate instance to simulate recorded call lifecycle.
  const service=createTradeSalesOutbound({env,backendUrl:'https://example.com/api',hasCapacity:()=>true,receiptsFile:file,now:()=>clock});
  service.mediaStarted(input.id,'wrong-call');
  assert.equal(JSON.parse(readFileSync(file,'utf8')).receipts[input.id].answeredAt,undefined);
  service.mediaStarted(input.id,input.callId); clock+=20000;
  service.mediaEnded(input.id,input.callId);
  clock+=25*60*60_000;
  const later=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=>{throw new Error('must not redial');}});
  const status=await later.status(input.id);
  assert.equal(status.body.recordingContext.callId,input.callId);
  assert.equal(status.body.recordingContext.answeredAt,100000);
  assert.equal(status.body.recordingContext.endedAt,120000);
  assert.equal(JSON.stringify(status.body).includes(input.number),false);
});
