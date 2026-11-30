import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {setAccount} from '../scripts/account.mjs';
import {openStore} from '../lib/store.mjs';
import {boardAccess} from '../lib/sharing.mjs';
import {digest} from '../lib/auth.mjs';
import {signupVerifier} from '../lib/twilio/verify.mjs';

import {signupSmsNotice} from '../lib/signup-consent.mjs';

const smsOptIn={sms_consent:true,sms_consent_action:'request',sms_notice_version:signupSmsNotice.version};
const password='A long private signup password';
async function fixture(t,{owner=true}={}) {
  const dir=mkdtempSync(join(tmpdir(),'daybook-signup-')),dbPath=join(dir,'daybook.sqlite');
  if (owner) await setAccount(dbPath,'owner',password);
  const messages=[], phones=[];
  const mailer={async send(message){messages.push(message);}};
  const verifier={async start(to){phones.push(to);return 'verification-'+phones.length;},async check(id,code){return id==='verification-'+phones.length && code==='098765';}};
  const origin='http://127.0.0.1', app=createApp({dbPath,publicUrl:origin+'/daybook',mailer,verifier,smsProvider:null});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));
  t.after(async()=>{app.closeLive();await new Promise(r=>app.server.close(r));app.store.db.close();rmSync(dir,{recursive:true,force:true});});
  const api='http://127.0.0.1:'+app.server.address().port+'/daybook/api/';
  const call=(path,body,headers={})=>fetch(api+path,{method:body?'POST':'GET',headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const start=async(contact,extra={})=>{const r=await call('signup/start',{contact,...extra});assert.equal(r.status,200);return (await r.json()).challenge;};
  const verify=(challenge,code,extra={})=>call('signup/verify',{challenge,code,password,...extra});
  const emailCode=()=>messages.at(-1).body.match(/^\d{6}/)[0];
  async function session(response) {return {Cookie:response.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':(await response.json()).csrf};}
  return {app,store:app.store,dbPath,messages,phones,mailer,verifier,call,start,verify,emailCode,session};
}

test('email signup claims the invited identity and keeps the invitation pending through first-board setup',async t=>{
  const {store,call,start,verify,emailCode,session,messages}=await fixture(t);
  const owner=store.get('SELECT user_id FROM workspace_owner').user_id;
  const shared=store.snapshot().lists[0],contact='pat@example.test';
  const invite=boardAccess(store,owner).invite(shared.id,{contact,role:'edit',sharing:true});
  const userId=store.get('SELECT id FROM users WHERE username=?',contact).id;
  const challenge=await start(' PAT@example.test ');
  assert.equal(messages[0].to,contact);assert.match(messages[0].subject,/verification/);
  assert.equal((await call('login',{username:contact,password})).status,401);
  const activation=await verify(challenge,emailCode());
  assert.equal(activation.status,201);
  const auth=await session(activation);
  assert.equal((await verify(challenge,emailCode())).status,400);
  const data=async()=> (await call('data',undefined,auth)).json();
  let snapshot=await data();
  assert.equal(snapshot.workspace_owner,false);assert.equal(snapshot.lists.length,0);
  assert.deepEqual(snapshot.invitations.map(i=>[i.id,i.role,i.sharing]),[[invite.id,'edit',1]]);
  assert.ok(snapshot.first_board_columns.some(c=>c.key==='reactions' && !c.selected));
  assert.equal((await call('signup/first-board',{name:'Board'},{})).status,401);
  assert.equal((await call('signup/first-board',{name:'Board'},{Cookie:auth.Cookie})).status,403);
  assert.equal((await call('signup/first-board',{name:'Board',columns:['unsupported']},auth)).status,400);
  const boards=await Promise.all([1,2].map(async()=> (await call('signup/first-board',{name:'My list',columns:['date','reactions']},auth)).json()));
  assert.equal(boards[0].list_id,boards[1].list_id);
  snapshot=await data();
  assert.equal(snapshot.first_board_columns,null);
  assert.equal(snapshot.last_board_id,boards[0].list_id);assert.equal(snapshot.lists.length,1);
  assert.equal(snapshot.lists[0].owner_id,userId);assert.equal(snapshot.lists[0].role,'owner');
  assert.deepEqual(JSON.parse(snapshot.lists[0].custom_columns).map(c=>c.type),['reactions']);
  assert.ok(JSON.parse(snapshot.lists[0].hidden_defaults).includes('status'));
  await call('invitations/'+invite.id+'/accept',{},auth);
  assert.deepEqual((await data()).lists.map(b=>b.role).sort(),['edit','owner']);
  const existing=await start(contact);
  assert.equal((await verify(existing,emailCode(),{password:'An entirely different password'})).status,409);
  assert.equal((await call('login',{username:contact,password})).status,200);
  assert.equal(store.get('SELECT count(*) AS n FROM users WHERE username=?',contact).n,1);
});

test('mobile signup requires consent and provider approval, retains isolation after restart with no installed owner',async t=>{
  const {store,dbPath,call,start,verify,session,phones}=await fixture(t,{owner:false});
  const contact='(602) 555-0101';
  assert.equal((await call('signup/start',{contact})).status,400);
  assert.equal(phones.length,0);
  const challenge=await start(contact,smsOptIn);
  assert.deepEqual(phones,['+16025550101']);
  assert.equal((await verify(challenge,'987650')).status,400);
  const activation=await verify(challenge,'098765');assert.equal(activation.status,201);
  const auth=await session(activation);
  assert.equal((await call('signup/start',{contact,sms_consent:true},auth)).status,409);
  const result=await (await call('signup/first-board',{name:'Personal'},auth)).json();
  const reopened=openStore(dbPath);
  try {
    const evidence=reopened.get('SELECT * FROM signup_sms_consents');
    assert.equal(evidence.phone,'+16025550101');
    assert.equal(evidence.action,'request');
    assert.equal(evidence.notice_text,signupSmsNotice.text);
    assert.equal(reopened.get('SELECT * FROM workspace_owner'),undefined);
    assert.equal(reopened.get('SELECT COUNT(*) AS n FROM lists WHERE owner_id IS NOT NULL').n,1);
    assert.deepEqual(JSON.parse(reopened.get('SELECT custom_columns FROM lists WHERE id=?',result.list_id).custom_columns),[]);
  } finally {reopened.db.close();}
  assert.equal((await call('login',{username:'6025550101',password})).status,200);
  assert.equal(store.get('SELECT count(*) AS n FROM signup_challenges').n,0);
});

test('codes expire, lock on repeated guesses, rotate after resend and survive a failed resend',async t=>{
  const {store,start,call,verify,emailCode,mailer}=await fixture(t);
  const contact='new@example.test', first=await start(contact), original=emailCode();
  assert.equal((await call('signup/start',{contact})).status,429);
  const age=()=>store.run('UPDATE signup_challenges SET created=created-61000 WHERE contact=?',contact);
  age();
  const next=await start(contact);
  assert.equal((await verify(first,original)).status,400);
  const wrong=emailCode()==='000000'?'000001':'000000';
  for(let i=0;i<5;i++)assert.equal((await verify(next,wrong)).status,400);
  assert.equal((await verify(next,emailCode())).status,400);
  age();const expired=await start(contact);
  store.run('UPDATE signup_challenges SET expires=0 WHERE id=?',digest(expired));
  assert.equal((await verify(expired,emailCode())).status,400);
  const stable=await start('stable@example.test'), code=emailCode();
  store.run('UPDATE signup_challenges SET created=0 WHERE id=?',digest(stable));
  mailer.send=async()=>{throw new Error('provider unavailable');};
  assert.equal((await call('signup/start',{contact:'stable@example.test'})).status,503);
  assert.equal((await verify(stable,code)).status,201);
  assert.equal(store.get('SELECT id FROM users WHERE username=?',contact),undefined);
});

test('Twilio Verify adapter binds checks to the provider verification SID',async()=>{
  const sid='VE'+'1'.repeat(32), calls=[];
  const service={verifications:{create:async input=>{calls.push(input);return {sid,status:'pending'};}},
    verificationChecks:{create:async input=>{calls.push(input);return {sid,status:input.code==='120001'?'approved':'pending'};}}};
  const verify=signupVerifier({DAYBOOK_TWILIO_VERIFY_SERVICE_SID:'VA'+'2'.repeat(32),DAYBOOK_TWILIO_VERIFY_ACCOUNT_SID:'AC'+'3'.repeat(32),DAYBOOK_TWILIO_VERIFY_AUTH_TOKEN:'test'},()=>({verify:{v2:{services:()=>service}}}));
  assert.equal(await verify.start('+16025550100'),sid);
  assert.equal(await verify.check(sid,'120001'),true);
  assert.equal(await verify.check(sid,'120002'),false);
  assert.deepEqual(calls[0],{to:'+16025550100',channel:'sms'});assert.deepEqual(calls[1],{verificationSid:sid,code:'120001'});
});


test('provider failure and concurrent claims never create an unverified or duplicate account',async t=>{
  const {store,call,verifier,start,verify,emailCode}=await fixture(t);
  verifier.start=async()=>{throw new Error('unavailable');};
  const contact='+16025550199';
  assert.equal((await call('signup/start',{contact,...smsOptIn})).status,503);
  assert.equal(store.get('SELECT id FROM users WHERE username=?',contact),undefined);
  const challenge=await start('once@example.test'), code=emailCode();
  const responses=await Promise.all([verify(challenge,code),verify(challenge,code)]);
  assert.deepEqual(responses.map(r=>r.status).sort(),[201,400]);
  assert.equal(store.get('SELECT count(*) AS n FROM signup_accounts').n,1);
  assert.equal(store.get('SELECT count(*) AS n FROM sessions').n,1);
});

test('a public board owner cannot obtain manual setup codes for another person',async t=>{
  const {store,call,start,verify,emailCode,session}=await fixture(t);
  const challenge=await start('host@example.test'),auth=await session(await verify(challenge,emailCode()));
  const {list_id}=await (await call('signup/first-board',{name:'Project'},auth)).json();
  const members='lists/'+list_id+'/members';
  const invitation=await (await call(members,{contact:'+16025550111'},auth)).json();
  assert.ok(invitation.id);assert.equal(invitation.setup,undefined);
  assert.equal((await call(members+'/'+invitation.id+'/setup-code',{},auth)).status,409);
  assert.equal(store.get('SELECT * FROM setup_codes WHERE invitation_id=?',invitation.id),undefined);
  assert.equal((await (await call('invitations/'+invitation.id+'/entry')).json()).public_signup,true);
});

test('SMS opt-in evidence precedes delivery and survives code expiry, resends and provider errors',async t=>{
  const {store,call,verifier,phones,start}=await fixture(t);
  const contact='+1 (416) 555-0100', phone='+14165550100';
  const records=()=>store.all('SELECT * FROM signup_sms_consents ORDER BY id');
  for(const [bad,status] of [[{sms_consent:false},400],[{sms_notice_version:'old'},409],[{sms_consent_action:'other'},400]]) {
    assert.equal((await call('signup/start',{contact,...smsOptIn,...bad})).status,status);
  }
  await start('email-only@example.test');
  assert.equal(records().length,0);
  assert.deepEqual(phones,[]);
  let attempted=0;
  const before=Date.now();
  verifier.start=async to=>{
    const consent=records().at(-1);
    assert.equal(consent.phone,to);
    assert.equal(consent.notice_version,signupSmsNotice.version);
    assert.equal(consent.notice_text,'Text me a Daybook verification code. Standard message and data rates may apply.');
    assert.ok(consent.consented_at>=before && consent.consented_at<=Date.now());
    attempted++;
    if (attempted===2) throw new Error('Provider unavailable');
    return 'mock-verification';
  };
  await start(contact,smsOptIn);
  const resend={contact,...smsOptIn,sms_consent_action:'resend'};
  assert.equal((await call('signup/start',resend)).status,429);
  assert.equal(records().length,1);
  store.run('UPDATE signup_challenges SET expires=0 WHERE contact=?',phone);
  assert.equal((await call('signup/start',resend)).status,503);
  assert.equal(attempted,2);
  assert.equal(store.get('SELECT 1 FROM signup_challenges WHERE contact=?',phone),undefined);
  assert.deepEqual(records().map(r=>[r.phone,r.action]),[[phone,'request'],[phone,'resend']]);
});
