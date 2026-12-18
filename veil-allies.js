import * as T from 'three';
import { makeRabbitCreature, makeFoxCreature, makeCatCreature, makeDogCreature } from './art.js?v=5-daxing';
const { height } = globalThis.Veil;
const factories = { S: makeRabbitCreature, H: makeFoxCreature, C: makeCatCreature, D: makeDogCreature };
const pets = new Map(),
  elements = new Map();
function companion(suit) {
  if (!pets.has(suit)) {
    const root = factories[suit]().root;
    root.scale.setScalar(suit === 'S' ? 0.77 : 0.72);
    pets.set(suit, root);
  }
  return pets.get(suit).clone();
}
function elemental(path, glow) {
  // A flickering, swept flame or a water drop. Geometry and materials are shared.
  if (elements.has(path)) return elements.get(path).clone();
  const root = new T.Group();
  const colors =
    path > 0
      ? [0xff4821, 0xffbe30, 0xfff4aa]
      : path < 0
        ? [0x247bfd, 0x33eafd, 0xc8ffff]
        : [0x8051ea, 0xc797ff, 0xfbeaff];
  const mats = colors.map((color) => new T.MeshBasicMaterial({ color }));
  const eye = new T.MeshBasicMaterial({ color: 0x241636 });
  const ball = new T.SphereGeometry(1, 12, 9);
  function dot(x, y, z, r, h, mat) {
    const m = new T.Mesh(ball, mat);
    m.scale.set(r, h, r);
    m.position.set(x, y, z);
    root.add(m);
    return m;
  }
  dot(0, 0, 0, 0.44, 0.43, mats[0]);
  dot(0, -0.03, 0.11, 0.37, 0.36, mats[1]);
  dot(0, -0.12, 0.21, 0.26, 0.22, mats[2]);
  for (const side of [-1, 1]) {
    dot(0.14 * side, 0.02, 0.449, 0.047, 0.074, eye);
    dot(0.49 * side, 0.04, 0, 0.09, 0.15, mats[1]).rotation.z = side * 0.4;
  }
  const arc = new T.Mesh(new T.TorusGeometry(0.065, 0.016, 5, 10, Math.PI), eye);
  arc.position.set(0, -0.07, 0.46);
  arc.rotation.z = Math.PI;
  root.add(arc);
  for (const i of path > 0 ? [-1, 0, 1] : [0]) {
    const geo = new T.ConeGeometry(i ? 0.16 : 0.37, i ? 0.54 : 0.78, 12, 5);
    const p = geo.attributes.position;
    for (let j = 0; j < p.count; j++) {
      const y = p.getY(j) + 0.39;
      p.setX(j, p.getX(j) + (path > 0 ? 0.24 * Math.sin(y * 5) : 0) * y);
    }
    const tip = new T.Mesh(geo, mats[i ? 1 : 0]);
    tip.position.set(i * 0.29, i ? 0.32 : 0.54, 0);
    tip.rotation.z = -0.26 * i;
    root.add(tip);
  }
  const halo = new T.Sprite(
    new T.SpriteMaterial({
      map: glow,
      color: colors[0],
      opacity: 0.6,
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
    })
  );
  halo.scale.setScalar(2.8);
  root.add(halo);
  for (let i = 0; i < 3; i++) dot(0, 0, 0, 0.045, 0.07, mats[i]).name = 'spark' + i;
  elements.set(path, root);
  return root.clone();
}
export function allies(scene, glow) {
  function remove(w) {
    w.helper?.removeFromParent();
    w.twin?.removeFromParent();
    w.twin = null;
    w.sp?.removeFromParent();
    w.helper = w.sp = w.fetch = null;
  }
  function sync(w, mode, level, card, hold, twins) {
    const path = Math.sign(level) || (twins ? 1 : 0),
      suit = card?.[0];
    if (!mode || w.path !== path) {
      w.sp?.removeFromParent();
      w.sp = null;
    }
    if (!mode || !twins || w.path !== path) {
      w.twin?.removeFromParent();
      w.twin = null;
    }
    if (mode && twins && !w.twin) {
      w.twin = elemental(path > 0 ? -1 : 1, glow);
      scene.add(w.twin);
    }
    w.path = path;
    w.hold = hold;
    if (mode && !w.sp) {
      w.sp = elemental(path, glow);
      scene.add(w.sp);
      w.sp.position.copy(w.root.position);
      w.sp.position.y += 1.8;
      w.sp.position.x += 1.65;
    }
    if (w.suit !== suit) {
      w.helper?.removeFromParent();
      w.helper = w.fetch = null;
      w.suit = suit;
    }
    if (factories[suit] && !w.helper) {
      w.helper = companion(suit);
      w.helper.position.copy(w.root.position);
      w.helper.position.x -= 1.5;
      scene.add(w.helper);
    }
  }
  const v = new T.Vector3();
  function pose(w, t, dt, cam, move) {
    const p = w.root.position,
      a = w.root.rotation.y,
      c = Math.cos(a),
      s = Math.sin(a);
    if (w.sp) {
      const o = w.sp,
        hold = w.hold;
      const x = hold?.x ?? p.x - 1.91 * c - 0.6 * s,
        z = hold?.z ?? p.z + 1.91 * s - 0.6 * c;
      v.set(x, height(x, z) + 1.58 + 0.16 * Math.sin(4 * t), z);
      if (v.distanceToSquared(o.position) > 400) o.position.copy(v);
      else o.position.lerp(v, 1 - Math.exp(-9 * dt));
      o.quaternion.copy(cam.quaternion);
      o.rotation.z += 0.08 * Math.sin(4 * t);
      if (w.twin) {
        w.twin.position.copy(o.position);
        w.twin.position.x += hold ? 1.65 : 3.82 * c;
        w.twin.position.z -= hold ? 0 : 3.82 * s;
        w.twin.quaternion.copy(cam.quaternion);
      }
      o.scale.y = 1 + 0.065 * Math.sin(9 * t);
      for (let i = 0; i < 3; i++) {
        const k = (t * 1.18 + i / 3) % 1;
        o.children[o.children.length - 3 + i].position.set(
          0.5 * Math.sin(k * 4 + i * 2),
          0.35 + 0.98 * k,
          0.04
        );
      }
    }
    if (!w.helper) return;
    const o = w.helper,
      f = w.fetch;
    const x = p.x + 1.45 * c - 0.9 * s,
      z = p.z - 1.45 * s - 0.9 * c;
    v.set(x, 0, z);
    if (f) {
      const k = Math.min(1, (performance.now() - f.start) / f.ms);
      v.set(f.x, 0, f.z);
      o.position.lerpVectors(f.origin, v, k);
      if (k === 1) w.fetch = null;
    } else {
      if (Math.hypot(x - o.position.x, z - o.position.z) > 14) o.position.copy(v);
      o.position.lerp(v, 1 - Math.exp(-7 * dt));
    }
    const hopping = f || move || Math.hypot(o.position.x - x, o.position.z - z) > 0.4;
    o.position.y =
      height(o.position.x, o.position.z) +
      (hopping ? 0.31 * Math.abs(Math.sin(11 * t)) : 0.03 * Math.sin(3 * t));
    o.rotation.y = f
      ? Math.atan2(f.x - f.origin.x, f.z - f.origin.z)
      : hopping
        ? Math.atan2(x - o.position.x, z - o.position.z)
        : a + Math.sin(2 * t) * 0.27;
  }
  return { remove, sync, pose };
}
