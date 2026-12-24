// A private gameplay checkpoint. Definitions and player-authored records never go into the restore payload.
import { normalizeLook } from '../shared/figure.ts';
import type { SchemaHooks } from '../shared/hooks.ts';
import { isId } from '../shared/ids.ts';
import { defaultCharacter } from '../shared/model.ts';
import type { Character, ObjectsFile, Settings, Token, TurnState, Vitals } from '../shared/model.ts';
import { basesOf, objectPoseAt, readerOf, tokenFeet } from '../shared/objects/carry.ts';
import { mechTraitOf } from '../shared/objects/mech.ts';
import { objectsToV2 } from '../shared/objects/to-v2.ts';
import { isPlainObject } from '../shared/checkers.ts';
import { READ_LEGACY, parseCharacterFile, parseObjectsFile, parseTableFile } from '../shared/validate.ts';
import type { FrameSource } from '../shared/sight/occluders.ts';
import { parseRelayState } from './relay.ts';
import type { RelayCheckpoint } from './relay.ts';
import { readWalls } from './walls.ts';
import type { WallsKept } from './walls.ts';
import type { World } from './world.ts';

type RuntimeChar = Pick<Character, 'id'|'vitals'|'conditions'|'deathSaves'>;
function restoreVitals(current:Vitals,before:Vitals):Vitals {
  const counters=current.counters.map(c=>{
    const was=before.counters.find(x=>x.id===c.id);
    return was?{...c,cur:Math.max(0,c.max===null?was.cur:Math.min(c.max,was.cur))}:c;
  });
  return {...current,hp:before.hp,hpMax:before.hpMax,hpTemp:before.hpTemp,counters};
}
export interface SessionCheckpoint {
  v: 1; scene: string; at: number;
  chars: RuntimeChar[]; tokens: Token[]; turn: TurnState|null; objects: ObjectsFile; settings: Settings; relay: RelayCheckpoint;
  /** On a map with walls: the open doors and what was seen. */
  walls?: WallsKept;
}

/** Why a snapshot does not fit the table, in words for the GM. */
export class CheckpointError extends Error {}

/** Freeze moving objects and paths at one server moment. Carriers remain attached, with their sampled positions. */
export function captureCheckpoint(w: World, relay: RelayCheckpoint, now: number, frames: FrameSource|null): SessionCheckpoint {
  const source = readerOf(w.env, w.tokens(), basesOf(frames));
  const tokens = [...w.tokens()].map(given => {
    const t = structuredClone(given);
    const feet = tokenFeet(source, t.id, now);
    if (feet) { t.p = feet.o; t.ry = feet.ry; if (feet.up) t.up=feet.up; else delete t.up; }
    delete t.path; delete t.act;
    return t;
  });
  const objects = structuredClone(w.env);
  objects.undo=[]; objects.redo=[];
  for (const o of objects.objects) {
    const pose=objectPoseAt(source,o,now);
    if (pose) {o.p=pose.p;o.ry=pose.ry;}
    // A flight whose landing carrier has not been reached is frozen in the air, rather than snapping into its hand.
    if (o.motion && now<o.motion.t0+o.motion.dur) delete o.carrier;
    delete o.motion;
    const mech=mechTraitOf(o);
    if (mech) mech.state={v:mech.state.v,from:mech.state.v,since:now};
  }
  return structuredClone({v:1,scene:w.scene,at:now,chars:[...w.chars()].map(c=>({id:c.id,vitals:c.vitals,conditions:c.conditions,deathSaves:c.deathSaves})),tokens,turn:w.turn,objects,settings:w.settings,relay});
}

/** Invalid or partially repaired data is not a restore point. Nothing is mutated here. */
export function checkedCheckpoint(raw: unknown, scene: string, hooks: SchemaHooks): SessionCheckpoint {
  if (!raw || typeof raw!=='object') throw new CheckpointError('снимок не читается');
  const s=raw as SessionCheckpoint;
  if(s.v!==1||s.scene!==scene||!Number.isSafeInteger(s.at)||s.at<0||!Array.isArray(s.chars)||s.chars.length>1000) throw new CheckpointError('неверный снимок сессии');
  const table=parseTableFile({scene,tokens:s.tokens,turn:s.turn},scene);
  // a snapshot taken before the record of version 2 holds the old one: the same migration as the file's
  const objects=parseObjectsFile(isPlainObject(s.objects)?objectsToV2(s.objects as unknown as Record<string,unknown>):s.objects,scene);
  const relay=parseRelayState(s.relay);
  if(!table.ok||table.warnings.length||!objects.ok||objects.warnings.length||!relay.ok||relay.warnings.length||!Array.isArray(s.relay.props)) throw new CheckpointError('снимок содержит повреждённое состояние мира');
  if(s.walls!==undefined&&(!isPlainObject(s.walls)||!readWalls(s.walls as unknown as Record<string,unknown>,scene).ok)) throw new CheckpointError('снимок содержит повреждённые двери и разведанное');
  const seen=new Set<string>();
  for(const c of s.chars) {
    if(!isId(c.id)||seen.has(c.id)) throw new CheckpointError('повтор или неверный персонаж снимка');
    seen.add(c.id);
    const checked=parseCharacterFile({...defaultCharacter(c.id,'pc','Снимок',null,normalizeLook({})),...c},c.id,hooks);
    if(!checked.ok||checked.warnings.length) throw new CheckpointError('повреждённые показатели персонажа в снимке');
  }
  for(const p of s.relay.props) if(!READ_LEGACY.prop(p,p?.to).ok) throw new CheckpointError('повреждённая ловушка в снимке');
  return structuredClone({...s,tokens:table.value.tokens,turn:table.value.turn??null,objects:objects.value,settings:relay.value.settings,relay:{...relay.value,props:s.relay.props}});
}

/** Moments of a table that stood still for `shift` ms: what lasts goes on from where it was. */
export function shiftClock(tokens: Token[], objects: ObjectsFile['objects'], shift: number): void {
  for(const t of tokens) if(t.effects) t.effects=t.effects.map(e=>({...e,t0:Math.max(0,e.t0+shift)}));
  for(const o of objects) {
    o.since=Math.max(0,o.since+shift);
    const mech=mechTraitOf(o);
    if(mech) mech.state={...mech.state,since:Math.max(0,mech.state.since+shift)};
  }
}

/** The figurines, the things and the round of a prepared restore take the place of those on the table. */
export function putLayout(w: World, fresh: {tokens:Token[];objects:ObjectsFile;turn:TurnState|null}): void {
  for(const t of w.tokens()) w.dropToken(t.id);
  for(const t of fresh.tokens) w.putToken(t);
  w.setEnv(fresh.objects,new Set([...w.objects(),...fresh.objects.objects].map(x=>x.id)));
  w.setTurn(fresh.turn);
}

/** Build and validate the whole restore against fresh definitions before the first write. */
export function prepareRestore(w: World, s: SessionCheckpoint, now: number, hooks: SchemaHooks): {chars:Character[];tokens:Token[];objects:ObjectsFile;turn:TurnState|null;settings:Settings;relay:RelayCheckpoint} {
  const chars: Character[]=[];
  for(const before of s.chars) {
    const current=w.char(before.id); if(!current) continue;
    const next={...current,vitals:restoreVitals(current.vitals,before.vitals),conditions:structuredClone(before.conditions),deathSaves:{...before.deathSaves}};
    // what the sheet was warned of before the restore stands in nobody's way: a model not chosen yet, a file gone
    const asIs=parseCharacterFile(current,current.id,hooks);
    const known=(asIs.ok?asIs.warnings:[]).map(i=>`${i.path} ${i.code}`);
    const read=parseCharacterFile(next,next.id,hooks);
    if(!read.ok||read.warnings.some(i=>!known.includes(`${i.path} ${i.code}`))) throw new CheckpointError(`лист «${current.name}» не принимает хиты и состояния из снимка`);
    chars.push(next);
  }
  const tokens=structuredClone(s.tokens.filter(t=>w.char(t.char)!==undefined));
  const tokenIds=new Set(tokens.map(t=>t.id));
  const objects=structuredClone(s.objects);
  objects.seq=w.env.seq+1;objects.undo=[];objects.redo=[];
  const objectIds=new Set(objects.objects.map(o=>o.id));
  const shift=now-s.at;
  shiftClock(tokens,objects.objects,shift);
  for(const t of tokens) {
    if(t.vitals!==null) t.vitals=restoreVitals(w.token(t.id)?.vitals??w.char(t.char)!.vitals,t.vitals);
    if(t.carrier&&!(t.carrier.kind==='object'?objectIds:tokenIds).has(t.carrier.id)) delete t.carrier;
    if(t.effects) t.effects=t.effects.filter(e=>tokenIds.has(e.by));
  }
  for(const o of objects.objects) {
    if(o.carrier&&!(o.carrier.kind==='object'?objectIds:tokenIds).has(o.carrier.id)) delete o.carrier;
    const origin=o.traits.origin;
    if(origin?.cast&&(!tokenIds.has(origin.cast.token)||(origin.cast.char!==null&&!w.char(origin.cast.char)))) {
      if(origin.by===''&&origin.ability===null) delete o.traits.origin; else o.traits.origin={...origin,cast:null};
    }
    const made=o.traits['jjk.made'];
    if(made&&!w.char(made.char)) delete o.traits['jjk.made'];
  }
  const relay=structuredClone(s.relay);
  for(const p of relay.props) p.keys=p.keys.map(([t,k])=>[Math.max(0,t+shift),k]);
  const table=parseTableFile({scene:w.scene,tokens,turn:s.turn},w.scene);
  const env=parseObjectsFile(objects,w.scene);
  if(!table.ok||table.warnings.length||!env.ok||env.warnings.length) throw new CheckpointError('снимок несовместим с текущим миром');
  return {chars,tokens:table.value.tokens,objects:env.value,turn:s.turn,settings:structuredClone(s.settings),relay};
}
