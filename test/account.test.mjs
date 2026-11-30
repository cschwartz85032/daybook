import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {inflateSync} from 'node:zlib';
import {createApp} from '../server.mjs';
import {setAccount} from '../scripts/account.mjs';
import {boardAccess} from '../lib/sharing.mjs';
import {signupSmsNotice} from '../lib/signup-consent.mjs';
import {openStore} from '../lib/store.mjs';

const password='A test account password',confirm={current_password:password};
async function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'daybook-account-')),dbPath=join(dir,'data.sqlite');
  for(const name of ['owner','member','outside']) await setAccount(dbPath,name,password,{member:name!=='owner'});
  const mail=[],sms=[],approvedSms=new Set();
  const app=createApp({dbPath,publicUrl:'http://127.0.0.1',smsProvider:null,mailer:{async send(m){mail.push(m);}},
    verifier:{async start(address){sms.push(address);return 'test-check-'+sms.length;},async check(sid,code){
      if (approvedSms.has(sid) || code!=='012345') return false;
      approvedSms.add(sid);return true;
    }}});
  const {store,server}=app;
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const origin=app.publicUrl.origin,base='http://127.0.0.1:'+server.address().port+'/api/';
  t.after(async()=>{app.closeLive();await new Promise(r=>server.close(r));store.db.close();rmSync(dir,{recursive:true,force:true});});
  const call=(path,method='GET',body,headers={})=>fetch(base+path,{method,headers:{Origin:origin,'Content-Type':'application/json',...headers},body:JSON.stringify(body)});
  const login=async(username,secret=password)=>{
    const res=await call('login','POST',{username,password:secret});assert.equal(res.status,200);
    const headers={Cookie:res.headers.get('set-cookie').split(';')[0],'X-CSRF-Token':(await res.json()).csrf};
    return (path,method,body)=>call(path,method,body,headers);
  };
  const id=name=>store.get('SELECT id FROM users WHERE username=?',name).id;
  const access=name=>boardAccess(store,id(name));
  return {store,call,login,access,id,dir,dbPath,sms,mail,owner:await login('owner'),member:await login('member'),outside:await login('outside')};
}

test('profile, address and photo have distinct scopes, optimistic saves and live member updates',async t=>{
  const {store,owner,member,outside,id,access}=await fixture(t);
  const board=store.addList({name:'Profile board'});
  const invite=access('owner').invite(board.id,{username:'member'});
  access('member').accept(invite.id);
  const before=await (await member('data')).json();
  const pixels=Buffer.alloc(128*128*4,190);
  const info={version:0,name:'Pat Smith',address:{line1:'Private street',postal:'85000'},avatar:pixels.toString('base64')};
  const res=await owner('account','PATCH',info);assert.equal(res.status,200);
  const saved=await res.json();assert.equal(saved.address.line1,'Private street');
  assert.equal((await owner('account','PATCH',{...info,name:'Stale'})).status,409);
  assert.equal((await owner('account','PATCH',{...info,version:1,avatar:'bad'})).status,400);
  assert.equal((await (await member('live/check?since='+before.live_cursor+'&scope='+before.live_scope)).json()).reset,true);
  const snapshot=await (await member('data')).json();
  const p=snapshot.people.find(p=>p.id===id('owner'));assert.equal(p.name,'Pat Smith');
  assert.ok(!JSON.stringify(snapshot).includes('Private street'));
  const avatar='avatars/'+p.id+'/'+p.avatar;
  const photo=await member(avatar);assert.equal(photo.headers.get('content-type'),'image/png');
  const png=Buffer.from(await photo.arrayBuffer());assert.equal(png.readUInt32BE(16),128);
  assert.equal(inflateSync(png.subarray(41,41+png.readUInt32BE(33))).length,128*513);
  assert.equal((await outside(avatar)).status,404);
  access('owner').manage(board.id,invite.id,{remove:true});
  assert.equal((await member(avatar)).status,404);
  assert.equal((await owner('account','PATCH',{...info,version:1,avatar:null})).status,200);
  assert.equal((await owner(avatar)).status,404);
});

test('a settings save commits profile and sign-in edits together and rolls both back on failure',async t=>{
  const {owner,member,login,mail}=await fixture(t);
  const otherSession=await login('member');
  const profile={version:0,name:'Casey',address:{city:'Phoenix'}};
  const rename=(username,profile)=>member('account/username','POST',{...confirm,username,profile});
  const details=async()=>(await member('account')).json();
  assert.equal((await rename('owner',profile)).status,409);
  assert.equal((await details()).version,0);
  const renamed=await (await rename('casey',profile)).json();
  assert.deepEqual([renamed.username,renamed.name,renamed.address.city,renamed.version],['casey','Casey','Phoenix',1]);

  const nextPassword='Another valid test password';
  const changePassword=version=>member('account/password','POST',{...confirm,password:nextPassword,profile:{...profile,version,name:'Casey Reed'}});
  assert.equal((await changePassword(0)).status,409);
  assert.equal((await otherSession('account')).status,200);
  assert.equal((await changePassword(1)).status,200);
  assert.equal((await otherSession('account')).status,401);
  assert.equal((await details()).name,'Casey Reed');

  const contact='casey@example.test',next={...profile,version:2,name:'Casey R.'};
  const start=await member('account/contact/start','POST',{contact,current_password:nextPassword,profile:next});
  const {challenge}=await start.json(),code=mail.at(-1).body.match(/^\d{6}/)[0];
  assert.equal((await details()).version,2);
  const verify=(code,profile)=>member('account/contact/verify','POST',{challenge,code,profile});
  assert.equal((await verify(code==='000000'?'000001':'000000',next)).status,400);
  assert.equal((await verify(code,profile)).status,409);
  assert.equal((await details()).contacts.length,0);
  const verified=await (await verify(code,next)).json();
  assert.deepEqual([verified.contacts[0].address,verified.name,verified.version],[contact,'Casey R.',3]);
  const remove=version=>member('account/contact/remove','POST',{kind:'email',current_password:nextPassword,profile:{...next,version,address:{}}});
  assert.equal((await remove(2)).status,409);
  assert.equal((await details()).contacts[0].address,contact);
  const removed=await (await remove(3)).json();
  assert.deepEqual([removed.contacts,removed.address,removed.version],[[],{},4]);
  assert.equal((await (await owner('account')).json()).version,0);

  const phone='+16025550119',sms=await member('account/contact/start','POST',{contact:phone,current_password:nextPassword,
    sms_consent:true,sms_consent_action:'request',sms_notice_version:signupSmsNotice.version});
  const textChallenge=(await sms.json()).challenge;
  const retry=(actor,code,version)=>actor('account/contact/verify','POST',{challenge:textChallenge,code,profile:{...next,version}});
  assert.equal((await retry(member,'012345',3)).status,409);
  assert.equal((await retry(await login('casey',nextPassword),'012345',4)).status,400);
  assert.equal((await retry(member,'012346',4)).status,400);
  assert.equal((await details()).contacts.length,0);
  const textVerified=await (await retry(member,'012345',4)).json();
  assert.deepEqual([textVerified.contacts[0].address,textVerified.version],[phone,5]);
  assert.equal((await retry(member,'012345',5)).status,400);
});

test('verified contacts follow the account across renames, pending offers, email delivery and password changes',async t=>{
  const {store,owner,member,login,access,id,mail,sms,call}=await fixture(t);
  const otherSession=await login('member'),contact='member@example.test';
  const b=store.addList({name:'Before signup'}),offer=access('owner').invite(b.id,{contact,role:'edit'});
  const challenge=(await (await member('account/contact/start','POST',{contact,kind:'email',...confirm})).json()).challenge;
  const code=mail.at(-1).body.match(/^\d{6}/)[0];
  assert.equal((await call('signup/verify','POST',{challenge,code,password})).status,400);
  assert.equal((await otherSession('account/contact/verify','POST',{challenge,code})).status,400);
  assert.equal((await member('account/contact/verify','POST',{challenge,code})).status,200);
  assert.equal(store.get('SELECT user_id FROM board_members WHERE id=?',offer.id).user_id,id('member'));
  access('member').accept(offer.id);
  const task=store.insert({list_id:b.id,title:'Draft',assignee:'member',checklist:[{title:'Child',done:false,assignee:'member'}]});
  const update=store.addUpdate(task.id,{text_body:'Hello'},'member');
  access('member').setReaction(task.id,'❤️',update.id);
  store.run('INSERT INTO item_reactions VALUES(?,?,?)',task.id,'member','❤️');
  assert.equal((await member('account/username','POST',{username:'new.member',current_password:'wrong'})).status,403);
  assert.equal((await member('account/username','POST',{username:'new.member',...confirm})).status,200);
  const updated=store.findTask(task.id);
  assert.equal(updated.assignee,'new.member');assert.equal(updated.checklist[0].assignee,'new.member');
  assert.equal(updated.reactions[0].username,'new.member');assert.equal(store.get('SELECT creator FROM item_updates').creator,'new.member');
  assert.deepEqual(store.updateRows('WHERE id=?',update.id)[0].reactions,[{username:'new.member',emoji:'❤️'}]);
  assert.equal((await (await login(contact))('account')).status,200);
  const second=store.addList({name:'Invite by contact'});
  assert.equal((await owner('lists/'+second.id+'/members','POST',{contact,role:'view'})).status,201);
  assert.equal(mail.at(-1).to,contact);assert.match(mail.at(-1).body,/Invite by contact/);
  const phone='+16025550123';
  assert.equal((await member('account/contact/start','POST',{contact:phone,...confirm})).status,400);
  assert.equal(sms.length,0);
  const pending=await (await member('account/contact/start','POST',{contact:phone,...confirm,sms_consent:true,sms_notice_version:signupSmsNotice.version,sms_consent_action:'request'})).json();
  assert.equal(store.get('SELECT purpose FROM signup_sms_consents').purpose,'account');
  assert.equal((await member('account/contact/verify','POST',{challenge:pending.challenge,code:'111111'})).status,400);
  assert.equal((await member('account/contact/verify','POST',{challenge:pending.challenge,code:'012345'})).status,200);
  assert.equal((await (await login('6025550123'))('account')).status,200);
  assert.equal((await owner('account/username','POST',{username:contact,...confirm})).status,400);
  assert.equal((await owner('account/contact/start','POST',{contact,...confirm})).status,409);
  const newPass='A newly rotated test password';
  assert.equal((await member('account/password','POST',{password:newPass,...confirm})).status,200);
  assert.equal((await otherSession('account')).status,401);
  assert.equal((await call('login','POST',{username:contact,password})).status,401);
  assert.equal((await member('account/contact/remove','POST',{kind:'email',current_password:newPass})).status,200);
  assert.equal((await call('login','POST',{username:contact,password:newPass})).status,401);
  assert.equal((await (await login(phone,newPass))('account')).status,200);
});

test('replacing a contact-based username requires its code and retires the old sign-in',async t=>{
  const {store,dbPath,login,mail,call}=await fixture(t);
  const old='legacy@example.test',contact='replacement@example.test';
  await setAccount(dbPath,old,password,{member:true});
  const actor=await login(old);
  assert.equal((await (await actor('account')).json()).contacts[0].verified_at,null);
  assert.equal((await actor('account/contact/remove','POST',{kind:'email',...confirm})).status,409);
  const {challenge}=await (await actor('account/contact/start','POST',{contact,...confirm})).json();
  assert.ok(store.get('SELECT 1 FROM users WHERE username=?',old));
  const code=mail.at(-1).body.match(/^\d{6}/)[0];
  const verified=await actor('account/contact/verify','POST',{challenge,code});
  assert.equal((await verified.json()).username,contact);
  assert.equal((await call('login','POST',{username:old,password})).status,401);
  assert.equal((await (await login(contact))('account')).status,200);
});

test('deletion requires explicit current board decisions and preserves transferred and externally owned work',async t=>{
  const {owner,member,access,id,store,dbPath,dir}=await fixture(t);
  const own=id('owner'),successor=id('member'),outside=id('outside');
  const shared=store.addList({name:'Joint'}),personal=store.addList({name:'Private'}),disposed=store.addList({name:'Retired'});
  store.addList({name:'Joint'},successor);
  const other=store.addList({name:'External'},outside);
  access('owner').invite(disposed.id,{contact:'pending@example.test'});
  access('member').accept(access('owner').invite(shared.id,{username:'member'}).id);
  access('owner').accept(access('outside').invite(other.id,{username:'owner',role:'edit',sharing:true}).id);
  access('member').accept(access('owner').invite(other.id,{username:'member'}).id);
  const task=store.insert({list_id:shared.id,title:'Keep',assignee:'owner'});
  const update=store.addUpdate(task.id,{text_body:'Recorded work'},'owner');
  access('owner').setReaction(task.id,'❤️',update.id);
  store.run('INSERT INTO item_reactions VALUES(?,?,?)',task.id,'owner','❤️');
  const filename='local-00000000-0000-4000-8000-000000000001.png';
  const kept='local-00000000-0000-4000-8000-000000000002.png';
  for(const [name,board] of [[filename,personal.id],[kept,shared.id]]) {
    store.run('INSERT INTO uploads VALUES(?,?,?)',name,own,board);
    writeFileSync(join(dir,'upload-assets',name),'fixture');
  }
  const plan=()=>owner('account/deletion').then(r=>r.json());
  const first=await plan(),boards={[shared.id]:successor,[disposed.id]:'delete'};
  assert.equal(first.shared.length,2);assert.equal(first.shared.find(b=>b.id===disposed.id).successors.length,0);
  const remove=(plan,boards,secret=password)=>owner('account/delete','POST',{token:plan.token,boards,current_password:secret});
  assert.equal((await remove(first,boards,'incorrect')).status,403);
  assert.equal((await remove(first,{})).status,400);
  assert.equal((await remove(first,{...boards,[shared.id]:outside})).status,400);
  access('owner').invite(shared.id,{contact:'another@example.test'});
  assert.equal((await remove(first,boards)).status,409);
  assert.equal(store.get('SELECT owner_id FROM lists WHERE id=?',shared.id).owner_id,own);
  assert.equal((await remove(await plan(),boards)).status,200);
  assert.equal((await owner('account')).status,401);
  assert.ok(!store.get('SELECT 1 FROM users WHERE id=?',own));
  const board=store.get('SELECT owner_id,name FROM lists WHERE id=?',shared.id);assert.equal(board.owner_id,successor);assert.equal(board.name,'Joint (2)');
  assert.equal(store.get('SELECT owner_id FROM lists WHERE id=?',other.id).owner_id,outside);
  assert.ok(!store.get('SELECT 1 FROM lists WHERE id IN (?,?)',personal.id,disposed.id));
  assert.equal(store.findTask(task.id).assignee,'');assert.equal(store.findTask(task.id).reactions.length,0);
  assert.equal(store.get('SELECT creator FROM item_updates').creator,'Deleted member');
  assert.deepEqual(store.updateRows('WHERE id=?',update.id)[0].reactions,[]);
  assert.equal(store.get('SELECT user_id FROM uploads WHERE filename=?',kept).user_id,successor);
  assert.ok(existsSync(join(dir,'upload-assets',kept)));assert.ok(!existsSync(join(dir,'upload-assets',filename)));
  assert.equal((await member('account')).status,200);assert.equal(store.all('PRAGMA foreign_key_check').length,0);
  assert.ok(!store.get('SELECT * FROM workspace_owner'));
  await setAccount(dbPath,'member',password);
  assert.equal(store.get('SELECT user_id FROM workspace_owner').user_id,successor);
});

test('schema upgrade backfills only verified signup identities and keeps old invitation deliveries',async t=>{
  const {store,dbPath,id,access}=await fixture(t);
  await setAccount(dbPath,'verified@example.test',password,{member:true});
  const verified=id('verified@example.test'),when=Date.now()-86400000;
  store.run('INSERT INTO signup_accounts(user_id,verified_at) VALUES(?,?)',verified,when);
  const invite=access('owner').invite(store.snapshot().lists[0].id,{contact:'future@example.test'});
  store.db.exec(`DROP TABLE account_profiles;DROP TABLE account_avatars;DROP TABLE account_file_cleanup;
    DROP TRIGGER unique_username_contact_INSERT;DROP TRIGGER unique_username_contact_UPDATE;DROP TABLE account_contacts;
    ALTER TABLE signup_challenges DROP COLUMN session_hash;ALTER TABLE signup_challenges DROP COLUMN account_id;
    ALTER TABLE board_members DROP COLUMN delivery_kind;ALTER TABLE signup_sms_consents DROP COLUMN purpose;PRAGMA user_version=22;`);
  const upgraded=openStore(dbPath);
  try {
    assert.equal(upgraded.get('SELECT verified_at FROM account_contacts WHERE user_id=?',verified).verified_at,when);
    assert.equal(upgraded.get('SELECT count(*) AS n FROM account_contacts').n,1);
    assert.equal(upgraded.get('SELECT delivery_kind FROM board_members WHERE id=?',invite.id).delivery_kind,'email');
    assert.equal(upgraded.get('PRAGMA user_version').user_version,24);
  } finally {upgraded.db.close();}
});
