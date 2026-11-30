import {installAccountSchema} from './account-schema.mjs';
import { DatabaseSync } from 'node:sqlite';
import {canonicalEmoji} from '../public/emoji.mjs';
import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export const STATUSES = ['todo', 'doing', 'waiting', 'done'];
export const PRIORITIES = ['none', 'low', 'medium', 'high'];
export const REPEATS = ['none', 'daily', 'weekdays', 'weekly', 'monthly'];
const reactionTargets = {
  item: {table:'item_reactions', key:'task_id', parent:'tasks'},
  update: {table:'update_reactions', key:'update_id', parent:'item_updates'}
};
function reactionColumn({table,key,parent}) {
  return `(SELECT json_group_array(json_object('username',username,'emoji',emoji) ORDER BY username)
    FROM ${table} WHERE ${key}=${parent}.id) AS reactions`;
}
export function taskSourceKey(task) { return task.source_id || 'daybook:'+task.id; }
export function childSourceKey(child) { return child.source_id || (/^\d+$/.test(child.id) ? 'monday:' : 'daybook:') + child.id; }
export class InputError extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}
export function today(timeZone = 'America/Phoenix', now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
export function validDate(value) {
  if (!value) return '';
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number(value.slice(0, 4)) < 1900 || Number(value.slice(0, 4)) > 2200) throw new InputError('Use a valid date.');
  const parsed = new Date(value + 'T12:00:00Z');
  if (isNaN(parsed) || parsed.toISOString().slice(0, 10) !== value) throw new InputError('Use a valid date.');
  return value;
}
export function nextDate(base, repeat, currentDay) {
  let value = validDate(base || currentDay);
  do {
    const d = new Date(value + 'T12:00:00Z');
    if (repeat === 'monthly') {
      const day = d.getUTCDate();
      d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(day, last));
    } else {
      d.setUTCDate(d.getUTCDate() + (repeat === 'weekly' ? 7 : 1));
      if (repeat === 'weekdays') while ([0, 6].includes(d.getUTCDay())) d.setUTCDate(d.getUTCDate() + 1);
    }
    value = d.toISOString().slice(0, 10);
  } while (value <= currentDay);
  return value;
}
function string(value, max, label, required = false) {
  if (typeof value !== 'string' || value.length > max || (required && !value.trim())) throw new InputError(`${label} must be ${required ? '1–' : 'at most '}${max} characters.`);
  return value.trim();
}
function choice(value, values, label) {
  if (!values.includes(value)) throw new InputError(`Invalid ${label}.`);
  return value;
}
function customColumn(column) {
  if (!column || typeof column!=='object' || !/^col_[a-z0-9]{8,40}$/.test(column.id)) throw new InputError('Invalid column.');
  return {id:column.id,name:string(column.name,40,'Column name',true),type:choice(column.type,['text','number','date','status','reactions'],'column type')};
}

export function openStore(path, timeZone = 'America/Phoenix') {
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(path);
  const groupSchema=`CREATE TABLE IF NOT EXISTS board_groups (
    id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id), name TEXT NOT NULL,
    color TEXT NOT NULL DEFAULT '#579bfc', position INTEGER NOT NULL DEFAULT 0,
    version INTEGER NOT NULL DEFAULT 1, deleted_at TEXT)`;
  db.exec(`PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE COLLATE NOCASE, salt TEXT NOT NULL, password_hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id), csrf TEXT NOT NULL, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS lists (id TEXT PRIMARY KEY, name TEXT NOT NULL UNIQUE, color TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS last_open_boards (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id), title TEXT NOT NULL,
      notes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'todo', priority TEXT NOT NULL DEFAULT 'none',
      due_date TEXT NOT NULL DEFAULT '', category TEXT NOT NULL DEFAULT '', quantity TEXT NOT NULL DEFAULT '',
      repeat TEXT NOT NULL DEFAULT 'none', checklist TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL, completed_at TEXT, deleted_at TEXT,
      source_id TEXT UNIQUE, next_task_id TEXT, version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS tasks_list ON tasks(list_id);
    CREATE INDEX IF NOT EXISTS tasks_due ON tasks(due_date);
    CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires);
    CREATE TABLE IF NOT EXISTS login_attempts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, reset_at INTEGER NOT NULL);
    ${groupSchema};
    CREATE TABLE IF NOT EXISTS item_updates (
      id TEXT PRIMARY KEY, item_source_id TEXT NOT NULL, creator TEXT NOT NULL,
      created_at TEXT NOT NULL, text_body TEXT NOT NULL DEFAULT '',
      assets TEXT NOT NULL DEFAULT '[]', replies TEXT NOT NULL DEFAULT '[]'
    );
    CREATE INDEX IF NOT EXISTS item_updates_item ON item_updates(item_source_id);
    CREATE TABLE IF NOT EXISTS automation_rules (
      id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id), name TEXT NOT NULL,
      trigger_type TEXT NOT NULL, trigger_value TEXT NOT NULL DEFAULT '',
      action_type TEXT NOT NULL, action_value TEXT NOT NULL DEFAULT '',
      enabled INTEGER NOT NULL DEFAULT 1, source_id TEXT UNIQUE, version INTEGER NOT NULL DEFAULT 1
    );
    CREATE INDEX IF NOT EXISTS automation_rules_list ON automation_rules(list_id);
    CREATE TABLE IF NOT EXISTS automation_events (
      id TEXT PRIMARY KEY, rule_id TEXT NOT NULL REFERENCES automation_rules(id) ON DELETE CASCADE,
      task_id TEXT, event_key TEXT NOT NULL, description TEXT NOT NULL,
      created_at TEXT NOT NULL, UNIQUE(rule_id,event_key)
    );
    CREATE INDEX IF NOT EXISTS automation_events_created ON automation_events(created_at DESC);
    `);
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'assignee')) {
    db.exec("ALTER TABLE tasks ADD COLUMN assignee TEXT NOT NULL DEFAULT ''");
  }
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'external_data')) db.exec("ALTER TABLE tasks ADD COLUMN external_data TEXT NOT NULL DEFAULT '{}'");
  if (!db.prepare('PRAGMA table_info(lists)').all().some(c => c.name === 'source_id')) db.exec('ALTER TABLE lists ADD COLUMN source_id TEXT');
  if (!db.prepare('PRAGMA table_info(lists)').all().some(c => c.name === 'column_labels')) db.exec("ALTER TABLE lists ADD COLUMN column_labels TEXT NOT NULL DEFAULT '{}'");
  if (!db.prepare('PRAGMA table_info(lists)').all().some(c => c.name === 'custom_columns')) db.exec("ALTER TABLE lists ADD COLUMN custom_columns TEXT NOT NULL DEFAULT '[]'");
  if (!db.prepare('PRAGMA table_info(lists)').all().some(c => c.name === 'status_settings')) db.exec("ALTER TABLE lists ADD COLUMN status_settings TEXT NOT NULL DEFAULT '{}'");
  if (!db.prepare('PRAGMA table_info(lists)').all().some(c => c.name === 'subitem_status_settings')) db.exec("ALTER TABLE lists ADD COLUMN subitem_status_settings TEXT NOT NULL DEFAULT '{}'");
  if (!db.prepare('PRAGMA table_info(lists)').all().some(c => c.name === 'deleted_at')) db.exec('ALTER TABLE lists ADD COLUMN deleted_at TEXT');
  if (!db.prepare('PRAGMA table_info(lists)').all().some(c => c.name === 'version')) db.exec('ALTER TABLE lists ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
  if (!db.prepare('PRAGMA table_info(board_groups)').all().some(c => c.name === 'version')) db.exec('ALTER TABLE board_groups ADD COLUMN version INTEGER NOT NULL DEFAULT 1');
  if (!db.prepare('PRAGMA table_info(board_groups)').all().some(c=>c.name==='deleted_at')) {
    db.exec(`BEGIN IMMEDIATE;
      ALTER TABLE board_groups RENAME TO board_groups_before_trash;
      ${groupSchema};
      INSERT INTO board_groups(id,list_id,name,color,position,version) SELECT id,list_id,name,color,position,version FROM board_groups_before_trash;
      DROP TABLE board_groups_before_trash;
      COMMIT;`);
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS active_group_name ON board_groups(list_id,name) WHERE deleted_at IS NULL');
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c=>c.name==='deleted_group_id')) db.exec('ALTER TABLE tasks ADD COLUMN deleted_group_id TEXT');
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'archived_at')) db.exec('ALTER TABLE tasks ADD COLUMN archived_at TEXT');
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'converted_into')) db.exec('ALTER TABLE tasks ADD COLUMN converted_into TEXT');
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'completed_on')) db.exec("ALTER TABLE tasks ADD COLUMN completed_on TEXT NOT NULL DEFAULT ''");
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'custom_values')) db.exec("ALTER TABLE tasks ADD COLUMN custom_values TEXT NOT NULL DEFAULT '{}'");
  if (!db.prepare('PRAGMA table_info(tasks)').all().some(c => c.name === 'order_position')) {
    db.exec('ALTER TABLE tasks ADD COLUMN order_position INTEGER NOT NULL DEFAULT 0');
    const rows = db.prepare('SELECT id,list_id,category FROM tasks ORDER BY list_id,category,created_at DESC,id').all();
    const setPosition = db.prepare('UPDATE tasks SET order_position=? WHERE id=?');
    let group = '', position = 0;
    for (const row of rows) {
      const key = JSON.stringify([row.list_id,row.category]);
      if (key !== group) { group = key; position = 0; }
      setPosition.run(position++, row.id);
    }
  }
  const migrateLegacyOwner = !db.prepare("SELECT 1 FROM sqlite_master WHERE name='workspace_owner'").get();
  db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS lists_source_id ON lists(source_id);
    CREATE INDEX IF NOT EXISTS tasks_order ON tasks(list_id,category,order_position);
    CREATE TABLE IF NOT EXISTS workspace_owner (
      singleton INTEGER PRIMARY KEY CHECK(singleton=1), user_id TEXT NOT NULL REFERENCES users(id)
    );

    CREATE TABLE IF NOT EXISTS board_members (
      id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
      user_id TEXT NOT NULL REFERENCES users(id), invited_by TEXT NOT NULL REFERENCES users(id),
      role TEXT NOT NULL CHECK(role IN ('view','edit')), sharing INTEGER NOT NULL CHECK(sharing IN (0,1)),
      state TEXT NOT NULL CHECK(state IN ('pending','active','removed')), UNIQUE(list_id,user_id)
    );
    CREATE INDEX IF NOT EXISTS board_members_user ON board_members(user_id,state);
    CREATE TABLE IF NOT EXISTS pending_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE
    );
    CREATE TABLE IF NOT EXISTS setup_codes (
      invitation_id TEXT PRIMARY KEY REFERENCES board_members(id) ON DELETE CASCADE ON UPDATE CASCADE,
      code_hash TEXT NOT NULL, expires INTEGER NOT NULL, failures INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS invitation_emails (
      invitation_id TEXT PRIMARY KEY REFERENCES board_members(id) ON DELETE CASCADE ON UPDATE CASCADE,
      attempt TEXT NOT NULL, started_at INTEGER NOT NULL, state TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS invitation_texts (
      id TEXT PRIMARY KEY, invitation_id TEXT NOT NULL, actor TEXT NOT NULL, recipient TEXT NOT NULL,
      created_at INTEGER NOT NULL, state TEXT NOT NULL, message_sid TEXT UNIQUE, error_code TEXT, consent_notice TEXT
    );
    CREATE INDEX IF NOT EXISTS invitation_texts_member ON invitation_texts(invitation_id,created_at DESC);
    CREATE INDEX IF NOT EXISTS invitation_texts_created ON invitation_texts(created_at);
    CREATE TABLE IF NOT EXISTS uploads (
      filename TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
      list_id TEXT REFERENCES lists(id) ON DELETE CASCADE
    );`);
  if (migrateLegacyOwner) db.exec('INSERT INTO workspace_owner SELECT 1,id FROM users ORDER BY rowid LIMIT 1');
  const run = (sql, ...params) => db.prepare(sql).run(...params);
  const get = (sql, ...params) => db.prepare(sql).get(...params);
  const all = (sql, ...params) => db.prepare(sql).all(...params);
  function transaction(fn) {
    db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); db.exec('COMMIT'); return result; }
    catch (e) { db.exec('ROLLBACK'); throw e; }
  }
  function sourceKeys(task) { return [taskSourceKey(task),...task.checklist.map(childSourceKey)]; }
  if (!all('PRAGMA table_info(invitation_texts)').some(c => c.name === 'consent_notice')) {
    db.exec('ALTER TABLE invitation_texts ADD COLUMN consent_notice TEXT');
  }
  function updateBoardsBySource() {
    const boards = new Map();
    for (const task of all('SELECT id,list_id,source_id,checklist FROM tasks')) {
      for (const key of sourceKeys({...task, checklist: JSON.parse(task.checklist)})) {
        if (!boards.has(key)) boards.set(key, task.list_id);
        else if (boards.get(key) !== task.list_id) boards.set(key, null);
      }
    }
    return boards;
  }
  if (!all('PRAGMA table_info(item_updates)').some(c => c.name === 'list_id')) transaction(() => {
    db.exec('ALTER TABLE item_updates ADD COLUMN list_id TEXT REFERENCES lists(id) ON DELETE CASCADE');
    const boards = updateBoardsBySource();
    for (const {item_source_id} of all('SELECT DISTINCT item_source_id FROM item_updates')) {
      const board = boards.get(item_source_id);
      if (board) run('UPDATE item_updates SET list_id=? WHERE item_source_id=?', board, item_source_id);
    }
  });
  db.exec('CREATE INDEX IF NOT EXISTS item_updates_list ON item_updates(list_id,item_source_id)');
  if (!all('PRAGMA table_info(lists)').some(column=>column.name==='owner_id')) {
    // Replace the original workspace-wide unique board name without cascading into its child tables.
    db.exec('PRAGMA foreign_keys=OFF');
    try {
      transaction(()=>{
        if (all('PRAGMA table_info(lists)').some(column=>column.name==='owner_id')) return;
        db.exec(`CREATE TABLE owned_lists (
          id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
          source_id TEXT, column_labels TEXT NOT NULL DEFAULT '{}', custom_columns TEXT NOT NULL DEFAULT '[]',
          status_settings TEXT NOT NULL DEFAULT '{}', subitem_status_settings TEXT NOT NULL DEFAULT '{}',
          deleted_at TEXT, version INTEGER NOT NULL DEFAULT 1, owner_id TEXT REFERENCES users(id));
          INSERT INTO owned_lists SELECT id,name,color,position,source_id,column_labels,custom_columns,status_settings,
            subitem_status_settings,deleted_at,version,(SELECT user_id FROM workspace_owner) FROM lists;
          DROP TABLE lists;
          ALTER TABLE owned_lists RENAME TO lists;
          CREATE UNIQUE INDEX lists_source_id ON lists(source_id);
          CREATE UNIQUE INDEX lists_owner_name ON lists(owner_id,name COLLATE NOCASE);`);
        if (all('PRAGMA foreign_key_check').length) throw new Error('Board ownership migration found invalid references.');
      });
    } finally { db.exec('PRAGMA foreign_keys=ON'); }
  }
  const workspaceOwnerId=()=>get('SELECT user_id FROM workspace_owner')?.user_id??null;
  db.exec(`CREATE TABLE IF NOT EXISTS board_trash (
    id TEXT PRIMARY KEY, list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES tasks(id) ON DELETE CASCADE, object_id TEXT NOT NULL,
    position INTEGER NOT NULL, deleted_at TEXT NOT NULL, payload TEXT NOT NULL, cell_values TEXT NOT NULL DEFAULT '{}');
    CREATE UNIQUE INDEX IF NOT EXISTS trash_child ON board_trash(parent_id,object_id) WHERE parent_id IS NOT NULL;
    CREATE UNIQUE INDEX IF NOT EXISTS trash_column ON board_trash(list_id,object_id) WHERE parent_id IS NULL;
    CREATE INDEX IF NOT EXISTS trash_board ON board_trash(list_id);
    CREATE TABLE IF NOT EXISTS item_reactions (
      task_id TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
      username TEXT NOT NULL COLLATE NOCASE, emoji TEXT NOT NULL, PRIMARY KEY(task_id,username));
    CREATE TRIGGER IF NOT EXISTS rename_reaction_author AFTER UPDATE OF username ON users
      WHEN OLD.username IS NOT NEW.username COLLATE BINARY BEGIN
      UPDATE OR REPLACE item_reactions SET username=NEW.username WHERE username=OLD.username; END;
    CREATE TABLE IF NOT EXISTS signup_challenges (
      id TEXT PRIMARY KEY, contact TEXT NOT NULL, created INTEGER NOT NULL, expires INTEGER NOT NULL,
      proof TEXT, attempts INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS signup_contact ON signup_challenges(contact,created);
    CREATE TABLE IF NOT EXISTS signup_accounts (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      verified_at INTEGER NOT NULL, completed INTEGER NOT NULL DEFAULT 0,
      first_board TEXT REFERENCES lists(id) ON DELETE SET NULL);
    CREATE TABLE IF NOT EXISTS signup_sms_consents (
      id INTEGER PRIMARY KEY, phone TEXT NOT NULL, consented_at INTEGER NOT NULL,
      action TEXT NOT NULL CHECK(action IN ('request','resend')),
      notice_version TEXT NOT NULL, notice_text TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS signup_sms_consents_phone ON signup_sms_consents(phone,consented_at);
    `);
  if (get('PRAGMA user_version').user_version<23) transaction(()=>installAccountSchema(db));
  if (get('PRAGMA user_version').user_version<24) transaction(()=>db.exec(`
    CREATE TABLE IF NOT EXISTS update_reactions (
      update_id TEXT NOT NULL REFERENCES item_updates(id) ON DELETE CASCADE,
      username TEXT NOT NULL COLLATE NOCASE, emoji TEXT NOT NULL, PRIMARY KEY(update_id,username));
    CREATE TRIGGER IF NOT EXISTS rename_update_reaction_author AFTER UPDATE OF username ON users
      WHEN OLD.username IS NOT NEW.username COLLATE BINARY BEGIN
      UPDATE OR REPLACE update_reactions SET username=NEW.username WHERE username=OLD.username; END;
    PRAGMA user_version=24;`));
  if (!all('PRAGMA table_info(lists)').some(c=>c.name==='hidden_defaults'))
    db.exec('ALTER TABLE lists ADD COLUMN hidden_defaults TEXT');
  if (migrateLegacyOwner && !get('SELECT id FROM lists LIMIT 1')) transaction(() => {
    for (const [position, [name, color]] of [['Personal', '#548775'], ['Shopping', '#c4944d'], ['Household', '#8b78ae'], ['Morning routine', '#7795af']].entries())
      run('INSERT INTO lists(id,name,color,position,owner_id) VALUES(?,?,?,?,?)', randomUUID(), name, color, position,workspaceOwnerId());
  });
  run('UPDATE lists SET owner_id=(SELECT user_id FROM workspace_owner) WHERE owner_id IS NULL AND EXISTS(SELECT 1 FROM workspace_owner)');
  function taskRows(filter,...args) {
    return all(`SELECT tasks.*,${reactionColumn(reactionTargets.item)} FROM tasks `+filter,...args)
      .map(row=>({...row,checklist:JSON.parse(row.checklist),custom_values:JSON.parse(row.custom_values),reactions:JSON.parse(row.reactions)}));
  }
  function updateRows(filter,...args) {
    return all(`SELECT item_updates.*,${reactionColumn(reactionTargets.update)} FROM item_updates `+filter,...args)
      .map(row=>({...row,assets:JSON.parse(row.assets),replies:JSON.parse(row.replies),reactions:JSON.parse(row.reactions)}));
  }
  function writeReaction(kind,id,username,value,restoring=false) {
    const {table,key}=reactionTargets[kind];
    if(value===null && !restoring) {
      run(`DELETE FROM ${table} WHERE ${key}=? AND username=?`,id,username);
      return;
    }
    const emoji=canonicalEmoji(value);
    if(!emoji)throw new InputError('Choose a standard emoji.');
    const onConflict=restoring?'DO NOTHING':'DO UPDATE SET emoji=excluded.emoji WHERE emoji<>excluded.emoji';
    const result=run(`INSERT INTO ${table}(${key},username,emoji) VALUES(?,?,?) ON CONFLICT(${key},username) ${onConflict}`,id,username,emoji);
    if(restoring && !result.changes)throw new InputError(`A member has more than one reaction on this ${kind}.`);
  }
  function importReactions(kind,id,reactions) {
    if(reactions===undefined)return;
    if(!Array.isArray(reactions))throw new InputError(`Invalid ${kind} reactions.`);
    for(const reaction of reactions) {
      const username=string(reaction?.username,254,'Reaction author',true);
      writeReaction(kind,id,username,reaction.emoji,true);
    }
  }
  const findTask = id => taskRows('WHERE id=?',id)[0] ?? null;
  const firstPosition = (listId, category) => (get('SELECT MIN(order_position) AS position FROM tasks WHERE list_id=? AND category=?',listId,category)?.position ?? 1) - 1;
  const lastPosition = (listId, category) => (get('SELECT MAX(order_position) AS position FROM tasks WHERE list_id=? AND category=?',listId,category)?.position ?? -1) + 1;
  function validateTask(input, existing = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Invalid task.');
    const t = { title: '', list_id: '', notes: '', status: 'todo', priority: 'none', due_date: '', category: '', quantity: '', repeat: 'none', checklist: [], assignee: '', external_data: '{}', custom_values:{}, ...existing, ...input };
    t.title = string(t.title, 500, 'Title', true);
    t.notes = string(t.notes, 50000, 'Notes');
    t.category = string(t.category, 100, 'Section');
    t.quantity = string(t.quantity, 100, 'Quantity');
    t.assignee = string(t.assignee, 254, 'Person');
    if(typeof t.custom_values==='string')try{t.custom_values=JSON.parse(t.custom_values);}catch{throw new InputError('Invalid column values.');}
    if(!t.custom_values||typeof t.custom_values!=='object'||Array.isArray(t.custom_values)||Object.keys(t.custom_values).length>40)throw new InputError('Invalid column values.');
    t.custom_values=Object.fromEntries(Object.entries(t.custom_values).map(([key,value])=>{if(!/^col_[a-z0-9]{8,40}$/.test(key))throw new InputError('Invalid column value.');return [key,string(value,500,'Column value')];}));
    if (typeof t.list_id !== 'string' || !get('SELECT id FROM lists WHERE id=?', t.list_id)) throw new InputError('Choose an existing list.');
    if (!t.category && get("SELECT id FROM board_groups WHERE list_id=? AND name='Items' AND deleted_at IS NULL",t.list_id)) t.category='Items';
    const listSettings=get('SELECT status_settings,subitem_status_settings,custom_columns FROM lists WHERE id=?', t.list_id);
    const customStatuses = JSON.parse(listSettings?.status_settings || '{}');
    const subitemStatuses = JSON.parse(listSettings?.subitem_status_settings || '{}');
    for(const column of JSON.parse(listSettings?.custom_columns||'[]')){
      const value=t.custom_values[column.id];if(!value)continue;
      if(column.type==='reactions')throw new InputError('Choose your reaction from the emoji picker.');
      if(column.type==='number'&&!Number.isFinite(Number(value)))throw new InputError(`${column.name} must be a number.`);
      if(column.type==='date')validDate(value);
      if(column.type==='status'&&!STATUSES.includes(value)&&!Object.hasOwn(customStatuses,value))throw new InputError(`Choose a valid ${column.name} status.`);
    }
    if (!STATUSES.includes(t.status) && !(typeof t.status === 'string' && Object.hasOwn(customStatuses,t.status))) throw new InputError('Invalid status.');
    t.priority = choice(t.priority, PRIORITIES, 'priority');
    t.repeat = choice(t.repeat, REPEATS, 'repeat schedule');
    t.due_date = validDate(t.due_date);
    if (typeof t.external_data !== 'string' || t.external_data.length > 100000 || !t.external_data.trim().startsWith('{')) throw new InputError('Invalid source fields.');
    try { JSON.parse(t.external_data); } catch { throw new InputError('Invalid source fields.'); }
    if (!Array.isArray(t.checklist) || t.checklist.length > 1000) throw new InputError('A task can have up to 1,000 subitems.');
    t.checklist = t.checklist.map(c => {
      if (!c || typeof c !== 'object' || typeof c.done !== 'boolean') throw new InputError('Invalid subtask.');
      const status = c.status || (c.done ? 'done' : 'todo');
      if (!STATUSES.includes(status) && !(typeof status === 'string' && (Object.hasOwn(subitemStatuses,status)||Object.hasOwn(customStatuses,status)))) throw new InputError('Invalid subitem status.');
      return { id: typeof c.id === 'string' && c.id.length <= 80 ? c.id : randomUUID(), title: string(c.title, 500, 'Subtask', true), done: status === 'done' || subitemStatuses[status]?.done === true, status, status_touched: c.status_touched === true, status_blank: c.status_blank === true, archived_at: typeof c.archived_at === 'string' && !isNaN(Date.parse(c.archived_at)) ? c.archived_at : '', assignee: string(c.assignee || '', 254, 'Person'), due_date: validDate(c.due_date || ''), notes: string(c.notes || '', 50000, 'Subitem notes'), priority: choice(c.priority || 'none', PRIORITIES, 'priority'), source_id: c.source_id ? string(c.source_id, 300, 'Source ID') : '', external_data: typeof c.external_data === 'string' && c.external_data.length <= 100000 ? c.external_data : '{}' };
    });
    return t;
  }
  function insert(input) {
    const t = validateTask(input);
    const now = new Date().toISOString();
    const id = randomUUID();
    const source = input.source_id == null ? null : string(input.source_id, 300, 'Source ID', true);
    run(`INSERT INTO tasks(id,list_id,title,notes,status,priority,due_date,category,quantity,repeat,checklist,created_at,updated_at,completed_at,source_id,assignee,external_data,order_position,custom_values)
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, t.list_id, t.title, t.notes, t.status, t.priority, t.due_date, t.category, t.quantity, t.repeat, JSON.stringify(t.checklist), now, now, t.status === 'done' ? now : null, source, t.assignee, t.external_data, lastPosition(t.list_id,t.category),JSON.stringify(t.custom_values));
    if(input.completed_on)run('UPDATE tasks SET completed_on=? WHERE id=?',validDate(input.completed_on),id);
    return findTask(id);
  }
  function update(id, input) {
    return transaction(() => {
      const old = findTask(id);
      if (!old) throw new InputError('Task not found.', 404);
      if (input.version !== old.version) throw new InputError('This task changed in another tab. Refresh and try again.', 409);
      if (old.deleted_at && input.deleted !== false) throw new InputError('Restore this task before editing it.');
      if ('deleted' in input && typeof input.deleted !== 'boolean') throw new InputError('Invalid deletion state.');
      if ('archived' in input && typeof input.archived !== 'boolean') throw new InputError('Invalid archive state.');
      const t = validateTask(input, old);
      if (input.deleted===false && old.deleted_group_id) {
        t.category='';
        run('UPDATE tasks SET deleted_group_id=NULL WHERE id=?',id);
      }
      const now = new Date().toISOString();
      let nextId = old.next_task_id;
      if (old.status !== 'done' && t.status === 'done' && t.repeat !== 'none' && !nextId && !input.deleted) {
        const next = insert({ ...t, source_id: null, status: 'todo', due_date: nextDate(t.due_date, t.repeat, today(timeZone)), checklist: t.checklist.map(c => ({ ...c, id: randomUUID(), done: false, status: 'todo' })) });
        nextId = next.id;
      }
      const position = old.list_id!==t.list_id || old.category!==t.category ? firstPosition(t.list_id,t.category) : old.order_position;
      run(`UPDATE tasks SET list_id=?,title=?,notes=?,status=?,priority=?,due_date=?,category=?,quantity=?,repeat=?,checklist=?,updated_at=?,completed_at=?,deleted_at=?,next_task_id=?,assignee=?,external_data=?,archived_at=?,order_position=?,custom_values=?,version=version+1 WHERE id=?`,
        t.list_id, t.title, t.notes, t.status, t.priority, t.due_date, t.category, t.quantity, t.repeat, JSON.stringify(t.checklist), now,
        t.status === 'done' ? old.completed_at || now : null,
        input.deleted === true ? now : input.deleted === false ? null : old.deleted_at, nextId, t.assignee, t.external_data,
        input.archived === true ? now : input.archived === false ? null : old.archived_at, position,JSON.stringify(t.custom_values),id);
      if(input.completed_on!==undefined)run('UPDATE tasks SET completed_on=? WHERE id=?',validDate(input.completed_on),id);
      if ('checklist' in input) {
        const kept=new Set(t.checklist.map(child=>child.id));
        for (const [position,child] of old.checklist.entries()) {
          if (!kept.has(child.id)) saveTrashEntry(old.list_id,id,child,position,now);
        }
        run('DELETE FROM board_trash WHERE parent_id=? AND object_id IN (SELECT value FROM json_each(?))',id,JSON.stringify([...kept]));
      }
      if (old.list_id !== t.list_id) {
        const kept = new Set(sourceKeys(old));
        for (const row of all('SELECT payload FROM board_trash WHERE parent_id=?',id)) {
          const child=JSON.parse(row.payload),key=childSourceKey(child);
          run('UPDATE item_updates SET list_id=? WHERE list_id=? AND item_source_id=?',t.list_id,old.list_id,key);
        }
        run('UPDATE board_trash SET list_id=? WHERE parent_id=?',t.list_id,id);
        for (const key of sourceKeys({...t,id,source_id:old.source_id})) {
          if (kept.has(key)) run('UPDATE item_updates SET list_id=? WHERE list_id=? AND item_source_id=?',t.list_id,old.list_id,key);
        }
      }
      if(old.status!==t.status&&!old.deleted_at&&!old.archived_at&&!input.deleted&&!input.archived)runStatusAutomations(id,old.status,t.status,now);
      return findTask(id);
    });
  }
  function addUpdate(taskId, input, creator) {
    if(!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Invalid update.');
    const textBody=string(input.text_body||'',50000,'Update text');
    const assets=Array.isArray(input.assets)?input.assets:[];
    if(!textBody&&!assets.length)throw new InputError('Write an update or attach a file.');
    if(assets.length>10||assets.some(a=>!a||typeof a!=='object'||typeof a.id!=='string'||!/^local-[a-f0-9-]{36}$/.test(a.id)||typeof a.name!=='string'||a.name.length>200||typeof a.file_extension!=='string'||!/^[a-z0-9]{1,8}$/.test(a.file_extension)))throw new InputError('Invalid update attachments.');
    const author=string(creator,254,'Update author',true);
    return transaction(()=>{
      const task=findTask(taskId);
      if(!task)throw new InputError('Item not found.',404);
      if(task.deleted_at||task.archived_at)throw new InputError('Restore this item before posting an update.');
      const id='daybook:'+randomUUID(),itemSourceId=taskSourceKey(task),createdAt=new Date().toISOString();
      run('INSERT INTO item_updates(id,list_id,item_source_id,creator,created_at,text_body,assets) VALUES(?,?,?,?,?,?,?)',id,task.list_id,itemSourceId,author,createdAt,textBody,JSON.stringify(assets));
      return {id,list_id:task.list_id,item_source_id:itemSourceId,creator:author,created_at:createdAt,text_body:textBody,assets,replies:[],reactions:[]};
    });
  }
  function addSubitemUpdate(parentId,childId,input,creator){
    if(!input||typeof input!=='object'||Array.isArray(input))throw new InputError('Invalid update.');
    const textBody=string(input.text_body||'',50000,'Update text');
    const assets=Array.isArray(input.assets)?input.assets:[];
    if(!textBody&&!assets.length)throw new InputError('Write an update or attach a file.');
    if(assets.length>10||assets.some(a=>!a||typeof a!=='object'||typeof a.id!=='string'||!/^local-[a-f0-9-]{36}$/.test(a.id)||typeof a.name!=='string'||a.name.length>200||typeof a.file_extension!=='string'||!/^[a-z0-9]{1,8}$/.test(a.file_extension)))throw new InputError('Invalid update attachments.');
    const author=string(creator,254,'Update author',true);
    return transaction(()=>{
      const parent=findTask(parentId);
      if(!parent)throw new InputError('Item not found.',404);
      if(parent.deleted_at||parent.archived_at)throw new InputError('Restore this item before posting an update.');
      const child=parent.checklist.find(c=>c.id===childId);
      if(!child)throw new InputError('Subitem not found.',404);
      if(child.archived_at)throw new InputError('Restore this subitem before posting an update.');
      const id='daybook:'+randomUUID(),itemSourceId=childSourceKey(child),createdAt=new Date().toISOString();
      run('INSERT INTO item_updates(id,list_id,item_source_id,creator,created_at,text_body,assets) VALUES(?,?,?,?,?,?,?)',id,parent.list_id,itemSourceId,author,createdAt,textBody,JSON.stringify(assets));
      return {id,list_id:parent.list_id,item_source_id:itemSourceId,creator:author,created_at:createdAt,text_body:textBody,assets,replies:[],reactions:[]};
    });
  }
  function addSubitem(parentId,input){
    if(!input||typeof input!=='object'||Array.isArray(input))throw new InputError('Invalid subitem.');
    const title=string(input.title,500,'Subtask',true);
    return transaction(()=>{
      const parent=findTask(parentId);
      if(!parent)throw new InputError('Item not found.',404);
      if(parent.deleted_at||parent.archived_at)throw new InputError('Restore this item before adding a subitem.');
      const child={id:randomUUID(),title,done:false,status:'todo'};
      const validated=validateTask({...parent,checklist:[...parent.checklist,child]});
      run('UPDATE tasks SET checklist=?,updated_at=?,version=version+1 WHERE id=?',JSON.stringify(validated.checklist),new Date().toISOString(),parent.id);
      return findTask(parent.id);
    });
  }
  function addList(input,ownerId=workspaceOwnerId()) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Invalid list.');
    const name = string(input.name, 80, 'List name', true);
    const color = input.color || '#548775';
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new InputError('Invalid list color.');
    if (get('SELECT id FROM lists WHERE owner_id IS ? AND name=? COLLATE NOCASE',ownerId,name)) throw new InputError('You already have a board with that name.');
    const id = randomUUID();
    run('INSERT INTO lists(id,name,color,position,source_id,owner_id) VALUES(?,?,?,?,?,?)', id, name, color, get('SELECT count(*) AS n FROM lists WHERE owner_id IS ?',ownerId).n, input.source_id || null,ownerId);
    return get('SELECT * FROM lists WHERE id=?', id);
  }
  function updateList(id, input) {
    return transaction(() => {
      const old=get('SELECT * FROM lists WHERE id=?',id);
      if(!old)throw new InputError('Board not found.',404);
      if(input.version!==old.version)throw new InputError('This board changed in another tab. Refresh and try again.',409);
      const name=input.name===undefined?old.name:string(input.name,80,'Board name',true);
      if(get('SELECT id FROM lists WHERE owner_id IS ? AND name=? COLLATE NOCASE AND id<>?',old.owner_id,name,id))throw new InputError('A board with that name already exists.');
      let columnLabels=old.column_labels,customColumns=old.custom_columns,statusSettings=old.status_settings,subitemStatusSettings=old.subitem_status_settings;
      if(input.column_labels!==undefined){
        if(!input.column_labels||typeof input.column_labels!=='object'||Array.isArray(input.column_labels))throw new InputError('Invalid column names.');
        const valid=['item','subitem','person','status','date','priority','reactions','board','quantity','repeat'];
        if(Object.keys(input.column_labels).some(key=>!valid.includes(key)))throw new InputError('Invalid column name.');
        columnLabels=JSON.stringify(Object.fromEntries(Object.entries(input.column_labels).map(([key,value])=>[key,string(value,40,'Column name',true)])));
      }
      if(input.custom_columns!==undefined){
        if(!Array.isArray(input.custom_columns)||input.custom_columns.length>30)throw new InputError('A board can have up to 30 added columns.');
        const ids=new Set();
        const nextColumns=input.custom_columns.map(column=>{
          column=customColumn(column);
          if(ids.has(column.id))throw new InputError('Invalid column.');
          ids.add(column.id);
          return column;
        });
        const previous=JSON.parse(old.custom_columns),savedRows=all('SELECT id,custom_values FROM tasks WHERE list_id=?',id);
        if(nextColumns.filter(c=>c.type==='reactions').length>1)throw new InputError('This board already has a Reactions column.');
        for(const column of nextColumns){
          const before=previous.find(oldColumn=>oldColumn.id===column.id);
          if (!before && get('SELECT id FROM board_trash WHERE list_id=? AND parent_id IS NULL AND object_id=?',id,column.id)) throw new InputError('Restore this column from Trash.',409);
          if(!before||before.type===column.type)continue;
          if([before.type,column.type].includes('reactions'))throw new InputError('Add or remove the Reactions column separately.');
          for(const row of savedRows){
            const value=JSON.parse(row.custom_values)[column.id];if(!value)continue;
            if(column.type==='number'&&!Number.isFinite(Number(value)))throw new InputError(`Clear nonnumeric values in ${before.name} before changing its type.`);
            if(column.type==='date')try{validDate(value);}catch{throw new InputError(`Clear nondate values in ${before.name} before changing its type.`);}
            if(column.type==='status'&&!STATUSES.includes(value)&&!Object.hasOwn(JSON.parse(old.status_settings),value))throw new InputError(`Clear other values in ${before.name} before changing it to Status.`);
          }
        }
        const removed=previous.filter(column=>!ids.has(column.id));
        const deletedAt=new Date().toISOString();
        for (const column of removed) {
          const cells={};
          for (const row of savedRows) {
            const values=JSON.parse(row.custom_values);
            if (Object.hasOwn(values,column.id)) cells[row.id]=values[column.id];
          }
          saveTrashEntry(id,null,column,previous.indexOf(column),deletedAt,cells);
        }
        if(removed.length)for(const row of savedRows){
          const values=JSON.parse(row.custom_values);let changed=false;
          for(const column of removed)if(Object.hasOwn(values,column.id)){delete values[column.id];changed=true;}
          if(changed)run('UPDATE tasks SET custom_values=?,version=version+1 WHERE id=?',JSON.stringify(values),row.id);
        }
        customColumns=JSON.stringify(nextColumns);
      }
      if(input.status_settings!==undefined){
        const settings=input.status_settings;
        if(!settings||typeof settings!=='object'||Array.isArray(settings)||Object.keys(settings).length>20)throw new InputError('Invalid status labels.');
        const normalized={};
        for(const [key,value] of Object.entries(settings)){
          if(!/^(todo|doing|waiting|done|custom_[a-z0-9]{4,32})$/.test(key)||!value||typeof value!=='object')throw new InputError('Invalid status label.');
          const label=string(value.label,40,'Status label',true),color=string(value.color,7,'Status color',true);
          if(!/^#[0-9a-f]{6}$/i.test(color))throw new InputError('Invalid status color.');
          normalized[key]={label,color};
        }
        for(const key of Object.keys(JSON.parse(old.status_settings)))if(key.startsWith('custom_')&&!Object.hasOwn(normalized,key)){
          if(get('SELECT id FROM tasks WHERE list_id=? AND status=? LIMIT 1',id,key)||all('SELECT checklist,custom_values FROM tasks WHERE list_id=?',id).some(row=>JSON.parse(row.checklist).some(child=>child.status===key)||Object.values(JSON.parse(row.custom_values)).includes(key)))throw new InputError('Move items out of this status before deleting its label.');
          if(get("SELECT id FROM automation_rules WHERE list_id=? AND trigger_type='status_changed' AND trigger_value=? LIMIT 1",id,key))throw new InputError('Remove automations using this status before deleting its label.');
        }
        statusSettings=JSON.stringify(normalized);
      }
      if(input.subitem_status_settings!==undefined){
        const settings=input.subitem_status_settings;
        if(!settings||typeof settings!=='object'||Array.isArray(settings)||Object.keys(settings).length>30)throw new InputError('Invalid subitem status labels.');
        const normalized={};
        for(const [key,value] of Object.entries(settings)){
          if(!/^(todo|doing|waiting|done|custom_[a-z0-9]{4,32})$/.test(key)||!value||typeof value!=='object')throw new InputError('Invalid subitem status label.');
          const label=string(value.label,40,'Subitem status label',true),color=string(value.color,7,'Subitem status color',true);
          if(!/^#[0-9a-f]{6}$/i.test(color))throw new InputError('Invalid subitem status color.');
          normalized[key]={label,color,done:value.done===true};
        }
        for(const key of Object.keys(JSON.parse(old.subitem_status_settings)))if(key.startsWith('custom_')&&!Object.hasOwn(normalized,key)&&all('SELECT checklist FROM tasks WHERE list_id=?',id).some(row=>JSON.parse(row.checklist).some(child=>child.status===key)))throw new InputError('Move subitems out of this status before deleting its label.');
        subitemStatusSettings=JSON.stringify(normalized);
      }
      const deletedAt=input.deleted===true?new Date().toISOString():input.deleted===false?null:old.deleted_at;
      run('UPDATE lists SET name=?,column_labels=?,custom_columns=?,status_settings=?,subitem_status_settings=?,deleted_at=?,version=version+1 WHERE id=?',name,columnLabels,customColumns,statusSettings,subitemStatusSettings,deletedAt,id);
      return get('SELECT * FROM lists WHERE id=?',id);
    });
  }
  function importData(data) {
    if (!data || !Array.isArray(data.tasks) || data.tasks.length > 20000) throw new InputError('Choose a valid export with at most 20,000 tasks.');
    if (data.lists !== undefined && (!Array.isArray(data.lists) || data.lists.length > 200)) throw new InputError('An import can contain up to 200 lists.');
    if (data.groups !== undefined && (!Array.isArray(data.groups) || data.groups.length > 2000)) throw new InputError('An import can contain up to 2,000 groups.');
    if (data.updates !== undefined && (!Array.isArray(data.updates) || data.updates.length > 20000)) throw new InputError('An import can contain up to 20,000 updates.');
    if (data.automations !== undefined && (!Array.isArray(data.automations) || data.automations.length > 2000)) throw new InputError('An import can contain up to 2,000 automations.');
    if (data.board_trash!==undefined && (!Array.isArray(data.board_trash) || data.board_trash.length>100000)) throw new InputError('Invalid Trash entries.');
    return transaction(() => {
      const mapping = new Map();
      const ownerId=workspaceOwnerId();
      function requireImportBoard(id) {
        if (typeof id!=='string' || !get('SELECT id FROM lists WHERE id=? AND owner_id IS ?',id,ownerId)) throw new InputError('Choose a board you own for this import.');
        return id;
      }
      for (const l of data.lists || []) {
        if (!l || typeof l !== 'object') throw new InputError('Invalid list.');
        const name = string(l.name, 80, 'List name', true);
        const sameName=get('SELECT id FROM lists WHERE owner_id IS ? AND name=? COLLATE NOCASE',ownerId,name);
        const existing = l.source_id ? get('SELECT id FROM lists WHERE source_id=?', l.source_id) : sameName;
        if (existing) requireImportBoard(existing.id);
        const found = existing || (l.source_id && sameName ? addList({...l,name:`${name.slice(0,65)} (${String(l.source_id).slice(-8)})`}) : addList(l));
        mapping.set(l.id, found.id);
        if (data.format==='daybook-v1' && l.hidden_defaults!=null) {
          const hidden=typeof l.hidden_defaults==='string'?JSON.parse(l.hidden_defaults):l.hidden_defaults;
          if (!Array.isArray(hidden) || hidden.some(k=>!['person','status','date','priority','board','quantity','repeat'].includes(k))) throw new InputError('Invalid hidden board columns.');
          run('UPDATE lists SET hidden_defaults=? WHERE id=?',JSON.stringify(hidden),found.id);
        }
        if(!existing&&data.format==='daybook-v1'&&l.deleted_at){
          const deletedAt=new Date(l.deleted_at);
          if(!Number.isFinite(deletedAt.getTime()))throw new InputError('Invalid board deletion date.');
          run('UPDATE lists SET deleted_at=? WHERE id=?',deletedAt.toISOString(),found.id);
        }
        if(data.format==='daybook-v1'&&(l.column_labels||l.custom_columns||l.status_settings||l.subitem_status_settings)){
          const labels=typeof l.column_labels==='string'?JSON.parse(l.column_labels):l.column_labels||{};
          const customColumns=typeof l.custom_columns==='string'?JSON.parse(l.custom_columns):l.custom_columns||[];
          const statuses=typeof l.status_settings==='string'?JSON.parse(l.status_settings):l.status_settings||{};
          const subStatuses=typeof l.subitem_status_settings==='string'?JSON.parse(l.subitem_status_settings):l.subitem_status_settings||{};
          run('UPDATE lists SET column_labels=?,custom_columns=?,status_settings=?,subitem_status_settings=? WHERE id=?',JSON.stringify(labels),JSON.stringify(customColumns),JSON.stringify(statuses),JSON.stringify(subStatuses),found.id);
        }
      }
      for (const group of data.groups || []) {
        if (!group || typeof group !== 'object') throw new InputError('Invalid group.');
        const listId = requireImportBoard(mapping.get(group.list_id) || group.list_id);
        const name = string(group.name, 100, 'Group name', true);
        const trashed=data.format==='daybook-v1' && group.deleted_at ? new Date(group.deleted_at) : null;
        if (trashed && !Number.isFinite(trashed.getTime())) throw new InputError('Invalid group deletion date.');
        const deletedAt=trashed?.toISOString()??null;
        const found=get('SELECT id FROM board_groups WHERE list_id=? AND name=? AND deleted_at IS ?',listId,name,deletedAt)
          ||addGroup({...group,name,list_id:listId},deletedAt);
        if(group.id)mapping.set(`group:${group.id}`,found.id);
      }
      let imported = 0, skipped = 0;
      for (const input of data.tasks) {
        if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Invalid task.');
        const sourceId = input.source_id || (data.format === 'daybook-v1' && input.id ? `daybook:${input.id}` : null);
        if (sourceId) {
          const found=get('SELECT id,list_id FROM tasks WHERE source_id=? OR id=?', sourceId, input.id || '');
          if(found){requireImportBoard(found.list_id);if(typeof input.id==='string')mapping.set(`task:${input.id}`,found.id);skipped++;continue;}
        }
        const listId = requireImportBoard(mapping.get(input.list_id) || input.list_id);
        const task = insert({ ...input, list_id: listId, source_id: sourceId });
        if (data.format === 'daybook-v1') {
          importReactions('item',task.id,input.reactions);
          const timestamp = v => typeof v === 'string' && !isNaN(Date.parse(v)) ? new Date(v).toISOString() : null;
          const position=Number.isSafeInteger(input.order_position)?input.order_position:task.order_position;
          const deletedGroup=mapping.get('group:'+input.deleted_group_id);
          if (deletedGroup && timestamp(input.deleted_at) && get('SELECT id FROM board_groups WHERE id=? AND list_id=? AND deleted_at IS NOT NULL',deletedGroup,listId)) {
            run('UPDATE tasks SET deleted_group_id=? WHERE id=?',deletedGroup,task.id);
          }
          run('UPDATE tasks SET created_at=?,updated_at=?,completed_at=?,deleted_at=?,archived_at=?,completed_on=?,order_position=? WHERE id=?', timestamp(input.created_at) || task.created_at, timestamp(input.updated_at) || task.updated_at, task.status === 'done' ? timestamp(input.completed_at) || task.completed_at : null, timestamp(input.deleted_at), timestamp(input.archived_at), validDate(input.completed_on||''), position, task.id);
        }
        if (typeof input.id === 'string') mapping.set(`task:${input.id}`, task.id);
        imported++;
      }
      for (const input of data.tasks) {
        if (typeof input.id !== 'string') continue;
        const id = mapping.get(`task:${input.id}`);
        if(!id)continue;
        const next = typeof input.next_task_id==='string'?mapping.get(`task:${input.next_task_id}`):null;
        if(next)run('UPDATE tasks SET next_task_id=? WHERE id=?', next, id);
        const converted=typeof input.converted_into==='string'?mapping.get(`task:${input.converted_into}`):null;
        if(converted)run('UPDATE tasks SET converted_into=? WHERE id=?',converted,id);
      }
      let updatesImported=0,updatesSkipped=0;
      for (const row of data.board_trash || []) {
        if (!row || !Number.isSafeInteger(row.position) || row.position<0 || typeof row.deleted_at!=='string' || !Number.isFinite(Date.parse(row.deleted_at))) throw new InputError('Invalid Trash entry.');
        const listId=requireImportBoard(mapping.get(row.list_id)||row.list_id);
        let object,cells;
        try { object=JSON.parse(row.payload);cells=JSON.parse(row.cell_values); }
        catch { throw new InputError('Invalid Trash entry.'); }
        if (!object || object.id!==row.object_id || !cells || typeof cells!=='object' || Array.isArray(cells)) throw new InputError('Invalid Trash entry.');
        const deletedAt=new Date(row.deleted_at).toISOString();
        if (row.parent_id) {
          const parent=findTask(mapping.get('task:'+row.parent_id)||row.parent_id);
          if (!parent || parent.list_id!==listId) throw new InputError('Choose an existing parent item.');
          if (parent.checklist.some(child=>child.id===object.id)) continue;
          const child=validateTask({...parent,checklist:[object]}).checklist[0];
          saveTrashEntry(listId,parent.id,child,row.position,deletedAt);
        } else {
          const column=customColumn(object),mapped={};
          if (JSON.parse(get('SELECT custom_columns FROM lists WHERE id=?',listId).custom_columns).some(c=>c.id===column.id)) continue;
          for (const [original,value] of Object.entries(cells)) {
            const id=mapping.get('task:'+original)||original;
            if(get('SELECT id FROM tasks WHERE id=? AND list_id=?',id,listId)) mapped[id]=string(value,500,'Column value');
          }
          saveTrashEntry(listId,null,column,row.position,deletedAt,mapped);
        }
      }
      const updateBoards = data.updates?.length ? updateBoardsBySource() : new Map();
      for(const u of data.updates||[]){
        if(!u||typeof u!=='object'||Array.isArray(u))throw new InputError('Invalid update.');
        const id=string(u.id,80,'Update ID',true);
        const itemSourceId=string(u.item_source_id,100,'Item source ID',true);
        const creator=string(u.creator||'Unknown',254,'Update author');
        const createdAt=string(u.created_at,40,'Update date',true);
        if(!Number.isFinite(Date.parse(createdAt)))throw new InputError('Invalid update date.');
        const textBody=string(u.text_body||'',50000,'Update text');
        const assets=JSON.stringify(u.assets||[]),replies=JSON.stringify(u.replies||[]);
        if(assets.length>100000||replies.length>100000)throw new InputError('Update attachments are too large.');
        for (const asset of Array.isArray(u.assets)?u.assets:[]) {
          if (!asset?.id || !String(asset.id).startsWith('local-')) continue;
          const upload=get('SELECT list_id FROM uploads WHERE filename=?',asset.id+'.'+asset.file_extension);
          if (upload?.list_id) requireImportBoard(upload.list_id);
        }
        const board = mapping.get(u.list_id) || updateBoards.get(itemSourceId) || null;
        if (board) requireImportBoard(board);
        const result=run('INSERT INTO item_updates(id,list_id,item_source_id,creator,created_at,text_body,assets,replies) VALUES(?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING',id,board,itemSourceId,creator,createdAt,textBody,assets,replies);
        if(result.changes) {
          if(data.format==='daybook-v1')importReactions('update',id,u.reactions);
          updatesImported++;
        } else updatesSkipped++;
      }
      for(const input of data.automations||[]){
        const listId=requireImportBoard(mapping.get(input.list_id)||input.list_id);
        const sourceId=input.source_id||(data.format==='daybook-v1'&&input.id?`daybook:${input.id}`:null);
        const found=sourceId&&get('SELECT id,list_id FROM automation_rules WHERE source_id=?',sourceId)||input.id&&get('SELECT id,list_id FROM automation_rules WHERE id=?',input.id);
        if(found){requireImportBoard(found.list_id);if(input.id)mapping.set(`automation:${input.id}`,found.id);continue;}
        let actionValue=input.action_type==='move_group'?mapping.get(`group:${input.action_value}`)||input.action_value:input.action_value;
        if(input.action_type==='create_item'){const config=JSON.parse(input.action_value);actionValue=JSON.stringify({...config,group_id:mapping.get(`group:${config.group_id}`)||config.group_id||''});}
        const rule=validateAutomation({...input,list_id:listId,action_value:actionValue,enabled:!!input.enabled});
        const ruleId=randomUUID();
        run('INSERT INTO automation_rules(id,list_id,name,trigger_type,trigger_value,action_type,action_value,enabled,source_id) VALUES(?,?,?,?,?,?,?,?,?)',ruleId,listId,rule.name,rule.trigger_type,rule.trigger_value,rule.action_type,rule.action_value,rule.enabled?1:0,sourceId);
        if(input.id)mapping.set(`automation:${input.id}`,ruleId);
      }
      for(const event of data.automation_events||[]){
        if(!event||typeof event!=='object'||Array.isArray(event))throw new InputError('Invalid automation event.');
        const ruleId=mapping.get(`automation:${event.rule_id}`);
        if(!ruleId)continue;
        const key=string(event.event_key,200,'Automation event key',true);
        const description=string(event.description,600,'Automation event description',true);
        const createdAt=string(event.created_at,40,'Automation event date',true);
        if(!Number.isFinite(Date.parse(createdAt)))throw new InputError('Invalid automation event date.');
        run('INSERT INTO automation_events(id,rule_id,task_id,event_key,description,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(rule_id,event_key) DO NOTHING',randomUUID(),ruleId,mapping.get(`task:${event.task_id}`)||null,key,description,createdAt);
      }
      return data.updates ? { imported, skipped, updatesImported, updatesSkipped } : { imported, skipped };
    });
  }
  function addGroup(input,deletedAt=null) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new InputError('Invalid group.');
    const name = string(input.name, 100, 'Group name', true), color = input.color || '#579bfc';
    if (!/^#[0-9a-f]{6}$/i.test(color)) throw new InputError('Invalid group color.');
    if (typeof input.list_id !== 'string' || !get('SELECT id FROM lists WHERE id=?', input.list_id)) throw new InputError('Choose an existing board.');
    if (!deletedAt && get('SELECT id FROM board_groups WHERE list_id=? AND name=? AND deleted_at IS NULL', input.list_id, name)) throw new InputError('A group with that name already exists on this board.');
    const id = randomUUID();
    const position=deletedAt && Number.isSafeInteger(input.position) && input.position>=0 ? input.position
      :get('SELECT count(*) AS n FROM board_groups WHERE list_id=? AND deleted_at IS NULL',input.list_id).n;
    run('INSERT INTO board_groups(id,list_id,name,color,position,deleted_at) VALUES(?,?,?,?,?,?)', id,input.list_id,name,color,position,deletedAt);
    return get('SELECT * FROM board_groups WHERE id=?', id);
  }
  function resolveBoardGroups(listId) {
    return transaction(() => {
      if (!get('SELECT id FROM lists WHERE id=? AND deleted_at IS NULL',listId)) throw new InputError('Board not found.',404);
      const saved=new Set(all('SELECT name FROM board_groups WHERE list_id=? AND deleted_at IS NULL',listId).map(row=>row.name));
      const categories=all("SELECT COALESCE(NULLIF(category,''),'Items') AS name FROM tasks WHERE list_id=? AND deleted_at IS NULL AND archived_at IS NULL GROUP BY name ORDER BY MIN(order_position),name",listId);
      if (!saved.size && !categories.length && !get('SELECT id FROM board_groups WHERE list_id=?',listId)) categories.push({name:'Items'});
      const colors=['#579bfc','#a25ddc','#00c875','#fdab3d','#e2445c','#00c2e0'];
      for (const {name} of categories) {
        if (saved.has(name)) continue;
        addGroup({list_id:listId,name,color:colors[saved.size%colors.length]});
        saved.add(name);
      }
      if (saved.has('Items')) run("UPDATE tasks SET category='Items',version=version+1,updated_at=? WHERE list_id=? AND category='' AND deleted_at IS NULL",new Date().toISOString(),listId);
      return {ok:true};
    });
  }
  function updateGroup(id,input) {
    return transaction(() => {
      const old=get('SELECT * FROM board_groups WHERE id=?',id);
      if(!old)throw new InputError('Group not found.',404);
      if(input.version!==old.version)throw new InputError('This group changed in another tab. Refresh and try again.',409);
      if ('deleted' in input) {
        if (typeof input.deleted!=='boolean') throw new InputError('Invalid deletion state.');
        return setGroupTrashed(old,input.deleted,input.item_count);
      }
      if (old.deleted_at) throw new InputError('Restore this group before editing it.',409);
      const name=input.name===undefined?old.name:string(input.name,100,'Group name',true);
      const color=input.color===undefined?old.color:string(input.color,7,'Group color',true);
      if(!/^#[0-9a-f]{6}$/i.test(color))throw new InputError('Invalid group color.');
      if(get('SELECT id FROM board_groups WHERE list_id=? AND name=? AND id<>? AND deleted_at IS NULL',old.list_id,name,id))throw new InputError('A group with that name already exists on this board.');
      let position=old.position;
      if(input.position!==undefined){
        const ordered=all('SELECT id,position FROM board_groups WHERE list_id=? AND deleted_at IS NULL ORDER BY position,name',old.list_id);
        if(!Number.isInteger(input.position)||input.position<0||input.position>=ordered.length)throw new InputError('Invalid group position.');
        const oldIndex=ordered.findIndex(group=>group.id===id);
        if(input.position!==oldIndex){
          const [moving]=ordered.splice(oldIndex,1);ordered.splice(input.position,0,moving);
          for(const [index,group] of ordered.entries())if(group.id!==id&&group.position!==index)run('UPDATE board_groups SET position=?,version=version+1 WHERE id=?',index,group.id);
          position=input.position;
        }
      }
      run('UPDATE board_groups SET name=?,color=?,position=?,version=version+1 WHERE id=?',name,color,position,id);
      if(name!==old.name)run("UPDATE tasks SET category=?,version=version+1 WHERE list_id=? AND COALESCE(NULLIF(category,''),'Items')=? AND deleted_group_id IS NULL",name,old.list_id,old.name);
      return get('SELECT * FROM board_groups WHERE id=?',id);
    });
  }
  function setGroupTrashed(group,deleted,expectedCount) {
    if (!get('SELECT id FROM lists WHERE id=? AND deleted_at IS NULL',group.list_id)) throw new InputError('Restore the board first.',409);
    if (Boolean(group.deleted_at)===deleted) return group;
    const now=new Date().toISOString();
    if (deleted) {
      const moved=run(`UPDATE tasks SET deleted_at=?,deleted_group_id=?,updated_at=?,version=version+1
        WHERE list_id=? AND COALESCE(NULLIF(category,''),'Items')=? AND deleted_at IS NULL`,now,group.id,now,group.list_id,group.name);
      if (expectedCount!==undefined && moved.changes!==expectedCount) throw new InputError('The items in this group changed. Refresh the board and try again.',409);
      run('UPDATE board_groups SET deleted_at=?,version=version+1 WHERE id=?',now,group.id);
      run('UPDATE board_groups SET position=position-1,version=version+1 WHERE list_id=? AND deleted_at IS NULL AND position>?',group.list_id,group.position);
    } else {
      let name=group.name;
      for (let i=1;get('SELECT id FROM board_groups WHERE list_id=? AND name=? AND deleted_at IS NULL',group.list_id,name);i++) {
        const suffix=i===1?' (restored)':` (restored ${i})`;
        name=group.name.slice(0,100-suffix.length)+suffix;
      }
      const active=get('SELECT count(*) AS n FROM board_groups WHERE list_id=? AND deleted_at IS NULL',group.list_id).n;
      const position=Math.min(group.position,active);
      run('UPDATE board_groups SET position=position+1,version=version+1 WHERE list_id=? AND deleted_at IS NULL AND position>=?',group.list_id,position);
      run('UPDATE board_groups SET name=?,position=?,deleted_at=NULL,version=version+1 WHERE id=?',name,position,group.id);
      run('UPDATE tasks SET category=?,deleted_at=NULL,deleted_group_id=NULL,updated_at=?,version=version+1 WHERE list_id=? AND deleted_group_id=?',name,now,group.list_id,group.id);
    }
    return get('SELECT * FROM board_groups WHERE id=?',group.id);
  }
  function validateAutomation(input,existing={}){
    if(!input||typeof input!=='object'||Array.isArray(input))throw new InputError('Invalid automation.');
    const rule={name:'',trigger_type:'status_changed',trigger_value:'',action_type:'move_group',action_value:'',enabled:true,...existing,...input};
    rule.name=string(rule.name,120,'Automation name',true);
    rule.trigger_type=choice(rule.trigger_type,['status_changed','due_date_arrives','monthly'],'automation trigger');
    rule.action_type=choice(rule.action_type,['move_group','set_completed_on','notify','create_item','add_update'],'automation action');
    rule.trigger_value=string(rule.trigger_value,80,'Trigger value');
    rule.action_value=string(rule.action_value,500,'Action value');
    if(typeof rule.enabled!=='boolean')throw new InputError('Invalid automation state.');
    if(rule.trigger_type==='status_changed'){
      const settings=JSON.parse(get('SELECT status_settings FROM lists WHERE id=?',rule.list_id)?.status_settings||'{}');
      if(!STATUSES.includes(rule.trigger_value)&&!Object.hasOwn(settings,rule.trigger_value))throw new InputError('Choose a status on this board.');
      if(!['move_group','set_completed_on','add_update'].includes(rule.action_type))throw new InputError('Choose a status action.');
    }else if(rule.trigger_type==='due_date_arrives'){
      if(rule.action_type!=='notify')throw new InputError('Due date rules must create a reminder.');
      rule.trigger_value='';
    }else{
      if(!/^(?:[1-9]|[12][0-9]|3[01])$/.test(rule.trigger_value)||rule.action_type!=='create_item')throw new InputError('Choose a day of month for item creation.');
    }
    if(rule.action_type==='move_group'||rule.action_type==='create_item'){
      if(rule.action_type==='move_group'&&(rule.enabled||rule.action_value)&&!get('SELECT id FROM board_groups WHERE id=? AND list_id=?',rule.action_value,rule.list_id))throw new InputError('Choose a group on this board.');
      if(rule.action_type==='create_item'){
        let config;try{config=JSON.parse(rule.action_value);}catch{throw new InputError('Invalid new item settings.');}
        if(!config||typeof config!=='object')throw new InputError('Invalid new item settings.');
        config.title=string(config.title,500,'New item title',true);
        if(config.group_id&&!get('SELECT id FROM board_groups WHERE id=? AND list_id=?',config.group_id,rule.list_id))throw new InputError('Choose a group on this board.');
        rule.action_value=JSON.stringify({title:config.title,group_id:config.group_id||''});
      }
    }
    if(rule.action_type==='add_update')rule.action_value=string(rule.action_value,500,'Update text',true);
    if(rule.action_type==='notify')rule.action_value=string(rule.action_value,500,'Reminder text',true);
    if(rule.action_type==='set_completed_on')rule.action_value='';
    return rule;
  }
  function addAutomation(input){
    if(typeof input?.list_id!=='string'||!get('SELECT id FROM lists WHERE id=? AND deleted_at IS NULL',input.list_id))throw new InputError('Choose an active board.');
    if(get('SELECT count(*) AS n FROM automation_rules WHERE list_id=?',input.list_id).n>=50)throw new InputError('A board can have up to 50 automations.');
    const rule=validateAutomation(input);const id=randomUUID();
    run('INSERT INTO automation_rules(id,list_id,name,trigger_type,trigger_value,action_type,action_value,enabled) VALUES(?,?,?,?,?,?,?,?)',id,rule.list_id,rule.name,rule.trigger_type,rule.trigger_value,rule.action_type,rule.action_value,rule.enabled?1:0);
    return get('SELECT * FROM automation_rules WHERE id=?',id);
  }
  function updateAutomation(id,input){
    return transaction(()=>{
      const old=get('SELECT * FROM automation_rules WHERE id=?',id);
      if(!old)throw new InputError('Automation not found.',404);
      if(input.version!==old.version)throw new InputError('This automation changed in another tab. Refresh and try again.',409);
      const rule=validateAutomation({...input,list_id:old.list_id},{...old,enabled:!!old.enabled});
      run('UPDATE automation_rules SET name=?,trigger_type=?,trigger_value=?,action_type=?,action_value=?,enabled=?,version=version+1 WHERE id=?',rule.name,rule.trigger_type,rule.trigger_value,rule.action_type,rule.action_value,rule.enabled?1:0,id);
      return get('SELECT * FROM automation_rules WHERE id=?',id);
    });
  }
  function recordAutomation(rule,taskId,eventKey,description){
    return run('INSERT INTO automation_events(id,rule_id,task_id,event_key,description,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(rule_id,event_key) DO NOTHING',randomUUID(),rule.id,taskId,eventKey,description,new Date().toISOString()).changes;
  }
  function runStatusAutomations(taskId,previous,current,now){
    const task=findTask(taskId);
    for(const rule of all("SELECT * FROM automation_rules WHERE list_id=? AND enabled=1 AND trigger_type='status_changed' AND trigger_value=? ORDER BY rowid",task.list_id,current)){
      const key=`${taskId}:${current}:${task.version}`;
      if(rule.action_type==='move_group'){
        const group=get('SELECT name FROM board_groups WHERE id=? AND list_id=? AND deleted_at IS NULL',rule.action_value,task.list_id);
        if(!group||group.name===findTask(taskId).category)continue;
        run('UPDATE tasks SET category=?,order_position=?,updated_at=?,version=version+1 WHERE id=?',group.name,firstPosition(task.list_id,group.name),now,taskId);
        recordAutomation(rule,taskId,key,`Moved ${task.title} to ${group.name}`);
      }else if(rule.action_type==='set_completed_on'){
        const date=today(timeZone);
        run('UPDATE tasks SET completed_on=?,updated_at=?,version=version+1 WHERE id=?',date,now,taskId);
        recordAutomation(rule,taskId,key,`Set Completed On for ${task.title} to ${date}`);
      }else if(rule.action_type==='add_update'){
        run('INSERT INTO item_updates(id,list_id,item_source_id,creator,created_at,text_body) VALUES(?,?,?,?,?,?)','daybook:'+randomUUID(),task.list_id,taskSourceKey(task),'Automation',now,rule.action_value);
        recordAutomation(rule,taskId,key,`Posted an update on ${task.title}`);
      }
    }
  }
  function runScheduledAutomations(currentDay=today(timeZone)){
    validDate(currentDay);
    return transaction(()=>{
      let count=0;
      for(const rule of all("SELECT * FROM automation_rules WHERE enabled=1 AND trigger_type IN ('due_date_arrives','monthly') ORDER BY rowid")){
        if(rule.trigger_type==='due_date_arrives'){
          for(const task of all("SELECT id,title,version FROM tasks WHERE list_id=? AND due_date=? AND status<>'done' AND deleted_at IS NULL AND archived_at IS NULL",rule.list_id,currentDay)){
            count+=recordAutomation(rule,task.id,`${task.id}:${currentDay}`,`${rule.action_value}: ${task.title}`);
          }
        }else if(Number(rule.trigger_value)===Number(currentDay.slice(8))){
          const eventKey=currentDay.slice(0,7);
          if(get('SELECT id FROM automation_events WHERE rule_id=? AND event_key=?',rule.id,eventKey))continue;
          const config=JSON.parse(rule.action_value),group=config.group_id?get('SELECT name FROM board_groups WHERE id=? AND list_id=? AND deleted_at IS NULL',config.group_id,rule.list_id):null;
          if (config.group_id && !group) continue;
          const task=insert({title:config.title,list_id:rule.list_id,category:group?.name||''});
          count+=recordAutomation(rule,task.id,eventKey,`Created ${task.title}${group?' in '+group.name:''}`);
        }
      }
      return count;
    });
  }
  function setOrder(source,target,after){
    const rows=all('SELECT id,order_position FROM tasks WHERE list_id=? AND category=? ORDER BY order_position,created_at DESC,id',source.list_id,source.category);
    const original=rows.map(row=>row.id),next=original.filter(id=>id!==source.id);
    const oldPositions=new Map(rows.map(row=>[row.id,row.order_position]));
    next.splice(next.indexOf(target.id)+(after?1:0),0,source.id);
    if(next.every((id,index)=>id===original[index]))return false;
    next.forEach((id,index)=>{if(oldPositions.get(id)!==index)run('UPDATE tasks SET order_position=? WHERE id=?',index,id);});
    run('UPDATE tasks SET version=version+1 WHERE id=?',source.id);
    return true;
  }
  function reorderTask(id,input){
    return transaction(()=>{
      const source=findTask(id),target=input?.target_id?findTask(input.target_id):null;
      if(!source||(input?.target_id&&!target))throw new InputError('Item not found.',404);
      if(input.version!==source.version)throw new InputError('This item changed in another tab. Refresh and try again.',409);
      if(typeof input.after!=='boolean'||source.deleted_at||source.archived_at||target&&(source.id===target.id||source.list_id!==target.list_id||target.deleted_at||target.archived_at))throw new InputError('Choose another active item on this board.');
      const category=target?target.category:string(input.category,100,'Group');
      if(!target&&category&&!get('SELECT id FROM board_groups WHERE list_id=? AND name=? AND deleted_at IS NULL',source.list_id,category)&&!get('SELECT id FROM tasks WHERE list_id=? AND category=? AND deleted_at IS NULL LIMIT 1',source.list_id,category))throw new InputError('Choose a group on this board.');
      const rows=all('SELECT id,order_position FROM tasks WHERE list_id=? AND category=? ORDER BY order_position,created_at DESC,id',source.list_id,category);
      const original=rows.map(row=>row.id),positions=new Map(rows.map(row=>[row.id,row.order_position])),next=original.filter(itemId=>itemId!==id);
      const position=target?next.indexOf(target.id)+(input.after?1:0):input.after?next.length:0;
      next.splice(position,0,id);
      if(category===source.category&&next.every((itemId,index)=>itemId===original[index]))return source;
      run('UPDATE tasks SET category=?,updated_at=?,version=version+1 WHERE id=?',category,new Date().toISOString(),id);
      next.forEach((itemId,index)=>{if(itemId===id||positions.get(itemId)!==index)run('UPDATE tasks SET order_position=? WHERE id=?',index,itemId);});
      return findTask(id);
    });
  }
  function createBelow(id) {
    return transaction(() => {
      const target=findTask(id);
      if(!target||target.deleted_at||target.archived_at)throw new InputError('Item not found.',404);
      const task=insert({title:'New item',list_id:target.list_id,category:target.category,status:target.status});
      const timestamp=new Date(Date.parse(target.created_at)-1).toISOString();
      run('UPDATE tasks SET created_at=? WHERE id=?',timestamp,task.id);
      setOrder(task,target,true);
      return findTask(task.id);
    });
  }
  function convertToSubitem(id,parentId) {
    return transaction(() => {
      const item=findTask(id),parent=findTask(parentId);
      if(!item||!parent||item.id===parent.id||item.list_id!==parent.list_id||item.deleted_at||item.archived_at||parent.deleted_at||parent.archived_at)throw new InputError('Choose another active item on this board.');
      if(parent.checklist.length>=1000)throw new InputError('This item has too many subitems.');
      const child={id:randomUUID(),title:item.title,done:item.status==='done',status:item.status,assignee:item.assignee,due_date:item.due_date,notes:item.notes,priority:item.priority,source_id:item.source_id||'',external_data:item.external_data};
      const validated=validateTask({...parent,checklist:[...parent.checklist,child]});
      const now=new Date().toISOString();
      run('UPDATE tasks SET checklist=?,updated_at=?,version=version+1 WHERE id=?',JSON.stringify(validated.checklist),now,parent.id);
      run('UPDATE tasks SET deleted_at=?,converted_into=?,updated_at=?,version=version+1 WHERE id=?',now,parent.id,now,item.id);
      return {parent:findTask(parent.id),item:findTask(item.id)};
    });
  }
  function convertSubitemToItem(parentId,childId) {
    return transaction(() => {
      const parent=findTask(parentId);
      if(!parent||parent.deleted_at||parent.archived_at)throw new InputError('Item not found.',404);
      const child=parent.checklist.find(c=>c.id===childId);
      if(!child)throw new InputError('Subitem not found.',404);
      const source=child.source_id&&!get('SELECT id FROM tasks WHERE source_id=?',child.source_id)?child.source_id:null;
      const validTopStatuses=JSON.parse(get('SELECT status_settings FROM lists WHERE id=?',parent.list_id).status_settings||'{}');
      const desired=child.status||(child.done?'done':'todo');
      const task=insert({title:child.title,list_id:parent.list_id,category:parent.category,status:STATUSES.includes(desired)||Object.hasOwn(validTopStatuses,desired)?desired:child.done?'done':'todo',assignee:child.assignee||'',due_date:child.due_date||'',priority:child.priority||'none',notes:child.notes||'',external_data:child.external_data||'{}',source_id:source});
      run('UPDATE tasks SET checklist=?,updated_at=?,version=version+1 WHERE id=?',JSON.stringify(parent.checklist.filter(c=>c.id!==childId)),new Date().toISOString(),parent.id);
      return task;
    });
  }
  function moveSubitem(parentId,childId,targetId) {
    return transaction(() => {
      const parent=findTask(parentId),target=findTask(targetId);
      if(!parent||!target||parent.id===target.id||parent.list_id!==target.list_id||parent.deleted_at||target.deleted_at||parent.archived_at||target.archived_at)throw new InputError('Choose another active item on this board.');
      const child=parent.checklist.find(c=>c.id===childId);
      if(!child)throw new InputError('Subitem not found.',404);
      if(target.checklist.length>=1000)throw new InputError('This item has too many subitems.');
      const now=new Date().toISOString();
      run('UPDATE tasks SET checklist=?,updated_at=?,version=version+1 WHERE id=?',JSON.stringify(parent.checklist.filter(c=>c.id!==childId)),now,parent.id);
      run('UPDATE tasks SET checklist=?,updated_at=?,version=version+1 WHERE id=?',JSON.stringify([...target.checklist,child]),now,target.id);
      return {from:findTask(parent.id),to:findTask(target.id)};
    });
  }
  function purgeExpiredTrash(now = new Date()) {
    const cutoff = new Date(new Date(now).getTime() - 30 * 86400000).toISOString();
    return transaction(() => {
      const expiredBoards = new Set(all('SELECT id FROM lists WHERE deleted_at IS NOT NULL AND deleted_at < ?',cutoff).map(row => row.id));
      for (const group of all('SELECT id FROM board_groups WHERE deleted_at < ?',cutoff)) {
        run("UPDATE automation_rules SET enabled=0,action_value='',version=version+1 WHERE action_type='move_group' AND action_value=?",group.id);
        run(`UPDATE automation_rules SET enabled=0,action_value=json_set(action_value,'$.group_id',''),version=version+1
          WHERE action_type='create_item' AND json_extract(action_value,'$.group_id')=?`,group.id);
        run('DELETE FROM board_groups WHERE id=?',group.id);
      }
      const tasks = all('SELECT id,list_id,source_id,checklist,deleted_at FROM tasks');
      const expiredTasks = tasks.filter(task => expiredBoards.has(task.list_id) || task.deleted_at && task.deleted_at < cutoff);
      const expiredIds = new Set(expiredTasks.map(task => task.id));
      const expiredChildren=all('SELECT parent_id,payload FROM board_trash WHERE parent_id IS NOT NULL AND deleted_at < ?',cutoff);
      run('DELETE FROM board_trash WHERE deleted_at < ?',cutoff);
      if (!expiredBoards.size && !expiredTasks.length && !expiredChildren.length) return {boards:0,items:0,updates:0,assets:[]};
      const taskKeys=task=>sourceKeys({...task,checklist:JSON.parse(task.checklist)});
      const retainedKeys=new Set(tasks.filter(task=>!expiredIds.has(task.id)).flatMap(taskKeys));
      const expiredKeys=new Set([...expiredTasks.flatMap(taskKeys),...expiredChildren.map(row=>childSourceKey(JSON.parse(row.payload)))]);
      for (const row of all('SELECT parent_id,payload FROM board_trash WHERE parent_id IS NOT NULL')) {
        (expiredIds.has(row.parent_id)?expiredKeys:retainedKeys).add(childSourceKey(JSON.parse(row.payload)));
      }
      const removedKeys=[...expiredKeys].filter(key=>!retainedKeys.has(key));
      const assetsFor = row => { const value=JSON.parse(row.assets); return Array.isArray(value)?value.filter(asset => asset && typeof asset === 'object'):[]; };
      const candidateAssets = new Set();
      let updates = 0;
      for (const key of removedKeys) {
        for (const update of all('SELECT assets FROM item_updates WHERE item_source_id=?',key)) {
          updates++;
          for (const asset of assetsFor(update)) {
            const extension = String(asset.file_extension || '').toLowerCase().replace(/^\./,'');
            if (/^(?:\d+|local-[a-f0-9-]{36})$/.test(String(asset.id)) && /^[a-z0-9]{1,8}$/.test(extension)) candidateAssets.add(`${asset.id}.${extension}`);
          }
        }
        run('DELETE FROM item_updates WHERE item_source_id=?',key);
      }
      for (let index=0;index<expiredTasks.length;index+=500) {
        const ids=expiredTasks.slice(index,index+500).map(task=>task.id),slots=ids.map(()=>'?').join(',');
        run(`UPDATE tasks SET next_task_id=NULL WHERE next_task_id IN (${slots})`,...ids);
        run(`UPDATE tasks SET converted_into=NULL WHERE converted_into IN (${slots})`,...ids);
        run(`DELETE FROM automation_events WHERE task_id IN (${slots})`,...ids);
        run(`DELETE FROM tasks WHERE id IN (${slots})`,...ids);
      }
      for (const boardId of expiredBoards) {
        run('DELETE FROM automation_rules WHERE list_id=?',boardId);
        run('DELETE FROM board_groups WHERE list_id=?',boardId);
        run('DELETE FROM lists WHERE id=?',boardId);
      }
      const retainedAssets = new Set();
      if (candidateAssets.size) for (const update of all('SELECT assets FROM item_updates')) for (const asset of assetsFor(update)) {
        const extension = String(asset.file_extension || '').toLowerCase().replace(/^\./,'');
        retainedAssets.add(`${asset.id}.${extension}`);
      }
      return {boards:expiredBoards.size,items:expiredTasks.length,updates,assets:[...candidateAssets].filter(asset => !retainedAssets.has(asset))};
    });
  }
  function saveTrashEntry(listId,parentId,object,position,deletedAt,cells={}) {
    run(`INSERT INTO board_trash(id,list_id,parent_id,object_id,position,deleted_at,payload,cell_values)
      VALUES(?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING`,randomUUID(),listId,parentId,object.id,position,deletedAt,JSON.stringify(object),JSON.stringify(cells));
  }
  function restoreTrashEntry(id) {
    return transaction(()=>{
      const row=get('SELECT * FROM board_trash WHERE id=?',id);
      if (!row) throw new InputError('This entry is no longer in Trash.',404);
      if (Date.parse(row.deleted_at)<Date.now()-30*86400000) throw new InputError('This entry has expired.',410);
      const board=get('SELECT * FROM lists WHERE id=?',row.list_id);
      if (board.deleted_at) throw new InputError('Restore the board first.',409);
      const object=JSON.parse(row.payload);
      const missing=get('SELECT count(*) AS n FROM board_trash WHERE list_id=? AND parent_id IS ? AND deleted_at=? AND position<?',board.id,row.parent_id,row.deleted_at,row.position).n;
      const position=Math.max(0,row.position-missing);
      if (row.parent_id) {
        const parent=findTask(row.parent_id);
        if (parent.deleted_at) throw new InputError('Restore the parent item first.',409);
        if (parent.checklist.some(c=>c.id===object.id)) throw new InputError('This subitem already exists.',409);
        parent.checklist.splice(position,0,object);
        const validated=validateTask(parent);
        run('UPDATE tasks SET checklist=?,updated_at=?,version=version+1 WHERE id=?',JSON.stringify(validated.checklist),new Date().toISOString(),parent.id);
      } else {
        const columns=JSON.parse(board.custom_columns);
        if (columns.length>=30) throw new InputError('This board has reached its 30-column limit.',409);
        if (columns.some(c=>c.id===object.id)) throw new InputError('This column already exists.',409);
        if(object.type==='reactions' && columns.some(c=>c.type==='reactions'))throw new InputError('This board already has a Reactions column.',409);
        columns.splice(position,0,object);
        run('UPDATE lists SET custom_columns=?,version=version+1 WHERE id=?',JSON.stringify(columns),board.id);
        for (const [taskId,value] of Object.entries(JSON.parse(row.cell_values))) {
          const task=get('SELECT custom_values FROM tasks WHERE id=? AND list_id=?',taskId,board.id);
          if (task) run('UPDATE tasks SET custom_values=?,version=version+1 WHERE id=?',JSON.stringify({...JSON.parse(task.custom_values),[object.id]:value}),taskId);
        }
      }
      run('DELETE FROM board_trash WHERE id=?',id);
      return {ok:true};
    });
  }
  function snapshot(boardIds,includeLegacyUpdates=false,exportTrash=true) {
    const args = boardIds ? [JSON.stringify(boardIds)] : [];
    const scope = column => boardIds ? ' WHERE '+column+' IN (SELECT value FROM json_each(?))' : '';
    const rows = (table, column, order) => all('SELECT * FROM '+table+scope(column)+' ORDER BY '+order,...args);
    return {
      format:'daybook-v1', exported_at:new Date().toISOString(), timeZone, today:today(timeZone),
      lists:rows('lists','id','position,name'), groups:rows('board_groups','list_id','position,name'),
      board_trash:all('SELECT id,list_id,parent_id,object_id,position,deleted_at,'+(exportTrash?'payload,cell_values':"COALESCE(json_extract(payload,'$.title'),json_extract(payload,'$.name')) AS name")+' FROM board_trash'+scope('list_id')+' ORDER BY deleted_at DESC,id',...args),
      tasks:taskRows(scope('list_id')+' ORDER BY created_at DESC,id',...args),
      updates:updateRows(scope('list_id')+(boardIds&&includeLegacyUpdates?' OR list_id IS NULL':'')+' ORDER BY created_at DESC,id',...args),
      automations:rows('automation_rules','list_id','list_id,rowid'),
      automation_events:all('SELECT e.* FROM automation_events e JOIN automation_rules r ON r.id=e.rule_id'+scope('r.list_id')+' ORDER BY e.created_at DESC LIMIT 500',...args)
    };
  }
  return { db, run, get, all, transaction, snapshot, taskRows, updateRows, writeReaction, findTask, insert, update, reorderTask, addUpdate, addSubitemUpdate, addSubitem, addList, updateList, addGroup, resolveBoardGroups, updateGroup, addAutomation, updateAutomation, runScheduledAutomations, createBelow, convertToSubitem, convertSubitemToItem, moveSubitem, restoreTrashEntry, purgeExpiredTrash, importData };
}
