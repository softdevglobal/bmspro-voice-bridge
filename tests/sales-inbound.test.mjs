import assert from 'node:assert/strict';
import test from 'node:test';
import {resolveSalesInbound} from '../src/agents/sales/trade/inbound.mjs';
import {loadTenantRoutes} from '../src/routing/tenant-routing.mjs';
import {inboundIdentityInstructions} from '../src/agents/sales/trade/tools.mjs';
import {openingGreeting} from '../src/agents/registry.mjs';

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
  assert.deepEqual(await resolveSalesInbound(route,'0412345678','call-id',()=>Response.json({status:'AMBIGUOUS'})), {status:'AMBIGUOUS'});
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
