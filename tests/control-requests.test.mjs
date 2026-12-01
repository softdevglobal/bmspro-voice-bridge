import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,createHmac,randomBytes} from 'node:crypto';
import {createControlVerifier} from '../src/security/control-requests.mjs';
import {Readable} from 'node:stream';
import {createSophieCallback} from '../src/agents/trade/trade-sophie-callback.mjs';

const secret='offline-control-signing-key-1234567890';
const body='{"businessId":"tenant-a","number":"0412345678"}';
const claim=(patch={})=>({v:1,aud:'bmspro-bridge-control',businessId:'tenant-a',method:'POST',path:'/sophie-callback',
  iat:1000,exp:1030,nonce:randomBytes(16).toString('hex'),bodyHash:createHash('sha256').update(body).digest('hex'),...patch});
const request=(payload=claim(),key=secret)=>{
  const encoded=Buffer.from(JSON.stringify(payload)).toString('base64url');
  return {method:'POST',url:'/sophie-callback',headers:{'x-bmspro-control':`${encoded}.${createHmac('sha256',key).update(encoded).digest('hex')}`}};
};
const verifier=options=>createControlVerifier({secret,required:true,now:()=>1000000,...options});

test('signed controls bind exact body, tenant, endpoint and method and reject replay',()=>{
  const verify=verifier();const req=request();
  assert.equal(verify(req,body,'tenant-a'),true);
  assert.equal(verify(req,body,'tenant-a'),false);
  assert.equal(verify(request(),body,'tenant-b'),false);
  assert.equal(verify(request(),body.replace('0412345678','0499999999'),'tenant-a'),false);
  assert.equal(verify({...request(),url:'/sophie-owner-notification'},body,'tenant-a'),false);
  assert.equal(verify({...request(),method:'GET'},body,'tenant-a'),false);
});
test('forged, expired, future, wrong-audience and overlong proofs fail closed',()=>{
  const verify=verifier();
  assert.equal(verify(request(claim(),'a-different-signing-key-1234567890123'),body,'tenant-a'),false);
  for(const patch of [{iat:900,exp:930},{iat:1010,exp:1040},{exp:1100},{aud:'other-bridge'},{v:2},{nonce:'bad'}])
    assert.equal(verify(request(claim(patch)),body,'tenant-a'),false);
  for(const proof of ['bad','x'.repeat(2049),['not','a','string']])
    assert.equal(verify({method:'POST',url:'/sophie-callback',headers:{'x-bmspro-control':proof}},body,'tenant-a'),false);
});
test('migration accepts unsigned only when explicitly not enforced, never a bad signed proof',()=>{
  const unsigned={headers:{}};
  assert.equal(verifier()(unsigned,body,'tenant-a'),false);
  const compatible=verifier({required:false});
  assert.equal(compatible(unsigned,body,'tenant-a'),true);
  assert.equal(compatible(request(claim(),'wrong'),body,'tenant-a'),false);
});
test('replay cache is bounded and expired entries are removed',()=>{
  let time=1000000;const verify=verifier({now:()=>time,maxNonces:1});
  assert.equal(verify(request(),body,'tenant-a'),true);
  assert.equal(verify(request(),body,'tenant-a'),false);
  time=1031000;
  assert.equal(verify(request(claim({iat:1031,exp:1061})),body,'tenant-a'),true);
});

test('callback integration refuses unsigned or altered requests before route lookup or dial',async()=>{
  let routed=0,dialed=0;
  const service=createSophieCallback({env:{BMSPRO_CALLBACK_ENABLED:'true',BMSPRO_CALLBACK_AMI_USER:'fixture',BMSPRO_CALLBACK_AMI_SECRET:'fixture'},
    bridgeSecret:secret,authorizeControl:verifier(),hasCapacity:()=>true,
    resolveRoute:async()=>{routed++;return {mode:'trade',businessId:'tenant-a',callback:{callerId:'0359111403',dialPrefix:''}};},
    dial:async()=>{dialed++;return 'NO_ANSWER';}});
  const input=JSON.stringify({id:'a'.repeat(64),businessId:'tenant-a',did:'0359111403',number:'0412345678'});
  const proof=()=>request(claim({bodyHash:createHash('sha256').update(input).digest('hex')}));
  async function call(raw,headers){
    const req=Readable.from([raw]);Object.assign(req,{method:'POST',url:'/sophie-callback',headers:{authorization:`Bearer ${secret}`,...headers}});
    const res={destroyed:false,writeHead(code){this.code=code;},end(){}};await service.handle(req,res);return res.code;
  }
  assert.equal(await call(input,{}),401);
  assert.equal(await call(input.replace('0412345678','0499999999'),proof().headers),401);
  assert.equal(routed,0);assert.equal(dialed,0);
  assert.equal(await call(input,proof().headers),200);
  assert.equal(routed,1);assert.equal(dialed,1);
});
