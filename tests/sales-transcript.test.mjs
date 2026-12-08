import test from 'node:test';
import assert from 'node:assert/strict';
import {sendSalesTranscript} from '../src/agents/sales/trade/transcript.mjs';
import {createCallRecord} from '../src/observability/call-record.mjs';

test('Sales transcript includes customer words and Sophie text, also after a customer hangup',async()=>{
  const record=createCallRecord({callId:'test',now:()=>1000});
  record.event({type:'session.input_transcript.delta',delta:'Please send details.',start_ms:0,end_ms:1000});
  record.event({type:'session.output_transcript.delta',delta:'I can help with that.',start_ms:1200,end_ms:2200});
  record.end('caller disconnected');
  let calls=0;
  assert.equal(await sendSalesTranscript({outbound:{purpose:'sales_trade',route:{url:'https://backend.example/api/ai/mcp/sales/trade/',token:'scoped-token'}},record,fetcher:async(url,init)=>{
    calls++;
    assert.equal(url.pathname,'/api/ai/mcp/sales/trade/transcript');
    assert.equal(init.headers.Authorization,'Bearer scoped-token');
    assert.deepEqual(JSON.parse(init.body).turns.map(t=>[t.speaker,t.text]),[['caller','Please send details.'],['sophie','I can help with that.']]);
    return new Response('{}',{status:200});
  }}),true);
  assert.equal(calls,1);
});
test('transcript delivery retries the same body without leaking speech to logs',async()=>{
  let calls=0,body;const logs=[];
  const ok=await sendSalesTranscript({outbound:{purpose:'sales_trade',route:{url:'https://backend.example',token:'secret'}},record:{build:()=>({transcript:[{speaker:'caller',atMs:0,text:'private words'}],endedAt:'2026-12-08T00:00:00.000Z'})},log:value=>logs.push(value),fetcher:async(url,init)=>{calls++;if(body)assert.equal(init.body,body);body=init.body;return new Response('{}',{status:calls===3?200:503});}});
  assert.equal(ok,true);assert.equal(calls,3);assert.equal(logs.join('').includes('private words'),false);
});
test('business calls do not send a Sales transcript',async()=>{
  assert.equal(await sendSalesTranscript({outbound:{purpose:'missed_call'},record:{build(){throw new Error('must not read');}}}),false);
});
