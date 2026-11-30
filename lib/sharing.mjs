import { randomBytes, randomUUID } from 'node:crypto';
import { InputError,taskSourceKey,childSourceKey } from './store.mjs';
import { contactAddress } from './contact.mjs';
import {contactAccount,canonicalContact,profileDirectory} from './account-identity.mjs';
import { requireSmsConsent } from './invitation-sms.mjs';

const missing = () => new InputError('Board or invitation unavailable.', 404);
const denied = () => new InputError('Your board permission does not allow this action.', 403);

export function boardAccess(store, userId) {
  const {get, all, run} = store;
  const workspaceOwner = get('SELECT user_id FROM workspace_owner')?.user_id === userId;
  const accessibleBoards = () => all(`SELECT id AS list_id,'owner' AS role,1 AS sharing FROM lists WHERE owner_id=?
    UNION ALL SELECT m.list_id,m.role,m.sharing FROM board_members m JOIN lists b ON b.id=m.list_id
    WHERE m.user_id=? AND m.state='active' AND b.deleted_at IS NULL AND b.owner_id<>?`,userId,userId,userId);

  function board(id, permission = 'view') {
    if (typeof id !== 'string') throw missing();
    const list = get('SELECT deleted_at,owner_id FROM lists WHERE id=?',id);
    if (!list || (permission === 'open' && list.deleted_at)) throw missing();
    if (list.owner_id===userId) return {role:'owner',sharing:true};
    const member = get("SELECT role,sharing FROM board_members WHERE list_id=? AND user_id=? AND state='active'",id,userId);
    if (!member || list.deleted_at) throw missing();
    if (permission === 'owner' || (permission === 'edit' && member.role !== 'edit') ||
        (permission === 'share' && !member.sharing)) throw denied();
    return member;
  }

  function snapshot(forExport) {
    const members = accessibleBoards();
    const data = store.snapshot(members.map(m => m.list_id),workspaceOwner,Boolean(forExport));
    if (forExport) return data;
    data.trashed_groups=data.groups.filter(group=>group.deleted_at);
    data.groups=data.groups.filter(group=>!group.deleted_at);
    const byId = new Map(members.map(m => [m.list_id,m]));
    data.lists = data.lists.map(b => ({...b,role:byId.get(b.id).role,sharing:Boolean(byId.get(b.id).sharing)}));
    const editable=data.lists.filter(b=>b.role!=='view' && !b.deleted_at);
    const rosters=new Map(editable.map(b=>[b.id,[]]));
    const people=all(`WITH editable(id) AS (SELECT value FROM json_each(?)),
      roster(list_id,user_id) AS (
        SELECT id,owner_id FROM lists WHERE id IN editable
        UNION SELECT list_id,user_id FROM board_members WHERE list_id IN editable AND state='active'
      )
      SELECT list_id,username FROM roster JOIN users ON users.id=roster.user_id
      ORDER BY username COLLATE NOCASE,username`,JSON.stringify(editable.map(b=>b.id)));
    for(const person of people)rosters.get(person.list_id).push(person.username);
    for(const board of editable)board.assignees=rosters.get(board.id);
    data.people=profileDirectory(store,userId,members.map(m=>m.list_id));
    data.viewer_id=userId;
    data.viewer_username=data.people.find(person=>person.id===userId)?.username;
    data.workspace_owner = workspaceOwner;
    const lastBoard = get('SELECT list_id FROM last_open_boards WHERE user_id=?',userId)?.list_id;
    data.last_board_id = data.lists.find(b=>b.id===lastBoard && !b.deleted_at)?.id ?? null;
    data.invitations = all(`SELECT m.id,m.list_id,b.name,m.role,m.sharing,u.username AS inviter
      FROM board_members m JOIN lists b ON b.id=m.list_id JOIN users u ON u.id=m.invited_by
      WHERE m.user_id=? AND m.state='pending' AND b.deleted_at IS NULL ORDER BY b.name`,userId);
    return data;
  }

  function setReaction(taskId,emoji,updateId=null) {
    return store.transaction(()=>{
      const task=store.findTask(taskId);
      board(task?.list_id,'open');
      if(updateId!==null) {
        const update=get('SELECT item_source_id FROM item_updates WHERE id=? AND (list_id=? OR (list_id IS NULL AND ?))',updateId,task.list_id,Number(workspaceOwner));
        if(!update)throw new InputError('Update unavailable.',404);
        if(update.item_source_id!==taskSourceKey(task)) {
          const child=task.checklist.find(c=>childSourceKey(c)===update.item_source_id);
          if(!child)throw new InputError('Update unavailable.',404);
          if(child.archived_at)throw new InputError('Restore this subitem before reacting.');
        }
      } else if(!JSON.parse(get('SELECT custom_columns FROM lists WHERE id=?',task.list_id).custom_columns).some(c=>c.type==='reactions')) {
        throw new InputError('Add a Reactions column to this board first.',409);
      }
      if(task.deleted_at || task.archived_at) throw new InputError('Restore this item before reacting.');
      const {username}=get('SELECT username FROM users WHERE id=?',userId);
      store.writeReaction(updateId===null?'item':'update',updateId??taskId,username,emoji);
      return {ok:true};
    });
  }

  function people(id) {
    const owner=board(id,'share').role==='owner';
    return all(`SELECT m.id,u.username,i.username AS inviter,m.delivery_kind,c.address IS NOT NULL AS has_contact,m.role,m.sharing,m.state,p.user_id IS NOT NULL AS needs_setup
      FROM board_members m JOIN users u ON u.id=m.user_id JOIN users i ON i.id=m.invited_by
      LEFT JOIN account_contacts c ON c.user_id=m.user_id AND c.kind=m.delivery_kind
      LEFT JOIN pending_accounts p ON p.user_id=m.user_id
      WHERE m.list_id=? AND m.state<>'removed' AND (? OR (m.invited_by=? AND m.state='pending'))
      ORDER BY u.username`,id,Number(owner),userId)
      .map(({has_contact,...person})=>({...person,delivery_kind:has_contact || canonicalContact(person.username)?.kind===person.delivery_kind ? person.delivery_kind : null}));
  }

  function validate(role, sharing) {
    if (!['view','edit'].includes(role) || typeof sharing !== 'boolean') throw new InputError('Choose a permission and sharing setting.');
  }

  function invite(id, {contact, username, role = 'view', sharing = false, sms_consent}, sendsTexts=false) {
    const access = board(id,'share');
    validate(role,sharing);
    if (access.role!=='owner' && (sharing || (role === 'edit' && access.role === 'view'))) throw denied();
    const recipient = contact ?? username;
    if (typeof recipient !== 'string' || recipient.length > 254) throw new InputError('Enter an email address or mobile number.');
    const normalized = contactAddress(recipient);
    return store.transaction(() => {
      // Preserve exact legacy usernames, including numeric usernames, on the original API.
      let user = (contact === undefined || !normalized) && get('SELECT id,username FROM users WHERE username=?',recipient.trim());
      if (!user && normalized) user = contactAccount(store,normalized.address);
      if (!user) {
        if (!normalized) throw new InputError('Enter a valid email address or mobile number. Include the country code for international numbers.');
        user = {id:randomUUID(),username:normalized.address};
        run('INSERT INTO users(id,username,salt,password_hash) VALUES(?,?,?,?)',user.id,normalized.address,randomUUID(),randomBytes(64).toString('hex'));
        run('INSERT INTO pending_accounts(user_id) VALUES(?)',user.id);
      }
      const delivery=normalized && (canonicalContact(user.username)?.address===normalized.address || get('SELECT 1 FROM account_contacts WHERE user_id=? AND address=?',user.id,normalized.address)) ? normalized.kind : null;
      if (sendsTexts && delivery==='sms') requireSmsConsent(sms_consent);
      const needsSetup = Boolean(get('SELECT 1 FROM pending_accounts WHERE user_id=?',user.id));
      return inviteUser(id,user.id,role,sharing,needsSetup,access.role==='owner',delivery);
    });
  }

  function inviteUser(id, recipientId, role, sharing, needsSetup, owner, delivery) {
    if (get('SELECT 1 FROM lists WHERE id=? AND owner_id=?',id,recipientId)) throw new InputError('The owner already has access.');
    const existing = get('SELECT state FROM board_members WHERE list_id=? AND user_id=?',id,recipientId);
    if (existing && existing.state !== 'removed') throw new InputError('This person already has access or a pending invitation.',409);
    if (existing && !owner) throw denied();
    const invitationId = randomUUID();
    run(`INSERT INTO board_members(id,list_id,user_id,invited_by,role,sharing,state,delivery_kind) VALUES(?,?,?,?,?,?,'pending',?)
      ON CONFLICT(list_id,user_id) DO UPDATE SET id=excluded.id,invited_by=excluded.invited_by,
      role=excluded.role,sharing=excluded.sharing,state='pending',delivery_kind=excluded.delivery_kind`,invitationId,id,recipientId,userId,role,Number(sharing),delivery);
    return {id:invitationId,needs_setup:needsSetup};
  }

  function manage(id, memberId, changes) {
    board(id,'owner');
    const member = get("SELECT * FROM board_members WHERE id=? AND list_id=? AND state<>'removed'",memberId,id);
    if (!member) throw missing();
    const role = changes.role ?? member.role;
    const sharing = changes.sharing ?? Boolean(member.sharing);
    validate(role,sharing);
    const state = changes.remove === true ? 'removed' : member.state;
    return store.transaction(() => {
      if (state==='removed') {
        run('DELETE FROM setup_codes WHERE invitation_id=?',memberId);
        run('DELETE FROM invitation_emails WHERE invitation_id=?',memberId);
      }
      run('UPDATE board_members SET role=?,sharing=?,state=? WHERE id=?',role,Number(sharing),state,memberId);
      // Accepted memberships are independent. Outstanding offers must stay within the inviter's authority.
      const canceled = all(`DELETE FROM board_members WHERE list_id=? AND invited_by=? AND state='pending'
        AND (? OR (role='edit' AND ?='view')) RETURNING id`,id,member.user_id,Number(!sharing || state==='removed'),role);
      return {removed_ids:[...canceled.map(row=>row.id), ...(state==='removed'?[memberId]:[])]};
    });
  }

  function accept(id) {
    const invitation = get(`SELECT m.list_id FROM board_members m JOIN lists b ON b.id=m.list_id
      WHERE m.id=? AND m.user_id=? AND m.state IN ('pending','active') AND b.deleted_at IS NULL`,id,userId);
    if (!invitation) throw missing();
    run("UPDATE board_members SET state='active' WHERE id=?",id);
    return invitation;
  }

  function asset(filename, boardId) {
    const ids = boardId ? [boardId] : accessibleBoards().map(m => m.list_id);
    if (workspaceOwner && get('SELECT 1 FROM uploads WHERE filename=? AND user_id=? AND list_id IS NULL',filename,userId)) return true;
    return Boolean(get(`SELECT 1 FROM item_updates u, json_each(u.assets) a
      WHERE (u.list_id IN (SELECT value FROM json_each(?)) OR (? AND u.list_id IS NULL)) AND
      CAST(json_extract(a.value,'$.id') AS TEXT)||'.'||lower(ltrim(json_extract(a.value,'$.file_extension'),'.'))=? LIMIT 1`,
    JSON.stringify(ids),Number(workspaceOwner),filename));
  }

  function requireWorkspaceOwner() { if (!workspaceOwner) throw denied(); }
  return {workspaceOwner, accessibleBoards, board, requireWorkspaceOwner, people, invite, manage, accept, snapshot, asset, setReaction};
}
