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
import type { Fog } from './fog.ts';
import type { FogFile } from './fog-store.ts';
import { fogName, isStartFog, keepCopyFog, keepStartFog, pruneStartFog, readStartFog, startFogReads } from './session-fog.ts';
import { addScene, otherScenes } from './session-scenes.ts';
import type { Walls } from './walls.ts';
import type { World } from './world.ts';
import { maskLines, snapshotLine } from './chronicle-diff.ts';
import { clearConditionHistory } from './conditions.ts';
import { clearEffectHistory } from './effects.ts';
import { givenUp, inPlace, makeFolderSync, reason, undoneText } from './store/atomic.ts';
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
   * A figurine of the character stands on the scene now. One of the party that came along enters a scene of code after its
   * page has opened, and the start of a scene the session came to has it all the same; of anybody else nothing is noted.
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
  /**
   * After a server that fell between the two writes of «Вернуть к началу», the table and what the characters know of it: the
   * fog and the walls get theirs of the start. What the GM is told of it, at every start until he hears it (`heard`) or does
   * the next thing with the session; null: no return was cut.
   */
  finishReturn():Promise<Notice|null>;
  /** The GM was shown what `finishReturn` said: no later start says it again. */
  heard():void;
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

/** Whether a file is the memory of the fog of a recovery copy of `scene`. */
const isCopyFog=(name:string,scene:string):boolean=>{
  const head=`before-reset-${scene}-`;
  return name.startsWith(head)&&/^\d+\.fog\.bin$/.test(name.slice(head.length));
};

/**
 * Removes all but the newest KEEP_RESET_COPIES recovery copies of `scene`, newest by the time they were written; `made`,
 * the copy a reset has just written, is always one of them, whatever the clock did. A copy is a file
 * `before-reset-<scene>-<rev>.json` that begins as a copy of this scene does: the state file of a scene whose name has that
 * form is not one. The memory of the fog that went with a copy goes with it (session-fog.ts). A failure costs nothing but space.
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
    for(const name of fs.readdirSync(dir)) {
      if(isCopyFog(name,scene)&&!fs.existsSync(path.join(dir,name.replace(/\.fog\.bin$/,'.json')))) fs.rmSync(path.join(dir,name),{force:true});
    }
  } catch(e) {log(`Сессия: старые копии перед сбросом не удалены: ${e instanceof Error?e.message:String(e)}`);}
}

/**
 * All that is kept of the sessions of `scene`: its start, one that did not read, the copies before a return, and the memory
 * of the fog of each. What another scene's name only looks like is not its own.
 */
export function filesOfSession(campaignDir:string,scene:string):string[] {
  const dir=keptIn(campaignDir);
  const head=`before-reset-${scene}-`;
  return (fs.existsSync(dir)?fs.readdirSync(dir):[]).filter(name=>name===`${scene}.json`||name===`${scene}.corrupt.json`||isStartFog(name,scene)||isCopyFog(name,scene)
    ||(name.startsWith(head)&&/^\d+\.json$/.test(name.slice(head.length))&&copyOf(path.join(dir,name),scene))).map(name=>path.join(dir,name));
}

/** `record` of the state file as another server wrote it; null: none, or no such thing. */
function recordOf(v:unknown):{session:string;ahead:string[]}|null {
  const {session,ahead}=(v??{}) as {session?:unknown;ahead?:unknown};
  return typeof session==='string'&&Array.isArray(ahead)&&ahead.every(x=>typeof x==='string')?{session,ahead}:null;
}

export function openPlaySessions(o:{
  dir:string;scene:string;tmpDir:string;
  /** The scene's name for the session line of the chronicle. */
  title?:string;
  /** What another scene is called now; null when there is no such scene any more. */
  titleOf?(scene:Id):string|null;
  /** The characters that come along to this scene and may enter it later (server/party.ts). */
  party?:readonly Id[];
  world:World;hooks:SchemaHooks;clock():number;log(line:string):void;
  frames():FrameSource|null;
  relay:{checkpoint():RelayCheckpoint;restore(r:RelayCheckpoint):void};
  /** The doors and what was seen on a map with walls; null on another. */
  walls?():Pick<Walls,'keep'|'restore'>|null;
  /** The fog of war of a 3D scene: what it keeps goes with the start. Absent on a flat map, whose walls keep that. */
  fog?:Pick<Fog,'on'|'memory'>;
  /** `goesOn`: the session came from another scene, and the open requests of the table with it. */
  clearRuntime(goesOn:boolean):void;
  /**
   * `back`: the table was put back to how it stood `at`; `explored`: with what its fog kept then, null: that stays as it is.
   */
  resync(back:{at:number;explored:FogFile|null}|null):void;
  /** What the characters know, kept by the fog and the walls: a return is over once the disk has it. `stuck`: the last try to write failed. */
  known?:{flush():Promise<unknown>;stuck():boolean};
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
  /** The name of the fog's memory that goes with the start (session-fog.ts); null: there is none. Kept in the file too. */
  let explored:string|null=null;
  /**
   * A return to the start is on its way: the table goes to the disk first and what the characters know of it after, and a server
   * that falls between the two would leave them knowing what has not been (`finishReturn`). Kept in the file too.
   */
  let returning=false;
  /**
   * That return is done and answered, and waits for the disk alone: what is played from now on is not of it, so the GM is
   * not told to return once more. Kept in the file beside `returning`.
   */
  let late=false;
  /** Which return it is: the end of one says nothing of the next. */
  let round=0;
  /** A fall of the server cut a return, or came before the disk had taken one (`late`), and no GM has heard of it. Kept in the file too. */
  let untold:false|'cut'|'late'=false;
  /** The return is not on the disk yet, or it is and the file does not say so: tried again. */
  let unmarked:ReturnType<typeof setTimeout>|null=null;
  /** The other scenes of the session. */
  let others:Id[]=[];
  /**
   * Those of the party who have not entered the scene since the session came to it: the start waits for them, through a fall
   * of the server and through a return. Kept in the file too.
   */
  let awaited:readonly Id[]=[];
  let places:ChroniclePlace[]=[];
  const status=():PlaySessionStatus=>{
    const trouble=state.active?chronicle?.trouble():null;
    const elsewhere=others.flatMap(id=>o.titleOf?o.titleOf(id)??[]:id);
    return {...state,hasStart:baseline!==null,...(elsewhere.length>0?{others:elsewhere}:{}),...(baseline!==null&&explored===null&&o.fog?.on()===true?{fogStays:true}:{}),...(trouble?{trouble}:{})};
  };
  /** The scenes of the session as they are on the disk, this one among them once its recording is on. */
  const lookRound=(here:boolean):void=>{
    others=[];
    if(record===null) return;
    try {
      if(here) addScene(path.dirname(file),record.session,o.scene,o.tmpDir);
      others=otherScenes(path.dirname(file),record.session,o.scene);
    } catch(e) {o.log(`Сессия: список её сцен не сохранён: ${e instanceof Error?e.message:String(e)}`);}
  };
  const capture=():SessionCheckpoint=>{
    const kept=o.walls?.()?.keep();
    return {...captureCheckpoint(o.world,o.relay.checkpoint(),o.clock(),o.frames()),...(kept?{walls:kept}:{})};
  };
  const write=(status:PlaySessionStatus,start=baseline)=>{tag=atomic(file,{v:1,scene:o.scene,status,baseline:start,...(lossy?{lossy:true}:{}),...(record?{record}:{}),...(explored!==null?{explored}:{}),...(returning?{returning,...(late?{late}:{})}:{}),...(untold?{untold}:{}),...(awaited.length>0?{awaited}:{})},tag);lossyKept=true;if(unmarked!==null&&!returning) {clearTimeout(unmarked);unmarked=null;}};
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
      explored=fogName(stored.explored);
      if(explored!==null&&!startFogReads(path.dirname(file),o.scene,explored)) {
        explored=null;
        o.log('Сессия: разведанное на её начало не найдено или испорчено, «Вернуть к началу» оставит туман войны как есть');
      }
      returning=stored.returning===true&&baseline!==null;
      late=returning&&stored.late===true;
      if((stored.untold==='cut'||stored.untold==='late')&&baseline!==null) untold=stored.untold;
      lookRound(false);
      awaited=Array.isArray(stored.awaited)?stored.awaited.filter((x:unknown)=>typeof x==='string'):[];
      // an earlier version kept the names of the scenes here
      const {others:_names,came,...kept}=stored.status;
      state={...state,...kept,...(came===true?{came:true}:{}),rev:Math.max(state.rev,stored.status.rev+1),active:false,stoppedAt:stored.status.active?o.clock():stored.status.stoppedAt,hasStart:baseline!==null};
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
  /** What no start goes with any more. A start that did not read may yet be mended by hand: then what is there stays. */
  const pruneExplored=():void=>{
    if(unread===null) try {pruneStartFog(path.dirname(file),o.scene,explored);} catch(e) {o.log(`Сессия: прежнее разведанное не удалено: ${e instanceof Error?e.message:String(e)}`);}
  };
  pruneExplored();

  /** What the fog keeps now; null when it cannot be taken: too much of it, or its file does not read. */
  async function takeExplored():Promise<Uint8Array|null> {
    const bytes=await o.fog!.memory();
    if(bytes===null) o.log('Сессия: разведанное в тумане войны не сохранено: его слишком много или его файл не читается');
    return bytes;
  }
  /** The memory of the fog the start went with; null: it has none, or none that reads, which the GM is told. */
  async function startExplored():Promise<{of:string;file:FogFile}|null> {
    const of=explored;
    if(!o.fog||of===null) return null;
    try {return {of,file:await readStartFog(path.dirname(file),o.scene,of)};} catch(e) {
      o.log(`Сессия: разведанное на её начало не прочитано: ${e instanceof Error?e.message:String(e)}`);
      o.notice?.({level:'warn',code:'internal',text:'Разведанное в тумане войны осталось как есть: сохранённое с началом сессии не прочитано.'});
      return null;
    }
  }
  /** What the characters know goes back to `start` and to the disk; then the file says that the return is over. False: the disk does not take it yet. */
  async function bringKnown(start:SessionCheckpoint,fog:FogFile|null):Promise<boolean> {
    if(start.walls) o.walls?.()?.restore(start.walls);
    o.resync({at:start.at,explored:fog});
    return finish(++round,true);
  }
  /**
   * Takes the mark off once the disk has what the characters know: till then it has that of the end of the session. Tried until
   * it goes: left in the file, the mark would take what is explored from now on at the next start.
   */
  async function finish(my:number,first:boolean):Promise<boolean> {
    await o.known?.flush();
    if(my!==round) return true;
    let why='разведанное ещё не на диске';
    if(o.known?.stuck()!==true) {
      returning=false;
      try {persist();return true;} catch(e) {why=e instanceof Error?e.message:String(e);}
    }
    if(first) {
      o.log(`Сессия: конец возврата не записан, попробую ещё раз: ${why}`);
      late=true;
      try {if(returning) persist();} catch {/* the file takes nothing now: the next write says it */}
    }
    unmarked=setTimeout(()=>void finish(my,false).catch(()=>{}),2000);
    unmarked.unref();
    return false;
  }
  const recordDir=path.join(o.dir,'chronicle');
  /** The first lines of a file of the record: the table as `snapshot` froze it, where the replay starts from. */
  function writeStart(snapshot:SessionCheckpoint):void {
    chronicle?.append(snapshotLine(snapshot,o.world),null);
    for(const line of maskLines(o.world.mask())) chronicle?.append(line,null);
  }
  function pause():void {
    // the lines that come between leave and close (the pages that drop) are still this file's: the number is taken last
    if(leaving&&chronicle) carriedOut=chronicle.carry();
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
        // the files of the fog take their time, so they are done with before the rest is looked at
        let taken:string|null=null,seen:{of:string;file:FogFile}|null=null;
        const dir=path.dirname(file),copy=`before-reset-${o.scene}-${state.rev}.json`;
        if(o.fog&&req.rev===state.rev&&req.action==='start') {
          try {
            const bytes=await takeExplored();
            if(bytes!==null) taken=await keepStartFog(dir,o.scene,bytes,o.tmpDir);
          } catch(e) {o.log(`Сессия: разведанное не сохранено с её началом, «Вернуть к началу» оставит туман войны как есть: ${e instanceof Error?e.message:String(e)}`);}
          if(taken===null&&o.fog.on()) o.notice?.({level:'warn',code:'internal',text:'Разведанное в тумане войны не сохранено с началом сессии: «Вернуть к началу» оставит его как есть. Проверьте место на диске и начните сессию заново.'});
        }
        if(o.fog&&req.rev===state.rev&&req.action==='reset') {
          seen=await startExplored();
          // as the copy of the table itself: without it nothing is changed
          const bytes=seen===null?null:await takeExplored();
          if(bytes!==null) await keepCopyFog(dir,copy,bytes,o.tmpDir);
        }
        if(req.rev!==state.rev) return {ok:false,code:'stale',msg:'Состояние сессии уже изменилось.'};
        // All guarded disk writes and the in-memory commit below are synchronous, so even file pollers cannot interleave.
        // a file that went with its folder is not one somebody changed
        inPlace(file);
        const current=bytes(file);
        const goesOn=carrying!==undefined;
        if((current===null?null:hash(current))!==tag) return {ok:false,code:'stale',msg:'Сохранённый снимок изменён вне стола; действие отменено.'};
        if(req.action==='start') {
          const before=baseline;
          const previous={...state},wasLossy=lossy,wasExplored=explored,wasAwaited=awaited,wasUntold=untold;
          /** Nothing of this start stays. */
          const undo=():void=>{baseline=before;state=previous;lossy=wasLossy;explored=wasExplored;awaited=wasAwaited;untold=wasUntold;};
          const snapshot=checkedCheckpoint(capture(),o.scene,o.hooks);
          // the table was here before in the same session: its start stays the one «Вернуть к началу» promises
          const cameBack=before!==null&&carrying!==undefined&&record?.session===carrying.session;
          const start=cameBack?before:snapshot;
          const starting:PlaySessionStatus={rev:state.rev+1,active:false,id:cameBack?state.id:randomUUID(),startedAt:cameBack?state.startedAt:o.clock(),stoppedAt:null,hasStart:true,
            ...((cameBack?state.came:goesOn)?{came:true}:{})};
          lossy=carrying?.lossy===true;untold=false;
          if(!cameBack) {explored=taken;awaited=goesOn?(o.party??[]).filter(id=>!snapshot.tokens.some(t=>t.char===id)):[];}
          try {write(starting,start);} catch(e) {undo();throw e;}
          baseline=start;state=starting;
          chronicle=o.chronicle===false?null:openRecord(carrying);carrying=undefined;
          if(o.chronicle!==false&&chronicle?.file()===null) {const why=undoneText(chronicle.trouble()?.why??'');undo();chronicle=null;persist();return{ok:false,code:'internal',msg:why??'Не удалось открыть запись сессии.'};}
          if(chronicle?.trouble()) lossy=true;
          record=chronicle?{session:chronicle.session,ahead:filesAhead(recordDir,path.basename(chronicle.file()!))}:null;
          chronicle?.setPlaces(places);
          writeStart(snapshot);
          const recording={...state,active:true};
          try { write(recording);state=recording; }
          catch(e) {chronicle?.close();chronicle=null;undo();try{persist();}catch{}throw e;}
          // the file holds a start that reads now, and what was said of a recording that went on is not about this one
          unread=null;fresh=null;
          pruneExplored();
          lookRound(true);
          clearConditionHistory(o.world);clearEffectHistory(o.world);o.clearRuntime(goesOn);
          if(!goesOn) o.journal?.began();
          o.resync(null);
        } else if(req.action==='stop') {
          const stopped={...state,active:false,stoppedAt:o.clock(),rev:state.rev+1};
          write(stopped);
          state=stopped;chronicle?.close();chronicle=null;
        } else {
          const checked=checkedCheckpoint(baseline,o.scene,o.hooks);
          prepareRestore(o.world,checked,o.clock(),o.hooks);
          // This recovery copy must succeed before recording is stopped or any live value is changed.
          // a reset that failed after it left a copy of this name: the table now is the one to keep
          atomic(path.join(dir,copy),capture());
          pruneResetCopies(path.dirname(file),o.scene,o.log,copy);
          // Validate references and merge runtime onto fresh sheets after the last disk operation.
          const fresh=prepareRestore(o.world,checked,o.clock(),o.hooks);
          // stopped already: what was said since then is in no record, and the end of the session stays where it was
          const stopped={...state,active:false,stoppedAt:state.active?o.clock():state.stoppedAt,rev:state.rev+1};
          const was={returning,late,untold};
          returning=true;late=false;untold=false;
          try {write(stopped);} catch(e) {({returning,late,untold}=was);throw e;}
          round++;
          state=stopped;chronicle?.close();chronicle=null;clearConditionHistory(o.world);clearEffectHistory(o.world);o.clearRuntime(false);
          if(!lossy&&stopped.startedAt!==null&&stopped.stoppedAt!==null) o.journal?.takeBack(stopped.startedAt,stopped.stoppedAt);
          for(const c of fresh.chars) o.world.putChar(c);
          putLayout(o.world,fresh);o.world.setSettings(withPause(fresh.settings,o.world.settings));o.relay.restore(fresh.relay);
          await o.world.durable();
          // the start may have lost it meanwhile: the map got another size
          if(!await bringKnown(checked,seen!==null&&seen.of===explored?seen.file:null)) {
            return {ok:false,code:'internal',msg:'Стол вернулся к началу, но записано на диск не всё: файл занят или нет места. Сервер пробует снова сам. Если он остановится раньше, то закончит возврат при следующем запуске.'};
          }
        }
        return {ok:true,status:status()};
      } catch(e) {
        // it broke off halfway, but the server goes on, and so does what the characters see
        if(returning) {returning=false;try {persist();} catch {/* the reason below says it */}}
        o.log(`Сессия: действие не выполнено: ${e instanceof Error?e.message:String(e)}`);return{ok:false,code:'internal',msg:e instanceof CheckpointError?`Не получилось: ${e.message}.`:undoneText(reason(e,'записи'))??'Не удалось выполнить действие сессии; проверьте сообщение сервера.'};}
    },
    joined(char){
      if(baseline===null||!awaited.includes(char)) return;
      const tokens=structuredClone([...o.world.tokensOf(char)]);
      if(tokens.length===0) return;
      const was=baseline,wasAwaited=awaited;
      baseline={...baseline,tokens:[...baseline.tokens.filter(t=>t.char!==char),...tokens]};
      awaited=awaited.filter(x=>x!==char);
      try {persist();} catch(e) {baseline=was;awaited=wasAwaited;o.log(`Сессия: отряд не записан в точку начала: ${e instanceof Error?e.message:String(e)}`);}
    },
    fit(fit){
      if(!baseline) return;
      const was=baseline,wasExplored=explored;
      baseline=fitKept(baseline,fit);
      // it is of the map as it was, and the fog of the one there is now begins anew. The file stays till the next start:
      // a change of size cut short is undone from its copies
      if(fit.anew) explored=null;
      try {persist();} catch(e) {baseline=was;explored=wasExplored;throw e;}
    },
    append(body,by){if(state.active) chronicle?.append(body,by);},
    setPlaces(list){places=structuredClone([...list]);chronicle?.setPlaces(places);},
    place:p=>placeText(p,places),
    file:()=>chronicle?.file()??null,
    leave(to,name){
      if(!state.active||!chronicle) return false;
      chronicle.append({kind:'scene:switch',to,title:name},null);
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
    async finishReturn(){
      if(baseline===null||(!returning&&!untold)) return null;
      let stays=explored===null;
      if(returning) {
        untold=late?'late':'cut';
        const seen=await startExplored();
        stays=seen===null;
        await bringKnown(baseline,seen?.file??null);
      }
      const text=untold==='late'
        ?'Сервер остановился раньше, чем диск принял разведанное персонажами после «Вернуть к началу». Сам возврат был закончен, но что они разведали после него, потеряно. Проверьте фигурки, хиты и журнал.'
        :stays&&o.fog?.on()===true
        ?'Сервер остановился во время «Вернуть к началу». Фигурки, хиты и журнал могли остаться как в конце сессии. Туман войны остался как в конце: разведанное не сохранено с её началом. Нажмите «Вернуть к началу» ещё раз, это безопасно.'
        :'Сервер остановился во время «Вернуть к началу». Разведанное уже как в начале сессии, а фигурки, хиты и журнал могли остаться как в конце. Нажмите «Вернуть к началу» ещё раз, это безопасно.';
      o.log(text);
      return {level:'warn',code:'internal',text};
    },
    heard(){
      if(!untold) return;
      untold=false;
      try {persist();} catch(e) {o.log(`Сессия: не записано, что ведущий знает о прерванном возврате: ${e instanceof Error?e.message:String(e)}`);}
    },
    problems:()=>unread?[unread]:[],
    close(fell=false){
      // the file still says that the session is being recorded: that is how the next server knows of the fall
      if(unmarked!==null) {
        clearTimeout(unmarked);unmarked=null;round++;
        returning=returning&&o.known?.stuck()===true;
        try {persist();} catch(e) {o.log(`Сессия: конец возврата не записан: ${e instanceof Error?e.message:String(e)}`);}
      }
      if(fell&&state.active){chronicle?.close(true);chronicle=null;state={...state,active:false};return;}
      if(state.active){pause();try{persist();}catch(e){o.log(`Сессия: состояние остановки не сохранено: ${String(e)}`);}}
    },
  };
  return api;
}
