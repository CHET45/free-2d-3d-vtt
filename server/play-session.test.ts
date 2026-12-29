import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import { HOOKS } from '../shared/schema.ts';
import { parseCharacterFile } from '../shared/validate.ts';
import type { Notice } from '../shared/protocol.ts';
import { decodeFog, encodeFog } from './fog-store.ts';
import type { FogFile } from './fog-store.ts';
import { stretch } from './map-fit.ts';
import { filesOfSession, GO_ON_MS, openPlaySessions, startOfSession } from './play-session.ts';
import { memoryWorld } from './world.ts';
import { fakeClock, makeChar, makeToken, removeScratch, scratch } from './testkit.ts';
import { record } from './objects-testkit.ts';
import { emptyObjects } from './objects.ts';
import { tickCharConditions } from './conditions.ts';
import { tickEffects } from './effects.ts';
import type { OpEnv } from './ops.ts';

after(removeScratch);

function setup() {
  const root = scratch('play-sessions');
  const clock = fakeClock();
  const char = makeChar('rin', { kind: 'pc', unique: true, owner: 'Мио', class: 'Разведчик', level: 2, ceAbility: 5, stats: [10,10,10,10,10,16], vitals: { hp: 12, hpMax: 15, hpTemp: 2, counters: [{id:'ce',name:'ПЭ',cur:4,max:5,reset:'long',pinned:true}] } });
  const w = memoryWorld({ chars: [char], tokens: [makeToken('t-rin','rin',{p:[1,0,2]})] });
  let relay = { reveals: [], props: [], settings: w.settings };
  const logs: string[] = [];
  let resets = 0;
  const options = { dir: root, scene: 'example', tmpDir: path.join(root, 'tmp'), world: w, hooks: HOOKS, clock: clock.now, log: (l: string) => {logs.push(l);}, frames: () => null, relay: { checkpoint: () => structuredClone(relay), restore: (r: typeof relay) => { relay = r; } }, clearRuntime: () => {resets++;}, resync: () => {} };
  const play = openPlaySessions(options);
  const act = (action: 'start'|'stop'|'reset', rev = play.status().rev) => play.control({role:'gm'}, {action,rev});
  return {root,w,char,clock,play,act,options,logs,resets:()=>resets};
}

/** A recovery copy of the scene example made `minutes` minutes after the epoch, as a reset writes its head. */
function oldCopy(dir: string, rev: number, minutes: number): void {
  const file=path.join(dir,`before-reset-example-${rev}.json`);
  fs.writeFileSync(file,JSON.stringify({v:1,scene:'example',at:0}));
  fs.utimesSync(file,new Date(minutes*60_000),new Date(minutes*60_000));
}
/** The revs in the names of the files that look like recovery copies of example, ascending. */
const copies=(dir: string)=>fs.readdirSync(dir).filter(f=>/^before-reset-example-\d+\.json$/.test(f)).map(f=>Number(f.slice('before-reset-example-'.length,-'.json'.length))).sort((a,b)=>a-b);

test('recording starts paused, start/stop are revision guarded, and no file grows outside recording', async () => {
  const s=setup();
  assert.equal(s.play.status().active,false);
  s.play.append({kind:'connect',role:'gm'}, {role:'gm'});
  assert.equal(fs.existsSync(path.join(s.root,'chronicle')),false);
  const rev=s.play.status().rev;
  assert.equal((await s.act('start')).ok,true);
  assert.equal(s.play.status().active,true);
  const stale=await s.act('stop',rev);
  assert.ok(!stale.ok&&stale.code==='stale');
  s.play.append({kind:'connect',role:'gm'}, {role:'gm'});
  assert.equal((await s.act('stop')).ok,true);
  const file=fs.readdirSync(path.join(s.root,'chronicle'))[0];
  const before=fs.readFileSync(path.join(s.root,'chronicle',file),'utf8');
  s.play.append({kind:'disconnect',role:'gm'}, {role:'gm'});
  assert.equal(fs.readFileSync(path.join(s.root,'chronicle',file),'utf8'),before);
  assert.equal(s.play.status().hasStart,true);
});

test('reset restores the start runtime while preserving current notes, inventory and character definitions', async () => {
  const s=setup();
  await s.act('start');
  const current=structuredClone(s.w.char('rin')!);
  current.notes='changed notes'; current.level=3; current.stats[5]=18;
  current.records.pages.push({id:'new',title:'New',text:'Keep me',vis:'gm'});
  current.vitals.hp=1; current.vitals.hpMax=20; current.vitals.hpTemp=0; current.vitals.counters[0].cur=0;
  s.w.putChar(current);
  s.w.putToken({...s.w.token('t-rin')!,p:[8,0,8]});
  s.w.putChar(makeChar('newcomer'));
  const r=await s.act('reset');
  assert.equal(r.ok,true);
  assert.equal(s.play.status().active,false);
  assert.deepEqual(s.w.token('t-rin')!.p,[1,0,2]);
  const restored=s.w.char('rin')!;
  assert.equal(restored.notes,'changed notes'); assert.equal(restored.level,3);
  assert.equal(restored.records.pages[0].text,'Keep me');
  assert.deepEqual([restored.vitals.hp,restored.vitals.hpMax,restored.vitals.hpTemp],[12,15,2]);
  assert.deepEqual([restored.vitals.counters[0].cur,restored.vitals.counters[0].max],[4,7]);
  assert.ok(s.w.char('newcomer'));
  assert.ok(fs.readdirSync(path.join(s.root,'.runtime','play-sessions')).some(f=>f.startsWith('before-reset-')));
});

test('only the newest five recovery copies of the scene stay; the copies of another scene and other files are left alone', async () => {
  const s=setup(); await s.act('start');
  const dir=path.join(s.root,'.runtime','play-sessions');
  const others=['before-reset-example-2-1.json','before-reset-other-1.json','notes.json'];
  for(const name of others) fs.writeFileSync(path.join(dir,name),'{}');
  // older copies made one minute apart, in the order of their revs
  for(const [i,rev] of [3,7,20,50,100,1000].entries()) oldCopy(dir,rev,i);
  const r=await s.act('reset');assert.equal(r.ok,true);
  const kept=copies(dir);
  assert.equal(kept.length,5);
  assert.deepEqual(kept.slice(0,4),[20,50,100,1000]);
  assert.ok(kept[4]>1000,'the copy this reset made is kept');
  for(const name of others) assert.ok(fs.existsSync(path.join(dir,name)),name);
  s.play.close();
});

test('the copy a reset just made is kept even when older copies carry higher revs, after the clock was set back', async () => {
  const s=setup(); await s.act('start');
  const dir=path.join(s.root,'.runtime','play-sessions');
  const high=Number.MAX_SAFE_INTEGER-100;
  for(let i=0;i<6;i++) oldCopy(dir,high+i,i);
  const rev=s.play.status().rev;
  const r=await s.act('reset');assert.equal(r.ok,true);
  const kept=copies(dir);
  assert.equal(kept.length,5);
  assert.ok(kept.includes(rev),'the new copy');
  assert.deepEqual(kept.filter(k=>k!==rev),[high+2,high+3,high+4,high+5]);
  s.play.close();
});

test('the state file of a scene whose name looks like a recovery copy of this one is never taken for one', async () => {
  const s=setup(); await s.act('start');
  const dir=path.join(s.root,'.runtime','play-sessions');
  const lookalike='before-reset-example-12.json';
  fs.writeFileSync(path.join(dir,lookalike),JSON.stringify({v:1,scene:'before-reset-example-12',status:{},baseline:null}));
  fs.utimesSync(path.join(dir,lookalike),new Date(0),new Date(0));
  for(let i=0;i<6;i++) oldCopy(dir,100+i,i);
  const r=await s.act('reset');assert.equal(r.ok,true);
  assert.ok(fs.existsSync(path.join(dir,lookalike)));
  assert.equal(copies(dir).length,6,'five copies and the look-alike');
  s.play.close();
});

test('a restart retains the baseline but pauses recording; a new start replaces the baseline', async () => {
  const s=setup(); await s.act('start');
  s.w.putToken({...s.w.token('t-rin')!,p:[9,0,9]});
  s.play.close();
  const restarted=openPlaySessions(s.options);
  assert.equal(restarted.status().active,false); assert.equal(restarted.status().hasStart,true);
  const r=await restarted.control({role:'gm'},{action:'reset',rev:restarted.status().rev});
  assert.equal(r.ok,true); assert.deepEqual(s.w.token('t-rin')!.p,[1,0,2]);
  s.w.putToken({...s.w.token('t-rin')!,p:[7,0,7]});
  await restarted.control({role:'gm'},{action:'start',rev:restarted.status().rev});
  await restarted.control({role:'gm'},{action:'reset',rev:restarted.status().rev});
  assert.deepEqual(s.w.token('t-rin')!.p,[7,0,7]);
});

test('a sheet that was warned of before the session does not stop the reset; a broken one does and is named', async () => {
  const s=setup();
  s.w.putChar({...s.w.char('rin')!,look:{...s.w.char('rin')!.look,kind:'model',model:null}});
  const read=parseCharacterFile(s.w.char('rin')!,'rin',HOOKS);
  assert.ok(read.ok&&read.warnings.length===1);
  await s.act('start');
  s.w.putToken({...s.w.token('t-rin')!,p:[9,0,9]});
  const back=await s.act('reset');
  assert.ok(back.ok,JSON.stringify(back));
  assert.deepEqual(s.w.token('t-rin')!.p,[1,0,2]);
  const name=s.w.char('rin')!.name;
  s.w.putChar({...s.w.char('rin')!,speed:'нет' as never});
  const no=await s.act('reset');
  assert.ok(!no.ok&&no.code==='internal'&&no.msg?.includes(`«${name}»`),JSON.stringify(no));
});

test('players and stale commands cannot change recording or the reset point', async () => {
  const s=setup();
  const r=await s.play.control({role:'player',name:'Мио',key:'мио'},{action:'start',rev:s.play.status().rev});
  assert.ok(!r.ok&&r.code==='forbidden');
  assert.equal(s.play.status().hasStart,false);
  const reset=await s.act('reset'); assert.ok(!reset.ok&&reset.code==='bad-input');
});

test('a failed pre-reset backup or an externally changed checkpoint leaves recording and the world intact', async () => {
  const s=setup(); await s.act('start');
  s.w.putToken({...s.w.token('t-rin')!,p:[9,0,9]});
  const before=JSON.stringify(s.w.token('t-rin'));
  const status=s.play.status();
  const collision=path.join(s.root,'.runtime','play-sessions',`before-reset-example-${status.rev}.json`);
  fs.mkdirSync(collision);
  const r=await s.act('reset');assert.ok(!r.ok&&r.code==='internal');
  assert.deepEqual(s.play.status(),status);assert.equal(JSON.stringify(s.w.token('t-rin')),before);
  const checkpoint=path.join(s.root,'.runtime','play-sessions','example.json');
  fs.appendFileSync(checkpoint,' ');
  const altered=await s.act('reset');assert.ok(!altered.ok&&altered.code==='stale');
  assert.deepEqual(s.play.status(),status);assert.equal(JSON.stringify(s.w.token('t-rin')),before);
  s.play.close();
});

test('a reset that failed after it wrote its copy can be tried again: the copy takes the table as it is now', async () => {
  const s=setup(); await s.act('start');
  s.w.putToken({...s.w.token('t-rin')!,p:[9,0,9]});
  const dir=path.join(s.root,'.runtime','play-sessions');
  const copy=path.join(dir,`before-reset-example-${s.play.status().rev}.json`);
  fs.writeFileSync(copy,'{"left":"by the first try"}');
  assert.ok((await s.act('reset')).ok);
  assert.deepEqual(s.w.token('t-rin')!.p,[1,0,2]);
  assert.ok(fs.readFileSync(copy,'utf8').includes('[9,0,9]'));
  s.play.close();
});

test('a file another program holds for a moment does not stop a start or a reset', async (t) => {
  const s=setup();
  const real=fs.renameSync; let busy=2;
  t.mock.method(fs,'renameSync',(a: string,b: string)=>{
    if(busy>0){busy--;throw Object.assign(new Error('busy'),{code:'EBUSY'});}
    return real(a,b);
  });
  assert.ok((await s.act('start')).ok);
  busy=2;
  assert.ok((await s.act('reset')).ok);
  s.play.close();
});

test('a checkpoint samples a moving platform and its passenger, and rebases restored effects instead of replaying old flights', async () => {
  const s=setup();const now=s.clock.now();
  const platform=record('platform',{p:[10,0,0],motion:{from:{p:[0,0,0],ry:0},to:{p:[10,0,0],ry:0},t0:now-500,dur:1000,curve:'linear',apex:0}});
  s.w.setEnv({...emptyObjects('example'),objects:[platform]},['platform']);
  s.w.putToken({...s.w.token('t-rin')!,p:[10,1,0],carrier:{kind:'object',id:'platform',offset:[0,1,0],ry:0},effects:[{id:'e1',block:{type:'code',effect:'contour'},color:'#ffffff',t0:now-2000,seed:1,ability:'reaction-defense',name:'Protection',by:'t-rin',ends:{left:1,of:1}}]});
  const started=await s.act('start');assert.ok(started.ok);
  s.clock.advance(60_000);
  s.w.putToken({...s.w.token('t-rin')!,p:[10,1,0]});
  const reset=await s.act('reset');assert.ok(reset.ok);
  assert.deepEqual(s.w.object('platform')!.p,[5,0,0]);assert.equal(s.w.object('platform')!.motion,undefined);
  assert.deepEqual(s.w.token('t-rin')!.p,[5,1,0]);
  assert.equal(s.w.token('t-rin')!.effects![0].t0,s.clock.now()-2000);
});

test('an active persisted status from an interrupted server loads paused without opening a new chronicle', async () => {
  const s=setup();await s.act('start');s.play.close();
  const file=path.join(s.root,'.runtime','play-sessions','example.json');
  const raw=JSON.parse(fs.readFileSync(file,'utf8'));raw.status.active=true;raw.status.stoppedAt=null;
  fs.writeFileSync(file,JSON.stringify(raw));
  const count=fs.readdirSync(path.join(s.root,'chronicle')).length;
  const resumed=openPlaySessions(s.options);
  assert.equal(resumed.status().active,false);assert.equal(resumed.status().hasStart,true);
  assert.equal(fs.readdirSync(path.join(s.root,'chronicle')).length,count);
});

test('starting or resetting a session discards round-undo caches from the previous gameplay history', async () => {
  for(const action of ['start','reset'] as const) {
    const s=setup();s.w.setTurn({round:2});
    if(action==='reset') await s.act('start');
    s.w.putChar({...s.w.char('rin')!,conditions:[{id:'poisoned',n:null,rounds:{left:1,of:1}}]});
    s.w.putToken({...s.w.token('t-rin')!,effects:[{id:'expired',block:{type:'code',effect:'contour'},color:'#ffffff',t0:s.clock.now(),seed:1,ability:'reaction-defense',name:'Trial effect',by:'t-rin',ends:{left:1,of:1}}]});
    const env:OpEnv={now:s.clock.now,newId:()=> 'generated',random:()=>0.5,hooks:HOOKS};
    tickCharConditions(s.w,{round:2},{round:3},env);tickEffects(s.w,{round:2},{round:3},env);s.w.setTurn({round:3});
    assert.deepEqual(s.w.char('rin')!.conditions,[]);assert.equal(s.w.token('t-rin')!.effects,undefined);
    const r=await s.act(action);assert.ok(r.ok);
    const from=action==='start'?3:2;
    tickCharConditions(s.w,{round:from},{round:from-1},env);tickEffects(s.w,{round:from},{round:from-1},env);
    assert.deepEqual(s.w.char('rin')!.conditions,[],action);
    assert.equal(s.w.token('t-rin')!.effects,undefined,action);
    s.play.close();
  }
});

test('a scene switch while recording hands the session over and the next scene records on at once', async () => {
  const s=setup();
  assert.equal(s.play.leave('harbour','Погоня'),false,'nothing to hand over while not recording');
  await s.act('start');
  assert.equal(s.play.leave('harbour','Погоня'),true);
  // a page that drops while the server closes still writes into this file
  s.play.append({kind:'disconnect',role:'gm'},{role:'gm'});
  s.play.close();
  const carry=s.play.carried();
  assert.ok(carry);
  // the next server: a memory world names its scene 'example', so the scene's own name only shows in the title
  const next=openPlaySessions({...s.options,title:'Погоня'});
  assert.equal(await next.resume(carry!),true);
  assert.equal(next.status().active,true);
  assert.deepEqual([next.status().others,next.status().came],[undefined,undefined],'the same scene is no other one');
  const file=next.file()!;
  next.close();
  const lines=fs.readFileSync(file,'utf8').trim().split(/\r?\n/).map((l)=>JSON.parse(l));
  assert.equal(lines[0].session,carry!.session);
  assert.equal(lines[0].title,'Погоня');
  assert.equal(lines[0].part,2);
  assert.equal(lines[0].from,'example');
  const before=fs.readFileSync(carry!.file,'utf8').trim().split(/\r?\n/).map((l)=>JSON.parse(l));
  assert.deepEqual(before.slice(-3).map((l)=>l.kind),['scene:switch','disconnect','end']);
  assert.equal(before.at(-3).to,'harbour');
  assert.equal(lines[0].n,before.at(-1).n+1,'the next scene numbers on after the end line, no number twice');
});

const linesOf=(file: string)=>fs.readFileSync(file,'utf8').trim().split(/\r?\n/).map((l)=>JSON.parse(l));

test('a server that fell while recording: the next one goes on with the same session, and the start of the evening stays', async () => {
  const s=setup(); await s.act('start');
  const was=s.play.status();
  const first=s.play.file()!;
  s.w.putToken({...s.w.token('t-rin')!,p:[9,0,9]});
  s.play.close(true);
  const before=linesOf(first);
  assert.notEqual(before.at(-1).kind,'end');
  // the power went in the middle of a line
  fs.appendFileSync(first,'{"n":3,"at":');
  s.clock.advance(20*60_000);
  const next=openPlaySessions(s.options);
  assert.equal(next.status().active,false);
  const told=await next.goOn();
  assert.equal(told?.level,'info');
  assert.match(told!.text,/после перерыва в 20 мин/);
  assert.ok(s.logs.includes(told!.text),'the window of the server says it too');
  const now=next.status();
  assert.deepEqual([now.active,now.id,now.startedAt,now.stoppedAt],[true,was.id,was.startedAt,null]);
  const file=next.file()!;
  assert.notEqual(file,first);
  const [head,snap]=linesOf(file);
  assert.deepEqual([head.kind,head.session,head.part,head.n],['session',path.basename(first,'.jsonl'),2,before.at(-1).n+1]);
  assert.deepEqual([snap.kind,snap.tokens[0].p],['snapshot',[9,0,9]]);
  assert.equal((await next.control({role:'gm'},{action:'reset',rev:now.rev})).ok,true);
  assert.deepEqual(s.w.token('t-rin')!.p,[1,0,2],'back to the start of the evening, not to the fall');
  next.close();
});

/** What the scene harbour hands back when the table leaves it for example again. */
async function overHarbour(s: ReturnType<typeof setup>, play: ReturnType<typeof openPlaySessions>, during: (there: ReturnType<typeof openPlaySessions>) => Promise<void> | void = ()=>{}) {
  play.leave('harbour','Погоня');play.close();
  const w=Object.defineProperty(memoryWorld({chars:[s.char],env:emptyObjects('harbour')}),'scene',{value:'harbour'});
  const there=openPlaySessions({...s.options,scene:'harbour',title:'Погоня',world:w});
  assert.equal(await there.resume(play.carried()!),true);
  await during(there);
  assert.equal(there.leave('example','Зал'),true);
  there.close();
  return there.carried()!;
}

test('a session that comes back to the scene it began on returns to its start, not to the moment it came back', async () => {
  const s=setup();
  const back: Array<[number,number]>=[];
  const options={...s.options,journal:{began:()=>{},takeBack:(from: number,to: number)=>void back.push([from,to])}};
  const first=openPlaySessions(options);
  await first.control({role:'gm'},{action:'start',rev:first.status().rev});
  const was=first.status();
  s.w.putToken({...s.w.token('t-rin')!,p:[8,0,8]});
  s.clock.advance(60_000);
  const carry=await overHarbour(s,first,(there)=>{
    assert.equal(there.status().startedAt,s.clock.now(),'a scene the session did not begin on: its start is the coming there');
    assert.deepEqual([there.status().others,there.status().came],[['example'],true]);
    s.clock.advance(60_000);});
  const again=openPlaySessions(options);
  assert.equal(await again.resume(carry),true);
  assert.equal(again.status().startedAt,was.startedAt);
  assert.deepEqual([again.status().others,again.status().came],[['harbour'],undefined]);
  const [,snap]=linesOf(again.file()!);
  assert.deepEqual([snap.kind,snap.tokens[0].p],['snapshot',[8,0,8]],'the replay of this part begins with the table as it is');
  // the file keeps it over a restart too
  again.close();
  const later=openPlaySessions(options);
  assert.equal((await later.control({role:'gm'},{action:'reset',rev:later.status().rev})).ok,true);
  assert.deepEqual(s.w.token('t-rin')!.p,[1,0,2]);
  assert.deepEqual(back,[[was.startedAt,s.clock.now()]],'the journal goes back as far as the table does');
});

/** The sessions of the scene `id`, whose world is its own. */
const sessionsOf=(s: ReturnType<typeof setup>,id: string,more: object={})=>openPlaySessions({
  ...s.options,scene:id,world:Object.defineProperty(memoryWorld({chars:[s.char],env:emptyObjects(id)}),'scene',{value:id}),titleOf:(x: string)=>({hall:'Зал',attic:'Чердак',cellar:'Погреб',vault:'Зал'} as Record<string,string>)[x]??null,...more,
});

test('every scene of the session is told of the others, as they are called now, also of those the table went to after it', async () => {
  const s=setup();
  let at=sessionsOf(s,'hall');
  await at.control({role:'gm'},{action:'start',rev:at.status().rev});
  for(const [id,others] of [['attic',['Зал']],['cellar',['Зал','Чердак']],['vault',['Зал','Чердак','Погреб']]] as const) {
    s.clock.advance(60_000);
    at.leave(id,id);at.close();
    const carry=at.carried()!;
    at=sessionsOf(s,id);
    assert.equal(await at.resume(carry),true);
    assert.deepEqual(at.status().others,others,'a namesake of the scene is another one');
  }
  await at.control({role:'gm'},{action:'stop',rev:at.status().rev});
  at.close();
  assert.deepEqual(sessionsOf(s,'hall').status().others,['Чердак','Погреб','Зал'],'the evening is over, and the GM looks in on the first scene');
  const titleOf=(x: string)=>(x==='attic'?null:x==='cellar'?'Тайник':'Зал');
  assert.deepEqual(sessionsOf(s,'hall',{titleOf}).status().others,['Тайник','Зал'],'one was removed since, another has a new name');
  const anew=sessionsOf(s,'hall');
  await anew.control({role:'gm'},{action:'start',rev:anew.status().rev});
  assert.equal(anew.status().others,undefined,'a session of its own');
  anew.close();
  assert.deepEqual(sessionsOf(s,'attic').status().others,['Зал','Погреб','Зал'],'the scenes of the other evening');
});

test('a start whose file names scenes as an earlier version did, or holds nonsense there, reads as any other', async () => {
  const s=setup();await s.act('start');await s.act('stop');s.play.close();
  const file=startOfSession(s.root,'example');
  const stored=JSON.parse(fs.readFileSync(file,'utf8'));
  for(const [others,came,awaited] of [[['Зал'],true,undefined],[7,'yes','rin'],[{},0,[1,null]]] as const) {
    fs.writeFileSync(file,JSON.stringify({...stored,status:{...stored.status,others,came},...(awaited===undefined?{}:{awaited})}));
    const {hasStart,others:told,came:arrived}=openPlaySessions(s.options).status();
    assert.deepEqual([hasStart,told,arrived],[true,undefined,came===true?true:undefined]);
  }
  fs.writeFileSync(path.join(path.dirname(file),'_scenes.json'),'{"sessions":[{"session":4},null]}');
  assert.equal(openPlaySessions(s.options).status().others,undefined);
});

/** The fog of a 3D scene as the session asks it: `keys` are what the scout has explored. */
function fogged(s: ReturnType<typeof setup>) {
  const state={on:true,keys:[1,2,3],broken:false};
  const back: Array<{at:number;keys:number[]|null}>=[];
  const bytes=()=>encodeFog({cellsId:'c',chars:[{id:'rin',explored:Float64Array.from(state.keys),met:[],ghosts:[]}]});
  const dir=path.dirname(startOfSession(s.root,'example'));
  const notices: string[]=[];
  const options={
    ...s.options,fog:{on:()=>state.on,memory:async()=>(state.broken?null:bytes())},notice:(n: Notice)=>void notices.push(n.text),
    resync:(b: {at:number;explored:FogFile|null}|null)=>{if(b) back.push({at:b.at,keys:b.explored===null?null:[...b.explored.chars[0].explored]});},
  };
  const files=()=>fs.readdirSync(dir).filter(x=>x.endsWith('.bin')).sort();
  const keysIn=(name: string)=>[...decodeFog(new Uint8Array(fs.readFileSync(path.join(dir,name)))).chars[0].explored];
  const act=(p: ReturnType<typeof openPlaySessions>,action: 'start'|'stop'|'reset')=>p.control({role:'gm'},{action,rev:p.status().rev});
  return {state,back,dir,notices,options,files,keysIn,act};
}

test('what was explored goes with the start: a return brings it, the copy before it has what there was then', async () => {
  const s=setup(),f=fogged(s);
  let play=openPlaySessions(f.options);
  await f.act(play,'start');
  assert.equal(play.status().fogStays,undefined);
  const [first]=f.files();
  assert.match(first,/^example\.fog-[0-9a-f]{16}\.bin$/);
  f.state.keys=[1,2,3,4,5];
  // over a restart of the server as well
  play.close();play=openPlaySessions(f.options);
  const rev=play.status().rev;
  assert.equal((await f.act(play,'reset')).ok,true);
  assert.deepEqual(f.back.map(x=>x.keys),[[1,2,3]]);
  assert.deepEqual(f.files(),[`before-reset-example-${rev}.fog.bin`,first]);
  assert.deepEqual(f.keysIn(f.files()[0]),[1,2,3,4,5]);
  // a new start has its own, and the one before goes; the copies go with theirs
  f.state.keys=[7];
  await f.act(play,'start');
  assert.deepEqual(f.keysIn(f.files()[1]),[7]);
  assert.equal(f.files().length,2);
  assert.deepEqual(filesOfSession(s.root,'example').map(x=>path.basename(x)).sort(),[...f.files(),`before-reset-example-${rev}.json`,'example.json'].sort());
  for(let i=0;i<7;i++) {s.clock.advance(1000);assert.equal((await f.act(play,'reset')).ok,true);}
  const twins=f.files().filter(x=>x.startsWith('before-reset-')).map(x=>x.replace('.fog.bin','.json')).sort();
  assert.deepEqual(twins,fs.readdirSync(f.dir).filter(x=>/^before-reset-.*\.json$/.test(x)).sort());
  assert.equal(twins.length,5);
});

test('a start without what was explored leaves the fog as it is, and the GM is told before and after', async () => {
  const s=setup(),f=fogged(s);
  // of an earlier version
  const old=openPlaySessions(s.options);
  await f.act(old,'start');await f.act(old,'stop');old.close();
  let play=openPlaySessions(f.options);
  assert.equal(play.status().fogStays,true);
  f.state.on=false;
  assert.equal(play.status().fogStays,undefined,'there is no fog to speak of');
  f.state.on=true;
  assert.equal((await f.act(play,'reset')).ok,true);
  assert.deepEqual(f.back.map(x=>x.keys),[null]);
  assert.deepEqual(f.files(),[]);
  // it could not be taken
  f.state.broken=true;
  assert.equal((await f.act(play,'start')).ok,true);
  assert.equal(play.status().fogStays,true);
  assert.match(f.notices.at(-1)!,/не сохранено с началом сессии: «Вернуть к началу» оставит его как есть/);
  f.state.broken=false;
  // it was there and was changed by another program
  await f.act(play,'stop');await f.act(play,'start');
  assert.equal(play.status().fogStays,undefined);
  fs.writeFileSync(path.join(f.dir,f.files()[0]),'other');
  assert.equal((await f.act(play,'reset')).ok,true);
  assert.equal(f.back.at(-1)!.keys,null);
  assert.match(f.notices.at(-1)!,/Разведанное в тумане войны осталось как есть/);
  // another start of the server sees it before the question
  play.close();
  play=openPlaySessions(f.options);
  assert.equal(play.status().fogStays,true);
  // it is gone
  await f.act(play,'start');
  play.close();
  fs.rmSync(path.join(f.dir,f.files()[0]));
  play=openPlaySessions(f.options);
  assert.deepEqual([play.status().hasStart,play.status().fogStays],[true,true]);
});

test('a server that falls between the table and the fog of a return finishes it at the next start', async () => {
  const s=setup(),f=fogged(s);
  const file=startOfSession(s.root,'example');
  const marked=()=>JSON.parse(fs.readFileSync(file,'utf8')).returning===true;
  let fell='';
  let stuck=false;
  const options={...f.options,known:{stuck:()=>stuck,flush:async()=>{await new Promise(r=>setImmediate(r));fell=fs.readFileSync(file,'utf8');}}};
  let play=openPlaySessions(options);
  await f.act(play,'start');
  assert.equal(await play.finishReturn(),null);
  assert.equal((await f.act(play,'reset')).ok,true);
  assert.equal(JSON.parse(fell).returning,true,'the file says so until the fog is on the disk');
  assert.equal(marked(),false);
  play.close();
  // what the disk had as the server fell
  fs.writeFileSync(file,fell);
  f.back.length=0;
  play=openPlaySessions(options);
  assert.equal(marked(),true,'the start of a server alone does not take it off');
  const word=(await play.finishReturn())!.text;
  assert.match(word,/Разведанное уже как в начале сессии, а фигурки, хиты и журнал могли остаться как в конце\. Нажмите «Вернуть к началу» ещё раз/);
  assert.deepEqual(f.back.map(x=>x.keys),[[1,2,3]]);
  assert.equal(marked(),false);
  // nobody was there to hear it: every start says it, and brings back nothing more
  play.close();
  play=openPlaySessions(options);
  assert.equal((await play.finishReturn())!.text,word);
  assert.equal(f.back.length,1);
  play.heard();
  assert.equal(await play.finishReturn(),null);
  play.close();
  play=openPlaySessions(options);
  assert.equal(await play.finishReturn(),null);
  // the next thing done with the session says that it is known; without what was explored at the start the word is another
  fs.writeFileSync(file,JSON.stringify({...JSON.parse(fell),explored:undefined}));
  play=openPlaySessions(options);
  assert.match((await play.finishReturn())!.text,/Туман войны остался как в конце: разведанное не сохранено с её началом\. Нажмите/);
  assert.equal(f.back.at(-1)!.keys,null);
  assert.equal((await f.act(play,'start')).ok,true);
  assert.equal(await play.finishReturn(),null);
  // the disk does not take what they know: the mark stays, also over a server that closes
  stuck=true;
  const no=await f.act(play,'reset');
  assert.match(no.ok?'':no.msg??'',/Стол вернулся к началу, но записано на диск не всё/);
  assert.equal(marked(),true);
  play.close();
  assert.equal(marked(),true);
  stuck=false;
  // the return was done, so what came after it is not to be returned away: also at a start after that, and with a new session begun
  const lost=/Сам возврат был закончен, но что они разведали после него, потеряно\. Проверьте фигурки, хиты и журнал\.$/;
  play=openPlaySessions(options);
  assert.match((await play.finishReturn())!.text,lost);
  assert.equal(marked(),false);
  play.close();
  play=openPlaySessions(options);
  assert.match((await play.finishReturn())!.text,lost);
  play.heard();
  stuck=true;
  assert.equal((await f.act(play,'reset')).ok,false);
  f.state.keys=[8,9];
  assert.equal((await f.act(play,'start')).ok,true);
  assert.equal(marked(),true);
  play.close(true);
  stuck=false;
  play=openPlaySessions(options);
  assert.match((await play.finishReturn())!.text,lost);
  assert.deepEqual(f.back.at(-1)!.keys,[8,9],'as at the start of the session that goes on');
  // one more return that falls in its middle is a cut one again
  assert.equal((await f.act(play,'reset')).ok,true);
  assert.deepEqual([JSON.parse(fell).returning,JSON.parse(fell).late],[true,undefined]);
  // one that breaks off halfway while the server goes on leaves no mark
  const broken=openPlaySessions({...options,resync:()=>{throw new Error('worker');}});
  assert.equal((await f.act(broken,'reset')).ok,false);
  assert.equal(marked(),false);
});

test('what was explored is of the start that stays: over a return to the scene; and goes with the size of the map', async () => {
  const s=setup(),f=fogged(s);
  const first=openPlaySessions(f.options);
  await f.act(first,'start');
  const kept=f.files();
  f.state.keys=[9];
  const carry=await overHarbour(s,first);
  const again=openPlaySessions(f.options);
  await again.resume(carry);
  assert.deepEqual(f.files().filter(x=>x.startsWith('example.')),kept);
  again.fit({...stretch(1,1),anew:true});
  assert.equal(again.status().fogStays,true);
  assert.equal((await f.act(again,'reset')).ok,true);
  assert.equal(f.back.at(-1)!.keys,null);
});

test('without a copy of what was explored nothing is returned, as without the copy of the table', async () => {
  const s=setup(),f=fogged(s);
  const play=openPlaySessions(f.options);
  await f.act(play,'start');
  s.w.putToken({...s.w.token('t-rin')!,p:[8,0,8]});
  // a folder stands where the copy would go
  fs.mkdirSync(path.join(f.dir,`before-reset-example-${play.status().rev}.fog.bin`,'x'),{recursive:true});
  assert.equal((await f.act(play,'reset')).ok,false);
  assert.deepEqual(s.w.token('t-rin')!.p,[8,0,8]);
  assert.deepEqual([play.status().active,f.back.length],[true,0]);
});

test('another session that comes to the scene brings a start of its own', async () => {
  const s=setup(); await s.act('start');
  s.w.putToken({...s.w.token('t-rin')!,p:[8,0,8]});
  s.clock.advance(60_000);
  const carry=await overHarbour(s,s.play,async (there)=>{
    for(const action of ['stop','start'] as const) assert.ok((await there.control({role:'gm'},{action,rev:there.status().rev})).ok);
  });
  const again=openPlaySessions(s.options);
  assert.equal(await again.resume(carry),true);
  assert.equal(again.status().startedAt,s.clock.now());
  assert.ok((await again.control({role:'gm'},{action:'reset',rev:again.status().rev})).ok);
  assert.deepEqual(s.w.token('t-rin')!.p,[8,0,8]);
});

test('lines another scene could not record keep the journal whole at a return to the start on this one', async (t) => {
  const s=setup();
  let back=0;
  const options={...s.options,journal:{began:()=>{},takeBack:()=>{back++;}}};
  const first=openPlaySessions(options);
  await first.control({role:'gm'},{action:'start',rev:first.status().rev});
  const carry=await overHarbour(s,first,(there)=>{
    const full=t.mock.method(fs,'writeSync',()=>{throw Object.assign(new Error('full'),{code:'ENOSPC'});});
    there.append({kind:'connect',role:'gm'},{role:'gm'});
    full.mock.restore();
    there.append({kind:'mark',p:[1,0,0],look:false},{role:'gm'});
  });
  const again=openPlaySessions(options);
  assert.equal(await again.resume(carry),true);
  assert.ok((await again.control({role:'gm'},{action:'reset',rev:again.status().rev})).ok);
  assert.equal(back,0,'the journal may be the only place that has a line');
});

/** The clock set back by a day. */
const BACK=-86_400_000;

test('the recording does not go on by itself after a stop, a close in order, a long time, or another record made since', async () => {
  const again=async (o: {stop?:boolean;fell?:boolean;after?:number;other?:boolean})=>{
    const s=setup(); await s.act('start');
    if(o.stop) await s.act('stop');
    s.play.close(o.fell);
    if(o.other) {
      s.clock.advance(1000);
      fs.writeFileSync(path.join(s.root,'chronicle','2099-01-01-1.jsonl'),JSON.stringify({n:1,at:s.clock.now(),kind:'session',session:'2099-01-01-1',scene:'other',part:1,started:'2099-01-01T00:00:00Z'})+'\n');
    }
    s.clock.advance(o.after??1000);
    const next=openPlaySessions(s.options);
    const told=await next.goOn();
    const on=told?.level==='info';
    assert.equal(told?.level==='error',o.after===BACK,'a refusal the GM cannot guess is told');
    if(o.after===BACK) assert.match(told!.text,/Проверьте часы/);
    assert.equal(next.status().active,on);
    assert.equal(JSON.parse(fs.readFileSync(path.join(s.root,'.runtime','play-sessions','example.json'),'utf8')).status.active,on);
    next.close();
    return on;
  };
  assert.equal(await again({fell:true}),true);
  assert.equal(await again({fell:true,after:GO_ON_MS+1}),false,'the next evening is another session');
  assert.equal(await again({fell:true,after:-60_000}),true,'a clock put right by a minute');
  assert.equal(await again({fell:true,after:BACK}),false,'a clock set back: nobody knows how old the record is');
  assert.equal(await again({fell:false}),false,'closed in order');
  assert.equal(await again({fell:true,stop:true}),false,'stopped by the GM');
  assert.equal(await again({fell:true,other:true}),false,'the evening went on in another record');
});

test('a recording begun after the clock was set back goes on after a fall, whatever stands ahead of the clock', async () => {
  for(const back of [-6*60_000,BACK]) for(const ended of [false,true]) {
    const s=setup(); await s.act('start');
    s.play.append({kind:'mark',p:[1,0,0],look:false},{role:'gm'});
    s.play.close(!ended);
    s.clock.advance(back);
    let play=openPlaySessions(s.options);
    const told=await play.goOn();
    assert.equal(told?.level,ended?undefined:'error');
    s.clock.advance(1000);
    assert.equal((await play.control({role:'gm'},{action:'start',rev:play.status().rev})).ok,true);
    const file=path.basename(play.file()!,'.jsonl');
    play.close(true);
    s.clock.advance(60_000);
    play=openPlaySessions(s.options);
    assert.equal((await play.goOn())?.level,'info',`${back} ${ended}`);
    assert.equal(linesOf(play.file()!)[0].session,file,'the one begun last, not the one with the latest line');
    // and once more: its second part stands among them now
    play.close(true);
    s.clock.advance(60_000);
    play=openPlaySessions(s.options);
    assert.equal((await play.goOn())?.level,'info');
    play.close();
  }
});

test('the state file of a server that did not name its record: the newest one goes on, as it did', async () => {
  const s=setup(); await s.act('start'); s.play.close(true);
  const file=path.join(s.root,'.runtime','play-sessions','example.json');
  const {record:named,...old}=JSON.parse(fs.readFileSync(file,'utf8'));
  assert.deepEqual(named.ahead,[]);
  for(const v of [old,{...old,record:'x'},{...old,record:{session:1}}]) {
    fs.writeFileSync(file,JSON.stringify(v));
    s.clock.advance(1000);
    const next=openPlaySessions(s.options);
    assert.equal((await next.goOn())?.level,'info');
    next.close(true);
  }
});

test('a server that falls again before the recording went on leaves it to the next one', async () => {
  const s=setup(); await s.act('start');
  s.play.close(true);
  // this one read the file and got no further
  openPlaySessions(s.options);
  const next=openPlaySessions(s.options);
  assert.equal((await next.goOn())?.level,'info');
  next.close();
});

test('a session handed over that cannot go on here leaves no mark of a recording behind', async () => {
  const s=setup(); await s.act('start');
  s.play.close(true);
  const next=openPlaySessions({...s.options,chronicle:{maxFiles:1}});
  assert.equal(await next.resume({session:'2026-01-01-1',file:'x',part:1,n:1,scene:'other'}),false);
  assert.equal(JSON.parse(fs.readFileSync(path.join(s.root,'.runtime','play-sessions','example.json'),'utf8')).status.active,false);
  next.close();
});

test('a scene changed right after the recording went on takes the word of it along; later or with a session the GM began himself it does not', async () => {
  const go=async (wait: number,...end: ReadonlyArray<'stop'|'reset'>)=>{
    const s=setup(); await s.act('start'); s.play.close(true);
    const next=openPlaySessions(s.options);
    const told=await next.goOn();
    if(end.length) for(const action of [...end,'start'] as const) assert.ok((await next.control({role:'gm'},{action,rev:next.status().rev})).ok);
    s.clock.advance(wait);
    next.leave('harbour','Гавань'); next.close();
    const news=next.carried()!.news;
    if(news!==undefined) assert.equal(news,told!.text);
    return news!==undefined;
  };
  assert.deepEqual([await go(1000),await go(10*60_000),await go(1000,'stop'),await go(1000,'reset')],[true,false,false,false]);
});

test('a recording that cannot go on after a fall says so to the GM', async () => {
  const s=setup(); await s.act('start');
  s.play.close(true);
  const next=openPlaySessions({...s.options,chronicle:{maxFiles:1}});
  const told=await next.goOn();
  assert.equal(told?.level,'error');
  assert.match(told!.text,/Начните её снова/);
  assert.equal(next.status().active,false);
  next.close();
});

test('the session line carries the campaign session number the GM set', async () => {
  const s=setup();
  s.w.setCampaign({...s.w.campaign,session:4});
  await s.act('start');
  const file=s.play.file()!;
  s.play.close();
  const head=JSON.parse(fs.readFileSync(file,'utf8').split(/\r?\n/)[0]);
  assert.equal(head.campaign,4);
  assert.equal(head.scene,'example');
});

test('the second line of a recording is a snapshot of the table: figurines, their hit points and the round', async () => {
  const s=setup();
  s.w.setTurn({round:3});
  await s.act('start');
  const file=s.play.file()!;
  s.play.close();
  const lines=fs.readFileSync(file,'utf8').trim().split(/\r?\n/).map((l)=>JSON.parse(l));
  assert.deepEqual(lines.map((l)=>l.kind).slice(0,2),['session','snapshot']);
  const snap=lines[1];
  assert.equal(snap.round,3);
  assert.deepEqual(snap.tokens,[{token:'t-rin',char:'rin',name:'Персонаж rin',p:[1,0,2],ry:0,hidden:false,label:null}]);
  assert.deepEqual(snap.chars,[{char:'rin',name:'Персонаж rin',hp:12,hpMax:15,hpTemp:2}]);
  // the next scene's part starts with its own snapshot too
  assert.equal(snap.n,2);
});

test('a start that cannot write its state keeps the starting point and the file', async (t) => {
  const s=setup();
  await s.act('start');await s.act('stop');
  const at=path.join(s.root,'.runtime','play-sessions','example.json');
  const before=fs.readFileSync(at,'utf8');
  const log:string[]=[];
  const held=t.mock.method(fs,'renameSync',()=>{throw Object.assign(new Error('busy'),{code:'EBUSY'});});
  const again=openPlaySessions({...s.options,log:(l:string)=>log.push(l)});
  held.mock.restore();
  assert.equal(again.status().hasStart,true);
  assert.equal(fs.readFileSync(at,'utf8'),before);
  assert.ok(log.some(l=>/точка начала на месте/.test(l)));
  const r=await again.control({role:'gm'},{action:'reset',rev:again.status().rev});
  assert.equal(r.ok,true);
});

test('a state file somebody holds for a moment at the start is waited for', async (t) => {
  const s=setup();
  await s.act('start');await s.act('stop');
  const real=fs.readFileSync;
  let held=2;
  const m=t.mock.method(fs,'readFileSync',((...a:Parameters<typeof fs.readFileSync>)=>{
    if(String(a[0]).endsWith('example.json')&&held-->0) throw Object.assign(new Error('busy'),{code:'EBUSY'});
    return real(...a);
  }) as typeof fs.readFileSync);
  const again=openPlaySessions(s.options);
  m.mock.restore();
  assert.equal(again.status().hasStart,true);
});

test('a recording the disk does not take is told to the GM and stands in the status until lines are written again', async (t) => {
  const s=setup();
  const notices:string[]=[];
  let changed=0;
  const play=openPlaySessions({...s.options,notice:n=>notices.push(n.text),changed:()=>changed++});
  await play.control({role:'gm'},{action:'start',rev:play.status().rev});
  assert.equal(play.status().trouble,undefined);
  const full=t.mock.method(fs,'writeSync',()=>{throw Object.assign(new Error('full'),{code:'ENOSPC'});});
  play.append({kind:'connect',role:'gm'},{role:'gm'});
  play.append({kind:'mark',p:[0,0,0],look:false},{role:'gm'});
  full.mock.restore();
  assert.deepEqual(play.status().trouble,{stopped:false,why:'нет места на диске'});
  assert.equal(play.status().active,true);
  assert.equal(notices.length,1);
  assert.match(notices[0],/не записываются: нет места на диске/);
  play.append({kind:'mark',p:[1,0,0],look:false},{role:'gm'});
  assert.equal(play.status().trouble,undefined);
  assert.equal(changed,2);
  play.close();
});

test('a broken start of the evening is kept beside under its own name, and the GM is told', async () => {
  const s=setup();await s.act('start');s.play.close();
  const dir=path.join(s.root,'.runtime','play-sessions');
  const file=path.join(dir,'example.json');
  // cut off by a power cut halfway through
  const whole=fs.readFileSync(file,'utf8');
  const broken=whole.slice(0,Math.floor(whole.length/2));
  fs.writeFileSync(file,broken);
  const notices: Array<{level:string;text:string}>=[];
  const lines: string[]=[];
  const reopened=openPlaySessions({...s.options,log:(l:string)=>lines.push(l),notice:(n)=>notices.push(n)});
  assert.equal(reopened.status().hasStart,false);
  // the page that connects later finds it in the list of files
  assert.match(reopened.problems()[0]?.issues[0].msg ?? '',/Точка начала вечера не прочитана/);
  // a new start writes the file anew: the broken one must not go with it
  assert.equal((await reopened.control({role:'gm'},{action:'start',rev:reopened.status().rev})).ok,true);
  reopened.close();
  const kept=fs.readdirSync(dir).filter((n)=>/^example\.corrupt(-\d+)?\.json$/.test(n));
  assert.equal(kept.length,1,`kept: ${fs.readdirSync(dir).join(', ')}`);
  assert.equal(fs.readFileSync(path.join(dir,kept[0]),'utf8'),broken);
  assert.equal(notices.length,1);
  assert.equal(notices[0].level,'error');
  assert.deepEqual(reopened.problems(),[],'the new start took its place');
  assert.match(notices[0].text,new RegExp(kept[0].replace('.','\.')));
  // a second start does not copy the same broken bytes again, and the copy is not taken for a recovery copy
  openPlaySessions({...s.options,notice:(n)=>notices.push(n)}).close();
  assert.equal(fs.readdirSync(dir).filter((n)=>n.includes('corrupt')).length,1);
});

test('a session that did not reach its record in full keeps its journal at a return to the start, also after a restart; the next one is whole again', async (t) => {
  const s=setup();
  const back:number[]=[];
  const open=()=>openPlaySessions({...s.options,journal:{began:()=>{},takeBack:(from)=>void back.push(from)}});
  const act=async(p:ReturnType<typeof open>,action:'start'|'stop'|'reset')=>{s.clock.advance(1_000);assert.equal((await p.control({role:'gm'},{action,rev:p.status().rev})).ok,true);};
  let play=open();
  await act(play,'start');
  const full=t.mock.method(fs,'writeSync',()=>{throw Object.assign(new Error('full'),{code:'ENOSPC'});});
  play.append({kind:'connect',role:'gm'},{role:'gm'});
  full.mock.restore();
  play.append({kind:'mark',p:[1,0,0],look:false},{role:'gm'});
  // the server falls: nothing is closed
  play=open();
  await act(play,'reset');
  assert.deepEqual(back,[],'the journal may be the only place that has a line');
  assert.equal('lossy' in play.status(),false,'the page is told of trouble by `trouble`');
  play.close();play=open();
  await act(play,'reset');
  assert.deepEqual(back,[],'nor after a stop');
  await act(play,'start');play.close();play=open();
  await act(play,'reset');
  assert.equal(back.length,1);
});

test('a return to the start after a fall takes back the lines before it and after it; what did not reach the record is remembered over two falls', async (t) => {
  const s=setup();
  const back:Array<[number,number]>=[];
  const options={...s.options,journal:{began:()=>{},takeBack:(from:number,to:number)=>void back.push([from,to])}};
  const act=async(p:ReturnType<typeof openPlaySessions>,action:'start'|'reset')=>{s.clock.advance(1_000);assert.equal((await p.control({role:'gm'},{action,rev:p.status().rev})).ok,true);};
  const fall=async(p:ReturnType<typeof openPlaySessions>)=>{p.close(true);s.clock.advance(60_000);const next=openPlaySessions(options);assert.equal((await next.goOn())?.level,'info');return next;};
  let play=openPlaySessions(options);
  await act(play,'start');
  const from=play.status().startedAt!;
  play=await fall(play);
  await act(play,'reset');
  assert.deepEqual(back,[[from,s.clock.now()]],'one span over the fall');
  await act(play,'start');
  const full=t.mock.method(fs,'writeSync',()=>{throw Object.assign(new Error('full'),{code:'ENOSPC'});});
  play.append({kind:'connect',role:'gm'},{role:'gm'});
  full.mock.restore();
  play.append({kind:'mark',p:[1,0,0],look:false},{role:'gm'});
  play=await fall(await fall(play));
  await act(play,'reset');
  assert.equal(back.length,1);
  play.close();
});
