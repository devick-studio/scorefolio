const button=(win,name)=>win.getByRole('button',{name,exact:true});
export async function confirmSongSave(win){
  const save=win.locator('.save-choices button[type=submit]');
  await save.or(win.locator('#status').filter({hasText:'악보집 저장됨'})).first().waitFor();
  if(await save.isVisible())await save.click();
}
export async function command(win,menu,name){
  const launcher=win.locator('#app-menu').getByRole('button',{name:menu,exact:true});
  if(await launcher.getAttribute('aria-expanded')!=='true')await launcher.click();
  await win.getByRole('menuitem',{name,exact:typeof name==='string'}).click();
}
export async function outline(win,tab){
  const wanted=win.getByRole('tab',{name:tab,exact:true});
  if(!await wanted.isVisible())await button(win,'곡·페이지').click();
  await wanted.click();
}
export async function inspector(win){
  if(!await win.locator('#workspace-inspector').isVisible())await button(win,'속성').click();
}
export async function importSong(win){
  if(!await button(win,'곡 추가').isVisible())await outline(win,'곡 순서');
  await button(win,'곡 추가').click();
  await win.getByRole('dialog',{name:'곡 추가',exact:true}).getByRole('button',{name:'파일 가져오기',exact:true}).click();
}
