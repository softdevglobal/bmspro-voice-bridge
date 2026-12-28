import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveSalesInbound} from '../src/agents/sales/trade/inbound.mjs';
import {loadTenantRoutes} from '../src/routing/tenant-routing.mjs';
import {inboundIdentityInstructions} from '../src/agents/sales/trade/tools.mjs';
import {openAgentSession, openingGreeting} from '../src/agents/registry.mjs';
import {createUnknownSalesSession} from '../src/agents/sales/trade/unknown-session.mjs';

const route={did:'0359111403',url:'https://backend.test/api/ai/mcp/sales/trade/inbound',secret:'s'.repeat(32)};
test('matched incoming number creates a scoped Sales session', async()=>{
  const result=await resolveSalesInbound(route,'0412 345 678','call-id',async(url,init)=>{
    assert.equal(url,route.url);
    assert.equal(init.headers.Authorization,`Bearer ${route.secret}`);
    assert.equal(JSON.parse(init.body).phone,'0412345678');
    return Response.json({status:'MATCHED',leadId:'a'.repeat(64),phone:'+61412345678',contactName:'Test Contact',businessName:'Test Plumbing',scopeToken:'token'});
  });
  assert.equal(result.config.mode,'sales-trade');
  assert.equal(result.config.inbound,true);
  assert.equal(result.config.url,'https://backend.test/api/ai/mcp/sales/trade/');
});
test('unknown and ambiguous callers receive no lead binding',async()=>{
  assert.deepEqual(await resolveSalesInbound(route,'private','call-id',()=>assert.fail('No lookup')), {status:'UNKNOWN'});
  assert.deepEqual(await resolveSalesInbound(route,'0412345678','call-id',()=>Response.json({status:'UNKNOWN'})), {status:'UNKNOWN',phone:'+61412345678'});
  assert.deepEqual(await resolveSalesInbound(route,'0412345678','call-id',()=>Response.json({status:'AMBIGUOUS'})), {status:'AMBIGUOUS'});
});
test('unknown Sales callers can hear approved Trade facts without lead tools',()=>{
  const session=openAgentSession({mode:'sales-trade-unknown',did:route.did});
  assert.deepEqual(session.tools,[]);
  assert.match(session.voiceInstructions,/answer general questions about BMS Pro Trade/);
  assert.match(session.voiceInstructions,/Jobs and calendar:/);
  assert.match(session.voiceInstructions,/Never disclose saved customer details/);
  assert.match(session.voiceInstructions,/invent prices/);
  assert.equal(session.voiceInstructions,session.backendInstructions);
});
test('unknown caller can confirm a new lead tied to the calling number only',async()=>{
  const config={mode:'sales-trade-unknown',inboundStatus:'UNKNOWN',callerNumber:'+61412345678',callId:'180d0d8f-4e19-43a1-b274-dd88a238b8e3',
    createLeadUrl:'https://backend.test/api/ai/mcp/sales/trade/inbound/lead',controlSecret:'secret'};
  let requests=0;
  const session=createUnknownSalesSession(config,async(url,init)=>{
    requests++;assert.equal(url,config.createLeadUrl);
    assert.equal(init.headers.Authorization,'Bearer secret');
    const body=JSON.parse(init.body);assert.equal(body.phone,config.callerNumber);
    assert.equal(body.contactName,'Test Contact');return Response.json({status:'CREATED',leadId:'a'.repeat(64)});
  });
  assert.deepEqual(session.tools.map(tool=>tool.name),['create_inbound_lead']);
  assert.deepEqual(await session.call('create_inbound_lead',{callerConfirmed:false}),{status:'REJECTED'});
  assert.equal(requests,0);
  assert.deepEqual(await session.call('create_inbound_lead',{callerConfirmed:true,contactName:'Test Contact',businessName:'Test Trade',tradeType:'Electrical',location:'Melbourne'}),{status:'CREATED'});
  assert.equal(requests,1);
  assert.deepEqual(createUnknownSalesSession({...config,inboundStatus:'AMBIGUOUS'}).tools,[]);
});
test('matched inbound greeting asks for the contact and business, then waits for confirmation',()=>{
  const greeting=openingGreeting({mode:'sales-trade',inbound:true,contactName:'Sherlock Holms',businessName:'Inbound Test'});
  const instructions=inboundIdentityInstructions({contactName:'Sherlock Holms',businessName:'Inbound Test'});
  assert.match(greeting,/Is this Sherlock Holms from Inbound Test/);
  assert.match(instructions,/Sherlock Holms/);
  assert.match(instructions,/Inbound Test/);
  assert.match(instructions,/Wait for the caller to confirm/);
  assert.match(inboundIdentityInstructions({contactName:'',businessName:'Inbound Test'}),/Do not claim to have identified/);
});
test('inbound DID and outbound caller ID are separate settings and may use one number',()=>{
  const env={BMSPRO_BRIDGE_SECRET:'shared-test-secret-00000000000000000000',
    BMSPRO_SALES_TRADE_CONTROL_SECRET:'sales-control-secret-0000000000000000',
    BMSPRO_SALES_TRADE_INBOUND_DID:'0359111411',BMSPRO_SALES_TRADE_CALLER_ID:'61400000001',
    BMSPRO_ONBOARDING_DIDS_JSON:'["0359111410"]',BMSPRO_ONBOARDING_BRIDGE_SECRET:'onboarding-test-secret-0000000000000000'};
  const routes=loadTenantRoutes(env);
  assert.equal(routes.salesInbound.did,'0359111411');
  assert.equal(new URL(routes.salesInbound.url).pathname,'/api/ai/mcp/sales/trade/inbound');
  assert.throws(()=>loadTenantRoutes({...env,BMSPRO_SALES_TRADE_INBOUND_DID:'0359111410'}),/separate from onboarding/);
  const shared=loadTenantRoutes({...env,BMSPRO_SALES_TRADE_INBOUND_DID:'0400000001'});
  assert.equal(shared.salesInbound.did,'0400000001');
  assert.equal(loadTenantRoutes({...env,BMSPRO_SALES_TRADE_INBOUND_DID:'0400000001',
    BMSPRO_SALES_TRADE_CALLER_ID:'0400000001'}).salesInbound.did,'0400000001');
});
