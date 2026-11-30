import {randomUUID} from 'node:crypto';
import {SESv2Client, SendEmailCommand} from '@aws-sdk/client-sesv2';
import {contactAddress} from './contact.mjs';
import {pendingInvitation, issueSetupCode} from './enrollment.mjs';
import {InputError} from './store.mjs';

export function sesMailer(env=process.env) {
  const from=env.DAYBOOK_EMAIL_FROM?.trim();
  if (!from) return null;
  if (contactAddress(from)?.kind!=='email') throw new Error('Set DAYBOOK_EMAIL_FROM to a verified SES address.');
  const client=new SESv2Client({region:env.DAYBOOK_SES_REGION || env.AWS_REGION,maxAttempts:1});
  return {
    async send({to,body,subject='Your Daybook board invitation'}) {
      const {MessageId}=await client.send(new SendEmailCommand({
        FromEmailAddress:`Daybook <${from}>`,
        Destination:{ToAddresses:[to]},
        Content:{Simple:{Subject:{Data:subject,Charset:'UTF-8'},
          Body:{Text:{Data:body,Charset:'UTF-8'}}}}
      }),{abortSignal:AbortSignal.timeout(20000)});
      if (!MessageId) throw new Error('SES returned no message ID.');
    }
  };
}

export function invitationEmails(store,mailer,publicUrl) {
  function latest(id) {
    const row=store.get('SELECT state,started_at FROM invitation_emails WHERE invitation_id=?',id);
    if (!row) return 'unsent';
    return row.state==='sending' && Date.now()-row.started_at>=60000?'unknown':row.state;
  }

  async function send(boardId,id) {
    if (!mailer) throw new InputError('Email delivery is not configured.',503);
    const person=pendingInvitation(store,id);
    if (person?.list_id!==boardId || contactAddress(person.delivery_address)?.kind!=='email') throw new InputError('Pending email invitation unavailable.',404);
    const attempt=randomUUID();
    const prepared=store.transaction(()=>{
      if (latest(id)==='sending') return null;
      const previous=store.get('SELECT code_hash,expires,failures FROM setup_codes WHERE invitation_id=?',id);
      const setup=person.needs_setup?issueSetupCode(store,boardId,id):null;
      store.run(`INSERT INTO invitation_emails(invitation_id,attempt,started_at,state) VALUES(?,?,?,'sending')
        ON CONFLICT(invitation_id) DO UPDATE SET attempt=excluded.attempt,started_at=excluded.started_at,state='sending'`,id,attempt,Date.now());
      return {previous,setup};
    });
    if (!prepared) return 'sending';
    const link=new URL(publicUrl.href.replace(/\/?$/,'/'));
    link.searchParams.set('board',boardId);
    link.searchParams.set('invite',id);
    const {name}=store.get('SELECT name FROM lists WHERE id=?',boardId);
    const instruction=prepared.setup?`Use setup code ${prepared.setup.code} to choose your Daybook password. The code expires in 30 minutes.`:'Sign in to Daybook to accept the invitation.';
    let state;
    try {
      await mailer.send({to:person.delivery_address,body:`You’re invited to the ${name} board on Daybook.\n\n${link.href}\n\n${instruction}`});
      state='accepted';
    } catch (error) {
      const status=error?.$metadata?.httpStatusCode;
      state=status>=400 && status<500?'failed':'unknown';
    }
    store.transaction(()=>{
      const updated=store.run('UPDATE invitation_emails SET state=? WHERE invitation_id=? AND attempt=?',state,id,attempt);
      if (!updated.changes || state!=='failed' || !prepared.setup) return;
      // A definitively rejected resend must leave the previous emailed code usable.
      if (prepared.previous) {
        const {code_hash,expires,failures}=prepared.previous;
        store.run('UPDATE setup_codes SET code_hash=?,expires=?,failures=? WHERE invitation_id=?',code_hash,expires,failures,id);
      } else store.run('DELETE FROM setup_codes WHERE invitation_id=?',id);
    });
    return state;
  }
  return {latest,send};
}
