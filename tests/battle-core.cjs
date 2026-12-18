'use strict';
const assert=require('node:assert/strict');
const R=require('../combat.js'), B=require('../server/battle.js');
const p={identityId:'a',x:0,z:0,rot:0,classId:'card'};
const mob={id:'m',x:0,z:2};
const hit={weaponId:'cards',dmg:10};
for(const job of Object.values(R.classes)){
  assert.equal(R.skills[job.id].length,4);
  const w=R.basic,reach=R.basicRange(job.id);
  assert.equal(new Set(R.skills[job.id].map(s=>s.id)).size,4);
  assert(R.skills[job.id].every(s=>s.id==='doubleFlip'?s.cd===0:s.cd>0));
  assert.equal(B.attackProfile({classId:job.id},2).cooldownMs,R.attackMs(job));
  for(const distance of [0,2,3,5,reach]){
    const t={...mob,z:distance};
    assert(B.choose(p,{angle:0},[t],reach,()=>true,()=>false));
    assert.equal(B.attackProfile({classId:job.id},distance).startupMs,Math.round(distance*1000/w.speed));
  }
  assert(!B.choose(p,{angle:0},[{...mob,z:reach+.1}],reach,()=>true,()=>false));
}
assert.equal(R.weapons,undefined);
assert.equal(R.effectFor('mentalist'),'mind');
assert.equal(R.effectFor('card'),'card');
for(const [name,fx] of Object.entries({wood:'white',silver:'blue',star:'red',heart:'heart',nova:'star',moon:'moon',lightning:'lightning'})){
  assert.equal(R.effectFor('stage','wand-'+name),fx);
  assert(R.effects[fx].color);
}
assert.equal(B.rollHit(p,mob,{...hit,flipBoost:true},1,0,()=>49).dmg,20);
assert.equal(B.rollHit(p,mob,{...hit,flipBoost:true},1,0,()=>50).dmg,10);
assert.equal(B.rollHit({...p,ribbonUntil:10},mob,hit,1,0,()=>99).dmg,7);
assert(!B.choose(p,{angle:0,targetId:'m'},[mob],30,()=>true,()=>true));
assert(!B.choose(p,{angle:0,aimZ:-1,aimX:0},[{...mob,z:-1}],30,()=>true,()=>false));
let hits=0;
B.area(p,'fan',[mob,mob,{...mob,id:'second'}],()=>true,()=>hits++);
assert.equal(hits,2);
assert.equal(B.rollHit(p,{vulnerableUntil:30},{...hit,forced:true},10,0,()=>0).dmg,35);
assert.equal(B.rollHit(p,mob,hit,0,0,()=>0).dmg,20);
assert.equal(B.rollHit(p,mob,hit,0,7,()=>99).dmg,9);
// 轻量魔兽化：护甲曲线、等级差软压制与品质
assert.equal(R.mitigate(100,58),63);
assert.equal(R.armorFor(10,7),58);
assert.equal(R.hitChance(10,2),.10);
assert.equal(R.levelDamageMul(10,2),.10);
assert.equal(R.incomingDamageMul(10,2),2.5);
assert.equal(R.hitChance(10,9),.8);
assert.equal(R.critChanceFor(10),9.5);
const boss={id:'sun',level:10,armor:16};
assert.equal(B.rollHit({...p,level:2},boss,hit,0,0,()=>50).missed,true);
assert.equal(B.rollHit({...p,level:9},boss,hit,0,0,()=>50).dmg,7);
assert.deepEqual(Object.keys(R.classes),['card','stage','mentalist']);
assert.deepEqual(Object.keys(R.classes).map(R.basicRange),[10,15,15]);
assert.equal(R.skillRange,30);assert.equal(R.creditRange,34);
assert.deepEqual(R.skills.mentalist.map(s=>s.id),['foretell','hypnosis','suggestion','summon']);
assert.equal(R.sleepMs,5000);
const e={...p,classId:'mentalist'};
assert(!B.avoids(e,1));e.foretold=true;
assert(B.avoids(e,60001));assert(!B.avoids(e,60002));
const enemies=['boss','elite','normal'].map(id=>({id,rank:id}));
assert(B.startWindup(enemies[0],p,100));assert(B.startWindup(enemies[1],p,100));
assert(!B.startWindup(enemies[2],p,100));B.endWindup(enemies[0]);assert(B.startWindup(enemies[2],p,100));
B.protect(p,650,100);assert(B.immune(p,749));assert(!B.immune(p,750));
console.log('PASS: timing, range, aim, line of sight, unique hits, damage, defenses and telegraphs');
