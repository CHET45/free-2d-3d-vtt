import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Snapshot } from '../shared/protocol.ts';
import { crate } from './objects-testkit.ts';
import { connectClient, fakeClock, GM_COOKIE, makeAbility, makeChar, makeToken, manualTimers, removeScratch, scratch, startTable, writeCampaign } from './testkit.ts';
import { PROTOCOL } from '../shared/protocol.ts';

after(removeScratch);

test('real GM controls gate disk logs, keep trial history, reset coherently, and survive reconnect/restart', async () => {
  const root=scratch('play-session-socket');
  const dir=path.join(root,'campaign');
  const clock=fakeClock();const timers=manualTimers();
  writeCampaign(dir,{chars:[makeChar('rin',{kind:'pc',unique:true,owner:'Мио',abilities:['spark'],class:'Разведчик',level:2,ceAbility:5,stats:[10,10,10,10,10,16],vitals:{hp:10,hpMax:10,hpTemp:0,counters:[{id:'ce',name:'ПЭ',cur:4,max:5,reset:'long',pinned:true}]}})],abilities:[makeAbility('spark')],table:{scene:'example',tokens:[makeToken('t-rin','rin')]}});
  let t=await startTable({campaignDir:dir,stateDir:path.join(root,'state'),clock:clock.now,timers});
  const clients=[];
  try {
    const gm=await connectClient(t.url,{role:'gm',protocol:PROTOCOL},{cookie:GM_COOKIE});
    const mio=await connectClient(t.url,{role:'player',name:'Мио',protocol:PROTOCOL});clients.push(gm,mio);
    assert.equal(gm.snapshot.playSession?.active,false);assert.equal(mio.snapshot.playSession,undefined);
    let status=gm.snapshot.playSession!;
    const control=async(action:'start'|'stop'|'reset')=>{
      const ack=await gm.request('session:control',{action,rev:status.rev});
      assert.ok(ack.ok,JSON.stringify(ack));status=ack.status;return ack;
    };
    await mio.request('say',{text:'Пробное сообщение',to:'all'});
    await mio.request('token:move',{id:'t-rin',p:[1,0,1],final:true});
    const trial=await mio.request('roll',{formula:'1d20',label:'Проба',vis:'all',char:'rin'});
    assert.ok(trial.ok);await mio.request('roll:landed',{id:trial.id});
    assert.equal(fs.existsSync(path.join(dir,'chronicle')),false);
    const denied=await mio.request('session:control',{action:'start',rev:status.rev});assert.ok(!denied.ok&&denied.code==='forbidden');
    const oldRev=status.rev;
    const added=await gm.request('object:set',{op:{kind:'add',items:[crate('Ящик',{p:[2,0,2],solid:false})]}});assert.ok(added.ok,JSON.stringify(added));
    const box=added.ids[0];
    await control('start');await mio.sync();clock.advance(1_000);
    assert.equal(status.hasStart,true);
    const startSnapshot=mio.all('snapshot').at(-1)![0] as Snapshot;
    assert.deepEqual(startSnapshot.journal.map(e=>e.kind==='say'?e.mark??e.kind:e.kind),['say','roll','session']);
    assert.equal(startSnapshot.playSession,undefined);
    const playingEpoch=startSnapshot.worldEpoch;
    assert.ok(playingEpoch);assert.notEqual(playingEpoch,gm.snapshot.worldEpoch);
    const stale=await gm.request('session:control',{action:'stop',rev:oldRev});assert.ok(!stale.ok&&stale.code==='stale');
    await mio.request('say',{text:'Игровая запись',to:'all'});
    await mio.request('token:move',{id:'t-rin',p:[8,0,8],final:true});
    const edited=await gm.request('char:patch',{id:'rin',set:{vitals:{hp:1},counters:[{op:'set',id:'ce',cur:0}],ops:[{op:'add',list:'pages',item:{id:'new-note',title:'Заметка',text:'Сохранить',vis:'gm'}},{op:'add',list:'items',item:{id:'new-item',name:'Новая вещь',qty:3,where:'bag',worn:false,note:'Сохранить инвентарь',bonuses:[],attack:null,ability:null,counter:null}}]}});assert.ok(edited.ok);
    const movedObject=await gm.request('object:set',{op:{kind:'patch',id:box,set:{p:[8,0,9]}}});assert.ok(movedObject.ok);
    // A pending roll must not turn into a post-reset history entry when its old deadline fires.
    const pending=await mio.request('roll',{formula:'1d20',label:'Поздний',vis:'all',char:'rin'});assert.ok(pending.ok);
    await control('reset');await mio.sync();timers.fire();await mio.sync();
    assert.equal(status.active,false);
    const reset=mio.all('snapshot').at(-1)![0] as Snapshot;
    assert.deepEqual(reset.table.tokens.find(x=>x.id==='t-rin')?.p,[1,0,1]);
    const restoredObject=reset.table.env?.objects.find(x=>x.id===box);
    assert.ok(restoredObject&&restoredObject.view!=='absent');assert.deepEqual(restoredObject.p,[2,0,2]);
    assert.deepEqual(reset.journal.map(e=>e.kind==='say'?e.mark??e.text:e.kind),['Пробное сообщение','roll','session']);
    assert.ok(reset.worldEpoch);assert.notEqual(reset.worldEpoch,playingEpoch);
    // Buffered gameplay from before reset cannot overwrite restored resources or move the restored world again.
    const lateMove=await mio.request('token:move',{id:'t-rin',p:[19,0,19],final:true,worldEpoch:playingEpoch});
    assert.ok(!lateMove.ok&&lateMove.code==='stale');
    const lateHp=await gm.request('char:patch',{id:'rin',set:{vitals:{hp:1}},worldEpoch:playingEpoch});
    assert.ok(!lateHp.ok&&lateHp.code==='stale');
    const lateObject=await gm.request('object:set',{op:{kind:'patch',id:box,set:{p:[19,0,19]}},worldEpoch:playingEpoch});
    assert.ok(!lateObject.ok&&lateObject.code==='stale');
    const authored=await gm.request('char:patch',{id:'rin',set:{ops:[{op:'add',list:'pages',item:{id:'late-authored',title:'Pending note',text:'Keep across reset',vis:'gm'}}]},worldEpoch:playingEpoch});
    assert.ok(authored.ok);
    assert.equal(mio.all('roll').some(x=>(x[0] as {id:string}).id===pending.id),false);
    const disk=JSON.parse(fs.readFileSync(path.join(dir,'characters','rin.json'),'utf8'));
    assert.equal(disk.vitals.hp,10);assert.equal(disk.records.pages.find((p:{id:string})=>p.id==='new-note').text,'Сохранить');
    assert.equal(disk.vitals.counters.find((c:{id:string})=>c.id==='ce').cur,4);
    assert.equal(disk.records.inventory.items.find((i:{id:string})=>i.id==='new-item').qty,3);
    assert.equal(disk.records.pages.find((p:{id:string})=>p.id==='late-authored').text,'Keep across reset');
    const files=fs.readdirSync(path.join(dir,'chronicle'));assert.equal(files.length,1);
    const logFile=path.join(dir,'chronicle',files[0]);const stopped=fs.readFileSync(logFile,'utf8');
    assert.ok(!stopped.includes('Пробное сообщение'));assert.ok(stopped.includes('Игровая запись'));
    await mio.request('say',{text:'После остановки',to:'all'});gm.emit('anim','test');await gm.sync();
    assert.equal(fs.readFileSync(logFile,'utf8'),stopped);
    assert.equal(mio.all('session:state').length,0);
    const later=await connectClient(t.url,{role:'gm',protocol:PROTOCOL},{cookie:GM_COOKIE});clients.push(later);
    assert.deepEqual(later.snapshot.playSession,status);
    for(const c of clients)c.close();await t.close();
    t=await startTable({campaignDir:dir,stateDir:path.join(root,'state'),clock:clock.now,timers});
    const reboot=await connectClient(t.url,{role:'gm',protocol:PROTOCOL},{cookie:GM_COOKIE});clients.push(reboot);
    assert.equal(reboot.snapshot.playSession?.active,false);assert.equal(reboot.snapshot.playSession?.hasStart,true);
    assert.ok(reboot.snapshot.worldEpoch);assert.notEqual(reboot.snapshot.worldEpoch,reset.worldEpoch);
    assert.equal(fs.readdirSync(path.join(dir,'chronicle')).length,1);
    const again=await reboot.request('session:control',{action:'reset',rev:reboot.snapshot.playSession!.rev});assert.ok(again.ok);
  } finally {for(const c of clients)c.close();await t.close();}
});

test('a stop and an ordinary reconnect keep the runtime epoch, and paused editing uses the same world',async()=>{
  const root=scratch('play-session-stop-epoch');const dir=path.join(root,'campaign');writeCampaign(dir,{});
  const t=await startTable({campaignDir:dir});const clients=[];
  try{
    const gm=await connectClient(t.url,{role:'gm',protocol:PROTOCOL},{cookie:GM_COOKIE});clients.push(gm);
    const started=await gm.request('session:control',{action:'start',rev:gm.snapshot.playSession!.rev});assert.ok(started.ok);
    const playing=gm.all('snapshot').at(-1)![0] as Snapshot;
    const stopped=await gm.request('session:control',{action:'stop',rev:started.status.rev});assert.ok(stopped.ok);
    const later=await connectClient(t.url,{role:'gm',protocol:PROTOCOL},{cookie:GM_COOKIE});clients.push(later);
    assert.equal(later.snapshot.worldEpoch,playing.worldEpoch);
    assert.equal(later.snapshot.playSession?.active,false);
  }finally{for(const c of clients)c.close();await t.close();}
});
