import twilio from 'twilio';

export function signupVerifier(env=process.env, createClient=twilio) {
  const sid=env.DAYBOOK_TWILIO_VERIFY_SERVICE_SID?.trim();
  if (!sid) return null;
  const account=env.DAYBOOK_TWILIO_VERIFY_ACCOUNT_SID || env.DAYBOOK_TWILIO_ACCOUNT_SID;
  const credential=env.DAYBOOK_TWILIO_VERIFY_AUTH_TOKEN || env.DAYBOOK_TWILIO_AUTH_TOKEN;
  if (!/^VA[0-9a-f]{32}$/i.test(sid) || !/^AC[0-9a-f]{32}$/i.test(account||'') || !credential)
    throw new Error('Configure the Daybook Twilio Verify service and account credentials.');
  const service=createClient(account,credential,{timeout:15000,autoRetry:false}).verify.v2.services(sid);
  return {
    async start(to) {
      const verification=await service.verifications.create({to,channel:'sms'});
      if (verification.status!=='pending' || !/^VE[0-9a-f]{32}$/i.test(verification.sid)) throw new Error('SMS verification unavailable.');
      return verification.sid;
    },
    async check(verificationSid,code) {
      try {
        const result=await service.verificationChecks.create({verificationSid,code});
        return result.sid===verificationSid && result.status==='approved';
      } catch (error) {
        if (error.status===404 || error.code===60202) return false;
        throw error;
      }
    }
  };
}

