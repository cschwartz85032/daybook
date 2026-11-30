// Board interface. The existing task API remains the source of truth.
Object.assign(icons, {
  board:'<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 9h18M8 9v11M16 9v11"/>',
  home:'<path d="m3 10 9-7 9 7v11h-6v-7H9v7H3z"/>',
  person:'<circle cx="12" cy="8" r="4"/><path d="M4 21v-2a8 8 0 0 1 16 0v2"/>',
  filter:'<path d="M3 5h18l-7 8v6l-4 2v-8z"/>',
  sort:'<path d="M8 4v16m-4-4 4 4 4-4m4-12v16m-4-16 4-4 4 4"/>',
  eye:'<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12"/><circle cx="12" cy="12" r="3"/>',
  group:'<rect x="3" y="3" width="18" height="7" rx="1"/><rect x="3" y="14" width="18" height="7" rx="1"/>',
  star:'<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
  kanban:'<rect x="3" y="4" width="5" height="16" rx="1"/><rect x="10" y="4" width="5" height="10" rx="1"/><rect x="17" y="4" width="4" height="13" rx="1"/>',
  message:'<path d="M21 15a3 3 0 0 1-3 3H8l-5 4V5a3 3 0 0 1 3-3h12a3 3 0 0 1 3 3z"/><path d="M7 7h10M7 11h7"/>',
  bolt:'<path d="m13 2-9 12h7l-1 8 10-13h-8z"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9 8a3 3 0 1 1 4 3c-1 .5-1 1-1 3m0 3h.01"/>',
  grid:'<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v6m0-10h.01"/>'
  ,link:'<path d="M10 13a5 5 0 0 0 7.1 0l2-2a5 5 0 0 0-7.1-7.1l-1.1 1.1M14 11a5 5 0 0 0-7.1 0l-2 2a5 5 0 0 0 7.1 7.1l1.1-1.1"/>'
  ,grip:'<circle cx="9" cy="5" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="19" r="1"/>'
});
Object.assign(statusNames, { todo:'Not started', doing:'Working on it', waiting:'Waiting', done:'Done' });
const statusColors = {todo:'#c4c4c4',doing:'#fdab3d',waiting:'#e2445c',done:'#00c875'};
const groupColors = ['#579bfc','#a25ddc','#00c875','#fdab3d','#e2445c','#00c2e0'];
const columns = {person:'Person',status:'Status',date:'Date',priority:'Priority',board:'Board',quantity:'Quantity',repeat:'Repeat'};
function boardStatusSettings(listId){let saved={};try{saved=JSON.parse(listById(listId)?.status_settings||'{}');}catch{}return {...Object.fromEntries(Object.entries(statusNames).map(([id,label])=>[id,{label,color:statusColors[id]}])),...saved};}
const statusLabelsFor=listId=>Object.fromEntries(Object.entries(boardStatusSettings(listId)).map(([id,value])=>[id,value.label]));
function visibleStatusLabels(){if(listById(view))return statusLabelsFor(view);const labels={...statusNames};for(const board of data.lists)for(const [id,label] of Object.entries(statusLabelsFor(board.id)))if(id.startsWith('custom_'))labels[id]=label;return labels;}
const statusLabelFor=(listId,id)=>boardStatusSettings(listId)[id]?.label||id;
const statusColorFor=(listId,id)=>boardStatusSettings(listId)[id]?.color||'#c4c4c4';
function subitemStatusSettings(listId){let saved={};try{saved=JSON.parse(listById(listId)?.subitem_status_settings||'{}');}catch{}return {...Object.fromEntries(Object.entries(boardStatusSettings(listId)).map(([id,value])=>[id,{...value,done:id==='done'}])),...saved};}
function sourceSubitemLabel(child){try{return JSON.parse(child.external_data||'{}').columns?.find(c=>c.type==='status'&&['status','completed','payment status','stage'].includes(c.title?.toLowerCase())&&c.text)?.text?.trim()||'';}catch{return '';}}
function subitemStatusId(listId,child){const settings=subitemStatusSettings(listId),original=sourceSubitemLabel(child),lower=original.toLowerCase();if(original&&!child.status_touched){const importedStatus=['done','completed','complete','paid','funded','yes','checked','delivered','closed'].includes(lower)?'done':['working on it','in progress','started','it','processing','active'].includes(lower)?'doing':['stuck','waiting','on hold','pending'].includes(lower)?'waiting':'todo';if((child.status||'todo')===importedStatus){const match=Object.entries(settings).find(([,value])=>value.label.toLowerCase()===lower);if(match)return match[0];}}return child.status||(child.done?'done':'todo');}
function itemFieldCells(task,child,disabled){
  const item=child||task, extra=child?`data-child-id="${esc(child.id)}"`:'';
  const settings=child?subitemStatusSettings(task.list_id):boardStatusSettings(task.list_id);
  const blank=child && (child.status_blank || (child.source_id && !child.status_touched && !sourceSubitemLabel(child) && child.status==='todo'));
  const status=blank?'':child?subitemStatusId(task.list_id,child):task.status;
  const label=settings[status]?.label||'—',color=settings[status]?.color||'#c4c4c4';
  const late=!(child?child.done:task.status==='done') && item.due_date && item.due_date<data.today;
  return {
    person:`<button class="person-cell ${child?'subitem-person-cell':''}" data-action="person-cell" ${extra} aria-label="Assign ${esc(item.title)}" aria-description="${esc(item.assignee||'Unassigned')}" ${disabled}>${personAvatar(item.assignee,child?'compact':'small')}</button>`,
    status:`<button class="label-cell" data-action="status-cell" ${extra} aria-label="Status for ${esc(item.title)}: ${esc(label)}" style="background:${esc(color)};color:#fff" ${disabled}>${esc(label)}</button>`,
    date:`<div class="date-cell ${late?'late':''}">${item.due_date?icon((child?child.done:task.status==='done')?'done':late?'clock':'calendar'):''}<span>${item.due_date?esc(formatDate(item.due_date)):'—'}</span><input type="date" ${child?'data-subfield':'data-field'}="due_date" value="${esc(item.due_date||'')}" min="1900-01-01" max="2200-12-31" aria-label="Date for ${esc(item.title)}" ${disabled}></div>`
  };
}
function customColumnsFor(listId){try{return JSON.parse(listById(listId)?.custom_columns||'[]');}catch{return [];}}
function columnTitleFor(listId,key){const custom=customColumnsFor(listId).find(column=>column.id===key);if(custom)return custom.name;let saved={};try{saved=JSON.parse(listById(listId)?.column_labels||'{}');}catch{}return saved[key]||(key==='subitem'?'Subitem':columns[key]||'Item');}
function openAddColumn(listId,type){
  const board=listById(listId),typeNames={text:'Text',number:'Numbers',date:'Date',status:'Status',reactions:'Reactions'};if(!board||!typeNames[type])return;
  closePopover();small.innerHTML=`<form id="add-column-form"><div class="dialog-head"><h2 id="small-heading">Add ${typeNames[type]} column</h2><button type="button" class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><p class="hint">This column will appear in every group on ${esc(board.name)}.</p><label class="field">Column name<input name="name" maxlength="40" required value="${typeNames[type]}"></label><div class="form-error" role="alert"></div></div><div class="dialog-footer"><button type="button" class="secondary" data-action="close-small">Cancel</button><button type="submit" class="primary">Add column</button></div></form>`;
  small.showModal();const input=$('[name=name]',small);input.focus();input.select();
  $('#add-column-form',small).onsubmit=async e=>{e.preventDefault();const button=$('[type=submit]',small);button.disabled=true;const id='col_'+crypto.randomUUID().replaceAll('-','');try{await api(`lists/${board.id}`,'PATCH',{version:board.version,custom_columns:[...customColumnsFor(board.id),{id,name:input.value.trim(),type}]});small.close();await refresh();notify('Column added.');}catch(error){$('.form-error',small).textContent=error.message;button.disabled=false;}};
}
let layout = 'table', groupBy = 'group', statusFilter = '', priorityFilter = '', personFilter = '', calendarMonth = '', popTask, popField, popAnchor, popSubIndex=-1;
let selectedIds = new Set(), selectedSubitems = new Set(), collapsedGroups = new Set(), expandedItems = new Set(), favorites = new Set(), hiddenColumns = new Set(['board','quantity','repeat']);
const subitemSelectionKey=(task,child)=>`${task.id}:${child.id}`;
try { favorites = new Set(JSON.parse(localStorage.getItem('daybook-favorites') || '[]')); hiddenColumns = new Set(JSON.parse(localStorage.getItem('daybook-hidden-columns') || '["board","quantity","repeat"]')); } catch {}
const brand = () => '<img class="brand-mark" src="./favicon.svg" alt=""><strong>daybook</strong><span class="brand-product">boards for work and life</span>';
const isArchive = () => ['trash','completed','archived'].includes(view);
function rememberPreferences() { try { localStorage.setItem('daybook-favorites',JSON.stringify([...favorites])); localStorage.setItem('daybook-hidden-columns',JSON.stringify([...hiddenColumns])); } catch {} }
function setBoardUrl(boardId) {
  const url=new URL(location.href);
  url.searchParams.delete('invite');
  url.searchParams.delete('item');
  if (boardId) url.searchParams.set('board',boardId);
  else url.searchParams.delete('board');
  if (url.href!==location.href) history.replaceState(null,'',url);
}
let boardSave=Promise.resolve();
function navigate(id,{preserveLink=false,remember=true}={}) {
  view=id; search=''; filter='all'; statusFilter=''; priorityFilter=''; personFilter='';
  selectedIds.clear(); selectedSubitems.clear(); closePopover();
  const board=listById(id);
  if (!preserveLink) setBoardUrl(board?.id);
  if (board && !board.deleted_at && remember) {
    // Serialize rapid board switches so the most recent selection wins.
    const account=auth;
    boardSave=boardSave.then(()=>{
      if (auth===account) return api('preferences/last-board','PATCH',{list_id:id},{keepalive:true});
    }).catch(()=>{ if (auth===account && view===id) notify('Could not save your last board.'); });
  }
  render();
}
function render() {
  closePopover();
  const previousScroll = $('.board-scroll')?.scrollTop || 0;
  const previousHorizontal = $('.board-scroll')?.scrollLeft || 0;
  const currentList = listById(view), title = currentList?.name || ({all:'All boards',today:'My work',upcoming:'Upcoming',completed:'Completed items',archived:'Archived items',trash:'Trash'})[view] || 'All boards';
  const boardNav = l => `<div class="board-nav-row" data-board-id="${l.id}"><button class="nav-button ${view === l.id ? 'active' : ''}" data-view="${l.id}" ${view === l.id ? 'aria-current="page"' : ''}>${icon('board')}<span>${esc(l.name)}</span></button><button class="icon-button board-nav-more" data-action="sidebar-board-menu" data-list-id="${l.id}" aria-label="Options for ${esc(l.name)}" title="Board options">${icon('more')}</button></div>`;
  const boardSection=(title,owned)=>{
    const boards=data.lists.filter(board=>!board.deleted_at && (board.role==='owner')===owned);
    return boards.length?`<div class="nav-label">${title}</div><nav class="nav board-nav" aria-label="${title}">${boards.map(boardNav).join('')}</nav>`:'';
  };
  const open = data.tasks.filter(active), favoriteBoards = data.lists.filter(l=>!l.deleted_at&&favorites.has(l.id));
  app.innerHTML = `<div class="workspace-shell">
    <header class="appbar"><button class="icon-button mobile-menu" data-action="menu" aria-label="Toggle navigation">${icon('menu')}</button><div class="brand">${brand()}</div><span class="appbar-divider"></span><span class="workspace-caption">Your workspace, connected.</span><div class="appbar-right"><button class="icon-button" data-action="help" aria-label="Help and keyboard shortcuts">${icon('help')}</button><button class="icon-button" data-action="import" aria-label="Import items">${icon('upload')}</button><span class="appbar-divider"></span><button class="account-avatar-button" data-action="account" aria-label="Account menu">${personAvatar(auth.username,'regular')}</button></div></header>
    <aside class="sidebar" aria-label="Workspace navigation">
      <nav class="nav primary-nav"><button class="nav-button ${view==='all'?'active':''}" data-view="all">${icon('home')}<span>All boards</span></button><button class="nav-button ${view==='today'?'active':''}" data-view="today">${icon('person')}<span>My work</span><span class="nav-count">${open.filter(t=>t.due_date && t.due_date<=data.today).length}</span></button></nav>
      <div class="sidebar-section"><div class="nav-label">${icon('chevron')}<span>Favorites</span></div><nav class="nav">${favoriteBoards.length?favoriteBoards.map(boardNav).join(''):'<div class="sidebar-hint">Star a board to find it here.</div>'}</nav></div>
      <div class="workspace-section"><div class="nav-label"><span>Workspaces</span><button class="icon-button" data-action="add-list" aria-label="Add board">${icon('plus')}</button></div><div class="workspace-switcher"><span class="workspace-avatar">M<span>⌂</span></span><strong>Main workspace</strong><span class="workspace-lock">${icon('lock')}</span></div><div class="sidebar-search">${icon('search')}<input id="board-search" placeholder="Search boards" aria-label="Search boards"></div>${boardSection('My boards',true)}${boardSection('Shared with me',false)}${(data.invitations||[]).map(i=>`<button class="nav-button" data-action="open-invitation" data-invite="${i.id}">${icon('person')}<span>Invitation · ${esc(i.name)}</span></button>`).join('')}<button class="nav-button add-board" data-action="add-list">${icon('plus')}<span>Add board</span></button></div>
      <div class="sidebar-bottom"><nav class="nav"><button class="nav-button ${view==='upcoming'?'active':''}" data-view="upcoming">${icon('calendar')}<span>Upcoming</span></button><button class="nav-button ${view==='completed'?'active':''}" data-view="completed">${icon('done')}<span>Completed</span></button><button class="nav-button ${view==='archived'?'active':''}" data-view="archived">${icon('board')}<span>Archived</span></button><button class="nav-button ${view==='trash'?'active':''}" data-view="trash">${icon('trash')}<span>Trash</span></button></nav><div class="workspace-owner">${personAvatar(auth.username)}<span>${esc(displayName(auth.username))}<small>Personal workspace</small></span><button class="icon-button" data-action="account" aria-label="Workspace account">${icon('more')}</button></div></div>
    </aside><button class="sidebar-scrim" data-action="menu" aria-label="Close navigation"></button>
    <main class="main"><header class="board-header"><div class="breadcrumb">Main workspace ${icon('chevron')} ${esc(title)}</div><div class="board-heading"><div class="board-title">${currentList?`<h1><button class="editable-heading" data-action="edit-board-name" data-list-id="${currentList.id}">${esc(title)}</button></h1>`:`<h1>${esc(title)}</h1>`}${currentList?`<button class="icon-button favorite ${favorites.has(view)?'starred':''}" data-action="favorite" aria-label="${favorites.has(view)?'Remove from':'Add to'} favorites" aria-pressed="${favorites.has(view)}">${icon('star')}</button>`:''}</div><div class="board-heading-actions">${currentList?.sharing&&!currentList.deleted_at?`<button class="secondary" data-action="share-board" data-list-id="${currentList.id}">${icon('link')} Share</button>`:''}<button class="text-button" data-action="automations">${icon('bolt')}<span>Automations</span></button><a class="secondary export-button" href="./api/export" download>${icon('download')}<span>Export</span></a><button class="icon-button" data-action="board-menu" aria-label="Board menu">${icon('more')}</button></div></div><p class="board-description">${view==='trash'?'You can restore deleted boards, groups, items, subitems, and columns for 30 days.':view==='archived'?'Archived items are kept here until you restore them.':view==='completed'?'Everything you’ve completed, all in one place.':view==='today'?'Your items due today and overdue. Make room for what matters.':view==='upcoming'?'Keep an eye on what’s coming next.':currentList?'Plan, organize, and keep track of everything in one board.':'An overview of your boards. Every item, every step forward.'}</p></header>
    <nav class="view-tabs" aria-label="Board views">${[['table','board','Main Table'],['kanban','kanban','Kanban'],['calendar','calendar','Calendar']].map(([id,ic,label])=>`<button class="view-tab ${layout===id?'active':''}" data-layout="${id}" aria-pressed="${layout===id}">${icon(ic)}${label}</button>`).join('')}<span class="tab-spacer"></span><span class="board-private">${icon('lock')}${currentList?.role==='view'?'View only':currentList?.role==='edit'?'Edit':'Invite only'}</span></nav>
    <div class="board-toolbar"><div class="split-button"><button class="primary" data-action="new">New item</button><button class="primary" data-action="new-menu" aria-label="New item options">${icon('chevron')}</button></div><label class="board-search">${icon('search')}<input id="search" value="${esc(search)}" placeholder="Search" aria-label="Search items"><kbd>/</kbd></label><button class="tool-button ${personFilter?'active':''}" data-action="person-filter">${icon('person')}<span>Person</span></button><button class="tool-button ${statusFilter||priorityFilter?'active':''}" data-action="filter-menu">${icon('filter')}<span>Filter</span>${statusFilter||priorityFilter?'<i class="filter-dot"></i>':''}</button><button class="tool-button ${sort!=='manual'?'active':''}" data-action="sort-menu">${icon('sort')}<span>Sort</span></button><button class="tool-button" data-action="hide-menu">${icon('eye')}<span>Hide</span></button><button class="tool-button" data-action="group-menu">${icon('group')}<span>Group by</span></button><button class="icon-button toolbar-more" data-action="board-menu" aria-label="More board options">${icon('more')}</button></div>
    <div id="filter-summary"></div><div class="board-scroll"><div id="task-content"></div></div><footer class="board-footer"><span id="visible-count"></span><span id="live-status" role="status" ${liveOffline?'':'hidden'}>Reconnecting…</span><span>${icon('check')}All changes saved</span></footer><div id="selection-bar"></div></main></div>`;
  renderTasks();
  $('.board-scroll').scrollTop=previousScroll; $('.board-scroll').scrollLeft=previousHorizontal;
  $('#search').oninput=e=>{search=e.target.value; selectedIds.clear(); selectedSubitems.clear(); renderTasks();};
  $('#board-search').oninput=e=>document.querySelectorAll('.board-nav .board-nav-row').forEach(row=>row.hidden=!row.querySelector('.nav-button').textContent.toLowerCase().includes(e.target.value.toLowerCase()));
}
function visibleTasks() {
  let tasks = data.tasks.filter(t=>view==='trash'?!!t.deleted_at&&!t.converted_into:view==='archived'?!!t.archived_at&&!t.deleted_at&&!listById(t.list_id)?.deleted_at:!t.deleted_at&&!t.archived_at&&!listById(t.list_id)?.deleted_at);
  if (view==='completed') tasks=tasks.filter(t=>t.status==='done');
  else if (view==='today') tasks=tasks.filter(t=>t.status!=='done'&&t.due_date&&t.due_date<=data.today);
  else if (view==='upcoming') tasks=tasks.filter(t=>t.status!=='done'&&t.due_date>data.today);
  else if (listById(view)) tasks=tasks.filter(t=>t.list_id===view);
  if(statusFilter) tasks=tasks.filter(t=>t.status===statusFilter);
  if(priorityFilter) tasks=tasks.filter(t=>t.priority===priorityFilter);
  if(personFilter) tasks=tasks.filter(t=>personFilter==='unassigned'?!t.assignee:t.assignee===auth.username);
  if(search.trim()) { const q=search.toLowerCase().trim(); tasks=tasks.filter(t=>[t.title,t.notes,t.category,listById(t.list_id)?.name,...t.checklist.map(c=>c.title)].some(v=>v?.toLowerCase().includes(q))); }
  const p={high:0,medium:1,low:2,none:3};
  return tasks.sort((a,b)=>sort==='manual'?a.order_position-b.order_position||a.id.localeCompare(b.id):sort==='title'?a.title.localeCompare(b.title):sort==='priority'?p[a.priority]-p[b.priority]:sort==='status'?Object.keys(statusNames).indexOf(a.status)-Object.keys(statusNames).indexOf(b.status):sort==='smart'?(a.due_date||'9999').localeCompare(b.due_date||'9999'):b.created_at.localeCompare(a.created_at));
}
function makeGroups(tasks) {
  const groups = new Map(), currentList=listById(view), filtered=search.trim()||statusFilter||priorityFilter||personFilter;
  const add=(key,name,color,defaults)=>{if(!groups.has(key))groups.set(key,{key,name,color,defaults,tasks:[]});};
  if(groupBy==='status') Object.entries(statusLabelsFor(currentList?.id)).forEach(([id,name])=>add(id,name,statusColorFor(currentList?.id,id),{status:id,list_id:currentList?.id||firstEditableBoard()?.id}));
  if(groupBy==='group'&&currentList&&!filtered) {
    (data.groups||[]).filter(g=>g.list_id===view).forEach(g=>add(g.name,g.name,g.color,{list_id:view,category:g.name}));
  }
  for(const t of tasks) {
    const board=listById(t.list_id); let key,name,color,defaults;
    if(groupBy==='status'){key=t.status;name=statusLabelFor(t.list_id,key);color=statusColorFor(t.list_id,key);defaults={list_id:currentList?.id||t.list_id,status:key};}
    else if(groupBy==='board'||!currentList){key=t.list_id;name=board?.name||'Items';color=groupColors[data.lists.indexOf(board)%groupColors.length];defaults={list_id:t.list_id};}
    else {key=t.category||'Items';name=key;color=(data.groups||[]).find(g=>g.list_id===view&&g.name===key)?.color||groupColors[groups.size%groupColors.length];defaults={list_id:view,category:t.category};}
    add(key,name,color,defaults);groups.get(key).tasks.push(t);
  }
  if(!tasks.length&&!filtered&&!isArchive()&&groupBy==='group'){
    if(currentList&&!groups.size&&!data.trashed_groups?.some(g=>g.list_id===view))add('Items','Items',groupColors[0],{list_id:view});
    else if(!currentList)data.lists.filter(l=>!l.deleted_at).forEach((l,i)=>add(l.id,l.name,groupColors[i%groupColors.length],{list_id:l.id}));
  }
  return [...groups.values()];
}
let renderedGroups=[];
let groupPointerDrag=null;
let itemPointerDrag=null;
const groupLimits=new Map();
const kanbanLimits=new Map();
let largeAllInitialized=false;
function renderTasks() {
  const tasks=visibleTasks();renderedGroups=makeGroups(tasks);
  if(view==='all'&&tasks.length>1000&&!largeAllInitialized){renderedGroups.slice(1).forEach(g=>collapsedGroups.add('all|'+g.key));largeAllInitialized=true;}
  $('[data-action=filter-menu]')?.classList.toggle('active',!!(statusFilter||priorityFilter));
  const visible=new Set(tasks.map(t=>t.id)); selectedIds=new Set([...selectedIds].filter(id=>visible.has(id)));
  const visibleChildren=new Set(tasks.flatMap(t=>t.checklist.filter(c=>!c.archived_at).map(c=>subitemSelectionKey(t,c))));selectedSubitems=new Set([...selectedSubitems].filter(id=>visibleChildren.has(id)));
  const boardCount=listById(view)?1:new Set(tasks.map(t=>t.list_id)).size;
  $('#visible-count').textContent=`${tasks.length} ${tasks.length===1?'item':'items'} · ${boardCount} ${boardCount===1?'board':'boards'}`;
  $('#filter-summary').innerHTML=statusFilter||priorityFilter||personFilter||search?`<div class="filter-summary">Showing ${tasks.length} matching items<button class="quiet-link" data-action="clear-filters">Clear filters ${icon('close')}</button></div>`:'';
  $('#task-content').className=layout==='table'?'table-content':layout==='kanban'?'kanban-content':'calendar-content';
  if(layout==='kanban') renderKanban(tasks);
  else if(layout==='calendar') renderCalendar(tasks);
  else $('#task-content').innerHTML=renderedGroups.length?renderedGroups.map(groupTable).join('')+(!isArchive()?'<button class="add-group-button secondary" data-action="add-group">'+icon('plus')+'Add new group</button>':''):`<div class="empty"><div class="empty-icon">${icon(search?'search':'board')}</div><h2>${search||statusFilter||priorityFilter||personFilter?'No matching items':view==='archived'?'No archived items':'No items here yet'}</h2><p>${view==='trash'?'Deleted items appear here.':view==='archived'?'Archived items will appear here.':view==='completed'?'Completed items will appear here.':'Add an item or adjust your filters to get started.'}</p>${!isArchive()?'<button class="primary" data-action="new">'+icon('plus')+'New item</button>':''}</div>`;
  if(view==='trash'&&data.lists.some(l=>l.deleted_at))$('#task-content').insertAdjacentHTML('afterbegin',`<section class="deleted-boards"><h2>Boards in Trash</h2>${data.lists.filter(l=>l.deleted_at).map(l=>`<div class="deleted-board-row"><span>${icon('board')}<strong>${esc(l.name)}</strong><small>${data.tasks.filter(t=>t.list_id===l.id&&!t.deleted_at).length} items</small></span><button class="secondary" data-action="restore-board" data-list-id="${l.id}">Restore board</button></div>`).join('')}</section>`);
  if (view==='trash' && data.trashed_groups?.length) {
    const groups=data.trashed_groups.filter(g=>!listById(g.list_id)?.deleted_at && (!search || (g.name+' '+listById(g.list_id)?.name).toLowerCase().includes(search.trim().toLowerCase())));
    if (groups.length) {
      $('#task-content .empty')?.remove();
      $('#task-content').insertAdjacentHTML('afterbegin',`<section class="deleted-boards"><h2>Groups in Trash</h2>${groups.map(g=>
        `<div class="deleted-board-row"><span>${icon('group')}<strong>${esc(g.name)}</strong><small>${esc(listById(g.list_id).name)}</small></span>
        ${editableBoard(g.list_id)?`<button class="secondary" data-action="restore-group" data-group-id="${esc(g.id)}">Restore group</button>`:''}</div>`).join('')}</section>`);
    }
  }
  if (view==='trash' && data.board_trash?.length) {
    const parents=new Map(data.tasks.map(task=>[task.id,task]));
    for (const kind of ['column','subitem']) {
      const entries=data.board_trash.filter(row=>{
        const board=listById(row.list_id),parent=parents.get(row.parent_id);
        return board && !board.deleted_at && (row.parent_id?'subitem':'column')===kind &&
          [row.name,board.name,parent?.title].some(value=>value?.toLowerCase().includes(search.trim().toLowerCase()));
      });
      if (!entries.length) continue;
      $('#task-content .empty')?.remove();
      const rows=entries.map(row=>{
        const parent=parents.get(row.parent_id),context=[listById(row.list_id).name,parent?.title].filter(Boolean).join(' · ');
        const restore=parent?.deleted_at?'Restore the parent item first':`Restore ${kind}`;
        return `<div class="deleted-board-row"><span>${icon(kind==='column'?'board':'group')}<strong>${esc(row.name)}</strong><small>${esc(context)}</small></span>
          ${editableBoard(row.list_id)?`<button class="secondary" data-action="restore-entry" data-entry-id="${esc(row.id)}" ${parent?.deleted_at?'disabled':''}>${restore}</button>`:''}</div>`;
      });
      $('#task-content').insertAdjacentHTML('afterbegin',`<section class="deleted-boards"><h2>${kind==='column'?'Columns':'Subitems'} in Trash</h2>${rows.join('')}</section>`);
    }
  }
  $('#task-content').querySelectorAll('.board-table thead th').forEach(header=>{const name=$('.editable-column',header);if(!name)return;header.classList.add('column-heading');header.insertAdjacentHTML('beforeend',`<button class="icon-button column-more" data-action="column-options" data-list-id="${name.dataset.listId}" data-column="${name.dataset.column}" aria-label="Options for ${esc(name.textContent)} column" title="Column options">${icon('more')}</button>`);});
  applyBoardPermissions();
  renderSelection(); bindBoardInputs();
}
function revealAddedItem(task){
  if(layout!=='table')return;
  const group=renderedGroups.find(group=>group.tasks.some(item=>item.id===task.id));
  if(!group)return;
  const key=view+'|'+group.key,index=group.tasks.findIndex(item=>item.id===task.id),limit=groupLimits.get(key)||100;
  if(collapsedGroups.has(key)||index>=limit){collapsedGroups.delete(key);groupLimits.set(key,Math.max(limit,index+1));renderTasks();}
  document.querySelector(`.item-row[data-id="${task.id}"]`)?.scrollIntoView({block:'nearest'});
}
function preferenceAccount() {return data.viewer_id?'id:'+data.viewer_id:auth.username;}
function migrateAccountPreferences(username,id) {
  const oldColumns='daybook-columns:'+username+':';
  try {
    for (const key of Object.keys(localStorage)) {
      let next;
      if (key.startsWith(oldColumns)) next='daybook-columns:id:'+id+':'+key.slice(oldColumns.length);
      else if (key==='daybook-emoji-recent-'+username) next='daybook-emoji-recent-id:'+id;
      else if (key==='daybook-emoji-tone-'+username) next='daybook-emoji-tone-id:'+id;
      if (!next) continue;
      if (localStorage.getItem(next)===null) localStorage.setItem(next,localStorage.getItem(key));
      localStorage.removeItem(key);
    }
  } catch {}
}
function boardHiddenColumns(listId) {
  const defaults=listById(listId)?.hidden_defaults;
  if (!defaults) return hiddenColumns;
  try {
    return new Set(JSON.parse(localStorage.getItem('daybook-columns:'+preferenceAccount()+':'+listId) || defaults));
  } catch { return new Set(JSON.parse(defaults)); }
}
function setColumnVisibility(listId,key,visible) {
  const hidden=boardHiddenColumns(listId);
  if (visible) hidden.delete(key); else hidden.add(key);
  if (hidden===hiddenColumns) rememberPreferences();
  else { try { localStorage.setItem('daybook-columns:'+preferenceAccount()+':'+listId,JSON.stringify([...hidden])); } catch {} }
}
function shownColumns(listId){const hidden=boardHiddenColumns(listId);return [...Object.keys(columns),...customColumnsFor(listId).map(column=>column.id)].filter(k=>!hidden.has(k));}
function statusBar(tasks){return `<div class="status-summary" aria-label="${tasks.filter(t=>t.status==='done').length} of ${tasks.length} items done">${[...new Set(tasks.map(t=>t.status))].map(id=>{const matching=tasks.filter(t=>t.status===id),n=matching.length;return `<span style="width:${n/tasks.length*100}%;background:${statusColorFor(matching[0].list_id,id)}" title="${esc(statusLabelFor(matching[0].list_id,id))}: ${n}"></span>`;}).join('')}</div>`;}
function groupTable(g,index) {
  const collapsed=collapsedGroups.has(view+'|'+g.key)&&!(search||statusFilter||priorityFilter||personFilter), cols=shownColumns(g.defaults.list_id), fixedWidth=cols.reduce((n,k)=>n+(({person:90,status:142,date:140,priority:130,reactions:150,board:140,quantity:100,repeat:145})[k]??140),74);
  const limit=groupLimits.get(view+'|'+g.key)||100;
  const boardGroup=groupBy==='group' && listById(view) && !isArchive();
  const record=boardGroup?(data.groups||[]).find(x=>x.list_id===view&&x.name===g.key):null;
  const headingHtml=record?`<button class="editable-heading" data-action="edit-group-name" data-group-id="${record.id}">${esc(g.name)}</button>`:groupBy!=='status'&&!listById(view)&&listById(g.defaults.list_id)?`<button class="editable-heading" data-action="edit-board-name" data-list-id="${g.defaults.list_id}">${esc(g.name)}</button>`:esc(g.name);
  return `<section class="board-group" style="--group-color:${g.color}" data-group="${index}" data-group-id="${record?.id||''}"><div class="group-heading">${record&&!isArchive()&&!search.trim()&&!statusFilter&&!priorityFilter&&!personFilter?`<button class="icon-button group-drag-handle" type="button" data-drag-group="${record.id}" aria-label="Drag ${esc(g.name)} to reorder" title="Drag to reorder">${icon('grip')}</button>`:''}<button class="icon-button group-toggle ${collapsed?'collapsed':''}" data-action="collapse-group" aria-label="${collapsed?'Expand':'Collapse'} ${esc(g.name)}" aria-expanded="${!collapsed}">${icon('chevron')}</button><h2>${headingHtml}</h2>${boardGroup&&editableBoard(view)?`<button class="icon-button group-more" data-action="group-options" data-group-id="${record?.id||''}" aria-label="Options for group ${esc(g.name)}" title="Group options">${icon('more')}</button>`:''}<span>${g.tasks.length} ${g.tasks.length===1?'item':'items'}</span>${collapsed?statusBar(g.tasks):''}</div>${collapsed?'':`<table class="board-table" style="min-width:${fixedWidth+320}px;max-width:${fixedWidth+540}px"><colgroup><col class="selection-col"><col class="item-col">${cols.map(k=>`<col class="${customColumnsFor(g.defaults.list_id).find(c=>c.id===k)?.type==='reactions'?'reactions':k}-col">`).join('')}<col class="end-col"></colgroup><thead><tr><th class="selection-cell"><input type="checkbox" data-select-group="${index}" aria-label="Select all items in ${esc(g.name)}" ${g.tasks.length&&g.tasks.every(t=>selectedIds.has(t.id))?'checked':''} ${g.tasks.length?'':'disabled'}></th><th class="item-header" scope="col"><button class="editable-column" data-action="edit-column-name" data-column="item" data-list-id="${g.defaults.list_id}">${esc(columnTitleFor(g.defaults.list_id,'item'))}</button></th>${cols.map(k=>`<th scope="col"><button class="editable-column" data-action="edit-column-name" data-column="${k}" data-list-id="${g.defaults.list_id}">${esc(columnTitleFor(g.defaults.list_id,k))}</button></th>`).join('')}<th><button class="icon-button" data-action="add-column-menu" data-list-id="${g.defaults.list_id}" aria-label="Add column">${icon('plus')}</button></th></tr></thead><tbody>${g.tasks.slice(0,limit).map(t=>taskRow(t,cols)).join('')}${g.tasks.length>limit?`<tr><td></td><td colspan="${cols.length+2}"><button class="show-more-items" data-action="show-more-items">Show more items (${g.tasks.length-limit} remaining)</button></td></tr>`:''}${!isArchive()?`<tr class="add-item-row"><td class="selection-cell"></td><td colspan="${cols.length+2}"><form class="group-add" data-group="${index}" data-add-key="${esc(groupAddKey(g))}"><span>+</span><input name="title" placeholder="Add item" aria-label="Add item to ${esc(g.name)}" maxlength="500" required autocomplete="off"><button type="submit" class="quiet-link">Add ${icon('arrow')}</button></form></td></tr>`:''}</tbody>${g.tasks.length?`<tfoot><tr><td colspan="2"></td>${cols.map(k=>`<td>${k==='status'?statusBar(g.tasks):k==='date'?dateRange(g.tasks):k==='quantity'?quantityTotal(g.tasks):''}</td>`).join('')}<td></td></tr></tfoot>`:''}</table>`}</section>`;
}
function dateRange(tasks){const dates=tasks.map(t=>t.due_date).filter(Boolean).sort();return dates.length?`<span class="date-range">${esc(formatDate(dates[0]))}${dates[0]!==dates.at(-1)?' – '+esc(formatDate(dates.at(-1))):''}</span>`:'';}
function quantityTotal(tasks){const values=tasks.filter(t=>t.quantity.trim()!==''&&Number.isFinite(Number(t.quantity)));return values.length?`<span class="date-range">${values.reduce((s,t)=>s+Number(t.quantity),0)} sum</span>`:'';}
function subitemPanel(t,cols){
  if(!expandedItems.has(t.id))return '';
  const disabled=(!editableBoard(t.list_id)||t.deleted_at||t.archived_at)?'disabled':'';
  return `<tr class="subitem-panel-row" data-id="${t.id}"><td></td><td colspan="${cols.length+2}"><div class="subitem-panel"><table class="subitem-table"><thead><tr><th class="subitem-check"><input type="checkbox" data-select-all-subitems="${t.id}" aria-label="Select all items in Subitems" ${t.checklist.filter(c=>!c.archived_at).length&&t.checklist.filter(c=>!c.archived_at).every(c=>selectedSubitems.has(subitemSelectionKey(t,c)))?'checked':''} ${disabled}></th>${["subitem","person","status","date"].map(key=>`<th><button class="editable-column" data-action="edit-column-name" data-column="${key}" data-list-id="${t.list_id}">${esc(columnTitleFor(t.list_id,key))}</button>${key==='status'?`<button class="icon-button subitem-status-settings" data-action="edit-subitem-status-labels" data-list-id="${t.list_id}" aria-label="Edit subitem status labels and colors">${icon('more')}</button>`:''}</th>`).join('')}<th scope="col" class="end-col" aria-label="Subitem actions"></th></tr></thead><tbody>${t.checklist.map((c,i)=>c.archived_at?'':`<tr class="subitem-row ${selectedSubitems.has(subitemSelectionKey(t,c))?'selected':''}" data-subindex="${i}"><td><input type="checkbox" data-subitem="${i}" aria-label="Select ${esc(c.title)}" ${selectedSubitems.has(subitemSelectionKey(t,c))?'checked':''} ${disabled}></td><td><div class="subitem-name-cell"><input class="subitem-title-input" data-subfield="title" value="${esc(c.title)}" maxlength="500" aria-label="Subitem name" ${disabled}>${c.external_data&&c.external_data!=='{}'?`<button class="icon-button" data-action="subitem-fields" aria-label="Monday fields for ${esc(c.title)}">${icon('info')}</button>`:''}${`<button class="icon-button subitem-updates-button ${updatesFor(subitemUpdateKey(c),t.list_id).length?'has-updates':''}" data-action="show-subitem-updates" aria-label="Open updates for ${esc(c.title)} (${updatesFor(subitemUpdateKey(c),t.list_id).length})">${icon('message')}${updatesFor(subitemUpdateKey(c),t.list_id).length?`<span>${updatesFor(subitemUpdateKey(c),t.list_id).length}</span>`:''}</button>`}</div></td>${Object.values(itemFieldCells(t,c,disabled)).map(cell=>`<td>${cell}</td>`).join('')}<td>${disabled?'':`<button class="icon-button row-more" data-action="subitem-menu" data-child-id="${esc(c.id)}" aria-label="Options for ${esc(c.title)}">${icon('more')}</button>`}</td></tr>`).join('')}</tbody>${disabled?'':`<tfoot><tr><td></td><td colspan="5"><form class="subitem-add" data-id="${t.id}"><span>+</span><input name="title" maxlength="500" placeholder="Add subitem" aria-label="Add subitem to ${esc(t.title)}" autocomplete="off" required><button type="submit" class="quiet-link">Add ${icon('arrow')}</button></form></td></tr></tfoot>`}</table>${t.checklist.some(c=>c.archived_at)?`<button class="archived-subitems-button" data-action="show-archived-subitems">${t.checklist.filter(c=>c.archived_at).length} archived subitems</button>`:''} </div></td></tr>`;
}
function customColumnCell(t,key,disabled){
  const column=customColumnsFor(t.list_id).find(c=>c.id===key);if(!column)return '';
  if(column.type==='reactions')return reactionCell(t);
  const value=t.custom_values?.[key]||'',label=esc(column.name);
  if(column.type==='status')return `<button class="label-cell" data-action="custom-status-cell" data-column-id="${key}" style="background:${value?statusColorFor(t.list_id,value):'#c4c4c4'};color:#fff" aria-label="${label} for ${esc(t.title)}: ${value?esc(statusLabelFor(t.list_id,value)):'Blank'}" ${disabled}>${value?esc(statusLabelFor(t.list_id,value)):'—'}</button>`;
  if(column.type==='date')return `<input class="cell-input custom-column-input" type="date" data-custom-column="${key}" value="${esc(value)}" aria-label="${label} for ${esc(t.title)}" ${disabled}>`;
  return `<input class="cell-input custom-column-input" type="text" ${column.type==='number'?'inputmode="decimal"':''} data-custom-column="${key}" value="${esc(value)}" placeholder="—" maxlength="500" aria-label="${label} for ${esc(t.title)}" ${disabled}>`;
}
function reactionLabel(emoji){return customElements.get('daybook-emoji-picker')?.label(emoji)||data.reaction_choices?.[emoji]||emoji;}
function reactionBadge({username,emoji}){
  const label=displayName(username)+' · '+reactionLabel(emoji);
  return `<span class="reaction-badge" title="${esc(label)}" style="--person-color:${personColor(personIdentity(username),profileOf(username))}"><span aria-hidden="true">${esc(emoji)}</span></span>`;
}
function reactionsOpen(task,update){
  if(task.deleted_at || task.archived_at || listById(task.list_id)?.deleted_at)return false;
  if(!update || update.item_source_id===updateKeyFor(task))return true;
  return task.checklist.some(child=>subitemUpdateKey(child)===update.item_source_id && !child.archived_at);
}
function reactionCell(task,update){
  const reactions=(update||task).reactions||[],canReact=reactionsOpen(task,update);
  if(!canReact && !reactions.length)return '';
  const description=reactions.map(r=>displayName(r.username)+' · '+reactionLabel(r.emoji)).join(', ');
  const target=update?`data-action="update-reactions" data-update-id="${esc(update.id)}" data-id="${esc(task.id)}"`:'data-action="item-reactions"';
  const label=update?'Reactions for update by '+displayName(update.creator):'Reactions for '+task.title;
  return `<button type="button" class="reaction-cell" ${target} aria-haspopup="dialog" aria-label="${esc(label)}" aria-description="${esc(description)}">${reactions.map(reactionBadge).join('')}${canReact?'<span class="reaction-add" title="Choose a reaction">'+icon('react')+'</span>':''}</button>`;
}
const updateReactionPicker=$('#update-reaction-picker');
function reactionMenu(task,update){
  const picker=reactionsOpen(task,update)?`<daybook-emoji-picker data-account="${esc(preferenceAccount())}"></daybook-emoji-picker>`:'';
  return `<div class="reaction-menu" data-id="${esc(task.id)}" ${update?`data-update-id="${esc(update.id)}"`:''} tabindex="-1">${picker}<div class="reaction-details"></div><div class="update-error" role="alert"></div></div>`;
}
function updateReactionTrigger(menu){
  return document.querySelector(`dialog[open] [data-live-task="${CSS.escape(menu.dataset.id)}"] [data-update-id="${CSS.escape(menu.dataset.updateId)}"]`);
}
function closeReactionMenu(surface){
  if(surface===updateReactionPicker)surface.close();else closePopover();
}
function syncReactionMenu(){
  const surface=updateReactionPicker.open?updateReactionPicker:$('#popover'),menu=$('.reaction-menu',surface);
  if(!menu)return;
  const task=data.tasks.find(item=>item.id===menu.dataset.id),isUpdate=surface===updateReactionPicker;
  const update=isUpdate && data.updates.find(row=>row.id===menu.dataset.updateId);
  const anchor=isUpdate?updateReactionTrigger(menu):popAnchor;
  if(!task || (isUpdate?(!update || !anchor):!customColumnsFor(task.list_id).some(c=>c.type==='reactions'))){closeReactionMenu(surface);return;}
  const picker=menu.querySelector('daybook-emoji-picker');
  const reactions=(update||task).reactions||[],mine=reactions.find(r=>r.username===auth.username);
  if(Boolean(picker)!==reactionsOpen(task,update) || (!picker && !reactions.length)){closeReactionMenu(surface);return;}
  if(picker && picker.dataset.selected!==(mine?.emoji||'')){
    picker.dataset.selected=mine?.emoji||'';
    picker.selectReaction?.(mine?.emoji);
  }
  const roster=reactions.map(r=>`<div class="reaction-author">${reactionBadge(r)}<span>${esc(displayName(r.username))}</span><span class="reaction-name">${esc(reactionLabel(r.emoji))}</span></div>`).join('');
  const details=menu.querySelector('.reaction-details');
  const html=(picker && mine?menuItem('remove-reaction','Remove my reaction','close'):'')+(roster?`<div class="menu-label">Reactions</div>${roster}`:'');
  if(details.innerHTML!==html)details.innerHTML=html;
  if(anchor?.isConnected)positionPopover(anchor,surface);
}
updateReactionPicker.addEventListener('close',()=>{
  if(updateReactionPicker.open)return;
  const menu=$('.reaction-menu',updateReactionPicker);
  if(menu)updateReactionTrigger(menu)?.focus({preventScroll:true});
  updateReactionPicker.replaceChildren();
});
updateReactionPicker.addEventListener('keydown',event=>{
  if(event.key==='Escape' && !event.isComposing){
    event.preventDefault();event.stopPropagation();updateReactionPicker.close();
  }
});
for(const dialog of [editor,small])dialog.addEventListener('close',()=>{
  if(updateReactionPicker.open)syncReactionMenu();
});
function taskRow(t,cols) {
  const disabled=(!editableBoard(t.list_id)||t.deleted_at||t.archived_at)?'disabled':'';
  const canReorder=sort==='manual'&&layout==='table'&&groupBy==='group'&&!!listById(view)&&!isArchive()&&!search.trim()&&!statusFilter&&!priorityFilter&&!personFilter;
  const cells={
    ...itemFieldCells(t,null,disabled),
    priority:`<button class="label-cell priority-${t.priority}" data-action="priority-cell" aria-label="Priority for ${esc(t.title)}: ${priorityNames[t.priority]}" ${disabled}>${t.priority==='none'?'—':priorityNames[t.priority]}</button>`,
    board:`<button class="board-cell" data-action="move-cell" ${disabled}>${esc(listById(t.list_id)?.name)}</button>`,
    quantity:`<input class="cell-input quantity-input" data-field="quantity" value="${esc(t.quantity)}" maxlength="100" aria-label="Quantity for ${esc(t.title)}" ${disabled}>`,
    repeat:`<button class="board-cell" data-action="edit">${t.repeat==='none'?'—':esc(repeatNames[t.repeat])}</button>`
  };
  return `<tr class="item-row ${selectedIds.has(t.id)?'selected':''}" data-id="${t.id}"><td class="selection-cell">${canReorder?`<button class="icon-button item-drag-handle" type="button" data-drag-item="${t.id}" aria-label="Drag ${esc(t.title)} to reorder" title="Drag to reorder; arrow keys move one row">${icon('grip')}</button>`:''}<input type="checkbox" data-select-item="${t.id}" aria-label="Select ${esc(t.title)}" ${selectedIds.has(t.id)?'checked':''}></td><td class="item-cell"><div class="item-title-wrap">${t.checklist.length?`<button class="icon-button subitem-toggle ${expandedItems.has(t.id)?'expanded':''}" data-action="expand-item" aria-label="${expandedItems.has(t.id)?'Collapse':'Expand'} subitems for ${esc(t.title)}" aria-expanded="${expandedItems.has(t.id)}">${icon('chevron')}</button>`:'<span class="item-indent"></span>'}<input class="cell-input item-title" data-field="title" value="${esc(t.title)}" maxlength="500" aria-label="Item name: ${esc(t.title)}" ${disabled}>${t.checklist.length?`<span class="subitem-count">${t.checklist.length}</span>`:''}<button class="icon-button subitem-quick-add" data-action="quick-add-subitem" aria-label="Add subitem to ${esc(t.title)}" ${disabled}>${icon('plus')}</button><button class="icon-button item-updates ${t.notes||updatesFor(updateKeyFor(t),t.list_id).length?'has-notes':''}" data-action="show-updates" aria-label="Open updates for ${esc(t.title)} (${updatesFor(updateKeyFor(t),t.list_id).length})">${icon('message')}${updatesFor(updateKeyFor(t),t.list_id).length?`<span class="update-count">${updatesFor(updateKeyFor(t),t.list_id).length}</span>`:''}</button></div></td>${cols.map(k=>`<td class="column-${k}">${cells[k]??customColumnCell(t,k,disabled)}</td>`).join('')}<td><button class="icon-button row-more" data-action="${t.deleted_at?'restore':t.archived_at?'restore-archive':'item-menu'}" aria-label="${t.deleted_at||t.archived_at?'Restore':'Options for'} ${esc(t.title)}">${icon(t.deleted_at||t.archived_at?'repeat':'more')}</button></td></tr>${subitemPanel(t,cols)}`;
}
async function saveSubitem(task,checklist,focusNext=false){
  try {const result=await api(`tasks/${task.id}`,'PATCH',{checklist,version:task.version});data.tasks=data.tasks.map(t=>t.id===task.id&&result.version>=t.version?result:t);renderTasks();if(focusNext)document.querySelector(`.subitem-add[data-id="${task.id}"] input`)?.focus();return result;}
  catch(e){if(e.status===409)await refresh();handleError(e);throw e;}
}
async function createSubitem(taskId,title,focusNext=false){
  const result=await api(`tasks/${taskId}/subitems`,'POST',{title});
  data.tasks=data.tasks.map(t=>t.id===taskId&&result.version>=t.version?result:t);
  renderTasks();
  if(focusNext)document.querySelector(`.subitem-add[data-id="${taskId}"] input`)?.focus();
  return result;
}
function orderedBoardGroups(listId){return data.groups.filter(g=>g.list_id===listId).sort((a,b)=>a.position-b.position||a.name.localeCompare(b.name));}
async function moveGroupTo(sourceId,targetId,after){
  const source=data.groups.find(g=>g.id===sourceId),target=data.groups.find(g=>g.id===targetId);
  if(!source||!target||source.id===target.id||source.list_id!==target.list_id)return;
  const original=orderedBoardGroups(source.list_id).map(g=>g.id),next=original.filter(id=>id!==sourceId);
  next.splice(next.indexOf(targetId)+(after?1:0),0,sourceId);
  const position=next.indexOf(sourceId);
  if(position===original.indexOf(sourceId))return;
  try{await api(`groups/${sourceId}`,'PATCH',{version:source.version,position});await refresh();notify('Group order updated.');}
  catch(e){if(e.status===409)await refresh();handleError(e);}
}
async function moveItemTo(sourceId,targetId,after,category){
  const source=data.tasks.find(t=>t.id===sourceId),target=data.tasks.find(t=>t.id===targetId);
  if(!source||targetId&&!target||target&&(source.id===target.id||source.list_id!==target.list_id)||!target&&typeof category!=='string')return;
  try{await api(`tasks/${sourceId}/reorder`,'POST',{version:source.version,...(target?{target_id:targetId}:{category}),after});await refresh();notify(source.category===(target?.category??category)?'Item order saved.':'Item moved to another group.');}
  catch(e){if(e.status===409)await refresh();handleError(e);}
}
function groupAddKey(group){return JSON.stringify([group.defaults.list_id,group.key]);}
function bindGroupAdd(form){
  const input=form.elements.title,group=renderedGroups[form.dataset.group],boardView=view;
  let saving=false;
  async function save(advance){
    const title=input.value.trim();
    if(saving || !title || !editableBoard(group.defaults.list_id) || listById(group.defaults.list_id)?.deleted_at)return;
    const account=auth,cursor=data.live_cursor,params={...group.defaults,title,...(boardView==='today'?{due_date:data.today}:{})};
    saving=true;input.readOnly=true;
    try{
      const added=await api('tasks','POST',params);
      if(account!==auth)return;
      input.value='';
      if(!listById(added.list_id))return;
      // A newer feed packet may already have moved or removed this item.
      if(data.live_cursor===cursor && !data.tasks.some(item=>item.id===added.id))data.tasks.unshift(added);
      const resume=advance && view===boardView && (form.contains(document.activeElement)||document.activeElement===document.body);
      if(resume){
        renderTasks();revealAddedItem(added);
        document.querySelector('.group-add[data-add-key="'+CSS.escape(form.dataset.addKey)+'"] input')?.focus();
      }else paintLiveBoard(false);
      notify('Item added.');
    }catch(e){
      if(account===auth){
        const retry=view===boardView && document.querySelector('.group-add[data-add-key="'+CSS.escape(form.dataset.addKey)+'"] input');
        if(retry && !retry.value)retry.value=title;
        handleError(e);
      }
    }
    finally{saving=false;input.readOnly=false;finishLivePaint();}
  }
  form.onsubmit=e=>{e.preventDefault();save(true);};
  input.onblur=e=>{if(document.hasFocus() && e.relatedTarget?.form!==form)save(false);};
  input.onkeydown=e=>{if(e.key==='Escape' && !e.isComposing && !saving){input.value='';input.blur();}};
}
function bindBoardInputs(){
  document.querySelectorAll('.item-drag-handle').forEach(handle=>{
    const clearTargets=()=>{document.querySelectorAll('.item-row').forEach(row=>row.classList.remove('item-drop-before','item-drop-after'));document.querySelectorAll('.board-group').forEach(section=>section.classList.remove('item-drop-group-start','item-drop-group-end'));};
    const updateTarget=(drag,x,y)=>{
      clearTargets();drag.targetId='';drag.targetCategory=undefined;
      const hit=document.elementFromPoint(x,y),section=hit?.closest('.board-group'),group=section&&renderedGroups[Number(section.dataset.group)];
      if(!group||group.defaults.list_id!==view)return;
      const row=hit.closest('.item-row');
      if(row?.dataset.id===drag.sourceId)return;
      drag.targetCategory=group.defaults.category??group.key;
      if(row){drag.targetId=row.dataset.id;const rect=row.getBoundingClientRect();drag.after=y>rect.top+rect.height/2;row.classList.add(drag.after?'item-drop-after':'item-drop-before');}
      else{drag.after=!hit.closest('.group-heading,thead');section.classList.add(drag.after?'item-drop-group-end':'item-drop-group-start');}
    };
    handle.onpointerdown=e=>{if(e.button!==0)return;itemPointerDrag={sourceId:handle.dataset.dragItem,startX:e.clientX,startY:e.clientY,x:e.clientX,y:e.clientY,targetId:'',targetCategory:undefined,after:false,active:false,frame:0};handle.setPointerCapture(e.pointerId);e.preventDefault();};
    handle.onpointermove=e=>{
      const drag=itemPointerDrag;if(!drag||drag.sourceId!==handle.dataset.dragItem)return;
      drag.x=e.clientX;drag.y=e.clientY;
      if(!drag.active&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5)return;
      if(!drag.active){drag.active=true;handle.closest('.item-row').classList.add('item-dragging');const scroll=()=>{if(itemPointerDrag!==drag)return;const pane=$('.board-scroll'),bounds=pane.getBoundingClientRect();if(drag.y>bounds.top&&drag.y<bounds.bottom){const speed=drag.y<bounds.top+55?-14:drag.y>bounds.bottom-55?14:0;if(speed){pane.scrollTop+=speed;updateTarget(drag,drag.x,drag.y);}}drag.frame=requestAnimationFrame(scroll);};drag.frame=requestAnimationFrame(scroll);}
      updateTarget(drag,e.clientX,e.clientY);
    };
    const finish=commit=>{const drag=itemPointerDrag;itemPointerDrag=null;if(drag?.frame)cancelAnimationFrame(drag.frame);document.querySelectorAll('.item-row').forEach(row=>row.classList.remove('item-dragging'));clearTargets();if(commit&&drag?.active&&(drag.targetId||drag.targetCategory!==undefined))moveItemTo(drag.sourceId,drag.targetId,drag.after,drag.targetCategory);};
    handle.onpointerup=()=>finish(true);handle.onpointercancel=()=>finish(false);
    handle.onkeydown=e=>{if(!['ArrowUp','ArrowDown'].includes(e.key))return;e.preventDefault();const row=handle.closest('.item-row'),rows=[...row.closest('.board-group').querySelectorAll('.item-row')],index=rows.indexOf(row),target=rows[index+(e.key==='ArrowUp'?-1:1)];if(target)moveItemTo(row.dataset.id,target.dataset.id,e.key==='ArrowDown');};
  });
  document.querySelectorAll('.group-drag-handle').forEach(handle=>{
    handle.onpointerdown=e=>{if(e.button!==0)return;groupPointerDrag={sourceId:handle.dataset.dragGroup,startX:e.clientX,startY:e.clientY,targetId:'',after:false,active:false};handle.setPointerCapture(e.pointerId);e.preventDefault();};
    handle.onpointermove=e=>{
      const drag=groupPointerDrag;if(!drag||drag.sourceId!==handle.dataset.dragGroup)return;
      if(!drag.active&&Math.hypot(e.clientX-drag.startX,e.clientY-drag.startY)<5)return;
      drag.active=true;handle.closest('.board-group').classList.add('group-dragging');
      document.querySelectorAll('.board-group').forEach(section=>section.classList.remove('group-drop-before','group-drop-after'));
      const section=document.elementFromPoint(e.clientX,e.clientY)?.closest('.board-group[data-group-id]:not([data-group-id=""])');
      drag.targetId=section?.dataset.groupId!==drag.sourceId?section?.dataset.groupId||'':'';
      if(drag.targetId){const heading=$('.group-heading',section).getBoundingClientRect();drag.after=e.clientY>heading.top+heading.height/2;section.classList.add(drag.after?'group-drop-after':'group-drop-before');}
    };
    const finish=commit=>{const drag=groupPointerDrag;groupPointerDrag=null;document.querySelectorAll('.board-group').forEach(section=>section.classList.remove('group-dragging','group-drop-before','group-drop-after'));if(commit&&drag?.active&&drag.targetId)moveGroupTo(drag.sourceId,drag.targetId,drag.after);};
    handle.onpointerup=()=>finish(true);handle.onpointercancel=()=>finish(false);
  });
  document.querySelectorAll('.group-add').forEach(bindGroupAdd);
  const taskMap=new Map(data.tasks.map(task=>[task.id,task]));
  document.querySelectorAll('[data-field],[data-custom-column],[data-subfield]').forEach(input=>bindLiveCell(input,taskMap.get(input.closest('[data-id]').dataset.id)));
  document.querySelectorAll('[data-select-item]').forEach(input=>input.onchange=()=>{input.checked?selectedIds.add(input.dataset.selectItem):selectedIds.delete(input.dataset.selectItem);renderTasks();});
  document.querySelectorAll('[data-select-group]').forEach(input=>input.onchange=()=>{renderedGroups[input.dataset.selectGroup].tasks.filter(t=>editableBoard(t.list_id)).forEach(t=>input.checked?selectedIds.add(t.id):selectedIds.delete(t.id));renderTasks();});
  document.querySelectorAll('.subitem-add').forEach(form=>{
    const input=$('input[name=title]',form);let saving=false;
    const commit=async focusNext=>{
      const title=input.value.trim();if(saving||!title)return;
      saving=true;input.disabled=true;
      try{await createSubitem(form.dataset.id,title,focusNext);}
      catch(error){saving=false;input.disabled=false;handleError(error);}
    };
    form.onsubmit=e=>{e.preventDefault();commit(true);};
    input.onblur=e=>{if(e.relatedTarget?.closest('.subitem-add')===form)return;commit(e.relatedTarget?.dataset.action==='quick-add-subitem');};
  });
  document.querySelectorAll('[data-subitem]').forEach(input=>input.onchange=()=>{const task=data.tasks.find(t=>t.id===input.closest('[data-id]').dataset.id),child=task.checklist[Number(input.dataset.subitem)],key=subitemSelectionKey(task,child);input.checked?selectedSubitems.add(key):selectedSubitems.delete(key);renderTasks();});
  document.querySelectorAll('[data-select-all-subitems]').forEach(input=>{const task=data.tasks.find(t=>t.id===input.dataset.selectAllSubitems),children=task.checklist.filter(c=>!c.archived_at),count=children.filter(c=>selectedSubitems.has(subitemSelectionKey(task,c))).length;input.indeterminate=count>0&&count<children.length;input.onchange=()=>{children.forEach(c=>input.checked?selectedSubitems.add(subitemSelectionKey(task,c)):selectedSubitems.delete(subitemSelectionKey(task,c)));renderTasks();};});
  document.querySelectorAll('.kanban-card').forEach(card=>{card.ondragstart=e=>{e.dataTransfer.setData('text/plain',card.dataset.id);e.dataTransfer.effectAllowed='move';};});
  document.querySelectorAll('.kanban-column').forEach(col=>{col.ondragover=e=>{if(view!=='trash'){e.preventDefault();col.classList.add('drag-over');}};col.ondragleave=()=>col.classList.remove('drag-over');col.ondrop=async e=>{e.preventDefault();col.classList.remove('drag-over');const task=data.tasks.find(t=>t.id===e.dataTransfer.getData('text/plain'));if(task&&!task.deleted_at&&task.status!==col.dataset.status)try{await changeTask(task,{status:col.dataset.status});}catch(err){handleError(err);}};});
}
function renderKanban(tasks){
  const labels=listById(view)?statusLabelsFor(view):Object.fromEntries([...new Set(tasks.map(t=>t.status))].map(id=>[id,statusLabelFor(tasks.find(t=>t.status===id)?.list_id,id)]));
  $('#task-content').innerHTML=Object.entries(labels).map(([id,name])=>{const items=tasks.filter(t=>t.status===id);return `<section class="kanban-column" data-status="${id}" style="--status-color:${statusColorFor(listById(view)?.id||items[0]?.list_id,id)}"><h2><i></i>${esc(name)}<span>${items.length}</span></h2><div class="kanban-items">${items.slice(0,kanbanLimits.get(view+"|"+id)||100).map(t=>`<article class="kanban-card" data-id="${t.id}" draggable="${editableBoard(t.list_id)&&!t.deleted_at}"><div class="kanban-card-head"><span>${esc(listById(t.list_id)?.name)}</span><button class="icon-button" data-action="${t.deleted_at?'restore':t.archived_at?'restore-archive':'item-menu'}" aria-label="${t.deleted_at||t.archived_at?'Restore':'Options for'} ${esc(t.title)}">${icon(t.deleted_at||t.archived_at?'repeat':'more')}</button></div><button class="kanban-title" data-action="edit">${esc(t.title)}</button>${t.checklist.length?`<div class="kanban-progress">${icon('group')}${t.checklist.filter(c=>c.done).length} / ${t.checklist.length} subitems</div>`:''}<div class="kanban-card-footer"><button class="priority-pill priority-${t.priority}" data-action="priority-cell" ${(t.deleted_at||t.archived_at)?'disabled':''}>${priorityNames[t.priority]}</button><span>${t.due_date?icon('calendar')+esc(formatDate(t.due_date)):''}</span><button class="person-cell" data-action="person-cell" aria-label="Assign ${esc(t.title)}" aria-description="${esc(displayName(t.assignee)||'Unassigned')}" ${(t.deleted_at||t.archived_at)?'disabled':''}>${personAvatar(t.assignee)}</button></div></article>`).join('')||'<div class="kanban-empty">No items</div>'}</div>${items.length>(kanbanLimits.get(view+"|"+id)||100)?`<button class="show-more-items" data-action="show-more-kanban" data-status="${id}">Show more (${items.length-(kanbanLimits.get(view+"|"+id)||100)} remaining)</button>`:""}${!isArchive()?`<button class="kanban-add" data-action="kanban-add" data-status="${id}">${icon('plus')}Add item</button>`:''}</section>`;}).join('');
}
function renderCalendar(tasks){
  if(!calendarMonth)calendarMonth=data.today.slice(0,7);
  const first=new Date(calendarMonth+'-01T12:00:00'),start=new Date(first);start.setDate(1-first.getDay());
  const monthLabel=new Intl.DateTimeFormat('en-US',{month:'long',year:'numeric'}).format(first);
  $('#task-content').innerHTML=`<div class="calendar-heading"><h2>${monthLabel}</h2><div><button class="secondary" data-action="calendar-today">Today</button><button class="icon-button previous" data-action="calendar-prev" aria-label="Previous month">${icon('chevron')}</button><button class="icon-button" data-action="calendar-next" aria-label="Next month">${icon('chevron')}</button></div></div><div class="calendar-grid">${['Sun','Mon','Tue','Wed','Thu','Fri','Sat'].map(d=>`<div class="calendar-weekday">${d}</div>`).join('')}${Array.from({length:42},(_,i)=>{const date=new Date(start);date.setDate(start.getDate()+i);const day=`${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')}`,items=tasks.filter(t=>t.due_date===day);return `<div class="calendar-day ${day.slice(0,7)!==calendarMonth?'outside':''} ${day===data.today?'today':''}"><button class="calendar-day-number" data-action="calendar-add" data-date="${day}" aria-label="Add item on ${day}">${date.getDate()}</button>${items.map(t=>`<button class="calendar-item" data-id="${t.id}" data-action="edit" style="--status-color:${statusColorFor(t.list_id,t.status)}" title="${esc(t.title)}">${esc(t.title)}</button>`).join('')}</div>`;}).join('')}</div><div class="unscheduled"><strong>${tasks.filter(t=>!t.due_date).length} items without a date</strong><span>Set a date in the Main Table to include them in your calendar.</span></div>`;
}
function renderSelection(){
  $('#selection-bar').innerHTML=selectedSubitems.size?`<div class="selection-toolbar"><span class="selected-count">${selectedSubitems.size}</span><strong>${selectedSubitems.size===1?'subitem':'subitems'} selected</strong><button data-action="bulk-subitem-duplicate">${icon('board')}Duplicate</button><button data-action="bulk-subitem-export">${icon('download')}Export</button><button data-action="bulk-subitem-archive">${icon('board')}Archive</button><button class="danger" data-action="bulk-subitem-delete">${icon('trash')}Delete ${selectedSubitems.size===1?'subitem':'subitems'}</button><button data-action="bulk-subitem-convert">${icon('repeat')}Convert</button><button data-action="bulk-subitem-move">${icon('arrow')}Move to</button><button data-action="clear-subitem-selection" aria-label="Clear selection">${icon('close')}</button></div>`:selectedIds.size?`<div class="selection-toolbar"><span class="selected-count">${selectedIds.size}</span><strong>${selectedIds.size===1?'item':'items'} selected</strong>${view==='trash'?`<button data-action="bulk-restore">${icon('repeat')}Restore ${selectedIds.size===1?'item':'items'}</button>`:`<button data-action="bulk-status">${icon('done')}Status</button><button data-action="bulk-move">${icon('board')}Move to</button><button class="danger" data-action="bulk-delete">${icon('trash')}Delete ${selectedIds.size===1?'item':'items'}</button>`}<button data-action="clear-selection" aria-label="Clear selection">${icon('close')}</button></div>`:'';
}
function selectedSubitemRows(){return data.tasks.flatMap(task=>task.checklist.filter(child=>selectedSubitems.has(subitemSelectionKey(task,child))).map(child=>({task,child})));}
async function bulkSubitemAction(action){
  const rows=selectedSubitemRows();if(!rows.length)return;
  if(action==='export'){
    const csv=['Board,Parent,Subitem,Status,Person,Date',...rows.map(({task,child})=>[listById(task.list_id)?.name,task.title,child.title,subitemStatusSettings(task.list_id)[subitemStatusId(task.list_id,child)]?.label||'',child.assignee||'',child.due_date||''].map(v=>'"'+String(v||'').replaceAll('"','""')+'"').join(','))].join('\r\n');
    const url=URL.createObjectURL(new Blob([csv],{type:'text/csv;charset=utf-8'})),link=document.createElement('a');link.href=url;link.download='subitems.csv';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);return;
  }
  if(action==='move'){
    if(new Set(rows.map(r=>r.task.list_id)).size>1){notify('Select subitems from one board to move them.');return;}
    const first=rows[0].task,choices=data.tasks.filter(t=>t.list_id===first.list_id&&!t.deleted_at&&!t.archived_at&&!rows.some(r=>r.task.id===t.id));
    small.innerHTML=`<div class="dialog-head"><h2 id="small-heading">Move ${rows.length} subitems</h2><button class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><label class="field">Choose a parent item<input id="parent-search" type="search" placeholder="Search items" autocomplete="off"></label><div id="parent-results" class="parent-results"></div><div class="form-error" role="alert"></div></div>`;
    const paint=()=>{const q=$('#parent-search',small).value.toLowerCase();$('#parent-results',small).innerHTML=choices.filter(t=>t.title.toLowerCase().includes(q)).slice(0,50).map(t=>`<button data-action="choose-bulk-subitem-parent" data-parent-id="${t.id}">${esc(t.title)}</button>`).join('')||'<p class="hint">No matching items on this board.</p>';};small.showModal();$('#parent-search',small).oninput=paint;paint();$('#parent-search',small).focus();return;
  }
  let count=0;const undo=[];
  try{
    if(action==='convert')for(const {task,child} of rows){await api(`tasks/${task.id}/subitems/${child.id}/convert-to-item`,'POST',{});count++;}
    else for(const taskId of [...new Set(rows.map(r=>r.task.id))]){
      const task=data.tasks.find(t=>t.id===taskId),ids=new Set(rows.filter(r=>r.task.id===taskId).map(r=>r.child.id));
      let checklist;
      if(action==='duplicate')checklist=task.checklist.flatMap(c=>ids.has(c.id)?[c,{...c,id:crypto.randomUUID(),title:c.title+' (copy)',source_id:''}]:[c]);
      else if(action==='archive')checklist=task.checklist.map(c=>ids.has(c.id)?{...c,archived_at:new Date().toISOString()}:c);
      else checklist=task.checklist.filter(c=>!ids.has(c.id));
      undo.push({taskId,checklist:task.checklist});await api(`tasks/${taskId}`,'PATCH',{checklist,version:task.version});count+=ids.size;
    }
    selectedSubitems.clear();await refresh();
    if (action==='delete') {
      const keys=new Set(rows.map(({task,child})=>subitemSelectionKey(task,child)));
      const entries=data.board_trash.filter(entry=>keys.has(subitemSelectionKey({id:entry.parent_id},{id:entry.object_id})));
      notify(`${count} ${count===1?'subitem':'subitems'} moved to Trash.`,entries.length?()=>restoreEntries(entries.map(e=>e.id)):undefined);
      return;
    }
    notify(`${count} subitems ${action==='duplicate'?'duplicated':action==='archive'?'archived':'converted'}.`,action==='archive'?async()=>{for(const entry of undo){const task=data.tasks.find(t=>t.id===entry.taskId);await api(`tasks/${task.id}`,'PATCH',{checklist:entry.checklist,version:task.version});}await refresh();}:undefined);
  }catch(e){await refresh();handleError(e);}
}
function closePopover(){const p=$('#popover');if(p){p.hidden=true;p.innerHTML='';}popAnchor=null;}
function positionPopover(anchor,p){const r=anchor.getBoundingClientRect();p.style.left=Math.max(8,Math.min(r.left,innerWidth-p.offsetWidth-12))+'px';p.style.top=Math.max(8,Math.min(r.bottom+6,innerHeight-p.offsetHeight-12))+'px';}
function showPopover(anchor,html){const p=$('#popover');popAnchor=anchor;p.setAttribute('aria-label',anchor.dataset?.action==='group-options'?'Group options':'Board options');p.innerHTML=html;p.hidden=false;positionPopover(anchor,p);const mobilePicker=anchor.dataset?.action==='item-reactions' && matchMedia('(pointer: coarse)').matches;(mobilePicker?$('.reaction-menu',p):$('button,input,select,a',p))?.focus({preventScroll:true});}
function menuItem(action,label,ic='list',extra=''){return `<button class="menu-item${ic==='trash'?' danger':''}" data-action="${action}" ${extra}>${icon(ic)}${label}</button>`;}
function itemContextMenu(){return menuItem('copy-item-name','Copy name','notes')+menuItem('paste-item-name','Paste','notes')+menuItem('edit-pop','Open item','notes')+menuItem('open-item-tab','Open in new tab','arrow')+menuItem('copy-item-link','Copy item link','link')+'<hr>'+menuItem('move-pop','Move to','arrow')+menuItem('duplicate-pop','Duplicate','board')+menuItem('create-below','Create new item below','plus')+menuItem('add-subitem-pop','Add subitem','plus')+menuItem('convert-pop','Convert to subitem','group')+'<hr>'+menuItem('archive-pop','Archive','board')+menuItem('delete-pop','Delete item','trash');}
function subitemContextMenu(){return menuItem('copy-subitem-name','Copy name','notes')+menuItem('rename-subitem','Rename','notes')+menuItem('duplicate-subitem','Duplicate subitem','board')+menuItem('move-subitem-pop','Move to parent','arrow')+menuItem('convert-subitem-item','Convert to item','group')+'<hr>'+menuItem('delete-subitem','Delete subitem','trash');}
function openParentPicker(kind){
  closePopover();const source=popTask,choices=data.tasks.filter(t=>t.list_id===source.list_id&&t.id!==source.id&&!t.deleted_at&&!t.archived_at);
  small.innerHTML=`<div class="dialog-head"><h2 id="small-heading">${kind==='convert'?'Convert to subitem':'Move subitem to parent'}</h2><button class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><label class="field">Choose a parent item<input id="parent-search" type="search" placeholder="Search items" autocomplete="off"></label><div id="parent-results" class="parent-results"></div><div class="form-error" role="alert"></div></div>`;
  const paint=()=>{const q=$('#parent-search',small).value.toLowerCase();$('#parent-results',small).innerHTML=choices.filter(t=>t.title.toLowerCase().includes(q)).slice(0,50).map(t=>`<button data-action="choose-parent" data-parent-id="${t.id}" data-kind="${kind}">${esc(t.title)}${t.checklist.length?`<small>${t.checklist.length} subitems</small>`:''}</button>`).join('')||'<p class="hint">No matching items.</p>';};
  small.showModal();$('#parent-search',small).oninput=paint;paint();$('#parent-search',small).focus();
}
function assigneeMenu(task,child=null){
  const names=listById(task.list_id)?.assignees||[];
  const labels=names.map(name=>displayName(name));
  const choices=[['','Unassigned'],...names.map((name,index)=>{
    const label=labels[index];
    return [name,label!==name && labels.indexOf(label)!==labels.lastIndexOf(label)?label+' ('+name+')':label];
  })];
  return '<div class="menu-label">Assign a person</div>'+choiceMenu(choices,(child||task).assignee,'set-person');
}
function syncAssigneePickers(previous,profilesChanged=false){
  const before=new Map(previous.map(board=>[board.id,board.assignees]));
  const lists=$('#assignee-lists');
  for(const board of data.lists){
    const old=before.get(board.id);before.delete(board.id);
    if(!profilesChanged && sameValue(old,board.assignees))continue;
    const id='assignees-'+board.id;
    let suggestions=document.getElementById(id);
    if(!board.assignees){suggestions?.remove();continue;}
    if(!suggestions){suggestions=document.createElement('datalist');suggestions.id=id;lists.append(suggestions);}
    suggestions.innerHTML=board.assignees.map(name=>'<option value="'+esc(name)+'" label="'+esc(displayName(name))+'"></option>').join('');
    if(popAnchor?.dataset?.action==='person-cell' && popTask?.list_id===board.id){
      const focused=document.activeElement?.dataset.value;
      const task=data.tasks.find(t=>t.id===popTask.id);
      const child=task?.checklist.find(c=>c.id===popAnchor.dataset.childId);
      if(!task || (popAnchor.dataset.childId && !child)){closePopover();continue;}
      showPopover(popAnchor,assigneeMenu(task,child));
      Array.from($('#popover').querySelectorAll('[data-value]')).find(b=>b.dataset.value===focused)?.focus();
    }
  }
  for(const id of before.keys())document.getElementById('assignees-'+id)?.remove();
}
function choiceMenu(values,current,action,colored=false,listId){return (Array.isArray(values)?values:Object.entries(values)).map(([id,label])=>`<button class="${colored?'color-choice '+(action==='set-priority'?'priority-':'status-')+id:'menu-item'}" ${colored&&action==='set-status'?`style="background:${statusColorFor(listId,id)};color:#fff"`:''} data-action="${action}" data-value="${esc(id)}">${action==='set-person'?personAvatar(id,'compact'):''}${esc(label)}${id===current?icon('check'):''}</button>`).join('');}
function moveDestinationMenu(listId,bulk=false){
  const groups=(data.groups||[]).filter(group=>group.list_id===listId),boards=data.lists.filter(board=>!board.deleted_at&&editableBoard(board.id));
  return `<div class="menu-label">Move to group</div>${groups.map(group=>`<button class="menu-item" data-action="${bulk?'bulk-set-group':'set-item-group'}" data-value="${esc(group.name)}">${icon('group')}${esc(group.name)}</button>`).join('')||'<p class="hint">No groups on this board.</p>'}<hr><div class="menu-label">Move to board</div>${boards.map(board=>`<button class="menu-item" data-action="${bulk?'bulk-set-board':'set-board'}" data-value="${board.id}">${icon('board')}${esc(board.name)}</button>`).join('')}`;
}
function inlineRename(button,current,max,save){
  const input=document.createElement('input');input.className='inline-rename';input.value=current;input.maxLength=max;input.setAttribute('aria-label',`Rename ${current}`);button.replaceWith(input);input.focus();input.select();
  let finished=false;const finish=async commit=>{if(finished)return;finished=true;const value=input.value.trim();if(!commit||!value||value===current){render();return;}input.disabled=true;try{await save(value);await refresh();notify('Name updated.');}catch(e){handleError(e);await refresh();}};
  input.onkeydown=e=>{if(e.key==='Enter'){e.preventDefault();finish(true);}else if(e.key==='Escape'){e.preventDefault();finish(false);}};
  input.onblur=()=>finish(true);
}
let statusEditListId='',statusDraft={};
function renderStatusRows(){
  $('#status-label-rows',small).innerHTML=Object.entries(statusDraft).map(([id,value])=>`<div class="status-editor-row" data-status-id="${esc(id)}"><input class="status-color-input" type="color" value="${esc(value.color)}" aria-label="Color for ${esc(value.label)}"><input class="status-label-input" value="${esc(value.label)}" maxlength="40" required aria-label="Label for ${esc(id)}">${id.startsWith('custom_')?`<button type="button" class="icon-button" data-action="remove-status-label" data-status-id="${esc(id)}" aria-label="Remove ${esc(value.label)}">${icon('close')}</button>`:''}</div>`).join('');
}
function openStatusEditor(listId,subitems=false){
  const list=listById(listId);if(!list)return;statusEditListId=listId;statusDraft=structuredClone(subitems?subitemStatusSettings(listId):boardStatusSettings(listId));closePopover();
  small.innerHTML=`<form id="status-editor-form"><div class="dialog-head"><h2 id="small-heading">Edit ${subitems?'subitem ':''}status labels · ${esc(list.name)}</h2><button type="button" class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><p class="hint">Change a label or choose its color for this board.</p><div id="status-label-rows"></div><button type="button" class="quiet-link" data-action="add-status-label">${icon('plus')}Add label</button><div class="form-error" role="alert"></div></div><div class="dialog-footer"><button type="button" class="secondary" data-action="close-small">Cancel</button><button type="submit" class="primary">Save labels</button></div></form>`;
  renderStatusRows();small.showModal();
  $('#status-editor-form').onsubmit=async e=>{e.preventDefault();const button=$('[type=submit]',small);button.disabled=true;try{for(const row of document.querySelectorAll('.status-editor-row'))statusDraft[row.dataset.statusId]={...statusDraft[row.dataset.statusId],label:$('.status-label-input',row).value,color:$('.status-color-input',row).value};await api(`lists/${listId}`,'PATCH',{version:list.version,[subitems?'subitem_status_settings':'status_settings']:statusDraft});small.close();await refresh();notify('Status labels updated.');}catch(err){$('.form-error',small).textContent=err.message;button.disabled=false;}};
}
function openGroupDialog(){
  small.innerHTML=`<form id="group-form"><div class="dialog-head"><h2 id="small-heading">Add a group</h2><button type="button" class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><label class="field">Board<select name="list_id">${listOptions(listById(view)?.id||firstEditableBoard()?.id)}</select></label><label class="field">Group name<input name="name" required maxlength="100" placeholder="e.g. This week"></label><label class="field">Group color<input name="color" type="color" value="${groupColors[(data.groups||[]).length%groupColors.length]}"></label><div class="form-error" role="alert"></div></div><div class="dialog-footer"><button class="secondary" type="button" data-action="close-small">Cancel</button><button class="primary" type="submit">Add group</button></div></form>`;small.showModal();$('[name=name]',small).focus();
  $('#group-form').onsubmit=async e=>{e.preventDefault();const form=e.currentTarget,b=$('[type=submit]',form);b.disabled=true;try{const input=Object.fromEntries(new FormData(form));await api('groups','POST',input);groupBy='group';layout='table';await refresh(false);navigate(input.list_id);small.close();notify('Group added.');}catch(err){$('.form-error',form).textContent=err.message;b.disabled=false;}};
}
async function restoreEntries(ids) {
  let restored=0;
  try {
    for (const id of ids) {
      await api(`trash/${id}/restore`,'POST',{});
      restored++;
    }
  } finally { await refresh(); }
  if (restored) notify(restored===1?'Restored from Trash.':`${restored} entries restored from Trash.`);
}
function openDeleteGroup(group) {
  closePopover();
  const count=data.tasks.filter(t=>t.list_id===group.list_id && (t.category||'Items')===group.name && !t.deleted_at).length;
  const contents=count?` and ${count===1?'its item':`its ${count} items`}, including subitems,`:'';
  small.innerHTML=`<form><div class="dialog-head"><h2 id="small-heading">Delete group?</h2><button type="button" class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div>
    <div class="dialog-body"><p>Move <strong>${esc(group.name)}</strong>${contents} to Trash? You can restore the group for 30 days.</p><div class="form-error" role="alert"></div></div>
    <div class="dialog-footer"><button type="button" class="secondary" data-action="close-small" autofocus>Cancel</button><button type="submit" class="primary delete-confirm">Delete group</button></div></form>`;
  small.showModal();
  $('form',small).onsubmit=async event=>{
    event.preventDefault();
    const button=$('button[type=submit]',small);button.disabled=true;
    try {
      const trashed=await api('groups/'+group.id,'PATCH',{version:group.version,deleted:true,item_count:count});
      collapsedGroups.delete(group.list_id+'|'+group.name);
      groupLimits.delete(group.list_id+'|'+group.name);
      small.close();await refresh();
      notify('Group moved to Trash.',()=>restoreGroup(trashed));
    } catch (error) { $('.form-error',small).textContent=error.message;button.disabled=false; }
  };
}
async function restoreGroup(group) {
  const restored=await api('groups/'+group.id,'PATCH',{version:group.version,deleted:false});
  await refresh();
  notify(`Restored ${restored.name}.`);
}
function infoDialog(title,html){small.innerHTML=`<div class="dialog-head"><h2 id="small-heading">${title}</h2><button class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body info-content">${html}</div>`;small.showModal();}
const automationRecipes={
  'status_changed:move_group':{title:'Move an item',description:'When a status changes, move the item to another group.',icon:'group'},
  'status_changed:set_completed_on':{title:'Record the completion date',description:'Stamp today in Completed On when a status changes.',icon:'calendar'},
  'status_changed:add_update':{title:'Post an update',description:'Add a message to the item when a status changes.',icon:'message'},
  'due_date_arrives:notify':{title:'Log a due-date reminder',description:'Record a reminder in this board’s automation run log.',icon:'clock'},
  'monthly:create_item':{title:'Create a monthly item',description:'Add a new item on a chosen day each month.',icon:'repeat'}
};
function automationSentence(rule){
  const status=boardStatusSettings(rule.list_id)[rule.trigger_value]?.label||'a status';
  const group=(data.groups||[]).find(g=>g.id===rule.action_value)?.name||'a group';
  if(rule.action_type==='move_group')return `When status changes to ${status}, move the item to ${group}.`;
  if(rule.action_type==='set_completed_on')return `When status changes to ${status}, set Completed On to today.`;
  if(rule.action_type==='add_update')return `When status changes to ${status}, post an update: ${rule.action_value||'add a message'}.`;
  if(rule.action_type==='notify')return `When a due date arrives, log a reminder: ${rule.action_value||'Due today'}.`;
  let config={};try{config=JSON.parse(rule.action_value||'{}');}catch{}
  const destination=(data.groups||[]).find(g=>g.id===config.group_id)?.name||'Items';
  return `On day ${rule.trigger_value||'1'} of each month, create ${config.title||'an item'} in ${destination}.`;
}
function automationBoardInView(){
  if(listById(view))return view;
  const content=$('#task-content'),viewport=content?.closest('.board-scroll')?.getBoundingClientRect();
  const section=[...(content?.querySelectorAll('.board-group')||[])].find(element=>{const rect=element.getBoundingClientRect();return rect.bottom>(viewport?.top||0)+8&&rect.top<(viewport?.bottom||innerHeight);});
  const group=section&&renderedGroups[Number(section.dataset.group)];
  const boardId=group?.tasks[0]?.list_id||group?.defaults.list_id||renderedGroups[0]?.tasks[0]?.list_id||renderedGroups[0]?.defaults.list_id;
  return listById(boardId)&&!listById(boardId).deleted_at?boardId:data.lists.find(l=>!l.deleted_at)?.id;
}
function openAutomations(boardId=automationBoardInView()){
  const board=listById(boardId);if(!board)return;
  const rules=(data.automations||[]).filter(r=>r.list_id===boardId),events=(data.automation_events||[]).filter(e=>rules.some(r=>r.id===e.rule_id)).slice(0,15);
  const recurring=data.tasks.filter(t=>t.list_id===boardId&&t.repeat!=='none'&&!t.deleted_at&&!t.archived_at);
  small.classList.add('automation-dialog');small.onclose=()=>small.classList.remove('automation-dialog');
  small.innerHTML=`<div class="dialog-head"><div><h2 id="small-heading">Automations · ${esc(board.name)}</h2><p class="automation-subtitle">See what each rule does, pause it, or edit its trigger and action.</p></div><button class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><label class="field">Board<select id="automation-board">${data.lists.filter(l=>!l.deleted_at).map(l=>`<option value="${l.id}" ${l.id===boardId?'selected':''}>${esc(l.name)}</option>`).join('')}</select></label><div class="automation-section-head"><h3>Rules <span class="automation-count">${rules.length}</span></h3><button class="primary" data-action="automation-new" data-list-id="${boardId}">${icon('plus')} New automation</button></div>${rules.length?rules.map(r=>`<div class="automation-rule"><span class="automation-state ${r.enabled?'on':''}" aria-label="${r.enabled?'Active':'Paused'}"></span><div><strong>${esc(automationSentence(r))}</strong><small>${r.name!==automationSentence(r)?esc(r.name)+' · ':''}${r.enabled?'Active':'Paused'}</small></div><button class="secondary" data-action="automation-edit" data-rule-id="${r.id}">Edit</button><button class="secondary" data-action="automation-toggle" data-rule-id="${r.id}">${r.enabled?'Pause':'Enable'}</button></div>`).join(''):'<p class="hint">No board rules yet. Add one to move items, set dates, post updates, or create reminders.</p>'}<div class="automation-section-head"><h3>Recent runs</h3></div>${events.length?events.map(e=>`<div class="automation-event"><span>${esc(e.description)}</span><time>${esc(new Date(e.created_at).toLocaleString())}</time></div>`).join(''):'<p class="hint">Rules have not run yet.</p>'}<div class="automation-section-head"><h3>Recurring items</h3></div><p class="hint">These create their next occurrence when marked Done.</p>${recurring.slice(0,20).map(t=>`<button class="automation-item" data-id="${t.id}" data-action="edit"><span>${esc(t.title)}</span><strong>${esc(repeatNames[t.repeat])}</strong></button>`).join('')}${recurring.length>20?`<p class="hint">${recurring.length-20} more recurring items</p>`:''}</div>`;
  if (!editableBoard(boardId)) {
    for (const b of small.querySelectorAll('[data-action="automation-new"],[data-action="automation-edit"],[data-action="automation-toggle"]')) b.hidden=true;
  }
  if(!small.open)small.showModal();$('#automation-board',small).onchange=e=>openAutomations(e.target.value);
}
function openAutomationForm(boardId,ruleId=''){
  const board=listById(boardId),rule=(data.automations||[]).find(r=>r.id===ruleId),groups=orderedBoardGroups(boardId);
  let selectedRecipe=rule?`${rule.trigger_type}:${rule.action_type}`:'status_changed:move_group',nameCustomized=!!rule;
  const config=rule?.action_type==='create_item'?JSON.parse(rule.action_value):{};
  const drafts={};
  if(rule)drafts[selectedRecipe]={trigger_value:rule.trigger_value,group_id:rule.action_type==='move_group'?rule.action_value:config.group_id||'',action_text:['add_update','notify'].includes(rule.action_type)?rule.action_value:'',item_title:config.title||''};
  small.innerHTML=`<form id="automation-form"><div class="dialog-head"><div><h2 id="small-heading">${rule?'Edit':'Create'} automation</h2><p class="automation-subtitle">${esc(board.name)} · Choose what starts the rule and what happens next.</p></div><button type="button" class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><div class="automation-form-heading"><span class="automation-step">1</span><div><h3>Choose a recipe</h3><p>Start with the action you want this board to take.</p></div></div><div class="automation-recipe-grid" role="group" aria-label="Automation recipes">${Object.entries(automationRecipes).map(([key,item])=>`<button type="button" class="automation-recipe-choice ${key===selectedRecipe?'selected':''}" data-recipe="${key}" aria-pressed="${key===selectedRecipe}">${icon(item.icon)}<span><strong>${esc(item.title)}</strong><small>${esc(item.description)}</small></span></button>`).join('')}</div><div class="automation-form-heading"><span class="automation-step">2</span><div><h3>Set the details</h3><p>Choose the exact trigger and result.</p></div></div><div class="automation-config"><div class="automation-config-card"><h4><span>When</span> this happens</h4><div id="automation-when"></div></div><div class="automation-config-card"><h4><span>Then</span> do this</h4><div id="automation-then"></div></div></div><div class="automation-preview"><strong>Rule preview</strong><p id="automation-preview-text" aria-live="polite"></p></div><details class="automation-advanced" ${rule?'open':''}><summary>Automation name</summary><label class="field">Name<input name="name" maxlength="120" required value="${esc(rule?.name||'')}"></label><p>Used to identify this rule in the list. The preview shows what it does.</p></details><label class="automation-enabled"><input type="checkbox" name="enabled" ${!rule||rule.enabled?'checked':''}> Active when saved</label><div class="form-error" role="alert"></div></div><div class="dialog-footer"><button type="button" class="secondary" data-action="automation-back" data-list-id="${boardId}">Back to rules</button><button type="submit" class="primary">${rule?'Save changes':'Create automation'}</button></div></form>`;
  const form=$('#automation-form',small),when=$('#automation-when',form),then=$('#automation-then',form),nameInput=form.elements.namedItem('name');
  nameInput.oninput=()=>{nameCustomized=true;};
  const capture=()=>{drafts[selectedRecipe]=Object.fromEntries([...when.querySelectorAll('[name]'),...then.querySelectorAll('[name]')].map(input=>[input.name,input.value]));};
  const preview=()=>{
    const [trigger_type,action_type]=selectedRecipe.split(':'),values=new FormData(form);
    const action_value=action_type==='move_group'?values.get('group_id'):action_type==='create_item'?JSON.stringify({title:values.get('item_title'),group_id:values.get('group_id')}):action_type==='set_completed_on'?'':values.get('action_text');
    const sentence=automationSentence({list_id:boardId,trigger_type,trigger_value:values.get('trigger_value')||'',action_type,action_value});
    $('#automation-preview-text',form).textContent=sentence;
    if(!nameCustomized)nameInput.value=sentence.slice(0,120);
  };
  const draw=()=>{
    const [trigger,action]=selectedRecipe.split(':'),draft=drafts[selectedRecipe]||{},statuses=boardStatusSettings(boardId),statusId=draft.trigger_value&&Object.hasOwn(statuses,draft.trigger_value)?draft.trigger_value:(Object.hasOwn(statuses,'done')?'done':Object.keys(statuses)[0]);
    when.innerHTML=trigger==='status_changed'?`<label class="field">Status changes to<select name="trigger_value">${Object.entries(statuses).map(([id,value])=>`<option value="${esc(id)}" ${statusId===id?'selected':''}>${esc(value.label)}</option>`).join('')}</select></label>`:trigger==='monthly'?`<label class="field">Day of each month<input name="trigger_value" type="number" min="1" max="31" value="${esc(draft.trigger_value||'1')}" required></label><p class="automation-field-note">Months without that day are skipped.</p>`:'<p class="automation-static-trigger">An item’s due date arrives</p>';
    then.innerHTML=action==='move_group'?`<label class="field">Move item to group<select name="group_id" required>${groups.map(g=>`<option value="${g.id}" ${draft.group_id===g.id?'selected':''}>${esc(g.name)}</option>`).join('')}</select></label>${groups.length?'':'<p class="automation-field-note warning">Create a group on this board before saving this rule.</p>'}`:action==='set_completed_on'?'<p class="automation-static-trigger">Set Completed On to today</p>':action==='add_update'?`<label class="field">Post this update<textarea name="action_text" required maxlength="500" rows="3" placeholder="Write the message to add to the item">${esc(draft.action_text||'')}</textarea></label>`:action==='notify'?`<label class="field">Reminder text<input name="action_text" required maxlength="500" value="${esc(draft.action_text||'Due today')}"></label><p class="automation-field-note">This appears in Recent runs. It does not send email or push notifications.</p>`:`<label class="field">New item name<input name="item_title" required maxlength="500" value="${esc(draft.item_title||'')}" placeholder="e.g. Monthly review"></label><label class="field">Add to group<select name="group_id"><option value="">Items</option>${groups.map(g=>`<option value="${g.id}" ${draft.group_id===g.id?'selected':''}>${esc(g.name)}</option>`).join('')}</select></label>`;
    preview();
  };
  $('.automation-recipe-grid',form).onclick=e=>{const button=e.target.closest('[data-recipe]');if(!button||button.dataset.recipe===selectedRecipe)return;capture();selectedRecipe=button.dataset.recipe;form.querySelectorAll('[data-recipe]').forEach(card=>{const selected=card===button;card.classList.toggle('selected',selected);card.setAttribute('aria-pressed',String(selected));});draw();when.querySelector('select,input')?.focus();};
  $('.automation-config',form).oninput=preview;
  $('.automation-config',form).onchange=preview;
  draw();
  form.onsubmit=async e=>{e.preventDefault();const submit=$('[type=submit]',form),[trigger_type,action_type]=selectedRecipe.split(':'),values=new FormData(form),action_value=action_type==='move_group'?values.get('group_id'):action_type==='create_item'?JSON.stringify({title:values.get('item_title'),group_id:values.get('group_id')}):action_type==='set_completed_on'?'':values.get('action_text');if(action_type==='move_group'&&!groups.length){$('.form-error',form).textContent='Create a group on this board before saving this rule.';return;}submit.disabled=true;submit.textContent='Saving…';try{await api(rule?`automations/${rule.id}`:'automations',rule?'PATCH':'POST',{...(rule?{version:rule.version}:{list_id:boardId}),name:values.get('name'),trigger_type,trigger_value:values.get('trigger_value')||'',action_type,action_value,enabled:values.has('enabled')});await refresh();if(small.open && small.contains(form))openAutomations(boardId);notify('Automation saved.');}catch(error){$('.form-error',form).textContent=error.message;submit.disabled=false;submit.textContent=rule?'Save changes':'Create automation';}};
}
function openSubitemUpdates(task,child){updateFiles=[];infoDialog(`Updates · ${esc(child.title)}`,renderUpdatesSection(task,subitemUpdateKey(child)));bindUpdateComposer(small,task,child);$('#update-text',small)?.focus();}
async function bulkChange(changes){
  const ids=[...selectedIds];let saved=0;
  try {for(const id of ids){const task=data.tasks.find(t=>t.id===id),target=changes.list_id,settings=target?statusLabelsFor(target):null,move=target?{...changes,checklist:task.checklist.map(child=>Object.hasOwn(settings,child.status||'todo')?child:{...child,status:'todo',done:false}),...(!Object.hasOwn(settings,task.status)?{status:'todo'}:{})}:changes;await api(`tasks/${id}`,'PATCH',{...move,version:task.version});saved++;selectedIds.delete(id);}notify(`${saved} ${saved===1?'item':'items'} ${changes.deleted===true?'moved to Trash':changes.deleted===false?'restored':'updated'}.`);}
  catch(e){notify(`${saved} of ${ids.length} items updated. ${e.message}`);}
  finally{closePopover();await refresh();}
}
document.addEventListener('click',async event=>{
  const b=event.target.closest('[data-action],[data-view],[data-layout]');
  if(!$('#popover').hidden&&!event.target.closest('#popover')&&b!==popAnchor)closePopover();
  if(!b||b.disabled)return;
  if(b.dataset.view){navigate(b.dataset.view);return;}
  if(b.dataset.layout){layout=b.dataset.layout;selectedIds.clear();render();return;}
  const a=b.dataset.action,t=data.tasks.find(t=>t.id===b.closest('[data-id]')?.dataset.id);
  try {
    if(a==='share-board')await openSharing(listById(b.dataset.listId));
    else if(a==='item-reactions' || a==='update-reactions'){
      if(popAnchor===b){closePopover();return;}
      const update=a==='update-reactions' && data.updates.find(row=>row.id===b.dataset.updateId);
      if(!t || (a==='update-reactions' && !update))return;
      const surface=update?updateReactionPicker:$('#popover'),html=reactionMenu(t,update);
      const focusMenu=!reactionsOpen(t,update) || matchMedia('(pointer: coarse)').matches;
      if(update){
        surface.innerHTML=html;
        if(focusMenu)$('.reaction-menu',surface).autofocus=true;
        surface.showModal();
      }else{
        showPopover(b,html);surface.setAttribute('aria-label','Item reactions');
      }
      syncReactionMenu();
      if(focusMenu)$('.reaction-menu',surface).focus({preventScroll:true});
    }
    else if(a==='set-reaction' || a==='remove-reaction'){
      const menu=b.closest('.reaction-menu');
      if(!t || !menu || menu.getAttribute('aria-busy')==='true')return;
      const surface=menu.parentElement,updateId=menu.dataset.updateId;
      const body={emoji:a==='remove-reaction'?null:b.dataset.emoji};
      if(updateId)body.update_id=updateId;
      menu.setAttribute('aria-busy','true');
      try{await api('tasks/'+t.id+(updateId?'/updates/reaction':'/reaction'),'PATCH',body);}
      catch(error){
        if(error.status===401 || !menu.isConnected)throw error;
        $('.update-error',menu).textContent=error.message;return;
      }finally{menu.removeAttribute('aria-busy');}
      if(a==='set-reaction')customElements.get('daybook-emoji-picker')?.remember(preferenceAccount(),b.dataset.emoji);
      if(menu.isConnected){
        const anchor=updateId?updateReactionTrigger(menu):popAnchor;
        closeReactionMenu(surface);anchor?.focus({preventScroll:true});
      }
      await pollLive();
    }
    else if(a==='open-invitation')openInvitation(data.invitations.find(i=>i.id===b.dataset.invite));
    else if(a==='new')openEditor();
    else if(a==='edit')openEditor(t);
    else if(a==='show-updates'){openEditor(t);$('#item-updates')?.scrollIntoView({block:'nearest'});}
    else if(a==='close-editor')editor.close();
    else if(a==='close-small')small.close();
    else if(a==='menu')$('.workspace-shell').classList.toggle('sidebar-open');
    else if(a==='favorite'){favorites.has(view)?favorites.delete(view):favorites.add(view);rememberPreferences();render();}
    else if(a==='add-list'){closePopover();openListDialog();}
    else if(a==='add-group'){closePopover();openGroupDialog();}
    else if(a==='edit-board-name'){const list=listById(b.dataset.listId);if(list)inlineRename(b,list.name,80,value=>api(`lists/${list.id}`,'PATCH',{version:list.version,name:value}));}
    else if(a==='edit-group-name'){const group=data.groups.find(g=>g.id===b.dataset.groupId);if(group)inlineRename(b,group.name,100,value=>api(`groups/${group.id}`,'PATCH',{version:group.version,name:value}));}
    else if(a==='group-options'){
      const listId=view, name=renderedGroups[b.closest('.board-group').dataset.group]?.key;
      if (!name || !editableBoard(listId)) return;
      let anchor=b, group=data.groups.find(g=>g.id===b.dataset.groupId);
      const saved=new Set(orderedBoardGroups(listId).map(g=>g.name));
      if (!group || data.tasks.some(t=>t.list_id===listId && !t.deleted_at && !t.archived_at && (!t.category || !saved.has(t.category)))) {
        await api(`lists/${listId}/resolve-groups`,'POST',{});
        await refresh(false);
        if (view!==listId || !editableBoard(listId)) return;
        renderTasks();
        group=data.groups.find(g=>g.list_id===listId && (b.dataset.groupId ? g.id===b.dataset.groupId : g.name===name));
        anchor=group && document.querySelector(`.group-more[data-group-id="${group.id}"]`);
        if (!anchor) return;
      }
      const ordered=orderedBoardGroups(listId),index=ordered.findIndex(g=>g.id===group.id),extra=`data-group-id="${group.id}"`;
      showPopover(anchor,`<div class="menu-label">${esc(group.name)}</div>`+menuItem('add-group','Add group','group')+menuItem('group-add-item','Add item to group','plus',extra)+menuItem('group-select-all','Select all items','check',extra)+menuItem('group-rename','Rename group','notes',extra)+menuItem('group-color','Change group color','flag',extra)+menuItem('group-collapse',collapsedGroups.has(view+'|'+group.name)?'Expand group':'Collapse group','chevron',extra)+'<hr>'+menuItem('group-move-up','Move group up','arrow',extra+(index?'':' disabled'))+menuItem('group-move-down','Move group down','arrow',extra+(index<ordered.length-1?'':' disabled'))+'<hr>'+menuItem('group-delete','Delete group','trash',extra));
    }
    else if(a==='group-delete'){const group=data.groups.find(g=>g.id===b.dataset.groupId);if(group && editableBoard(group.list_id))openDeleteGroup(group);}
    else if(a==='restore-group'){const group=data.trashed_groups.find(g=>g.id===b.dataset.groupId);if(group && editableBoard(group.list_id))await restoreGroup(group);}
    else if(a==='restore-entry'){b.disabled=true;try{await restoreEntries([b.dataset.entryId]);}finally{b.disabled=false;}}
    else if(a==='group-select-all'){const group=data.groups.find(g=>g.id===b.dataset.groupId);renderedGroups.find(g=>g.name===group.name)?.tasks.filter(t=>editableBoard(t.list_id)).forEach(t=>selectedIds.add(t.id));closePopover();renderTasks();}
    else if(a==='group-add-item'){const group=data.groups.find(g=>g.id===b.dataset.groupId);closePopover();collapsedGroups.delete(view+'|'+group.name);renderTasks();document.querySelector(`.board-group[data-group-id="${group.id}"] .group-add input`)?.focus();}
    else if(a==='group-rename'){const group=data.groups.find(g=>g.id===b.dataset.groupId);closePopover();const heading=document.querySelector(`.board-group[data-group-id="${group.id}"] .editable-heading`);if(heading)inlineRename(heading,group.name,100,value=>api(`groups/${group.id}`,'PATCH',{version:group.version,name:value}));}
    else if(a==='group-color'){const group=data.groups.find(g=>g.id===b.dataset.groupId);closePopover();small.innerHTML=`<form id="group-color-form"><div class="dialog-head"><h2 id="small-heading">Group color · ${esc(group.name)}</h2><button type="button" class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><label class="field">Color<input name="color" type="color" value="${esc(group.color)}"></label><div class="form-error" role="alert"></div></div><div class="dialog-footer"><button type="button" class="secondary" data-action="close-small">Cancel</button><button type="submit" class="primary">Save color</button></div></form>`;small.showModal();$('#group-color-form',small).onsubmit=async e=>{e.preventDefault();const submit=$('[type=submit]',small);submit.disabled=true;try{await api(`groups/${group.id}`,'PATCH',{version:group.version,color:$('[name=color]',small).value});small.close();await refresh();notify('Group color updated.');}catch(err){$('.form-error',small).textContent=err.message;submit.disabled=false;}};}
    else if(a==='group-collapse'){const group=data.groups.find(g=>g.id===b.dataset.groupId),key=view+'|'+group.name;collapsedGroups.has(key)?collapsedGroups.delete(key):collapsedGroups.add(key);closePopover();renderTasks();}
    else if(a==='group-move-up'||a==='group-move-down'){const group=data.groups.find(g=>g.id===b.dataset.groupId),ordered=orderedBoardGroups(group.list_id),index=ordered.findIndex(g=>g.id===group.id),target=ordered[index+(a==='group-move-up'?-1:1)];closePopover();if(target)await moveGroupTo(group.id,target.id,a==='group-move-down');}
    else if(a==='edit-column-name'){const list=listById(b.dataset.listId);if(list){let labels={};try{labels=JSON.parse(list.column_labels||'{}');}catch{}const key=b.dataset.column,custom=customColumnsFor(list.id);inlineRename(b,columnTitleFor(list.id,key),40,value=>api(`lists/${list.id}`,'PATCH',{version:list.version,...(custom.some(column=>column.id===key)?{custom_columns:custom.map(column=>column.id===key?{...column,name:value}:column)}:{column_labels:{...labels,[key]:value}})}));}}
    else if(a==='column-options'){const listId=b.dataset.listId,key=b.dataset.column,custom=customColumnsFor(listId).find(column=>column.id===key),extra=`data-list-id="${listId}" data-column="${key}"`;showPopover(b,`<div class="menu-label">${esc(columnTitleFor(listId,key))}</div>`+menuItem('column-rename','Rename','notes',extra)+(custom && custom.type!=='reactions'?menuItem('column-type-menu','Change type','group',extra):'')+(key==='status'?menuItem('edit-status-labels','Edit labels and colors','flag',`data-list-id="${listId}"`):'')+(key==='item'?'':menuItem('column-hide','Hide column','eye',extra))+(custom?'<hr>'+menuItem('column-delete','Delete column','trash',extra):''));}
    else if(a==='column-rename'){const listId=b.dataset.listId,key=b.dataset.column;closePopover();document.querySelector(`.board-table thead .editable-column[data-list-id="${listId}"][data-column="${key}"]`)?.click();}
    else if(a==='column-type-menu'){const listId=b.dataset.listId,key=b.dataset.column,current=customColumnsFor(listId).find(column=>column.id===key);showPopover(b,`<div class="menu-label">Change ${esc(current.name)} type</div>`+Object.entries({text:'Text',number:'Numbers',date:'Date',status:'Status'}).map(([type,name])=>menuItem('column-change-type',name+(current.type===type?' ✓':''),type==='date'?'calendar':type==='status'?'flag':'notes',`data-list-id="${listId}" data-column="${key}" data-type="${type}"`)).join(''));}
    else if(a==='column-change-type'){const list=listById(b.dataset.listId),columns=customColumnsFor(list.id),current=columns.find(column=>column.id===b.dataset.column);closePopover();if(current.type!==b.dataset.type){await api(`lists/${list.id}`,'PATCH',{version:list.version,custom_columns:columns.map(column=>column.id===current.id?{...column,type:b.dataset.type}:column)});await refresh();notify('Column type updated.');}}
    else if(a==='column-hide'){setColumnVisibility(b.dataset.listId,b.dataset.column,false);closePopover();renderTasks();notify('Column hidden. Use Hide to show it again.');}
    else if(a==='column-delete'){const list=listById(b.dataset.listId),column=customColumnsFor(list.id).find(c=>c.id===b.dataset.column);if(!column)return;closePopover();const values=data.tasks.filter(task=>task.list_id===list.id&&task.custom_values?.[column.id]).length;small.innerHTML=`<div class="dialog-head"><h2 id="small-heading">Delete column?</h2><button class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><p>Move <strong>${esc(column.name)}</strong>${values?` and its saved values for ${values} ${values===1?'item':'items'}`:''} to Trash? You can restore the column for 30 days.</p><div class="form-error" role="alert"></div></div><div class="dialog-footer"><button class="secondary" data-action="close-small">Cancel</button><button class="primary delete-confirm" data-action="column-delete-confirm" data-list-id="${list.id}" data-column="${column.id}">Delete column</button></div>`;small.showModal();}
    else if(a==='column-delete-confirm'){const list=listById(b.dataset.listId),key=b.dataset.column;b.disabled=true;try{await api(`lists/${list.id}`,'PATCH',{version:list.version,custom_columns:customColumnsFor(list.id).filter(column=>column.id!==key)});hiddenColumns.delete(key);rememberPreferences();small.close();await refresh();const entry=data.board_trash.find(row=>row.list_id===list.id && !row.parent_id && row.object_id===key);notify('Column moved to Trash.',entry?()=>restoreEntries([entry.id]):undefined);}catch(error){$('.form-error',small).textContent=error.message;b.disabled=false;}}
    else if(a==='edit-status-labels'){openStatusEditor(b.dataset.listId||popTask?.list_id||view);}
    else if(a==='edit-subitem-status-labels'){openStatusEditor(b.dataset.listId,true);}
    else if(a==='add-status-label'){for(const row of document.querySelectorAll('.status-editor-row'))statusDraft[row.dataset.statusId]={...statusDraft[row.dataset.statusId],label:$('.status-label-input',row).value,color:$('.status-color-input',row).value};statusDraft['custom_'+crypto.randomUUID().replaceAll('-','').slice(0,8)]={label:'New label',color:'#9b9cad'};renderStatusRows();$('.status-editor-row:last-child .status-label-input',small)?.focus();}
    else if(a==='remove-status-label'){for(const row of document.querySelectorAll('.status-editor-row'))statusDraft[row.dataset.statusId]={...statusDraft[row.dataset.statusId],label:$('.status-label-input',row).value,color:$('.status-color-input',row).value};delete statusDraft[b.dataset.statusId];renderStatusRows();}
    else if(a==='collapse-group'){const g=renderedGroups[b.closest('[data-group]').dataset.group],key=view+'|'+g.key;collapsedGroups.has(key)?collapsedGroups.delete(key):collapsedGroups.add(key);renderTasks();}
    else if(a==='expand-item'||a==='quick-add-subitem'){if(a==='quick-add-subitem')expandedItems.add(t.id);else expandedItems.has(t.id)?expandedItems.delete(t.id):expandedItems.add(t.id);renderTasks();if(expandedItems.has(t.id)&&(a==='quick-add-subitem'||!t.checklist.length))document.querySelector(`.subitem-add[data-id="${t.id}"] input`)?.focus();}
    else if(a==='show-more-items'){const g=renderedGroups[b.closest('[data-group]').dataset.group],key=view+'|'+g.key;groupLimits.set(key,(groupLimits.get(key)||100)+100);renderTasks();}
    else if(a==='show-more-kanban'){const key=view+'|'+b.dataset.status;kanbanLimits.set(key,(kanbanLimits.get(key)||100)+100);renderTasks();}
    else if(a==='subitem-fields'){const child=t.checklist[Number(b.closest('[data-subindex]').dataset.subindex)],source=JSON.parse(child.external_data||'{}');infoDialog(esc(child.title),`<p>Monday item ID: ${esc(source.monday_id||'—')}</p><dl class="source-fields">${(source.columns||[]).map(c=>`<div><dt>${esc(c.title)}</dt><dd>${esc(c.text||c.value||'—')}</dd></div>`).join('')}</dl>`);}
    else if(a==='show-subitem-updates'){const child=t.checklist[Number(b.closest('[data-subindex]').dataset.subindex)];openSubitemUpdates(t,child);}
    else if(a==='show-archived-subitems'){popTask=t;infoDialog(`Archived subitems · ${esc(t.title)}`,t.checklist.filter(c=>c.archived_at).map(c=>`<div class="archived-subitem-entry"><span>${esc(c.title)}</span><button ${editableBoard(t.list_id)?'':'hidden'} class="secondary" data-action="restore-archived-subitem" data-child-id="${esc(c.id)}">Restore</button></div>`).join(''));}
    else if(a==='restore-archived-subitem'){const task=popTask;await saveSubitem(task,task.checklist.map(c=>c.id===b.dataset.childId?{...c,archived_at:''}:c));small.close();notify('Subitem restored.');}
    else if(a==='new-menu')showPopover(b,menuItem('new','New item','plus')+menuItem('add-group','New group','group')+menuItem('add-list','New board','board')+(data.workspace_owner?menuItem('import','Import items','upload'):''));
    else if(a==='board-menu')showPopover(b,(editingHere()?menuItem('add-group','Add group','group'):'')+menuItem('collapse-all','Collapse all groups','group')+menuItem('expand-all','Expand all groups','board')+'<hr>'+(data.workspace_owner?menuItem('import','Import items','upload'):'')+`<a class="menu-item" href="./api/export" download>${icon('download')}Export workspace</a>`+(listById(view)?.role==='owner'?'<hr>'+menuItem('delete-board','Delete board','trash',`data-list-id="${view}"`):''));
    else if(a==='sidebar-board-menu'){const board=listById(b.dataset.listId),id=`data-list-id="${board.id}"`;showPopover(b,`<div class="menu-label">${esc(board.name)}</div>`+menuItem('sidebar-open-board','Open board','board',id)+(editableBoard(board.id)?menuItem('sidebar-rename-board','Rename board','notes',id):'')+(board.sharing?menuItem('share-board','Share','link',id):'')+menuItem('sidebar-favorite-board',favorites.has(board.id)?'Remove from favorites':'Add to favorites','star',id)+(board.role==='owner'?'<hr>'+menuItem('delete-board','Delete board','trash',id):''));}
    else if(a==='sidebar-open-board'){const id=b.dataset.listId;closePopover();navigate(id);}
    else if(a==='sidebar-favorite-board'){const id=b.dataset.listId;favorites.has(id)?favorites.delete(id):favorites.add(id);rememberPreferences();closePopover();render();}
    else if(a==='sidebar-rename-board'){const board=listById(b.dataset.listId);closePopover();small.innerHTML=`<form id="sidebar-board-rename"><div class="dialog-head"><h2 id="small-heading">Rename board</h2><button type="button" class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><label class="field">Board name<input name="name" value="${esc(board.name)}" maxlength="80" required></label><div class="form-error" role="alert"></div></div><div class="dialog-footer"><button type="button" class="secondary" data-action="close-small">Cancel</button><button type="submit" class="primary">Save name</button></div></form>`;small.showModal();const input=$('[name=name]',small);input.focus();input.select();$('#sidebar-board-rename',small).onsubmit=async e=>{e.preventDefault();const submit=$('[type=submit]',small);submit.disabled=true;try{await api(`lists/${board.id}`,'PATCH',{version:board.version,name:input.value.trim()});small.close();await refresh();notify('Board renamed.');}catch(err){$('.form-error',small).textContent=err.message;submit.disabled=false;}};}
    else if(a==='delete-board'){const board=listById(b.dataset.listId||view);closePopover();small.innerHTML=`<div class="dialog-head"><h2 id="small-heading">Delete board?</h2><button class="icon-button" data-action="close-small" aria-label="Close">${icon('close')}</button></div><div class="dialog-body"><p>Move <strong>${esc(board.name)}</strong> and its contents to Trash? You can restore the board for 30 days.</p></div><div class="dialog-footer"><button class="secondary" data-action="close-small">Cancel</button><button class="primary delete-confirm" data-action="confirm-delete-board" data-list-id="${board.id}">Delete board</button></div>`;small.showModal();}
    else if(a==='confirm-delete-board'){const board=listById(b.dataset.listId);b.disabled=true;await api(`lists/${board.id}`,'PATCH',{version:board.version,deleted:true});small.close();navigate('trash');await refresh();notify('Board moved to Trash.');}
    else if(a==='restore-board'){const board=listById(b.dataset.listId);b.disabled=true;await api(`lists/${board.id}`,'PATCH',{version:board.version,deleted:false});await refresh(false);navigate(board.id);notify('Board restored.');}
    else if(a==='collapse-all'||a==='expand-all'){renderedGroups.forEach(g=>a==='collapse-all'?collapsedGroups.add(view+'|'+g.key):collapsedGroups.delete(view+'|'+g.key));closePopover();renderTasks();}
    else if(a==='status-cell'||a==='priority-cell'||a==='person-cell'||a==='move-cell'){
      popTask=t;popField=a;
      const child=b.hasAttribute('data-child-id')?t.checklist.find(c=>c.id===b.dataset.childId):null;
      if(a==='status-cell'){
        const settings=child?subitemStatusSettings(t.list_id):boardStatusSettings(t.list_id);
        const current=child?(child.status_blank?'':subitemStatusId(t.list_id,child)):t.status;
        const choices=Object.entries(settings).map(([id,entry])=>`<button class="color-choice" style="background:${esc(entry.color)};color:white" data-action="set-status" data-value="${esc(id)}">${esc(entry.label)}${id===current?icon('check'):''}</button>`).join('');
        const clear=child?menuItem('set-status','Blank','close','data-value=""'):'';
        showPopover(b,'<div class="menu-label">Change status</div>'+choices+clear+'<hr>'+menuItem(child?'edit-subitem-status-labels':'edit-status-labels','Edit labels and colors','flag',`data-list-id="${t.list_id}"`));
      }else showPopover(b,a==='priority-cell'?'<div class="menu-label">Change priority</div>'+choiceMenu(priorityNames,t.priority,'set-priority',true):a==='person-cell'?assigneeMenu(t,child):'<div class="menu-label">Move to board</div>'+choiceMenu(Object.fromEntries(data.lists.filter(l=>!l.deleted_at).map(l=>[l.id,l.name])),t.list_id,'set-board'));
    }
    else if(a==='custom-status-cell'){popTask=t;popField=b.dataset.columnId;showPopover(b,'<div class="menu-label">'+esc(columnTitleFor(t.list_id,popField))+'</div>'+choiceMenu({'':'Blank',...statusLabelsFor(t.list_id)},t.custom_values?.[popField]||'','set-custom-status',true,t.list_id)+'<hr>'+menuItem('edit-status-labels','Edit labels and colors','flag',`data-list-id="${t.list_id}"`));}
    else if(a==='set-custom-status'){const task=popTask,key=popField,value=b.dataset.value;closePopover();await changeTask(task,{custom_values:{...task.custom_values,[key]:value}});}
    else if((a==='set-status'||a==='set-person') && popAnchor?.hasAttribute('data-child-id')){
      const childId=popAnchor.dataset.childId,task=popTask,value=b.dataset.value;
      const change=a==='set-person'?{assignee:value}:{status:value||'todo',done:subitemStatusSettings(task.list_id)[value]?.done===true,status_blank:!value,status_touched:true};
      closePopover();await changeTask(task,{checklist:task.checklist.map(child=>child.id===childId?{...child,...change}:child)});
    }
    else if(['set-status','set-priority','set-person','set-board'].includes(a)){const task=popTask,value=b.dataset.value,changes=a==='set-status'?{status:value}:a==='set-priority'?{priority:value}:a==='set-person'?{assignee:value}:{list_id:value,category:'',checklist:task.checklist.map(c=>Object.hasOwn(statusLabelsFor(value),c.status||'todo')?c:{...c,status:'todo',done:false}),...(!Object.hasOwn(statusLabelsFor(value),task.status)?{status:'todo'}:{})};closePopover();await changeTask(task,changes);}
    else if(a==='subitem-menu'){popTask=t;popSubIndex=t.checklist.findIndex(c=>c.id===b.dataset.childId);if(popSubIndex>=0)showPopover(b,subitemContextMenu());}
    else if(a==='item-menu'){popTask=t;popSubIndex=-1;showPopover(b,itemContextMenu());}
    else if(a==='edit-pop'){closePopover();openEditor(popTask);}
    else if(a==='copy-item-name'||a==='copy-subitem-name'){await navigator.clipboard.writeText(a==='copy-item-name'?popTask.title:popTask.checklist[popSubIndex].title);closePopover();notify('Name copied.');}
    else if(a==='paste-item-name'){const copied=(await navigator.clipboard.readText()).trim();if(!copied)throw new Error('Nothing to paste.');const task=popTask;closePopover();await changeTask(task,{title:copied.slice(0,500)});notify('Item name pasted.');}
    else if(a==='copy-item-link'||a==='open-item-tab'){const url=new URL(location.href);url.searchParams.set('item',popTask.id);if(a==='copy-item-link'){await navigator.clipboard.writeText(url.href);notify('Item link copied.');}else window.open(url.href,'_blank','noopener');closePopover();}
    else if(a==='add-subitem-pop'){const task=popTask;closePopover();if(view!==task.list_id)navigate(task.list_id);expandedItems.add(task.id);renderTasks();document.querySelector(`.subitem-add[data-id="${task.id}"] input`)?.focus();}
    else if(a==='create-below'){const target=popTask;closePopover();const created=await api(`tasks/${target.id}/below`,'POST',{});if(view!==target.list_id)navigate(target.list_id);await refresh();const input=document.querySelector(`.item-row[data-id="${created.id}"] .item-title`);if(input){input.focus();input.select();}else openEditor(created);notify('Item added below.');}
    else if(a==='duplicate-pop')showPopover(b,menuItem('duplicate','Duplicate item','board')+menuItem('duplicate-with-subitems','Duplicate with subitems','group'));
    else if(a==='move-pop'||a==='move-group-pop')showPopover(b,moveDestinationMenu(popTask.list_id));
    else if(a==='set-item-group'){const task=popTask;closePopover();await changeTask(task,{category:b.dataset.value});}
    else if(a==='duplicate'||a==='duplicate-with-subitems'){const task=popTask,children=a==='duplicate-with-subitems'?task.checklist.map(c=>({...c,id:crypto.randomUUID(),source_id:''})):[];closePopover();await api('tasks','POST',{...task,title:task.title+' (copy)',source_id:null,archived_at:null,deleted_at:null,checklist:children});await refresh();notify('Item duplicated.');}
    else if(a==='convert-pop'){openParentPicker('convert');}
    else if(a==='move-subitem-pop'){openParentPicker('move');}
    else if(a==='choose-parent'){b.disabled=true;const target=b.dataset.parentId,kind=b.dataset.kind,source=popTask,child=source.checklist[popSubIndex];if(kind==='convert')await api(`tasks/${source.id}/convert-to-subitem`,'POST',{parent_id:target});else await api(`tasks/${source.id}/subitems/${child.id}/move`,'POST',{parent_id:target});small.close();await refresh();notify(kind==='convert'?'Item converted to subitem.':'Subitem moved.');}
    else if(a==='rename-subitem'){const task=popTask,index=popSubIndex;closePopover();const input=document.querySelector(`.subitem-panel-row[data-id="${task.id}"] .subitem-row[data-subindex="${index}"] .subitem-title-input`);input?.focus();input?.select();}
    else if(a==='duplicate-subitem'){const task=popTask,child=task.checklist[popSubIndex];closePopover();await saveSubitem(task,[...task.checklist.slice(0,popSubIndex+1),{...child,id:crypto.randomUUID(),title:child.title+' (copy)',source_id:''},...task.checklist.slice(popSubIndex+1)]);notify('Subitem duplicated.');}
    else if(a==='convert-subitem-item'){const task=popTask,child=task.checklist[popSubIndex];closePopover();await api(`tasks/${task.id}/subitems/${child.id}/convert-to-item`,'POST',{});await refresh();notify('Subitem converted to item.');}
    else if(a==='delete-subitem'){
      const task=popTask,index=popSubIndex,child=task.checklist[index];closePopover();
      await saveSubitem(task,task.checklist.filter((_,i)=>i!==index));await refresh();
      const entry=data.board_trash.find(row=>row.parent_id===task.id && row.object_id===child.id);
      notify('Subitem moved to Trash.',entry?()=>restoreEntries([entry.id]):undefined);
    }
    else if(a==='archive-pop'){const task=popTask;closePopover();const result=await changeTask(task,{archived:true});notify('Item archived.',()=>changeTask(result,{archived:false}));}
    else if(a==='restore-archive'){const task=t||popTask;await changeTask(task,{archived:false});notify('Item restored.');}
    else if(a==='delete'||a==='delete-pop'){b.disabled=true;const t=a==='delete'?selected:popTask,result=await changeTask(t,{deleted:true});editor.close();closePopover();notify('Item moved to Trash.',()=>changeTask(result,{deleted:false}));}
    else if(a==='restore'||a==='restore-editor'){b.disabled=true;await changeTask(t||selected,{deleted:false});editor.close();notify('Item restored.');}
    else if(a==='person-filter')showPopover(b,'<div class="menu-label">Filter by person</div>'+choiceMenu({'':'Everyone',me:'Assigned to me',unassigned:'Unassigned'},personFilter,'filter-person'));
    else if(a==='filter-person'){personFilter=b.dataset.value;closePopover();render();}
    else if(a==='filter-menu'){showPopover(b,`<div class="menu-label">Filter this board</div><label class="field">Status<select id="status-filter">${options({'':'All statuses',...visibleStatusLabels()},statusFilter)}</select></label><label class="field">Priority<select id="priority-filter">${options({'':'All priorities',...priorityNames},priorityFilter)}</select></label><button class="quiet-link" data-action="clear-filters">Clear all filters</button>`);$('#status-filter').onchange=e=>{statusFilter=e.target.value;renderTasks();};$('#priority-filter').onchange=e=>{priorityFilter=e.target.value;renderTasks();};}
    else if(a==='sort-menu')showPopover(b,'<div class="menu-label">Sort items by</div>'+choiceMenu({manual:'Board order',newest:'Recently created',title:'Item name',smart:'Date',priority:'Priority',status:'Status'},sort,'set-sort'));
    else if(a==='set-sort'){sort=b.dataset.value;closePopover();render();}
    else if(a==='group-menu')showPopover(b,'<div class="menu-label">Group items by</div>'+choiceMenu({group:'Board groups',status:'Status',board:'Board'},groupBy,'set-group'));
    else if(a==='set-group'){groupBy=b.dataset.value;layout='table';closePopover();render();}
    else if(a==='add-column-menu'){showPopover(b,'<div class="menu-label">Add a column</div>'+Object.entries({text:'Text',number:'Numbers',date:'Date',status:'Status',reactions:'Reactions'}).filter(([type])=>type!=='reactions'||!customColumnsFor(b.dataset.listId).some(c=>c.type==='reactions')).map(([type,name])=>menuItem('add-column-type',name,type==='reactions'?'react':type==='date'?'calendar':type==='status'?'flag':'notes',`data-list-id="${b.dataset.listId}" data-type="${type}"`)).join('')+'<hr>'+menuItem('hide-menu','Show or hide columns','eye',`data-list-id="${b.dataset.listId}"`));}
    else if(a==='add-column-type')openAddColumn(b.dataset.listId,b.dataset.type);
    else if(a==='hide-menu'){const listId=b.dataset.listId||automationBoardInView();showPopover(b,'<div class="menu-label">Visible columns</div>'+[...Object.entries(columns),...customColumnsFor(listId).map(c=>[c.id,c.name])].map(([id,name])=>`<label class="column-option"><input type="checkbox" data-column="${id}" ${boardHiddenColumns(listId).has(id)?'':'checked'}>${esc(name)}</label>`).join(''));document.querySelectorAll('#popover input[data-column]').forEach(c=>c.onchange=()=>{setColumnVisibility(listId,c.dataset.column,c.checked);renderTasks();});}
    else if(a==='clear-filters'){statusFilter='';priorityFilter='';personFilter='';search='';closePopover();render();}
    else if(a==='clear-selection'){selectedIds.clear();renderTasks();}
    else if(a==='clear-subitem-selection'){selectedSubitems.clear();renderTasks();}
    else if(a.startsWith('bulk-subitem-'))await bulkSubitemAction(a.slice('bulk-subitem-'.length));
    else if(a==='choose-bulk-subitem-parent'){
      const target=b.dataset.parentId,rows=selectedSubitemRows();b.disabled=true;
      try{for(const {task,child} of rows)await api(`tasks/${task.id}/subitems/${child.id}/move`,'POST',{parent_id:target});selectedSubitems.clear();small.close();await refresh();notify(`${rows.length} subitems moved.`);}catch(e){$('.form-error',small).textContent=e.message;b.disabled=false;await refresh();}
    }
    else if(a==='bulk-status')showPopover(b,choiceMenu(statusLabelsFor(view),'','bulk-set-status',true,view));
    else if(a==='bulk-move')showPopover(b,moveDestinationMenu(view,true));
    else if(a==='bulk-set-status')await bulkChange({status:b.dataset.value});
    else if(a==='bulk-set-board')await bulkChange({list_id:b.dataset.value,category:''});
    else if(a==='bulk-set-group')await bulkChange({category:b.dataset.value});
    else if(a==='bulk-delete'||a==='bulk-restore'){b.disabled=true;await bulkChange({deleted:a==='bulk-delete'});}
    else if(a==='kanban-add'){openEditor(null,{status:b.dataset.status});}
    else if(a==='calendar-add'){if(!isArchive())openEditor(null,{due_date:b.dataset.date});}
    else if(a==='calendar-prev'||a==='calendar-next'){const d=new Date(calendarMonth+'-01T12:00:00');d.setMonth(d.getMonth()+(a==='calendar-prev'?-1:1));calendarMonth=`${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}`;renderTasks();}
    else if(a==='calendar-today'){calendarMonth=data.today.slice(0,7);renderTasks();}
    else if(a==='add-subtask'){readChecklist();editChecklist.push({id:crypto.randomUUID(),title:'',done:false});renderChecklist();$('#checklist .checklist-line:last-child input[type=text]').focus();}
    else if(a==='remove-subtask'){readChecklist();editChecklist.splice(Number(b.dataset.index),1);renderChecklist();}
    else if(a==='import'){closePopover();openImport();}
    else if(a==='confirm-import'&&pendingImport){b.disabled=true;const result=await api('import','POST',pendingImport);await refresh();small.close();notify(`${result.imported} items imported. ${result.skipped} duplicates skipped.`);}
    else if(a==='account')showPopover(b,`<div class="account-menu">${personAvatar(auth.username,'regular')}<div><strong>${esc(displayName(auth.username))}</strong><small>Personal workspace</small></div></div><hr>`+menuItem('account-settings','Account settings','person')+menuItem('logout','Sign out','logout'));
    else if(a==='account-settings')await openAccountSettings();
    else if(a==='logout'){await boardSave;await api('logout','POST',{});setBoardUrl(null);auth=null;view='all';selectedIds.clear();selectedSubitems.clear();data={lists:[],tasks:[],invitations:[]};closePopover();renderLogin();}
    else if(a==='help')infoDialog('Make yourself at home',`<p>Organize items into boards and groups. Click a name, status, date, priority, or person to edit it directly.</p><p>Open the conversation icon on an item for notes, subitems, and repeat schedules. In Kanban, drag cards between columns to change status.</p><div class="shortcut"><kbd>/</kbd>Search items</div><div class="shortcut"><kbd>N</kbd>Create an item</div><div class="shortcut"><kbd>Esc</kbd>Close a menu or panel</div>`);
    else if(a==='automations')openAutomations();
    else if(a==='automation-new')openAutomationForm(b.dataset.listId);
    else if(a==='automation-edit'){const rule=data.automations.find(r=>r.id===b.dataset.ruleId);openAutomationForm(rule.list_id,rule.id);}
    else if(a==='automation-back')openAutomations(b.dataset.listId);
    else if(a==='automation-toggle'){const rule=data.automations.find(r=>r.id===b.dataset.ruleId);await api(`automations/${rule.id}`,'PATCH',{version:rule.version,enabled:!rule.enabled});await refresh();if(small.open && small.contains(b))openAutomations(rule.list_id);notify(rule.enabled?'Automation enabled.':'Automation paused.');}
  }catch(e){b.disabled=false;if(small.open&&a==='confirm-import')$('.form-error',small).textContent=e.message;else handleError(e);}
});
document.addEventListener('contextmenu',event=>{
  if(!auth||document.querySelector('dialog[open]'))return;
  const row=event.target.closest('.subitem-row,.item-row');if(!row)return;
  const task=data.tasks.find(t=>t.id===row.closest('[data-id]')?.dataset.id);if(!task||!editableBoard(task.list_id)||task.deleted_at||task.archived_at)return;
  event.preventDefault();popTask=task;popSubIndex=row.classList.contains('subitem-row')?Number(row.dataset.subindex):-1;
  showPopover({getBoundingClientRect:()=>({left:event.clientX,bottom:event.clientY})},popSubIndex>=0?subitemContextMenu():itemContextMenu());
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'){const trigger=popAnchor;closePopover();if(trigger?.dataset?.action==='item-reactions')trigger.focus();}if(!auth||!app.querySelector('.main')||document.querySelector('dialog[open]')||!$('#popover').hidden||/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName))return;if(e.key==='/'){e.preventDefault();$('#search')?.focus();}if(e.key==='n'){e.preventDefault();openEditor();}});
window.addEventListener('resize',()=>{
  if(updateReactionPicker.open){syncReactionMenu();return;}
  if(popAnchor?.isConnected && $('#popover daybook-emoji-picker'))positionPopover(popAnchor,$('#popover'));
  else closePopover();
});
document.addEventListener('visibilitychange',()=>{if(!document.hidden && auth){startLive();pollLive();}});
init();
