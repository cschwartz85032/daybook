import {randomUUID} from 'node:crypto';
import {deflateSync,crc32} from 'node:zlib';
import {InputError} from './store.mjs';
import {canonicalContact,renameIdentity,rewritePersonFields} from './account-identity.mjs';
import {contactAddress} from './contact.mjs';
import {digest} from './auth.mjs';

export function accountDetails(store,id) {
  const row=store.get(`SELECT u.username,p.name,p.address,COALESCE(p.version,0) AS version,a.revision AS avatar
    FROM users u LEFT JOIN account_profiles p ON u.id=p.user_id LEFT JOIN account_avatars a ON u.id=a.user_id WHERE u.id=?`,id);
  if (!row) throw new InputError('Please sign in.',401);
  const contacts=store.all('SELECT kind,address,verified_at FROM account_contacts WHERE user_id=?',id);
  const legacy=canonicalContact(row.username);
  if (legacy && !contacts.some(c=>c.kind===legacy.kind)) contacts.push({...legacy,verified_at:null});
  return {...row,id,name:row.name||'',address:JSON.parse(row.address||'{}'),contacts};
}

const textField=(value,length,label)=>{
  if (typeof value!=='string' || value.length>length || /[\x00-\x1f\x7f]/.test(value)) throw new InputError(`Enter a valid ${label} of up to ${length} characters.`);
  return value.trim();
};

// The browser crops and decodes uploads. Only fixed-size pixels reach storage, with no embedded file metadata.
function avatarPng(pixels) {
  const size=128,bytes=size*size*4;
  if (typeof pixels!=='string' || pixels.length!==Math.ceil(bytes/3)*4 || !/^[A-Za-z0-9+/]+==$/.test(pixels)) throw new InputError('Choose a valid profile photo.');
  const source=Buffer.from(pixels,'base64');
  if (source.length!==bytes) throw new InputError('Choose a valid profile photo.');
  const chunk=(tag,content)=>{
    const name=Buffer.from(tag),len=Buffer.alloc(4),sum=Buffer.alloc(4);
    len.writeUInt32BE(content.length);
    sum.writeUInt32BE(crc32(content,crc32(name)));
    return Buffer.concat([len,name,content,sum]);
  };
  const header=Buffer.alloc(13),stride=size*4,rows=Buffer.alloc((stride+1)*size);
  header.writeUInt32BE(size,0);header.writeUInt32BE(size,4);header[8]=8;header[9]=6;
  for (let y=0;y<size;y++) source.copy(rows,y*(stride+1)+1,y*stride,(y+1)*stride);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(rows)),chunk('IEND',Buffer.alloc(0))]);
}

function writeProfile(store,id,input) {
  if (!input || typeof input!=='object' || Array.isArray(input)) throw new InputError('Enter a valid profile.');
  const name=textField(input.name,100,'display name');
  if (!input.address || typeof input.address!=='object' || Array.isArray(input.address)) throw new InputError('Enter a mailing address.');
  const address={};
  for (const [key,max] of Object.entries({line1:160,line2:160,city:100,region:100,postal:24,country:100})) {
    const value=textField(input.address[key]??'',max,'mailing address');
    if (value) address[key]=value;
  }
  const png=input.avatar==null?null:avatarPng(input.avatar);
  store.run('INSERT OR IGNORE INTO account_profiles(user_id) VALUES(?)',id);
  if (!Number.isSafeInteger(input.version) || !store.run('UPDATE account_profiles SET name=?,address=?,version=version+1 WHERE user_id=? AND version=?',name,JSON.stringify(address),id,input.version).changes)
    throw new InputError('Your profile changed in another session. Reopen Account settings to load it.',409);
  if (png) store.run('INSERT INTO account_avatars VALUES(?,?,?) ON CONFLICT(user_id) DO UPDATE SET revision=excluded.revision,png=excluded.png',id,randomUUID(),png);
  else if (input.avatar===null) store.run('DELETE FROM account_avatars WHERE user_id=?',id);
}

export function saveAccountSettings(store,id,profile,changeSignIn) {
  return store.transaction(()=>{
    if (profile!==undefined) writeProfile(store,id,profile);
    changeSignIn?.();
    return accountDetails(store,id);
  });
}

export function changeUsername(store,id,value,profile) {
  return saveAccountSettings(store,id,profile,()=>{
    const username=textField(value,254,'username'),existing=accountDetails(store,id);
    if (username===existing.username) return;
    const c=contactAddress(username);
    if (c && !existing.contacts.some(saved=>saved.verified_at && saved.address===c.address)) throw new InputError('Verify this contact in Account settings before using it as your username.');
    if (!c && !/^[a-z0-9._-]{1,80}$/i.test(username)) throw new InputError('Use up to 80 letters, numbers, periods, hyphens, or underscores for your username.');
    renameIdentity(store,id,c?.address||username);
  });
}

export function removeContact(store,id,kind,profile) {
  if (!['email','sms'].includes(kind)) throw new InputError('Choose an email address or mobile number.');
  return saveAccountSettings(store,id,profile,()=>{
    if (canonicalContact(accountDetails(store,id).username)?.kind===kind) throw new InputError('Choose a different username before removing this sign-in contact.',409);
    store.run('DELETE FROM account_contacts WHERE user_id=? AND kind=?',id,kind);
    store.run("DELETE FROM signup_challenges WHERE account_id=? AND (instr(contact,'@')>0)=?",id,Number(kind==='email'));
  });
}

export function avatarFor(store,viewer,id,revision) {
  return store.get(`SELECT png FROM account_avatars WHERE user_id=? AND revision=? AND
    (?=? OR EXISTS (SELECT 1 FROM lists b WHERE b.deleted_at IS NULL
      AND (b.owner_id=? OR EXISTS(SELECT 1 FROM board_members m WHERE m.list_id=b.id AND m.user_id=? AND m.state='active'))
      AND (b.owner_id=? OR EXISTS(SELECT 1 FROM board_members m WHERE m.list_id=b.id AND m.user_id=? AND m.state='active'))))`,
    id,revision,id,viewer,id,id,viewer,viewer)?.png;
}

export function deletionPlan(store,id) {
  const boards=store.all('SELECT id,name,deleted_at FROM lists WHERE owner_id=? ORDER BY id',id);
  const members=store.all(`SELECT m.list_id,m.user_id,m.state,u.username,p.name FROM board_members m JOIN lists b ON b.id=m.list_id
    JOIN users u ON u.id=m.user_id LEFT JOIN account_profiles p ON p.user_id=u.id WHERE b.owner_id=? AND m.state<>'removed' ORDER BY m.list_id,m.user_id`,id);
  const shared=[],personal=[];
  for (const board of boards) {
    const roster=members.filter(m=>m.list_id===board.id);
    if (roster.length) shared.push({...board,successors:roster.filter(m=>m.state==='active').map(m=>({id:m.user_id,username:m.username,name:m.name||m.username}))});
    else personal.push(board);
  }
  const workspace_owner=Boolean(store.get('SELECT 1 FROM workspace_owner WHERE user_id=?',id));
  return {shared,personal,workspace_owner,token:digest(JSON.stringify([id,boards,members,workspace_owner]))};
}

function transfer(store,board,successor) {
  let name=board.name,suffix=2;
  while (store.get('SELECT 1 FROM lists WHERE owner_id=? AND name=? COLLATE NOCASE',successor,name)) {
    const tail=' ('+suffix+')';suffix++;name=board.name.slice(0,100-tail.length)+tail;
  }
  store.run('UPDATE lists SET owner_id=?,name=?,version=version+1 WHERE id=?',successor,name,board.id);
  store.run('DELETE FROM board_members WHERE list_id=? AND user_id=?',board.id,successor);
  store.run('UPDATE board_members SET invited_by=? WHERE list_id=? AND invited_by=?',successor,board.id,board.owner);
}

const safeFile=name=>typeof name==='string' && /^(?:[0-9]+|local-[a-f0-9-]{36})\.[a-z0-9]{1,8}$/.test(name);
function attachmentNames(rows) {
  const names=[];
  for (const row of rows) {
    const assets=JSON.parse(row.assets);
    if (!Array.isArray(assets)) continue;
    for (const asset of assets) {
      const name=asset?.id+'.'+String(asset?.file_extension||'').replace(/^\./,'').toLowerCase();
      if (safeFile(name)) names.push(name);
    }
  }
  return names;
}

function deleteBoards(store,ids) {
  const boards=JSON.stringify(ids);
  const inBoards='IN (SELECT value FROM json_each(?))';
  const inTasks=`IN (SELECT id FROM tasks WHERE list_id ${inBoards})`;
  for (const name of attachmentNames(store.all(`SELECT assets FROM item_updates WHERE list_id ${inBoards}`,boards)))
    store.run('INSERT OR IGNORE INTO account_file_cleanup VALUES(?)',name);
  store.run(`INSERT OR IGNORE INTO account_file_cleanup SELECT filename FROM uploads WHERE list_id ${inBoards}`,boards);
  store.run(`UPDATE tasks SET next_task_id=NULL WHERE next_task_id ${inTasks}`,boards);
  store.run(`UPDATE tasks SET converted_into=NULL WHERE converted_into ${inTasks}`,boards);
  store.run(`DELETE FROM automation_events WHERE task_id ${inTasks}`,boards);
  for (const table of ['tasks','automation_rules','board_groups']) store.run(`DELETE FROM ${table} WHERE list_id ${inBoards}`,boards);
  store.run(`DELETE FROM lists WHERE id ${inBoards}`,boards);
}

export function drainAccountFiles(store,remove) {
  const files=store.all('SELECT filename FROM account_file_cleanup');
  if (!files.length) return;
  const retained=new Set(attachmentNames(store.all("SELECT assets FROM item_updates WHERE assets<>'[]'")));
  for (const {filename} of files) {
    if (safeFile(filename) && !retained.has(filename) && !store.get('SELECT 1 FROM uploads WHERE filename=?',filename)) {
      try {remove(filename);} catch(e) {if (e.code!=='ENOENT') {console.error('Could not remove account attachment:',e.code);continue;}}
    }
    store.run('DELETE FROM account_file_cleanup WHERE filename=?',filename);
  }
}

export function deleteAccount(store,id,input) {
  store.transaction(()=>{
    const plan=deletionPlan(store,id);
    if (input.token!==plan.token) throw new InputError('Your boards or their members changed. Review the board choices again.',409);
    const choices=input.boards;
    if (!choices || typeof choices!=='object' || Array.isArray(choices) || Object.keys(choices).length!==plan.shared.length) throw new InputError('Choose what happens to each shared board.');
    const deleted=plan.personal.map(b=>b.id);
    for (const board of plan.shared) {
      const choice=choices[board.id];
      if (choice==='delete') deleted.push(board.id);
      else if (board.successors.some(s=>s.id===choice)) transfer(store,{...board,owner:id},choice);
      else throw new InputError('Choose an active member or delete the shared board.');
    }
    if (deleted.length) deleteBoards(store,deleted);
    store.run("DELETE FROM board_members WHERE user_id=? OR (invited_by=? AND state<>'active')",id,id);
    store.run('UPDATE board_members SET invited_by=(SELECT owner_id FROM lists WHERE id=list_id) WHERE invited_by=?',id);
    // Surviving board attachments stay with the board, including files attached by the departing member.
    store.run('UPDATE uploads SET user_id=(SELECT owner_id FROM lists WHERE id=list_id) WHERE user_id=? AND list_id IS NOT NULL',id);
    store.run('INSERT OR IGNORE INTO account_file_cleanup SELECT filename FROM uploads WHERE user_id=?',id);
    store.run('DELETE FROM uploads WHERE user_id=?',id);
    const {username}=store.get('SELECT username FROM users WHERE id=?',id);
    store.run('DELETE FROM item_reactions WHERE username=?',username);
    store.run('DELETE FROM update_reactions WHERE username=?',username);
    rewritePersonFields(store,username,'','Deleted member');
    store.run('DELETE FROM signup_challenges WHERE contact IN (SELECT address FROM account_contacts WHERE user_id=? UNION SELECT username FROM users WHERE id=?)',id,id);
    store.run('DELETE FROM sessions WHERE user_id=?',id);
    store.run('DELETE FROM workspace_owner WHERE user_id=?',id);
    store.run('DELETE FROM users WHERE id=?',id);
  });
}
