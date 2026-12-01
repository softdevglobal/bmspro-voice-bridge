import test from 'node:test';
import assert from 'node:assert/strict';
import {createMediaAccessPolicy,createRateBudget,boundedInteger,localTranscriptsEnabled} from '../src/security/bridge-boundaries.mjs';

const request=(remoteAddress,headers={})=>({socket:{remoteAddress},headers});
test('media accepts co-hosted Asterisk only, never browser origins or forwarded IP claims',()=>{
  const accepts=createMediaAccessPolicy({});
  for(const ip of ['127.0.0.1','::1','::ffff:127.0.0.1'])assert.equal(accepts(request(ip)),true);
  for(const ip of ['100.88.220.83','203.0.113.1',undefined])
    assert.equal(accepts(request(ip,{'x-forwarded-for':'127.0.0.1'})),false);
  assert.equal(accepts(request('127.0.0.1',{origin:'https://trade.example'})),false);
  assert.equal(accepts(request('127.0.0.1',{origin:'null'})),false);
});
test('remote media requires both an exact peer and a dedicated token',()=>{
  const token='media-only-secret-fixture-1234567890';
  assert.throws(()=>createMediaAccessPolicy({BMSPRO_MEDIA_ALLOWED_PEERS:'100.88.220.83'}));
  const accepts=createMediaAccessPolicy({BMSPRO_MEDIA_ALLOWED_PEERS:'100.88.220.83',BMSPRO_MEDIA_TOKEN:token});
  assert.equal(accepts(request('100.88.220.83',{'x-bmspro-media-token':token})),true);
  assert.equal(accepts(request('100.88.220.83',{'x-bmspro-media-token':'wrong'})),false);
  assert.equal(accepts(request('100.88.220.84',{'x-bmspro-media-token':token})),false);
});
test('media peer configuration rejects wildcards and invalid addresses',()=>{
  for(const peer of ['0.0.0.0','::','*','100.64.0.0/10','localhost','127.0.0.1,'])
    assert.throws(()=>createMediaAccessPolicy({BMSPRO_MEDIA_ALLOWED_PEERS:peer}));
});
test('per-session budgets bound bursts and refill without affecting another session',()=>{
  let time=0;const first=createRateBudget({rate:10,burst:20,now:()=>time});
  const second=createRateBudget({rate:10,burst:20,now:()=>time});
  assert.equal(first(20),true);assert.equal(first(1),false);assert.equal(second(20),true);
  time=500;assert.equal(first(5),true);assert.equal(first(1),false);
  time=100000;assert.equal(first(21),false);assert.equal(first(20),true);
  assert.equal(first(-1),false);assert.equal(first(NaN),false);
});
test('local transcripts are opt-in and resource limits cannot silently become unlimited',()=>{
  for(const value of [undefined,'false','1','TRUE'])assert.equal(localTranscriptsEnabled({BMSPRO_TRANSCRIPTS_ENABLED:value}),false);
  assert.equal(localTranscriptsEnabled({BMSPRO_TRANSCRIPTS_ENABLED:'true'}),true);
  assert.equal(boundedInteger({},'LIMIT',100,10,1000),100);
  for(const value of ['0','-1','Infinity','1.2','oops'])assert.throws(()=>boundedInteger({LIMIT:value},'LIMIT',100,10,1000));
});
