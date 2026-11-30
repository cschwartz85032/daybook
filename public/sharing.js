const editableBoard = id => ['owner','edit'].includes(listById(id)?.role);
const firstEditableBoard = () => data.lists.find(b => !b.deleted_at && editableBoard(b.id));
const editingHere = () => listById(view) ? editableBoard(view) : Boolean(firstEditableBoard());

function applyBoardPermissions() {
  const hide = (root, selectors) => root.querySelectorAll(selectors).forEach(el => { el.hidden=true; });
  if (!data.workspace_owner) hide(app,'[data-action="import"]');
  const readOnly = !editingHere();
  if (readOnly) hide(app,'.split-button,[data-action="new"],[data-action="add-group"],.kanban-add');
  for (const button of app.querySelectorAll('[data-action="calendar-add"]')) button.disabled=readOnly;
  for (const heading of app.querySelectorAll('[data-action="edit-board-name"],[data-action="edit-column-name"],[data-action="edit-group-name"]')) {
    const boardId = heading.dataset.listId || view;
    if (!editableBoard(boardId)) heading.disabled=true;
  }
  for (const group of app.querySelectorAll('.board-group')) {
    const info = renderedGroups[group.dataset.group];
    if (!editableBoard(info.defaults.list_id)) hide(group,'.group-add,.group-drag-handle,.group-more,.column-more,[data-action="add-column-menu"]');
    const select = group.querySelector('[data-select-group]');
    if (select && !info.tasks.some(t=>editableBoard(t.list_id))) select.disabled=true;
  }
  const tasks = new Map(data.tasks.map(t=>[t.id,t]));
  for (const row of app.querySelectorAll('.item-row,.subitem-panel-row,.kanban-card')) {
    if (editableBoard(tasks.get(row.dataset.id)?.list_id)) continue;
    hide(row,'.row-more,.subitem-quick-add,.item-drag-handle,[data-action="item-menu"],[data-action="restore"],[data-action="restore-archive"],[data-action="edit-subitem-status-labels"]');
    for (const field of row.querySelectorAll('input,select,.person-cell,.priority-pill')) field.disabled=true;
  }
}

function roleChoices(role, allowEdit, label) {
  return `<span class="share-role-choices" role="radiogroup" aria-label="${esc(label)}">${(allowEdit?['view','edit']:['view']).map(value=>
    `<label><input type="radio" name="role" value="${value}" ${role===value?'checked':''}><span>${value==='edit'?'Edit':'View'}</span></label>`).join('')}</span>`;
}
function sharingCheckbox(checked) {
  return `<label class="sharing-check"><input type="checkbox" name="sharing" ${checked?'checked':''}> Sharing Allowed</label>`;
}
function smsConfirmation() {
  const script=esc(data.sms_disclosure);
  return `<div class="sms-consent"><p>Read this to the recipient before sending a text.</p>
    <blockquote>${script}</blockquote>
    ${data.sms_program?'<p><a href="./sms/terms" target="_blank" rel="noopener">SMS terms</a> · <a href="./sms/privacy" target="_blank" rel="noopener">Privacy</a></p>':''}
    <label class="sharing-check"><input type="checkbox" name="sms_consent"> ${esc(data.sms_consent_notice)}</label></div>`;
}
function invitationUrl(boardId,id) {
  const url = new URL('./',location.href);
  url.searchParams.set('board',boardId);
  url.searchParams.set('invite',id);
  return url.href;
}
const isMobileContact=contact=>/^\+[1-9]\d{7,14}$/.test(contact);
function deliveryButtons(id,compact=false) {
  const button=(action,glyph,label)=>`<button class="${compact?'icon-button':'text-button'}" type="button" data-deliver="${action}" aria-label="${label}" title="${label}">${icon(glyph)}${compact?'':label}</button>`;
  return `<div class="invite-delivery" data-invitation="${esc(id)}">
    ${navigator.share ? button('share','upload','Share invitation') : ''}
    ${button('copy','link','Copy link')}</div>`;
}
function invitationDraft(board,id,contact,code) {
  const link=invitationUrl(board.id,id);
  const message=`You’re invited to ${board.name} on Daybook. `+(code
    ? `Open ${link} and enter setup code ${code} to choose your password. The code expires in 30 minutes.`
    : `Sign in to accept your invitation: ${link}`);
  const isPhone=isMobileContact(contact);
  const address=contact.split('@').map(encodeURIComponent).join('@');
  const target=isPhone ? 'sms:'+contact+'?body='+encodeURIComponent(message) :
    'mailto:'+address+'?subject='+encodeURIComponent('Daybook invitation')+'&body='+encodeURIComponent(message);
  return {target,message};
}
function setupDelivery(board,id,setup) {
  const {target,message}=invitationDraft(board,id,setup.contact,setup.code);
  return `<div class="account-delivery"><a class="primary" href="${esc(target)}">${isMobileContact(setup.contact)?'Text invitation':'Email invitation'}</a>
    <button class="secondary" type="button" data-copy-message="${esc(message)}">Copy invitation message</button>
    <details><summary>Send the code separately</summary><p>Send <strong>${esc(setup.code)}</strong> to ${esc(setup.contact)}. It expires in 30 minutes.</p></details></div>`;
}
function textStatus(sms) {
  const labels={unsent:'Text has not been sent.',submitting:'Submitting text…',accepted:'Text accepted by Twilio.',scheduled:'Text scheduled.',
    queued:'Text queued.',sending:'Sending text…',sent:'Text sent to carrier.',delivered:'Text delivered.',undelivered:'Text undelivered.',
    failed:'Text failed.',canceled:'Text canceled.',limited:'Text paused.',unknown:'Delivery unconfirmed. Check the status before resending.'};
  return [labels[sms.state],sms.reason].filter(Boolean).join(' ');
}
function emailStatus(state) {
  return {unsent:'Email has not been sent.',sending:'Submitting invitation email…',accepted:'Invitation email sent.',
    failed:'Email could not be sent. Use Resend to try again.',unknown:'Email submission unconfirmed. Use Resend if needed.'}[state];
}
function memberRow(person,owner) {
  const pending=person.state==='pending';
  const permission=person.role==='edit'?'Edit':'View';
  const phone=person.delivery_kind==='sms';
  const serverText=phone && (data.sms_enabled || data.server_sms_only);
  const serverEmail=Boolean(person.email);
  const paused=pending && serverText && !data.sms_enabled;
  const contact=serverText || serverEmail || (phone && isMobileContact(person.username)) || (person.delivery_kind==='email' && person.username.includes('@'));
  const ownerNeeded=pending && !serverText && !serverEmail && contact && person.needs_setup && (!owner || !data.manual_setup_allowed);
  const delivery=serverText?'text':serverEmail?'email':'draft';
  const removeLabel=pending?'Cancel invitation':'Remove access';
  return `<form class="share-person" data-member="${esc(person.id)}" aria-label="Manage ${esc(person.username)}">
    <div class="share-person-line"><div class="share-person-name">
      ${personAvatar(person.username)}
      <span class="share-identity"><strong>${esc(displayName(person.username))}</strong>
        <small>${displayName(person.username)!==person.username?esc(person.username)+' · ':''}${pending?'Pending invitation':'Invited by '+esc(displayName(person.inviter))}</small></span></div>
      <div class="share-row-controls">
        ${owner?roleChoices(person.role,true,'Permission for '+person.username)+sharingCheckbox(person.sharing):`<span class="share-role">${permission}</span>`}
        <div class="share-row-actions">
          ${pending && contact?`<button class="text-button" type="button" data-resend="${delivery}" ${serverText || ownerNeeded?'disabled':''}>${icon('repeat')}Resend</button>`:''}
          ${pending?deliveryButtons(person.id,true):''}
          ${owner?`<button class="icon-button danger" type="button" data-remove aria-label="${removeLabel}" title="${removeLabel}">${icon('trash')}</button>`:''}
        </div>
      </div></div>
    ${person.sms || paused?`<p class="share-status" data-text-status role="status">${esc([person.sms && textStatus(person.sms),paused && 'SMS is waiting for sender registration.'].filter(Boolean).join(' '))}</p>`:''}
    ${pending && phone && data.sms_enabled?smsConfirmation():''}
    ${serverEmail?`<p class="share-status" data-email-status role="status">${esc(emailStatus(person.email))}</p>`:''}
    ${ownerNeeded?'<p class="share-status">Share the invitation link so the recipient can set up their account.</p>':''}
    <div data-draft></div>
    <div class="form-error" role="alert"></div></form>`;
}
async function openSharing(board, issued, previousForm) {
  closePopover();
  const dialog = $('#share-dialog');
  const dismissed=()=>previousForm && (!dialog.open || !dialog.contains(previousForm));
  if (dismissed()) return;
  const people = await api(`lists/${board.id}/members`);
  if (dismissed() || !listById(board.id)?.sharing || listById(board.id).deleted_at) return;
  dialog.dataset.boardId=board.id;
  const owner = board.role === 'owner';
  dialog.innerHTML = `<div class="dialog-head"><div class="share-title-group"><span class="share-board-icon">${icon('board')}</span><div><h2 id="share-title">Share board</h2><p class="automation-subtitle">${esc(board.name)}</p></div></div>
    <button type="button" class="icon-button" aria-label="Close" data-dismiss>${icon('close')}</button></div>
    <div class="dialog-body"><form id="board-invite">
      <div class="share-fields"><label class="field">Email or mobile number<input name="contact" required maxlength="254" autocapitalize="none" autocorrect="off" spellcheck="false" autocomplete="off" placeholder="Enter an email or phone number"></label>
      <div class="field">Permission ${roleChoices('view',board.role!=='view','Invitation permission')}</div></div>
      <div data-mobile-delivery hidden>${data.sms_enabled?smsConfirmation():data.server_sms_only?'<p class="share-status">Text delivery is awaiting sender registration. You can save this invitation and send the text when delivery becomes available.</p>':''}</div>
      <div class="share-invite-actions">${owner?sharingCheckbox(false):''}<button class="primary" type="submit">${icon('plus')}Invite</button></div>
      <div class="form-error" role="alert"></div></form>
    ${issued?`<section class="invite-ready" data-issued="${esc(issued.id)}" role="status"><strong>Invitation for ${esc(issued.contact)}</strong>
      ${issued.email?`<p>${esc(emailStatus(issued.email))}</p>`:issued.sms?`<p>${esc(textStatus(issued.sms))}</p>`:issued.setup?setupDelivery(board,issued.id,issued.setup):issued.needs_setup?'<p>Share the invitation link so the recipient can set up their account.</p>':''}
      ${deliveryButtons(issued.id)}</section>`:''}
    ${owner || people.length?`<section class="share-people"><div class="automation-section-head"><h3>${owner?'People with access':'Your pending invitations'}</h3>
      ${data.sms_enabled && people.some(person=>person.sms)?'<button class="quiet-link" type="button" data-refresh-status>Refresh text status</button>':''}</div>
      ${owner?`<div class="share-person-line share-owner">${personAvatar(auth.username)}<strong>${esc(displayName(auth.username))}</strong><span class="share-role">Owner</span></div>`:''}
      ${people.map(person=>memberRow(person,owner)).join('')}
      </section>`:''}</div>`;
  if (!dialog.open) dialog.showModal();
  dialog.onclick=async event=>{
    const button=event.target.closest('[data-copy-message]');
    if (!button) return;
    try { await navigator.clipboard.writeText(button.dataset.copyMessage); notify('Invitation message copied.'); }
    catch { prompt('Copy invitation message',button.dataset.copyMessage); }
  };
  const error = $('#board-invite .form-error',dialog);
  const refreshStatus=$('[data-refresh-status]',dialog);
  if (refreshStatus) refreshStatus.onclick=()=>openSharing(board,undefined,invite).catch(e=>{ error.textContent=e.message; });
  $('[data-dismiss]',dialog).onclick = () => dialog.close();
  const invite = $('#board-invite',dialog);
  const mobileDelivery=$('[data-mobile-delivery]',invite);
  invite.elements.contact.oninput=()=>{
    const contact=invite.elements.contact.value.trim();
    mobileDelivery.hidden=!/^\+?[\d\s().-]+$/.test(contact);
    const consent=invite.elements.sms_consent;
    if (consent) { consent.checked=false; consent.required=!mobileDelivery.hidden; }
  };
  invite.onsubmit = async event => {
    event.preventDefault();
    const submit = $('button[type=submit]',invite);
    submit.disabled = true;
    try {
      const contact = invite.elements.contact.value.trim();
      const result = await api(`lists/${board.id}/members`,'POST',{contact,role:invite.elements.role.value,sharing:!!invite.elements.sharing?.checked,sms_consent:!!invite.elements.sms_consent?.checked});
      await openSharing(board,{contact,...result},invite);
    } catch (e) {
      error.textContent=e.message+(e.status===409 && people.some(person=>person.state==='pending')?' Use the existing row to manage or resend a pending invitation.':'');
      submit.disabled=false;
    }
  };
  for (const form of dialog.querySelectorAll('[data-member]')) {
    const person = people.find(p=>p.id===form.dataset.member);
    const path=`lists/${board.id}/members/${person.id}`;
    const rowError=$('.form-error',form);
    const resend=$('[data-resend]',form);
    const consent=form.elements.sms_consent;
    form.onsubmit=event=>event.preventDefault();
    if (consent) consent.onchange=()=>{resend.disabled=!consent.checked;};
    if (resend) resend.onclick=async()=>{
      resend.disabled=true;
      if (consent) consent.disabled=true;
      rowError.textContent='';
      try {
        if (resend.dataset.resend==='text') {
          const status=await api(path+'/text','POST',{sms_consent:consent.checked});
          $('[data-text-status]',form).textContent=textStatus(status);
        } else if (resend.dataset.resend==='email') {
          const {email}=await api(path+'/email','POST',{});
          $('[data-email-status]',form).textContent=emailStatus(email);
        } else {
          const setup=person.needs_setup?await api(path+'/setup-code','POST',{}):null;
          const draft=invitationDraft(board,person.id,person.username,setup?.code);
          const channel=isMobileContact(person.username)?'text':'email';
          $('[data-draft]',form).innerHTML=`<div class="account-delivery"><a class="quiet-link" href="${esc(draft.target)}">Open ${channel} draft</a>
            <button class="quiet-link" type="button" data-copy-message="${esc(draft.message)}">Copy invitation message</button></div>`;
          $('a', $('[data-draft]',form)).click();
        }
        if (issued?.id===person.id) $('.invite-ready',dialog)?.remove();
      } catch (e) { rowError.textContent=e.message; }
      finally {
        if (consent) { consent.checked=false; consent.disabled=false; }
        resend.disabled=resend.dataset.resend==='text';
      }
    };
    if (!owner) continue;
    async function change(changes) {
      rowError.textContent='';
      const result=await api(path,'PATCH',changes);
      for (const id of result.removed_ids) {
        const removed=dialog.querySelector(`[data-member="${CSS.escape(id)}"]`);
        if (removed?.contains(document.activeElement)) invite.elements.contact.focus();
        removed?.remove();
        if (issued?.id===id) $('.invite-ready',dialog)?.remove();
      }
    }
    form.onchange=async event=>{
      const field=event.target;
      if (!['role','sharing'].includes(field.name)) return;
      const isRole=field.name==='role';
      const value=isRole?field.value:field.checked;
      const group=form.querySelectorAll(`[name="${field.name}"]`);
      group.forEach(control=>control.disabled=true);
      try {
        await change({[field.name]:value});
        person[field.name]=value;
        notify('Permissions saved.');
      } catch (e) {
        if (isRole) form.elements.role.value=person.role;
        else field.checked=Boolean(person.sharing);
        rowError.textContent=e.message;
      } finally { group.forEach(control=>control.disabled=false); }
    };
    const remove=$('[data-remove]',form);
    remove.onclick=async()=>{
      remove.disabled=true;
      try { await change({remove:true}); notify(person.state==='pending'?'Invitation canceled.':'Access removed.'); }
      catch (e) { rowError.textContent=e.message; remove.disabled=false; }
    };
  }
  for (const button of dialog.querySelectorAll('[data-deliver]')) {
    button.onclick = async () => {
      const url = invitationUrl(board.id,button.closest('[data-invitation]').dataset.invitation);
      try {
        if (button.dataset.deliver==='share') await navigator.share({title:board.name,url});
        else if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(url); notify('Invitation link copied.'); }
        else prompt('Copy invitation link',url);
      } catch (e) { if (e.name!=='AbortError') prompt('Copy invitation link',url); }
    };
  }
  if (issued) $('.invite-ready a,.invite-ready button',dialog)?.focus();
}

function openInvitation(invite) {
  const permission = invite.role==='edit'?'Edit':'View';
  infoDialog('Board invitation',`<p><strong>${esc(invite.inviter)}</strong> invited you to <strong>${esc(invite.name)}</strong>.</p>
    <p>Permission · ${permission}${invite.sharing?' · Sharing Allowed':''}</p>
    <button class="primary" id="accept-board">Accept invitation</button><div class="form-error" role="alert"></div>`);
  $('#accept-board',small).onclick = async event => {
    const button = event.currentTarget;
    button.disabled = true;
    try {
      const {list_id} = await api(`invitations/${invite.id}/accept`,'POST',{});
      await refresh(false);
      small.close();
      navigate(list_id);
    } catch (e) { $('.form-error',small).textContent=e.message; button.disabled=false; }
  };
}

function openRequestedContent() {
  const query = new URLSearchParams(location.search);
  if (data.first_board_columns) { showFirstBoard(); return; }
  const invitation = data.invitations.find(i=>i.id===query.get('invite'));
  const requestedBoard=listById(query.get('board'));
  const task=data.tasks.find(t=>t.id===query.get('item'));
  const board=task ? listById(task.list_id) : requestedBoard;
  const available=board && !board.deleted_at;
  const keepInvite=query.has('invite') && (invitation || !available);
  const target=available && !keepInvite ? board.id : data.last_board_id || 'all';
  navigate(target,{preserveLink:Boolean(keepInvite || task),remember:Boolean(available && !keepInvite)});
  if (invitation) { openInvitation(invitation); return; }
  if (query.has('board') && (!requestedBoard || requestedBoard.deleted_at)) {
    if (query.has('invite')) {
      infoDialog('Board invitation',`<p>This invitation is unavailable to ${esc(auth.username)}.</p><button class="secondary" id="switch-invite-account">Use another account</button>`);
      $('#switch-invite-account',small).onclick=async()=>{
        try { await api('logout','POST',{}); auth=null; clearLiveSession(); small.close(); await showSignInOrSetup(); } catch (e) { handleError(e); }
      };
    } else notify('Board unavailable for this account.');
  }
  if (query.has('item')) {
    if (task) openEditor(task);
    else notify('Item unavailable for this account.');
  }
}

async function showSignInOrSetup() {
  renderLogin();
  if (new URLSearchParams(location.search).has('signup')) { openSignup(); return; }
  const id=new URLSearchParams(location.search).get('invite');
  if (!id || !/^[a-z0-9-]{1,80}$/i.test(id)) return;
  const {needs_setup,public_signup}=await api(`invitations/${id}/entry`);
  if (!needs_setup || !$('#login-form')) return;
  $('.login-main').innerHTML=`<form id="setup-account" class="login-form"><h2>Set up your Daybook account</h2>
    <p>Use the contact and setup code from your invitation.</p>
    <label class="field">Email or mobile number<input name="contact" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="254" required></label>
    <label class="field">Setup code<input name="code" autocomplete="one-time-code" autocapitalize="characters" maxlength="32" required></label>
    <label class="field">Choose a password<input name="password" type="password" minlength="14" maxlength="1024" autocomplete="new-password" required></label>
    <small>Use at least 14 characters.</small><div class="form-error" role="alert"></div>
    <button class="primary" type="submit">Create account and open board</button>${public_signup?'<button type="button" class="quiet-link signup-link" id="verify-invite-contact">Verify my email or mobile number</button>':''}<button type="button" class="quiet-link signup-link" id="existing-signin">Sign in to an existing account</button></form>`;
  if (public_signup) $('#verify-invite-contact').onclick=openSignup;
  $('#existing-signin').onclick=renderLogin;
  const form=$('#setup-account');
  form.elements.contact.focus();
  form.onsubmit=async e=>{
    e.preventDefault();
    const submit=$('[type=submit]',form);
    submit.disabled=true;
    try {
      const result=await api(`invitations/${id}/activate`,'POST',Object.fromEntries(new FormData(form)));
      auth={username:result.username,csrf:result.csrf};
      await refresh(false);
      navigate(result.list_id);
    } catch (error) { $('.form-error',form).textContent=error.message; submit.disabled=false; }
  };
}
