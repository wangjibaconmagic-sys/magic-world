'use strict';
const {Rules,recalc,grant,draw,byId}=require('./fate-cards');
const dist=Rules.range;
const traits=['迅捷','狂暴','重甲','冰霜','自爆','吸血','分裂','治愈','闪现','剧毒','召唤','霸体'];
const paint=['#56c994','#f66468','#b1b3ce','#629cff','#ff9639','#b72952','#b272e6','#ff8ccb','#48d7f0','#a3c73d','#73479b','#f4bf42'];
const models=[['捣蛋鸽','dove'],['魔术兔','rabbit'],['盗宝鼠','rat'],['宝箱怪','crate'],['偷牌贼',''],['谢幕人','shadowBoss']];
const bosses=['镜中男爵','红心领主','夜幕公爵','命运庄家'];
const rooms={
 gift:['宝藏房','打开宝箱，三选一至少出现一张史诗。','开启宝箱'],
 casino:['命运赌场','三箱中两箱藏着史诗或传说，一箱会让下一战受到的伤害 +20%。','左箱','中箱','右箱'],
 spring:['生命泉水','泉水能治愈伤势，也能强化本局体质。','恢复全部生命','上限 +15%'],
 shop:['神秘商人','本局额外买一张史诗或传说牌。','购买 · 3000 金币','跳过'],
 devil:['恶魔契约','本局生命上限 −20%，换一张传说牌。','签订契约','拒绝'],
 elite:['精英挑战','击败精英队可额外获得一张史诗或传说牌。','挑战精英','安全通过']
};
function shuffle(a,r){
  const b=a.slice();
  for(let i=b.length-1;i>0;i--){const j=Math.floor(r()*(i+1));[b[i],b[j]]=[b[j],b[i]]}
  return b;
}
class Run{
  constructor(lib,p,id,seed,io){
    Object.assign(this,{lib,p,id,io,rng:new lib.Rng(seed),b:{},floor:0,clear:0,bank:0,seq:0,rev:0,
      started:io.now(),baseHp:p.maxHp,units:[],phase:'ready',hazards:[],message:'',potions:3,events:{}});
    this.roll=()=>this.rng.next();this.pick=a=>a[Math.floor(this.roll()*a.length)];
    const kinds=shuffle(Object.keys(rooms),this.roll);
    const slots=shuffle([3,4,6,7,8,9,11,12,13,14,16,17,18,19],this.roll);
    for(let i=0,n=2+Math.floor(this.roll()*3);i<n;i++)this.events[slots[i]]=kinds[i];
    this.at=this.started;recalc(this);
  }
  next(){
    this.floor++;this.rev++;this.units=[];this.hazards=[];this.hand=null;this.elite=false;
    this.kind=this.events[this.floor];this.boss=this.floor%5===0;
    if(this.kind){
      this.phase='event';this.until=this.at+60000;this.bad=Math.floor(this.roll()*3);
      this.io.state(this);return;
    }
    this.fight();
  }
  event(i){
    const k=this.kind;this.message='';
    if(!Number.isInteger(i)||i<0||i>=rooms[k].length-2)return;
    if(k==='elite'&&!i){this.elite=true;this.fight();return}
    if(k==='spring'){
      if(i){this.baseHp+=Math.round(this.p.encoreHome.maxHp*.15);recalc(this)}
      else this.p.hp=this.p.maxHp;
    }
    if(k==='casino'&&this.bad===i){this.curse=true;this.message='诅咒 · 下一战受到的伤害 +20%'}
    if(k==='shop'&&!i&&!this.io.pay(this,3000))return;
    if(k==='devil'&&!i)this.b.deal=1;
    if((k==='casino'&&!this.curse)||(k==='shop'&&!i)||(k==='devil'&&!i)){
      const min=k==='devil'?3:2;
      const pool=draw(this,min,false).filter(id=>byId[id].tier>=min);
      grant(this,pool[0]||'life');
    }
    this.finishFloor(false);
  }
  finishFloor(combat=true){
    const p=this.p;
    if(combat){
      p.hp=this.boss?p.maxHp:Math.min(p.maxHp,p.hp+Math.ceil(p.maxHp*.15));
      this.curse=false;
    }
    this.clear=this.floor;
    this.io.clean(this);this.hazards=[];this.units=[];
    if(this.boss)this.io.bank(this,[0,3,8,15,30][this.floor/5]);
    if(this.floor===20)return this.end('命运魔境 · 二十层通关');
    if(this.elite)grant(this,draw(this,2,false).find(k=>byId[k].tier>=2)||'power');
    this.phase='draft';this.deal();
  }
  deal(){
    this.rev++;this.hand=draw(this,this.boss||this.kind==='gift'?2:0);
    this.until=this.at+15000;this.io.refresh(this);this.io.state(this);
  }
  act(m){
    if(m.id!==this.id||m.rev!==this.rev||this.phase==='done')return;
    if(m.action==='quit')return this.end('已离开魔境');
    if(this.phase==='event'&&m.action==='choose')return this.event(m.index);
    if(this.phase!=='draft')return;
    if(m.action==='roll'&&this.io.pay(this,1000)){this.message='已刷新 · −1000 金币';this.deal()}
    if(m.action==='choose'&&Number.isInteger(m.index)&&this.hand[m.index]){
      grant(this,this.hand[m.index]);this.io.refresh(this);this.next();
    }
  }
  end(text){if(this.phase!=='done'){this.phase='done';this.io.end(this,text)}}
  fight(){
    this.phase='fight';this.rev++;this.until=this.at+180000;
    this.io.clean(this);
    this.immortal=this.escape=false;this.barrier=this.inv=0;
    this.prev=null;this.hole=null;this.timers={};this.fx=[];this.time=0;this.extra=0;
    this.credit=0;this.petCredit=0;this.leechCap=0;
    const f=this.floor,hard=this.elite;
    const n=this.boss?1+Math.floor(f/5):hard?4:3+Math.floor(f/5)+Math.floor(this.roll()*(f===1?2:3));
    const groups=Array.from({length:n},(_,i)=>({type:String(i),count:1,delay:this.boss?i*7:i*(1.9+this.roll()*1.6)}));
    this.pending=n;
    this.runner=new this.lib.WaveRunner({waves:[{groups,completeOn:'cleared'}]});
    this.runner.onSpawn(({type})=>{this.pending--;this.spawn(this.boss&&type==='0')});
    this.runner.start();this.io.refresh(this);this.io.state(this);
  }
  spawn(boss=false,child=false,parent){
    if(this.units.filter(n=>n.hp>0).length>=8)return;
    const f=this.floor,at=this.at;
    const [base,kind]=boss?[bosses[f/5-1],'shadowBoss']:this.pick(models);
    const count=child?0:boss?Math.min(3,1+Math.floor(f/10)):this.elite?2:f<=3?0:f<=10?1:f<=15?2:2+Number(this.roll()<.3);
    const available=traits.filter(t=>!(t==='分裂'&&boss)&&!(t==='治愈'&&this.units.some(n=>n.hp&&n.tags.includes(t)))&&!(t==='召唤'&&f<8));
    const tags=shuffle(available,this.roll).slice(0,count);
    const tint=paint[traits.indexOf(tags[0])]||['#e19e42','#62c6a6','#9d99fc'][f-1]||'#ae85d6';
    const hp=Math.round((f===1?.76:1)*(boss?2750+f*330+f*f*21:355+f*35+f*f*3.9)*(child?.28:this.elite?1.25:1)*(boss?1:.89+this.roll()*.22));
    const a=this.roll()*Math.PI*2,x=parent?.x??Math.sin(a)*10,z=parent?.z??Math.cos(a)*10;
    const n={id:this.id+'-'+(++this.seq),spawnSeq:this.seq,room:this.id,hostile:true,name:'Lv.'+f+' '+(tags.length?'【'+tags.join('·')+'】':'')+base,
      rank:boss?'boss':this.elite?'elite':'normal',modelKind:kind,tint,tags,level:f,armor:Math.round(f*.8)+(tags.includes('重甲')?30:0),
      hp,maxHp:hp,x,z,y:0,tx:x,tz:z,angle:0,moving:false,radius:boss?1.7:1,windup:0,next:at+1200,procs:at+5000,
      dmgBy:{},child,boss,power:(boss?(f<=10?1.85:1.34):child?.55:1)*(f===1?.48:f===2?.72:f===3?.87:1)*(16+Math.min(f,11)*2.1+Math.max(0,f-11)*1.35),ranged:boss||kind==='shadowBoss'||this.roll()<.26};
    n.status=new this.lib.StatusSet(n);this.units.push(n);
  }
  strike(n,rec,rolled){
    if(this.phase!=='fight'||!n?.hp||!this.units.includes(n)||!rolled)return {dmg:0};
    const b=this.b,summon=rec.pet||rec.weaponId==='spirit',basic=rec.weaponId===Rules.basic.id;
    const crit=!summon&&this.roll()<this.crit;
    const anger=b.rage?1+.6*(1-this.p.hp/this.p.maxHp):1;
    const dmg=Math.round(rolled*this.power*anger*(crit?2:1)*(summon?this.pet:1)*(basic&&b.five?.45:1));
    return {dmg,crit};
  }
  drain(amount,pet){
    const b=this.b,p=this.p;
    if(!amount||!(pet?b.bond:b.leech))return;
    const key=pet?'petCredit':'credit',cap=p.maxHp*(pet?.02:.03);
    const gain=Math.min(amount*(pet?.1:b.leech*.05),Math.max(0,cap-this[key]));
    this[key]+=gain;this.heal(gain);
  }
  heal(v){
    this.leechCap+=v;
    const gain=Math.floor(this.leechCap);this.leechCap-=gain;
    if(this.p.hp>0)this.p.hp=Math.min(this.p.maxHp,this.p.hp+gain);
  }
  fxAt(id,n,from=this.p){
    if(this.fx.length<16)this.fx.push([id,from.x,from.z,n.x,n.z]);
  }
  extraHit(n,raw,id,pet=false,from){
    if(!n?.hp||this.phase!=='fight')return;
    const amount=Math.min(n.hp,Rules.mitigate(raw*(pet?this.pet:1),n.armor));
    n.hp-=amount;this.fxAt(id,n,from);
    if(pet)this.drain(amount,true);
    if(!n.hp)this.killed(n);
  }
  killed(n){
    if(n.reported)return;
    n.reported=true;
    if(n.tags.includes('分裂')&&this.extra<6){this.extra+=2;this.spawn(false,true,n);this.spawn(false,true,n)}
    if(n.tags.includes('自爆'))this.zone(n,n,2.9,1100,1.4);
    if(this.b.blast)for(const q of this.alive())if(dist(q,n)<4)this.extraHit(q,this.base*1.1,'blast',false,n);
  }
  alive(){return this.units.filter(n=>n.hp>0)}
  get base(){return this.io.power(this.p)*this.power}
  proc(n,rec,dealt){
    if(this.phase!=='fight'||!dealt)return;
    const b=this.b,p=this.p,at=this.at;
    const pet=rec.pet||rec.weaponId==='spirit';
    this.drain(dealt,pet);
    if(!pet){
      const base=this.base;
      if(rec.weaponId===Rules.basic.id){
        const rest=this.alive().filter(t=>t!==n&&dist(t,p)<=15).sort((x,y)=>dist(n,x)-dist(n,y));
        const fire=(q,mul)=>this.extraHit(q,base*mul,'shot');
        if(b.double)fire(n.hp?n:rest[0],.6);
        if(b.five)for(let i=0;i<4;i++)fire(rest[i]?.hp?rest[i]:n,.45);
        if(b.fan)for(const side of [-1,1]){
          const q=rest.find(v=>v.hp&&((n.x-p.x)*(v.z-p.z)-(n.z-p.z)*(v.x-p.x))*side>0);
          if(q)fire(q,.5);
        }
        if(b.pierce)for(const q of rest){
          const dx=n.x-p.x,dz=n.z-p.z;
          if((q.x-n.x)*dx+(q.z-n.z)*dz>0&&Math.abs(dx*(q.z-n.z)-dz*(q.x-n.x))<1.7*dist(n,p))fire(q,.7);
        }
      }
      if(b.ice&&!n.tags.includes('霸体'))n.chill=at+2000;
      if(b.arc&&this.roll()<.25*b.arc)for(const q of this.alive().filter(q=>q!==n&&dist(q,n)<7).slice(0,3))this.extraHit(q,base,'arc',false,n);
      if(n.hp)for(const id of ['fire','poison']){
        if(!b[id])continue;
        const fire=id==='fire';
        n.status.apply({id,duration:fire?3:4,tickInterval:1,stackPolicy:'stack',maxStacks:fire?1:4,
          onTick:({stacks})=>this.extraHit(n,base*(fire?.32*b.fire:.14*stacks),id,false,n)});
      }
    }
    if(!n.hp)this.killed(n);
  }
  hurt(n,raw){
    const p=this.p,at=this.at,b=this.b;
    if(p.hp<=0||at<this.inv)return 0;
    if(this.io.predict?.(p,n,at)||p.foretold){p.foretold=false;this.io.evade(this,n);return 0}
    if(b.dodge&&this.roll()<.12*b.dodge){this.io.evade(this,n);return 0}
    const reduced=Rules.mitigate(raw*(p.classId==='card'?.8:1)*this.taken*(this.curse?1.2:1)*(at<n.weaken?.8:1)*Rules.incomingDamageMul(n.level,p.level),this.io.armor(p));
    const absorbed=Math.min(reduced,this.barrier);this.barrier-=absorbed;
    const dmg=this.io.absorb(p,reduced-absorbed,at);
    if(!dmg)return 0;
    p.hp=Math.max(0,p.hp-dmg);p.lastCombatAt=at;
    if(!p.hp&&b.immortal&&!this.immortal){this.immortal=true;p.hp=1;this.inv=at+3000}
    else if(!p.hp&&b.revive&&!this.revived){this.revived=true;p.hp=Math.ceil(p.maxHp*.5);this.inv=at+1800}
    else if(b.escape&&!this.escape&&p.hp>0&&p.hp<p.maxHp*.2){this.escape=true;this.inv=at+3000}
    if(n.tags.includes('吸血')&&n.hp)n.hp=Math.min(n.maxHp,n.hp+dmg*2);
    if(n.tags.includes('冰霜'))p.slowUntil=at+1500;
    if(b.reflect)this.extraHit(n,.8*dmg*b.reflect,'reflect');
    this.io.hit(this,n,dmg);
    return dmg;
  }
  zone(n,t,r,ms,mul,poison=false){
    if(this.hazards.length<10)this.hazards.push({n,x:t.x,z:t.z,r,end:this.at+ms,mul,poison});
  }
  danger(){
    return this.hazards.map(h=>[h.x,h.z,h.r,h.poison?'poison':'blast']);
  }
  ability(id,seconds,fn,first=seconds){
    if(!this.b[id])return;
    if(this.timers[id]==null)this.timers[id]=first;
    if(this.time>=this.timers[id]){
      this.timers[id]=this.time+seconds;fn();
    }
  }
  effects(){
    const p=this.p,base=this.base,at=this.at,live=this.alive().sort((x,y)=>dist(x,p)-dist(y,p));
    const pet=(id,seconds,k,count=1)=>this.ability(id,seconds/this.petRate,()=>{
      for(let i=0;i<count;i++)this.extraHit(live[i%live.length]||live[0],base*k,id,true);
    },.5);
    if(this.time%1===0){
      this.credit=this.petCredit=0;
      if(this.b.heal&&live.length)this.heal(p.maxHp*.01);
    }
    this.ability('shield',10,()=>this.barrier=Math.round(p.maxHp*.1),.25);
    pet('clone',1,.65);pet('mirror',1,.4,2);pet('birds',4,.72,3);pet('gun',1.5,1.15);pet('twin',1,.6);
    this.ability('orbit',1/this.petRate,()=>live.forEach(n=>{if(dist(n,p)<3.8)this.extraHit(n,base*.65,'orbit',true)}));
    this.ability('bolt',5,()=>live.slice(0,4).forEach(n=>this.extraHit(n,base*1.9,'bolt')));
    this.ability('stop',20,()=>live.forEach(n=>{if(!n.boss&&!n.tags.includes('霸体')){n.sleepUntil=at+3000;n.freeze=at+3000;n.windup=0}}),4);
    this.ability('pull',8,()=>live.forEach(n=>{if(dist(n,p)<9&&!n.boss&&!n.tags.includes('霸体')){n.x=.2*n.x+.8*p.x;n.z=.2*n.z+.8*p.z}}),3);
    this.ability('hole',10,()=>{if(live.length)this.hole={x:live[0].x,z:live[0].z,end:at+3000}},3);
    if(this.hole?.end>at)for(const n of live)if(dist(n,this.hole)<8){
      if(!n.boss&&!n.tags.includes('霸体')){n.x+=.21*(this.hole.x-n.x);n.z+=.21*(this.hole.z-n.z)}
      if(this.time%.5===0)this.extraHit(n,base*.28,'hole',false,this.hole);
    }
  }
  enemy(n){
    const p=this.p,at=this.at,has=t=>n.tags.includes(t);
    n.status.tick(.25);
    if(!n.hp||at<n.sleepUntil||at<n.freeze||this.io.turnMonster?.(n,at))return;
    if(at>=n.procs){
      n.procs=at+7500;
      if(has('治愈'))for(const q of this.alive())if(q!==n)q.hp=Math.min(q.maxHp,q.hp+Math.ceil(q.maxHp*.035));
      if(has('闪现')&&!n.windup){n.x=p.x*.8;n.z=p.z*.8;n.next=at+400}
      if(has('召唤')&&this.extra<6){this.extra++;this.spawn(false,true,n)}
    }
    const f=this.floor,speed=(has('迅捷')?2:1)*(at<n.slowUntil?.45:at<n.chill?.65:1);
    const d=dist(n,p),hurry=has('狂暴')?Math.max(.48,n.hp/n.maxHp):1;
    n.moving=false;
    if(n.windup){
      if(at>=n.windup){
        if(this.io.inside(p,n.tx,n.tz,n.aoeRange))this.hurt(n,n.power);
        if(has('剧毒'))this.zone(n,{x:n.tx,z:n.tz},2.5,1500,.55,true);
        n.windup=0;n.next=at+Math.max(650,(2050-f*54)*hurry);
      }
    }else if(d>(n.ranged?15:2.45)){
      const t=Math.min(1,(.72+f*.031)*speed/d);
      n.angle=Math.atan2(p.x-n.x,p.z-n.z);n.x+=(p.x-n.x)*t;n.z+=(p.z-n.z)*t;n.moving=true;
    }else if(at>=n.next&&this.units.filter(q=>q.hp&&q.windup).length<(f>12?3:2)){
      n.tx=p.x;n.tz=p.z;n.aoeRange=(n.boss?3.35:1.95)+f*.035;
      n.windupKind='aoe';n.castMs=Math.round((n.boss?1470:1270)-f*22);n.windup=at+n.castMs;
      // Later ranged attackers occasionally lead a runner. Lock the ground mark
      // before resolving damage, so changing direction always works.
      const lead=this.prev&&f>=6&&n.ranged&&(n.boss||n.spawnSeq%2===0)&&dist(p,this.prev)>.45;
      let ahead;
      if(lead){
        const k=Math.min(4.2,9/dist(p,this.prev));
        ahead={x:p.x+(p.x-this.prev.x)*k,z:p.z+(p.z-this.prev.z)*k};
        const norm=Math.max(1,Math.hypot(ahead.x,ahead.z)/11.3);
        ahead.x/=norm;ahead.z/=norm;
        if(!n.boss){n.tx=ahead.x;n.tz=ahead.z}
      }
      if(n.boss){
        const a=this.roll()*Math.PI;
        for(let i=0;i<(f>=10?4:2);i++){
          const theta=a+i*Math.PI/2;
          this.zone(n,i===0&&ahead?ahead:{x:p.x+Math.sin(theta)*4,z:p.z+Math.cos(theta)*4},2.35,n.castMs+260,.73);
        }
      }
    }
  }
  tick(at){
    this.at=at;
    if(this.phase==='done')return;
    if(at>=this.until){
      if(this.phase==='fight')return this.end('本层超时');
      if(this.phase==='event')return this.event(['shop','devil','elite'].includes(this.kind)?1:0);
      return this.act({id:this.id,rev:this.rev,action:'choose',index:0});
    }
    if(this.phase!=='fight')return;
    if(this.p.hp<=0)return this.end('本轮结束');
    this.time+=.25;
    this.runner.update(.25);
    this.effects();
    for(const n of this.alive())this.enemy(n);
    this.hazards=this.hazards.filter(h=>{
      if(h.end>at)return true;
      if(this.io.inside(this.p,h.x,h.z,h.r))this.hurt(h.n,h.n.power*h.mul);
      return false;
    });
    if(this.p.hp<=0)return this.end('本轮结束');
    if(!this.pending&&!this.alive().length&&!this.hazards.length)return this.finishFloor();
    this.prev={x:this.p.x,z:this.p.z};
    this.io.sync(this);
  }
}
module.exports={Run,rooms};
