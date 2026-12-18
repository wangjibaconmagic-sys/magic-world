'use strict';
// Expected damage per second against one stationary target. Full skill uptime,
// no ally, no pet. This is a tuning check, not a PvP win prediction.
const R=require('../combat.js');
const assert=require('node:assert/strict');
const B=require('../server/battle.js');
const jobs=Object.keys(R.classes);
function dps(classId,lv,wand,defense){
  const job=R.classes[classId], player={classId};
  const skills=Object.fromEntries(R.skills[classId].map(s=>[s.id,s.cd/1000]));
  const basic=R.power(job,lv,wand);
  const target={vulnerableUntil:classId==='mentalist'?5000:0};
  function damage(id,flip,crit,forced){
    const rolls=classId==='card'?[flip?0:99,crit?0:99]:[crit?0:99];
    return B.rollHit(player,target,{weaponId:id,dmg:R.factors[id]?Math.round(basic*R.factors[id]):basic,forced},100,defense,()=>rolls.shift()).dmg;
  }
  const flip=classId==='card'?R.flipChance/100:0, crit=R.critChance/100;
  const normal=(1-flip)*((1-crit)*damage(R.basic.id,false,false)+crit*damage(R.basic.id,false,true))+flip*damage(R.basic.id,true,false);
  let total=normal*1000/R.attackMs(job);
  if(skills.forced)total+=(damage(R.basic.id,false,false,true)-normal)/skills.forced;
  for(const id of ['dove','fan','snowfall','bonfire'])if(skills[id])total+=damage(id)*(id==='bonfire'?4:1)/skills[id];
  if(skills.summon)total+=damage('spirit')/1.25;
  return +total.toFixed(1);
}
console.log('level wand defense',jobs.join(' '),'max/min');
for(const [lv,wand,def] of [[1,0,0],[6,4,0],[10,7,7],[10,9,9],[1,0,7]]){
  const vals=jobs.map(id=>dps(id,lv,wand,def));
  const ratio=Math.max(...vals)/Math.min(...vals);
  console.log(lv,wand,def,...vals,ratio.toFixed(2));
  assert(ratio<=1.30,'spread too large for matched equipment');
}
