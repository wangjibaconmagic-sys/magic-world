'use strict';
// Only the isolated child created by local-world preloads this fixture. Its clock
// starts near the given boundary. No test clock control is exposed by the game.
const assert=require('node:assert/strict'),DB=require('better-sqlite3');
const {randomUUID}=require('node:crypto'),{setTimeout:wait}=require('node:timers/promises');
const Show=require('../server/birthday');
if(require.main!==module){
  assert.equal(process.env.PORT,'8001');
  assert.equal(process.env.HOST,'127.0.0.1');
  assert.match(process.env.MAGIC_DB_PATH,/\/opencode\/battle-[^/]+\/test.sqlite$/);
  const real=Date.now,offset=Number(process.env.TEST_START)-real();
  Date.now=()=>real()+offset;
}else{
  const {run,start,stop,join,db}=require('./local-world.cjs');
  const {dates}=Show,tokens=Array.from({length:15},()=>randomUUID());
  const connect=i=>join('舞者'+i,tokens[i]);
  function send(p,lineId,action,extra={}){p.send({type:'questInteract',lineId,action,...extra});}
  const error=p=>p.take('error',m=>m.code==='quest');
  const cast=(p,side,wave)=>send(p,'final','light',{side,wave});
  async function boot(at){
    process.env.NODE_OPTIONS='--require="'+__filename+'"';
    process.env.TEST_START=String(at);
    delete process.env.MAGIC_BIRTHDAY_PREVIEW;
    await start();
  }
  function edit(fn){
    const data=new DB(db);
    try{fn(data);}finally{data.close();}
  }
  function solve(h){
    if(h.game==='sum'){
      const a=h.cards;
      for(let i=0;i<a.length;i++)for(let j=i+1;j<a.length;j++)
        for(let k=j+1;k<a.length;k++)for(let l=k+1;l<a.length;l++)
          if(a[i]+a[j]+a[k]+a[l]===40)return [i,j,k,l];
      assert.fail('unsolvable');
    }
    if(h.game==='sort')return h.cards.map((_,i)=>i).sort((a,b)=>h.cards[a]-h.cards[b]);
    return h.game==='reverse'?[...h.cards].reverse():[...h.cards];
  }
  // Advance every step through real messages. Accelerate travel and protect the
  // test character so random combat deaths don't turn this into a timing test.
  async function fullRoute(){
    const token=randomUUID();
    await boot(dates.welcome-2*86400000);
    await join('card',token);await stop();
    edit(d=>d.prepare('UPDATE characters SET shield_until=?,gear_json=?')
      .run(dates.catchup,JSON.stringify({owned:['wand-nova'],wandId:'wand-nova'})));
    await boot(dates.welcome-2*86400000);
    const hero=await join('card',token);
    for(const [id,line] of Object.entries(Show.lines)){
      for(const [i,s] of line.steps.entries()){
        const done=m=>m.type==='questState'&&m.lines[id].step===i+1;
        if(s.kind){
          for(let tries=0;tries<110&&!hero.events.some(done);tries++){
            const foe=hero.npcs?.filter(n=>n.questKind===s.kind).sort((a,b)=>a.hp-b.hp)[0];
            if(foe){
              hero.move(foe.x,foe.z+2.5);
              hero.cast(foe.id,Math.PI);
            }
            await wait(590);
          }
        }else if(s.spots){
          for(let j=0;j<s.need;j++){
            hero.move(...s.spots[j]);send(hero,id,s.id,{index:j});
            if(j+1<s.need)await hero.take('questState',m=>m.lines[id].step===i&&m.lines[id].count===j+1);
          }
        }else{
          hero.move(...s.target);send(hero,id,s.id,{wish:0});
          if(s.game)for(let j=0;j<s.need;j++){
            const {hand}=await hero.take('questHand');
            send(hero,id,s.id,{handId:hand.id,picks:solve(hand)});
          }
        }
        await hero.take('questState',done);
        console.log('PASS',id,i+1,s.name);
        hero.events.length=0;
      }
    }
    await stop();
    edit(d=>{
      const q=JSON.parse(d.prepare('SELECT quest_json FROM characters').get().quest_json);
      assert.equal(Show.seals({quests:q.lines}),4);
    });
  }
  run(async()=>{
    if(process.argv.includes('--route'))return fullRoute();
    assert.equal(dates.welcome,Date.parse('2026-12-18T19:00:00+08:00'));
    assert.equal(dates.stage,Date.parse('2026-12-18T20:00:00+08:00'));
    assert.equal(dates.catchup-dates.stage,8*60000);
    for(const [k,v] of Object.entries(dates)){
      assert.equal(Show.phase(v),k);
      assert.notEqual(Show.phase(v-1),k);
    }
    for(const line of Object.values(Show.lines)){
      assert.equal(line.steps.length,10);
      for(const step of line.steps.filter(s=>s.game))for(let n=0;n<50;n++){
        const h=Show.deal(step.game,n%3);
        assert(Show.valid(h,solve(h)));assert(!Show.valid(h,[-1]));
      }
    }
    await boot(dates.welcome-2*86400000);
    let a=await connect(0);
    send(a,'final','sign',{wish:0});await error(a);
    a.move(-7,2);send(a,'card40','invite');
    await a.take('questState',m=>m.lines.card40.step===1&&m.room.phase==='invited');
    await stop();
    const old={lines:{party:{step:8},sideDress:{step:3}},track:'sideDress'};
    edit(d=>{
      const saved=JSON.parse(d.prepare('SELECT quest_json FROM characters').get().quest_json);
      assert.equal(saved.lines.card40.step,1);
      saved.lines.sideBox.step=7;
      saved.legacy=old;
      d.prepare('UPDATE characters SET quest_json=?').run(JSON.stringify(saved));
    });
    await boot(dates.welcome-86400000);
    a=await connect(0);
    a.move(0,7);send(a,'sideBox','promise',{text:'明年再一起变魔术！'});
    const letter=await a.take('questState',m=>m.lines.sideBox.step===8);
    assert.equal(letter.room.ownWish,'明年再一起变魔术！');
    assert.deepEqual(letter.room.notes,[]);
    assert(!letter.room.signed);
    const visitor=await connect(1);
    const locked=(await visitor.take('questState')).room;
    assert.deepEqual(locked.notes,[]);assert.equal(locked.ownWish,'');
    await stop();
    edit(d=>d.prepare('UPDATE characters SET quest_json=? WHERE identity_id=?').run(JSON.stringify(old),visitor.id));
    await boot(dates.welcome-2600);
    a=await connect(0);
    const guest=await connect(1);
    const before=await a.take('questState');
    assert.equal(before.room.phase,'invited');assert.equal(before.lines.card40.step,1);
    assert.equal(before.lines.sideBox.step,8);
    assert.equal((await guest.take('questState')).lines.party.step,0);
    await a.take('partyState',m=>m.room.phase==='welcome',5000);
    await guest.take('partyState',m=>m.room.notes[0]?.wish==='明年再一起变魔术！');
    send(a,'final','sign',{wish:1});await a.take('partyState',m=>m.room.signed&&m.room.notes.length===1);
    send(a,'final','sign',{wish:2});await error(a);
    a.move(...Show.stage);cast(a,'left',0);await error(a);
    a.move(...Show.lines.party.steps[0].target);send(a,'party','accept');await a.take('questState',m=>m.lines.party.step===1);
    send(a,'party','clean',{index:0});await error(a);
    a.move(...Show.lines.party.steps[1].spots[0]);send(a,'party','clean',{index:0});await a.take('questState',m=>m.lines.party.count===1);
    send(a,'party','clean',{index:0});await error(a);
    send(a,'sideBox','setTrack');await a.take('questState',m=>m.track==='sideBox');
    await stop();
    console.log('PASS calendar, live unlock, signing, range, duplicate spots, solvable hands');
    edit(d=>{
      const q=JSON.parse(d.prepare('SELECT quest_json FROM characters WHERE identity_id=?').get(a.id).quest_json);
      const migrated=JSON.parse(d.prepare('SELECT quest_json FROM characters WHERE identity_id=?').get(visitor.id).quest_json);
      assert.deepEqual(migrated.legacy,old);
      assert.deepEqual(q.legacy,old);assert.equal(q.track,'sideBox');
      assert.deepEqual(q.lines.party.flags.clean,[0]);
      q.lines.card40.step=4;
      d.prepare('UPDATE characters SET quest_json=? WHERE identity_id=?').run(JSON.stringify(q),a.id);
    });
    await boot(dates.welcome+10000);a=await connect(0);
    a.move(-7,2);send(a,'card40','stacks');
    let last;
    for(let n=0;n<3;n++){
      const {hand}=await a.take('questHand');
      if(last){send(a,'card40','stacks',last);await error(a);}
      send(a,'card40','stacks',{handId:hand.id,picks:[0,0,0,0]});await a.take('questRetry');
      last={handId:hand.id,picks:solve(hand)};
      send(a,'card40','stacks',last);
    }
    await a.take('questState',m=>m.lines.card40.step===5);
    cast(a,'left',0);await error(a);
    const group=await Promise.all(tokens.slice(1).map((_,i)=>connect(i+1)));
    await stop();
    console.log('PASS old progress archive, persisted tracking, retry, stale hand, stage locked');
    edit(d=>{
      const full={version:2,lines:Object.fromEntries(Show.ids.map(id=>[id,{step:10}]))};
      d.prepare('UPDATE characters SET quest_json=?').run(JSON.stringify(full));
      d.prepare('UPDATE characters SET quest_json=? WHERE identity_id=?').run(JSON.stringify({version:2,lines:{party:{step:10}}}),group[13].id);
    });
    await boot(dates.stage-3200);
    const team=await Promise.all(tokens.map((_,i)=>connect(i)));
    for(const c of team)c.move(...Show.stage);
    a=team[0];
    assert.equal((await a.take('questState')).room.phase,'welcome');
    cast(a,'left',0);await error(a);
    send(a,'final','reveal');await error(a);
    await a.take('partyState',m=>m.room.phase==='stage',5500);
    console.log('PASS early quest, sealed letter, 19:00 welcome, 20:00 live finale');
    cast(team[14],'left',0);await error(team[14]);
    cast(a,'left',0);cast(a,'right',0);
    await a.take('partyState',m=>m.room.need===6&&m.room.left===0&&m.room.right===1);
    cast(a,'left',1);await error(a);
    for(const c of team.slice(1,6))cast(c,'left',0);
    await a.take('partyState',m=>m.room.wave===1,10500);
    cast(a,'left',0);await error(a);
    await stop();
    console.log('PASS 15 clients, quorum, one role per player, wave replay blocked');
    await boot(dates.catchup+10000);
    a=await connect(0);let b=await connect(14);
    assert.equal((await a.take('questState')).room.wave,1);
    a.move(...Show.stage);b.move(...Show.stage);
    for(let wave=1;wave<=3;wave++){
      cast(a,'left',wave);cast(b,'right',wave);
      if(wave===1){
        await a.take('partyState',m=>m.room.right===1);b.ws.terminate();
        await wait(8500);
        assert(!a.events.some(m=>m.room?.wave===2));
        b=await connect(14);b.move(...Show.stage);
      }
      await a.take('partyState',m=>m.room.wave===wave+1,11000);
    }
    send(a,'final','reveal');await error(a);
    const reveal=await a.take('birthdayReveal',()=>true,12000);
    assert.equal((await b.take('birthdayReveal')).at,reveal.at);
    await stop();await boot(dates.catchup+90000);
    a=await connect(0);const room=(await a.take('questState')).room;
    assert.equal(room.revealedAt,reveal.at);assert.equal(room.wave,4);
    assert.equal(room.notes.length,1);
    a.move(...Show.stage);cast(a,'left',4);await error(a);
    console.log('PASS catch-up, two-person act, reconnect, one synchronized reveal, restart');
  });
}
