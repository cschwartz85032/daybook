import {contactAddress} from './contact.mjs';
import {InputError} from './store.mjs';

export function contactAccount(store,address) {
  return store.get(`SELECT * FROM users WHERE username=? OR id=(SELECT user_id FROM account_contacts WHERE address=?) LIMIT 1`,address,address);
}

export function loginAccount(store,value) {
  const exact=store.get('SELECT * FROM users WHERE username=?',value.trim());
  const contact=contactAddress(value);
  return exact || (contact && contactAccount(store,contact.address));
}

export function canonicalContact(username) {
  const contact=contactAddress(username);
  return contact?.address===username?.toLowerCase()?contact:null;
}

export function profileDirectory(store,userId,boardIds) {
  return store.all(`WITH boards(id) AS (SELECT value FROM json_each(?)),
    roster(id) AS (SELECT ? UNION SELECT owner_id FROM lists WHERE id IN boards AND deleted_at IS NULL
      UNION SELECT m.user_id FROM board_members m JOIN lists b ON m.list_id=b.id WHERE m.list_id IN boards AND m.state='active' AND b.deleted_at IS NULL)
    SELECT u.id,u.username,p.name,p.color_hash,a.revision AS avatar FROM roster JOIN users u USING(id)
      LEFT JOIN account_profiles p ON p.user_id=u.id LEFT JOIN account_avatars a ON a.user_id=u.id`,JSON.stringify(boardIds),userId);
}

function colorHash(username) {
  const key=contactAddress(username)?.address || username.normalize('NFC').toLowerCase();
  let hash=2166136261;
  for (const char of key) hash=Math.imul(hash^char.codePointAt(0),16777619)>>>0;
  return hash;
}

// Older boards store a person's username in assignment and author fields, including subitems in Trash.
export function rewritePersonFields(store,old,assignee,author) {
  store.run('UPDATE tasks SET assignee=?,version=version+1 WHERE assignee=? COLLATE NOCASE',assignee,old);
  store.run(`UPDATE board_trash SET payload=json_set(payload,'$.assignee',?)
    WHERE parent_id IS NOT NULL AND json_extract(payload,'$.assignee')=? COLLATE NOCASE`,assignee,old);
  store.run('UPDATE item_updates SET creator=? WHERE creator=? COLLATE NOCASE',author,old);
  for (const [table,column,field,replacement] of [['tasks','checklist','assignee',assignee],['item_updates','replies','creator',author]]) {
    const rows=store.all(`SELECT id,${column} AS entries FROM ${table} WHERE json_type(${column})='array' AND EXISTS
      (SELECT 1 FROM json_each(${column}) e WHERE e.type='object' AND e.value->>'${field}'=? COLLATE NOCASE)`,old);
    for (const row of rows) {
      const entries=JSON.parse(row.entries);
      for (const entry of entries) if (typeof entry?.[field]==='string' && entry[field].toLowerCase()===old.toLowerCase()) entry[field]=replacement;
      store.run(`UPDATE ${table} SET ${column}=?${table==='tasks'?',version=version+1':''} WHERE id=?`,JSON.stringify(entries),row.id);
    }
  }
}

export function renameIdentity(store,userId,username) {
  const {username:old}=store.get('SELECT username FROM users WHERE id=?',userId);
  if (username===old) return;
  const other=loginAccount(store,username);
  if (other && other.id!==userId) throw new InputError('That sign-in name is unavailable.',409);
  store.run(`INSERT INTO account_profiles(user_id,color_hash) VALUES(?,?)
    ON CONFLICT(user_id) DO UPDATE SET color_hash=COALESCE(account_profiles.color_hash,excluded.color_hash)`,userId,colorHash(old));
  rewritePersonFields(store,old,username,username);
  store.run('UPDATE users SET username=? WHERE id=?',username,userId);
}

// A contact may already have received board offers before an existing user verifies it.
export function linkVerifiedContact(store,userId,contact,verifiedAt=Date.now()) {
  const existing=contactAccount(store,contact.address);
  if (existing && existing.id!==userId) {
    if (!store.get('SELECT 1 FROM pending_accounts WHERE user_id=?',existing.id)) throw new InputError('That contact is already in use.',409);
    for (const invite of store.all('SELECT id,list_id,state FROM board_members WHERE user_id=?',existing.id)) {
      const own=store.get('SELECT 1 FROM lists WHERE id=? AND owner_id=?',invite.list_id,userId);
      const prior=store.get('SELECT 1 FROM board_members WHERE list_id=? AND user_id=?',invite.list_id,userId);
      if (!own && !prior && invite.state==='pending') {
        store.run('DELETE FROM setup_codes WHERE invitation_id=?',invite.id);
        store.run('UPDATE board_members SET user_id=? WHERE id=?',userId,invite.id);
      } else store.run('DELETE FROM board_members WHERE id=?',invite.id);
    }
    store.run('DELETE FROM users WHERE id=?',existing.id);
  }
  store.run(`INSERT INTO account_contacts(user_id,kind,address,verified_at) VALUES(?,?,?,?)
    ON CONFLICT(user_id,kind) DO UPDATE SET address=excluded.address,verified_at=excluded.verified_at`,userId,contact.kind,contact.address,verifiedAt);
}
