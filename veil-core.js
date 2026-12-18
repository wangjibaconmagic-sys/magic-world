'use strict';
(function () {
  const gate = { x: -168, z: -111 };
  const zones = [
    ['幻术小镇', 0, 0],
    ['迷雾草原', 95, 0],
    ['远古石碑', 0, -108],
    ['幽灵港口', -136, 132],
    ['亡魂洞穴', 55, 188],
    ['精灵遗迹', -216, -36],
  ].map(([name, x, z], id) => ({ id, name, x, z }));
  const frontiers = [
    { name: '霜晶岗哨', x: 226, z: -225 },
    { name: '赤砂营地', x: 244, z: 192 },
    { name: '暗潮礁岸', x: -239, z: 235 },
    { name: '暮影哨塔', x: -185, z: -244 },
  ];
  const structures = [
    ['魔法学院', -11, -13, 'spire', 'skill'],
    ['冒险者公会', 11, -13, 'hall', 'quest'],
    ['铁匠铺', -13, 0, 'forge', 'forge'],
    ['神秘商店', 13, 0, 'shop', 'shop'],
    ['交易所', -11, 13, 'hall', 'sell'],
    ['月桂酒馆', 11, 13, 'inn', 'heal'],
    ['星辉教堂', -27, 6, 'church', 'heal'],
    ['传送塔', 27, -6, 'spire', 'exit'],
  ];
  for (let i = 0; i < 4; i++)
    for (let side of [-1, 1]) {
      structures.push(['', side * [-27, -26, -13, -5][i], [-10, -24, -27, -26][i], i % 2 ? 'loft' : 'home']);
      structures.push(['', side * [27, 26, 13, 5][i], [10, 24, 27, 26][i], i % 2 ? 'home' : 'loft']);
    }
  const houses = structures.map(([name, x, z, kind, role], i) => {
    const angle = Math.abs(x) > Math.abs(z) ? (-Math.sign(x) * Math.PI) / 2 : z > 0 ? Math.PI : 0;
    return {
      name,
      x,
      z,
      kind,
      role,
      i,
      angle,
      nx: Math.round(x + 5 * Math.sin(angle)),
      nz: Math.round(z + 5 * Math.cos(angle)),
    };
  });
  const walls = houses.map((b) => [b.x, b.z, 3.45, 3.45]);
  for (const s of [-1, 1])
    for (const t of [-1, 1]) walls.push([s * 36, t * 21, 0.7, 15], [s * 21, t * 36, 15, 0.7]);
  function height(x, z) {
    const fade = Math.min(1, Math.max(0, (Math.max(Math.abs(x), Math.abs(z)) - 40) / 32));
    return fade * (1.55 * Math.sin(x * 0.045) * Math.cos(z * 0.056) + 1.2 * Math.sin((x + z) * 0.029));
  }
  const safe = (p) => Math.max(Math.abs(p.x), Math.abs(p.z)) < 40;
  function free(x, z) {
    return (
      Math.max(Math.abs(x), Math.abs(z)) < 316 &&
      (Math.max(Math.abs(x), Math.abs(z)) > 38 ||
        !walls.some(([a, b, w, d]) => Math.abs(a - x) < w + 0.42 && Math.abs(b - z) < d + 0.42))
    );
  }
  const slots = {
    hat: '帽子',
    neck: '项链',
    charm: '护符',
    wand: '武器',
    robe: '衣服',
    left: '左戒',
    right: '右戒',
    feet: '靴子',
  };
  const stats = {
    atk: '攻击',
    def: '护甲',
    hp: '生命',
    skill: '技能%',
    crit: '暴击%',
    cd: '冷却%',
    speed: '移速%',
  };
  const paths = {
    basic: ['普攻强化 · 每星 +5%'],
    fan: ['千手开扇 · 周身扫击', '刀锋开扇 · 三段流血'],
    pull: ['群体拉牌 · 至多五只', '暴力拉牌 · 拉回并眩晕'],
    forced: ['绝对强选 · 最高四倍', '连续强选 · 最多三次双倍'],
    doubleFlip: ['超级双翻 · 提高概率', '极速双翻 · 双翻加攻速'],
    dove: ['连环出鸽 · 增加弹射', '白鸽风暴 · 直线穿透'],
    bonfire: ['地狱之火 · 范围与时长', '爆裂之火 · 结束时爆炸'],
    snowfall: ['暴风雪 · 大范围减速', '绝对零度 · 范围冰冻'],
    ribbon: ['守护彩带 · 护盾加厚', '爆裂彩带 · 破盾反击'],
    foretell: ['双重预言 · 连闪两次', '反向预言 · 闪避反伤'],
    hypnosis: ['集体催眠 · 范围混乱', '深度催眠 · 强化策反'],
    suggestion: ['群体暗示 · 周围友方回血', '强力暗示 · 自疗最高35%'],
    summon: ['火灵 · 范围灼烧', '水灵 · 减速并治疗'],
  };
  const prices = [
    [1000, 1, 0],
    [3000, 3, 1],
    [8000, 6, 2],
    [2000, 0, 0],
  ];
  // Stable IDs persist on traded equipment. One roll per item, effects never stack.
  const relics = {
    echo: ['千手之戒', 'left', 'card', '开扇有机会额外扫击一次', 25],
    joker: ['赌徒之戒', 'right', 'card', '双翻有机会变为三倍', 20],
    destiny: ['命运项链', 'neck', 'card', '强选冷却减少 3 秒'],
    blood: ['血色护符', 'charm', 'card', '普攻吸血 +5%'],
    flock: ['鸽王之戒', 'left', 'stage', '出鸽有机会追加两只小鸽', 25],
    phoenix: ['凤凰项链', 'neck', 'stage', '吞火延长 2 秒'],
    ice: ['冰雪之戒', 'right', 'stage', '有机会追加半伤雪花纸', 25],
    mirror: ['魔镜护符', 'charm', 'stage', '彩带生效时技能伤害 +20%'],
    twins: ['双生灵魂', 'neck', 'mentalist', '通灵同时出火灵与水灵，各发挥 70%'],
    life: ['生命之链', 'neck', 'mentalist', '暗示后每秒再恢复 2%，持续 5 秒'],
    oracle: ['预言者之戒', 'left', 'mentalist', '预言闪避恢复 5% 生命'],
    dream: ['梦境护符', 'charm', 'mentalist', '混乱结束后减速 3 秒'],
    luck: ['幸运兔脚', 'charm', '', '提高普通怪与精英掉装率，稀有以上品质几率提升'],
    greed: ['贪婪之戒', 'right', '', '参与击杀的地面金币 +10%，全队最多一次'],
    dash: ['幻影之靴', 'feet', '', '额外移速 +5%，移动留下残影'],
    rebirth: ['不死鸟项链', 'neck', '', '倒地时恢复 35% 生命，冷却 10 分钟'],
  };
  const hunts = [
    ['echo', 'joker'],
    ['mirror', 'oracle'],
    ['twins', 'life'],
    ['blood', 'rebirth'],
    ['destiny', 'dream'],
    ['ice', 'oracle'],
    ['phoenix', 'flock'],
    ['luck', 'greed'],
    ['dash', 'rebirth'],
  ];
  const talents = {
    card: '手法 · 攻速 +20% / 移速 +10% / 普攻吸血 3%',
    stage: '谢幕 · 击杀怪物 20% 触发 3 米烟花，伤害 80%',
    mentalist: '共鸣 · 每 5 秒为自己和 10 米内队友恢复 1%，不叠加',
  };
  const growth = {
    basic: ['普攻伤害 +5% / +10% / +15% · 满星增强弹道'],
    fan: ['周身 204 / 218 / 232%', '三次流血，每次 24 / 34 / 44%'],
    pull: ['拉 3 / 4 / 5 个目标', '眩晕 1 / 1.5 / 2 秒'],
    forced: ['下次普攻 3.33 / 3.67 / 4 倍', '1 / 2 / 3 次，分别 2.4 / 2.2 / 2 倍'],
    doubleFlip: ['双翻概率 35 / 40 / 45%', '双翻后攻速 +15 / 25 / 35%'],
    dove: ['弹射 4 / 5 / 5 次，满星弹射 90% 且距离 9 米', '宽 3 / 4 / 5 米，伤害 130 / 145 / 160%'],
    bonfire: ['半径 +0.7 / 1.4 / 2.1 米，持续 +1 / 2 / 3 秒', '结束爆炸 60 / 120 / 180%'],
    snowfall: ['半径 +1 / 2 / 3 米，减速 +1 / 2 / 3 秒', '冻结 0.7 / 1.4 / 2.1 秒'],
    ribbon: ['吸收 42 / 49 / 55% 最大生命', '破盾击退小怪，伤害 80 / 120 / 160%'],
    foretell: ['闪避两次，冷却 -5 / 10 / 15%', '反弹 30 / 60 / 90%'],
    hypnosis: ['最多混乱 2 / 3 / 5 只', '持续 6 / 7 / 8 秒，怪物攻击 +20 / 40 / 60%'],
    suggestion: ['10 / 12 / 14 米内队友恢复 16 / 18 / 20%', '自身恢复约 24 / 29 / 35%'],
    summon: ['火灵追加两次 18 / 36 / 54% 灼烧', '水灵减速 1.3 秒并恢复 4 / 6 / 8 生命'],
  };
  const monsters = ['Goblin', 'Gremlin', 'GiantToad', 'Orc', 'OrcArcher', 'StoneGolem', 'OrcCaptain'];
  const quality = ['普通', '精良', '稀有', '史诗', '传说', '暗金'];
  // Slot levels stay with the character when an item is replaced or traded.
  const upgrades = {
    wand: ['atk', 2],
    hat: ['def', 2],
    robe: ['hp', 10],
    left: ['atk', 1],
    right: ['crit', 1],
    feet: ['speed', 1],
    neck: ['skill', 1],
    charm: ['hp', 6],
  };
  // Some flying rigs list Death first and have no Walk or Run clip.
  function monsterMotion(clips) {
    return clips.find((a) => /walk|run/i.test(a.name)) || clips.find((a) => /idle/i.test(a.name));
  }
  function monsterScale(span, rank) {
    const h = Math.max(0.1, span.y);
    // Wide poses should stay readable without turning stone golems into miniatures.
    return rank ? 1.75 / h : Math.max(1.15 / h, Math.min(1.75 / h, 1.95 / Math.max(span.x, span.z, 0.1)));
  }
  const core = {
    monsterMotion,
    monsterScale,
    upgrades,
    frontiers,
    gate,
    zones,
    houses,
    walls,
    height,
    free,
    safe,
    slots,
    stats,
    paths,
    prices,
    relics,
    hunts,
    talents,
    growth,
    monsters,
    quality,
  };
  if (typeof module !== 'undefined') module.exports = core;
  else globalThis.Veil = core;
})();
