import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {_electron as electron} from 'playwright-core';

test('PDF 배치 설정은 잘못된 값과 저장소 오류에서 한 쪽씩이고 선택 즉시 저장된다',{timeout:45000},async()=>{
  const dir=await mkdtemp(join(tmpdir(),'scorefolio-pdf-layout-'));
  let app;
  try {
    await writeFile(join(dir,'app.cjs'),`
      const {app,BrowserWindow}=require('electron');
      app.setPath('userData',${JSON.stringify(join(dir,'profile'))});
      app.whenReady().then(()=>new BrowserWindow({width:920,height:640}).loadFile(${JSON.stringify(join(dir,'page.html'))}));
    `);
    await writeFile(join(dir,'page.html'),`<!doctype html><html lang="ko"><meta charset="utf-8">
      <div id="status"></div><dialog id="modal"><div id="modal-body"></div></dialog></html>`);
    const env={...process.env};
    delete env.ELECTRON_RUN_AS_NODE;
    app=await electron.launch({args:[join(dir,'app.cjs')],env});
    const win=await app.firstWindow();
    const moduleUrl=new URL('../ui/pdf-layout.mjs',import.meta.url).href;
    const reads=await win.evaluate(async url=>{
      const {readPdfLayout}=await import(url);
      const result=[];
      localStorage.clear();result.push(readPdfLayout());
      localStorage.setItem('scorefolio.pdfLayout','x');result.push(readPdfLayout());
      localStorage.setItem('scorefolio.pdfLayout','spread');result.push(readPdfLayout());
      const original=Storage.prototype.getItem;
      Storage.prototype.getItem=()=>{throw new Error('blocked');};
      result.push(readPdfLayout());
      Storage.prototype.getItem=original;
      localStorage.clear();
      return result;
    },moduleUrl);
    assert.deepEqual(reads,['single','single','spread','single']);

    await win.evaluate(async url=>(await import(url)).openPdfLayoutSettings(),moduleUrl);
    const dialog=win.getByRole('dialog',{name:'PDF 내보내기 설정'});
    assert.equal(await dialog.getByRole('radio',{name:'한 쪽씩 (A4 세로)'}).isChecked(),true);
    await dialog.getByRole('radio',{name:'두 쪽씩 (A4 가로)'}).check();
    assert.equal(await win.evaluate(()=>localStorage.getItem('scorefolio.pdfLayout')),'spread');
    await dialog.getByRole('button',{name:'닫기'}).click();
    await win.evaluate(async url=>(await import(url)).openPdfLayoutSettings(),moduleUrl);
    assert.equal(await dialog.getByRole('radio',{name:'두 쪽씩 (A4 가로)'}).isChecked(),true);
  } finally {
    await app?.close();
    await rm(dir,{recursive:true,force:true,maxRetries:4,retryDelay:100});
  }
});
