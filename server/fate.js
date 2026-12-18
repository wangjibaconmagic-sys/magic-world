'use strict';
const {randomUUID,randomInt}=require('node:crypto');
const {Run,rooms}=require('./fate-fight');
const {libs,byId}=require('./fate-cards');
const Glory=require('./glory');
const {POTION_MS}=require('../combat');
function create({turnMonster,evade,db,send,players,now,save,enter,leave,refresh,eligible,clean,armor,power,absorb,sync}){
  let lib;
  libs.then(x=>{lib=x},e=>console.error('Fate dependencies unavailable',e.message));
  const runs=new Map(),active=new Map();
  db.exec(`CREATE TABLE IF NOT EXISTS fate_records(
    run TEXT PRIMARY KEY, player TEXT NOT NULL, floor INTEGER NOT NULL, elapsed INTEGER NOT NULL, paid INTEGER NOT NULL DEFAULT 0);
    CREATE INDEX IF NOT EXISTS fate_player ON fate_records(player,floor DESC,elapsed)`);
  const record=db.prepare(`INSERT INTO fate_records VALUES(?,?,?,?,?)
    ON CONFLICT(run) DO UPDATE SET floor=excluded.floor,elapsed=excluded.elapsed,paid=excluded.paid WHERE excluded.floor>fate_records.floor`);
  const board=db.prepare(`SELECT name,floor,elapsed FROM (
    SELECT c.name,f.floor,f.elapsed,ROW_NUMBER() OVER (PARTITION BY player ORDER BY floor DESC,elapsed) as pos
    FROM fate_records f JOIN characters c ON c.identity_id=f.player WHERE floor>0)
    WHERE pos=1 ORDER BY floor DESC,elapsed,name LIMIT 20`);
  const checkpoint=db.transaction((r,amount)=>{
    const p=r.p,delta=amount-r.bank;
    if(!record.run(r.id,p.identityId,r.clear,r.clearTime,amount).changes||delta<=0)return;
    const g=Glory.read(p.glory);
    g.stamps+=delta;
    if(r.clear===20)g.fateWins++;
    save({...p,glory:g});return g;
  });
  function notice(p,text){send(p.ws,{type:'fateNotice',text})}
  function state(r){
    const p=r.p;
    send(p.ws,{type:'fateState',id:r.id,rev:r.rev,phase:r.phase,floor:r.floor,bank:r.bank,clear:r.clear,
      gold:p.gold,potions:p.potions,shield:r.barrier||0,boss:r.boss,seconds:Math.max(0,Math.ceil((r.until-now())/1000)),
      event:r.phase==='event'?rooms[r.kind]:null,kind:r.kind,cards:r.hand?.map(id=>byId[id]),message:r.message,
      buffs:Object.keys(r.b).filter(k=>byId[k]).map(k=>[byId[k].name,r.b[k],byId[k].suit,byId[k].tip]),
      curse:r.curse||false});
  }
  function pulse(r){
    const p=r.p;
    send(p.ws,{type:'fatePulse',id:r.id,zones:r.danger(),fx:r.fx.splice(0),shield:r.barrier,hp:p.hp,max:p.maxHp,
      potions:p.potions,seconds:Math.ceil((r.until-now())/1000),left:r.pending+r.alive().length});
  }
  const io={turnMonster,predict:evade,now,armor,power,absorb,state,
    inside:(p,x,z,rad)=>Math.hypot(p.x-x,p.z-z)<rad,
    clean(r){
      clean(r.p);
      if(r.clear>0&&r.clear!==r.savedFloor){r.savedFloor=r.clear;r.clearTime=now()-r.started}
      r.p.potions=r.potions;sync(r.id);
    },
    refresh:r=>refresh(r.p),
    sync(r){
      sync(r.id);pulse(r);
      if(r.time%1===0&&r.lastHp!==r.p.hp){r.lastHp=r.p.hp;refresh(r.p)}
    },
    evade(r,n){send(r.p.ws,{type:'hit',from:n.id,name:n.name,weaponId:'npc',dmg:0,dodged:true,hp:r.p.hp,maxHp:r.p.maxHp})},
    hit(r,n,dmg){
      const p=r.p;
      send(p.ws,{type:'hit',from:n.id,name:n.name,weaponId:'npc',dmg,hp:p.hp,maxHp:p.maxHp,slowUntil:p.slowUntil});
    },
    pay(r,cost){
      const p=r.p;
      if(p.gold<cost){notice(p,'金币不足');return false}
      save({...p,gold:p.gold-cost});p.gold-=cost;return true;
    },
    bank(r,amount){
      const g=checkpoint(r,amount);
      if(g)r.p.glory=g;
      r.bank=amount;
    },
    end(r,reason){
      const p=r.p;
      if(r.clear&&r.clear%5)checkpoint(r,r.bank);
      active.delete(p.identityId);runs.delete(r.id);delete p.fate;
      p.slowUntil=0;p.petShield=0;
      leave(p,!r.away);
      if(!r.away)send(p.ws,{type:'fateEnd',reason,bank:r.bank,clear:r.clear,ms:now()-r.started,wins:p.glory?.fateWins||0});
    }
  };
  function handle(p,m){
    const run=active.get(p.identityId);
    if(run){
      if(run.p!==p||run.away)return;
      if(run.phase==='fight'&&!p.hp)return;
      run.at=now();run.act(m);return;
    }
    if(!lib)return notice(p,'魔境准备中，请稍后重试');
    if(p.state!=='alive'||p.hp<=0||p.hall||Math.hypot(p.x-125,p.z+125)>6||!eligible(p))return notice(p,'请下车、退出组队，脱战 5 秒后回到祭坛水晶');
    if(m.action==='board')return send(p.ws,{type:'fateBoard',rows:board.all()});
    if(m.action!=='start')return;
    const id='encore-fate-'+randomUUID(),seed=randomInt(0x100000000);
    const extras={potions:p.potions,maxHp:p.maxHp};
    enter(p,id,0);
    Object.assign(p.encoreHome,extras);
    const r=new Run(lib,p,id,seed,io);
    p.fate=r;active.set(p.identityId,r);runs.set(id,r);r.next();
  }
  function tick(at){
    for(const r of runs.values()){
      if(r.away){if(at>=r.away)r.end('重连超时');continue}
      r.tick(at);
    }
  }
  function detach(p){
    const r=p.fate;if(!r)return;
    r.away=now()+20000;
  }
  function resume(p){
    const r=active.get(p.identityId);
    if(!r||!r.away)return;
    if(now()>=r.away){r.end('重连超时');return}
    const old=r.p;
    r.p=p;p.fate=r;r.away=0;
    p.maxHp=old.maxHp;p.potions=r.potions;
    enter(p,r.id,0,old);
    state(r);if(r.phase==='fight')pulse(r);
  }
  function potion(p){
    const r=p.fate;
    if(r.phase!=='fight'||!p.hp||p.hp>=p.maxHp||r.potions<1||now()<p.potionUntil)return;
    p.potions=--r.potions;p.potionUntil=now()+POTION_MS;
    p.hp=Math.min(p.maxHp,p.hp+Math.round(p.maxHp*.4));
    refresh(p);send(p.ws,{type:'potionUsed',playerId:p.identityId});
  }
  return {handle,tick,detach,resume,potion,units:id=>runs.get(id)?.units||[]};
}
module.exports={create};
