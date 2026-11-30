import {randomInt,randomUUID,timingSafeEqual} from 'node:crypto';
import {digest,passwordHash,token} from './auth.mjs';
import {signupSmsNotice} from './signup-consent.mjs';
import {contactAddress} from './contact.mjs';
import {InputError} from './store.mjs';

const minute=60_000;
const invalid=()=>new InputError('That verification code is incorrect or expired. Check the code or request another.');
const unavailable=()=>new InputError('Code delivery is temporarily unavailable. Try again or use the other signup method.',503);

export function publicSignup(store,{mailer,verifier,limit,newSession}) {
  const throttle=(key,max)=>limit('signup:'+key,max,'Too many verification requests. Try again in 15 minutes.');
  async function start(input,ip) {
    const contact=contactAddress(input.contact);
    if (!contact) throw new InputError('Enter an email address or a mobile number with its country code.');
    const {address,kind}=contact;
    const sms=kind==='sms';
    if (sms && input.sms_consent!==true) throw new InputError('Confirm you want Daybook to text you a verification code.');
    if (sms && input.sms_notice_version!==signupSmsNotice.version)
      throw new InputError('Reload signup to review the current SMS consent notice.',409);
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
      if (sms) store.run(`INSERT INTO signup_sms_consents(phone,consented_at,action,notice_version,notice_text)
        VALUES(?,?,?,?,?)`,address,now,input.sms_consent_action,signupSmsNotice.version,signupSmsNotice.text);
      store.run('INSERT INTO signup_challenges(id,contact,created,expires) VALUES(?,?,?,?)',id,address,now,now+10*minute);
    });
    let proof;
    try {
      if (sms) proof=await verifier.start(address);
      else {
        const code=String(randomInt(1_000_000)).padStart(6,'0');
        proof=digest(challenge+code);
        await mailer.send({to:address,subject:'Your Daybook verification code',body:code+' is your Daybook signup code. It expires in 10 minutes. If you didn’t request this code, you can ignore this email.'});
      }
    } catch {
      store.run('DELETE FROM signup_challenges WHERE id=?',id);
      throw unavailable();
    }
    store.transaction(()=>{
      store.run('UPDATE signup_challenges SET proof=? WHERE id=?',proof,id);
      store.run('DELETE FROM signup_challenges WHERE contact=? AND created<?',address,now);
    });
    return {challenge};
  }

  async function finish(input,ip) {
    if (typeof input.password!=='string' || input.password.length<14 || input.password.length>1024)
      throw new InputError('Choose a password with 14–1024 characters.');
    if (typeof input.challenge!=='string' || input.challenge.length!==43 || typeof input.code!=='string' || !/^\d{6}$/.test(input.code)) throw invalid();
    throttle('check:'+digest(ip),35);
    const id=digest(input.challenge);
    const row=store.get(`UPDATE signup_challenges SET attempts=attempts+1
      WHERE id=? AND expires>? AND proof IS NOT NULL AND attempts<5 RETURNING contact,proof`,id,Date.now());
    if (!row) throw invalid();
    let valid;
    if (contactAddress(row.contact).kind==='sms') {
      if (!verifier) throw unavailable();
      try { valid=await verifier.check(row.proof,input.code); }
      catch { throw new InputError('Text verification is temporarily unavailable. Try again shortly.',503); }
    } else valid=timingSafeEqual(Buffer.from(row.proof,'hex'),Buffer.from(digest(input.challenge+input.code),'hex'));
    if (!valid) throw invalid();

    const salt=token(), hash=await passwordHash(input.password,salt);
    const result=store.transaction(()=>{
      const claimed=store.run('DELETE FROM signup_challenges WHERE id=? AND expires>? AND proof=?',id,Date.now(),row.proof);
      if (!claimed.changes) throw invalid();
      const user=store.get(`SELECT u.id,p.user_id AS pending FROM users u LEFT JOIN pending_accounts p ON p.user_id=u.id WHERE username=?`,row.contact);
      if (user && !user.pending) return null;
      const userId=user?.id || randomUUID();
      if (user) {
        store.run('UPDATE users SET salt=?,password_hash=? WHERE id=?',salt,hash,userId);
        store.run('DELETE FROM pending_accounts WHERE user_id=?',userId);
        store.run('DELETE FROM setup_codes WHERE invitation_id IN (SELECT id FROM board_members WHERE user_id=?)',userId);
      } else store.run('INSERT INTO users(id,username,salt,password_hash) VALUES(?,?,?,?)',userId,row.contact,salt,hash);
      store.run('INSERT INTO signup_accounts(user_id,verified_at) VALUES(?,?)',userId,Date.now());
      return {username:row.contact,login:newSession(userId)};
    });
    if (!result) throw new InputError('You already have a Daybook account. Sign in with your existing password.',409);
    return result;
  }
  return {start,finish};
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

