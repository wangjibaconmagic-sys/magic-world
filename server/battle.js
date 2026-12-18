'use strict';
const AB = require('../vendor/rpgjs/action-battle.cjs');
const M=require('./mastery');
const rules = require('../combat.js');
const { randomInt } = require('node:crypto');

// One profile per action. Casting snapshots the target and the origin. Movement
// does not rewind a shot. A shield, cover, a room change or death cancels it.
function attackProfile(p, distance) {
  const weapon=rules.basic;
  const ms = rules.attackMs(rules.classes[p.classId]);
  const startupMs = Math.round(distance * 1000 / weapon.speed);
  return AB.profile({id:weapon.id, startupMs, activeMs:1, recoveryMs:0, cooldownMs:ms,
    movementLock:false, directionLock:false, hitPolicy:'oncePerTarget'});
}
function area(attacker, action, targets, eligible, hit) {
  const profile = AB.profile({id:action, startupMs:0, activeMs:1, recoveryMs:0});
  const tracker = new AB.Hits(profile.hitPolicy);
  const victims = targets.filter(t => eligible(t) && tracker.tryHit({id:t.identityId || t.id}));
  AB.schedule(profile, () => { for (const t of victims) hit(t); });
  return victims.length;
}
function choose(p, msg, candidates, maxDist, valid, blocked){
  const angle = Number.isFinite(msg.angle) ? msg.angle :
    (Math.hypot(msg.dx,msg.dz)>.001 ? Math.atan2(msg.dx,msg.dz) : p.rot);
  let best = null, bestScore = Infinity;
  for(const target of candidates){
    const id = target.identityId || target.id;
    if(msg.targetId && msg.targetId!==id) continue;
    if(!valid(target)) continue;
    const cost=rules.score(p,target,angle,maxDist);
    if(!Number.isFinite(cost) || blocked(p.x,p.z,target.x,target.z)) continue;
    const aimed = Number.isFinite(msg.aimX) && Number.isFinite(msg.aimZ);
    const score = (aimed ? Math.hypot(msg.aimX-target.x,msg.aimZ-target.z) : cost) + (target.identityId ? 6 : 0);
    if(score<bestScore){
      bestScore=score;
      best={target,npc:target.hostile?target:null,d:rules.range(p,target)};
    }
  }
  return best;
}
function launch(p, target, profile, onImpact) {
  const tracker = new AB.Hits(profile.hitPolicy);
  const id = AB.attackId(p.identityId, profile.id);
  const origin = {x:p.x, z:p.z};
  const generation=target.spawnSeq;
  AB.schedule(profile, () => {
    if(!tracker.tryHit({id:target.identityId || target.id})) return;
    onImpact(origin,generation===target.spawnSeq);
  });
  return id;
}
function rollHit(attacker, target, rec, at, defense, roll=randomInt){
  const basic=rec.weaponId===rules.basic.id;
  const forced=basic && !!rec.forced;
  const monsterLevel=target.identityId?0:(Number(target.level)||0);
  const playerLevel=Number(attacker.level)||1;
  let missed=false, levelMul=1;
  if(monsterLevel>playerLevel){
    const hit=rules.hitChance(monsterLevel,playerLevel);
    if(roll(100)>=Math.round(hit*100)) missed=true;
    levelMul=rules.levelDamageMul(monsterLevel,playerLevel);
  }
  if(missed) return {dmg:0,crit:false,doubleFlip:false,forced,vulnerable:false,missed:true};
  const doubleFlip=basic && !forced && attacker.classId==='card' && roll(100)<(rec.flipBoost?rules.boostFlip:rules.flipChance+5*Math.max(0,M.path(attacker,"doubleFlip")));
  const crit=basic && !forced && !doubleFlip && roll(100)<rules.critChanceFor(playerLevel);
  const vulnerable=at<(target.vulnerableUntil||0);
  const multiplier=forced?(rec.power||3):doubleFlip?2:crit?rules.crit:1;
  const raw=(rec.pet ? rec.dmg : rec.dmg*multiplier*(vulnerable ? rules.mark : 1))*levelMul;
  const dmg=rules.mitigate(raw*(at<attacker.ribbonUntil ? .7 : 1),defense);
  return {dmg,crit,doubleFlip,forced,vulnerable};
}
function avoids(p){
  if(!p.identityId || p.classId!=='mentalist' || !p.foretold)return false;
  p.foretold=false;
  return true;
}
// Each player may face up to two simultaneous telegraphs, including bosses.
const world={};
const directorNpc=n=>({id:n.id,getCurrentMap:()=>world});
function startWindup(n,p,at) {
  const startupMs=n.rank==='boss'?1750:n.rank==='elite'?1350:1100;
  const profile=AB.profile({id:'npc',startupMs,activeMs:1,recoveryMs:2200});
  if(!AB.acquire(directorNpc(n),{id:p.identityId},{maxConcurrentAttackers:2,slotDurationMs:profile.startupMs+500},at)) return false;
  n.castMs=profile.startupMs;
  n.recoveryMs=profile.recoveryMs;
  n.windup=at+n.castMs;
  n.windupOwner=p.identityId;
  return true;
}
function endWindup(n){
  if(n.windupOwner) AB.release(directorNpc(n),{id:n.windupOwner});
  n.windupOwner=null;
  n.windup=0;
}
function delayed(id,startupMs,hit){
  AB.schedule(AB.profile({id,startupMs,activeMs:1,recoveryMs:0}),hit);
}
module.exports={delayed,attackProfile,area,choose,launch,rollHit,avoids,startWindup,endWindup,
  immune:AB.immune,protect:AB.protect};
