import * as T from '/three.module.js';

// 图案只在加载时绘制，所有人物和道具共享，不增加图片请求。
function paint(w,h,draw){
  const canvas=document.createElement('canvas');
  canvas.width=w; canvas.height=h;
  draw(canvas.getContext('2d'));
  const tex=new T.CanvasTexture(canvas);
  tex.colorSpace=T.SRGBColorSpace;
  return tex;
}
function circle(c,x,y,r,fill){
  c.beginPath(); c.arc(x,y,r,0,2*Math.PI);
  if(fill){ c.fillStyle=fill; c.fill(); } else c.stroke();
}
function lettering(c,text,x,y,size,color){
  c.fillStyle=color; c.textAlign='center'; c.textBaseline='middle';
  c.font=`bold ${size}px serif`; c.fillText(text,x,y);
}
const gold='#ffdb86';
const suits='♠♥♣♦';
const basic=map=>new T.MeshBasicMaterial({map,toneMapped:false});

// 配件比颜色更容易在小屏幕上辨认。每件套装共享自己的几种材质。
export function costume(id, robe, gold){
  const group=new T.Group();
  const material=color=>new T.MeshStandardMaterial({color,roughness:.72});
  const ivory=material(0xffead2), dark=material(0x251d39);
  const red=material(0x932641), teal=material(0x367c78);
  function part(geometry,mat,x,y,z){
    const mesh=new T.Mesh(geometry,mat);
    mesh.position.set(x,y,z);group.add(mesh);
    return mesh;
  }
  const box=(w,h,d,mat,x,y,z)=>part(new T.BoxGeometry(w,h,d),mat,x,y,z);
  const ring=(r,thick,mat,x,y,z)=>part(new T.TorusGeometry(r,thick,6,18),mat,x,y,z);
  const gem=(r,mat,x,y,z)=>part(new T.OctahedronGeometry(r),mat,x,y,z);
  function cloak(mat,length,width){
    const mesh=part(new T.CylinderGeometry(.37,width,length,12,1,true,Math.PI*.59,Math.PI*.82),
      mat.clone(),0,1.43-length/2,-.08);
    mesh.material.side=T.DoubleSide;
  }
  if(id==='card'){
    // 战士（近景魔术师）：粗肩甲 + 胸卡 + 腰间牌带 + 金徽，近战压迫感
    const card=new T.MeshBasicMaterial({map:cardPrint});
    for(const side of [-1,1]){
      const pauldron=part(new T.SphereGeometry(.21,10,8),gold,side*.44,1.46,.03);
      pauldron.scale.set(1.3,.85,1.05);
      box(.18,.56,.06,ivory,side*.13,1.17,.34).rotation.z=side*.31;
      box(.25,.76,.08,robe,side*.26,.46,-.37).rotation.z=side*.17;
      box(.24,.36,.05,gold,side*.36,.9,.30).rotation.z=side*.18;
    }
    for(let i=-1;i<=1;i++)box(.23,.32,.025,card,-.54+i*.10,1.16,.40).rotation.z=-i*.35;
    for(let i=-2;i<=2;i++)box(.13,.18,.03,card,i*.16,.97,.42).rotation.z=i*.06;
    gem(.12,gold,0,1.42,.42);
    ring(.16,.028,gold,0,1.30,.44);
  }else if(id==='mentalist'){
    // 道士（心灵魔术师）：青色长斗篷 + 头环 + 浮空水晶 + 手持玉
    cloak(teal,1.28,.72);
    ring(.46,.032,gold,0,2.21,-.11);
    for(let i=-1;i<=1;i++)gem(.085,ivory,i*.22,2.39-Math.abs(i)*.08,-.09);
    box(.024,.35,.022,gold,-.57,1.12,.34);
    gem(.145,teal,-.57,.91,.34);
    for(const x of [-.33,.33])part(new T.ConeGeometry(.12,.3,6),gold,x,2.02,-.20).rotation.x=.35;
    ring(.17,.025,teal,.5,1.26,.30).rotation.x=.4;
  }else if(id==='stage'){
    // 法师（舞台魔术师）：加长燕尾斗篷 + 大红宝石 + 双金花，华丽舞台感
    cloak(red,1.55,.88);
    for(const x of [-.37,.37])gem(.21,gold,x,1.37,.13).scale.set(1.25,.48,1);
    box(.23,.52,.06,ivory,0,1.14,.35);
    gem(.16,red,0,1.40,.42).scale.x=1.65;
    gem(.10,gold,0,1.24,.44);
    for(const side of [-1,1]){
      box(.16,.42,.04,red,side*.34,.78,-.40).rotation.x=.16;
      const puff=part(new T.SphereGeometry(.14,10,8),ivory,side*.42,1.30,.08);
      puff.scale.set(1.25,.7,1.05);
    }
  }else if(id==='escape'){
    cloak(dark,.68,.61);
    for(const x of [-.5,.56])ring(.135,.032,gold,x,1.04,.21).rotation.x=Math.PI/2;
    for(let i=0;i<3;i++)ring(.065,.022,gold,-.5-i*.075,.91-i*.1,.25).rotation.y=i*Math.PI/2;
    box(.55,.11,.05,ivory,0,1.62,.32).rotation.z=.12;
  }else if(id==='boss'||id==='elite'){
    cloak(dark,1.48,.81);
    for(const side of [-1,1]){
      part(new T.ConeGeometry(.19,.55,6),id==='boss'?gold:ivory,side*.43,1.56,.04).rotation.z=-side*.53;
    }
    for(let i=-2;i<=2;i++)part(new T.ConeGeometry(.091,.24+(.075*(2-Math.abs(i))),5),gold,i*.15,2.23,.15);
    gem(.19,red,0,1.18,.40);
  }else if(id==='healer'||id==='keeper'){
    cloak(id==='healer'?ivory:teal,.91,.63);
    ring(.22,.035,gold,-.48,1.24,.24);
    if(id==='healer'){
      box(.08,.27,.055,teal,-.48,1.24,.29);
      box(.25,.08,.055,teal,-.48,1.24,.29);
    }else gem(.16,teal,-.48,1.24,.29);
  }else if(id==='guard'){
    box(.52,.62,.3,material(0x24344d),0,1.22,.28);
    gem(.11,gold,0,1.38,.46);
    box(.62,.12,.34,material(0x171221),0,.98,.3);
    const baton=part(new T.CylinderGeometry(.035,.045,.62,8),dark,.58,.95,.34); baton.rotation.z=.5;
  }else if(id==='thief'){
    cloak(red,.8,.66);
    const sack=part(new T.SphereGeometry(.34,10,8),material(0x9a7a52),0,1.28,-.38); sack.scale.set(1,1.15,.72);
    box(.5,.14,.06,dark,0,1.8,.32);
  }else if(id==='vendorVeg'||id==='farmer'){
    box(.55,.72,.07,material(id==='farmer'?0x8a6a45:0xe8ddc8),0,1.08,.36);
    part(new T.CylinderGeometry(.3,.22,.3,10),material(0x9a7a52),-.55,.82,.32);
    for(let i=0;i<3;i++)part(new T.SphereGeometry(.11,8,6),material(0x67b35a),-.62+i*.14,1.0,.4);
    if(id==='farmer'){
      const hoe=part(new T.CylinderGeometry(.03,.03,1.25,6),dark,.58,1.05,.3); hoe.rotation.z=.45;
      box(.3,.06,.12,material(0x8f8a94),.78,.55,.3);
    }
  }else if(id==='vendorMeat'){
    box(.55,.72,.07,red,0,1.08,.36);
    box(.5,.34,.08,material(0xb85a2b),.55,.95,.38).rotation.z=-.2;
    box(.3,.05,.12,material(0xdfe6ee),.62,1.18,.42).rotation.z=.6;
  }else if(id==='vendorCake'){
    box(.55,.72,.07,material(0xffb9d9),0,1.08,.36);
    box(.52,.3,.42,material(0xfff2f6),0,.92,.48);
    box(.54,.08,.44,material(0xff8fb3),0,1.1,.48);
  }else if(id==='vendorFlower'){
    box(.5,.66,.07,material(0xff8fb3),0,1.08,.36);
    part(new T.CylinderGeometry(.28,.2,.3,10),material(0x9a7a52),-.55,.84,.34);
    for(let i=0;i<4;i++)part(new T.SphereGeometry(.12,8,6),material(i%2?0xff8fb3:0xffd76a),-.66+i*.16,1.02,.42);
  }else if(id==='vendorAdmin'){
    box(.52,.66,.07,material(0x6b4a2f),0,1.1,.36);
    box(.4,.5,.06,material(0xf2ead8),-.5,.98,.36).rotation.z=.12;
    box(.42,.06,.08,dark,-.5,1.24,.38);
  }else if(id==='herbalist'){
    box(.52,.68,.07,material(0x3f8f5f),0,1.08,.36);
    part(new T.CylinderGeometry(.28,.2,.3,10),material(0x9a7a52),-.55,.84,.34);
    for(let i=0;i<3;i++)part(new T.ConeGeometry(.09,.3,6),material(0x5da244),-.62+i*.14,1.05,.42);
  }else if(id==='shepherd'){
    cloak(material(0x8a6a45),.85,.62);
    const staff=part(new T.CylinderGeometry(.03,.035,1.7,6),dark,.58,1.15,.3); staff.rotation.z=.12;
    box(.34,.3,.14,material(0x9a7a52),-.5,.85,.3);
  }else if(id==='fisher'){
    box(.52,.66,.07,material(0x2e7fd9),0,1.1,.36);
    const rod=part(new T.CylinderGeometry(.015,.025,1.9,6),dark,.62,1.25,.55); rod.rotation.x=1.05; rod.rotation.z=-.25;
    part(new T.CylinderGeometry(.2,.16,.3,10),material(0x8f8a94),-.55,.75,.32);
  }else if(id==='hermit'){
    cloak(material(0x8a8578),1.3,.72);
    const beard=part(new T.ConeGeometry(.17,.6,8),ivory,0,1.42,.34); beard.rotation.x=Math.PI;
    const staff=part(new T.CylinderGeometry(.03,.035,1.6,6),dark,.56,1.1,.3); staff.rotation.z=.15;
  }else if(id==='gatekeeper'){
    cloak(material(0x6b4a2f),.95,.64);
    part(new T.SphereGeometry(.13,10,8),new T.MeshBasicMaterial({color:0xffd98d}),-.55,1.05,.38);
    box(.3,.08,.05,gold,-.55,1.22,.38);
    ring(.13,.025,gold,.42,.92,.34);
  }else if(id==='coinMaster'){
    box(.54,.68,.07,material(0x3a2c1c),0,1.1,.36);
    box(.56,.09,.08,gold,0,1.42,.37);
    const coin=part(new T.CylinderGeometry(.34,.34,.06,20),new T.MeshStandardMaterial({color:0xdfe6ee,metalness:.75,roughness:.3}),.56,1.12,.42);
    coin.rotation.x=Math.PI/2;
  }else if(id==='usher'){
    box(.54,.7,.07,material(0x7a1f2b),0,1.1,.36);
    box(.3,.5,.08,ivory,0,1.18,.4);
    const flash=part(new T.CylinderGeometry(.05,.06,.34,8),dark,.56,1.02,.38); flash.rotation.x=1.2;
    part(new T.SphereGeometry(.07,8,6),new T.MeshBasicMaterial({color:0xfff2b0}),.56,1.05,.58);
    box(.22,.16,.03,material(0xfff6e0),-.3,1.32,.4);
  }else if(id==='weddingHost'){
    // 世安：灰蓝西装 + 黑衬衫黑领带 + 手持话筒与台词纸 + 黑色短发背头 + 笑脸
    box(.56,.74,.07,material(0x74839c),0,1.08,.36);
    box(.24,.66,.05,material(0x1d1d26),0,1.12,.405);
    for(const side of [-1,1]) box(.16,.5,.04,material(0x5d6c86),side*.19,1.28,.42).rotation.z=side*.28;
    box(.11,.11,.045,dark,0,1.4,.435);
    box(.085,.5,.04,dark,0,1.14,.435);
    for(const y of [.98,.82]) part(new T.SphereGeometry(.035,8,6),dark,0,y,.405);
    box(.14,.05,.03,ivory,.19,1.3,.43);
    const mic=part(new T.CylinderGeometry(.035,.045,.34,8),dark,.57,.98,.4); mic.rotation.z=-.35;
    part(new T.SphereGeometry(.085,10,8),material(0x2b2b33),.63,1.17,.42);
    box(.26,.34,.02,ivory,-.55,.95,.38).rotation.z=.15;
    const hair=part(new T.SphereGeometry(.365,14,10),material(0x17141c),0,1.95,-.03); hair.scale.set(1,.62,1);
    const smile=part(new T.TorusGeometry(.085,.014,6,14,Math.PI),dark,0,1.6,.315); smile.rotation.z=Math.PI;
  }else if(id==='balloons'){
    box(.52,.7,.07,material(0xd979a8),0,1.08,.36);
    const bcols=[0xff5c5c,0xffd23f,0x4aa3ff,0xff8fb3];
    for(let i=0;i<4;i++){
      part(new T.SphereGeometry(.115,10,8),material(bcols[i]),.48+(i%2)*.18,1.32+((i/2)|0)*.2,.42);
      const str=part(new T.CylinderGeometry(.012,.012,.5,4),dark,.55,1.02,.4); str.rotation.z=.25-(i%2)*.4;
    }
    box(.3,.06,.1,ivory,-.5,.9,.38);
  }else if(id==='headphones'){
    box(.52,.7,.07,material(0x2e4a73),0,1.08,.36);
    const band=part(new T.TorusGeometry(.37,.04,8,20,Math.PI),dark,0,1.78,.02); band.rotation.x=.12;
    for(const s of [-1,1]){
      const cup=part(new T.CylinderGeometry(.11,.11,.09,10),dark,s*.38,1.74,.03); cup.rotation.z=Math.PI/2;
    }
    const boom=part(new T.CylinderGeometry(.018,.018,.42,6),dark,.3,1.58,.3); boom.rotation.set(.5,0,.8);
  }else if(id==='shadowBoss'){
    cloak(material(0x171221),1.62,.92);
    box(.5,.9,.06,material(0x6e1626),0,1.05,.36);
    box(.44,.52,.05,ivory,0,1.8,.33);
    box(.3,.45,.04,material(0x0a0a12),.54,1.08,.42).rotation.z=-.15;
    gem(.1,gold,.54,1.32,.46);
  }else{
    cloak(id==='raider'?red:dark,.69,.61);
    box(.63,.13,.07,id==='raider'?red:ivory,0,1.61,.31);
    gem(.15,gold,-.39,1.17,.28);
  }
  for(const mat of [ivory,dark,red,teal]){
    if(!group.children.some(mesh=>mesh.material===mat))mat.dispose();
  }
  return group;
}
/* 非人形敌人专属身体：返回与 createWizard 兼容的适配对象（root/body/boots/arm/label 由调用方补） */
function creatureAdapter(root, body, opts = {}) {
  const dummyMat = () => new T.MeshStandardMaterial({ color: 0x888888, roughness: .8 });
  const dummy = new T.Group();
  return {
    root, body,
    boots: opts.boots || [dummy, dummy],
    arm: opts.arm || dummy,
    offArm: opts.offArm || dummy,
    animParts: opts.animParts || {},
    robeMat: dummyMat(), orbMat: dummyMat(),
    hat: dummy, brim: dummy, hatBand: dummy,
  };
}
export function makeRabbitCreature() {
  const root = new T.Group(), body = new T.Group(); root.add(body);
  const grey = new T.MeshStandardMaterial({ color: 0xb9b3ad, roughness: .9 });
  const light = new T.MeshStandardMaterial({ color: 0xf2ead8, roughness: .9 });
  const pink = new T.MeshStandardMaterial({ color: 0xffb9c4, roughness: .8 });
  const black = new T.MeshStandardMaterial({ color: 0x171221, roughness: .6 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const hips = add(new T.SphereGeometry(.42, 14, 12), grey, 0, .42, -.05); hips.scale.set(1, .82, 1.25);
  add(new T.SphereGeometry(.33, 14, 12), light, 0, .62, .28);
  add(new T.SphereGeometry(.3, 16, 14), grey, 0, .98, .42);
  add(new T.SphereGeometry(.17, 12, 10), light, 0, .9, .58);
  const ears = [];
  for (const sx of [-1, 1]) {
    const ear = new T.Group(); ear.position.set(sx * .15, 1.2, .36); body.add(ear);
    const outer = new T.Mesh(new T.ConeGeometry(.1, .55, 8), grey); outer.position.y = .28; outer.scale.z = .55; outer.castShadow = true; ear.add(outer);
    const inner = new T.Mesh(new T.ConeGeometry(.055, .4, 8), pink); inner.position.set(0, .26, .045); inner.scale.z = .4; ear.add(inner);
    ears.push(ear);
  }
  const hatG = new T.Group(); hatG.position.set(.08, 1.32, .42); hatG.rotation.z = .14; body.add(hatG);
  const brim = new T.Mesh(new T.CylinderGeometry(.3, .3, .04, 16), black); hatG.add(brim);
  const top = new T.Mesh(new T.CylinderGeometry(.2, .22, .32, 16), black); top.position.y = .17; top.castShadow = true; hatG.add(top);
  for (const sx of [-1, 1]) add(new T.SphereGeometry(.045, 8, 6), black, sx * .12, 1.03, .68);
  add(new T.SphereGeometry(.06, 8, 6), pink, 0, .93, .74);
  add(new T.BoxGeometry(.12, .12, .03), light, 0, .82, .72);
  const pawL = new T.Group(); pawL.position.set(-.2, .55, .5); body.add(pawL);
  const pawR = new T.Group(); pawR.position.set(.2, .55, .5); body.add(pawR);
  for (const paw of [pawL, pawR]) {
    const p = new T.Mesh(new T.SphereGeometry(.11, 10, 8), grey); p.scale.set(1, .7, 1.5); p.position.set(0, -.05, .1); p.castShadow = true; paw.add(p);
  }
  const heldCard = new T.Mesh(new T.BoxGeometry(.3, .42, .03), new T.MeshBasicMaterial({ map: cardPrint }));
  heldCard.position.set(0, .58, .68); heldCard.rotation.x = -.25; body.add(heldCard);
  const feet = [];
  for (const sx of [-1, 1]) {
    const foot = new T.Group(); foot.position.set(sx * .2, .07, .18); body.add(foot);
    const f = new T.Mesh(new T.SphereGeometry(.17, 10, 8), grey); f.scale.set(1, .45, 1.9); f.castShadow = true; foot.add(f);
    feet.push(foot);
  }
  add(new T.SphereGeometry(.17, 10, 8), light, 0, .5, -.5);
  return creatureAdapter(root, body, { boots: feet, arm: pawR, offArm: pawL, animParts: { ears } });
}
export function makeDoveCreature() {
  const root = new T.Group(), body = new T.Group(); root.add(body);
  const white = new T.MeshStandardMaterial({ color: 0xf2f2f2, roughness: .85 });
  const grey = new T.MeshStandardMaterial({ color: 0xb9c2cc, roughness: .85 });
  const red = new T.MeshStandardMaterial({ color: 0xc12039, roughness: .6 });
  const orange = new T.MeshStandardMaterial({ color: 0xff9a3a, roughness: .6 });
  const black = new T.MeshStandardMaterial({ color: 0x171221, roughness: .6 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const torso = add(new T.SphereGeometry(.36, 14, 12), white, 0, 0, 0); torso.scale.set(1, .78, 1.45);
  add(new T.SphereGeometry(.26, 12, 10), grey, 0, .05, .3);
  add(new T.SphereGeometry(.21, 14, 12), white, 0, .22, .48);
  const beak = add(new T.ConeGeometry(.07, .24, 8), orange, 0, .2, .74); beak.rotation.x = Math.PI / 2;
  for (const sx of [-1, 1]) add(new T.SphereGeometry(.035, 8, 6), black, sx * .14, .28, .62);
  const band = add(new T.TorusGeometry(.17, .045, 8, 16), red, 0, .05, .38); band.rotation.x = 1.15;
  const makeWing = sx => {
    const wing = new T.Group(); wing.position.set(sx * .28, .12, 0); body.add(wing);
    const main = new T.Mesh(new T.BoxGeometry(1.15, .05, .5), white); main.position.x = sx * .58; main.castShadow = true; wing.add(main);
    const tip = new T.Mesh(new T.BoxGeometry(.5, .04, .34), grey); tip.position.set(sx * 1.25, 0, -.06); tip.rotation.y = -sx * .25; wing.add(tip);
    return wing;
  };
  const wingL = makeWing(-1), wingR = makeWing(1);
  for (let i = -1; i <= 1; i++) {
    const feather = add(new T.BoxGeometry(.16, .03, .5), grey, i * .16, .02, -.62);
    feather.rotation.y = -i * .28;
  }
  for (const sx of [-1, 1]) add(new T.ConeGeometry(.05, .22, 6), orange, sx * .12, -.32, .12).rotation.x = Math.PI;
  return creatureAdapter(root, body, { boots: [wingL, wingR], arm: wingR, offArm: wingL, animParts: { wingL, wingR } });
}
export function makeCrateCreature() {
  const root = new T.Group(), body = new T.Group(); root.add(body);
  const wood = new T.MeshStandardMaterial({ color: 0x9a7a52, roughness: .85 });
  const darkWood = new T.MeshStandardMaterial({ color: 0x6d5136, roughness: .9 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const legs = [];
  for (const [lx, lz] of [[-.35,-.35],[.35,-.35],[-.35,.35],[.35,.35]]) {
    const leg = new T.Group(); leg.position.set(lx, .45, lz); body.add(leg);
    const m = new T.Mesh(new T.CylinderGeometry(.09, .11, .45, 8), darkWood); m.position.y = -.22; m.castShadow = true; leg.add(m);
    legs.push(leg);
  }
  add(new T.BoxGeometry(1.05, .9, 1.05), wood, 0, .95, 0);
  for (const [x, z] of [[-.5,-.5],[.5,-.5],[-.5,.5],[.5,.5]]) add(new T.BoxGeometry(.12, .92, .12), darkWood, x, .95, z);
  add(new T.BoxGeometry(1.12, .1, .12), darkWood, 0, 1.32, .5);
  add(new T.BoxGeometry(1.12, .1, .12), darkWood, 0, .58, .5);
  const lid = new T.Group(); lid.position.set(0, 1.42, -.52); body.add(lid);
  const lidMesh = new T.Mesh(new T.BoxGeometry(1.15, .12, 1.1), wood); lidMesh.position.set(0, .06, .55); lidMesh.castShadow = true; lid.add(lidMesh);
  const eyeW = new T.MeshStandardMaterial({ color: 0xffffff, roughness: .4 }), eyeB = new T.MeshStandardMaterial({ color: 0x171221, roughness: .4 });
  for (const sx of [-1, 1]) {
    add(new T.SphereGeometry(.14, 10, 8), eyeW, sx * .26, 1.12, .54);
    add(new T.SphereGeometry(.06, 8, 6), eyeB, sx * .26, 1.12, .66);
    const armG = new T.Group(); armG.position.set(sx * .58, .95, .1); body.add(armG);
    const a = new T.Mesh(new T.CylinderGeometry(.09, .11, .5, 8), darkWood); a.position.set(sx * .2, -.18, 0); a.rotation.z = -sx * .5; armG.add(a);
    if (sx < 0) var armL = armG; else var armR = armG;
  }
  add(new T.BoxGeometry(.34, .07, .04), eyeB, 0, .82, .55);
  add(new T.BoxGeometry(.16, .22, .06), new T.MeshStandardMaterial({ color: 0xffd76a, metalness: .7, roughness: .3 }), 0, 1.28, .56);
  return creatureAdapter(root, body, { boots: [legs[2], legs[3]], arm: armR, offArm: armL, animParts: { lid, legs } });
}
export function makeRatCreature() {
  const root = new T.Group(), body = new T.Group(); root.add(body);
  const fur = new T.MeshStandardMaterial({ color: 0x8f8a94, roughness: .95 });
  const pink = new T.MeshStandardMaterial({ color: 0xe8a7b8, roughness: .8 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  const torso = add(new T.SphereGeometry(.3, 12, 10), fur, 0, .3, 0); torso.scale.set(.9, .62, 1.35);
  add(new T.SphereGeometry(.2, 12, 10), fur, 0, .36, .38);
  const snout = add(new T.ConeGeometry(.13, .3, 10), fur, 0, .32, .62); snout.rotation.x = Math.PI / 2;
  add(new T.SphereGeometry(.05, 8, 6), pink, 0, .32, .78);
  for (const sx of [-1, 1]) {
    add(new T.SphereGeometry(.11, 10, 8), fur, sx * .13, .52, .34);
    add(new T.SphereGeometry(.065, 8, 6), pink, sx * .13, .52, .42);
    add(new T.SphereGeometry(.035, 8, 6), new T.MeshStandardMaterial({ color: 0x171221 }), sx * .11, .42, .52);
    for (let wI = 0; wI < 2; wI++) {
      const whisker = add(new T.CylinderGeometry(.008, .008, .3, 4), pink, sx * .2, .3, .66);
      whisker.rotation.z = sx * (1.2 + wI * .3); whisker.rotation.y = -sx * .5;
    }
  }
  const tailSegs = [];
  let tailParent = body, tailPos = [0, .34, -.42];
  for (let i = 0; i < 3; i++) {
    const seg = new T.Group(); seg.position.set(...tailPos); tailParent.add(seg);
    const m = new T.Mesh(new T.CylinderGeometry(.035 - i * .006, .028 - i * .006, .34, 6), pink);
    m.position.set(0, .02, -.17); m.rotation.x = Math.PI / 2.3; m.castShadow = true; seg.add(m);
    tailSegs.push(seg);
    tailParent = seg; tailPos = [0, .06, -.34];
  }
  const feet = [];
  for (const [lx, lz] of [[-.18,.22],[.18,.22],[-.18,-.25],[.18,-.25]]) {
    const foot = new T.Group(); foot.position.set(lx, .14, lz); body.add(foot);
    const f = new T.Mesh(new T.SphereGeometry(.09, 8, 6), fur); f.scale.set(1, .55, 1.6); foot.add(f);
    feet.push(foot);
  }
  return creatureAdapter(root, body, { boots: [feet[0], feet[1]], animParts: { tailSegs, legs: feet } });
}
function makeQuadPet(o) {
  const root = new T.Group(), body = new T.Group(); root.add(body);
  const mat = (color, rough = .85, flat = false) => new T.MeshStandardMaterial({ color, roughness: rough, flatShading: flat });
  const mats = { body: mat(o.body, .85, o.flat), belly: mat(o.belly, .85, o.flat), leg: mat(o.leg, .85, o.flat), paw: mat(o.paw, .8, o.flat), dark: mat(0x241d2b, .6), pink: mat(0xff9db4, .7) };
  const add = (geo, m, x, y, z, parent = body) => { const mesh = new T.Mesh(geo, m); mesh.position.set(x, y, z); mesh.castShadow = true; parent.add(mesh); return mesh; };
  const legs = [];
  for (const [lx, lz] of [[-.17, .26], [.17, .26], [-.17, -.26], [.17, -.26]]) {
    const leg = new T.Group(); leg.position.set(lx, .36, lz); body.add(leg);
    const tube = new T.Mesh(new T.CylinderGeometry(.055, .065, .34, 8), mats.leg);
    tube.position.y = -.17; tube.castShadow = true; leg.add(tube);
    const paw = new T.Mesh(new T.BoxGeometry(.13, .07, .18), mats.paw);
    paw.position.set(0, -.35, .03); paw.castShadow = true; leg.add(paw);
    legs.push(leg);
  }
  const torso = add(new T.SphereGeometry(.34, 16, 12), mats.body, 0, .54, 0);
  torso.scale.set(1, .88, 1.45);
  const chest = add(new T.SphereGeometry(.25, 14, 12), mats.belly, 0, .5, .3);
  chest.scale.set(1, .92, .85);
  const headG = new T.Group(); headG.position.set(0, .7, .44); body.add(headG);
  const head = new T.Mesh(new T.SphereGeometry(.27, 18, 14), mats.body);
  head.castShadow = true; headG.add(head);
  const eyes = [];
  for (const sx of [-1, 1]) {
    const eye = new T.Mesh(new T.SphereGeometry(.038, 8, 8), mats.dark);
    eye.position.set(sx * .11, .04, .24); headG.add(eye); eyes.push(eye);
  }
  return { root, body, legs, headG, add, mats, eyes, mat };
}
export function makeFoxCreature() {
  const q = makeQuadPet({ body: 0xe8944f, belly: 0xfff3e0, leg: 0xe8944f, paw: 0xfff3e0 });
  const ears = [];
  for (const sx of [-1, 1]) {
    const ear = new T.Group(); ear.position.set(sx * .15, .22, -.02); ear.rotation.z = -sx * .15; q.headG.add(ear);
    const outer = new T.Mesh(new T.ConeGeometry(.1, .26, 8), q.mats.body); outer.position.y = .12; outer.castShadow = true; ear.add(outer);
    const inner = new T.Mesh(new T.ConeGeometry(.055, .16, 8), q.mats.pink); inner.position.set(0, .1, .045); ear.add(inner);
    ears.push(ear);
    const cheek = new T.Mesh(new T.SphereGeometry(.11, 10, 8), q.mats.belly);
    cheek.position.set(sx * .15, -.1, .14); q.headG.add(cheek);
  }
  const snout = q.add(new T.ConeGeometry(.13, .3, 10), q.mats.body, 0, -.07, .3, q.headG);
  snout.rotation.x = Math.PI / 2;
  q.add(new T.SphereGeometry(.045, 8, 8), q.mats.dark, 0, -.07, .46, q.headG);
  const tail = new T.Group(); tail.position.set(0, .56, -.48); tail.rotation.x = -.75; q.body.add(tail);
  const bush = new T.Mesh(new T.SphereGeometry(.24, 12, 10), q.mats.body);
  bush.scale.set(.85, .8, 1.6); bush.position.z = -.3; bush.castShadow = true; tail.add(bush);
  const tip = new T.Mesh(new T.SphereGeometry(.15, 10, 8), q.mats.belly);
  tip.position.set(0, 0, -.58); tail.add(tip);
  return creatureAdapter(q.root, q.body, { boots: [q.legs[2], q.legs[3]], arm: q.legs[1], offArm: q.legs[0], animParts: { legs: q.legs, ears, tail } });
}
export function makeCatCreature() {
  const q = makeQuadPet({ body: 0x8a6fd6, belly: 0xe6dcff, leg: 0x8a6fd6, paw: 0xfff6ff });
  const darkPurple = q.mat(0x4a3573, .8);
  const mint = q.mat(0x81e4bd, .7);
  const ears = [];
  for (const sx of [-1, 1]) {
    const ear = new T.Group(); ear.position.set(sx * .15, .22, -.02); ear.rotation.z = -sx * .12; q.headG.add(ear);
    const outer = new T.Mesh(new T.ConeGeometry(.1, .24, 8), q.mats.body); outer.position.y = .11; outer.castShadow = true; ear.add(outer);
    const inner = new T.Mesh(new T.ConeGeometry(.05, .14, 8), mint); inner.position.set(0, .09, .04); ear.add(inner);
    ears.push(ear);
    for (let i = 0; i < 2; i++) {
      const whisker = new T.Mesh(new T.CylinderGeometry(.008, .008, .3, 4), q.mats.belly);
      whisker.position.set(sx * .3, -.08 + i * .05, .18); whisker.rotation.z = sx * (1.25 + i * .18); q.headG.add(whisker);
    }
  }
  for (const fx of [-.09, 0, .09]) {
    const stripe = q.add(new T.BoxGeometry(.04, .02, .15), darkPurple, fx, .24, .14, q.headG);
    stripe.rotation.x = -.5;
  }
  for (const fz of [-.18, 0, .18]) {
    const stripe = q.add(new T.BoxGeometry(.3, .03, .07), darkPurple, 0, .82 - Math.abs(fz) * .25, fz);
    stripe.rotation.x = fz * .8;
  }
  const muzzle = q.add(new T.SphereGeometry(.13, 12, 10), q.mats.belly, 0, -.11, .2, q.headG);
  muzzle.scale.set(1.15, .75, .8);
  const nose = q.add(new T.ConeGeometry(.04, .06, 6), q.mats.pink, 0, -.05, .33, q.headG);
  nose.rotation.x = Math.PI / 2;
  const collar = q.add(new T.TorusGeometry(.2, .035, 8, 18), mint, 0, -.16, .16, q.headG);
  collar.rotation.x = .35;
  const tail = new T.Group(); tail.position.set(0, .6, -.48); q.body.add(tail);
  const arc = new T.Mesh(new T.TorusGeometry(.28, .05, 8, 16, Math.PI * .95), q.mats.body);
  arc.position.set(0, .18, -.08); arc.rotation.set(.3, 0, 2.35); arc.castShadow = true; tail.add(arc);
  const tip = new T.Mesh(new T.SphereGeometry(.075, 10, 8), mint);
  tip.position.set(.27, .42, -.14); tail.add(tip);
  return creatureAdapter(q.root, q.body, { boots: [q.legs[2], q.legs[3]], arm: q.legs[1], offArm: q.legs[0], animParts: { legs: q.legs, ears, tail } });
}
export function makeDogCreature() {
  const q = makeQuadPet({ body: 0xf2d492, belly: 0xfff3d9, leg: 0xf2d492, paw: 0xe0b96a, flat: true });
  const dark = q.mat(0xdfae62, .85, true);
  // 折纸感：方头、方鼻梁、垂耳（四面锥压扁）
  const headBox = q.add(new T.BoxGeometry(.44, .4, .42), q.mats.body, 0, .68, .46);
  headBox.rotation.x = -.06;
  const snout = q.add(new T.ConeGeometry(.17, .32, 4), dark, 0, .6, .72);
  snout.rotation.x = Math.PI / 2; snout.rotation.y = Math.PI / 4;
  q.add(new T.BoxGeometry(.11, .07, .05), q.mats.dark, 0, .62, .9);
  for (const sx of [-1, 1]) {
    const ear = q.add(new T.ConeGeometry(.16, .34, 4), dark, sx * .24, .78, .42);
    ear.scale.set(1, 1, .45); ear.rotation.z = sx * .25; ear.rotation.x = Math.PI;
    const eye = q.add(new T.BoxGeometry(.07, .07, .02), q.mats.dark, sx * .13, .72, .68);
    eye.rotation.x = -.06;
  }
  const tail = q.add(new T.BoxGeometry(.09, .34, .07), dark, 0, .72, -.52);
  tail.rotation.x = -.7;
  return creatureAdapter(q.root, q.body, { boots: [q.legs[2], q.legs[3]], arm: q.legs[1], offArm: q.legs[0], animParts: { legs: q.legs, tail } });
}
export function makeWeddingHostCreature() {
  const root = new T.Group(), body = new T.Group(); root.add(body);
  const suit = new T.MeshStandardMaterial({ color: 0x7b879c, roughness: .78 });
  const suitDark = new T.MeshStandardMaterial({ color: 0x64738c, roughness: .78 });
  const trousers = new T.MeshStandardMaterial({ color: 0x707e94, roughness: .82 });
  const black = new T.MeshStandardMaterial({ color: 0x17171d, roughness: .6 });
  const hairMat = new T.MeshStandardMaterial({ color: 0x141318, roughness: .55 });
  const skin = new T.MeshStandardMaterial({ color: 0xeeb287, roughness: .65 });
  const skinDark = new T.MeshStandardMaterial({ color: 0xe0a474, roughness: .65 });
  const paperMat = new T.MeshStandardMaterial({ color: 0xfff6e0, roughness: .9 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  // 裤腿 + 黑皮鞋（腿组在髋部，行进时前后摆）
  const legs = [];
  for (const sx of [-1, 1]) {
    const leg = new T.Group(); leg.position.set(sx * .17, .88, .14); body.add(leg);
    const tube = new T.Mesh(new T.CylinderGeometry(.115, .135, .8, 10), trousers);
    tube.position.y = -.42; tube.castShadow = true; leg.add(tube);
    const shoe = new T.Mesh(new T.BoxGeometry(.2, .11, .37), black);
    shoe.position.set(0, -.84, .07); shoe.castShadow = true; leg.add(shoe);
    legs.push(leg);
  }
  add(new T.BoxGeometry(.62, .3, .42), trousers, 0, .94, .1);
  // 西装躯干：纯色无花纹，胸前黑衬衫 + 黑领带 + 翻领 + 双扣 + 口袋巾
  const torso = add(new T.CylinderGeometry(.35, .47, 1.05, 14), suit, 0, 1.12, 0);
  torso.scale.set(1.12, 1, .92);
  add(new T.BoxGeometry(.27, .85, .05), suit, -.17, 1.14, .3).rotation.z = .06;
  add(new T.BoxGeometry(.27, .85, .05), suit, .17, 1.14, .3).rotation.z = -.06;
  add(new T.BoxGeometry(.26, .8, .05), black, 0, 1.16, .325);
  for (const sx of [-1, 1]) add(new T.BoxGeometry(.15, .48, .04), suitDark, sx * .2, 1.3, .355).rotation.z = sx * .3;
  add(new T.BoxGeometry(.11, .11, .04), black, 0, 1.42, .365);
  add(new T.BoxGeometry(.085, .42, .035), black, 0, 1.16, .365);
  for (const y of [1.0, .84]) for (const sx of [-1, 1]) add(new T.SphereGeometry(.035, 8, 6), black, sx * .155, y, .345);
  add(new T.BoxGeometry(.14, .05, .03), paperMat, .29, 1.32, .33);
  // 手臂：西装袖 + 白衬衫口 + 手；右手话筒，左手台词纸
  function arm(sx) {
    const g = new T.Group(); g.position.set(sx * .43, 1.44, .02); body.add(g);
    const sleeve = new T.Mesh(new T.CylinderGeometry(.1, .125, .62, 10), suit);
    sleeve.position.y = -.3; sleeve.castShadow = true; g.add(sleeve);
    const cuff = new T.Mesh(new T.CylinderGeometry(.105, .11, .09, 10), paperMat);
    cuff.position.y = -.58; g.add(cuff);
    const hand = new T.Mesh(new T.SphereGeometry(.09, 10, 8), skin);
    hand.position.y = -.68; hand.castShadow = true; g.add(hand);
    g.rotation.z = -sx * .12;
    return g;
  }
  const armR = arm(1), armL = arm(-1);
  const mic = new T.Group(); mic.position.set(0, -.66, .1); mic.rotation.x = .5; armR.add(mic);
  const micStick = new T.Mesh(new T.CylinderGeometry(.032, .042, .3, 8), black); micStick.position.y = -.1; mic.add(micStick);
  const micHead = new T.Mesh(new T.SphereGeometry(.085, 10, 8), black); micHead.position.y = .08; mic.add(micHead);
  const script = new T.Group(); script.position.set(0, -.7, .14); script.rotation.x = -.45; armL.add(script);
  const page = new T.Mesh(new T.BoxGeometry(.3, .24, .02), paperMat); page.castShadow = true; script.add(page);
  for (let i = 0; i < 3; i++) {
    const line = new T.Mesh(new T.BoxGeometry(.24, .025, .012), suitDark);
    line.position.set(0, .06 - i * .06, .018); script.add(line);
  }
  // 脖子与圆脸：暖肤色、耳朵、眉眼、鼻子、露齿笑
  add(new T.CylinderGeometry(.13, .15, .2, 10), skin, 0, 1.66, .02);
  const head = add(new T.SphereGeometry(.36, 18, 16), skin, 0, 1.84, 0);
  head.scale.set(1.04, .98, .97);
  for (const sx of [-1, 1]) {
    add(new T.SphereGeometry(.07, 8, 8), skin, sx * .37, 1.8, 0);
    add(new T.SphereGeometry(.045, 8, 8), black, sx * .13, 1.9, .325);
    add(new T.BoxGeometry(.13, .028, .02), hairMat, sx * .13, 1.99, .325).rotation.z = -sx * .12;
  }
  add(new T.SphereGeometry(.06, 8, 8), skinDark, 0, 1.78, .355);
  const smile = add(new T.TorusGeometry(.11, .016, 6, 14, Math.PI), black, 0, 1.68, .325);
  smile.rotation.z = Math.PI;
  add(new T.BoxGeometry(.15, .04, .015), paperMat, 0, 1.685, .335);
  // 黑色短发：盖住头顶与后脑，额前留出偏分发型（不露任何袍色）
  const hair = add(new T.SphereGeometry(.375, 16, 12), hairMat, 0, 2.0, -.045);
  hair.scale.set(1.03, .72, 1);
  const quiff = add(new T.SphereGeometry(.24, 12, 10), hairMat, .05, 2.1, .14);
  quiff.scale.set(1.1, .5, .8);
  return creatureAdapter(root, body, { boots: legs, arm: armR, offArm: armL });
}
export function makeNurseCreature(variant = 'lily') {
  const root = new T.Group(), body = new T.Group(); root.add(body);
  const lily = variant !== 'lucy';
  const white = new T.MeshStandardMaterial({ color: 0xf7f7f2, roughness: .75 });
  const apronMat = new T.MeshStandardMaterial({ color: 0xffffff, roughness: .7 });
  const red = new T.MeshStandardMaterial({ color: 0xc22430, roughness: .6 });
  const black = new T.MeshStandardMaterial({ color: 0x22202a, roughness: .6 });
  const skin = new T.MeshStandardMaterial({ color: lily ? 0xf2c9a0 : 0xe8b088, roughness: .65 });
  const hairMat = new T.MeshStandardMaterial({ color: lily ? 0xe8c873 : 0x4a2f22, roughness: .7 });
  const add = (geo, mat, x, y, z, parent = body) => { const m = new T.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; parent.add(m); return m; };
  // 腿：白袜 + 黑鞋（髋部组，行进摆动）
  const legs = [];
  for (const sx of [-1, 1]) {
    const leg = new T.Group(); leg.position.set(sx * .16, .82, .12); body.add(leg);
    const calf = new T.Mesh(new T.CylinderGeometry(.085, .1, .62, 8), skin);
    calf.position.y = -.38; calf.castShadow = true; leg.add(calf);
    const sock = new T.Mesh(new T.CylinderGeometry(.105, .11, .24, 8), white);
    sock.position.y = -.68; leg.add(sock);
    const shoe = new T.Mesh(new T.BoxGeometry(.17, .1, .32), black);
    shoe.position.set(0, -.78, .06); shoe.castShadow = true; leg.add(shoe);
    legs.push(leg);
  }
  // 白色护士服：连衣裙身 + 围裙前片 + 红十字胸牌 + 红领边
  const dress = add(new T.CylinderGeometry(.3, .54, .98, 14), white, 0, 1.08, 0);
  dress.scale.set(1.08, 1, .92);
  add(new T.CylinderGeometry(.31, .36, .5, 14), white, 0, 1.42, 0);
  add(new T.BoxGeometry(.44, .72, .05), apronMat, 0, 1.02, .3);
  const collar = add(new T.TorusGeometry(.17, .035, 8, 16), red, 0, 1.64, .05);
  collar.rotation.x = Math.PI / 2 - .25;
  add(new T.BoxGeometry(.16, .16, .02), apronMat, .17, 1.42, .34);
  add(new T.BoxGeometry(.045, .12, .012), red, .17, 1.42, .355);
  add(new T.BoxGeometry(.12, .045, .012), red, .17, 1.42, .355);
  // 听诊器：颈前一圈 + 胸前圆头
  const scope = add(new T.TorusGeometry(.16, .024, 6, 18, Math.PI * 1.5), black, 0, 1.56, .22);
  scope.rotation.set(.5, 0, Math.PI * .75);
  const chest = add(new T.CylinderGeometry(.05, .05, .04, 10), new T.MeshStandardMaterial({ color: 0xdfe6ee, metalness: .7, roughness: .3 }), -.1, 1.3, .36);
  chest.rotation.x = Math.PI / 2.4;
  // 手臂：短袖白衣 + 前臂肤色；一手病历夹，一手注射器
  function arm(sx) {
    const g = new T.Group(); g.position.set(sx * .34, 1.52, .02); body.add(g);
    const sleeve = new T.Mesh(new T.CylinderGeometry(.09, .11, .3, 8), white);
    sleeve.position.y = -.15; sleeve.castShadow = true; g.add(sleeve);
    const fore = new T.Mesh(new T.CylinderGeometry(.07, .08, .34, 8), skin);
    fore.position.set(sx * .03, -.42, .05); fore.castShadow = true; g.add(fore);
    const hand = new T.Mesh(new T.SphereGeometry(.075, 10, 8), skin);
    hand.position.set(sx * .04, -.6, .08); g.add(hand);
    g.rotation.z = -sx * .18;
    return g;
  }
  const armR = arm(1), armL = arm(-1);
  const chart = new T.Group(); chart.position.set(.05, -.62, .16); chart.rotation.x = -.5; armR.add(chart);
  const board = new T.Mesh(new T.BoxGeometry(.3, .4, .03), new T.MeshStandardMaterial({ color: 0x9a7a52, roughness: .8 }));
  board.castShadow = true; chart.add(board);
  const sheet = new T.Mesh(new T.BoxGeometry(.25, .34, .015), apronMat); sheet.position.z = .025; chart.add(sheet);
  const syringe = new T.Group(); syringe.position.set(-.04, -.62, .12); syringe.rotation.set(1.1, 0, .4); armL.add(syringe);
  const barrel = new T.Mesh(new T.CylinderGeometry(.035, .035, .22, 8), new T.MeshStandardMaterial({ color: 0xd8f2ff, roughness: .3 }));
  syringe.add(barrel);
  const plunger = new T.Mesh(new T.CylinderGeometry(.05, .05, .03, 8), red); plunger.position.y = .13; syringe.add(plunger);
  const needle = new T.Mesh(new T.CylinderGeometry(.008, .008, .14, 6), black); needle.position.y = -.17; syringe.add(needle);
  // 头：笑脸 + 金发波波头（Lily）/ 深发发髻（Lucy）+ 红十字护士帽
  add(new T.CylinderGeometry(.11, .13, .18, 10), skin, 0, 1.72, .02);
  const head = add(new T.SphereGeometry(.34, 18, 16), skin, 0, 1.9, 0);
  head.scale.set(1.02, .98, .96);
  for (const sx of [-1, 1]) {
    add(new T.SphereGeometry(.042, 8, 8), black, sx * .12, 1.94, .3);
    add(new T.BoxGeometry(.11, .025, .02), hairMat, sx * .12, 2.02, .3).rotation.z = -sx * .1;
    add(new T.SphereGeometry(.065, 8, 8), skin, sx * .34, 1.88, 0);
  }
  add(new T.SphereGeometry(.055, 8, 8), skin, 0, 1.84, .33);
  const smile = add(new T.TorusGeometry(.09, .014, 6, 14, Math.PI), black, 0, 1.74, .3);
  smile.rotation.z = Math.PI;
  if (lily) {
    const bob = add(new T.SphereGeometry(.365, 16, 12), hairMat, 0, 1.98, -.04);
    bob.scale.set(1.03, .88, 1);
    for (const sx of [-1, 1]) add(new T.BoxGeometry(.1, .4, .16), hairMat, sx * .33, 1.72, -.02);
    const fringe = add(new T.SphereGeometry(.22, 12, 8), hairMat, 0, 2.08, .2);
    fringe.scale.set(1.2, .45, .7);
  } else {
    const sweep = add(new T.SphereGeometry(.36, 16, 12), hairMat, 0, 2.0, -.05);
    sweep.scale.set(1.02, .68, 1);
    add(new T.SphereGeometry(.15, 12, 10), hairMat, 0, 2.22, -.22);
  }
  const cap = add(new T.CylinderGeometry(.23, .27, .13, 12), white, 0, 2.16, .1);
  cap.rotation.x = -.22;
  add(new T.BoxGeometry(.04, .11, .015), red, 0, 2.18, .245);
  add(new T.BoxGeometry(.11, .04, .015), red, 0, 2.18, .245);
  return creatureAdapter(root, body, { boots: legs, arm: armR, offArm: armL });
}
function panel(scene,map,w,h,x,y,z,floor=false){
  const obj=new T.Mesh(new T.PlaneGeometry(w,h),basic(map));
  obj.position.set(x,y,z);
  if(floor){
    obj.rotation.x=-Math.PI/2;
    map.anisotropy=4;
    obj.material=new T.MeshLambertMaterial({map});
    obj.receiveShadow=true;
  }
  scene.add(obj);
  return obj;
}
export function decorate(scene,random,celebration){
  const skyCanvas=document.createElement('canvas'); skyCanvas.width=8; skyCanvas.height=256;
  const skyCtx=skyCanvas.getContext('2d');
  const paintSky=(stops)=>{
    const grad=skyCtx.createLinearGradient(0,0,0,256);
    for(const [f,col] of stops) grad.addColorStop(f,col);
    skyCtx.fillStyle=grad; skyCtx.fillRect(0,0,8,256);
  };
  paintSky([[0,'#100e39'],[.3,'#26205e'],[.45,'#624a98'],[.52,'#ec99ac'],[.65,'#54397d'],[1,'#181636']]);
  const sky=new T.CanvasTexture(skyCanvas); sky.colorSpace=T.SRGBColorSpace;
  const dome=new T.Mesh(new T.SphereGeometry(260,24,24),basic(sky));
  dome.material.side=T.BackSide; dome.material.fog=false;
  dome.material.depthWrite=false; dome.material.depthTest=false;
  dome.renderOrder=-1000; dome.frustumCulled=false;
  scene.add(dome); scene.userData.skyDome=dome;
  scene.userData.skyCanvas=skyCanvas; scene.userData.skyCtx=skyCtx; scene.userData.skyTexture=sky; scene.userData.paintSky=paintSky;
  const grass=paint(256,256,c=>{
    c.fillStyle='#397b70'; c.fillRect(0,0,256,256);
    for(let i=0;i<32;i++){
      const x=random()*256,y=random()*256,r=16+random()*32;
      const patch=c.createRadialGradient(x,y,0,x,y,r);
      patch.addColorStop(0,i%2?'#698d6266':'#253d5e77');
      patch.addColorStop(1,'#397b7000');
      c.fillStyle=patch;c.fillRect(x-r,y-r,r*2,r*2);
    }
    for(let i=0;i<360;i++){
      c.fillStyle=['#4b9180','#326c68','#408775','#6aa780'][i%4];
      const x=random()*256,y=random()*256;
      c.beginPath(); c.moveTo(x,y); c.lineTo(x+3,y-6); c.lineTo(x+4,y); c.fill();
      if(i%27===0) circle(c,x,y,1.5,i%2?gold:'#e6b3fa');
    }
  });
  grass.wrapS=grass.wrapT=T.RepeatWrapping;
  grass.repeat.set(48,48);
  const path=paint(256,512,c=>{
    c.scale(2,2);
    c.fillStyle='#423657'; c.fillRect(0,0,128,256);
    for(let i=0;i<8;i++) for(let j=-1;j<3;j++){
      const x=1+64*j+32*(i%2),y=i*32+1;
      c.fillStyle=['#88758d','#998191','#796d86'][(i+j+1)%3];
      c.fillRect(x,y,62,30);
      c.fillStyle='#d0b8be66';c.fillRect(x+1,y+1,60,1);
      c.fillStyle='#33243c77';c.fillRect(x+1,y+28,60,2);
    }
    for(const x of [4,122]){ c.fillStyle=gold; c.fillRect(x,0,2,256); }
    for(let i=0;i<2;i++){
      circle(c,64,64+i*128,19,'#483666');
      lettering(c,suits[i],64,65+i*128,27,gold);
    }
  });
  path.wrapT=T.RepeatWrapping; path.repeat.y=28;
  panel(scene,path,4.3,252,0,.025,0,true);
  const plaza=paint(1024,1024,c=>{
    c.scale(2,2);
    c.translate(256,256);
    circle(c,0,0,256,'#312959');
    for(let j=0;j<48;j++){
      c.rotate(Math.PI/24);
      c.fillStyle=j%2?'#514478':'#605484';
      c.beginPath(); c.arc(0,0,241,0,.127); c.lineTo(0,0); c.fill();
      if(j%3===0) lettering(c,suits[(j/3)%4],0,-217,27,gold);
      if(j%3!==0) circle(c,0,-217,3,'#8cedff');
    }
    c.strokeStyle=gold; c.lineWidth=3;
    for(const r of [132,140,194,240,251]) circle(c,0,0,r);
    c.strokeStyle='#75f9fa'; c.lineWidth=6; circle(c,0,0,246);
    for(let i=0;i<8;i++){
      c.rotate(Math.PI/4);
      lettering(c,'✦',0,-167,42,'#aeffff');
    }
  });
  const disc=panel(scene,plaza,16.6,16.6,0,.045,0,true);
  disc.material.alphaTest=.5;
  castle(scene);
  const lot=paint(768,512,c=>{
    c.fillStyle='#373749';c.fillRect(0,0,768,512);
    c.fillStyle='#ddd9c7';
    for(let i=0;i<5;i++)c.fillRect(32+i*175,35,6,295);
    c.fillRect(32,35,706,6);
    for(let i=0;i<4;i++)lettering(c,`0${i+1}`,120+i*175,282,32,'#eee7c5');
    lettering(c,'←    P    →',384,420,54,gold);
  });
  panel(scene,lot,18,12,42,.06,-64,true);
  const sign=paint(128,128,c=>{
    c.fillStyle='#234691';c.fillRect(0,0,128,128);
    c.strokeStyle='white';c.lineWidth=5;c.strokeRect(5,5,118,118);
    lettering(c,'P',64,68,100,'white');
  });
  const pole=new T.Mesh(new T.CylinderGeometry(.075,.075,3,8),new T.MeshLambertMaterial({color:0xc1bbc3}));
  pole.position.set(34,1.5,-58.5);scene.add(pole);
  panel(scene,sign,1.7,1.7,34,3,-58.5).material.side=T.DoubleSide;
  birthday(celebration,path);
  return grass;
}

function birthday(scene,path){
  const walk=path.clone();walk.repeat.y=2;
  panel(scene,walk,4,13,-49.5,.075,0,true).rotation.set(-Math.PI/2,0,Math.PI/2);
  const stage=new T.Group();stage.position.x=-66;stage.rotation.y=Math.PI/2;scene.add(stage);
  const cream=0xffedcc,pink=0x97192a,brass=0xe2ad58;
  const colors=[0x941226,0xdcae57,0x17284d,0xffe6aa,0x8a1523];
  function part(geo,color,x,y,z){
    const o=new T.Mesh(geo,new T.MeshLambertMaterial({color}));o.position.set(x,y,z);stage.add(o);return o;
  }
  const tier=(r,h,y,color,z=2)=>part(new T.CylinderGeometry(r,r,h,36),color,0,y,z);
  const ball=(r,x,y,z,color)=>part(new T.SphereGeometry(r,10,8),color,x,y,z);
  tier(9,.2,.13,0x091733,0);tier(8.8,.04,.25,brass,0);tier(8.6,.04,.29,0x783625,0);
  const glow=paint(512,512,c=>{
    const g=c.createRadialGradient(256,256,0,256,256,252);
    g.addColorStop(0,'#ffe1a4');g.addColorStop(1,'#ffc47500');
    c.fillStyle=g;c.fillRect(0,0,512,512);
  });
  const pool=panel(stage,glow,12,8,0,.32,4,true);
  pool.material.transparent=true;pool.material.depthWrite=false;
  const banner=paint(1536,1280,c=>{
    const g=c.createRadialGradient(768,1040,20,768,850,750);
    g.addColorStop(0,'#b54b26');g.addColorStop(.45,'#771321');g.addColorStop(1,'#041536');
    c.fillStyle=g;c.fillRect(0,0,1536,1280);
    for(let j=0;j<2;j++){
      c.save();if(j){c.translate(1536,0);c.scale(-1,1);}
      for(let k=0;k<11;k++){
        const x=510-k*42;
        const cloth=c.createLinearGradient(0,120,0,1240);
        cloth.addColorStop(0,'#050f30');cloth.addColorStop(.52,['#530312','#a7172a','#310413'][k%3]);
        cloth.addColorStop(1,['#9a0d21','#4c0512','#c82a32'][k%3]);
        c.fillStyle=cloth;c.beginPath();c.moveTo(0,160);c.lineTo(x,160);c.quadraticCurveTo(x*.98,762,x*.27,940);
        c.lineTo(x*.53,1280);c.lineTo(0,1280);c.fill();
      }
      c.fillStyle='#c58a46';c.fillRect(20,920,126,23);
      c.translate(145,124);c.rotate(-.48);
      const beam=c.createLinearGradient(0,0,0,1200);
      beam.addColorStop(0,'#fff6bbed');beam.addColorStop(.48,'#ffe09a61');beam.addColorStop(1,'#fdaa6800');
      c.fillStyle=beam;c.beginPath();c.moveTo(-48,0);c.lineTo(48,0);c.lineTo(380,1200);c.lineTo(-380,1200);c.fill();
      c.fillStyle='#403239';c.fillRect(-53,-85,106,85);
      c.fillStyle='#fffce1';c.shadowColor='#ffc352';c.shadowBlur=42;c.beginPath();c.ellipse(0,0,53,28,0,0,Math.PI*2);c.fill();c.restore();
    }
    c.strokeStyle='#dea961';c.lineWidth=18;c.strokeRect(10,10,1516,1260);
    c.lineWidth=3;c.strokeRect(30,30,1476,1220);
    for(const x of [62,1474])for(const y of [62,1218]){
      circle(c,x,y,45);circle(c,x,y,35);lettering(c,'✦',x,y,55,gold);
    }
    function gilt(text,y,size){
      const gradient=c.createLinearGradient(0,y-size*.4,0,y+size*.4);
      for(const [s,col] of [[0,'#ffffdd'],[.43,'#ffd786'],[.63,'#e5a64e'],[1,'#fff3b4']])gradient.addColorStop(s,col);
      c.shadowColor='#180613';c.shadowBlur=16;c.shadowOffsetY=8;
      lettering(c,text,768,y+6,size,'#763800');c.shadowBlur=c.shadowOffsetY=0;
      c.strokeStyle='#ba7732';c.lineWidth=6;c.strokeText(text,768,y);
      lettering(c,text,768,y,size,gradient);
    }
    gilt('Fat Tiger',163,206);gilt('40 Years Old',348,183);
    gilt('著名魔术师 胖虎 · 40 大寿魔术大会',514,64);
    gilt('2026年12月18日–20日',611,58);
    for(const [x,y,a,s] of [[322,740,-.55,'♥'],[225,885,-.93,'♣'],[1195,800,.43,'♦'],[1280,1000,.78,'♠']]){
      c.save();c.translate(x,y);c.rotate(a);c.fillStyle='#fff8eb';c.fillRect(-44,-61,88,122);
      lettering(c,s,0,0,62,s==='♥'||s==='♦'?'#c12039':'#1d122b');c.restore();
    }
  });
  panel(stage,banner,17.4,14.5,0,7.5,-4);
  panel(stage,curtain(),17.4,14.5,0,7.5,-4.03).rotation.y=Math.PI;
  for(let i=0;i<13;i++){
    const x=(i-6)*1.22;
    ball(.13,x,5.15+Math.abs(x)*.11,.45,i%2?0xffc06d:0xffecbc)
      .material=new T.MeshBasicMaterial({color:i%2?0xffae68:0xffecd0});
  }
  for(const s of [-1,1]){
    part(new T.CylinderGeometry(.13,.19,14.5,10),brass,s*8.8,7.5,-4);
    for(let j=0;j<4;j++){
      part(new T.CylinderGeometry(.05,.05,2,8),brass,s*5.8,1,8+j*3.9);
      ball(.36,s*5.8,2.2,8+j*3.9,colors[j%5]).scale.y=1.32;
    }
  }
  // 舞台暖光与前缘花球：庆典区夜里更亮、更喜庆
  const stageLight=new T.PointLight(0xffc98a,30,30,1.7);
  stageLight.position.set(0,6.5,7); stage.add(stageLight);
  for(let i=0;i<13;i++){
    const x=(i-6)*1.22;
    const f=ball(.16,x,.62,8.2,i%2?0xff8fb3:0xffd76a);
    f.material=new T.MeshBasicMaterial({color:i%2?0xff8fb3:0xffd76a});
  }
  for(const [r,h,y,col] of [[1.1,1.55,1.1,0x181421],[1.17,.25,1.62,0x9a1323],[1.6,.16,1.96,0x111221]])
    tier(r,h,y,col).position.x=4.7;
  ball(.82,4.7,2.51,2,0xfff8ef);
  ball(.1,4.7,2.45,2.82,0xf59e98);
  for(const s of [-1,1]){
    ball(.1,4.7+s*.32,2.68,2.72,0x190e1a);
    for(const [radius,color,z] of [[.29,0xfff8ef,2],[.16,0xffb1bc,2.2]]){
      const ear=ball(radius,4.7+s*.36,3.65,z,color);
      ear.scale.y=.94/radius;ear.rotation.z=-s*.26;
    }
  }
  const cakeStart=stage.children.length;
  for(let j=0;j<3;j++){
    const r=2.15-j*.55,y=.83+j*.96;
    tier(r,.96,y,j%2?pink:cream);
    tier(r+.06,.13,y+.42,brass);
    for(let i=0;i<22;i++){
      const a=i*Math.PI/11;
      ball(.155,Math.sin(a)*r,y+.27,2+Math.cos(a)*r,j%2?cream:pink);
    }
  }
  for(let i=-2;i<=2;i++){
    const x=i*.37;
    part(new T.CylinderGeometry(.085,.085,.65,8),colors[i+2],x,3.52,2);
    const flame=ball(.108,x,4,2,brass);flame.scale.y=1.8;
    flame.material=new T.MeshBasicMaterial({color:0xffed92});
  }
  for(const o of stage.children.slice(cakeStart))o.position.x-=4.7;
}

export function birthdayHost(){
  const host=new T.Group(),body=new T.Group();host.add(body);
  host.position.set(-60,.31,0);host.scale.setScalar(1.5);
  const black=0x22202c,honey=0xf7b32d,skin=0xcc7a41,cream=0xffe2ae;
  const materials=new Map(),sphere=new T.SphereGeometry(1,16,12);
  function shape(geo,color,x,y,z,parent=body){
    if(!materials.has(color))materials.set(color,new T.MeshStandardMaterial({color,roughness:color===black?.43:.84}));
    const o=new T.Mesh(geo,materials.get(color));o.position.set(x,y,z);parent.add(o);return o;
  }
  function oval(col,x,y,z,w,h,d,parent){
    const o=shape(sphere,col,x,y,z,parent);o.scale.set(w,h,d);return o;
  }
  const arm=new T.Group();arm.position.set(-.58,1.59,0);body.add(arm);
  for(const s of [-1,1]){
    oval(black,s*.33,.57,0,.31,.47,.34).rotation.z=s*.14;
    oval(honey,s*.39,.23,.09,.32,.23,.42);
    for(let j=-1;j<=1;j++)oval(cream,s*.4+j*.135,.14,.39,.105,.12,.14);
    oval(black,s*.385,.335,.105,.29,.045,.34);
  }
  oval(honey,0,1.28,0,.72,.74,.52);
  for(let j=0;j<6;j++)oval(black,0,.84+j*.17,.46,.34,.039,.063).rotation.z=j%2?.33:-.28;
  for(const s of [-1,1]){
    for(let j=0;j<4;j++)oval(black,s*.43,.94+j*.22,.02,.36,.245,.55);
    const parent=s<0?arm:body;
    for(let j=0;j<3;j++){
      oval(black,s<0?-.16-j*.16:.71+j*.075,s<0?j*.145:1.57-j*.175,.06+j*.08,.25,.235,.255,parent);
    }
    oval(skin,s<0?-.55:.85,s<0?.46:1.02,.36,.185,.2,.18,parent);
    oval(cream,s*.37,1.55,.55,.018,.38,.018);
    oval(0x723c22,s*.37,1.2,.56,.107,.12,.095);
  }
  shape(new T.BoxGeometry(.105,1.19,.05),black,0,1.45,.585).rotation.z=.9;
  oval(skin,0,2.13,0,.55,.57,.5);
  for(const s of [-1,1]){
    oval(0xffffff,s*.19,2.17,.464,.107,.072,.046);
    oval(0x351b18,s*.18,2.17,.505,.055,.061,.026);
    oval(0xffffff,s*.18+.015,2.19,.53,.016,.016,.012);
    oval(0x3b211c,s*.18,2.275,.46,.126,.027,.035).rotation.z=s*.13;
    oval(0xfafafa,s*.415,2.026,.295,.03,.198,.035).rotation.z=-s*.45;
  }
  oval(0x61cde3,0,1.952,.407,.459,.218,.163);
  for(let j=0;j<3;j++)oval(j===2?0xdffcff:0x439dbd,0,1.88+j*.097,.55,.37,.018,.03);
  oval(0x733916,0,2.55,-.08,.677,.57,.62);
  for(let j=0;j<19;j++){
    const a=(j-9)*.18;
    const tuft=shape(new T.ConeGeometry(.143,.48+(j%3)*.058,6),[0x6a3016,0xaa5023,0xe58e38][j%3],
      .585*Math.sin(a),2.46+.526*Math.cos(a),.075+(j%4)*.08);
    tuft.rotation.z=-a+.24*Math.sin(j*4);tuft.rotation.x=.3;
  }
  oval(0xffd06a,0,2.47,.19,.683,.273,.515);
  for(const s of [-1,1]){
    oval(0xffd06a,s*.541,2.29,.18,.14,.29,.25);
    oval(0x30131a,s*.092,2.57,.684,.048,.065,.026);
    for(let i=0;i<2;i++)oval(0x452615,s*(.35+i*.14),2.54-i*.059,.61-i*.088,.043,.083,.022).rotation.z=s*.45;
  }
  oval(0xf3748b,0,2.428,.684,.21,.083,.074);
  oval(0x9b334c,0,2.439,.752,.14,.014,.01);
  return {host,arm,body};
}

export function makeCar(kind='audi', opts={}){
  const car=new T.Group(),wheels=[];
  const paintColor=opts.color ?? (kind==='bmw'?0xf2f3f5:kind==='wagon'?0xb03a30:0x229fe7);
  const paint=new T.MeshStandardMaterial({color:paintColor,roughness:kind==='bmw'?.3:.26,metalness:.34});
  const black=new T.MeshLambertMaterial({color:0x161323});
  const glass=new T.MeshStandardMaterial({color:0x23334a,roughness:.16,metalness:.15});
  const alloy=new T.MeshStandardMaterial({color:0xd6d8e6,metalness:.36});
  const chrome=new T.MeshStandardMaterial({color:0xc8ccd4,metalness:.72,roughness:.28});
  const rubber=new T.MeshLambertMaterial({color:0x14121c});
  const caliperMat=new T.MeshStandardMaterial({color:0xb8352f,metalness:.3,roughness:.5});
  const lensMat=new T.MeshStandardMaterial({color:0xfff6dd,emissive:0xffe9b0,emissiveIntensity:.55,roughness:.2});
  const discMat=new T.MeshStandardMaterial({color:0x9aa0a8,metalness:.62,roughness:.34});
  const white=new T.MeshBasicMaterial({color:0xe5ffff}),red=new T.MeshBasicMaterial({color:0xff2436});
  function part(parent,geo,mat,x,y,z){
    const m=new T.Mesh(geo,mat);m.position.set(x,y,z);
    m.castShadow=true;parent.add(m);return m;
  }
  const box=(mat,x,y,z,w,h,d)=>part(car,new T.BoxGeometry(w,h,d),mat,x,y,z);
  // 沿车身纵向放样，低车头、拱形座舱和短尾。
  function shell(mat,sections){
    const v=[],idx=[];
    for(const [z,w,b,h] of sections){
      const base=v.length/3;
      for(const [x,t] of [[-1,0],[-.99,.62],[-.85,.9],[-.6,1],[.6,1],[.85,.9],[.99,.62],[1,0]])
        v.push(x*w,b+(h-b)*t,z);
      if(base)for(let i=0;i<8;i++){
        const a=base+i,b=base+(i+1)%8;
        idx.push(a-8,a,b,b,b-8,a-8);
      }
    }
    const end=v.length/3-8;
    for(let i=1;i<7;i++)idx.push(0,i,i+1,end,end+i+1,end+i);
    const geo=new T.BufferGeometry();geo.setAttribute('position',new T.Float32BufferAttribute(v,3));
    geo.setIndex(idx);geo.computeVertexNormals();part(car,geo,mat,0,0,0);
  }
  const bodySections={
    audi:[[-2.7,1.07,.4,1.14],[-2.36,1.25,.29,1.33],[-1.65,1.28,.27,1.38],[0,1.22,.26,1.29],[1.6,1.29,.27,1.25],[2.44,1.19,.32,1.08],[2.73,1,.42,.88]],
    bmw:[[-2.72,1.02,.4,1.02],[-2.3,1.16,.3,1.2],[-1.4,1.19,.27,1.27],[0,1.2,.26,1.3],[1.5,1.16,.28,1.22],[2.3,1.08,.33,1.05],[2.72,.98,.42,.84]],
    wagon:[[-2.75,1.05,.4,1.05],[-2.4,1.18,.28,1.3],[-1.2,1.22,.26,1.34],[.4,1.2,.26,1.32],[1.8,1.14,.3,1.18],[2.5,1.05,.34,1.0],[2.74,.96,.42,.84]],
  }[kind]||[];
  const glassSections={
    audi:[[-2.15,1.04,1.18,1.28],[-1.2,1.07,1.18,1.78],[-.62,1.07,1.17,1.94],[.26,1.06,1.16,1.87],[1.3,1.07,1.14,1.24]],
    bmw:[[-1.9,.98,1.2,1.26],[-1.2,1.02,1.2,1.68],[-.4,1.03,1.2,1.84],[.35,1.02,1.2,1.66],[.95,.98,1.22,1.32]],
    wagon:[[-2.55,.95,1.22,1.3],[-1.7,1.03,1.2,1.78],[-.6,1.05,1.2,1.9],[.5,1.03,1.2,1.72],[1.3,1.0,1.22,1.34]],
  }[kind]||[];
  shell(paint,bodySections);
  shell(glass,glassSections);
  if(kind==='bmw')box(paint,0,1.91,-.45,1.5,.1,1.55);
  else if(kind==='wagon'){
    box(paint,0,1.95,-.85,1.55,.1,2.5);
    for(const s of [-1,1])box(new T.MeshStandardMaterial({color:0xc8ccd4,metalness:.6,roughness:.35}),s*.68,2.03,-.85,.07,.06,2.3);
  }
  else box(paint,0,1.91,-.29,1.53,.105,1.08);
  if(kind==='bmw'){
    const chrome=new T.MeshStandardMaterial({color:0xc8ccd4,metalness:.7,roughness:.3});
    const angel=new T.MeshBasicMaterial({color:0xf4fbff});
    for(const s of [-1,1]){
      box(chrome,s*.29,.74,2.68,.48,.36,.05);
      box(black,s*.29,.74,2.7,.4,.28,.05);
      const eye=part(car,new T.TorusGeometry(.1,.025,6,16),angel,s*.84,.84,2.7);
      eye.rotation.y=0;
      const pupil=part(car,new T.CylinderGeometry(.045,.045,.03,10),new T.MeshBasicMaterial({color:0x9fd8ff}),s*.84,.84,2.71);
      pupil.rotation.x=Math.PI/2;
    }
    box(red,0,.94,-2.72,1.75,.09,.05);
    const roundel=part(car,new T.CylinderGeometry(.09,.09,.03,14),new T.MeshBasicMaterial({color:0x2e6fd8}),0,1.14,2.15);
    roundel.rotation.x=-Math.PI/2+.35;
  }
  box(black,0,.67,2.747,1.32,.62,.065);
  box(black,0,.54,-2.72,2.04,.26,.05);
  box(paint,0,1.35,-2.55,2.15,.075,.29);
  // 车头细节：双肾/单框格栅、灯罩、前唇
  if(kind==='bmw'){
    for(const s of [-1,1]){
      box(chrome,s*.3,.84,2.734,.4,.4,.03);
      box(black,s*.3,.84,2.752,.34,.34,.03);
    }
  }else if(kind==='wagon'){
    box(black,0,.84,2.75,1.02,.32,.04);
    for(let i=0;i<4;i++)box(chrome,0,.74+i*.07,2.766,.98,.02,.03);
  }else{
    box(black,0,.84,2.75,.98,.34,.04);
    box(chrome,0,1.02,2.752,1.0,.035,.04);
    box(chrome,0,.66,2.752,1.0,.03,.04);
  }
  for(const s of [-1,1]){
    box(lensMat,s*.78,.9,2.736,.42,.18,.02);
    const ex=part(car,new T.CylinderGeometry(.055,.055,.17,10),chrome,s*.45,.42,-2.72);
    ex.rotation.x=Math.PI/2;
    box(chrome,s*1.24,1.55,.77,.02,.1,.16);      // 后视镜镜面
    box(black,s*1.17,.42,0,.1,.12,3.15);          // 侧裙
    box(black,s*1.235,1.0,-.55,.018,.62,.03);     // 车门缝
    box(black,s*1.235,1.0,.6,.018,.5,.03);
    box(black,s*1.19,.3,-2.45,.16,.1,.3);         // 后扩散器
  }
  if(kind!=='wagon')part(car,new T.ConeGeometry(.075,.2,4),paint,0,1.99,-1.35); // 鲨鱼鳍
  for(const s of [-1,1]){
    box(white,s*.9,.91,2.62,.46,.116,.24).rotation.y=s*.25;
    box(white,s*.84,.81,2.73,.34,.035,.018);
    box(red,s*.82,.96,-2.71,.55,.15,.08);
    box(red,s*.78,.84,-2.76,.35,.04,.016);
    box(alloy,s*1.23,1.38,.66,.31,.16,.26);
    box(paint,s*.92,1.55,.77,.12,.13,1.31).rotation.x=.55;
    box(paint,s*.96,1.54,-1.41,.18,.18,1.65).rotation.x=-.5;
    box(black,s*1.075,1.48,-.59,.06,.54,.09);
    for(const z of [-1.7,1.7]){
      const wheel=new T.Group();wheel.position.set(s*1.17,.56,z);car.add(wheel);wheels.push(wheel);
      for(const [r,w,m] of [[.56,.34,black],[.412,.36,alloy],[.335,.37,black],[.11,.4,alloy]])
        part(wheel,new T.CylinderGeometry(r,r,w,22),m,0,0,0).rotation.z=Math.PI/2;
      for(let i=0;i<5;i++)part(wheel,new T.BoxGeometry(.03,.76,.055),alloy,s*.195,0,0).rotation.x=i*Math.PI/5;
      const disc=part(wheel,new T.CylinderGeometry(.29,.29,.025,20),discMat,s*.185,0,0);
      disc.rotation.z=Math.PI/2;
      part(wheel,new T.BoxGeometry(.055,.13,.07),caliperMat,s*.21,.15,-.1);
    }
  }
  const badge=document.createElement('canvas');badge.width=256;badge.height=64;
  const c=badge.getContext('2d');c.fillStyle='#16182a';c.fillRect(0,0,256,64);lettering(c,{audi:'Audi  TTS',bmw:'BMW 320',wagon:'旅行车'}[kind]||'Audi  TTS',128,33,46,'#fff');
  const plate=new T.CanvasTexture(badge);
  for(const s of [-1,1])panel(car,plate,.93,.23,0,.79,s*2.79).rotation.y=s===1?0:Math.PI;
  car.position.set(40,0,-66);
  return {car,wheels};
}
export function makeAmbulance(){
  const car=new T.Group(),wheels=[];
  const white=new T.MeshStandardMaterial({color:0xf2f4f7,roughness:.36,metalness:.18});
  const red=new T.MeshStandardMaterial({color:0xc22430,roughness:.45,metalness:.15});
  const black=new T.MeshLambertMaterial({color:0x1b1a24});
  const glass=new T.MeshStandardMaterial({color:0x22344a,roughness:.15,metalness:.25});
  const chrome=new T.MeshStandardMaterial({color:0xc8ccd4,metalness:.7,roughness:.3});
  const yellow=new T.MeshStandardMaterial({color:0xffd23f,emissive:0x4a3500,emissiveIntensity:.5,roughness:.4});
  const lightBlue=new T.MeshBasicMaterial({color:0x3a7dff,toneMapped:false});
  const lightRed=new T.MeshBasicMaterial({color:0xff3a3a,toneMapped:false});
  const head=new T.MeshStandardMaterial({color:0xfff6dd,emissive:0xffe9b0,emissiveIntensity:.65,roughness:.2});
  const crossTex=paint(128,128,c=>{
    c.fillStyle='#ffffff'; c.fillRect(0,0,128,128);
    c.fillStyle='#c22430'; c.fillRect(50,14,28,100); c.fillRect(14,50,100,28);
  });
  const sideTex=paint(512,128,c=>{
    c.fillStyle='#c22430'; c.fillRect(0,34,512,16);
    c.fillStyle='#ffffff'; c.fillRect(0,84,512,8);
    c.fillStyle='#c22430'; c.fillRect(34,42,44,44); c.fillRect(48,28,16,72); c.fillRect(20,54,72,16);
    c.fillStyle='#ffffff'; c.fillRect(42,46,28,30); c.fillRect(51,35,10,52); c.fillRect(29,58,54,10);
    c.fillStyle='#c22430'; c.font='bold 58px system-ui, sans-serif'; c.textAlign='left'; c.textBaseline='middle';
    c.fillText('AMBULANCE',112,56);
  });
  const plateTex=paint(256,64,c=>{
    c.fillStyle='#f6f7f8'; c.fillRect(0,0,256,64);
    c.strokeStyle='#1d2f52'; c.lineWidth=4; c.strokeRect(3,3,250,58);
    c.fillStyle='#1d2f52'; c.font='bold 34px system-ui, sans-serif'; c.textAlign='center'; c.textBaseline='middle';
    c.fillText('AMBULANCE',128,34);
  });
  function part(parent,geo,mat,x,y,z){
    const m=new T.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=true;parent.add(m);return m;
  }
  const box=(mat,x,y,z,w,h,d,parent=car)=>part(parent,new T.BoxGeometry(w,h,d),mat,x,y,z);
  // 底盘与后厢（方厢式）
  box(black,0,.42,.2,1.9,.16,4.5);
  box(white,0,1.52,.62,2.05,1.92,3.1);
  box(red,0,1.0,.62,2.07,.32,3.1);
  box(white,0,2.47,.62,2.0,.1,2.8);
  // 驾驶室与车头
  box(white,0,1.28,-1.62,1.9,1.36,1.5);
  box(white,0,.88,-2.55,1.84,.78,.9);
  box(red,0,.86,-3.0,1.86,.28,.08);
  box(black,0,.5,-2.9,1.8,.16,.16);
  // 挡风玻璃、侧窗、后视镜
  const ws=box(glass,0,1.57,-2.385,1.6,.64,.05); ws.rotation.x=-.16;
  for(const s of [-1,1]){
    box(glass,s*.965,1.58,-1.78,.04,.56,.78);
    box(black,s*1.05,1.48,-2.28,.16,.06,.14);
    box(white,s*.98,1.06,-1.6,.04,.06,.22);
  }
  // 侧面色条 + AMBULANCE + 红十字（透明贴片）
  for(const s of [-1,1]){
    const plane=new T.Mesh(new T.PlaneGeometry(2.86,.72),new T.MeshBasicMaterial({map:sideTex,transparent:true,toneMapped:false}));
    plane.rotation.y=s>0?Math.PI/2:-Math.PI/2;
    plane.position.set(s*1.035,1.58,.62); car.add(plane);
  }
  // 车尾双开门缝、尾窗、红十字
  box(black,0,1.5,2.185,.05,1.72,.04);
  box(glass,0,1.82,2.17,1.5,.5,.04);
  const rearCross=new T.Mesh(new T.PlaneGeometry(.78,.78),new T.MeshBasicMaterial({map:crossTex,toneMapped:false}));
  rearCross.position.set(-.52,1.15,2.19); car.add(rearCross);
  const rearCross2=rearCross.clone(); rearCross2.position.x=.52; car.add(rearCross2);
  // 车灯与保险杠
  for(const s of [-1,1]){
    box(head,s*.68,.92,-3.005,.36,.18,.04);
    box(yellow,s*.86,.72,-3.005,.14,.12,.04);
    box(lightRed,s*.8,1.25,2.2,.42,.2,.04);
  }
  box(red,0,1.05,2.2,1.86,.12,.06);
  // 车顶红蓝警灯排（驾驶室顶）
  box(black,0,2.01,-1.58,1.58,.12,.36);
  box(lightBlue,-.45,2.1,-1.58,.62,.16,.3);
  box(lightRed,.45,2.1,-1.58,.62,.16,.3);
  box(black,.0,2.1,-1.58,.08,.18,.34);
  // 前后牌照
  for(const [s,z] of [[-1,-3.045],[1,2.235]]){
    const pl=new T.Mesh(new T.PlaneGeometry(.86,.22),new T.MeshBasicMaterial({map:plateTex,toneMapped:false}));
    pl.position.set(0,.72,z); pl.rotation.y=s===1?0:Math.PI; car.add(pl);
  }
  // 车轮（与普通车同接口，可随行驶滚动）
  for(const s of [-1,1]) for(const z of [-1.72,1.47]){
    const wheel=new T.Group(); wheel.position.set(s*1.02,.5,z); car.add(wheel); wheels.push(wheel);
    for(const [r,w,m] of [[.5,.34,black],[.29,.36,chrome],[.1,.38,black]])
      part(wheel,new T.CylinderGeometry(r,r,w,20),m,0,0,0).rotation.z=Math.PI/2;
    for(let i=0;i<5;i++) part(wheel,new T.BoxGeometry(.03,.66,.06),chrome,s*.19,0,0).rotation.x=i*Math.PI/5;
  }
  const shadow=new T.Mesh(new T.PlaneGeometry(2.5,5.1),new T.MeshBasicMaterial({color:0x000000,transparent:true,opacity:.22,depthWrite:false}));
  shadow.rotation.x=-Math.PI/2; shadow.position.y=.03; car.add(shadow);
  // 旧模型原本车头朝 -Z，与驾驶前进方向相反；统一翻到 +Z，主世界回退与赛车场共用
  const flip=new T.Group();
  for(const ch of [...car.children]) flip.add(ch);
  flip.rotation.y=Math.PI;
  car.add(flip);
  return {car,wheels,wheelRadius:.5};
}
export function makeTTS(){ return makeCar('audi'); }
function curtain(){
  return paint(768,448,c=>{
    c.fillStyle='#332650'; c.fillRect(0,0,768,448);
    for(let i=0;i<2;i++){
      c.save(); if(i){ c.translate(768,0); c.scale(-1,1); }
      for(let j=0;j<11;j++){
        const w=330-j*24;
        c.fillStyle=['#761d51','#a62e60','#ca4265','#702052'][j%4];
        c.beginPath(); c.moveTo(0,0); c.lineTo(w,0); c.quadraticCurveTo(w*.84,182,w*.34,278);
        c.lineTo(w*.63,448); c.lineTo(0,448); c.fill();
      }
      c.fillStyle=gold; c.fillRect(0,273,114,12);
      for(let j=0;j<13;j++) circle(c,17,18+j*33,6,'#ffecb0');
      for(let j=0;j<4;j++){
        circle(c,209,183+62*j,23,'#281e45');
        lettering(c,suits[j],209,185+62*j,32,gold);
      }
      c.restore();
    }
    c.fillStyle='#151535'; c.fillRect(281,283,206,165);
    circle(c,384,283,103,'#151535');
    c.strokeStyle=gold; c.lineWidth=9;
    c.beginPath(); c.moveTo(281,448); c.arc(384,283,103,Math.PI,2*Math.PI); c.lineTo(487,448); c.stroke();
    lettering(c,'✦',384,295,102,'#ffdd83');
    lettering(c,'♦  大红鲤鱼  ♦',384,90,48,gold);
    for(let i=0;i<15;i++) circle(c,174+i*30,139,5,'#ffe9ac');
  });
}

function castle(scene){
  const cream=0xffdda4, slate=0x272339, wood=0x734356;
  // 坡地宅邸：城堡坐落在好莱坞山脚的平台上，前坡有石阶，侧面是草坡与岩石。
  const hillProfile=(x,z)=>{
    const d=Math.hypot(x/30,(z+70)/24);
    if(d>=1)return -0.08;
    const t=Math.max(0,Math.min(1,(d-.55)/.45));
    return 3.05*(0.5+0.5*Math.cos(Math.PI*t));
  };
  const domeGeo=new T.PlaneGeometry(66,54,30,24);
  domeGeo.rotateX(-Math.PI/2);
  {
    const pos=domeGeo.attributes.position;
    for(let i=0;i<pos.count;i++){
      const x=pos.getX(i), z=pos.getZ(i)-70;
      pos.setY(i,hillProfile(x,z));
    }
    domeGeo.computeVertexNormals();
  }
  const dome=new T.Mesh(domeGeo,new T.MeshLambertMaterial({color:0x51765f}));
  dome.position.set(0,0,-70);
  dome.receiveShadow=true;
  scene.add(dome);
  const stoneMat=new T.MeshLambertMaterial({color:0x8d84a0});
  const terrace=new T.Mesh(new T.BoxGeometry(27,.35,10),stoneMat);
  terrace.position.set(0,2.93,-65); terrace.receiveShadow=true; scene.add(terrace);
  for(let i=0;i<10;i++){
    const z=-47-i*1.05;
    const step=new T.Mesh(new T.BoxGeometry(6.4,.22,1.25),stoneMat);
    step.position.set(0,hillProfile(0,z)-.04,z);
    step.receiveShadow=true; scene.add(step);
  }
  for(let i=0;i<14;i++){
    const a=i/14*Math.PI*2;
    const x=Math.cos(a)*26, z=-70+Math.sin(a)*20;
    if(z>-56)continue;
    const rock=new T.Mesh(new T.IcosahedronGeometry(.7+(i%3)*.35,0),stoneMat);
    rock.position.set(x,hillProfile(x,z)+.15,z);
    rock.rotation.set(i,i*1.7,i*.6);
    rock.castShadow=rock.receiveShadow=true;
    scene.add(rock);
  }
  const hill=new T.Group();
  hill.position.y=3.05;
  scene.add(hill);
  function mesh(geo,color,x,y,z){
    const o=new T.Mesh(geo,new T.MeshLambertMaterial({color}));
    o.position.set(x,y,z-68); hill.add(o);return o;
  }
  const box=(x,y,z,w,h,d,col)=>mesh(new T.BoxGeometry(w,h,d),col,x,y,z);
  const drum=(x,y,z,r,h,col,top=r)=>mesh(new T.CylinderGeometry(top,r,h,32),col,x,y,z);
  const lit=paint(128,256,c=>{
    const g=c.createLinearGradient(0,0,0,256);
    g.addColorStop(0,'#ff993e');g.addColorStop(.7,'#fff6ba');g.addColorStop(1,'#ffa743');
    c.fillStyle=g;c.fillRect(0,0,128,256);
    c.fillStyle='#432236';c.fillRect(60,0,8,256);
    for(const y of [52,142])c.fillRect(0,y,128,8);
    for(const [x,y,col] of [[31,99,'#dd688c'],[96,99,'#788ee7'],[31,191,'#81cbb8'],[96,191,'#bc86cc']]){
      c.fillStyle=col;c.beginPath();c.moveTo(x,y-23);c.lineTo(x+17,y);
      c.lineTo(x,y+23);c.lineTo(x-17,y);c.closePath();c.fill();
    }
    c.strokeStyle='#fff1bd';c.lineWidth=16;c.strokeRect(0,0,128,256);
  });
  const panes=[];
  function windowAt(x,y,z,a=0){
    panes.push(new T.Matrix4().makeRotationY(a).setPosition(x,y,z-68));
    box(x,y+1.21,z,1.38,.16,.28,cream).rotation.y=a;
    box(x,y-1.2,z,1.38,.16,.28,cream).rotation.y=a;
  }
  box(0,4.3,0,20,8.6,9,wood);
  box(0,4.25,0,20.4,.38,9.4,cream);
  box(0,8.6,0,20.6,.46,9.5,cream);
  box(0,1,0,20.4,1.1,9.35,slate);
  for(const i of [-1,1]){
    box(0,10.97,i*2.37,20.5,.38,7.1,slate).rotation.x=i*.82;
    for(let j=-9;j<=9;j+=3)for(const y of [2.7,6.4]) windowAt(j,y,i*4.54,i===1?0:Math.PI);
    for(let j=-3;j<=3;j+=3)for(const y of [2.7,6.4]) windowAt(i*10.03,y,j,i*Math.PI/2);
    for(const x of [-10,10])box(x,4.4,i*4.5,.35,8.8,.35,cream);
  }
  for(const x of [-10,10]){
    const triangle=new T.Shape();triangle.moveTo(-5,0);triangle.lineTo(5,0);triangle.lineTo(0,5.4);
    mesh(new T.ShapeGeometry(triangle),wood,x,8.6,0).rotation.y=Math.sign(x)*Math.PI/2;
  }
  for(const x of [1,5]){
    box(x,9.8,3.1,2.7,3.5,3.15,wood);
    windowAt(x,10,4.72);
    for(const i of [-1,1]){
      box(x+i*.78,12.44,3.1,.23,2.66,3.65,cream).rotation.z=i*.67;
      box(x+i*1.26,10.16,4.71,.2,3,.2,cream);
    }
    drum(x,12.47,3.1,2.16,2.45,slate,0);
  }
  for(const [x,z,r,h] of [[-5,4.2,3.15,12],[8.3,3.4,2,10.7]]){
    drum(x,h/2,z,r,h,wood);
    for(const y of [.52,4.25,8.55,h])drum(x,y,z,r+.28,.32,cream);
    for(const y of [2.54,6.34,10.17]){
      if(y+1>h)continue;
      for(let i=-2;i<=2;i++){
        const a=i*.77;
        windowAt(x+(r+.05)*Math.sin(a),y,z+(r+.05)*Math.cos(a),a);
      }
    }
    drum(x,8.31,z,r,1.05,slate,r+.82);
    for(const y of [8.84,9.86])drum(x,y,z,r+.83,.17,cream);
    for(let i=0;i<44;i++){
      const a=i*Math.PI/22;
      box(x+(r+.7)*Math.sin(a),9.35,z+(r+.7)*Math.cos(a),.13,1,.13,cream);
    }
    drum(x,h+r*.9,z,r+.5,r*1.8,slate,.06);
    drum(x,h+r*1.8+.6,z,.12,1.7,0xffbf52,.02);
    mesh(new T.SphereGeometry(.21,10,8),0xffbf52,x,h+r*1.8+.44,z);
    box(x+.61,h+r*1.8+.55,z,.96,.45,.055,0x952949).rotation.z=-.12;
  }
  // 彩窗是远处辨认城堡的标志。共享一个实例批次，和小装饰分开。
  const windows=new T.InstancedMesh(new T.PlaneGeometry(1.13,2.25),basic(lit),panes.length);
  panes.forEach((matrix,i)=>windows.setMatrixAt(i,matrix));
  hill.add(windows);
  const sign=paint(768,192,c=>{
    c.fillStyle='#351932';c.fillRect(0,0,768,192);
    c.strokeStyle=gold;c.lineWidth=8;c.strokeRect(8,8,752,176);
    lettering(c,'✦ 魔术城堡 ✦',384,98,96,gold);
  });
  box(.35,2,5,3.6,4,.88,0x361729);
  for(const x of [-1.3,2])drum(x,2,6.8,.18,4,cream);
  box(.35,4.2,6,4.1,.43,3.4,slate);
  panel(hill,sign,4.6,1.15,.35,4.32,-60.22);
  box(.35,.085,7,3.36,.16,4,0xa01c39);
  for(const x of [-1.55,2.25,-8.7,5.6]){
    drum(x,1.32,8,.085,2.65,slate);
    const lamp=mesh(new T.SphereGeometry(.29,12,8),cream,x,2.8,8);
    lamp.material=new T.MeshBasicMaterial({color:0xffe9a3});
  }
  // 门口暖光与旗幡：让城堡入口在夜色里更醒目
  const entranceLight=new T.PointLight(0xffb36a,34,34,1.7);
  entranceLight.position.set(.35,6.2,10.5); hill.add(entranceLight);
  for(const bx of [-3.4,4.1]){
    box(bx,5.2,8.15,.95,3.6,.09,0x9a1323);
    box(bx,7.05,8.12,1.15,.22,.12,cream);
    box(bx,3.35,8.12,1.15,.2,.12,cream);
    const orb=mesh(new T.SphereGeometry(.18,10,8),0xffd76a,bx,7.35,8.15);
    orb.material=new T.MeshBasicMaterial({color:0xffd76a});
  }
  // 藤蔓与花球：沿台阶两侧点缀，不遮挡入口路线
  const ivyMat=new T.MeshLambertMaterial({color:0x3f7d4e});
  const flowerMat=new T.MeshBasicMaterial({color:0xff8fb3});
  for(const [x,y,z,s] of [[-9.5,1.4,8.6,1],[10.2,1.8,8.4,.9],[-12,2.8,7.8,.8],[11.8,3.2,7.6,.75]]){
    const ivy=mesh(new T.SphereGeometry(.85*s,10,8),0x3f7d4e,x,y,z);
    ivy.material=ivyMat; ivy.scale.set(1.15,.72,.55);
    for(let i=0;i<5;i++){
      const f=mesh(new T.SphereGeometry(.13,8,6),0xff8fb3,x-.4+i*.2,y+.28,z+.45);
      f.material=flowerMat;
    }
  }
}

export const robePrint=paint(256,128,c=>{
  c.fillStyle='white'; c.fillRect(0,0,256,128);
  for(let j=0;j<16;j++){
    c.fillStyle=j%2?'#eee5fa':'#cdc1df'; c.fillRect(j*16,0,16,128);
    lettering(c,j%2?'✦':'♦',8+j*16,99,13,'#fff');
  }
  c.fillStyle='#625876'; c.fillRect(0,112,256,8);
  c.fillStyle='#f7e2ba';c.fillRect(0,110,256,2);c.fillRect(0,120,256,2);
  for(let x=0;x<256;x+=6)c.fillRect(x,115,3,1);
});
export const statueStone=paint(256,256,c=>{
  c.fillStyle='#ccc3b4';c.fillRect(0,0,256,256);
  for(let i=0;i<230;i++){
    c.fillStyle=i%5?'#68636c15':'#516e4038';
    c.fillRect((i*157)%256,(i*i*17)%256,2+i%11,1+i%5);
  }
  for(let i=0;i<14;i++){
    const x=(i*83)%256,y=(i*61)%256;
    c.strokeStyle='#71696a63';c.lineWidth=1;
    c.beginPath();c.moveTo(x,y);c.lineTo(x+9,y+11);c.lineTo(x+4,y+20);c.lineTo(x+13,y+29);c.stroke();
  }
});
export const cardPrint=paint(96,128,c=>{
  c.fillStyle='#fff7dc'; c.fillRect(0,0,96,128);
  c.strokeStyle='#cf9637'; c.lineWidth=4; c.strokeRect(5,5,86,118);
  lettering(c,'♥',48,68,64,'#c02050');
  lettering(c,'A',20,22,22,'#c02050');
});
export const spellShapes={
  cards:new T.Mesh(new T.PlaneGeometry(.55,.76),new T.MeshBasicMaterial({map:cardPrint,side:T.DoubleSide})),
  coin:new T.Mesh(new T.CylinderGeometry(.34,.34,.095,14),new T.MeshBasicMaterial({color:0xffcb46})),
  rings:new T.Mesh(new T.TorusGeometry(.43,.075,5,20),new T.MeshBasicMaterial({color:0x67faff})),
  vanish:new T.Mesh(new T.OctahedronGeometry(.43),new T.MeshBasicMaterial({color:0xd8a3ff})),
};

// 内厅是一座独立的圆形图书馆。墙壁仅从内部可见，跟随镜头在墙外也不会被挡住。
export function makeHall(){
  const room=new T.Group();
  panel(room,curtain(),12,7,0,3.5,-11.8);
  const stage=new T.Mesh(new T.CylinderGeometry(3.05,3.15,.15,40),new T.MeshLambertMaterial({color:0xad2044}));
  stage.position.set(0,.06,-8);room.add(stage);
  const edge=new T.Mesh(new T.RingGeometry(2.82,2.98,48),new T.MeshBasicMaterial({color:0xffcd7c}));
  edge.rotation.x=-Math.PI/2;edge.position.set(0,.15,-8);room.add(edge);
  const floor=paint(1024,1024,c=>{
    c.scale(2,2);
    c.fillStyle='#573245'; c.fillRect(0,0,512,512);
    for(let j=0;j<32;j++){
      c.fillStyle=j%2?'#754755':'#684052'; c.fillRect(j*16,0,15,512);
    }
    circle(c,256,256,192,'#241c49');
    c.strokeStyle=gold; c.lineWidth=2;
    for(const r of [63,70,165,184,190]) circle(c,256,256,r);
    c.translate(256,256);
    for(let i=0;i<32;i++){
      c.rotate(Math.PI/16);
      lettering(c,i%2?'✦':suits[(i/2)%4],0,-175,14,gold);
      if(i%4===0){
        c.strokeStyle='#715691'; c.strokeRect(-42,-142,84,84);
      }
    }
  });
  panel(room,floor,32,32,0,0,0,true);
  const shelves=paint(1024,1024,c=>{
    c.scale(2,2);
    c.fillStyle='#281524'; c.fillRect(0,0,512,512);
    for(let y=176;y<470;y+=48){
      for(let x=12;x<498;x+=11){
        const h=24+(x*y%16);
        c.fillStyle=['#85537b','#b74c56','#467581','#a87547','#485891'][(x+y)%5];
        c.fillRect(x,y-h,9,h);
        c.fillStyle=gold; c.fillRect(x,y-9,9,2);
      }
      c.fillStyle='#815039'; c.fillRect(0,y,512,7);
    }
    c.fillStyle='#472354'; c.fillRect(0,0,512,124);
    c.fillStyle='#945931'; c.fillRect(0,0,16,512); c.fillRect(496,0,16,512);
    c.fillStyle=gold; c.fillRect(0,121,512,4); c.fillRect(0,480,512,4);
    lettering(c,'✦  魔术研讨厅  ✦',256,65,37,gold);
    circle(c,256,222,85,'#181430'); c.fillRect(171,222,170,207);
    const window=c.createLinearGradient(0,157,0,416);
    window.addColorStop(0,'#302680'); window.addColorStop(.65,'#a26acc'); window.addColorStop(1,'#ffbf8e');
    circle(c,256,222,74,window); c.fillRect(182,222,148,194);
    lettering(c,'☾',256,218,80,'#fff4cc');
    for(const x of [216,293]){ c.fillStyle='#38234e'; c.fillRect(x,220,6,196); }
    c.fillRect(181,276,150,7);
  });
  shelves.wrapS=T.RepeatWrapping; shelves.repeat.x=10; shelves.anisotropy=4;
  const walls=new T.Mesh(new T.CylinderGeometry(14,14,10,40,1,true),basic(shelves));
  walls.scale.x=-1; walls.position.y=5; walls.material.side=T.BackSide;
  room.add(walls);
  for(const [r,h,y,color] of [[1.45,.25,.13,0x58374d],[.55,1,.65,0x8e5345],[2.3,.23,1.19,0xf2be62],[2.19,.07,1.34,0x147768]]){
    const obj=new T.Mesh(new T.CylinderGeometry(r,r,h,32),new T.MeshLambertMaterial({color}));
    obj.position.y=y;room.add(obj);
  }
  const face=paint(256,352,()=>{});
  const card=new T.Sprite(new T.SpriteMaterial({map:face,toneMapped:false}));
  card.position.y=2.85;card.scale.set(1.7,2.34,1);room.add(card);
  function reveal(text){
    const c=face.image.getContext('2d');
    c.fillStyle='#fff4d7';c.fillRect(0,0,256,352);
    c.strokeStyle='#c79344';c.lineWidth=6;c.strokeRect(10,10,236,332);
    const color=/[♥♦]/.test(text)?'#ba2049':'#2c184b';
    lettering(c,text,128,176,86,color);
    lettering(c,'✦',38,40,36,color); lettering(c,'✦',218,312,36,color);
    face.needsUpdate=true;
  }
  reveal('✦');
  return {room,reveal};
}

// 将静止的纯色布景烘成一批顶点色，跳过动态物件和纹理。
export function batchScenery(scene,animated){
  const positions=[],normals=[],colors=[],meshes=[];
  scene.updateMatrixWorld();
  scene.traverse(o=>{
    const m=o.material;
    if(!o.isMesh || !m.isMeshLambertMaterial || m.map || m.transparent || animated.has(o)) return;
    const geo=o.geometry.clone().applyMatrix4(o.matrixWorld);
    const {position,normal}=geo.attributes;
    for(let i=0;i<(geo.index?.count ?? position.count);i++){
      const k=geo.index ? geo.index.getX(i) : i;
      positions.push(position.getX(k),position.getY(k),position.getZ(k));
      normals.push(normal.getX(k),normal.getY(k),normal.getZ(k));
      colors.push(m.color.r,m.color.g,m.color.b);
    }
    meshes.push(o);
  });
  for(const o of meshes) o.removeFromParent();
  const geometry=new T.BufferGeometry();
  for(const [key,array] of [['position',positions],['normal',normals],['color',colors]])
    geometry.setAttribute(key,new T.Float32BufferAttribute(array,3));
  const scenery=new T.Mesh(geometry,new T.MeshLambertMaterial({vertexColors:true,flatShading:true}));
  scenery.castShadow=scenery.receiveShadow=true;
  scene.add(scenery);
}

// 女性专属装饰：长发披肩 + 加宽裙摆 + 细腰带。由 outfit() 按 gender 挂到 body 上。
export function femaleAdorn(robe, gold){
  const group=new T.Group();
  const material=color=>new T.MeshStandardMaterial({color,roughness:.72});
  const hair=material(0x241208), accent=material(0xffb7c8), trim=gold||material(0xe9bb72);
  const add=(mesh)=>{mesh.castShadow=true;group.add(mesh);return mesh;};
  // 披肩长发：贴合头侧垂到肩下（避开脸部前方）
  for(const side of [-1,1]){
    const lock=new T.Mesh(new T.BoxGeometry(.14,.78,.11),hair);
    lock.position.set(side*.36,1.42,-.10); lock.rotation.x=-.10; lock.rotation.z=side*.10; add(lock);
    const tip=new T.Mesh(new T.CylinderGeometry(.05,.09,.22,8),hair);
    tip.position.set(side*.38,1.02,-.14); add(tip);
  }
  const backHair=new T.Mesh(new T.BoxGeometry(.52,.66,.10),hair);
  backHair.position.set(0,1.46,-.34); backHair.rotation.x=-.08; add(backHair);
  const crown=new T.Mesh(new T.SphereGeometry(.36,12,8),hair);
  crown.scale.set(1,.62,1); crown.position.set(0,1.92,-.06); add(crown);
  // 加宽裙摆：罩在袍子下半的锥形长裙
  const skirt=new T.Mesh(new T.CylinderGeometry(.50,.98,.66,14,1,true),robe.clone());
  skirt.material.side=T.DoubleSide;
  skirt.position.set(0,.55,-.02); add(skirt);
  const hem=new T.Mesh(new T.TorusGeometry(.96,.04,8,24),accent);
  hem.rotation.x=Math.PI/2; hem.position.y=.26; add(hem);
  // 细腰带 + 小宝石
  const belt=new T.Mesh(new T.TorusGeometry(.385,.028,8,20),accent);
  belt.rotation.x=Math.PI/2; belt.position.y=.98; add(belt);
  const jewel=new T.Mesh(new T.OctahedronGeometry(.07),accent);
  jewel.position.set(0,.98,.41); add(jewel);
  return group;
}
export function maleAdorn(robe, gold){
  const group=new T.Group();
  const trim=gold||new T.MeshStandardMaterial({color:0xe9bb72,metalness:.5,roughness:.39});
  // 宽肩披风领 + 宽腰带
  const collar=new T.Mesh(new T.TorusGeometry(.34,.09,8,18),trim);
  collar.rotation.x=Math.PI/2; collar.position.y=1.52; collar.castShadow=true; group.add(collar);
  const belt=new T.Mesh(new T.TorusGeometry(.40,.055,8,20),trim);
  belt.rotation.x=Math.PI/2; belt.position.y=.94; belt.castShadow=true; group.add(belt);
  return group;
}

// 主世界专用。按零件大小从大到小写入索引，切档只改 drawRange，不重建几何。
function bakeParts(parts,material){
  let vertices=0,indices=0;
  for(const {geo} of parts){
    vertices+=geo.attributes.position.count;
    indices+=geo.index?.count??geo.attributes.position.count;
  }
  const positions=new Float32Array(vertices*3), normals=new Float32Array(vertices*3);
  const colors=new Float32Array(vertices*3);
  const index=vertices>65535?new Uint32Array(indices):new Uint16Array(indices);
  const normalMatrix=new T.Matrix3(),v=new T.Vector3();
  let base=0,k=0;
  for(const part of parts){
    const {geo,matrix,color}=part;
    const {position,normal}=geo.attributes;
    normalMatrix.getNormalMatrix(matrix);
    for(let i=0;i<position.count;i++){
      const offset=3*(base+i);
      v.fromBufferAttribute(position,i).applyMatrix4(matrix).toArray(positions,offset);
      v.fromBufferAttribute(normal,i).applyNormalMatrix(normalMatrix).toArray(normals,offset);
      color.toArray(colors,offset);
    }
    const reverse=matrix.determinant()<0;
    const count=geo.index?.count??position.count;
    for(let i=0;i<count;i+=3){
      const a=geo.index?geo.index.getX(i):i;
      const b=geo.index?geo.index.getX(i+1):i+1;
      const c=geo.index?geo.index.getX(i+2):i+2;
      index[k++]=base+a; index[k++]=base+(reverse?c:b); index[k++]=base+(reverse?b:c);
    }
    base+=position.count;
    part.end=k;
  }
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.BufferAttribute(positions,3));
  geometry.setAttribute('normal',new T.BufferAttribute(normals,3));
  geometry.setAttribute('color',new T.BufferAttribute(colors,3));
  geometry.setIndex(new T.BufferAttribute(index,1));
  geometry.computeBoundingSphere();
  return new T.Mesh(geometry,material);
}

function plainMesh(o){
  return o.isMesh&&!o.isSkinnedMesh&&!o.isInstancedMesh&&!o.morphTargetInfluences&&
    o.material?.color&&o.geometry.attributes.normal&&o.geometry.drawRange.count===Infinity;
}

const ranges=[42,68,105,165,245,Infinity];
function tierFor(r){return r<.55?0:r<1.6?1:r<4?2:r<9?3:r<20?4:5;}

// 只接收室外静态根。贴图、透明、发光等特殊材质单独保留；动态子树完全跳过。
export function buildWorldChunks(parent,roots,animated){
  const chunks=[],groups=new Map(),materials=new Map();
  parent.updateWorldMatrix(true,false);
  const inverse=parent.matrixWorld.clone().invert();
  const sphere=new T.Sphere();
  function visit(o){
    if(!o.visible||animated.has(o))return;
    for(const child of o.children)visit(child);
    if(!o.isMesh||o.isInstancedMesh||o.isSkinnedMesh||o.children.length)return;
    const geo=o.geometry,m=o.material;
    if(!geo.boundingSphere)geo.computeBoundingSphere();
    sphere.copy(geo.boundingSphere).applyMatrix4(o.matrixWorld);
    const {x,y,z}=sphere.center,rad=sphere.radius;
    if(rad>=20||y>45||y< -12||m.fog===false)return; // 天空、浮岛和连贯的大地面
    const tier=tierFor(rad);
    if(!plainMesh(o)||!(m.isMeshLambertMaterial||m.isMeshBasicMaterial||m.isMeshStandardMaterial)||
       m.map||m.transparent||m.vertexColors||m.alphaMap||m.normalMap||m.aoMap||m.lightMap||
       m.emissive?.getHex()||m.wireframe||m.polygonOffset||!m.depthWrite||!m.depthTest||o.renderOrder){
      chunks.push({obj:o,x,z,rad,tier,level:0});
      return;
    }
    const style=[m.type,m.side,m.toneMapped,m.flatShading,m.roughness,m.metalness].join('/');
    const key=[Math.floor(x/32),Math.floor(z/32),style].join(':');
    if(!materials.has(style)){
      const mat=m.clone();
      mat.color.set(0xffffff); mat.vertexColors=true;
      materials.set(style,mat);
    }
    if(!groups.has(key))groups.set(key,{material:materials.get(style),parts:[]});
    groups.get(key).parts.push({obj:o,geo,matrix:inverse.clone().multiply(o.matrixWorld),color:m.color,tier});
  }
  for(const root of roots){
    root.updateWorldMatrix(true,true);
    visit(root);
  }
  for(const {parts,material} of groups.values()){
    parts.sort((a,b)=>b.tier-a.tier);
    const obj=bakeParts(parts,material);
    const counts=ranges.map((_,level)=>{
      let count=0;
      for(const p of parts)if(p.tier>=level)count=p.end;
      return count;
    });
    for(const {obj:source} of parts){
      obj.castShadow ||= source.castShadow;
      obj.receiveShadow ||= source.receiveShadow;
      source.removeFromParent();
    }
    obj.matrixAutoUpdate=false;
    parent.add(obj);
    sphere.copy(obj.geometry.boundingSphere).applyMatrix4(parent.matrixWorld);
    chunks.push({obj,x:sphere.center.x,z:sphere.center.z,rad:sphere.radius,counts,level:0});
  }
  return chunks;
}

export function refreshWorldChunks(chunks,x,z){
  for(const c of chunks){
    const d=Math.hypot(x-c.x,z-c.z)-c.rad;
    let level=c.level;
    while(d>ranges[level]+4)level++;
    while(level>0&&d<ranges[level-1]-4)level--;
    if(level===c.level)continue;
    c.level=level;
    if(c.counts){
      const count=c.counts[level];
      c.obj.visible=count>0;
      c.obj.geometry.setDrawRange(0,count);
    }else c.obj.visible=level<=c.tier;
  }
}

// 中景用单网格保留原模型的轮廓和配色。只替换 body，头标、碰撞、驾驶和网络根节点不变。
const proxyMaterial=new T.MeshLambertMaterial({vertexColors:true,side:T.DoubleSide});
const simpleBall=new T.SphereGeometry(1,8,5);
export function makeWorldLod(body,near,far,minRadius=.085){
  body.updateWorldMatrix(true,true);
  const inverse=body.matrixWorld.clone().invert(),parts=[];
  body.traverseVisible(o=>{
    if(!plainMesh(o)||o.material.opacity<.5)return;
    let geo=o.geometry;
    const matrix=inverse.clone().multiply(o.matrixWorld);
    if(!geo.boundingSphere)geo.computeBoundingSphere();
    if(geo.boundingSphere.radius*matrix.getMaxScaleOnAxis()<minRadius)return;
    const p=geo.parameters;
    if(geo.type==='SphereGeometry'&&p.phiLength===Math.PI*2&&p.thetaLength===Math.PI&&p.widthSegments>8){
      matrix.scale(new T.Vector3().setScalar(p.radius));
      geo=simpleBall;
    }
    if((geo.type==='CylinderGeometry'||geo.type==='ConeGeometry')&&p.radialSegments>10&&p.thetaLength===Math.PI*2){
      geo=new T.CylinderGeometry(p.radiusTop??0,p.radiusBottom??p.radius,p.height,10,1,p.openEnded,p.thetaStart);
    }
    parts.push({geo,matrix,color:o.material.color});
  });
  const low=parts.length?bakeParts(parts,proxyMaterial):null;
  if(low){
    low.matrix.copy(body.matrix);low.matrixAutoUpdate=false;
    low.visible=false;
    body.parent.add(low);
  }
  let level=0;
  return distance=>{
    const detailed=!low||distance<=near+(level===0?2:-2);
    const next=distance>far?2:detailed?0:1;
    if(level!==next){
      body.visible=next===0;
      if(low)low.visible=next===1;
      level=next;
    }
    return level===0;
  };
}

/* ---------- 旮旯剧场副本专用人物：魔术师·孙峥 与 托儿 ---------- */
const sunzhengHandTex = paint(128,128,g=>{
  g.clearRect(0,0,128,128);
  g.fillStyle='#efe3cf';
  g.beginPath(); g.ellipse(64,84,24,28,0,0,Math.PI*2); g.fill();
  for(const [i,x] of [-30,-15,0,15,30].entries()){
    g.beginPath(); g.ellipse(64+x,50,7,25, x*.025,0,Math.PI*2); g.fill();
  }
  g.beginPath(); g.ellipse(36,82,8,18,-.8,0,Math.PI*2); g.fill();
});
const shillShirtFrontTex = paint(256,256,g=>{
  g.fillStyle='#17181d'; g.fillRect(0,0,256,256);
  g.fillStyle='#f8f7f2'; g.textAlign='center'; g.textBaseline='middle';
  g.font='bold 112px system-ui, sans-serif';
  g.fillText('托',78,132); g.fillText('儿',178,132);
});
const shillShirtBackTex = paint(256,256,g=>{
  g.fillStyle='#17181d'; g.fillRect(0,0,256,256);
  g.fillStyle='#f8f7f2'; g.textAlign='center'; g.textBaseline='middle';
  g.font='bold 112px system-ui, sans-serif';
  g.fillText('托',78,132); g.fillText('儿',178,132);
});
export function makeSunzhengCreature() {
  const root=new T.Group(), body=new T.Group(); root.add(body);
  const suit=new T.MeshStandardMaterial({color:0x6f7278,roughness:.78});
  const suitDark=new T.MeshStandardMaterial({color:0x55585f,roughness:.82});
  const shirt=new T.MeshStandardMaterial({color:0xf2eee5,roughness:.85});
  const black=new T.MeshStandardMaterial({color:0x15151a,roughness:.72});
  const skin=new T.MeshStandardMaterial({color:0xf0c7a0,roughness:.62});
  const eyeMat=new T.MeshBasicMaterial({color:0x1d1722});
  const gold=new T.MeshStandardMaterial({color:0xd9ab4f,metalness:.65,roughness:.34});
  const add=(geo,mat,x,y,z,parent=body)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=false;parent.add(m);return m;};
  // 黑皮鞋与灰西裤
  for(const s of [-1,1]){
    add(new T.BoxGeometry(.24,.13,.46),black,s*.17,.075,.13);
    add(new T.CylinderGeometry(.13,.15,.92,10),suitDark,s*.17,.56,0);
  }
  // 白衬衫躯干 + 灰三件套马甲/西装外套
  add(new T.CylinderGeometry(.33,.38,.74,14),shirt,0,1.22,0);
  add(new T.CylinderGeometry(.35,.42,.78,14,1,false),suit,0,1.2,0);
  // 前襟打开露出白衬衫与灰马甲
  add(new T.BoxGeometry(.21,.66,.05),shirt,0,1.23,.37);
  add(new T.BoxGeometry(.25,.58,.045),suitDark,0,1.17,.395);
  for(const y of [1.36,1.22,1.08])add(new T.SphereGeometry(.022,8,6),gold,0,y,.425);
  for(const s of [-1,1]){
    const lapel=add(new T.BoxGeometry(.16,.5,.045),suitDark,s*.19,1.36,.39);lapel.rotation.z=s*.28;
    // 西装下摆与口袋手掌印花
    const tail=add(new T.BoxGeometry(.2,.5,.06),suit,s*.2,.83,.33);tail.rotation.z=s*.08;
    add(new T.PlaneGeometry(.16,.16),new T.MeshBasicMaterial({map:sunzhengHandTex,transparent:true,toneMapped:false}),s*.23,.98,.375);
  }
  // 黑金领结
  add(new T.ConeGeometry(.075,.13,4),black,-.07,1.55,.36).rotation.z=-Math.PI/2;
  add(new T.ConeGeometry(.075,.13,4),black,.07,1.55,.36).rotation.z=Math.PI/2;
  add(new T.BoxGeometry(.06,.06,.055),gold,0,1.55,.4);
  // 手臂（西装袖 + 白袖口）
  const arm=new T.Group();arm.position.set(.42,1.42,0);body.add(arm);
  add(new T.CylinderGeometry(.105,.14,.56,8),suit,0,-.24,0,arm);
  add(new T.CylinderGeometry(.11,.115,.07,8),shirt,0,-.52,0,arm);
  add(new T.SphereGeometry(.09,8,6),skin,0,-.59,.02,arm);
  const offArm=new T.Group();offArm.position.set(-.42,1.42,0);body.add(offArm);
  add(new T.CylinderGeometry(.105,.14,.56,8),suit,0,-.24,0,offArm);
  add(new T.CylinderGeometry(.11,.115,.07,8),shirt,0,-.52,0,offArm);
  add(new T.SphereGeometry(.09,8,6),skin,0,-.59,.02,offArm);
  offArm.rotation.z=.18;
  // 头、黑色短发、五官：发帽完整盖住头顶和后脑，前额留发际线，不能露出秃顶
  add(new T.SphereGeometry(.31,16,14),skin,0,1.88,0);
  add(new T.SphereGeometry(.335,16,12),black,0,1.92,-.05).scale.set(1.01,.9,1);
  add(new T.BoxGeometry(.46,.11,.16),black,0,2.12,.14);
  for(const s of [-1,1]){
    const sideHair=add(new T.BoxGeometry(.075,.19,.13),black,s*.285,1.98,.06);
    sideHair.rotation.z=s*.08;
  }
  for(const s of [-1,1])add(new T.SphereGeometry(.1,10,8),skin,s*.3,1.86,0);
  for(const s of [-1,1]){
    add(new T.SphereGeometry(.04,8,6),eyeMat,s*.11,1.9,.28);
    const brow=add(new T.BoxGeometry(.14,.03,.03),black,s*.11,2.0,.285);brow.rotation.z=-s*.08;
  }
  add(new T.ConeGeometry(.05,.13,6),skin,0,1.83,.31).rotation.x=Math.PI/2;
  const smile=add(new T.TorusGeometry(.07,.012,5,12,Math.PI),new T.MeshBasicMaterial({color:0x7c3a3a}),0,1.73,.29);smile.rotation.z=Math.PI;
  // 胸前口袋金饰
  add(new T.BoxGeometry(.1,.035,.03),gold,.17,1.38,.41).rotation.z=-.15;
  const w=creatureAdapter(root,body,{});
  w.arm=arm;w.offArm=offArm;w.hat.visible=false;w.brim.visible=false;w.hatBand.visible=false;
  return w;
}
export function makeShillCreature(variant='a') {
  const root=new T.Group(), body=new T.Group(); root.add(body);
  const shirt=new T.MeshStandardMaterial({color:0x17181d,roughness:.9});
  const pants=new T.MeshStandardMaterial({color:variant==='b'?0x3a4a66:0x454b55,roughness:.88});
  const shoe=new T.MeshStandardMaterial({color:variant==='b'?0xd9d6cf:0x202127,roughness:.8});
  const skin=new T.MeshStandardMaterial({color:variant==='b'?0xe6b98e:0xf0c7a0,roughness:.64});
  const hair=new T.MeshStandardMaterial({color:variant==='b'?0x2b1d15:0x17141a,roughness:.85});
  const black=new T.MeshBasicMaterial({color:0x1d1722});
  const add=(geo,mat,x,y,z,parent=body)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);parent.add(m);return m;};
  // 鞋与休闲裤
  for(const s of [-1,1]){
    add(new T.BoxGeometry(.23,.13,.44),shoe,s*.16,.075,.12);
    add(new T.CylinderGeometry(.125,.145,.84,10),pants,s*.16,.52,0);
  }
  // 黑色短袖 T 恤（正反面「托儿」白字）
  add(new T.CylinderGeometry(.33,.38,.8,14),shirt,0,1.22,0);
  const front=new T.Mesh(new T.PlaneGeometry(.42,.42),new T.MeshBasicMaterial({map:shillShirtFrontTex,toneMapped:false}));
  front.position.set(0,1.28,.385);body.add(front);
  const back=new T.Mesh(new T.PlaneGeometry(.42,.42),new T.MeshBasicMaterial({map:shillShirtBackTex,toneMapped:false}));
  back.position.set(0,1.28,-.385);back.rotation.y=Math.PI;body.add(back);
  // 短袖与手臂
  const arm=new T.Group();arm.position.set(.41,1.46,0);body.add(arm);
  add(new T.CylinderGeometry(.12,.14,.3,8),shirt,0,-.12,0,arm);
  add(new T.CylinderGeometry(.08,.095,.42,8),skin,0,-.48,0,arm);
  add(new T.SphereGeometry(.085,8,6),skin,0,-.72,.01,arm);
  const offArm=new T.Group();offArm.position.set(-.41,1.46,0);body.add(offArm);
  add(new T.CylinderGeometry(.12,.14,.3,8),shirt,0,-.12,0,offArm);
  add(new T.CylinderGeometry(.08,.095,.42,8),skin,0,-.48,0,offArm);
  add(new T.SphereGeometry(.085,8,6),skin,0,-.72,.01,offArm);
  offArm.rotation.z=.16;
  // 头与不同发型（发帽完整覆盖头顶，避免秃顶）
  add(new T.SphereGeometry(.3,16,14),skin,0,1.88,0);
  add(new T.SphereGeometry(.325,14,12),hair,0,1.92,-.05).scale.set(1.01,.88,1);
  add(new T.BoxGeometry(.44,.1,.15),hair,0,2.1,.13);
  if(variant==='b'){
    add(new T.SphereGeometry(.13,10,8),hair,0,2.18,-.16);
  }
  for(const s of [-1,1])add(new T.SphereGeometry(.095,10,8),skin,s*.29,1.86,0);
  for(const s of [-1,1]){
    add(new T.SphereGeometry(.038,8,6),black,s*.105,1.91,.27);
    const brow=add(new T.BoxGeometry(.13,.028,.03),hair,s*.105,2.0,.28);brow.rotation.z=-s*.1;
  }
  add(new T.ConeGeometry(.045,.12,6),skin,0,1.84,.3).rotation.x=Math.PI/2;
  const smile=add(new T.TorusGeometry(.065,.011,5,12,Math.PI),new T.MeshBasicMaterial({color:0x7c3a3a}),0,1.75,.28);smile.rotation.z=Math.PI;
  const w=creatureAdapter(root,body,{});
  w.arm=arm;w.offArm=offArm;w.hat.visible=false;w.brim.visible=false;w.hatBand.visible=false;
  return w;
}

/* ---------- 王哲：造梦工厂门口卖白酒（按照片：黑框眼镜、黑色长袖+工装裤、交叉手臂剪刀手） ---------- */
export function makeWangZheCreature() {
  const root=new T.Group(), body=new T.Group(); root.add(body);
  const top=new T.MeshStandardMaterial({color:0x17181c,roughness:.88});
  const pants=new T.MeshStandardMaterial({color:0x1b1c20,roughness:.9});
  const shoe=new T.MeshStandardMaterial({color:0x111114,roughness:.75});
  const skin=new T.MeshStandardMaterial({color:0xf0c39b,roughness:.62});
  const hair=new T.MeshStandardMaterial({color:0x141118,roughness:.88});
  const blackMat=new T.MeshBasicMaterial({color:0x17121c});
  const silver=new T.MeshStandardMaterial({color:0xc8ccd4,metalness:.7,roughness:.3});
  const add=(geo,mat,x,y,z,parent=body)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);m.castShadow=false;parent.add(m);return m;};
  // 黑鞋与黑色工装裤（含大腿侧袋）
  for(const s of [-1,1]){
    add(new T.BoxGeometry(.24,.13,.45),shoe,s*.17,.075,.13);
    add(new T.CylinderGeometry(.13,.15,.92,10),pants,s*.17,.56,0);
    add(new T.BoxGeometry(.07,.24,.24),pants,s*.31,.62,.02);
    add(new T.BoxGeometry(.08,.05,.16),top,s*.315,.78,.02);
  }
  // 黑色长袖躯干
  add(new T.CylinderGeometry(.33,.38,.82,14),top,0,1.24,0);
  add(new T.TorusGeometry(.17,.035,6,14),silver,0,1.62,.2).rotation.x=.4;
  add(new T.SphereGeometry(.022,8,6),silver,0,1.56,.36);
  // 左臂横放胸前（交叉手臂下层）
  const offArm=new T.Group(); offArm.position.set(-.4,1.44,0); body.add(offArm);
  add(new T.CylinderGeometry(.1,.12,.5,8),top,0,-.2,0,offArm);
  const leftFore=add(new T.CylinderGeometry(.085,.095,.62,8),top,0,0,0,offArm);
  leftFore.position.set(.3,-.42,.22); leftFore.rotation.z=Math.PI/2; leftFore.rotation.y=.25;
  add(new T.SphereGeometry(.085,8,6),skin,.58,-.42,.3,offArm);
  // 右臂弯起，胸前剪刀手（按照片招牌动作）
  const arm=new T.Group(); arm.position.set(.42,1.44,0); body.add(arm);
  add(new T.CylinderGeometry(.1,.12,.48,8),top,0,-.18,0,arm);
  const mid=new T.Group(); mid.position.set(0,-.4,.02); arm.add(mid);
  const fore=add(new T.CylinderGeometry(.08,.09,.46,8),top,0,.14,.08,mid);
  fore.rotation.x=-.5;
  const hand=new T.Group(); hand.position.set(-.02,.42,.18); mid.add(hand);
  add(new T.SphereGeometry(.095,8,6),skin,0,0,0,hand);
  for(const s of [-1,1]){
    const finger=add(new T.CylinderGeometry(.018,.022,.17,6),skin,s*.045,.13,.02,hand);
    finger.rotation.z=-s*.22;
  }
  arm.rotation.z=-.15;
  // 头：短卷黑发 + 黑框眼镜 + 笑脸
  add(new T.SphereGeometry(.3,16,14),skin,0,1.88,0);
  add(new T.SphereGeometry(.325,14,12),hair,0,1.93,-.05).scale.set(1.01,.88,1);
  add(new T.BoxGeometry(.44,.1,.15),hair,0,2.1,.13);
  for(const [bx,by,bz] of [[-.14,2.2,-.04],[0,2.24,-.08],[.14,2.2,-.04],[-.07,2.18,.1],[.08,2.18,.1]])
    add(new T.SphereGeometry(.075,8,6),hair,bx,by,bz);
  for(const s of [-1,1])add(new T.SphereGeometry(.095,10,8),skin,s*.29,1.86,0);
  for(const s of [-1,1]){
    add(new T.SphereGeometry(.038,8,6),blackMat,s*.105,1.91,.27);
    const lens=add(new T.TorusGeometry(.105,.022,6,18),blackMat,s*.115,1.91,.285);
    lens.scale.set(1.15,.85,1);
    const brow=add(new T.BoxGeometry(.13,.028,.03),hair,s*.105,2.04,.28); brow.rotation.z=-s*.1;
  }
  add(new T.BoxGeometry(.12,.03,.03),blackMat,0,1.94,.3);
  add(new T.ConeGeometry(.045,.12,6),skin,0,1.84,.3).rotation.x=Math.PI/2;
  const smile=add(new T.TorusGeometry(.065,.011,5,12,Math.PI),new T.MeshBasicMaterial({color:0x7c3a3a}),0,1.75,.28); smile.rotation.z=Math.PI;
  const w=creatureAdapter(root,body,{});
  w.arm=arm; w.offArm=offArm; w.hat.visible=false; w.brim.visible=false; w.hatBand.visible=false;
  return w;
}

/* ---------- 红桃七：培根魔术门口特约专柜（红黑执事风 + 红桃 7 徽章） ---------- */
const sevenBadgeTex=paint(256,256,g=>{
  g.clearRect(0,0,256,256);
  g.fillStyle='#17121f'; g.beginPath(); g.arc(128,128,120,0,Math.PI*2); g.fill();
  g.strokeStyle='#d9ab4f'; g.lineWidth=10; g.stroke();
  g.fillStyle='#e33b5a'; g.textAlign='center'; g.textBaseline='middle';
  g.font='bold 120px serif'; g.fillText('♥',128,100);
  g.fillStyle='#ffe6b0'; g.font='bold 86px system-ui, sans-serif'; g.fillText('7',128,190);
});
export function makeHongTaoQiCreature() {
  const root=new T.Group(), body=new T.Group(); root.add(body);
  const red=new T.MeshStandardMaterial({color:0x8f2638,roughness:.72});
  const redDark=new T.MeshStandardMaterial({color:0x5c1626,roughness:.8});
  const black=new T.MeshStandardMaterial({color:0x1a181f,roughness:.82});
  const white=new T.MeshStandardMaterial({color:0xf2eee5,roughness:.85});
  const skin=new T.MeshStandardMaterial({color:0xf0c7a4,roughness:.62});
  const hair=new T.MeshStandardMaterial({color:0x17131c,roughness:.86});
  const gold=new T.MeshStandardMaterial({color:0xd9ab4f,metalness:.6,roughness:.35});
  const eye=new T.MeshBasicMaterial({color:0x1d1722});
  const add=(geo,mat,x,y,z,parent=body)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);parent.add(m);return m;};
  for(const s of [-1,1]){
    add(new T.BoxGeometry(.2,.12,.38),black,s*.15,.06,.1);
    add(new T.CylinderGeometry(.09,.1,.5,8),skin,s*.15,.38,0);
    add(new T.CylinderGeometry(.13,.2,.42,10),black,s*.16,.76,0);
  }
  // 红黑执事制服
  add(new T.CylinderGeometry(.31,.36,.72,14),red,0,1.2,0);
  add(new T.BoxGeometry(.2,.55,.05),white,0,1.26,.34);
  add(new T.BoxGeometry(.12,.4,.05),redDark,0,1.26,.37);
  for(const s of [-1,1]){
    const lapel=add(new T.BoxGeometry(.14,.35,.045),redDark,s*.17,1.38,.36); lapel.rotation.z=s*.3;
    add(new T.SphereGeometry(.025,8,6),gold,s*.14,1.36,.39);
    const tail=add(new T.BoxGeometry(.2,.46,.07),red,s*.19,.88,-.12); tail.rotation.x=.12;
  }
  add(new T.BoxGeometry(.2,.06,.05),gold,0,1.52,.35);
  const badge=new T.Mesh(new T.PlaneGeometry(.26,.26),new T.MeshBasicMaterial({map:sevenBadgeTex,transparent:true,toneMapped:false}));
  badge.position.set(0,1.09,.375); body.add(badge);
  // 手臂
  const arm=new T.Group(); arm.position.set(.39,1.42,0); body.add(arm);
  add(new T.CylinderGeometry(.09,.12,.5,8),red,0,-.22,0,arm);
  add(new T.CylinderGeometry(.1,.105,.06,8),white,0,-.49,0,arm);
  add(new T.SphereGeometry(.08,8,6),skin,0,-.56,.02,arm);
  const offArm=new T.Group(); offArm.position.set(-.39,1.42,0); body.add(offArm);
  add(new T.CylinderGeometry(.09,.12,.5,8),red,0,-.22,0,offArm);
  add(new T.CylinderGeometry(.1,.105,.06,8),white,0,-.49,0,offArm);
  add(new T.SphereGeometry(.08,8,6),skin,0,-.56,.02,offArm);
  offArm.rotation.z=.2; arm.rotation.z=-.1;
  // 头、黑色短发波波头、红桃发卡
  add(new T.SphereGeometry(.3,16,14),skin,0,1.88,0);
  add(new T.SphereGeometry(.325,14,12),hair,0,1.92,-.05).scale.set(1.02,.92,1.02);
  add(new T.BoxGeometry(.44,.1,.15),hair,0,2.1,.13);
  for(const s of [-1,1]){
    const bob=add(new T.CylinderGeometry(.09,.13,.42,8),hair,s*.3,1.74,-.02); bob.rotation.z=s*.08;
    add(new T.SphereGeometry(.09,10,8),skin,s*.29,1.86,0);
  }
  const clip=add(new T.ConeGeometry(.08,.14,4),red,.2,2.02,.12); clip.rotation.z=Math.PI/2;
  for(const s of [-1,1]){
    add(new T.SphereGeometry(.036,8,6),eye,s*.105,1.9,.27);
    const brow=add(new T.BoxGeometry(.12,.025,.03),hair,s*.105,2.01,.28); brow.rotation.z=-s*.08;
  }
  add(new T.ConeGeometry(.043,.11,6),skin,0,1.84,.3).rotation.x=Math.PI/2;
  const smile=add(new T.TorusGeometry(.06,.011,5,12,Math.PI),new T.MeshBasicMaterial({color:0x9c3148}),0,1.76,.28); smile.rotation.z=Math.PI;
  const w=creatureAdapter(root,body,{});
  w.arm=arm; w.offArm=offArm; w.hat.visible=false; w.brim.visible=false; w.hatBand.visible=false;
  return w;
}

/* ---------- 巨型泰迪熊（比人物略小，约 1.7m）：红桃七出售的随身大宠物 ---------- */
export function makeTeddyBear() {
  const root=new T.Group(), body=new T.Group(); root.add(body);
  const fur=new T.MeshStandardMaterial({color:0xa9723f,roughness:.95});
  const furLight=new T.MeshStandardMaterial({color:0xd5aa78,roughness:.96});
  const furDark=new T.MeshStandardMaterial({color:0x80542c,roughness:.96});
  const black=new T.MeshBasicMaterial({color:0x1b1418});
  const red=new T.MeshStandardMaterial({color:0xb5324c,roughness:.7});
  const add=(geo,mat,x,y,z,parent=body)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);parent.add(m);return m;};
  // 脚与腿
  for(const s of [-1,1]){
    const leg=add(new T.SphereGeometry(.21,12,10),fur,s*.25,.28,.08); leg.scale.set(.9,.9,1.15);
    const sole=add(new T.SphereGeometry(.13,10,8),furLight,s*.25,.17,.24); sole.scale.set(1.05,.55,.7);
  }
  // 圆滚滚大肚子
  const belly=add(new T.SphereGeometry(.5,18,14),fur,0,.86,0); belly.scale.set(1,.98,.86);
  const tummy=add(new T.SphereGeometry(.34,14,12),furLight,0,.84,.31); tummy.scale.set(1,.98,.45);
  // 手臂
  const arms=[];
  for(const s of [-1,1]){
    const arm=add(new T.SphereGeometry(.17,12,10),fur,s*.5,.98,.05); arm.scale.set(.85,1.25,.9); arm.rotation.z=s*.55; arms.push(arm);
    add(new T.SphereGeometry(.12,10,8),furDark,s*.6,.74,.08).scale.set(.8,.8,.8);
  }
  // 头、耳朵、口鼻、眼睛
  const head=add(new T.SphereGeometry(.38,18,14),fur,0,1.42,.02);
  for(const s of [-1,1]){
    const ear=add(new T.SphereGeometry(.145,12,10),fur,s*.31,1.68,-.02); ear.scale.set(1,1,.55);
    add(new T.SphereGeometry(.085,10,8),furLight,s*.31,1.68,.02).scale.set(1,1,.35);
    add(new T.SphereGeometry(.04,8,6),black,s*.14,1.48,.34);
    add(new T.SphereGeometry(.014,6,6),new T.MeshBasicMaterial({color:0xffffff}),s*.14-.015,1.495,.375);
  }
  const muzzle=add(new T.SphereGeometry(.18,14,12),furLight,0,1.32,.3); muzzle.scale.set(1.15,.85,.8);
  const nose=add(new T.SphereGeometry(.055,10,8),black,0,1.37,.46); nose.scale.set(1.2,.85,.8);
  const mouth=add(new T.TorusGeometry(.07,.013,5,12,Math.PI),furDark,0,1.28,.43); mouth.rotation.z=Math.PI;
  // 红桃补丁
  const hc=document.createElement('canvas'); hc.width=hc.height=128;
  const hg=hc.getContext('2d');
  hg.fillStyle='#c8374f'; hg.beginPath(); hg.moveTo(64,104); hg.bezierCurveTo(8,64,18,20,64,44); hg.bezierCurveTo(110,20,120,64,64,104); hg.fill();
  const htex=new T.CanvasTexture(hc); htex.colorSpace=T.SRGBColorSpace;
  const patch=new T.Mesh(new T.PlaneGeometry(.24,.24),new T.MeshBasicMaterial({map:htex,transparent:true,toneMapped:false}));
  patch.position.set(0,1.02,.455); body.add(patch);
  const rootW=new T.Group(); rootW.add(root);
  root.userData={head,armL:arms[0],armR:arms[1],belly};
  return root;
}

/* ---------- 大星：培根魔术广场健身私教（运动背心+紧身裤+高马尾，手持哑铃） ---------- */
export function makeDaxingCreature() {
  const root=new T.Group(), body=new T.Group(); root.add(body);
  const topMat=new T.MeshStandardMaterial({color:0x5a6a7d,roughness:.78});
  const tight=new T.MeshStandardMaterial({color:0x1e1f24,roughness:.85});
  const skin=new T.MeshStandardMaterial({color:0xf0c39b,roughness:.6});
  const hair=new T.MeshStandardMaterial({color:0x17131c,roughness:.88});
  const shoe=new T.MeshStandardMaterial({color:0x2a2c33,roughness:.7});
  const darkMetal=new T.MeshStandardMaterial({color:0x2b2f36,metalness:.55,roughness:.45});
  const eyeMat=new T.MeshBasicMaterial({color:0x1d1722});
  const add=(geo,mat,x,y,z,parent=body)=>{const m=new T.Mesh(geo,mat);m.position.set(x,y,z);parent.add(m);return m;};
  // 黑色紧身裤 + 运动鞋
  for(const s of [-1,1]){
    add(new T.BoxGeometry(.2,.11,.4),shoe,s*.15,.055,.1);
    add(new T.CylinderGeometry(.095,.115,.82,10),tight,s*.15,.52,0);
  }
  // 裸腰 + 高腰紧身裤腰头
  add(new T.CylinderGeometry(.21,.24,.24,12),skin,0,.98,0);
  add(new T.CylinderGeometry(.25,.27,.22,12),tight,0,.84,0);
  // 灰蓝运动背心
  add(new T.CylinderGeometry(.27,.3,.42,12),topMat,0,1.28,0);
  add(new T.BoxGeometry(.3,.09,.06),topMat,0,1.47,.22);
  for(const s of [-1,1]) add(new T.BoxGeometry(.07,.2,.06),topMat,s*.17,1.5,.18);
  // 手臂（裸臂 + 肩膀）
  const arm=new T.Group(); arm.position.set(.34,1.44,0); body.add(arm);
  add(new T.SphereGeometry(.11,10,8),skin,0,-.02,0,arm);
  add(new T.CylinderGeometry(.075,.09,.48,8),skin,0,-.28,0,arm);
  add(new T.SphereGeometry(.08,8,6),skin,0,-.54,.02,arm);
  const offArm=new T.Group(); offArm.position.set(-.34,1.44,0); body.add(offArm);
  add(new T.SphereGeometry(.11,10,8),skin,0,-.02,0,offArm);
  add(new T.CylinderGeometry(.075,.09,.48,8),skin,0,-.28,0,offArm);
  // 左手哑铃（闲时弯举动画带着它动）
  const db=new T.Group(); db.position.set(0,-.6,.03); offArm.add(db);
  const bar=new T.Mesh(new T.CylinderGeometry(.03,.03,.42,8),darkMetal); bar.rotation.z=Math.PI/2; db.add(bar);
  for(const s of [-1,1]){
    const disc=new T.Mesh(new T.CylinderGeometry(.11,.11,.07,12),darkMetal);
    disc.position.x=s*.19; disc.rotation.z=Math.PI/2; db.add(disc);
  }
  add(new T.SphereGeometry(.08,8,6),skin,0,-.56,.02,offArm);
  // 头、黑色高马尾、五官
  add(new T.SphereGeometry(.29,16,14),skin,0,1.82,0);
  add(new T.SphereGeometry(.315,14,12),hair,0,1.87,-.04).scale.set(1.02,.9,1.02);
  add(new T.BoxGeometry(.42,.09,.14),hair,0,2.03,.12);
  const pony=add(new T.CylinderGeometry(.07,.1,.62,8),hair,0,1.72,-.27);
  pony.rotation.x=.22;
  add(new T.TorusGeometry(.06,.025,6,12),new T.MeshStandardMaterial({color:0xb5324c,roughness:.6}),0,1.99,-.2).rotation.x=Math.PI/2.6;
  for(const s of [-1,1]){
    add(new T.SphereGeometry(.09,10,8),skin,s*.28,1.8,0);
    add(new T.SphereGeometry(.035,8,6),eyeMat,s*.1,1.84,.26);
    const brow=add(new T.BoxGeometry(.11,.025,.03),hair,s*.1,1.94,.27); brow.rotation.z=-s*.08;
  }
  add(new T.ConeGeometry(.04,.11,6),skin,0,1.78,.28).rotation.x=Math.PI/2;
  const smile=add(new T.TorusGeometry(.055,.011,5,12,Math.PI),new T.MeshBasicMaterial({color:0x8f3a30}),0,1.7,.27); smile.rotation.z=Math.PI;
  const w=creatureAdapter(root,body,{});
  w.arm=arm; w.offArm=offArm; w.hat.visible=false; w.brim.visible=false; w.hatBand.visible=false;
  return w;
}
