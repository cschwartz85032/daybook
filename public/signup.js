const signupStorage='daybook-pending-signup';

function rememberSignup(pending) {
  try {
    if (pending) sessionStorage.setItem(signupStorage,JSON.stringify(pending));
    else sessionStorage.removeItem(signupStorage);
  } catch {}
}

function signupUrl(open) {
  const url=new URL(location.href);
  if (open) url.searchParams.set('signup',''); else url.searchParams.delete('signup');
  history.replaceState(null,'',url);
}

function signupSignIn() {
  rememberSignup(null);
  signupUrl(false);
  renderLogin();
}

function openSignup() {
  signupUrl(true);
  let pending;
  try { pending=JSON.parse(sessionStorage.getItem(signupStorage)); } catch {}
  if (pending?.challenge && pending.sent>Date.now()-600000) showSignupCode(pending);
  else showSignupContact();
}

function signupSmsPermission(action) {
  const required=action==='request'?' required':'';
  return `<div class="signup-sms-permission">
    <label class="signup-consent"><input name="consent" type="checkbox"${required}><span>${esc(signupSmsNotice.text)}</span></label>
    <div class="signup-policy-links"><a href="./${esc(signupSmsNotice.terms)}" target="_blank" rel="noopener">SMS terms</a>
      <a href="./${esc(signupSmsNotice.privacy)}" target="_blank" rel="noopener">Privacy policy</a></div></div>`;
}

function signupTextRequest(form,action) {
  return {sms_consent:form.elements.consent.checked,sms_notice_version:signupSmsNotice.version,sms_consent_action:action};
}

function showSignupContact(method='email',value='') {
  rememberSignup(null);
  const sms=method==='sms';
  const main=$('.login-main');
  main.innerHTML=`<form class="login-form" id="signup-contact">
    <h2>Create an account</h2>
    <p>Choose where to receive your verification code.</p>
    <div class="signup-methods" role="group" aria-label="Signup method">
      <button type="button" data-method="email" aria-pressed="${!sms}">Email</button>
      <button type="button" data-method="sms" aria-pressed="${sms}">Mobile number</button>
    </div>
    <label class="field">${sms?'Mobile number':'Email address'}<input name="contact" type="${sms?'tel':'email'}" autocomplete="${sms?'tel':'email'}" autocapitalize="none" spellcheck="false" maxlength="254" value="${esc(value)}" required></label>
    ${sms?'<small>Include the country code for numbers outside the US or Canada.</small>'+signupSmsPermission('request'):''}
    <div class="form-error" role="alert"></div>
    <button type="submit" class="primary">Send verification code</button>
    <button type="button" class="quiet-link signup-link" data-signin>Back to sign in</button>
  </form>`;
  const form=$('#signup-contact');
  form.elements.contact.focus();
  $('[data-signin]',form).onclick=signupSignIn;
  for (const b of form.querySelectorAll('[data-method]')) b.onclick=()=>{if(b.dataset.method!==method)showSignupContact(b.dataset.method);};
  form.onsubmit=async event=>{
    event.preventDefault();
    const contact=form.elements.contact.value.trim();
    if (sms && contact.includes('@')) { $('.form-error',form).textContent='Enter a mobile number.'; return; }
    const submit=$('[type=submit]',form);
    submit.disabled=true;
    try {
      const {challenge}=await api('signup/start','POST',{contact,...(sms?signupTextRequest(form,'request'):{})});
      if (form.isConnected) showSignupCode({challenge,contact,method,sent:Date.now()});
    } catch(error) { $('.form-error',form).textContent=error.message; }
    finally { submit.disabled=false; }
  };
}

function showSignupCode(pending) {
  rememberSignup(pending);
  const sms=pending.method==='sms';
  const main=$('.login-main');
  main.innerHTML=`<form class="login-form" id="signup-code">
    <h2>${pending.method==='sms'?'Check your texts':'Check your email'}</h2>
    <p>Enter the six-digit code sent to <strong>${esc(pending.contact)}</strong>. Your code expires in 10 minutes.</p>
    <label class="field">Verification code<input name="code" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required></label>
    <label class="field">Choose a password<input name="password" type="password" autocomplete="new-password" minlength="14" maxlength="1024" aria-describedby="signup-password-hint" required></label>
    <small id="signup-password-hint">Use at least 14 characters.</small>
    <div class="form-error" role="alert"></div>
    <button class="primary" type="submit">Create account</button>
    ${sms?'<fieldset class="signup-resend"><legend>Request another text</legend>'+signupSmsPermission('resend'):''}
    <div class="signup-links"><button id="resend-code" type="button" class="quiet-link">Resend code</button><button id="change-contact" type="button" class="quiet-link">Change ${pending.method==='sms'?'number':'email'}</button></div>
    <div role="status" class="hint" id="resend-status"></div>${sms?'</fieldset>':''}
    <button type="button" class="quiet-link signup-link" data-signin>Back to sign in</button>
  </form>`;
  const form=$('#signup-code'),submit=$('[type=submit]',form),resend=$('#resend-code'),errorBox=$('.form-error',form);
  form.elements.code.focus();
  let timer;
  function updateResend() {
    clearTimeout(timer);
    const delay=Math.max(0,pending.sent+60000-Date.now());
    resend.disabled=submit.disabled || delay>0 || (sms && !form.elements.consent.checked);
    if (delay) timer=setTimeout(()=>{if (form.isConnected) { updateResend(); $('#resend-status',form).textContent=''; }},delay);
  }
  if (pending.sent+60000>Date.now()) $('#resend-status',form).textContent='You can request another code in a minute.';
  if (sms) form.elements.consent.onchange=updateResend;
  updateResend();
  $('[data-signin]',form).onclick=signupSignIn;
  $('#change-contact').onclick=()=>showSignupContact(pending.method,pending.contact);
  resend.onclick=async()=>{
    resend.disabled=true; submit.disabled=true;
    errorBox.textContent='';
    try {
      const {challenge}=await api('signup/start','POST',{contact:pending.contact,...(sms?signupTextRequest(form,'resend'):{})});
      if (!form.isConnected) return;
      pending={...pending,challenge,sent:Date.now()}; rememberSignup(pending);
      if (sms) form.elements.consent.checked=false;
      form.elements.code.value=''; form.elements.code.focus();
      $('#resend-status',form).textContent='A new code was sent.';
    } catch(error) { errorBox.textContent=error.message; }
    finally { submit.disabled=false; if (form.isConnected) updateResend(); }
  };
  form.onsubmit=async event=>{
    event.preventDefault();
    submit.disabled=true; resend.disabled=true; errorBox.textContent='';
    try {
      const result=await api('signup/verify','POST',{challenge:pending.challenge,code:form.elements.code.value,password:form.elements.password.value});
      auth=result;rememberSignup(null);signupUrl(false);
      await refresh(false); openRequestedContent();
    } catch(error) {
      errorBox.textContent=error.message;
      if (auth) { await init(); return; }
      submit.disabled=false;updateResend();
    }
  };
}

function showFirstBoard() {
  const options=data.first_board_columns;
  let name='', step=1;
  const selected=new Set(options.filter(c=>c.selected).map(c=>c.key));
  app.innerHTML=`<div class="first-board-page"><header class="brand">${brand()}</header>
    <main class="first-board-setup"><form id="first-board" class="login-form"></form>
    <section class="preview-pane" aria-label="Board preview">
      <div class="board-preview"><small>Board preview</small><h2></h2><div class="preview-tab">${icon('board')} Main Table</div>
      <div class="preview-content"><strong>Items</strong><div class="preview-scroll"><table></table></div></div></div>
    </section></main></div>`;
  const form=$('#first-board');
  function preview() {
    $('.board-preview h2').textContent=name.trim() || 'My first board';
    const visible=options.filter(c=>selected.has(c.key));
    const cells={person:icon('person'),status:'<span class="preview-status">Not started</span>',date:'—',priority:'—',repeat:'—',board:esc(name.trim()||'My first board'),quantity:'—',text:'',reactions:''};
    $('.board-preview table').innerHTML=`<thead><tr><th>Item</th>${visible.map(c=>'<th>'+esc(c.name)+'</th>').join('')}</tr></thead>
      <tbody><tr><td><span class="preview-placeholder"></span></td>${visible.map(c=>'<td>'+cells[c.key]+'</td>').join('')}</tr>
      <tr><td colspan="${1+visible.length}">＋ Add item</td></tr></tbody>`;
  }
  async function finish(columns) {
    const buttons=[...form.querySelectorAll('button')]; buttons.forEach(b=>b.disabled=true);
    try {
      const result=await api('signup/first-board','POST',{name:name.trim()||'My first board',columns});
      await refresh(false);
      if(new URLSearchParams(location.search).has('invite')) openRequestedContent();
      else navigate(result.list_id||'all');
    } catch(error) { $('.form-error',form).textContent=error.message; buttons.forEach(b=>b.disabled=false); }
  }
  function draw() {
    form.innerHTML=step===1?`<h2>Name your first board</h2><p>Start a private board for a project or list. You can invite people later.</p>
      <label class="field">Board name<input name="name" maxlength="80" autocomplete="off" placeholder="My first board" value="${esc(name)}"></label>
      <div class="form-error" role="alert"></div><button class="primary" type="submit">Continue ${icon('arrow')}</button>
      <button class="quiet-link signup-link" type="button" data-skip>Use default board</button>`:
      `<h2>Choose your columns</h2><p>Pick what you want to track. You can change the columns on your board later.</p>
      <fieldset class="first-columns"><legend>Board columns</legend>${options.map(c=>`<label><input type="checkbox" value="${esc(c.key)}" ${selected.has(c.key)?'checked':''}>${esc(c.name)}</label>`).join('')}</fieldset>
      <div class="form-error" role="alert"></div><button class="primary" type="submit">Create board</button>
      <div class="signup-links"><button type="button" class="quiet-link" data-back>Back</button><button type="button" class="quiet-link" data-skip>Skip column setup</button></div>`;
    if(step===1) {
      form.elements.name.oninput=()=>{name=form.elements.name.value;preview();};
      form.elements.name.focus();
    } else {
      $('[data-back]',form).onclick=()=>{step=1;draw();};
      for(const box of form.querySelectorAll('input')) box.onchange=()=>{if(box.checked)selected.add(box.value);else selected.delete(box.value);preview();};
      $('input',form).focus();
    }
    $('[data-skip]',form).onclick=()=>finish(options.filter(c=>c.selected).map(c=>c.key));
    form.onsubmit=e=>{e.preventDefault();if(step===1){step=2;draw();}else finish([...selected]);};
    preview();
  }
  draw();
}

