import {createHash,createHmac,timingSafeEqual} from 'node:crypto';

/** Short-lived, exact-request proofs. The deployment can require these after Trade is upgraded. */
export function createControlVerifier({secret,required=false,now=Date.now,maxNonces=10000}) {
  if(!secret||secret.length<32||/[\r\n]/.test(secret))throw new Error('Invalid control signing secret.');
  const used=new Map();
  return (req,body='',businessId)=>{
    const proof=req.headers['x-bmspro-control'];
    if(proof===undefined)return !required;
    if(typeof proof!=='string'||proof.length>2048||typeof businessId!=='string'||!businessId||businessId.length>128)return false;
    const [encoded,mac,...extra]=proof.split('.');
    if(extra.length||!encoded||!/^[A-Za-z0-9_-]+$/.test(encoded)||!/^[a-f0-9]{64}$/.test(mac??''))return false;
    const expected=createHmac('sha256',secret).update(encoded).digest();
    if(!timingSafeEqual(Buffer.from(mac,'hex'),expected))return false;
    let claim;try{claim=JSON.parse(Buffer.from(encoded,'base64url').toString('utf8'));}catch{return false;}
    const seconds=Math.floor(now()/1000);
    if(claim?.v!==1||claim.aud!=='bmspro-bridge-control'||claim.businessId!==businessId||
      claim.method!==req.method||claim.path!==req.url||
      !Number.isInteger(claim.iat)||!Number.isInteger(claim.exp)||claim.iat>seconds+5||
      claim.exp<=seconds||claim.exp-claim.iat!==30||claim.iat<seconds-30||
      !/^[a-f0-9]{32}$/.test(claim.nonce??'')||
      claim.bodyHash!==createHash('sha256').update(body).digest('hex'))return false;
    for(const [nonce,expiry] of used)if(expiry<=seconds)used.delete(nonce);
    if(used.has(claim.nonce)||used.size>=maxNonces)return false;
    used.set(claim.nonce,claim.exp);
    return true;
  };
}
