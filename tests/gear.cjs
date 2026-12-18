// Regression suite against an isolated 8001 server and temporary save.
'use strict';
// Keep the combat lane clear of the BPCC factory at x=88…98, z=16…32.
process.env.MAGIC_BIRTHDAY_PREVIEW='1';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const DB=require('better-sqlite3'),{setTimeout:wait}=require('node:timers/promises');
const {run,join,db,start,stop,base}=require('./local-world.cjs');
const R=require('../combat.js');
run(async()=>{
  const token=randomUUID(),guest=randomUUID();
  await start();await join('card',token);await join('stage',guest);await stop();
  const data=new DB(db);
  const old=['wand-wood','wand-silver','wand-star','hat-apprentice','hat-wide','hat-star','robe-coarse','robe-tail','robe-star'];
  const saved={owned:old,wandId:'wand-star',hatId:'hat-star',robeId:'robe-star'};
  data.prepare("UPDATE characters SET gear_json=?,gold=36000,max_hp=180 WHERE class_id='card'").run(JSON.stringify(saved));
  data.prepare('UPDATE characters SET shield_until=0').run();
  data.close();await start();
  for(const [file,mime] of [['wardrobe.js','javascript'],['panels.css','css']]){
    const res=await fetch('http://'+base+'/'+file+'?v=3');
    assert.equal(res.status,200);assert(res.headers.get('content-type').includes(mime));assert((await res.text()).length>500);
  }
  let a=await join('card',token),b=await join('stage',guest);
  function inspect(c){c.send({type:'getGear'});return c.take('gearState');}
  const {items}=await inspect(a);
  assert.equal(items.length,21);assert.equal(new Set(items.map(i=>i.id)).size,21);
  assert.deepEqual(items.filter(i=>i.owned).map(i=>i.id).sort(),old.sort());
  assert.equal(items.filter(i=>i.equipped&&i.tier===3).length,3);
  assert.equal(a.character.maxHp,180);
  for(const slot of ['wand','hat','robe']){
    const row=items.filter(i=>i.slot===slot);
    assert.deepEqual(row.map(i=>i.tier),[1,2,3,4,4,4,4]);
    assert.deepEqual(row.slice(-4).map(i=>i.set),['heart','star','moon','lightning']);
    assert(row.slice(-4).every(i=>i.price===3000));
  }
  console.log('PASS: shared catalogue, 21 unique items, all 9 legacy IDs retained');
  const buy=(c,itemId)=>c.send({type:'buyGear',itemId});
  const equip=(slot,itemId)=>a.send({type:'equipGear',slot,itemId});
  const reject=async c=>c.take('error',m=>m.code==='gear');
  buy(a,'wand-heart');await reject(a);
  equip('wand','wand-heart');await reject(a);equip('robe','hat-star');await reject(a);
  b.move(-14,69);buy(b,'wand-heart');await reject(b);
  assert(!(await inspect(b)).items.some(i=>i.owned));
  for(const u of [a,b])u.send({type:'squad',op:'mode',mode:'all'});
  a.move(90,45);b.move(90,49);await wait(120);
  b.cast(a.id,Math.PI);
  const hit=await a.take('hit',m=>m.from===b.id);
  assert.equal(hit.dmg,R.mitigate(hit.crit?17:11,R.armorFor(1,7)));
  a.cast(b.id);await a.take('cast',m=>m.from===a.id&&m.fx==='red'&&m.dmg===17);
  console.log('PASS: far, poor, wrong slot and unowned rejected, legacy armor and ruby damage');
  a.move(-14,69);await wait(130);
  const quest=action=>a.send({type:'questInteract',lineId:'sideDress',action});
  quest('accept');await a.take('questState',m=>m.lines.sideDress.current?.id==='tryOn');
  quest('tryOn');await a.take('questState',m=>m.lines.sideDress.current?.id==='bow');
  assert.equal((await inspect(a)).items.filter(i=>i.owned).length,9);
  let gold=36000;
  for(const item of items.filter(i=>i.tier===4)){
    buy(a,item.id);gold-=3000;
    const state=await a.take('gearState');
    assert(state.items.find(i=>i.id===item.id&&i.equipped&&i.owned));
    const equipped=await a.take('combat',m=>m.character.gold===gold);
    assert.equal(equipped.character[item.slot+'Id'],item.id);
    if(item.slot==='robe')assert.equal(equipped.character.maxHp,200);
    if(gold===33000){buy(a,item.id);await a.take('gearState');}
  }
  quest('bow');await a.take('questState',m=>m.lines.sideDress.current?.id==='feathers');
  console.log('PASS: fitting quest, 12 purchases, no duplicate charge');
  await stop();
  // The partner must survive seven shots even if every one hits for double damage.
  const db2=new DB(db);
  db2.prepare("UPDATE characters SET level=10,xp=910,hp=309,max_hp=309,gear_json=? WHERE class_id='stage'")
    .run(JSON.stringify({owned:['robe-heart'],robeId:'robe-heart'}));
  db2.close();await start();a=await join('card',token);
  assert.equal((await inspect(a)).items.filter(i=>i.owned).length,21);
  for(const key of ['robe','hat','wand'])assert.equal(a.character[key+'Id'],key+'-lightning');
  const hp=a.character.hp;
  equip('robe','none');await a.take('gearState');
  const baseHp=(await a.take('combat',m=>!m.character.robeId)).character;
  assert.equal(baseHp.hp,Math.min(hp,baseHp.maxHp));
  equip('robe','robe-lightning');await a.take('gearState');
  const dressed=(await a.take('combat',m=>m.character.robeId==='robe-lightning')).character;
  assert.equal(dressed.hp,baseHp.hp);assert.equal(dressed.maxHp,baseHp.maxHp+100);
  b=await join('stage',guest);
  for(const u of [a,b])u.send({type:'squad',op:'mode',mode:'all'});
  a.move(90,45);b.move(90,49);await wait(150);
  for(const i of items.filter(i=>i.slot==='wand')){
    equip('wand',i.id);await a.take('gearState');a.cast(b.id);
    const cast=await a.take('cast',m=>m.from===a.id);
    assert.equal(cast.fx,i.fx);assert.equal(cast.until-cast.serverTime,R.attackMs(R.classes.card));
    assert.equal(cast.dmg,R.power(R.classes.card,a.character.level,i.atk));
    await b.take('cast',m=>m.castId===cast.castId&&m.fx===i.fx);
    await wait(560);
  }
  console.log('PASS: restart, HP caps, seven wand effects and cooldown for both clients');
});
