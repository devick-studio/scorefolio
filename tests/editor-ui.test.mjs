import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { _electron as electron } from 'playwright-core';
import { createEntry, newService } from '../domain/document.mjs';
import { checkDocument } from '../domain/store-document.mjs';

test('Windows 편집기에서 입력·원본 연결·실행 취소·악보 변환을 수행한다',{timeout:55000},async t=>{
  const dir=await mkdtemp(join(tmpdir(),'scorefolio-editor-'));
  let app;
  try {
    await writeFile(join(dir,'app.cjs'),`
      const {app,BrowserWindow}=require('electron');
      app.setPath('userData',${JSON.stringify(join(dir,'profile'))});
      app.whenReady().then(()=>{
        const win=new BrowserWindow({width:1000,height:940,webPreferences:{sandbox:true,contextIsolation:true}});
        // 테스트 중 사용자가 실제 마우스를 창 위에서 움직이면 버튼 없는 이동이 끼어들어 Chromium이 포인터 캡처를 풀고,
        // 페이지 밖에서 끝나는 드래그가 적용되지 않는다. 자동 입력(CDP)만 받도록 OS 마우스 입력을 무시한다.
        win.setIgnoreMouseEvents(true);
        win.loadFile(${JSON.stringify(join(dir,'editor.html'))});
      });
    `);
    const editorUrl=new URL('../ui/editor.mjs',import.meta.url).href;
    const cssUrl=new URL('../ui/editor.css',import.meta.url).href;
    await writeFile(join(dir,'editor.html'),`<!doctype html><meta charset="utf-8">
      <link rel="stylesheet" href="${cssUrl}">
      <body style="margin:0"><button id="page-list" style="position:absolute;left:-100px">다른 페이지</button><div id="editor" style="height:100vh"></div><script type="module">
        import {mountEditor} from ${JSON.stringify(editorUrl)};
        const score={id:'sample',kind:'score',entryId:'sample-entry',sourcePage:0,assetId:'a',nativeWidth:100,nativeHeight:100,
          x:100,y:140,w:360,h:400,angle:0,crop:{x:0,y:0,w:100,h:100}};
        const canvas=document.createElement('canvas');
        canvas.width=canvas.height=100;
        const ctx=canvas.getContext('2d');
        ctx.fillStyle='#e9edf2'; ctx.fillRect(0,0,100,100);
        const bytes=new Uint8Array(await (await (await fetch(canvas.toDataURL())).blob()).arrayBuffer());
        window.snapshot={id:'page',form:'',key:'',items:[score]};
        window.statuses=[];
        window.draftPages=[];
        window.pasteAllowed=true;
        Object.defineProperty(navigator,'clipboard',{
          value:{writeText:async text=>{ window.toolbarClipboard=text; }},
        });
        window.mountTestEditor=options=>mountEditor(document.querySelector('#editor'),{
          getAsset:async()=>({bytes,mime:'image/png'}),
          onChange:page=>{ window.snapshot=page; editor.show(page); },
          onStatus:status=>statuses.push(status),
          onDraftPage:page=>draftPages.push(page),
          canPasteScore:entryId=>entryId==='sample-entry' && pasteAllowed,
          ...options,
        });
        window.editor=mountTestEditor();
        editor.show(snapshot);
      </script></body>`);
    const env={...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    app=await electron.launch({args:[join(dir,'app.cjs'),'--force-device-scale-factor=1.25'],env});
    const win=await app.firstWindow();
    win.setDefaultTimeout(5000);
    const errors=[];
    win.on('pageerror',error=>errors.push(error.message));
    const current=()=>win.evaluate(()=>window.snapshot);
    const button=name=>win.getByRole('button',{name,exact:true});
    const score=win.locator('svg [data-id="sample"]');
    await score.waitFor();
    const canvas=win.locator('.score-editor__art');
    const viewport=win.getByLabel('악보 편집 캔버스',{exact:true});
    const field=win.getByRole('textbox',{name:'악보 텍스트',exact:true});
    const symbols=button('기호');
    const symbolMenu=win.getByRole('menu',{name:'기호 선택',exact:true});
    const symbol=name=>symbolMenu.getByRole('menuitemradio',{name,exact:true});
    const tooltip=locator=>locator.evaluate(node=>{
      const {content}=getComputedStyle(node,'::after');
      return content==='none'?'':content;
    });
    const at=async(x,y)=>{
      const box=await canvas.boundingBox();
      return {x:box.x+x*box.width/595.28,y:box.y+y*box.height/841.89};
    };
    const click=async(x,y,count=1)=>{
      const p=await at(x,y);
      await win.mouse.click(p.x,p.y,{clickCount:count});
    };
    const afterLayout=()=>win.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const beginDrag=async(x1,y1,x2,y2)=>{
      const a=await at(x1,y1);
      const b=await at(x2,y2);
      await win.mouse.move(a.x,a.y); await win.mouse.down();
      await win.mouse.move(b.x,b.y,{steps:8});
    };
    const drag=async(...points)=>{await beginDrag(...points); await win.mouse.up();};
    const initial=await current();
    const showKeepingTool=async next=>win.evaluate(page=>{window.snapshot=page; editor.show(page);},next);
    // 편집 도구는 페이지를 옮겨도 유지되므로, 각 시나리오는 선택 도구에서 시작하도록 되돌린다.
    const show=async next=>{
      await showKeepingTool(next);
      const select=button('선택');
      if (next && await select.getAttribute('aria-pressed')!=='true') await select.click();
    };
    const setWindow=async(width,height)=>{
      await app.evaluate(({BrowserWindow},size)=>BrowserWindow.getAllWindows()[0].setContentSize(size.width,size.height),{width,height});
      await win.waitForFunction(size=>Math.abs(innerWidth-size.width)<30 && Math.abs(innerHeight-size.height)<30,{width,height});
    };

    await t.test('마그넷은 드래그에만 작동하고 Alt와 Esc로 풀리며 놓으면 안내선이 사라진다',async()=>{
      const sample={...initial,items:[{id:'moving',kind:'mask',x:100,y:210,w:40,h:40,parentId:null}]};
      await show(sample);
      const guides=win.locator('.score-editor__guide');
      await beginDrag(120,230,294,230);
      assert.ok(await guides.count()>0);
      await win.keyboard.down('Alt');
      assert.equal(await guides.count(),0);
      await win.keyboard.up('Alt');
      assert.ok(await guides.count()>0);
      await win.keyboard.press('Escape');
      await win.mouse.up();
      assert.equal(await guides.count(),0);
      assert.deepEqual(await current(),sample);
      await drag(120,230,294,230);
      assert.ok(Math.abs((await current()).items[0].x-277.64)<0.01);
      assert.equal(await guides.count(),0);
      await button('자동 맞춤').click();
      await show(sample);
      await beginDrag(120,230,294,230);
      assert.ok(await guides.count()>0);
      await win.mouse.up();
      assert.ok((await current()).items[0].x<276);
      await button('자동 맞춤').click();
      await show(initial);
    });

    await t.test('창 너비와 확대 모드에 관계없이 선택 전환은 페이지와 스크롤 위치를 유지한다',async()=>{
      const items=[...initial.items,{id:'stamp',kind:'part',text:'A',x:320,y:260,parentId:null},
        {id:'cover',kind:'mask',x:260,y:290,w:50,h:20,parentId:null}];
      const geometry=async()=>[await canvas.boundingBox(),await viewport.evaluate(n=>[n.scrollLeft,n.scrollTop])];
      try {
        for (const width of [970,450]) {
          await setWindow(width,810);
          await show({...initial,id:'selection-'+width,items});
          await canvas.locator('[data-id="stamp"]').waitFor();
          for (const fixed of [false,true]) {
            if (fixed) {
              await button('확대').click();
              await viewport.evaluate(n=>n.scrollTo(15,40));
            }
            const before=await geometry();
            for (const [x,y] of [[200,240],[330,270],[285,300],[60,250]]) {
              await click(x,y);
              assert.deepEqual(await geometry(),before);
            }
          }
        }
      } finally {
        await setWindow(1000,900);
      }
    });

    await t.test('스크롤바가 남은 상태에서도 화면 맞춤 배율은 첫 계산에서 확정된다',async()=>{
      await setWindow(450,810);
      try {
        const zoomIn=async id=>{
          await show({...initial,id});
          await button('확대').click();
          assert.ok(await viewport.evaluate(n=>n.scrollWidth>n.clientWidth||n.scrollHeight>n.clientHeight));
        };
        await zoomIn('fit-show-a');
        const shown=await win.evaluate(async page=>{
          const width=()=>document.querySelector('.score-editor__paper').getBoundingClientRect().width;
          window.snapshot=page; editor.show(page);
          const first=width();
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          return {first,settled:width()};
        },{...initial,id:'fit-show-b'});
        assert.equal(shown.first,shown.settled,'show() 직후 배율과 한 프레임 뒤 배율이 같아야 한다');
        await zoomIn('fit-button');
        const fitted=await win.evaluate(async()=>{
          const width=()=>document.querySelector('.score-editor__paper').getBoundingClientRect().width;
          document.querySelector('[data-act="fit"]').click();
          const first=width();
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
          return {first,settled:width()};
        });
        assert.equal(fitted.first,fitted.settled,'[화면 맞춤] 직후 배율과 한 프레임 뒤 배율이 같아야 한다');
      } finally {
        await setWindow(1000,900);
      }
    });

    await t.test('Ctrl 휠은 포인터 아래 페이지 좌표를 고정하고 일반 휠은 스크롤한다',async()=>{
      await setWindow(450,810);
      try {
        await show({...initial,id:'wheel'});
        await score.waitFor();
        const p=await at(135,260);
        const dispatch=async(ctrl,deltaY)=>viewport.evaluate((n,{ctrl,deltaY,p})=>n.dispatchEvent(
          new WheelEvent('wheel',{bubbles:true,cancelable:true,ctrlKey:ctrl,deltaY,clientX:p.x,clientY:p.y})),{ctrl,deltaY,p});
        const before=await canvas.boundingBox();
        assert.equal(await dispatch(true,-120),false);
        assert.ok((await canvas.boundingBox()).width>before.width);
        const checkPointer=async()=>{
          const after=await at(135,260);
          assert.ok(Math.hypot(after.x-p.x,after.y-p.y)<2,JSON.stringify({p,after}));
        };
        await checkPointer();
        assert.equal(await dispatch(true,120),false);
        await checkPointer();
        assert.equal(await dispatch(false,120),true);
        await win.mouse.move(p.x,p.y);
        await win.keyboard.down('Control');
        try {await win.mouse.wheel(0,-120);} finally {await win.keyboard.up('Control');}
        await win.waitForFunction(w=>document.querySelector('.score-editor__paper').getBoundingClientRect().width>w+1,before.width);
        await checkPointer();
        const scrollTop=await viewport.evaluate(n=>n.scrollTop);
        await win.mouse.wheel(0,140);
        await win.waitForFunction(top=>document.querySelector('.score-editor__viewport').scrollTop>top,scrollTop);
      } finally {
        await setWindow(1000,900);
      }
    });

    await t.test('Ctrl+휠 확대는 deltaY에 비례하고 연속 이벤트는 프레임당 한 번만 다시 그린다',async()=>{
      await show({...initial,id:'wheel-proportional'});
      await score.waitFor();
      const p=await at(135,260);
      const burst=(deltaY,count)=>win.evaluate(async({deltaY,count,p})=>{
        const view=document.querySelector('.score-editor__viewport');
        const art=document.querySelector('.score-editor__art');
        const paper=document.querySelector('.score-editor__paper');
        const original=Element.prototype.getBoundingClientRect;
        let repaints=0;
        // renderPage는 시작할 때 한 번 art의 크기를 읽으므로 호출 횟수로 repaint를 센다.
        Element.prototype.getBoundingClientRect=function(){ if (this===art) repaints++; return original.call(this); };
        try {
          for (let i=0;i<count;i++) view.dispatchEvent(new WheelEvent('wheel',
            {bubbles:true,cancelable:true,ctrlKey:true,deltaY,clientX:p.x,clientY:p.y}));
          await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        } finally { Element.prototype.getBoundingClientRect=original; }
        return {width:original.call(paper).width,repaints};
      },{deltaY,count,p});
      await button('화면 맞춤').click();
      const base=(await canvas.boundingBox()).width;
      const many=await burst(-10,10);
      await button('화면 맞춤').click();
      const single=await burst(-100,1);
      assert.ok(Math.abs(many.width/single.width-1)<0.01,JSON.stringify({many,single,base}));
      assert.ok(many.width>base*1.1);
      assert.equal(many.repaints,1,'연속 휠 이벤트는 정확히 한 번만 다시 그린다 '+many.repaints);
    });

    await t.test('devicePixelRatio가 바뀌면 다시 렌더링한다',async()=>{
      await win.evaluate(()=>{
        editor.destroy();
        window.dprListeners=[];
        window.nativeMatchMedia=window.matchMedia;
        window.matchMedia=query=>({media:query,matches:true,
          addEventListener:(type,listener)=>{ if (type==='change') dprListeners.push(listener); },
          removeEventListener:()=>{}});
        window.editor=mountTestEditor();
        editor.show({...snapshot,id:'dpr'});
      });
      await score.waitFor();
      await win.evaluate(()=>{ document.querySelector('svg [data-id="sample"]').dataset.stale='1'; });
      await win.evaluate(()=>{ for (const listener of dprListeners.splice(0)) listener({matches:false}); });
      await win.waitForFunction(()=>{
        const node=document.querySelector('svg [data-id="sample"]');
        return node && !node.dataset.stale;
      });
      await win.evaluate(()=>{ window.matchMedia=window.nativeMatchMedia; });
    });

    await t.test('한글 조합 중 입력된 하이픈 뒤의 부등호도 화살표로 바뀐다',async()=>{
      await show({...initial,id:'ime-arrow'});
      await viewport.press('t');
      await click(200,300);
      await field.fill('후렴');
      const cdp=await win.context().newCDPSession(win);
      try {
        await cdp.send('Input.dispatchKeyEvent',{type:'rawKeyDown',windowsVirtualKeyCode:229,key:'Process',code:'Minus'});
        await cdp.send('Input.insertText',{text:'-'});
        await cdp.send('Input.dispatchKeyEvent',{type:'keyUp',windowsVirtualKeyCode:189,key:'-',code:'Minus'});
      } finally { await cdp.detach(); }
      assert.equal(await field.innerText(),'후렴-');
      await win.keyboard.press('Shift+Period');
      assert.equal(await field.innerText(),'후렴→');
      await field.press('Escape');
    });

    await t.test('Ctrl 선택을 토글하고 악보·자식·독립 객체를 한 번씩 이동·복사·삭제·복구한다',async()=>{
      const scoreItem={...initial.items[0],x:100,y:150,w:100,h:100};
      const child={id:'child',kind:'mask',parentId:'sample',x:15,y:20,w:25,h:20};
      const free={...child,id:'free',parentId:null,x:250,y:180};
      const items=[scoreItem,child,free];
      await show({...initial,id:'group',items});
      await canvas.locator('[data-id="free"]').waitFor();
      const toggle=async(x,y)=>{
        await win.keyboard.down('Control');
        try {await click(x,y);} finally {await win.keyboard.up('Control');}
      };
      const outlines=win.locator('.score-editor__outline');
      await click(180,230);
      await toggle(125,180);
      await toggle(260,190);
      assert.equal(await outlines.count(),3);
      await toggle(125,180);
      assert.equal(await outlines.count(),2);
      await toggle(125,180);
      const drawnIds=['sample','child','free'];
      const positions=()=>Promise.all(drawnIds.map(id=>canvas.locator('[data-id="'+id+'"]').boundingBox()));
      const beforeDrag=await positions();
      await beginDrag(125,180,150,195);
      const duringDrag=await positions();
      for(let i=0;i<drawnIds.length;i++){
        assert.ok(duringDrag[i].x>beforeDrag[i].x+3 && duringDrag[i].y>beforeDrag[i].y+3,
          '여러 객체를 끌면 악보와 마킹이 포인터를 따라 화면에서 이동합니다.');
      }
      await win.mouse.up();
      const moved=(await current()).items;
      assert.ok(Math.abs(moved[0].x-125)<2);
      assert.deepEqual(moved[1],child);
      assert.ok(Math.abs(moved[2].x-275)<2);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,items);
      await viewport.press('Control+y');
      assert.deepEqual((await current()).items,moved);
      await button('복사').click();
      await button('붙여넣기').click();
      const pasted=(await current()).items;
      assert.equal(pasted.length,6);
      assert.equal(pasted[4].parentId,pasted[3].id);
      assert.equal(pasted[4].x,child.x);
      await button('삭제').click();
      assert.deepEqual((await current()).items,moved);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,pasted);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,moved);
      await click(200,230);
      await toggle(284,202);
      const clampOrigin=await positions();
      await beginDrag(200,230,-40,230);
      const clampedPreview=await positions();
      await win.mouse.up();
      const clamped=(await current()).items;
      assert.deepEqual(clamped.map(item=>item.id),drawnIds);
      assert.ok(Math.abs(clamped[0].x)<1e-9,'경계에서 멈춘다: '+clamped[0].x);
      assert.deepEqual(clamped[1],child);
      assert.equal(clamped[2].x-clamped[0].x,moved[2].x-moved[0].x);
      await afterLayout();
      const clampedOnScreen=await positions();
      for (let i=0;i<drawnIds.length;i++) {
        assert.ok(clampedPreview[i].x<clampOrigin[i].x-3);
        assert.ok(Math.abs(clampedPreview[i].x-clampedOnScreen[i].x)<1);
      }
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,moved);
      await show({...await current(),items:[]});
      assert.equal(await button('삭제').isDisabled(),true);
    });

    await t.test('Shift 클릭으로 객체를 선택에 추가하거나 제외한다',async()=>{
      const free={id:'free',kind:'mask',parentId:null,x:490,y:180,w:30,h:20};
      await show({...initial,id:'shift-selection',items:[...initial.items,free]});
      await canvas.locator('[data-id="free"]').waitFor();
      const outlines=win.locator('.score-editor__outline');
      await click(180,230);
      await win.keyboard.down('Shift');
      try {
        await click(500,190);
        assert.equal(await outlines.count(),2);
        await click(500,190);
        assert.equal(await outlines.count(),1);
      } finally {
        await win.keyboard.up('Shift');
      }
    });

    await t.test('Backspace는 선택한 객체를 삭제하고 텍스트 입력 중에는 글자만 지운다',async()=>{
      const mask={id:'bs',kind:'mask',parentId:null,x:250,y:180,w:30,h:20};
      await show({...initial,id:'backspace',items:[...initial.items,mask]});
      await canvas.locator('[data-id="bs"]').waitFor();
      await click(265,190);
      await viewport.press('Backspace');
      assert.deepEqual((await current()).items.map(item=>item.id),['sample']);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items.map(item=>item.id),['sample','bs']);
      await click(400,600,2);
      await field.fill('abc');
      await field.press('Backspace');
      assert.equal(await field.innerText(),'ab');
      assert.deepEqual((await current()).items.map(item=>item.id),['sample','bs']);
      await field.press('Escape');
      await win.evaluate(()=>{draftPages.length=0;});
    });

    await t.test('방향키는 선택 객체를 1pt, Shift+방향키는 10pt 이동하고 한 번에 실행 취소된다',async()=>{
      const free={id:'free',kind:'mask',parentId:null,x:250,y:180,w:30,h:20};
      const edge={id:'edge',kind:'mask',parentId:null,x:5,y:400,w:30,h:20};
      const linked={id:'linked',kind:'mask',parentId:'sample',scoreSpace:true,anchor:{x:50,y:50},x:0,y:0,w:10,h:10};
      const items=[...initial.items,free,edge,linked];
      await show({...initial,id:'arrows',items});
      await canvas.locator('[data-id="linked"]').waitFor();
      const itemOf=async id=>(await current()).items.find(item=>item.id===id);
      await click(265,190);
      await viewport.press('ArrowRight');
      assert.equal((await itemOf('free')).x,251);
      await viewport.press('Shift+ArrowDown');
      assert.equal((await itemOf('free')).y,190);
      await viewport.press('Control+z');
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,items);
      await win.keyboard.down('ArrowRight');
      await win.keyboard.down('ArrowRight');
      await win.keyboard.down('ArrowRight');
      await win.keyboard.up('ArrowRight');
      assert.equal((await itemOf('free')).x,253);
      await viewport.press('ArrowRight');
      assert.equal((await itemOf('free')).x,254);
      await viewport.press('Control+z');
      assert.equal((await itemOf('free')).x,253);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,items);
      await click(20,410);
      await viewport.press('ArrowLeft');
      assert.equal((await itemOf('edge')).x,4);
      await viewport.press('Shift+ArrowLeft');
      assert.equal((await itemOf('edge')).x,0);
      const before=(await current()).items;
      await viewport.press('ArrowLeft');
      assert.deepEqual((await current()).items,before);
      await click(290,350);
      const anchor=(await itemOf('linked')).anchor;
      await viewport.press('Shift+ArrowRight');
      const moved=(await itemOf('linked')).anchor;
      assert.equal((await itemOf('linked')).scoreSpace,true);
      assert.ok(Math.abs((moved.x-anchor.x)*3.6-10)<1e-6,'악보 배율을 거쳐 페이지에서 10pt 이동합니다.');
      assert.equal(moved.y,anchor.y);
    });

    await t.test('창 초점을 잃은 뒤의 방향키 이동은 새 실행 취소 단계가 된다',async()=>{
      const free={id:'free',kind:'mask',parentId:null,x:250,y:180,w:30,h:20};
      await show({...initial,id:'nudge-blur',items:[...initial.items,free]});
      await canvas.locator('[data-id="free"]').waitFor();
      await click(265,190);
      const x=async()=>(await current()).items.find(item=>item.id==='free').x;
      await win.keyboard.down('ArrowRight');
      await win.evaluate(()=>window.dispatchEvent(new Event('blur')));
      await win.keyboard.down('ArrowRight');
      await win.keyboard.up('ArrowRight');
      assert.equal(await x(),252);
      await viewport.press('Control+z');
      assert.equal(await x(),251);
    });

    await t.test('붙여넣기 오프셋은 여백 안에서 멈추고 다른 페이지에서는 처음부터 센다',async()=>{
      const free={id:'free',kind:'mask',parentId:null,x:250,y:180,w:30,h:20};
      await show({...initial,id:'paste-margin',items:[...initial.items,free]});
      await canvas.locator('[data-id="free"]').waitFor();
      await click(265,190);
      await win.locator('[data-act="copy"]').click();
      await win.evaluate(()=>{for (let i=0;i<70;i++) document.querySelector('[data-act="paste"]').click();});
      const last=(await current()).items.at(-1);
      assert.equal((await current()).items.length,72);
      assert.ok(last.x+last.w<=595.28+1e-6,'붙여넣은 객체가 종이 밖으로 나가지 않는다 '+(last.x+last.w));
      await show({...initial,id:'paste-other',items:[...initial.items,free]});
      await win.locator('[data-act="paste"]').click();
      const copy=(await current()).items.at(-1);
      assert.deepEqual([copy.x,copy.y],[free.x+9,free.y+9]);
    });

    await t.test('Ctrl로 마킹 두 개를 고르면 N개 선택 안내를 보인다',async()=>{
      const marks=[{id:'a',kind:'mask',parentId:null,x:250,y:180,w:30,h:20},{id:'b',kind:'mask',parentId:null,x:350,y:180,w:30,h:20}];
      await show({...initial,id:'multi-note',items:[...initial.items,...marks]});
      await canvas.locator('[data-id="b"]').waitFor();
      await canvas.locator('[data-id="a"]').click();
      await canvas.locator('[data-id="b"]').click({modifiers:['Control']});
      const note=win.locator('[data-note]');
      assert.equal(await note.isVisible(),true);
      assert.equal((await note.textContent()).trim(),'2개 선택 · Ctrl 또는 Shift를 누른 채 클릭해 선택을 바꾸세요.');
    });

    await t.test('불투명도가 다른 마킹을 함께 고르면 빈 값으로 보이고 바꾸면 한 번에 실행 취소된다',async()=>{
      const marks=[{id:'a',kind:'mask',parentId:null,x:250,y:180,w:30,h:20,opacity:0.4},
        {id:'b',kind:'mask',parentId:null,x:350,y:180,w:30,h:20,opacity:0.7}];
      const items=[...initial.items,...marks];
      await show({...initial,id:'multi-opacity',items});
      await canvas.locator('[data-id="b"]').waitFor();
      await canvas.locator('[data-id="a"]').click();
      await canvas.locator('[data-id="b"]').click({modifiers:['Control']});
      const opacity=win.getByRole('spinbutton',{name:'불투명도',exact:true});
      assert.equal(await opacity.inputValue(),'');
      assert.equal(await opacity.getAttribute('placeholder'),'–');
      assert.equal(await opacity.getAttribute('aria-description'),'여러 값');
      await opacity.fill('50');
      await opacity.press('Tab');
      assert.deepEqual((await current()).items.slice(1).map(item=>item.opacity),[0.5,0.5]);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,items);
    });

    await t.test('값이 바뀌지 않는 다중 속성 편집은 실행 취소 기록을 남기지 않는다',async()=>{
      const marks=[{id:'a',kind:'mask',parentId:null,x:250,y:180,w:30,h:20,opacity:1},
        {id:'b',kind:'mask',parentId:null,x:350,y:180,w:30,h:20,opacity:1}];
      await show({...initial,id:'multi-noop',items:[...initial.items,...marks]});
      await canvas.locator('[data-id="b"]').waitFor();
      await canvas.locator('[data-id="a"]').click();
      await canvas.locator('[data-id="b"]').click({modifiers:['Control']});
      const opacity=win.getByRole('spinbutton',{name:'불투명도',exact:true});
      assert.equal(await opacity.inputValue(),'100');
      assert.equal(await opacity.getAttribute('aria-description'),'퍼센트(%) 단위','단위는 접근 설명으로 알린다');
      await opacity.evaluate(input=>{input.value='100'; input.dispatchEvent(new Event('change',{bubbles:true}));});
      assert.equal(await button('실행 취소').isDisabled(),true);
    });

    await t.test('Ctrl+A는 현재 페이지의 모든 객체를 선택한다',async()=>{
      const marks=[{id:'a',kind:'mask',parentId:null,x:250,y:180,w:30,h:20},{id:'b',kind:'mask',parentId:null,x:350,y:180,w:30,h:20}];
      await show({...initial,id:'select-all',items:[...initial.items,...marks]});
      await canvas.locator('[data-id="b"]').waitFor();
      await viewport.press('h');
      await viewport.press('Control+a');
      assert.equal(await win.locator('.score-editor__outline').count(),3);
      assert.equal(await button('삭제').isEnabled(),true);
      assert.equal(await button('선택').getAttribute('aria-pressed'),'true');
      await button('삭제').click();
      assert.deepEqual((await current()).items,[]);
    });

    await t.test('붙여넣기를 반복하면 오프셋이 누적되고 연결 가림은 악보 배율을 거쳐 같은 거리를 이동한다',async()=>{
      const free={id:'free',kind:'mask',parentId:null,x:250,y:180,w:30,h:20};
      const linked={id:'linked',kind:'mask',parentId:'sample',scoreSpace:true,anchor:{x:50,y:50},x:0,y:0,w:10,h:10};
      await show({...initial,id:'paste-offset',items:[...initial.items,free,linked]});
      await canvas.locator('[data-id="linked"]').waitFor();
      await click(265,190);
      await button('복사').click();
      for (const n of [1,2,3]) {
        await button('붙여넣기').click();
        assert.equal((await current()).items.at(-1).x,250+9*n);
      }
      await click(290,350);
      await button('복사').click();
      for (const n of [1,2]) {
        await button('붙여넣기').click();
        const copy=(await current()).items.at(-1);
        assert.equal(copy.scoreSpace,true);
        assert.equal(copy.parentId,'sample');
        assert.ok(Math.abs((copy.anchor.x-50)*3.6-9*n)<1e-6);
      }
    });

    await t.test('파트 도장은 6px 이하로 움직인 클릭에도 찍힌다',async()=>{
      await show({...initial,id:'part-slop'});
      await score.waitFor();
      await viewport.press('p');
      const p=await at(60,500);
      await win.mouse.move(p.x,p.y);
      await win.mouse.down();
      await win.mouse.move(p.x+5,p.y+2);
      await win.mouse.up();
      assert.equal((await current()).items.filter(item=>item.kind==='part').length,1);
      await win.mouse.move(p.x,p.y+60);
      await win.mouse.down();
      await win.mouse.move(p.x+20,p.y+60);
      await win.mouse.up();
      assert.equal((await current()).items.filter(item=>item.kind==='part').length,1,'크게 끌면 도장을 찍지 않습니다.');
    });

    await t.test('텍스트 입력 중 다른 객체를 클릭하면 입력을 확정하고 그 객체를 선택한다',async()=>{
      const cover={id:'cover',kind:'mask',parentId:null,x:490,y:180,w:30,h:20};
      await show({...initial,id:'typing-click',items:[...initial.items,cover]});
      await canvas.locator('[data-id="cover"]').waitFor();
      await click(400,600,2);
      await field.fill('hello');
      await click(500,190);
      assert.equal(await field.isVisible(),false);
      assert.deepEqual((await current()).items.map(item=>item.kind),['score','mask','text']);
      await button('삭제').click();
      assert.deepEqual((await current()).items.map(item=>item.kind),['score','text']);
      await win.evaluate(()=>{draftPages.length=0;});
    });

    await t.test('얇은 슬래시를 4px 떨어진 곳에서 클릭해도 지우개가 지운다',async()=>{
      const thin={id:'thin',kind:'line',parentId:null,size:1,points:[[200,600],[300,600]]};
      await show({...initial,id:'thin-hit',items:[...initial.items,thin]});
      await canvas.locator('[data-id="thin"]').waitFor({state:'attached'});
      await viewport.press('e');
      const p=await at(250,600);
      await win.mouse.click(p.x,p.y+14);
      assert.equal((await current()).items.length,2);
      await win.mouse.click(p.x,p.y+4);
      assert.equal((await current()).items.length,1);
    });

    await t.test('여러 마킹을 선택하고 색을 바꾸면 모두 바뀌고 한 번에 실행 취소된다',async()=>{
      const marks=[{id:'a',kind:'mask',parentId:null,color:'#ffffff',x:250,y:180,w:30,h:20},
        {id:'b',kind:'mask',parentId:null,color:'#eeeeee',x:350,y:180,w:30,h:20}];
      const items=[...initial.items,...marks];
      await show({...initial,id:'multi-color',items});
      await canvas.locator('[data-id="b"]').waitFor();
      await click(265,190);
      await win.keyboard.down('Control');
      try {await click(365,190);} finally {await win.keyboard.up('Control');}
      const palette=win.getByRole('group',{name:'빠른 색상',exact:true});
      await palette.getByRole('button',{name:'미색',exact:true}).click();
      assert.deepEqual((await current()).items.slice(1).map(item=>item.color),['#fff8e8','#fff8e8']);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,items);
    });

    await t.test('같은 종류의 마킹을 여러 개 선택하면 종류별 속성도 모두에 적용하고 종류가 섞이면 공통 속성만 보인다',async()=>{
      const texts=[{id:'t1',kind:'text',parentId:null,text:'가',x:200,y:300,size:20},
        {id:'t2',kind:'text',parentId:null,text:'나',x:300,y:300,size:30}];
      const cover={id:'cover',kind:'mask',parentId:null,x:400,y:300,w:30,h:20};
      const items=[...initial.items,...texts,cover];
      await show({...initial,id:'multi-size',items});
      await canvas.locator('[data-id="t2"]').waitFor();
      const size=win.getByRole('spinbutton',{name:'크기',exact:true});
      await canvas.locator('[data-id="t1"] text').click();
      await canvas.locator('[data-id="t2"] text').click({modifiers:['Control']});
      await size.waitFor();
      await size.fill('40');
      await size.press('Tab');
      assert.deepEqual((await current()).items.slice(1,3).map(item=>item.size),[40,40]);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,items);
      await canvas.locator('[data-id="cover"]').click({modifiers:['Control']});
      assert.equal(await size.isVisible(),false);
      assert.equal(await win.getByRole('spinbutton',{name:'불투명도',exact:true}).isVisible(),true);
    });

    await t.test('텍스트 입력 중 다른 객체를 클릭한 뒤 키보드 Delete로 그 객체를 삭제한다',async()=>{
      const cover={id:'cover',kind:'mask',parentId:null,x:490,y:180,w:30,h:20};
      await show({...initial,id:'typing-click-key',items:[...initial.items,cover]});
      await canvas.locator('[data-id="cover"]').waitFor();
      await click(400,600,2);
      await field.fill('hello');
      await click(500,190);
      await win.keyboard.press('Delete');
      assert.deepEqual((await current()).items.map(item=>item.kind),['score','text']);
      await win.evaluate(()=>{draftPages.length=0;});
    });

    await t.test('다시 실행이 실패하면 다시 실행 버튼이 비활성화된다',async()=>{
      await show({...initial,id:'redo-failure',items:[]});
      await win.evaluate(()=>editor.insertScores([{id:'inserted',kind:'score',entryId:'sample-entry',sourcePage:0,assetId:'a',
        nativeWidth:100,nativeHeight:100,x:100,y:140,w:360,h:400,angle:0,crop:{x:0,y:0,w:100,h:100}}],
      direction=>direction==='redo'?false:undefined));
      assert.equal((await current()).items.length,1);
      await viewport.press('Control+z');
      assert.equal(await button('다시 실행').isEnabled(),true);
      await button('다시 실행').click();
      assert.equal((await current()).items.length,0);
      assert.equal(await button('다시 실행').isDisabled(),true);
    });

    await t.test('회전한 악보의 크기 조절 핸들은 각도에 맞춰 회전한 커서를 쓴다',async()=>{
      const cursor=handle=>win.locator('.score-editor__handle[data-handle="'+handle+'"]')
        .evaluate(node=>getComputedStyle(node).cursor);
      for (const [angle,expected] of [[0,['ew-resize','ns-resize']],[45,['nwse-resize','nesw-resize']],[90,['ns-resize','ew-resize']]]) {
        await show({...initial,id:'handle-cursor-'+angle,items:[{...initial.items[0],angle}]});
        await score.waitFor();
        await click(280,340);
        assert.deepEqual([await cursor('e'),await cursor('s')],expected);
      }
    });

    await t.test('Shift로 빠르게 두 번 클릭해도 텍스트나 도장 편집을 열지 않는다',async()=>{
      const stamp={id:'stamp',kind:'part',text:'A',x:320,y:260,parentId:null};
      await show({...initial,id:'shift-double-click',items:[...initial.items,stamp]});
      const stampNode=canvas.locator('[data-id="stamp"]');
      await stampNode.waitFor();
      await win.keyboard.down('Shift');
      try {await click(500,190,2);} finally {await win.keyboard.up('Shift');}
      assert.equal(await field.isVisible(),false);
      await stampNode.dblclick({modifiers:['Shift']});
      assert.equal(await viewport.evaluate(node=>document.activeElement===node),true);
    });

    await t.test('파트 도장을 한 번 클릭해 연속 배치하고 악보 근처에서도 연결한다',async()=>{
      await show({...initial,id:'part-placement'});
      await score.waitFor();
      await viewport.press('p');
      assert.equal(await button('파트 도장').getAttribute('aria-pressed'),'true');
      await button('B').click();
      await click(110,170);
      await click(85,235);
      // 악보 왼쪽 여백에 40pt 떨어져 놓은 도장도 연결하고, 48pt보다 멀면 페이지에 둔다.
      await click(60,300);
      await click(40,260);
      const stamps=(await current()).items.slice(1);
      assert.deepEqual(stamps.map(({kind,text,stampStyle,notation,parentId,color})=>({kind,text,stampStyle,notation,parentId,color})),
        ['sample','sample','sample',null].map(parentId=>({kind:'part',text:'B',stampStyle:'outline',notation:'letters',parentId,color:'#1e3a8a'})));
      assert.equal(stamps[3].size,18);
      // 클릭점이 도장(18pt, 폭·높이 27pt) 가운데가 된다.
      assert.ok(Math.abs(stamps[3].x+13.5-40)<2 && Math.abs(stamps[3].y+13.5-260)<2,JSON.stringify(stamps[3]));
      assert.equal(await button('파트 도장').getAttribute('aria-pressed'),'true');
      await win.keyboard.press('Control+z');
      assert.deepEqual((await current()).items.slice(1),stamps.slice(0,3));
    });

    await t.test('파트 표기와 모양을 따로 고르고 선택한 도장의 글자·크기·색·모양을 수정한다',async()=>{
      await show({...initial,id:'part-editing'});
      await score.waitFor();
      await button('파트 도장').click();
      await win.locator('[data-notation="sections"]').click();
      await button('V 벌스').click();
      await button('채움').click();
      await click(520,170);
      const placed=(await current()).items.at(-1);
      assert.deepEqual([placed.text,placed.stampStyle,placed.notation],['V','filled','sections']);
      const stamp=win.locator(`.score-editor__art [data-id="${placed.id}"]`);
      await stamp.waitFor();
      await button('선택').click();
      const partText=win.getByRole('textbox',{name:'도장 글자',exact:true});
      await stamp.dblclick();
      assert.equal(await field.isVisible(),false);
      assert.equal(await partText.evaluate(node=>document.activeElement===node),true);
      await partText.fill('1234567890123');
      await partText.press('Enter');
      assert.deepEqual((await current()).items.at(-1),placed);
      await partText.dispatchEvent('compositionstart');
      await partText.fill('ㅎ');
      assert.deepEqual((await win.evaluate(()=>editor.flush())).items.at(-1),placed);
      assert.equal(await win.evaluate(()=>draftPages.length),0);
      await partText.dispatchEvent('compositionend');
      assert.equal(await win.evaluate(()=>draftPages.at(-1)?.items.at(-1)?.text),'ㅎ');
      await partText.fill(' V1 ');
      assert.equal(await win.evaluate(()=>draftPages.at(-1)?.items.at(-1)?.text),'V1');
      assert.deepEqual((await current()).items.at(-1),placed);
      const flushed=await win.evaluate(()=>editor.flush());
      assert.equal(flushed.items.at(-1).text,'V1');
      await partText.press('Tab');
      await button('실행 취소').click();
      assert.deepEqual((await current()).items.at(-1),placed);
      await button('다시 실행').click();
      await button('글자만').click();
      await button('진한 빨강').click();
      const partSize=win.getByRole('spinbutton',{name:'크기',exact:true});
      await partSize.fill('24');
      await partSize.press('Tab');
      const edited=(await current()).items.at(-1);
      assert.deepEqual(edited,{...placed,text:'V1',stampStyle:'plain',color:'#991b1b',size:24});
      await button('복사').click();
      await button('붙여넣기').click();
      const copy=(await current()).items.at(-1);
      assert.notEqual(copy.id,edited.id);
      assert.deepEqual(copy,{...edited,id:copy.id,x:edited.x+9,y:edited.y+9});
      await button('실행 취소').click();
      assert.deepEqual((await current()).items.at(-1),edited);
      await stamp.waitFor();
      const b=await stamp.boundingBox();
      await beginDrag(edited.x+16,edited.y+12,edited.x+36,edited.y+42);
      assert.ok((await stamp.boundingBox()).x>b.x+3);
      assert.deepEqual((await current()).items.at(-1),edited);
      await win.mouse.up();
      const moved=(await current()).items.at(-1);
      assert.ok(Math.abs(moved.x-edited.x-20)<2,`${moved.x-edited.x} × ${moved.y-edited.y}`);
      assert.ok(Math.abs(moved.y-edited.y-30)<2);
      assert.ok((await stamp.boundingBox()).x>b.x);
      await button('파트 도장').click();
      assert.equal(await partText.inputValue(),'V');
      assert.equal(await button('채움').getAttribute('aria-pressed'),'true');
    });

    await t.test('도장 옵션을 연 상태에서 다른 마킹을 클릭해도 마킹 위치와 이력을 유지한다',async()=>{
      const part={id:'part',kind:'part',text:'B',stampStyle:'outline',notation:'letters',x:490,y:220,parentId:null};
      const mask={id:'mask',kind:'mask',x:500,y:420,w:65,h:37,parentId:null};
      const items=[...initial.items,part,mask];
      await show({...initial,id:'part-selection',items});
      await canvas.locator('[data-id="part"]').click();
      assert.equal(await win.getByRole('textbox',{name:'도장 글자'}).isVisible(),true);
      await canvas.locator('[data-id="mask"]').click();
      assert.deepEqual((await current()).items,items);
      assert.equal(await button('실행 취소').isDisabled(),true);
    });

    await t.test('악보 한 축을 늘려도 새 도장과 글자의 비율과 펜 점의 원형을 보존한다',async()=>{
      const piece={...initial.items[0],w:200,h:200};
      // 표시 없이 저장된 기존 연결 가림은 악보 크기 조절 직전에 같은 위치의 원본 좌표로 바뀐다.
      const legacy={id:'legacy-mask',kind:'mask',parentId:piece.id,anchor:{x:85,y:90},x:0,y:0,w:10,h:5};
      await show({...initial,id:'mark-aspect',items:[piece,legacy]});
      await score.waitFor();
      await viewport.press('p');
      await click(145,180);
      const markNode=async()=>canvas.locator(`[data-id="${(await current()).items.at(-1).id}"]`);
      const stamp=await markNode();
      await stamp.waitFor();
      const stampBox=()=>stamp.locator('rect').boundingBox();
      const first=await stampBox();
      // 파트 도장 도구에서 글자 키는 도장 글자이므로 Esc로 선택 도구에 돌아온다.
      await viewport.press('Escape');
      await click(260,290);
      const beforeStretch=(await current()).items;
      await drag(300,240,500,240);
      assert.ok((await current()).items[0].w>390);
      const converted=(await current()).items[1];
      assert.equal(converted.scoreSpace,true);
      await button('실행 취소').click();
      assert.deepEqual((await current()).items,beforeStretch);
      await button('다시 실행').click();
      assert.deepEqual((await current()).items[1],converted);
      await afterLayout();
      const stretched=await stampBox();
      assert.ok(Math.abs(first.width/first.height-stretched.width/stretched.height)<0.04);
      assert.ok(stretched.x>first.x+15,'도장의 기준점은 늘어난 악보의 위치를 따른다');

      await viewport.press('p');
      await click(240,185);
      const newStamp=await markNode();
      const added=await newStamp.locator('rect').boundingBox();
      assert.ok(Math.abs(first.width/first.height-added.width/added.height)<0.04);
      await viewport.press('Escape');
      await viewport.press('t');
      await click(245,230);
      const fontAxes=async locator=>locator.evaluate(node=>{
        const {a,b,c,d}=node instanceof SVGElement?node.getScreenCTM():new DOMMatrix(getComputedStyle(node).transform);
        return Math.hypot(a,b)/Math.hypot(c,d);
      });
      const typingRatio=await fontAxes(field);
      assert.ok(Math.abs(typingRatio-1)<0.001);
      await field.fill('비율 유지');
      await field.press('Control+Enter');
      const text=await markNode();
      assert.ok(Math.abs(await fontAxes(text.locator('text'))-1)<0.001);
      await viewport.press('b');
      await click(240,280);
      const dot=await markNode();
      const round=await dot.locator('circle').boundingBox();
      assert.ok(Math.abs(round.width/round.height-1)<0.001);

      await viewport.press('m');
      await drag(250,305,290,325);
      const mask=await markNode();
      const maskBox=()=>mask.locator('rect').boundingBox();
      const cover=await maskBox();
      assert.ok(Math.abs(cover.width/cover.height-2)<0.05);
      await viewport.press('a');
      await drag(315,310,370,310);
      const arrow=await markNode();
      const arrowBox=()=>arrow.locator('polyline').first().boundingBox();
      const arrowBefore=await arrowBox();
      const drawn=(await current()).items.slice(2);
      assert.deepEqual(drawn.map(item=>item.scoreSpace===true),drawn.map(item=>item.kind==='mask'));

      await viewport.press('v');
      await click(395,190);
      const beforeResize=(await current()).items;
      const [scoreBefore]=beforeResize;
      await drag(scoreBefore.x+scoreBefore.w/2,scoreBefore.y+scoreBefore.h,300,530);
      const scoreAfter=(await current()).items[0];
      assert.ok(scoreAfter.h>360);
      await afterLayout();
      const covered=await maskBox();
      assert.ok(Math.abs(covered.width/cover.width-1)<0.03);
      assert.ok(Math.abs(covered.height/cover.height-scoreAfter.h/scoreBefore.h)<0.05,'가림 높이는 악보 높이 비율만큼 늘어난다');
      const arrowAfter=await arrowBox();
      assert.ok(Math.abs(arrowAfter.width/arrowAfter.height-arrowBefore.width/arrowBefore.height)<0.05);
      await button('실행 취소').click();
      assert.deepEqual((await current()).items,beforeResize);
      await afterLayout();
      const restored=await maskBox();
      assert.ok(Math.abs(restored.height/cover.height-1)<0.03);
      await button('다시 실행').click();
      await newStamp.click();
      const beforeCopy=await newStamp.locator('rect').boundingBox();
      await button('복사').click();
      await show({...initial,id:'mark-aspect-paste',items:[]});
      await button('붙여넣기').click();
      const [pasted]=(await current()).items;
      assert.equal(pasted.kind,'part');
      assert.equal(pasted.parentId,null);
      const pastedBox=await (await markNode()).locator('rect').boundingBox();
      assert.ok(Math.abs(pastedBox.width/pastedBox.height-beforeCopy.width/beforeCopy.height)<0.04);
    });

    await t.test('편집기가 그리거나 변환한 scoreSpace 가림·형광펜은 문서 검증을 통과한다',async()=>{
      const piece={...initial.items[0],w:200,h:200};
      // 표시 없이 저장된 기존 연결 마킹은 악보 크기 조절 직전에 scoreSpace로 바뀐다.
      const legacy=[
        {id:'legacy-mask',kind:'mask',parentId:piece.id,anchor:{x:85,y:90},x:0,y:0,w:10,h:5},
        {id:'legacy-stroke',kind:'highlight',parentId:piece.id,anchor:{x:20,y:30},points:[[0,0],[10,2]],size:4},
        {id:'legacy-segment',kind:'highlight',parentId:piece.id,anchor:{x:20,y:60},x:0,y:0,w:15,h:0,size:4},
      ];
      await show({...initial,id:'score-space-check',items:[piece,...legacy]});
      await score.waitFor();
      await viewport.press('m');
      await drag(150,200,190,220);
      await viewport.press('h');
      await drag(150,260,220,265);
      await viewport.press('v');
      await click(260,290);
      await drag(300,240,500,240);
      const page=await current();
      assert.ok(page.items[0].w>390);
      assert.deepEqual(page.items.slice(1).map(item=>[item.kind,item.scoreSpace]),
        [['mask',true],['highlight',true],['highlight',true],['mask',true],['highlight',true]]);
      const entry={...createEntry('곡',piece.assetId),id:piece.entryId};
      assert.doesNotThrow(()=>checkDocument({...newService(),entries:[entry],pages:[page]}));
    });

    await t.test('도장 도구로 기존 도장을 누르면 선택하고, 끌면 한 단계로 이동한다',async()=>{
      const part={id:'direct-part',kind:'part',text:'A',stampStyle:'outline',notation:'letters',x:500,y:260,parentId:null};
      const items=[...initial.items,part];
      await show({...initial,id:'direct-part',items});
      await canvas.locator('[data-id="direct-part"]').waitFor();
      await viewport.press('p');
      await click(510,270);
      assert.deepEqual((await current()).items,items);
      assert.equal(await button('실행 취소').isDisabled(),true);
      await drag(510,270,535,305);
      const moved=(await current()).items;
      assert.equal(moved.length,2);
      assert.ok(Math.abs(moved[1].x-525)<2 && Math.abs(moved[1].y-295)<2);
      assert.equal(await button('파트 도장').getAttribute('aria-pressed'),'true');
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,items);
      // 기존 도장을 고른 뒤 빈 곳을 누르면 새 도장을 찍지 않고 선택을 풀어 선택 도구로 돌아온다.
      await click(540,355);
      assert.equal((await current()).items.length,2);
      assert.equal(await button('선택').getAttribute('aria-pressed'),'true');
      await viewport.press('p');
      await click(540,355);
      assert.equal((await current()).items.length,3);
    });

    await t.test('텍스트와 기호는 같은 도구로 이동하고 다른 기호와 펜은 같은 위치에서 그린다',async()=>{
      const line={id:'direct-line',kind:'line',parentId:null,points:[[150,270],[190,270],[180,264],[190,270],[180,276]],size:4};
      const text={id:'direct-text',kind:'text',parentId:null,x:150,y:180,size:18,text:'텍스트를 이동합니다'};
      const items=[...initial.items,line,text];
      await show({...initial,id:'direct-tools',items});
      const textNode=canvas.locator('[data-id="direct-text"] text');
      await textNode.waitFor();
      const box=await textNode.boundingBox();
      await viewport.press('t');
      await win.mouse.move(box.x+8,box.y+box.height/2);
      await win.mouse.down();
      await win.mouse.move(box.x+38,box.y+box.height/2+20,{steps:6});
      await win.mouse.up();
      const moved=(await current()).items.at(-1);
      assert.equal(moved.id,text.id);
      assert.ok(moved.x>text.x+20 && moved.y>text.y+12);
      assert.equal(await field.isVisible(),false);
      await textNode.click();
      assert.equal(await field.innerText(),text.text);
      await field.press('Escape');

      await viewport.press('a');
      await drag(160,270,190,297);
      const arrow=(await current()).items[1];
      assert.equal((await current()).items.length,3);
      assert.ok(Math.abs(arrow.points[0][0]-180)<2 && Math.abs(arrow.points[0][1]-297)<2);
      await viewport.press('x');
      await drag(190,297,220,323);
      assert.equal((await current()).items.length,4);
      assert.deepEqual((await current()).items[1],arrow);
      for (const [key,y] of [['b',340],['h',370]]) {
        await viewport.press(key);
        await drag(150,y,200,y);
        const first=(await current()).items.at(-1);
        await drag(170,y,200,y+15);
        assert.deepEqual((await current()).items.at(-2),first);
        assert.notEqual((await current()).items.at(-1).id,first.id);
      }
    });

    await t.test('가림 도구로 연결된 가림을 끌면 중복 없이 화면과 이력을 갱신한다',async()=>{
      await show({...initial,id:'direct-mask'});
      await score.waitFor();
      await viewport.press('m');
      await drag(180,220,220,240);
      const created=(await current()).items.at(-1);
      const cover=canvas.locator(`[data-id="${created.id}"] rect`);
      const origin=await cover.boundingBox();
      const [from,to]=await Promise.all([at(190,230),at(230,255)]);
      await beginDrag(190,230,230,255);
      const live=await cover.boundingBox();
      assert.ok(Math.abs(live.x-origin.x-(to.x-from.x))<1);
      assert.equal(await win.locator('.score-editor__overlay rect:not(clipPath rect)').count(),0);
      assert.deepEqual((await current()).items.at(-1),created);
      await win.mouse.up();
      assert.equal((await current()).items.length,2);
      await afterLayout();
      const dropped=await cover.boundingBox();
      assert.ok(Math.abs(dropped.y-origin.y-(to.y-from.y))<1);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items.at(-1),created);
    });

    await show(null);

    await t.test('Shift로 악보의 변 핸들을 안팎으로 드래그하면 자른 악보와 연결 마킹을 복구한다',async()=>{
      const linked={id:'cropped-mark',kind:'pen',parentId:'sample',size:4,points:[[92,45],[97,45]]};
      const items=[...initial.items,linked];
      await show({...initial,id:'shift-crop',items});
      await score.waitFor();
      const markPoint=await at(438.4,320);
      const hitMark=async expected=>win.waitForFunction(({x,y,expected})=>{
        return (document.elementFromPoint(x,y)?.closest('[data-id]')?.dataset.id==='cropped-mark')===expected;
      },{...markPoint,expected});
      await hitMark(true);
      await click(280,340);
      await win.keyboard.down('Shift');
      try { await drag(460,340,380,360); }
      finally { await win.keyboard.up('Shift'); }
      const [cropped]=(await current()).items;
      assert.ok(Math.abs(cropped.w-280)<2);
      assert.ok(Math.abs(cropped.crop.w-(280/360*100))<1);
      assert.deepEqual([cropped.x,cropped.y,cropped.h],[100,140,400]);
      await hitMark(false);
      await win.keyboard.down('Shift');
      try { await drag(cropped.x+cropped.w,340,500,350); }
      finally { await win.keyboard.up('Shift'); }
      const [restored,restoredMark]=(await current()).items;
      assert.deepEqual(restored.crop,{x:0,y:0,w:100,h:100});
      assert.ok(Math.abs(restored.w-360)<1e-8);
      assert.deepEqual(restoredMark,linked);
      await hitMark(true);
      assert.match(await win.evaluate(()=>statuses.at(-1)),/복원/);
      await button('실행 취소').click();
      assert.deepEqual((await current()).items,[cropped,linked]);
      await hitMark(false);
      await button('다시 실행').click();
      assert.deepEqual((await current()).items,[restored,linked]);
      await hitMark(true);
      await button('실행 취소').click();
      await button('실행 취소').click();
      assert.deepEqual((await current()).items,items);
    });

    const edgeScore={...initial.items[0],x:20,y:200,w:60,h:80};

    await t.test('보조 포인터는 드래그 중 선택과 포인터 캡처에 영향을 주지 않는다',async()=>{
      const other={id:'other-pointer',kind:'mask',x:536,y:220,w:40,h:36};
      const before=[edgeScore,other];
      await show({...initial,id:'secondary-pointer',items:before});
      await score.waitFor();
      const graphic=canvas.locator('[data-id="other-pointer"]');
      const paper=win.locator('.score-editor__paper');
      const outlines=win.locator('.score-editor__outline--preview');
      const point=await at(550,234);
      // 선택되지 않은 악보를 끌면 범위 선택이 되므로 먼저 클릭해 선택한다.
      await click(40,235);
      await beginDrag(40,235,160,235);
      try {
        await graphic.evaluate((node,point)=>node.dispatchEvent(new PointerEvent('pointerdown',{
          pointerId:12345,pointerType:'pen',button:0,buttons:1,ctrlKey:true,bubbles:true,
          clientX:point.x,clientY:point.y,
        })),point);
        assert.equal(await outlines.count(),1);
        for (const type of ['pointercancel','lostpointercapture']) {
          await paper.evaluate((node,type)=>node.dispatchEvent(new PointerEvent(type,{pointerId:12345,bubbles:true})),type);
          assert.equal(await outlines.count(),1,type);
        }
        assert.deepEqual((await current()).items,before);
      } finally {
        await win.mouse.up();
      }
      const [moved,unchanged]=(await current()).items;
      assert.ok(Math.abs(moved.x-140)<1);
      assert.deepEqual(unchanged,other);
    });

    await t.test('페이지 밖으로 끌어도 악보와 연결 마킹을 보존하고 명시 삭제만 실행한다',async()=>{
      const independent={id:'independent',kind:'pen',parentId:null,points:[[90,90],[99,100]]};
      const linked={...independent,id:'linked',parentId:edgeScore.id,points:[[55,55],[85,75]]};
      const other={...edgeScore,id:'other',x:120};
      const oldOffPage={...edgeScore,id:'old-off-page',x:-150};
      const otherMark={...linked,id:'other-mark',parentId:other.id};
      const before=[oldOffPage,edgeScore,independent,linked,other,otherMark];
      const clamped=[oldOffPage,{...edgeScore,x:0},independent,linked,other,otherMark];
      const deleted=[oldOffPage,independent,other,otherMark];
      await show({...initial,id:'drop-outside',items:before});
      await score.waitFor();
      assert.deepEqual((await current()).items,before);
      // 선택되지 않은 악보를 끌면 범위 선택이 되므로 먼저 클릭해 선택한다.
      await click(40,235);
      await beginDrag(40,235,-45,235);
      assert.deepEqual((await current()).items,before);
      await win.mouse.up();
      assert.deepEqual((await current()).items,clamped);
      await afterLayout();
      await drag(30,235,-45,235);
      assert.deepEqual((await current()).items,clamped);
      await win.keyboard.press('Control+z');
      assert.deepEqual((await current()).items,before);
      assert.equal(await button('실행 취소').isDisabled(),true);
      await win.keyboard.press('Control+Shift+z');
      assert.deepEqual((await current()).items,clamped);
      await win.keyboard.press('Delete');
      assert.deepEqual((await current()).items,deleted);
      await win.keyboard.press('Control+z');
      assert.deepEqual((await current()).items,clamped);
    });

    await t.test('드래그를 취소하면 원위치를 보존하고 저장하면 경계에 있는 미리보기 위치를 확정한다',async()=>{
      const before=[edgeScore];
      await show({...initial,id:'cancel-outside',items:before});
      await score.waitFor();
      // 선택되지 않은 악보를 끌면 범위 선택이 되므로 먼저 클릭해 선택한다.
      await click(40,235);
      await beginDrag(40,235,-45,235);
      await win.keyboard.press('Escape');
      await win.mouse.up();
      assert.deepEqual((await current()).items,before);

      const paper=win.locator('.score-editor__paper');
      await paper.evaluate(node=>node.addEventListener('pointerdown',event=>{
        node.dataset.testPointer=event.pointerId;
      },{once:true}));
      await click(40,235);
      await beginDrag(40,235,-45,235);
      await paper.evaluate(node=>node.dispatchEvent(new PointerEvent('pointercancel',{
        pointerId:Number(node.dataset.testPointer),bubbles:true,
      })));
      await win.mouse.up();
      assert.deepEqual((await current()).items,before);

      await click(40,235);
      await beginDrag(40,235,-45,235);
      const saved=await win.evaluate(()=>editor.flush());
      await win.mouse.up();
      assert.deepEqual(saved.items,[{...edgeScore,x:0}]);
      assert.deepEqual((await current()).items,saved.items);
      await viewport.press('Control+z');
      assert.deepEqual((await current()).items,before);
      assert.equal(await button('실행 취소').isDisabled(),true);
    });

    await t.test('악보는 페이지 가장자리에서 멈추고 이전 문서의 화면 밖 악보는 보존한다',async()=>{
      const oldOffPage={...edgeScore,id:'old-off-page',x:-150};
      await show({...initial,id:'keep-edge',items:[edgeScore,oldOffPage]});
      await score.waitFor();
      // 선택되지 않은 악보를 끌면 범위 선택이 되므로 먼저 클릭해 선택한다.
      await click(40,235);
      await drag(40,235,-39,235);
      const items=(await current()).items;
      assert.equal(items.length,2);
      assert.equal(items[0].x,0);
      assert.deepEqual(items[1],oldOffPage);
      assert.equal(await win.locator('[data-act="recover"]').count(),0);
      await button('확대').click();
      await viewport.evaluate(node=>{ node.scrollTop=150; });
      await button('화면 맞춤').click();
      assert.deepEqual((await current()).items,items);
    });

    await t.test('독립 마킹의 그려지는 외곽이 페이지를 벗어나기 전에 이동을 멈춘다',async marksTest=>{
      const marks=[
        {kind:'mask',x:410,y:220,w:70,h:30},
        {kind:'pen',points:[[410,220],[480,250]],size:24},
        {kind:'highlight',points:[[410,220],[480,250]],size:40},
        {kind:'text',x:395,y:220,size:27,text:'MMMMMM\nMMMMMMM'},
        {kind:'part',x:410,y:220,size:32,text:'III',stampStyle:'outline'},
      ];
      for (const mark of marks) await marksTest.test(mark.kind,async()=>{
        const item={...mark,id:mark.kind,parentId:null};
        await show({...initial,id:'mark-boundary-'+item.id,items:[item]});
        const graphic=canvas.locator(`[data-id="${item.id}"] > *`).first();
        await graphic.waitFor();
        const right=()=>graphic.evaluate(node=>{
          const {right}=node.getBoundingClientRect();
          const edge=node.querySelector('rect')??node;
          const style=getComputedStyle(edge);
          return right+(style.stroke==='none'?0:parseFloat(style.strokeWidth)*edge.getScreenCTM().a/2);
        });
        const box=await graphic.boundingBox();
        const hit=mark.kind==='text'?await graphic.locator('tspan').first().boundingBox():box;
        const to=await at(627,235);
        await win.mouse.move(hit.x+hit.width/2,hit.y+hit.height/2);
        await win.mouse.down();
        await win.mouse.move(to.x,to.y,{steps:8});
        const preview=await right();
        await win.mouse.up();
        assert.equal((await current()).items[0].id,item.id);
        await afterLayout();
        const pageEdge=await at(595.28,235);
        const dropped=await right();
        assert.ok(Math.abs(dropped-pageEdge.x)<1,JSON.stringify({kind:item.kind,dropped,pageEdge:pageEdge.x}));
        assert.ok(dropped>box.x+box.width+10,item.kind);
        assert.ok(Math.abs(preview-dropped)<1,JSON.stringify({kind:item.kind,preview,dropped}));
        await viewport.press('Control+z');
        assert.deepEqual((await current()).items,[item]);
      });
    });

    await t.test('포인터를 이동하지 않고 확대된 페이지를 스크롤하면 악보 위치를 유지한다',async()=>{
      const before=[{...edgeScore,y:599,h:20}];
      await show({...initial,id:'scroll-with-pointer',items:before});
      await score.waitFor();
      for (let i=0;i<3;i++) await button('확대').click();
      const paper=await canvas.boundingBox();
      const frame=await viewport.boundingBox();
      await viewport.evaluate((node,top)=>{ node.scrollTop=top; },paper.y+600*paper.height/841.89-frame.y-frame.height+6);
      const grab=await at(40,600);
      await win.mouse.move(grab.x,grab.y);
      await win.mouse.down();
      await viewport.evaluate(node=>{ node.scrollTop=node.scrollHeight; });
      await win.mouse.up();
      assert.deepEqual((await current()).items,before);
      assert.equal(await button('실행 취소').isDisabled(),true);
    });

    await t.test('캔버스 단축키가 도구를 전환하고, 입력·IME 조합·페이지 목록은 보호한다',async()=>{
      await show({...initial,id:'tool-keys'});
      for (const [key,name] of [['b','펜'],['h','형광펜'],['e','지우개'],['m','가림'],['v','선택'],['t','텍스트']]) {
        await viewport.press(key);
        assert.equal(await button(name).getAttribute('aria-pressed'),'true',name);
        assert.equal(await button(name).getAttribute('aria-keyshortcuts'),key.toUpperCase());
      }
      await click(200,300);
      await field.press('v');
      assert.equal(await field.innerText(),'v');
      assert.equal(await button('텍스트').getAttribute('aria-pressed'),'true');
      await field.press('Escape');
      await win.locator('#page-list').press('b');
      assert.equal(await button('텍스트').getAttribute('aria-pressed'),'true');
      await viewport.dispatchEvent('keydown',{key:'ㅠ',code:'KeyB',isComposing:true});
      assert.equal(await button('텍스트').getAttribute('aria-pressed'),'true');
      await viewport.dispatchEvent('keydown',{key:'ㅠ',code:'KeyB'});
      assert.equal(await button('펜').getAttribute('aria-pressed'),'true');
      await viewport.press('Control+v');
      assert.equal(await button('펜').getAttribute('aria-pressed'),'true');
      for (const [key,name] of [['s','슬래시'],['x','X 표시'],['a','화살표'],['u','화살표']]) {
        await viewport.press(key);
        assert.match(await symbols.getAttribute('aria-description'),new RegExp(name));
        assert.equal(await symbols.getAttribute('aria-pressed'),'true');
      }
      await symbols.press('ArrowDown');
      await symbol('화살표').press('s');
      assert.equal(await symbols.getAttribute('aria-expanded'),'false');
      assert.match(await symbols.getAttribute('aria-description'),/슬래시/);
      await viewport.press('v');
      await click(220,220);
      await viewport.press('c');
      assert.equal(await button('자르기').getAttribute('aria-pressed'),'true');
    });

    await t.test('펜과 형광펜은 이동 중 Shift 입력에 따라 자유형과 직선을 전환한다',async()=>{
      await show({...initial,id:'stroke'});
      for (const name of ['펜','형광펜']) {
        await button(name).click();
        await beginDrag(220,220,280,242);
        try {
          const preview=win.locator('.score-editor__overlay polyline');
          assert.equal(await win.locator('.score-editor__overlay').evaluate(n=>getComputedStyle(n).mixBlendMode),
            name==='형광펜'?'multiply':'normal');
          assert.ok((await preview.getAttribute('points')).split(' ').length>2);
          await win.keyboard.down('Shift');
          assert.equal((await preview.getAttribute('points')).split(' ').length,2);
        } finally {
          await win.mouse.up();
          await win.keyboard.up('Shift');
        }
        assert.equal((await current()).items.at(-1).points.length,2);
        assert.equal(await win.locator('.score-editor__overlay').evaluate(n=>getComputedStyle(n).mixBlendMode),'normal');
      }
    });

    await t.test('강제 색 모드에서는 밝은·어두운 테마 모두 색상표 hover 링이 시스템 색이다',async()=>{
      await show({...initial,id:'tool-colors-hover'});
      await viewport.press('h');
      const swatch=win.getByRole('group',{name:'빠른 색상',exact:true}).getByRole('button',{name:'주황',exact:true});
      await win.emulateMedia({forcedColors:'active'});
      try {
        await swatch.hover();
        for (const theme of ['light','dark']) {
          const ring=await swatch.locator('.color-palette__chip').evaluate((node,effectiveTheme)=>{
            const root=document.documentElement,previous=root.dataset.effectiveTheme;
            root.dataset.effectiveTheme=effectiveTheme;
            const probe=document.createElement('i');
            probe.style.color='CanvasText';
            node.append(probe);
            const result={shadow:getComputedStyle(node).boxShadow,text:getComputedStyle(probe).color};
            probe.remove();
            if (previous===undefined) delete root.dataset.effectiveTheme; else root.dataset.effectiveTheme=previous;
            return result;
          },theme);
          assert.ok(ring.shadow.includes(ring.text),`강제 색 모드의 hover 링은 CanvasText입니다(${theme}). ${JSON.stringify(ring)}`);
        }
      } finally {
        await win.emulateMedia({forcedColors:null});
      }
    });
    await t.test('색상표에서 고른 색을 키보드와 마우스로 마킹에 적용한다',async()=>{
      await show({...initial,id:'tool-colors'});
      const palette=win.getByRole('group',{name:'빠른 색상',exact:true});
      const swatch=name=>palette.getByRole('button',{name,exact:true});
      const picker=win.getByRole('dialog',{name:'빠른 색상 바꾸기',exact:true});
      const catalog=picker.getByRole('group',{name:'색상표',exact:true});
      assert.equal(await palette.isVisible(),false);
      await viewport.press('e');
      assert.equal(await palette.isVisible(),false);
      await viewport.press('h');
      assert.equal(await palette.isVisible(),true);
      for (const name of ['노랑','주황','연두','분홍','하늘','연한 보라']) {
        assert.equal(await swatch(name).getAttribute('title'),name==='노랑'?'노랑 · 다시 누르면 색상 바꾸기':name);
      }
      assert.equal(await swatch('노랑').getAttribute('aria-pressed'),'true');
      const markOf=target=>target.evaluate(node=>{
        const check=node.querySelector('.color-palette__check'),chip=node.querySelector('.color-palette__chip');
        const a=check.getBoundingClientRect(),b=chip.getBoundingClientRect();
        return {ink:getComputedStyle(check).color,checkBackground:getComputedStyle(check).backgroundColor,
          dx:Math.abs(a.x+a.width/2-b.x-b.width/2),dy:Math.abs(a.y+a.height/2-b.y-b.height/2),
          ring:getComputedStyle(node.querySelector('.color-palette__chip')).boxShadow};
      });
      const yellow=await markOf(swatch('노랑'));
      assert.equal(yellow.ink,'rgb(17, 17, 17)');
      assert.equal(yellow.checkBackground,'rgba(0, 0, 0, 0)');
      assert.ok(yellow.dx<=0.5 && yellow.dy<=0.5,`체크는 칩 중심에 놓입니다. ${JSON.stringify(yellow)}`);
      const ringColor=await swatch('노랑').evaluate(node=>{
        const probe=document.createElement('i');
        probe.style.color='var(--accent, #5066a4)';
        node.append(probe);
        const color=getComputedStyle(probe).color;
        probe.remove();
        return color;
      });
      assert.ok(yellow.ring.includes(ringColor),`선택한 칩은 강조 링을 가집니다. ${yellow.ring}`);
      assert.equal((await markOf(swatch('주황'))).ring.includes(ringColor),false);
      await win.emulateMedia({forcedColors:'active'});
      try {
        const chip=swatch('주황').locator('.color-palette__chip');
        assert.equal(await chip.evaluate(node=>getComputedStyle(node).backgroundColor),'rgb(255, 175, 82)');
        for (const theme of ['light','dark']) {
          const ring=await swatch('노랑').locator('.color-palette__chip').evaluate((node,effectiveTheme)=>{
            const root=document.documentElement,previous=root.dataset.effectiveTheme;
            root.dataset.effectiveTheme=effectiveTheme;
            const probe=document.createElement('i');
            probe.style.color='Highlight';
            node.append(probe);
            const result={shadow:getComputedStyle(node).boxShadow,highlight:getComputedStyle(probe).color};
            probe.remove();
            if (previous===undefined) delete root.dataset.effectiveTheme; else root.dataset.effectiveTheme=previous;
            return result;
          },theme);
          assert.ok(ring.shadow.includes(ring.highlight),`강제 색 모드의 선택 링은 Highlight입니다(${theme}). ${JSON.stringify(ring)}`);
          assert.equal(ring.shadow.includes(ringColor),false);
        }
      } finally {
        await win.emulateMedia({forcedColors:null});
      }
      assert.equal(await win.locator('input[type=color]').count(),0);
      await swatch('분홍').press('Space');
      assert.equal(await swatch('분홍').getAttribute('aria-pressed'),'true');
      assert.equal(await swatch('분홍').evaluate(node=>document.activeElement===node),true);
      assert.equal(await swatch('노랑').getAttribute('aria-pressed'),'false');
      assert.equal(await picker.isVisible(),false);
      await swatch('분홍').press('Enter');
      assert.equal(await picker.isVisible(),true);
      await win.keyboard.press('Escape');
      await drag(220,220,280,242);
      assert.deepEqual([(await current()).items.at(-1).color,(await current()).items.at(-1).opacity],['#ff90bc',0.4]);
      await viewport.press('p');
      if (await swatch('검정').getAttribute('aria-pressed')!=='true') await swatch('검정').click();
      const black=await markOf(swatch('검정'));
      assert.equal(black.ink,'rgb(255, 255, 255)');
      assert.ok(black.dx<=0.5 && black.dy<=0.5);
      await swatch('검정').press('Enter');
      const gridBlack=await markOf(catalog.getByRole('button',{name:'검정',exact:true}));
      assert.equal(gridBlack.ink,'rgb(255, 255, 255)');
      assert.ok(gridBlack.ring.includes(ringColor),`색상표의 선택 칸도 강조 링을 가집니다. ${gridBlack.ring}`);
      assert.equal((await markOf(catalog.getByRole('button',{name:'흰색',exact:true}))).ring.includes(ringColor),false);
      await win.keyboard.press('Escape');
      const darkBlueChip=swatch('진한 파랑');
      await darkBlueChip.click();
      assert.match(await darkBlueChip.getAttribute('title'),/다시 누르면 색상 바꾸기/);
      assert.equal(await darkBlueChip.evaluate(node=>getComputedStyle(node).borderRadius),'50%');
      await darkBlueChip.press('Enter');
      await afterLayout();
      const triggerBox=await darkBlueChip.boundingBox();
      const pickerBox=await picker.boundingBox();
      const width=await win.evaluate(()=>innerWidth);
      const expectedX=Math.min(triggerBox.x,width-pickerBox.width-8);
      assert.ok(Math.abs(pickerBox.x-expectedX)<3 && Math.abs(pickerBox.y-triggerBox.y-triggerBox.height-4)<3,
        `색상표는 활성 색상 칩 바로 아래에 열립니다. ${JSON.stringify({triggerBox,pickerBox})}`);
      assert.ok(await catalog.getByRole('button').count()>=48);
      const swatchSizes=await catalog.locator('.color-palette__swatch').evaluateAll(nodes=>nodes.map(node=>{
        const box=node.getBoundingClientRect();
        return {width:box.width,height:box.height};
      }));
      assert.ok(swatchSizes.length>=48 && swatchSizes.every(size=>Math.abs(size.width-size.height)<=0.5),
        `색상표의 모든 칸은 정사각형입니다. ${JSON.stringify(swatchSizes.find(size=>Math.abs(size.width-size.height)>0.5))}`);
      const darkBlue=catalog.getByRole('button',{name:'진한 파랑',exact:true});
      assert.equal(await darkBlue.evaluate(node=>document.activeElement===node),true);
      await darkBlue.press('ArrowRight');
      const next=await picker.evaluate(()=>document.activeElement.getAttribute('aria-label'));
      assert.notEqual(next,'진한 파랑');
      await win.keyboard.press('Escape');
      await picker.waitFor({state:'hidden'});
      assert.equal(await darkBlueChip.evaluate(node=>document.activeElement===node),true);
      assert.equal(await darkBlueChip.getAttribute('aria-pressed'),'true');
      await darkBlueChip.click();
      assert.equal(await darkBlueChip.getAttribute('aria-expanded'),'true');
      await darkBlueChip.click();
      assert.equal(await darkBlueChip.getAttribute('aria-expanded'),'false','같은 칩을 다시 누르면 색상표가 닫힙니다.');
      await darkBlueChip.click();
      await catalog.getByRole('button',{name:'자두색',exact:true}).click();
      await picker.waitFor({state:'hidden'});
      const plumChip=swatch('자두색');
      assert.equal(await plumChip.evaluate(node=>document.activeElement===node),true);
      assert.equal(await plumChip.getAttribute('aria-pressed'),'true');
      await plumChip.click();
      await picker.getByRole('button',{name:'이 칸 초기화',exact:true}).click();
      await viewport.press('Escape');
      await viewport.press('t');
      assert.equal(await palette.count(),0);
      await button('글자 색: 검정').click();
      await button('자두색').click();
      await button('글자 색: 자두색').click();
      await afterLayout();
      const outside=await at(220,500);
      assert.ok(await win.evaluate(({x,y})=>!!document.elementFromPoint(x,y)?.closest('.score-editor__paper'),outside));
      await win.mouse.click(outside.x,outside.y);
      assert.equal(await field.isVisible(),true,'색상표 밖을 한 번 클릭하면 캔버스에도 바로 전달됩니다.');
      await win.getByRole('dialog',{name:'글자 색 고르기'}).waitFor({state:'hidden'});
      await field.fill('색상 확인');
      await field.press('Control+Enter');
      assert.equal((await current()).items.at(-1).color,'#703050');
      await viewport.press('m');
      await swatch('미색').click();
      await drag(220,330,250,350);
      assert.equal((await current()).items.at(-1).color,'#fff8e8');
      for (const key of ['b','s','x','a']) {
        await viewport.press(key);
        assert.equal(await swatch('빨강').isVisible(),true);
        assert.equal(await swatch('노랑').count(),0);
      }
      await viewport.press('h');
      assert.equal(await swatch('분홍').getAttribute('aria-pressed'),'true');
      await swatch('노랑').click();
      await viewport.press('t');
      await button('글자 색: 자두색').click();
      await button('검정').click();
      await viewport.press('m');
      await swatch('흰색').click();
      await viewport.press('s');
    });

    await t.test('활성 칩의 색상표는 창의 아래와 오른쪽 가장자리에서 화면 안쪽에 배치된다',async()=>{
      await show({...initial,id:'palette-window-edge'});
      await viewport.press('b');
      const edit=win.getByRole('group',{name:'빠른 색상',exact:true}).getByRole('button',{pressed:true});
      const picker=win.getByRole('dialog',{name:'빠른 색상 바꾸기',exact:true});
      await edit.evaluate(node=>{node.style.cssText='position:fixed; right:16px; bottom:16px';});
      try {
        await edit.press('Enter');
        await afterLayout();
        const triggerBox=await edit.boundingBox(), pickerBox=await picker.boundingBox();
        const {width,height}=await win.evaluate(()=>({width:innerWidth,height:innerHeight}));
        assert.ok(Math.abs(triggerBox.y-pickerBox.y-pickerBox.height-4)<3,
          `아래 공간이 부족하면 팝오버를 위에 엽니다. ${JSON.stringify({triggerBox,pickerBox,width,height})}`);
        assert.ok(pickerBox.x>=0 && pickerBox.y>=0 && pickerBox.x<triggerBox.x && pickerBox.x+pickerBox.width<=width,
          '오른쪽 공간이 부족하면 팝오버를 화면 안쪽으로 이동합니다.');
        await win.keyboard.press('Escape');
        await picker.waitFor({state:'hidden'});
      } finally {
        await edit.evaluate(node=>node.removeAttribute('style'));
      }
    });

    await t.test('선택한 칸을 초기화하면 같은 도구의 다른 칸과 다른 도구의 변경은 유지된다',async()=>{
      await show({...initial,id:'palette-slots'});
      const fast=win.getByRole('group',{name:'빠른 색상',exact:true});
      const swatch=name=>fast.getByRole('button',{name,exact:true});
      const picker=win.getByRole('dialog',{name:'빠른 색상 바꾸기',exact:true});
      const catalog=picker.getByRole('group',{name:'색상표',exact:true});
      const paletteUrl=new URL('../ui/color-palette.mjs',import.meta.url).href;
      await win.evaluate(async url=>{
        const {createColorPalette}=await import(url);
        const container=document.createElement('div');
        container.id='palette-mirror';
        container.hidden=true;
        const palette=createColorPalette(()=>{});
        palette.update('pen','#111111');
        container.append(palette.element);
        document.body.append(container);
      },paletteUrl);
      const mirroredPlum=win.locator('#palette-mirror [aria-label="빠른 색상"] [aria-label="자두색"]');
      await viewport.press('s');
      const reset=picker.getByRole('button',{name:'이 칸 초기화',exact:true});
      await swatch('초록').click();
      await swatch('초록').click();
      await catalog.getByRole('button',{name:'진한 청록',exact:true}).click();
      await viewport.press('b');
      await swatch('빨강').press('Enter');
      await swatch('빨강').press('Space');
      await catalog.getByRole('button',{name:'자두색',exact:true}).press('Space');
      assert.equal(await swatch('자두색').getAttribute('aria-pressed'),'true');
      await swatch('파랑').click();
      await swatch('파랑').click();
      await catalog.getByRole('button',{name:'베이지',exact:true}).click();
      assert.equal(await swatch('자두색').getAttribute('aria-pressed'),'false');
      assert.equal(await swatch('베이지').getAttribute('aria-pressed'),'true');
      assert.equal(await mirroredPlum.getAttribute('aria-pressed'),'false');
      await viewport.press('s');
      assert.equal(await swatch('빨강').isVisible(),true);
      assert.equal(await swatch('진한 청록').isVisible(),true);
      await viewport.press('b');
      assert.equal(await swatch('자두색').isVisible(),true);
      await show({...initial,id:'palette-slots-reopen'});
      await viewport.press('b');
      assert.equal(await swatch('자두색').isVisible(),true);
      await swatch('자두색').click();
      await swatch('자두색').click();
      await reset.click();
      assert.equal(await swatch('빨강').getAttribute('aria-pressed'),'true');
      assert.equal(await swatch('자두색').count(),0);
      assert.equal(await mirroredPlum.count(),0);
      assert.equal(await swatch('베이지').isVisible(),true);
      await swatch('베이지').click();
      await swatch('베이지').click();
      await reset.click();
      if (await swatch('검정').getAttribute('aria-pressed')!=='true') await swatch('검정').click();
      await viewport.press('s');
      assert.equal(await swatch('진한 청록').isVisible(),true);
      await swatch('진한 청록').click();
      await reset.click();
      if (await swatch('검정').getAttribute('aria-pressed')!=='true') await swatch('검정').click();
      await win.locator('#palette-mirror').evaluate(node=>node.remove());
    });

    await t.test('같은 색의 칩이 여러 개여도 마지막으로 선택한 칸만 바꾼다',async()=>{
      await show({...initial,id:'duplicate-palette-slots'});
      await viewport.press('b');
      const picker=win.getByRole('dialog',{name:'빠른 색상 바꾸기',exact:true});
      const fast=win.getByRole('group',{name:'빠른 색상',exact:true});
      const black=fast.getByRole('button',{name:'검정',exact:true});
      const green=fast.getByRole('button',{name:'초록',exact:true});
      await green.click();
      await green.click();
      await picker.getByRole('group',{name:'색상표',exact:true}).getByRole('button',{name:'검정',exact:true}).click();
      assert.equal(await black.nth(0).getAttribute('aria-pressed'),'false');
      assert.equal(await black.nth(1).getAttribute('aria-pressed'),'true');
      await black.nth(0).click();
      assert.equal(await picker.isVisible(),false);
      assert.equal(await black.nth(0).getAttribute('aria-pressed'),'true');
      assert.equal(await black.nth(1).getAttribute('aria-pressed'),'false');
      await black.nth(1).click();
      assert.equal(await picker.isVisible(),false);
      await black.nth(1).click();
      await picker.getByRole('button',{name:'이 칸 초기화',exact:true}).click();
      assert.equal(await black.count(),1);
      assert.equal(await green.getAttribute('aria-pressed'),'true');
      await fast.getByRole('button',{name:'검정',exact:true}).click();
    });

    await t.test('선택한 마킹의 빠른 색상과 체크 표시를 실행 취소와 다시 실행으로 복원한다',async()=>{
      const mark={id:'old-mask',kind:'mask',color:'#EEE',opacity:0.7,x:30,y:70,w:54,h:30};
      await show({...initial,id:'selected-colors',items:[...initial.items,mark]});
      const palette=win.getByRole('group',{name:'빠른 색상',exact:true});
      const paleGray=palette.getByRole('button',{name:'연회색',exact:true});
      const white=palette.getByRole('button',{name:'흰색',exact:true});
      await click(50,85);
      assert.equal(await paleGray.isVisible(),true);
      assert.equal(await paleGray.getAttribute('aria-pressed'),'true');
      await white.press('Enter');
      assert.equal(await white.getAttribute('aria-pressed'),'true');
      assert.deepEqual((await current()).items.at(-1),{...mark,color:'#ffffff'});
      await win.keyboard.press('Control+z');
      assert.deepEqual((await current()).items.at(-1),mark);
      assert.equal(await paleGray.getAttribute('aria-pressed'),'true');
      await win.keyboard.press('Control+y');
      assert.deepEqual((await current()).items.at(-1),{...mark,color:'#ffffff'});
      assert.equal(await white.getAttribute('aria-pressed'),'true');
      await click(220,220);
      assert.equal(await palette.isVisible(),false);
    });

    await t.test('기호를 그릴 때와 선택해 편집할 때 같은 빠른 색상을 쓴다',async()=>{
      await show({...initial,id:'symbol-palette'});
      const fast=win.getByRole('group',{name:'빠른 색상',exact:true});
      const plum=fast.getByRole('button',{name:'자두색',exact:true});
      const picker=win.getByRole('dialog',{name:'빠른 색상 바꾸기',exact:true});
      await viewport.press('s');
      await fast.getByRole('button',{pressed:true}).click();
      await picker.getByRole('button',{name:'자두색',exact:true}).click();
      await drag(220,220,245,250);
      assert.equal((await current()).items.at(-1).color,'#703050');
      await viewport.press('v');
      assert.equal(await plum.isVisible(),true);
      assert.equal(await plum.getAttribute('aria-pressed'),'true');
      await plum.click();
      await picker.getByRole('button',{name:'이 칸 초기화',exact:true}).click();
    });

    await t.test('색상표에 없는 이전 색을 유지한다',async()=>{
      const mark={id:'legacy-color',kind:'mask',color:'#123456',x:30,y:70,w:54,h:30};
      await show({...initial,id:'legacy-colors',items:[...initial.items,mark]});
      await click(50,85);
      const palette=win.getByRole('group',{name:'빠른 색상',exact:true});
      assert.equal(await palette.getByRole('button',{pressed:true}).count(),0);
      assert.deepEqual((await current()).items.at(-1),mark);
    });

    await t.test('연결된 텍스트는 포인터를 따라 이동하고 Esc로 원위치에 돌아온다',async()=>{
      const before=[{...initial.items[0],angle:25},
        {id:'moving-text',kind:'text',parentId:'sample',x:30,y:30,font:'나눔고딕',size:8,text:'드래그 중 가사'}];
      await show({...initial,id:'text-drag',items:before});
      const textNode=win.locator('.score-editor__art [data-id="moving-text"] text');
      await textNode.waitFor();
      const point=await textNode.evaluate(node=>{
        const box=node.getBBox();
        const matrix=node.getScreenCTM();
        return new DOMPoint(box.x+box.width/2,box.y+box.height/2).matrixTransform(matrix).toJSON();
      });
      const readText=()=>textNode.evaluate(node=>{
        const matrix=node.getScreenCTM();
        return {x:matrix.e,y:matrix.f,visibility:getComputedStyle(node).visibility};
      });
      const origin=await readText();
      await win.mouse.move(point.x,point.y);
      await win.mouse.down();
      try {
        await win.mouse.move(point.x+38,point.y+27,{steps:4});
        const during=await readText();
        assert.equal(during.visibility,'visible');
        assert.ok(Math.abs(during.x-origin.x-38)<1 && Math.abs(during.y-origin.y-27)<1);
        assert.deepEqual((await current()).items,before);
      } finally {
        await win.keyboard.press('Escape');
        await win.mouse.up();
      }
      assert.deepEqual(await readText(),origin);
      assert.deepEqual((await current()).items,before);
      await win.mouse.move(point.x,point.y);
      await win.mouse.down();
      await win.mouse.move(point.x+38,point.y+27,{steps:4});
      await win.mouse.up();
      const [,moved]=(await current()).items;
      assert.notEqual(moved.x,before[1].x);
      assert.deepEqual(moved,{...before[1],x:moved.x,y:moved.y});
      await button('실행 취소').click();
      assert.deepEqual((await current()).items,before);
    });

    await t.test('페이지의 송폼 서식을 바꾼 뒤 마킹을 추가해도 새 서식이 유지된다',async()=>{
      const before={...initial,id:'header-style',form:'1절'};
      const header=canvas.locator('g:not([data-id]) > text');
      await show(before);
      await header.waitFor();
      const headerStyles={form:{font:'나눔명조',size:22,color:'#102030'}};
      await show({...before,headerStyles});
      await win.waitForFunction(()=>document.querySelector('.score-editor__art g:not([data-id]) > text')
        ?.getAttribute('fill')==='#102030',null,{timeout:1800});
      await button('펜').click();
      await drag(220,220,280,242);
      assert.deepEqual((await current()).headerStyles,headerStyles);
      assert.equal((await current()).items.length,2);
      assert.equal(await header.getAttribute('fill'),'#102030');
    });

    await t.test('Shift를 누른 채 끌면 더 많이 움직인 축으로만 옮긴다',async()=>{
      await show({...initial,id:'shift-move'});
      await score.waitFor();
      await click(200,300);
      await beginDrag(200,300,212,304);
      await win.keyboard.down('Shift');
      try {
        const end=await at(300,340);
        await win.mouse.move(end.x,end.y,{steps:4});
        await win.mouse.up();
      } finally {await win.keyboard.up('Shift');}
      const moved=(await current()).items.find(item=>item.id==='sample');
      assert.ok(Math.abs(moved.x-200)<1.5,String(moved.x));
      assert.equal(moved.y,140);
    });

    await t.test('회전한 악보에 찍은 도장도 클릭점이 도장 가운데가 된다',async()=>{
      await show({...initial,id:'rotated-stamp',items:[{...initial.items[0],angle:90}]});
      await score.waitFor();
      await viewport.press('p');
      await click(280,340);
      const id=(await current()).items.at(-1).id;
      const rect=canvas.locator(`[data-id="${id}"] rect`);
      await rect.waitFor();
      const box=await rect.boundingBox(),target=await at(280,340);
      assert.ok(Math.abs(box.x+box.width/2-target.x)<2 && Math.abs(box.y+box.height/2-target.y)<2,JSON.stringify({box,target}));
    });

    await t.test('선 기호는 누른 점에서 모든 각도로 그리고 Shift를 누르면 15도 단위로 맞춘다',async()=>{
      await show({...initial,id:'line-angles',items:[]});
      const near=(a,b)=>Math.abs(a[0]-b[0])<1.5 && Math.abs(a[1]-b[1])<1.5;
      await viewport.press('s');
      await drag(300,300,250,240);
      let points=(await current()).items.at(-1).points;
      assert.ok(near(points[0],[300,300]) && near(points[1],[250,240]),JSON.stringify(points));
      await win.keyboard.down('Shift');
      await drag(300,400,360,404);
      await win.keyboard.up('Shift');
      points=(await current()).items.at(-1).points;
      assert.ok(near(points[0],[300,400]) && Math.abs(points[1][1]-400)<0.5,JSON.stringify(points));
      await viewport.press('Escape');
    });

    await t.test('같은 종류 도구로 누르거나 선택 도구로 고른 마킹은 윤곽과 그 도구를 보이고, 빈 곳·악보·페이지 바깥을 누르면 선택으로 돌아온다',async()=>{
      await show({...initial,id:'shown-tool',items:[...initial.items,
        {id:'stamp',kind:'part',text:'A',notation:'letters',x:500,y:100,parentId:null},
        {id:'note',kind:'text',text:'메모',x:480,y:640,size:16,parentId:null}]});
      const pressed=name=>button(name).getAttribute('aria-pressed');
      const outlines=win.locator('.score-editor__overlay .score-editor__outline');
      const stamp=canvas.locator('[data-id="stamp"]'),stampRect=stamp.locator('rect'),note=canvas.locator('[data-id="note"] text');
      await viewport.press('p');
      await stamp.click();
      assert.equal(await outlines.count(),1,'끌지 않아도 선택 윤곽을 그린다');
      assert.equal(await pressed('파트 도장'),'true');
      // 선택 윤곽은 도장 테두리와 겹치지 않게 바깥으로 떨어뜨린다.
      const line=await outlines.first().boundingBox(),box=await stampRect.boundingBox();
      assert.ok(box.x-line.x>=4 && line.x+line.width-(box.x+box.width)>=4,JSON.stringify({line,box}));
      // 파트 도장이 눌린 것으로 보이면 글자 키는 선택한 도장의 글자를 바꾼다.
      await viewport.press('c');
      assert.equal((await current()).items.find(item=>item.id==='stamp').text,'C');
      await click(560,800);
      assert.equal(await pressed('선택'),'true');
      assert.equal(await outlines.count(),0);
      await note.click();
      assert.equal(await pressed('텍스트'),'true');
      assert.equal(await pressed('선택'),'false');
      // 내장 막대의 정렬 기준과 정렬 버튼은 같은 줄 안의 한 묶음이다.
      const radio=await win.getByRole('radio',{name:'페이지',exact:true}).boundingBox();
      const alignButton=await button('왼쪽 정렬').boundingBox();
      assert.ok(Math.abs(alignButton.y+alignButton.height/2-(radio.y+radio.height/2))<=4,JSON.stringify({radio,alignButton}));
      await stamp.click();
      assert.equal(await pressed('파트 도장'),'true');
      await click(300,300);
      assert.equal(await pressed('선택'),'true','악보를 고르면 선택 도구로 돌아온다');
      await note.click();
      const paperBox=await canvas.boundingBox(),viewBox=await viewport.boundingBox();
      assert.ok(paperBox.x-viewBox.x>20,'페이지 바깥 영역이 보여야 한다');
      await win.mouse.click(viewBox.x+10,paperBox.y+paperBox.height/2);
      assert.equal(await pressed('선택'),'true');
      assert.equal(await outlines.count(),0,'페이지 바깥을 누르면 선택을 푼다');
    });

    await t.test('여러 마킹을 고르면 모두에 있는 속성만 보이고 한 번에 바꾼다',async()=>{
      await show({...initial,id:'shared-props',items:[
        {id:'p1',kind:'part',text:'A',notation:'letters',stampStyle:'outline',x:120,y:120,size:18,parentId:null},
        {id:'p2',kind:'part',text:'B',notation:'letters',stampStyle:'outline',x:220,y:120,size:18,parentId:null},
        {id:'t1',kind:'text',text:'메모',x:120,y:300,size:16,parentId:null},
        {id:'s1',kind:'pen',parentId:null,points:[[120,420],[220,460]],size:6}]});
      const pick=async(...ids)=>{
        await canvas.locator(`[data-id="${ids[0]}"]`).click();
        for (const id of ids.slice(1)) await canvas.locator(`[data-id="${id}"]`).click({modifiers:['Control']});
      };
      const item=async id=>(await current()).items.find(other=>other.id===id);
      const size=win.getByRole('spinbutton',{name:'크기',exact:true});
      const partText=win.getByRole('textbox',{name:'도장 글자',exact:true});
      await pick('p1','p2');
      await button('채움').click();
      assert.deepEqual([(await item('p1')).stampStyle,(await item('p2')).stampStyle],['filled','filled']);
      assert.equal(await partText.inputValue(),'','글자가 서로 다르면 칸을 비운다');
      await partText.fill('V1');
      await partText.press('Enter');
      assert.deepEqual([(await item('p1')).text,(await item('p2')).text],['V1','V1']);
      await viewport.press('Control+z');
      assert.deepEqual([(await item('p1')).text,(await item('p2')).text],['A','B'],'여러 도장의 변경을 한 단계로 되돌린다');
      // 글자와 도장은 글자 크기를 함께 바꾸고, 도장 전용 속성은 숨긴다.
      await pick('p1','t1');
      assert.equal(await size.isVisible(),true);
      assert.equal(await partText.isVisible(),false);
      await size.fill('24');
      await size.press('Tab');
      assert.deepEqual([(await item('p1')).size,(await item('t1')).size],[24,24]);
      await pick('t1','s1');
      assert.equal(await size.isVisible(),false,'글자 크기와 선 굵기는 함께 바꾸지 않는다');
      await click(560,800);
    });

    await t.test('작업대 클릭은 입력 중인 속성을 적용하고, 자르기 모드를 끝내며, 마킹 선택 중 선택 버튼은 선택을 푼다',async()=>{
      await show({...initial,id:'workbench-click',items:[...initial.items,{id:'note',kind:'text',text:'메모',x:480,y:640,size:16,parentId:null}]});
      const outlines=win.locator('.score-editor__overlay .score-editor__outline');
      const outside=async()=>{
        const paperBox=await canvas.boundingBox(),viewBox=await viewport.boundingBox();
        await win.mouse.click(viewBox.x+10,paperBox.y+paperBox.height/2);
      };
      await canvas.locator('[data-id="note"] text').click();
      const size=win.getByRole('spinbutton',{name:'크기',exact:true});
      await size.fill('30');
      await outside();
      assert.equal((await current()).items.at(-1).size,30,'작업대를 눌러도 입력 중이던 크기를 적용한다');
      await click(300,300);
      await viewport.press('c');
      assert.equal(await button('자르기').getAttribute('aria-pressed'),'true');
      await outside();
      assert.equal(await button('선택').getAttribute('aria-pressed'),'true');
      assert.equal(await button('자르기').isHidden(),true,'자르기 모드에 갇히지 않고 악보 선택도 푼다');
      await canvas.locator('[data-id="note"] text').click();
      assert.equal(await button('선택').getAttribute('aria-pressed'),'false');
      await button('선택').click();
      assert.equal(await button('선택').getAttribute('aria-pressed'),'true');
      assert.equal(await outlines.count(),0);
    });

    await t.test('이미 선택한 객체는 Shift를 누른 채 끌어도 한 방향으로 옮기고, Shift 클릭은 선택을 토글한다',async()=>{
      await show({...initial,id:'shift-move',items:[{id:'note',kind:'text',text:'메모',x:200,y:200,size:16,parentId:null}]});
      const outlines=win.locator('.score-editor__overlay .score-editor__outline');
      await canvas.locator('[data-id="note"] text').click();
      const before=(await current()).items[0];
      await win.keyboard.down('Shift');
      await win.keyboard.down('Alt');
      await drag(212,208,292,218);
      await win.keyboard.up('Alt');
      await win.keyboard.up('Shift');
      const after=(await current()).items[0];
      assert.ok(Math.abs(after.x-before.x-80)<1.5 && after.y===before.y,JSON.stringify({before,after}));
      assert.equal(await outlines.count(),1);
      await canvas.locator('[data-id="note"] text').click({modifiers:['Shift']});
      assert.equal(await outlines.count(),0,'끌지 않은 Shift 클릭은 선택을 토글한다');
    });

    await t.test('선택 도구에서 두 번 클릭해 새 텍스트를 넣는 동안 텍스트 도구를 표시하고 마치면 선택으로 돌아온다',async()=>{
      await show({...initial,id:'dblclick-text-tool'});
      const pressed=name=>button(name).getAttribute('aria-pressed');
      await click(520,600,2);
      await field.waitFor();
      assert.equal(await pressed('텍스트'),'true');
      assert.equal(await pressed('선택'),'false');
      await field.fill('메모');
      await field.press('Control+Enter');
      // 입력을 마치면 선택 도구로 돌아오고, 새 텍스트가 선택되어 있어 도구 모음은 텍스트를 보인다.
      assert.equal(await pressed('텍스트'),'true');
      await click(560,800);
      assert.equal(await pressed('선택'),'true');
      await click(520,700,2);
      await field.waitFor();
      assert.equal(await pressed('텍스트'),'true');
      await field.press('Escape');
      assert.equal(await pressed('선택'),'true','입력을 취소해도 선택 도구로 돌아온다');
    });

    await t.test('파트 도장 도구에서는 글자 키가 현재 표기의 도장 글자를 고르고 다른 키는 무시한다',async()=>{
      await show({...initial,id:'part-keys',items:[]});
      const stampText=async(x,y)=>{await click(x,y);return (await current()).items.at(-1).text;};
      await viewport.press('p');
      await button('순서').click();
      await viewport.press('c');
      assert.equal(await stampText(100,100),'C');
      // B는 펜 도구 단축키지만 파트 도장 도구에서는 도장 글자다.
      await viewport.press('b');
      assert.equal(await button('파트 도장').getAttribute('aria-pressed'),'true');
      assert.equal(await stampText(200,100),'B');
      assert.deepEqual((await current()).items.map(mark=>mark.text),['C','B']);
      assert.equal(await button('삭제').isDisabled(),true,'배치 직후 도장은 편집 대상으로 남지 않는다');
      // 순서 표기에 없는 V는 표기를 바꾸지도 선택 도구로 바꾸지도 않는다.
      await viewport.press('v');
      assert.equal(await button('파트 도장').getAttribute('aria-pressed'),'true');
      assert.equal(await stampText(300,100),'B');
      await button('곡 구조').click();
      await viewport.press('t');
      assert.equal(await stampText(100,300),'Tag');
      await viewport.press('a');
      assert.equal(await stampText(200,300),'Tag');
      await viewport.press('Escape');
      assert.equal(await button('선택').getAttribute('aria-pressed'),'true');
    });

    await t.test('텍스트는 클릭점이 첫 줄의 세로 가운데가 되도록 만든다',async()=>{
      await show({...initial,id:'text-origin'});
      await score.waitFor();
      await button('텍스트').click();
      await click(520,600);
      await field.fill('가');
      await win.keyboard.press('Control+Enter');
      const text=(await current()).items.at(-1);
      assert.equal(text.kind,'text');
      assert.ok(Math.abs(text.x-520)<1 && Math.abs(text.y+text.size*0.625-600)<1,JSON.stringify(text));
    });

    await t.test('텍스트 상자의 글자 정렬을 속성 막대에서 바꾸고 줄을 상자 안에서 맞춘다',async()=>{
      const text={id:'aligned',kind:'text',x:120,y:600,text:'가나다라마바\n가',size:20,font:'나눔고딕',parentId:null};
      await show({...initial,id:'text-align',items:[...initial.items,text]});
      const spans=canvas.locator('[data-id="aligned"] tspan');
      await spans.first().waitFor();
      await click(135,612);
      assert.equal(await button('왼쪽 맞춤').getAttribute('aria-pressed'),'true');
      await button('오른쪽 맞춤').click();
      assert.equal((await current()).items.find(item=>item.id==='aligned').align,'right');
      await win.waitForFunction(()=>document.querySelector('[data-id="aligned"] text')?.getAttribute('text-anchor')==='end');
      const [long,short]=await spans.evaluateAll(nodes=>nodes.map(node=>{const {x,width}=node.getBBox();return {x,width};}));
      assert.ok(Math.abs(long.x-120)<1,'긴 줄의 왼쪽 끝은 그대로다');
      assert.ok(Math.abs(long.x+long.width-short.x-short.width)<1,'두 줄의 오른쪽 끝이 같다');
      assert.equal(await button('오른쪽 맞춤').getAttribute('aria-pressed'),'true');
      await win.keyboard.press('Control+z');
      assert.equal((await current()).items.find(item=>item.id==='aligned').align,undefined);
    });

    const layoutScore=props=>({id:'layout-score',kind:'score',entryId:'sample-entry',sourcePage:0,assetId:'a',nativeWidth:100,nativeHeight:100,
      x:100,y:140,w:200,h:200,angle:0,crop:{x:0,y:0,w:100,h:100},...props});
    const outlines=win.locator('.score-editor__overlay .score-editor__outline');
    await t.test('선택되지 않은 악보 위를 끌면 범위 선택이 되고, 선택한 악보를 끌면 이동한다',async()=>{
      const before={id:'marquee',form:'',key:'',items:[layoutScore()]};
      await show(before);
      await canvas.locator('[data-id="layout-score"]').waitFor();
      await click(50,760);
      await drag(150,200,250,300);
      assert.deepEqual((await current()).items,before.items);
      assert.equal(await outlines.count(),0);
      await drag(80,120,320,360);
      assert.equal(await outlines.count(),1);
      await drag(150,200,190,240);
      const [moved]=(await current()).items;
      assert.ok(Math.abs(moved.x-140)<2 && Math.abs(moved.y-180)<2,JSON.stringify(moved));
    });

    await t.test('도장 세 개를 범위 선택해 왼쪽 정렬하고 한 번에 되돌린다',async()=>{
      const stamp=(id,x,y)=>({id,kind:'part',parentId:null,x,y,text:'A',size:18,stampStyle:'outline',notation:'letters'});
      const before={id:'align',form:'',key:'',items:[stamp('a',50,100),stamp('b',80,150),stamp('c',120,200)]};
      await show(before);
      await canvas.locator('[data-id="c"]').waitFor();
      await drag(30,80,200,260);
      assert.equal(await outlines.count(),3);
      assert.equal(await win.getByRole('radio',{name:'선택한 객체끼리',exact:true}).isChecked(),true);
      await button('왼쪽 정렬').click();
      const xs=(await current()).items.map(item=>item.x);
      assert.ok(xs.every(x=>Math.abs(x-50)<1e-9),JSON.stringify(xs));
      await button('실행 취소').click();
      assert.deepEqual((await current()).items,before.items);
    });

    await t.test('작업대에서 시작한 범위 선택은 덮은 객체를 고르고, 끌지 않은 클릭은 선택을 푼다',async()=>{
      const stamp=(id,x,y)=>({id,kind:'part',parentId:null,x,y,text:'A',size:18,stampStyle:'outline',notation:'letters'});
      await show({id:'workbench-marquee',form:'',key:'',items:[stamp('a',50,100),stamp('b',80,150),stamp('c',400,600)]});
      await canvas.locator('[data-id="c"]').waitFor();
      const paperBox=await canvas.boundingBox(),viewBox=await viewport.boundingBox();
      const start={x:viewBox.x+10,y:paperBox.y+60*paperBox.height/841.89};
      assert.ok(start.x<paperBox.x-5,'시작점이 종이 밖 작업대에 있다');
      await win.mouse.move(start.x,start.y); await win.mouse.down();
      const end=await at(200,260);
      await win.mouse.move(end.x,end.y,{steps:8}); await win.mouse.up();
      assert.equal(await outlines.count(),2);
      await win.mouse.click(start.x,start.y);
      assert.equal(await outlines.count(),0,'끌지 않은 작업대 클릭은 선택을 푼다');
    });

    await t.test('Ctrl+]·Ctrl+[와 순서 버튼은 그리기 순서를 바꾸고 한 번에 되돌린다',async()=>{
      const stamp=(id,x,y)=>({id,kind:'part',parentId:null,x,y,text:'A',size:18,stampStyle:'outline',notation:'letters'});
      const before={id:'layer-order',form:'',key:'',items:[stamp('a',50,100),stamp('b',200,300),stamp('c',400,600)]};
      const ids=async()=>(await current()).items.map(item=>item.id).join('');
      await show(before);
      await canvas.locator('[data-id="c"]').waitFor();
      await canvas.locator('[data-id="a"]').click();
      assert.equal(await button('뒤로 보내기').isDisabled(),true,'맨 뒤 객체는 더 내려가지 않는다');
      assert.equal(await button('앞으로 가져오기').isDisabled(),false);
      await win.keyboard.press('Control+]');
      assert.equal(await ids(),'bac');
      await win.keyboard.press('Control+Shift+]');
      assert.equal(await ids(),'bca');
      assert.equal(await button('앞으로 가져오기').isDisabled(),true);
      assert.equal(await button('맨 앞으로 가져오기').isDisabled(),true);
      await win.keyboard.press('Control+[');
      assert.equal(await ids(),'bac');
      await button('맨 뒤로 보내기').click();
      assert.equal(await ids(),'abc');
      assert.equal(await button('뒤로 보내기').isDisabled(),true);
      assert.ok((await button('앞으로 가져오기').getAttribute('data-tooltip')).includes('Ctrl+]'));
      await win.keyboard.press('Control+Shift+[');
      assert.equal(await ids(),'abc','맨 뒤에서는 문서가 바뀌지 않는다');
      await button('실행 취소').click();
      assert.equal(await ids(),'bac','한 번의 실행 취소는 한 번의 순서 변경만 되돌린다');
    });

    await t.test('악보 둘 뒤에 붙은 텍스트는 앞으로 보내도 움직이지 않고 뒤로 보내면 부모 바로 위에 선다',async()=>{
      const text={id:'attached',kind:'text',parentId:'first',x:20,y:20,size:20,text:'가사'};
      await show({id:'attached-order',form:'',key:'',items:[layoutScore({id:'first',x:50,y:140,w:200,h:200}),layoutScore({id:'second',x:300,y:140,w:200,h:200}),text]});
      await canvas.locator('[data-id="attached"]').waitFor();
      await canvas.locator('[data-id="attached"]').click();
      assert.equal(await button('맨 앞으로 가져오기').isDisabled(),true);
      assert.equal(await button('앞으로 가져오기').isDisabled(),true);
      await win.keyboard.press('Control+[');
      assert.equal((await current()).items.map(item=>item.id).join(),'first,attached,second');
    });

    await t.test('크기 조절은 내용 영역 경계에서 멈춘다',async()=>{
      await show({id:'resize-limit',form:'',key:'',items:[layoutScore({x:300,y:500})]});
      await canvas.locator('[data-id="layout-score"]').waitFor();
      await click(400,600);
      const handle=win.locator('.score-editor__handle[data-handle="se"]');
      const box=await handle.boundingBox();
      await win.mouse.move(box.x+box.width/2,box.y+box.height/2);
      await win.mouse.down();
      const far=await at(700,1000);
      await win.mouse.move(far.x,far.y,{steps:8});
      await win.mouse.up();
      const [resized]=(await current()).items;
      assert.ok(resized.w>200);
      assert.ok(resized.x+resized.w<=595.28+0.5 && resized.y+resized.h<=841.89+0.5,JSON.stringify(resized));
    });

    await t.test('Shift를 누르고 선택한 악보의 핸들에 올리면 자르기 커서가 보인다',async()=>{
      const handle=win.locator('.score-editor__handle[data-handle="se"]');
      assert.equal(await handle.evaluate(node=>getComputedStyle(node).cursor),'nwse-resize');
      assert.equal(await button('자르기').locator('svg').count(),1);
      await win.keyboard.down('Shift');
      assert.match(await handle.evaluate(node=>getComputedStyle(node).cursor),/url\(/);
      assert.notEqual(await handle.evaluate(node=>getComputedStyle(node).cursor),
        await win.locator('[data-handle="n"]').evaluate(node=>getComputedStyle(node).cursor));
      await win.keyboard.up('Shift');
      assert.equal(await handle.evaluate(node=>getComputedStyle(node).cursor),'nwse-resize');
    });

    await t.test('다른 페이지로 가도 형광펜 도구와 설정이 유지된다',async()=>{
      await button('형광펜').click();
      const size=win.getByRole('spinbutton',{name:'크기',exact:true});
      await size.fill('20');
      await size.press('Tab');
      await showKeepingTool({id:'tool-next',form:'',key:'',items:[]});
      assert.equal(await button('형광펜').getAttribute('aria-pressed'),'true');
      assert.equal(await size.inputValue(),'20');
      await size.fill('14');
      await size.press('Tab');
      await button('선택').click();
    });

    await t.test('송폼·키 영역 안의 텍스트는 두 번 클릭해 고치고, 송폼을 두 번 클릭하면 편집 모드를 연다',async()=>{
      await win.evaluate(()=>{
        editor.destroy();
        window.headerEdits=0;
        window.editor=mountTestEditor({onHeaderEdit:()=>{window.headerEdits++;}});
      });
      await show({id:'header-dblclick',form:'1절',key:'',items:[{id:'top-text',kind:'text',parentId:null,x:300,y:30,text:'메모',size:16}]});
      await canvas.locator('[data-id="top-text"] text').dblclick();
      assert.equal(await win.evaluate(()=>window.headerEdits),0);
      assert.equal(await field.isVisible(),true);
      await win.keyboard.press('Escape');
      await canvas.locator('g:not([data-id]) > text').dblclick();
      assert.equal(await win.evaluate(()=>window.headerEdits),1);
      // 여백이 있는 악보집은 내용을 줄여 그리므로 포인터 캡처 뒤 더블클릭 대상이 종이가 된다.
      await win.evaluate(()=>editor.setMargin(6));
      await canvas.locator('g:not([data-id]) > text').dblclick();
      assert.equal(await win.evaluate(()=>window.headerEdits),2,'여백이 있는 악보집에서도 송폼을 두 번 클릭하면 편집 모드를 연다');
      // 여백은 종이의 네 변에 같게 들어가고, 내용 아래 끝은 늘어난 논리 페이지 높이다.
      await win.evaluate(()=>editor.setMargin(10));
      const margin=await win.evaluate(()=>{
        const paper=document.querySelector('.score-editor__paper').getBoundingClientRect();
        const content=document.querySelector('.score-editor__content').getBoundingClientRect();
        const insets=[content.left-paper.left,paper.right-content.right,content.top-paper.top,paper.bottom-content.bottom];
        const point=editor.dropPoint({target:document.querySelector('.score-editor__art'),clientX:content.right,clientY:content.bottom});
        return {spread:Math.max(...insets)-Math.min(...insets),expected:paper.width*(10*72/25.4)/595.28-insets[0],point,
          viewBox:document.querySelector('.score-editor__art').getAttribute('viewBox')};
      });
      const height=(841.89-2*10*72/25.4)/(1-2*(10*72/25.4)/595.28);
      assert.ok(margin.spread<0.5,'네 변 여백이 같다: '+margin.spread);
      assert.ok(Math.abs(margin.expected)<0.5);
      assert.ok(Math.abs(margin.point.x-595.28)<0.01 && Math.abs(margin.point.y-height)<0.01,JSON.stringify(margin.point));
      assert.equal(margin.viewBox,'0 0 595.28 '+height);
      await win.evaluate(()=>editor.setMargin(0));
    });
    await show(initial);
    await score.waitFor();

    assert.equal(await symbols.count(),1);
    const markingTools=win.getByRole('group',{name:'마킹 도구',exact:true});
    for (const name of ['선택','텍스트','가림','펜','형광펜','지우개','기호']) {
      const tool=markingTools.getByRole('button',{name,exact:true});
      assert.equal(await tool.locator('svg[aria-hidden=true]').first().isVisible(),true);
    }
    for (const name of ['실행 취소','다시 실행','복사','붙여넣기','삭제','축소','확대','화면 맞춤']) {
      assert.equal(await button(name).locator('svg[aria-hidden=true]').isVisible(),true);
    }
    await button('텍스트').hover();
    assert.match(await tooltip(button('텍스트')),/텍스트.*T/);
    await win.keyboard.press('Escape');
    assert.equal(await tooltip(button('텍스트')),'');
    await button('선택').hover();
    await button('선택').focus();
    await win.keyboard.press('Tab');
    assert.equal(await button('텍스트').evaluate(node=>document.activeElement===node),true);
    assert.match(await tooltip(button('텍스트')),/텍스트.*T/);
    assert.equal(await tooltip(button('선택')),'');
    await button('펜').hover();
    assert.match(await tooltip(button('펜')),/펜/);
    assert.equal(await tooltip(button('텍스트')),'');
    await button('텍스트').press('Escape');
    assert.equal(await tooltip(button('펜')),'');
    assert.equal(await button('텍스트').evaluate(node=>document.activeElement===node),true);
    await viewport.press('t');
    assert.equal(await button('텍스트').getAttribute('aria-pressed'),'true');
    await button('텍스트').hover();
    assert.match(await tooltip(button('텍스트')),/텍스트.*T/);
    await viewport.press('Escape');
    assert.equal(await tooltip(button('텍스트')),'');
    assert.equal(await button('선택').getAttribute('aria-pressed'),'true');
    await viewport.press('t');

    await symbols.press('ArrowDown');
    assert.equal(await symbols.getAttribute('aria-expanded'),'true');
    assert.equal(await symbol('슬래시').evaluate(node=>document.activeElement===node),true);
    await symbol('슬래시').press('ArrowDown');
    assert.equal(await symbol('X 표시').evaluate(node=>document.activeElement===node),true);
    await symbol('X 표시').press('Escape');
    assert.equal(await symbols.getAttribute('aria-expanded'),'false');
    assert.equal(await button('텍스트').getAttribute('aria-pressed'),'true');
    assert.equal(await symbols.evaluate(node=>document.activeElement===node),true);
    await symbols.press('ArrowUp');
    assert.equal(await symbol('화살표').evaluate(node=>document.activeElement===node),true);
    const slashIcon=await symbols.locator('svg').first().innerHTML();
    await symbol('화살표').press('Enter');
    assert.equal(await symbols.getAttribute('aria-pressed'),'true');
    assert.equal(await symbols.getAttribute('aria-expanded'),'false');
    assert.equal(await symbols.evaluate(node=>document.activeElement===node),true);
    assert.notEqual(await symbols.locator('svg').first().innerHTML(),slashIcon);
    assert.match(await symbols.getAttribute('aria-description'),/화살표/);
    await symbols.click();
    assert.equal(await symbol('화살표').getAttribute('aria-checked'),'true');
    await symbol('화살표').press('Tab');
    assert.equal(await symbols.getAttribute('aria-expanded'),'false');
    assert.equal(await button('축소').evaluate(node=>document.activeElement===node),true);
    await symbols.click();
    await symbol('화살표').press('Shift+Tab');
    assert.equal(await symbols.getAttribute('aria-expanded'),'false');
    assert.equal(await button('지우개').evaluate(node=>document.activeElement===node),true);

    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(420,760));
    await win.waitForFunction(()=>window.innerWidth<450);
    assert.equal(await win.getByRole('group',{name:'편집 도구',exact:true})
      .evaluate(node=>node.scrollWidth===node.clientWidth),true);
    await symbols.click();
    const menuBox=await symbolMenu.boundingBox();
    assert.ok(menuBox.x>=0 && menuBox.x+menuBox.width<=await win.evaluate(()=>window.innerWidth));
    await viewport.click({position:{x:8,y:10}});
    assert.equal(await symbols.getAttribute('aria-expanded'),'false');
    assert.equal(await symbols.getAttribute('aria-pressed'),'true');
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].setContentSize(1000,900));
    await win.waitForFunction(()=>window.innerWidth>=900);

    const beforeDismissal=(await current()).items;
    const dismissOnPaper=async gesture=>{
      await symbols.click();
      await gesture();
      assert.equal(await symbols.getAttribute('aria-expanded'),'false');
      assert.deepEqual((await current()).items,beforeDismissal);
    };
    await symbols.click();
    await symbol('X 표시').click();
    await dismissOnPaper(()=>click(250,180));
    await dismissOnPaper(()=>drag(250,180,290,220));
    await symbols.click();
    await button('펜').click();
    assert.equal(await symbols.getAttribute('aria-expanded'),'false');
    assert.equal(await button('펜').getAttribute('aria-pressed'),'true');
    await dismissOnPaper(()=>click(250,180));
    await button('선택').click();
    await dismissOnPaper(()=>drag(180,400,225,436));

    await click(150,210,2);
    await field.press('t');
    assert.equal(await field.innerText(),'t');
    await field.fill('추가 가사 T');
    await field.press('Control+Enter');
    let page=await current();
    assert.equal(page.items[1].parentId,'sample');
    assert.equal(page.items[1].text,'추가 가사 T');
    const textId=page.items[1].id;
    const textArt=win.locator(`svg [data-id="${textId}"] text`);
    await textArt.dblclick();
    await field.fill('수정 중');
    assert.equal(await win.evaluate(()=>draftPages.at(-1)?.items[1]?.text),'수정 중');
    assert.equal((await current()).items[1].text,'추가 가사 T');
    await field.fill('수정한 가사');
    await win.evaluate(()=>editor.flush());
    assert.equal((await current()).items[1].text,'수정한 가사');
    await win.evaluate(()=>{
      const original=snapshot;
      editor.show({id:'next-page',form:'',key:'',items:[]});
      editor.show(original);
    });
    await button('실행 취소').click();
    assert.equal((await current()).items[1].text,'추가 가사 T');
    await button('다시 실행').click();
    assert.equal((await current()).items[1].text,'수정한 가사');
    await textArt.dblclick();
    await field.fill('취소할 내용');
    assert.equal(await win.evaluate(()=>draftPages.at(-1)?.items[1]?.text),'취소할 내용');
    await button('텍스트').hover();
    await field.press('Escape');
    assert.equal(await win.evaluate(()=>draftPages.at(-1)?.items[1]?.text),'수정한 가사');
    await textArt.click();
    const link=win.getByLabel('악보에 연결',{exact:true});
    await link.click();
    assert.equal((await current()).items[1].parentId,null);
    assert.equal(await link.isChecked(),false);
    await link.click();
    assert.equal((await current()).items[1].parentId,'sample');
    assert.equal(await link.isChecked(),true);

    await button('선택').click();
    await click(75,90);
    await win.keyboard.press('t');
    await win.getByLabel('악보에 연결',{exact:true}).uncheck();
    await click(205,245);
    await field.fill('독립 표시');
    await field.press('Control+Enter');
    assert.equal((await current()).items.at(-1).parentId,null);

    await button('가림').click();
    await win.getByLabel('악보에 연결',{exact:true}).check();
    await drag(230,280,290,305);
    await button('형광펜').click();
    await win.keyboard.down('Shift');
    try { await drag(210,340,320,350); }
    finally { await win.keyboard.up('Shift'); }
    page=await current();
    assert.equal(page.items[3].kind,'mask');
    assert.equal(page.items[4].kind,'highlight');
    assert.equal(page.items[4].points.length,2);
    assert.equal(page.items[4].parentId,'sample');
    const token=await win.evaluate(()=>{
      const transfer=new DataTransfer();
      const event=new ClipboardEvent('copy',{clipboardData:transfer,bubbles:true,cancelable:true});
      document.querySelector('.score-editor__viewport').dispatchEvent(event);
      return transfer.getData('text/plain');
    });
    assert.ok(token);
    const pasteEvent=(withImage,clipboardText='')=>win.evaluate(({image,text})=>{
      const transfer=new DataTransfer();
      if (image) transfer.items.add(new File([new Uint8Array([1])],'score.png',{type:'image/png'}));
      if (text) transfer.setData('text/plain',text);
      const event=new ClipboardEvent('paste',{clipboardData:transfer,bubbles:true,cancelable:true});
      document.querySelector('.score-editor__viewport').dispatchEvent(event);
      return event.defaultPrevented;
    },{image:withImage,text:clipboardText});
    assert.equal(await pasteEvent(true),false);
    assert.equal(await pasteEvent(false,'다른 프로그램에서 복사한 텍스트'),false);
    assert.equal((await current()).items.length,page.items.length);
    assert.equal(await pasteEvent(false,token),true);
    assert.notEqual((await current()).items.at(-1).id,page.items.at(-1).id);
    await button('실행 취소').click();
    assert.deepEqual((await current()).items,page.items);
    await button('다시 실행').click();
    assert.equal((await current()).items.length,6);

    await button('실행 취소').click();
    await button('선택').click();
    await click(180,400);
    const beforeMenu=await current();
    await symbols.click();
    const checkedSymbol=symbolMenu.getByRole('menuitemradio',{checked:true});
    await checkedSymbol.press('Delete');
    assert.deepEqual((await current()).items,beforeMenu.items);
    await checkedSymbol.press('Control+z');
    assert.deepEqual((await current()).items,beforeMenu.items);
    await checkedSymbol.press('Control+y');
    assert.deepEqual((await current()).items,beforeMenu.items);
    const blockedPaste=await checkedSymbol.evaluate((node,clipboardText)=>{
      const data=new DataTransfer();
      data.setData('text/plain',clipboardText);
      return !node.dispatchEvent(new ClipboardEvent('paste',{bubbles:true,cancelable:true,clipboardData:data}));
    },token);
    assert.equal(blockedPaste,true);
    assert.deepEqual((await current()).items,beforeMenu.items);
    await checkedSymbol.press('Escape');
    await button('다시 실행').click();
    await button('자르기').click();
    await drag(135,175,400,480);
    page=await current();
    assert.ok(page.items[0].crop.w<100 && page.items[0].crop.h<100);
    assert.equal(page.items[1].parentId,'sample');
    assert.equal(page.items[2].parentId,null);
    await button('오른쪽 90°').click();
    assert.equal((await current()).items[0].angle,90);
    await button('원본 상태 복원').click();
    assert.deepEqual((await current()).items[0].crop,{x:0,y:0,w:100,h:100});
    const restored=(await current()).items[0];
    await drag(restored.x+restored.w,restored.y+restored.h,535,670);
    const proportional=(await current()).items[0];
    assert.ok(proportional.w<restored.w && Math.abs(proportional.w/proportional.h-1)<1e-8);
    await drag(proportional.x+proportional.w,proportional.y+proportional.h/2,565,420);
    const wider=(await current()).items[0];
    assert.ok(wider.w>proportional.w && wider.h===proportional.h);
    await win.getByLabel('비율 유지',{exact:true}).uncheck();
    await drag(wider.x+wider.w,wider.y+wider.h,535,610);
    const free=(await current()).items[0];
    assert.ok(Math.abs(free.w/free.h-1)>0.05);
    await drag(80,500,90,520);
    const moved=(await current()).items[0];
    assert.ok(moved.x>free.x && moved.y>free.y);
    assert.equal((await current()).items[1].text,'수정한 가사');
    await button('확대').click();
    await button('화면 맞춤').click();
    for (const [name,x] of [['슬래시',280],['X 표시',340],['화살표',400]]) {
      await symbols.click();
      await symbol(name).click();
      const count=(await current()).items.length;
      await drag(x,570,x+18,594);
      assert.equal((await current()).items.length,count+1,errors.join(String.fromCharCode(10)));
      assert.equal((await current()).items.at(-1).kind,'line');
    }
    await button('펜').click();
    assert.equal(await win.getByRole('combobox',{name:'획 모양',exact:true}).count(),0);
    await drag(40,720,160,745);
    const stroke=(await current()).items.at(-1);
    assert.equal(stroke.kind,'pen');
    assert.ok(stroke.points.length>2);
    await drag(70,760,130,780);
    const second=(await current()).items.at(-1);
    assert.equal(second.kind,'pen');
    assert.notEqual(second.id,stroke.id);

    await button('선택').click();
    await win.locator('svg [data-id="'+second.id+'"] polyline').last().click();
    const size=win.getByRole('spinbutton',{name:'크기',exact:true});
    await size.fill('5');
    await size.press('Tab');
    assert.equal((await current()).items.at(-1).size,5);
    await button('지우개').click();
    await win.locator('svg [data-id="'+second.id+'"] polyline').last().click();
    assert.equal((await current()).items.some(item=>item.id===second.id),false);
    await button('선택').click();
    await click(120,490);
    await button('복사').click();
    await button('붙여넣기').click();
    assert.equal((await current()).items.filter(item=>item.kind==='score').length,2);
    assert.equal(typeof await win.evaluate(()=>toolbarClipboard),'string');
    await win.evaluate(()=>{
      window.priorPage=snapshot;
      window.pasteAllowed=false;
      window.snapshot={id:'other',form:'',key:'',items:[]};
      editor.show(snapshot);
    });
    await button('붙여넣기').click();
    assert.deepEqual((await current()).items,[]);
    assert.ok((await win.evaluate(()=>statuses.at(-1))).includes('악보집'));
    await win.evaluate(()=>editor.show({...priorPage,items:priorPage.items.slice(0,1)}));
    assert.equal(await button('실행 취소').isDisabled(),true);
    await win.evaluate(()=>editor.show(null));
    assert.equal(await button('붙여넣기').isDisabled(),true);
    assert.equal(await score.count(),0);
    await win.evaluate(()=>editor.destroy());
    assert.equal(await canvas.count(),0);

    await t.test('분리된 속성에서 선택한 마킹과 그리기 도구 기본값을 각각 편집한다',async()=>{
      await win.evaluate(()=>{
        const optionsHost=document.createElement('aside');
        optionsHost.id='editor-options';
        optionsHost.style.cssText='position:absolute;left:0;top:48px;width:200px';
        document.body.append(optionsHost);
        window.editor=mountTestEditor({optionsHost});
        window.snapshot={id:'properties',form:'',key:'',items:[
          {id:'text',kind:'text',text:'텍스트',x:210,y:180,size:24,parentId:null},
        ]};
        editor.show(snapshot);
      });
      const properties=win.locator('#editor-options');
      assert.equal(await properties.isHidden(),true);
      await canvas.locator('[data-id="text"] text').click();
      assert.match(await properties.innerText(),/선택 객체 · 텍스트/);
      const size=properties.getByRole('spinbutton',{name:'크기',exact:true});
      await size.fill('30');
      await size.press('Tab');
      assert.equal((await current()).items[0].size,30);
      await button('형광펜').click();
      assert.match(await properties.innerText(),/도구 · 형광펜/);
      await size.fill('14');
      await size.press('Tab');
      assert.equal((await current()).items[0].size,30);
      await drag(220,300,270,300);
      assert.equal((await current()).items[1].size,14);
      await button('선택').click();
      await click(100,400);
      assert.equal(await properties.isHidden(),true);
      await win.evaluate(()=>editor.destroy());
      assert.equal(await properties.isHidden(),true);
    });

    await t.test('빠른 속성 막대는 도구 아래에서 속성 패널과 같은 값을 보여 주고 바꾼다',async()=>{
      await win.evaluate(()=>{
        document.querySelector('#editor-options')?.remove();
        const optionsHost=document.createElement('aside');
        optionsHost.id='editor-options';
        optionsHost.style.cssText='position:absolute;right:0;top:48px;width:200px';
        document.body.append(optionsHost);
        window.editor=mountTestEditor({optionsHost});
        window.snapshot={id:'quick',form:'',key:'',items:[
          {id:'text',kind:'text',text:'텍스트',x:210,y:180,size:24,parentId:null},
        ]};
        editor.show(snapshot);
      });
      const quick=win.getByRole('group',{name:'빠른 속성',exact:true});
      const properties=win.locator('#editor-options');
      const quickSize=quick.getByRole('spinbutton',{name:'크기',exact:true});
      // 선택이 없으면 내용을 비우되 막대 자리는 유지해 도구를 바꿀 때 캔버스 크기가 바뀌지 않게 한다.
      assert.equal(await quick.isVisible(),true);
      assert.equal(await quick.locator('button:visible, input:visible, select:visible').count(),0);
      const canvasHeight=async()=>(await viewport.boundingBox()).height;
      const emptyHeight=await canvasHeight();
      // 더블클릭으로 연 빈 입력에서 속성을 누르면 텍스트 도구를 유지해 그 클릭이 사라지지 않는다.
      await click(400,600,2);
      await field.waitFor();
      await quick.getByRole('button',{name:'가운데 맞춤',exact:true}).click();
      assert.equal(await button('텍스트').getAttribute('aria-pressed'),'true');
      assert.equal(await properties.getByRole('button',{name:'가운데 맞춤',exact:true}).getAttribute('aria-pressed'),'true');
      await quick.getByRole('button',{name:'왼쪽 맞춤',exact:true}).click();
      assert.equal(await quick.getByRole('combobox',{name:'글꼴',exact:true}).isVisible(),true);
      assert.equal(await quick.getByRole('group',{name:'글자 정렬',exact:true}).isVisible(),true);
      assert.equal(await canvasHeight(),emptyHeight);
      await quickSize.fill('30');
      await quickSize.press('Tab');
      assert.equal(await properties.getByRole('spinbutton',{name:'크기',exact:true}).inputValue(),'30','패널과 같은 기본값을 바꾼다');
      await quick.getByRole('button',{name:'가운데 맞춤',exact:true}).click();
      assert.equal(await properties.getByRole('button',{name:'가운데 맞춤',exact:true}).getAttribute('aria-pressed'),'true');
      await button('형광펜').click();
      assert.equal(await quickSize.isVisible(),true);
      assert.equal(await quick.getByRole('combobox',{name:'글꼴',exact:true}).isHidden(),true);
      await button('파트 도장').click();
      assert.equal(await quickSize.isHidden(),true);
      await quick.getByRole('button',{name:'곡 구조',exact:true}).click();
      assert.equal(await properties.getByRole('button',{name:'곡 구조',exact:true}).getAttribute('aria-pressed'),'true');
      await quick.getByRole('button',{name:/^C/}).click();
      assert.equal(await properties.getByRole('textbox',{name:'도장 글자'}).inputValue(),'C');
      // 마킹을 선택하면 그 마킹을 바꾼다.
      await button('선택').click();
      await canvas.locator('[data-id="text"] text').click();
      assert.equal(await quickSize.inputValue(),'24');
      await quickSize.fill('28');
      await quickSize.press('Tab');
      assert.equal((await current()).items[0].size,28);
      const before=(await current()).items[0].color;
      const ink=quick.getByRole('button',{name:/^글자 색:/});
      assert.equal(await ink.count(),1);
      await ink.click();
      const colors=win.getByRole('dialog',{name:'글자 색 고르기'});
      assert.equal(await colors.locator('.color-palette__grid button').count(),48);
      assert.equal(await colors.getByRole('button',{name:'없음'}).count(),0);
      await colors.getByRole('button',{name:'빨강',exact:true}).click();
      assert.equal(await properties.getByRole('button',{name:'글자 색: 빨강'}).count(),1);
      assert.notEqual((await current()).items[0].color,before);
      await win.evaluate(()=>{editor.destroy();document.querySelector('#editor-options').remove();});
    });

    await t.test('너비 맞춤은 세로 스크롤을 유지하고 보기 버튼은 페이지 맞춤을 복원한다',async()=>{
      await win.evaluate(()=>{
        const viewHost=document.createElement('div');
        viewHost.id='view-controls';
        viewHost.style.cssText='position:absolute;right:0;top:0';
        document.body.append(viewHost);
        window.editor=mountTestEditor({viewHost});
        editor.show({id:'fit',form:'',key:'',items:[]});
      });
      const paper=win.locator('.score-editor__paper');
      const pageFit=await paper.boundingBox();
      await win.evaluate(()=>editor.fitWidth());
      await afterLayout();
      assert.ok((await paper.boundingBox()).width>pageFit.width+100);
      const {clientWidth,clientHeight,scrollWidth,scrollHeight}=await viewport.evaluate(node=>({
        clientWidth:node.clientWidth,clientHeight:node.clientHeight,scrollWidth:node.scrollWidth,scrollHeight:node.scrollHeight,
      }));
      assert.equal(scrollWidth,clientWidth);
      assert.ok(scrollHeight>clientHeight);
      await win.locator('#view-controls').getByRole('button',{name:'화면 맞춤',exact:true}).click();
      assert.deepEqual(await paper.boundingBox(),pageFit);
      await win.evaluate(()=>editor.destroy());
    });

    await t.test('텍스트 굵게·기울임은 편집 중 고른 범위와 커서 뒤 입력에 적용되고 Ctrl+U는 무시한다',async()=>{
      const last=async()=>(await current()).items.at(-1);
      await win.evaluate(()=>{window.editor=mountTestEditor();});
      await show({id:'format-edit',form:'',key:'',items:[]});
      await click(150,210,2);
      await field.waitFor();
      await field.pressSequentially('abcdef');
      await field.press('Home');
      await field.press('ArrowRight');
      await field.press('Shift+ArrowRight');
      await field.press('Shift+ArrowRight');
      await field.press('Control+b');
      await field.press('Control+u');
      assert.equal(await field.evaluate(node=>node.innerHTML.includes('<u')),false);
      await field.press('Control+Enter');
      let item=await last();
      assert.equal(item.text,'abcdef');
      assert.deepEqual(item.formats,[{from:1,to:3,bold:true}],'고른 범위만 굵게');

      // 커서만 있으면 그 뒤 입력부터 적용한다.
      await show({id:'format-caret',form:'',key:'',items:[]});
      await click(150,210,2);
      await field.waitFor();
      await field.pressSequentially('ab');
      await field.press('Control+i');
      await field.pressSequentially('cd');
      await field.press('Control+i');
      await field.pressSequentially('ef');
      await field.press('Control+Enter');
      item=await last();
      assert.equal(item.text,'abcdef');
      assert.deepEqual(item.formats,[{from:2,to:4,italic:true}]);

      // Ctrl+U만 누르면 서식이 생기지 않는다.
      await show({id:'format-underline',form:'',key:'',items:[]});
      await click(150,210,2);
      await field.waitFor();
      await field.pressSequentially('ab');
      await field.press('Control+a');
      await field.press('Control+u');
      await field.press('Control+Enter');
      item=await last();
      assert.equal(item.text,'ab');
      assert.equal(item.formats,undefined);
    });

    await t.test('선택한 텍스트에 Ctrl+B·Ctrl+I를 누르면 전체에 토글하고 실행 취소는 한 단계다',async()=>{
      const texts=()=>current().then(page=>page.items.filter(item=>item.kind==='text'));
      await show({id:'format-object',form:'',key:'',items:[
        {id:'f1',kind:'text',text:'abc\ndef',x:100,y:200,size:24,parentId:null},
        {id:'f2',kind:'text',text:'ghi',x:100,y:320,size:24,parentId:null},
        {id:'f3',kind:'mask',x:300,y:320,w:40,h:20,parentId:null},
      ]});
      const bold=button('굵게');
      await canvas.locator('[data-id="f1"] text').click({position:{x:4,y:8}});
      assert.equal(await bold.getAttribute('aria-pressed'),'false');
      await win.keyboard.press('Control+b');
      assert.deepEqual((await texts())[0].formats,[{from:0,to:7,bold:true}]);
      // 나눔고딕 굵은 글꼴 파일이 같은 패밀리의 굵기 700으로 등록된다(굵은 글꼴과 보통 글꼴은 글자 너비가 같다).
      assert.equal(await win.evaluate(()=>document.fonts.check('bold 20px "나눔고딕"') && [...document.fonts].some(face=>face.family==='나눔고딕' && face.weight==='700' && face.status==='loaded')),true);
      assert.equal(await bold.getAttribute('aria-pressed'),'true');
      assert.equal(await canvas.locator('[data-id="f1"] tspan tspan[font-weight=bold]').count(),2,'줄마다 굵은 조각을 그린다');
      await win.keyboard.press('Control+b');
      assert.equal((await texts())[0].formats,undefined);
      assert.equal(await bold.getAttribute('aria-pressed'),'false');
      await win.keyboard.press('Control+b');
      await button('실행 취소').click();
      assert.equal((await texts())[0].formats,undefined,'Ctrl+Z 한 번으로 전체가 돌아온다');
      await button('다시 실행').click();
      assert.deepEqual((await texts())[0].formats,[{from:0,to:7,bold:true}]);

      // 텍스트 둘(과 텍스트가 아닌 마킹)을 고르면 모두 적용하고, 섞이면 mixed로 알린다.
      await canvas.locator('[data-id="f1"] text').click({position:{x:4,y:8}});
      await canvas.locator('[data-id="f2"] text').click({modifiers:['Control']});
      assert.equal(await bold.getAttribute('aria-pressed'),'mixed');
      await win.keyboard.press('Control+b');
      assert.deepEqual((await texts()).map(item=>item.formats),[[{from:0,to:7,bold:true}],[{from:0,to:3,bold:true}]]);
      assert.equal(await bold.getAttribute('aria-pressed'),'true');
      await win.keyboard.press('Control+i');
      assert.deepEqual((await texts()).map(item=>item.formats?.[0].italic),[true,true]);
      await canvas.locator('[data-id="f3"]').click({modifiers:['Control']});
      await win.keyboard.press('Control+i');
      assert.deepEqual((await texts()).map(item=>item.formats?.[0].italic),[undefined,undefined],'텍스트가 아닌 마킹이 섞여도 텍스트에만 적용한다');
      const before=await current();
      await win.keyboard.press('Control+u');
      assert.deepEqual(await current(),before,'Ctrl+U는 아무 변화가 없다');

      // 패널 버튼도 같은 경로이고, 텍스트 도구만 켜져 있으면 편집을 시작하기 전까지 누를 수 없다.
      await button('선택').click();
      await win.keyboard.press('Escape');
      await button('텍스트').click();
      assert.equal(await bold.isDisabled(),true);
      await button('선택').click();
      await canvas.locator('[data-id="f2"] text').click();
      await bold.click();
      assert.equal((await texts())[1].formats,undefined,'버튼으로 전체를 끈다');
      await button('기울임').click();
      assert.deepEqual((await texts())[1].formats,[{from:0,to:3,italic:true}]);
    });

    await t.test('줄바꿈과 끝 줄바꿈을 보존하고 붙여 넣기는 서식 없이 들어가며 Esc는 서식 변경을 취소한다',async()=>{
      const last=async()=>(await current()).items.at(-1);
      await show({id:'format-lines',form:'',key:'',items:[]});
      await click(150,210,2);
      await field.waitFor();
      await field.pressSequentially('a');
      await field.press('Enter');
      await field.pressSequentially('b');
      await field.press('Enter');
      await field.press('Control+Enter');
      let item=await last();
      assert.equal(item.text,'a\nb\n');
      await canvas.locator(`[data-id="${item.id}"] text`).dblclick({position:{x:3,y:6}});
      await field.press('Control+Enter');
      assert.equal((await last()).text,'a\nb\n','끝 줄바꿈이 편집을 거쳐도 남는다');

      await app.evaluate(({clipboard,ClipboardItem})=>clipboard.write([new ClipboardItem({
        'text/plain':new Blob(['붙임'],{type:'text/plain'}),'text/html':new Blob(['<b><i>붙임</i></b>'],{type:'text/html'}),
      })]));
      await show({id:'format-paste',form:'',key:'',items:[]});
      await click(150,210,2);
      await field.waitFor();
      await field.press('Control+v');
      await field.press('Control+Enter');
      item=await last();
      assert.equal(item.text,'붙임');
      assert.equal(item.formats,undefined,'붙여 넣은 글자에 서식이 없다');

      await show({id:'format-cancel',form:'',key:'',items:[{id:'fc',kind:'text',text:'abc',x:100,y:200,size:24,parentId:null}]});
      await canvas.locator('[data-id="fc"] text').dblclick();
      await field.press('Control+b');
      await field.press('Escape');
      assert.equal((await last()).formats,undefined);
    });

    await t.test('편집 중 굵게 버튼은 편집 상자의 선택을 유지한 채 그 범위에 적용된다',async()=>{
      await show({id:'format-button',form:'',key:'',items:[]});
      await click(150,210,2);
      await field.waitFor();
      await field.pressSequentially('abc');
      await field.press('Home');
      await field.press('ArrowRight');
      await field.press('Shift+ArrowRight');
      const bold=button('굵게');
      assert.equal(await bold.isEnabled(),true);
      await bold.click();
      assert.equal(await field.evaluate(node=>document.activeElement===node),true,'버튼을 눌러도 초점이 편집 상자에 남는다');
      assert.equal(await bold.getAttribute('aria-pressed'),'true');
      // 선택 변경 알림은 비동기라 상태가 따라오기를 기다린다.
      const pressed=expected=>win.waitForFunction(value=>document.querySelector('[data-text-format=bold]').getAttribute('aria-pressed')===value,expected);
      await field.press('ArrowRight');
      await pressed('true');
      await field.press('ArrowRight');
      await pressed('false');
      await field.press('Control+Enter');
      assert.deepEqual((await current()).items.at(-1).formats,[{from:1,to:2,bold:true}]);
    });

    await t.test('빠른 속성 막대에도 굵게·기울임 버튼이 있고 패널과 같은 상태를 보인다',async()=>{
      await win.evaluate(()=>{
        editor.destroy();
        const optionsHost=document.createElement('aside');
        optionsHost.id='editor-options';
        optionsHost.style.cssText='position:absolute;right:0;top:48px;width:200px';
        document.body.append(optionsHost);
        window.editor=mountTestEditor({optionsHost});
        window.snapshot={id:'quick-format',form:'',key:'',items:[
          {id:'q1',kind:'text',text:'굵게',x:210,y:180,size:24,parentId:null},
          {id:'q2',kind:'text',text:'둘째',x:210,y:300,size:24,parentId:null,formats:[{from:0,to:1,italic:true}]},
        ]};
        editor.show(snapshot);
      });
      const quick=win.getByRole('group',{name:'빠른 속성',exact:true});
      const properties=win.locator('#editor-options');
      await canvas.locator('[data-id="q1"] text').click();
      await quick.getByRole('button',{name:'굵게',exact:true}).click();
      assert.deepEqual((await current()).items[0].formats,[{from:0,to:2,bold:true}]);
      assert.equal(await quick.getByRole('button',{name:'굵게',exact:true}).getAttribute('aria-pressed'),'true');
      assert.equal(await properties.getByRole('button',{name:'굵게',exact:true}).getAttribute('aria-pressed'),'true');
      await canvas.locator('[data-id="q2"] text').click({modifiers:['Control']});
      assert.equal(await quick.getByRole('button',{name:'굵게',exact:true}).getAttribute('aria-pressed'),'mixed');
      assert.equal(await quick.getByRole('button',{name:'기울임',exact:true}).getAttribute('aria-pressed'),'mixed');
      await win.evaluate(()=>{editor.destroy();document.querySelector('#editor-options').remove();});
    });

    await t.test('텍스트 너비 손잡이는 너비를 정해 줄바꿈하고, 왼쪽 손잡이는 오른쪽 끝을 고정하며, 한 번에 되돌린다',async()=>{
      // 앞 시나리오가 편집기를 없앴으므로 속성 패널이 편집기 안에 있는 편집기를 새로 붙인다.
      await win.evaluate(()=>{window.editor=mountTestEditor();});
      const text='가나다 라마바 사아자 차카타';
      await show({id:'text-width',form:'',key:'',items:[{id:'wrap',kind:'text',x:100,y:200,size:20,text,parentId:null}]});
      const lineCount=()=>canvas.locator('[data-id="wrap"] tspan').count();
      assert.equal(await lineCount(),1);
      await canvas.locator('[data-id="wrap"] text').click();
      const handle=key=>win.locator('.score-editor__overlay [data-handle="'+key+'"]');
      await handle('e').waitFor();
      assert.equal(await win.locator('.score-editor__overlay [data-handle]').count(),8,'텍스트도 모서리 4개와 변 가운데 4개의 손잡이가 있다');
      const center=async key=>{
        const box=await handle(key).boundingBox(),area=await canvas.boundingBox();
        return {x:(box.x+box.width/2-area.x)*595.28/area.width,y:(box.y+box.height/2-area.y)*841.89/area.height};
      };
      const east=await center('e');
      await drag(east.x,east.y,100+130+5,east.y);
      const resized=(await current()).items[0];
      assert.ok(Math.abs(resized.width-130)<1.5,'오른쪽 손잡이를 끈 위치가 너비가 된다: '+resized.width);
      assert.equal(resized.x,100);
      assert.equal(await lineCount(),2,'너비 안에서 어절 단위로 줄바꿈한다');
      // 줄바꿈된 텍스트의 가운데는 글자 사이라 첫 글자 위를 누른다.
      await canvas.locator('[data-id="wrap"] text').dblclick({position:{x:6,y:6}});
      await field.waitFor();
      const style=await field.evaluate(node=>({white:getComputedStyle(node).whiteSpace,wrap:getComputedStyle(node).overflowWrap,box:node.getBoundingClientRect().width}));
      assert.equal(style.white,'pre-wrap','고정 너비 텍스트는 편집 상자도 줄바꿈한다');
      assert.equal(style.wrap,'anywhere');
      assert.ok(Math.abs(style.box/(await canvas.boundingBox()).width*595.28-resized.width)<1.5,'편집 상자 너비가 상자 너비와 같다');
      await field.press('Escape');
      await canvas.locator('[data-id="wrap"] text').click({position:{x:6,y:6}});
      const right=resized.x+resized.width;
      const west=await center('w');
      await drag(west.x,west.y,west.x+30,west.y);
      const moved=(await current()).items[0];
      assert.ok(Math.abs(moved.x-130)<1.5);
      assert.ok(Math.abs(moved.x+moved.width-right)<1e-6,'왼쪽 손잡이는 오른쪽 끝을 고정한다');
      await button('실행 취소').click();
      assert.deepEqual((await current()).items[0],resized,'한 번의 실행 취소는 한 번의 너비 변경만 되돌린다');
      await button('실행 취소').click();
      assert.equal((await current()).items[0].width,undefined);
      const minimum=await center('e');
      await drag(minimum.x,minimum.y,50,minimum.y);
      assert.equal((await current()).items[0].width,20,'최소 너비는 글자 크기다');
    });

    await t.test('텍스트 상자 테두리·채우기는 현재 색 버튼의 전체 색상표로 골라 그려지고, 없음으로 지우면 속성이 사라지며, 여러 값은 섞임 표시다',async()=>{
      await show({id:'text-box',form:'',key:'',items:[
        {id:'one',kind:'text',x:100,y:200,size:20,text:'첫째',parentId:null},
        {id:'two',kind:'text',x:100,y:300,size:20,text:'둘째',parentId:null,boxFill:'#fff000'}]});
      const bar=win.locator('.score-editor__bar--options');
      const trigger=(target,name)=>bar.getByRole('button',{name:target+' 색: '+name,exact:true});
      const dialog=target=>win.getByRole('dialog',{name:target+' 색 고르기',exact:true});
      const pick=async(target,current,name)=>{
        await trigger(target,current).click();
        await dialog(target).getByRole('button',{name,exact:true}).click();
      };
      assert.equal(await win.getByRole('combobox',{name:/상자/}).count(),0,'드롭다운은 없다');
      assert.equal(await bar.locator('[data-group=box] .color-palette--box > button').count(),2,'상자 색은 버튼 하나씩이고 고정 색 칩은 없다');
      assert.equal(await canvas.locator('[data-id="one"] rect').count(),0,'기본은 투명이라 상자를 그리지 않는다');
      await canvas.locator('[data-id="one"] text').click();
      assert.equal(await trigger('상자 채우기','없음').getAttribute('class').then(c=>c.includes('color-palette__swatch--none')),true,'색이 없으면 사선 표시다');
      await trigger('상자 채우기','없음').click();
      const fillDialog=dialog('상자 채우기');
      assert.equal(await fillDialog.locator('.color-palette__grid button').count(),48,'전체 색상표 48색이다');
      assert.equal(await fillDialog.getByRole('button',{name:'없음',exact:true}).getAttribute('aria-pressed'),'true');
      await fillDialog.getByRole('button',{name:'연한 하늘',exact:true}).click();
      assert.equal(await fillDialog.isVisible(),false,'고르면 닫힌다');
      await pick('상자 테두리','없음','파랑');
      const one=(await current()).items[0];
      assert.equal(one.boxFill,'#d9f0ff');
      assert.equal(one.boxStroke,'#1d4ed8');
      assert.equal(await trigger('상자 채우기','연한 하늘').isVisible(),true,'현재 색이 이름에 나타난다');
      const rect=canvas.locator('[data-id="one"] rect[stroke]');
      assert.equal(await rect.getAttribute('fill'),'#d9f0ff');
      assert.equal(await rect.getAttribute('stroke'),'#1d4ed8');
      const [glyph,frame]=await Promise.all([canvas.locator('[data-id="one"] text').boundingBox(),rect.boundingBox()]);
      assert.ok(frame.x<glyph.x && frame.y<glyph.y && frame.x+frame.width>glyph.x+glyph.width,'상자가 글자를 감싼다');
      await canvas.locator('[data-id="two"] text').click({modifiers:['Control']});
      assert.equal(await trigger('상자 채우기','여러 값').getAttribute('class').then(c=>c.includes('color-palette__swatch--mixed')),true,'값이 섞이면 섞임 표시다');
      assert.equal(await trigger('상자 테두리','여러 값').isVisible(),true,'테두리도 하나만 있어 섞인 값이다');
      await pick('상자 채우기','여러 값','없음');
      assert.equal(Object.hasOwn((await current()).items[0],'boxFill'),false);
      assert.equal(Object.hasOwn((await current()).items[1],'boxFill'),false);
      assert.equal(await trigger('상자 채우기','없음').isVisible(),true);
      await button('실행 취소').click();
      assert.deepEqual((await current()).items.map(item=>item.boxFill),['#d9f0ff','#fff000'],'여러 개 변경도 한 번에 되돌린다');
      await win.keyboard.press('Control+c');
      await win.keyboard.press('Control+v');
      const pasted=(await current()).items.slice(2);
      assert.deepEqual(pasted.map(item=>[item.boxFill,item.boxStroke]),[['#d9f0ff','#1d4ed8'],['#fff000',undefined]],'복사해도 상자 속성이 유지된다');
      await win.keyboard.press('Control+z');
      await canvas.locator('[data-id="two"] text').click();
      assert.equal(await win.locator('[data-id="two"] rect[fill="#fff000"]').count(),1,'목록에 없는 기존 색도 그린다');
      await trigger('상자 채우기','노랑').click();
      assert.equal(await dialog('상자 채우기').locator('.color-palette__grid [aria-pressed=true]').count(),1,'노랑 칩이 눌려 있다');
      await win.keyboard.press('Escape');
    });

    await t.test('선택한 텍스트의 윤곽 안 글자가 없는 곳을 눌러 끌어도 범위 선택이 아니라 이동한다',async()=>{
      // 윤곽 안인데 글자가 아닌 곳을 누르면 대상이 작업대(paper)가 되어 범위 선택이 시작되던 결함의 회귀 검사다. 악보 위와 빈 곳 모두 확인한다.
      const note={id:'wide',kind:'text',text:'너비',x:150,y:620,size:16,width:200,parentId:null};
      const overScore={id:'over',kind:'text',text:'악보 위',x:150,y:300,size:16,width:200,parentId:null};
      await show({id:'inside-outline',form:'',key:'',items:[initial.items[0],note,overScore]});
      for (const [id,y] of [['wide',620],['over',300]]) {
        const node=canvas.locator(`[data-id="${id}"]`);
        await node.waitFor();
        await node.locator('text').click();
        const outline=await win.locator('.score-editor__overlay .score-editor__outline').boundingBox();
        const glyph=await node.locator('text').boundingBox();
        assert.ok(outline.x+outline.width>glyph.x+glyph.width+40,'윤곽이 글자보다 넓다');
        const press={x:outline.x+outline.width-20,y:outline.y+outline.height/2};
        await win.mouse.move(press.x,press.y); await win.mouse.down();
        await win.mouse.move(press.x+30,press.y+20,{steps:6});
        assert.equal(await win.locator('.score-editor__marquee').count(),0,id+': 범위 선택이 시작되지 않는다');
        await win.mouse.up();
        const moved=(await current()).items.find(item=>item.id===id);
        assert.ok(moved.x>150+5 && moved.y>y+3,id+': '+JSON.stringify(moved));
        await button('실행 취소').click();
        await click(300,780);
      }
    });

    await t.test('우클릭 메뉴는 객체를 골라 순서 명령을 보이고 실행하며, 빈 곳에서는 열리지 않는다',async()=>{
      const items=[initial.items[0],
        {id:'low',kind:'text',text:'아래',x:150,y:620,size:16,parentId:null},
        {id:'high',kind:'text',text:'위',x:300,y:620,size:16,parentId:null}];
      await show({id:'context-menu',form:'',key:'',items});
      const menu=win.getByRole('menu',{name:'순서',exact:true});
      const entry=name=>menu.getByRole('menuitem',{name,exact:true});
      const ids=async()=>(await current()).items.map(item=>item.id).join();
      const outlines=win.locator('.score-editor__overlay .score-editor__outline');
      await canvas.locator('[data-id="low"] text').click();
      await canvas.locator('[data-id="high"] text').click({button:'right'});
      await menu.waitFor();
      assert.equal(await outlines.count(),1,'우클릭한 객체만 선택한다');
      assert.equal(await win.evaluate(()=>document.activeElement.closest('[role=menu]')!==null),true,'메뉴로 초점이 간다');
      assert.deepEqual(await menu.getByRole('menuitem').allTextContents(),
        ['맨 앞으로 가져오기Ctrl+Shift+]','앞으로 가져오기Ctrl+]','뒤로 보내기Ctrl+[','맨 뒤로 보내기Ctrl+Shift+[']);
      assert.equal(await entry('맨 앞으로 가져오기').isDisabled(),true,'이미 맨 앞이면 비활성이다');
      assert.equal(await entry('앞으로 가져오기').isDisabled(),true);
      assert.equal(await entry('뒤로 보내기').isDisabled(),false);
      await entry('맨 뒤로 보내기').click();
      await menu.waitFor({state:'hidden'});
      assert.equal(await ids(),'high,sample,low','맨 뒤로 보내면 첫 항목이 된다');
      assert.equal(await win.evaluate(()=>document.activeElement.getAttribute('aria-label')),'악보 편집 캔버스','초점이 캔버스로 돌아온다');
      await win.keyboard.press('Control+z');
      assert.equal(await ids(),'sample,low,high');
      await canvas.locator('[data-id="low"] text').click({button:'right'});
      await menu.waitFor();
      await win.keyboard.press('Escape');
      await menu.waitFor({state:'hidden'});
      assert.equal(await outlines.count(),1,'Esc는 메뉴만 닫고 선택은 유지한다');
      await canvas.locator('[data-id="low"] text').click({button:'right'});
      await menu.waitFor();
      await win.mouse.click(5,5);
      await menu.waitFor({state:'hidden'});
      const blank=await at(500,100);
      await win.mouse.click(blank.x,blank.y,{button:'right'});
      assert.equal(await menu.isVisible(),false,'빈 곳은 메뉴를 열지 않는다');
    });

    await t.test('ContextMenu 키와 Shift+F10은 선택 윤곽 왼쪽 위에서 메뉴를 열고 화살표와 Enter로 실행한다',async()=>{
      const items=[initial.items[0],
        {id:'low',kind:'text',text:'아래',x:150,y:620,size:16,parentId:null},
        {id:'high',kind:'text',text:'위',x:300,y:620,size:16,parentId:null}];
      await show({id:'context-key',form:'',key:'',items});
      const menu=win.getByRole('menu',{name:'순서',exact:true});
      const ids=async()=>(await current()).items.map(item=>item.id).join();
      await canvas.locator('[data-id="high"] text').click();
      await win.keyboard.press('Shift+F10');
      await menu.waitFor();
      const [outline,box]=await Promise.all([win.locator('.score-editor__overlay .score-editor__outline').evaluate(node=>node.getBoundingClientRect().toJSON()),menu.boundingBox()]);
      assert.ok(Math.abs(box.x-outline.x)<2 && Math.abs(box.y-outline.y)<2,JSON.stringify({outline,box}));
      await win.keyboard.press('Escape');
      await menu.waitFor({state:'hidden'});
      await win.keyboard.press('ContextMenu');
      await menu.waitFor();
      assert.equal(await win.evaluate(()=>document.activeElement.textContent.includes('뒤로 보내기')),true,'첫 활성 항목에 초점이 있다');
      await win.keyboard.press('ArrowDown');
      await win.keyboard.press('Enter');
      await menu.waitFor({state:'hidden'});
      assert.equal(await ids(),'high,sample,low','ArrowDown으로 옮긴 맨 뒤로 보내기를 Enter로 실행한다');
      assert.equal(await win.evaluate(()=>document.activeElement.getAttribute('aria-label')),'악보 편집 캔버스');
    });

    await t.test('상자 텍스트의 틀은 선택 윤곽·상자 테두리와 일치하고 빈 곳을 눌러도 선택되며, 손잡이 8개로 너비·높이를 조절한다',async()=>{
      await show({id:'frame',form:'',key:'',items:[{id:'fr',kind:'text',x:150,y:620,size:20,width:200,text:'가나다',boxStroke:'#111111',parentId:null}]});
      const outline=win.locator('.score-editor__overlay .score-editor__outline');
      const handle=key=>win.locator('.score-editor__overlay [data-handle="'+key+'"]');
      const center=async key=>{
        const box=await handle(key).boundingBox(),area=await canvas.boundingBox();
        return {x:(box.x+box.width/2-area.x)*595.28/area.width,y:(box.y+box.height/2-area.y)*841.89/area.height};
      };
      const item=async()=>(await current()).items[0];
      const blank=await at(300,632);
      await win.mouse.click(blank.x,blank.y);
      assert.equal(await outline.count(),1,'글자가 없는 틀 안쪽을 눌러도 선택된다');
      const shape=await win.evaluate(()=>{
        const points=document.querySelector('.score-editor__overlay .score-editor__outline').getAttribute('points').split(' ').map(pair=>pair.split(',').map(Number));
        const rect=document.querySelector('[data-id="fr"] rect[stroke]');
        return {left:Math.min(...points.map(p=>p[0])),top:Math.min(...points.map(p=>p[1])),right:Math.max(...points.map(p=>p[0])),bottom:Math.max(...points.map(p=>p[1])),
          x:+rect.getAttribute('x'),y:+rect.getAttribute('y'),w:+rect.getAttribute('width'),h:+rect.getAttribute('height')};
      });
      assert.deepEqual([shape.left,shape.top,shape.right,shape.bottom],[shape.x,shape.y,shape.x+shape.w,shape.y+shape.h],'선택 윤곽은 상자 테두리 선과 같은 사각형이다');
      assert.equal(await win.locator('.score-editor__overlay [data-handle]').count(),8);

      // 속성 줄은 모양 줄과 배치 줄 두 줄이고, 상자 묶음은 모양 줄에서 세로 정렬 묶음 다음에 온다.
      assert.equal(await win.locator('.score-editor__bar--options .score-editor__line').count(),2);
      assert.deepEqual(await win.locator('.score-editor__bar--options [data-options=mark] > .score-editor__group:not([hidden])').evaluateAll(nodes=>nodes.map(node=>node.dataset.group)),['font','size','layout','box']);
      assert.equal(await win.locator('.score-editor__bar--options [data-group="layout"] [data-text-valign]').count(),3);
      assert.equal(await win.locator('.score-editor__bar--options [data-group="box"] .color-palette__box-button').count(),2);

      // 높이: 아래 손잡이는 위 변을 고정한 채 내용 높이를 정하고, 글자보다 작아지지 않는다.
      const south=await center('s');
      await drag(south.x,south.y,south.x,720);
      let box=await item();
      assert.ok(Math.abs(box.height-95)<1.5 && box.y===620,'s 손잡이를 끈 틀 아래 720 -> 내용 높이 95: '+JSON.stringify(box));
      assert.equal(box.width,200,'n·s는 너비를 건드리지 않는다');
      const lower=await center('s');
      await drag(lower.x,lower.y,lower.x,0);
      assert.ok(Math.abs((await item()).height-25)<1e-6,'최소 내용 높이는 한 줄 높이다');
      await button('실행 취소').click();
      const north=await center('n');
      await drag(north.x,north.y,north.x,north.y-40);
      const grown=await item();
      assert.ok(Math.abs(grown.y+grown.height-(box.y+box.height))<1e-6 && Math.abs(grown.y-(620-40))<1.5,'n 손잡이는 아래 변을 고정한다: '+JSON.stringify(grown));
      await button('실행 취소').click();
      assert.deepEqual(await item(),box,'한 번의 실행 취소는 한 번의 크기 변경만 되돌린다');
      const corner=await center('se');
      await drag(corner.x,corner.y,corner.x-40,corner.y+30);
      const both=await item();
      assert.ok(Math.abs(both.width-160)<1.5 && Math.abs(both.height-(box.height+30))<1.5,'모서리는 너비와 높이를 함께 바꾼다: '+JSON.stringify(both));
      await button('실행 취소').click();

      // 세로 정렬 아이콘이 글자를 상자 안에서 옮긴다. 새 글자는 값을 이어받지 않는다.
      const baseline=async()=>Number(await canvas.locator('[data-id="fr"] tspan').first().getAttribute('y'));
      assert.equal(await baseline(),640);
      await button('가운데 맞춤(세로)').click();
      assert.equal((await item()).valign,'middle');
      assert.ok(Math.abs(await baseline()-(640+(box.height-25)/2))<0.01);
      assert.equal(await button('가운데 맞춤(세로)').getAttribute('aria-pressed'),'true');
      await button('아래쪽 맞춤').click();
      assert.ok(Math.abs(await baseline()-(640+box.height-25))<0.01);
      await button('위쪽 맞춤').click();
      assert.equal(await baseline(),640);
      await button('실행 취소').click();
      assert.equal((await item()).valign,'bottom');
      await button('텍스트').click();
      await click(150,200,2);
      await field.waitFor();
      await field.pressSequentially('새');
      await field.press('Control+Enter');
      const created=(await current()).items.at(-1);
      assert.equal(Object.hasOwn(created,'valign'),false,'새 텍스트는 세로 정렬을 이어받지 않는다');
      assert.equal(Object.hasOwn(created,'boxFill'),false);
    });

    await t.test('빠른 속성 막대는 42px 한 줄이고 상자 색 버튼·세로 정렬이 패널과 같은 경로로 적용되며, 막대 높이는 선택에 따라 변하지 않는다',async()=>{
      await win.evaluate(sampleItems=>{
        editor.destroy();
        const optionsHost=document.createElement('aside');
        optionsHost.id='editor-options';
        optionsHost.style.cssText='position:absolute;right:0;top:48px;width:272px';
        document.body.append(optionsHost);
        window.editor=mountTestEditor({optionsHost});
        window.snapshot={id:'quick-box',form:'',key:'',items:[...sampleItems,
          {id:'b1',kind:'text',text:'상자',x:210,y:180,size:24,height:90,parentId:null},
          {id:'b2',kind:'text',text:'둘째',x:210,y:340,size:24,parentId:null,boxStroke:'#1d4ed8'}]};
        editor.show(snapshot);
      },initial.items);
      const quick=win.getByRole('group',{name:'빠른 속성',exact:true});
      const properties=win.locator('#editor-options');
      const item=async index=>(await current()).items[index+1];
      const oneRow=async()=>quick.evaluate(node=>{
        const tops=[...node.children].filter(child=>child.getBoundingClientRect().width>0).map(child=>Math.round(child.getBoundingClientRect().top));
        return {height:node.getBoundingClientRect().height,tops:[...new Set(tops)],count:tops.length};
      });
      const emptyBar=await oneRow();
      assert.equal(emptyBar.height,42,'선택이 없어도 42px 자리를 유지한다');
      await canvas.locator('[data-id="b1"] text').click();
      const textBar=await oneRow();
      assert.equal(textBar.height,42);
      assert.ok(textBar.count>=7 && textBar.tops.length===1,'모든 항목이 한 줄이다: '+JSON.stringify(textBar));
      const trigger=(host,target,name)=>host.getByRole('button',{name:target+' 색: '+name,exact:true});
      const dialog=target=>win.getByRole('dialog',{name:target+' 색 고르기',exact:true});
      const choose=async(target,current,name)=>{
        await trigger(quick,target,current).click();
        await dialog(target).getByRole('button',{name,exact:true}).click();
      };
      await choose('상자 테두리','없음','빨강');
      await choose('상자 채우기','없음','연분홍');
      assert.deepEqual([(await item(0)).boxStroke,(await item(0)).boxFill],['#d1222e','#ffe1ea']);
      for (const host of [quick,properties]) {
        assert.equal(await trigger(host,'상자 테두리','빨강').isVisible(),true);
        assert.equal(await trigger(host,'상자 채우기','연분홍').isVisible(),true);
      }
      await trigger(properties,'상자 채우기','연분홍').click();
      await dialog('상자 채우기').getByRole('button',{name:'없음',exact:true}).click();
      assert.equal(Object.hasOwn(await item(0),'boxFill'),false);
      await trigger(quick,'상자 채우기','없음').waitFor();
      assert.equal(await quick.getByRole('button',{name:'아래쪽 맞춤',exact:true}).isEnabled(),true,'상자 높이가 있으면 세로 정렬을 쓴다');
      await quick.getByRole('button',{name:'아래쪽 맞춤',exact:true}).click();
      assert.equal((await item(0)).valign,'bottom');
      assert.equal(await properties.getByRole('button',{name:'아래쪽 맞춤',exact:true}).getAttribute('aria-pressed'),'true');
      await canvas.locator('[data-id="b2"] text').click({modifiers:['Control']});
      await trigger(quick,'상자 테두리','여러 값').waitFor();
      const before=(await current()).items;
      await choose('상자 테두리','여러 값','없음');
      assert.deepEqual((await current()).items.slice(1).map(other=>Object.hasOwn(other,'boxStroke')),[false,false]);
      await button('실행 취소').click();
      assert.deepEqual((await current()).items,before,'여러 개의 상자 색 변경은 한 번에 되돌린다');
      await canvas.locator('[data-id="b2"] text').click();
      assert.equal(await oneRow().then(bar=>bar.height),42);
      await canvas.locator('[data-id="sample"]').click();
      const scoreBar=await oneRow();
      assert.equal(scoreBar.height,42,'텍스트가 아닌 선택에서도 막대 높이가 같다');
      assert.equal(scoreBar.count,0,'악보를 고르면 빈 막대다');
      await win.evaluate(()=>{editor.destroy();document.querySelector('#editor-options').remove();window.editor=mountTestEditor();});
    });

    await t.test('상자 색 팝오버는 방향키로 격자를 옮기고 Enter로 고르며 Esc로 닫으면 버튼으로 초점이 돌아오고, 고르기는 실행 취소 한 단계다',async()=>{
      await win.evaluate(sampleItems=>{
        editor.destroy();
        const optionsHost=document.createElement('aside');
        optionsHost.id='editor-options';
        optionsHost.style.cssText='position:absolute;right:0;top:48px;width:272px';
        document.body.append(optionsHost);
        window.editor=mountTestEditor({optionsHost});
        window.snapshot={id:'box-keys',form:'',key:'',items:[...sampleItems,
          {id:'k1',kind:'text',text:'가',x:210,y:180,size:24,parentId:null,boxStroke:'#1d4ed8'},
          {id:'k2',kind:'text',text:'나',x:210,y:340,size:24,parentId:null,boxStroke:'#1d4ed8'}]};
        editor.show(snapshot);
      },initial.items);
      const quick=win.getByRole('group',{name:'빠른 속성',exact:true});
      const stroke=quick.getByRole('button',{name:'상자 테두리 색: 파랑',exact:true});
      const dialog=win.getByRole('dialog',{name:'상자 테두리 색 고르기',exact:true});
      const focused=()=>win.evaluate(()=>document.activeElement.title || document.activeElement.textContent);
      await canvas.locator('[data-id="k1"] text').click();
      await canvas.locator('[data-id="k2"] text').click({modifiers:['Control']});
      await stroke.focus();
      await win.keyboard.press('Enter');
      await dialog.waitFor();
      assert.equal(await stroke.getAttribute('aria-expanded'),'true');
      assert.equal(await focused(),'파랑','현재 색 칸에 초점이 간다');
      await win.keyboard.press('ArrowRight');
      assert.equal(await focused(),'보라');
      await win.keyboard.press('ArrowDown');
      assert.equal(await focused(),'진한 보라','아래 줄은 8칸 뒤다');
      await win.keyboard.press('Escape');
      assert.equal(await dialog.isVisible(),false);
      assert.equal(await win.evaluate(()=>document.activeElement.getAttribute('aria-label')),'상자 테두리 색: 파랑','Esc로 닫으면 버튼으로 초점이 돌아온다');
      assert.equal((await current()).items.filter(other=>other.boxStroke==='#1d4ed8').length,2,'Esc는 색을 바꾸지 않는다');
      await win.keyboard.press('Space');
      await dialog.waitFor();
      await win.keyboard.press('ArrowRight');
      await win.keyboard.press('ArrowDown');
      await win.keyboard.press('Enter');
      assert.equal(await dialog.isVisible(),false,'고르면 닫힌다');
      assert.deepEqual((await current()).items.slice(1).map(other=>other.boxStroke),['#581c87','#581c87']);
      assert.equal(await win.evaluate(()=>document.activeElement.getAttribute('aria-label')),'상자 테두리 색: 진한 보라');
      await button('실행 취소').click();
      assert.deepEqual((await current()).items.slice(1).map(other=>other.boxStroke),['#1d4ed8','#1d4ed8'],'한 단계로 되돌린다');
      await win.evaluate(()=>{editor.destroy();document.querySelector('#editor-options').remove();window.editor=mountTestEditor();});
    });

    await t.test('세로 정렬 버튼은 고른 텍스트에 높이가 없으면 비활성이고 안내 툴팁을 보인다',async()=>{
      await win.evaluate(sampleItems=>{
        editor.destroy();
        const optionsHost=document.createElement('aside');
        optionsHost.id='editor-options';
        optionsHost.style.cssText='position:absolute;right:0;top:48px;width:272px';
        document.body.append(optionsHost);
        window.editor=mountTestEditor({optionsHost});
        window.snapshot={id:'valign-disabled',form:'',key:'',items:[...sampleItems,
          {id:'h0',kind:'text',text:'가',x:210,y:180,size:24,parentId:null},
          {id:'h1',kind:'text',text:'나',x:210,y:340,size:24,height:80,parentId:null}]};
        editor.show(snapshot);
      },initial.items);
      const quick=win.getByRole('group',{name:'빠른 속성',exact:true});
      const properties=win.locator('#editor-options');
      await canvas.locator('[data-id="h0"] text').click();
      for (const host of [quick,properties]) {
        const valign=host.getByRole('button',{name:'가운데 맞춤(세로)',exact:true});
        assert.equal(await valign.isDisabled(),true);
        await valign.hover();
        assert.equal(await tooltip(valign),'"상자 높이를 늘리면 적용됩니다"');
      }
      assert.equal(await quick.getByRole('button',{name:'가운데 맞춤',exact:true}).isEnabled(),true,'가로 정렬은 그대로 쓴다');
      await canvas.locator('[data-id="h1"] text').click({modifiers:['Control']});
      for (const host of [quick,properties]) assert.equal(await host.getByRole('button',{name:'가운데 맞춤(세로)',exact:true}).isEnabled(),true,'하나라도 높이가 있으면 쓴다');
      await win.evaluate(()=>{editor.destroy();document.querySelector('#editor-options').remove();window.editor=mountTestEditor();});
    });

    await t.test('속성 패널은 묶음이 두 줄로 쪼개지지 않고 라벨 열이 맞으며, 정렬·순서는 위쪽 선 하나로 나뉜다',async()=>{
      await win.evaluate(sampleItems=>{
        editor.destroy();
        document.querySelectorAll('#editor-options').forEach(node=>node.remove());
        const optionsHost=document.createElement('aside');
        optionsHost.id='editor-options';
        optionsHost.style.cssText='position:absolute;right:0;top:48px;width:272px;padding:0 14px;box-sizing:border-box';
        document.body.append(optionsHost);
        window.editor=mountTestEditor({optionsHost});
        window.snapshot={id:'panel-groups',form:'',key:'',items:[...sampleItems,
          {id:'g1',kind:'text',text:'상자',x:210,y:180,size:24,height:90,boxStroke:'#d1222e',parentId:null}]};
        editor.show(snapshot);
      },initial.items);
      const panel=win.locator('#editor-options');
      const measure=()=>panel.evaluate(node=>{
        const mid=rect=>Math.round(rect.top+rect.height/2);
        const groups=[...node.querySelectorAll('.score-editor__group')].filter(group=>group.getBoundingClientRect().height>0).map(group=>{
          const rows=[...group.children].filter(child=>child.getBoundingClientRect().height>0).map(child=>mid(child.getBoundingClientRect()));
          const box=group.getBoundingClientRect();
          return {name:group.dataset.group || group.dataset.options || group.getAttribute('aria-label') || group.textContent.trim().slice(0,12),split:Math.max(...rows)-Math.min(...rows),top:box.top,bottom:box.bottom,right:box.right};
        });
        const labels=[...node.querySelectorAll('.score-editor__field-label')].filter(label=>label.getBoundingClientRect().width>0).map(label=>Math.round(label.getBoundingClientRect().left));
        const buttons=[...node.querySelectorAll('.score-editor__align-buttons > button')].filter(child=>child.getBoundingClientRect().height>0).map(child=>mid(child.getBoundingClientRect()));
        return {groups,labels,alignRows:buttons.length?Math.max(...buttons)-Math.min(...buttons):0,right:node.getBoundingClientRect().right};
      });
      await canvas.locator('[data-id="g1"] text').click();
      let measured=await measure();
      for (const group of measured.groups.filter(other=>other.name!=='align')) assert.ok(group.split<=3,'묶음이 한 줄이다: '+JSON.stringify(group));
      assert.ok(measured.alignRows<=3,'정렬 버튼 6개는 한 줄이다: '+measured.alignRows);
      for (const group of measured.groups) assert.ok(group.right<=measured.right+1,'패널 폭 안이다: '+JSON.stringify(group));
      const order=measured.groups.map(group=>group.name);
      for (const [first,second] of [['font','size'],['size','layout'],['layout','box']]) assert.ok(order.indexOf(first)<order.indexOf(second),first+' 다음 '+second+': '+order);
      for (let i=1;i<measured.groups.length;i++) assert.ok(measured.groups[i].top>=measured.groups[i-1].bottom-1,'묶음이 세로로 쌓인다: '+JSON.stringify(measured.groups.slice(i-1,i+1)));
      assert.ok(measured.labels.length>=2 && new Set(measured.labels).size===1,'라벨 열이 같은 x에서 시작한다: '+measured.labels);
      const borders=await panel.evaluate(node=>[...node.querySelectorAll('.score-editor__group')].filter(group=>group.getBoundingClientRect().height>0)
        .map(group=>[group.dataset.options || group.dataset.group,getComputedStyle(group).borderLeftWidth,getComputedStyle(group).borderTopWidth,getComputedStyle(group).paddingLeft]));
      assert.deepEqual(borders.filter(([,left,,pad])=>left!=='0px' || pad!=='0px'),[],'왼쪽 선과 들여쓰기가 없다');
      assert.deepEqual(borders.filter(([,,top])=>top!=='0px').map(([name])=>name),['align'],'위쪽 구분선은 정렬 묶음 하나다');
      await canvas.locator('[data-id="sample"]').click();
      measured=await measure();
      for (const group of measured.groups.filter(other=>other.name!=='align')) assert.ok(group.split<=3,'악보 묶음도 한 줄이다: '+JSON.stringify(group));
      assert.ok(measured.groups.length>=5,'자르기, 회전, 복원, 정렬, 순서 묶음이다: '+JSON.stringify(measured.groups));
      await win.evaluate(()=>{editor.destroy();document.querySelector('#editor-options').remove();window.editor=mountTestEditor();});
    });

    await t.test('고정 높이 텍스트의 입력 상자는 같은 높이와 세로 정렬로 보이고, 글이 넘치면 자란다',async()=>{
      await show({id:'typing-height',form:'',key:'',items:[{id:'ed',kind:'text',x:150,y:620,size:20,width:200,height:100,valign:'bottom',text:'가',parentId:null}]});
      await canvas.locator('[data-id="ed"] text').dblclick();
      await field.waitFor();
      const measure=async()=>{
        const area=await canvas.boundingBox();
        return field.evaluate((node,scale)=>({height:node.getBoundingClientRect().height/scale,pad:parseFloat(node.style.paddingTop)||0}),area.height/841.89);
      };
      let size=await measure();
      assert.ok(Math.abs(size.height-100)<1.5 && Math.abs(size.pad-75)<1.5,'높이 100, 아래 맞춤이라 위 여백 75: '+JSON.stringify(size));
      for (let i=0;i<5;i++) await field.press('Enter');
      size=await measure();
      assert.ok(size.height>100 && size.pad<1.5,'글이 넘치면 입력 상자가 자라고 여백은 없다: '+JSON.stringify(size));
      await field.press('Escape');
    });

    await t.test('편집기를 닫으면 우클릭 메뉴의 문서·창 리스너도 사라진다',async()=>{
      const items=[initial.items[0],{id:'low',kind:'text',text:'아래',x:150,y:620,size:16,parentId:null}];
      await show({id:'listener-leak',form:'',key:'',items});
      await canvas.locator('[data-id="low"] text').click({button:'right'});
      await win.getByRole('menu',{name:'순서',exact:true}).waitFor();
      const leaked=await win.evaluate(()=>{
        const menu=document.querySelector('.score-editor__context-menu');
        editor.destroy();
        document.body.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true}));
        window.dispatchEvent(new Event('blur'));
        const closed=menu.hidden;
        window.editor=mountTestEditor();
        return closed;
      });
      assert.equal(leaked,false,'닫힌 편집기의 메뉴를 포인터·창 이벤트가 건드리지 않는다');
    });

    await t.test('창 초점 이탈로 우클릭 메뉴가 닫히면 초점이 캔버스로 돌아온다',async()=>{
      const items=[initial.items[0],{id:'low',kind:'text',text:'아래',x:150,y:620,size:16,parentId:null}];
      await show({id:'menu-blur',form:'',key:'',items});
      const menu=win.getByRole('menu',{name:'순서',exact:true});
      await canvas.locator('[data-id="low"] text').click({button:'right'});
      await menu.waitFor();
      await win.evaluate(()=>window.dispatchEvent(new Event('blur')));
      assert.equal(await menu.isVisible(),false);
      assert.equal(await win.evaluate(()=>document.activeElement.getAttribute('aria-label')),'악보 편집 캔버스');
    });

    await t.test('선택한 마킹의 윤곽 안을 끌지 않고 누르면 아래 악보를 고르거나, 아무것도 없으면 선택을 푼다',async()=>{
      const pen={id:'wide',kind:'pen',parentId:null,size:40,points:[[150,400],[420,620]]};
      await show({id:'inside-click',form:'',key:'',items:[initial.items[0],pen]});
      const outline=win.locator('.score-editor__overlay .score-editor__outline');
      await click(285,510);
      assert.equal(await outline.count(),1,'펜 획을 눌러 선택한다');
      assert.ok((await outline.boundingBox()).width<300,'펜 윤곽이다');
      await click(200,600);
      assert.equal(await outline.count(),0,'윤곽 안이지만 아무것도 없는 곳을 눌러 떼면 선택이 풀린다');
      await click(285,510);
      await click(400,430);
      const [mark,sheet]=await Promise.all([outline.boundingBox(),canvas.locator('[data-id="sample"]').boundingBox()]);
      assert.equal(await outline.count(),1);
      assert.ok(Math.abs(mark.width-sheet.width)<10 && Math.abs(mark.height-sheet.height)<10,'윤곽 안에서 눌러 아래 악보를 선택한다: '+JSON.stringify({mark,sheet}));
      await click(285,510);
      await drag(400,430,420,470);
      const moved=(await current()).items.find(item=>item.id==='wide');
      assert.ok(moved.points[0][1]>400+10,'끌면 선택한 펜이 움직인다: '+JSON.stringify(moved));
    });

    await t.test('악보 위 상자 텍스트의 빈 곳을 누르면 아래 악보가 아니라 텍스트를 고른다',async()=>{
      const items=[initial.items[0],{id:'lyric',kind:'text',text:'가',x:300,y:400,size:20,width:150,height:80,parentId:null}];
      await show({id:'box-over-score',form:'',key:'',items});
      await click(420,450);
      await win.keyboard.press('Delete');
      assert.equal((await current()).items.map(item=>item.id).join(),'sample','악보는 배경이라 상자 빈 곳 판정을 가져가지 않는다');
    });

    await t.test('상자 텍스트의 투명 판정 영역은 아래 마킹을 가리지 않고 지우개에는 걸리지 않는다',async()=>{
      const items=[initial.items[0],
        {id:'hl',kind:'highlight',parentId:null,size:20,points:[[160,670],[330,670]]},
        {id:'tb',kind:'text',text:'가',x:150,y:620,size:20,width:200,height:100,parentId:null}];
      await show({id:'hit-priority',form:'',key:'',items});
      const ids=async()=>(await current()).items.map(item=>item.id).join();
      await click(250,670);
      await win.keyboard.press('Delete');
      assert.equal(await ids(),'sample,tb','틀 안에서 보이는 형광펜을 누르면 형광펜이 선택된다');
      await win.keyboard.press('Control+z');
      await click(300,710);
      await win.keyboard.press('Delete');
      assert.equal(await ids(),'sample,hl','아래에 아무것도 없는 틀 안 빈 곳은 텍스트를 선택한다');
      await win.keyboard.press('Control+z');
      await button('지우개').click();
      await click(250,670);
      assert.equal(await ids(),'sample,tb','지우개는 형광펜만 지운다');
      await click(300,710);
      assert.equal(await ids(),'sample,tb','지우개는 투명 틀 안 빈 곳의 텍스트를 지우지 않는다');
      await win.keyboard.press('Control+z');
      await button('선택').click();
    });

    await t.test('내장 속성 막대는 창 높이와 무관하게 두 줄 높이로 고정되고, 1280 폭에서 텍스트를 골라도 스크롤이 없으며 묶음이 쪼개지지 않는다',async()=>{
      await show({id:'bar-fit',form:'',key:'',items:[initial.items[0],{id:'tx',kind:'text',text:'가',x:150,y:620,size:20,width:200,height:60,parentId:null}]});
      const fit=()=>win.evaluate(()=>{
        const bar=document.querySelector('.score-editor__bar--options');
        const lines=[...bar.querySelectorAll('.score-editor__line')].map(line=>[...line.querySelectorAll('.score-editor__group')]
          .filter(group=>group.getBoundingClientRect().height>0).map(group=>Math.round(group.getBoundingClientRect().top+group.getBoundingClientRect().height/2)));
        const split=[...bar.querySelectorAll('.score-editor__group')].filter(group=>group.getBoundingClientRect().height>0).map(group=>{
          const mids=[...group.children].filter(child=>child.getBoundingClientRect().height>0).map(child=>child.getBoundingClientRect().top+child.getBoundingClientRect().height/2);
          return Math.max(...mids)-Math.min(...mids);
        });
        return {scrollY:bar.scrollHeight-bar.clientHeight,scrollX:bar.scrollWidth-bar.clientWidth,height:bar.offsetHeight,lines,split:Math.max(...split)};
      });
      await canvas.locator('[data-id="tx"] text').click();
      try {
        await setWindow(1280,800);
        let size=await fit();
        assert.ok(size.scrollY<=0 && size.scrollX<=0,'1280x800 스크롤이 없다: '+JSON.stringify(size));
        assert.equal(size.height,84,'두 줄 높이다');
        assert.equal(size.lines.length,2);
        assert.equal(new Set(size.lines[0]).size,1,'첫째 줄 묶음은 같은 줄이다: '+JSON.stringify(size));
        assert.ok(new Set(size.lines[1]).size<=1 && Math.min(...size.lines[1])>Math.max(...size.lines[0]),'둘째 줄은 첫째 줄 아래다: '+JSON.stringify(size));
        assert.ok(size.split<=3,'묶음이 쪼개지지 않는다: '+JSON.stringify(size));
        await setWindow(1024,690);
        size=await fit();
        assert.equal(size.height,84,'낮은 창에서도 높이가 같다');
        assert.ok(size.split<=3,'좁은 창에서도 묶음은 쪼개지지 않는다: '+JSON.stringify(size));
      } finally { await setWindow(1000,940); }
    });

    assert.deepEqual(errors,[]);
  } finally {
    await app?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
});
