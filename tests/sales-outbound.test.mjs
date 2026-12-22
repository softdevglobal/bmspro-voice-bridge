import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import {mkdtempSync, readFileSync, statSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createTradeSalesOutbound} from '../src/agents/sales/trade/outbound.mjs';

const receiptsPath = () => join(mkdtempSync(join(tmpdir(), 'sales-receipts-')), 'state', 'receipts.json');

const secret='sales-control-test-secret-123456789012';
const input={id:'a'.repeat(64),leadId:'b'.repeat(64),callId:'180d0d8f-4e19-43a1-b274-dd88a238b8e3',number:'+61412345678',contactName:'Test Contact',scopeToken:'signed.'.padEnd(100,'x'),dispatchBy:'2999-01-01T00:00:00.000Z',recording:true};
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
test('Sales MCP is ready before dial and a rejected token never rings the customer',async t=>{
  const order=[];
  const prepared={close:async()=>order.push('close')};
  const first=await serve(t,{receiptsFile:receiptsPath(),prepareSession:async route=>{
    order.push('prepare');assert.equal(route.callerNumber,input.number);return prepared;
  },dial:async()=>{order.push('dial');return 'NO_ANSWER';}});
  assert.equal((await (await first.send(input)).json()).status,'NO_ANSWER');
  assert.deepEqual(order,['prepare','dial','close']);
  let dialled=false;
  const second=await serve(t,{receiptsFile:receiptsPath(),prepareSession:async()=>{throw new Error('MCP 401');},
    dial:async()=>{dialled=true;return 'ANSWERED';}});
  const response=await (await second.send({...input,id:'c'.repeat(64)})).json();
  assert.deepEqual(response,{status:'FAILED',code:'SALES_MCP_UNAVAILABLE'});
  assert.equal(dialled,false);
});
test('Sales opening audio is prepared before dialing and carried into the answered media call',async t=>{
  const order=[];let token;
  const audio=Buffer.from([0x11,0x22]);
  const service=createTradeSalesOutbound({env,backendUrl:'https://example.com/api',hasCapacity:()=>true,
    receiptsFile:receiptsPath(),prepareSession:async()=>({close:async()=>{}}),
    prepareGreeting:async route=>{order.push('greeting');assert.equal(route.contactName,input.contactName);return audio;},
    dial:async args=>{order.push('dial');token=args.token;return 'ANSWERED';}});
  const server=http.createServer((req,res)=>service.handle(req,res));
  server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const response=await fetch(`http://127.0.0.1:${server.address().port}`,{method:'POST',
    headers:{authorization:`Bearer ${secret}`,'content-type':'application/json'},body:JSON.stringify(input)});
  assert.equal((await response.json()).status,'ANSWERED');
  assert.deepEqual(order,['greeting','dial']);
  assert.deepEqual(service.take(token).preparedGreetingAudio,audio);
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
  // Windows has no owner-only file mode, so the permission can only be checked elsewhere.
  if(process.platform!=='win32') assert.equal(statSync(file).mode&0o777,0o600);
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

test('after the person declines recording, the status answer carries no recording details', async t => {
  const file=receiptsPath(); let clock=100000;
  const first=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=> 'ANSWERED'});
  await first.send(input);
  const service=createTradeSalesOutbound({env,backendUrl:'https://example.com/api',hasCapacity:()=>true,receiptsFile:file,now:()=>clock});
  service.mediaStarted(input.id,input.callId); clock+=20000;
  service.recordingDeclined(input.id,'wrong-call');
  service.recordingDeclined(input.id,input.callId);
  service.mediaEnded(input.id,input.callId);
  const later=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=>{throw new Error('must not redial');}});
  const {body}=await later.status(input.id);
  assert.equal(body.status,'ANSWERED');
  assert.equal(body.recordingDeclined,true);
  assert.equal(body.recordingContext,undefined);
  for(const value of [input.number,'callerId','answeredAt','numberHash'])assert.equal(JSON.stringify(body).includes(value),false,value);
});

test('the bridge refuses a dial with no deadline or a deadline that has passed, and never dials it', async t => {
  let dials=0,clock=Date.parse('2026-12-07T00:00:00Z');
  const service=await serve(t,{receiptsFile:receiptsPath(),now:()=>clock,dial:async()=>{dials++;return 'ANSWERED';}});
  const {dispatchBy,...without}=input;
  const missing=await service.send(without);
  assert.deepEqual([missing.status,await missing.json()],[400,{code:'DISPATCH_WINDOW_REQUIRED'}]);
  const late=await service.send({...input,dispatchBy:new Date(clock-1000).toISOString()});
  assert.deepEqual([late.status,await late.json()],[409,{status:'REJECTED',code:'DISPATCH_WINDOW_PASSED'}]);
  assert.equal((await service.send({...input,dispatchBy:'soon'})).status,400);
  assert.equal(dials,0);
  assert.equal((await service.status(input.id)).code,404,'no receipt for a call that was never placed');
  const ok=await service.send({...input,dispatchBy:new Date(clock+1000).toISOString()});
  assert.equal(ok.status,200);
  assert.equal(dials,1);
  // The same request again after the deadline is still answered from the receipt, and never dials twice.
  clock+=60_000;
  assert.equal((await service.send({...input,dispatchBy:new Date(clock-30_000).toISOString()})).status,200);
  assert.equal(dials,1);
});

test('without approval to record, the bridge keeps no recording details and only a day of receipt', async t => {
  for(const recording of [false,undefined,'true',1]){
    const file=receiptsPath(); let clock=Date.parse('2026-12-07T00:00:00Z');
    const first=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=> 'ANSWERED'});
    const {recording:_ignored,...rest}=input;
    await first.send(recording===undefined?rest:{...rest,recording});
    const service=createTradeSalesOutbound({env,backendUrl:'https://example.com/api',hasCapacity:()=>true,receiptsFile:file,now:()=>clock});
    service.mediaStarted(input.id,input.callId); clock+=20000;
    service.mediaEnded(input.id,input.callId);
    const now=await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=>{throw new Error('must not redial');}});
    const body=(await now.status(input.id)).body;
    assert.equal(body.status,'ANSWERED',String(recording));
    assert.equal(body.recordingContext,undefined,String(recording));
    clock+=25*60*60_000;
    assert.equal((await (await serve(t,{receiptsFile:file,now:()=>clock,dial:async()=>'ANSWERED'})).status(input.id)).code,404,'gone after a day');
  }
});

// ---- editable call scripts: only the short opening travels in the dial request ------------------------------------------------

const SCRIPT={version:5,opening:'Hello, Tinara here, an AI assistant from BMS Pro Trade{callbackPhrase}. {ask}',askForContact:true};
async function dialWith(t,{flag,script,includeScript=true}){
  let mediaToken;
  const service=createTradeSalesOutbound({env:{...env,...(flag?{SALES_CALL_SCRIPTS_ENABLED:'true'}:{})},backendUrl:'https://example.com/api',hasCapacity:()=>true,receiptsFile:receiptsPath(),
    dial:async args=>{mediaToken=args.token;return 'ANSWERED';}});
  const server=http.createServer((req,res)=>service.handle(req,res));
  server.listen(0,'127.0.0.1');await new Promise(resolve=>server.once('listening',resolve));
  t.after(()=>{server.closeAllConnections();return new Promise(resolve=>server.close(resolve));});
  const body={...input,callType:'callback',...(includeScript?{script}:{})};
  const response=await fetch(`http://127.0.0.1:${server.address().port}`,{method:'POST',headers:{authorization:`Bearer ${secret}`,'content-type':'application/json'},body:JSON.stringify(body)});
  return {status:response.status,body:await response.json(),ticket:service.take(mediaToken)};
}

test('a valid script is kept with the call and reported as applied',async t=>{
  const result=await dialWith(t,{flag:true,script:SCRIPT});
  assert.equal(result.status,200);
  assert.deepEqual(result.body,{status:'ANSWERED',scriptApplied:true});
  assert.deepEqual(result.ticket.script,{version:5,opening:SCRIPT.opening,askForContact:true});
  assert.equal(result.ticket.callType,'callback');
});

test('an invalid script is dropped and reported as not applied; the call still goes ahead',async t=>{
  for(const script of [{version:1,opening:'Hi there, nothing about AI'},{version:1,opening:'Tinara, an AI from BMS Pro Trade "quoted" {ask}'},'nonsense',[],{opening:5}]){
    const result=await dialWith(t,{flag:true,script});
    assert.equal(result.status,200);
    assert.deepEqual(result.body,{status:'ANSWERED',scriptApplied:false});
    assert.equal(result.ticket.script,null);
    assert.equal(result.ticket.purpose,'sales_trade');
  }
});

test('with the flag off a script is ignored and reported as not applied',async t=>{
  const result=await dialWith(t,{flag:false,script:SCRIPT});
  assert.deepEqual(result.body,{status:'ANSWERED',scriptApplied:false});
  assert.equal(result.ticket.script,null);
});

test('without a script the dial answer has no scriptApplied, exactly as before',async t=>{
  for(const flag of [true,false]){
    const result=await dialWith(t,{flag,includeScript:false});
    assert.deepEqual(result.body,{status:'ANSWERED'});
    assert.equal(result.ticket.script,null);
  }
});
