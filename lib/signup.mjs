import {randomInt,randomUUID,timingSafeEqual} from 'node:crypto';
import {digest,passwordHash,token} from './auth.mjs';
import {signupSmsNotice} from './signup-consent.mjs';
import {contactAccount,canonicalContact,linkVerifiedContact,renameIdentity} from './account-identity.mjs';
import {contactAddress} from './contact.mjs';
import {InputError} from './store.mjs';
import {saveAccountSettings} from './account.mjs';

const minute=60_000;
const invalid=()=>new InputError('That verification code is incorrect or expired. Check the code or request another.');
const unavailable=()=>new InputError('Code delivery is temporarily unavailable. Try again or use another verification method.',503);

export function publicSignup(store,{mailer,verifier,limit,newSession}) {
  const throttle=(key,max)=>limit('signup:'+key,max,'Too many verification requests. Try again in 15 minutes.');
  async function start(input,ip,auth=null) {
    const contact=contactAddress(input.contact);
    if (!contact) throw new InputError('Enter an email address or a mobile number with its country code.');
    const {address,kind}=contact;
    if (auth) {
      const existing=contactAccount(store,address);
      if (existing && existing.id!==auth.user_id && !store.get('SELECT 1 FROM pending_accounts WHERE user_id=?',existing.id)) throw new InputError('That contact is already in use.',409);
    }
    if (auth && input.kind && input.kind!==kind) throw new InputError('Enter the contact type you selected.');
    const sms=kind==='sms';
    if (sms && input.sms_consent!==true) throw new InputError('Confirm you want Daybook to text you a verification code.');
    if (sms && input.sms_notice_version!==signupSmsNotice.version)
      throw new InputError('Reload the page to review the current SMS consent notice.',409);
    if (sms && !['request','resend'].includes(input.sms_consent_action))
      throw new InputError('Choose whether to request or resend a verification text.');
    if (sms?!verifier:!mailer) throw unavailable();
    const now=Date.now(), challenge=token(), id=digest(challenge);
    store.transaction(()=>{
      store.run('DELETE FROM signup_challenges WHERE expires<=?',now);
      store.run('DELETE FROM login_attempts WHERE reset_at<=?',now);
      if (store.get('SELECT 1 FROM signup_challenges WHERE contact=? AND created>?',address,now-minute))
        throw new InputError('Wait one minute before requesting another code.',429);
      throttle('ip:'+digest(ip),12);
      throttle('contact:'+digest(address),4);
      throttle('send:'+kind,sms?75:250);
      if (sms) store.run(`INSERT INTO signup_sms_consents(phone,consented_at,action,notice_version,notice_text,purpose)
        VALUES(?,?,?,?,?,?)`,address,now,input.sms_consent_action,signupSmsNotice.version,signupSmsNotice.text,auth?'account':'signup');
      store.run('INSERT INTO signup_challenges(id,contact,created,expires,account_id,session_hash) VALUES(?,?,?,?,?,?)',id,address,now,now+10*minute,auth?.user_id??null,auth?.token_hash??null);
    });
    let proof;
    try {
      if (sms) proof=await verifier.start(address);
      else {
        const code=String(randomInt(1_000_000)).padStart(6,'0');
        proof=digest(challenge+code);
        await mailer.send({to:address,subject:'Your Daybook verification code',body:code+' is your Daybook '+(auth?'contact verification':'signup')+' code. It expires in 10 minutes. If you didn’t request this code, you can ignore this email.'});
      }
    } catch {
      store.run('DELETE FROM signup_challenges WHERE id=?',id);
      throw unavailable();
    }
    store.transaction(()=>{
      if (!store.run('UPDATE signup_challenges SET proof=? WHERE id=?',proof,id).changes) throw invalid();
      store.run('DELETE FROM signup_challenges WHERE contact=? AND created<?',address,now);
    });
    return {challenge};
  }

  async function verify(input,ip,auth) {
    if (typeof input.challenge!=='string' || input.challenge.length!==43 || typeof input.code!=='string' || !/^\d{6}$/.test(input.code)) throw invalid();
    throttle('check:'+digest(ip),35);
    const id=digest(input.challenge);
    const row=store.get(`UPDATE signup_challenges SET attempts=attempts+1
      WHERE id=? AND expires>? AND proof IS NOT NULL AND attempts<5 AND account_id IS ? AND session_hash IS ? RETURNING contact,proof`,id,Date.now(),auth?.user_id??null,auth?.token_hash??null);
    if (!row) throw invalid();
    const codeHash=digest(input.challenge+input.code);
    const approved=auth && row.proof.startsWith('approved:');
    let valid;
    if (contactAddress(row.contact).kind==='sms' && !approved) {
      if (!verifier) throw unavailable();
      try { valid=await verifier.check(row.proof,input.code); }
      catch { throw new InputError('Text verification is temporarily unavailable. Try again shortly.',503); }
      // The provider consumes an approved code. Keep its proof on this session's challenge
      // so correcting a rejected profile edit can finish the same settings save.
      if (valid && auth && input.profile!==undefined) {
        const proof='approved:'+codeHash;
        if (!store.run('UPDATE signup_challenges SET proof=?,attempts=attempts-1 WHERE id=? AND proof=? AND expires>? AND session_hash=?',proof,id,row.proof,Date.now(),auth.token_hash).changes) throw invalid();
        row.proof=proof;
      }
    } else {
      const expected=approved?row.proof.slice('approved:'.length):row.proof;
      valid=timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(codeHash,'hex'));
    }
    if (!valid) throw invalid();

    return {id,...row};
  }
  function consume(row,auth) {
    if (auth && !store.get('SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires>?',auth.token_hash,auth.user_id,Date.now())) throw invalid();
    if (!store.run('DELETE FROM signup_challenges WHERE id=? AND expires>? AND proof=? AND account_id IS ? AND session_hash IS ?',row.id,Date.now(),row.proof,auth?.user_id??null,auth?.token_hash??null).changes) throw invalid();
  }

  async function finishContact(input,ip,auth) {
    const row=await verify(input,ip,auth);
    return saveAccountSettings(store,auth.user_id,input.profile,()=>{
      consume(row,auth);
      const c=contactAddress(row.contact);
      const {username}=store.get('SELECT username FROM users WHERE id=?',auth.user_id);
      linkVerifiedContact(store,auth.user_id,c);
      if (canonicalContact(username)?.kind===c.kind) renameIdentity(store,auth.user_id,c.address);
      store.run("DELETE FROM signup_challenges WHERE account_id=? AND (instr(contact,'@')>0)=?",auth.user_id,Number(c.kind==='email'));
    });
  }
  async function finish(input,ip) {
    if (typeof input.password!=='string' || input.password.length<14 || input.password.length>1024)
      throw new InputError('Choose a password with 14–1024 characters.');
    const row=await verify(input,ip,null);
    const salt=token(), hash=await passwordHash(input.password,salt);
    const result=store.transaction(()=>{
      consume(row,null);
      const user=contactAccount(store,row.contact);
      if (user && !store.get('SELECT 1 FROM pending_accounts WHERE user_id=?',user.id)) return null;
      const userId=user?.id || randomUUID();
      if (user) {
        store.run('UPDATE users SET salt=?,password_hash=? WHERE id=?',salt,hash,userId);
        store.run('DELETE FROM pending_accounts WHERE user_id=?',userId);
        store.run('DELETE FROM setup_codes WHERE invitation_id IN (SELECT id FROM board_members WHERE user_id=?)',userId);
      } else store.run('INSERT INTO users(id,username,salt,password_hash) VALUES(?,?,?,?)',userId,row.contact,salt,hash);
      linkVerifiedContact(store,userId,contactAddress(row.contact));
      store.run('INSERT INTO signup_accounts(user_id,verified_at) VALUES(?,?)',userId,Date.now());
      return {username:row.contact,login:newSession(userId)};
    });
    if (!result) throw new InputError('You already have a Daybook account. Sign in with your existing password.',409);
    return result;
  }
  return {start,finish,finishContact};
}

export const firstBoardColumns=[
  {key:'person',name:'Person',selected:true},{key:'status',name:'Status',selected:true},
  {key:'date',name:'Date',selected:true},{key:'priority',name:'Priority',selected:true},
  {key:'board',name:'Board'},{key:'quantity',name:'Quantity'},{key:'repeat',name:'Repeat'},
  {key:'text',name:'Notes',custom:true},{key:'reactions',name:'Reactions',custom:true}
];

export function createFirstBoard(store,userId,input) {
  return store.transaction(()=>{
    const setup=store.get('SELECT completed,first_board FROM signup_accounts WHERE user_id=?',userId);
    if (!setup) throw new InputError('First-board setup is unavailable for this account.',403);
    if (setup.completed) return {list_id:setup.first_board};
    const selected=input.columns??firstBoardColumns.filter(c=>c.selected).map(c=>c.key);
    if (!Array.isArray(selected) || selected.length>firstBoardColumns.length || selected.some(k=>!firstBoardColumns.some(c=>c.key===k)))
      throw new InputError('Choose columns from the list.');
    const board=store.addList({name:input.name,color:'#579bfc'},userId);
    const hidden=firstBoardColumns.filter(c=>!c.custom && !selected.includes(c.key)).map(c=>c.key);
    const custom=firstBoardColumns.filter(c=>c.custom && selected.includes(c.key)).map(c=>({id:'col_'+randomUUID().replaceAll('-',''),name:c.name,type:c.key}));
    store.run('UPDATE lists SET hidden_defaults=?,custom_columns=? WHERE id=?',JSON.stringify(hidden),JSON.stringify(custom),board.id);
    store.run('UPDATE signup_accounts SET completed=1,first_board=? WHERE user_id=?',board.id,userId);
    store.run('INSERT INTO last_open_boards VALUES(?,?) ON CONFLICT(user_id) DO UPDATE SET list_id=excluded.list_id',userId,board.id);
    return {list_id:board.id};
  });
}

