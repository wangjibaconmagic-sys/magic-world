'use strict';
const { randomUUID: uuid, randomInt: roll } = require('node:crypto');
const R = require('../combat'),
  C = require('../veil-core');
const M = require('./mastery');
const { forge } = require('./glory');
const { PROTECT } = require('./squad');
const { range } = R,
  here = (p) => p?.room === 'veil',
  day = () => Math.floor((Date.now() + 28800000) / 86400000);
const check = (v, message = '操作已失效，请重新选择') => {
  if (!v) throw new RangeError(message);
};
const slots = ['left', 'right', 'feet', 'neck', 'charm'];
const busy = (p) =>
  p.racing ||
  p.star ||
  p.muscleSuit ||
  p.quizPending ||
  p.state !== 'alive' ||
  !p.hp ||
  p.hp < 1 ||
  p.encoreHome ||
  p.fate ||
  p.stunUntil > Date.now() ||
  p.sleepUntil > Date.now();
const calm = (p) => !(Date.now() - (p.lastCombatAt || 0) < 5000);
const material = { gem: '魔法结晶', rune: '技能残页', scroll: '回城卷轴', tonic: '生命露' };
function makeItem(slot, q) {
  const key = { left: 'atk', right: 'crit', feet: 'speed', neck: 'skill', charm: 'hp' }[slot];
  const stats = { [key]: (q + 1) * ({ speed: 2, skill: 3, hp: 10 }[key] || 1) };
  const extra = ['cd', 'def', 'hp', 'crit', 'atk'].filter((x) => x !== key);
  for (let i = 0; i < Math.floor(q / 2); i++) {
    const k = extra.splice(roll(extra.length), 1)[0];
    stats[k] = (1 + roll(q)) * ({ hp: 6, def: 3 }[k] || 1);
  }
  return {
    id: uuid(),
    name: ['雾林', '星砂', '银月', '夜幕伯爵', '幻术之神'][q] + '·' + C.slots[slot],
    slot,
    q,
    stats,
    value: [60, 150, 420, 1200, 3000][q],
  };
}
function create({
  db,
  squad,
  save,
  send,
  combat,
  players,
  publicCharacter,
  driving,
  spirits,
  baseHP,
  equip,
  fashion,
  glory,
  fashionCatalog,
}) {
  db.exec(`CREATE TABLE IF NOT EXISTS veil_pack(owner TEXT,ver INTEGER,json TEXT NOT NULL,PRIMARY KEY(owner,ver));
 CREATE TABLE IF NOT EXISTS veil_exchange(id TEXT PRIMARY KEY,at INTEGER,payload TEXT);
 CREATE TABLE IF NOT EXISTS veil_ground(id TEXT PRIMARY KEY,until INTEGER,json TEXT);`);
  const load = db.prepare('SELECT json FROM veil_pack WHERE owner=? AND ver=?'),
    put = db.prepare('INSERT OR REPLACE INTO veil_pack VALUES(?,?,?)');
  const ground = new Map(
    db
      .prepare('SELECT json FROM veil_ground WHERE until>?')
      .all(Date.now())
      .map((r) => {
        let g = JSON.parse(r.json);
        return [g.id, g];
      })
  );
  const deals = new Map();
  const note = (p, text) => send(p.ws, { type: 'veilNote', text });
  function pack(p) {
    if (!p.vbag)
      p.vbag = JSON.parse(load.get(p.identityId, p.version || 1)?.json || 'null') || {
        gear: [],
        wear: {},
        skills: {},
        gem: 0,
        rune: 0,
        scroll: 0,
        tonic: 0,
      };
    let b = p.vbag;
    b.enhance ??= {};
    b.skills ??= {};
    b.manual ??= {};
    b.chests ??= {};
    // Credit verified pre-migration ranks once, only against subsequent tuition.
    if (!b.academyVersion) {
      const ranks = Object.values(b.skills).map((s) => s.lv);
      b.tuition = ranks.reduce((n, v) => n + ([0, 4000, 16000, 38000][v] || 0), 0);
      b.academyVersion = 1;
    }
    if (b.day !== day()) {
      b.day = day();
      b.done = [0, 0, 0];
      b.goals = [12 + roll(9), 2 + roll(3), 1];
      b.claimed = [];
      b.chests = {};
    }
    return b;
  }
  function level(p, slot) {
    const n = slot === 'wand' ? p.glory.plus : pack(p).enhance[slot];
    return Number.isInteger(n) ? Math.max(0, Math.min(forge.length, n)) : 0;
  }
  function equipped(p, slot) {
    if (['wand', 'hat', 'robe'].includes(slot)) return R.gearById[p[slot + 'Id']]?.slot === slot;
    return pack(p).gear.some((i) => i.slot === slot && i.id === p.vbag.wear[slot]);
  }
  function stats(p) {
    const b = pack(p),
      s = { atk: 0, def: 0, hp: 0, speed: 0, cd: 0, crit: 0, skill: 0 };
    if (here(p))
      for (const i of b.gear)
        if (b.wear[i.slot] === i.id) for (const k of Object.keys(i.stats)) s[k] += i.stats[k];
    if (here(p)) {
      for (const [slot, [stat, step]] of Object.entries(C.upgrades)) {
        if (slot !== 'wand' && equipped(p, slot)) s[stat] += level(p, slot) * step;
      }
    }
    s.speed = Math.min(s.speed, 15) + (M.relic(p, 'dash') ? 5 : 0);
    s.cd = Math.min(s.cd, 25);
    s.crit = Math.min(s.crit, 15);
    const extra = here(p) ? Math.max(0, R.clampLevel(p.level) - R.ISLAND_CAP) : 0;
    s.hp += baseHP(p) + 10 * extra;
    s.atk += extra;
    s.def += 2 * extra;
    s.atk += R.power(R.classes[p.classId], p.level, (R.gearById[p.wandId]?.atk || 0) + 2 * level(p, 'wand'));
    s.def += R.armorFor(p.level, R.gearById[p.hatId]?.def || 0);
    return s;
  }
  function recalc(p) {
    p.vstats = stats(p);
    p.maxHp = p.vstats.hp;
    p.hp = Math.min(p.hp, p.maxHp);
  }
  function store(p) {
    put.run(p.identityId, p.version || 1, JSON.stringify(pack(p)));
    save(p);
  }
  function view(p, catalog = false) {
    const b = pack(p);
    send(p.ws, {
      type: 'veilPack',
      ...(catalog && glory ? { catalog: { ...glory.catalog(p), fashions: fashionCatalog(p) } } : {}),
      b,
      gold: p.gold,
      stamps: p.glory.stamps,
      stats: stats(p),
      gear: p.gearOwned,
      looks: p.fashionOwned,
      me: publicCharacter(p),
      cosmetics: p.glory.bought,
      materials: material,
    });
  }
  // Write copies first. A rollback leaves both live characters untouched.
  function draft(p) {
    return { ...p, glory: structuredClone(p.glory), vbag: structuredClone(pack(p)) };
  }
  function apply(p, d) {
    for (const k of ['gold', 'vbag', 'glory', 'hp', 'maxHp', 'vstats']) p[k] = d[k];
  }
  function commit(p, d, extra = () => {}) {
    check(Number.isSafeInteger(d.gold) && d.gold >= 0, '金币不足');
    check(d.vbag.gear.length <= 48, '背包已满');
    recalc(d);
    db.transaction(() => {
      extra();
      store(d);
    })();
    apply(p, d);
  }
  function update(p) {
    combat(p);
    view(p);
  }
  const charge = (p, g, s = 0) => {
    check(p.gold >= g && p.glory.stamps >= s, '金币或印章不足');
    p.gold -= g;
    p.glory.stamps -= s;
  };
  const item = (b, id) => {
    let i = b.gear.find((v) => v.id === id);
    check(i, '物品已变化');
    return i;
  };
  function offer(p, m) {
    const b = pack(p),
      gold = m.gold ?? 0,
      ids = m.ids ?? [],
      qty = m.qty ?? {};
    check(Number.isSafeInteger(gold) && gold >= 0 && gold <= p.gold, '金币数量无效');
    check(Array.isArray(ids) && ids.length <= 6 && new Set(ids).size === ids.length);
    const items = ids.map((id) => {
      const i = item(b, id);
      check(!i.lock && b.wear[i.slot] !== id, '请先卸下或解锁装备');
      return i;
    });
    const goods = {};
    for (const k of Object.keys(material)) {
      const n = qty[k] ?? 0;
      check(Number.isSafeInteger(n) && n >= 0 && n <= b[k], '材料数量无效');
      if (n) goods[k] = n;
    }
    return { gold, ids, items, qty: goods };
  }
  function transfer(p, o, sign) {
    p.gold += sign * o.gold;
    check(Number.isSafeInteger(p.gold) && p.gold >= 0);
    for (const [k, v] of Object.entries(o.qty)) {
      p.vbag[k] += sign * v;
      check(Number.isSafeInteger(p.vbag[k]) && p.vbag[k] >= 0);
    }
    if (sign < 0) p.vbag.gear = p.vbag.gear.filter((i) => !o.ids.includes(i.id));
    else p.vbag.gear.push(...o.items);
  }
  const eligible = (p, q) =>
    p &&
    q &&
    p !== q &&
    p.room === q.room &&
    ['world', 'veil'].includes(p.room) &&
    [p, q].every((a) => players.get(a.identityId) === a && !busy(a) && !driving(a) && calm(a)) &&
    range(p, q) <= 5;
  function tell(t) {
    for (const [i, p] of t.p.entries())
      send(p.ws, {
        type: 'veilDeal',
        id: t.id,
        rev: t.rev,
        you: i,
        who: t.p[1 - i].name,
        offers: t.offers,
        locked: t.locked,
        confirmed: t.confirmed,
        inviting: t.inviting,
      });
  }
  function cancel(p, why = '交易取消') {
    const t = deals.get(p);
    if (!t) return;
    for (const x of t.p) {
      deals.delete(x);
      send(x.ws, { type: 'veilDeal', ended: true, text: why });
    }
  }
  function deal(p, m) {
    let t = deals.get(p);
    if (m.op === 'invite') {
      const q = players.get(m.to);
      check(eligible(p, q) && !t && !deals.has(q), '双方需要在同一大陆，相距 5 米内且脱战 5 秒');
      check(!(Date.now() < p.vInvite), '请稍后邀请');
      p.vInvite = Date.now() + 4000;
      t = {
        p: [p, q],
        id: uuid(),
        rev: 0,
        inviting: true,
        offers: [offer(p, {}), offer(q, {})],
        locked: [false, false],
        confirmed: [false, false],
        until: Date.now() + 30000,
      };
      deals.set(p, t);
      deals.set(q, t);
      view(p);
      view(q);
      return tell(t);
    }
    check(t && t.id === m.id);
    if (m.op === 'cancel' || !eligible(...t.p)) return cancel(p);
    if (m.rev !== t.rev) return tell(t);
    const i = t.p.indexOf(p);
    if (t.inviting) {
      check(i === 1 && m.op === 'accept');
      t.inviting = false;
      t.until = Date.now() + 120000;
    } else if (m.op === 'offer') {
      t.offers[i] = offer(p, m);
      t.locked.fill(false);
      t.confirmed.fill(false);
    } else if (m.op === 'lock') t.locked[i] = true;
    else if (m.op === 'confirm' && t.locked.every(Boolean)) {
      t.confirmed[i] = true;
      if (t.confirmed.every(Boolean)) {
        try {
          const ds = t.p.map(draft),
            offers = ds.map((d, j) => offer(d, t.offers[j]));
          check(
            offers.some((o) => o.gold || o.ids.length || Object.keys(o.qty).length),
            '空交易已取消'
          );
          for (let j = 0; j < 2; j++) {
            transfer(ds[j], offers[j], -1);
            transfer(ds[j], offers[1 - j], 1);
            check(ds[j].vbag.gear.length <= 48, '背包空间不足');
            recalc(ds[j]);
          }
          db.transaction(() => {
            db.prepare('INSERT INTO veil_exchange VALUES(?,?,?)').run(
              t.id,
              Date.now(),
              JSON.stringify({ participants: t.p.map((a) => a.identityId), offers })
            );
            ds.forEach(store);
          })();
          ds.forEach((d, j) => apply(t.p[j], d));
          cancel(p, '交易完成');
          t.p.forEach(update);
          return;
        } catch (e) {
          cancel(p, '交易未成交，资产未交换');
          throw e;
        }
      }
    } else return tell(t);
    t.rev++;
    tell(t);
  }
  function around(p, periodic = false) {
    const near = [...players.values()]
      .filter((q) => q !== p && q.room === p.room && range(p, q) <= 5)
      .map((q) => ({ id: q.identityId, name: q.name }));
    const drops = [...ground.values()]
      .filter((g) => g.room === p.room && range(p, g) < 30 && g.until > Date.now())
      .map((g) => ({
        id: g.id,
        x: g.x,
        z: g.z,
        label: g.label,
        wild: g.wild,
        slot: g.wild === 'gear' ? g.o.items[0].slot : undefined,
        q: g.wild === 'gear' ? g.o.items[0].q : undefined,
        value: g.wild === 'coin' ? g.o.gold : undefined,
        locked: !squad.allowed(p, g.owner, g.unlock),
        unlock: g.unlock,
        d: Math.ceil(range(p, g)),
      }));
    // Skip unchanged nearby lists. In particular, a mainland kill must not refresh the island's bag.
    const key = JSON.stringify([p.room, near, drops.map((g) => [g.id, g.locked, g.d])]);
    if (periodic && key === p.vNearbyKey) return;
    p.vNearbyKey = key;
    send(p.ws, { type: 'veilNear', near, drops });
  }
  function groundAction(p, m, d, reach = 2.1) {
    if (m.op === 'drop') {
      const o = offer(p, m);
      check(o.gold || o.ids.length || Object.keys(o.qty).length);
      check(
        [...ground.values()].filter((g) => !g.wild).length < 256 &&
          [...ground.values()].filter((g) => !g.wild && g.owner === p.identityId).length < 12,
        '地面物品过多'
      );
      transfer(d, o, -1);
      const label = [
        ...o.items.map((i) => i.name),
        ...Object.keys(o.qty).map((k) => material[k] + '×' + o.qty[k]),
        o.gold ? o.gold + ' 金' : '',
      ]
        .filter(Boolean)
        .join(' / ');
      const g = {
        id: uuid(),
        owner: p.identityId,
        x: p.x,
        z: p.z,
        room: p.room,
        until: Date.now() + 180000,
        unlock: Date.now() + PROTECT,
        o,
        label,
      };
      commit(p, d, () =>
        db.prepare('INSERT INTO veil_ground VALUES(?,?,?)').run(g.id, g.until, JSON.stringify(g))
      );
      ground.set(g.id, g);
    } else {
      const g = ground.get(m.id);
      check(
        g && g.room === p.room && range(p, g) <= (g.wild ? reach : 3) && g.until > Date.now(),
        '请靠近地上物品'
      );
      check(squad.allowed(p, g.owner, g.unlock), '物品保护中');
      transfer(d, g.o, 1);
      commit(p, d, () => check(db.prepare('DELETE FROM veil_ground WHERE id=?').run(g.id).changes === 1));
      ground.delete(g.id);
      if (g.wild === 'gear' && g.o.items[0]?.relic)
        for (const q of players.values())
          send(q.ws, { type: 'veilNote', text: p.name + ' 获得了暗金【' + g.o.items[0].name + '】' });

      if (g.wild) send(p.ws, { type: 'veilPicked', kind: g.wild, id: g.id, label: g.label });
      for (const q of players.values()) if (q !== p && q.room === g.room && range(q, g) < 32) around(q);
    }
    around(p);
    update(p);
  }

  // One physical pile per kill. Larger rewards are grouped by denomination.
  function scatter(m, killer, loot, equipment = []) {
    const t = Date.now(),
      items = [];
    let remaining = loot.gold;
    for (const denom of [100, 50, 10]) {
      const count = Math.floor(remaining / denom);
      if (count)
        items.push({
          gold: count * denom,
          qty: {},
          label: denom + ' 金币' + (count > 1 ? ' ×' + count : ''),
        });
      remaining %= denom;
    }
    if (loot.tonic) items.push({ gold: 0, qty: { tonic: 1 }, label: '生命露 ×1' });
    for (const { owner, item } of equipment)
      items.push({ owner, item, gold: 0, qty: {}, label: C.quality[item.q] + ' · ' + item.name });
    const drops = items.map(({ gold, qty, label, owner, item }, i) => {
      const angle = (i * 2 * Math.PI) / items.length + m.id;
      const radius = item ? 2.35 + Math.floor(i / 8) * 1.5 : 1.45;
      const x = m.x + radius * Math.sin(angle),
        z = m.z + radius * Math.cos(angle);
      return {
        id: uuid(),
        owner: owner || killer.identityId,
        room: 'veil',
        wild: item ? 'gear' : gold ? 'coin' : 'tonic',
        label,
        x: C.free(x, z) ? x : m.x,
        z: C.free(x, z) ? z : m.z,
        unlock: t + PROTECT,
        until: t + 120000,
        o: { gold, qty, ids: item ? [item.id] : [], items: item ? [item] : [] },
      };
    });
    db.transaction(() => {
      for (const g of drops) insertGround.run(g.id, g.until, JSON.stringify(g));
    })();
    for (const g of drops) ground.set(g.id, g);
    for (const p of players.values()) if (here(p) && range(p, m) < 32) around(p);
  }
  // Pets travel first. Recheck the card, distance and team at arrival.
  function fetchSupplies(p, t) {
    const card = p.pets?.active,
      e = p.pets?.pets?.[card];
    if (!e?.n || p.vDown || busy(p) || deals.has(p)) {
      p.vFetch = null;
      return;
    }
    if (p.vFetchAt > t) return;
    const { reach } = R.companion(card, e.xp);
    const available = (g) =>
      g?.room === 'veil' &&
      (g.wild === 'coin' || g.wild === 'tonic') &&
      g.until > t &&
      squad.allowed(p, g.owner, g.unlock) &&
      range(p, g) <= reach &&
      [0.25, 0.5, 0.75].every((k) => C.free(p.x + (g.x - p.x) * k, p.z + (g.z - p.z) * k));
    if (p.vFetch) {
      const f = p.vFetch,
        g = ground.get(f.id);
      p.vFetch = null;
      p.vFetchAt = t + 350;
      if (f.card === card && available(g)) groundAction(p, { op: 'take', id: g.id }, draft(p), reach);
      return;
    }
    p.vFetchAt = t + 300;
    let best;
    for (const g of ground.values()) if (available(g) && (!best || range(p, g) < range(p, best))) best = g;
    if (!best) return;
    const ms = Math.round(220 + range(p, best) * 80);
    p.vFetch = { id: best.id, card };
    p.vFetchAt = t + ms;
    for (const q of players.values())
      if (here(q) && range(p, q) <= 40)
        send(q.ws, { type: 'veilFetch', from: p.identityId, x: best.x, z: best.z, ms });
  }
  const insertGround = db.prepare('INSERT INTO veil_ground VALUES(?,?,?)');
  const fight = require('./veil-battle')({
    squad,
    players,
    pack,
    store,
    view,
    send,
    note,
    here,
    recalc,
    scatter,
    makeItem,
    slots,
  });
  function travel(p, enter) {
    check(!busy(p) && !driving(p) && calm(p) && !p.vrecall, '下车并脱战 5 秒后再传送');
    if (enter)
      check(p.room === 'world' && range(p, C.gate) <= 5 && p.level >= 10, '到城堡后山传送门，10 级开放');
    else check(here(p) && C.safe(p), '回幻术小镇后才能返岛');
    const d = draft(p);
    Object.assign(d, {
      room: enter ? 'veil' : 'world',
      hall: enter,
      x: enter ? 0 : C.gate.x,
      z: enter ? 4 : C.gate.z + 3,
      y: 0,
      rot: Math.PI,
      moving: false,
    });
    if (enter && !d.vbag.arrived) {
      d.vbag.arrived = true;
      d.vbag.scroll += 3;
      d.glory.stamps += 5;
    }
    recalc(d);
    db.transaction(() => store(d))();
    spirits.delete(p.identityId);
    Object.assign(p, d, {
      combatEpoch: (p.combatEpoch || 0) + 1,
      forcedBoost: false,
      fore: 0,
      forced: 0,
      guard: 0,
      guardUntil: 0,
      foretold: false,
      foretold: false,
      flipUntil: 0,
      petFlight: null,
      petAssist: null,
      petFocus: null,
      petCounter: null,
    });
    fight.detach(p);
    squad.depart(p);
    send(p.ws, { type: 'veilTravel', enter });
  }
  function handle(p, m) {
    try {
      if (!p || players.get(p.identityId) !== p) return;
      if (!['world', 'veil'].includes(p.room)) {
        if (!['hall', 'theater'].includes(p.room)) return;
        if (m.op === 'get') return view(p, true);
        if (!['base', 'fashion'].includes(m.op)) return note(p, '此操作需要回到室外');
      }
      const op = m.op;
      if (op === 'cancel') return deal(p, m);
      if (op === 'get') {
        view(p, true);
        around(p);
        if (deals.has(p)) tell(deals.get(p));
        return;
      }
      check(!busy(p) && !driving(p), '当前无法操作');
      if (['invite', 'accept', 'offer', 'lock', 'confirm'].includes(op)) return deal(p, m);
      if (here(p) && ['move', 'hit', 'skill', 'potion'].includes(op)) return fight.act(p, m);
      check(!deals.has(p), '交易中，请先取消交易');
      if (op === 'travel') return travel(p, !here(p));
      if (op === 'appearance') {
        check(calm(p), '需要脱战 5 秒');
        check(['buy', 'wear', 'clear'].includes(m.action));
        if (m.action === 'buy') check(!here(p), '请到主岛魔术服饰店或英灵祭坛兑换');
        glory.handle(p, { action: m.action, id: m.id, slot: m.slot });
        return view(p, true);
      }
      if (op === 'buyFashion') {
        check(!here(p), '请到主岛奥莱魔术服饰店购买');
        fashion(p.session, { type: 'buyFashion', fashionId: m.id });
        return view(p, true);
      }
      if (op === 'base' || op === 'fashion') {
        if (here(p)) check(calm(p), '需要脱战 5 秒');
        if (op === 'base') equip(p.session, { slot: m.slot, itemId: m.id });
        else fashion(p.session, { fashionId: m.id });
        recalc(p);
        save(p);
        combat(p);
        view(p, true);
        return;
      }
      const d = draft(p),
        b = d.vbag;
      if (op === 'manual') {
        check(
          m.id === (p.classId === 'card' ? 'forced' : p.classId === 'mentalist' ? 'foretell' : null) &&
            typeof m.id === 'string' &&
            typeof m.manual === 'boolean'
        );
        b.manual[m.id] = m.manual;
        commit(p, d);
        view(p);
        return note(p, m.manual ? '已切换为手动' : '已开启自动');
      }
      if (op === 'chest') {
        check(here(p) && Number.isInteger(m.k) && b.chests[m.k]?.id === m.id, '请重新选择今日的宝箱');
        const award = M.chest(d, m.k, m.pick, makeItem);
        commit(p, d);
        update(p);
        return note(p, '宝箱获得 ' + award);
      }
      if (op === 'upgrade') {
        check(p.level >= 10 && (b.arrived || here(p)), '10 级到达幻术大陆后解锁');
        check(calm(p), '需要脱战 5 秒');
        check(
          (m.id === 'basic' && m.path === 0) ||
            (R.skills[p.classId].some((s) => s.id === m.id) && [0, 1].includes(m.path))
        );
        const old = b.skills[m.id],
          swap = old && old.path !== m.path;
        check((old?.lv || 0) === m.lv && (old?.path ?? -1) === m.old, '技能已变化');
        check(swap || m.lv < 3, '已经满级');
        const [g, s, runes] = C.prices[swap ? 3 : m.lv],
          credit = swap ? 0 : Math.min(g, b.tuition || 0);
        check(b.rune >= runes, '还需集齐 ' + runes + ' 张技能残页');
        charge(d, g - credit, s);
        b.rune -= runes;
        b.tuition = (b.tuition || 0) - credit;
        b.skills[m.id] = { path: m.path, lv: swap ? m.lv : m.lv + 1 };
        commit(p, d);
        update(p);
        return note(p, swap ? '重修成功，保留星级' : '技能已升至 ' + (m.lv + 1) + ' 星');
      }
      if (op === 'enhance') {
        const slot = m.slot;
        check(typeof slot === 'string' && Object.hasOwn(C.upgrades, slot));
        check(here(p) || slot === 'wand', '主岛只能强化武器');
        check(calm(p), '需要脱战 5 秒');
        if (here(p))
          check(
            C.houses.some((h) => h.role === 'forge' && Math.hypot(h.nx - p.x, h.nz - p.z) <= 5),
            '请靠近幻术大陆铁匠铺'
          );
        else check(glory.catalog(p).smith, '请到培根魔术或魔术服饰店强化');
        check(slot === 'wand' || equipped(p, slot), '请先穿戴该部位装备');
        const lv = level(p, slot);
        check(lv === m.level, '强化等级已变化，请重新确认');
        check(lv < forge.length, '该部位已满级');
        charge(d, ...forge[lv]);
        if (slot === 'wand') d.glory.plus = lv + 1;
        else b.enhance[slot] = lv + 1;
        commit(p, d);
        combat(p);
        view(p, true);
        return note(p, C.slots[slot] + '已强化至 +' + (lv + 1));
      }
      if (op === 'drop' || op === 'take') {
        if (op === 'drop' || !ground.get(m.id)?.wild) check(calm(p), '需要脱战 5 秒');
        return groundAction(p, m, d);
      }
      if (op === 'wear' || op === 'pin') {
        const i = item(b, m.id);
        if (op === 'pin') i.lock = !i.lock;
        else {
          check(calm(p), '需要脱战 5 秒');
          if (i.relic && b.wear[i.slot] !== i.id) {
            const job = C.relics[i.relic][2];
            check(!job || job === p.classId, '当前职业无法佩戴，可交易给队友');
            check(
              b.gear.filter((a) => a.relic && a.slot !== i.slot && b.wear[a.slot] === a.id).length < 2,
              '最多同时穿戴两件暗金'
            );
          }
          b.wear[i.slot] = b.wear[i.slot] === i.id ? '' : i.id;
        }
      } else {
        check(here(p), '请前往幻术大陆');
        const near = (role) =>
          check(
            C.houses.some((h) => h.role === role && Math.hypot(h.nx - p.x, h.nz - p.z) <= 5),
            '请靠近对应的商人'
          );
        if (op === 'recall') {
          check(b.scroll > 0 && !p.vrecall, '需要回城卷轴，或已经在回城');
          b.scroll--;
          commit(p, d);
          update(p);
          p.vrecall = Date.now() + 3000;
          return note(p, '正在回城 · 受击会中断');
        }
        if (op === 'style') {
          near('shop');
          check(['archmage', 'aurora'].includes(m.id));
          const slot = m.id === 'archmage' ? 'title' : 'ring';
          if (m.buy) check(!d.glory.bought.includes(m.id), '已经兑换过了');
          if (!d.glory.bought.includes(m.id)) {
            charge(d, 0, m.id === 'archmage' ? 60 : 40);
            d.glory.bought.push(m.id);
          }
          d.glory[slot] = d.glory[slot] === m.id ? '' : m.id;
        } else if (op === 'buy') {
          near('shop');
          check(['tonic', 'scroll', 'rune'].includes(m.id));
          charge(d, ...{ tonic: [120], scroll: [300], rune: [1500, 5] }[m.id]);
          b[m.id]++;
        } else if (op === 'heal') {
          near('heal');
          d.hp = d.maxHp;
        } else if (op === 'claim') {
          near('quest');
          const n = m.n;
          check(
            [0, 1, 2].includes(n) && !b.claimed.includes(n) && b.done[n] >= b.goals[n],
            '悬赏尚未完成或已经领过'
          );
          b.claimed.push(n);
          d.gold += 1000 * (n + 1);
          d.glory.stamps += n + 1;
          b.gem += n + 1;
          if (b.claimed.length === 3) b.rune++;
        } else if (op === 'craft') {
          near('forge');
          check(slots.includes(m.slot) && [2, 3, 4].includes(m.q));
          let n = m.q - 1;
          check(b.gem >= n * 10, '结晶不足');
          charge(d, n * 5000, n * 10);
          b.gem -= n * 10;
          b.gear.push(makeItem(m.slot, m.q));
        } else if (op === 'sellMat') {
          near('sell');
          check(Object.hasOwn(material, m.id) && b[m.id] > 0);
          b[m.id]--;
          d.gold += { scroll: 60, tonic: 30, gem: 50, rune: 300 }[m.id];
        } else {
          check(['sell', 'salvage', 'reroll'].includes(op));
          near(op === 'sell' ? 'sell' : 'forge');
          const o = offer(d, { ids: m.ids });
          check(o.ids.length > 0);
          if (op === 'reroll') {
            const i = o.items[0];
            check(i.q >= 2 && o.items.length === 1, '仅稀有及以上可重铸');
            charge(d, 2000, 5);
            i.stats = makeItem(i.slot, Math.min(4, i.q)).stats;
          } else {
            transfer(d, o, -1);
            for (const i of o.items)
              if (op === 'sell') d.gold += i.value;
              else b.gem += 1 + i.q;
          }
        }
      }
      commit(p, d);
      if (op === 'style') {
        combat(p);
        view(p, true);
      } else update(p);
      note(p, '已保存');
    } catch (e) {
      if (!(e instanceof RangeError)) console.error('veil', e);
      note(p, e instanceof RangeError ? e.message : '本次操作未完成');
      view(p);
    }
  }
  let last = 0,
    prune = 0;
  function tick() {
    const t = Date.now();
    fight.tick(t);
    for (const p of players.values())
      if (here(p) && (p.vFetch || (ground.size && p.pets?.active))) fetchSupplies(p, t);
    if (t - last < 1000) return;
    last = t;
    if (t > prune) {
      prune = t + 60000;
      db.prepare('DELETE FROM veil_ground WHERE until<=?').run(t);
    }
    for (const [p, d] of deals) if (t >= d.until || !eligible(...d.p)) cancel(p);
    for (const [k, g] of ground) if (g.until <= t) ground.delete(k);
    for (const p of players.values())
      if ((ground.size || p.vGround) && (here(p) || p.room === 'world')) {
        around(p, true);
        p.vGround = ground.size;
      }
  }
  db.prepare('DELETE FROM veil_ground WHERE until<=?').run(Date.now());
  return {
    handle,
    here,
    trading: (p) => deals.has(p),
    tick,
    attach(p) {
      pack(p);
      if (here(p)) {
        recalc(p);
        p.vMoved = Date.now();
        p.hall = true;
      }
    },
    detach(p) {
      cancel(p);
      fight.detach(p);
    },
    near: around,
  };
}
module.exports = { create, makeItem };
