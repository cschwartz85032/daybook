const accountDialog=document.querySelector('#account-dialog');

async function openAccountSettings() {
  closePopover();
  const actor=auth,dialog=accountDialog,instance=Symbol();
  dialog.accountInstance=instance;
  let account,photo,section='profile';
  const errorBox='<div class="form-error" role="alert"></div>';
  const passwordField='<label class="field">Current password<input name="current_password" type="password" required maxlength="1024" autocomplete="current-password"></label>';
  const active=()=>dialog.open && auth===actor && dialog.accountInstance===instance;

  function frame(content,focusSelector) {
    dialog.innerHTML=`<div class="dialog-head"><div class="share-title-group"><span class="share-board-icon">${icon('person')}</span><h2 id="account-heading">Account settings</h2></div>
      <button type="button" class="icon-button" data-dismiss aria-label="Close account settings">${icon('close')}</button></div>
      <nav class="account-tabs" aria-label="Account settings">${[['profile','Profile'],['signin','Sign-in & security']].map(([key,label])=>
        `<button type="button" data-section="${key}" ${section===key?'aria-current="page"':''}>${label}</button>`).join('')}</nav>
      <div class="dialog-body account-body">${content}</div>`;
    $('[data-dismiss]',dialog).onclick=()=>dialog.close();
    for (const button of dialog.querySelectorAll('[data-section]')) button.onclick=()=>{if(account) showSection(button.dataset.section);};
    if (focusSelector) $(focusSelector,dialog)?.focus();
  }
  function showSection(value) {
    section=value;
    if (value==='profile') showProfile(); else showSignin();
  }
  function actions(label,{danger=false}={}) {
    return errorBox+`<div class="account-actions"><button type="button" class="secondary" data-cancel>Cancel</button>
      <button class="${danger?'account-delete-button':'primary'}" type="submit">${esc(label)}</button></div>`;
  }
  function bindSubmit(fn,cancel=()=>showSection(section)) {
    const form=$('form',dialog),button=$('[type="submit"]',form);
    $('[data-cancel]',form).onclick=cancel;
    form.onsubmit=async e=>{
      e.preventDefault();if (button.disabled) return;
      button.disabled=true;
      const error=$('.form-error',form);error.textContent='';
      try { await fn(form); }
      catch(e) { if(e.status===401) handleError(e);else if(active() && form.isConnected) error.textContent=e.message; }
      finally {button.disabled=false;}
    };
  }
  async function saved(next,msg,form) {
    if (auth!==actor) return;
    account=next;auth.username=next.username;
    await refresh();
    if (active() && form.isConnected) showSection(section);
    notify(msg);
  }
  function field(label,name,value,max,autocomplete,options='') {
    return `<label class="field">${label}<input name="${name}" value="${esc(value)}" maxlength="${max}" autocomplete="${autocomplete}" ${options}></label>`;
  }
  function showProfile() {
    photo=undefined;
    const a=account.address;
    frame(`<form><div class="account-photo-row"><span data-preview>${personAvatar(account.username,'profile-avatar')}</span>
      <button type="button" class="secondary" data-photo>${icon('camera')}Change photo</button>
      <input type="file" name="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
      <button type="button" class="quiet-link" data-clear ${account.avatar?'':'hidden'}>Remove photo</button></div>
      ${field('Display name','name',account.name,100,'name','placeholder="Your name"')}
      <p class="account-hint">Board members see your name and photo.</p>
      <h3>Mailing address</h3><p class="account-hint">Only you can see this address.</p>
      ${field('Street address','line1',a.line1,160,'address-line1')}
      ${field('Apartment, suite, etc.','line2',a.line2,160,'address-line2')}
      <div class="dialog-grid">${field('City','city',a.city,100,'address-level2')}${field('State or region','region',a.region,100,'address-level1')}
      ${field('Postal code','postal',a.postal,24,'postal-code')}${field('Country','country',a.country,100,'country-name')}</div>
      ${actions('Save changes')}</form>`);
    const form=$('form',dialog),preview=$('[data-preview]',form),clear=$('[data-clear]',form),file=form.elements.file;
    let selection=0;
    const resetPreview=()=>{const badge=$('.avatar',preview);badge.querySelector('img')?.remove();};
    clear.onclick=()=>{selection++;photo=null;file.value='';resetPreview();clear.hidden=true;$('[type=submit]',form).disabled=false;};
    $('[data-photo]',form).onclick=()=>file.click();
    file.onchange=async()=>{
      const chosen=file.files[0];if (!chosen) return;
      const attempt=++selection,submit=$('[type="submit"]',form),error=$('.form-error',form);
      submit.disabled=true;error.textContent='';
      try {
        if (!['image/jpeg','image/png','image/webp','image/gif'].includes(chosen.type) || chosen.size>10*1024*1024) throw new Error('Choose a PNG, JPEG, WebP, or GIF up to 10 MB.');
        const bitmap=await createImageBitmap(chosen);
        const side=Math.min(bitmap.width,bitmap.height),canvas=document.createElement('canvas');
        canvas.width=canvas.height=128;
        const ctx=canvas.getContext('2d',{willReadFrequently:true});
        try { ctx.drawImage(bitmap,(bitmap.width-side)/2,(bitmap.height-side)/2,side,side,0,0,128,128); } finally {bitmap.close();}
        if (!form.isConnected || attempt!==selection) return;
        const pixels=ctx.getImageData(0,0,128,128).data;
        let raw='';
        for (let i=0;i<pixels.length;i+=8192) raw+=String.fromCharCode(...pixels.subarray(i,i+8192));
        photo=btoa(raw);resetPreview();
        const img=document.createElement('img');img.src=canvas.toDataURL();img.alt='';
        $('.avatar',preview).append(img);clear.hidden=false;
      } catch(e) {if(attempt===selection) error.textContent=e instanceof Error && e.message.startsWith('Choose')?e.message:'This image could not be opened. Choose another photo.';}
      finally {if(attempt===selection) submit.disabled=false;}
    };
    bindSubmit(async f=>{
      const values=Object.fromEntries(new FormData(f));
      const {name,file:ignored,...address}=values;
      await saved(await api('account','PATCH',{name,address,avatar:photo,version:account.version}),'Profile saved.',f);
    },()=>dialog.close());
  }

  function showSignin() {
    const control=(key,label,value,action='Change')=>`<div class="account-setting"><div><strong>${label}</strong><span>${esc(value)}</span></div>
      <button type="button" class="secondary" data-edit="${key}" aria-label="${action} ${label.toLowerCase()}">${action}</button></div>`;
    const contact=(kind,label)=>{
      const c=account.contacts.find(c=>c.kind===kind);
      return control(kind,label,c?c.address+(c.verified_at?' · Verified':' · Unverified'):'',c?'Manage':'Add');
    };
    frame(`${control('username','Username',account.username)}${contact('email','Email address')}${contact('sms','Mobile number')}
      ${control('password','Password','')}<div class="account-setting account-danger"><div><strong>Delete account</strong>
      <span>Review your boards and permanently delete your account.</span></div><button type="button" class="secondary danger" data-delete>Delete account</button></div>`);
    for (const button of dialog.querySelectorAll('[data-edit]')) button.onclick=()=>{
      const key=button.dataset.edit;
      if (key==='email' || key==='sms') editContact(key);else editCredential(key);
    };
    $('[data-delete]',dialog).onclick=loadDeletion;
  }
  function editCredential(kind) {
    const pass=kind==='password';
    frame(`<form><h3>Change ${kind}</h3>${pass?'<label class="field">New password<input name="password" type="password" minlength="14" maxlength="1024" autocomplete="new-password" required></label><p class="account-hint">Use at least 14 characters. Other sessions will be signed out.</p>':
      field('New username','username',account.username,254,'username','required autocapitalize="none" spellcheck="false"')}
      ${passwordField}${actions('Save '+kind)}</form>`,'form input');
    bindSubmit(async form=>saved(await api('account/'+kind,'POST',Object.fromEntries(new FormData(form))),pass?'Password changed.':'Username changed.',form));
  }
  function editContact(kind,value,action='request') {
    const sms=kind==='sms',label=sms?'mobile number':'email address',existing=account.contacts.find(c=>c.kind===kind);
    frame(`<form><h3>${existing?'Manage':'Add'} ${label}</h3>
      ${field(sms?'Mobile number':'Email address','contact',value??existing?.address,254,sms?'tel':'email',`type="${sms?'tel':'email'}" required`)}
      <p class="account-hint">Enter the six-digit code we send to verify this ${label}.</p>
      ${passwordField}${sms?signupSmsPermission('request'):''}${actions(action==='resend'?'Resend code':'Send code')}
      ${existing?`<button type="button" class="quiet-link danger" data-remove>Remove ${label}</button>`:''}</form>`,'[name=contact]');
    const remove=$('[data-remove]',dialog);
    if (remove && existing.address.toLowerCase()===account.username.toLowerCase()) {
      remove.textContent='Change username to remove this contact';
      remove.onclick=()=>editCredential('username');
    } else if (remove) remove.onclick=()=>{
      frame(`<form><h3>Remove ${label}</h3><p>Remove ${esc(existing.address)} from your sign-in contacts?</p>
        ${passwordField}${actions('Remove '+label,{danger:true})}</form>`,'[name=current_password]');
      bindSubmit(async f=>saved(await api('account/contact/remove','POST',{kind,current_password:f.elements.current_password.value}),'Contact removed.',f));
    };
    bindSubmit(async f=>{
      const contact=f.elements.contact.value.trim();
      const result=await api('account/contact/start','POST',{contact,kind,current_password:f.elements.current_password.value,...(sms?signupTextRequest(f,action):{})});
      if (active() && f.isConnected) verifyContact(kind,contact,result.challenge);
    });
  }
  function verifyContact(kind,contact,challenge) {
    frame(`<form><h3>Verify ${kind==='sms'?'mobile number':'email address'}</h3><p>Enter the six-digit code sent to <strong>${esc(contact)}</strong>. It expires in 10 minutes.</p>
      <label class="field">Verification code<input name="code" autocomplete="one-time-code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" required></label>
      ${actions('Verify and save')}<button type="button" class="quiet-link" data-resend>Request another code</button></form>`,'[name=code]');
    $('[data-resend]',dialog).onclick=()=>editContact(kind,contact,'resend');
    bindSubmit(async f=>saved(await api('account/contact/verify','POST',{challenge,code:f.elements.code.value}),'Contact verified and saved.',f));
  }
  async function loadDeletion() {
    const body=$('.account-body',dialog);
    try {
      const plan=await api('account/deletion');
      if (!active() || !body.isConnected) return;
      const title=b=>esc(b.name)+(b.deleted_at?' (in Trash)':'');
      frame(`<form><h3>Delete account</h3><p>Deleting your account permanently removes your profile and signs you out everywhere. Comments on surviving boards will show “Deleted member”. SMS consent records are retained.</p>
        ${plan.shared.length?'<h3>Shared boards you own</h3><p>For each board, choose a new owner or permanently delete it and its contents.</p>':''}
        ${plan.shared.map(b=>`<label class="field">${title(b)}<select data-board="${esc(b.id)}" required><option value="">Choose what happens</option>
          ${b.successors.map(m=>`<option value="${esc(m.id)}">Transfer to ${esc(m.name)}${m.name!==m.username?' ('+esc(m.username)+')':''}</option>`).join('')}
          <option value="delete">Delete this board</option></select></label>`).join('')}
        ${plan.personal.length?`<details class="account-board-list" open><summary>Personal boards to delete (${plan.personal.length})</summary><ul>${plan.personal.map(b=>'<li>'+title(b)+'</li>').join('')}</ul></details>`:''}
        ${plan.workspace_owner?'<p class="account-hint">You are the installation owner. A server operator can assign this role after you leave.</p>':''}
        ${passwordField}${actions('Delete account',{danger:true})}<button type="button" class="quiet-link" data-reload hidden>Review updated board choices</button></form>`);
      const reload=$('[data-reload]',dialog);reload.onclick=loadDeletion;
      bindSubmit(async f=>{
        const boards=Object.fromEntries([...f.querySelectorAll('[data-board]')].map(el=>[el.dataset.board,el.value]));
        try {await api('account/delete','POST',{token:plan.token,boards,current_password:f.elements.current_password.value});}
        catch(e) {if(e.status===409) reload.hidden=false;throw e;}
        if (actor===auth) {auth=null;setBoardUrl(null);renderLogin();notify('Your account was deleted.');}
      });
    } catch(e) {handleError(e);}
  }
  frame('<p role="status">Loading account…</p>');
  dialog.onclose=()=>{if (!dialog.open) {dialog.replaceChildren();dialog.onclose=null;}};
  if (!dialog.open) dialog.showModal();
  const loading=$('.account-body',dialog);
  try {
    account=await api('account');
    if (active() && loading.isConnected) showProfile();
  } catch(e) {if (active()) {dialog.close();handleError(e);}}
}
