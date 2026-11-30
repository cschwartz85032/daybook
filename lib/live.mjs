import {createHash,randomUUID} from 'node:crypto';
import {boardAccess} from './sharing.mjs';

// Triggers record committed writes from the API, maintenance jobs, and other SQLite connections.
// The journal contains identifiers only. Old cursors recover with a fresh authorized snapshot.
export function installLiveJournal(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS live_changes (
    seq INTEGER PRIMARY KEY AUTOINCREMENT, board_id TEXT, kind TEXT NOT NULL, row_id TEXT, member_id TEXT);
    CREATE TRIGGER IF NOT EXISTS live_trim AFTER INSERT ON live_changes WHEN NEW.seq%256=0 BEGIN
      DELETE FROM live_changes WHERE seq<=NEW.seq-4096; END;`);
  for (const [table,kind,key] of [
    ['tasks','tasks','list_id'],['item_updates','updates','list_id'],['lists','board','id'],
    ['board_members','member','list_id'],['board_groups','board','list_id'],['board_trash','board','list_id'],
    ['automation_rules','board','list_id'],['automation_events','event','rule_id']
  ]) {
    for (const operation of ['INSERT','UPDATE','DELETE']) {
      const ref=operation==='DELETE'?'OLD':'NEW';
      const board=kind==='event'?`(SELECT list_id FROM automation_rules WHERE id=${ref}.rule_id)`:`${ref}.${key}`;
      const oldBoard=operation==='UPDATE' && key==='list_id'
        ? `INSERT INTO live_changes(board_id,kind,row_id) SELECT OLD.list_id,'${kind}',OLD.id WHERE OLD.list_id IS NOT NEW.list_id;` : '';
      db.exec(`CREATE TRIGGER IF NOT EXISTS live_${table}_${operation} AFTER ${operation} ON ${table} BEGIN
        ${oldBoard}
        INSERT INTO live_changes(board_id,kind,row_id,member_id) VALUES(${board},'${kind}',${ref}.id,${kind==='member'?ref+'.user_id':'NULL'}); END;`);
    }
  }
  for (const [table,operation,uid,condition] of [
    ['account_profiles','INSERT','NEW.user_id','1'],
    ['account_profiles','UPDATE','NEW.user_id','OLD.name IS NOT NEW.name OR OLD.color_hash IS NOT NEW.color_hash'],
    ['account_avatars','INSERT','NEW.user_id','1'],['account_avatars','UPDATE','NEW.user_id','1'],
    ['account_avatars','DELETE','OLD.user_id','1'],['users','UPDATE','NEW.id','OLD.username IS NOT NEW.username COLLATE BINARY']
  ]) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS live_profile_${table}_${operation} AFTER ${operation} ON ${table} WHEN ${condition} BEGIN
      INSERT INTO live_changes(member_id,kind) VALUES(${uid},'profile');
      INSERT INTO live_changes(board_id,kind) SELECT id,'profile' FROM lists WHERE owner_id=${uid}
        UNION SELECT list_id,'profile' FROM board_members WHERE user_id=${uid} AND state='active'; END;`);
  }
  for(const operation of ['INSERT','UPDATE','DELETE']){
    const row=operation==='DELETE'?'OLD':'NEW';
    db.exec(`CREATE TRIGGER IF NOT EXISTS live_reactions_${operation} AFTER ${operation} ON item_reactions BEGIN
      INSERT INTO live_changes(board_id,kind,row_id) SELECT list_id,'tasks',id FROM tasks WHERE id=${row}.task_id; END;
      CREATE TRIGGER IF NOT EXISTS live_update_reactions_${operation} AFTER ${operation} ON update_reactions BEGIN
      INSERT INTO live_changes(board_id,kind,row_id) SELECT list_id,'updates',id FROM item_updates WHERE id=${row}.update_id; END;`);
  }
}

export function liveUpdates(store,session) {
  const epoch=randomUUID(),clients=new Set();
  let timer;
  function read(fn) {
    store.db.exec('BEGIN');
    try { const result=fn();store.db.exec('COMMIT');return result; }
    catch (error) {store.db.exec('ROLLBACK');throw error;}
  }
  const head=()=>store.get('SELECT COALESCE(MAX(seq),0) AS n FROM live_changes').n;
  function scope(userId) {
    const access=boardAccess(store,userId);
    const boards=access.accessibleBoards().sort((a,b)=>a.list_id.localeCompare(b.list_id));
    const signature=createHash('sha256').update(JSON.stringify([epoch,userId,access.workspaceOwner,boards])).digest('base64url');
    return {access,ids:JSON.stringify(boards.map(b=>b.list_id)),signature};
  }
  function snapshot(userId) {
    return read(()=>{
      const {access,signature}=scope(userId);
      return {...access.snapshot(false),live_cursor:head(),live_scope:signature};
    });
  }
  function changes(userId,cursor,signature) {
    return read(()=>{
      const current=head(),{access,ids,signature:now}=scope(userId);
      if (signature!==now || !Number.isSafeInteger(cursor) || cursor<0 || cursor>current) return {reset:true};
      if (cursor===current) return {cursor:current};
      if (cursor<store.get('SELECT MIN(seq) AS n FROM live_changes').n-1) return {reset:true};
      const rows=store.all(`SELECT DISTINCT kind,row_id FROM live_changes WHERE seq>? AND
        (board_id IN (SELECT value FROM json_each(?)) OR member_id=? OR (board_id IS NULL AND kind='updates' AND ?)) LIMIT 201`,cursor,ids,userId,Number(access.workspaceOwner));
      if (rows.length>200 || rows.some(r=>r.kind!=='tasks' && r.kind!=='updates')) return {reset:true};
      if (!rows.length) return {cursor:current};
      const result={cursor:current};
      for (const kind of ['tasks','updates']) {
        const keys=rows.filter(r=>r.kind===kind).map(r=>r.row_id);
        if (!keys.length) continue;
        const allowed=kind==='updates' && access.workspaceOwner?' OR list_id IS NULL':'';
        const filter=`WHERE id IN (SELECT value FROM json_each(?)) AND (list_id IN (SELECT value FROM json_each(?))${allowed})`;
        const args=[JSON.stringify(keys),ids];
        const records=kind==='tasks'?store.taskRows(filter,...args):store.updateRows(filter,...args);
        result[kind]={ids:keys,rows:records};
      }
      return result;
    });
  }
  function frame(res,type,data,id) {
    res.write((id===undefined?'':'id: '+id+'\n')+'event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n');
  }
  function tick() {
    const latest=head(),time=Date.now();
    for (const c of clients) {
      try {
        const heartbeat=time-c.checked>=15000;
        if (!heartbeat && latest===c.cursor) continue;
        if (c.res.writableNeedDrain) {c.res.destroy();continue;}
        const account=session(c.req);
        if (!account || account.user_id!==c.userId) {frame(c.res,'signedout',{});c.res.end();continue;}
        const change=changes(c.userId,c.cursor,c.signature);
        if (change.reset) {frame(c.res,'resync',{});c.res.end();continue;}
        c.cursor=change.cursor;
        if (change.tasks || change.updates) frame(c.res,'patch',change,c.cursor);
        if (heartbeat) {c.res.write(': heartbeat\n\n');c.checked=time;}
      } catch {c.res.destroy();}
    }
  }
  function subscribe(req,res,userId,url) {
    const since=req.headers['last-event-id'] || url.searchParams.get('since');
    const c={req,res,userId,signature:url.searchParams.get('scope'),cursor:Number(since),checked:0};
    res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'private, no-cache, no-transform','X-Accel-Buffering':'no'});
    res.write('retry: 1500\nevent: connected\ndata: {}\n\n');
    clients.add(c);
    res.once('close',()=>{clients.delete(c);if(!clients.size){clearInterval(timer);timer=null;}});
    if (!timer) {timer=setInterval(tick,500);timer.unref();}
    tick();
  }
  function close() {clearInterval(timer);timer=null;for(const c of clients)c.res.end();clients.clear();}
  return {snapshot,changes,subscribe,close};
}
