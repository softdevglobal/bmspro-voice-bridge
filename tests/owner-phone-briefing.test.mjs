import test from 'node:test';
import assert from 'node:assert/strict';
import {openOwnerPhoneBriefing,OWNER_PHONE_READ_NAMES} from '../src/agents/trade/trade-owner-phone-briefing.mjs';
import {ownerInspectionNotificationInstructions,ownerPhoneGreeting} from '../src/agents/trade/trade-owner-notification.mjs';
test('owner notification offers no private tools even with destination and verbal owner claims',async()=>{
 let fetched=0;
 const session=await openOwnerPhoneBriefing({mode:'trade',businessId:'business-a'},
  {purpose:'owner_notification',number:'0412345678',ownerVerified:true},async()=>{fetched++;});
 assert.deepEqual(session.tools,[]);assert.deepEqual(OWNER_PHONE_READ_NAMES,[]);
 for(const name of ['list_invoices','get_daily_summary','get_notified_inspection','confirm_owner_change'])
  assert.equal((await session.call(name,{ownerVerified:true})).code,'OWNER_SIGN_IN_REQUIRED');
 assert.equal(fetched,0);
});
test('notification stays generic and directs private questions to signed-in Trade',()=>{
 const prompt=ownerInspectionNotificationInstructions({customerName:'Owner Fixture',ownerNotification:{requestCode:'SECRET-REFERENCE'}},'Fixture Business');
 assert.equal(ownerPhoneGreeting('Niranga Lakshan'),"Hi Niranga, it's Sophie. Is now a good time for a quick update?");
 assert.match(prompt,/new inspection request has arrived/);
 assert.match(prompt,/signing into Trade/);
 assert.match(prompt,/not verified identity/);assert.match(prompt,/get_notified_inspection/);
 assert.doesNotMatch(prompt,/SECRET-REFERENCE/);
 assert.match(prompt,/Do not disclose/);
});
