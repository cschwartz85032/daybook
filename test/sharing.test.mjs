import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createApp} from '../server.mjs';
import {setAccount} from '../scripts/account.mjs';
import {openStore} from '../lib/store.mjs';

test('named board invitations, scoped data, delegated roles, and live revocation', async t => {
  const dir = mkdtempSync(join(tmpdir(),'daybook-sharing-'));
  const dbPath = join(dir,'boards.sqlite');
  const password = 'Automated account fixture 123';
  await setAccount(dbPath,'owner',password);
  for (const name of ['editor','viewer','friend','pending']) await setAccount(dbPath,name,password,{member:true});
  const origin = 'http://127.0.0.1:8098';
  const app = createApp({dbPath,publicUrl:origin+'/daybook'});
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  t.after(async()=>{
    await new Promise(r=>app.server.close(r));
    app.store.db.close();
    rmSync(dir,{recursive:true,force:true});
  });
  const api = 'http://127.0.0.1:'+app.server.address().port+'/daybook/api/';
  async function signIn(username) {
    const headers = {'Content-Type':'application/json',Origin:origin};
    async function call(path,method='GET',body) {
      return fetch(api+path,{method,headers,body:JSON.stringify(body)});
    }
    const login = await call('login','POST',{username,password});
    assert.equal(login.status,200);
    headers.Cookie = login.headers.get('set-cookie').split(';')[0];
    headers['X-CSRF-Token'] = (await login.json()).csrf;
    return call;
  }
  const owner = await signIn('owner'), editor = await signIn('editor'), viewer = await signIn('viewer');
  const friend = await signIn('friend'), pending = await signIn('pending');
  const [shared,privateBoard] = (await (await owner('data')).json()).lists;
  const members = 'lists/'+shared.id+'/members';
  const remember=(actor,list_id)=>actor('preferences/last-board','PATCH',{list_id});
  const saved=async actor=>(await (await actor('data')).json()).last_board_id;
  assert.equal(await saved(owner),null);
  assert.equal((await remember(owner,privateBoard.id)).status,200);
  assert.equal(await saved(await signIn('owner')),privateBoard.id);
  assert.equal((await remember(viewer,privateBoard.id)).status,404);
  assert.equal(await saved(viewer),null);
  const invite = async (actor,username,role='view',sharing=false) => {
    const res = await actor(members,'POST',{username,role,sharing});
    assert.equal(res.status,201);
    return (await res.json()).id;
  };
  const accept = (actor,id) => actor('invitations/'+id+'/accept','POST',{});
  const editorId = await invite(owner,'editor','edit',true);
  assert.equal((await accept(friend,editorId)).status,404);
  assert.deepEqual((await (await editor('data')).json()).lists,[]);
  assert.equal((await accept(editor,editorId)).status,200);
  const viewerId = await invite(editor,'viewer');
  assert.equal((await accept(viewer,viewerId)).status,200);
  await t.test('Trash entries use the board permissions for listing and restoring',async()=>{
    const item=app.store.insert({list_id:shared.id,title:'Parent fixture',checklist:[{title:'Recover me',done:false}]});
    assert.equal((await editor('tasks/'+item.id,'PATCH',{version:item.version,checklist:[]})).status,200);
    const [entry]=(await (await viewer('data')).json()).board_trash;
    assert.equal(entry.name,'Recover me');
    assert.equal(entry.payload,undefined);
    assert.deepEqual((await (await friend('data')).json()).board_trash,[]);
    const restore='trash/'+entry.id+'/restore';
    assert.equal((await viewer(restore,'POST',{})).status,403);
    assert.equal((await friend(restore,'POST',{})).status,404);
    assert.equal((await editor(restore,'POST',{})).status,200);
    assert.equal(app.store.findTask(item.id).checklist[0].title,'Recover me');
    app.store.run('DELETE FROM tasks WHERE id=?',item.id);
  });
  const group=await (await editor('groups','POST',{list_id:shared.id,name:'Editor group'})).json();
  const groupPath='groups/'+group.id;
  assert.equal((await viewer('lists/'+shared.id+'/resolve-groups','POST',{})).status,403);
  assert.equal((await editor('lists/'+privateBoard.id+'/resolve-groups','POST',{})).status,404);
  assert.equal((await editor('lists/'+shared.id+'/resolve-groups','POST',{})).status,200);
  assert.equal((await viewer(groupPath,'PATCH',{version:group.version,deleted:true})).status,403);
  assert.equal((await friend(groupPath,'PATCH',{version:group.version,deleted:true})).status,404);
  const trashed=await (await editor(groupPath,'PATCH',{version:group.version,deleted:true,item_count:0})).json();
  assert.ok(trashed.deleted_at);
  assert.ok((await (await editor('data')).json()).trashed_groups.some(g=>g.id===group.id));
  assert.equal((await viewer(groupPath,'PATCH',{version:trashed.version,deleted:false})).status,403);
  assert.equal((await editor(groupPath,'PATCH',{version:trashed.version,deleted:false})).status,200);
  assert.equal((await remember(viewer,shared.id)).status,200);
  assert.equal(await saved(viewer),shared.id);
  assert.equal(await saved(owner),privateBoard.id);
  assert.equal((await (await viewer('export')).json()).last_board_id,undefined);
  assert.equal((await viewer(members,'POST',{username:'friend'})).status,403);
  assert.equal((await editor(members,'POST',{username:'friend',role:'view',sharing:true})).status,403);
  assert.equal((await owner(members+'/'+viewerId,'PATCH',{sharing:true})).status,200);
  assert.equal((await viewer(members,'POST',{username:'friend',role:'edit'})).status,403);
  const friendId = await invite(viewer,'friend');
  assert.equal((await accept(friend,friendId)).status,200);
  const pendingId = await invite(viewer,'pending');
  const roster=async(actor,id,resource='data')=>(await (await actor(resource)).json()).lists.find(b=>b.id===id)?.assignees;
  await t.test('owners and editors can assign all active members of the item’s board',async()=>{
    const expected=['editor','friend','owner','viewer'];
    assert.deepEqual(await roster(owner,shared.id),expected);
    assert.deepEqual(await roster(editor,shared.id),expected);
    assert.deepEqual(await roster(owner,privateBoard.id),['owner']);
    assert.equal(await roster(editor,privateBoard.id),undefined);
    assert.equal(await roster(viewer,shared.id),undefined);
    assert.equal(await roster(owner,shared.id,'export'),undefined);
  });
  assert.deepEqual((await (await viewer(members)).json()).map(p=>p.id),[pendingId]);
  assert.deepEqual(await (await editor(members)).json(),[]);

  const privateTask = await (await owner('tasks','POST',{list_id:privateBoard.id,title:'Private task'})).json();
  const task = await (await editor('tasks','POST',{list_id:shared.id,title:'Shared task'})).json();
  await t.test('each posted update has independent, live member reactions without a board column',async()=>{
    const {store}=app;
    const parent=store.insert({list_id:shared.id,title:'Discussion',checklist:[{id:'123',title:'Child',done:false}]});
    const first=store.addUpdate(parent.id,{text_body:'First'},'owner');
    const second=store.addUpdate(parent.id,{text_body:'Second'},'editor');
    const child=store.addSubitemUpdate(parent.id,'123',{text_body:'Child note'},'owner');
    const react=(actor,update,emoji,id=parent.id)=>actor('tasks/'+id+'/updates/reaction','PATCH',{update_id:update.id,emoji,username:'another member'});
    const before=await (await viewer('data')).json();
    assert.deepEqual((await Promise.all([react(owner,first,'❤️'),react(viewer,first,'❤️')])).map(r=>r.status),[200,200]);
    const hearts=[{username:'owner',emoji:'❤️'},{username:'viewer',emoji:'❤️'}];
    const change=await (await viewer('live/check?'+new URLSearchParams({since:before.live_cursor,scope:before.live_scope}))).json();
    assert.deepEqual(change.updates.ids,[first.id]);assert.deepEqual(change.updates.rows[0].reactions,hearts);
    assert.equal(change.tasks,undefined);
    assert.equal((await react(viewer,first,'❤️')).status,200);
    assert.equal((await react(editor,child,'🧑🏾‍🚀')).status,200);
    assert.equal((await react(pending,first,'🎉')).status,404);
    assert.equal((await react(owner,first,'💜',privateTask.id)).status,404);
    assert.equal((await react(viewer,first,'💜',task.id)).status,404);
    assert.equal((await react(viewer,{id:'missing'},'💜')).status,404);
    assert.equal((await react(viewer,first,'arbitrary text')).status,400);
    const backup=await (await owner('export')).json();
    const restored=openStore(':memory:');
    try{
      restored.importData(backup);restored.importData(backup);
      assert.deepEqual(restored.updateRows('WHERE id=?',first.id)[0].reactions,hearts);
      assert.deepEqual(restored.updateRows('WHERE id=?',child.id)[0].reactions,[{username:'editor',emoji:'🧑🏾‍🚀'}]);
      assert.deepEqual(restored.updateRows('WHERE id=?',second.id)[0].reactions,[]);
    }finally{restored.db.close();}
    assert.equal((await react(viewer,first,'👍')).status,200);
    assert.equal((await react(owner,first,null)).status,200);
    assert.deepEqual(store.updateRows('WHERE id=?',first.id)[0].reactions,[{username:'viewer',emoji:'👍'}]);
    assert.deepEqual(store.findTask(parent.id).reactions,[]);
    const archived=store.update(parent.id,{version:parent.version,checklist:parent.checklist.map(c=>({...c,archived_at:new Date().toISOString()}))});
    assert.equal((await react(editor,child,null)).status,400);
    const moved=store.update(parent.id,{version:archived.version,list_id:privateBoard.id});
    assert.equal((await react(viewer,first,'🎉')).status,404);
    assert.ok(!(await (await viewer('data')).json()).updates.some(u=>u.id===first.id));
    store.update(parent.id,{version:moved.version,deleted:true});
    assert.equal((await react(owner,first,'🎉')).status,400);
    store.run('DELETE FROM item_updates WHERE id IN (?,?,?)',first.id,second.id,child.id);
    assert.equal(store.get('SELECT COUNT(*) AS n FROM update_reactions').n,0);
    store.run('DELETE FROM tasks WHERE id=?',parent.id);
  });
  await t.test('members react independently without changing the item edit version',async()=>{
    const path='tasks/'+task.id+'/reaction';
    const reactionColumn={id:'col_reactions01',type:'reactions',name:'Reactions'};
    const board=app.store.get('SELECT version FROM lists WHERE id=?',shared.id);
    // A reaction saved by the earlier built-in column is still available when this board opts in.
    app.store.run('INSERT INTO item_reactions(task_id,username,emoji) VALUES(?,?,?)',task.id,'owner','🎉');
    assert.equal((await owner(path,'PATCH',{emoji:'🦦'})).status,409);
    assert.equal((await viewer('lists/'+shared.id,'PATCH',{version:board.version,custom_columns:[reactionColumn]})).status,403);
    assert.equal((await editor('lists/'+shared.id,'PATCH',{version:board.version,custom_columns:[reactionColumn]})).status,200);
    assert.deepEqual(app.store.findTask(task.id).reactions,[{username:'owner',emoji:'🎉'}]);
    assert.equal((await owner(path,'PATCH',{emoji:null})).status,200);
    for(const emoji of ['🧑🏾‍🚀','🇳🇿','1️⃣','🫩','🫪','❤️‍🔥','🦦']){
      assert.equal((await viewer(path,'PATCH',{emoji})).status,200,emoji);
      assert.equal(app.store.findTask(task.id).reactions[0].emoji,emoji);
    }
    for(const invalid of ['hello','❤️❤️','1','🇽🇽'])assert.equal((await viewer(path,'PATCH',{emoji:invalid})).status,400);
    const before=await (await owner('data')).json();
    const react=(actor,emoji)=>actor(path,'PATCH',{emoji,username:'someone-else'});
    assert.deepEqual((await Promise.all([react(viewer,'❤️'),react(editor,'❤️')])).map(r=>r.status),[200,200]);
    assert.equal((await react(viewer,'❤️')).status,200);
    const hearts=[{username:'editor',emoji:'❤️'},{username:'viewer',emoji:'❤️'}];
    const packet=await (await owner('live/check?'+new URLSearchParams({since:before.live_cursor,scope:before.live_scope}))).json();
    assert.deepEqual(packet.tasks.rows[0].reactions,hearts);
    assert.equal(packet.tasks.rows[0].version,task.version);
    const backup=await (await owner('export')).json();
    const restored=openStore(':memory:');
    try{
      restored.importData(backup);
      assert.deepEqual(restored.snapshot().tasks.find(row=>row.title===task.title).reactions,hearts);
    }finally{restored.db.close();}
    assert.equal((await react(pending,'👍')).status,404);
    assert.equal((await viewer('tasks/'+privateTask.id+'/reaction','PATCH',{emoji:'❤️'})).status,404);
    assert.equal((await react(viewer,'invalid')).status,400);
    assert.equal((await react(viewer,'👍')).status,200);
    assert.equal((await react(editor,null)).status,200);
    assert.deepEqual(app.store.findTask(task.id).reactions,[{username:'viewer',emoji:'👍'}]);
    const archived=app.store.insert({list_id:shared.id,title:'Archived fixture'});
    const archivedItem=app.store.update(archived.id,{version:archived.version,archived:true});
    assert.equal((await viewer('tasks/'+archived.id+'/reaction','PATCH',{emoji:'❤️'})).status,400);
    app.store.update(archived.id,{version:archivedItem.version,archived:false,deleted:true});
    assert.equal((await owner('tasks/'+archived.id+'/reaction','PATCH',{emoji:'❤️'})).status,400);
    app.store.run('DELETE FROM tasks WHERE id=?',archived.id);
  });
  async function attach(actor,task,text) {
    const res = await actor('uploads','POST',{list_id:task.list_id,name:'file.txt',bytes:Buffer.from(text).toString('base64')});
    assert.equal(res.status,201);
    const file = await res.json();
    assert.equal((await actor('tasks/'+task.id+'/updates','POST',{assets:[file],text_body:text})).status,201);
    return file;
  }
  const sharedFile = await attach(editor,task,'Shared file');
  const privateFile = await attach(owner,privateTask,'Private file');
  const filePath = file=>'assets/'+file.id+'.txt';
  for (const path of ['data','export']) {
    const result = await (await viewer(path)).json();
    assert.deepEqual(result.lists.map(b=>b.id),[shared.id]);
    assert.deepEqual(result.tasks.map(t=>t.id),[task.id]);
    assert.deepEqual(result.updates.map(u=>u.text_body),['Shared file']);
  }
  assert.equal((await viewer(filePath(sharedFile))).status,200);
  assert.equal((await viewer(filePath(privateFile))).status,404);
  assert.equal((await editor('tasks/'+task.id+'/updates','POST',{assets:[privateFile]})).status,400);
  assert.equal((await viewer('tasks/'+task.id,'PATCH',{title:'Changed',version:1})).status,403);
  assert.equal((await editor('tasks/'+task.id,'PATCH',{list_id:privateBoard.id,version:1})).status,404);
  assert.equal((await editor('lists/'+shared.id,'PATCH',{version:1,deleted:true})).status,403);
  assert.equal((await editor('import','POST',{tasks:[]})).status,403);
  assert.equal((await editor(members+'/'+viewerId,'PATCH',{remove:true})).status,403);

  assert.equal((await owner(members+'/'+editorId,'PATCH',{role:'view'})).status,200);
  assert.equal((await editor('tasks/'+task.id+'/updates','POST',{text_body:'Edit'})).status,403);
  const removal=await owner(members+'/'+viewerId,'PATCH',{remove:true});
  assert.equal(removal.status,200);
  assert.equal((await viewer('tasks/'+task.id+'/reaction','PATCH',{emoji:null})).status,404);
  assert.deepEqual(await roster(owner,shared.id),['editor','friend','owner']);
  assert.deepEqual(new Set((await removal.json()).removed_ids),new Set([viewerId,pendingId]));
  assert.equal(await saved(viewer),null);
  assert.equal((await remember(viewer,shared.id)).status,404);
  assert.equal((await viewer(filePath(sharedFile))).status,404);
  assert.deepEqual((await (await viewer('export')).json()).lists,[]);
  assert.equal((await accept(viewer,viewerId)).status,404);
  assert.equal((await accept(pending,pendingId)).status,404);
  assert.equal((await editor(members,'POST',{username:'viewer'})).status,403);
  assert.deepEqual((await (await friend('data')).json()).lists.map(b=>b.id),[shared.id]);
  const replacement = await invite(owner,'viewer');
  assert.notEqual(replacement,viewerId);
  assert.equal((await accept(viewer,viewerId)).status,404);
  assert.equal((await accept(viewer,replacement)).status,200);
  assert.equal((await owner('lists/'+privateBoard.id,'PATCH',{version:privateBoard.version,deleted:true})).status,200);
  assert.equal(await saved(owner),null);
  assert.equal((await remember(owner,privateBoard.id)).status,404);
  await t.test('a viewer owns their new board and controls sharing independently',async()=>{
    const created=await viewer('lists','POST',{name:shared.name,color:'#123456',owner_id:'ignored'});
    assert.equal(created.status,201);
    const personal=await created.json(),membersPath='lists/'+personal.id+'/members';
    assert.equal((await viewer('lists','POST',{name:shared.name})).status,400);
    const listFor=async(actor,id)=>(await (await actor('data')).json()).lists.find(b=>b.id===id);
    assert.equal((await listFor(viewer,shared.id)).role,'view');
    assert.equal((await listFor(viewer,personal.id)).role,'owner');
    assert.equal(await listFor(owner,personal.id),undefined);
    assert.equal((await owner(membersPath)).status,404);
    assert.equal((await viewer('tasks','POST',{list_id:shared.id,title:'Original'})).status,403);
    const ownItem=await (await viewer('tasks','POST',{list_id:personal.id,title:'My item'})).json();
    const ownAsset=await attach(viewer,ownItem,'Personal attachment');
    assert.equal((await viewer(filePath(ownAsset))).status,200);
    assert.equal((await owner(filePath(ownAsset))).status,404);
    assert.ok(!(await (await owner('export')).json()).tasks.some(t=>t.id===ownItem.id));
    assert.equal((await owner('import','POST',{tasks:[{list_id:personal.id,title:'Imported'}]})).status,400);
    assert.equal((await viewer(membersPath,'POST',{username:'viewer'})).status,400);
    const invited=await viewer(membersPath,'POST',{username:'owner',role:'edit',sharing:true});
    assert.equal(invited.status,201);
    const memberId=(await invited.json()).id;
    await accept(owner,memberId);
    assert.equal((await listFor(owner,personal.id)).role,'edit');
    assert.equal((await owner(filePath(ownAsset))).status,200);
    assert.equal((await owner('lists/'+personal.id,'PATCH',{version:personal.version,deleted:true})).status,403);
    assert.equal((await viewer(membersPath+'/'+memberId,'PATCH',{remove:true})).status,200);
    assert.equal((await owner(filePath(ownAsset))).status,404);
    const deleted=await (await viewer('lists/'+personal.id,'PATCH',{version:personal.version,deleted:true})).json();
    assert.ok((await listFor(viewer,personal.id)).deleted_at);
    assert.equal((await viewer('lists/'+personal.id,'PATCH',{version:deleted.version,deleted:false})).status,200);
    const restored=await listFor(await signIn('viewer'),personal.id);
    assert.equal(restored.role,'owner');
    assert.equal(restored.deleted_at,null);
  });
});

test('upgrade attributes existing board content and imported child updates to the original owner’s boards', async t => {
  const dir = mkdtempSync(join(tmpdir(),'daybook-sharing-upgrade-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const path = join(dir,'old.sqlite');
  await setAccount(path,'original-owner','Owner password fixture');
  let store = openStore(path);
  const [board,other] = store.snapshot().lists;
  const task = store.insert({title:'Imported',list_id:board.id,checklist:[{id:'1234',done:false,title:'Child'}]});
  store.addSubitemUpdate(task.id,'1234',{text_body:'Existing child update'},'Author');
  store.db.exec('DROP TABLE workspace_owner; DROP INDEX lists_owner_name; ALTER TABLE lists DROP COLUMN owner_id; CREATE UNIQUE INDEX legacy_board_name ON lists(name); DROP INDEX item_updates_list; ALTER TABLE item_updates DROP COLUMN list_id; PRAGMA user_version=10');
  store.db.close();
  store = openStore(path);
  try {
    assert.equal(store.get('SELECT username FROM users JOIN workspace_owner ON users.id=workspace_owner.user_id').username,'original-owner');
    assert.equal(store.get('SELECT count(*) AS n FROM lists WHERE owner_id IS NOT (SELECT user_id FROM workspace_owner)').n,0);
    assert.deepEqual(store.all('PRAGMA foreign_key_check'),[]);
    assert.equal(store.snapshot([other.id]).updates.length,0);
    assert.equal(store.snapshot([board.id]).updates[0].text_body,'Existing child update');
    store.update(task.id,{version:1,list_id:other.id});
    assert.equal(store.snapshot([board.id]).updates.length,0);
    assert.equal(store.snapshot([other.id]).updates.length,1);
  } finally {store.db.close();}
});
