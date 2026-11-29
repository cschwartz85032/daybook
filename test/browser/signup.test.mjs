import test from 'node:test';
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createApp} from '../../server.mjs';

const {chromium}=createRequire(import.meta.url)('playwright');
test('public email and mobile signup lead to private boards with the previewed columns',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'daybook-signup-browser-')), messages=[];
  const app=createApp({dbPath:join(dir,'db.sqlite'),publicUrl:'http://127.0.0.1',smsProvider:null,
    mailer:{send:async m=>messages.push(m)},verifier:{start:async()=> 'test-sms',check:async(id,code)=>id==='test-sms' && code==='017293'}});
  let browser;
  t.after(async()=>{await browser?.close();app.closeLive();await new Promise(r=>app.server.close(r));app.store.db.close();await rm(dir,{recursive:true,force:true});});
  await new Promise(r=>app.server.listen(0,'127.0.0.1',r));app.publicUrl.port=String(app.server.address().port);
  browser=await chromium.launch({channel:'chrome',headless:true});
  const errors=[];
  for (const sms of [false,true]) {
    const context=await browser.newContext({viewport:sms?{width:390,height:844}:{width:1280,height:800}});
    const page=await context.newPage();page.setDefaultTimeout(6000);page.on('pageerror',e=>errors.push(e.message));
    await page.goto(app.publicUrl.href);await page.getByRole('link',{name:'Create an account'}).click();
    if(sms)await page.getByRole('button',{name:'Mobile number'}).click();
    await page.locator('[name=contact]').fill(sms?'6025550105':'test@example.test');
    if(sms)await page.getByRole('checkbox',{name:/Text me/}).check();
    await page.getByRole('button',{name:'Send verification code'}).click();
    await page.getByLabel('Verification code',{exact:true}).waitFor();
    await page.reload();
    await page.getByLabel('Verification code',{exact:true}).fill(sms?'017293':messages[0].body.match(/^\d{6}/)[0]);
    await page.getByLabel('Choose a password').fill('My new test password, 123');
    await page.getByRole('button',{name:'Create account',exact:true}).click();
    await page.getByLabel('Board name',{exact:true}).waitFor();
    await page.reload();
    const name=sms?'Mobile project':'Email project';
    await page.getByLabel('Board name',{exact:true}).fill(name);
    assert.equal(await page.locator('.board-preview h2').textContent(),name);
    if(sms) {
      await page.getByRole('button',{name:'Use default board'}).click();
    } else {
      await page.getByRole('button',{name:'Continue'}).click();
      await page.getByLabel('Status',{exact:true}).uncheck();
      await page.getByLabel('Reactions',{exact:true}).check();
      assert.equal(await page.locator('.board-preview th').allTextContents().then(h=>h.includes('Status')),false);
      await page.getByRole('columnheader',{name:'Reactions'}).waitFor();
      await page.getByRole('button',{name:'Create board',exact:true}).click();
    }
    await page.getByRole('heading',{name,exact:true}).waitFor();
    await page.reload();await page.getByRole('heading',{name,exact:true}).waitFor();
    const headers=await page.locator('.board-table thead').first().textContent();
    assert.equal(headers.includes('Status'),sms);assert.equal(headers.includes('Reactions'),!sms);
    assert.equal(await page.getByText(sms?'Email project':'Mobile project',{exact:true}).count(),0);
    await context.close();
  }
  assert.deepEqual(errors,[]);
});

