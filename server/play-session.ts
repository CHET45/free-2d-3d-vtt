// Recording has an explicit GM boundary. The private checkpoint persists independently of the JSONL chronicle.
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID, createHash } from 'node:crypto';
import type { SchemaHooks } from '../shared/hooks.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import type { Ack, ChroniclePlace, FileProblem, Notice, PlaySessionStatus, Requests } from '../shared/protocol.ts';
import type { Actor } from '../shared/view.ts';
import { openChronicle, placeText } from './chronicle.ts';
import type { Chronicle, ChronicleBody, ChronicleCarry, ChronicleTrouble } from './chronicle.ts';
import type { RelayCheckpoint } from './relay.ts';
import { CheckpointError, captureCheckpoint, checkedCheckpoint, prepareRestore, putLayout } from './session-checkpoint.ts';
import type { SessionCheckpoint } from './session-checkpoint.ts';
import { fitKept } from './map-fit.ts';
import type { Fit } from './map-fit.ts';
import type { Walls } from './walls.ts';
import type { World } from './world.ts';
import { maskLines, snapshotLine } from './chronicle-diff.ts';
import { clearConditionHistory } from './conditions.ts';
import { clearEffectHistory } from './effects.ts';
import { givenUp, makeFolderSync } from './store/atomic.ts';
import type { Id, Settings } from '../shared/model.ts';
import { cutSession, filesAhead } from './chronicle-files.ts';

/** The switches of the start, with the pause as it is now: it is about the people at the table, not about the world. */
function withPause(kept:Settings,now:Settings):Settings {
  const {paused:_was,...rest}=kept;
  return now.paused===undefined?rest:{...rest,paused:now.paused};
}

export interface PlaySessions {
  status(): PlaySessionStatus;
  control(actor: Actor, req: Requests['session:control']['req']): Promise<Ack<{status:PlaySessionStatus}>>;
  append(body:ChronicleBody, by?:Actor|null):void;
  setPlaces(places:readonly ChroniclePlace[]):void;
  place(p:[number,number,number]):string|undefined;
  file():string|null;
  /**
   * Before the server closes for another scene: writes `scene:switch` while recording, so that `carried` tells after
   * `close` where the session stands; false while not recording.
   */
  leave(to:string,name:string):boolean;
  /** After `leave` and `close`: what the next scene's server needs to go on with the session (`resume`); else null. */
  carried():ChronicleCarry|null;
  /**
   * A figurine of the party that came along stands on the scene now: on a scene of code that is after its page has opened, and
   * the start of a scene the session came to has it all the same.
   */
  joined(char:Id):void;
  /** The map got another size and the table went with it: so does the kept start of the session. */
  fit(fit:Fit):void;
  /** Starts recording at once as the session of `carry`, the GM's start without a request; false when it could not. */
  resume(carry:ChronicleCarry):Promise<boolean>;
  /**
   * After a server that fell while recording here: the same session goes on in its next file, its start as it was kept,
   * unless its last line is older than GO_ON_MS. What the GM is told of it, also when it could not go on; null: nothing
   * was cut, or it was another evening.
   */
  goOn():Promise<Notice|null>;
  /** The kept start that could not be read at the open, for the GM's list of files, until a new start is kept; empty otherwise. */
  problems():FileProblem[];
  /** `fell`: the process ends without having closed the table; the session stays open for `goOn` of the next server. */
  close(fell?:boolean):void;
}

const keptIn=(campaignDir:string):string=>path.join(campaignDir,'.runtime','play-sessions');
/** Where the start of the session being recorded on a scene is kept. */
export const startOfSession=(campaignDir:string,scene:string):string=>path.join(keptIn(campaignDir),`${scene}.json`);

/**
 * How long after its last line a session cut by a fall still goes on by itself. A line comes with every move and roll, so
 * the gap is the quiet before the fall and the way back: seconds when tools/run.mjs starts the server again, half an hour
 * for a computer that restarts, an hour of supper before it. A computer switched off at the end of an evening looks the
 * same as a fall, and the next evening must not go into that record: it is never this near.
 */
export const GO_ON_MS=2*3_600_000;
/** So long after a recording went on by itself a change of scene takes the word of it along. */
const FRESH_MS=2*60_000;
/** A last line this far ahead of the clock: the clock was set back, and nobody knows how old the line is. */
const AHEAD_MS=5*60_000;

const MAX_BYTES=32*1024*1024;
const hash=(raw:Buffer)=>createHash('sha256').update(raw).digest('hex');
const bytes=(file:string):Buffer|null=>{
  if(!fs.existsSync(file)) return null;
  if(fs.statSync(file).size>MAX_BYTES) throw new Error('снимок превышает предел 32 МиБ');
  return fs.readFileSync(file);
};

const BUSY=new Set(['EBUSY','EPERM','EACCES']);
/** An antivirus or a cloud folder holds a file for a moment: reading it or changing its name waits a little, as atomic.ts does. */
function patiently<T>(run:()=>T):T {
  for(const ms of [20,60,150,300,0]) {
    try {return run();} catch(e) {
      if(ms===0||!BUSY.has((e as NodeJS.ErrnoException).code??'')) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)),0,0,ms);
    }
  }
  throw new Error('unreachable');
}

function atomic(file:string,value:unknown,expect?:string|null):string {
  const raw=Buffer.from(JSON.stringify(value));
  if(raw.length>MAX_BYTES) throw new Error('снимок превышает предел 32 МиБ');
  if(givenUp(file)) throw new Error('папку кампании занял другой сервер');
  makeFolderSync(path.dirname(file));
  const old=bytes(file);
  if(expect!==undefined&&(old===null?null:hash(old))!==expect) throw new Error('файл снимка изменён вне стола');
  const tmp=`${file}.${randomUUID()}.tmp`;
  let fd:number|null=null;
  try {
    fd=fs.openSync(tmp,'wx'); fs.writeFileSync(fd,raw); fs.fsyncSync(fd); fs.closeSync(fd);fd=null;
    const current=bytes(file);
    if(expect!==undefined&&(current===null?null:hash(current))!==expect) throw new Error('файл снимка изменён вне стола');
    patiently(()=>fs.renameSync(tmp,file));
  } finally {if(fd!==null) fs.closeSync(fd);if(fs.existsSync(tmp)) fs.unlinkSync(tmp);}
  return hash(raw);
}

/** Recovery copies of a reset kept per scene: up to 32 MB each, and only the newest tell what a reset undid. */
const KEEP_RESET_COPIES=5;

/** Whether the file begins as a recovery copy of `scene` does (captureCheckpoint): a scene's own state file in this folder never does. */
function copyOf(file:string,scene:string):boolean {
  const want=Buffer.from(`{"v":1,"scene":${JSON.stringify(scene)},`);
  const fd=fs.openSync(file,'r');
  try {
    const got=Buffer.alloc(want.length);
    return fs.readSync(fd,got,0,want.length,0)===want.length&&got.equals(want);
  } finally {fs.closeSync(fd);}
}

/**
 * Removes all but the newest KEEP_RESET_COPIES recovery copies of `scene`, newest by the time they were written; `made`,
 * the copy a reset has just written, is always one of them, whatever the clock did. A copy is a file
 * `before-reset-<scene>-<rev>.json` that begins as a copy of this scene does: the state file of a scene whose name has that
 * form is not one. A failure costs nothing but space.
 */
function pruneResetCopies(dir:string,scene:string,log:(line:string)=>void,made?:string):void {
  const head=`before-reset-${scene}-`;
  try {
    if(!fs.existsSync(dir)) return;
    const found=fs.readdirSync(dir).flatMap(name=>{
      const rest=name.startsWith(head)?name.slice(head.length):'';
      if(name===made||!/^\d+\.json$/.test(rest)) return [];
      const at=path.join(dir,name);
      return copyOf(at,scene)?[{name,rev:Number(rest.slice(0,-'.json'.length)),ms:fs.statSync(at).mtimeMs}]:[];
    }).sort((a,b)=>b.ms-a.ms||b.rev-a.rev);
    const room=made===undefined?KEEP_RESET_COPIES:KEEP_RESET_COPIES-1;
    for(const old of found.slice(room)) fs.rmSync(path.join(dir,old.name),{force:true});
  } catch(e) {log(`Сессия: старые копии перед сбросом не удалены: ${e instanceof Error?e.message:String(e)}`);}
}

/**
 * All that is kept of the sessions of `scene`: its start, one that did not read, the copies before a return. What another
 * scene's name only looks like is not its own.
 */
export function filesOfSession(campaignDir:string,scene:string):string[] {
  const dir=keptIn(campaignDir);
  const head=`before-reset-${scene}-`;
  return (fs.existsSync(dir)?fs.readdirSync(dir):[]).filter(name=>name===`${scene}.json`||name===`${scene}.corrupt.json`
    ||(name.startsWith(head)&&/^\d+\.json$/.test(name.slice(head.length))&&copyOf(path.join(dir,name),scene))).map(name=>path.join(dir,name));
}

/** `record` of the state file as another server wrote it; null: none, or no such thing. */
function recordOf(v:unknown):{session:string;ahead:string[]}|null {
  const {session,ahead}=(v??{}) as {session?:unknown;ahead?:unknown};
  return typeof session==='string'&&Array.isArray(ahead)&&ahead.every(x=>typeof x==='string')?{session,ahead}:null;
}

export function openPlaySessions(o:{
  dir:string;scene:string;
  /** The scene's name for the session line of the chronicle. */
  title?:string;
  world:World;hooks:SchemaHooks;clock():number;log(line:string):void;
  frames():FrameSource|null;
  relay:{checkpoint():RelayCheckpoint;restore(r:RelayCheckpoint):void};
  /** The doors and what was seen on a map with walls; null on another. */
  walls?():Pick<Walls,'keep'|'restore'>|null;
  /** `goesOn`: the session came from another scene, and the open requests of the table with it. */
  clearRuntime(goesOn:boolean):void;
  /** `back`: the table was put back to the start. */
  resync(back:boolean):void;
  /**
   * The journal of the table. `began`: a session begins, not one that goes on from another scene. `takeBack`: the GM returns to
   * its start, and what the record holds of the play goes from the journal (from, to: the server's clock).
   */
  journal?:{began():void;takeBack(from:number,to:number):void};
  chronicle?:false|{maxFileBytes?:number;maxFiles?:number};
  /** The record of the session stopped reaching the disk: told to the GM once, while `status().trouble` says so all along. */
  notice?(n:Notice):void;
  /** `status()` became another without a request of the GM. */
  changed?():void;
}):PlaySessions {
  const file=startOfSession(o.dir,o.scene);
  let state:PlaySessionStatus={rev:Math.max(1,o.clock()),active:false,id:null,startedAt:null,stoppedAt:null,hasStart:false};
  let baseline:SessionCheckpoint|null=null;
  let tag:string|null=null;
  let chronicle:Chronicle|null=null;
  /** Something of the session did not reach the record: the journal may be the only place that has it. Kept in the file beside the status. */
  let lossy=false;
  /** The file says what `lossy` does. A server that falls while the disk takes neither the lines nor this mark leaves no trace of them. */
  let lossyKept=true;
  /** The record of the session and the files that stood ahead of it at its start, for `cutSession` of the next server. Kept in the file too. */
  let record:{session:string;ahead:string[]}|null=null;
  let places:ChroniclePlace[]=[];
  const status=():PlaySessionStatus=>{
    const trouble=state.active?chronicle?.trouble():null;
    return {...state,hasStart:baseline!==null,...(trouble?{trouble}:{})};
  };
  const title=o.title??o.scene;
  /** The scenes of the session so far with `more`, each once. */
  const others=(more:readonly string[]):string[]=>[...new Set([...state.others??[],...more])];
  const capture=():SessionCheckpoint=>{
    const kept=o.walls?.()?.keep();
    return {...captureCheckpoint(o.world,o.relay.checkpoint(),o.clock(),o.frames()),...(kept?{walls:kept}:{})};
  };
  const write=(status:PlaySessionStatus,start=baseline)=>{tag=atomic(file,{v:1,scene:o.scene,status,baseline:start,...(lossy?{lossy:true}:{}),...(record?{record}:{})},tag);lossyKept=true;};
  const persist=()=>write(state);
  /** The kept start that did not read: its bytes lie beside under their own name, and the GM's list of files names it. */
  let unread:FileProblem|null=null;
  /** The session the server before was recording when it fell. */
  let cut:PlaySessionStatus|null=null;
  let raw:Buffer|null=null;
  try {
    raw=patiently(()=>bytes(file));
    if(raw) {
      tag=hash(raw);
      const stored=JSON.parse(raw.toString('utf8'));
      if(stored.v!==1||stored.scene!==o.scene||!stored.status||!Number.isSafeInteger(stored.status.rev)) throw new Error('неверное состояние сессии');
      lossy=stored.lossy===true;
      record=recordOf(stored.record);
      baseline=stored.baseline===null?null:checkedCheckpoint(stored.baseline,o.scene,o.hooks);
      state={...state,...stored.status,rev:Math.max(state.rev,stored.status.rev+1),active:false,stoppedAt:stored.status.active?o.clock():stored.status.stoppedAt,hasStart:baseline!==null};
      if(stored.status.active===true&&baseline!==null) cut=stored.status;
      // a cut session stays marked as recording until goOn settles it: this server may fall before that too.
      // The snapshot is good whether or not this write gets through: the file keeps the one it has
      if(cut===null) try {persist();} catch(e) {o.log(`Сессия: состояние при запуске не записано, точка начала на месте: ${e instanceof Error?e.message:String(e)}`);}
    }
  } catch(e) {
    baseline=null;
    const why=e instanceof Error?e.message:String(e);
    // the next start of recording writes the file anew: what it held is kept first, a newer broken one in place of an older
    const copy=path.join(path.dirname(file),`${o.scene}.corrupt.json`);
    const rel=path.relative(o.dir,copy).split(path.sep).join('/');
    let kept=false;
    if(raw) {
      try {fs.writeFileSync(copy,raw);kept=true;} catch(err) {o.log(`Сессия: копия испорченной точки начала не сохранена: ${err instanceof Error?err.message:String(err)}`);}
    }
    const text=kept
      ?`Точка начала вечера не прочитана (${why}): «Вернуть к началу» недоступно, пока запись не начнётся снова. Файл сохранён в ${rel}`
      :`Точка начала вечера не прочитана (${why}): «Вернуть к началу» недоступно, пока запись не начнётся снова`;
    o.log(text);
    unread={file:path.relative(o.dir,file).split(path.sep).join('/'),kind:'syntax',level:'error',issues:[{path:'',code:'invariant',level:'error',msg:text}],at:o.clock(),entity:null,serving:'nothing',pending:false,actions:[]};
    o.notice?.({level:'error',code:'internal',text});
  }
  pruneResetCopies(path.dirname(file),o.scene,o.log);

  const recordDir=path.join(o.dir,'chronicle');
  /** The first lines of a file of the record: the table as `snapshot` froze it, where the replay starts from. */
  function writeStart(snapshot:SessionCheckpoint):void {
    chronicle?.append(snapshotLine(snapshot,o.world),null);
    for(const line of maskLines(o.world.mask())) chronicle?.append(line,null);
  }
  function pause():void {
    // the lines that come between leave and close (the pages that drop) are still this file's: the number is taken last
    if(leaving&&chronicle) carriedOut=chronicle.carry();
    if(carriedOut) carriedOut={...carriedOut,been:others([title])};
    if(carriedOut&&lossy) carriedOut={...carriedOut,lossy:true};
    if(carriedOut&&fresh!==null&&o.clock()-fresh.at<FRESH_MS) carriedOut={...carriedOut,news:fresh.text};
    chronicle?.close();chronicle=null;
    state={...state,active:false,stoppedAt:o.clock(),rev:state.rev+1};
  }
  const onTrouble=(t:ChronicleTrouble|null)=>{
    if(t&&!lossy) {lossy=true;lossyKept=false;}
    if(!lossyKept) {
      // at once: the server may fall before it closes. A full disk refuses this too: again when the lines are written again
      try {persist();} catch(e) {o.log(`Сессия: пометка о неполной записи не сохранена: ${e instanceof Error?e.message:String(e)}`);}
    }
    if(t) o.notice?.({level:'error',code:'internal',text:t.stopped
      ?`Запись сессии остановилась: ${t.why}. Дальше события не записываются`
      :`События сессии не записываются: ${t.why}. Сервер пробует снова с каждым новым событием`});
    o.changed?.();
  };
  const openRecord=(carry?:ChronicleCarry)=>openChronicle({onTrouble,dir:recordDir,scene:o.scene,title:o.title,campaign:o.world.campaign.session,carry,clock:o.clock,log:o.log,...(o.chronicle??{})});
  let carrying:ChronicleCarry|undefined;
  let leaving=false;
  /** The session came here for the first time and goes on: its start waits for the party. */
  let coming=false;
  let carriedOut:ChronicleCarry|null=null;
  /** The word of a recording that went on by itself, until the GM stops it. */
  let fresh:{text:string;at:number}|null=null;
  /** No session is left to go on with: the file no longer says that one is being recorded. */
  const settle=():void=>{
    cut=null;
    try {persist();} catch(e) {o.log(`Сессия: состояние остановки не сохранено: ${String(e)}`);}
  };
  const api:PlaySessions = {
    status,
    async control(actor,req) {
      if(actor.role!=='gm') return {ok:false,code:'forbidden'};
      if(req.rev!==state.rev) return {ok:false,code:'stale',msg:'Состояние сессии уже изменилось; проверьте кнопки.'};
      if(req.action==='start'&&state.active) return {ok:false,code:'bad-input',msg:'Запись сессии уже идёт.'};
      if(req.action==='stop'&&!state.active) return {ok:false,code:'bad-input',msg:'Запись сессии уже остановлена.'};
      if(req.action==='reset'&&baseline===null) return {ok:false,code:'bad-input',msg:'Сначала начните сессию, чтобы создать снимок.'};
      try {
        await o.world.durable();
        if(req.rev!==state.rev) return {ok:false,code:'stale',msg:'Состояние сессии уже изменилось.'};
        // All guarded disk writes and the in-memory commit below are synchronous, so even file pollers cannot interleave.
        const current=bytes(file);
        const goesOn=carrying!==undefined;
        if((current===null?null:hash(current))!==tag) return {ok:false,code:'stale',msg:'Сохранённый снимок изменён вне стола; действие отменено.'};
        if(req.action==='start') {
          const before=baseline;
          const previous={...state},wasLossy=lossy;
          const snapshot=checkedCheckpoint(capture(),o.scene,o.hooks);
          // the table was here before in the same session: its start stays the one «Вернуть к началу» promises
          const cameBack=before!==null&&carrying!==undefined&&record?.session===carrying.session;
          const start=cameBack?before:snapshot;
          const been=(cameBack?others(carrying?.been??[]):carrying?.been??[]).filter(x=>x!==title);
          const starting:PlaySessionStatus={rev:state.rev+1,active:false,id:cameBack?state.id:randomUUID(),startedAt:cameBack?state.startedAt:o.clock(),stoppedAt:null,hasStart:true,
            ...(been.length?{others:been}:{}),...((cameBack?state.came:goesOn)?{came:true}:{})};
          lossy=carrying?.lossy===true;
          try {write(starting,start);} catch(e) {lossy=wasLossy;throw e;}
          baseline=start;state=starting;
          chronicle=o.chronicle===false?null:openRecord(carrying);carrying=undefined;
          if(o.chronicle!==false&&chronicle?.file()===null) {baseline=before;state=previous;lossy=wasLossy;chronicle=null;persist();return{ok:false,code:'internal',msg:'Не удалось открыть запись сессии.'};}
          if(chronicle?.trouble()) lossy=true;
          record=chronicle?{session:chronicle.session,ahead:filesAhead(recordDir,path.basename(chronicle.file()!))}:null;
          chronicle?.setPlaces(places);
          writeStart(snapshot);
          const recording={...state,active:true};
          try { write(recording);state=recording; }
          catch(e) {chronicle?.close();chronicle=null;baseline=before;state=previous;lossy=wasLossy;try{persist();}catch{}throw e;}
          // the file holds a start that reads now, and what was said of a recording that went on is not about this one
          unread=null;fresh=null;coming=goesOn&&!cameBack;
          clearConditionHistory(o.world);clearEffectHistory(o.world);o.clearRuntime(goesOn);
          if(!goesOn) o.journal?.began();
          o.resync(false);
        } else if(req.action==='stop') {
          const stopped={...state,active:false,stoppedAt:o.clock(),rev:state.rev+1};
          write(stopped);
          state=stopped;chronicle?.close();chronicle=null;
        } else {
          const checked=checkedCheckpoint(baseline,o.scene,o.hooks);
          prepareRestore(o.world,checked,o.clock(),o.hooks);
          // This recovery copy must succeed before recording is stopped or any live value is changed.
          const copy=`before-reset-${o.scene}-${state.rev}.json`;
          // a reset that failed after it left a copy of this name: the table now is the one to keep
          atomic(path.join(path.dirname(file),copy),capture());
          pruneResetCopies(path.dirname(file),o.scene,o.log,copy);
          // Validate references and merge runtime onto fresh sheets after the last disk operation.
          const fresh=prepareRestore(o.world,checked,o.clock(),o.hooks);
          // stopped already: what was said since then is in no record, and the end of the session stays where it was
          const stopped={...state,active:false,stoppedAt:state.active?o.clock():state.stoppedAt,rev:state.rev+1};
          write(stopped);
          state=stopped;chronicle?.close();chronicle=null;clearConditionHistory(o.world);clearEffectHistory(o.world);o.clearRuntime(false);
          if(!lossy&&stopped.startedAt!==null&&stopped.stoppedAt!==null) o.journal?.takeBack(stopped.startedAt,stopped.stoppedAt);
          for(const c of fresh.chars) o.world.putChar(c);
          putLayout(o.world,fresh);o.world.setSettings(withPause(fresh.settings,o.world.settings));o.relay.restore(fresh.relay);
          if(checked.walls) o.walls?.()?.restore(checked.walls);
          await o.world.durable();o.resync(true);
        }
        return {ok:true,status:status()};
      } catch(e) {o.log(`Сессия: действие не выполнено: ${e instanceof Error?e.message:String(e)}`);return{ok:false,code:'internal',msg:e instanceof CheckpointError?`Не получилось: ${e.message}.`:'Не удалось выполнить действие сессии; проверьте сообщение сервера.'};}
    },
    joined(char){
      if(!coming||!state.active||baseline===null||baseline.tokens.some(t=>t.char===char)) return;
      const tokens=structuredClone([...o.world.tokensOf(char)]);
      if(tokens.length===0) return;
      const was=baseline;
      baseline={...baseline,tokens:[...baseline.tokens,...tokens]};
      try {persist();} catch(e) {baseline=was;o.log(`Сессия: отряд не записан в точку начала: ${e instanceof Error?e.message:String(e)}`);}
    },
    fit(fit){
      if(!baseline) return;
      const was=baseline;
      baseline=fitKept(baseline,fit);
      try {persist();} catch(e) {baseline=was;throw e;}
    },
    append(body,by){if(state.active) chronicle?.append(body,by);},
    setPlaces(list){places=structuredClone([...list]);chronicle?.setPlaces(places);},
    place:p=>placeText(p,places),
    file:()=>chronicle?.file()??null,
    leave(to,name){
      if(!state.active||!chronicle) return false;
      chronicle.append({kind:'scene:switch',to,title:name},null);
      state={...state,others:others([name])};
      leaving=true;
      return true;
    },
    carried:()=>carriedOut,
    async resume(carry){
      carrying=carry;
      const r=await api.control({role:'gm'},{action:'start',rev:state.rev});
      carrying=undefined;
      if(!r.ok) {
        o.log(`Запись сессии ${carry.session} не продолжена на этой сцене: ${r.msg??r.code}`);
        settle();
      } else if(carry.news!==undefined) fresh={text:carry.news,at:o.clock()};
      return r.ok;
    },
    async goOn(){
      const was=cut;
      cut=null;
      if(was===null||state.active) return null;
      const failed=(text='Сервер падал, и запись сессии не продолжена. Начните её снова: «Сцена», «Начать сессию».'):Notice=>{
        settle();
        o.log(text);
        return {level:'error',code:'internal',text};
      };
      try {
        const last=o.chronicle===false?null:await cutSession(recordDir,o.scene,record??undefined);
        const quiet=last===null?Infinity:o.clock()-last.to;
        if(last===null||quiet>GO_ON_MS) {settle();return null;}
        if(quiet< -AHEAD_MS) return failed('Сервер падал, и запись сессии не продолжена: её последняя строка позже, чем сейчас на часах компьютера. Проверьте часы и начните запись снова: «Сцена», «Начать сессию».');
        const snapshot=checkedCheckpoint(capture(),o.scene,o.hooks);
        chronicle=openRecord(last.carry);
        if(chronicle.file()===null) {chronicle=null;return failed();}
        writeStart(snapshot);
        const recording={...state,active:true,id:was.id,startedAt:was.startedAt,stoppedAt:null,rev:state.rev+1};
        write(recording);state=recording;
        o.changed?.();
        const text=`Запись сессии продолжена после перерыва в ${Math.max(1,Math.round(quiet/60_000))} мин. Если это другой вечер, остановите её и начните новую: «Сцена», «Остановить сессию».`;
        o.log(text);
        fresh={text,at:o.clock()};
        return {level:'info',code:'internal',text};
      } catch(e) {
        chronicle?.close();chronicle=null;
        o.log(`Запись сессии после падения сервера не продолжена: ${e instanceof Error?e.message:String(e)}`);
        return failed();
      }
    },
    problems:()=>unread?[unread]:[],
    close(fell=false){
      // the file still says that the session is being recorded: that is how the next server knows of the fall
      if(fell&&state.active){chronicle?.close(true);chronicle=null;state={...state,active:false};return;}
      if(state.active){pause();try{persist();}catch(e){o.log(`Сессия: состояние остановки не сохранено: ${String(e)}`);}}
    },
  };
  return api;
}
