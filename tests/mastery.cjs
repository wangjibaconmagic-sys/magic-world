'use strict';
const assert = require('node:assert/strict'),
  DB = require('better-sqlite3');
const M = require('../server/mastery'),
  V = require('../server/veil'),
  R = require('../combat'),
  C = require('../veil-core');
const real = Date.now;
let t = 1700000000000;
Date.now = () => t;
try {
  const db = new DB(':memory:'),
    players = new Map(),
    events = [];
  const send = (ws, m) => events.push(m);
  const squad = require('../server/squad').create({ players, send, now: () => t });
  const v = V.create({
    db,
    players,
    squad,
    send,
    save() {},
    combat() {},
    publicCharacter: (p) => ({ id: p.identityId }),
    driving: () => false,
    spirits: new Map(),
    baseHP: () => 250,
  });
  const p = {
    identityId: '037',
    version: 1,
    room: 'veil',
    state: 'alive',
    classId: 'card',
    hp: 200,
    level: 20,
    glory: { stamps: 80 },
    gold: 100000,
    x: 98,
    z: 0,
    rot: Math.PI / 2,
  };
  players.set(p.identityId, p);
  v.attach(p);
  p.vbag.arrived = true;
  p.vbag.rune = 25;
  const act = (op, params = {}) => v.handle(p, { op, ...params });
  const step = (n = 2) => {
    while (n--) {
      t += 100;
      v.tick();
    }
    return events.findLast((e) => e.type === 'veilFrame');
  };
  const lord = step().list.find((u) => u[7] === 2);
  assert(lord);
  act('skill', { id: 'fan', target: null });
  assert(p.skillCdMs.fan > t);
  assert(events.some((m) => m.tag === 'fan' && m.id === lord[0] && m.n > 0));
  const until = p.skillCdMs.fan;
  act('skill', { id: 'fan', target: null });
  assert.equal(p.skillCdMs.fan, until);
  t += 6000;
  p.x = 93;
  act('skill', { id: 'fan', target: 2 });
  assert(p.skillCdMs.fan > t);
  t += 6000;
  p.x = 85;
  act('skill', { id: 'fan', target: null });
  assert(p.skillCdMs.fan > t, 'empty fan');
  p.x = 99;
  t += 6000;
  assert.equal(M.consume(p, t), 3);
  assert.equal(M.consume(p, t), 0);
  act('manual', { id: 'forced', manual: true });
  t += 13000;
  assert.equal(M.consume(p, t), 0);
  for (const { id } of [{ id: 'basic' }, ...R.skills.card]) {
    for (let lv = 0; lv < 3; lv++) {
      const cmd = { id, path: 0, lv, old: lv ? 0 : -1 };
      act('upgrade', cmd);
      const coins = p.gold;
      act('upgrade', cmd);
      assert.equal(p.gold, coins);
      assert.equal(p.vbag.skills[id].lv, lv + 1);
    }
  }
  assert.deepEqual([p.gold, p.glory.stamps, p.vbag.rune], [40000, 30, 10]);
  act('upgrade', { id: 'fan', old: 0, path: 1, lv: 3 });
  assert.deepEqual(p.vbag.skills.fan, { path: 1, lv: 3 });
  p.vstats.atk = 30000;
  act('hit', { target: lord[0] });
  const k = Object.keys(p.vbag.chests)[0];
  assert.equal(k, '0');
  const ticket = p.vbag.chests[k];
  assert(!ticket.open);
  act('chest', { k: 0, pick: 0, id: 'wrong' });
  assert(!p.vbag.chests[k].open);
  act('chest', { k: 0, pick: 1, id: ticket.id });
  assert(p.vbag.chests[k].open);
  const snap = () => JSON.stringify([p.glory, p.gold, p.vbag]);
  const after = snap();
  act('chest', { k: 0, pick: 2, id: ticket.id });
  assert.equal(snap(), after);
  const count = db.prepare('SELECT count(*) n FROM veil_ground').get().n;
  assert(count >= 3);
  const copy = { ...p, vbag: null };
  v.attach(copy);
  assert(copy.vbag.chests[k].open && copy.vbag.skills.basic.lv === 3 && copy.vbag.manual.forced);
  t += 910000;
  const f = step(12);
  assert(events.some((e) => e.hunt?.some((row) => row[4])));
  assert.equal(
    new Set(events.findLast((e) => e.hunt?.length >= 9).hunt.map((a) => a[0])).size,
    events.findLast((e) => e.hunt?.length >= 9).hunt.length
  );
  assert.equal(Object.keys(C.relics).length, 16);
  assert.equal(new Set(C.hunts.flat()).size, 16);
  for (let j = 0; j < 9; j++)
    for (let i = 0; i < 20; i++) {
      const item = M.treasure(j, V.makeItem);
      assert(item.q === 5 && C.hunts[j].includes(item.relic));
    }
  const items = ['echo', 'joker', 'blood'].map((id) => ({
    ...V.makeItem(C.relics[id][1], 4),
    q: 5,
    relic: id,
  }));
  p.vbag.gear.push(...items);
  p.lastCombatAt = 0;
  for (const i of items) act('wear', { id: i.id });
  assert.equal(Object.values(p.vbag.wear).filter(Boolean).length, 2);
  const a = { classId: 'mentalist', hp: 50, maxHp: 100, vbag: { skills: { foretell: { path: 0, lv: 2 } } } };
  assert(M.dodge(a, t) && M.dodge(a, t) && !M.dodge(a, t));
  M.shield(a, t);
  assert.equal(
    M.absorb(a, 25, t, () => assert.fail()),
    0
  );
  assert.equal(
    M.absorb(a, 14, t, () => {}),
    4
  );
  const pts = [0, 1, 2, 3, 4, 5].map((z) => ({ x: 0, z: 1 + z, hp: 5 })),
    hit = [];
  M.bird(
    p,
    pts[0],
    0,
    0,
    () => pts,
    (v) => hit.push(v)
  );
  assert.equal(new Set(hit).size, 4);
  hit.length = 0;
  M.bird(
    { x: 0, z: 0 },
    null,
    -3,
    0,
    () => pts,
    (v) => hit.push(v)
  );
  assert.equal(hit.length, 6);
  // Mutant and ordinary kills have distinct daily slots for the same site.
  const mob = { ox: C.zones[1].x, oz: C.zones[1].z, rank: 2, mutant: true, name: '变异' };
  M.ticket(p.vbag, mob);
  const special = p.vbag.chests[10];
  assert(special?.mutant && special.site === 0 && p.vbag.chests[0].open);
  M.chest(p, 10, 1, V.makeItem, () => 19);
  assert(C.hunts[0].includes(p.vbag.gear.at(-1).relic));
  M.ticket(p.vbag, mob);
  assert.equal(p.vbag.chests[10], special);
  const hero = (job, x) => {
    const q = {
      identityId: job,
      version: 1,
      room: 'veil',
      state: 'alive',
      classId: job,
      hp: 200,
      level: 20,
      glory: { stamps: 0 },
      gold: 0,
      x,
      z: 0,
      rot: Math.PI / 2,
    };
    players.set(job, q);
    v.attach(q);
    return q;
  };
  const mage = hero('stage', 0);
  function cast(q, id, target = null) {
    v.handle(q, { op: 'skill', id, target, angle: Math.PI / 2 });
  }
  cast(mage, 'ribbon');
  assert.equal(mage.guard, Math.round(mage.maxHp * 0.35));
  assert(events.findLast((e) => e.tag === 'ribbon')?.id === mage.identityId);
  t += 600;
  mage.x = 185;
  mage.vbag.skills.dove = { lv: 2, path: 1 };
  cast(mage, 'dove');
  assert.equal(mage.skillCdMs.dove, t + 2000);
  assert.equal(events.findLast((e) => e.tag === 'dove' && !e.n)?.id, mage.identityId);
  const mind = hero('mentalist', 55);
  const turn = step().list.find((u) => Math.abs(u[3] - 60) < 2 && u[4] === 0);
  assert(turn);
  cast(mind, 'hypnosis', turn[0]);
  step(20);
  assert(events.some((e) => e.tag === '混乱' && e.from === mind.identityId && e.id !== turn[0] && e.n > 0));
  squad.handle(mind, { op: 'invite', to: mage.identityId });
  squad.handle(mage, { op: 'accept', key: events.findLast((e) => e.invite).invite.key });
  assert(squad.same(mind.identityId, mage.identityId));
  const mark = (q) => squad.handle(q, { op: 'pin', x: 123, z: 2 });
  mark(mage);
  mark(mind);
  mark(mind);
  assert.equal(events.filter((e) => e.type === 'squadPin').length, 2);
  mage.x = 56;
  mage.hp = 10;
  mind.vbag.skills.suggestion = { path: 0, lv: 3 };
  cast(mind, 'suggestion');
  assert.equal(mage.hp, 10 + Math.round(0.2 * mage.maxHp));
  assert(events.some((e) => e.tag === '治疗' && e.id === mage.identityId && e.n < 0));
  const twin = { ...V.makeItem('neck', 4), q: 5, relic: 'twins' };
  mind.vbag.gear.push(twin);
  mind.vbag.wear.neck = twin.id;
  t += 500;
  cast(mind, 'summon');
  step(4);
  for (const tag of ['火灵', '水灵']) assert(events.some((e) => e.tag === tag && e.from === mind.identityId));
  t += 86400000;
  act('get');
  assert.deepEqual(p.vbag.chests, {});
  console.log(
    'PASS independent mutant chest, self-shield, empty piercing cast, confusion, party pin, beam healing, twin spirits, daily expiry'
  );
  const legacy = {
    ...p,
    identityId: 'legacy',
    vbag: null,
    room: 'world',
    level: 10,
    gold: 1111,
    glory: { stamps: 3 },
    lastCombatAt: 0,
  };
  players.set(legacy.identityId, legacy);
  const oldSave = { gear: [], wear: {}, skills: { fan: { lv: 2, path: 1 } }, rune: 0, arrived: true };
  db.prepare('INSERT INTO veil_pack VALUES(?,?,?)').run('legacy', 1, JSON.stringify(oldSave));
  v.attach(legacy);
  assert.equal(legacy.vbag.tuition, 16000);
  assert.deepEqual(legacy.vbag.skills.fan, oldSave.skills.fan);
  v.handle(legacy, { op: 'upgrade', id: 'basic', path: 0, lv: 0, old: -1 });
  assert.equal(legacy.gold, 1111);
  assert.equal(legacy.glory.stamps, 2);
  legacy.vbag = null;
  v.attach(legacy);
  assert.equal(legacy.vbag.tuition, 15000);
  assert.equal(legacy.vbag.skills.basic.lv, 1);
  const guard = JSON.stringify(legacy.vbag);
  v.handle(legacy, { op: 'upgrade', id: 'basic', path: 0, lv: 1, old: 0 });
  assert.equal(JSON.stringify(legacy.vbag), guard);
  for (const [id, [name, slot, job]] of Object.entries(C.relics)) {
    const u = {
      room: 'veil',
      classId: job || 'card',
      vbag: { gear: [{ id: name, relic: id, slot }], wear: { [slot]: name } },
    };
    assert(M.relic(u, id));
    u.room = 'world';
    assert(!M.relic(u, id));
    u.room = 'veil';
    u.classId = 'other';
    if (job) assert(!M.relic(u, id));
  }
  const full = { vbag: { gear: Array(48).fill({}), chests: { 0: {} } } };
  assert.throws(() => M.chest(full, 0, 0, V.makeItem), /背包/);
  assert(!full.vbag.chests[0].open);
  console.log(
    'PASS old skill ranks, one-time credit, cost rejection, relic class and room filters, full bag retry'
  );
  db.close();
  console.log(
    'PASS 037 fan, cooldown, auto/manual, all ranks and prices, reroll, ownership, ground, chest replay, saved stats, mutants, 16 relics, limits, guard and doves'
  );
} finally {
  Date.now = real;
}
