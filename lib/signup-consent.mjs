export const signupSmsNotice=Object.freeze({
  version:'signup-sms-v1',
  text:'Text me a Daybook verification code. Standard message and data rates may apply.',
  terms:'sms/verification-terms',
  privacy:'sms/verification-privacy',
});

function html(value) {
  return value.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}

export function verificationPolicyPage(page,operator,supportEmail) {
  const terms=page==='terms';
  const heading=terms?'SMS verification terms':'SMS verification privacy policy';
  const other=terms?'verification-privacy':'verification-terms';
  const help=`Reply <strong>HELP</strong> to a verification text for assistance${supportEmail?' or email <a href="mailto:'+html(encodeURIComponent(supportEmail).replace('%40','@'))+'">'+html(supportEmail)+'</a>':''}.`;
  const content=terms?`
    <p>When you enter your mobile number and ask Daybook for a code during signup or in Account settings, you agree to receive one verification text. Each time you request another code, we ask for your permission again.</p>
    <h2>Frequency and charges</h2>
    <p>One text per request. Each code expires after 10 minutes. Standard message and data rates may apply. You can also sign up by email.</p>
    <h2>Help and opting out</h2>
    <p>${help} Reply <strong>STOP</strong> to the sending number to opt out. Carriers are not liable for delayed or undelivered messages.</p>`:`
    <p>Daybook uses your mobile number to send the verification code you request during signup or in Account settings. Twilio Verify and the mobile carriers involved process the number to deliver the message. Daybook checks the code with Twilio to verify your number.</p>
    <h2>What Daybook records</h2>
    <p>For each text request, Daybook keeps your mobile number, the time, whether you requested an initial code or a resend, and the wording and version of the consent notice you saw. We use these records to document permission and handle questions about the texts.</p>
    <p>Once verified, you can use your mobile number to sign in to Daybook. You can update it in Account settings. We do not sell your mobile number or share SMS opt-in information with third parties for their marketing.</p>
    <h2>Your choices</h2>
    <p>You can sign up by email or reply <strong>STOP</strong> to opt out of verification texts. ${help}</p>`;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <meta name="viewport" content="width=device-width,initial-scale=1"><title>${heading} · Daybook</title>
    <link rel="icon" href="../favicon.svg"><link rel="stylesheet" href="../style.css"></head>
    <body class="signup-policy"><main><a class="brand" href="../?signup"><img class="brand-mark" src="../favicon.svg" alt=""><strong>daybook</strong></a>
    <h1>${heading}</h1>${operator?'<p>Daybook is operated by '+html(operator)+'.</p>':''}${content}
    <footer><a href="${other}">${terms?'SMS verification privacy policy':'SMS verification terms'}</a><a href="../?signup">Back to signup</a></footer>
    </main></body></html>`;
}

