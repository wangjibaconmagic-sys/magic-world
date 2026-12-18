// Local geometry audit. Ignore textures, but load the actual meshes, rig and animation clips.
import { clone } from 'three/examples/jsm/utils/SkeletonUtils.js';
import * as T from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import fs from 'node:fs';
import assert from 'node:assert/strict';
import C from '../veil-core.js';
globalThis.self = globalThis;
globalThis.Image = class {
  height = 1;
  set src(value) {
    queueMicrotask(() => this.onload());
  }
};
globalThis.createImageBitmap = async () => ({ width: 2, height: 2 });
for (const name of C.monsters) {
  const { scene: src, animations } = await new GLTFLoader().parseAsync(
    Uint8Array.from(fs.readFileSync('media/veil/' + name + '.glb')).buffer,
    ''
  );
  const a = clone(src);
  const old = new T.Box3().setFromObject(a).getSize(new T.Vector3());
  a.updateMatrixWorld(true);
  const raw = new T.Box3().setFromObject(a, true);
  const box = raw.getSize(new T.Vector3());
  const s = C.monsterScale(box, 0);
  assert.equal(C.monsterScale(old, 1), 1.75 / old.y);
  assert.equal(C.monsterScale(old, 2), 1.75 / old.y);
  const ani = C.monsterMotion(animations);
  assert(ani && !/death/i.test(ani.name));
  const feet = raw.min.y * (ani.name === 'Flying_Idle' ? 0.4 : 1);
  const mx = new T.AnimationMixer(a);
  if (ani) mx.clipAction(ani).play();
  const max = new T.Vector3();
  for (let j = 0; j < 12; j++) {
    if (ani) mx.update(ani.duration / 12);
    a.updateMatrixWorld(true);
    const frame = new T.Box3().setFromObject(a, true);
    assert((frame.min.y - feet) * s > -0.2, name + ' below ground');
    assert((frame.min.y - feet) * s < 1, name + ' floating too high');
    max.max(frame.getSize(new T.Vector3()));
  }
  const dims = (v) =>
    v
      .toArray()
      .map((x) => x.toFixed(2))
      .join(',');
  console.log(
    name,
    'old',
    dims(max.clone().multiplyScalar(1.75 / old.y)),
    'new',
    dims(max.multiplyScalar(s))
  );
  assert(max.y >= 1.25 && max.y < 2.3 && max.x < 3.8 && max.z < 3.8);
}
