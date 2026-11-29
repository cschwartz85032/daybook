import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {boardAccess} from '../../lib/sharing.mjs';
import {setAccount} from '../../scripts/account.mjs';
import {createApp} from '../../server.mjs';

const {chromium}=createRequire(import.meta.url)('playwright');
const color=badge=>badge.evaluate(el=>getComputedStyle(el).backgroundColor);

test('person colors follow the identity across surfaces, boards and signed-in accounts',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'daybook-person-colors-')),dbPath=join(dir,'test.sqlite');
  const owner='kara@example.test',member='kasey@example.test',mobile='+16025550123',password='Browser fixture password';
  await setAccount(dbPath,owner,password);
  await setAccount(dbPath,member,password,{member:true});
  const app=createApp({dbPath,publicUrl:'http://127.0.0.1',smsProvider:null,mailer:null});
  let browser;
  t.after(async()=>{
    await browser?.close();app.closeLive();await new Promise(resolve=>app.server.close(resolve));
    app.store.db.close();await rm(dir,{recursive:true,force:true});
  });
  await new Promise(resolve=>app.server.listen(0,'127.0.0.1',resolve));
  app.publicUrl.port=String(app.server.address().port);
  const {store}=app,board=store.addList({name:'Shared board'}),other=store.addList({name:'Another board'});
  const access=name=>boardAccess(store,store.get('SELECT id FROM users WHERE username=?',name).id);
  access(member).accept(access(owner).invite(board.id,{username:member,role:'view'}).id);
  access(owner).invite(board.id,{contact:mobile,role:'view'});
  const item=store.insert({list_id:board.id,title:'Work',assignee:member,checklist:[{title:'Subitem',done:false,assignee:member.toUpperCase()}]});
  store.insert({list_id:board.id,title:'Owner work',assignee:owner});
  store.insert({list_id:board.id,title:'Open'});
  store.insert({list_id:board.id,title:'Contact',assignee:'(602) 555-0123'});
  store.insert({list_id:other.id,title:'Imported work',assignee:member});
  store.addUpdate(item.id,{text_body:'A comment'},member);
  browser=await chromium.launch({channel:'chrome'});
  const site=app.publicUrl.href;
  async function openAs(username){
    const page=await browser.newPage();
    const login=await page.request.post(site+'api/login',{headers:{Origin:app.publicUrl.origin},data:{username,password}});
    assert.ok(login.ok());
    await page.goto(site+'?board='+board.id,{waitUntil:'domcontentloaded'});
    return page;
  }
  const page=await openAs(owner);
  const badge=(scope,name)=>scope.locator('.avatar[title="'+name+'"]').first();
  const table=page.locator('#task-content');
  const ownerColor=await color(badge(table,owner)),memberColor=await color(badge(table,member));
  assert.notEqual(ownerColor,memberColor);
  const minContrast=await page.evaluate(()=>{
    const ctx=document.createElement('canvas').getContext('2d',{willReadFrequently:true});
    let minimum=Infinity;
    for(let n=0;n<1000;n++){
      ctx.fillStyle=personColor('test-'+n);
      ctx.fillRect(0,0,1,1);
      const [r,g,b]=Array.from(ctx.getImageData(0,0,1,1).data,value=>{
        const c=value/255;
        return c<=0.04045?c/12.92:((c+0.055)/1.055)**2.4;
      });
      minimum=Math.min(minimum,1.05/(0.05+0.2126*r+0.7152*g+0.0722*b));
    }
    return minimum;
  });
  assert.ok(minContrast>=4.5,'Initials should be readable on the generated backgrounds');
  assert.equal(await badge(table,owner).textContent(),await badge(table,member).textContent());
  assert.notEqual(await color(table.locator('.is-unassigned')),memberColor);
  const phoneColor=await color(badge(table,'(602) 555-0123'));
  assert.equal(await color(page.locator('.appbar-right .avatar')),ownerColor);
  assert.equal(await color(page.locator('.workspace-owner .avatar')),ownerColor);
  await page.locator('.appbar-right [data-action=account]').click();
  assert.equal(await color(page.locator('.account-menu .avatar')),ownerColor);
  await page.keyboard.press('Escape');
  const row=page.locator('.item-row[data-id="'+item.id+'"]');
  await row.locator('.person-cell').click();
  assert.equal(await color(badge(page.locator('#popover'),member)),memberColor);
  await page.keyboard.press('Escape');
  await row.locator('[data-action=expand-item]').click();
  assert.equal(await color(table.locator('.subitem-person-cell .avatar')),memberColor);
  await row.locator('[data-action=show-updates]').click();
  assert.equal(await color(page.locator('.update-author .avatar')),memberColor);
  const preview=page.locator('[data-assignee-avatar] .avatar');
  assert.equal(await color(preview),memberColor);
  await page.locator('#task-form [name=assignee]').fill(owner);
  assert.equal(await color(preview),ownerColor);
  await page.keyboard.press('Escape');
  await page.locator('[data-action=share-board]').click();
  const share=page.locator('#share-dialog');
  assert.equal(await color(badge(share,member)),memberColor);
  assert.equal(await color(badge(share,owner)),ownerColor);
  assert.equal(await color(badge(share,mobile)),phoneColor);
  await page.keyboard.press('Escape');
  await page.locator('[data-layout=kanban]').click();
  assert.equal(await color(badge(table,member)),memberColor);
  await page.goto(site+'?board='+other.id,{waitUntil:'domcontentloaded'});
  assert.equal(await color(badge(table,member)),memberColor);
  const viewer=await openAs(member);
  assert.equal(await color(viewer.locator('.appbar-right .avatar')),memberColor);
  assert.equal(await color(badge(viewer.locator('#task-content'),owner)),ownerColor);
  assert.equal(await viewer.locator('.item-row .person-cell:disabled').first().evaluate(el=>getComputedStyle(el).opacity),'1');
  await t.test('two members can give one item separate hearts with their own avatar colors',async()=>{
    await page.goto(site+'?board='+board.id,{waitUntil:'domcontentloaded'});
    const cell=p=>p.locator('.item-row[data-id="'+item.id+'"] .reaction-cell');
    const react=async(p,name)=>{
      await cell(p).click();
      await p.locator('#popover').getByRole('button',{name,exact:true}).click();
    };
    const heart=(p,username)=>cell(p).locator('[title="'+username+' · Heart"]');
    await Promise.all([react(page,'Heart'),react(viewer,'Heart')]);
    for(const p of [page,viewer]){
      await heart(p,owner).waitFor();await heart(p,member).waitFor();
      const dot=chip=>chip.evaluate(el=>getComputedStyle(el,'::after').backgroundColor);
      assert.equal(await dot(heart(p,owner)),ownerColor);
      assert.equal(await dot(heart(p,member)),memberColor);
    }
    await cell(page).click();
    await react(viewer,'Celebrate');
    await page.locator('.reaction-author [title="'+member+' · Celebrate"]').waitFor();
    assert.equal(await page.locator('#popover .reaction-choice[aria-pressed=true]').getAttribute('aria-label'),'Heart');
    await page.locator('.board-description').click();
    assert.ok(await page.locator('#popover').isHidden());
    await react(page,'Remove my reaction');
    await heart(viewer,owner).waitFor({state:'detached'});
    await viewer.reload({waitUntil:'domcontentloaded'});
    await cell(viewer).locator('[title="'+member+' · Celebrate"]').waitFor();
    assert.equal(await cell(viewer).locator('.reaction-badge').count(),1);
  });
});
