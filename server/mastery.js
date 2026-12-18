'use strict';
// 两张地图共享技能规则，目标合法性、伤害和经济事务仍由所在地图处理。
const R = require('../combat'),
  C = require('../veil-core');
const { randomInt: r, randomUUID } = require('node:crypto');
function path(p, id) {
  const s = p.vbag?.skills?.[id];
  return !s ? 0 : s.path ? -s.lv : s.lv;
}
const auto = (p, id) => p.vbag?.manual?.[id] !== true;
function relic(p, id) {
  if (p.room !== 'veil' || !p.vbag) return;
  const [, , job] = C.relics[id];
  if (job && job !== p.classId) return;
  return p.vbag.gear?.find((i) => i.relic === id && p.vbag.wear[i.slot] === i.id);
}
function proc(p, id) {
  const i = relic(p, id);
  return !!i && r(100) < i.chance;
}
function force(p, t) {
  const a = path(p, 'forced');
  p.forced = a < 0 ? -a : 1;
  p.forcePower = a < 0 ? 2.6 + a * 0.2 : 3 + a / 3;
  p.forceEnd = t + 8000;
}
function cooldown(p, id, base) {
  if (id === 'forced' && relic(p, 'destiny')) base -= 3000;
  if (id === 'foretell') base *= 1 - 0.05 * Math.max(0, path(p, id));
  return Math.round(base * (1 - (p.room === 'veil' ? p.vstats?.cd || 0 : 0) / 100) * (p.fate?.cd || 1));
}
function prepare(p, id, t) {
  if (!auto(p, id) || p.skillCdMs?.[id] > t) return false;
  p.skillCdMs ||= {};
  p.skillCdMs[id] = t + cooldown(p, id, R.skills[p.classId].find((s) => s.id === id).cd);
  if (id === 'forced') force(p, t);
  else p.fore = path(p, id) > 0 ? 2 : 1;
  return true;
}
function consume(p, t) {
  if (p.classId !== 'card') return 0;
  if (!(p.forced && p.forceEnd > t)) prepare(p, 'forced', t);
  if (p.forced && p.forceEnd > t) {
    p.forced--;
    return p.forcePower;
  }
  return 0;
}
function dodge(p, t) {
  if (p.classId !== 'mentalist') return false;
  if (!p.fore) prepare(p, 'foretell', t);
  if (!p.fore) return false;
  p.fore--;
  if (relic(p, 'oracle')) heal(p, p.maxHp * 0.05);
  return true;
}
function heal(p, n) {
  if (p.hp <= 0) return 0;
  const add = Math.max(0, Math.min(p.maxHp - p.hp, Math.round(n)));
  p.hp += add;
  return add;
}
function aura(p, group, squad, t) {
  if (!p.hp || p.auraAt > t) return;
  if (
    group.some(
      (q) =>
        q.classId === 'mentalist' &&
        q.hp > 0 &&
        q.room === p.room &&
        (q === p || squad?.same?.(p.identityId, q.identityId)) &&
        R.range(p, q) <= 10
    )
  ) {
    p.auraAt = t + 5000;
    return heal(p, p.maxHp * 0.01);
  }
}
function shield(p, t) {
  p.guardUntil = t + 8000;
  p.guard = Math.round(p.maxHp * [0.35, 0.42, 0.49, 0.55][Math.max(0, path(p, 'ribbon'))]);
}
function absorb(p, n, t, burst) {
  if (!p.guard || p.guardUntil <= t || !n) return n;
  const used = Math.min(p.guard, n);
  p.guard -= used;
  if (!p.guard) {
    p.guardUntil = 0;
    burst(Math.max(0, -path(p, 'ribbon')));
  }
  return n - used;
}
function line(p, u, angle, lv) {
  const x = u.x - p.x,
    z = u.z - p.z,
    a = Math.sin(angle),
    b = Math.cos(angle);
  return x * a + z * b >= 0 && x * a + z * b <= 20 && Math.abs(x * b - z * a) <= (2 + lv) / 2;
}
function bird(p, first, a, angle, find, hit) {
  if (a < 0) {
    for (const u of find(p, 21)) if (line(p, u, angle, -a)) hit(u, 1.15 - 0.15 * a, p);
    return;
  }
  const seen = new Set();
  let u = first,
    from = p;
  for (let j = 0; j <= [3, 4, 5, 5][a] && u; j++) {
    seen.add(u);
    hit(u, j ? (a === 3 ? 0.9 : 0.75) : 1.2, from);
    from = u;
    u = find(from, a === 3 ? 9 : 7).find((v) => !seen.has(v) && v.hp > 0);
  }
}
function huntIndex(m) {
  if (m.rank === 3) return 9;
  const places = [...C.zones.slice(1), ...C.frontiers];
  const pos = { x: m.ox, z: m.oz };
  return places.reduce((best, q, i) => (R.range(q, pos) < R.range(places[best], pos) ? i : best), 0);
}
function treasure(idx, makeItem) {
  const keys = C.hunts[idx] || Object.keys(C.relics);
  const id = keys[r(keys.length)],
    [name, slot, , , base] = C.relics[id];
  const i = makeItem(slot, 4);
  if (base) i.chance = base - 5 + r(11);
  return { ...i, q: 5, name, relic: id, value: 4000 };
}
function ticket(b, m) {
  b.chests ??= {};
  const site = huntIndex(m),
    k = m.mutant ? 10 : site;
  if (b.chests[k]) return;
  b.chests[k] = { id: randomUUID(), site, name: m.name, world: k === 9, mutant: !!m.mutant };
}
function chest(p, k, choose, makeItem, roll = r) {
  const b = p.vbag,
    c = b.chests?.[k];
  if (!Number.isInteger(k) || !Number.isInteger(choose) || choose < 0 || choose > 2 || !c || c.open)
    throw new RangeError('宝箱不可用');
  if (b.gear.length >= 48) throw new RangeError('请先腾出一个背包格');
  const x = roll(1000);
  let label;
  if (x < 160) {
    const i =
      x < (c.world ? 30 : c.mutant ? 20 : 5)
        ? treasure(c.site ?? k, makeItem)
        : makeItem(['left', 'right', 'charm', 'feet', 'neck'][roll(5)], roll(5) ? 2 : 3);
    b.gear.push(i);
    label = C.quality[i.q] + ' · ' + i.name;
  } else if (x < 360) {
    b.rune++;
    label = '技能残页 ×1';
  } else if (x < 560) {
    p.glory.stamps += 2;
    label = '印章 ×2';
  } else if (x < 730) {
    b.gem += 5;
    label = '魔法结晶 ×5';
  } else {
    const n = 200 + roll(5) * 50;
    p.gold += n;
    label = n + ' 金币';
  }
  c.open = label;
  c.pick = choose;
  return label;
}
module.exports = {
  path,
  relic,
  proc,
  shield,
  absorb,
  force,
  consume,
  cooldown,
  dodge,
  heal,
  aura,
  bird,
  huntIndex,
  treasure,
  ticket,
  chest,
};
