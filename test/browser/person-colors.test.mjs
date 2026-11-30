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
  const comment=store.addUpdate(item.id,{text_body:'A comment'},member);
  const childComment=store.addSubitemUpdate(item.id,item.checklist[0].id,{text_body:'Child comment'},owner);
  store.run('UPDATE item_updates SET created_at=? WHERE id=?','2026-11-30T01:45:00Z',comment.id);
  browser=await chromium.launch({channel:'chrome'});
  const site=app.publicUrl.href;
  async function openAs(username){
    const page=await browser.newPage({timezoneId:username===owner?'America/Phoenix':'Europe/London'});
    page.setDefaultTimeout(10000);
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
  const sub=table.locator('.subitem-row').first();
  await sub.locator('.person-cell').click();
  await page.locator('#popover [data-action=set-person]').filter({hasText:owner}).click();
  await sub.locator('.avatar[title="'+owner+'"]').waitFor();
  await sub.locator('[data-action=status-cell]').click();
  await page.locator('#popover [data-action=set-status][data-value=doing]').click();
  await sub.getByRole('button',{name:'Status for Subitem: Working on it'}).waitFor();
  assert.equal(await sub.locator('.date-cell input[type=date]').count(),1);
  const subMenu=sub.locator('td:last-child [data-action=subitem-menu]');
  assert.equal(await sub.locator('.subitem-name-cell [data-action=subitem-menu]').count(),0);
  const itemBox=await row.locator('[data-action=item-menu]').boundingBox(),subBox=await subMenu.boundingBox();
  assert.ok(Math.abs((itemBox.x+itemBox.width/2)-(subBox.x+subBox.width/2))<3,'The subitem and item action buttons align');
  await subMenu.focus();await page.keyboard.press('Enter');
  await page.locator('#popover').getByRole('button',{name:'Rename',exact:true}).waitFor();
  await page.keyboard.press('Escape');
  assert.equal(store.findTask(item.id).assignee,member);
  assert.equal(store.findTask(item.id).status,'todo');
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
  await t.test('updates and subitem updates show local times and live personal reactions inside their dialogs',async()=>{
    await page.goto(site+'?board='+board.id,{waitUntil:'domcontentloaded'});
    const trigger=(p,id)=>p.locator('dialog[open] [data-action=update-reactions][data-update-id="'+id+'"]');
    const picker=p=>p.getByRole('dialog',{name:'Update reactions',exact:true});
    const heart=(p,user)=>trigger(p,comment.id).locator('[title="'+user+' · Heart"]');
    for(const p of [page,viewer]){
      await p.locator('.item-row[data-id="'+item.id+'"] [data-action=show-updates]').click();
      await trigger(p,comment.id).waitFor();
    }
    assert.match(await page.locator('.update-meta time').innerText(),/Nov 29, 2026.*6:45\s*PM/i);
    assert.match(await viewer.locator('.update-meta time').innerText(),/Nov 30, 2026.*1:45\s*AM/i);
    const notes=page.locator('#task-form [name=notes]'),draft=page.getByRole('textbox',{name:'Write an update'});
    await notes.fill('Unsaved notes');await draft.fill('Unposted draft');
    for(const p of [page,viewer]){
      await trigger(p,comment.id).click();
      await picker(p).getByRole('button',{name:'Heart',exact:true}).click();
    }
    for(const p of [page,viewer]){
      await heart(p,member).waitFor();await heart(p,owner).waitFor();
      const dot=chip=>chip.evaluate(el=>getComputedStyle(el,'::after').backgroundColor);
      assert.equal(await dot(heart(p,member)),memberColor);
      assert.equal(await dot(heart(p,owner)),ownerColor);
    }
    await trigger(page,comment.id).click();
    const search=picker(page).getByRole('searchbox',{name:'Search emoji'});
    await search.fill('astronaut');
    await trigger(viewer,comment.id).click();
    await picker(viewer).getByRole('button',{name:'Celebrate',exact:true}).click();
    await picker(page).locator('.reaction-author [title="'+member+' · Celebrate"]').waitFor();
    assert.equal(await search.inputValue(),'astronaut');
    await page.keyboard.press('Escape');await picker(page).waitFor({state:'hidden'});
    assert.equal(await notes.inputValue(),'Unsaved notes');assert.equal(await draft.inputValue(),'Unposted draft');
    await trigger(page,comment.id).click();
    await page.mouse.click(4,4);await picker(page).waitFor({state:'hidden'});
    assert.ok(await page.locator('#editor').isVisible());
    await trigger(page,comment.id).click();await picker(page).getByRole('button',{name:'Remove my reaction'}).click();
    await heart(viewer,owner).waitFor({state:'detached'});
    await viewer.reload({waitUntil:'domcontentloaded'});
    const viewerRow=viewer.locator('.item-row[data-id="'+item.id+'"]');
    await viewerRow.locator('[data-action=show-updates]').click();
    await trigger(viewer,comment.id).locator('[title="'+member+' · Celebrate"]').waitFor();
    await viewer.keyboard.press('Escape');await page.keyboard.press('Escape');
    await viewer.setViewportSize({width:390,height:780});
    const expand=viewerRow.locator('[data-action=expand-item]');
    if(!await viewer.locator('.subitem-row').count())await expand.click();
    await viewer.locator('.subitem-row [data-action=show-subitem-updates]').click();
    await trigger(viewer,childComment.id).click();
    const box=await picker(viewer).boundingBox();
    assert.ok(box.x>=0 && box.x+box.width<=390 && box.y>=0 && box.y+box.height<=780);
    const childSearch=picker(viewer).getByRole('searchbox',{name:'Search emoji'});
    await childSearch.fill('🧑🏾‍🚀');await childSearch.press('Enter');
    await trigger(viewer,childComment.id).locator('.reaction-badge').waitFor();
    assert.deepEqual(store.updateRows('WHERE id=?',childComment.id)[0].reactions,[{username:member,emoji:'🧑🏾‍🚀'}]);
    await viewer.keyboard.press('Escape');await viewer.setViewportSize({width:1280,height:720});
  });
  await t.test('two members can give one item separate hearts with their own avatar colors',async()=>{
    await page.goto(site+'?board='+board.id,{waitUntil:'domcontentloaded'});
    const cell=p=>p.locator('.item-row[data-id="'+item.id+'"] .reaction-cell');
    assert.equal(await cell(page).count(),0);
    await page.locator('[data-action=add-column-menu]').first().click();
    await page.getByRole('button',{name:'Reactions',exact:true}).click();
    await page.locator('#add-column-form button[type=submit]').click();
    await cell(page).waitFor();await cell(viewer).waitFor();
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
    await cell(viewer).click();
    await viewer.locator('#popover').getByRole('button',{name:'Animals & Nature',exact:true}).click();
    await viewer.locator('#popover').getByRole('button',{name:'monkey face',exact:true}).waitFor();
    const search=viewer.getByRole('searchbox',{name:'Search emoji'});
    await search.fill('🧑🏾‍🚀');
    await react(page,'Thumbs up');
    await viewer.locator('.reaction-author [title="'+owner+' · Thumbs up"]').waitFor();
    assert.equal(await search.inputValue(),'🧑🏾‍🚀');
    await search.press('Enter');
    await cell(page).locator('[title*="astronaut"]').waitFor();
    assert.ok(!JSON.parse(store.get('SELECT custom_columns FROM lists WHERE id=?',other.id).custom_columns).length);
  });
});
