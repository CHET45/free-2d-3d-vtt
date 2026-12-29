import { html, nothing, render } from 'lit-html';
import { type AppContext } from '../app.ts';
import { attachAbilities } from '../table/abilities.ts';
import { mountLookEditor } from '../table/look-editor.ts';
import { stage3d } from '../table/stage3d.ts';
import { createTable, type LookEditorHandle, type UploadResult } from '../table/table.ts';
import { infoTip, moreHelp } from '../table/ui/info-tip.ts';
import { attachTokens } from '../table/tokens/attach.ts';
import { heard, lang, LANGS, setLang, t } from '../../shared/i18n.ts';
import { PORTABLE_LIMITS, portableAssetIds, readPortableFile, type PortableCharacter } from '../../shared/portable.ts';
import { LIMITS } from '../../shared/limits.ts';
import { characterArchiveName } from '../../shared/file-name.ts';
import { blankCharacter, checked, exportDocument, localOwner, openFile, openFolder, openNotices } from './document.ts';
import { mountAbilityEditor } from './ability-editor.ts';
import { thingPreview } from './thing-preview.ts';
import { mountThingsEditor } from './things-editor.ts';
import { attachObjects } from '../table/objects/attach.ts';
import { attachDice } from '../dice/attach.ts';
import { attachTurns } from '../table/turns.ts';
import { decodeMedia, uploadMedia } from './media.ts';
import { mountSandboxGm } from './gm-mount.ts';
import { atTable } from './at-table.ts';
import type { SandboxState } from './sandbox-world.ts';
import { CASTER, workshopSession, type View } from './session.ts';
import { draftStorage, draftTabs, sandboxStorage, type Draft } from './storage.ts';
import { ownRigs } from './look-rigs.ts';

// the «i» marks of this page in English, a piece of the bundle of its own
if (lang() === 'en') void import('./lang/help-en.ts').then((m) => moreHelp(m.HELP_WORKSHOP_EN), () => {});

/** Served by a table to its GM (tools/build-workshop.mjs --table), not the page anyone opens on the web. */
declare const __AT_TABLE__: boolean;

/** How the sandbox is looked at, kept in the browser: as the GM (default) or as the player. */
const VIEW_KEY = 'wk-view';
/** The players' guide with pictures: a file a site may keep beside the page, not of the build; no link without it. */
const GUIDE_URL = './guide.html';
function loadView(): View {
  try { return localStorage.getItem(VIEW_KEY) === 'player' ? 'player' : 'gm'; } catch { return 'gm'; }
}

/** How a toast of the table about a refused edit starts: every one is t`Не сохранено: ${reason}`. */
const NOT_SAVED = t`Не сохранено: ${''}`.trimEnd();

const message = (error: unknown) => heard(error instanceof Error ? error.message : String(error));

export function mountWorkshop(ctx: AppContext) {
  const storage = draftStorage();
  const sandboxes = sandboxStorage();
  const view = loadView();
  let sandboxFlight: Promise<void> = Promise.resolve();
  let sandboxVersion = 0;
  const panel = document.createElement('section');
  panel.className = 'wk-toolbar';
  ctx.ui.shell.notices.appendChild(panel);
  const welcome = document.createElement('div');
  welcome.className = 'wk-welcome';
  document.body.append(welcome);
  let filename = '';
  /** The character differs from what was opened, downloaded or sent last. */
  let changed = false;
  let notices: string[] = [];
  let state = '';
  let failure = '';
  let hasGuide = false;
  let savingError = '';
  let refusedEdits = 0;
  let busy = true;
  let storageFlight: Promise<void> = Promise.resolve();
  let saveVersion = 0;
  /** Another tab has put its character in the place of this one. */
  let overwritten = false;
  const tabs = draftTabs(() => { if (session.document()) { overwritten = true; paint(); } });
  let look: LookEditorHandle | undefined;
  let urls = new Map<string,string>();
  const inflight = new Set<Promise<UploadResult>>();
  const picker = document.createElement('input');
  picker.type = 'file';
  picker.accept = '.zip,.json,application/zip,application/json';
  picker.setAttribute('aria-label',t('Открыть файл персонажа'));
  picker.hidden = true;
  document.body.append(picker);
  // Safari on a Mac unpacks a downloaded .character.zip into a folder: that folder opens whole
  const folderPicker = document.createElement('input');
  folderPicker.type = 'file';
  folderPicker.webkitdirectory = true;
  folderPicker.setAttribute('aria-label',t('Открыть папку персонажа'));
  folderPicker.hidden = true;
  document.body.append(folderPicker);
  const session = workshopSession(() => { changed = true; campaign?.edited(); save(); paint(); }, { view });
  const campaign = __AT_TABLE__ ? atTable({ refresh: () => paint(), sent: () => { changed = false; save(); } }) : null;
  session.onSandbox(keepSandbox);
  /** The newest state of the sandbox goes to the browser; older ones still waiting are skipped. */
  function keepSandbox(sandbox: SandboxState) {
    const id = session.document()?.character.id;
    if (!id) return;
    const version = ++sandboxVersion;
    sandboxFlight = sandboxFlight.then(async () => {
      if (version !== sandboxVersion) return;
      try { await sandboxes.save(id, sandbox); }
      catch (e) { savingError = t`Песочница не сохранена в браузере. ${message(e)}`; paint(); }
    });
  }

  function save() {
    const bundle=session.document();
    if (!bundle) return;
    const draft: Draft = { bundle, filename, notices: [...notices], changed };
    const version=++saveVersion;
    state=t('Сохраняется…');
    storageFlight=storageFlight.then(async () => {
      if (version!==saveVersion) return;
      try {
        await storage.save(draft);
        overwritten=false;
        tabs.wrote();
        if (version===saveVersion) { state=t('Сохранено в браузере'); savingError=''; }
      } catch (e) {
        savingError=t`Черновик не сохранён. Скачайте файл персонажа. ${message(e)}`;
        state='';
      }
      paint();
    });
  }

  // a dead link is worse than none: a copy of the workshop with no guide beside it does not name one
  if (!__AT_TABLE__) void fetch(GUIDE_URL,{method:'HEAD'}).then(r=>{ hasGuide=r.ok; if(hasGuide) paint(); },()=>{});

  function alertUser(text: string) { failure=text; paint(); ctx.ui.flashHint(text.split('\n')[0]); }
  const clock={now:Date.now,synced:true,whenSynced:async()=>{},measure:async()=>{},dispose(){}};
  const table=createTable(ctx,session.wire,{role:view,clock,lobby:false,phoneCasts:true,stage:stage3d(ctx),
    assetUrl:id=>urls.get(id) ?? 'data:,',upload,toast:text=>{ ctx.ui.flashHint(text); if(text.startsWith(NOT_SAVED)) { refusedEdits++; alertUser(text); } }});
  const tokens=attachTokens(table);
  const layer=attachAbilities(table);
  // the things on the arena and the catalog of «Созидание» (attachMade inside) in both views
  const objects=attachObjects(table,{pattern:name=>layer.fx.prims.pattern(name),sound:name=>layer.fx.audio.play(name)});
  if (view==='gm') mountSandboxGm(ctx,table,layer,objects);
  else { attachTurns(table,{sound:()=>layer.fx.audio.play('chime')}); attachDice(table); }
  const dock=ctx.ui.shell.dock;
  const appearance=dock.addTab({id:'appearance',label:t('Внешность'),order:2,width:390});
  const skills=dock.addTab({id:'skills',label:t('Способности'),order:3,width:420});
  const constructTab=dock.addTab({id:'construct',label:t('Созидание'),order:4,width:390});
  const preview=thingPreview(ctx,tokens.env);
  const things=mountThingsEditor(constructTab.body,session,{upload:(file,kind)=>upload(file,kind),preview,look:()=>dock.hide()});
  const editor=mountAbilityEditor(skills.body,session,id=>{
    dock.hide();
    table.store.select(CASTER);
    table.slots.aim?.start(CASTER,id);
  });
  const appearanceForm=document.createElement('div');
  appearanceForm.className='wk-editor';
  const lookHost=document.createElement('div');
  appearance.body.append(appearanceForm,lookHost);
  function showLook() {
    if (!appearance.visible()) return;
    const doc=session.document();
    if (!doc) return;
    const c=table.store.char(doc.character.id);
    if (!c) return;
    const options={look:c.look,portrait:c.portrait,name:c.name,disabled:false,models:true};
    if (look) look.update(options);
    // the look goes as its owner's edit (session.ts): the owner's range of height, which the table also holds a player to
    else look=mountLookEditor(lookHost,{...options,env:tokens.env,scaleRange:LIMITS.scalePlayer,
      rigs:ownRigs(c.look,ctx.def.rigs?.rigs ?? {}),
      upload,onChange:look=>table.store.patchChar(c.id,{look})});
    const pick = async (e:Event,kind:'image'|'model') => {
      const field=e.target as HTMLInputElement;
      const file=field.files?.[0]; field.value='';
      if (!file) return;
      look?.flush?.();
      const res=await upload(file,kind);
      if (!res.ok) return;
      const actor=table.store.char(c.id);
      if (!actor) return;
      table.store.patchChar(c.id,kind==='image' ? {portrait:res.id} : {look:{...actor.look,kind:'model',model:res.id}});
    };
    render(html`<h2>${t('Внешность')}${infoTip('wk.look')}</h2><label><span>${t('Портрет')}${infoTip('wk.portrait')}</span><input type="file" accept="image/*" aria-label=${t('Загрузить портрет')} @change=${(e:Event)=>void pick(e,'image')}></label>
      ${c.portrait ? html`<button @click=${()=>table.store.patchChar(c.id,{portrait:null})}>${t('Убрать портрет')}</button>`:nothing}
      <label><span>${t('Модель GLB')}${infoTip('wk.model')}</span><input type="file" accept=".glb,model/gltf-binary" aria-label=${t('Загрузить модель GLB')} @change=${(e:Event)=>void pick(e,'model')}></label>
      ${c.look.model ? html`<button @click=${()=>{look?.flush?.();const current=table.store.char(c.id)!.look;table.store.patchChar(c.id,{look:{...current,model:null,kind:current.kind==='model'?'standee':current.kind}});}}>${t('Убрать модель')}</button>`:nothing}`,appearanceForm);
  }
  appearance.onShow(showLook);
  appearance.onHide(()=>{look?.dispose();look=undefined;});
  table.store.on('chars',showLook);

  function upload(file:Blob,kind:'image'|'model',maxSide?:number):Promise<UploadResult> {
    async function run():Promise<UploadResult> {
      try {
        const asset=await uploadMedia(file,kind,maxSide);
        if (!urls.has(asset.id)) {
          const url = await decodeMedia(asset, tokens.env);
          const previous = urls.get(asset.id);
          if (previous) URL.revokeObjectURL(url);
          else urls.set(asset.id, url);
        }
        session.stageMedia(asset);
        return {ok:true,id:asset.id};
      } catch(e) { const error=t`Ошибка загрузки. ${message(e)}`;alertUser(error);return {ok:false,error}; }
    }
    const job=run(); inflight.add(job);
    void job.finally(()=>inflight.delete(job));
    return job;
  }

  function warnings(doc:PortableCharacter) {
    const missing=doc.character.abilities.filter(id=>!doc.abilities.some(a=>a.id===id)).concat(
      portableAssetIds(doc.character).filter(id=>!doc.assets.some(a=>a.id===id)));
    const rig=doc.character.look.rig;
    return [...notices,...(overwritten ? [t('Мастерская открыта в двух вкладках, а черновик в браузере один: теперь в нём то, что в другой вкладке. Здесь ничего не пропало, но скачайте персонажа, прежде чем закрыть или обновить эту вкладку.')] : []),...(missing.length ? [t`В листе отсутствуют определения или медиа: ${missing.join(', ')}. Откройте полный экспорт ведущего либо замените недостающие данные.`] : []),
      ...(doc.character.look.kind==='rig' && rig && !Object.hasOwn(ctx.def.rigs?.rigs ?? {},rig) ? [t`Риг «${rig}» недоступен на полигоне. Его идентификатор сохранён.`] : [])];
  }
  function sheet() { const c=session.document()?.character; if(c) table.openSheet({char:c.id,token:CASTER}); }
  function paint() {
    const doc=session.document();
    const errors=[failure,savingError].filter(Boolean);
    const feedback=errors.length ? html`<div role="alert" class="wk-error">${errors.map(e=>html`<p>${e}</p>`)}<button @click=${()=>{failure='';paint();}}>${t('Закрыть сообщение')}</button></div>`:nothing;
    welcome.hidden=Boolean(doc);
    // before a character is open the table has nothing to load: the loading screen waits under the start card
    ctx.loading?.waitForPlayer(!doc && !busy);
    if(!doc) render(html`<main class="wk-start"><h1>${t('Мастерская персонажа')}</h1><p>${t('Откройте файл персонажа, чтобы изменить лист и испытать его способности на полигоне.')}</p>
      <div class="wk-actions"><button class="wk-primary" ?disabled=${busy} @click=${()=>picker.click()}>${t('Открыть файл')}</button>
      <button ?disabled=${busy} @click=${()=>folderPicker.click()}>${t('Открыть папку')}</button>
      <button ?disabled=${busy} @click=${()=>void action(()=>replace({bundle:blankCharacter(),filename:t('Новый персонаж'),notices:[],changed:false},true))}>${t('Создать персонажа')}</button></div>
      ${campaign ? html`<p>${t('Персонажа кампании откройте в консоли ведущего: «Фигурки» → «⋯» у его имени → «Править в мастерской».')}</p>` : nothing}
      <p class="wk-guide-link" ?hidden=${!hasGuide}><a href=${GUIDE_URL} target="_blank" rel="noopener">${t('Гайд с картинками: что и где менять')}</a></p>
      <p class="wk-lang" role="group" aria-label=${t('Язык страницы')}>${LANGS.map(([id,name])=>html`<button type="button" lang=${id} aria-pressed=${String(id===lang())} @click=${()=>id!==lang()&&setLang(id)}>${name}</button>`)}</p>
      <small role="status">${state}</small>${feedback}</main>`,welcome);
    if(!doc) { render(nothing,panel);return; }
    render(html`<div class="wk-file"><strong>${doc.character.name}</strong><small>${filename}${infoTip('wk.file')}</small><small role="status">${busy?t('Подождите…'):state}</small></div>
      <nav aria-label=${t('Мастерская')}><button @click=${sheet}>${t('Лист')}</button><button @click=${()=>dock.show('appearance')}>${t('Внешность')}</button>
      <button @click=${()=>dock.show('skills')}>${t('Способности')}</button><button @click=${()=>dock.show('construct')}>${t('Созидание')}</button><button @click=${()=>dock.hide()}>${t('Полигон')}</button></nav>
      <div class="wk-actions wk-sandbox"><button ?disabled=${busy} @click=${()=>void action(()=>switchView(view==='gm'?'player':'gm'))}>${view==='gm'?t('Глазами игрока'):t('Глазами мастера')}</button>
      <button ?disabled=${busy} @click=${clearSandbox}>${t('Очистить песочницу')}</button>${infoTip('wk.sandbox')}</div>
      <div class="wk-actions"><button ?disabled=${busy} @click=${()=>picker.click()}>${t('Открыть файл')}</button>
      <button ?disabled=${busy} @click=${()=>folderPicker.click()}>${t('Открыть папку')}</button>
      <button class=${campaign ? '' : 'wk-primary'} ?disabled=${busy} @click=${()=>void action(download)}>${t('Скачать персонажа')}</button>
      ${campaign ? html`<button class="wk-primary" ?disabled=${busy || campaign.busy()} @click=${()=>void action(send)}>${t('Отправить в кампанию')}</button>` : nothing}</div>
      ${campaign?.panel() ?? nothing}
      <div class="wk-actions wk-guide"><a class="wk-link" ?hidden=${!hasGuide} href=${GUIDE_URL} target="_blank" rel="noopener">${t('Гайд')}</a><button @click=${()=>void copyGuide()}>${t('Инструкция для ИИ')}</button>
      <button @click=${()=>void saveGuide()}>${t('Скачать её файлом')}</button>${infoTip('wk.aiGuide')}</div>
      ${warnings(doc).map(w=>html`<p class="wk-warning" role="status">${w}</p>`)}${feedback}`,panel);
  }

  async function drain() {
    const before = refusedEdits;
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    await Promise.all([...inflight]);
    await Promise.resolve();
    look?.flush?.();
    const id=session.document()?.character.id;
    while(id && table.store.pending('char',id)) await new Promise(resolve=>setTimeout(resolve,16));
    await storageFlight;
    await sandboxFlight;
    if (refusedEdits !== before) throw new Error(failure);
    if (!editor.valid()) throw new Error(t('В редакторе способности остались несохранённые поля. Исправьте или отмените правки.'));
  }
  async function replace(draft:Draft, persist:boolean) {
    const next=new Map<string,string>();
    try {
      for (const asset of draft.bundle.assets) next.set(asset.id,await decodeMedia(asset,tokens.env));
      await drain();
    } catch(e) { next.forEach(url=>URL.revokeObjectURL(url));throw e; }
    table.slots.aim?.cancel(); dock.hide();look?.dispose();look=undefined;
    const previous=urls; urls=next;
    filename=draft.filename;
    changed=draft.changed !== false;
    notices=[...draft.notices];
    if(draft.bundle.character.owner===null) notices.push(t`В исходном листе нет владельца. Личные записи мастерской сохраняются за владельцем «${localOwner}».`);
    preview.clear();
    let kept: SandboxState | null = null;
    try { kept = await sandboxes.read(draft.bundle.character.id); }
    catch (e) { notices.push(t`Песочница из браузера не открылась, полигон начат заново. ${message(e)}`); }
    session.open(draft.bundle, kept);
    table.store.setMainChar(draft.bundle.character.id);table.store.select(CASTER);editor.reset();things.reset();
    previous.forEach(url=>URL.revokeObjectURL(url));
    if(persist) save();else state=t('Черновик восстановлен');
    paint();
  }
  /** The table is made for one role: the page opens again in the other one, the draft and the sandbox kept. */
  async function switchView(next: View) {
    await drain();
    try { localStorage.setItem(VIEW_KEY,next); } catch { throw new Error(t('Браузер не дал запомнить выбор.')); }
    location.reload();
  }
  function clearSandbox() {
    if (!confirm(t('Убрать с полигона все NPC, вещи и раунды? Персонаж и его вещи в архиве останутся.'))) return;
    session.clear();
    table.store.select(CASTER);
  }
  async function action(run:()=>Promise<void>) {
    if(busy) return;busy=true;failure='';paint();
    try { await run(); } catch(e) { alertUser(message(e)); } finally { busy=false;paint(); }
  }
  /** The guide for the players' AI (shared/ai-guide.ts), loaded on first use: it is long and most visits never ask. */
  const guide = () => import('../../shared/ai-guide.ts').then(m => m.guideFile(lang()));
  function giveFile(name: string, content: string|Uint8Array<ArrayBuffer>, type: string) {
    const link=document.createElement('a');
    link.href=URL.createObjectURL(new Blob([content],{type}));link.download=name;
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
  }
  async function copyGuide() {
    try {
      const g=await guide();
      await navigator.clipboard.writeText(g.text);
      state=t('Инструкция скопирована. Вставьте её в чат с ИИ вместе с файлом персонажа.');
    } catch { state=t('Скопировать не вышло. Нажмите «Скачать её файлом».'); }
    paint();
  }
  async function saveGuide() {
    try { const g=await guide(); giveFile(g.name,g.text,'text/markdown'); state=t('Инструкция подготовлена для скачивания'); }
    catch(e) { alertUser(t`Инструкция не загрузилась. ${message(e)}`); }
    paint();
  }
  async function send() {
    await drain();
    await campaign!.send(await exportDocument(session.document()!));
    // the panel is short: what the campaign answers stands below its buttons
    panel.querySelector('.wk-send')?.scrollIntoView({block:'nearest'});
  }
  async function download() {
    await drain();
    const doc=session.document()!;
    const g=await guide();
    const zip=await exportDocument(doc,[{name:g.name,bytes:new TextEncoder().encode(g.text)}]);
    changed=false;
    save();
    giveFile(characterArchiveName(doc.character.name,doc.character.id),zip,'application/zip');
    state=t('Архив подготовлен для скачивания');
  }
  picker.onchange=()=>{
    const file=picker.files?.[0];picker.value='';if(!file)return;
    void action(async()=>{
      if(file.size>PORTABLE_LIMITS.file) throw new Error(t('Файл персонажа больше 96 МиБ'));
      const result=await openFile(new Uint8Array(await file.arrayBuffer()),session.document()??undefined);
      const bundle=checked(result);
      const notes=result.ok ? openNotices(result.warnings) : [];
      await replace({bundle,filename:file.name,notices:notes,changed:false},true);
    });
  };
  folderPicker.onchange=()=>{
    const chosen=[...folderPicker.files ?? []];folderPicker.value='';if(chosen.length===0)return;
    void action(async()=>{
      if(chosen.reduce((sum,f)=>sum+f.size,0)>PORTABLE_LIMITS.file) throw new Error(t('Папка персонажа больше 96 МиБ'));
      const files=await Promise.all(chosen.map(async f=>({path:f.webkitRelativePath||f.name,bytes:new Uint8Array(await f.arrayBuffer())})));
      const result=await openFolder(files);
      const bundle=checked(result);
      const notes=result.ok ? openNotices(result.warnings) : [];
      await replace({bundle,filename:files[0].path.split('/')[0],notices:notes,changed:false},true);
    });
  };
  /** The character the address asks for, out of the campaign; false when the draft of this browser stays instead. */
  async function fromCampaign(draft: Draft|undefined): Promise<boolean> {
    const id=campaign?.asked();
    if (!id) return false;
    if (draft && draft.changed!==false && !confirm(t`В мастерской остались правки персонажа «${draft.bundle.character.name}», которых нет ни в файле, ни в кампании. Открыть персонажа из кампании и потерять их? «Отмена» вернёт вас к этим правкам.`)) return false;
    try {
      const result=await readPortableFile(await campaign!.take(id));
      const bundle=checked(result);
      await replace({bundle,filename:t('из кампании'),notices:result.ok ? openNotices(result.warnings) : [],changed:false},true);
      return true;
    } catch(e) { failure=t`Персонаж из кампании не открылся. ${message(e)}`;return false; }
  }
  state=t('Проверяем локальный черновик…');paint();
  void (async()=>{
    try {
      const draft=await storage.read().catch((e:unknown)=>{ savingError=t`Не удалось восстановить черновик. ${message(e)}`;return undefined; });
      if(!await fromCampaign(draft)) { if(draft) await replace(draft,false);else state=''; }
    }
    catch(e){ savingError=t`Не удалось восстановить черновик. ${message(e)}`;state=''; }
    finally {busy=false;paint();}
  })();
}
