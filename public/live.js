// A tab keeps its own stream and reconciles lost history from an authorized snapshot.
let connection=null, liveAccount=null, streamScope='', fallbackTimer, pollBusy=false, snapshotNumber=0, appliedSnapshotNumber=0;
let pendingBoardPaint=false, liveOffline=false;
const editorConflicts=new Map();
const sameValue=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
function rebuildUpdateIndex(){
  updateIndex=new Map();
  for(const u of data.updates||[]){
    if(!updateIndex.has(u.item_source_id)) updateIndex.set(u.item_source_id,[]);
    updateIndex.get(u.item_source_id).push(u);
  }
}
function stopLive(){
  connection?.close();connection=null;clearTimeout(fallbackTimer);fallbackTimer=null;
  liveAccount=null;streamScope='';pendingBoardPaint=false;setLiveOffline(false);
}
function clearLiveSession(){
  stopLive();personProfiles.clear();
  for(const d of document.querySelectorAll('dialog')){d.close();d.replaceChildren();}
  closePopover();data={tasks:[],lists:[],updates:[],invitations:[]};
  $('#assignee-lists').replaceChildren();
  selected=null;view='all';editChecklist=[];updateFiles=[];updateIndex.clear();editorConflicts.clear();
  selectedIds.clear();selectedSubitems.clear();
}
function setLiveOffline(value) {
  liveOffline=value;
  const node=$('#live-status');
  if(node){node.hidden=!value;node.textContent=value?'Reconnecting…':'';}
}
function liveQuery(){return new URLSearchParams({since:String(data.live_cursor),scope:data.live_scope});}
function scheduleFallback(delay=2500){
  clearTimeout(fallbackTimer);
  fallbackTimer=setTimeout(pollLive,delay);
}
async function pollLive(){
  if(!auth || liveAccount!==auth || pollBusy)return;
  const account=auth,scope=data.live_scope;pollBusy=true;
  try{
    const packet=await api('live/check?'+liveQuery());
    if(account===auth && scope===data.live_scope){
      if(packet.reset)await refresh(true,true);
      else {applyLivePatch(packet);setLiveOffline(false);}
    }
  }catch(e){if(account===auth){if(e.status===401)handleError(e);else setLiveOffline(true);}}
  finally{pollBusy=false;if(auth && (!connection || connection.readyState!==EventSource.OPEN))scheduleFallback();}
}
function startLive(){
  if(!auth || !data.live_scope)return;
  if(liveAccount===auth && streamScope===data.live_scope && (connection || (!window.EventSource && fallbackTimer)))return;
  stopLive();liveAccount=auth;streamScope=data.live_scope;
  if(!window.EventSource){scheduleFallback(0);return;}
  const stream=new EventSource('./api/live?'+liveQuery());connection=stream;
  const current=()=>connection===stream && liveAccount===auth;
  stream.addEventListener('connected',()=>{if(current()){clearTimeout(fallbackTimer);fallbackTimer=null;setLiveOffline(false);}});
  stream.addEventListener('patch',e=>{if(current())applyLivePatch(JSON.parse(e.data));});
  stream.addEventListener('signedout',()=>{if(current())handleError({status:401,message:'Your session has ended. Please sign in again.'});});
  stream.addEventListener('resync',async()=>{
    if(!current())return;
    const account=auth;stopLive();
    try{await refresh(true,true);}catch(e){
      if(auth!==account)return;
      if(e.status===401){handleError(e);return;}
      liveAccount=auth;streamScope=data.live_scope;setLiveOffline(true);scheduleFallback();
    }
  });
  stream.onerror=()=>{if(current()){setLiveOffline(true);scheduleFallback(500);}};
  scheduleFallback(4000);
}
function installSnapshot(next,livePaint,renderPage){
  const previous=data,oldBoard=listById(view);
  data=next;rebuildUpdateIndex();
  personProfiles=new Map((next.people||[]).map(p=>[p.username.normalize('NFC').toLowerCase(),p]));
  if (auth && next.viewer_id && next.viewer_id!==previous.viewer_id) migrateAccountPreferences(auth.username,next.viewer_id);
  if (auth && next.viewer_username) auth.username=next.viewer_username;
  const rights=new Map(data.lists.map(board=>[board.id,board]));
  const restricted=new Set(previous.lists.filter(board=>{
    const now=rights.get(board.id);
    return !board.deleted_at && (!now || now.deleted_at || (board.role!=='view' && now.role==='view'));
  }).map(board=>board.id));
  const share=$('#share-dialog'),shareBoard=rights.get(share.dataset.boardId);
  if(share.open && (!shareBoard?.sharing || shareBoard.deleted_at || restricted.has(share.dataset.boardId))){share.close();share.replaceChildren();}
  const activeBoard=selected?.list_id || editor.querySelector('[name=list_id]')?.value;
  const smallTask=small.querySelector('[data-live-task]')?.dataset.liveTask;
  const smallBoard=previous.tasks.find(t=>t.id===smallTask)?.list_id || view;
  if(restricted.size){
    closePopover();
    if(small.open && (restricted.has(smallBoard) || (!smallTask && !oldBoard))){small.close();small.replaceChildren();}
    if(editor.open && restricted.has(activeBoard)){
      editor.close();editor.replaceChildren();selected=null;editChecklist=[];editorConflicts.clear();updateFiles=[];
      notify('Your access to this item changed.');
    }
    if(!editor.open && !small.open)document.querySelector('.camera-dialog[open]')?.close();
  }
  if(oldBoard && (!listById(view)||listById(view).deleted_at)){view='all';setBoardUrl(null);}
  if(editor.open && selected && previous.lists.find(b=>b.id===activeBoard)?.role==='view' && editableBoard(activeBoard)){
    const item=data.tasks.find(t=>t.id===selected.id);if(item)openEditor(item);
  }
  syncLiveDialogs();
  syncAssigneePickers(previous.lists,!sameValue(previous.people,next.people));
  syncReactionMenu();
  if(renderPage && app.querySelector('.main')){
    if(livePaint && (!restricted.size || (oldBoard && !restricted.has(oldBoard.id))))paintLiveBoard();else render();
  }
  startLive();
}
function applyLivePatch(packet){
  if(packet.cursor<=data.live_cursor)return;
  data.live_cursor=packet.cursor;
  if(!packet.tasks && !packet.updates)return;
  for(const kind of ['tasks','updates']){
    const changes=packet[kind];if(!changes)continue;
    const replacements=new Map(changes.rows.map(row=>[row.id,row])),changed=new Set(changes.ids);
    const next=[];
    for(const row of data[kind]){
      if(!changed.has(row.id)){next.push(row);continue;}
      const replacement=replacements.get(row.id);
      if(replacement){next.push(kind==='tasks' && row.version>replacement.version?row:replacement);replacements.delete(row.id);}
    }
    data[kind]=[...replacements.values(),...next];
  }
  if(packet.updates){
    data.updates.sort((a,b)=>b.created_at.localeCompare(a.created_at)||a.id.localeCompare(b.id));rebuildUpdateIndex();
  }
  syncLiveDialogs();paintLiveBoard(false);syncReactionMenu();
}
let composing=false;
document.addEventListener('compositionstart',()=>{composing=true;});
document.addEventListener('compositionend',()=>{composing=false;finishLivePaint();});
function paintLiveBoard(structure=true){
  if(!app.querySelector('.main'))return;
  const field=document.activeElement,cell=liveCells.get(field);
  const composer=field.closest?.('.group-add')?.elements.title===field?field.form:null;
  const menuOpen=!$('#popover').hidden;
  const anchor=menuOpen && popAnchor instanceof Element?popAnchor:null;
  const anchorRow=anchor?.closest('.item-row,.subitem-panel-row,.kanban-card');
  let draft,range;
  if(cell && !composing && !cell.saving && !field.disabled){
    const task=data.tasks.find(t=>t.id===cell.taskId);
    const saved=task && cell.valueOf(task);
    if(saved===undefined || task.deleted_at || task.archived_at || !editableBoard(task.list_id)){
      field.onchange=null;field.onblur=null;field.blur();
    }else{
      draft=field.value!==cell.base?field.value:undefined;
      if(field.type==='text')range=[field.selectionStart,field.selectionEnd,field.selectionDirection];
    }
  }
  // Keep a draft in place if its group has disappeared while the user is typing.
  const keepComposer=composer && (field.readOnly || (field.value &&
    !makeGroups(visibleTasks()).some(group=>groupAddKey(group)===composer.dataset.addKey)));
  const keepMenu=menuOpen && (structure || (anchor && $('#task-content').contains(anchor) && !anchorRow));
  if(composing || groupPointerDrag || itemPointerDrag || keepComposer || keepMenu ||
      (app.contains(field) && !cell && !composer && field.matches('input:not([type=checkbox]),textarea,select,[contenteditable=true]'))){
    pendingBoardPaint=true;
    if(field.id==='search' || field.id==='board-search')renderTasks();
    return;
  }
  pendingBoardPaint=menuOpen && pendingBoardPaint;
  // Replacing a focused text box can dispatch change. Only a user action commits a draft.
  if(cell){field.onchange=null;field.onblur=null;}
  if(composer){
    draft=field.value;range=[field.selectionStart,field.selectionEnd,field.selectionDirection];
    field.onblur=null;
  }
  if(structure)render();
  else{
    renderTasks();
    const count=$('.primary-nav .nav-count');
    if(count)count.textContent=data.tasks.filter(t=>active(t)&&t.due_date&&t.due_date<=data.today).length;
  }
  if(composer){
    const next=app.querySelector('.group-add[data-add-key="'+CSS.escape(composer.dataset.addKey)+'"] input');
    if(next){next.value=draft;next.focus({preventScroll:true});next.setSelectionRange(...range);}
  }
  if(anchor && !anchor.isConnected){
    const row=anchorRow && app.querySelector('[data-id="'+CSS.escape(anchorRow.dataset.id)+'"].'+(anchorRow.matches('.kanban-card')?'kanban-card':anchorRow.matches('.subitem-panel-row')?'subitem-panel-row':'item-row'));
    const next=row && Array.from(row.querySelectorAll('[data-action]')).find(b=>sameValue({...b.dataset},{...anchor.dataset}));
    if(next){popAnchor=next;positionPopover(next,$('#popover'));}
    else closePopover();
  }
  if(cell && !cell.saving && !field.disabled && !editor.open && !small.open){
    const next=Array.from(app.querySelectorAll('[data-field],[data-custom-column],[data-subfield]')).find(el=>{
      const c=liveCells.get(el);return c?.taskId===cell.taskId && c.childId===cell.childId && c.key===cell.key && c.kind===cell.kind;
    });
    if(next && !next.disabled){
      if(draft!==undefined){
        const replacement=liveCells.get(next);
        next.classList.toggle('live-cell-conflict',replacement.base!==cell.base && replacement.base!==draft);
        replacement.base=cell.base;next.value=draft;
      }
      next.focus({preventScroll:true});
      if(range)next.setSelectionRange(...range);
    }else if(draft!==undefined)cell.reviewHidden(draft);
  }
}
function finishLivePaint(){if(pendingBoardPaint)setTimeout(()=>{if(pendingBoardPaint)paintLiveBoard();},0);}
const liveCells=new WeakMap();
function bindLiveCell(input,task){
  if(!task)return;
  const {field,subfield,customColumn}=input.dataset;
  const index=input.closest('[data-subindex]')?.dataset.subindex;
  const childId=subfield?task.checklist[index]?.id:null;
  const key=field||subfield||customColumn;
  function valueOf(item){
    if(customColumn){
      if(!customColumnsFor(item.list_id).some(column=>column.id===key))return undefined;
      return String(item.custom_values?.[key]??'');
    }
    if(!subfield)return String(item[key]??'');
    const child=item.checklist.find(c=>c.id===childId && !c.archived_at);
    if(!child)return undefined;
    if(key!=='status')return String(child[key]??'');
    return child.status_blank || (!sourceSubitemLabel(child) && !child.status_touched)?'':subitemStatusId(item.list_id,child);
  }
  function changes(item,value){
    if(customColumn)return {custom_values:{...item.custom_values,[key]:value}};
    if(!subfield)return {[key]:value};
    const edit=key==='status'
      ?{status:value||'todo',done:value==='done'||subitemStatusSettings(item.list_id)[value]?.done===true,status_touched:true,status_blank:!value}
      :{[key]:value};
    return {checklist:item.checklist.map(c=>c.id===childId?{...c,...edit}:c)};
  }
  const cell={taskId:task.id,childId,key,kind:subfield?'child':customColumn?'custom':'item',base:input.value,valueOf,saving:false};
  liveCells.set(input,cell);
  const current=()=>data.tasks.find(t=>t.id===task.id);
  function review(saved,draft,message){
    if(!current() || !editableBoard(current().list_id))return;
    small.innerHTML='<div class="dialog-head"><h2 id="small-heading">Review your edit</h2></div>'+
      '<div class="dialog-body"><p>'+esc(message)+'</p><p>Saved value <strong>'+esc(saved||'(blank)')+
      '</strong></p><p>Your edit <strong>'+esc(draft||'(blank)')+'</strong></p></div>'+
      '<div class="dialog-footer"><button type="button" class="secondary" data-use-saved>Use saved</button>'+
      '<button type="button" class="primary" data-save-mine>Save my edit</button></div>';
    small.firstElementChild.dataset.liveTask=task.id;
    if(!small.open)small.showModal();
    $('[data-use-saved]',small).onclick=()=>{small.close();paintLiveBoard();};
    $('[data-save-mine]',small).onclick=()=>{small.close();commit(draft,saved);};
  }
  cell.reviewHidden=draft=>{
    const item=current(),saved=item && valueOf(item);
    if(saved!==undefined && !item.deleted_at && !item.archived_at)review(saved,draft,'The row moved out of this view while you were editing.');
  };
  async function commit(draft,base){
    const account=auth;
    cell.saving=true;
    try{
      for(let attempt=0;attempt<2;attempt++){
        const item=current(),saved=item && valueOf(item);
        if(saved===undefined || !editableBoard(item.list_id) || item.deleted_at || item.archived_at){notify('This field is no longer editable.');return;}
        if(saved===draft)return;
        if(saved!==base){review(saved,draft,'Someone else changed this field. Which value should be saved?');return;}
        try{
          const result=await api('tasks/'+item.id,'PATCH',{...changes(item,draft),version:item.version});
          if(account!==auth)return;
          data.tasks=data.tasks.map(t=>t.id===item.id && result.version>=t.version?result:t);
          syncLiveDialogs();return;
        }catch(e){
          if(e.status!==409)throw e;
          await refresh(true,true);
          if(account!==auth)return;
        }
      }
      if(current())review(valueOf(current()),draft,'The item changed again. Review the latest value.');
    }catch(e){
      if(account===auth){if(e.status===401 || e.status===403 || e.status===404)handleError(e);
        else if(current())review(valueOf(current()),draft,e.message);}
    }finally{
      if(account===auth){if(input.isConnected)input.disabled=true;paintLiveBoard(false);}
    }
  }
  input.onchange=()=>{
    if(cell.saving)return;
    const draft=customColumn?input.value.trim():input.value;
    if(key==='title' && !draft.trim()){input.value=cell.base;return;}
    if(input.inputMode==='decimal' && draft && !Number.isFinite(Number(draft))){input.value=cell.base;notify('Enter a number.');return;}
    if(draft!==cell.base)commit(draft,cell.base);
  };
  input.onblur=input.onchange;
  input.onkeydown=e=>{
    if(e.isComposing)return;
    if(e.key==='Escape'){input.value=current()?valueOf(current())??'':'';cell.base=input.value;input.blur();}
    else if(e.key==='Enter' && input.tagName==='INPUT'){e.preventDefault();input.blur();}
  };
}
document.addEventListener('focusout',finishLivePaint);
document.addEventListener('pointerup',finishLivePaint);
document.addEventListener('click',finishLivePaint);
document.addEventListener('keydown',e=>{if(e.key==='Escape')finishLivePaint();});
window.addEventListener('pagehide',stopLive);
window.addEventListener('pageshow',()=>{if(auth)startLive();});
window.addEventListener('online',()=>{if(auth){stopLive();startLive();}});
function syncLiveDialogs(){
  if(editor.open && selected){
    const task=data.tasks.find(t=>t.id===selected.id);
    if(!task || !listById(task.list_id) || (!!task.deleted_at!==!!selected.deleted_at) || (!!task.archived_at!==!!selected.archived_at)){
      editor.close();editor.replaceChildren();selected=null;editChecklist=[];updateFiles=[];editorConflicts.clear();
      document.querySelector('.camera-dialog[open]')?.close();notify('This item moved or is no longer available here.');
    }else if(selected.list_id!==task.list_id && editableBoard(selected.list_id)!==editableBoard(task.list_id)){
      openEditor(task);
    }else syncEditor(task);
  }
  const reviewed=small.open && small.firstElementChild?.dataset.liveTask;
  if(reviewed){
    const item=data.tasks.find(t=>t.id===reviewed);
    if(!item || !editableBoard(item.list_id) || item.archived_at || item.deleted_at){small.close();small.replaceChildren();}
  }
  for(const section of document.querySelectorAll('dialog[open] .item-updates-section[data-live-task]')){
    const task=data.tasks.find(t=>t.id===section.dataset.liveTask);
    const child=section.dataset.liveChild && task?.checklist.find(c=>subitemUpdateKey(c)===section.dataset.liveChild);
    if(!task || (section.dataset.liveChild && (!child || child.archived_at)) || (section.closest('dialog')===small && (task.deleted_at || task.archived_at))){
      section.closest('dialog').close();continue;
    }
    const key=section.dataset.liveChild||updateKeyFor(task),updates=updatesFor(key,task.list_id);
    $('.update-total',section).textContent=updates.length;
    const list=$('.update-list',section),html=updateCards(key,task)||'<p class="hint">No updates yet.</p>';
    if(list.innerHTML!==html){
      const focused=list.contains(document.activeElement) && document.activeElement.dataset.updateId;
      list.innerHTML=html;
      if(focused)list.querySelector(`[data-update-id="${CSS.escape(focused)}"]`)?.focus({preventScroll:true});
    }
  }
}
function syncEditor(task){
  const form=$('#task-form',editor),old=selected;if(!form)return;
  {
    const list=form.elements.list_id,status=form.elements.status;
    const draftBoard=list.value,draftStatus=status.value;
    if(list.dataset.liveOptions!==listOptions(draftBoard)){
      const html=listOptions(draftBoard);list.innerHTML=html;list.value=draftBoard;list.dataset.liveOptions=html;
    }
    const wantedBoard=draftBoard===old.list_id?task.list_id:draftBoard;
    const statusHtml=options(statusLabelsFor(wantedBoard),draftStatus);
    if(status.dataset.liveOptions!==statusHtml){status.innerHTML=statusHtml;status.value=draftStatus;status.dataset.liveOptions=statusHtml;}
  }
  if(old===task)return;
  for(const field of form.elements){
    const key=field.name;if(!key || !Object.hasOwn(task,key))continue;
    const saved=String(task[key]??''),base=String(old[key]??''),draft=field.value;
    if(draft===saved){editorConflicts.delete(key);continue;}
    if(saved===base)continue;
    if(draft===base && !editorConflicts.has(key)){field.value=saved;continue;}
    editorConflicts.set(key,{label:field.closest('label')?.firstChild?.textContent||key});
  }
  readChecklist();
  const merged=mergeEditorChildren(old.checklist,editChecklist,task.checklist);
  if(!sameValue(editChecklist,merged))replaceEditorChecklist(merged);
  selected=task;
  syncEditorAvatar();
  form.elements.assignee.setAttribute('list','assignees-'+form.elements.list_id.value);
  showEditorConflicts();
}
function mergeEditorChildren(base,draft,remote){
  const before=new Map(base.map(c=>[c.id,c])),local=new Map(draft.map(c=>[c.id,c])),saved=new Map(remote.map(c=>[c.id,c]));
  const result=[];
  for(const id of new Set([...saved.keys(),...local.keys(),...before.keys()])){
    const a=before.get(id),b=local.get(id),c=saved.get(id),key='child:'+id;
    if(sameValue(b,c)){editorConflicts.delete(key);if(c)result.push(c);continue;}
    if(sameValue(a,b) && !editorConflicts.has(key)){if(c)result.push(c);continue;}
    if(sameValue(a,c)){if(b)result.push(b);continue;}
    if(a && b && c){
      const merged={...c};let collision=false;
      for(const field of Object.keys(b)){
        if(!sameValue(b[field],a[field])){
          merged[field]=b[field];if(!sameValue(c[field],a[field]) && !sameValue(b[field],c[field]))collision=true;
        }
      }
      if(!collision && !editorConflicts.has(key)){result.push(merged);continue;}
      result.push(merged);
    }else if(b)result.push(b);
    editorConflicts.set(key,{child:id,label:'Subitem '+(c?.title||b?.title||a?.title||'')});
  }
  return result;
}
function replaceEditorChecklist(children){
  const active=document.activeElement,row=active?.closest('#checklist .checklist-line'),id=row?.dataset.id;
  const start=active?.type==='text'?active.selectionStart:null,end=start===null?null:active.selectionEnd;
  editChecklist=children;renderChecklist();
  if(!editableBoard(selected.list_id)) for(const el of $('#checklist').querySelectorAll('input,button'))el.disabled=true;
  if(!id)return;
  const target=$('#checklist .checklist-line[data-id="'+CSS.escape(id)+'"] input[type="'+active.type+'"]');
  if(target){target.focus({preventScroll:true});if(start!==null)target.setSelectionRange(start,end);}
}
function showEditorConflicts(){
  const form=$('#task-form',editor);if(!form)return;
  let panel=$('.live-conflicts',form);
  if(!editorConflicts.size){panel?.remove();return;}
  if(!panel){
    panel=document.createElement('div');panel.className='live-conflicts';panel.setAttribute('role','status');
    $('.dialog-footer',form).before(panel);
  }
  panel.innerHTML=[...editorConflicts].map(([key,entry])=>{
    const child=entry.child && selected.checklist.find(c=>c.id===entry.child);
    const value=entry.child?(child && (child.title+' ('+(child.done?'complete':'open')+')')):
      key==='status'?statusLabelFor(selected.list_id,selected.status):key==='list_id'?listById(selected.list_id)?.name:selected[key];
    return '<div><strong>'+esc(entry.label)+' changed elsewhere.</strong> Saved value <strong>'+esc(value??'(removed)')+'</strong>'+
      '<div><button type="button" class="secondary" data-resolution="saved" data-key="'+esc(key)+'">Use saved</button> '+
      '<button type="button" class="secondary" data-resolution="mine" data-key="'+esc(key)+'">Keep my edit</button></div></div>';
  }).join('');
  panel.onclick=e=>{
    const b=e.target.closest('button');if(!b)return;
    const key=b.dataset.key,entry=editorConflicts.get(key);
    if(b.dataset.resolution==='saved'){
      if(entry.child){
        readChecklist();const children=editChecklist.filter(c=>c.id!==entry.child),idx=selected.checklist.findIndex(c=>c.id===entry.child);
        if(idx!==-1)children.splice(idx,0,selected.checklist[idx]);replaceEditorChecklist(children);
      }else{
        form.elements[key].value=selected[key]??'';
        if(key==='assignee')syncEditorAvatar();
        if(key==='list_id')form.elements.assignee.setAttribute('list','assignees-'+form.elements.list_id.value);
      }
    }
    editorConflicts.delete(key);showEditorConflicts();
  };
}
