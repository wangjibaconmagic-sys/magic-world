'use strict';
const assert = require('node:assert/strict'),
  C = require('../veil-core'),
  R = require('../combat'),
  create = require('../server/veil-battle');
const real = Date.now;
let t = 100000;
Date.now = () => t;
function test(job, path) {
  const log = [],
    b = { skills: {}, done: [0, 0, 0], gear: [], gem: 0, scroll: 0, tonic: 2 };
  for (const s of R.skills[job]) b.skills[s.id] = { lv: 3, path };
  const p = {
    identityId: 'A',
    hp: 240,
    maxHp: 263,
    vbag: b,
    vstats: { atk: 40, skill: 0, def: 66, crit: 0, cd: 0, speed: 0 },
    glory: { stamps: 0 },
    classId: job,
    room: 'veil',
    x: 50,
    z: 0,
    rot: 0,
    gold: 0,
  };
  const players = new Map([['A', p]]);
  const f = create({
    players,
    here: (q) => q.room === 'veil',
    store() {},
    scatter(m, p, loot) {
      log.push({ type: 'ground', gold: loot.gold });
    },
    pack: () => b,
    makeItem: () => ({}),
    slots: ['feet'],
    view() {},
    note() {},
    send: (_, m) => log.push(m),
  });
  const step = (n = 1) => {
    for (let i = 0; i < n; i++) {
      t += 100;
      f.tick(t);
    }
  };
  step(2);
  const frame = () => log.findLast((x) => x.type === 'veilFrame');
  const m = frame().list.find((m) => m[7] === 0);
  assert(m);
  p.x = m[3];
  p.z = m[4];
  const fire = (id) => {
    f.act(p, { op: 'skill', id, target: m[0] });
    if(id==='doubleFlip'){assert.equal(p.skillCdMs[id],undefined);return}
    assert(p.skillCdMs[id] > t, id);
    step(4);
  };
  for (const s of R.skills[job]) fire(s.id);
  if (job === 'mentalist') {
    assert(p.hp > 205);
    assert.equal(p.spirit, 1);
    step(6);
    assert(log.some((x) => x.tag === (path ? '水灵' : '火灵')));
  }
  for (let i = 0; i < 28 && !b.done[0]; i++) {
    f.act(p, { op: 'hit', target: m[0] });
    f.act(p, { op: 'potion' });
    step(6);
  }
  if (!b.done[0])
    console.log(
      job,
      path,
      p.x,
      p.z,
      p.hp,
      log
        .filter((x) => x.type === 'veilFx')
        .map((a) => [a.tag, a.id, a.n])
        .slice(0, 24)
    );
  assert(b.done[0] && !p.gold && log.some((e) => e.type === 'ground' && e.gold > 0), 'loot on ground');
  if (job === 'mentalist') {
    // Finish existing fire ticks before checking that follow and stop do not attack.
    step(18);
    for (const [mode, state] of [
      ['follow', 2],
      ['stop', 3],
      ['recall', 0],
    ]) {
      f.act(p, { op: 'skill', id: 'summon', mode });
      assert.equal(p.spirit, state);
      step(7);
      const row = frame().allies[0];
      assert.equal(row[1], state);
      if (mode === 'stop') assert.deepEqual(row[4], { x: p.x, z: p.z });
    }
  }
  const kills = b.done[0];
  p.x = 0;
  p.z = 1;
  step(10);
  assert(!frame().list.some((m) => Math.hypot(m[3], m[4] - 1) > 51));
  f.act(p, { op: 'hit' });
  assert.equal(b.done[0], kills);
  p.vrecall = t + 3000;
  step(31);
  assert.equal(p.z, 4);
  t = Math.ceil(t / 7200000) * 7200000 + 10;
  p.x = -240;
  p.z = -61;
  step(2);
  assert(frame().list.some((m) => m[7] === 3));
  assert(frame().boss);
  p.hp = 1;
  p.vbag.manual={foretell:true};p.fore=0; // isolate lethal strike from automatic dodge
  step(42);
  assert(p.vDown);
  step(55);
  assert(p.hp === p.maxHp && C.safe(p));
  f.detach(p);
  console.log('PASS', job, path, 'skills, drops, boss, respawn');
}
try {
  for (const job of Object.keys(R.classes)) for (const path of [0, 1]) test(job, path);
} finally {
  Date.now = real;
}
for (const h of C.houses.filter((x) => x.role)) assert(C.free(h.nx, h.nz));
assert.equal(C.houses.length, 24);
