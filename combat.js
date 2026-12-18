// 浏览器与服务端共用。所有时长为毫秒，距离为世界米。
(function () {
  'use strict';
  // The celebration's original local layout is translated as a unit.
  const partyOffset=Object.freeze([-66,-28]);
  const partyPoint=(x,z)=>[x+partyOffset[0],z+partyOffset[1]];
  const qingdaoPoint=(x,z)=>[x-84,z-28];
  const qingdaoCenter=Object.freeze(qingdaoPoint(-90,25));
  const partyStage=Object.freeze(partyPoint(-64,0));
  const partyThief=Object.freeze([-123,-51]);
  const classes = {
    card: { id:'card', emoji:'🃏', name:'近景魔术师', hp:100, speedMul:1.10, haste:1.2, dmgMul:1, jumpV:8.2,
      desc:'出牌 10 米，攻速 +20%，移速 +10%，普攻吸血 3%。普攻有 30% 概率双翻，拉近敌人后开扇，强选强化下一发普攻。' },
    stage: { id:'stage', emoji:'🎩', name:'舞台魔术师', hp:140, speedMul:.95, haste:1, dmgMul:1.1, jumpV:10.6,
      desc:'飞牌 15 米，基础伤害 +10%。出鸽弹射，吞火灼烧，雪花纸群攻，彩带护身，击杀有机会触发烟花。' },
    mentalist: { id:'mentalist', emoji:'🔮', name:'心灵魔术师', hp:100, speedMul:1, haste:1, dmgMul:1, jumpV:8.2,
      desc:'读心普攻 15 米，标记易伤。预言必闪下一击，催眠扰乱怪物 5 秒，暗示恢复生命，通灵召唤灵体。' },
  };
  // 固定普攻。cards 是与旧客户端兼容的协议 ID，外观独立于攻击属性。
  const basic = Object.freeze({id:'cards',dmg:10,ms:650,speed:30,range:15});
  const skillRange=30;
  // One catalogue for the shop, saved equipment, rendering and server combat.
  // Legacy *-star keys stay tier III. New tier IV star pieces use *-nova.
  const effects = {
    card:{name:'飞牌',color:'#ffe3a1'}, mind:{name:'心波',color:'#cb97ff'},
    white:{name:'白色光球',color:'#f9fbff'},blue:{name:'蓝色光球',color:'#409eff'},
    red:{name:'红色光球',color:'#ff464c'},heart:{name:'爱心',color:'#ff659c'},
    star:{name:'星星',color:'#ffcf42'},moon:{name:'月亮',color:'#9f9bff'},
    lightning:{name:'闪电',color:'#43f5ff'}
  };
  const gear=[];
  function row(tier,ids,names,fx,color,trim,style,prices,values){
    const set=tier===4?fx:'';
    ['wand','hat','robe'].forEach((slot,i)=>{
      const id=slot+'-'+(typeof ids==='string'?ids:ids[i]);
      const stat=['atk','def','hp'][i];
      const item={id,slot,name:names[i],tier,set,price:prices[i],[stat]:values[i],color,trim,gem:effects[fx].color};
      if(slot==='wand')item.fx=fx;
      if(slot==='hat')item.hatStyle=style;
      gear.push(Object.freeze(item));
    });
  }
  row(1,['wood','apprentice','coarse'],['普通法杖','学徒尖顶帽','粗布长袍'],'white','#746195','#e3d4b1','cone',[80,100,90],[2,2,20]);
  row(2,['silver','wide','tail'],['蓝宝石法杖','蓝宝石礼帽','蓝宝石燕尾服'],'blue','#184ca6','#b0e1ff','wide',[180,220,200],[4,4,45]);
  row(3,'star',['红宝石法杖','红宝石法帽','红宝石法袍'],'red','#a3233b','#ffbd78','spire',[350,450,420],[7,7,80]);
  for(const [key,fx,color,trim,style] of [
    ['heart','heart','#b82e65','#ffcebb','heart'],['nova','star','#373891','#ffce63','star'],
    ['moon','moon','#4e357f','#badbff','moon'],['lightning','lightning','#075a70','#75f6f1','lightning']
  ]){
    const label=effects[fx].name;
    row(4,key,[label+'法杖',label+'法帽',label+'法袍'],fx,color,trim,style,[3000,3000,3000],[9,9,100]);
  }
  Object.freeze(gear);
  const gearById=Object.freeze(Object.fromEntries(gear.map(item=>[item.id,item])));
  const effectFor=(job,wand)=>gearById[wand]?.fx || (job==='mentalist'?'mind':'card');
  const skills = {
    card: [
      {id:'fan',name:'开扇',cd:4500,tip:'自由施放，正面半圆 10 米，190% 技能伤害'},
      {id:'pull',name:'拉牌',cd:7500,tip:'拉到面前 2 米，遇领主改为向前突进'},
      {id:'forced',name:'强选',cd:12000,tip:'自动蓄力，下一发普攻三倍，不叠加暴击或双翻'},
      {id:'doubleFlip',name:'双翻',cd:0,tip:'被动 · 普攻 30% 概率双倍'},
    ],
    stage: [
      {id:'dove',name:'出鸽',cd:2000,tip:'20 米首击 120%，再弹射 3 次，每跳 75%，同目标不重复'},
      {id:'bonfire',name:'吞火',cd:10000,tip:'半径 2.8 米，立即灼烧，每秒 65%，共 4 次'},
      {id:'snowfall',name:'雪花纸',cd:14000,tip:'半径 4 米，210% 群体伤害并减速 2 秒'},
      {id:'ribbon',name:'彩带',cd:20000,tip:'光盾吸收 35% 最大生命值的伤害，持续 8 秒'},
    ],
    mentalist: [
      {id:'foretell',name:'预言',cd:14000,tip:'必定闪避下一次伤害攻击，触发前持续有效，不叠加'},
      {id:'hypnosis',name:'催眠',cd:10000,tip:'小怪混乱 5 秒，精英减半，首领减攻 20%，玩家短暂入睡'},
      {id:'suggestion',name:'暗示',cd:16000,tip:'自我暗示，恢复 18% 最大生命'},
      {id:'summon',name:'通灵',cd:600,tip:'召唤灵体助战，再次点击切换跟随、停止或攻击'},
    ],
  };
  const basicRange = classId => classId==='card' ? 10 : basic.range;
  const attackMs = job => Math.round(basic.ms / job.haste);
  const range = (a,b) => Math.hypot(a.x-b.x,a.z-b.z);
  function score(a,b,angle,maxDist,arc=60) {
    const d=range(a,b);
    if(d>maxDist) return Infinity;
    const dot=d<.1?1:((b.x-a.x)*Math.sin(angle)+(b.z-a.z)*Math.cos(angle))/d;
    const degrees=Math.acos(Math.min(1,Math.max(-1,dot)))*180/Math.PI;
    return degrees>arc+.001 ? Infinity : d+degrees*.4;
  }
  // Damage is finalized on the server. Shared functions also power the balance checks.
  // The island and original activities keep their level 10 stat ceiling.
  // HP +7%/lv, attack +12%/lv, crit 5%→9.5%, armor = 3*lv + 4*hatDef.
  const ISLAND_CAP=10, MAX_LEVEL=20, POTION_MS=3000;
  const XP_FOR_LEVEL=[0,0,15,40,80,140,225,340,490,680,910,1210,1610,2110,2760,3560,4560,5760,7210,8910,10910];
  const clampLevel=level=>Math.min(MAX_LEVEL,Math.max(1,Math.floor(Number(level)||1)));
  const islandLevel=level=>Math.min(ISLAND_CAP,clampLevel(level));
  const levelHpMul=level=>1+.07*(islandLevel(level)-1);
  const levelAttackMul=level=>1+.12*(islandLevel(level)-1);
  const damageScale=level=>levelAttackMul(level);
  const critChanceFor=level=>5+.5*(islandLevel(level)-1);
  const armorFor=(level,hatDef)=>3*islandLevel(level)+4*Math.max(0,Number(hatDef)||0);
  const armorDR=armor=>{const a=Math.max(0,Number(armor)||0);return a/(a+100);};
  const power=(job,level,wandAttack=0)=>Math.round(basic.dmg*job.dmgMul*damageScale(level))+Math.max(0,Number(wandAttack)||0);
  // armor rating -> damage taken multiplier 100/(100+armor)
  const mitigate=(raw,armor)=>Math.max(1,Math.round(raw*100/(100+Math.max(0,Number(armor)||0))));
  // Level-gap soft suppression for monsters above the player's level.
  const levelGap=(monsterLevel,playerLevel)=>Math.max(0,clampLevel(monsterLevel)-clampLevel(playerLevel));
  const hitChance=(monsterLevel,playerLevel)=>Math.max(.10,1-.20*levelGap(monsterLevel,playerLevel));
  const levelDamageMul=(monsterLevel,playerLevel)=>Math.max(.10,1-.28*levelGap(monsterLevel,playerLevel));
  const incomingDamageMul=(monsterLevel,playerLevel)=>Math.min(2.5,1+.22*levelGap(monsterLevel,playerLevel));
  const quality=tier=>tier>=4?{id:'epic',name:'史诗',color:'#c77dff'}:tier===3?{id:'rare',name:'精良',color:'#4da3ff'}:tier===2?{id:'uncommon',name:'优秀',color:'#4ddb7c'}:{id:'common',name:'普通',color:'#f2ead8'};
  const ITEM_QUALITY={dvd:{id:'poor',name:'垃圾',color:'#9aa0a6'}};
  const SAFE_ZONES = [
    { x: 0, z: 28, r: 15 }, // 出生点
    { x: 0, z: 0, r: 12 },  // 喷泉
    { x: partyStage[0], z: partyStage[1], r: 18 }, // 生日舞台与后场
  ];
  function inSafeZone(x, z) { return SAFE_ZONES.some(s => Math.hypot(x - s.x, z - s.z) <= s.r); }
  // 只把大型实体算作弹道遮挡；树木、灯柱等小物件不参与服务器视线判定。
  const SIGHT_BLOCKERS = [
    { x: 0, z: 0, r: 5 },                                   // 中央喷泉
    { x: -6, z: -68, r: 5 }, { x: 0, z: -68, r: 5 }, { x: 6, z: -68, r: 5 }, // 魔术城堡主体
    { x: -5, z: -63.8, r: 3.3 }, { x: 8.3, z: -64.6, r: 2.2 },              // 城堡门楼与侧塔
    { x: 10, z: 77, r: 4.5 },                               // 培根魔术商店（新奥莱布局）
    ...[[ -64,4.7,2.2],[-64,-4.7,1.5],...[ -6,-3,0,3,6 ].map(z=>[-70,z,1.45])].map(([x,z,r])=>{
      const [wx,wz]=partyPoint(x,z);
      return {x:wx,z:wz,r};
    }),
  ];
  // 主体矩形在各建筑的局部坐标中定义，入口触发区留在正面外侧。
  const buildings=[
    [-5.3,47.8,1.95,1.05,-.13], // 奥莱入口 Magic Stack
    // 奥莱重排后：五栋大建筑中心 = 前脸74 + 进深/2（造梦16×8、服饰18×8、培根20×9、招商14×7、医院20×9）+ 东附楼12×7 + 西侧楼12×6（与客户端圆形围链同位置）
    [-34,78,16,8],[-14,78,18,8],[10,78.5,20,9],[30,77.5,14,7],[50,78.5,20,9],[68,77.5,12,7],
    [-51,57,6,12],[0,-71.5,28,17], // 西侧楼：身体中心(-51,57)，旋转后宽6深12
    [-38+16.55*Math.sin(-1.91),42+16.55*Math.cos(-1.91),18,33.1,-1.91], // 旮旯剧场：与内部 18×33.1 同尺寸
    [88+5*Math.sin(Math.PI/2),24+5*Math.cos(Math.PI/2),16,10,Math.PI/2], // BPCC 印厂（东区）：16×10 同尺寸
    [134+3*Math.sin(.89),106+3*Math.cos(.89),17,6,.89],
    [-42,162,7,5,.4],[132,82,3.2,2.4,.3],[-175,-116,3.2,2.2,.2],
    [0,-190,210,58],[0,-234,150,34],[-45,-261,6,20],[0,-261,6,20],[45,-261,6,20], // 机场航站楼/指廊/登机桥
    [-96,-154.8,0.8,0.8],[-81,-154.8,0.8,0.8],[-66,-154.8,0.8,0.8],[-51,-154.8,0.8,0.8],[-36,-154.8,0.8,0.8],[36,-154.8,0.8,0.8],[51,-154.8,0.8,0.8],[66,-154.8,0.8,0.8],[81,-154.8,0.8,0.8],[96,-154.8,0.8,0.8],[45.2,-151.4,0.8,0.8],[45.2,-133.0,0.8,0.8],[45.2,-114.6,0.8,0.8],[68,-151.4,0.8,0.8],[68,-133.0,0.8,0.8],[68,-114.6,0.8,0.8],[90.8,-151.4,0.8,0.8],[90.8,-133.0,0.8,0.8],[90.8,-114.6,0.8,0.8],[94.3,-149.8,3.8,5.0],[45.2,-144.6,1.6,1.8],[-11.2,-113.5,0.6,0.6],[1.2,-113.5,0.6,0.6], // 首都机场 T3红柱 / P3柱 / 核心筒 / 收费亭 / 龙门架
  ].map(([x,z,w,d,a=0])=>({x,z,u:w/2,v:d/2,c:Math.cos(a),s:Math.sin(a)}));
  function wallFraction(ax,az,bx,bz,pad=0){
    let hit=1;
    for(const {x,z,u,v,c,s} of buildings){
      const a=(ax-x)*c-(az-z)*s,b=(ax-x)*s+(az-z)*c;
      const dx=(bx-ax)*c-(bz-az)*s,dz=(bx-ax)*s+(bz-az)*c;
      let lo=0,hi=hit;
      if(Math.abs(dx)<1e-8){if(Math.abs(a)>=u+pad)continue;}
      else {const t=(-u-pad-a)/dx,h=(u+pad-a)/dx;lo=Math.max(lo,Math.min(t,h));hi=Math.min(hi,Math.max(t,h));}
      if(Math.abs(dz)<1e-8){if(Math.abs(b)>=v+pad)continue;}
      else {const t=(-v-pad-b)/dz,h=(v+pad-b)/dz;lo=Math.max(lo,Math.min(t,h));hi=Math.min(hi,Math.max(t,h));}
      if(lo<hi)hit=lo;
    }
    return hit;
  }
  const insideWall=(q,x,z,u,v,c,s,r)=>{
    const a=(q.x-x)*c-(q.z-z)*s,b=(q.x-x)*s+(q.z-z)*c;
    return Math.abs(a)<u+r && Math.abs(b)<v+r;
  };
  function pushWalls(p,r){
    for(const {x,z,u,v,c,s} of buildings){
      const a=(p.x-x)*c-(p.z-z)*s,b=(p.x-x)*s+(p.z-z)*c;
      const dx=u+r-Math.abs(a),dz=v+r-Math.abs(b);
      if(dx<=0||dz<=0)continue;
      if(dx<dz){const k=a<0?-dx:dx;p.x+=k*c;p.z-=k*s;}
      else {const k=b<0?-dz:dz;p.x+=k*s;p.z+=k*c;}
    }
    // 重叠/相邻矩形（如航站楼+指廊）可能导致来回推；从所有重叠矩形里选最近的有效出口
    for(let pass=0;pass<4;pass++){
      const over=buildings.filter(b=>insideWall(p,b.x,b.z,b.u,b.v,b.c,b.s,r));
      if(!over.length)break;
      let best=null;
      for(const b of over){
        const a=(p.x-b.x)*b.c-(p.z-b.z)*b.s, bb=(p.x-b.x)*b.s+(p.z-b.z)*b.c;
        const cands=[[b.u+r,bb],[-b.u-r,bb],[a,b.v+r],[a,-b.v-r]];
        for(const [na,nb] of cands){
          const wx=b.x+na*b.c+nb*b.s, wz=b.z-na*b.s+nb*b.c;
          if(buildings.some(o=>insideWall({x:wx,z:wz},o.x,o.z,o.u,o.v,o.c,o.s,r)))continue;
          const d=(wx-p.x)**2+(wz-p.z)**2;
          if(!best||d<best.d)best={x:wx,z:wz,d};
        }
      }
      if(!best)break;
      p.x=best.x;p.z=best.z;
    }
    return p;
  }
  const petRanks=['2','3','4','5','6','7','8','9','10','J','Q','K','A'];
  // [bond gained, seconds before the same action earns points again]
  const petCare={pat:[2,60],bath:[4,600],play:[3,180],call:[1,120],feed:[0,0]};
  const petSteps=[0,10,25,45,70];
  function companion(id,xp=0){
    const i=petRanks.indexOf(id.slice(1)),suit=id[0],l=petSteps.filter(n=>xp>=n).length-1;
    const interval=Math.round([2500,2400,2300,2200,2100,2000,1900,1800,1700,1550,1400,1250,1100][i]/(1+l*.05));
    const power=({D:.22,C:.25,H:.28,S:.32})[suit]*[1,1.1,1.2,1.35,1.5][l];
    const chance=(suit==='S'?10:14)+Math.floor(i/2)+l*1.5;
    return {suit,rank:i,level:l+1,interval,power,chance,reach:4+l,heal:2+l,chain:l>=3?2:1,shield:4+2*l};
  }
  function friendship(entry,at=Date.now()){
    const bond=entry?.bond||0, age=entry?.careAt?at-entry.careAt:0;
    const title=['初识','熟悉','亲近','信赖','挚友','心有灵犀'][Math.floor(bond/20)];
    const mood=entry?.careAt&&age<600000?'开心':age>=86400000?'想你':age>=3600000?'犯困':'平静';
    return {title,mood,bond};
  }
  function deathLoss(gold,percent){return gold<10?0:Math.floor(gold*percent/100);}
  function sightBlocked(ax, az, bx, bz) {
    const dx = bx - ax, dz = bz - az, len2 = dx * dx + dz * dz;
    if (len2 < 1e-6) return false;
    if(wallFraction(ax,az,bx,bz)<1)return true;
    for (const b of SIGHT_BLOCKERS) {
      // 站在障碍边上射击不算被挡住；只有线段真的穿过障碍才拦截。
      if (Math.hypot(ax - b.x, az - b.z) <= b.r + 0.2) continue;
      if (Math.hypot(bx - b.x, bz - b.z) <= b.r + 0.2) continue;
      const t = Math.max(0, Math.min(1, ((b.x - ax) * dx + (b.z - az) * dz) / len2));
      if (Math.hypot(ax + dx * t - b.x, az + dz * t - b.z) < b.r) return true;
    }
    return false;
  }
  const creditRange=skillRange+4;
  const rules={partyOffset,partyPoint,partyStage,partyThief,qingdaoPoint,qingdaoCenter,petCare,companion,petRanks,petSteps,friendship,deathLoss,wallFraction,pushWalls,power,mitigate,creditRange,inSafeZone,sightBlocked,SIGHT_BLOCKERS,damageScale,classes,basic,skillRange,gear,gearById,effects,effectFor,skills,attackMs,basicRange,range,score,skillLock:300,
    ISLAND_CAP,POTION_MS,MAX_LEVEL,XP_FOR_LEVEL,clampLevel,levelHpMul,levelAttackMul,critChanceFor,armorFor,armorDR,levelGap,hitChance,levelDamageMul,incomingDamageMul,quality,ITEM_QUALITY,
    basicName:id=>({card:'出牌',stage:'飞牌',mentalist:'读心'})[id]||'普攻',
    factors:{fan:1.9,dove:1.2,bonfire:.65,snowfall:2.1,spirit:.9},
    mark:1.18,crit:1.5,critChance:10,flipChance:30,boostFlip:50,sleepMs:5000};
  if(typeof module==='object' && module.exports) module.exports=rules;
  else globalThis.MagicCombat=rules;
})();
