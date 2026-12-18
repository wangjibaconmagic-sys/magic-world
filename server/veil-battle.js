'use strict';
const M = require('./mastery');
const Companions = require('./companions');
const Progress = require('./progression');
const R = require('../combat'),
  C = require('../veil-core'),
  { randomInt: r } = require('node:crypto');
const D = R.range,
  round = Math.round,
  period = 7200000,
  models = ['窃牌怪', '刺球精', '潮汐蟾', '荒原斧手', '咒弓手', '星岩傀儡', '破晓魔王'];
const traits = ['狂暴', '吸血', '坚硬', '分裂', '冰霜', '雷击', '自爆', '召唤'];
const live = (p) => p.hp > 0 && !p.vDown;
const ready = (p, k, t) => !(p[k] > t);
const heal = (p, n) => {
  if (live(p)) p.hp = Math.min(p.maxHp, p.hp + round(n));
};
const branch = M.path;
// Stable positions across restarts. Zone is the loot tier; habitat controls the model mix.
function population() {
  const spots = [];
  let seed = 17635;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const regions = C.zones.slice(1);
  const pools = [
    [0, 1, 0, 2],
    [3, 4, 0, 3],
    [2, 2, 1, 4],
    [1, 5, 1, 3],
    [5, 4, 3, 5],
  ];
  function add(x, z, rank, area, habitat) {
    if (
      !C.free(x, z) ||
      Math.max(Math.abs(x), Math.abs(z)) < 49 ||
      Math.hypot(x + 239, z + 60) < 13 ||
      spots.some((a) => Math.hypot(x - a.x, z - a.z) < 11)
    )
      return;
    const distance = Math.hypot(x, z);
    const tier =
      area || (distance < 105 ? 1 : distance < 145 ? 2 : distance < 180 ? 3 : distance < 218 ? 4 : 5);
    const edge = distance >= 300 ? 2 : distance >= 250 ? 1 : 0;
    const biome = habitat || tier;
    const pool = pools[biome - 1];
    const k = rank === 2 ? (edge ? 6 : [0, 3, 5, 2, 4, 6][tier]) : pool[Math.floor(rand() * pool.length)];
    spots.push({ x, z, rank, tier, edge, k });
  }
  // A pair on the grassland road gives companions a second target when one is asleep.
  add(60, 0, 0, 1, 1);
  add(71.5, 0, 0, 1, 1);
  for (const [index, camp] of [...regions, ...C.frontiers].entries()) {
    const tier = camp.id || 5,
      habitat = camp.id || [5, 2, 3, 4][index - regions.length];
    add(camp.x + 8, camp.z, 2, tier, habitat);
    for (let i = 0; i < 14; i++) {
      const a = i * 2.4,
        d = 17 + ((i * 13) % 29);
      add(camp.x + Math.cos(a) * d, camp.z + Math.sin(a) * d, i % 5 === 0 ? 1 : 0, tier, habitat);
    }
  }
  // One spawn per staggered field cell, keeping a quiet approach to the four town gates.
  for (let i = -12; i <= 12; i++)
    for (let j = -12; j <= 12; j++) {
      let x = i * 25 + (rand() - 0.5) * 9,
        z = j * 25 + (rand() - 0.5) * 9;
      if (Math.max(Math.abs(i), Math.abs(j)) === 2) {
        if (Math.abs(i) === 2) x = Math.sign(i) * 53;
        if (Math.abs(j) === 2) z = Math.sign(j) * 53;
      }
      const d = Math.hypot(x, z),
        near = regions.find((a) => Math.hypot(x - a.x, z - a.z) < 49);
      const biome = d < 104 ? 1 : z < -90 ? (x < 0 ? 5 : 2) : z > 95 ? (x < 0 ? 3 : 4) : x < 0 ? 5 : 2;
      add(x, z, d > 95 && rand() < (d >= 250 ? 0.19 : 0.09) ? 1 : 0, near?.id, near?.id || biome);
    }
  return spots;
}

function create({ squad, players, pack, store, view, send, note, here, recalc, scatter, makeItem, slots }) {
  const mobs = [],
    fields = [],
    party = () => [...players.values()].filter(here);
  let seq = 0,
    frame = 0,
    nextBoss = Math.ceil(Date.now() / period) * period,
    announced = false;
  function spawn(z, x, y, rank = 0, add = false, k = rank === 3 ? 6 : 0, edge = 0) {
    const id = ++seq;
    const max = round([260 + z * 205, 1500 + z * 350, 7000 + z * 1350, 30000][rank] * (1 + 0.16 * edge));
    const level = rank === 3 ? 20 : Math.min(20, 9 + z * 2 + edge + rank);
    const m = {
      id,
      x,
      z: y,
      ox: x,
      oz: y,
      k,
      zone: z,
      edge,
      rank,
      add,
      hp: max,
      max,
      atk: round([22 + z * 6, 40 + z * 7, 66 + z * 9, 122][rank] * (1 + 0.09 * edge)),
      name:
        rank === 3
          ? '失控的魔术之神'
          : 'Lv.' +
            level +
            ' ' +
            (rank === 2 ? '领主 · ' : rank ? '精英 · ' : '') +
            ['', '边境', '深境'][edge] +
            models[k],
      trait: rank ? traits[(id + z) % 8] : '',
      credit: new Map(),
      next: 0,
    };
    mobs.push(m);
    return m;
  }
  for (const a of population()) spawn(a.tier, a.x, a.z, a.rank, false, a.k, a.edge);
  const lords = mobs.filter((m) => m.rank === 2);
  let nextMutation = Date.now() + 900000;
  function mutate(t) {
    if (t < nextMutation) return;
    const pool = lords.filter((m) => m.hp && !m.engaged && !m.mutant);
    if (!pool.length || lords.some((m) => m.mutant && m.hp)) {
      nextMutation = t + 60000;
      return;
    }
    const m = pool[r(pool.length)];
    m.mutant = true;
    m.normal = [m.max, m.atk, m.name];
    m.max = m.hp = round(m.max * 1.5);
    m.atk = round(m.atk * 1.2);
    m.name = '变异 · ' + m.name;
    m.trait = ['狂暴', '雷击', '召唤'][r(3)];
    nextMutation = t + 900000;
    for (const q of party())
      note(
        q,
        [...C.zones.slice(1), ...C.frontiers][M.huntIndex(m)].name + ' · ' + m.name + ' 出现！点地图追踪'
      );
  }
  function fx(p, tag, target, n = 0, size = 1, from = p, hop = 0) {
    for (const q of party())
      if (D(q, target) < 55)
        send(q.ws, {
          type: 'veilFx',
          from: p.identityId || p.id,
          tag,
          hop,
          angle: p.rot,
          path: tag === 'dove' || tag === 'fan' ? branch(p, tag) : 0,
          sx: from.x,
          sz: from.z,
          star: tag === 'basic' && branch(p, 'basic') === 3,
          fx: tag === 'basic' ? R.effectFor(p.classId, p.wandId) : undefined,
          id: target.identityId || target.id,
          x: target.x,
          z: target.z,
          n,
          size,
        });
  }
  function reward(m, killer) {
    const t = Date.now();
    const loot = Progress.killLoot(m.rank, m.zone);
    if (m.edge) loot.xp = round(loot.xp * (1 + m.edge * 0.2));
    const equipment = [];
    for (const [p, at] of m.credit) {
      if (!live(p) || !here(p) || players.get(p.identityId) !== p || t - at > 45000 || D(p, m) > 52) continue;
      const b = pack(p),
        rank = m.rank;
      if (m.add) continue;
      b.done[0]++;
      if (rank) b.done[1]++;
      if (rank >= 2) b.done[2]++;
      const before = p.level;
      const xp = Progress.award(p, loot.xp, true);
      const levelUp = p.level > before;
      if (levelUp) {
        recalc(p);
        p.hp = p.maxHp;
      }
      if (rank || r(3) === 0) b.gem++;
      const lucky = M.relic(p, 'luck');
      if (rank === 1) {
        if (!r(4)) p.glory.stamps++;
        if (!r(20)) b.rune++;
      }
      if (!rank && !r(100)) p.glory.stamps++;
      if (rank === 2) {
        p.glory.stamps += (m.edge ? 5 : 3) + r(3);
        b.rune += 1 + (m.edge ? r(2) : 0);
      }
      if (rank === 3 && b.worldDay !== b.day) {
        b.worldDay = b.day;
        p.glory.stamps += 10 + r(6);
        b.rune += 3 + r(3);
      }
      if (rank >= 2) {
        M.ticket(b, m);
        // Extra roll never replaces a normal drop. No pity counter shared between players.
        const odds = rank === 3 ? 80 : m.mutant ? 60 : m.edge ? 20 : 12;
        if (r(1000) < odds + (lucky ? 3 : 0))
          equipment.push({ owner: p.identityId, item: M.treasure(M.huntIndex(m), makeItem) });
      }
      if (rank >= 2 || r(100) < (rank ? 42 : 8) + (lucky ? 3 : 0)) {
        const q = rank + (r(100) < (lucky ? 55 : 50) ? 1 : 0);
        equipment.push({ owner: p.identityId, item: makeItem(slots[r(slots.length)], q) });
      }
      if (!loot.boost && M.relic(p, 'greed')) {
        loot.gold += Math.floor(loot.gold / 100) * 10 + (r(100) < loot.gold % 100 ? 10 : 0);
        loot.boost = true;
      }
      store(p);
      view(p);
      send(p.ws, { type: 'veilExperience', xp, levelUp });
    }
    if (!m.add) scatter(m, killer, loot, equipment);
    m.credit.clear();
  }
  function enemy(p, q, t, mode) {
    return (
      !!squad &&
      players.get(q.identityId) === q &&
      here(q) &&
      live(q) &&
      !C.safe(q) &&
      !(q.shieldUntil > t || q.hiddenUntil > t) &&
      squad.canAttack(p, q, mode)
    );
  }
  function targets(p, center, radius, t, mode) {
    const list = nearby(center, radius);
    if (!squad || squad.mode(p) === 'peace' || mode === 'peace') return list;
    for (const q of players.values()) {
      if (D(q, center) <= radius && enemy(p, q, t) && (!mode || squad.canAttack(p, q, mode))) list.push(q);
    }
    return list.sort((a, b) => D(center, a) - D(center, b));
  }
  function hurt(m, p, raw, t, tag = '受击') {
    if (!live(p) || C.safe(p) || !here(p)) return;
    const duel = !!m.identityId;
    if (duel) {
      if (!enemy(m, p, t)) return;
      m.shieldUntil = 0;
      m.lastCombatAt = t;
      m.vrecall = 0;
      m.focus = p;
    }
    p.vrecall = 0;
    p.lastCombatAt = t;
    p.focus = m;
    if (tag !== '反弹' && M.dodge(p, t)) {
      fx(p, '闪避', p);
      if (branch(p, 'foretell') < 0 && m.hp > 0) hit(p, m, raw * -branch(p, 'foretell') * 0.3, '反弹', t);
      return;
    }
    const dmg = M.absorb(
      p,
      Math.max(
        1,
        R.mitigate(raw * (m.weaken > t ? 0.8 : 1), p.vstats.def) - (p.vShieldUntil > t ? p.vshield : 0)
      ),
      t,
      (lv) => {
        fx(p, '破盾', p);
        if (lv)
          for (const u of nearby(p, 4)) {
            const d = D(u, p) || 1,
              x = u.x + (3 * (u.x - p.x)) / d,
              z = u.z + (3 * (u.z - p.z)) / d;
            if (!u.rank && C.free(x, z) && !C.safe({ x, z })) Object.assign(u, { x, z });
            hit(p, u, p.vstats.atk * (0.4 + 0.4 * lv), '破盾', t);
          }
      }
    );
    p.vshield = 0;
    p.hp = Math.max(0, p.hp - dmg);
    if (p.sleep > t && p.deep) p.deep = false;
    else p.sleep = 0;
    fx(m, tag, p, dmg);
    if (m.trait === '冰霜') p.ice = t + 1800;
    if (m.trait === '吸血' && m.hp > 0) m.hp = Math.min(m.max, m.hp + dmg);
    if (!p.hp && M.relic(p, 'rebirth') && !(p.vbag.rebirth > t)) {
      p.vbag.rebirth = t + 600000;
      p.hp = round(p.maxHp * 0.35);
      store(p);
      fx(p, '复生', p);
      return;
    }
    if (!p.hp) {
      detach(p);
      p.vDown = t + 5000;
      p.moving = false;
      p.spirit = 0;
      p.x = 0;
      p.z = 6;
      p.y = 0;
      // Store the safe respawn immediately, even if the socket closes before the countdown.
      store({ ...p, hp: p.maxHp });
      note(p, (duel ? '被' + m.name + '击倒' : '倒地') + ' · 5 秒后在小镇复活');
      if (duel) note(m, '击倒了 ' + p.name);
    }
  }
  function summon(m, t) {
    if (mobs.filter((a) => a.add && a.hp > 0 && D(a, m) < 30).length >= 6) return;
    for (const s of [-1, 1]) {
      const a = spawn(m.zone, m.x + s * 2, m.z, 0, true, 1);
      a.until = t + 25000;
      a.hp = a.max = 240;
    }
  }
  function hit(p, m, raw, tag, t, from = p, hop = 0) {
    if (!live(p) || !here(p) || !m || m.hp <= 0 || C.safe(p)) return;
    if (m.identityId) {
      if (!enemy(p, m, t)) return;
      const mult = (m.mark > t ? 1.18 : 1) * (m.weak > t ? 1.2 : 1);
      return hurt(p, m, raw * mult, t, tag);
    }
    m.credit.set(p, t);
    p.lastCombatAt = t;
    p.focus = m;
    if (m.sleep > t && m.deep) m.deep = false;
    else m.sleep = 0;
    const dmg = Math.max(
      1,
      round(raw * (m.mark > t ? 1.18 : 1) * (m.weak > t ? 1.2 : 1) * (m.trait === '坚硬' ? 0.76 : 1))
    );
    const dealt = Math.min(m.hp, dmg);
    m.hp -= dealt;
    if (tag === 'basic')
      heal(p, dealt * ((p.classId === 'card' ? 0.03 : 0) + (M.relic(p, 'blood') ? 0.05 : 0)));
    fx(p, tag, m, dmg, 1, from, hop);
    if (!m.hp) {
      for (const q of players.values()) if (q.focus === m) q.focus = null;
      m.respawn = t + [22000, 50000, 180000, period][m.rank];
      m.cast = 0;
      reward(m, p);
      if (!m.add && tag !== '谢幕' && p.classId === 'stage' && !r(5)) {
        fx(p, '谢幕', m);
        for (const v of nearby(m, 3)) hit(p, v, p.vstats.atk * 0.8, '谢幕', t);
      }
      if (m.trait === '分裂') summon(m, t);
      if (m.trait === '自爆') fields.push({ x: m.x, z: m.z, size: 5, m, next: t + 1300, left: 1 });
    }
  }
  function nearby(p, d) {
    return mobs
      .filter((m) => m.hp > 0 && Math.abs(m.x - p.x) <= d && Math.abs(m.z - p.z) <= d && D(m, p) <= d)
      .sort((a, b) => D(p, a) - D(p, b));
  }
  function detach(p) {
    for (const q of players.values()) if (q.focus === p) q.focus = null;
    for (const m of mobs) m.credit.delete(p);
    for (let i = fields.length - 1; i >= 0; i--)
      if (fields[i].p === p || fields[i].u === p) fields.splice(i, 1);
    Object.assign(p, {
      spirit: 0,
      guard: 0,
      guardUntil: 0,
      regen: 0,
      spiritHold: null,
      vFetch: null,
      focus: null,
      fore: 0,
      forced: 0,
      vrecall: 0,
      flip: 0,
      vshield: 0,
      haste: 0,
      ice: 0,
      sleep: 0,
      deep: false,
      slow: 0,
      stun: 0,
      root: 0,
      resist: 0,
      ribbon: 0,
      weak: 0,
      mark: 0,
    });
  }
  function act(p, msg) {
    const t = Date.now(),
      s = p.vstats;
    if (!live(p)) return;
    if (p.stun > t || p.sleep > t || (msg.op === 'move' && p.root > t)) {
      p.moving = false;
      if (msg.op === 'move' && (p.x !== msg.x || p.z !== msg.z))
        send(p.ws, { type: 'veilPos', x: p.x, z: p.z });
      return;
    }
    if (msg.op === 'move') {
      let { x, z, rot } = msg;
      if (![x, z, rot].every(Number.isFinite)) return;
      let speed =
        10 * R.classes[p.classId].speedMul * (1 + s.speed / 100) * (p.ice > t || p.slow > t ? 0.55 : 1);
      const dt = Math.min(0.45, (t - (p.vMoved || t)) / 1000);
      p.vMoved = t;
      const fromX = p.x,
        fromZ = p.z;
      const blocked = [0.25, 0.5, 0.75, 1].some(
        (k) => !C.free(fromX + (x - fromX) * k, fromZ + (z - fromZ) * k)
      );
      p.vCredit = Math.min(speed * 0.48, (p.vCredit ?? 0.5) + speed * dt);
      if (D(p, msg) > p.vCredit + 0.04 || blocked) return send(p.ws, { type: 'veilPos', x: p.x, z: p.z });
      const traveled = D(p, msg);
      p.vCredit -= traveled;
      if (Companions.walk(p, traveled, t)) {
        store(p);
        send(p.ws, { type: 'petsState', state: p.pets, walked: true });
      }
      Object.assign(p, { x, z, y: C.height(x, z), rot, moving: !!msg.moving });
      return;
    }
    if (msg.op === 'potion') {
      if (p.hp >= p.maxHp || p.potionUntil > t) return;
      if (p.vbag.tonic) p.vbag.tonic--;
      else if (p.potions) p.potions--;
      else return note(p, '没有药剂，请到神秘商店购买');
      p.potionUntil = t + R.POTION_MS;
      heal(p, p.maxHp * 0.35);
      store(p);
      view(p);
      return;
    }
    const basic = msg.op === 'hit',
      skill = R.skills[p.classId].find((a) => a.id === msg.id);
    if (!basic && !skill) return;
    const id = basic ? 'basic' : skill.id,
      a = branch(p, id),
      lv = Math.abs(a);
    const list = targets(p, p, basic ? R.basicRange(p.classId) : 30, t),
      m =
        msg.target === undefined
          ? list.find((u) => !u.identityId)
          : list.find((u) => (u.identityId || u.id) === msg.target);
    p.skillCdMs ||= {};
    if (id === 'doubleFlip') return note(p, '双翻为常驻被动');
    if (basic ? p.attackUntil > t : p.gcdUntil > t || p.skillCdMs[id] > t) return;
    if (basic || ['fan', 'pull', 'dove', 'bonfire', 'snowfall', 'hypnosis'].includes(id)) {
      if (C.safe(p)) return note(p, '小镇安全区');
      const freeCast = id === 'fan' || (id === 'dove' && a < 0);
      if (freeCast) {
        if (Number.isFinite(msg.angle)) p.rot = msg.angle;
      } else {
        if (!m || (id === 'dove' && D(m, p) > 20)) return note(p, '范围内没有敌人');
        if (m.identityId) {
          p.shieldUntil = 0;
          m.lastCombatAt = p.lastCombatAt = t;
          m.vrecall = p.vrecall = 0;
        }
        p.rot = Math.atan2(m.x - p.x, m.z - p.z);
      }
    }
    if (basic) {
      const forced = M.consume(p, t),
        flip = branch(p, 'doubleFlip');
      const twice = !forced && p.classId === 'card' && r(100) < 30 + Math.max(0, flip) * 5;
      if (twice && flip < 0) p.haste = t + 2400;
      p.attackUntil =
        t + round(R.attackMs(R.classes[p.classId]) / (p.haste > t && flip < 0 ? 1.05 - 0.1 * flip : 1));
      const mult =
        forced ||
        (twice
          ? M.proc(p, 'joker')
            ? 3
            : 2
          : r(1000) < 10 * (R.critChanceFor(p.level) + s.crit)
            ? R.crit
            : 1);
      hit(p, m, s.atk * mult * (1 + 0.05 * branch(p, 'basic')), 'basic', t);
      if (forced || twice) fx(p, forced ? '强选' : '双翻', m);
      if (p.classId === 'mentalist') m.mark = t + 3000;
      return;
    }
    const damage =
        s.atk * (1 + s.skill / 100) * (p.guard && p.guardUntil > t && M.relic(p, 'mirror') ? 1.2 : 1),
      around = (q, d) => targets(p, q, d, t),
      strike = (u, f) => hit(p, u, f * damage, id, t);
    const cc = (u, k, ms) => {
      if (u.identityId) {
        if (!live(u) || !enemy(p, u, t)) return;
        p.shieldUntil = 0;
        u.lastCombatAt = p.lastCombatAt = t;
        u.vrecall = p.vrecall = 0;
      }
      if (!(u.resist > t)) {
        u[k] = t + (u.rank >= 2 ? Math.min(ms, 800) : ms);
        u.resist = u[k] + (u.rank >= 2 ? 6000 : 300);
        if (k !== 'root') u.cast = 0;
      }
    };
    switch (id) {
      case 'fan':
        for (let i = M.proc(p, 'echo') ? 2 : 1; i; i--)
          for (const u of around(p, 10))
            if (a > 0 || Math.cos(Math.atan2(u.x - p.x, u.z - p.z) - p.rot) >= 0) {
              strike(u, 1.9 + (a > 0 ? lv * 0.14 : 0));
              if (a < 0)
                fields.push({
                  p,
                  u,
                  mode: squad?.mode(p),
                  next: t + 900,
                  left: 3,
                  raw: damage * (0.14 + 0.1 * lv),
                  tag: '流血',
                });
            }
        break;
      case 'pull':
        if (m.rank >= 2) {
          const x = m.x - 2 * Math.sin(p.rot),
            z = m.z - 2 * Math.cos(p.rot);
          if (!C.free(x, z) || C.safe({ x, z })) return note(p, '落点不可用');
          Object.assign(p, { x, z, y: C.height(x, z), vMoved: t, vCredit: 0 });
          send(p.ws, { type: 'veilPos', x, z });
          strike(m, 0.6);
          break;
        }
        for (const [j, u] of [m, ...list.filter((u) => u !== m && (u.rank || 0) < 2)]
          .slice(0, a > 0 ? 2 + lv : 1)
          .entries()) {
          const x = p.x + 2 * Math.sin(p.rot + j * 0.34),
            z = p.z + 2 * Math.cos(p.rot + j * 0.34);
          if (!C.safe({ x, z }) && C.free(x, z)) {
            u.x = x;
            u.z = z;
            if (u.identityId) {
              u.y = C.height(x, z);
              u.moving = false;
              u.vCredit = 0;
              u.vMoved = t;
              send(u.ws, { type: 'veilPos', x, z });
            }
          }
          if (a < 0) cc(u, 'stun', 500 + 500 * lv);
          strike(u, 0.6);
        }
        break;
      case 'forced':
        M.force(p, t);
        break;
      case 'dove': {
        let first,
          hop = 0;
        M.bird(p, m, a, p.rot, around, (u, f, from) => {
          first ??= u;
          hit(p, u, f * damage, id, t, from, hop++);
        });
        if (first && M.proc(p, 'flock')) for (let j = 0; j < 2; j++) strike(first, 0.45);
        break;
      }
      case 'bonfire':
        fields.push({
          p,
          mode: squad?.mode(p),
          x: m.x,
          z: m.z,
          next: t,
          left: 4 + Math.max(a, 0) + (M.relic(p, 'phoenix') ? 2 : 0),
          size: 2.8 + Math.max(0, a) * 0.7,
          raw: 0.65 * damage,
          boom: a < 0 ? lv * 0.6 * damage : 0,
          tag: '吞火',
        });
        break;
      case 'snowfall': {
        const repeat = M.proc(p, 'ice');
        for (const u of around(m, 4 + Math.max(0, a))) {
          strike(u, 2.1);
          if (repeat) strike(u, 1.05);
          u.slow = t + 2000 + Math.max(0, a) * 1000;
          if (a < 0) cc(u, 'stun', lv * 700);
        }
        break;
      }
      case 'ribbon':
        M.shield(p, t);
        break;
      case 'foretell':
        if (p.fore) return note(p, '预言仍在生效');
        p.fore = a > 0 ? 2 : 1;
        break;
      case 'hypnosis':
        for (const u of [m, ...around(m, 5).filter((u) => u !== m && !u.identityId)].slice(
          0,
          a > 0 ? [1, 2, 3, 5][lv] : 1
        )) {
          if (u.identityId) {
            cc(u, 'sleep', 2000);
            continue;
          }
          if (u.resist > t) continue;
          if (u.rank >= 2) {
            u.weaken = t + 5000;
            u.resist = t + 7000;
          } else {
            u.confused = t + (5000 - 1000 * Math.min(0, a)) * (u.rank ? 0.5 : 1);
            u.resist = u.confused + 1500;
            u.controller = p;
            u.fury = 1 - 0.2 * Math.min(0, a);
            u.cast = 0;
            if (M.relic(p, 'dream')) u.slow = u.confused + 3000;
          }
          u.credit.set(p, t);
          p.lastCombatAt = t;
        }
        break;
      case 'suggestion': {
        let healed = 0;
        for (const q of a > 0 ? party() : [p]) {
          if (q !== p && (!squad?.same?.(p.identityId, q.identityId) || squad.canAttack(p, q))) continue;
          if (D(q, p) > 8 + lv * 2 || !live(q) || q.hp >= q.maxHp) continue;
          const restored = M.heal(
            q,
            q.maxHp * (a > 0 ? 0.14 + lv * 0.02 : a < 0 ? 0.18 + (0.17 * lv) / 3 : 0.18)
          );
          healed += restored;
          fx(p, '治疗', q, -restored);
          if (M.relic(p, 'life')) {
            q.regen = t + 5100;
            q.nextHeal = t + 1000;
          }
          for (const u of mobs) if (u.hp && u.credit.get(q) > t - 12000 && D(u, p) < 32) u.credit.set(p, t);
        }
        if (!healed) return note(p, '生命已满');
        break;
      }
      case 'summon':
        {
          const mode = msg.mode ?? (p.spirit ? 'follow' : 'attack');
          const state = ['recall', 'attack', 'follow', 'stop'].indexOf(mode);
          if (state < 0) return;
          if (state === 3 && p.spirit !== 3) p.spiritHold = { x: p.x, z: p.z };
          if (state !== 3) p.spiritHold = null;
          p.spirit = state;
          if (state === 1 && m) p.focus = m;
          const name = a > 0 ? '火灵' : a < 0 ? '水灵' : '灵体';
          note(p, name + ' · ' + ['收回', '攻击', '跟随', '停止'][state]);
        }
        break;
    }
    p.gcdUntil = t + 300;
    p.skillCdMs[id] = t + M.cooldown(p, id, skill.cd);
    fx(
      p,
      id,
      ['bonfire', 'snowfall', 'hypnosis'].includes(id) || (id === 'dove' && a >= 0) ? m : p,
      0,
      lv === 3 ? 2 : 1
    );
  }

  function companions(p, t) {
    if (!live(p) || C.safe(p) || (p.spirit !== 1 && (!p.pets?.active || p.pets.mode === 'follow'))) return;
    const list = targets(p, p, 18, t).filter((m) => !(m.sleep > t));
    const pick = (pool) => (pool.includes(p.focus) ? p.focus : pool.find((m) => D(p, m) < 12));
    let target = pick(list);
    if (!target) return;
    const a = branch(p, 'summon');
    if (p.spirit === 1 && ready(p, 'vSpirit', t)) {
      p.vSpirit = t + 1600;
      const pair = M.relic(p, 'twins'),
        raw = p.vstats.atk * 0.42 * (pair ? 0.7 : 1);
      if (pair) {
        hit(p, target, raw, a >= 0 ? '水灵' : '火灵', t);
        target.slow = t + 1300;
        heal(p, round((2 + 2 * (Math.abs(a) || 1)) * 0.7));
      }
      hit(p, target, raw, a > 0 || (pair && !a) ? '火灵' : a < 0 ? '水灵' : '灵体', t);
      if (a > 0 || pair)
        fields.push({
          p,
          x: target.x,
          z: target.z,
          mode: squad?.mode(p),
          size: 3,
          next: t + 450,
          left: 2,
          raw: raw * (Math.abs(a) || 1) * 0.18,
          tag: '火灵',
        });
      if (a < 0 && !pair) {
        target.slow = t + 1300;
        heal(p, 2 - a * 2);
      }
    }
    const petTargets = list.filter((q) => live(q) && (!q.identityId || p.pets?.vsPlayers));
    target = pick(petTargets);
    if (!target) return;
    const id = p.pets?.active,
      e = p.pets?.pets?.[id];
    if (
      !e?.n ||
      p.pets.mode === 'follow' ||
      (p.pets.mode === 'passive' && target !== p.focus) ||
      !ready(p, 'vPet', t)
    )
      return;
    const st = R.companion(id, e.xp),
      proc = r(100) < st.chance;
    p.vPet = t + st.interval;
    hit(p, target, p.vstats.atk * st.power * (proc && st.suit === 'S' ? 2 : 1), '牌灵', t);
    if (proc) {
      if (st.suit === 'H') heal(p, st.heal);
      if (st.suit === 'D') {
        p.vshield = st.shield;
        p.vShieldUntil = t + 5000;
      }
      if (st.suit === 'C')
        for (const m of petTargets.filter((x) => x !== target).slice(0, st.chain))
          hit(p, m, p.vstats.atk * st.power * 0.6, '连锁', t);
    }
  }
  function tick(t) {
    const ps = party();
    if (!announced && t >= nextBoss - 300000) {
      announced = true;
      for (const p of players.values()) note(p, '精灵遗迹 · 世界首领即将降临');
    }
    if (t >= nextBoss) {
      if (!mobs.some((m) => m.rank === 3 && m.hp > 0)) spawn(5, -239, -60, 3);
      for (const p of players.values()) note(p, '世界首领已在精灵遗迹出现！');
      announced = false;
      nextBoss += period * Math.ceil((t - nextBoss + 1) / period);
    }
    if (!ps.length) return;
    mutate(t);
    for (const p of ps) {
      if (p.vDown && p.vDown <= t) {
        p.vDown = 0;
        p.hp = p.maxHp;
        store(p);
        view(p);
      }
      if (p.vrecall && p.vrecall <= t) {
        p.vrecall = 0;
        p.x = 0;
        p.z = 4;
        p.y = 0;
        p.moving = false;
        store(p);
        send(p.ws, { type: 'veilPos', x: 0, z: 4 });
      }
      M.aura(p, ps, squad, t);
      if (p.regen > t && p.nextHeal <= t) {
        heal(p, p.maxHp * 0.02);
        p.nextHeal += 1000;
      }
      companions(p, t);
    }
    const active = ps.filter((p) => live(p) && !C.safe(p));
    // A player going down can remove their own fields while another one resolves.
    for (const f of fields.slice()) {
      if (f.next > t || (f.p && !live(f.p))) continue;
      f.left--;
      f.next = t + 1000;
      if (f.m) {
        for (const p of active) if (D(p, f) < f.size) hurt(f.m, p, 90, t);
      } else if (f.u) {
        if (f.u.hp && (!f.u.identityId || enemy(f.p, f.u, t, f.mode))) hit(f.p, f.u, f.raw, f.tag, t);
      } else
        for (const m of targets(f.p, f, f.size, t, f.mode))
          hit(f.p, m, f.raw + (!f.left ? f.boom || 0 : 0), f.tag, t);
      if (!f.left) {
        const i = fields.indexOf(f);
        if (i >= 0) fields.splice(i, 1);
      }
    }
    for (let i = mobs.length - 1; i >= 0; i--) {
      let m = mobs[i];
      if ((m.add && (!m.hp || m.until < t)) || (!m.hp && m.rank === 3)) {
        mobs.splice(i, 1);
        continue;
      }
      if (!m.hp) {
        if (m.respawn < t) {
          m.engaged = 0;
          if (m.mutant) {
            [m.max, m.atk, m.name] = m.normal;
            m.mutant = false;
          }
          m.hp = m.max;
          m.x = m.ox;
          m.z = m.oz;
          m.trait = m.rank ? traits[r(8)] : '';
        }
        continue;
      }
      if (m.confused > t) {
        const owner = m.controller;
        if (
          m.next <= t &&
          owner &&
          players.get(owner.identityId) === owner &&
          here(owner) &&
          live(owner) &&
          D(owner, m) < 32
        ) {
          const victim = nearby(m, 16).find((q) => q !== m && D(q, owner) < 32);
          if (victim && D(m, victim) > 8 && !(m.root > t)) {
            const f = 0.5 / D(m, victim),
              x = m.x + (victim.x - m.x) * f,
              z = m.z + (victim.z - m.z) * f;
            if (C.free(x, z) && !C.safe({ x, z })) {
              Object.assign(m, { x, z });
              continue;
            }
          }
          if (victim && D(m, victim) <= 8) hit(owner, victim, m.atk * m.fury, '混乱', t, m);
          else {
            const x = m.x + Math.sin(t) * 0.9,
              z = m.z + Math.cos(t) * 0.9;
            if (C.free(x, z) && !C.safe({ x, z })) Object.assign(m, { x, z });
          }
          m.next = t + 950;
        }
        continue;
      }
      m.controller = null;
      if (m.stun > t || m.sleep > t) continue;
      // No AI work or temporary arrays for distant idle spawns.
      if (!m.engaged && !active.some((q) => Math.abs(q.x - m.x) < 35 && Math.abs(q.z - m.z) < 35)) continue;
      const close = active.filter((q) => D(q, m) < 35);
      const p = close
        .filter((q) => D(q, m) < (m.rank === 3 ? 19 : 8) || m.credit.get(q) > t - 10000)
        .sort((a, b) => D(a, m) - D(b, m))[0];
      if (!p) {
        m.cast = 0;
        if (m.engaged && t - m.engaged > 7000) {
          if (m.rank === 3) m.max = 30000;
          Object.assign(m, { x: m.ox, z: m.oz, hp: m.max, engaged: 0, cast: 0 });
          m.credit.clear();
        }
        continue;
      }
      m.engaged = t;
      if (m.rank === 3) {
        const n = 30000 + 14000 * (Math.max(1, close.filter((q) => m.credit.get(q) > t - 45000).length) - 1);
        if (n > m.max) {
          m.hp += n - m.max;
          m.max = n;
        }
      }
      const d = D(p, m),
        ranged = m.k === 4 || m.trait === '雷击';
      if (m.cast) {
        if (m.cast > t) continue;
        for (const q of active) if (Math.hypot(q.x - m.tx, q.z - m.tz) < m.rad) hurt(m, q, m.atk, t);
        m.cast = 0;
        m.next = t + (m.trait === '狂暴' && m.hp < m.max * 0.3 ? 600 : 1550);
        if (m.trait === '召唤' && r(4) === 0) summon(m, t);
      } else if (d > (ranged ? 10 : 2.3)) {
        const step = ((m.slow > t ? 0.18 : 0.42) * (m.rank >= 2 ? 1.3 : 1)) / d;
        if (!(m.root > t)) {
          m.x += (p.x - m.x) * step;
          m.z += (p.z - m.z) * step;
        }
      } else if (m.next <= t) {
        m.cast = t + (m.rank ? 1050 : 650);
        m.tx = p.x;
        m.tz = p.z;
        m.rad = m.rank >= 2 ? 4 : m.rank ? 3 : 2;
      }
    }
    if (++frame % 2) return;
    for (const p of ps) {
      const list = mobs
        .filter((m) => m.hp > 0 && Math.abs(p.x - m.x) < 51 && Math.abs(p.z - m.z) < 51 && D(p, m) < 51)
        .map((m) => [
          m.id,
          m.k,
          m.name,
          round(m.x * 10) / 10,
          round(m.z * 10) / 10,
          m.hp,
          m.max,
          m.rank,
          m.zone,
          m.trait,
          m.confused > t
            ? '混乱？'
            : m.weaken > t
              ? '弱攻'
              : m.mark > t
                ? '◉ 易伤'
                : m.sleep > t
                  ? 'ZZ'
                  : m.stun > t
                    ? '晕'
                    : m.root > t
                      ? '禁锢'
                      : m.slow > t
                        ? '缓'
                        : m.weak > t
                          ? '破甲'
                          : '',
          m.cast > t ? [m.tx, m.tz, m.rad] : null,
          m.edge,
        ]);
      send(p.ws, {
        type: 'veilFrame',
        list,
        hp: p.hp,
        max: p.maxHp,
        t,
        down: !!p.vDown,
        potionUntil: p.potionUntil || 0,
        slow: p.ice > t || p.slow > t,
        disabled: p.sleep > t ? 'ZZ' : p.stun > t ? '晕' : '',
        rooted: p.root > t,
        nextBoss,
        guard: p.guardUntil > t ? p.guard : 0,
        ...(frame % 10 === 2
          ? {
              hunt: mobs
                .filter((u) => u.rank >= 2)
                .map((u) => [M.huntIndex(u), round(u.x), round(u.z), u.hp ? 0 : u.respawn, !!u.mutant]),
              team: ps
                .filter((q) => q !== p && squad?.same?.(p.identityId, q.identityId))
                .map((q) => [q.identityId, q.name, round(q.x), round(q.z), !live(q)]),
            }
          : {}),
        boss: mobs.some((m) => m.rank === 3 && m.hp > 0),
        allies: ps
          .filter((q) => D(p, q) <= 50)
          .map((q) => [
            q.identityId,
            q.spirit,
            branch(q, 'summon'),
            live(q) ? q.pets?.active || '' : '',
            q.spirit === 3 ? q.spiritHold : null,
            q.guardUntil > t ? q.guard : 0,
            !!M.relic(q, 'twins'),
            !!M.relic(q, 'dash'),
          ]),
        cd: [p.attackUntil, ...R.skills[p.classId].map((u) => p.skillCdMs?.[u.id] || 0)],
        fore: p.fore || 0,
        fields: fields.filter((f) => f.size && D(p, f) < 50).map((f) => [f.x, f.z, f.size, !!f.m]),
      });
    }
  }
  return { tick, act, detach };
}
module.exports = create;
module.exports.population = population;
