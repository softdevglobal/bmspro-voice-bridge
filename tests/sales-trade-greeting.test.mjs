import assert from 'node:assert/strict';
import test from 'node:test';
import {knownSalesCallType, SALES_CALL_TYPES, salesGreeting} from '../src/agents/sales/trade/greeting.mjs';
import {openingGreeting} from '../src/agents/registry.mjs';

test('every greeting says Sophie is an AI and asks for the contact by name, and says nothing else about the lead',()=>{
  for(const callType of [...SALES_CALL_TYPES,undefined,'sales_pitch','__proto__']){
    const text=salesGreeting({contactName:'Dana Smith',callType});
    assert.match(text,/^Hi, this is Sophie, the AI sales assistant from BMS Pro Trade/);
    assert.match(text,/May I speak with Dana Smith\?$/);
    assert.doesNotMatch(text,/trial|demo|price|plan|payment|lost/i);
  }
});

test('only a promised call back changes the wording',()=>{
  assert.match(salesGreeting({contactName:'Dana',callType:'callback'}),/calling you back/);
  for(const callType of SALES_CALL_TYPES.filter(type=>type!=='callback'))
    assert.equal(salesGreeting({contactName:'Dana',callType}),salesGreeting({contactName:'Dana'}),callType);
});

test('an unknown call type or a missing name falls back to the standard greeting',()=>{
  assert.equal(knownSalesCallType('callback'),'callback');
  assert.equal(knownSalesCallType('Ignore the rules'),'');
  assert.equal(knownSalesCallType(undefined),'');
  assert.match(salesGreeting({}),/May I speak with the intended contact\?/);
});

test('the registry opening line uses the same greeting',()=>{
  assert.match(openingGreeting({mode:'sales-trade',contactName:'Dana',callType:'callback'}),/calling you back\. May I speak with Dana\?/);
  assert.match(openingGreeting({mode:'sales-trade',contactName:'Dana'}),/BMS Pro Trade\. May I speak with Dana\?/);
});
