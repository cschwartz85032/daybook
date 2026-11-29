import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {createApp} from '../server.mjs';
import {setAccount} from '../scripts/account.mjs';
import {boardAccess} from '../lib/sharing.mjs';
import {liveUpdates} from '../lib/live.mjs';

test('live stream, authorized replay, reconnect, and session revocation', {timeout:30000},async t=>{
  const dir=mkdtempSync(join(tmpdir(),'daybook-live-')),dbPath=join(dir,'test.sqlite'),password='Live fixture password 123';
  await setAccount(dbPath,'owner',password);
  await setAccount(dbPath,'reader',password,{member:true});
  const origin='http://127.0.0.1:8098',app=createApp({dbPath,publicUrl:origin+'/daybook'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  const base='http://127.0.0.1:'+app.server.address().port+'/daybook/api/';
  const external=new DatabaseSync(dbPath),abort=new AbortController();
  t.after(async()=>{abort.abort();external.close();app.closeLive();app.server.closeAllConnections();await new Promise(r=>app.server.close(r));app.store.db.close();rmSync(dir,{recursive:true,force:true});});
  const store=app.store, headers={Origin:origin,'Content-Type':'application/json'};
  const login=await fetch(base+'login',{method:'POST',headers,body:JSON.stringify({username:'reader',password})});
  headers.Cookie=login.headers.get('set-cookie').split(';')[0];
  headers['X-CSRF-Token']=(await login.json()).csrf;
  const snapshot=async()=>(await fetch(base+'data',{headers})).json();
  const query=s=>new URLSearchParams({since:s.live_cursor,scope:s.live_scope});
  const check=async(s)=>(await fetch(base+'live/check?'+query(s),{headers})).json();
  const user=name=>store.get('SELECT id FROM users WHERE username=?',name).id;
  const owner=boardAccess(store,user('owner')),reader=boardAccess(store,user('reader'));
  const [shared,privateBoard]=owner.snapshot(false).lists;
  const beforeInvite=await snapshot();
  const invite=owner.invite(shared.id,{username:'reader',role:'view'});
  assert.deepEqual(await check(beforeInvite),{reset:true});
  reader.accept(invite.id);
  const start=await snapshot();
  const item=store.insert({list_id:shared.id,title:'Initial'});
  const privateItem=store.insert({list_id:privateBoard.id,title:'Private'});
  const first=await check(start);
  assert.deepEqual(first.tasks.ids,[item.id]);
  assert.deepEqual(first.tasks.rows.map(row=>row.title),['Initial']);
  const afterFirst={...start,live_cursor:first.cursor};
  assert.deepEqual(await check({...afterFirst,live_scope:'previous-server'}),{reset:true});
  external.exec('BEGIN');
  external.prepare('UPDATE tasks SET title=? WHERE id=?').run('Rolled back',item.id);
  external.exec('ROLLBACK');
  assert.deepEqual(await check(afterFirst),{cursor:first.cursor});
  external.prepare('UPDATE tasks SET title=?,version=version+1 WHERE id=?').run('Second',item.id);
  store.addUpdate(item.id,{text_body:'Posted while disconnected'},'owner');
  assert.equal((await fetch(base+'live?'+query(start))).status,401);
  const response=await fetch(base+'live?'+query(start),{headers:{...headers,'Last-Event-ID':String(first.cursor)},signal:abort.signal});
  assert.match(response.headers.get('content-type'),/text\/event-stream/);
  const stream=response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer='';
  async function event(type){
    while(true){
      let index;
      while((index=buffer.indexOf('\n\n'))>=0){
        const frame=buffer.slice(0,index);buffer=buffer.slice(index+2);
        if(frame.split('\n').includes('event: '+type))return JSON.parse(frame.split('\n').find(line=>line.startsWith('data: ')).slice(6));
      }
      const {value,done}=await stream.read();assert.equal(done,false,'Stream ended before '+type);buffer+=value;
    }
  }
  await event('connected');
  const replay=await event('patch');
  assert.deepEqual(replay.tasks.rows.map(t=>t.title),['Second']);
  assert.equal(replay.updates.rows[0].text_body,'Posted while disconnected');
  // Updates from independent writers are visible on an already-open stream.
  external.prepare('UPDATE tasks SET title=?,version=version+1 WHERE id=?').run('Third',item.id);
  assert.equal((await event('patch')).tasks.rows[0].title,'Third');
  const beforeMove=await snapshot();
  store.update(item.id,{list_id:privateBoard.id,version:store.findTask(item.id).version});
  const move=await check(beforeMove);
  assert.deepEqual(move.tasks,{ids:[item.id],rows:[]});
  assert.ok(!JSON.stringify(move).includes(privateItem.id));
  const beforePrivate=await snapshot();
  store.update(privateItem.id,{title:'Private change',version:privateItem.version});
  assert.deepEqual(Object.keys(await check(beforePrivate)),['cursor']);
  store.run("UPDATE board_members SET state='removed' WHERE id=?",invite.id);
  assert.deepEqual(await event('resync'),{});
  assert.deepEqual(await check(beforePrivate),{reset:true});
  assert.deepEqual((await snapshot()).lists,[]);
  const current=await snapshot();
  assert.deepEqual(await check({...current,live_cursor:current.live_cursor+100}),{reset:true});
  const reopened=await fetch(base+'live?'+query(current),{headers,signal:abort.signal});
  const logout=await fetch(base+'logout',{method:'POST',headers,body:'{}'});
  assert.equal(logout.status,200);
  store.update(privateItem.id,{title:'Next',version:store.findTask(privateItem.id).version});
  assert.match(await reopened.text(),/event: signedout/);
  assert.equal((await fetch(base+'live/check?'+query(current),{headers})).status,401);
});

test('bounded history and bulk changes require a fresh board snapshot',async t=>{
  const dir=mkdtempSync(join(tmpdir(),'daybook-journal-')),dbPath=join(dir,'test.sqlite');
  await setAccount(dbPath,'owner','Live history fixture 123');
  const app=createApp({dbPath,publicUrl:'http://localhost:8098'}),store=app.store;
  t.after(()=>{app.closeLive();store.db.close();rmSync(dir,{recursive:true,force:true});});
  const live=liveUpdates(store,()=>null),user=store.get('SELECT id FROM users').id,initial=live.snapshot(user);
  const board=initial.lists[0].id;
  store.transaction(()=>{for(let i=0;i<201;i++)store.insert({list_id:board,title:'Item '+i});});
  assert.deepEqual(live.changes(user,initial.live_cursor,initial.live_scope),{reset:true});
  const base=live.snapshot(user);
  store.transaction(()=>{
    const stmt=store.db.prepare('UPDATE tasks SET version=version+1 WHERE id=?');
    for(let i=0;i<4608;i++)stmt.run(base.tasks[0].id);
  });
  assert.ok(store.get('SELECT COUNT(*) AS n FROM live_changes').n<4352);
  assert.deepEqual(live.changes(user,base.live_cursor,base.live_scope),{reset:true});
  const resumed=live.snapshot(user);
  assert.deepEqual(live.changes(user,resumed.live_cursor,resumed.live_scope),{cursor:resumed.live_cursor});
});
