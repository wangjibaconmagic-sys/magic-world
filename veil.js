import { arcana } from './arcana.js?v=37';
import { createHUD } from './veil-hud.js?v=37';
import { createChat, setup as setupClub } from './club.js?v=35';
import { makeBolts } from './bolts.js?v=31';
import { allies } from './veil-allies.js?v=37';
import { itemArt } from './item-icons.js?v=37';
import * as T from 'three';
import { GLTFLoader } from '/vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { clone } from '/skeleton.js';
import { build, label } from './veil-map.js?v=33';
import { createUI } from './veil-ui.js?v=37';
import { dress, performer } from './wardrobe.js?v=12-quality';
import { styleActor, dropStyle } from './regalia.js?v=22';
import { cardView } from './flying-card.js?v=4';
const $ = (id) => document.getElementById(id),
  R = MagicCombat,
  C = Veil,
  D = R.range,
  pi = Math.PI;
const mobile = matchMedia('(pointer:coarse)').matches || innerWidth < 800;
const scene = new T.Scene(),
  cam = new T.PerspectiveCamera(55, 1, 0.15, 135);
const render = new T.WebGLRenderer({ canvas: $('land'), antialias: !mobile, powerPreference: 'low-power' });
const quality = $('quality'),
  hide = $('hideRegalia');
try {
  quality.value = localStorage.getItem('mw-quality') === 'high' ? 'high' : 'balanced';
  hide.checked = localStorage.getItem('mwHideRegalia') === '1';
} catch {}
quality.onchange = () => {
  try {
    localStorage.setItem('mw-quality', quality.value);
  } catch {}
  resize();
};
hide.onchange = () => {
  try {
    localStorage.setItem('mwHideRegalia', hide.checked ? '1' : '0');
  } catch {}
};
function resize() {
  const w = innerWidth,
    h = innerHeight;
  cam.aspect = w / h;
  cam.updateProjectionMatrix();
  const high = quality.value === 'high';
  render.setPixelRatio(
    Math.min(
      devicePixelRatio,
      mobile ? (high ? 1.55 : 1.3) : high ? 2 : 1.7,
      Math.sqrt((mobile ? (high ? 1250000 : 900000) : high ? 3200000 : 2400000) / (w * h))
    )
  );
  render.setSize(w, h, false);
}
resize();
addEventListener('resize', resize);
scene.background = new T.Color(0xffdfbd);
scene.fog = new T.Fog(0xfad6cd, 30, 93);
const sun = new T.DirectionalLight(0xffebc7, 2.02);
sun.position.set(8, 16, 6);
scene.add(sun, new T.HemisphereLight(0xfff7ff, 0xc4acc9, 1.8));
const cull = build(scene),
  unit = new T.OctahedronGeometry(0.43),
  disc = new T.CircleGeometry(1, 16);
const shadowMat = new T.MeshBasicMaterial({
  color: 0x272040,
  opacity: 0.23,
  transparent: true,
  depthWrite: false,
});
const p = { x: 0, z: 4, rot: pi },
  clock = new T.Clock(),
  actors = new Map(),
  mobs = new Map(),
  assets = new Map(),
  effects = [],
  ranges = [],
  loot = new Map(),
  keys = new Set();
const glow = document.createElement('canvas');
glow.width = glow.height = 64;
const ctx = glow.getContext('2d'),
  gradient = ctx.createRadialGradient(32, 32, 0, 32, 32, 32);
gradient.addColorStop(0, 'white');
gradient.addColorStop(1, 'transparent');
ctx.fillStyle = gradient;
ctx.fillRect(0, 0, 64, 64);
const glowTex = new T.CanvasTexture(glow);
const friends = allies(scene, glowTex),
  boltShape = makeBolts(glowTex);
let lockedTarget,
  tapped,
  sock,
  me,
  pack,
  frame = {},
  hero,
  angle = 0,
  pitch = 0.37,
  running = false,
  joystick = [0, 0],
  moving = false,
  held = false,
  follow,
  interact,
  vy = 0,
  jump = 0,
  sent = 0,
  toastTimer,
  aim,
  ending = false;
function notice(text) {
  $('toast').textContent = text;
  $('toast').classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('toast').classList.remove('show'), 3200);
}
const send = (m) => {
  if (sock?.readyState === 1) sock.send(JSON.stringify(m));
};
const net = {
  sendEvent: send,
  get myId() {
    return me?.id;
  },
  isConnected: () => sock?.readyState === 1 && !ending,
};
const social = setupClub({ net, inside: () => false, toast: notice });
const chat = createChat({
  send,
  myId: () => me?.id,
  connected: net.isConnected,
  interrupt,
  allowed: () => !!me && !frame.down && net.isConnected(),
  projected: new T.Vector3(),
  camera: cam,
  rootFor: (id) => (id === me?.id ? hero?.root : actors.get(id)?.root),
});
$('channel').textContent = '幻术大陆聊天';
chat.chatText.placeholder = '说给幻术大陆上的人听…';
$('quickChat').children[1].textContent = '小镇集合';
function resetSocial() {
  social.stop();
  chat.reset();
}
addEventListener('pagehide', resetSocial);
const ui = createUI({
  send,
  notice,
  onPack: (m) => {
    pack = m;
    me = m.me;
    hud.update(m);
    if (hero) {
      hero.target = me;
      dress(hero, { ...me, robeColor: me.color });
    }
  },
  guide: (z) => {
    follow = z;
  },
});
function ground(x, z) {
  return C.height(x, z);
}
function actor(g, npc = false) {
  const w = performer(g.color, label(g.name || '', npc ? '#8ffff2' : '#fff4cd'), false);
  dress(w, { ...g, robeColor: g.color });
  if (npc) w.label.visible = false;
  else w.label.scale.multiplyScalar(0.72);
  w.shadow = new T.Mesh(disc, shadowMat);
  w.shadow.rotation.x = -pi / 2;
  w.shadow.position.y = 0.055;
  w.shadow.scale.set(0.67, 0.48, 1);
  w.root.add(w.shadow);
  scene.add(w.root);
  w.root.position.set(g.x, ground(g.x, g.z), g.z);
  w.target = g;
  return w;
}
const merchants = C.houses
  .filter((b) => b.role)
  .map((b) => {
    const w = actor(
      {
        x: b.nx,
        z: b.nz,
        name: b.name,
        classId: ['stage', 'mentalist', 'card'][b.i % 3],
        gender: b.i % 2 ? 'male' : 'female',
        color: [0x613586, 0x275585, 0x843a35, 0x1d7978][b.i % 4],
      },
      true
    );
    w.root.rotation.y = b.angle;
    return w;
  });
function freeLabel(l) {
  l.removeFromParent();
  l.material.map.dispose();
  l.material.dispose();
}
function fade(w) {
  dropStyle(w);
  w.root.removeFromParent();
  w.pet?.dispose();
  w.suitMat?.dispose();
  (w.fashion || w.bunny)?.release();
  freeLabel(w.label);
  friends.remove(w);
}
function pose(w, t, dt, pos, move) {
  w.glory = w.target.glory;
  w.effectKey = R.effectFor(w.target.classId, w.target.wandId);
  if (w.dash && move && !(w.nextTrail > t)) {
    arc.trail(w.root);
    w.nextTrail = t + 0.17;
  }
  styleActor(w, scene, t, D(p, pos), move, w !== hero && hide.checked);
  const f = w.fashion || w.bunny;
  if (f) f.tick(dt, false, move, running, false);
  else {
    const a = move ? Math.sin(12 * t) * 0.54 : 0;
    w.body.position.y = move ? Math.abs(a) * 0.17 : Math.sin(3 * t) * 0.018;
    w.boots.forEach((b, j) => (b.position.z = 0.14 + (j ? 1 : -1) * a * 0.55));
    w.arm.rotation.x = w.anim > t ? -1.4 : a;
    w.offArm.rotation.x = -a;
  }
  friends.pose(w, t, dt, cam, move);
  w.pet?.update(
    t,
    dt,
    cam,
    { ...pos, y: ground(pos.x, pos.z), moving: move },
    0.4,
    false,
    mobile,
    (id) => mobs.get(id)?.node.position || actors.get(id)?.root.position
  );
}
function crowd(list) {
  const ids = new Set(list.map((x) => x.id));
  for (const [id, w] of actors)
    if (!ids.has(id)) {
      fade(w);
      actors.delete(id);
    }
  for (const g of list) {
    let w = actors.get(g.id);
    if (!w) {
      w = actor(g);
      actors.set(g.id, w);
    }
    w.target = g;
    w.opponent ??= { player: true, node: w.root, id: g.id };
    Object.assign(w.opponent, {
      x: g.x,
      z: g.z,
      hp: g.hp,
      max: g.maxHp,
      shielded: g.shielded,
      name: 'Lv.' + g.level + ' ' + g.name,
      title: g.name,
      status: g.asleep ? 'ZZ' : g.stunned ? '晕' : '',
    });
    dress(w, { ...g, robeColor: g.color });
  }
}
const arc = arcana(scene, ground);
const loader = new GLTFLoader(),
  frustum = new T.Frustum(),
  vp = new T.Matrix4(),
  sphere = new T.Sphere(new T.Vector3(), 2.8);
// Embedded GLB textures use the image pipeline allowed by the site's img-src policy.
loader.register((parser) => {
  parser.textureLoader = new T.TextureLoader();
  return { name: 'veilEmbeddedImages' };
});
function model(k) {
  if (!assets.has(k))
    assets.set(
      k,
      loader.loadAsync('/veil/' + C.monsters[k] + '.glb').catch(() => null)
    );
  return assets.get(k);
}
function detail(m) {
  if (m.loading) return;
  m.loading = true;
  model(m.k).then((g) => {
    if (!g || mobs.get(m.id) !== m) return;
    const a = clone(g.scene);
    // Keep authored root animation inside a normalization parent, so scale tracks
    // cannot restore import units. Cap bulky bodies in both horizontal axes.
    // Keep the original elite/boss height multiplier. For positioning use the
    // actual skinned bounds, computed once per asset after updating the bones.
    const anim = C.monsterMotion(g.animations);
    if (!g.regularBox) {
      g.largeSize = new T.Box3().setFromObject(a).getSize(new T.Vector3());
      a.updateMatrixWorld(true);
      g.regularBox = new T.Box3().setFromObject(a, true);
    }
    const box = g.regularBox,
      span = box.getSize(new T.Vector3());
    const s = C.monsterScale(m.rank ? g.largeSize : span, m.rank);
    const hover = anim?.name === 'Flying_Idle';
    m.labelHeight = Math.max(2.25, span.y * s + (hover ? 1.25 : 0.55));
    m.lab.position.y = m.labelHeight;
    const holder = new T.Group();
    holder.scale.setScalar(s);
    holder.position.set(
      (-(box.min.x + box.max.x) * s) / 2,
      -box.min.y * s * (hover ? 0.4 : 1),
      (-(box.min.z + box.max.z) * s) / 2
    );
    holder.add(a);
    a.traverse((n) => {
      if (n.isMesh && !Array.isArray(n.material) && n.material.color) {
        n.material = n.material.clone();
        n.material.color.setHex(
          m.edge === 2
            ? 0xff8666
            : m.edge === 1
              ? 0x87d6ff
              : [0xffffff, 0xffb8cc, 0xded2ff, 0xaaffee, 0x92beff, 0xe8a5ff][m.zone]
        );
        if (m.rank) n.material.emissive.setHex([0, 0x4c2200, 0x4a0c40, 0x640021][m.rank]);
        n.userData.tint = true;
      }
    });
    m.model = holder;
    m.node.add(holder);
    if (anim) {
      m.mixer = new T.AnimationMixer(a);
      m.mixer.clipAction(anim).play();
    }
  });
}
function sync(frame) {
  const ids = new Set();
  for (const [id, k, name, x, z, hp, max, rank, zone, trait, status, cast, edge] of frame.list) {
    ids.add(id);
    let m = mobs.get(id);
    const title = (status ? status + ' · ' : '') + name + (trait ? ' · ' + trait : '');
    if (!m) {
      const node = new T.Group(),
        small = new T.Mesh(
          unit,
          new T.MeshLambertMaterial({ color: [0x845aaa, 0xefb04e, 0xfc695d, 0xe73589][rank] })
        );
      small.position.y = rank ? 1 : 0.86;
      small.scale.set(rank ? 1.5 : 1.23, rank ? 2.3 : 2, rank ? 1.5 : 1.23);
      node.add(small);
      node.scale.setScalar([1, 1.2, 1.65, 2.1][rank]);
      node.position.set(x, ground(x, z), z);
      scene.add(node);
      m = { id, k, node, small, rank, zone, edge };
      mobs.set(id, m);
    }
    if (m.title !== title) {
      if (m.lab) freeLabel(m.lab);
      m.title = title;
      m.lab = label(title, rank ? '#ffe689' : '#ffbbb9', 1.02 / m.node.scale.x);
      m.lab.position.y = m.labelHeight || (rank ? 3.1 : 2.25);
      m.node.add(m.lab);
    }
    if (rank === 2) m.node.scale.setScalar(name.startsWith('变异') ? 2 : 1.65);
    Object.assign(m, { x, z, hp, max, cast, name, trait, status });
  }
  for (const [id, m] of mobs)
    if (!ids.has(id)) {
      m.node.removeFromParent();
      freeLabel(m.lab);
      m.small.material.dispose();
      m.mixer?.stopAllAction();
      m.model?.traverse((n) => {
        if (n.userData.tint) n.material.dispose();
        if (n.isSkinnedMesh) n.skeleton.dispose();
      });
      mobs.delete(id);
    }
  for (const [id, sp, a, card, hold, ward, twins, dash] of frame.allies) {
    const w = id === me.id ? hero : actors.get(id);
    if (!w) continue;
    arc.barrier(w.root, !!ward);
    w.dash = dash;
    if (w === hero || w.root.visible) friends.sync(w, sp, a, card, hold, twins);
    if ((w.root.visible || !card) && w.card !== card) {
      w.pet?.dispose();
      w.card = card;
      w.pet = card ? cardView(card, scene, glowTex) : null;
    }
  }
  if (frame.down) {
    p.x = 0;
    p.z = 6;
    held = false;
    keys.clear();
  }
  hud.frame(frame, me);
}
// Shared textures for persistent ground loot. Movement and collection are separate.
const coinMats = new Map();
function coinMaterial(value) {
  if (coinMats.has(value)) return coinMats.get(value);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 128;
  const c = canvas.getContext('2d');
  const fill = c.createLinearGradient(0, 0, 44, 128);
  fill.addColorStop(0, '#fffbd4');
  fill.addColorStop(0.45, '#ffdb48');
  fill.addColorStop(1, '#df7712');
  function circle(radius, color, line) {
    c.beginPath();
    c.arc(64, 64, radius, 0, pi * 2);
    c.fillStyle = c.strokeStyle = color;
    c.lineWidth = line || 1;
    if (line) c.stroke();
    else c.fill();
  }
  circle(62, '#9d5112');
  circle(58, fill);
  circle(49, '#ffe98e', 4);
  circle(45, '#ad6715', 2);
  c.textAlign = 'center';
  c.font = '900 44px sans-serif';
  c.fillStyle = '#633605';
  c.fillText(value, 64, 80, 82);
  const map = new T.CanvasTexture(canvas);
  map.colorSpace = T.SRGBColorSpace;
  const mat = new T.SpriteMaterial({ map, depthWrite: false });
  coinMats.set(value, mat);
  return mat;
}
const potionTexture = (() => {
  const cv = document.createElement('canvas');
  cv.width = cv.height = 96;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#d79e54';
  ctx.fillRect(35, 5, 26, 21);
  ctx.fillStyle = '#ff4c7b';
  ctx.strokeStyle = '#ffe9e5';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.arc(48, 54, 32, 0, 2 * pi);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = '#fff';
  ctx.fillRect(43, 35, 10, 38);
  ctx.fillRect(29, 49, 38, 10);
  const map = new T.CanvasTexture(cv);
  map.colorSpace = T.SRGBColorSpace;
  return map;
})();
const groundArt = new Map();
const lootBeam = new T.CylinderGeometry(0.025, 0.105, 3, 7);
function groundObject(g) {
  if (g.wild === 'gear') {
    const key = g.slot + g.q;
    if (!groundArt.has(key)) {
      const map = new T.CanvasTexture(itemArt(g.slot, g.q).canvas);
      map.colorSpace = T.SRGBColorSpace;
      groundArt.set(key, map);
    }
    const n = new T.Sprite(new T.SpriteMaterial({ map: groundArt.get(key), depthWrite: false }));
    n.scale.setScalar(1.35);
    const name = label(g.label, itemArt(g.slot, g.q).color, 0.65);
    name.position.y = 0.74;
    name.material.depthTest = false;
    name.renderOrder = 3;
    n.add(name);
    if (g.q >= 2) {
      const beam = new T.Mesh(
        lootBeam,
        new T.MeshBasicMaterial({
          color: itemArt(g.slot, g.q).color,
          transparent: true,
          opacity: 0.68,
          depthWrite: false,
          blending: T.AdditiveBlending,
        })
      );
      beam.position.y = 1.1;
      beam.scale.y = 0.55 + g.q * 0.16;
      n.add(beam);
      if (!g.locked && g.q >= 4) MagicSounds.play('critical', 0.54, g.q === 5 ? 0.8 : 1);
      if (g.q === 5) arc.flash({ tag: '谢幕', x: g.x, z: g.z });
    }
    return n;
  }
  if (!g.wild) return new T.Mesh(unit, new T.MeshBasicMaterial({ color: 0xffdc65 }));
  const n = new T.Sprite(
    g.wild === 'coin'
      ? coinMaterial(Math.min(100, g.value)).clone()
      : new T.SpriteMaterial({ map: potionTexture, depthWrite: false })
  );
  n.scale.setScalar(!g.value ? 0.91 : g.value >= 100 ? 1.19 : g.value >= 50 ? 0.94 : 0.72);
  return n;
}
const recentLoot = { until: 0, xp: 0 };
function experience(m) {
  if (m.levelUp)
    notice('升到 ' + me.level + ' 级 · 生命已回满' + (me.level === R.MAX_LEVEL ? ' · 已满级' : ''));
  if (!m.xp) return;
  if (clock.elapsedTime >= recentLoot.until) recentLoot.xp = 0;
  recentLoot.xp += m.xp;
  recentLoot.until = clock.elapsedTime + 2.2;
}
function fx(m) {
  const w = m.from === me.id ? hero : actors.get(m.from);
  const self = m.from === me.id,
    basic = m.tag === 'basic',
    spirit = ['火灵', '水灵', '灵体'].includes(m.tag);
  const key = basic ? m.fx || R.effectFor(w?.target.classId, w?.target.wandId) : '';
  const audio = self ? 1 : w ? Math.max(0, 1 - D(p, w.root.position) / 17) * 0.28 : 0;
  if (w && m.tag === '牌灵') w.pet?.launch({ ...m, targetId: m.id, ms: 270 });
  if (w && (basic || (!m.n && R.skills[w.target.classId]?.some((s) => s.id === m.tag)))) {
    w.anim = clock.elapsedTime + 0.3;
    (w.fashion || w.bunny)?.cue('Attack');
    if (basic) MagicSounds.cast(key, audio);
    else MagicSounds.skill(m.tag, audio);
  }
  if (m.tag === '治疗') {
    arc.flash(m);
    MagicSounds.play('heal', 0.4);
    return;
  }
  if (m.tag === 'fan' && !m.n) arc.flash({ ...m, tag: '开扇' });
  if (m.tag === 'dove') {
    if (m.path < 0 && !m.n)
      arc.flash({
        ...m,
        tag: '出鸽',
        big: true,
        x: m.x + 20 * Math.sin(m.angle),
        z: m.z + 20 * Math.cos(m.angle),
      });
    if (m.path >= 0 && m.n) arc.flash({ ...m, tag: '出鸽', delay: (m.hop || 0) * 165 });
  }
  if (['谢幕', '复生', '破盾'].includes(m.tag) && !m.n) arc.flash(m);
  if (self && m.n) MagicSounds.play('hit', basic ? 0.83 : 0.42, 0.96 + Math.random() * 0.08);
  if (m.id === me.id && m.n) MagicSounds.play('hurt', 1, 0.94 + Math.random() * 0.12);
  if (m.id === me.id && m.tag === '闪避') MagicSounds.play('dodge');
  if (effects.length >= 18) return;
  const col =
    m.tag === '治疗' || m.tag === '水灵'
      ? '#65ffe4'
      : m.tag === '受击'
        ? '#ff8275'
        : m.tag === '火灵'
          ? '#ff9734'
          : '#ffe790';
  const l = label(
    m.n
      ? '−' + m.n
      : {
          basic: '',
          dove: '出鸽',
          ribbon: '彩带',
          bonfire: '吞火',
          suggestion: '暗示',
          snowfall: '雪花纸',
          summon: '通灵',
          fan: '开扇',
          pull: '拉牌',
          forced: '强选',
          doubleFlip: '双翻',
          hypnosis: '催眠',
          foretell: '预言',
        }[m.tag] || m.tag,
    col,
    1.35
  );
  const at = new T.Vector3(m.x, ground(m.x, m.z) + 1.4, m.z);
  const mote = basic ? boltShape(key).clone() : new T.Mesh(unit, new T.MeshBasicMaterial({ color: col }));
  const ring =
    m.size > 1
      ? new T.Mesh(
          new T.RingGeometry(0.85, 1, 24),
          new T.MeshBasicMaterial({ transparent: true, color: col, side: T.DoubleSide })
        )
      : null;
  if (ring) {
    ring.rotation.x = -pi / 2;
    ring.position.copy(at);
    ring.position.y -= 1.23;
    scene.add(ring);
  }
  const origin = spirit ? w?.sp : basic ? w?.aura : null;
  const start = origin ? origin.getWorldPosition(new T.Vector3()) : (w?.root.position || at).clone();
  if (!origin) start.y += 1.5;
  const flight = Math.min(0.5, Math.max(0.22, start.distanceTo(at) / R.basic.speed));
  scene.add(l, mote);
  effects.push({ star: m.star, l, mote, at, start, ring, key, flight, t: clock.elapsedTime, size: m.size });
}
function rings() {
  let count = 0;
  function circle(x, z, s, c) {
    if (!ranges[count]) {
      const a = new T.Mesh(
        new T.RingGeometry(0.79, 1, 32),
        new T.MeshBasicMaterial({ transparent: true, opacity: 0.86, depthTest: false, depthWrite: false })
      );
      a.rotation.x = -pi / 2;
      scene.add(a);
      ranges.push(a);
    }
    const a = ranges[count++];
    a.visible = true;
    a.position.set(x, ground(x, z) + 0.15, z);
    a.scale.setScalar(s);
    a.material.color.setHex(c);
  }
  for (const m of mobs.values()) if (m.cast) circle(...m.cast, 0xff283a);
  for (const [x, z, s, red] of frame.fields || []) circle(x, z, s, red ? 0xff2742 : 0xffa433);
  if (aim)
    circle(
      aim.node.position.x,
      aim.node.position.z,
      aim.node.scale.x,
      D(p, aim) <= R.basicRange(me.classId) ? 0xffbf58 : 0xa7defe
    );
  for (let i = count; i < ranges.length; i++) ranges[i].visible = false;
}
const radar = { team: [], hunt: [] };
window.addEventListener('trackMate', (e) => {
  follow = { ...e.detail };
});
function route() {
  const places = [...C.zones, ...C.frontiers].sort((a, b) => D(p, a) - D(p, b)),
    z = C.safe(p) ? C.zones[0] : places[0];
  const place =
    (z.id === undefined && D(z, p) < 65
      ? z.name
      : Math.hypot(p.x, p.z) >= 250
        ? '边境荒野'
        : z.id || C.safe(p)
          ? z.name
          : '旷野') +
    '  ·  ' +
    Math.round(p.x) +
    ', ' +
    Math.round(p.z);
  const b = C.houses.filter((b) => b.role && Math.hypot(b.nx - p.x, b.nz - p.z) < 4.7)[0];
  let msg = '';
  if (b) {
    msg = 'E · ' + b.name + (b.role === 'exit' ? ' · 返回魔术岛' : b.role === 'heal' ? ' · 治疗' : '');
    interact = () =>
      ['exit', 'heal'].includes(b.role) ? ui.issue(b.role === 'exit' ? 'travel' : 'heal') : ui.open(b.role);
  }
  const dist = (g) => Math.hypot(g.x - p.x, g.z - p.z);
  const nearby = ui.drops.filter((g) => !g.wild && dist(g) <= 3).sort((a, b) => dist(a) - dist(b));
  const g = nearby.find((a) => !a.locked);
  if (g) {
    msg = '拾取 ' + g.label;
    interact = () => ui.issue('take', { id: g.id });
  }
  if (!msg) interact = null;
  const seen = new Set(ui.drops.map((g) => g.id));
  for (const [id, n] of loot)
    if (!seen.has(id)) {
      if (n.children.length) freeLabel(n.children[0]);
      for (const a of n.children) if (a.geometry === lootBeam) a.material.dispose();
      n.removeFromParent();
      n.material.dispose();
      loot.delete(id);
    }
  for (const entry of ui.drops) {
    let n = loot.get(entry.id);
    if (!n) {
      n = groundObject(entry);
      loot.set(entry.id, n);
      scene.add(n);
      n.position.set(entry.x, ground(entry.x, entry.z) + 0.65, entry.z);
    }
    n.material.color.setHex(entry.locked ? 0x817884 : entry.wild ? 0xffffff : 0xffdc65);
    if (n.children.length) {
      n.children[0].visible = dist(entry) < 12;
      n.children[0].material.opacity = entry.locked ? 0.48 : 1;
    }
  }
  let tip = frame.boss
    ? '世界首领 · 精灵遗迹'
    : C.safe(p)
      ? '地图追踪 · 悬赏自动接取 · 到公会领奖'
      : '小镇 ' + Math.ceil(Math.hypot(p.x, p.z)) + ' 米 · ' + (pack?.b.scroll || 0) + ' 张卷轴';
  if (follow?.id) {
    const q = radar.team.find((q) => q[0] === follow.id);
    if (q) Object.assign(follow, { x: q[2], z: q[3] });
    else follow = null;
  }
  if (follow) {
    const a = Math.atan2(follow.x - p.x, p.z - follow.z) + angle;
    tip =
      '↑↗→↘↓↙←↖'[(Math.round((a * 4) / pi) + 16) % 8] +
      ' ' +
      follow.name +
      ' · ' +
      Math.round(D(p, follow)) +
      ' 米';
    if (!follow.id && D(p, follow) < 4) follow = null;
  }
  if (nearby.length && !g) tip = '他人掉落 · 保护中';
  if (clock.elapsedTime < recentLoot.until) tip = '+' + recentLoot.xp + ' 经验 · ' + tip;
  hud.route({ aim, me, place, tip, msg, p, mobs, actors, angle, radar, follow });
}
function touchLoot() {
  if (!ui.drops.length || frame.down || blocked()) return;
  for (const g of ui.drops) {
    if (!g.wild || g.locked || D(p, g) > 1.25) continue;
    const n = loot.get(g.id);
    if (!n || n.userData.request > clock.elapsedTime) continue;
    if (g.wild === 'gear' && pack?.b.gear.length >= 48) {
      if (!n.userData.full) notice('装备格已满，装备仍在地上');
      n.userData.full = true;
      continue;
    }
    n.userData.request = clock.elapsedTime + 1;
    ui.issue('take', { id: g.id });
  }
}
const orders = $('spiritOrders');
orders.querySelector('header button').onclick = () => orders.close();
for (const b of orders.querySelectorAll('[data-order]'))
  b.onclick = () => {
    ui.issue('skill', { id: 'summon', mode: b.dataset.order, target: aim?.id });
    orders.close();
  };
function blocked() {
  return !!document.querySelector('dialog[open]');
}
function attack(id) {
  if (id === 'doubleFlip') return ui.open('skill');
  if (!me || blocked() || frame.down || frame.disabled) return;
  if (id === 'summon') {
    const [, mode, path] = frame.allies?.find((row) => row[0] === me.id) || [];
    if (!mode) return ui.issue('skill', { id, mode: 'attack', target: aim?.id });
    interrupt();
    orders.querySelector('b').textContent = (path > 0 ? '火灵' : path < 0 ? '水灵' : '灵体') + ' · 指令';
    for (const b of orders.querySelectorAll('[data-order]'))
      b.setAttribute('aria-pressed', String(b.dataset.order === ['', 'attack', 'follow', 'stop'][mode]));
    return orders.showModal();
  }
  if (!id && (!aim || D(p, aim) > R.basicRange(me.classId))) return;
  ui.issue(id ? 'skill' : 'hit', { id, target: aim?.id ?? null, angle: angle + pi });
}
function leap() {
  if (jump === 0 && !frame.disabled && !frame.rooted && !frame.down) {
    vy = 7;
    MagicSounds.play('jump', 0.96, 0.98 + Math.random() * 0.05);
  }
}
let stickId, turn, dx, dy;
const stick = $('joy');
stick.onpointerdown = (e) => {
  stick.setPointerCapture(e.pointerId);
  stickId = e.pointerId;
  stick.onpointermove(e);
};
stick.onpointermove = (e) => {
  if (stickId !== e.pointerId) return;
  const r = stick.getBoundingClientRect(),
    x = e.clientX - r.x - r.width / 2,
    z = e.clientY - r.y - r.height / 2,
    f = Math.max(r.width * 0.33, Math.hypot(x, z));
  joystick = [x / f, z / f];
  stick.firstElementChild.style.transform =
    'translate(-50%,-50%) translate(' + (x / f) * 30 + 'px,' + (z / f) * 30 + 'px)';
};
stick.onlostpointercapture = () => {
  stickId = null;
  joystick = [0, 0];
  stick.firstElementChild.style.transform = '';
};
$('land').onpointerdown = (e) => {
  turn = e.pointerId;
  dx = e.clientX;
  dy = e.clientY;
  tapped = [dx, dy];
  $('land').setPointerCapture(turn);
};
$('land').onpointermove = (e) => {
  if (turn !== e.pointerId) return;
  if (tapped && Math.hypot(tapped[0] - e.clientX, tapped[1] - e.clientY) > 8) {
    lockedTarget = null;
    tapped = null;
  }
  angle -= (e.clientX - dx) * 0.008;
  pitch = Math.max(0.14, Math.min(1.22, pitch + (e.clientY - dy) * 0.007));
  dx = e.clientX;
  dy = e.clientY;
};
$('land').onpointerup = (e) => {
  if (
    turn !== e.pointerId ||
    e.button === 2 ||
    !tapped ||
    Math.hypot(tapped[0] - e.clientX, tapped[1] - e.clientY) > 8
  )
    return;
  let nearest = 48;
  for (const w of actors.values()) {
    if (!w.root.visible || D(p, w.target) > 5 || canTargetPlayer(w.opponent)) continue;
    const v = w.root.position.clone();
    v.y += 1.5;
    v.project(cam);
    if (Math.abs(v.z) > 1) continue;
    if (
      Math.hypot(((v.x + 1) * innerWidth) / 2 - e.clientX, ((1 - v.y) * innerHeight) / 2 - e.clientY) < 55
    ) {
      ui.open('trade');
      return;
    }
  }
  lockedTarget = null;
  for (const m of candidates()) {
    if (!projectMob(m)) continue;
    const d = Math.hypot(
      ((screenPoint.x + 1) * innerWidth) / 2 - e.clientX,
      ((1 - screenPoint.y) * innerHeight) / 2 - e.clientY
    );
    if (d < nearest) {
      lockedTarget = m.id;
      nearest = d;
    }
  }
  updateAim();
};
const reticle = $('aim'),
  screenPoint = new T.Vector3();
function canTargetPlayer(m) {
  return m?.hp > 0 && !m.shielded && !C.safe(p) && !C.safe(m) && hud.canAttack(m.id);
}
function* candidates() {
  yield* mobs.values();
  for (const w of actors.values()) if (canTargetPlayer(w.opponent)) yield w.opponent;
}
function projectMob(m) {
  if (!m?.node.visible || !m.hp || D(p, m) > 30) return false;
  screenPoint.copy(m.node.position);
  screenPoint.y += m.player ? 1.5 : m.node.scale.x * 1.05;
  screenPoint.project(cam);
  return Math.abs(screenPoint.z) <= 1 && Math.abs(screenPoint.x) <= 1 && Math.abs(screenPoint.y) <= 1;
}
function updateAim() {
  const prev = aim;
  aim = null;
  const hidden = !!frame.down || C.safe(p);
  reticle.toggleAttribute('hidden', hidden);
  const other = actors.get(lockedTarget)?.opponent;
  const pinned = mobs.get(lockedTarget) || (canTargetPlayer(other) ? other : null);
  if (!hidden && projectMob(pinned)) {
    aim = pinned;
    reticle.style.left = (screenPoint.x + 1) * 50 + '%';
    reticle.style.top = (1 - screenPoint.y) * 50 + '%';
  } else {
    lockedTarget = null;
    reticle.style.left = reticle.style.top = '';
    let best = Infinity;
    if (!hidden)
      for (const m of candidates()) {
        if (!projectMob(m)) continue;
        const dx = m.x - p.x,
          dz = m.z - p.z,
          forward = -dx * Math.sin(angle) - dz * Math.cos(angle);
        if (forward < 0) continue;
        const x = screenPoint.x * cam.aspect,
          y = screenPoint.y;
        if (Math.abs(x) > 0.22 || Math.abs(y) > 0.52) continue;
        // Favor the center line, allowing close melee targets below the reticle.
        const score =
          x * x + 0.35 * y * y + forward * 0.00022 + (m.player ? 0.002 : 0) - (prev === m ? 0.001 : 0);
        if (score < best) {
          aim = m;
          best = score;
        }
      }
  }
  const ready = !!aim && D(p, aim) <= R.basicRange(me.classId);
  reticle.classList.toggle('lock', ready);
  reticle.classList.toggle('far', !!aim && !ready);
  if (prev !== aim) {
    if (prev?.lab) prev.lab.material.depthTest = true;
    lastRoute = -Infinity;
  }
  if (aim?.lab) aim.lab.material.depthTest = false;
}
$('land').onlostpointercapture = () => {
  turn = null;
};
let distance = mobile ? 13.2 : 14.4;
function zoomBy(d) {
  distance = Math.min(22, Math.max(6, distance + d));
  $('zoom').value = distance;
}
zoomBy(0);
$('zoom').oninput = (e) => zoomBy(Number(e.target.value) - distance);
function interrupt() {
  held = false;
  keys.clear();
  joystick = [0, 0];
  stickId = null;
  stick.firstElementChild.style.transform = '';
}
const hud = createHUD({
  ui,
  send,
  notice,
  interrupt,
  attack,
  leap,
  hold: (v) => (held = v),
  run: () => (running = !running),
  zoom: zoomBy,
});
$('interactPrompt').onclick = () => interact?.();
$('land').oncontextmenu = (e) => e.preventDefault();
$('land').addEventListener('pointerdown', (e) => {
  if (e.button === 2) {
    held = true;
    attack();
  }
});
$('land').addEventListener('lostpointercapture', () => (held = false));
$('land').addEventListener('wheel', (e) => zoomBy(Math.sign(e.deltaY) * 1.8));
addEventListener('keydown', (e) => {
  if (blocked() || e.repeat) return;
  const k = e.code;
  keys.add(k);
  if (k === 'Enter') {
    e.preventDefault();
    chat.openChat();
    return;
  }
  // A short tap can start and end between animation frames.
  if (k === 'KeyF') {
    lastHit = performance.now();
    attack();
  }
  if (k === 'KeyQ' && me) attack(R.skills[me.classId][0].id);
  if (k === 'KeyE') interact?.();
  if (k === 'Space') leap();
  if (k === 'KeyR' && !e.repeat && !$('btnPotion').disabled) ui.issue('potion');
  if (k === 'KeyM') ui.open('map');
  if (k === 'KeyB') ui.open();
  if (/^Digit[1-4]$/.test(k) && me) attack(R.skills[me.classId][Number(k.at(-1)) - 1].id);
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('blur', () => {
  held = false;
  keys.clear();
  joystick = [0, 0];
});
let lastHit = 0,
  lastRoute = 0;
function animate(ms) {
  arc.step();
  requestAnimationFrame(animate);
  if (!hero) return;
  const dt = Math.min(0.06, clock.getDelta()),
    t = clock.elapsedTime;
  if (blocked() && (keys.size || held || stickId != null)) interrupt();
  let xx = joystick[0] + keys.has('KeyD') - keys.has('KeyA'),
    zz = joystick[1] + keys.has('KeyS') - keys.has('KeyW');
  const len = Math.hypot(xx, zz);
  moving = len > 0.1 && !frame.down && !frame.disabled && !frame.rooted && !blocked();
  const c = Math.cos(angle),
    s = Math.sin(angle);
  const prevX = p.x,
    prevZ = p.z;
  if (moving) {
    const step =
      (dt *
        (running || keys.has('ShiftLeft') || keys.has('ShiftRight') ? 10 : 5) *
        R.classes[me.classId].speedMul *
        (1 + (pack?.stats.speed || 0) / 100) *
        (frame.slow ? 0.55 : 1)) /
      Math.max(len, 1);
    const x = step * (xx * c + zz * s),
      z = step * (zz * c - xx * s);
    if (C.free(p.x + x, p.z)) p.x += x;
    if (C.free(p.x, p.z + z)) p.z += z;
    p.rot = Math.atan2(x, z);
  }
  MagicSounds.walk(
    jump || vy ? 0 : Math.hypot(p.x - prevX, p.z - prevZ),
    running || keys.has('ShiftLeft') || keys.has('ShiftRight')
  );
  if (ms - sent > 90) {
    sent = ms;
    ui.issue('move', { ...p, moving });
  }
  const airborne = jump > 0;
  vy -= dt * 19;
  jump = Math.max(0, jump + dt * vy);
  if (!jump) vy = 0;
  if (airborne && !jump) MagicSounds.play('land', 0.72, 0.96 + Math.random() * 0.07);
  const y = ground(p.x, p.z);
  hero.root.position.set(p.x, y + jump, p.z);
  hero.root.rotation.y = p.rot;
  pose(hero, t, dt, p, moving);
  let dist = distance;
  for (let r = 1; r < dist; r += 0.45)
    if (
      !C.free(p.x + r * s * Math.cos(pitch), p.z + r * c * Math.cos(pitch)) &&
      Math.max(Math.abs(p.x), Math.abs(p.z)) > 32 &&
      r * Math.sin(pitch) < 3
    ) {
      dist = Math.max(8, r - 0.5);
      break;
    }
  // Keep the player below the sight line, including at the nearest zoom.
  const focusY = y + 1.55 + Math.min(2.85, Math.max(1.75, dist * 0.19));
  cam.position.set(
    p.x + s * dist * Math.cos(pitch),
    Math.max(focusY + dist * 0.06, y + 1.8 + dist * Math.sin(pitch)),
    p.z + c * dist * Math.cos(pitch)
  );
  cam.lookAt(p.x, focusY, p.z);
  cam.updateMatrixWorld();
  frustum.setFromProjectionMatrix(vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
  const visible = (o) => {
    sphere.center.copy(o.position);
    sphere.center.y += 1.2;
    return frustum.intersectsSphere(sphere);
  };
  cull(p, cam);
  for (const w of merchants) w.root.visible = D(w.target, p) < 33 && visible(w.root);
  for (const w of actors.values()) {
    const a = w.target;
    w.root.position.lerp(sphere.center.set(a.x, ground(a.x, a.z), a.z), dt * 11);
    w.root.rotation.y = a.rot;
    w.root.visible = D(a, p) < 42 && visible(w.root);
    if (w.root.visible) pose(w, t, dt, a, a.moving);
    else {
      if (w.sp || w.helper) friends.remove(w);
      if (w.regalia) dropStyle(w);
      if (w.pet) {
        w.pet.dispose();
        w.pet = null;
        w.card = '';
      }
    }
  }
  for (const m of mobs.values()) {
    const d = D(m, p),
      o = m.node;
    o.position.lerp(sphere.center.set(m.x, ground(m.x, m.z), m.z), dt * 10);
    o.visible = d < 50 && visible(o) && (!C.safe(p) || d < 28);
    if (!o.visible) continue;
    o.rotation.y = Math.atan2(p.x - m.x, p.z - m.z);
    if (d < 24 || (m.rank >= 2 && d < 32)) detail(m);
    m.small.visible = d < 31 && (!m.model || d > 18);
    if (m.model) {
      m.model.visible = d <= 18;
      if (m.model.visible && m.mixer) m.mixer.update(dt);
    }
  }
  updateAim();
  if ((keys.has('KeyF') || held) && ms - lastHit > 150) {
    lastHit = ms;
    attack();
  }
  if (ms - lastRoute > 200) {
    lastRoute = ms;
    route();
  }
  touchLoot();
  rings();
  for (let i = effects.length - 1; i >= 0; i--) {
    const f = effects[i],
      a = (t - f.t) / 0.77;
    if (a >= 1) {
      freeLabel(f.l);
      if (f.ring) {
        f.ring.removeFromParent();
        f.ring.geometry.dispose();
        f.ring.material.dispose();
      }
      if (f.key) f.mote.removeFromParent();
      else {
        f.mote.removeFromParent();
        f.mote.material.dispose();
      }
      effects.splice(i, 1);
      continue;
    }
    f.l.position.copy(f.at);
    f.l.position.y += 0.8 + a * 1.6;
    f.l.material.opacity = 1 - a * a;
    if (f.key) {
      const k = Math.min(1, (t - f.t) / f.flight);
      f.mote.position.lerpVectors(f.start, f.at, k);
      f.mote.position.y += 0.42 * Math.sin(pi * k);
      f.mote.quaternion.copy(cam.quaternion);
      if (f.key === 'card') f.mote.rotateZ(k * 10);
      f.mote.scale.setScalar((f.star ? 1.54 : 1.18) * (1 - Math.max(0, (k - 0.9) * 10)));
      f.mote.visible = k < 1;
    } else {
      f.mote.position.lerpVectors(f.start, f.at, Math.min(1, a * 3));
      f.mote.scale.setScalar(f.size * (1 - a) * 0.84);
    }
    if (f.ring) {
      f.ring.material.opacity = 1 - a;
      f.ring.scale.setScalar(0.4 + 3.6 * a);
    }
  }

  chat.updateBubbles();
  render.render(scene, cam);
}
function connect() {
  sock = new WebSocket((location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws');
  sock.onopen = () =>
    send({
      type: 'hello',
      quizProtocol: 1,
      token: localStorage.getItem('mw_device_token_v1'),
      accountToken: localStorage.getItem('mw_account_token') || '',
    });
  sock.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.type === 'sessionReplaced') {
      ending = true;
      hud.reset();
      ui.reset();
      notice('当前角色已在其他窗口登录');
      return;
    }
    if (m.type === 'session') {
      if (m.character?.room !== 'veil') {
        ending = true;
        localStorage.removeItem('mw_veil');
        location.replace('/');
        return;
      }
      me = m.character;
      localStorage.setItem('mw_veil', '1');
      p.x = me.x;
      p.z = me.z;
      if (!hero) hero = actor(me);
      ui.issue('get');
      hud.setup(me);
      notice('幻术大陆 · 打开地图可追踪店铺与区域');
      return;
    }
    if (m.type === 'veilTravel') {
      ending = true;
      localStorage.removeItem('mw_veil');
      location.replace('/');
      return;
    }
    social.receive(m);
    if (m.type === 'chat') return chat.receiveChat(m);
    if (m.type === 'notice') return notice(m.text);
    if (m.type === 'error' && m.code === 'chat') return chat.error(m.message);
    if (hud.receive(m) || ui.receive(m)) return;
    if (m.type === 'error') {
      notice(m.message);
      if (m.code === 'auth') {
        localStorage.removeItem('mw_veil');
        ending = true;
        location.replace('/');
      }
    }
    if (!hero) return;
    if (m.type === 'squadState' && !m.leader && (follow?.id || follow?.pin)) follow = null;
    if (m.type === 'squadPin') {
      follow = { pin: true, name: '队长集合点', x: m.x, z: m.z };
      notice('队长标记了集合点 · 跟随箭头前往');
    }
    if (m.type === 'snapshot') crowd(m.players.filter((q) => D(q, p) < 50));
    if (m.type === 'veilFrame') {
      frame = m;
      radar.t = m.t;
      if (m.hunt) Object.assign(radar, { hunt: m.hunt, team: m.team });
      sync(m);
    }
    if (m.type === 'veilPos') {
      p.x = m.x;
      p.z = m.z;
    }
    if (m.type === 'veilExperience') experience(m);
    if (m.type === 'veilFx') fx(m);
    if (m.type === 'veilFetch') {
      const w = m.from === me.id ? hero : actors.get(m.from);
      if (w?.helper) w.fetch = { ...m, origin: w.helper.position.clone(), start: performance.now() };
    }
    if (m.type === 'veilPicked') {
      MagicSounds.play('coin', 0.55);
      loot.get(m.id)?.removeFromParent();
      if (m.kind === 'gear') notice('拾取 ' + m.label);
    }
  };
  sock.onclose = () => {
    resetSocial();
    if (!ending) {
      hud.reset();
      ui.reset();
      notice('连接断开，正在重连…');
      setTimeout(connect, 1800);
    }
  };
}
connect();
requestAnimationFrame(animate);
