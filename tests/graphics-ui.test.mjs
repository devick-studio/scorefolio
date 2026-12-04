import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { copyFile, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PDFDocument, degrees, rgb } from 'pdf-lib';

async function checkWindow() {
  const { app, BrowserWindow } = await import('electron');
  app.setPath('userData', join(process.env.GRAPHICS_TEST_DIR, 'profile'));
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  await app.whenReady();
  const win = new BrowserWindow({
    show: false,
    width: 650,
    height: 900,
    webPreferences: { sandbox: true, contextIsolation: true }
  });
  await win.loadFile(join(process.env.GRAPHICS_TEST_DIR, 'scene.html'));
  const moduleUrl = new URL('../ui/scene.mjs', import.meta.url).href;
  const protectedErrors = await win.webContents.executeJavaScript(`(async () => {
    const {inspectAsset} = await import(${JSON.stringify(moduleUrl)});
    const errors = [];
    for (const name of ['owner-protected.pdf','open-protected.pdf']) {
      const bytes = new Uint8Array(await (await fetch('./' + name)).arrayBuffer());
      try { await inspectAsset(bytes, 'application/pdf'); errors.push(''); }
      catch (error) { errors.push(error.message); }
    }
    return errors;
  })()`);
  assert.match(protectedErrors[0], /암호화된 PDF/);
  assert.equal(protectedErrors[1], protectedErrors[0]);
  const result = await win.webContents.executeJavaScript(`(async () => {
    const {renderPage,inspectAsset}=await import(${JSON.stringify(moduleUrl)});
    const bytes=new Uint8Array(await (await fetch('./fixture.pdf')).arrayBuffer());
    const dims=await inspectAsset(bytes,'application/pdf');
    const svg=document.querySelector('svg');
    const score={id:'piece',kind:'score',assetId:'p',sourcePage:0,nativeWidth:100,nativeHeight:80,x:40,y:60,w:120,h:80,angle:0,crop:{x:10,y:10,w:60,h:40}};
    const page={items:[score,{id:'front',kind:'mask',color:'#0000ff',x:45,y:65,w:110,h:70},
      {id:'child',parentId:'piece',kind:'mask',color:'#ffff00',opacity:.5,x:0,y:0,w:30,h:25}]};
    const provide=async()=>({bytes,mime:'application/pdf'});
    await renderPage(svg,page,provide);
    const ids=Array.from(svg.querySelectorAll('[data-id]'),e=>e.dataset.id);
    let rejected=false;
    try { await renderPage(svg,{items:[{...score,assetId:'broken'}]},async()=>({bytes:new Uint8Array([4,5]),mime:'application/pdf'})); }
    catch {rejected=true}
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    return {dims,ids,rejected,retained:!!svg.querySelector('[data-id="piece"]')};
  })()`);
  assert.deepEqual(result.dims, [
    { width: 100, height: 80 },
    { width: 72, height: 50 }
  ]);
  assert.deepEqual(result.ids, ['piece', 'front', 'child']);
  assert.equal(result.rejected, true);
  assert.equal(result.retained, true);
  const shot = await win.webContents.capturePage();
  const pixels = shot.toBitmap(),
    w = shot.getSize().width;
  function sample(x, y) {
    let i = (y * w + x) * 4;
    return [pixels[i + 2], pixels[i + 1], pixels[i]];
  }
  assert.deepEqual(sample(38, 68), [255, 255, 255]);
  assert.deepEqual(sample(150, 100), [0, 0, 255]);
  assert.ok(sample(53, 72).every(v => Math.abs(v - 128) <= 1));
  assert.deepEqual(sample(158, 100), [255, 0, 0]);
  await win.webContents.executeJavaScript(`(async()=>{
    const {renderPage}=await import(${JSON.stringify(moduleUrl)});
    const page={items:[{kind:'mask',x:20,y:20,w:5,h:100,color:'#000000'},
      {kind:'highlight',points:[[8,30],[90,30]],color:'#ffff00',size:12,opacity:.7},
      {kind:'highlight',points:[[23,50]],color:'#ffff00',size:12,opacity:.7}]};
    await renderPage(document.querySelector('svg'),page,async()=>{});
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
  })()`);
  const highlighted=await win.webContents.capturePage(), bitmap=highlighted.toBitmap();
  const screenPixel=(x,y)=>[...bitmap.subarray((y*highlighted.getSize().width+x)*4,(y*highlighted.getSize().width+x)*4+3)].reverse();
  assert.deepEqual(screenPixel(22,30),[0,0,0]);
  assert.deepEqual(screenPixel(22,50),[0,0,0]);
  assert.ok(screenPixel(55,30)[2]<100);
  const header = await win.webContents.executeJavaScript(`(async()=>{
    const api=await import(${JSON.stringify(moduleUrl)}),svg=document.querySelector('svg');
    const page={items:[],key:'D♭',form:'전주 → 1절 → 후렴 [피아노와 함께] → 2절 → 후렴 [목소리만] → 브리지 → 후렴 → 마지막 종지'};
    await api.renderPage(svg,page,async()=>{});
    const nodes=Array.from(svg.querySelectorAll('text')),lines=Array.from(nodes.at(-1).querySelectorAll('tspan'));
    return {lines:lines.map(x=>x.textContent),right:Math.max(...lines.map(x=>{const b=x.getBBox();return b.x+b.width})),
      size:Number(nodes.at(-1).getAttribute('font-size')),bottom:api.pageHeaderBottom?.({form:'후렴'}),none:api.pageHeaderBottom?.({})};
  })()`);
  assert.ok(header.lines.length > 1 && header.right <= 572 && header.size === 20);
  assert.equal(header.bottom, 60);
  assert.equal(header.none, 0);
  const parts = await win.webContents.executeJavaScript(`(async()=>{
    const {renderPage}=await import(${JSON.stringify(moduleUrl)}),svg=document.querySelector('svg');
    const score={id:'piece',kind:'score',assetId:'p',sourcePage:0,nativeWidth:100,nativeHeight:80,
      x:40,y:60,w:120,h:80,angle:0,crop:{x:10,y:10,w:60,h:40}};
    const stamp={kind:'part',text:'V1',notation:'sections',x:0,y:0,parentId:'piece'};
    const items=[score,...['outline','filled','plain'].map((stampStyle,i)=>
      ({...stamp,id:stampStyle,stampStyle,x:i*30,color:'#fff8dc'}))];
    const bytes=new Uint8Array(await (await fetch('./fixture.pdf')).arrayBuffer());
    await renderPage(svg,{items},async()=>({bytes,mime:'application/pdf'}));
    return {hit:document.elementFromPoint(22,42)?.closest('[data-id]')?.dataset.id,
      stamps:[...svg.querySelectorAll('[data-id]')].slice(1).map(g=>{
        const text=g.querySelector('text'),box=g.getBBox(),rect=g.querySelector('rect');
        return {label:text?.textContent,font:text?.getAttribute('font-family'),ink:text?.getAttribute('fill'),
          width:box.width,height:box.height,fill:rect?.getAttribute('fill'),stroke:rect?.getAttribute('stroke')};
      })};
  })()`);
  assert.equal(parts.hit,'outline');
  assert.ok(parts.stamps.every(s=>s.label==='V1' && s.font==='나눔고딕 굵게' && s.width>=27 && s.height>=25));
  const [outline,filled,plain]=parts.stamps;
  assert.equal(outline.stroke,'#fff8dc');
  assert.equal(filled.fill,'#fff8dc');
  assert.equal(filled.ink,'#000000');
  assert.equal(plain.ink,'#fff8dc');
  const cached = await win.webContents.executeJavaScript(`(async()=>{
    const {renderPage}=await import(${JSON.stringify(moduleUrl)});
    const svg=document.querySelector('svg');
    const bytes=new Uint8Array(await (await fetch('./fixture.pdf')).arrayBuffer());
    const score={id:'cap',kind:'score',assetId:'cap-asset',sourcePage:0,nativeWidth:100,nativeHeight:80,
      x:0,y:0,w:120,h:80,angle:0,crop:{x:0,y:0,w:100,h:80}};
    let calls=0;
    const provide=async()=>{calls++;return {bytes,mime:'application/pdf'};};
    // 두 배율 모두 래스터 상한에 걸리므로 같은 결과를 공유해야 한다.
    await renderPage(svg,{items:[score]},provide,{scale:60});
    await renderPage(svg,{items:[score]},provide,{scale:120});
    return calls;
  })()`);
  assert.equal(cached, 1);
  const images = await win.webContents.executeJavaScript(`(async()=>{
    const {renderPage}=await import(${JSON.stringify(moduleUrl)});
    const svg=document.querySelector('svg');
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=10;
    const bytes=new Uint8Array(await (await (await fetch(canvas.toDataURL())).blob()).arrayBuffer());
    const revoked=[],revoke=URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL=href=>{revoked.push(href);revoke(href);};
    let calls=0;
    const provide=async()=>{calls++;return {bytes,mime:'image/png'};};
    const score=id=>({id,kind:'score',assetId:id,sourcePage:0,nativeWidth:10,nativeHeight:10,
      x:0,y:0,w:100,h:100,angle:0,crop:{x:0,y:0,w:10,h:10}});
    await renderPage(svg,{items:[score('img-0')]},provide,{scale:1});
    const first=svg.querySelector('image').getAttribute('href');
    await renderPage(svg,{items:[score('img-0')]},provide,{scale:4});
    const sameHref=svg.querySelector('image').getAttribute('href')===first;
    const sharedCalls=calls;
    for (let i=1;i<10;i++) await renderPage(svg,{items:[score('img-'+i)]},provide,{scale:1});
    // 캐시에서 밀려난 이미지의 object URL은 유예 시간 뒤에 해제된다.
    const deadline=Date.now()+15000;
    while (!revoked.includes(first) && Date.now()<deadline) await new Promise(r=>setTimeout(r,100));
    URL.revokeObjectURL=revoke;
    return {first:first.startsWith('blob:'),sameHref,sharedCalls,revoked:revoked.includes(first)};
  })()`);
  assert.deepEqual(images, { first: true, sameHref: true, sharedCalls: 1, revoked: true });
  const reopened = await win.webContents.executeJavaScript(`(async()=>{
    const {renderPage,assetReader}=await import(${JSON.stringify(moduleUrl)});
    const svg=document.querySelector('svg');
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=10;
    const bytes=new Uint8Array(await (await (await fetch(canvas.toDataURL())).blob()).arrayBuffer());
    const live=new Set(),create=URL.createObjectURL.bind(URL),revoke=URL.revokeObjectURL.bind(URL);
    URL.createObjectURL=blob=>{const href=create(blob);live.add(href);return href;};
    URL.revokeObjectURL=href=>{live.delete(href);revoke(href);};
    let calls=0;
    const api={asset:async()=>{calls++;return {bytes,mime:'image/png'};}};
    const score={id:'reopen',kind:'score',assetId:'reopen-asset',sourcePage:0,nativeWidth:10,nativeHeight:10,
      x:0,y:0,w:100,h:100,angle:0,crop:{x:0,y:0,w:10,h:10}};
    // 편집 대화상자를 열 때마다 같은 api에서 getAsset을 다시 얻어도 캐시와 URL이 늘지 않아야 한다.
    for (let i=0;i<4;i++) await renderPage(svg,{items:[score]},assetReader(api),{scale:1});
    URL.createObjectURL=create;URL.revokeObjectURL=revoke;
    return {calls,live:live.size,same:assetReader(api)===assetReader(api)};
  })()`);
  assert.deepEqual(reopened, { calls: 1, live: 1, same: true });
  const partialFailure = await win.webContents.executeJavaScript(`(async()=>{
    const {renderPage}=await import(${JSON.stringify(moduleUrl)});
    const first=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const second=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const again=document.createElementNS('http://www.w3.org/2000/svg','svg');
    const canvas=document.createElement('canvas');
    canvas.width=canvas.height=10;
    const bytes=new Uint8Array(await (await (await fetch(canvas.toDataURL())).blob()).arrayBuffer());
    const revoked=[],revoke=URL.revokeObjectURL.bind(URL);
    URL.revokeObjectURL=href=>{revoked.push(href);revoke(href);};
    let calls=0;
    const provide=()=>{
      const call=++calls;
      return new Promise((resolve,reject)=>setTimeout(
        call===1?()=>resolve({bytes,mime:'image/png'}):()=>reject(new Error('read failed')),call===1?10:20));
    };
    const score={id:'partial',kind:'score',assetId:'partial-asset',sourcePage:0,nativeWidth:10,nativeHeight:10,
      x:0,y:0,w:100,h:100,angle:0,crop:{x:0,y:0,w:10,h:10}};
    await Promise.allSettled([renderPage(first,{items:[score]},provide,{scale:1}),renderPage(second,{items:[score]},provide,{scale:4})]);
    const href=first.querySelector('image')?.getAttribute('href');
    await renderPage(again,{items:[score]},provide,{scale:1});
    URL.revokeObjectURL=revoke;
    return {calls,revoked:revoked.includes(href),href:Boolean(href)};
  })()`);
  assert.deepEqual(partialFailure, { calls: 2, revoked: false, href: true });
  await writeFile(join(process.env.GRAPHICS_TEST_DIR, 'ok'), 'ok');
  win.destroy();
  app.quit();
}

if (process.versions.electron) {
  checkWindow().catch(async error => {
    await writeFile(join(process.env.GRAPHICS_TEST_DIR, 'error'), String(error.stack || error));
    (await import('electron')).app.exit(1);
  });
} else {
  test('격리된 Electron에서 회전 원본 크기·객체 선택·순서·클립·실패 시 기존 화면을 검증한다', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'scorefolio-scene-test-'));
    t.after(async () => {
      const { rm } = await import('node:fs/promises');
      await rm(dir, { recursive: true, force: true, maxRetries: 4, retryDelay: 100 });
    });
    for (const file of ['owner-protected.pdf', 'open-protected.pdf']) {
      await copyFile(new URL('./fixtures/' + file, import.meta.url), join(dir, file));
    }
    const pdf = await PDFDocument.create();
    const p = pdf.addPage([150, 140]);
    p.setCropBox(12, 18, 80, 100);
    p.setRotation(degrees(90));
    p.drawRectangle({ x: 12, y: 18, width: 80, height: 100, color: rgb(1, 0, 0) });
    pdf.addPage([72, 50]);
    await writeFile(join(dir, 'fixture.pdf'), await pdf.save());
    await writeFile(
      join(dir, 'scene.html'),
      '<body style="margin:0;background:white"><svg xmlns="http://www.w3.org/2000/svg" style="display:block;width:595.28px;height:841.89px"></svg>'
    );
    const env = { ...process.env, GRAPHICS_TEST_DIR: dir };
    delete env.ELECTRON_RUN_AS_NODE;
    const exe = (await import('electron')).default;
    const proc = spawnSync(exe, [fileURLToPath(import.meta.url)], {
      env,
      windowsHide: true,
      timeout: 30000,
      encoding: 'utf8'
    });
    const error = await readFile(join(dir, 'error'), 'utf8').catch(
      () => proc.stderr || String(proc.error || '')
    );
    assert.equal(proc.status, 0, error);
    assert.equal(await readFile(join(dir, 'ok'), 'utf8'), 'ok');
  });
}
