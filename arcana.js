import * as T from 'three';
// Geometry/materials are shared by both worlds and by all casts.
export function arcana(scene, ground = () => 0) {
  const colors = new Map(),
    jobs = new Set(),
    shields = new Map();
  const ball = new T.SphereGeometry(1, 12, 9),
    cube = new T.BoxGeometry(1, 1, 1),
    ring = new T.TorusGeometry(1, 0.034, 4, 30);
  const mat = (color, opacity = 1) => {
    const id = color + '-' + opacity;
    if (!colors.has(id))
      colors.set(
        id,
        new T.MeshBasicMaterial({ color, opacity, transparent: opacity < 1, depthWrite: opacity === 1 })
      );
    return colors.get(id);
  };
  const v = (x, z, y = 1.3) => new T.Vector3(x, ground(x, z) + y, z);
  function mesh(parent, geom, color, x, y, z, opacity = 1) {
    const o = new T.Mesh(geom, mat(color, opacity));
    o.scale.set(x, y, z);
    parent.add(o);
    return o;
  }
  function add(node, duration, pose, delay = 0, cleanup) {
    if (jobs.size >= 48) {
      cleanup?.();
      return;
    }
    node.visible = false;
    scene.add(node);
    jobs.add({ node, start: performance.now() + delay, duration, pose, cleanup });
  }
  function guard(root, on) {
    if (!root) return;
    if (!on) {
      shields.get(root)?.removeFromParent();
      shields.delete(root);
      return;
    }
    if (shields.has(root)) return;
    const g = new T.Group();
    g.position.y = 1.25;
    root.add(g);
    shields.set(root, g);
    mesh(g, ball, 0x68cbff, 1.25, 1.48, 1.25, 0.22);
    for (let i = 0; i < 3; i++) {
      const stripe = mesh(g, ring, [0xff92df, 0x78edff, 0xffdc7f][i], 1.3, 1.43, 1.15, 0.89);
      stripe.rotation.set(0.5 + i * 0.93, i * 1.4, 0.24);
    }
  }
  function flash(m) {
    const { tag, x, z } = m;
    if (!Number.isFinite(x + z)) return;
    const src = v(m.sx ?? x, m.sz ?? z),
      end = v(x, z);
    if (tag === '治疗') {
      const group = new T.Group();
      group.position.copy(end);
      const column = mesh(group, ball, 0x55ff9b, 0.49, 2.22, 0.49, 0.32);
      const halo = mesh(group, ring, 0x77ffb3, 1, 1, 1);
      halo.rotation.x = Math.PI / 2;
      const beam = mesh(group, cube, 0x7bffb6, 0.085, 0.085, src.distanceTo(end));
      beam.position.copy(src).sub(end).multiplyScalar(0.5);
      beam.quaternion.setFromUnitVectors(new T.Vector3(0, 0, 1), src.clone().sub(end).normalize());
      const c = document.createElement('canvas');
      c.width = 192;
      c.height = 64;
      const pen = c.getContext('2d');
      pen.font = 'bold 46px sans-serif';
      pen.textAlign = 'center';
      pen.lineWidth = 7;
      pen.strokeStyle = '#113a38';
      pen.fillStyle = '#93ffb0';
      const txt = '+' + Math.abs(m.n);
      pen.strokeText(txt, 96, 50);
      pen.fillText(txt, 96, 50);
      const map = new T.CanvasTexture(c);
      map.colorSpace = T.SRGBColorSpace;
      const label = new T.Sprite(new T.SpriteMaterial({ map, depthTest: false, depthWrite: false }));
      label.scale.set(2.65, 0.88, 1);
      label.renderOrder = 10;
      group.add(label);
      add(
        group,
        870,
        (t) => {
          label.position.y = 1.35 + t;
          beam.visible = t < 0.46;
          column.scale.x = column.scale.z = 0.45 * (1 - t);
          halo.position.y = 3 * t - 1;
          halo.scale.setScalar(1 - t * 0.8);
        },
        0,
        () => {
          map.dispose();
          label.material.dispose();
        }
      );
    } else if (tag === '出鸽') {
      const bird = new T.Group(),
        big = m.big;
      mesh(bird, ball, 0xfffafa, 0.24, 0.23, 0.47);
      mesh(bird, ball, 0xffffff, 0.16, 0.17, 0.16).position.set(0, 0.19, 0.39);
      mesh(bird, ball, 0xffae33, 0.07, 0.045, 0.12).position.set(0, 0.19, 0.56);
      const wings = [-1, 1].map((s) => mesh(bird, ball, 0xe7ebff, 0.5, 0.05, 0.23));
      bird.rotation.y = Math.atan2(end.x - src.x, end.z - src.z);
      bird.scale.setScalar(big ? 2.2 : 1.2);
      add(
        bird,
        big ? 595 : 270,
        (t) => {
          bird.position.lerpVectors(src, end, t);
          bird.position.y += 0.8 * Math.sin(t * Math.PI);
          wings.forEach((w, i) => {
            const s = i ? 1 : -1,
              a = Math.sin(18 * t) * 0.8;
            w.position.set(0.48 * s, 0.35 * Math.sin(a), 0);
            w.rotation.z = s * a;
          });
        },
        m.delay || 0
      );
    } else if (tag === '开扇') {
      const group = new T.Group(),
        count = m.path > 0 ? 20 : 11;
      group.position.copy(end);
      for (let i = 0; i < count; i++) {
        const a = m.angle + ((i - 5) * Math.PI) / 10;
        const card = mesh(group, cube, i % 2 ? 0xffe8bf : 0xff666a, 0.35, 0.48, 0.055);
        card.rotation.y = a;
        card.userData.az = a;
      }
      add(group, 510, (t) => {
        for (const c of group.children) {
          const a = c.userData.az;
          c.position.set(Math.sin(a) * 10 * t, Math.sin(t * 3) * 0.55, Math.cos(a) * 10 * t);
          c.rotateZ(0.18);
        }
      });
    } else if (tag === '谢幕' || tag === '破盾' || tag === '复生') {
      const group = new T.Group();
      group.position.copy(end);
      for (let i = 0; i < 14; i++) mesh(group, ball, [0xff8e55, 0xffea78, 0xeb8eff][i % 3], 0.1, 0.1, 0.1);
      add(group, 530, (t) =>
        group.children.forEach((c, i) => {
          c.position.set(
            3 * t * Math.sin(i * 2.4),
            Math.sin(t * Math.PI) * (i % 4) * 0.7,
            3 * t * Math.cos(i * 2.4)
          );
          c.scale.setScalar(0.17 * (1 - t));
        })
      );
    }
  }
  function trail(root) {
    const o = new T.Mesh(ball, mat(0xab9bff, 0.22));
    o.position.copy(root.position);
    o.position.y += 0.25;
    add(o, 360, (t) => o.scale.set(0.42 * (1 - t), 0.18, 0.42 * (1 - t)));
  }
  function step() {
    const now = performance.now();
    for (const j of jobs) {
      const t = (now - j.start) / j.duration;
      if (t < 0) continue;
      if (t >= 1) {
        j.node.removeFromParent();
        j.cleanup?.();
        jobs.delete(j);
        continue;
      }
      j.node.visible = true;
      j.pose(t);
    }
    for (const [root, g] of shields) {
      if (!root.parent || !g.parent || g.userData.until < now) {
        guard(root, false);
        continue;
      }
      g.rotation.y = now * 0.0024;
    }
  }
  function barrier(root, on) {
    guard(root, on);
    if (root && on) shields.get(root).userData.until = performance.now() + 8000;
  }
  return { step, flash, barrier, trail };
}
