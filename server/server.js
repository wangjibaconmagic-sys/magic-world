'use strict';
/*
 * 魔术世界独立游戏服务器
 * - HTTP: 提供 index.html / preview.png / /health
 * - WebSocket: 公共世界同步、战斗与经济结算
 * - SQLite: 角色与拾取物存档
 *
 * 客户端仍负责移动预测、弹道画面与 3D 特效；服务器不信任客户端的
 * 金币、血量、装备状态，商店、拾取、命中、死亡、掉落均由服务器结算。
 */
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { WebSocketServer } = require('ws');
const Database = require('better-sqlite3');

const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT || 8000);
const HOST = process.env.HOST || '127.0.0.1';
const DB_PATH = process.env.MAGIC_DB_PATH || path.join(ROOT, 'data', 'magic-world.sqlite');
const WORLD_R = 360; // 扩到 360m，给北侧机场跑道和进近线路留空间
const SNAPSHOT_MS = 100;
const NEARBY_RANGE = 110;
const SHOP_FRONT = { x: 10, z: 69 };
const SHOP_RADIUS = 4.5;
const RENAME_CARD_PRICE = 100; // 培根魔术店改名卡价格（金币）
const RENAME_RESERVED = new Set(['造梦工厂', '管理员', '系统管理员', '魔术世界官方', '小巫师']);
const FOUNTAIN_HEAL_R = 8;          // 喷泉池边回血范围 (池子障碍半径 5, 站边上即可)
// 出生点/喷泉安全区：区内玩家不受任何伤害，反派不能进入；奥莱不设禁斗。
// 奥莱医院（东端）：奥莱内死亡在此复活，护士从这里出诊治疗奥莱受伤玩家。
const HOSPITAL = { x: 50, z: 74, doorX: 50, doorZ: 69.5, spawn: { x: 50, z: 66, rot: Math.PI } };
const FOUNTAIN_HEAL_PER_SEC = 6;    // 泉边回血速度
const HOSPITAL_HEAL = { x: 50, z: 69.5, r: 10, perSec: 10 }; // 奥莱医院门口治疗区：站在医院前自动回血

const Rules=require('../combat.js');
const {partyOffset,partyPoint,partyStage,partyThief,qingdaoPoint}=Rules;
const [stageX,stageZ]=partyStage;
const Master=require('./mastery');
const Battle=require('./battle.js');
const {classes:CLASSES,inSafeZone,sightBlocked,SIGHT_BLOCKERS}=Rules;
// 魔术服饰店装备（奥莱街）：带属性 + 改变外观；死亡不掉。
const GEAR = Rules.gearById, GEAR_LIST = Rules.gear;
// 特殊技能：每个角色可"拥有"多个独立技能，各自冷却；独立于职业 Q 技能。
// taunt（嘲讽）：15 米内男性定身 5 秒，并掉 20% 最大生命；喊「没人管你叫老公」，CD 5 秒。
// aforce（啊Force）：买过啊Force教学的人自动拥有；15 米内所有角色定身 5 秒、无伤害；被定住的人自动说「之前没这么多啊」，CD 20 秒。
const SPECIAL_SKILLS = {
  taunt:  { id: 'taunt',  name: '嘲讽',    cd: 5000,  range: 15, stunMs: 5000, pct: 0.2, shout: '没人管你叫老公' },
  aforce: { id: 'aforce', name: '啊Force', cd: 20000, range: 15, stunMs: 5000, pct: 0,   shout: '之前没这么多啊', victimLine: '之前没这么多啊' },
  muscle: { id: 'muscle', name: '穿肌肉装', cd: 1000, range: 0, stunMs: 0, pct: 0, shout: '' },
};
function parseSpecialSkills(v) {
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { v = v.split(',').map(id=>id.trim()); }
  }
  const arr = Array.isArray(v) ? v : [];
  return [...new Set(arr.filter(id => own(SPECIAL_SKILLS, id)))];
}
// ===== 牌灵馆（宠物系统）：52 张牌灵，花色定阶、点数定品质；规则移植自贡献者 rules.js，随机由服务端产生 =====
const Companions=require('./companions.js');
const PET_SUITS = [['D', '方块', '♦', '四', '折纸犬', 3], ['C', '梅花', '♣', '三', '四叶猫', 5], ['H', '红心', '♥', '二', '绒尾狐', 8], ['S', '黑桃', '♠', '一', '礼帽兔', 10]];
const PET_RANKS=Rules.petRanks;
const PET_IDS = PET_SUITS.flatMap(s => PET_RANKS.map(r => s[0] + r));
const PET_STEPS=Rules.petSteps;
const PET_DROP_RATE = { rabbit: .15, dove: .2, box: .3, usher: .5 };
function freshPets() { return { pets: {}, active: '', mode:'passive', vsPlayers:false, food: 0, candyDry: 0, boxes: 0, shards: 0, low: 0, red: 0, dry: 0, first: false, boss: false, assisted: false, revision: 0 }; }
function normalizePets(v) {
  let raw = v;
  if (typeof raw === 'string') { try { raw = JSON.parse(raw || '{}'); } catch { raw = {}; } }
  const st = { ...freshPets(), ...(raw && typeof raw === 'object' ? raw : {}) };
  st.mode=Companions.modes.includes(st.mode)?st.mode:'passive';
  st.vsPlayers=st.vsPlayers===true;
  st.candyDry=clamp(Math.floor(Number(st.candyDry)||0),0,Companions.candyLimit-1);
  st.pets = {};
  for (const id of PET_IDS) {
    const e = raw?.pets?.[id];
    if (e && e.n > 0) st.pets[id] = { n: Math.floor(e.n) || 0, xp: Math.min(70, Math.max(0, Math.floor(e.xp || 0))), lock: !!e.lock, pet: !!e.pet,
      bond:clamp(Math.floor(e.bond||0),0,100),careAt:Number(e.careAt)||0,
      gains:{...e.gains},walk:clamp(Number(e.walk)||0,0,100) };
  }
  if (!st.pets[st.active]?.n) st.active = '';
  for (const k of ['food', 'boxes', 'shards', 'low', 'red', 'dry', 'revision']) st[k] = Math.max(0, Math.floor(st[k] || 0));
  for (const k of ['first', 'boss', 'assisted']) st[k] = !!st[k];
  return st;
}
function petInfo(id, xp = 0) {
  const i = PET_IDS.indexOf(id);
  if (i < 0) return null;
  const t = (i / 13) | 0, suit = PET_SUITS[t];
  const level = PET_STEPS.filter(v => xp >= v).length;
  return { id, i, t, suitKey: suit[0], suitName: suit[1], symbol: suit[2], tier: suit[3], animal: suit[4], value: suit[5], rank: id.slice(1), level, next: PET_STEPS[level] ?? null, title: suit[1] + id.slice(1) };
}
function petRoll(st, exchange) {
  const u = Math.random();
  let t;
  if (exchange) t = (st.red >= 3 || u < .25) ? 3 : 2;
  else t = st.low >= 4 ? (u < .25 ? 3 : 2) : u < .05 ? 3 : u < .20 ? 2 : u < .50 ? 1 : 0;
  let list = PET_IDS.slice(13 * t, 13 * t + 13);
  if (exchange) { const missing = list.filter(k => !st.pets[k]?.n); if (missing.length) list = missing; }
  return list[(Math.random() * list.length) | 0];
}
function petGive(st, id) {
  const x = petInfo(id);
  const p = st.pets[id] ?? { n: 0, xp: 0, lock: x.t === 3, pet: false,bond:0,careAt:0,walk:0,gains:{} };
  if (!p.n && x.t === 3) p.lock = true;
  p.n++; st.pets[id] = p;
}
function petDropApply(st, mob) {
  let box=false;
  if (mob === 'shadow') {
    box=!st.boss;
    st.boss=true;
  } else if(Object.hasOwn(PET_DROP_RATE,mob)){
    box=!st.first || st.dry>=5 || Math.random()<PET_DROP_RATE[mob];
    st.first=true;
    st.dry=box?0:st.dry+1;
  } else return {box:false,candy:false};
  if(box)st.boxes++;
  const candy=Companions.rollCandy(st);
  st.revision++;
  return {box,candy};
}
// 肌肉装特殊技能：当前只有「大寿本寿小云朵朵」（胖虎本人）登录自动拥有，之后可给其他人授予同一技能。
// 寿星账号（换号后新旧都认）：旧「大寿本寿小云朵朵」+ 新「大寿本寿」
const MUSCLE_SUIT_OWNERS = new Set([
  'ad1ca52a-4fdc-44c6-b308-8b295bc63fc1',
  process.env.MUSCLE_SUIT_OWNER_2 || 'e6b71360-5863-4b79-ae53-da0dece3cab0',
]);
const CLOTH_FRONT = { x: -14, z: 69 };
// 资深硬币玩家：用金币换银币（行走/摩根）。银币是背包资产，死亡只掉金币、不掉银币。
const COIN_TRADER = { id: 'coin-player', name: '资深硬币玩家', x: 24, z: 69, range: 5.5 };
const SILVER_COINS = {
  walking: { id: 'walking', name: '行走', fullName: '行走自由女神半美元', basePrice: 400, img: '/walking-coin.jpg', desc: '自由女神全身走向旭日，1916–1947 年半美元。' },
  morgan: { id: 'morgan', name: '摩根', fullName: '摩根银元', basePrice: 2000, img: '/morgan-coin.jpg', desc: '自由女神侧面头像，1878–1904 年一美元银币，分量更足。' },
};
const SILVER_FLOAT = 0.05; // 行情每分钟轻微浮动：基准价 ±5%
function normalizeSilver(s) {
  const n = v => { const x = Math.floor(Number(v || 0)); return Number.isFinite(x) && x > 0 ? x : 0; };
  return { walking: n(s?.walking), morgan: n(s?.morgan) };
}
function silverPriceAt(id, at = now()) {
  const coin = SILVER_COINS[id];
  if (!coin) return 0;
  const bucket = Math.floor(Number(at || now()) / 60000);
  let h = 2166136261 >>> 0;
  const key = id + ':' + bucket;
  for (let i = 0; i < key.length; i++) { h ^= key.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; }
  const r = (h % 10001) / 10000;
  return Math.max(1, Math.round(coin.basePrice * (1 - SILVER_FLOAT + r * 2 * SILVER_FLOAT)));
}
function silverQuote(at = now()) {
  return {
    walking: silverPriceAt('walking', at),
    morgan: silverPriceAt('morgan', at),
    expiresAt: (Math.floor(at / 60000) + 1) * 60000,
    serverTime: at,
  };
}
// ===== 胖虎四十岁四幕庆典 =====
// 寿星正式 ID 已确认：「大寿本寿小云朵朵」（胖虎本人）。主持人玩家名单待定，先留空（NPC 主持人世安不算玩家权限）。
const BIRTHDAY_EVENT_ID = 'panghu40-20261218';
const BIRTHDAY_PLAYER_ID = 'ad1ca52a-4fdc-44c6-b308-8b295bc63fc1';
const BIRTHDAY_HOST_IDS = [];
const Show=require('./birthday.js');
const QUEST_LINES=Show.lines;
const Glory=require('./glory');
const wandAtk = c => (GEAR[c.wandId]?.atk || 0)+2*(c.glory?.plus||0);
const hatDef = c => GEAR[c.hatId]?.def || 0;
const GCD_MS = 500; // 保留特殊角色技能的锁定时间

// XP is cumulative. Only mainland kills can award XP beyond the island cap.
const Progress = require('./progression');
const MAX_LEVEL = Rules.MAX_LEVEL;
const XP_FOR_LEVEL = Rules.XP_FOR_LEVEL;
const levelHpMul = lv => Rules.levelHpMul(lv);

const derivedMaxHp = c => Math.round((CLASSES[c.classId] || CLASSES.card).hp * levelHpMul(c.level || 1)) + (GEAR[c.robeId]?.hp || 0);
function playerArmor(c){ return Rules.armorFor(c?.level||1, hatDef(c||{})); }
function playerStats(c){
  const cls=classOf(c);
  return {
    level:c.level||1, maxHp:c.maxHp||derivedMaxHp(c),
    attack:Rules.power(cls,c.level||1,wandAtk(c)),
    armor:playerArmor(c), armorDR:+Rules.armorDR(playerArmor(c)).toFixed(4),
    crit:+Rules.critChanceFor(c.level||1).toFixed(1),
  };
}
const LANDMARKS = [
  { id: 'castle', name: '魔术城堡', x: 0, z: -68, r: 12, xp: 10 },
  { id: 'altar', name: '祭坛', x: 125, z: -125, r: 16, xp: 15 },
  { id: 'shop', name: '培根魔术', x: 0, z: 63, r: 12, xp: 5 },
  { id: 'party', name: '胖虎庆典', x: stageX, z: stageZ, r: 14, xp: 5 },
  { id: 'parking', name: '停车场', x: 40, z: -66, r: 10, xp: 5 },
  { id: 'capital-airport', name: '首都机场', x: 0, z: -150, r: 28, xp: 20 },
  { id: 'camp', name: 'MCE 营地', x: 44, z: -34, r: 11, xp: 10 },
  { id: 'market', name: '魔术菜市场', x: 128, z: 92, r: 18, xp: 15 },
  { id: 'farm', name: '南岛农场', x: -20, z: 150, r: 18, xp: 15 },
  { id: 'westfield', name: '西边草甸', x: -150, z: 45, r: 18, xp: 15 },
  { id: 'northhill', name: '城堡后山', x: -175, z: -110, r: 18, xp: 15 },
];
// 只读写旧存档的收藏，不参与战斗或交易。
const LEGACY_WEAPONS = ['cards', 'coin', 'rings', 'vanish'];
const ROBE_COLORS = [0x6d4fa3, 0x2f6fd0, 0xc23b6e, 0x2f9e6e, 0xd0742f];
const AMBIENT_SPOTS = [[12,20],[-14,32],[24,-4],[-24,-12],[8,-32],[-10,-44],[48,18],[-36,8],[20,44],[-28,48],[44,-24],[-44,-28],[0,-50],[52,36],[-52,20]];

fs.mkdirSync(path.dirname(DB_PATH), { recursive: true });
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('synchronous = NORMAL');
db.pragma('foreign_keys = ON');
db.exec(`
CREATE TABLE IF NOT EXISTS identities (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  recovery_hash TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL,
  last_seen INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS characters (
  identity_id TEXT PRIMARY KEY REFERENCES identities(id) ON DELETE CASCADE,
  version INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  color INTEGER NOT NULL,
  class_id TEXT NOT NULL,
  hp REAL NOT NULL,
  max_hp INTEGER NOT NULL,
  gold INTEGER NOT NULL,
  kills INTEGER NOT NULL,
  weapon TEXT NOT NULL,
  owned_json TEXT NOT NULL,
  potions INTEGER NOT NULL,
  x REAL NOT NULL,
  y REAL NOT NULL,
  z REAL NOT NULL,
  rot REAL NOT NULL,
  state TEXT NOT NULL,
  dead_until INTEGER NOT NULL DEFAULT 0,
  death_seq INTEGER NOT NULL DEFAULT 0,
  vulnerable_until INTEGER NOT NULL DEFAULT 0,
  slow_until INTEGER NOT NULL DEFAULT 0,
  shield_until INTEGER NOT NULL DEFAULT 0,
  level INTEGER NOT NULL DEFAULT 1,
  xp INTEGER NOT NULL DEFAULT 0,
  discovered_json TEXT NOT NULL DEFAULT '[]',
  gear_json TEXT NOT NULL DEFAULT '{}',
  room TEXT NOT NULL DEFAULT 'world',
  letters_json TEXT NOT NULL DEFAULT '[]',
  invite INTEGER NOT NULL DEFAULT 0,
  gender TEXT NOT NULL DEFAULT 'male',
  stun_until INTEGER NOT NULL DEFAULT 0,
  special_skill TEXT NOT NULL DEFAULT '',
  silver_json TEXT NOT NULL DEFAULT '{"walking":0,"morgan":0}',
  quest_json TEXT NOT NULL DEFAULT '{}',
  inventory_json TEXT NOT NULL DEFAULT '{}',
  collection_json TEXT NOT NULL DEFAULT '{}',
  updated_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS pickups (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  weapon_id TEXT,
  value INTEGER NOT NULL DEFAULT 0,
  x REAL NOT NULL,
  z REAL NOT NULL,
  ambient INTEGER NOT NULL DEFAULT 0,
  taken INTEGER NOT NULL DEFAULT 0,
  respawn_at INTEGER NOT NULL DEFAULT 0,
  expires_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  room TEXT NOT NULL DEFAULT 'world'
);
CREATE INDEX IF NOT EXISTS idx_characters_state ON characters(state);
CREATE INDEX IF NOT EXISTS idx_pickups_expires ON pickups(expires_at);
CREATE INDEX IF NOT EXISTS idx_pickups_respawn ON pickups(respawn_at);
CREATE TABLE IF NOT EXISTS chat_messages (
  id INTEGER PRIMARY KEY,
  sent_at INTEGER NOT NULL,
  identity_id TEXT NOT NULL,
  character_version INTEGER NOT NULL,
  name TEXT NOT NULL,
  area TEXT NOT NULL,
  kind TEXT NOT NULL,
  body TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_chat_time ON chat_messages(sent_at);
`);

if (!db.pragma('table_info(characters)').some(c=>c.name==='hall')) {
  db.exec('ALTER TABLE characters ADD COLUMN hall INTEGER NOT NULL DEFAULT 0');
}
if (!db.pragma('table_info(pickups)').some(c=>c.name==='loot_owner')) db.exec('ALTER TABLE pickups ADD COLUMN loot_owner TEXT');
if (!db.pragma('table_info(pickups)').some(c=>c.name==='room')) {
  db.exec("ALTER TABLE pickups ADD COLUMN room TEXT NOT NULL DEFAULT 'world'");
}
let addedInviteColumn = false;
for (const [col, def] of [['level', 'INTEGER NOT NULL DEFAULT 1'], ['xp', 'INTEGER NOT NULL DEFAULT 0'], ['discovered_json', "TEXT NOT NULL DEFAULT '[]'"], ['gear_json', "TEXT NOT NULL DEFAULT '{}'"], ['room', "TEXT NOT NULL DEFAULT 'world'"], ['letters_json', "TEXT NOT NULL DEFAULT '[]'"], ['invite', 'INTEGER NOT NULL DEFAULT 0'], ['gender', "TEXT NOT NULL DEFAULT 'male'"], ['stun_until', 'INTEGER NOT NULL DEFAULT 0'], ['special_skill', "TEXT NOT NULL DEFAULT ''"], ['silver_json', "TEXT NOT NULL DEFAULT '{\"walking\":0,\"morgan\":0}'"], ['quest_json', "TEXT NOT NULL DEFAULT '{}'"], ['pets_json', "TEXT NOT NULL DEFAULT '{}'"], ['bpcc_json', "TEXT NOT NULL DEFAULT '{}'"], ['body', "TEXT NOT NULL DEFAULT 'wizard'"], ['inventory_json', "TEXT NOT NULL DEFAULT '{}'"], ['collection_json', "TEXT NOT NULL DEFAULT '{}'"]]) {
  if (!db.pragma('table_info(characters)').some(c => c.name === col)) {
    db.exec(`ALTER TABLE characters ADD COLUMN ${col} ${def}`);
    if (col === 'invite') addedInviteColumn = true;
  }
}
// 旧存档里 hall=1 的玩家原本都在城堡研讨厅
db.exec("UPDATE characters SET room='hall' WHERE hall=1 AND room='world'");
// 邀请函系统上线那一次：存量角色默认已有邀请函，不让老玩家被挡在门外；之后新建角色从零开始
if (addedInviteColumn) db.exec("UPDATE characters SET invite=1");
db.exec(`CREATE TABLE IF NOT EXISTS birthday_gifts(
  player TEXT PRIMARY KEY,version INTEGER NOT NULL,available INTEGER NOT NULL,received INTEGER NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS snack_stock(
  singleton INTEGER PRIMARY KEY CHECK(singleton=1),count INTEGER NOT NULL,updated_at INTEGER NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS event_state(
  id INTEGER PRIMARY KEY CHECK(id=1),state_json TEXT NOT NULL,updated_at INTEGER NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS death_records(
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, victim_id TEXT, victim_name TEXT NOT NULL,
  attacker_id TEXT, attacker_name TEXT NOT NULL DEFAULT '', weapon_id TEXT NOT NULL DEFAULT '',
  cause TEXT NOT NULL DEFAULT '', x REAL NOT NULL DEFAULT 0, z REAL NOT NULL DEFAULT 0)`);
db.exec(`CREATE TABLE IF NOT EXISTS dream_lessons(
  identity_id TEXT PRIMARY KEY,granted_at INTEGER NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS vehicle_state(
  id TEXT PRIMARY KEY,x REAL NOT NULL,z REAL NOT NULL,rot REAL NOT NULL,updated_at INTEGER NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS private_lessons(
  identity_id TEXT NOT NULL,video_id TEXT NOT NULL,granted_at INTEGER NOT NULL,
  PRIMARY KEY(identity_id,video_id))`);
db.exec(`CREATE TABLE IF NOT EXISTS dream_payouts(
  identity_id TEXT PRIMARY KEY,pending INTEGER NOT NULL DEFAULT 0)`);
db.exec(`CREATE TABLE IF NOT EXISTS server_meta(
  key TEXT PRIMARY KEY, value TEXT NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS accounts(
  identity_id TEXT PRIMARY KEY REFERENCES identities(id) ON DELETE CASCADE,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  password_hash TEXT NOT NULL,
  session_hash TEXT,
  created_at INTEGER NOT NULL,
  last_login_at INTEGER NOT NULL DEFAULT 0)`);
// 岛屿直径由 108 米扩到 216 米时，旧存档的室外坐标只迁移一次。
if(db.pragma('user_version',{simple:true})<1){
  db.transaction(()=>{
    db.prepare('UPDATE characters SET x=x*2,z=z*2 WHERE hall=0').run();
    db.prepare('UPDATE pickups SET x=x*2,z=z*2').run();
  })();
  db.pragma('user_version=1');
}
const stmt = {
  snack:db.prepare('SELECT available,received FROM birthday_gifts WHERE player=? AND version=?'),
  give:db.prepare('INSERT OR REPLACE INTO birthday_gifts VALUES(?,?,1,?)'),
  eat:db.prepare('UPDATE birthday_gifts SET available=0 WHERE player=? AND version=? AND available=1'),
  getSnackStock:db.prepare('SELECT count,updated_at FROM snack_stock WHERE singleton=1'),
  saveSnackStock:db.prepare('INSERT OR REPLACE INTO snack_stock VALUES(1,?,?)'),
  getEventState:db.prepare('SELECT state_json,updated_at FROM event_state WHERE id=1'),
  saveEventState:db.prepare('INSERT OR REPLACE INTO event_state VALUES(1,?,?)'),
  allVehicleStates:db.prepare('SELECT * FROM vehicle_state'),
  saveVehicleState:db.prepare('INSERT OR REPLACE INTO vehicle_state(id,x,z,rot,updated_at) VALUES(?,?,?,?,?)'),
  getDream:db.prepare('SELECT granted_at FROM dream_lessons WHERE identity_id=?'),
  grantDream:db.prepare('INSERT OR IGNORE INTO dream_lessons VALUES(?,?)'),
  ownedPrivate:db.prepare('SELECT video_id FROM private_lessons WHERE identity_id=?'),
  grantPrivate:db.prepare('INSERT OR IGNORE INTO private_lessons VALUES(?,?,?)'),
  dreamSeller:db.prepare("SELECT identity_id FROM characters WHERE name='造梦工厂' ORDER BY updated_at DESC LIMIT 1"),
  getPayout:db.prepare('SELECT pending FROM dream_payouts WHERE identity_id=?'),
  incPayout:db.prepare('INSERT INTO dream_payouts VALUES(?,1) ON CONFLICT(identity_id) DO UPDATE SET pending=pending+1'),
  clearPayout:db.prepare('UPDATE dream_payouts SET pending=0 WHERE identity_id=?'),
  creditGold:db.prepare('UPDATE characters SET gold=gold+5000 WHERE identity_id=?'),
  identityById:db.prepare('SELECT * FROM identities WHERE id=?'),
  accountByName:db.prepare('SELECT * FROM accounts WHERE username=?'),
  accountByIdentity:db.prepare('SELECT * FROM accounts WHERE identity_id=?'),
  accountBySession:db.prepare('SELECT * FROM accounts WHERE session_hash=?'),
  insertAccount:db.prepare('INSERT INTO accounts(identity_id,username,password_hash,session_hash,created_at,last_login_at) VALUES(?,?,?,?,?,?)'),
  updateAccountSession:db.prepare('UPDATE accounts SET session_hash=?,last_login_at=? WHERE identity_id=?'),
  clearAccountSession:db.prepare('UPDATE accounts SET session_hash=NULL WHERE identity_id=?'),
  updateAccountPassword:db.prepare('UPDATE accounts SET password_hash=?,session_hash=?,last_login_at=? WHERE identity_id=?'),
  recordChat: db.prepare(`INSERT INTO chat_messages
    (sent_at,identity_id,character_version,name,area,kind,body) VALUES (?,?,?,?,?,?,?)`),
  identityByToken: db.prepare('SELECT * FROM identities WHERE token_hash = ?'),
  identityByRecovery: db.prepare('SELECT * FROM identities WHERE recovery_hash = ?'),
  insertIdentity: db.prepare('INSERT INTO identities(id, token_hash, recovery_hash, created_at, last_seen) VALUES (?, ?, ?, ?, ?)'),
  touchIdentity: db.prepare('UPDATE identities SET last_seen = ? WHERE id = ?'),
  bindIdentityToken: db.prepare('UPDATE identities SET token_hash = ?, last_seen = ? WHERE id = ?'),
  deleteIdentity: db.prepare('DELETE FROM identities WHERE id = ?'),
  updateRecovery: db.prepare('UPDATE identities SET recovery_hash = ?, last_seen = ? WHERE id = ?'),
  getCharacter: db.prepare('SELECT * FROM characters WHERE identity_id = ?'),
  characterNameOwner: db.prepare('SELECT identity_id FROM characters WHERE lower(name)=lower(?) AND identity_id<>? LIMIT 1'),
  upsertCharacter: db.prepare(`
    INSERT INTO characters(identity_id, version, name, color, class_id, hp, max_hp, gold, kills, weapon, owned_json,
      potions, x, y, z, rot, state, dead_until, death_seq, vulnerable_until, slow_until, shield_until, level, xp, discovered_json, gear_json, room, letters_json, invite, gender, stun_until, special_skill, silver_json, quest_json, pets_json, bpcc_json, body, inventory_json, collection_json, updated_at, hall)
    VALUES (@identity_id, @version, @name, @color, @class_id, @hp, @max_hp, @gold, @kills, @weapon, @owned_json,
      @potions, @x, @y, @z, @rot, @state, @dead_until, @death_seq, @vulnerable_until, @slow_until, @shield_until, @level, @xp, @discovered_json, @gear_json, @room, @letters_json, @invite, @gender, @stun_until, @special_skill, @silver_json, @quest_json, @pets_json, @bpcc_json, @body, @inventory_json, @collection_json, @updated_at, @hall)
    ON CONFLICT(identity_id) DO UPDATE SET
      version=excluded.version, name=excluded.name, color=excluded.color, class_id=excluded.class_id,
      hp=excluded.hp, max_hp=excluded.max_hp, gold=excluded.gold, kills=excluded.kills, weapon=excluded.weapon,
      owned_json=excluded.owned_json, potions=excluded.potions, x=excluded.x, y=excluded.y, z=excluded.z,
      rot=excluded.rot, state=excluded.state, dead_until=excluded.dead_until, death_seq=excluded.death_seq,
      vulnerable_until=excluded.vulnerable_until, slow_until=excluded.slow_until, shield_until=excluded.shield_until,
      level=excluded.level, xp=excluded.xp, discovered_json=excluded.discovered_json, gear_json=excluded.gear_json,
      updated_at=excluded.updated_at, room=excluded.room, letters_json=excluded.letters_json, invite=excluded.invite, gender=excluded.gender, stun_until=excluded.stun_until, special_skill=excluded.special_skill, silver_json=excluded.silver_json, quest_json=excluded.quest_json, pets_json=excluded.pets_json, bpcc_json=excluded.bpcc_json, body=excluded.body, inventory_json=excluded.inventory_json, collection_json=excluded.collection_json, hall=excluded.hall
  `),
  allPickups: db.prepare('SELECT * FROM pickups ORDER BY created_at ASC'),
  ambientCount: db.prepare('SELECT COUNT(*) AS n FROM pickups WHERE ambient = 1'),
  insertPickup: db.prepare(`
    INSERT INTO pickups(id, type, weapon_id, value, x, z, ambient, taken, respawn_at, expires_at, created_at, room, loot_owner)
    VALUES (@id, @type, @weapon_id, @value, @x, @z, @ambient, @taken, @respawn_at, @expires_at, @created_at, @room, @loot_owner)
  `),
  updatePickup: db.prepare(`
    UPDATE pickups SET type=@type, weapon_id=@weapon_id, value=@value, x=@x, z=@z, ambient=@ambient,
      taken=@taken, respawn_at=@respawn_at, expires_at=@expires_at, room=@room WHERE id=@id
  `),
  deletePickup: db.prepare('DELETE FROM pickups WHERE id = ?'),
  getMeta: db.prepare('SELECT value FROM server_meta WHERE key=?'),
  setMeta: db.prepare('INSERT INTO server_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value'),
};

// 烤串限量：展示盘最多 5 串，每 10 分钟补烤 1 串（可用环境变量缩短，仅测试）。
stmt.deathInsert = db.prepare('INSERT INTO death_records(at,victim_id,victim_name,attacker_id,attacker_name,weapon_id,cause,x,z) VALUES(?,?,?,?,?,?,?,?,?)');
db.exec(`CREATE TABLE IF NOT EXISTS attendance(day TEXT,player TEXT,seconds INTEGER,PRIMARY KEY(day,player))`);
db.exec(`CREATE TABLE IF NOT EXISTS pet_ops(request_id TEXT PRIMARY KEY, player TEXT NOT NULL, result_json TEXT NOT NULL, at INTEGER NOT NULL)`);
db.exec(`CREATE TABLE IF NOT EXISTS manchester_cooldowns(identity_id TEXT PRIMARY KEY, next_at INTEGER NOT NULL)`);
stmt.petOpById = db.prepare('SELECT * FROM pet_ops WHERE request_id=?');
stmt.petOpInsert = db.prepare('INSERT INTO pet_ops(request_id,player,result_json,at) VALUES(?,?,?,?)');
stmt.getManchesterCooldown = db.prepare('SELECT next_at FROM manchester_cooldowns WHERE identity_id=?');
stmt.setManchesterCooldown = db.prepare('INSERT INTO manchester_cooldowns(identity_id,next_at) VALUES(?,?) ON CONFLICT(identity_id) DO UPDATE SET next_at=excluded.next_at');
stmt.boardGold = db.prepare('SELECT identity_id AS id,name,gold,level,class_id AS classId FROM characters ORDER BY gold DESC,name ASC LIMIT 20');
stmt.boardTime = db.prepare(`SELECT c.identity_id AS id,c.name,SUM(COALESCE(a.seconds,0)) AS seconds FROM characters c
  LEFT JOIN attendance a ON a.player=c.identity_id GROUP BY c.identity_id,c.version,c.name HAVING seconds>0 ORDER BY seconds DESC,c.name ASC LIMIT 20`);
const SNACK_MAX = 5;
const SNACK_INTERVAL_MS = Number(process.env.SNACK_INTERVAL_MS || 600000);
let snackState = stmt.getSnackStock.get();
if (!snackState) {
  snackState = { count: SNACK_MAX, updated_at: Date.now() };
  stmt.saveSnackStock.run(SNACK_MAX, snackState.updated_at);
}
function ensureSnack(at) {
  const made = Math.min(SNACK_MAX - snackState.count,
    Math.floor((at - snackState.updated_at) / SNACK_INTERVAL_MS));
  if (made > 0) {
    snackState.count += made;
    snackState.updated_at += made * SNACK_INTERVAL_MS;
    stmt.saveSnackStock.run(snackState.count, snackState.updated_at);
  }
  return snackState.count;
}
// 龙龙贩售的胖虎私密视频：文件陆续放入 media/ 后自动可播，50 金币/个买断。
const PRIVATE_VIDEOS = [
  { id: 'tiger-a', title: '攒劲视频A', file: 'tiger-video-a.mp4', price: 50 },
  { id: 'tiger-b', title: '攒劲视频B', file: 'tiger-video-b.mp4', price: 50 },
  { id: 'tiger-c', title: '攒劲视频C', file: 'tiger-video-c.mp4', price: 50 },
  { id: 'tiger-d', title: '攒劲视频D', file: 'tiger-video-d.mp4', price: 50 },
];
function sendTigerVideos(p, boughtId = null) {
  const owned = new Set(stmt.ownedPrivate.all(p.identityId).map(r => r.video_id));
  send(p.ws, {
    type: 'tigerVideos', boughtId,
    items: PRIVATE_VIDEOS.map(v => ({
      ...v, owned: owned.has(v.id),
      ready: fs.existsSync(path.join(ROOT, 'media', v.file)),
    })),
  });
}
// 啊Force教学每卖出一个，给“造梦工厂”角色分 5000 金币；不在线则先记账，上线逐笔提醒。
function deliverDreamPayouts(p) {
  const row = stmt.getPayout.get(p.identityId);
  const n = row ? row.pending : 0;
  if (!n) return;
  stmt.clearPayout.run(p.identityId);
  for (let i = 0; i < n; i++)
    send(p.ws, { type: 'notice', text: '造梦工厂：啊Force教学卖出一个，+5000 金币到账' });
}
function payDreamSeller(buyer) {
  const row = stmt.dreamSeller.get();
  if (!row || row.identity_id === buyer.identityId) return;
  stmt.incPayout.run(row.identity_id);
  const seller = players.get(row.identity_id);
  if (seller) {
    seller.gold += 5000;
    saveCharacter(seller);
    sendCombat(seller);
    deliverDreamPayouts(seller);
  } else {
    stmt.creditGold.run(row.identity_id);
  }
}

const players = new Map();       // identityId -> 在线玩家对象
const sessionsByIdentity = new Map();
const pickups = new Map();       // id -> 拾取物对象

let startedAt = Date.now();

function now() { return Date.now(); }
function isNum(v) { return typeof v === 'number' && Number.isFinite(v); }
function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
const own = (obj, key) => Object.prototype.hasOwnProperty.call(obj, key);
function clientIp(req) {
  const remote = req.socket?.remoteAddress || '';
  const loopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
  const cf = req.headers?.['cf-connecting-ip'];
  if (loopback && typeof cf === 'string' && /^[0-9a-fA-F:.]{2,45}$/.test(cf)) return cf;
  return remote || 'unknown';
}
function hashValue(v) { return crypto.createHash('sha256').update(String(v)).digest('hex'); }
function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(pw), salt, 64).toString('hex');
}
function verifyPassword(pw, stored) {
  const parts = String(stored || '').split(':');
  if (parts.length !== 2) return false;
  const cand = crypto.scryptSync(String(pw), parts[0], 64);
  const exp = Buffer.from(parts[1], 'hex');
  return cand.length === exp.length && crypto.timingSafeEqual(cand, exp);
}
const accountAttempts = new Map();
const loginFails = new Map();   // username(lower) -> {count, until}，按账号锁定而不是只看 IP
function accountRateLimited(key) {
  const at = now();
  const arr = (accountAttempts.get(key) || []).filter(t => at - t < 60000);
  if (arr.length >= 5) { accountAttempts.set(key, arr); return true; }
  arr.push(at);
  accountAttempts.set(key, arr);
  if (accountAttempts.size > 10000) accountAttempts.clear();
  return false;
}
const httpAttempts = new Map();
function httpRateLimited(key, limit = 120, windowMs = 60000) {
  const at = now();
  const arr = (httpAttempts.get(key) || []).filter(t => at - t < windowMs);
  if (arr.length >= limit) { httpAttempts.set(key, arr); return true; }
  arr.push(at);
  httpAttempts.set(key, arr);
  if (httpAttempts.size > 10000) httpAttempts.clear();
  return false;
}
function colorToCss(n) { return '#' + (Number(n) || 0).toString(16).padStart(6, '0'); }
function sanitizeName(v) {
  const s = String(v || '').replace(/\s+/g, ' ').trim().slice(0, 12);
  return s || '小巫师';
}
function makeRecoveryCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  const bytes = crypto.randomBytes(12);
  for (let i = 0; i < 12; i++) {
    if (i > 0 && i % 4 === 0) out += '-';
    out += alphabet[bytes[i] % alphabet.length];
  }
  return out;
}
function normalizeRecoveryCode(v) {
  return String(v || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 24);
}
// 视频播放许可：短时 HMAC 票据，避免把设备令牌/账号令牌放进视频 URL。
const DREAM_TICKET_SECRET = process.env.DREAM_TICKET_SECRET || crypto.randomBytes(32);
const DREAM_TICKET_TTL_MS = Math.max(60000, Number(process.env.DREAM_TICKET_TTL_MS || 30 * 60 * 1000));
function signDreamTicket(identityId) {
  const payload = Buffer.from(JSON.stringify({ i: identityId, exp: now() + DREAM_TICKET_TTL_MS, n: crypto.randomBytes(8).toString('hex') })).toString('base64url');
  const sig = crypto.createHmac('sha256', DREAM_TICKET_SECRET).update(payload).digest('base64url');
  return payload + '.' + sig;
}
function verifyDreamTicket(ticket) {
  const t = String(ticket || '');
  if (!t || t.length > 1024) return null;
  const idx = t.lastIndexOf('.');
  if (idx <= 0) return null;
  const payload = t.slice(0, idx), sig = t.slice(idx + 1);
  const expected = crypto.createHmac('sha256', DREAM_TICKET_SECRET).update(payload).digest();
  let given;
  try { given = Buffer.from(sig, 'base64url'); } catch { return null; }
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;
  let data;
  try { data = JSON.parse(Buffer.from(payload, 'base64url').toString()); } catch { return null; }
  if (!data || typeof data.i !== 'string' || !isNum(data.exp) || data.exp < now()) return null;
  return data.i;
}
function parseOwned(json) {
  try {
    const arr = JSON.parse(json || '["cards"]');
    const owned = [...new Set(arr.filter(id => LEGACY_WEAPONS.includes(id)))];
    return owned.includes('cards') ? owned : ['cards', ...owned];
  } catch (_) { return ['cards']; }
}
function parseSilverJson(json) {
  try { return normalizeSilver(JSON.parse(json || '{"walking":0,"morgan":0}')); }
  catch { return { walking: 0, morgan: 0 }; }
}
function normalizeInventory(v){
  let raw=v;
  if(typeof raw==='string'){ try{ raw=JSON.parse(raw||'{}'); }catch{ raw={}; } }
  const o=raw&&typeof raw==='object'?raw:{};
  const n=k=>Math.max(0,Math.min(9999,Math.floor(Number(o[k])||0)));
  return { dvd:n('dvd'), renameCard:n('renameCard') };
}
function parseInventoryJson(json){ return normalizeInventory(json); }
const dvdCount=c=>normalizeInventory(c?.inventory).dvd;
const FRAGMENT_NAMES={1:'专业纸牌技巧碎片一',2:'专业纸牌技巧碎片二',3:'专业纸牌技巧碎片三',4:'专业纸牌技巧碎片四'};
function freshCollection(){
  return {f1:false,f2:false,f3:false,f4:false, pity:{f1:0,f2:0,f4:0}, rabbitKills:0, bossDone:false, f3Misses:0,
    book:false, token:'', tokenUsed:false, bear:false, bearOut:false, bearAuto:false};
}
function normalizeCollection(v){
  let raw=v;
  if(typeof raw==='string'){ try{ raw=JSON.parse(raw||'{}'); }catch{ raw={}; } }
  const o=raw&&typeof raw==='object'?raw:{};
  const p=o.pity&&typeof o.pity==='object'?o.pity:{};
  const n=(x,hi=1000000)=>Math.max(0,Math.min(hi,Math.floor(Number(x)||0)));
  return {
    f1:!!o.f1, f2:!!o.f2, f3:!!o.f3, f4:!!o.f4,
    pity:{f1:n(p.f1),f2:n(p.f2),f4:n(p.f4)},
    rabbitKills:n(o.rabbitKills,3), bossDone:!!o.bossDone, f3Misses:n(o.f3Misses,4),
    book:!!o.book, token:typeof o.token==='string'?o.token.slice(0,32):'', tokenUsed:!!o.tokenUsed,
    bear:!!o.bear, bearOut:!!o.bearOut, bearAuto:!!o.bearAuto,
  };
}
function parseCollectionJson(json){ return normalizeCollection(json); }
function frag3Minted(){ return Math.max(0,Math.floor(Number(stmt.getMeta.get('frag3_minted')?.value)||0)); }
function setFrag3Minted(n){ stmt.setMeta.run('frag3_minted',String(Math.max(0,Math.floor(n)))); }
function makeBookToken(){
  const A='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const g=()=>{ let s=''; for(let i=0;i<4;i++)s+=A[crypto.randomInt(A.length)]; return s; };
  return 'BM7-'+g()+'-'+g();
}
function defaultQuestLine() { return { step: 0, count: 0, flags: {} }; }
function normalizeQuestLine(lineId, raw) {
  const def = QUEST_LINES[lineId];
  const s = raw && typeof raw === 'object' ? raw : {};
  const step = Math.min(Math.max(Math.floor(Number(s.step || 0)) || 0, 0), def ? def.steps.length : 0);
  const count = Math.max(0, Math.floor(Number(s.count || 0)) || 0);
  const flags = s.flags && typeof s.flags === 'object' && !Array.isArray(s.flags) ? s.flags : {};
  return { step, count, flags };
}
function normalizeQuests(raw) {
  const lines = (raw && typeof raw === 'object' && raw.lines && typeof raw.lines === 'object') ? raw.lines : (raw && typeof raw === 'object' ? raw : {});
  const out = {};
  for (const lineId of Object.keys(QUEST_LINES)) out[lineId] = normalizeQuestLine(lineId, lines[lineId]);
  return out;
}
function parseQuestJson(json) {
  try {
    const data = JSON.parse(json || '{}');
    if(data?.version!==2)return {track:'party',lines:normalizeQuests({}),legacy:data};
    return {track:own(QUEST_LINES,data.track)?data.track:'party',lines:normalizeQuests(data),legacy:data.legacy};
  } catch { return {track:'party',lines:normalizeQuests({}),legacy:json}; }
}
function ensureQuests(c){
  if(!c.quests)c.quests=normalizeQuests({});
  if(!own(QUEST_LINES,c.trackQuestLine))c.trackQuestLine='party';
  return c.quests;
}
function questLineOf(c, lineId) { ensureQuests(c); return c.quests[lineId] || (c.quests[lineId] = defaultQuestLine()); }
function questStepDef(lineId, line) {
  const def = QUEST_LINES[lineId];
  return def && line && line.step < def.steps.length ? def.steps[line.step] : null;
}
// One legacy event row. Leave all old fields intact for rollback.
function readEventRoom(){
  const json=stmt.getEventState.get()?.state_json;
  if(!json)return {};
  try{
    const room=JSON.parse(json);
    if(room&&typeof room==='object'&&!Array.isArray(room))return room;
  }catch{ /* Preserve unreadable legacy data on the next write. */ }
  return {legacyJson:json};
}
const legacyRoom=readEventRoom();
const party=legacyRoom.birthdayV2 ||= {notes:{},waves:[],votes:{},firstAt:0,curtain:0,revealedAt:0,cake:false};
const rehearsal=process.env.MAGIC_BIRTHDAY_PREVIEW==='1' && HOST==='127.0.0.1' && PORT===8001 &&
  path.basename(path.dirname(path.dirname(path.resolve(DB_PATH))))==='opencode';
const eventPhase=()=>Show.phase(now(),rehearsal);
const onStage=p=>p?.state==='alive'&&!p.hall&&!drivenCar(p)&&Math.hypot(p.x-stageX,p.z-stageZ)<=9;
const enoughSeals=p=>Show.seals(p)>=(eventPhase()==='catchup'?1:4);
const canReveal=p=>p.identityId===BIRTHDAY_PLAYER_ID||BIRTHDAY_HOST_IDS.includes(p.identityId);
function persistParty(){
  stmt.saveEventState.run(JSON.stringify(legacyRoom),now());
}
function stageInfo(){
  const actors=[...players.values()].filter(p=>onStage(p)&&enoughSeals(p));
  const votes=actors.map(p=>party.votes[p.identityId]).filter(Boolean);
  const need=party.firstAt && now()-party.firstAt>=18000?2:Math.max(2,Math.min(6,Math.ceil(actors.length*.6)));
  return {actors,votes,need};
}
function partyRoomClient(p){
  const {votes,need,actors}=stageInfo();
  const phase=eventPhase(),note=party.notes[p.identityId];
  // Early letters are sealed until the welcome. They don't consume check-in.
  const notes=phase==='invited'?[]:Object.entries(party.notes)
    .filter(([id])=>id===p.identityId||!club.blocked(p.identityId,id))
    .slice(-40).map(([,entry])=>({name:entry.name,wish:entry.wish}));
  return {phase,preview:rehearsal,dates:Show.dates,cake:party.cake,
    notes,signed:!!note&&!note.early,ownWish:note?.wish||'',
    wave:party.waves.length,ensemble:[...new Set(party.waves.flat())],need,here:actors.length,
    left:votes.filter(v=>v==='left').length,right:votes.filter(v=>v==='right').length,
    mine:party.votes[p?.identityId]||'',firstAt:party.firstAt,
    curtain:party.curtain,revealedAt:party.revealedAt,canReveal:p?canReveal(p):false};
}
function announceParty(){
  for(const p of players.values())if(p.ws)send(p.ws,{type:'partyState',room:partyRoomClient(p),serverTime:now()});
}
let lastPhase=eventPhase(),lastStage='';
function showTick(){
  const phase=eventPhase();
  if(phase!==lastPhase){
    lastPhase=phase;
    const text={welcome:'庆典开场！打开任务簿签到，去西舞台给胖虎送祝福。四幕寻印仍可继续。',stage:'八点合演开始！集齐四枚印章的朋友，请到西舞台。',catchup:'返场通道开启。拿到一枚印章也能上台帮忙！'}[phase];
    if(text&&!party.revealedAt)broadcast({type:'notice',text});
    announceParty();
  }
  if(!['stage','catchup'].includes(phase)||party.revealedAt)return;
  if(party.curtain){
    if(now()>=party.curtain)revealBirthday();
    return;
  }
  const {actors,votes,need}=stageInfo();
  // A wave needs both gestures by distinct players standing on stage at the same time.
  // Hold the cue open for the rest of the audience. Never count a disconnected actor.
  if(party.firstAt && now()-party.firstAt>=8000 && votes.length>=need && votes.includes('left') && votes.includes('right')){
    party.waves.push(actors.filter(p=>party.votes[p.identityId]).map(p=>p.name));
    party.firstAt=0;party.votes={};
    if(party.waves.length===4)party.curtain=now()+10000;
    persistParty();announceParty();
  }else{
    const signature=[actors.length,need,votes.join(',')].join('/');
    if(signature!==lastStage){lastStage=signature;announceParty();}
  }
}
function revealBirthday(){
  if(!party.curtain||party.revealedAt)return;
  party.revealedAt=now();
  persistParty();announceParty();
  broadcast({type:'petRevealMoment'});
  for(const p of players.values())send(p.ws,{type:'birthdayReveal',at:party.revealedAt,serverTime:now()});
}
function sendQuestState(p){
  if(!p?.ws)return;
  ensureQuests(p);
  const lines={};
  for(const [id,def] of Object.entries(QUEST_LINES)){
    const line=p.quests[id],current=def.steps[line.step]||null;
    lines[id]={id,...def,...line,current,done:!current};
  }
  send(p.ws,{type:'questState',eventId:BIRTHDAY_EVENT_ID,track:p.trackQuestLine,lines,
    wishes:Show.wishes,room:partyRoomClient(p),serverTime:now()});
}
function finishQuestStep(p, lineId, noticeText) {
  const line = questLineOf(p, lineId);
  const def = QUEST_LINES[lineId];
  const stepDef = questStepDef(lineId, line);
  if (!def || !stepDef) return false;
  const leveled = addXp(p, stepDef.xp || 0);
  p.gold = Math.max(0, Math.floor((p.gold || 0) + (stepDef.gold || 0)));
  if (stepDef.potions) p.potions = (p.potions || 0) + stepDef.potions;
  line.step += 1;
  if(line.step===def.steps.length&&p.trackQuestLine===lineId){
    p.trackQuestLine=Show.ids.find(id=>questStepDef(id,p.quests[id]))||lineId;
  }
  noticeText ||= line.step===def.steps.length?def.suit+' 收下「'+def.stamp+'」字印章 · 已集齐 '+Show.seals(p)+'/4 枚印章':'完成「'+stepDef.name+'」 · '+def.steps[line.step].name;

  line.count = 0;
  saveCharacter(p);
  sendCombat(p);
  notifyLevelUp(p, leveled);
  sendQuestState(p);
  if (noticeText) send(p.ws, { type: 'notice', text: noticeText });
  return true;
}
function bumpQuestCount(p, lineId, amount = 1, noticeText) {
  const line = questLineOf(p, lineId);
  const stepDef = questStepDef(lineId, line);
  if (!stepDef) return false;
  line.count = Math.max(0, Math.floor((line.count || 0) + amount));
  const need = stepDef.need || 1;
  if (line.count >= need) return finishQuestStep(p, lineId, noticeText);
  saveCharacter(p);
  sendQuestState(p);
  return false;
}
// Only trusted character records confer the witch appearance. Never use the display name.
const bunnyOwner = (process.env.MAGIC_BUNNY_ID || '').trim();
const bunnyCandidates=db.prepare("SELECT identity_id, special_skill FROM characters WHERE special_skill LIKE '%taunt%'");
function resolveBunny(p) {
  if(!p.mySpecials?.includes('taunt'))return false;
  if(bunnyOwner)return p.identityId===bunnyOwner;
  // Never assign the private model to several accounts if another taunt is granted.
  const matches=bunnyCandidates.all().filter(row=>parseSpecialSkills(row.special_skill).includes('taunt'));
  return matches.length===1 && matches[0].identity_id===p.identityId;
}
const FASHION_PRICE = 10000;
const FASHIONS = new Map([
  ['ember',''], ['tide',''], ['grove',''], ['storm',''], ['wolf',''],
  ['sun',''], ['petal',''], ['fox',''], ['jade',''], ['pilot',''],
  ['count','S'], ['luna','C'], ['sakura','HD'], ['ace','SHCD'],
]);
function fashionProgress(p, suits) {
  return [...suits].map(suit => ({
    suit,
    count: PET_RANKS.filter(rank => p.pets?.pets?.[suit+rank]?.n > 0).length,
    total: PET_RANKS.length,
  }));
}
function handleFashion(session,msg) {
  const p=session.player, id=msg.fashionId;
  const reject=message=>sendError(session.ws,message,'fashion');
  if(!p || p.state!=='alive' || p.hp<=0) return reject('当前状态不能操作时装。');
  const buy=msg.type==='buyFashion';
  if(!FASHIONS.has(id) && (buy || id!=='')) return reject('没有这套时装。');
  const owned=p.fashionOwned||[];
  let changes;
  if(buy){
    if(p.hall || !(Math.hypot(p.x-CLOTH_FRONT.x,p.z-CLOTH_FRONT.z)<=7.5))
      return reject('请到奥莱街服饰店门口购买。');
    if(owned.includes(id)) return reject('已拥有这套时装，无需重复购买。');
    if(fashionProgress(p,FASHIONS.get(id)).some(item=>item.count!==item.total))
      return reject('请先集齐指定花色的宠物卡。');
    if(!(p.gold>=FASHION_PRICE)) return reject('金币不足，还差 '+(FASHION_PRICE-p.gold)+' 金币。');
    changes={gold:p.gold-FASHION_PRICE,fashionOwned:[...owned,id]};
  }else{
    if(id && !owned.includes(id))return reject('请先购买这套时装。');
    if((p.fashionId||'')===id)return;
    if(now()<(p.nextFashionAt||0))return reject('刚换过时装，请稍后再试。');
    changes={fashionId:id,nextFashionAt:now()+350};
  }
  // One SQLite UPSERT persists both balance and unlock. Publish only after it succeeds.
  saveCharacter({...p,...changes});
  Object.assign(p,changes);
  sendCombat(p);
  sendGearState(p);
  send(p.ws,{type:'fashionResult',fashionId:id,purchased:buy});
}
function parseGearJson(json) {
  try {
    const g = JSON.parse(json || '{}');
    const owned = Array.isArray(g.owned) ? g.owned.filter(id => typeof id === 'string' && own(GEAR, id)) : [];
    const pick = (v, slot) => (own(GEAR, v) && GEAR[v].slot === slot && owned.includes(v)) ? v : '';
    const fashionOwned = Array.isArray(g.fashionOwned) ? [...new Set(g.fashionOwned.filter(id=>FASHIONS.has(id)))] : [];
    return { glory:Glory.read(g.glory), fashionOwned, fashionId:fashionOwned.includes(g.fashionId)?g.fashionId:'', gearOwned: owned, robeId: pick(g.robeId, 'robe'), hatId: pick(g.hatId, 'hat'), wandId: pick(g.wandId, 'wand') };
  } catch { return { gearOwned: [], robeId: '', hatId: '', wandId: '' }; }
}
// Old characters keep their progression. Normalize retired professions on read.
const supportedClass=id=>own(CLASSES,id)?id:'card';
function rowToCharacter(row) {
  if (!row) return null;
  const gear = parseGearJson(row.gear_json);
  const questSave=parseQuestJson(row.quest_json);
  return {
    identityId: row.identity_id,
    version: row.version,
    name: row.name,
    color: row.color,
    classId: supportedClass(row.class_id),
    hp: row.hp,
    maxHp: derivedMaxHp({ classId: supportedClass(row.class_id), level: row.level || 1, robeId: gear.robeId }),
    level: Math.min(Math.max(row.level || 1, 1), MAX_LEVEL),
    xp: Math.min(Math.max(row.xp || 0, XP_FOR_LEVEL[Rules.clampLevel(row.level)]), XP_FOR_LEVEL[MAX_LEVEL]),
    discovered: (() => { try { const a = JSON.parse(row.discovered_json || '[]'); return Array.isArray(a) ? a.filter(id => LANDMARKS.some(l => l.id === id)) : []; } catch { return []; } })(),
    glory: gear.glory||Glory.read(), gearOwned: gear.gearOwned,
    robeId: gear.robeId,
    hatId: gear.hatId,
    wandId: gear.wandId,
    fashionOwned: gear.fashionOwned || [],
    fashionId: gear.fashionId || '',
    gold: row.gold,
    kills: row.kills,
    weaponId: row.weapon,
    owned: parseOwned(row.owned_json),
    potions: row.potions,
    x: row.x, y: row.y, z: row.z, rot: row.rot,
    state: row.state,
    room: row.room || (row.hall ? 'hall' : 'world'),
    letterFrom: (() => { try { const a = JSON.parse(row.letters_json || '[]'); return Array.isArray(a) ? a.filter(id => ['cards','coin','fan','party-fan','party-mage','camp-fan','camp-f1','camp-f2','camp-healer'].includes(id)) : []; } catch { return []; } })(),
    invite: !!row.invite,
    gender: row.gender === 'female' ? 'female' : 'male',
    stunUntil: row.stun_until || 0,
    mySpecials: parseSpecialSkills(row.special_skill),
    pets: normalizePets(row.pets_json),
    bpcc: normalizeBpcc(row.bpcc_json),
    silver: parseSilverJson(row.silver_json),
    inventory: parseInventoryJson(row.inventory_json),
    collection: parseCollectionJson(row.collection_json),
    quests: questSave.lines,
    previousQuests: questSave.legacy,
    trackQuestLine: questSave.track,
    hall: (row.room ? row.room !== 'world' : !!row.hall),
    deadUntil: row.dead_until,
    deathSeq: row.death_seq,
    vulnerableUntil: row.vulnerable_until,
    slowUntil: row.slow_until,
    shieldUntil: row.shield_until,
    updatedAt: row.updated_at,
  };
}
function characterRow(c) {
  // A run never replaces the island save, including a crash or a short disconnect.
  if(c.encoreHome)c={...c,...c.encoreHome};
  return {
    identity_id: c.identityId,
    version: c.version || 1,
    name: c.name,
    color: c.color,
    class_id: c.classId,
    hp: c.hp,
    max_hp: c.maxHp,
    gold: Math.floor(c.gold || 0),
    kills: c.kills || 0,
    weapon: c.weaponId || 'cards',
    owned_json: JSON.stringify(c.owned || ['cards']),
    potions: c.potions || 0,
    x: c.x || 0, y: c.y || 0, z: c.z || 0, rot: c.rot || 0,
    state: c.state || 'alive',
    room: c.room || (c.hall ? 'hall' : 'world'),
    letters_json: JSON.stringify(c.letterFrom || []),
    invite: c.invite ? 1 : 0,
    gender: c.gender === 'female' ? 'female' : 'male',
    body: 'wizard', // Legacy database column only.
    stun_until: c.stunUntil || 0,
    special_skill: parseSpecialSkills(c.mySpecials).join(','),
    silver_json: JSON.stringify(normalizeSilver(c.silver)),
    quest_json: JSON.stringify({ version:2, legacy:c.previousQuests, track: c.trackQuestLine || 'party', lines: normalizeQuests({ lines: c.quests || {} }) }),
    inventory_json: JSON.stringify(normalizeInventory(c.inventory)),
    collection_json: JSON.stringify(normalizeCollection(c.collection)),
    pets_json: JSON.stringify(normalizePets(c.pets)),
    bpcc_json: JSON.stringify(normalizeBpcc(c.bpcc)),
    hall: (c.room ? c.room !== 'world' : !!c.hall) ? 1 : 0,
    dead_until: c.deadUntil || 0,
    death_seq: c.deathSeq || 0,
    vulnerable_until: c.vulnerableUntil || 0,
    slow_until: c.slowUntil || 0,
    shield_until: c.shieldUntil || 0,
    level: Math.min(Math.max(c.level || 1, 1), MAX_LEVEL),
    xp: Math.min(Math.max(c.xp || 0, 0), XP_FOR_LEVEL[MAX_LEVEL]),
    discovered_json: JSON.stringify(c.discovered || []),
    gear_json: JSON.stringify({ glory:c.glory, fashionOwned:c.fashionOwned||[], fashionId:c.fashionId||'', owned: c.gearOwned || [], robeId: c.robeId || '', hatId: c.hatId || '', wandId: c.wandId || '' }),
    updated_at: now(),
  };
}
function saveCharacter(c) {
  if (!c || !c.identityId) return;
  stmt.upsertCharacter.run(characterRow(c.vDown && c.room==="veil" ? {...c,hp:c.maxHp}:c));
}
function publicCharacter(c) {
  return {
    glory:glory.look(c),
    skewer:!!stmt.snack.get(c.identityId,c.version)?.available,
    id: c.identityId,
    version: c.version || 1,
    name: c.name,
    color: c.color,
    classId: c.classId,
    hp: Math.ceil(c.hp || 0),
    maxHp: c.maxHp,
    level: c.level || 1,
    xp: c.xp || 0,
    robeId: c.robeId || '',
    hatId: c.hatId || '',
    wandId: c.wandId || '',
    gold: c.gold,
    kills: c.kills || 0,
    foretold:!!c.fore, guard:c.guardUntil>now()?c.guard:0,
    potions: c.potions || 0,
    silver: normalizeSilver(c.silver),
    quests: ensureQuests(c),
    trackQuestLine: c.trackQuestLine || 'party',
    x: c.x || 0, y: c.y || 0, z: c.z || 0, rot: c.rot || 0,
    dead: c.state === 'dead' || c.hp <= 0,
    state: c.state,
    room: c.room || 'world',
    letters: (c.letterFrom || []).length,
    letterFrom: [...(c.letterFrom || [])],
    invite: !!c.invite,
    gender: c.gender === 'female' ? 'female' : 'male',
    stunUntil: c.stunUntil || 0,
    magicBunny: !!c.magicBunny, fashionId: c.fashionId || '',
    mySpecials: (()=>{
      const list=parseSpecialSkills(c.mySpecials);
      if(MUSCLE_SUIT_OWNERS.has(c.identityId) || dvdCount(c)>0){ if(!list.includes('muscle')) list.push('muscle'); }
      return list;
    })(),
    inventory: normalizeInventory(c.inventory),
    collection: normalizeCollection(c.collection),
    stats: playerStats(c),
    recallUntil: c.recallAt || 0,
    drunkLevel: now()<(c.drunkUntil||0)?(c.drunkLevel||0):0,
    drunkUntil: c.drunkUntil || 0,
    fitnessUntil: now()<(c.fitnessUntil||0)?c.fitnessUntil:0,
    pets: c.pets ? normalizePets(c.pets) : freshPets(),
    bpcc: normalizeBpcc(c.bpcc),
    muscleSuit: !!c.muscleSuit,
    hall: !!c.hall,
    deadUntil: c.deadUntil || 0,
    vulnerableUntil: c.vulnerableUntil || 0,
    slowUntil: c.slowUntil || 0,
    shieldUntil: c.shieldUntil || 0,
    petShield:now()<c.petShieldUntil?c.petShield:0, petShieldUntil:c.petShieldUntil||0,
    sleepUntil: c.sleepUntil || 0,
    quizDebuff: !!c.quizDebuff,
    cooldowns:{potion:c.potionUntil||0,basic:c.attackUntil||0,lock:c.gcdUntil||0,skills:c.skillCdMs||{}},
    forcedBoost: !!(c.forcedBoost && now() < (c.forcedBoostUntil || 0)),
  };
}
function classOf(c) { return CLASSES[c.classId] || CLASSES.card; }

// 经验：只改数值不负责存档/发包，调用方保存后用 notifyLevelUp 通知。
function addXp(ch, amount) {
  const before = ch?.level;
  const leveled = Progress.award(ch, amount, false) > 0 && ch.level > before;
  if (leveled) { ch.maxHp = derivedMaxHp(ch); ch.hp = ch.maxHp; }
  return leveled;
}
function notifyLevelUp(ch, leveled) {
  if (!leveled || !ch || !ch.ws) return;
  send(ch.ws, { type: 'levelUp', level: ch.level, xp: ch.xp, maxHp: ch.maxHp });
  broadcast({ type: 'levelUpNotice', from: ch.identityId, name: ch.name, level: ch.level }, ch);
}
// 给在线或离线角色发经验并存档（玩家击杀、NPC 击杀、探索共用）。
function awardXpTo(identityId, amount) {
  if (!identityId || !(amount > 0)) return;
  const online = players.get(identityId);
  const ch = online || rowToCharacter(stmt.getCharacter.get(identityId));
  if (!ch) return;
  const leveled = addXp(ch, amount);
  saveCharacter(ch);
  if (online) { sendCombat(ch); notifyLevelUp(ch, leveled); }
}
const pvpXpAt = new Map(); // 防刷：同一对玩家 10 分钟内重复击杀不再给经验
function send(ws, obj) {
  if (ws && ws.readyState === ws.OPEN) {
    if (ws.bufferedAmount > 4194304) { try { ws.terminate(); } catch (_) {} return; }
    try { ws.send(JSON.stringify(obj)); } catch (_) {}
  }
}
function sendError(ws, message, code) {
  send(ws, { type: 'error', code: code || 'error', message: String(message || '请求失败') });
}
function sendCombat(player) {
  if (player && player.ws) send(player.ws, { type: 'combat', character: publicCharacter(player), serverTime: now() });
}
function broadcast(obj, exceptPlayer, room=null) {
  for (const p of players.values()) {
    if ((p.room || 'world') !== (room || 'world')) continue;
    if (exceptPlayer && p.identityId === exceptPlayer.identityId) continue;
    send(p.ws, obj);
  }
}
function nearShop(p) {
  return Math.hypot(p.x - SHOP_FRONT.x, p.z - SHOP_FRONT.z) < SHOP_RADIUS;
}

function rowToPickup(row) {
  return {
    id: row.id,
    type: row.type,
    owner: row.loot_owner,
    weaponId: row.weapon_id || null,
    value: row.value || 0,
    x: row.x, z: row.z,
    ambient: !!row.ambient,
    taken: !!row.taken,
    respawnAt: row.respawn_at || 0,
    expiresAt: row.expires_at || 0,
    createdAt: row.created_at || 0,
    room: row.room || 'world',
  };
}
function pickupRow(it) {
  return {
    loot_owner: it.owner || null, id: it.id, type: it.type, weapon_id: it.weaponId || null, value: Math.floor(it.value || 0),
    x: it.x, z: it.z, ambient: it.ambient ? 1 : 0, taken: it.taken ? 1 : 0,
    respawn_at: it.respawnAt || 0, expires_at: it.expiresAt || 0, created_at: it.createdAt || now(),
    room: it.room || 'world',
  };
}
function savePickup(it) { stmt.updatePickup.run(pickupRow(it)); }
function putPickup(it) {
  pickups.set(it.id, it);
  stmt.insertPickup.run(pickupRow(it));
}
function canLoot(p,it){
  return p && it && (p.room||'world')===(it.room||'world') && squad.allowed(p,it.owner,it.createdAt+PROTECT);
}
function serializePickup(it) {
  return { owner:it.owner,unlock:it.owner?it.createdAt+PROTECT:0,id: it.id, type: it.type, weaponId: it.weaponId, value: it.value, x: it.x, z: it.z, ambient: it.ambient, expiresAt: it.expiresAt, room: it.room || 'world' };
}
function pickupVisible(it, at = now()) {
  if(!it || it.type==='weapon')return false;
  if (it.expiresAt && at > it.expiresAt) return false;
  if (it.taken && !(it.ambient && at >= it.respawnAt)) return false;
  return true;
}
function broadcastPickupRemoved(id, room = 'world') { broadcast({ type: 'pickupRemoved', itemId: id }, null, room); }
function broadcastPickupAdded(it) { broadcast({ type: 'pickupAdded', item: serializePickup(it) }, null, it.room || 'world'); }
function removePickup(id, doBroadcast = true) {
  const it=pickups.get(id);
  if (!it) return false;
  pickups.delete(id);
  stmt.deletePickup.run(id);
  if (doBroadcast) broadcastPickupRemoved(id, it.room || 'world');
  return true;
}
function refreshPickups(doBroadcast = true) {
  const at = now();
  for (const it of [...pickups.values()]) {
    if (it.expiresAt && at > it.expiresAt) { removePickup(it.id, doBroadcast); continue; }
    if (it.ambient && it.taken && at >= it.respawnAt) {
      it.taken = false; it.respawnAt = 0; savePickup(it);
      if (doBroadcast) broadcastPickupAdded(it);
    }
  }
}
function loadPickups() {
  for (const row of stmt.allPickups.all()) {
    const it = rowToPickup(row);
    pickups.set(it.id, it);
  }
  if (stmt.ambientCount.get().n === 0) {
    AMBIENT_SPOTS.forEach(([x, z], i) => putPickup({
      id: 'amb-' + i, type: 'coin', weaponId: null, value: 10, x, z,
      ambient: true, taken: false, respawnAt: 0, expiresAt: 0, createdAt: now(), room: 'world',
    }));
  }
  if(!pickups.has('frag4-spawn')){
    putPickup({id:'frag4-spawn',type:'frag4',weaponId:null,value:4,x:99.5,z:24,
      ambient:true,taken:false,respawnAt:0,expiresAt:0,createdAt:now(),room:'world'});
  }
  refreshPickups(false);
}
function sendPickups(ws) {
  squad.sync(ws._mwSession?.player?.identityId);
  if(veil.here(ws._mwSession?.player))return;
  const room=ws._mwSession?.player?.room || 'world';
  if(room.startsWith('encore-')){send(ws,{type:'npcList',items:activeNpcs(room)});return;}
  if(room==='hall') { send(ws,table); return; }
  if(room==='manchester') { send(ws,{type:'npcList',items:[]}); send(ws,{type:'pickups',items:[]}); return; }
  if(room==='theater'){
    send(ws, {type:'npcList', items: activeNpcs('theater')});
    refreshPickups(false);
    send(ws, { type: 'pickups', items:[...pickups.values()].filter(it=>pickupVisible(it)&&(it.room||'world')==='theater').map(serializePickup) });
    return;
  }
  send(ws, {type:'npcList', items: activeNpcs()});
  refreshPickups(false);
  const items = [...pickups.values()].filter(it => pickupVisible(it)&&(it.room||'world')==='world').map(serializePickup);
  send(ws, { type: 'pickups', items });
}

function playerFromCharacter(ch, session) {
  return {
    ...ch,
    ws: session.ws,
    session,
    moving: false,
    attackUntil: 0, combatEpoch:0,
    lastSaveAt: now(),
  };
}
const cars=[
  {id:'audi-tt',name:'奥迪 TTS',x:40,z:-66,rot:0,driver:null,speed:0,lastMoveAt:0,lastHit:new Map()},
  {id:'bmw320',name:'宝马 320',x:47,z:-66,rot:0,driver:null,speed:0,lastMoveAt:0,lastHit:new Map()},
  {id:'wagon',name:'红色旅行车',x:33,z:-66,rot:0,driver:null,speed:0,lastMoveAt:0,lastHit:new Map()},
  // 奥莱停车场：同样可上车驾驶，停在车位里
  {id:'audi-tt-outlet',name:'奥迪 TTS · 奥莱',x:54.5,z:51.3,rot:Math.PI,driver:null,speed:0,lastMoveAt:0,lastHit:new Map()},
  {id:'bmw320-outlet',name:'宝马 320 · 奥莱',x:61.3,z:51.3,rot:Math.PI,driver:null,speed:0,lastMoveAt:0,lastHit:new Map()},
  {id:'wagon-outlet',name:'旅行车 · 奥莱',x:71.5,z:66.9,rot:0,driver:null,speed:0,lastMoveAt:0,lastHit:new Map()},
  // 奥莱医院急诊雨棚下的救护车：可驾驶，能当车开走再停回来
  {id:'ambulance',name:'救护车',x:50,z:70.5,rot:Math.PI/2,driver:null,speed:0,lastMoveAt:0,lastHit:new Map(),collisionLen:3.0,collisionWid:1.3},
];
const Race=require('./race.js');
const racing=Race.create({
  db,send,save:saveCharacter,combat:sendCombat,
  eligible:p=>!drivenCar(p)&&!p.muscleSuit&&!p.quizPending&&!(now()<p.stunUntil||now()<p.sleepUntil||now()<(p.lastCombatAt||0)+5000),
  prepare(p){
    p.combatEpoch++;p.moving=false;
    Companions.reset(p);spirits.delete(p.identityId);
  }
});
const glory=Glory.create({db,stmt,save:saveCharacter,combat:sendCombat,send,nearShop,
  nearCloth:p=>Math.hypot(p.x-CLOTH_FRONT.x,p.z-CLOTH_FRONT.z)<=7.5,
  fullDeck:p=>fashionProgress(p,'SHCD').every(s=>s.count===s.total)});
const inTrial=p=>!!p?.encoreHome;
const combatRoom=p=>p?.room==='theater'||inTrial(p);
function shiftScene(p){
  p.combatEpoch++;p.moving=false;p.mirror=null;p.voice=false;p.hiddenUntil=0;
  Companions.reset(p);spirits.delete(p.identityId);
}
function sceneSession(p){
  send(p.ws,{type:'session',status:'alive',identityId:p.identityId,character:publicCharacter(p),serverTime:now()});
  sendPickups(p.ws);
}
const arena={turnMonster,evade,players,db,send,save:saveCharacter,sync:syncNpcs,hit:theaterHitPlayer,
  roster:id=>squad.roster(id),
  eligible:p=>!veil.trading(p)&&!drivenCar(p)&&!p.racing&&!p.muscleSuit&&!p.quizPending&&!p.star&&
    !(now()<p.stunUntil||now()<p.sleepUntil||now()<(p.lastCombatAt||0)+5000),
  enter(p,id,i,old){
    const {x,y,z,hp,rot,shieldUntil}=p;
    p.encoreHome=old?.encoreHome||{x,y,z,hp,rot,room:'world',hall:false,shieldUntil};
    shiftScene(p);
    Object.assign(p,{room:id,hall:true,x:old?.x??(i===4?0:i%2?2:-2),z:old?.z??(i===4?5:i<2?4:6),rot:0,y:0,
      hp:old?.hp??p.maxHp,shieldUntil:0});
    syncBearRoom(p);
    sceneSession(p);
  },
  leave(p,online){
    shiftScene(p);Object.assign(p,p.encoreHome);delete p.encoreHome;
    syncBearRoom(p);
    if(online)sceneSession(p);
  },
  refresh(p){if(players.get(p.identityId)===p)sendCombat(p)}
};
const encore=require('./encore').create(arena);
const fate=require('./fate').create({...arena,now,armor:playerArmor,power:skillPower,absorb:wardDamage,
  eligible:p=>arena.eligible(p)&&!encore.has(p),
  clean(p){
    p.combatEpoch++;Companions.reset(p);
    const sp=spirits.get(p.identityId);if(sp)sp.targetId=null;
  }
});
const car=cars[0]; // 兼容旧快照字段 car（主车 = 奥迪 TTS）
const carById=new Map(cars.map(c=>[c.id,c]));
const drivenCar=p=>p?cars.find(c=>c.driver===p.identityId)||null:null;
const stack=require('./stack').create({db,send,now,drivenCar});
const AMBULANCE_HOME={x:50,z:70.5,rot:Math.PI/2};
const NPC_DRIVER_PREFIX='npc:';
const vehicleSavedAt=new Map();
function saveVehicleState(c,force=false){
  if(!c)return;
  const at=now();
  if(!force && at-(vehicleSavedAt.get(c.id)||0)<1000)return;
  try{stmt.saveVehicleState.run(c.id,Number(c.x)||0,Number(c.z)||0,Number(c.rot)||0,at);vehicleSavedAt.set(c.id,at);}catch(_){}
}
function saveAllVehicles(){ for(const c of cars) saveVehicleState(c,true); }
for(const row of stmt.allVehicleStates.all()){
  const c=carById.get(row.id); if(!c)continue;
  if(Number.isFinite(row.x)&&Number.isFinite(row.z)&&Number.isFinite(row.rot)&&Math.hypot(row.x,row.z)<WORLD_R-2){c.x=row.x;c.z=row.z;c.rot=row.rot;}
  // 奥莱重排后：旧医院旁(41,66.5)的救护车存档迁到新医院停靠点(50,70.5)
  if(c.id==='ambulance'&&Math.hypot(c.x-41,c.z-66.5)<3){c.x=50;c.z=70.5;c.rot=Math.PI/2;saveVehicleState(c,true);}
}
const publicCar=c=>({id:c.id,name:c.name,x:c.x,z:c.z,rot:c.rot,driver:c.driver});
function broadcastCars(){ broadcast({type:'car',car:publicCar(car),cars:cars.map(publicCar)}); }
function park(p,exit=false){
  const veh=drivenCar(p);
  if(!veh)return;
  veh.driver=null; veh.speed=0; veh.lastMoveAt=0; saveVehicleState(veh,true);
  if(exit){
    p.x=veh.x+2*Math.cos(veh.rot);p.z=veh.z-2*Math.sin(veh.rot);
    if(Math.hypot(p.x,p.z)>WORLD_R-2){p.x=veh.x-2*Math.cos(veh.rot);p.z=veh.z+2*Math.sin(veh.rot);}
    send(p.ws,{type:'relocate',x:p.x,z:p.z});
  }
  broadcastCars();
}
function ride(p,msg={}){
  if(!p||p.hall||p.hp<=0)return;
  if(drivenCar(p))return park(p,true);
  if(p.muscleSuit)return send(p.ws,{type:'notice',text:'先脱下肌肉装再上车。'});
  const veh=carById.get(String(msg.carId||''))||car;
  const dist=Math.hypot(p.x-veh.x,p.z-veh.z);
  const npcDriver=typeof veh.driver==='string'&&veh.driver.startsWith(NPC_DRIVER_PREFIX);
  if(veh.driver && !npcDriver) return send(p.ws,{type:'notice',text:'车里已有驾驶员'});
  if(dist>4.8) return send(p.ws,{type:'notice',text:'请靠近 '+veh.name});
  if(npcDriver){
    if(veh.id!=='ambulance'||now()<(veh.jackCooldownUntil||0))return send(p.ws,{type:'notice',text:'先别抢，等护士开稳一点。'});
    const nurseId=veh.driver.slice(NPC_DRIVER_PREFIX.length);
    const nurse=npcs.find(n=>n.id===nurseId&&n.nurse&&n.hp);
    veh.driver=p.identityId; veh.speed=0; veh.lastMoveAt=0; veh.jackCooldownUntil=now()+1200;
    Object.assign(p,{x:veh.x,z:veh.z,rot:veh.rot,y:0});
    if(nurse){
      nurse.inCar=false; nurse.ambState='chase'; nurse.stamina=Math.max(45,nurse.stamina||45);
      nurse.x=veh.x+Math.cos(veh.rot)*2.3; nurse.z=veh.z-Math.sin(veh.rot)*2.3;
      nurse.angle=Math.atan2(veh.x-nurse.x,veh.z-nurse.z); nurse.moving=true;
      nurse.nextLineAt=now()+700;
      speakNpc(nurse,'敢抢我的救护车？！给我下来！',3600);
    }
    ambulanceAi.route=[]; ambulanceAi.routeIdx=0; ambulanceAi.returningBy=null;
    broadcastCars(); saveVehicleState(veh,true);
    send(p.ws,{type:'notice',text:'抢到救护车了！快开走！'});
    return;
  }
  veh.driver=p.identityId; veh.speed=0; veh.lastMoveAt=0;
  Object.assign(p,{x:veh.x,z:veh.z,rot:veh.rot,y:0});
  broadcastCars();
}
// 开车撞人：按服务端从连续位置算出的车速结算，低速蹭碰不掉血。
function pushWorldTarget(target,dx,dz,radius){
  target.x+=dx;
  target.z+=dz;
  Rules.pushWalls(target,radius);
  const distance=Math.hypot(target.x,target.z);
  const limit=WORLD_R-Math.max(.5,radius);
  if(distance>limit){
    target.x*=limit/distance;
    target.z*=limit/distance;
  }
}
function carCollision(veh,driver,at){
  const speed=veh.speed||0;
  if(speed<5)return;
  const fx=Math.sin(veh.rot), fz=Math.cos(veh.rot);
  const rx=Math.cos(veh.rot), rz=-Math.sin(veh.rot);
  const dmg=Math.max(8,Math.min(42,Math.round(6+(speed-5)*2.4)));
  const consider=(target,isNpc)=>{
    if(!target||target.racing||drivenCar(target)||target===driver||target.hp<=0||target.hall||at<(target.shieldUntil||0))return;
    if(!isNpc&&!legalTarget(driver,target,at))return;
    const key=veh.id+':'+(target.identityId||target.id);
    if(at<(veh.lastHit.get(key)||0))return;
    const relx=target.x-veh.x, relz=target.z-veh.z;
    const fwd=relx*fx+relz*fz, side=relx*rx+relz*rz;
    const halfWid=(veh.collisionWid||1.25)+(isNpc?(target===boss?2.1:target===elite?1.2:1.0):0.6);
    if(Math.abs(fwd)>(veh.collisionLen||3.1)||Math.abs(side)>halfWid)return;
    veh.lastHit.set(key,at+900);
    const push=isNpc?1.3:1.0;
    pushWorldTarget(target,fx*push,fz*push,.55);
    if(!isNpc)send(target.ws,{type:'relocate',x:target.x,z:target.z});
    applyStrike(driver,target,isNpc?target:null,{weaponId:'car',dmg},at);
  };
  for(const t of players.values())consider(t,false);
  for(const n of npcs)if(n.hostile)consider(n,true);
}
// 冷却按角色保存到短期内存，刷新页面沿用原截止时间，不写入存档。
const actionDeadlines=new Map();
function keepDeadlines(p){
  const {potionUntil,attackUntil,gcdUntil,skillCdMs,petNextAt,petEquipAt,lastCombatAt,sleepUntil,controlResistUntil,fore}=p;
  const expires=Math.max(potionUntil||0,sleepUntil||0,controlResistUntil||0,fore?now()+300000:0,petNextAt||0,petEquipAt||0,(lastCombatAt||0)+5000,attackUntil||0,gcdUntil||0,...Object.values(skillCdMs||{}));
  if(expires>now())actionDeadlines.set(p.identityId,{potionUntil,sleepUntil,controlResistUntil,fore,attackUntil,gcdUntil,skillCdMs,petNextAt,petEquipAt,lastCombatAt,expires});
  for(const [id,v] of actionDeadlines)if(v.expires<=now())actionDeadlines.delete(id);
}
function deactivateSession(session) {
  const p = session.player;
  if (p && players.get(p.identityId) === p) {
    veil.detach(p);encore.detach(p);fate.detach(p);spirits.delete(p.identityId);
    leaveStars(p);
    racing.detach(p);
    park(p,true);
    saveCharacter(p);
    keepDeadlines(p);
    players.delete(p.identityId);
  }
  session.player = null;
}
function activateCharacter(ch, session) {
  deactivateSession(session);
  const p = playerFromCharacter(ch, session);
  p.magicBunny=resolveBunny(p);
  const timers=actionDeadlines.get(p.identityId);
  if(timers){
    const {expires,...cd}=timers;
    if(expires>now())Object.assign(p,cd);
    actionDeadlines.delete(p.identityId);
  }
  p.room ||= 'world';
  squad.arrive(p);
  veil.attach(p);
  session.player = p;
  players.set(p.identityId, p);
  syncBearRoom(p);
  return p;
}
let newIdentityWindow = { start: 0, count: 0 };
function resolveIdentity(msg) {
  const token = String(msg.token || '').trim().slice(0, 512);
  const recovery = normalizeRecoveryCode(msg.recoveryCode || '');
  const at = now();
  const accountToken = String(msg.accountToken || '').trim().slice(0, 256);
  if (accountToken) {
    const acc = stmt.accountBySession.get(hashValue(accountToken));
    if (acc && at - (acc.last_login_at || 0) > 30 * 86400000) {
      // 令牌超过 30 天未使用：作废，落回设备令牌/恢复码登录
      stmt.clearAccountSession.run(acc.identity_id);
    } else if (acc) {
      const identity = stmt.identityById.get(acc.identity_id);
      if (identity) {
        stmt.touchIdentity.run(at, identity.id);
        stmt.updateAccountSession.run(hashValue(accountToken), at, acc.identity_id);
        return { identity, accountUsername: acc.username, accountAuthed: true };
      }
    }
  }
  if (recovery) {
    const identity = stmt.identityByRecovery.get(hashValue(recovery));
    if (!identity) return { error: '恢复码不正确，请重新检查后输入。' };
    if (token) {
      const conflict = stmt.identityByToken.get(hashValue(token));
      if (conflict && conflict.id !== identity.id) {
        // 首次自动登录会先创建空身份；允许恢复码将这个临时 token 迁移到原身份。
        // 已有角色的身份不能被静默覆盖。
        if (stmt.getCharacter.get(conflict.id)) {
          return { error: '这个浏览器已经绑定一个角色。请在恢复前清除该站点的身份数据后重试。' };
        }
        stmt.deleteIdentity.run(conflict.id);
      }
      if (!conflict) stmt.bindIdentityToken.run(hashValue(token), at, identity.id);
      else if (conflict.id !== identity.id) stmt.bindIdentityToken.run(hashValue(token), at, identity.id);
    }
    stmt.touchIdentity.run(at, identity.id);
    return { identity: stmt.identityByToken.get(hashValue(token)) || identity, recoveryUsed: true };
  }
  if (!token) return { error: '缺少身份凭证，请刷新页面重试。' };
  let identity = stmt.identityByToken.get(hashValue(token));
  let isNew = false;
  let recoveryCode = null;
  if (!identity) {
    if (at - newIdentityWindow.start > 60000) newIdentityWindow = { start: at, count: 0 };
    if (newIdentityWindow.count >= 120) return { error: '服务器繁忙，请稍后再试。' };
    newIdentityWindow.count++;
    const id = crypto.randomUUID();
    recoveryCode = makeRecoveryCode();
    stmt.insertIdentity.run(id, hashValue(token), hashValue(normalizeRecoveryCode(recoveryCode)), at, at);
    identity = stmt.identityByToken.get(hashValue(token));
    isNew = true;
  } else {
    stmt.touchIdentity.run(at, identity.id);
  }
  return { identity, isNew, recoveryCode };
}
function handleHello(session, msg) {
  const rawToken = String(msg.token || '').trim().slice(0, 512);
  if (rawToken && !msg.accountToken && !msg.recoveryCode && !stmt.identityByToken.get(hashValue(rawToken))) {
    if ((session.newIdentityCount || 0) >= 3) { sendError(session.ws, '请刷新页面后重试。', 'auth'); return; }
    session.newIdentityCount = (session.newIdentityCount || 0) + 1;
  }
  const resolved = resolveIdentity(msg);
  if (resolved.error) { sendError(session.ws, resolved.error, 'auth'); return; }
  const identity = resolved.identity;
  if (session.identityId && session.identityId !== identity.id) {
    if (sessionsByIdentity.get(session.identityId) === session) sessionsByIdentity.delete(session.identityId);
    deactivateSession(session);
  }
  const old = sessionsByIdentity.get(identity.id);
  if (old && old !== session) {
    const oldPlayer = old.player;
    if (oldPlayer && players.get(identity.id) === oldPlayer) {
      veil.detach(oldPlayer);encore.detach(oldPlayer);fate.detach(oldPlayer);spirits.delete(oldPlayer.identityId);
      racing.detach(oldPlayer);
      park(oldPlayer,true);
      saveCharacter(oldPlayer);
      keepDeadlines(oldPlayer);
      players.delete(identity.id);
    }
    old.player = null;
    send(old.ws, { type: 'sessionReplaced', message: '这个角色已在另一个窗口登录。' });
    try { old.ws.close(4001, 'session replaced'); } catch (_) {}
  }
  session.identityId = identity.id;
  session.authenticated = true;
  session.quizProtocol = msg.quizProtocol;
  sessionsByIdentity.set(identity.id, session);

  let ch = rowToCharacter(stmt.getCharacter.get(identity.id));
  const extra = {};
  if (resolved.isNew && resolved.recoveryCode) extra.recoveryCode = resolved.recoveryCode;
  if (ch) {
    const ownedDream = stmt.getDream.get(identity.id);
    const hasAforce = ownedDream && parseSpecialSkills(ch.mySpecials).includes('aforce');
    if (ownedDream && !hasAforce && !resolved.recoveryUsed) {
      ch.mySpecials = [...new Set([...parseSpecialSkills(ch.mySpecials), 'aforce'])];
      ch.specialDirty = true;
    }
    if (MUSCLE_SUIT_OWNERS.has(identity.id) && !parseSpecialSkills(ch.mySpecials).includes('muscle')) {
      ch.mySpecials = [...new Set([...parseSpecialSkills(ch.mySpecials), 'muscle'])];
      ch.specialDirty = true;
    }
    if (ch.specialDirty) { saveCharacter(ch); delete ch.specialDirty; }
  }
  const boundAccount = stmt.accountByIdentity.get(identity.id);
  // 只有本次连接凭账号令牌登录才算“已登录账号”；退出后靠设备令牌回来按游客对待，会再次提醒登录。
  extra.accountBound = !!(resolved.accountAuthed && boundAccount);
  if (extra.accountBound) extra.accountUsername = boundAccount.username;

  if (!ch) {
    send(session.ws, { type: 'session', status: 'need_create', identityId: identity.id, serverTime: now(), ...extra });
    return;
  }
  if (ch.state === 'dead' || ch.state === 'needs_create') {
    if (ch.state === 'dead' && now() < ch.deadUntil) {
      const p = activateCharacter(ch, session);
      send(session.ws, { type: 'session', status: 'dead', identityId: identity.id, character: publicCharacter(p), serverTime: now(), ...extra });
      sendQuestState(p);
      sendPickups(session.ws);
      return;
    }
    // 旧版等待重建的存档也直接复活，保留原角色。
    reviveCharacter(ch);
    saveCharacter(ch);
    const p = activateCharacter(ch, session);
    send(session.ws, { type: 'session', status: 'alive', identityId: identity.id, character: publicCharacter(p), respawned: true, serverTime: now(), ...extra });
    deliverDreamPayouts(p);
    sendQuestState(p);
    sendPickups(session.ws);
    return;
  }
  const p = activateCharacter(ch, session);
  send(session.ws, { type: 'session', status: 'alive', identityId: identity.id, character: publicCharacter(p), serverTime: now(), ...extra });
  racing.resume(p);encore.resume(p);fate.resume(p);
  deliverDreamPayouts(p);
  sendQuestState(p);
  sendPickups(session.ws);
}
function handleCreateCharacter(session, msg) {
  if (!session.authenticated || !session.identityId) { sendError(session.ws, '请先完成登录。', 'auth'); return; }
  const existing = rowToCharacter(stmt.getCharacter.get(session.identityId));
  if (existing) { sendError(session.ws, '已有角色，无需重新建立。', 'state'); return; }
  const classId = own(CLASSES, msg.classId) ? msg.classId : 'card';
  const color = ROBE_COLORS.includes(msg.color) ? msg.color : ROBE_COLORS[0];
  const gender = msg.gender === 'female' ? 'female' : 'male';
  const cls = CLASSES[classId];
  const at = now();
  const ch = {
    identityId: session.identityId,
    version: 1,
    name: sanitizeName(msg.name),
    color,
    classId,
    hp: cls.hp,
    maxHp: cls.hp,
    level: 1,
    xp: 0,
    discovered: [],
    gearOwned: [],
    fashionOwned: [],
    fashionId: '',
    robeId: '',
    hatId: '',
    wandId: '',
    letterFrom: [],
    invite: false,
    gender,
    stunUntil: 0,
    mySpecials: [],
    pets: freshPets(),
    gold: 50,
    kills: 0,
    weaponId: 'cards',
    owned: ['cards'],
    potions: 0,
    silver: { walking: 0, morgan: 0 },
    inventory: { dvd: 0, renameCard: 0 },
    collection: freshCollection(),
    quests: normalizeQuests({}),
    trackQuestLine: 'party',
    x: 0, y: 0, z: 28, rot: Math.PI,
    state: 'alive',
    deadUntil: 0,
    deathSeq: 0,
    vulnerableUntil: 0,
    slowUntil: 0,
    shieldUntil: at + 30000,
    updatedAt: at,
  };
  saveCharacter(ch);
  const p = activateCharacter(ch, session);
  const createdAccount = stmt.accountByIdentity.get(session.identityId);
  send(session.ws, { type: 'session', status: 'alive', identityId: session.identityId, character: publicCharacter(p), created: true, accountBound: !!createdAccount, ...(createdAccount ? { accountUsername: createdAccount.username } : {}), serverTime: now() });
  sendQuestState(p);
  sendPickups(session.ws);
}
function handleMove(session, msg) {
  const p = session.player;
  if (p && now() < (p.sleepUntil || 0)) return;
  if (!p || p.state === 'dead') return;
  if (!!msg.hall !== !!p.hall || (msg.encore && msg.encore!==p.room)) return;
  const veh=drivenCar(p);
  if(!!msg.driving!==!!veh)return;
  if (!isNum(msg.x) || !isNum(msg.z)) return;
  let x = clamp(msg.x, -WORLD_R, WORLD_R);
  let z = clamp(msg.z, -WORLD_R, WORLD_R);
  if(inTrial(p)){
    if(!p.hp||msg.encore!==p.room)return;
    const ratio=Math.max(1,Math.hypot(x,z)/12);
    x/=ratio;z/=ratio;
  }else if(p.hall && p.room==='theater'){
    x=clamp(msg.x,-8.6,8.6); z=clamp(msg.z,-12.5,19.4);
  }else if(p.hall && p.room==='manchester'){
    x=clamp(msg.x,MANCHESTER.bounds.x0,MANCHESTER.bounds.x1);
    z=clamp(msg.z,MANCHESTER.bounds.z0,MANCHESTER.bounds.z1);
  }else{
    const r = Math.hypot(x, z);
    const maxR = p.hall ? 11 : WORLD_R - 0.5;
    if (r > maxR && r > 0) { x *= maxR / r; z *= maxR / r; }
  }
  if(!p.hall){
    const radius=veh?2.2:.55;
    const dest=Rules.pushWalls({x,z},radius);
    x=dest.x;z=dest.z;
    if(Rules.range(p,dest)<10 && Rules.wallFraction(p.x,p.z,x,z)<1 && Rules.wallFraction(p.x,p.z,p.x,p.z)===1){
      x=p.x;z=p.z;
      send(p.ws,{type:'relocate',x,z});
    }
    if(!veh && Companions.walk(p,Math.hypot(x-p.x,z-p.z),now())){
      saveCharacter(p);sendPetsState(p,{walked:true});
    }
  }
  p.x = x;
  p.z = z;
  p.y = isNum(msg.y) ? clamp(msg.y, 0, 30) : 0;
  p.rot = isNum(msg.rot) ? msg.rot : p.rot;
  p.moving = !!msg.moving;
  const at = now();
  if(veh){
    const dt=veh.lastMoveAt?(at-veh.lastMoveAt)/1000:0;
    const dist=Math.hypot(x-veh.x,z-veh.z);
    if(dt>=0.03&&dt<2){
      const inst=Math.min(dist/dt,30);
      veh.speed=veh.lastMoveAt?veh.speed*.55+inst*.45:inst;
    }else veh.speed=0;
    veh.lastMoveAt=at;
    const bumped=Race.traffic(veh,p,cars,players,send,at);
    Object.assign(veh,{x:p.x,z:p.z,rot:p.rot});
    saveVehicleState(veh);
    if(!bumped)carCollision(veh,p,at);
  }
  if (at - p.lastSaveAt > 5000) { saveCharacter(p); p.lastSaveAt = at; }
  // 探索发现：首次踏入地标范围给经验（室内不算）。
  if (!p.hall) {
    p.discovered ||= [];
    for (const lm of LANDMARKS) {
      if (p.discovered.includes(lm.id)) continue;
      if (Math.hypot(p.x - lm.x, p.z - lm.z) > lm.r) continue;
      p.discovered.push(lm.id);
      const beforeXp = p.xp;
      const leveled = addXp(p, lm.xp);
      saveCharacter(p); p.lastSaveAt = at;
      send(p.ws, { type: 'notice', text: `发现${lm.name}` + (p.xp > beforeXp ? `，+${p.xp-beforeXp} 经验` : '') });
      sendCombat(p);
      notifyLevelUp(p, leveled);
    }
  }
}
function legalTarget(p,t,at) {
  if(!t || p.racing || t.racing || t===p || t.hp<=0 || t.state==='dead') return false;
  if((t.room||'world')!==(p.room||'world')) return false;
  if(t.identityId){
    if(t.hall || p.hall || !squad.canAttack(p,t)) return false;
    if(inSafeZone(t.x,t.z)) return false;
  }
  if(!t.hostile && !t.identityId) return false;
  return !(at<t.shieldUntil) && !(at<t.hiddenUntil);
}
function pickSkillTarget(p,msg,maxRange=Rules.skillRange) {
  const at=now();
  const blocked=combatRoom(p)?(()=>false):sightBlocked;
  return Battle.choose(p,msg,[...roomNpcs(p),...players.values()],maxRange,
    t=>legalTarget(p,t,at),blocked);
}
function combatReply(p,action,until,message='',extra={}){
  send(p.ws,{type:'action',action,until,serverTime:now(),message,...extra});
}
function handleCast(session,msg) {
  const p=session.player,at=now();
  if(!p || p.state!=='alive' || p.hp<=0 || (p.hall && !combatRoom(p)) || drivenCar(p)) return;
  const w=Rules.basic, cls=classOf(p);
  if(at<(p.attackUntil||0)) return combatReply(p,'basic',p.attackUntil,'普攻冷却中');
  const pick=pickSkillTarget(p,msg,Rules.basicRange(cls.id));
  if(!pick) return combatReply(p,'basic',0,'没有可攻击的目标 · 检查距离和遮挡');
  const target=pick.target, targetId=target.identityId || target.id;
  const profile=Battle.attackProfile(p,pick.d);
  const quick=Master.path(p,'doubleFlip');
  p.attackUntil=at+Math.round(profile.cooldownMs/(p.fate?.rate||1)/(quick<0&&p.haste>at?1.05-.1*quick:1));
  const dmg=Math.round(Rules.power(cls,p.level,wandAtk(p))*(1+.05*Master.path(p,"basic"))*(fitnessActive(p,at)?1.05:1));
  const fx=Rules.effectFor(cls.id,p.wandId),flipBoost=at<p.flipUntil;
  const power=Master.consume(p,at),forced=!!power;
  if(forced)combatReply(p,'forced',p.skillCdMs.forced);
  const x=p.x,y=(p.y||0)+2,z=p.z;
  const dx=target.x-x,dy=(target.y||0)+1.45-y,dz=target.z-z;
  const length=Math.hypot(dx,dy,dz)||1;
  const epoch=p.combatEpoch;
  const blocked=combatRoom(p)?(()=>false):sightBlocked;
  const castId=Battle.launch(p,target,profile,(origin,sameLife)=>{
    const impact=now();
    if(players.get(p.identityId)!==p || (p.hall && !combatRoom(p)) || p.hp<=0 || epoch!==p.combatEpoch) return;
    if(!sameLife || !legalTarget(p,target,impact) ||
       (target.identityId && players.get(targetId)!==target) ||
       blocked(origin.x,origin.z,target.x,target.z)){
      return combatReply(p,'miss',0,'目标已离开或受到保护');
    }
    applyStrike(p,target,pick.npc,{weaponId:w.id,dmg,forced,power,fx,flipBoost},impact);
  });
  broadcast({type:'cast',castId,from:p.identityId,name:p.name,classId:p.classId,star:Master.path(p,'basic')===3,
    targetId,weaponId:w.id,fx,plus:p.glory?.plus||0,color:Rules.effects[fx].color,dmg,speed:w.speed,x,y,z,
    dx:dx/length,dy:dy/length,dz:dz/length,flightMs:profile.startupMs,
    until:p.attackUntil,serverTime:at},null,p.room||'world');
}


function rewardKiller(killerId, amount = 100, victimId = null) {
  const online = players.get(killerId);
  const killer = online || rowToCharacter(stmt.getCharacter.get(killerId));
  if (!killer) return;
  killer.gold += amount;
  killer.kills += 1;
  let xpGain = 0;
  if (victimId && victimId !== killerId) {
    const at = now();
    const key = killerId + ':' + victimId;
    if (at - (pvpXpAt.get(key) || 0) >= 600000) { pvpXpAt.set(key, at); xpGain = 15; }
    if (pvpXpAt.size > 5000) pvpXpAt.clear();
  }
  const leveled = xpGain ? addXp(killer, xpGain) : false;
  saveCharacter(killer);
  if (online) { sendCombat(killer); notifyLevelUp(killer, leveled); }
}
function killPlayer(target, attacker, weaponId = '') {
  if (!target || target.state === 'dead' || target.hp > 0) return;
  const deathRoom=target.room||'world';
  const wasMuscle=!!target.muscleSuit;
  park(target);
  const at = now();
  if(wasMuscle)loseTiger(at);
  if(deathRoom==='theater'){ target.room='world'; target.hall=false; }
  target.state = 'dead';
  target.combatEpoch=(target.combatEpoch||0)+1;
  target.forcedBoost=false;target.foretold=false;target.fore=target.guard=target.forced=0;target.flipUntil=target.ribbonUntil=0;
  target.hp = 0;
  target.deathSeq = (target.deathSeq || 0) + 1;
  target.deadUntil = at + 10000;
  target.vulnerableUntil = 0;
  target.slowUntil = 0;
  target.stunUntil = 0;
  target.sleepUntil = 0;
  target.moving = false;
  target.muscleSuit = false;
  target.drunkLevel=0; target.drunkUntil=0; target.fitnessUntil=0;
  target.collection=normalizeCollection(target.collection);
  if(target.collection.bearOut){target.collection.bearOut=false;target.collection.bearAuto=true;}

  try {
    stmt.deathInsert.run(at, target.identityId || null, target.name || '',
      attacker?.identityId || attacker?.id || null, attacker?.name || '',
      weaponId || '', weaponId || '', target.x || 0, target.z || 0);
  } catch (_) {}
  Companions.reset(target);
  target.petShield=target.petShieldUntil=0;
  const lost=Rules.deathLoss(target.gold,50); // 50% 固定掉金（<10金免掉，deathLoss 内置门槛）
  target.gold-=lost;
  let remainingGold=lost;
  const deathId = 'death-' + target.deathSeq + '-' + crypto.randomUUID().slice(0, 8);
  const coins = [];
  const perCoin = lost > 0 ? Math.ceil(lost / 40) : 0;
  for (let i = 0; i < 40 && remainingGold > 0; i++) {
    const a = i * 2.399 + Math.random();
    const r = 0.8 + (i % 3) * 0.8;
    const value = Math.min(perCoin, remainingGold);
    remainingGold -= value;
    coins.push({
      id: deathId + '-c' + i, type: 'coin', weaponId: null, value,
      x: target.x + Math.cos(a) * r, z: target.z + Math.sin(a) * r,
      ambient: false, taken: false, respawnAt: 0, expiresAt: at + 45000, createdAt: at, room: deathRoom,
    });
  }

  if(deathRoom==='world')for(const coin of coins)Rules.pushWalls(coin,.36);
  const insertAll = db.transaction(() => {
    saveCharacter(target);
    coins.forEach(putPickup);
  });
  insertAll();
  send(target.ws,{type:'deathBalance',deathId,lost,gold:target.gold});

  if (attacker?.identityId && attacker.identityId !== target.identityId) rewardKiller(attacker.identityId, 100, target.identityId);

  broadcast({
    type: 'death',
    deathId,
    victimId: target.identityId,
    victimName: target.name,
    killerId: attacker ? attacker.identityId || attacker.id : null,
    killerName: attacker ? attacker.name : '',
    weaponId: weaponId || '',
    deadUntil: target.deadUntil,
    lost, coins: coins.map(serializePickup),
  },null,deathRoom);
  coins.forEach(it => broadcastPickupAdded(it));
  sendCombat(target);
}
// 守泉剧团与盗晶团：从广场、出生走廊和城堡小径的空地随机选点。
const npcs = [
  ['守泉人·露娜', false, [[-7,6],[-8,2],[-7,-5]]],
  ['巡演医师·诺亚', false, [[6,29],[-6,31],[7,33]]],
  ...['阿迟','小焦','老莫'].map(name=>['未获邀·'+name,true,[]]),
  ...['红桃','黑桃','方块'].map(name=>['盗晶团·'+name,true,[]]),
].map(([name, hostile, spots], i) => ({
  id:`npc-${i}`, name, hostile, spots, maxHp:60, radius:hostile ? 4 : 3,
}));
function spawnNpc(n,spot) {
  Battle.endWindup(n);
  n.spawnSeq=(n.spawnSeq||0)+1;
  n.controller=null;n.confused=n.frozen=n.weaken=n.ribbonUntil=n.sleepUntil=n.slowUntil=n.controlResistUntil=0;
  [n.x,n.z] = spot;
  if(n.hostile)Rules.pushWalls(n,.45);
  Object.assign(n,{goal:null,target:null,aggroUntil:0,angle:0,moving:false,tx:n.x,tz:n.z,dmgBy:{},homeX:n.x,homeZ:n.z});
  n.hp = n.maxHp;
  n.windup = n.nextAction = n.vulnerableUntil = 0;
  n.castMs = 0;
}
const raiders=npcs.filter(n=>n.hostile);
for(const n of raiders.slice(0,3))n.gate=true;
// 店铺与庆典是安全区：平时的反派不会主动靠近，附近的爱好者/魔术师会出手。
const GUARD_ZONES = {
  shop:  { id:'shop',  x:0,   z:68, r:16 },
  party: { id:'party', x:stageX, z:stageZ, r:18 },
  camp:  { id:'camp',  x:44,  z:-34, r:15 },
  theater: { id:'theater', x:-38, z:44, r:14 },
};
function sanctuaryAt(x,z){
  return Object.values(GUARD_ZONES).find(s=>Math.hypot(x-s.x,z-s.z)<=s.r) || null;
}
for(const [id,name,x,z,guardZone] of [
  ['cards','花切迷·小满',-5,62,'shop'],
  ['coin','硬币迷·阿洛',5,62,'shop'],
  ['fan','老观众·周叔',-6,68,'shop'],
  ['party-fan','魔兽迷·大熊',...partyPoint(-56,12),'party'],
  ['party-mage','驻场魔术师·小樱',...partyPoint(-56,-12),'party'],
]){
  npcs.push({id,name,hostile:false,fan:true,guardZone,spots:[[x,z]],maxHp:60,radius:3.5,
    x,z,angle:0,moving:false,tx:x,tz:z,windup:0,castMs:0,nextGuardAt:0});
}
// 奥莱商场保安：玩家在商场里打架时，保安会赶过来制止并攻击先动手的人。
// 商场范围：奥莱广场加两侧店铺的矩形，不含喷泉主战场。
const MALL_ZONE={x0:-50,x1:62,z0:40,z1:78};
const mallWanted=new Map();     // identityId -> 追捕截止时间
const mallWarnAt=new Map();     // identityId -> 上次警告时间
function inMall(x,z,pad=0){
  return x>=MALL_ZONE.x0-pad && x<=MALL_ZONE.x1+pad && z>=MALL_ZONE.z0-pad && z<=MALL_ZONE.z1+pad;
}
for(const [id,name,x,z] of [['mall-guard-1','保安·大壮',-9,53],['mall-guard-2','保安·阿珍',9,53]]){
  npcs.push({id,name,hostile:false,mallGuard:true,spots:[[x,z]],maxHp:400,radius:2.2,
    x,z,angle:0,moving:false,tx:x,tz:z,windup:0,castMs:0,nextAction:0,homeX:x,homeZ:z});
}
// 奥莱医院护士：奥莱内有玩家受伤（<60%）就跑过去治疗，回满后回医院。
for(const [id,name,x,z,modelKind] of [['nurse-1','Lily',46.5,69.8,'nurseLily'],['nurse-2','Lucy',49.5,69.8,'nurseLucy']]){
  npcs.push({id,name,hostile:false,nurse:true,modelKind,spots:[[x,z]],maxHp:400,radius:3,
    x,z,angle:Math.PI,moving:false,tx:x,tz:z,windup:0,castMs:0,nextAction:0,homeX:x,homeZ:z,targetId:null});
}
// 首都机场：问询员与停车楼引导员（非战斗，闲聊/指路）
for(const [id,name,x,z,angle] of [
  ['airport-info','机场问询员·苏晴',-12,-154,Math.PI],
  ['airport-ground','停车楼引导员·老周',34,-151,Math.PI/2],
]){
  npcs.push({id,name,hostile:false,fan:true,spots:[[x,z]],maxHp:400,radius:3.2,
    x,z,angle,moving:false,tx:x,tz:z,windup:0,castMs:0,nextGuardAt:0});
}
// BPCC 印厂：厂长（卖牌/清点）与印制师傅（看守印刷机）
for(const [id,name,x,z,angle] of [
  ['bpcc-boss','印厂厂长',83.5,24,-Math.PI/2],
  ['bpcc-printer','印制师傅',83.2,30.8,Math.PI*3/4],
]){
  npcs.push({id,name,hostile:false,spots:[[x,z]],maxHp:60,radius:2.6,
    x,z,angle,moving:false,tx:x,tz:z,windup:0,castMs:0});
}
// MCE 营地：驻营魔术师（帮手）+ 疗伤师 + 闲聊驻营客
const CAMP={x:44,z:-34};
for(const [id,name,x,z] of [['camp-f1','营地·阿澈',40.5,-31],['camp-f2','营地·南枝',47.5,-37]]){
  npcs.push({id,name,hostile:false,campHelper:true,spots:[[x,z]],maxHp:400,radius:2.2,
    x,z,angle:0,moving:false,tx:x,tz:z,windup:0,castMs:0,nextAction:0,homeX:x,homeZ:z});
}
npcs.push({id:'gatekeeper',name:'守门人·陆伯',hostile:false,spots:[[2,-60]],maxHp:400,radius:2.4,
  x:2,z:-60,angle:0,moving:false,tx:2,tz:-60,windup:0,castMs:0,nextAction:0});
npcs.push({id:COIN_TRADER.id,name:COIN_TRADER.name,hostile:false,spots:[[COIN_TRADER.x,COIN_TRADER.z]],maxHp:400,radius:3,
  x:COIN_TRADER.x,z:COIN_TRADER.z,angle:Math.PI,moving:false,tx:COIN_TRADER.x,tz:COIN_TRADER.z,windup:0,castMs:0,nextAction:0});
// 菜市场摊主（奥莱街东段）：采购任务的交互点，头顶由客户端显示 🛒。
for (const v of [
  ['market-veg', '菜摊·梅姨', 121.3, 87.1],
  ['market-meat', '肉摊·老炮', 129.3, 94.1],
  ['market-cake', '蛋糕·小圆', 137.3, 100.1],
]) {
  const [id, name, x, z] = v;
  npcs.push({ id, name, hostile: false, marketVendor: true, spots: [[x, z]], maxHp: 400, radius: 3,
    x, z, angle: Math.PI, moving: false, tx: x, tz: z, windup: 0, castMs: 0, nextAction: 0 });
}
// 外圈新区常驻人物：先丰富场景与闲聊，后续任务挂到同一锚点上。
for (const [id, name, x, z] of [
  ['market-admin', '老街长·周伯', 128, 84],
  ['market-farmer', '菜农·阿田', 118.3, 100.1],
  ['market-flower', '花摊·小桃', 143.2, 101.2],
  ['market-fish', '鱼摊·老姜', 144.4, 89.1],
  ['farm-herb', '药草·青禾', -28, 148],
  ['farm-keeper', '农场·石叔', -8, 157],
  ['west-shepherd', '牧童·阿牧', -150, 40],
  ['west-fisher', '钓翁·老篙', -134, 54],
  ['north-hermit', '守山人·白翁', -175, -108],
]) {
  npcs.push({ id, name, hostile: false, fan: true, spots: [[x, z]], maxHp: 60, radius: 3.5,
    x, z, angle: Math.atan2(-x, -z), moving: false, tx: x, tz: z, windup: 0, castMs: 0, nextGuardAt: 0 });
}
// 四十大寿后台化妆镜前：婚庆主持世安备场背词，靠近就把人挡回去（台词在客户端）
const [weddingX,weddingZ]=partyPoint(-75.9,-8);
npcs.push({id:'wedding-host',name:'婚庆主持世安',hostile:false,fan:true,weddingHost:true,modelKind:'weddingHost',spots:[[weddingX,weddingZ]],maxHp:400,radius:3.5,
  x:weddingX,z:weddingZ,angle:-Math.PI/2,moving:false,tx:weddingX,tz:weddingZ,windup:0,castMs:0,nextGuardAt:0});
// 王哲（造梦工厂门口卖白酒）：新奥莱布局中站在造梦工厂门前东侧
npcs.push({id:'wangzhe',name:'王哲',hostile:false,fan:true,modelKind:'wangzhe',spots:[[-30,70.5]],maxHp:400,radius:3.5,
  x:-30,z:70.5,angle:Math.PI,moving:false,tx:-30,tz:70.5,windup:0,castMs:0,nextGuardAt:0});
const SEVEN_POINT={x:17.5,z:70.5};
npcs.push({id:'hongtaoqi',name:'红桃七',hostile:false,spots:[[SEVEN_POINT.x,SEVEN_POINT.z]],maxHp:400,radius:3.2,
  x:SEVEN_POINT.x,z:SEVEN_POINT.z,angle:-1.9,moving:false,tx:SEVEN_POINT.x,tz:SEVEN_POINT.z,windup:0,castMs:0,nextGuardAt:0,modelKind:'hongtaoqi'});
const DAXING_POINT={x:3,z:68.5};
npcs.push({id:'daxing',name:'健身私教·大星',hostile:false,fan:true,fitnessCoach:true,modelKind:'daxing',spots:[[DAXING_POINT.x,DAXING_POINT.z]],maxHp:400,radius:3.2,
  x:DAXING_POINT.x,z:DAXING_POINT.z,angle:Math.PI,moving:false,tx:DAXING_POINT.x,tz:DAXING_POINT.z,windup:0,castMs:0,nextAction:0,homeX:DAXING_POINT.x,homeZ:DAXING_POINT.z});
const WANGZHE_POINT={x:-30,z:70.5};
const [meiX,meiZ]=qingdaoPoint(-94.6,30.2);
const [tapX,tapZ]=qingdaoPoint(-82.5,26);
const MEI_BEER_POINT={x:meiX,z:meiZ};
const BEER_TAP_POINT={x:tapX,z:tapZ};
// 18号寿宴筹备组 + 青岛魔术聚会爱好者（靠近会说话，男男女女共 8 位，在会场西南边广场）
for (const [id, name, localX, localZ, angle, gender] of [
  ['prep-balloon', '气球师·阿满', -70, 11, Math.PI / 2],
  ['prep-sound', '音响师·阿凯', -81, -9.5, Math.PI / 2],
  ['prep-cake', '蛋糕师·甜甜', -68, -11, 0],
  ['prep-carpet', '铺毯·豆豆', -47, 5, -Math.PI / 2],
  ['prep-gifts', '礼物搬运·阿搬', -78.5, 8, -Math.PI / 2],
  ['prep-clean', '清洁组·花姨', -73, -12, -Math.PI / 2],
  ['qd-fan1', '老牌友·鲍叔', -92.5, 28.2, 2.48, 'male'],
  ['qd-fan2', '青岛牌友·小岚', -88.5, 28.8, -2.77, 'female'],
  ['qd-fan3', '赶海魔术迷·阿涛', -84.5, 22.5, -1.14, 'male'],
  ['qd-fan4', '海风魔术师·大勇', -93.5, 23, 1.05, 'male'],
  ['qd-fan5', '扎啤摊主·梅姐', -94.6, 30.2, 2.42, 'female'],
  ['qd-fan6', '栈桥牌友·阿青', -85.6, 29.6, -2.38, 'female'],
  ['qd-fan7', '渔民魔术迷·老曲', -96, 21.5, 1.04, 'male'],
  ['qd-fan8', '魔术聚会主持·小曼', -88.8, 21.2, -0.31, 'female'],
]) {
  const [x,z]=id.startsWith('qd-')?qingdaoPoint(localX,localZ):partyPoint(localX,localZ);
  npcs.push({ id, name, hostile: false, fan: true, prepCrew: true, gender: gender || 'male', spots: [[x, z]], maxHp: 400, radius: 3.5,
    x, z, angle, moving: false, tx: x, tz: z, windup: 0, castMs: 0, nextGuardAt: 0 });
}
for(const [id,name,x,z] of [['gate-guard-1','保安·猛子',-3.6,-60],['gate-guard-2','保安·小石',5.6,-59]]){
  npcs.push({id,name,hostile:false,castleGuard:true,spots:[[x,z]],maxHp:400,radius:2.2,
    x,z,angle:0,moving:false,tx:x,tz:z,windup:0,castMs:0,nextAction:0,homeX:x,homeZ:z});
}
const CASTLE_GATE={x:0,z:-58,leash:14};
const castleWanted=new Map();
const castleWarnAt=new Map();
npcs.push({id:'camp-healer',name:'营地·苏晚',hostile:false,spots:[[46,-32]],maxHp:400,radius:3.5,
  x:46,z:-32,angle:0,moving:false,tx:46,tz:-32,windup:0,castMs:0,nextAction:0});
npcs.push({id:'camp-fan',name:'营地·老K',hostile:false,fan:true,guardZone:'camp',spots:[[42,-37]],maxHp:60,radius:3.5,
  x:42,z:-37,angle:0,moving:false,tx:42,tz:-37,windup:0,castMs:0,nextGuardAt:0});
function castleGuardTick(at){
  for(const [id,until] of castleWanted) if(at>until) castleWanted.delete(id);
  const wanted=[];
  for(const id of castleWanted.keys()){
    const p=players.get(id);
    if(p&&p.hp>0&&!p.hall) wanted.push(p);
  }
  for(const g of npcs){
    if(!g.castleGuard||!g.hp) continue;
    let target=null,best=Infinity,targetIsNpc=false;
    for(const p of wanted){
      // 对方离开城堡门口区域后，保安不再追
      if(Math.hypot(p.x-CASTLE_GATE.x,p.z-CASTLE_GATE.z)>CASTLE_GATE.leash) continue;
      const d=Math.hypot(p.x-g.x,p.z-g.z);
      if(d<best){best=d;target=p;targetIsNpc=false;}
    }
    // 玩家把反派引到门口区域：反派正在追区域内玩家时，保安一并出手
    for(const n of npcs){
      if(!n.hostile||!n.hp||!n.target) continue;
      const tp=players.get(n.target);
      if(!tp||tp.hp<=0||tp.hall) continue;
      if(Math.hypot(tp.x-CASTLE_GATE.x,tp.z-CASTLE_GATE.z)>CASTLE_GATE.leash) continue;
      if(Math.hypot(n.x-CASTLE_GATE.x,n.z-CASTLE_GATE.z)>CASTLE_GATE.leash+2) continue;
      const d=Math.hypot(n.x-g.x,n.z-g.z);
      if(d<best){best=d;target=n;targetIsNpc=true;}
    }
    if(g.windup){
      if(at<g.windup) continue;
      g.windup=0; g.nextAction=at+1100;
      if(!target||Math.hypot(target.x-g.x,target.z-g.z)>3.2) continue;
      if(at<(target.shieldUntil||0)) continue;
      if(targetIsNpc){
        g.assistId=nearestHelperPlayer(target.x,target.z,20)?.identityId || g.assistId || null;
        applyStrike(g,target,target,{weaponId:'baton',dmg:14},at);
        broadcast({type:'guardStrike',from:g.id,name:g.name,targetId:target.id,x:target.x,z:target.z,dmg:14});
      }else{
        applyStrike(g,target,null,{weaponId:'baton',dmg:14},at);
        broadcast({type:'guardStrike',from:g.id,name:g.name,targetId:target.identityId,x:target.x,z:target.z,dmg:14});
        if(target.hp>0) send(target.ws,{type:'notice',text:`${g.name}：城堡门口禁止斗殴，退下！`});
      }
      continue;
    }
    if(target){
      const d=Math.hypot(target.x-g.x,target.z-g.z);
      g.angle=Math.atan2(target.x-g.x,target.z-g.z);
      g.tx=target.x; g.tz=target.z;
      if(d>2.2){
        const step=Math.min(d,1.35);
        const nx=g.x+Math.sin(g.angle)*step, nz=g.z+Math.cos(g.angle)*step;
        if(Math.hypot(nx-CASTLE_GATE.x,nz-CASTLE_GATE.z)<=CASTLE_GATE.leash){
          g.x=nx; g.z=nz; g.moving=true;
        }else g.moving=false;
      }else{
        g.moving=false;
        if(at>=(g.nextAction||0)){ g.castMs=520; g.windup=at+520; }
      }
    }else{
      const d=Math.hypot(g.homeX-g.x,g.homeZ-g.z);
      if(d>0.4){
        g.angle=Math.atan2(g.homeX-g.x,g.homeZ-g.z);
        g.x+=Math.sin(g.angle)*Math.min(d,1.35); g.z+=Math.cos(g.angle)*Math.min(d,1.35);
        g.moving=true; g.tx=g.homeX; g.tz=g.homeZ;
      }else g.moving=false;
    }
  }
}
function campTick(at){
  const zone=GUARD_ZONES.camp;
  for(const g of npcs){
    if(!g.campHelper||!g.hp) continue;
    const target=npcs.find(n=>n.hostile&&n.hp>0&&(
      sanctuaryAt(n.x,n.z)?.id==='camp' ||
      (n.target&&players.get(n.target)&&inCamp(players.get(n.target).x,players.get(n.target).z,2))
    ))||null;
    if(target) g.assistId=nearestHelperPlayer(target.x,target.z,18)?.identityId || nearestHelperPlayer(CAMP.x,CAMP.z,20)?.identityId || g.assistId || null;
    if(g.windup){
      if(at<g.windup) continue;
      g.windup=0; g.nextAction=at+1100;
      if(!target||Math.hypot(target.x-g.x,target.z-g.z)>3.4) continue;
      applyStrike(g,target,target,{weaponId:'camp',dmg:12},at);
      broadcast({type:'guardStrike',from:g.id,name:g.name,targetId:target.id,x:target.x,z:target.z,dmg:12});
      continue;
    }
    if(target){
      const d=Math.hypot(target.x-g.x,target.z-g.z);
      g.angle=Math.atan2(target.x-g.x,target.z-g.z);
      g.tx=target.x; g.tz=target.z;
      if(d>2.2){
        const step=Math.min(d,1.35);
        g.x+=Math.sin(g.angle)*step; g.z+=Math.cos(g.angle)*step; g.moving=true;
      }else{
        g.moving=false;
        if(at>=(g.nextAction||0)){ g.castMs=520; g.windup=at+520; }
      }
    }else{
      const d=Math.hypot(g.homeX-g.x,g.homeZ-g.z);
      if(d>0.4){
        g.angle=Math.atan2(g.homeX-g.x,g.homeZ-g.z);
        g.x+=Math.sin(g.angle)*Math.min(d,1.35); g.z+=Math.cos(g.angle)*Math.min(d,1.35);
        g.moving=true; g.tx=g.homeX; g.tz=g.homeZ;
      }else g.moving=false;
    }
  }
}
function inCamp(x,z,pad=0){ return Math.hypot(x-CAMP.x,z-CAMP.z)<=GUARD_ZONES.camp.r+pad; }
const elite=raiders.at(-1);
Object.assign(elite,{rank:'elite',name:'精英·方块',maxHp:95,radius:2.4});
const boss={id:'boss',name:'首领·夜幕公爵',hostile:true,rank:'boss',maxHp:360,radius:5,dmgBy:{}};
npcs.push(boss);
// 派对小贼在北侧支路活动，与观演路线分开。
const questThieves = ['阿三', '阿四', '阿五'].map((sfx, i) => {
  const [x,z]=partyThief;
  const n = { id: 'party-thief-' + i, name: '偷食材的小贼·' + sfx, hostile: true, questKind: 'thief', spots: [[x,z-4],[x+5,z+1],[x-5,z-2]], maxHp: 60, radius: 2.2, dmgBy: {}, respawnAt: 0 };
  npcs.push(n);
  return n;
});
// 支线小怪：错位道具箱与迟到的领位员（城堡岔路，先用现有敌人框架占位）
const questSideMonsters = [
  { id: 'side-box-0', name: '错位道具箱·甲', hostile: true, questKind: 'box', modelKind: 'crate', spots: [[-16,-44]], maxHp: 60, radius: 2.2, dmgBy: {}, respawnAt: 0 },
  { id: 'side-box-1', name: '错位道具箱·乙', hostile: true, questKind: 'box', modelKind: 'crate', spots: [[16,-46]], maxHp: 60, radius: 2.2, dmgBy: {}, respawnAt: 0 },
  { id: 'side-usher', name: '迟到的领位员', hostile: true, questKind: 'usher', modelKind: 'usher', rank: 'elite', spots: [[10,-42]], maxHp: 95, radius: 2.4, dmgBy: {}, respawnAt: 0 },
];
for (const n of questSideMonsters) npcs.push(n);
// A线敌人专属刷新：礼帽兔（第一叠）、捣蛋鸽（第二叠）、谢幕人（首领步备选）
const questRabbits = ['甲', '乙', '丙'].map((sfx, i) => {
  const spots = [[-10, -44], [10, -45], [0, -42]];
  const n = { id: 'rabbit-' + i, name: '礼帽兔·' + sfx, hostile: true, questKind: 'rabbit', modelKind: 'rabbit', spots: [spots[i]], maxHp: 55, radius: 1.6, dmgBy: {}, respawnAt: 0 };
  npcs.push(n);
  return n;
});
const questDoves = ['一号', '二号', '三号'].map((sfx, i) => {
  const spots = [[-24, 34], [-52, 36], [-30, 58]];
  const n = { id: 'dove-' + i, name: '捣蛋鸽·' + sfx, hostile: true, questKind: 'dove', modelKind: 'dove', spots: [spots[i]], maxHp: 50, radius: 1.8, dmgBy: {}, respawnAt: 0 };
  npcs.push(n);
  return n;
});
const questShadowBoss = { id: 'shadow-boss', name: '谢幕人', hostile: true, questKind: 'shadowBoss', modelKind: 'shadowBoss', rank: 'boss', spots: [[-18, -52]], maxHp: 240, radius: 2.6, dmgBy: {}, respawnAt: 0 };
npcs.push(questShadowBoss);
// 胖虎有时会到幕布后烤串：约七成时间在前台招呼，三成时间在炉边。
const [grillX,grillZ]=partyPoint(-76.5,0);
const [tigerHomeX,tigerHomeZ]=partyPoint(-60,0);
const [dragonX,dragonZ]=partyPoint(-79.5,2.2);
const TIGER_GRILL={x:grillX,z:grillZ};
const TIGER_GRILL_PATH=[[-63,11],[-71.5,12],[-77.5,6.8],[-77.5,3],[-74.8,0.6]].map(([x,z])=>partyPoint(x,z));
const TIGER_GRILL_MS=Number(process.env.TIGER_GRILL_MS||190000);
const TIGER_HUNGRY_MS=Number(process.env.TIGER_HUNGRY_MS||0); // 仅测试用；正式随机 5–10 分钟
const tigerHungryDelay=()=>TIGER_HUNGRY_MS||crypto.randomInt(300000,600001);
const tiger={id:'fat-tiger',name:'胖虎',hostile:false,host:true,spots:[[tigerHomeX,tigerHomeZ]],maxHp:999,radius:1.5,
  x:tigerHomeX,z:tigerHomeZ,angle:Math.PI/2,moving:false,targetId:null,protectedId:null,windup:0,nextAction:0,tx:tigerHomeX,tz:tigerHomeZ,
  mode:'front',nextHungryAt:0,grillUntil:0,wp:0};
npcs.push(tiger);
tiger.nextHungryAt=now()+tigerHungryDelay();
// 轻量魔兽化：世界怪物等级/护甲（普通 2–3 级、精英 6–8 级、首领 9 级）
for(const n of npcs){
  if(!n.hostile) continue;
  n.level=n.rank==='boss'?9:n.rank==='elite'?6:n.gate?2:3;
  n.armor=n.rank==='boss'?14:n.rank==='elite'?8:0;
}
for(const n of questThieves){ n.level=2; n.armor=0; }
for(const n of questSideMonsters){ n.level=n.rank==='elite'?6:2; n.armor=n.rank==='elite'?8:0; }
for(const n of questRabbits){ n.level=1; n.armor=0; }
for(const n of questDoves){ n.level=2; n.armor=0; }
Object.assign(questShadowBoss,{level:9,armor:14});
Object.assign(boss,{level:9,armor:14});
Object.assign(elite,{level:6,armor:8});
// 旮旯剧场副本：孙峥与两名「托儿」助手（室内独立坐标）
const THEATER_HOME={ x:0, z:-5.2 };
const theaterNpcs=[
  { id:'sunzheng', name:'魔术师·孙峥', hostile:true, rank:'boss', room:'theater', modelKind:'sunzheng', theaterBoss:true,
    level:10, maxHp:3800, hp:3800, armor:16, radius:2.2, homeX:THEATER_HOME.x, homeZ:THEATER_HOME.z,
    x:THEATER_HOME.x, z:THEATER_HOME.z, y:0, angle:0, moving:false, tx:THEATER_HOME.x, tz:THEATER_HOME.z,
    windup:0, windupKind:null, castMs:0, nextAction:0, attackCount:0, resummoned:false, respawnAt:0,
    goal:null, target:null, aggroUntil:0, dmgBy:{}, speed:2.2, atkRange:2.5, baseDmg:70, aoeDmg:46, aoeRange:6,
    attackMs:2600, windupMs:1350 },
  { id:'shill-a', name:'托儿·甲', hostile:true, rank:'elite', room:'theater', modelKind:'shill', shill:true,
    level:10, maxHp:420, hp:420, armor:6, radius:1.45, homeX:-3.3, homeZ:-5.8,
    x:-3.3, z:-5.8, y:0, angle:0, moving:false, tx:-3.3, tz:-5.8,
    windup:0, windupKind:null, castMs:0, nextAction:900, respawnAt:0,
    goal:null, target:null, aggroUntil:0, dmgBy:{}, speed:2.7, atkRange:1.9, baseDmg:24, attackMs:2200, windupMs:1000 },
  { id:'shill-b', name:'托儿·乙', hostile:true, rank:'elite', room:'theater', modelKind:'shill', shill:true,
    level:10, maxHp:420, hp:420, armor:6, radius:1.45, homeX:3.3, homeZ:-5.8,
    x:3.3, z:-5.8, y:0, angle:0, moving:false, tx:3.3, tz:-5.8,
    windup:0, windupKind:null, castMs:0, nextAction:1100, respawnAt:0,
    goal:null, target:null, aggroUntil:0, dmgBy:{}, speed:2.7, atkRange:1.9, baseDmg:24, attackMs:2200, windupMs:1000 },
];
const theaterNpcById=new Map(theaterNpcs.map(n=>[n.id,n]));
const roomNpcs=p=>p?.fate?p.fate.units:inTrial(p)?encore.units(p.room):(p?.room==='theater')?theaterNpcs:npcs;
const allCombatNpcs=room=>room==='theater'?theaterNpcs:npcs;
let bossAt=now()+180000;
for(const n of npcs) {
  if(n.hostile) n.hp=0;
  else spawnNpc(n,n.spots[crypto.randomInt(n.spots.length)]);
}
// 奥莱/商场生活区 NPC 初始朝外面向广场，不要面壁（spawnNpc 会把角度重置为 0）
for(const n of npcs){
  if(['wangzhe','daxing','hongtaoqi','coin-player','nurse-1','nurse-2','cards','coin','fan','mall-guard-1','mall-guard-2'].includes(n.id)) n.angle=Math.PI;
}
// 小径两侧是地图生成时预留的空地。保留中间通往研讨厅的路线。
const gateSpots=[[-5,-57],[5,-57],[-2,-53],[2,-53],[0,-55]];
const raidSpots=[[-14,-24],[14,-22],[-24,-34],[12,-32],[-38,-30],[28,-40],[-46,-46],[36,-52]];
let nextWave=0;
function refreshRaid(at){
  nextWave=at+30000;
  const visitors=[...players.values()].filter(p=>!p.racing && !p.hall && p.state==='alive');
  const occupied=(x,z)=>visitors.some(p=>Math.hypot(x-p.x,z-p.z)<6);
  const keep=raiders.filter(n=>n.hp>0 && (n.target || n.windup || n.hp<n.maxHp || occupied(n.x,n.z)));
  const wanted=crypto.randomInt(2,6);
  const available=raiders.filter(n=>!keep.includes(n));
  for(const n of available) n.hp=0;
  while(keep.length<wanted && available.length){
    const priority=available.filter(n=>!keep.some(k=>!!k.gate===!!n.gate));
    const pool=priority.length?priority:available;
    const n=pool[crypto.randomInt(pool.length)];
    available.splice(available.indexOf(n),1);
    const choices=(n.gate?gateSpots:raidSpots).filter(([x,z])=>!occupied(x,z) &&
      keep.every(k=>Math.hypot(k.x-x,k.z-z)>3));
    if(!choices.length)continue;
    spawnNpc(n,choices[crypto.randomInt(choices.length)]);
    keep.push(n);
  }
  syncNpcs();
}
let npcFlush=null;
refreshRaid(now());
function activeNpcs(room='world') {
  const at=now();
  const list=room.startsWith('encore-fate-')?fate.units(room):room.startsWith('encore-')?encore.units(room):room==='theater'?theaterNpcs:npcs.filter(n=>n.room!=='theater');
  return list.filter(n=>n.hp>0).map(({id,name,hostile,x,y,z,hp,maxHp,radius,windup,castMs,tx,tz,angle,moving,rank,gate,fan,host,targetId,vulnerableUntil,mode,modelKind,questKind,gender,sleepUntil,slowUntil,weaken,confused,inCar,level,armor,room,windupKind,aoeRange,tint}) => {
    const castLeft=Math.max(0,(windup||0)-at);
    return {id,name,hostile,tint,x,y:(y??(host?0:undefined)),z,hp,maxHp,radius,windup,castLeft,castMs:castLeft>0?(castMs||0):0,windupKind:windupKind||null,windupRadius:windupKind==='aoe'?(aoeRange||6):undefined,
      tx,tz,angle,moving,rank,gate,fan,host,targetId,marked:vulnerableUntil>at,asleep:sleepUntil>at,slowed:slowUntil>at,ribbon:weaken>at,confused:confused>at||undefined,mode:mode||null,modelKind:modelKind||null,questKind:questKind||null,gender:gender||undefined,inCar:!!inCar,level:level||1,armor:armor||0,room:room||'world',snackStock:host?ensureSnack(at):undefined};
  });
}
function syncNpcs(room='world') {
  if(room==='world' && npcFlush){clearTimeout(npcFlush);npcFlush=null;}
  broadcast({type:'npcList',items:activeNpcs(room)},null,room);
}
const theaterFlush={at:0};
function queueTheaterUpdate(){
  const at=now();
  if(at-theaterFlush.at<80)return;
  theaterFlush.at=at; syncNpcs('theater');
}
function queueNpcUpdate(n){
  if(n?.room?.startsWith('encore-'))return;
  if(n?.room==='theater'){queueTheaterUpdate();return;}
  if(!npcFlush) npcFlush=setTimeout(syncNpcs,50);
}
function hunt(n,at,visitors){
  if (turnMonster(n,at) || at < (n.sleepUntil || 0)) { Battle.endWindup(n); n.moving = false; return; }
  const distance=p=>Math.hypot(p.x-n.x,p.z-n.z);
  const aggro=p=>p.identityId===n.target&&at<(n.aggroUntil||0);
  const followsWest=p=>!n.gate&&!n.questKind&&p.identityId===n.target&&
    p.x < -55&&Math.abs(p.z-stageZ)<45&&distance(p)<12;
  const questLocal = p => !!n.questKind && !sanctuaryAt(p.x,p.z) && distance(p)<10; // 任务怪：只豁免索敌区域，距离与普通怪新索敌阈值一致（原来 40m 会隔空追杀）
  const thief=n.questKind==='thief';
  const inThiefLane=(x,z)=>Math.hypot(x-partyThief[0],z-partyThief[1])<=13;
  const valid=p=>p.hp>0 && !p.hall && !inSafeZone(p.x,p.z) && !(at<p.shieldUntil) && !(at<p.hiddenUntil) &&
    (!thief||inThiefLane(p.x,p.z)) && (
    aggro(p) || followsWest(p) || questLocal(p) || (!sanctuaryAt(p.x,p.z) && (n.gate ? (Math.abs(p.x)<10&&p.z<-45) : p.z<=12) &&
      Math.hypot(p.x,p.z+58)>3.4 &&
      p.x>=-84&&p.x<=54&&p.z>=-60&&p.z<=12)
  );
  n.moving=false;
  if(n.windup){
    if(at<n.windup) return;
    Battle.endWindup(n);
    n.nextAction=at+(n.recoveryMs||2200);
    for(const p of visitors){
      if(!valid(p) || Battle.immune(p,at) || sightBlocked(n.x,n.z,p.x,p.z) || Math.hypot(p.x-n.tx,p.z-n.tz)>n.radius) continue;
      if(!n.rank && (p.x-n.x)*Math.sin(n.angle)+(p.z-n.z)*Math.cos(n.angle)<distance(p)*.5) continue;
      const dodged=evade(p,n,at);
      Battle.protect(p,650,at);
      const base=n.rank==='boss'?20:n.rank==='elite'?12:8;
      const raw=base*Rules.incomingDamageMul(n.level||1,p.level||1)*(at<n.weaken ? .8 : 1);
      const dmg=dodged?0:wardDamage(p,Rules.mitigate(raw,playerArmor(p)),at);
      if(!dodged)Companions.note(p,n,at,true);
      if(dmg>0){p.sleepUntil=0;p.lastCombatAt=at;}
      p.hp=Math.max(0,p.hp-dmg);
      send(p.ws,{type:'hit',from:n.id,name:n.name,dmg,hp:p.hp,dodged,
        sleepUntil:p.sleepUntil||0,slowUntil:p.slowUntil,vulnerableUntil:p.vulnerableUntil});
      if(!p.hp) killPlayer(p, n, n.rank === 'boss' ? 'boss' : 'npc');
      else {saveCharacter(p);sendCombat(p);}
    }
    return;
  }
  const candidates=visitors.filter(valid);
  const target=candidates.find(p=>p.identityId===n.target && (distance(p)<34||at<(n.aggroUntil||0))) ||
    candidates.filter(p=>distance(p)<10).sort((a,b)=>distance(a)-distance(b))[0];
  // 一旦被玩家吸引，至少追 8 秒；这样把人引到商店/庆典附近时反派仍会跟进来。
  if(target && target.identityId!==n.target) n.aggroUntil=at+8000;
  n.target=target?.identityId;
  if(!n.goal || distance(n.goal)<.6 || at>n.turnAt){
    const roamR=thief?5:n.gate?7:n.rank==='boss'?24:15;
    const a=crypto.randomInt(0,628)/100;
    const rr=Math.sqrt(crypto.randomInt(0,1001)/1000)*roamR;
    const limit=n.questKind?210:100;
    n.goal={x:clamp((n.homeX??n.x)+Math.cos(a)*rr,-limit,limit), z:clamp((n.homeZ??n.z)+Math.sin(a)*rr,-limit,limit)};
    n.turnAt=at+9000;
  }
  const goal=target||n.goal;
  n.angle=Math.atan2(goal.x-n.x,goal.z-n.z);
  const range=n.rank==="elite"?8:Math.max(.9,n.radius-.45);
  if(target && distance(target)<=range){
    if(at>=n.nextAction && !sightBlocked(n.x,n.z,target.x,target.z) && Battle.startWindup(n,target,at)){
      n.tx=n.rank==='elite'?target.x:n.x;
      n.tz=n.rank==='elite'?target.z:n.z;
    }
    return;
  }
  const step=Math.min(distance(goal),(at<n.slowUntil ? .7 : 1)*((n.questKind==='dove'?7:(target?(at<(n.aggroUntil||0)?5.2:3.6):1.65)))*.25);
  let x=n.x+Math.sin(n.angle)*step,z=n.z+Math.cos(n.angle)*step;
  for(const k of npcs){
    if(k===n||!k.hp||(!k.hostile&&!k.host))continue;
    const min=k.host?2.3:1.7,d=Math.hypot(x-k.x,z-k.z);
    if(d>0&&d<min){x+=(x-k.x)/d*(min-d);z+=(z-k.z)/d*(min-d);}
  }
  const aggroChase=!!target&&(at<(n.aggroUntil||0)||followsWest(target));
  const qClamp=!!n.questKind;
  const westLimit=aggroChase&&target.x<-84&&Math.abs(target.z-stageZ)<45?stageX-18:-100;
  const minX=qClamp?-210:aggroChase?westLimit:n.gate?-7:target?-84:-48;
  const minZ=qClamp?-210:aggroChase?-100:n.gate?-58:-52;
  const maxZ=qClamp?210:aggroChase?100:n.gate?-51:target?12:-20;
  x=clamp(x,Math.min(n.x,minX),qClamp?210:aggroChase?100:n.gate?7:target?54:48);
  z=clamp(z,Math.min(n.z,minZ),Math.max(n.z,maxZ));
  if(thief&&!inThiefLane(x,z)){n.goal=null;return;}
  if(!target){
    const roamR=n.gate?7:n.rank==='boss'?24:15;
    const hx=n.homeX??n.x, hz=n.homeZ??n.z;
    const hd=Math.hypot(x-hx,z-hz);
    if(hd>roamR){ x=hx+(x-hx)/hd*roamR; z=hz+(z-hz)/hd*roamR; }
    if(sanctuaryAt(x,z) && !sanctuaryAt(n.x,n.z)){ n.goal=null; n.moving=false; return; }
  }
  if(inSafeZone(x,z) && !inSafeZone(n.x,n.z)){ n.moving=false; n.goal=null; return; }
  // 防穿模：敌人不进魔术城堡主体/露台范围（前门台阶可走，楼里不行）；此前 clamp 对追击中的敌人会放宽到全图，必须在这里兜底。
  if(x>=-14 && x<=14 && z>=-73 && z<=-59){
    if(n.z>=-59){ z=-59; }
    else { x=n.x; z=n.z; }
  }
  if(Math.hypot(x,z+58)<3.65){
    n.z+=.42;n.goal=null;
  }else{
    n.moving=Math.hypot(x-n.x,z-n.z)>.01;
    n.x=x;n.z=z;Rules.pushWalls(n,.45);
  }
}
function tigerNotice(text,radius){
  for(const p of players.values()){
    if(p.ws && !p.hall && Math.hypot(p.x-tiger.x,p.z-tiger.z)<radius) send(p.ws,{type:'notice',text});
  }
}
function tigerStepTowards(x,z,step){
  const dx=x-tiger.x,dz=z-tiger.z,d=Math.hypot(dx,dz);
  if(d<.02){tiger.moving=false;return 0;}
  const s=Math.min(d,step);
  tiger.angle=Math.atan2(dx,dz);
  tiger.x+=Math.sin(tiger.angle)*s;
  tiger.z+=Math.cos(tiger.angle)*s;
  tiger.moving=true;
  return d;
}
function hasMuscleAccess(p){
  return MUSCLE_SUIT_OWNERS.has(p?.identityId) || dvdCount(p)>0 || parseSpecialSkills(p?.mySpecials).includes('muscle');
}
function loseTiger(at,quiet=false){
  tiger.mode='lost'; tiger.lostUntil=at+2000; tiger.targetId=tiger.protectedId=null; tiger.windup=0; tiger.moving=false;
  if(!quiet && typeof speakNpc==='function') speakNpc(tiger,'我在哪？',3200);
}
function tigerTick(at,visitors){
  const suitedOne=visitors.find(q=>q.muscleSuit);
  if(suitedOne){
    tiger.x=suitedOne.x; tiger.z=suitedOne.z; tiger.y=suitedOne.y||0;
    tiger.angle=suitedOne.rot; tiger.moving=!!suitedOne.moving;
    tiger.targetId=tiger.protectedId=null; tiger.windup=0; tiger.mode='suited'; tiger.lostUntil=0;
    return;
  }
  const homeX=tigerHomeX,homeZ=tigerHomeZ;
  if(tiger.mode==='suited') loseTiger(at);
  if(tiger.mode==='lost'){
    tiger.moving=false; tiger.targetId=tiger.protectedId=null; tiger.windup=0;
    if(at>=tiger.lostUntil){ tiger.mode='walkhome'; }
    return;
  }
  if(tiger.mode==='walkhome'){
    tiger.targetId=tiger.protectedId=null; tiger.windup=0; tiger.moving=false;
    const dx=homeX-tiger.x, dz=homeZ-tiger.z, d=Math.hypot(dx,dz);
    if(d<=.25){ tiger.x=homeX; tiger.z=homeZ; tiger.angle=Math.PI/2; tiger.mode='front'; tiger.moving=false; tiger.nextHungryAt=at+tigerHungryDelay(); return; }
    const step=Math.min(d,1.15*0.25);
    tiger.angle=Math.atan2(dx,dz);
    tiger.x+=Math.sin(tiger.angle)*step; tiger.z+=Math.cos(tiger.angle)*step; tiger.moving=true;
    return;
  }
  tiger.moving=false;
  const protectedPlayers=visitors.filter(p=>Math.hypot(p.x-tiger.x,p.z-tiger.z)<=21);
  const candidates=npcs.filter(n=>n.hostile&&n.questKind!=='thief'&&n.hp>0&&(
    Math.hypot(n.x-tiger.x,n.z-tiger.z)<=22 ||
    protectedPlayers.some(p=>n.target===p.identityId&&Math.hypot(n.x-p.x,n.z-p.z)<=26)
  ));
  let target=npcs.find(n=>n.id===tiger.targetId&&candidates.includes(n));
  if(!target){
    const score=n=>{
      const threatened=protectedPlayers.some(p=>n.target===p.identityId)?0:1000;
      return threatened+(n.windup?0:100)+Math.hypot(n.x-tiger.x,n.z-tiger.z);
    };
    target=candidates.sort((a,b)=>score(a)-score(b))[0];
  }
  // 烧烤事件：约每 5–10 分钟说一声“饿了”，绕到幕布后吃三分钟再回来。
  if(tiger.mode==='grill'){
    if(target){
      tiger.mode='return'; tiger.wp=Math.min(tiger.wp-1,TIGER_GRILL_PATH.length-2); tiger.grillUntil=0;
      tigerNotice('胖虎：等会儿再吃，先收拾你！',28);
    }else{
      if(tiger.wp<TIGER_GRILL_PATH.length){
        const spot=TIGER_GRILL_PATH[tiger.wp];
        if(tigerStepTowards(spot[0],spot[1],.55)<=.6) tiger.wp++;
      }else{
        tiger.moving=false;
        tiger.angle=Math.atan2(TIGER_GRILL.x-tiger.x,TIGER_GRILL.z-tiger.z);
        if(!tiger.grillUntil)tiger.grillUntil=at+TIGER_GRILL_MS;
        if(at>=tiger.grillUntil){
          tiger.mode='return'; tiger.wp=TIGER_GRILL_PATH.length-2;
        }
      }
      return;
    }
  }else if(tiger.mode==='front' && !target && at>=tiger.nextHungryAt && Math.hypot(tiger.x-homeX,tiger.z-homeZ)<2.5){
    tiger.mode='grill'; tiger.wp=0; tiger.grillUntil=0;
    tigerNotice('胖虎：哎呀，饿了，我去后头烤两串。',32);
    return;
  }
  if(!target){
    tiger.targetId=tiger.protectedId=null;
    tiger.windup=0;
    if(tiger.mode==='return' && tiger.wp>=0){
      const [x,z]=TIGER_GRILL_PATH[tiger.wp];
      if(tigerStepTowards(x,z,.55)<=.6)tiger.wp--;
      return;
    }
    const distHome=Math.hypot(homeX-tiger.x,homeZ-tiger.z);
    if(distHome>.15){
      const step=Math.min(distHome,1.15);
      tiger.angle=Math.atan2(homeX-tiger.x,homeZ-tiger.z);
      tiger.x+=Math.sin(tiger.angle)*step;
      tiger.z+=Math.cos(tiger.angle)*step;
      tiger.moving=true;
    }else{
      tiger.angle=Math.PI/2;
      if(tiger.mode==='return'){
        tiger.mode='front';
        tiger.nextHungryAt=at+tigerHungryDelay();
        if(tiger.grillUntil)tigerNotice('胖虎：串烤好了，谁要来一串？',28);
        tiger.grillUntil=0;
      }
    }
    return;
  }
  const protectedPlayer=protectedPlayers.find(p=>target.target===p.identityId) ||
    protectedPlayers.sort((a,b)=>Math.hypot(a.x-target.x,a.z-target.z)-Math.hypot(b.x-target.x,b.z-target.z))[0];
  const newlyEngaged=tiger.targetId!==target.id;
  tiger.targetId=target.id;
  tiger.protectedId=protectedPlayer?.identityId||null;
  if(newlyEngaged&&protectedPlayer)
    send(protectedPlayer.ws,{type:'notice',text:'胖虎挡在你面前，正在帮你打退 '+target.name+'！'});
  const dist=Math.hypot(target.x-tiger.x,target.z-tiger.z);
  tiger.angle=Math.atan2(target.x-tiger.x,target.z-tiger.z);
  if(tiger.windup){
    if(at<tiger.windup)return;
    tiger.windup=0;
    tiger.tx=target.x;tiger.tz=target.z;
    tiger.nextAction=at+1050;
    if(target.hp<=0||dist>4.8)return;
    const dmg=target===boss?60:target===elite?45:34;
    target.sleepUntil=0;target.hp=Math.max(0,target.hp-dmg);
    Battle.endWindup(target);
    target.nextAction=Math.max(target.nextAction||0,at+1800);
    target.goal=null;
    const dx=target.x-tiger.x,dz=target.z-tiger.z,len=Math.hypot(dx,dz)||1,push=target===boss?.8:1.5;
    pushWorldTarget(target,dx/len*push,dz/len*push,.45);
    if(!target.hp){
      const creditP=protectedPlayer||nearestHelperPlayer(target.x,target.z,20);
      finishEnemy(target,at,creditP?.identityId);
      for(const p of visitors){
        if(p===protectedPlayer||Math.hypot(p.x-tiger.x,p.z-tiger.z)<20)
          send(p.ws,{type:'notice',text:'胖虎帮你击败了 '+target.name+'！'});
      }
      tiger.targetId=tiger.protectedId=null;
    }
    return;
  }
  if(dist>3.1){
    const step=Math.min(dist-2.7,1.2);
    // Reach a raider that has stopped just outside the observation area's safe zone.
    tiger.x=clamp(tiger.x+Math.sin(tiger.angle)*step,partyOffset[0]-77,partyOffset[0]-38);
    tiger.z=clamp(tiger.z+Math.cos(tiger.angle)*step,partyOffset[1]-16,partyOffset[1]+16);
    tiger.moving=true;
    return;
  }
  if(at>=tiger.nextAction){
    tiger.windup=at+380;
    tiger.tx=target.x;tiger.tz=target.z;
  }
}
function guardTick(at){
  for(const fan of npcs){
    if(!fan.fan || !fan.hp) continue;
    const zone=GUARD_ZONES[fan.guardZone];
    if(!zone) continue;
    const hostileInZone=()=>npcs.find(n=>n.hostile&&n.hp>0&&
      sanctuaryAt(n.x,n.z)?.id===fan.guardZone &&
      Math.hypot(n.x-fan.x,n.z-fan.z)<=11) || null;
    if(fan.windup){
      if(at<fan.windup) continue;
      fan.windup=0;
      fan.nextGuardAt=at+1200;
      const target=hostileInZone();
      if(!target) continue;
      const dmg=fan.guardDmg||12;
      target.sleepUntil=0;target.hp=Math.max(0,target.hp-dmg);
      Battle.endWindup(target);
      target.nextAction=Math.max(target.nextAction||0,at+1100);
      broadcast({type:'guardStrike',from:fan.id,name:fan.name,targetId:target.id,
        x:target.x,z:target.z,dmg});
      if(!target.hp){
        const creditP=nearestHelperPlayer(target.x,target.z,22)||nearestHelperPlayer(zone.x,zone.z,30);
        finishEnemy(target,at,creditP?.identityId);
        for(const p of players.values()){
          if(p.ws&&!p.hall&&Math.hypot(p.x-zone.x,p.z-zone.z)<30)
            send(p.ws,{type:'notice',text:`${fan.name} 打退了 ${target.name}！`});
        }
      }
      continue;
    }
    if(at<(fan.nextGuardAt||0)) continue;
    const target=hostileInZone();
    if(!target) continue;
    fan.angle=Math.atan2(target.x-fan.x,target.z-fan.z);
    fan.tx=target.x; fan.tz=target.z;
    fan.castMs=420; fan.windup=at+420;
  }
}
function mallGuardTick(at, visitors){
  for(const [id,until] of mallWanted) if(at>until) mallWanted.delete(id);
  const wanted=[];
  for(const id of mallWanted.keys()){
    const p=players.get(id);
    if(p&&p.hp>0&&!p.hall) wanted.push(p);
  }
  for(const g of npcs){
    if(!g.mallGuard||!g.hp) continue;
    let target=null,best=Infinity,targetIsNpc=false;
    for(const p of wanted){
      if(!inMall(p.x,p.z,8)) continue;
      const d=Math.hypot(p.x-g.x,p.z-g.z);
      if(d<best){best=d;target=p;targetIsNpc=false;}
    }
    // 反派被引到奥莱：保安一并出手赶走（仍只在奥莱范围内）
    for(const n of npcs){
      if(!n.hostile||!n.hp) continue;
      if(!inMall(n.x,n.z,2)) continue;
      const d=Math.hypot(n.x-g.x,n.z-g.z);
      if(d<best){best=d;target=n;targetIsNpc=true;}
    }
    if(g.windup){
      if(at<g.windup) continue;
      g.windup=0; g.nextAction=at+1100;
      if(!target||Math.hypot(target.x-g.x,target.z-g.z)>3.2) continue;
      if(at<(target.shieldUntil||0)) continue;
      if(targetIsNpc){
        g.assistId=nearestHelperPlayer(target.x,target.z,20)?.identityId || g.assistId || null;
        applyStrike(g,target,target,{weaponId:'baton',dmg:14},at);
        broadcast({type:'guardStrike',from:g.id,name:g.name,targetId:target.id,x:target.x,z:target.z,dmg:14});
      }else{
        applyStrike(g,target,null,{weaponId:'baton',dmg:14},at);
        broadcast({type:'guardStrike',from:g.id,name:g.name,targetId:target.identityId,x:target.x,z:target.z,dmg:14});
        if(target.hp>0) send(target.ws,{type:'notice',text:`${g.name}：奥莱内别打架，有事去练武场！`});
      }
      continue;
    }
    if(target){
      const d=Math.hypot(target.x-g.x,target.z-g.z);
      g.angle=Math.atan2(target.x-g.x,target.z-g.z);
      g.tx=target.x; g.tz=target.z;
      if(d>2.2){
        const step=Math.min(d,1.35);
        g.x+=Math.sin(g.angle)*step;
        g.z+=Math.cos(g.angle)*step;
        g.moving=true;
      }else{
        g.moving=false;
        if(at>=(g.nextAction||0)){ g.castMs=520; g.windup=at+520; }
      }
    }else{
      const d=Math.hypot(g.homeX-g.x,g.homeZ-g.z);
      if(d>0.4){
        g.angle=Math.atan2(g.homeX-g.x,g.homeZ-g.z);
        g.x+=Math.sin(g.angle)*Math.min(d,1.05);
        g.z+=Math.cos(g.angle)*Math.min(d,1.05);
        g.moving=true; g.tx=g.homeX; g.tz=g.homeZ;
      }else g.moving=false;
    }
  }
}
// 大星健身私教：引怪到健身角她就出手（比保安强一档，伤害 18），离开她的活动范围就回去接着练
function daxingTick(at){
  const g=npcs.find(n=>n.id==='daxing'&&n.fitnessCoach);
  if(!g||!g.hp)return;
  const homeX=g.homeX??DAXING_POINT.x, homeZ=g.homeZ??DAXING_POINT.z;
  const nearHome=(x,z,r)=>Math.hypot(x-homeX,z-homeZ)<=r;
  let target=null,best=Infinity;
  for(const n of npcs){
    if(!n.hostile||!n.hp||n.room==='theater'||n.room?.startsWith('encore-'))continue;
    const nearCoach=nearHome(n.x,n.z,12);
    const tp=n.target?players.get(n.target):null;
    const threatening=tp&&tp.hp>0&&!tp.hall&&nearHome(tp.x,tp.z,10);
    if(!nearCoach&&!threatening)continue;
    const d=Math.hypot(n.x-g.x,n.z-g.z);
    if(d<best){best=d;target=n;}
  }
  if(target) g.assistId=nearestHelperPlayer(target.x,target.z,20)?.identityId || nearestHelperPlayer(homeX,homeZ,16)?.identityId || g.assistId || null;
  if(g.windup){
    if(at<g.windup)return;
    g.windup=0; g.nextAction=at+1100;
    if(!target||Math.hypot(target.x-g.x,target.z-g.z)>3.4)return;
    applyStrike(g,target,target,{weaponId:'fitness',dmg:FITNESS_DMG},at);
    broadcast({type:'guardStrike',from:g.id,name:g.name,targetId:target.id,x:target.x,z:target.z,dmg:FITNESS_DMG});
    return;
  }
  if(target){
    const d=Math.hypot(target.x-g.x,target.z-g.z);
    g.angle=Math.atan2(target.x-g.x,target.z-g.z);
    g.tx=target.x; g.tz=target.z;
    if(d>2.3){
      const step=Math.min(d,1.35);
      const nx=g.x+Math.sin(g.angle)*step, nz=g.z+Math.cos(g.angle)*step;
      if(nearHome(nx,nz,14)){ g.x=nx; g.z=nz; g.moving=true; }
      else g.moving=false;
      Rules.pushWalls(g,.45);
    }else{
      g.moving=false;
      if(at>=(g.nextAction||0)){ g.castMs=520; g.windup=at+520; }
    }
    return;
  }
  const dh=Math.hypot(homeX-g.x,homeZ-g.z);
  if(dh>0.4){
    g.angle=Math.atan2(homeX-g.x,homeZ-g.z);
    g.x+=Math.sin(g.angle)*Math.min(dh,1.05); g.z+=Math.cos(g.angle)*Math.min(dh,1.05);
    g.moving=true; g.tx=homeX; g.tz=homeZ;
    Rules.pushWalls(g,.45);
  }else{ g.moving=false; g.angle=Math.PI; }
}
const NURSE_CHASE_LINES={
  'nurse-1':['那是医院的救护车，不是网约车！','抢救护车，你要不要脸！','站住！再开我喊保安了！','病人还等着呢，你有没有良心！','别跑了，我记住你车牌了！','把车停下，不然我追到你下不了车！'],
  'nurse-2':['喂！那是医院的救护车！','开走之前问过我们了吗！','停下！我跑得比你快你信不信！','再开我就喊保安大壮了！','医院的车你也敢顺走？','别让我追上你！'],
};
const ambulanceAi={lastAt:0,route:[],routeIdx:0,returningBy:null,lineAt:0,staminaBy:{}};
function speakNpc(n,text,ms=3200){
  if(!n||!text)return;
  broadcast({type:'npcSay',id:n.id,name:n.name,text,ms},null,n.room||'world');
}
function nurseById(id){return npcs.find(n=>n.id===id&&n.nurse&&n.hp)||null;}
function ambulanceAtHome(c){return Math.hypot(c.x-AMBULANCE_HOME.x,c.z-AMBULANCE_HOME.z)<2.4;}
function nurseAtPost(n){return Math.hypot(n.x-(n.homeX??n.x),n.z-(n.homeZ??n.z))<1.2;}
function resetNurseTask(n){ if(!n)return; n.ambState=null; n.inCar=false; n.stamina=55; n.nextLineAt=0; n.ambTellUntil=0; }
function startAmbulanceChase(n,quiet=false){
  if(!n||n.ambState||n.inCar)return;
  n.ambState='chase'; n.inCar=false; n.stamina=55; n.targetId=null; n.nextLineAt=now()+(quiet?900:200); n.ambTellUntil=0;
  ambulanceAi.returningBy=null;
  if(!quiet)speakNpc(n,n.id==='nurse-1'?'救护车被开走了？我这就去追！':'谁把救护车开走了！我去追！',2800);
}
function ambulanceRouteToHome(x,z){
  const pts=[];
  const thetaH=Math.atan2(AMBULANCE_HOME.z,AMBULANCE_HOME.x);
  const r=116;
  const ringPoint=a=>({x:r*Math.cos(a),z:r*Math.sin(a)});
  const addRingArc=(fromA,toA)=>{
    let d=toA-fromA; while(d>Math.PI)d-=2*Math.PI; while(d<-Math.PI)d+=2*Math.PI;
    const n=Math.max(1,Math.ceil(Math.abs(d)/0.24));
    for(let i=1;i<=n;i++)pts.push(ringPoint(fromA+d*i/n));
  };
  const rad=Math.hypot(x,z);
  if(z<-128 && Math.abs(x)<135){
    pts.push({x:0,z:-134});
    pts.push({x:0,z:-116});
    addRingArc(-Math.PI/2,thetaH);
  }else if(rad>108){
    const a0=Math.atan2(z,x);
    addRingArc(a0,thetaH);
  }
  pts.push({x:AMBULANCE_HOME.x,z:AMBULANCE_HOME.z});
  return pts;
}
function ambulanceNpcTick(at){
  const dt=Math.min(.2,Math.max(.016,(at-(ambulanceAi.lastAt||at-60))/1000));
  ambulanceAi.lastAt=at;
  const amb=carById.get('ambulance');
  if(!amb)return;
  const drvId=(typeof amb.driver==='string'&&amb.driver.startsWith(NPC_DRIVER_PREFIX))?amb.driver.slice(NPC_DRIVER_PREFIX.length):null;
  const nurseDrv=drvId?nurseById(drvId):null;
  if(!nurseDrv && drvId){ amb.driver=null; broadcastCars(); }

  // 到院：清掉所有出车任务
  if(!drvId && ambulanceAtHome(amb)){
    if(ambulanceAi.route.length){ambulanceAi.route=[];ambulanceAi.routeIdx=0;}
    for(const n of npcs){
      if(!n.nurse)continue;
      if(n.ambState){
        const wasDriving=n.inCar;
        resetNurseTask(n);
        if(wasDriving){n.x=n.homeX??n.x;n.z=n.homeZ??n.z;}
        n.moving=false;
      }
    }
    ambulanceAi.returningBy=null;
    return;
  }

  // 护士正在开车回院
  if(nurseDrv){
    const n=nurseDrv;
    if(!n.inCar){n.inCar=true;n.ambState='drive_home';n.stamina=55;}
    if(!ambulanceAi.route.length){ambulanceAi.route=ambulanceRouteToHome(amb.x,amb.z);ambulanceAi.routeIdx=0;}
    const tgt=ambulanceAi.route[Math.min(ambulanceAi.routeIdx,ambulanceAi.route.length-1)];
    const dx=tgt.x-amb.x, dz=tgt.z-amb.z, dist=Math.hypot(dx,dz);
    if(dist<2.4){
      ambulanceAi.routeIdx++;
      if(ambulanceAi.routeIdx>=ambulanceAi.route.length){
        amb.x=AMBULANCE_HOME.x; amb.z=AMBULANCE_HOME.z; amb.rot=AMBULANCE_HOME.rot; amb.speed=0; amb.lastMoveAt=0; amb.driver=null;
        n.inCar=false; n.ambState=null; n.moving=false; n.x=n.homeX??n.x; n.z=n.homeZ??n.z; n.angle=Math.PI; n.stamina=55;
        ambulanceAi.route=[]; ambulanceAi.routeIdx=0; ambulanceAi.returningBy=null;
        for(const o of npcs)if(o.nurse&&o!==n&&o.ambState)resetNurseTask(o);
        speakNpc(n,'车归位了，下次谁再乱开我可真生气了。',3200);
        broadcastCars(); saveVehicleState(amb,true);
        return;
      }
    }else{
      const want=Math.atan2(dx,dz);
      let da=want-amb.rot; while(da>Math.PI)da-=2*Math.PI; while(da<-Math.PI)da+=2*Math.PI;
      amb.rot+=Math.max(-dt*2.5,Math.min(dt*2.5,da));
      const spd=Math.abs(da)>0.8?4.2:9.2;
      const step=Math.min(dist,spd*dt);
      amb.x+=Math.sin(amb.rot)*step; amb.z+=Math.cos(amb.rot)*step;
      Rules.pushWalls(amb,1.35);
      const rr=Math.hypot(amb.x,amb.z); if(rr>WORLD_R-3){amb.x*=(WORLD_R-3)/rr;amb.z*=(WORLD_R-3)/rr;}
      n.x=amb.x; n.z=amb.z; n.angle=amb.rot; n.moving=true; n.tx=amb.x; n.tz=amb.z;
      saveVehicleState(amb);
      return;
    }
  }

  // 救护车被玩家开走/遗弃：没有护士在追则派一位出发
  const anyChasing=npcs.some(n=>n.nurse&&n.hp&&(n.ambState==='chase'||n.ambState==='tired_return'||n.ambState==='tell'||n.ambState==='drive_home'||n.inCar));
  if(!anyChasing){
    const l=nurseById('nurse-1')||nurseById('nurse-2');
    if(l)startAmbulanceChase(l,true);
  }

  for(const n of npcs){
    if(!n.nurse||!n.hp||!n.ambState||n.inCar)continue;
    if(n.ambState==='chase'){
      const d=Math.hypot(amb.x-n.x,amb.z-n.z);
      // 远距离（机场/外圈）沿环路跑，避免直线卡在建筑里
      let chaseX=amb.x, chaseZ=amb.z;
      if(d>130){
        const needPlan=!n.chaseRoute||at>(n.chasePlanAt||0)||Math.hypot(amb.x-(n.chaseTx||0),amb.z-(n.chaseTz||0))>18;
        if(needPlan){
          const r=116, th1=Math.atan2(n.z,n.x), th2=Math.atan2(amb.z,amb.x);
          const pts=[{x:r*Math.cos(th1),z:r*Math.sin(th1)}];
          let da=th2-th1; while(da>Math.PI)da-=2*Math.PI; while(da<-Math.PI)da+=2*Math.PI;
          const steps=Math.max(1,Math.ceil(Math.abs(da)/0.26));
          for(let i=1;i<=steps;i++){ const a=th1+da*i/steps; pts.push({x:r*Math.cos(a),z:r*Math.sin(a)}); }
          pts.push({x:amb.x,z:amb.z});
          n.chaseRoute=pts; n.chaseIdx=0; n.chasePlanAt=at+1400; n.chaseTx=amb.x; n.chaseTz=amb.z;
        }
        const rt=n.chaseRoute;
        while(rt&&n.chaseIdx<rt.length-1&&Math.hypot(rt[n.chaseIdx].x-n.x,rt[n.chaseIdx].z-n.z)<3.0)n.chaseIdx++;
        const wp=rt&&rt[n.chaseIdx]; if(wp){chaseX=wp.x;chaseZ=wp.z;}
      }else{ n.chaseRoute=null; }
      const td=Math.hypot(chaseX-n.x,chaseZ-n.z);
      n.angle=Math.atan2(chaseX-n.x,chaseZ-n.z); n.tx=chaseX; n.tz=chaseZ; n.targetId=null;
      const occupied=!!amb.driver;
      if(!occupied && d<2.6 && Math.abs(amb.speed||0)<2.5){
        // 抓到空车，开回医院
        n.inCar=true; n.ambState='drive_home'; n.stamina=55; n.chaseRoute=null;
        amb.driver=NPC_DRIVER_PREFIX+n.id; amb.speed=0; amb.lastMoveAt=0;
        n.x=amb.x; n.z=amb.z; n.moving=false;
        ambulanceAi.route=ambulanceRouteToHome(amb.x,amb.z); ambulanceAi.routeIdx=0; ambulanceAi.returningBy=n.id;
        speakNpc(n,'抓到你了！车我开回医院。',3000);
        broadcastCars(); saveVehicleState(amb,true);
        continue;
      }
      if(td>1.2){
        const step=Math.min(td,7.5*dt);
        n.x+=Math.sin(n.angle)*step; n.z+=Math.cos(n.angle)*step;
        Rules.pushWalls(n,.42);
        n.moving=true;
      }else{ n.moving=false; if(occupied && !n.nextNagAt){n.nextNagAt=at+1600;} }
      if(occupied && at>=(n.nextNagAt||0)){ n.nextNagAt=at+2400; speakNpc(n,'下车！把救护车还给我们！',2400); }
      n.stamina=(n.stamina??55)-dt;
      if(at>=(n.nextLineAt||0)){
        const lines=NURSE_CHASE_LINES[n.id]||NURSE_CHASE_LINES['nurse-1'];
        speakNpc(n,lines[(ambulanceAi.lineAt++)%lines.length],3000);
        n.nextLineAt=at+3200+Math.floor(Math.random()*900);
      }
      if(n.stamina<=0){
        n.ambState='tired_return'; n.moving=true; n.targetId=null;
        const partner=n.id==='nurse-1'?'Lucy':'Lily';
        speakNpc(n,'我不行了……我回去叫 '+partner+' 来追！',3400);
      }
    }else if(n.ambState==='tired_return'){
      const hx=n.homeX??n.x, hz=n.homeZ??n.z, d=Math.hypot(hx-n.x,hz-n.z);
      n.angle=Math.atan2(hx-n.x,hz-n.z); n.tx=hx; n.tz=hz;
      if(d>0.8){
        const step=Math.min(d,4.4*dt);
        n.x+=Math.sin(n.angle)*step; n.z+=Math.cos(n.angle)*step; Rules.pushWalls(n,.42); n.moving=true;
      }else{
        n.x=hx; n.z=hz; n.moving=false; n.ambState='tell'; n.ambTellUntil=at+1600;
        const other=npcById(n.id==='nurse-1'?'nurse-2':'nurse-1');
        if(other){n.angle=Math.atan2(other.x-n.x,other.z-n.z);n.tx=other.x;n.tz=other.z;}
        const partner=n.id==='nurse-1'?'Lucy':'Lily';
        speakNpc(n,partner+'！救护车又被开走了，你快去追！',3600);
      }
    }else if(n.ambState==='tell'){
      n.moving=false;
      if(!n.ambTellUntil)n.ambTellUntil=at+1600;
      if(at>=n.ambTellUntil){
        const otherId=n.id==='nurse-1'?'nurse-2':'nurse-1';
        const other=npcById(otherId);
        resetNurseTask(n);
        if(other&&!other.ambState&&!other.inCar)startAmbulanceChase(other,false);
      }
    }else if(n.ambState==='drive_home'){
      // 由 nurseDrv 分支处理；如果车辆不是她的，说明状态失效
      if(amb.driver!==NPC_DRIVER_PREFIX+n.id){resetNurseTask(n);n.x=n.homeX??n.x;n.z=n.homeZ??n.z;}
    }
  }
}
function npcById(id){return npcs.find(n=>n.id===id)||null;}
function nurseTick(at){
  for(const n of npcs){
    if(!n.nurse||!n.hp||n.ambState||n.inCar) continue;
    let target=null,best=Infinity;
    for(const p of players.values()){
      if(p.hall||p.state!=='alive'||p.hp<=0||p.hp>=p.maxHp*0.6) continue;
      if(!inMall(p.x,p.z,4)) continue;
      const d=Math.hypot(p.x-n.x,p.z-n.z);
      if(d<best){best=d;target=p;}
    }
    // 两名护士不抢同一人
    if(target){
      for(const o of npcs){
        if(o!==n&&o.nurse&&o.targetId===target.identityId){ target=null; break; }
      }
    }
    if(!target){
      n.targetId=null;
      const dh=Math.hypot(n.homeX-n.x,n.homeZ-n.z);
      if(dh>0.4){
        n.angle=Math.atan2(n.homeX-n.x,n.homeZ-n.z);
        n.x+=Math.sin(n.angle)*Math.min(dh,1.1); n.z+=Math.cos(n.angle)*Math.min(dh,1.1);
        n.moving=true; n.tx=n.homeX; n.tz=n.homeZ;
      }else{ n.moving=false; n.angle=Math.PI; }
      continue;
    }
    n.targetId=target.identityId;
    const d=Math.hypot(target.x-n.x,target.z-n.z);
    n.angle=Math.atan2(target.x-n.x,target.z-n.z); n.tx=target.x; n.tz=target.z;
    if(d>2.4){
      const step=Math.min(d,1.45);
      n.x+=Math.sin(n.angle)*step; n.z+=Math.cos(n.angle)*step; n.moving=true;
    }else{
      n.moving=false;
      if(at>=(n.nextAction||0)){
        n.nextAction=at+250;
        target.hp=Math.min(target.maxHp,target.hp+3);
        saveCharacter(target); sendCombat(target);
        send(target.ws,{type:'npcHeal'});
        broadcast({type:'nurseHeal',from:n.id,name:n.name,targetId:target.identityId,x:target.x,z:target.z});
      }
    }
  }
}
// ===== 旮旯剧场副本：孙峥与两名托儿 =====
function theaterPlayersAlive(){
  return [...players.values()].filter(p=>(p.room||'world')==='theater' && p.state==='alive' && p.hp>0 && !p.racing);
}
function engageTheater(at, target=null){
  const playersIn=theaterPlayersAlive();
  if(!playersIn.length)return;
  for(const n of theaterNpcs){
    if(!n.hp)continue;
    n.aggroUntil=at+12000;
    if(!n.target || !playersIn.some(p=>p.identityId===n.target)){
      const t=target||playersIn.reduce((a,b)=>Math.hypot(a.x-n.x,a.z-n.z)<=Math.hypot(b.x-n.x,b.z-n.z)?a:b);
      n.target=t.identityId;
    }
  }
}
function theaterHitPlayer(n,p,base,at,weaponId){
  if(!p || p.hp<=0 || p.state!=='alive')return;
  if(evade(p,n,at)){
    sendCombat(p);
    send(p.ws,{type:'hit',from:n.id,name:n.name,weaponId,dmg:0,dodged:true,hp:Math.ceil(p.hp),maxHp:p.maxHp});
    return;
  }
  const levelMul=Rules.incomingDamageMul(n.level||1,p.level||1);
  const ribbon=at<n.weaken ? .8 : 1;
  const raw=base*levelMul*ribbon;
  const dmg=wardDamage(p,Rules.mitigate(raw,playerArmor(p)),at);
  if(dmg>0){ p.sleepUntil=0; p.lastCombatAt=at; }
  p.hp=Math.max(0,p.hp-dmg);
  send(p.ws,{type:'hit',from:n.id,name:n.name,weaponId,dmg,resisted:levelMul>1.01,hp:Math.ceil(p.hp),maxHp:p.maxHp});
  if(p.hp<=0&&inTrial(p)){p.moving=false;p.combatEpoch++;sendCombat(p)}
  else if(p.hp<=0) killPlayer(p,n,weaponId);
  else { saveCharacter(p); sendCombat(p); }
}
function theaterTick(at){
  const inRoom=theaterPlayersAlive();
  const boss=theaterNpcById.get('sunzheng');
  // 60 秒整组重生
  if(boss.hp<=0 && boss.respawnAt && at>=boss.respawnAt){
    for(const n of theaterNpcs){
      n.hp=n.maxHp; n.x=n.homeX; n.z=n.homeZ; n.tx=n.homeX; n.tz=n.homeZ; n.angle=0; n.moving=false;
      n.windup=0; n.windupKind=null; n.castMs=0; n.target=null; n.aggroUntil=0; n.dmgBy={}; n.respawnAt=0; n.nextAction=at+700;
    }
    boss.attackCount=0; boss.resummoned=false;
    if(inRoom.length)queueTheaterUpdate();
  }
  if(!inRoom.length){
    // 脱战：活着的敌人回血回位，不算击杀
    let changed=false;
    for(const n of theaterNpcs){
      if(!n.hp)continue;
      if(n.hp<n.maxHp||n.target||n.windup||Math.hypot(n.x-n.homeX,n.z-n.homeZ)>.2){
        changed=true;
        n.hp=n.maxHp; n.windup=0; n.windupKind=null; n.castMs=0; n.target=null; n.aggroUntil=0; n.dmgBy={};
        n.moving=false; n.x=n.homeX; n.z=n.homeZ; n.tx=n.homeX; n.tz=n.homeZ; n.angle=0;
      }
    }
    if(changed)queueTheaterUpdate();
    return;
  }
  // 玩家靠近舞台或已被锁定即开打，两名托儿同时参战
  if(boss.hp>0 && inRoom.some(p=>Math.hypot(p.x-boss.x,p.z-boss.z)<=11.5)){
    engageTheater(at);
  }
  for(const n of theaterNpcs){
    if(!n.hp){ n.moving=false; continue; }
    if(turnMonster(n,at)){Battle.endWindup(n);n.moving=false;continue;}
    // 半血召唤：死掉的托儿补回，场上最多 2 名
    if(n===boss && !boss.resummoned && boss.hp<=boss.maxHp*.5 && boss.hp>0){
      boss.resummoned=true;
      for(const sh of theaterNpcs){
        if(!sh.shill||sh.hp>0)continue;
        sh.hp=sh.maxHp; sh.x=sh.homeX; sh.z=sh.homeZ; sh.tx=sh.homeX; sh.tz=sh.homeZ; sh.angle=0;
        sh.windup=0; sh.windupKind=null; sh.castMs=0; sh.target=null; sh.dmgBy={}; sh.nextAction=at+600; sh.aggroUntil=at+12000;
      }
      speakNpc(boss,'托儿，快上来！',2800);
    }
    if(n.windup){
      if(at<n.windup) continue;
      const kind=n.windupKind;
      n.windup=0; n.windupKind=null; n.castMs=0;
      const playersNow=theaterPlayersAlive();
      if(n===boss){
        if(kind==='aoe'){
          for(const p of playersNow){
            if(Math.hypot(p.x-n.x,p.z-n.z)<=n.aoeRange) theaterHitPlayer(n,p,n.aoeDmg,at,'boss');
          }
        }else{
          const p=playersNow.find(q=>q.identityId===n.windupTarget);
          if(p && Math.hypot(p.x-n.x,p.z-n.z)<=n.atkRange+1.4) theaterHitPlayer(n,p,n.baseDmg,at,'boss');
        }
      }else{
        const p=playersNow.find(q=>q.identityId===n.windupTarget);
        if(p && Math.hypot(p.x-n.x,p.z-n.z)<=n.atkRange+1.0) theaterHitPlayer(n,p,n.baseDmg,at,'npc');
      }
      continue;
    }
    // 目标选择
    let target=inRoom.find(p=>p.identityId===n.target && at<(n.aggroUntil||0));
    if(!target && at<(n.aggroUntil||0)){
      target=inRoom.reduce((a,b)=>Math.hypot(a.x-n.x,a.z-n.z)<=Math.hypot(b.x-n.x,b.z-n.z)?a:b);
    }
    if(!target){
      // 没被拉仇恨时缓慢回位
      const dh=Math.hypot(n.homeX-n.x,n.homeZ-n.z);
      if(dh>.15){
        const step=Math.min(dh,n.speed*.25);
        n.angle=Math.atan2(n.homeX-n.x,n.homeZ-n.z);
        n.x+=Math.sin(n.angle)*step; n.z+=Math.cos(n.angle)*step; n.moving=true;
        n.tx=n.homeX; n.tz=n.homeZ;
      }else{
        n.moving=false;
        n.angle=0;
      }
      n.target=null;
      continue;
    }
    n.target=target.identityId;
    const d=Math.hypot(target.x-n.x,target.z-n.z);
    n.angle=Math.atan2(target.x-n.x,target.z-n.z);
    n.tx=target.x; n.tz=target.z;
    const desired=n===boss?n.atkRange:n.atkRange;
    if(d>desired){
      const step=Math.min(d-desired*.85,n.speed*.25);
      let nx=clamp(n.x+Math.sin(n.angle)*step,-8.0,8.0), nz=clamp(n.z+Math.cos(n.angle)*step,-8.2,18.6);
      // 彼此留一点距离，避免完全重叠
      for(const o of theaterNpcs){
        if(o===n||!o.hp)continue;
        const min=.9, dd=Math.hypot(nx-o.x,nz-o.z);
        if(dd>0&&dd<min){ nx+=(nx-o.x)/dd*(min-dd); nz+=(nz-o.z)/dd*(min-dd); }
      }
      n.x=clamp(nx,-8.0,8.0); n.z=clamp(nz,-8.2,18.6);
      n.moving=true;
    }else{
      n.moving=false;
    }
    if(d<=desired+1.0 && at>=n.nextAction){
      n.attackCount=(n.attackCount||0)+1;
      const kind=n===boss?(n.attackCount%3===0?'aoe':'single'):'single';
      n.windupKind=kind; n.windupTarget=target.identityId;
      n.windup=at+n.windupMs; n.castMs=n.windupMs;
      n.nextAction=at+n.attackMs;
      if(kind==='aoe'){ n.tx=n.x; n.tz=n.z; } else { n.tx=target.x; n.tz=target.z; }
      if(n.shill && at>=(n.nextSayAt||0)){
        n.nextSayAt=at+9000;
        const line=n.id==='shill-a'?'好！孙老师厉害！':'听孙老师的，一起上！';
        speakNpc(n,line,2200);
      }
    }
  }
  queueTheaterUpdate();
}
function npcTick() {
  const at = now();
  glory.update(at);
  theaterTick(at);
  encore.tick(at);fate.tick(at);
  bonfireTick(at);
  spiritTick(at);
  if(at>=nextWave) refreshRaid(at);
  const visitors=[...players.values()].filter(p=>!p.racing && !p.hall && p.state==='alive');
  if(!visitors.length)return;
  if(!boss.hp && at>=bossAt){
    const spots=raidSpots.filter(([x,z])=>visitors.every(p=>Math.hypot(x-p.x,z-p.z)>7));
    if(spots.length){
      spawnNpc(boss,spots[crypto.randomInt(spots.length)]);
      broadcast({type:'notice',text:'首领夜幕公爵出现在城堡外围！'});
    }
  }
  for (const n of [...questThieves, ...questSideMonsters, ...questRabbits, ...questDoves, questShadowBoss]) {
    if (!n.hp && at >= (n.respawnAt || 0)) {
      const spots = n.spots.filter(([x, z]) => visitors.every(p => Math.hypot(x - p.x, z - p.z) > 3));
      // Do not let a crowd standing over every spawn point stall an act.
      if(!spots.length && at>=n.respawnAt+5000)spots.push(...n.spots);
      if (spots.length) spawnNpc(n, spots[crypto.randomInt(spots.length)]);
    }
  }
  // 有人等首领步时，下一只首领提前刷，不让任务干等三分钟
  if (!boss.hp && bossAt - at > 30000 && visitors.some(p => questStepDef('card40', questLineOf(p, 'card40'))?.id === 'shadow')) bossAt = at + 30000;
  tigerTick(at,visitors);
  guardTick(at);
  mallGuardTick(at,visitors);
  daxingTick(at);
  castleGuardTick(at);
  campTick(at);


  nurseTick(at);
  for (const n of npcs) {
    if (!n.hp || n.fan || n.host || n.mallGuard || n.campHelper || n.castleGuard || n.nurse) continue;
    if(n.hostile){hunt(n,at,visitors);continue;}
    if (at < n.nextAction) continue;
      for (const p of visitors) {
        if(Math.hypot(p.x-n.x,p.z-n.z)>n.radius) continue;
        if (p.hp>=p.maxHp) continue;
        p.hp = Math.min(p.maxHp,p.hp+10);
        saveCharacter(p);
        sendCombat(p);
        send(p.ws,{type:'npcHeal'});
      }
      n.nextAction = at+3000;
  }
  syncNpcs();
}
const CLASS_SKILLS=Rules.skills;
function feedback(p,tag,to=p,n=0,from=p){
  broadcast({type:'magic37',tag,from:p.identityId,id:to.identityId||to.id,sx:from.x,sz:from.z,x:to.x,z:to.z,n},null,p.room||'world');
}
function evade(p,m,at){
  if(!p.identityId||!Master.dodge(p,at))return false;
  combatReply(p,'foretell',p.skillCdMs?.foretell||0);
  feedback(p,'闪避');
  const a=Master.path(p,'foretell');
  if(a<0&&m?.hp>0&&legalTarget(p,m,at))applyStrike(p,m,m.hostile?m:null,{weaponId:'reflect',dmg:Math.round(skillPower(p)*-.3*a)},at);
  return true;
}
function wardDamage(p,n,at){
  return Master.absorb(p,Companions.absorb(p,n,at),at,lv=>{
    feedback(p,'破盾');
    if(lv)for(const u of roomNpcs(p)){
      if(!legalTarget(p,u,at)||Rules.range(p,u)>4)continue;
      if(!u.rank&&!u.theaterBoss&&!combatRoom(p)){
        const d=Rules.range(p,u)||1,x=u.x+3*(u.x-p.x)/d,z=u.z+3*(u.z-p.z)/d;
        if(Math.hypot(x,z)<WORLD_R&&!inSafeZone(x,z)&&!sightBlocked(u.x,u.z,x,z))Object.assign(u,{x,z});
      }
      applyStrike(p,u,u,{weaponId:'burst',dmg:Math.round(skillPower(p)*(.4+.4*lv))},at);
    }
  });
}
function turnMonster(n,at){
  if(n.frozen>at)return true;
  if(!(n.confused>at))return false;
  const p=players.get(n.controller);
  if(!p||!p.hp||!legalTarget(p,n,at)||Rules.range(n,p)>32)return false;
  if(!(n.turnHit>at)){
    n.turnHit=at+950;
    const victim=roomNpcs(p).find(u=>u!==n&&legalTarget(p,u,at)&&Rules.range(n,u)<8&&Rules.range(p,u)<32&&!sightBlocked(n.x,n.z,u.x,u.z));
    if(victim){feedback(p,'混乱',victim,0,n);applyStrike(p,victim,victim,{weaponId:'confuse',dmg:Math.round((n.rank?14:8)*n.fury)},at)}
    else{
      n.angle=Math.random()*Math.PI*2;
      const x=n.x+.75*Math.sin(n.angle),z=n.z+.75*Math.cos(n.angle);
      if(!combatRoom(p)&&Math.hypot(x,z)<WORLD_R&&!inSafeZone(x,z)&&!sightBlocked(n.x,n.z,x,z))Object.assign(n,{x,z});
    }
  }
  return true;
}
function skillPower(p){
  return Math.round(Rules.power(classOf(p),p.level,wandAtk(p))*(fitnessActive(p,now())?1.05:1));
}
function areaStrike(p,action,at,test,dmg) {
  const blocked=combatRoom(p)?(()=>false):sightBlocked;
  return Battle.area(p,action,[...roomNpcs(p),...players.values()],
    t=>legalTarget(p,t,at) && test(t) && !blocked(p.x,p.z,t.x,t.z),
    t=>applyStrike(p,t,t.hostile?t:null,{weaponId:action,dmg},at));
}
const bonfires=[];
function bonfireTick(at){
  for(let i=bonfires.length-1;i>=0;i--){
    const b=bonfires[i],owner=players.get(b.ownerId);
    if(!owner || (owner.hall&&!combatRoom(owner)) || owner.hp<=0 || owner.combatEpoch!==b.epoch || at>=b.until){
      bonfires.splice(i,1); broadcast({type:'bonfireEnd',id:b.id},null,b.room||'world'); continue;
    }
    if(at<b.nextTick || !b.ticks) continue;
    b.nextTick+=1000; b.ticks--;
    const blocked=combatRoom(owner)?(()=>false):sightBlocked;
    Battle.area(owner,'bonfire',[...players.values(),...roomNpcs(owner)],
      t=>legalTarget(owner,t,at) && (!t.identityId || squad.canAttack(owner,t,b.mode)) && Rules.range(t,b)<=b.radius && !blocked(b.x,b.z,t.x,t.z),
      t=>applyStrike(owner,t,t.hostile?t:null,{weaponId:'bonfire',dmg:b.dps+(!b.ticks?b.boom||0:0)},at));
  }
}

const spirits = new Map(); // ownerId -> {ownerId,x,z,tx,tz,mode:'attack'|'follow'|'stop',targetId,nextAt}
function spiritTick(at) {
  for (const [ownerId, sp] of [...spirits]) {
    const owner = players.get(ownerId);
    if (!owner || (owner.hall&&!combatRoom(owner)) || owner.state === 'dead' || owner.hp <= 0) { spirits.delete(ownerId); continue; }
    if(sp.room!==(owner.room||'world')){
      Object.assign(sp,{room:owner.room||'world',x:owner.x+1,z:owner.z,targetId:null});
    }
    if (sp.mode === 'stop') { sp.tx = sp.x; sp.tz = sp.z; continue; }
    // 跟随在主人右后方 1.2 米
    const hx = owner.x - Math.sin(owner.rot) * 1.2 + Math.cos(owner.rot) * 0.9;
    const hz = owner.z - Math.cos(owner.rot) * 1.2 - Math.sin(owner.rot) * 0.9;
    let gx = hx, gz = hz;
    if (sp.mode === 'attack') {
      const tgt = sp.targetId ? (players.get(sp.targetId) || roomNpcs(owner).find(n => n.id === sp.targetId)) : null;
      if (legalTarget(owner,tgt,at) && Rules.range(owner,tgt)<=Rules.skillRange+2) { gx=tgt.x;gz=tgt.z; }
      else sp.targetId=null;
    }
    const d = Math.hypot(gx - sp.x, gz - sp.z);
    if (d > 0.3) {
      const step = Math.min(d, d>24?d-1:2.25);
      sp.x += (gx - sp.x) / d * step; sp.z += (gz - sp.z) / d * step;
      sp.angle = Math.atan2(gx - sp.x, gz - sp.z);
    }
    if (sp.mode === 'attack' && at >= sp.nextAt) {
      const tgt = sp.targetId ? (players.get(sp.targetId) || roomNpcs(owner).find(n => n.id === sp.targetId)) : null;
      if(legalTarget(owner,tgt,at) && !(at<tgt.sleepUntil) && Rules.range(tgt,sp)<=2.2 && (combatRoom(owner)||!sightBlocked(owner.x,owner.z,tgt.x,tgt.z))) {
        sp.nextAt = at + 1250;
        const a=Master.path(owner,'summon'),val=skillPower(owner)*Rules.factors.spirit;
        applyStrike(owner,tgt,tgt.hostile?tgt:null,{weaponId:'spirit',dmg:Math.round(val)},at);
        if(a>0){feedback(owner,'火灵',tgt);areaStrike(owner,'ember',at,u=>!u.identityId&&Rules.range(u,tgt)<3,Math.round(.36*a*val))}
        if(a<0){tgt.slowUntil=at+1300;Master.heal(owner,2-a*2);feedback(owner,'水灵',tgt);sendCombat(owner)}
      }
    }
  }
  for(const room of new Set([...players.values()].filter(p=>!p.hall||combatRoom(p)).map(p=>p.room||'world')))broadcast({ type: 'spirits', spirits: [...spirits.values()].filter(s=>s.room===room).map(s => ({ ownerId: s.ownerId, x: +s.x.toFixed(2), z: +s.z.toFixed(2), angle: s.angle || 0, mode: s.mode })) },null,room);
}
// 法考小测（仅旺仔秋秋糖一人有）：出门在外每分钟随机一题（错峰）；弹窗必须答完，限时 15 秒，超时算错。
// 答错 →「伤心」debuff 每秒 -1% 最大生命，一直持续到答对一题为止；答错后 30 秒出下一题，答对后 60 秒出下一题；无奖励。
// 伤心扣死记「愧对于人民，羞愧自杀」。题库答案只存服务器，客户端只拿题干和选项。
// 法考功能已按用户要求下线：默认关闭，仅在显式设置 QUIZ_ENABLED=1 时启用。
const QUIZ_ENABLED = process.env.QUIZ_ENABLED === '1';
const QUIZ_TARGET_ID = 'e7f91303-f860-4f3d-9a72-6ce80455e847';
const QUIZ_TIME_MS = Math.max(3000, Number(process.env.QUIZ_TIME_MS || 15000));
const QUIZ_FIRST_MS = Math.max(500, Number(process.env.QUIZ_FIRST_MS || 60000));
const QUIZ_WRONG_GAP_MS = Math.max(500, Number(process.env.QUIZ_WRONG_MS || 30000));
const QUIZ_RIGHT_GAP_MS = Math.max(500, Number(process.env.QUIZ_RIGHT_MS || 60000));
const QUIZ_BANK = [
  { id: 'q1', subject: '刑法', stem: '法定最高刑为无期徒刑、死刑的，追诉期限为20年；20年后认为必须追诉的，须报请哪个机关核准？', options: ['最高人民检察院', '最高人民法院', '全国人大常委会', '公安部'], answer: 0 },
  { id: 'q2', subject: '刑法', stem: '对正在进行的行凶、杀人、抢劫、强奸、绑架等严重危及人身安全的暴力犯罪采取防卫，造成不法侵害人伤亡的：', options: ['属于防卫过当，应负刑责', '属于正当防卫，不负刑事责任', '属于紧急避险', '构成故意伤害罪'], answer: 1 },
  { id: 'q3', subject: '刑法', stem: '二人以上共同过失犯罪的，应如何处理？', options: ['按共同犯罪处罚', '不以共同犯罪论处，分别处罚', '区分主从犯处罚', '只处罚首要分子'], answer: 1 },
  { id: 'q4', subject: '刑法', stem: '对于累犯和犯罪集团的首要分子，是否适用缓刑？', options: ['可以适用', '应当适用', '不适用缓刑', '由法院视情节决定'], answer: 2 },
  { id: 'q5', subject: '刑诉', stem: '采用刑讯逼供等非法方法收集的犯罪嫌疑人、被告人供述，应当如何处理？', options: ['依法予以排除', '补正后可以使用', '作出说明后可以使用', '由法院自由裁量'], answer: 0 },
  { id: 'q6', subject: '刑诉', stem: '人民法院、人民检察院和公安机关对犯罪嫌疑人取保候审最长不得超过多长时间？', options: ['3个月', '6个月', '12个月', '24个月'], answer: 2 },
  { id: 'q7', subject: '刑诉', stem: '不服地方各级人民法院第一审判决的上诉、抗诉期限是判决书送达之日起多少日？', options: ['5日', '10日', '15日', '30日'], answer: 1 },
  { id: 'q8', subject: '民法', stem: '无处分权人将不动产转让给受让人，受让人善意、以合理价格受让并已办理登记，该不动产所有权归：', options: ['原所有人', '受让人', '双方共有', '转让合同当然无效'], answer: 1 },
  { id: 'q9', subject: '民法', stem: '保证合同对保证方式没有约定或者约定不明确的，保证人按照哪种方式承担保证责任？', options: ['连带责任保证', '一般保证', '合同无效，不承担', '由债权人任意选择'], answer: 1 },
  { id: 'q10', subject: '民法', stem: '自权利受到损害之日起超过多少年，人民法院对民事权利不予保护（有特殊情况的，法院可依申请延长）？', options: ['10年', '15年', '20年', '30年'], answer: 2 },
  { id: 'q11', subject: '民法', stem: '夫妻一方个人财产在婚后产生的孳息和自然增值，除另有约定外，属于：', options: ['夫妻共同财产', '个人财产', '按份共有财产', '共同共有财产'], answer: 1 },
  { id: 'q12', subject: '行政法', stem: '公民、法人或者其他组织认为行政行为侵犯其合法权益，申请行政复议的一般期限是自知道该行政行为之日起多少日？', options: ['15日', '30日', '60日', '90日'], answer: 2 },
  { id: 'q13', subject: '行政法', stem: '经复议的案件，复议机关决定维持原行政行为的，提起行政诉讼的被告是：', options: ['作出原行政行为的行政机关', '复议机关', '原行政机关和复议机关为共同被告', '由原告在两者中选择'], answer: 2 },
  { id: 'q14', subject: '民诉', stem: '因港口作业中发生纠纷提起的诉讼，由哪个人民法院管辖？', options: ['被告住所地法院', '港口所在地法院', '原告住所地法院', '合同履行地法院'], answer: 1 },
  { id: 'q15', subject: '民诉', stem: '当事人不服地方人民法院第一审判决的，上诉期限是判决书送达之日起多少日？', options: ['10日', '15日', '20日', '30日'], answer: 1 },
  { id: 'q16', subject: '商法', stem: '有限责任公司股东会作出修改公司章程、增加或者减少注册资本的决议，必须经代表多少表决权的股东通过？', options: ['过半数', '三分之二以上', '四分之三以上', '全体股东一致'], answer: 1 },
  { id: 'q17', subject: '商法', stem: '人民法院受理破产申请后，债务人对个别债权人的债务清偿，其效力如何？', options: ['有效', '无效', '可撤销', '效力待定'], answer: 1 },
  { id: 'q18', subject: '经济法', stem: '经营者提供商品或者服务有欺诈行为的，增加赔偿的金额为消费者购买商品价款或者接受服务费用的多少倍？', options: ['一倍', '两倍', '三倍', '五倍'], answer: 2 },
  { id: 'q19', subject: '宪法', stem: '根据宪法规定，宪法的修改由谁提议？', options: ['全国人大常委会或者五分之一以上的全国人大代表', '国务院', '全国政协', '国家主席'], answer: 0 },
  { id: 'q20', subject: '法律职业道德', stem: '法官从人民法院离任后多少年内，不得以律师身份担任诉讼代理人或者辩护人？', options: ['1年', '2年', '3年', '5年'], answer: 1 },
];
const isQuizTarget = p => p?.identityId === QUIZ_TARGET_ID;
function finishQuiz(p, at, choice) {
  const { q, attemptId, deadline } = p.quizPending;
  const timeout = at >= deadline;
  const correct = !timeout && choice === q.answer;
  const wasDebuff = !!p.quizDebuff;
  p.quizPending = null;
  p.quizDebuff = !correct;
  p.quizNextAt = at + (correct ? QUIZ_RIGHT_GAP_MS : QUIZ_WRONG_GAP_MS);
  const text = correct
    ? (wasDebuff ? '🎉 恭喜答对！伤心消散。' : '🎉 恭喜答对！')
    : `${timeout ? '⏰ 超时未答' : '😢 答错了'}，伤心了…每秒 -1% 生命，直到答对为止。`;
  p.quizReceipt = { type: 'quizResult', attemptId, correct, timeout, answer: q.answer, debuff: !correct, text };
  console.info('[quiz] settled', attemptId, timeout ? 'timeout' : 'submitted');
  send(p.ws, p.quizReceipt);
}
function quizTick() {
  const at = now();
  const p = players.get(QUIZ_TARGET_ID);
  if (!p) return;
  if (!QUIZ_ENABLED) {
    // 功能下线：撤销进行中的题目和伤心状态，不再弹题、不再扣血。
    if (p.quizPending) {
      const attemptId = p.quizPending.attemptId;
      p.quizPending = null;
      send(p.ws, { type: 'quizResult', attemptId, stale: true, debuff: false, text: '法考小测已暂时下线。' });
    }
    if (p.quizDebuff) { p.quizDebuff = false; sendCombat(p); }
    p.quizNextAt = 0;
    return;
  }
  if (p.session.quizProtocol !== 1) {
    if (!p.quizUpgradeNotified) {
      p.quizUpgradeNotified = true;
      console.info('[quiz] old client, quiz withheld');
      send(p.ws, { type: 'notice', text: '当前页面版本过旧，请重新打开游戏链接更新法考。' });
    }
    return;
  }
  const activeCtx = !p.racing && p.state === 'alive' && p.hp > 0 && !p.hall && !drivenCar(p);
  // 伤心 debuff：每秒 -1% 最大生命（系统伤害，不被安全区/护盾挡），停在室外才继续跳字
  if (p.quizDebuff && activeCtx) {
    p.hp = Math.max(0, p.hp - (p.maxHp || 100) * 0.01 * 0.25);
    if (p.hp <= 0) {
      p.quizDebuff = false;
      p.quizPending = null;
      p.quizNextAt = at + QUIZ_FIRST_MS;
      saveCharacter(p);
      killPlayer(p, { id: 'quiz', name: '愧对于人民，羞愧自杀' }, 'quiz');
      return;
    }
    if (at - (p.lastQuizDamageAt || 0) >= 1000) {
      p.lastQuizDamageAt = at;
      saveCharacter(p);
      sendCombat(p);
      send(p.ws, { type: 'hit', from: 'quiz', name: '法考伤心', weaponId: 'quiz',
        dmg: Math.round((p.maxHp || 100) * 0.01), hp: Math.ceil(p.hp), maxHp: p.maxHp,
        text: '伤心发作，生命 -1%' });
    }
  }
  if (!activeCtx) {
    if (p.quizPending) {
      const { attemptId } = p.quizPending;
      p.quizPending = null;
      p.quizNextAt = at + (p.quizDebuff ? QUIZ_WRONG_GAP_MS : QUIZ_RIGHT_GAP_MS);
      p.quizReceipt = { type: 'quizResult', attemptId, stale: true, debuff: !!p.quizDebuff,
        text: '这道题已结束，稍等下一题。' };
      send(p.ws, p.quizReceipt);
    }
    return;
  }
  if (p.quizPending) {
    if (at >= p.quizPending.deadline) finishQuiz(p, at);
    return;
  }
  if (!p.quizNextAt) p.quizNextAt = at + QUIZ_FIRST_MS;
  if (at >= p.quizNextAt) {
    let q;
    do { q = QUIZ_BANK[crypto.randomInt(QUIZ_BANK.length)]; } while (QUIZ_BANK.length > 1 && q.id === p.quizLastQ);
    p.quizLastQ = q.id;
    const attemptId = crypto.randomUUID();
    p.quizPending = { q, attemptId, deadline: at + QUIZ_TIME_MS };
    console.info('[quiz] issued', attemptId);
    send(p.ws, { type: 'quizQuestion', attemptId, id: q.id, subject: q.subject, stem: q.stem,
      options: q.options, deadlineMs: QUIZ_TIME_MS, debuff: !!p.quizDebuff });
  }
}
function handleQuizAnswer(session, msg) {
  const p = session.player, at = now();
  if (!QUIZ_ENABLED || !p || !isQuizTarget(p)) return;
  const { attemptId, choice } = msg;
  if (attemptId === undefined) {
    console.info('[quiz] legacy client submitted without attempt ID');
    return send(p.ws, { type: 'notice', text: '当前页面版本过旧，请重新打开游戏链接。' });
  }
  if (typeof attemptId !== 'string' || attemptId.length !== 36) return;
  if (attemptId === p.quizReceipt?.attemptId) return send(p.ws, p.quizReceipt);
  if (attemptId !== p.quizPending?.attemptId) {
    return send(p.ws, { type: 'quizResult', attemptId, stale: true, debuff: !!p.quizDebuff,
      text: '这道题已失效，稍等下一题。' });
  }
  if (!Number.isInteger(choice) || choice < 0 || choice >= p.quizPending.q.options.length) return;
  console.info('[quiz] answer received', attemptId);
  finishQuiz(p, at, choice);
}
function handleLeaderboard(session) {
  const p = session.player, at = now();
  if (!p || at < (session.nextLeaderboardAt || 0)) return;
  session.nextLeaderboardAt = at + 3000;
  const online = new Set(players.keys());
  const gold = stmt.boardGold.all().map(r => ({ ...r, classId:supportedClass(r.classId), online: online.has(r.id) }));
  const time = stmt.boardTime.all().map(r => ({ ...r, seconds: Math.round(r.seconds || 0), online: online.has(r.id) }));
  const myGold = Math.round(p.gold || 0);
  const mySeconds = Math.round(db.prepare('SELECT COALESCE(SUM(seconds),0) AS s FROM attendance WHERE player=?').get(p.identityId).s || 0);
  const goldRank = 1 + db.prepare('SELECT COUNT(*) AS n FROM characters WHERE gold>?').get(myGold).n;
  const timeRank = 1 + db.prepare('SELECT COUNT(*) AS n FROM (SELECT player FROM attendance GROUP BY player HAVING SUM(seconds)>?)').get(mySeconds).n;
  send(p.ws, { type: 'leaderboard', gold, time, me: { gold: myGold, seconds: mySeconds, goldRank, timeRank } });
}
function publicPets(p) { return JSON.parse(JSON.stringify(p.pets || freshPets())); }
function sendPetsState(p, extra = {}) { if (p?.ws) send(p.ws, { type: 'petsState', state: publicPets(p), ...extra }); }
function handlePetAction(session, msg) {
  const p = session.player, at = now();
  const resId = String(msg?.requestId || '').slice(0, 80);
  if (!p || !resId) return;
  const prior = stmt.petOpById.get(resId);
  if (prior && prior.player === p.identityId) { try { send(p.ws, JSON.parse(prior.result_json)); } catch (_) {} return; }
  const st = p.pets || (p.pets = freshPets());
  const fail = message => {
    const out = { type: 'petsResult', requestId: resId, ok: false, message, state: publicPets(p) };
    try { stmt.petOpInsert.run(resId, p.identityId, JSON.stringify(out), at); } catch (_) {}
    send(p.ws, out);
  };
  if (p.state !== 'alive' || p.hp <= 0) return fail('倒地时不能照顾牌灵。');
  if (Number(msg.expectedRevision || 0) !== (st.revision || 0)) return fail('牌灵状态已更新，刷新后再试。');
  const action = String(msg.action || '');
  let drawn = null;
  try {
    if(Companions.care[action] && at<(p.petCareNext||0))return fail('让伙伴歇一下。');
    if (action === 'open') {
      if (st.boxes < 1) return fail('还没有红牌盒，打怪有机会掉。');
      drawn = petRoll(st, false);
      st.boxes--;
      st.low = petInfo(drawn).t >= 2 ? 0 : st.low + 1;
      petGive(st, drawn);
    } else if (action === 'redeem') {
      if (st.shards < 12) return fail('需要 12 枚碎片才能换高级牌灵。');
      drawn = petRoll(st, true);
      st.shards -= 12;
      st.red = petInfo(drawn).t === 3 ? 0 : st.red + 1;
      petGive(st, drawn);
    } else if(action==='mode'){
      if(!Companions.modes.includes(msg.mode)||typeof msg.vsPlayers!=='boolean')return fail('请选择有效的出战模式。');
      st.mode=msg.mode;st.vsPlayers=msg.vsPlayers;
      Companions.reset(p);
    } else if (['feed', 'pat', 'bath','play','call','lock', 'equip', 'split'].includes(action)) {
      const cardId = String(msg.cardId || '');
      const entry = st.pets[cardId];
      if (!entry?.n) return fail('还未拥有这只牌灵。');
      const x = petInfo(cardId, entry.xp);
      if (action === 'equip') {
        if (at - (p.lastCombatAt || 0) < 5000) return fail('脱战后才能召唤或收回牌灵。');
        if (at < (p.petEquipAt || 0)) return fail('稍等一下再换牌灵。');
      }
      if (action === 'feed') {
        if (entry.xp >= 70) return fail('已满级，不扣星糖。');
        if (!st.food) return fail('星糖不足，打怪有极低概率掉落。');
        st.food--; entry.xp = Math.min(70, entry.xp + 10);
      } else if (action === 'pat') {
        if (!entry.pet) { entry.pet = true; entry.xp = Math.min(70, entry.xp + 5); }
      } else if (action === 'lock') {
        entry.lock = !entry.lock;
      } else if (action === 'equip') {
        st.active = st.active === cardId ? '' : cardId;
        Companions.reset(p);
        p.petEquipAt = at + 1000;
      } else if (action === 'split') {
        if (entry.lock) return fail('这张牌已锁定，请先解锁。');
        if (entry.n === 1 && st.active === cardId) return fail('请先收回正在出战的牌灵。');
        if (Object.values(st.pets).reduce((a, e) => a + (e.n || 0), 0) <= 1) return fail('请至少保留一只伙伴。');
        entry.n--; st.shards += x.value;
        if(!entry.n)delete st.pets[cardId];
      }
      if(Companions.care[action]){
        p.petCareNext=at+200;
        Companions.bond(entry,action,at);
        if(st.active===cardId)broadcast({type:'petCare',from:p.identityId,action,cardId},null,p.room||'world');
      }
    } else return fail('动作无效。');
  } catch (_) { return fail('操作失败，请重试。'); }
  st.revision++;
  saveCharacter(p); p.lastSaveAt = at;
  const out = { type: 'petsResult', requestId: resId, ok: true, action, cardId:msg.cardId, drawnId: drawn || undefined, state: publicPets(p) };
  try { stmt.petOpInsert.run(resId, p.identityId, JSON.stringify(out), at); } catch (_) {}
  send(p.ws, out);
  sendCombat(p);
}
function petDropForKill(npc, at, participants) {
  const mob = { rabbit: 'rabbit', dove: 'dove', box: 'box', usher: 'usher', shadowBoss: 'shadow' }[npc.questKind];
  if (!mob) return;
  for (const p of participants) {
    p.pets = normalizePets(p.pets);
    const {box,candy}=petDropApply(p.pets,mob);
    saveCharacter(p); p.lastSaveAt = at;
    sendPetsState(p);
    if(box||candy){
      const text=candy ? '🍬 星糖 +1'+(box?'　🃏 红牌盒 +1':'') : '🃏 红牌盒 +1！点右上角爪印进牌灵馆开盒。';
      send(p.ws,{type:'notice',text});
    }
    if (box) {
      broadcast({ type: 'petBoxFx', ownerId: p.identityId, x: npc.x, z: npc.z }, null, p.room || 'world');
    }
  }
}
const tickCompanion=Companions.create({
  players,npcs,pickups,roomNpcs,visible:(it,t,p)=>pickupVisible(it,t)&&canLoot(p,it),collect:collectPickup,legal:legalTarget,strike:applyStrike,power:skillPower,
  emit:(p,event)=>broadcast(event,null,p.room||'world'),
  notify(p,first){
    saveCharacter(p);sendCombat(p);
    if(first){
      sendPetsState(p);
      send(p.ws,{type:'notice',text:'🐾 牌灵首次助战！获得 9 枚碎片。'});
    }
  }
});
function petTick(){
  const at=now();
  for(const p of players.values()){
    if(!p.pets?.active)continue;
    if(p.racing||p.muscleSuit||drivenCar(p))Companions.reset(p);
    else tickCompanion(p,at);
  }
}
function handleSpecial(session, msg) {
  const p = session.player, at = now();
  if (!p || p.hall || p.hp <= 0 || p.state === 'dead' || drivenCar(p)) return;
  const wanted = String(msg?.skillId || '');
  const unlocked = wanted==='muscle' ? hasMuscleAccess(p) : parseSpecialSkills(p.mySpecials).includes(wanted);
  const sk = wanted && own(SPECIAL_SKILLS, wanted) && unlocked ? SPECIAL_SKILLS[wanted] : null;
  if (!sk) return sendError(p.ws, '这项特殊技能没有解锁。', 'special');
  if ((sk.id==='taunt'||sk.id==='aforce') && inSafeZone(p.x,p.z)) return sendError(p.ws,'安全区内不能使用控制技能。','special');
  if (sk.id === 'muscle') {
    p.specialCdMs ||= {};
    if (at < (p.specialCdMs.muscle || 0) || at < (p.gcdUntil || 0)) return;
    const room = p.room || 'world';
    if (p.muscleSuit) {
      p.muscleSuit = false;
      loseTiger(at);
    } else {
      if (!hasMuscleAccess(p)) return sendError(p.ws, '需要持有「胖虎的把柄」才能驾驶大胖虎。', 'special');
      if ([...players.values()].some(q=>q!==p && q.muscleSuit)) return sendError(p.ws, '大胖虎正被别人驾驶着。', 'special');
      if (Math.hypot(p.x-tiger.x, p.z-tiger.z) > 6) return sendError(p.ws, '请靠近大胖虎再穿肌肉装。', 'special');
      p.muscleSuit = true;
    }
    p.specialCdMs.muscle = at + sk.cd;
    p.gcdUntil = at + 500;
    broadcast({ type: 'specialSkill', id: 'muscle', name: sk.name, from: p.identityId, casterName: p.name,
      text: p.muscleSuit ? '穿上肌肉装，驾驶大胖虎！' : '脱下肌肉装。', x: p.x, z: p.z, radius: 0, cd: sk.cd, stunMs: 0 }, null, room);
    sendCombat(p);
    syncNpcs();
    return;
  }
  if (p.muscleSuit) return sendError(p.ws, '穿着肌肉装时只能赶路和打招呼，先脱下来再用特殊技能。', 'special');
  p.specialCdMs ||= {};
  if (at < (p.specialCdMs[sk.id] || 0) || at < (p.gcdUntil || 0)) return;
  p.specialCdMs[sk.id] = at + sk.cd;
  p.gcdUntil = at + GCD_MS;
  if ((p.shieldUntil || 0) > at) { p.shieldUntil = 0; sendCombat(p); }
  const next = parseSpecialSkills(p.mySpecials);
  if (!next.includes(sk.id)) next.push(sk.id);
  p.mySpecials = next;
  const room = p.room || 'world';
  broadcast({
    type: 'specialSkill', id: sk.id, name: sk.name, from: p.identityId, casterName: p.name,
    text: sk.shout, x: p.x, z: p.z, radius: sk.range, cd: sk.cd, stunMs: sk.stunMs,
  }, null, room);
  for (const t of [...players.values()]) {
    if (!squad.canAttack(p,t) || t.racing || t.hall || (t.room || 'world') !== room) continue;
    if (t.state === 'dead' || t.hp <= 0) continue;
    if (inSafeZone(t.x, t.z)) continue;
    if (sk.id === 'taunt' && t.gender !== 'male') continue;
    if (Math.hypot(t.x - p.x, t.z - p.z) > sk.range) continue;
    if (at < (t.shieldUntil || 0)) continue;
    if(sk.pct>0 && evade(t,p,at)){
      send(t.ws,{type:'hit',from:p.identityId,name:p.name,weaponId:sk.id,dmg:0,dodged:true,hp:t.hp,maxHp:t.maxHp});
      sendCombat(t);
      continue;
    }
    t.stunUntil = Math.max(t.stunUntil || 0, at + sk.stunMs);
    t.moving = false;
    if (sk.victimLine) {
      send(t.ws, { type: 'victimShout', from: t.identityId, text: sk.victimLine, kind: 'special' });
      broadcast({ type: 'chat', from: t.identityId, name: t.name, text: sk.victimLine, kind: 'special' }, t, room);
    }
    if (sk.pct > 0) {
      const dmg = wardDamage(t,Math.max(1, Math.round((t.maxHp || 100) * sk.pct)),at);
      Companions.note(t,p,at,true);
      if(dmg>0)t.sleepUntil=0;
      t.hp = Math.max(0, t.hp - dmg);
      if (t.hp <= 0) {
        saveCharacter(t);
        killPlayer(t, p, sk.id);
      } else {
        saveCharacter(t);
        sendCombat(t);
        send(t.ws, {
          type: 'hit', from: p.identityId, name: p.name, weaponId: 'taunt', dmg,
          hp: Math.ceil(t.hp), maxHp: t.maxHp, stunnedUntil: t.stunUntil,
          text: '你被嘲讽定住了！',
        });
      }
    } else {
      send(t.ws, { type: 'hit', from: p.identityId, name: p.name, weaponId: sk.id, dmg: 0,
        hp: Math.ceil(t.hp), maxHp: t.maxHp, stunnedUntil: t.stunUntil,
        text: '你被啊Force定住了！' });
      if (t.hp > 0) sendCombat(t);
    }
  }
}
function classSkill(p,msg) {
  const at=now();
  if(!p || (p.hall && !combatRoom(p)) || p.hp<=0 || drivenCar(p)) return;
  const defs=CLASS_SKILLS[p.classId]||[];
  const def=msg.skillId ? defs.find(d=>d.id===msg.skillId) : defs[0];
  if(!def)return;
  const id=def.id,a=Master.path(p,id),lv=Math.abs(a);
  if(id==='doubleFlip')return;
  p.skillCdMs ||= {};
  if(at<(p.skillCdMs[id]||0)) return combatReply(p,id,p.skillCdMs[id],def.name+'冷却中');
  if(at<(p.gcdUntil||0)) return combatReply(p,'lock',p.gcdUntil,'技能准备中');
  const angle=isNum(msg.angle)?msg.angle:p.rot, fx=Math.sin(angle),fz=Math.cos(angle);
  const event={type:'classSkill',id,from:p.identityId,name:p.name,x:p.x,z:p.z,angle,cd:def.cd};
  const damage=Math.round(skillPower(p)*(Rules.factors[id]||1));
  const fail=text=>sendError(p.ws,def.name+'：'+text,'skill');
  const requiresTarget=['pull','snowfall','hypnosis'].includes(id)||(id==='dove'&&a>=0);
  const pick=requiresTarget?pickSkillTarget(p,msg,id==='dove'?20:Rules.skillRange):null;
  if(requiresTarget && !pick) return fail('没有可见的射程内目标');
  const t=pick?.target;
  if(p.fate&&t?.tags?.includes('霸体')&&['hypnosis','pull'].includes(id))return fail('霸体免疫控制');
  if(t){event.tx=t.x;event.tz=t.z;}
  switch(id){
    case 'foretell':
      if(p.fore)return fail('已准备好闪避下一击');
      p.fore=a>0?2:1; sendCombat(p);break;
    case 'suggestion': {
      event.healed=0;
      for(const q of players.values()){
        if(q!==p&&(!(a>0)||!squad.same(p.identityId,q.identityId)||squad.canAttack(p,q)))continue;
        if(!q.hp||p.room!==q.room||Rules.range(q,p)>8+2*lv)continue;
        const add=Master.heal(q,q.maxHp*(a>0 ? .14+.02*lv : a<0 ? .18+.17*lv/3 : .18));
        if(add){event.healed+=add;feedback(p,'治疗',q,add);saveCharacter(q);sendCombat(q)}
      }
      if(!event.healed)return fail('生命已满');
      break;
    }
    case 'ribbon':Master.shield(p,at);feedback(p,'彩带');break;
    case 'fan': {
      event.full=a>0;
      const victims=[...roomNpcs(p),...players.values()].filter(u=>legalTarget(p,u,at)&&Rules.range(p,u)<=10&&(a>0||(u.x-p.x)*fx+(u.z-p.z)*fz>=-1e-8)&&(combatRoom(p)||!sightBlocked(p.x,p.z,u.x,u.z)));
      event.hits=victims.length;
      for(const u of victims){
        applyStrike(p,u,u.hostile?u:null,{weaponId:id,dmg:Math.round(skillPower(p)*(1.9+.14*Math.max(0,a)))},at);
        if(a<0){
          const epoch=p.combatEpoch,gen=u.spawnSeq,mode=squad.mode(p);
          for(let i=1;i<=3;i++)setTimeout(()=>{
            if(players.get(p.identityId)===p&&p.hp>0&&p.combatEpoch===epoch&&u.spawnSeq===gen&&legalTarget(p,u,now())&&(!u.identityId||(players.get(u.identityId)===u&&squad.canAttack(p,u,mode))))
              applyStrike(p,u,u.hostile?u:null,{weaponId:'bleed',dmg:Math.round(skillPower(p)*(.14+.1*lv))},now());
          },900*i)
        }
      }
      break;
    }
    case 'pull': {
      if(t.rank==='boss'||t.boss||t.theaterBoss){
        const d=Rules.range(p,t)||1,x=t.x-2*(t.x-p.x)/d,z=t.z-2*(t.z-p.z)/d;
        if((inTrial(p)&&Math.hypot(x,z)>12)||(!combatRoom(p)&&(Math.hypot(x,z)>WORLD_R||inSafeZone(x,z)||sightBlocked(p.x,p.z,x,z))))return fail('落点不可用');
        Object.assign(p,{x,z,y:0});send(p.ws,{type:'relocate',x,z});applyStrike(p,t,t,{weaponId:id,dmg:Math.round(damage*.6)},at);break;
      }
      if(t.identityId && drivenCar(t))return fail('目标拉不动');
      const x=p.x+fx*2,z=p.z+fz*2;
      if(inTrial(p)?Math.hypot(x,z)>12:(Math.hypot(x,z)>WORLD_R-.5 || inSafeZone(x,z) || sightBlocked(p.x,p.z,x,z) ||
        sightBlocked(t.x,t.z,x,z))) return fail('落点不可用');
      if(a>0)for(const [j,u] of roomNpcs(p).filter(v=>v!==t&&v.rank!=='boss'&&!v.boss&&!v.theaterBoss&&legalTarget(p,v,at)&&Rules.range(v,p)<=30&&(combatRoom(p)||!sightBlocked(v.x,v.z,x,z))).slice(0,1+a).entries()){
        Object.assign(u,{x:x+.35*Math.cos(angle)*j,z:z-.35*Math.sin(angle)*j,moving:false});Battle.endWindup(u);
      }
      if(a<0){if(t.identityId)t.stunUntil=at+500+500*lv;else t.frozen=at+500+500*lv}
      Object.assign(t,{x,z,y:0,moving:false});
      if(t.identityId){
        if(at<p.shieldUntil){p.shieldUntil=0;sendCombat(p);}
        send(t.ws,{type:'relocate',x,z});
      }else{
        t.goal=null;t.target=p.identityId;t.aggroUntil=at+10000;
        Battle.endWindup(t);t.nextAction=at+400;
        if(inTrial(p))syncNpcs(p.room);else if(t.room==='theater')queueTheaterUpdate();else syncNpcs();
      }
      event.tx=x;event.tz=z;
      break;
    }
    case 'forced':
      Master.force(p,at);break;
    case 'dove': {
      event.pierce=a<0;
      const epoch=p.combatEpoch,mode=squad.mode(p);let hop=0;const pool=[...roomNpcs(p),...players.values()];
      Master.bird(p,t,a,angle,(q,d)=>pool.filter(u=>legalTarget(p,u,at)&&Rules.range(q,u)<=d&&(combatRoom(p)||!sightBlocked(q.x,q.z,u.x,u.z))).sort((u,v)=>Rules.range(q,u)-Rules.range(q,v)),(u,mul,from)=>{
        const gen=u.spawnSeq, d=Math.round(skillPower(p)*mul),index=hop++;
        if(a>=0)feedback(p,'出鸽',u,index,from);
        // Revalidate each bounce when it arrives. Peace mode and map changes cancel late hits.
        setTimeout(()=>{
          const impact=now();
          if(players.get(p.identityId)!==p||p.hp<=0||p.combatEpoch!==epoch)return;
          if(u.spawnSeq!==gen||!legalTarget(p,u,impact)||(u.identityId&&(players.get(u.identityId)!==u||!squad.canAttack(p,u,mode))))return combatReply(p,'miss',0);
          applyStrike(p,u,u.hostile?u:null,{weaponId:id,dmg:d},impact);
        },a<0?Math.round(Rules.range(p,u)*28):270+index*180);
      });break;
    }
    case 'bonfire': {
      const max=Rules.skillRange;
      const lock=msg.targetId?pickSkillTarget(p,msg):null;
      if(msg.targetId && !lock) return fail('目标超出射程或受到遮挡');
      const ax=lock?lock.target.x:isNum(msg.aimX)?msg.aimX:p.x+fx*8;
      const az=lock?lock.target.z:isNum(msg.aimZ)?msg.aimZ:p.z+fz*8;
      const scale=Math.min(1,max/(Math.hypot(ax-p.x,az-p.z)||1));
      const x=clamp(p.x+(ax-p.x)*scale,p.room==='theater'?-8.6:-WORLD_R,p.room==='theater'?8.6:WORLD_R);
      const z=clamp(p.z+(az-p.z)*scale,p.room==='theater'?-12.5:-WORLD_R,p.room==='theater'?19.4:WORLD_R);
      if(!Number.isFinite(x+z)||(p.room!=='theater'&&Math.hypot(x,z)>WORLD_R) || (!combatRoom(p)&&sightBlocked(p.x,p.z,x,z))) return fail('落点不可用');
      const radius=2.8+.7*Math.max(0,a),dur=4000+Math.max(0,a)*1000;
      event.zoneId=p.identityId+':'+at;
      bonfires.push({mode:squad.mode(p),id:event.zoneId,ownerId:p.identityId,epoch:p.combatEpoch,x,z,radius,until:at+dur,nextTick:at,dps:damage,boom:a<0?Math.round(skillPower(p)*lv*.6):0,ticks:dur/1000,room:p.room||'world'});
      Object.assign(event,{x,z,radius,dur});
      bonfireTick(at);
      break;
    }
    case 'snowfall':
      Object.assign(event,{x:t.x,z:t.z,radius:4+Math.max(0,a)});
      areaStrike(p,id,at,q=>Rules.range(t,q)<=event.radius && (combatRoom(p)||!sightBlocked(t.x,t.z,q.x,q.z)),damage);
      break;
    case 'summon': {
      const mode=['attack','follow','stop'].includes(msg.mode)?msg.mode:'attack';
      let sp=spirits.get(p.identityId);
      if(!sp){
        sp={ownerId:p.identityId,x:p.x+1,z:p.z+1,angle:p.rot,nextAt:at+500,room:p.room||'world'};
        spirits.set(p.identityId,sp);
      }
      sp.mode=mode;
      if(mode==='attack') {
        const q=pickSkillTarget(p,msg)?.target;
        sp.targetId=q?.id||q?.identityId||null;
      }else sp.targetId=null;
      event.mode=mode;
      break;
    }
    case 'hypnosis': {
      if(at<t.controlResistUntil)return fail('目标暂时免疫控制');
      const all=[t,...roomNpcs(p).filter(u=>u!==t&&Rules.range(t,u)<5&&legalTarget(p,u,at)&&!(u.controlResistUntil>at))];
      for(const u of all.slice(0,a>0?[1,2,3,5][lv]:1)){
        if(u.identityId){
          event.asleep=true;event.sleepUntil=u.sleepUntil=at+2000;u.controlResistUntil=at+5000;sendCombat(u);continue;
        }
        if(u.theaterBoss||u.boss||u.rank==='boss'){u.weaken=at+5000;u.controlResistUntil=at+7000}
        else {
          u.controller=p.identityId;u.confused=at+(5000-1000*Math.min(0,a))*(u.rank==='elite' ? .5 : 1);u.fury=1-.2*Math.min(0,a);
          u.controlResistUntil=u.confused+1500;u.moving=false;Battle.endWindup(u);
        }
        feedback(p,u.weaken>at?'弱攻':'混乱？',u);queueNpcUpdate(u);
      }
      break;
    }
    default:return;
  }
  p.skillCdMs[id]=at+Master.cooldown(p,id,def.cd);
  p.gcdUntil=at+Rules.skillLock;
  broadcast({...event,until:p.skillCdMs[id],lockUntil:p.gcdUntil,serverTime:at},null,p.room||'world');
}
// ===== 红桃七：四块专业纸牌技巧碎片 / 整书兑换 / 巨型泰迪熊 =====
function grantFragment(p,n,source=''){
  if(!p||!p.ws||p.state==='dead')return false;
  p.collection=normalizeCollection(p.collection);
  const key='f'+n;
  if(p.collection.book)return false;
  if(p.collection[key])return false;
  if(n===3&&frag3Minted()>=10)return false;
  p.collection[key]=true;
  if(n===1){p.collection.rabbitKills=3;p.collection.pity.f1=0;}
  if(n===2){p.collection.bossDone=true;p.collection.pity.f2=0;}
  if(n===4){p.collection.pity.f4=0;}
  if(n===3){p.collection.f3Misses=0;setFrag3Minted(frag3Minted()+1);}
  saveCharacter(p);sendCombat(p);
  const extra=n===3?`（全服第 ${frag3Minted()}/10 块）`:'';
  send(p.ws,{type:'fragmentGot',fragment:n,text:`获得【${FRAGMENT_NAMES[n]}】${extra}`});
  send(p.ws,{type:'notice',text:`📜 获得【${FRAGMENT_NAMES[n]}】${extra}${source?' · '+source:''}`});
  if(n===3&&frag3Minted()>=10)broadcast({type:'notice',text:'📜 专业纸牌技巧碎片三全服 10 块已经全部现世！'});
  return true;
}
function fragmentQuestCredit(npc,at,participants){
  if(!participants.length)return;
  // 一号委托：击败城堡小径礼帽兔 ×3（人人可做）
  if(npc.questKind==='rabbit'){
    for(const p of participants){
      p.collection=normalizeCollection(p.collection);
      if(p.collection.book||p.collection.f1)continue;
      p.collection.rabbitKills=Math.min(3,p.collection.rabbitKills+1);
      saveCharacter(p);sendCombat(p);
      if(p.collection.rabbitKills>=3)grantFragment(p,1,'红桃七委托完成');
      else send(p.ws,{type:'notice',text:`红桃七委托：礼帽兔 ${p.collection.rabbitKills}/3`});
    }
  }
  // 二号委托：参与击败谢幕人一次
  if(npc===questShadowBoss){
    for(const p of participants){
      p.collection=normalizeCollection(p.collection);
      if(p.collection.book||p.collection.f2)continue;
      grantFragment(p,2,'红桃七委托完成');
    }
  }
}
function rollWildFragments(p,at){
  if(!p||!p.ws||p.state==='dead')return;
  p.collection=normalizeCollection(p.collection);
  if(p.collection.book)return;
  let got=[];
  for(const n of [1,2,4]){
    const key='f'+n;
    if(p.collection[key])continue;
    const count=Math.min(999999,(p.collection.pity[key]||0)+1);
    p.collection.pity[key]=count;
    const chance=Math.min(.02, .0001 + Math.floor(count/100)*.0005);
    if(Math.random()<chance){
      p.collection[key]=true;p.collection.pity[key]=0;got.push(n);
    }
  }
  if(got.length){
    saveCharacter(p);sendCombat(p);
    for(const n of got){
      send(p.ws,{type:'fragmentGot',fragment:n,text:`野怪身上掉出【${FRAGMENT_NAMES[n]}】`});
      send(p.ws,{type:'notice',text:`📜 野怪身上蹦出【${FRAGMENT_NAMES[n]}】！`});
    }
  }else saveCharacter(p);
}
function syncBearRoom(p){
  if(!p)return;
  p.collection=normalizeCollection(p.collection);
  const indoor=!!p.hall||!!p.racing||!!drivenCar(p)||p.state==='dead';
  if(indoor){
    if(p.collection.bearOut){p.collection.bearOut=false;p.collection.bearAuto=true;}
  }else if(p.collection.bear&&p.collection.bearAuto&&p.state==='alive'&&!p.racing&&!drivenCar(p)){
    p.collection.bearOut=true;p.collection.bearAuto=false;
  }
}
function sendSevenState(p,extra={}){
  p.collection=normalizeCollection(p.collection);
  send(p.ws,{type:'sevenState',collection:p.collection,frag3Left:Math.max(0,10-frag3Minted()),gold:p.gold,...extra});
}
const FITNESS_PRICE=100, FITNESS_MS=300000, FITNESS_DMG=18;
function fitnessActive(p,at){ return at<(p?.fitnessUntil||0); }
function sendFitnessState(p){
  p.collection=normalizeCollection(p.collection);
  send(p.ws,{type:'fitnessState',fitnessUntil:p.fitnessUntil||0,gold:p.gold,price:FITNESS_PRICE});
}
function handleFitness(session,msg){
  const p=session.player, at=now();
  if(!p||p.state!=='alive'||p.hp<=0)return;
  if(String(msg?.action||'state')==='state'){sendFitnessState(p);return;}
  if(Math.hypot(p.x-DAXING_POINT.x,p.z-DAXING_POINT.z)>5.5)return sendError(p.ws,'请到培根魔术广场找大星上私教课。','fitness');
  if(p.gold<FITNESS_PRICE)return sendError(p.ws,`金币不够，私教热身需要 ${FITNESS_PRICE} 金。`,'fitness');
  p.gold-=FITNESS_PRICE;
  p.fitnessUntil=at+FITNESS_MS;
  saveCharacter(p);sendCombat(p);sendFitnessState(p);
  send(p.ws,{type:'notice',text:`🏋️ 大星的私教课完成：热身状态 5 分钟，攻击和移速 +5%！`});
}
function handleSeven(session,msg){
  const p=session.player,at=now();
  if(!p||p.state==='dead'||p.hp<=0)return;
  const action=String(msg?.action||'state');
  p.collection=normalizeCollection(p.collection);
  if(action==='state'){sendSevenState(p);return;}
  if(action==='bearToggle'){
    if(!p.collection.bear)return sendError(p.ws,'还没有巨型泰迪熊，先找红桃七购买。','seven');
    if(p.hall||p.racing||drivenCar(p))return sendError(p.ws,'室内或载具中不能放出巨型小熊。','seven');
    p.collection.bearOut=!p.collection.bearOut;
    p.collection.bearAuto=false;
    saveCharacter(p);sendCombat(p);sendSevenState(p);
    if(p.collection.bearOut)send(p.ws,{type:'notice',text:'🧸 巨型泰迪熊凭空蹦了出来！'});
    return;
  }
  if(Math.hypot(p.x-SEVEN_POINT.x,p.z-SEVEN_POINT.z)>5.5)return sendError(p.ws,'请到培根魔术门口找红桃七。','seven');
  if(action==='exchange'){
    if(p.collection.book)return sendError(p.ws,'每个账号只能兑换一本，你已经换过了。','seven');
    if(!(p.collection.f1&&p.collection.f2&&p.collection.f3&&p.collection.f4))return sendError(p.ws,'四块专业纸牌技巧碎片还没集齐。','seven');
    const token=makeBookToken();
    p.collection={...p.collection,f1:false,f2:false,f3:false,f4:false,book:true,token,tokenUsed:false};
    saveCharacter(p);sendCombat(p);
    sendSevenState(p,{exchanged:true,token});
    send(p.ws,{type:'notice',text:`📖 兑换成功！《专业纸牌技巧（试印版）》验证码：${token}`});
    broadcast({type:'notice',text:`📖 ${p.name} 集齐四块碎片，在红桃七处兑换了《专业纸牌技巧（试印版）》！`},p,'world');
    return;
  }
  if(action==='buyBear'){
    if(p.collection.bear)return sendError(p.ws,'你已经拥有巨型泰迪熊了。','seven');
    if(p.gold<5000)return sendError(p.ws,'金币不够，巨型泰迪熊需要 5000 金。','seven');
    p.gold-=5000;p.collection.bear=true;p.collection.bearOut=false;p.collection.bearAuto=false;
    saveCharacter(p);sendCombat(p);sendSevenState(p);
    send(p.ws,{type:'notice',text:'🧸 成功买到巨型泰迪熊！点动作条上的小熊按钮就能让它凭空出现。'});
    return;
  }
}
function nearestHelperPlayer(x,z,maxD=20){
  let best=null,bd=maxD;
  for(const p of players.values()){
    if(!p.ws||p.state!=='alive'||p.hp<=0||p.hall||p.racing)continue;
    const d=Math.hypot(p.x-x,p.z-z);
    if(d<bd){bd=d;best=p;}
  }
  return best;
}
// All killing blows (including friendly NPCs) resolve against the same party.
function finishEnemy(npc, at, killerId) {
  Battle.endWindup(npc);
  const room=npc.room||'world';

  if(killerId && players.has(killerId) && npc.dmgBy && !(npc.dmgBy[killerId]>0)) npc.dmgBy[killerId]=1;
  const participants=Object.keys(npc.dmgBy||{}).map(id=>players.get(id)).filter(p=>
    p && p.state==='alive' && p.hp>0 && (p.room||'world')===room && (!p.hall || room==='theater') &&
    (p.identityId===killerId || Rules.range(p,npc)<=Rules.creditRange));
  const credit=participants.find(p=>p.identityId===killerId) ||
    participants.sort((a,b)=>npc.dmgBy[b.identityId]-npc.dmgBy[a.identityId])[0];
  dropNpcLoot(npc,at,credit?.identityId);
  if(room==='theater'){
    if(npc===theaterNpcById.get('sunzheng')){
      const total=participants.reduce((sum,p)=>sum+(npc.dmgBy[p.identityId]||0),0);
      if(total>0)for(const p of participants)awardXpTo(p.identityId,Math.max(1,Math.round(100*(npc.dmgBy[p.identityId]||0)/total)));
      for(const p of participants){
        p.collection=normalizeCollection(p.collection);
        if(p.collection.book||p.collection.f3||frag3Minted()>=10)continue;
        const chance=Math.min(.30,.10+.05*Math.min(4,p.collection.f3Misses||0));
        if(Math.random()<chance){ if(grantFragment(p,3,'击败孙峥'))continue; }
        p.collection.f3Misses=Math.min(4,(p.collection.f3Misses||0)+1);
        saveCharacter(p);sendCombat(p);
      }
      npc.respawnAt=at+60000;
      for(const sh of theaterNpcs)if(sh.shill){ sh.hp=0; sh.respawnAt=at+60000; sh.windup=0; sh.windupKind=null; sh.castMs=0; sh.target=null; sh.dmgBy={}; }
    }else{
      const credited=participants.find(p=>p.identityId===killerId) ||
        participants.reduce((a,b)=>(npc.dmgBy[a.identityId]||0)>=(npc.dmgBy[b.identityId]||0)?a:b,null);
      if(credited)awardXpTo(credited.identityId,25);
    }
    queueTheaterUpdate();
    for(const p of participants)send(p.ws,{type:'npcLoot'});
    return;
  }
  questKillCredit(npc,at,participants);
  petDropForKill(npc,at,participants);
  if(!participants.length)return;
  if(npc===boss){
    const total=participants.reduce((sum,p)=>sum+npc.dmgBy[p.identityId],0);
    for(const p of participants)awardXpTo(p.identityId,Math.max(1,Math.round(100*npc.dmgBy[p.identityId]/total)));
  }else{
    const credited=participants.find(p=>p.identityId===killerId) ||
      participants.reduce((a,b)=>npc.dmgBy[a.identityId]>=npc.dmgBy[b.identityId]?a:b);
    awardXpTo(credited.identityId,npc.rank==='elite'?25:10);
  }
  fragmentQuestCredit(npc,at,participants);
  if(room==='world')for(const p of participants)rollWildFragments(p,at);
  for(const p of participants)send(p.ws,{type:'npcLoot'});
}
function questKillCredit(npc, at, participants) {
  if(participants.length){
    // Share the objective within a small group, without changing loot or XP attribution.
    const group=new Set(participants);
    for(const p of players.values())if(p.state==='alive'&&!p.hall&&!drivenCar(p)&&Rules.range(p,npc)<=14)group.add(p);
    for(const p of group){
      for(const id of Show.ids){
        const step=questStepDef(id,questLineOf(p,id));
        if(step?.kind&&(step.kind===npc.questKind||(npc===boss&&step.kind==='shadowBoss')))bumpQuestCount(p,id);
      }
    }
  }
  if(npc.questKind)npc.respawnAt=at+(npc.questKind==='shadowBoss'?30000:npc.questKind==='thief'?10000:12000);
}
function dropNpcLoot(n,at,owner) {
  if(n.room==='theater'){
    if(n.id==='sunzheng'){
      const it={id:crypto.randomUUID(),type:'dvd',weaponId:null,value:1,x:n.x,z:n.z+1.2,
        createdAt:at,expiresAt:at+300000,ambient:false,taken:false,room:'theater'};
      putPickup(it);
      broadcastPickupAdded(it);
    }
    return;
  }
  const types = ['coin','coin'];
  if(n===boss){bossAt=at+180000;types.push('coin','coin','coin');}
  if (Progress.islandPotion(n===boss)) types.push('potion');
  const offset = Math.random()*Math.PI*2;
  const items = types.map((type,i)=>{
    const angle = offset + i*2*Math.PI/types.length;
    return {id:crypto.randomUUID(),owner,type,weaponId:null,value:type==='coin'?10:1,
      x:n.x+Math.cos(angle)*1.4,z:n.z+Math.sin(angle)*1.4,
      createdAt:at,expiresAt:at+120000,ambient:false,taken:false,room:n.room||'world'};
  });
  for(const it of items)if((it.room||'world')==='world')Rules.pushWalls(it,.36);
  db.transaction(()=>items.forEach(putPickup))();
  for (const it of items) broadcastPickupAdded(it);
}
function applyStrike(attacker,target,npc,rec,at) {
  if(attacker.identityId && target.identityId && !squad.canAttack(attacker,target))return;
  // 安全区：区内玩家不受任何伤害（玩家/保安/反派的攻击都不生效）
  if (attacker.racing || target.racing || target.hp<=0 || target.hall || (target.identityId && (inSafeZone(target.x,target.z) || at<target.shieldUntil))) return;
  // 主动打人取消自身新人保护：玩家对玩家造成伤害时清掉自己的护盾
  if (attacker.identityId && target.identityId && attacker.identityId !== target.identityId && (attacker.shieldUntil || 0) > at) {
    attacker.shieldUntil = 0;
    sendCombat(attacker);
  }
  if (attacker.identityId) {
    const sp = spirits.get(attacker.identityId);
    if (sp && sp.mode === 'attack' && !rec.pet) sp.targetId = target.identityId || target.id || null;
  }
  // Consume the single prediction only at impact, after invulnerability checks.
  if (rec.weaponId!=='reflect'&&evade(target,attacker,at)) {
    sendCombat(target);
    send(target.ws, { type: 'hit', from: attacker.identityId || attacker.id || '', name: attacker.name || '', weaponId: rec.weaponId, dmg: 0, dodged: true,
      hp: Math.ceil(target.hp), maxHp: target.maxHp,
      vulnerableUntil: target.vulnerableUntil, slowUntil: target.slowUntil, sleepUntil: target.sleepUntil || 0 });
    send(attacker.ws, { type: 'strike', targetId: target.identityId || (npc && npc.id), weaponId: rec.weaponId, dmg: 0, dodged: true, hp: Math.ceil(target.hp), maxHp: target.maxHp });
    return;
  }
  const basic=rec.weaponId===Rules.basic.id;
  const defense=target.identityId?playerArmor(target):(Number(target.armor)||0);
  const {crit:rolledCrit,doubleFlip,forced,dmg:rolled,vulnerable:wasVuln,missed}=Battle.rollHit(attacker,target,rec,at,defense);
  const run=attacker.fate;
  if(npc?.room?.startsWith('encore-fate-')&&(!run||run.id!==npc.room||run.phase!=='fight'||!run.units.includes(npc)))return;
  const bonus=run?.strike(npc,rec,rolled);
  const dmg=wardDamage(target,bonus?.dmg??rolled,at),crit=rolledCrit||!!rec.petCrit||!!bonus?.crit;
  if(attacker.identityId&&!rec.pet&&rec.weaponId!=='spirit')Companions.note(attacker,target,at,false);
  if(target.identityId)Companions.note(target,attacker,at,true);
  if(rec.weaponId==='snowfall'){
    const a=Master.path(attacker,'snowfall');
    target.slowUntil=at+2000+1000*Math.max(a,0);
    if(a<0){if(target.identityId)target.stunUntil=at-a*700;else target.frozen=at+Math.min(target.rank==='boss'?800:2100,-a*700)}
  }
  if(dmg>0)target.sleepUntil=0;
  const dealt=Math.min(target.hp,dmg);
  target.hp = Math.max(0, target.hp - dmg);
  if(basic&&attacker.classId==='card'){
    if(Master.heal(attacker,dealt*.03))sendCombat(attacker);
    if(doubleFlip&&Master.path(attacker,'doubleFlip')<0)attacker.haste=at+2400;
  }
  if (attacker.identityId) attacker.lastCombatAt = at;
  if (target.identityId) target.lastCombatAt = at;


  if (attacker.classId === 'mentalist' && basic) target.vulnerableUntil = at + 3000;
  if (npc) {
    if (npc.hostile && attacker.identityId) npc.dmgBy[attacker.identityId]=(npc.dmgBy[attacker.identityId]||0)+dealt;
    send(attacker.ws, {
      type:'strike', targetId:npc.id, weaponId:rec.weaponId, fx:rec.fx, dmg, crit, doubleFlip, forced, missed:!!missed,
      vulnerable:wasVuln, hp:Math.ceil(target.hp), maxHp:target.maxHp,
    });
    if (npc.hp && attacker.identityId) {
      npc.target=attacker.identityId;
      npc.aggroUntil=at+10000;
      npc.goal=null;
      npc.turnAt=at+9000;
      if(npc.room==='theater')engageTheater(at);
      // 普通伤害只改变仇恨，保留当前蓄力与攻击后摇。
    }
    if(!npc.hp&&attacker.classId==='stage'&&rec.weaponId!=='finale'&&crypto.randomInt(100)<20){
      feedback(attacker,'谢幕',npc);
      areaStrike(attacker,'finale',at,q=>!q.identityId&&Rules.range(q,npc)<3,Math.round(skillPower(attacker)*.8));
    }
    if(run){run.proc(npc,rec,dealt);return}
    if(!npc.hp){if(inTrial(attacker))encore.killed(npc);else finishEnemy(npc,at,attacker.identityId||attacker.assistId);}
    queueNpcUpdate(npc);
    return;
  }
  // 商场斗殴：先动手的人会被保安盯上 12 秒（每次冲突只提醒一次）。
  if (target.identityId && attacker.identityId && attacker.identityId !== target.identityId &&
      (inMall(attacker.x, attacker.z) || inMall(target.x, target.z))) {
    mallWanted.set(attacker.identityId, at + 12000);
    if (at - (mallWarnAt.get(attacker.identityId) || 0) > 8000) {
      mallWarnAt.set(attacker.identityId, at);
      send(attacker.ws, { type: 'notice', text: '保安：奥莱商场内禁止斗殴！' });
    }
  }
  // 城堡门口斗殴：不管有没有邀请函，在门口先动手就会被保安制止
  if (target.identityId && attacker.identityId && attacker.identityId !== target.identityId &&
      (Math.hypot(attacker.x-CASTLE_GATE.x,attacker.z-CASTLE_GATE.z)<=13 || Math.hypot(target.x-CASTLE_GATE.x,target.z-CASTLE_GATE.z)<=13)) {
    castleWanted.set(attacker.identityId, at + 12000);
    if (at - (castleWarnAt.get(attacker.identityId) || 0) > 8000) {
      castleWarnAt.set(attacker.identityId, at);
      send(attacker.ws, { type: 'notice', text: '保安：城堡门口禁止斗殴！' });
    }
  }


  target.lastAttackerId = attacker.identityId;
  target.lastAttackerName = attacker.name;

  send(target.ws, {
    type: 'hit', from: attacker.identityId, name: attacker.name,
    weaponId: rec.weaponId, fx:rec.fx, classId: attacker.classId, dmg, crit, doubleFlip, forced,
    hp: Math.ceil(target.hp), maxHp: target.maxHp,
    vulnerableUntil: target.vulnerableUntil, slowUntil: target.slowUntil, sleepUntil: target.sleepUntil || 0,
  });
  send(attacker.ws, {
    type: 'strike', targetId: target.identityId, weaponId: rec.weaponId, fx:rec.fx,
    dmg, crit, doubleFlip, forced, vulnerable: wasVuln, hp: Math.ceil(target.hp), maxHp: target.maxHp,
  });


  if (target.hp <= 0) {
    saveCharacter(target);
    killPlayer(target, attacker, rec.weaponId);
  } else {
    saveCharacter(target);
    sendCombat(target);

  }
}
function handleBuy(session, msg) {
  const p = session.player;
  if (!p || p.state === 'dead') { sendError(session.ws, '当前状态不能购物。', 'shop'); return; }
  if (!nearShop(p)) { sendError(session.ws, '请沿南侧小径走到培根魔术门口的金圈。', 'shop'); return; }
  const act = String(msg.act || '');
  if (act === 'potion') {
    if (p.gold < 40) { sendError(session.ws, '金币不够，治疗药水需要 40 金。', 'shop'); return; }
    p.gold -= 40;
    p.potions += 1;
    saveCharacter(p);
    sendCombat(p);
    send(p.ws, { type: 'shopResult', ok: true, act });
    return;
  }
  if (act === 'renameCard') {
    if (p.gold < RENAME_CARD_PRICE) { sendError(session.ws, `金币不够，改名卡需要 ${RENAME_CARD_PRICE} 金。`, 'shop'); return; }
    p.inventory = normalizeInventory(p.inventory);
    if (p.inventory.renameCard >= 9999) { sendError(session.ws, '改名卡已持有太多。', 'shop'); return; }
    p.gold -= RENAME_CARD_PRICE;
    p.inventory.renameCard += 1;
    saveCharacter(p);
    sendCombat(p);
    send(p.ws, { type: 'shopResult', ok: true, act, renameCards: p.inventory.renameCard });
    return;
  }
  sendError(session.ws,'商店出售治疗药水和改名卡，法杖请在服饰店选购。','shop');
}
function handleRename(session, msg) {
  const p = session.player;
  const err = (text) => sendError(p.ws, text, 'rename');
  if (!p || p.state !== 'alive' || p.hp <= 0) return;
  if (veil.here(p)) return err('幻术大陆不能改名，请回主岛再使用改名卡。');
  if (inTrial(p) || p.fate) return err('副本中不能改名，请回主岛后再使用。');
  if (p.racing || drivenCar(p)) return err('赛车或乘车时不能改名。');
  if (p.quizPending) return err('答题时不能改名。');
  p.inventory = normalizeInventory(p.inventory);
  if (!p.inventory.renameCard) return err(`没有改名卡，去培根魔术店购买（${RENAME_CARD_PRICE} 金）。`);
  if (!String(msg.name || '').trim()) return err('请输入新名字。');
  const newName = sanitizeName(msg.name);
  if (!newName || newName === '小巫师' && !String(msg.name || '').trim()) return err('请输入新名字。');
  if (RENAME_RESERVED.has(newName)) return err(`「${newName}」是保留名，不能使用。`);
  if (p.name === '造梦工厂') return err('该名字为系统结算名，不能改名。');
  if (newName === p.name) return err('新名字和当前名字相同。');
  const dup = stmt.characterNameOwner.get(newName, p.identityId);
  if (dup) return err(`「${newName}」已有其他角色使用，换个名字试试。`);
  for (const q of players.values()) {
    if (q !== p && String(q.name || '').toLowerCase() === newName.toLowerCase()) return err(`「${newName}」已有其他角色使用，换个名字试试。`);
  }
  p.inventory.renameCard -= 1;
  p.name = newName;
  saveCharacter(p);
  sendCombat(p);
  send(p.ws, { type: 'renamed', name: newName, renameCards: p.inventory.renameCard });
}
const GEAR_SLOT_FIELD = { robe: 'robeId', hat: 'hatId', wand: 'wandId' };
// BPCC 印厂（东区 (88,24)）：自产扑克——领料→印刷→成品（卖回厂长或自留放飞），成品不外售。
const BPCC_POINTS={ boss:{x:83.5,z:24}, press:{x:84.5,z:29.5}, store:{x:84.5,z:18.5} };
const BPCC_DECKS={ normal:{name:'普通牌',sell:10}, gold:{name:'金边牌',sell:80}, glow:{name:'夜光牌',sell:250} };
const BPCC_PRINT_CD_MS=20000, BPCC_TAKE_CD_MS=5000, BPCC_MAX_MAT=3;
function normalizeBpcc(v){
  const o=(v&&typeof v==='object')?v:{};
  const n=k=>Math.max(0,Math.min(999,Math.floor(Number(o[k])||0)));
  return {paper:n('paper'),ink:n('ink'),normal:n('normal'),gold:n('gold'),glow:n('glow')};
}
function bpccOf(p){ p.bpcc=normalizeBpcc(p.bpcc); return p.bpcc; }
function sendBpccState(p){ if(p?.ws) send(p.ws,{type:'bpccState',state:{...bpccOf(p),nextPrintAt:p.bpccNextPrintAt||0}}); }
function bpccFar(session,pt,text,range=4.5){
  const p=session.player;
  if(!p||p.state==='dead')return true;
  if((p.room||'world')!=='world'){ send(p.ws,{type:'notice',text:'印厂在世界东侧，先回广场再来。'}); return true; }
  if(Math.hypot(p.x-pt.x,p.z-pt.z)>range){ send(p.ws,{type:'notice',text}); return true; }
  return false;
}
function handleBpccTake(session){
  if(bpccFar(session,BPCC_POINTS.store,'请走到原料棚前领取纸和墨。'))return;
  const p=session.player, at=now();
  if(at<(p.bpccNextTakeAt||0))return send(p.ws,{type:'notice',text:'刚领过原料，等一会儿。'});
  const s=bpccOf(p);
  if(s.paper>=BPCC_MAX_MAT&&s.ink>=BPCC_MAX_MAT)return send(p.ws,{type:'notice',text:'纸和墨都够了，去印刷机开印吧。'});
  s.paper=Math.min(BPCC_MAX_MAT,s.paper+1); s.ink=Math.min(BPCC_MAX_MAT,s.ink+1);
  p.bpccNextTakeAt=at+BPCC_TAKE_CD_MS;
  saveCharacter(p); sendBpccState(p);
  send(p.ws,{type:'notice',text:`领到原料：纸 ×${s.paper}、墨 ×${s.ink}。`});
}
function handleBpccPrint(session){
  if(bpccFar(session,BPCC_POINTS.press,'请站在印刷机前再开印。'))return;
  const p=session.player, at=now();
  if(at<(p.bpccNextPrintAt||0))return send(p.ws,{type:'notice',text:`印刷机冷却中，还剩 ${Math.ceil(((p.bpccNextPrintAt||0)-at)/1000)} 秒。`});
  const s=bpccOf(p);
  if(s.paper<1||s.ink<1)return send(p.ws,{type:'notice',text:'纸或墨不够，先去原料棚领取。'});
  s.paper--; s.ink--;
  const roll=Math.random();
  const kind=roll<0.05?'glow':roll<0.30?'gold':'normal';
  s[kind]++;
  p.bpccNextPrintAt=at+BPCC_PRINT_CD_MS;
  saveCharacter(p); sendBpccState(p);
  send(p.ws,{type:'notice',text:kind==='normal'?'印好一副普通牌！':kind==='gold'?'✨ 印出一副金边牌！':'🌟 走运！印出夜光牌！'});
  broadcast({type:'bpccPrintFx',x:BPCC_POINTS.press.x,z:BPCC_POINTS.press.z,kind,from:p.identityId,name:p.name},null,'world');
}
function handleBpccSell(session,msg){
  if(bpccFar(session,BPCC_POINTS.boss,'请走到厂长跟前再卖牌。',5))return;
  const p=session.player;
  const kind=BPCC_DECKS[String(msg.kind||'')]?String(msg.kind):'';
  if(!kind)return;
  const s=bpccOf(p);
  if(s[kind]<1)return send(p.ws,{type:'notice',text:`还没有${BPCC_DECKS[kind].name}可卖。`});
  s[kind]--; p.gold+=BPCC_DECKS[kind].sell;
  saveCharacter(p); sendCombat(p); sendBpccState(p);
  send(p.ws,{type:'notice',text:`卖出一副${BPCC_DECKS[kind].name}，+${BPCC_DECKS[kind].sell} 金。`});
}
function handleGetBpcc(session){ const p=session.player; if(p)sendBpccState(p); }
function fashionCatalog(p) {
  return Array.from(FASHIONS, ([id,suits])=>({
    id,price:FASHION_PRICE,owned:(p.fashionOwned||[]).includes(id),requirements:fashionProgress(p,suits),
  }));
}
function sendGearState(p) {
  send(p.ws, {
    type: 'gearState',
    fashions: fashionCatalog(p),
    items: GEAR_LIST.map(it => ({
      ...it,
      quality: Rules.quality(it.tier),
      owned: (p.gearOwned || []).includes(it.id),
      equipped: p[GEAR_SLOT_FIELD[it.slot]] === it.id,
    })),
  });
}
function applyRobeHp(p) {
  p.maxHp = derivedMaxHp(p);
  if (p.hp > p.maxHp) p.hp = p.maxHp;
}
function handleGearBuy(session, msg) {
  const p = session.player;
  if (!p || p.state === 'dead') return sendError(session.ws, '当前状态不能购物。', 'gear');
  if (Math.hypot(p.x - CLOTH_FRONT.x, p.z - CLOTH_FRONT.z) > 7.5) return sendError(session.ws, '请走到奥莱街魔术服饰店门口的彩圈再买。', 'gear');
  const itemId = String(msg.itemId || '');
  const it = own(GEAR, itemId) ? GEAR[itemId] : null;
  if (!it) return sendError(session.ws, '没有这件装备。', 'gear');
  p.gearOwned ||= [];
  if (!p.gearOwned.includes(it.id)) {
    if (p.gold < it.price) return sendError(session.ws, `金币不够，${it.name}需要 ${it.price} 金。`, 'gear');
    p.gold -= it.price;
    p.gearOwned.push(it.id);
  }
  p[GEAR_SLOT_FIELD[it.slot]] = it.id;
  if (it.slot === 'robe') applyRobeHp(p);
  saveCharacter(p);
  sendCombat(p);
  sendGearState(p);
}
function handleGearEquip(session, msg) {
  const p = session.player;
  if (!p || p.state === 'dead') return;
  const slot = String(msg.slot || '');
  const field = own(GEAR_SLOT_FIELD, slot) ? GEAR_SLOT_FIELD[slot] : '';
  if (!field) return;
  const itemId = String(msg.itemId || '');
  if (itemId === 'none') {
    p[field] = '';
  } else {
    const it = own(GEAR, itemId) ? GEAR[itemId] : null;
    if (!it || it.slot !== slot || !(p.gearOwned || []).includes(itemId)) return sendError(session.ws, '还没有这件装备。', 'gear');
    p[field] = itemId;
  }
  if (slot === 'robe' && p.room !== 'veil') applyRobeHp(p);
  saveCharacter(p);
  sendCombat(p);
  sendGearState(p);
}
function handlePickup(session, msg) {
  const p = session.player;
  if (!p || p.state === 'dead') return;
  refreshPickups(true);
  const it = pickups.get(String(msg.itemId || ''));
  if ((it?.room||'world') !== (p.room||'world')) return sendError(session.ws, '这个物品不在当前房间。', 'pickup');
  if (!it || !pickupVisible(it)) { sendError(session.ws, '这个物品已经被捡走了。', 'pickup'); return; }
  if(it.type==='frag4' && normalizeCollection(p.collection).book) return sendError(session.ws,'你已经兑换过整书，无需再收集碎片四了。','pickup');
  if(it.type==='frag4' && normalizeCollection(p.collection).f4) return sendError(session.ws,'你已经拥有专业纸牌技巧碎片四了。','pickup');
  const dist = Math.hypot(p.x - it.x, p.z - it.z);
  if (dist > 2.1) { sendError(session.ws, '离物品太远了。', 'pickup'); return; }
  if(!p.hall && Rules.wallFraction(p.x,p.z,it.x,it.z)<1)return;
  collectPickup(p,it);
}
function collectPickup(p,it){
  if(!p || players.get(p.identityId)!==p || p.state!=='alive' || p.hp<=0 || pickups.get(it.id)!==it ||
    !pickupVisible(it) || !canLoot(p,it))return;
  const d={...p};
  const tx = db.transaction(() => {
    if (it.type === 'coin') {
      d.gold += it.value || 10;
    } else if (it.type === 'potion') {
      d.potions++;
    } else if (it.type === 'dvd') {
      d.inventory=normalizeInventory(p.inventory);
      d.inventory.dvd=Math.min(9999,d.inventory.dvd+1);
    } else if (it.type === 'frag4') {
      d.collection=normalizeCollection(p.collection);
      d.collection.f4=true;
    }
    if (!it.ambient && !stmt.deletePickup.run(it.id).changes) return false;
    saveCharacter(d);
    if (it.ambient) {
      it.taken = true;
      it.respawnAt = now() + (it.type==='frag4'?1800000:15000);
      savePickup(it);
    }
    return true;
  });
  if(!tx())return;
  Object.assign(p,d);
  if(!it.ambient)pickups.delete(it.id);

  sendCombat(p);
  send(p.ws, { type: 'pickupResult', itemId: it.id, pickupType: it.type, weaponId: it.weaponId, value: it.value });
  if(it.type==='frag4'){
    send(p.ws,{type:'fragmentGot',fragment:4,text:'在BPCC印厂后方捡到【专业纸牌技巧碎片四】'});
    send(p.ws,{type:'notice',text:'📜 获得【专业纸牌技巧碎片四】！下一块将在 30 分钟后刷新。'});
  }
  if (it.ambient) broadcast({ type: 'pickupAmbient', itemId: it.id, taken: true, respawnAt: it.respawnAt },null,it.room||'world');
  else broadcastPickupRemoved(it.id, it.room||'world');
}
function handlePotion(session) {
  const p = session.player;
  if (!p || p.state === 'dead') return;
  if (!p.potions || p.potions <= 0) { sendError(session.ws, '没有治疗药水了。', 'potion'); return; }
  if (p.hp >= p.maxHp) { sendError(session.ws, '血量已满。', 'potion'); return; }
  if (p.potionUntil > now()) return;
  p.potionUntil = now() + Rules.POTION_MS;
  p.potions -= 1;
  p.hp = Math.min(p.maxHp, p.hp + Math.round(p.maxHp * 0.4));
  saveCharacter(p);
  sendCombat(p);
  send(p.ws, { type: 'potionUsed', playerId: p.identityId });
}
const BAIJIU_PRICE=20, BEER_PRICE=10, BEER_HEAL=25;
function effectiveDrunk(p,at){ return at<(p.drunkUntil||0)?(p.drunkLevel||0):0; }
function handleDrink(session,msg){
  const p=session.player, at=now();
  if(!p||p.state!=='alive'||p.hp<=0)return;
  const kind=String(msg?.kind||'');
  if(kind==='baijiu'){
    if(Math.hypot(p.x-WANGZHE_POINT.x,p.z-WANGZHE_POINT.z)>4.5)return sendError(p.ws,'请走到王哲跟前再买白酒。','drink');
    if(at<(p.baijiuNextAt||0))return sendError(p.ws,'刚喝完一杯，歇一歇。','drink');
    if(p.gold<BAIJIU_PRICE)return sendError(p.ws,`金币不够，白酒需要 ${BAIJIU_PRICE} 金。`,'drink');
    p.gold-=BAIJIU_PRICE;
    p.drunkLevel=Math.min(3,effectiveDrunk(p,at)+2);
    p.drunkUntil=Math.max(p.drunkUntil||0,at)+60000;
    p.baijiuNextAt=at+5000;
    saveCharacter(p);sendCombat(p);
    send(p.ws,{type:'drinkResult',kind,drunkLevel:p.drunkLevel,drunkUntil:p.drunkUntil,gold:p.gold});
    send(p.ws,{type:'notice',text:'🍶 你喝下一杯白酒……画面开始发虚。'});
    return;
  }
  if(kind==='beer'){
    const nearMei=Math.hypot(p.x-MEI_BEER_POINT.x,p.z-MEI_BEER_POINT.z)<=4.5;
    const nearTap=Math.hypot(p.x-BEER_TAP_POINT.x,p.z-BEER_TAP_POINT.z)<=4.5;
    if(!nearMei&&!nearTap)return sendError(p.ws,'请找扎啤摊主·梅姐或圆形打酒柱买青岛啤酒。','drink');
    if(at<(p.beerNextAt||0))return sendError(p.ws,'刚喝过啤酒，歇一歇。','drink');
    if(p.hp>=p.maxHp)return sendError(p.ws,'生命已满，不用喝啤酒。','drink');
    if(p.gold<BEER_PRICE)return sendError(p.ws,`金币不够，青岛啤酒需要 ${BEER_PRICE} 金。`,'drink');
    const heal=Math.min(BEER_HEAL,p.maxHp-p.hp);
    p.gold-=BEER_PRICE; p.hp+=heal; p.beerNextAt=at+10000;
    saveCharacter(p);sendCombat(p);
    send(p.ws,{type:'drinkResult',kind,healed:heal,gold:p.gold,hp:Math.ceil(p.hp)});
    send(p.ws,{type:'notice',text:`🍺 青岛啤酒下肚，恢复 ${heal} 点生命！`});
    return;
  }
}
function handleSellDvd(session,msg){
  const p=session.player;
  if(!p||p.state==='dead')return;
  p.inventory=normalizeInventory(p.inventory);
  if(!p.inventory.dvd)return sendError(p.ws,'背包里没有「胖虎的把柄」。','dvd');
  const want=Math.max(1,Math.min(p.inventory.dvd,Math.floor(Number(msg?.count)||1)));
  p.inventory.dvd-=want;
  p.gold+=want; // 1 金币/张
  if(p.inventory.dvd===0 && p.muscleSuit){ p.muscleSuit=false; loseTiger(now()); }
  saveCharacter(p); sendCombat(p);
  send(p.ws,{type:'dvdSold',count:want,gold:want,left:p.inventory.dvd});
  send(p.ws,{type:'notice',text:`卖出「胖虎的把柄」×${want}，+${want} 金币`+(p.inventory.dvd===0?'；最后一张已卖出，不能再驾驶大胖虎。':'')});
}
function handleRecall(session){
  const p=session.player, at=now();
  if(!p||p.state==='dead'||p.hp<=0)return sendError(p.ws,'倒地时不能使用回城卷轴。','recall');
  if(p.racing)return sendError(p.ws,'赛车中不能使用回城卷轴。','recall');
  if(p.quizPending)return sendError(p.ws,'答题中不能使用回城卷轴。','recall');
  if(at<(p.recallAt||0))return sendError(p.ws,`回城卷轴冷却中，还剩 ${Math.ceil((p.recallAt-at)/1000)} 秒。`,'recall');
  const oldRoom=p.room||'world';
  if(p.muscleSuit){ p.muscleSuit=false; loseTiger(at); }
  if(drivenCar(p)) park(p,false);
  Companions.reset(p); spirits.delete(p.identityId);
  p.recallAt=at+30000;
  p.room='world'; p.hall=false;
  syncBearRoom(p);
  Object.assign(p,{x:0,y:0,z:28,rot:Math.PI,moving:false});
  p.combatEpoch=(p.combatEpoch||0)+1;
  p.mirror=null;p.voice=false;p.hiddenUntil=0;p.stunUntil=0;p.sleepUntil=0;
  p.shieldUntil=at+3000;
  saveCharacter(p);
  send(p.ws,{type:'recallDone',x:0,z:28,rot:Math.PI,cooldownUntil:p.recallAt,serverTime:at,character:publicCharacter(p),
    npcList:oldRoom!=='world'?activeNpcs('world'):undefined,
    pickups:oldRoom!=='world'?[...pickups.values()].filter(it=>pickupVisible(it)&&(it.room||'world')==='world').map(serializePickup):undefined});
  send(p.ws,{type:'notice',text:'📜 回城卷轴生效，已回到出生点。'});
  if(oldRoom!=='world')sendPickups(p.ws);
}
function handleAwaken(session) {
  const p = session.player;
  if (!p || p.state === 'dead') return;
  if (Math.hypot(p.x, p.z) > 10) { sendError(session.ws, '靠近喷泉中央的悬浮水晶，再试试。', 'awaken'); return; }
  broadcast({ type: 'awaken', from: p.identityId }, p);
}
function handleRecoveryCode(session) {
  if (!session.identityId) return;
  const code = makeRecoveryCode();
  stmt.updateRecovery.run(hashValue(normalizeRecoveryCode(code)), now(), session.identityId);
  send(session.ws, { type: 'recoveryCode', code });
}
const table={type:'table',card:'✦',name:''};
let nextCard=0;
// 两个室内空间：城堡研讨厅和旮旯剧场。door 是广场上的门口坐标。
const ROOMS = {
  hall:    { name:'魔术城堡 · 研讨厅', door:{x:0,z:-58,r:3.6},  spawn:{x:0,z:7,rot:Math.PI},  exit:{x:0,z:-58,rot:0} },
  theater: { name:'旮旯剧场',        door:{x:-36.6,z:42.5,r:4.2}, spawn:{x:0,z:14.2,rot:Math.PI}, exit:{x:-36.6,z:42.5,rot:1.23} },
};
function handleBarDrink(session){
  const p = session.player, at = now();
  if (!p || p.state !== 'alive' || !p.hall || p.room !== 'hall') return;
  if (Math.hypot(p.x + 9.3, p.z) > 4.5) return sendError(p.ws, '请站到吧台前再点酒。', 'bar');
  if (at < (p.barDrinkAt || 0)) return send(p.ws, { type: 'notice', text: '🍺 老麦：慢点喝，下一杯再等一会儿。' });
  if (p.hp >= p.maxHp) return send(p.ws, { type: 'notice', text: '🍺 老麦：你已经满血了，这杯先记账上！' });
  const heal = Math.min(25, Math.ceil(p.maxHp) - Math.ceil(p.hp));
  p.hp = Math.min(p.maxHp, p.hp + heal);
  p.barDrinkAt = at + 60000;
  saveCharacter(p);
  sendCombat(p);
  send(p.ws, { type: 'notice', text: `🍺 冰镇青岛啤酒下肚，恢复 ${heal} 点生命！` });
}
/* ---------- 曼彻斯特：机场 + 火车站一体的独立目的地场景 ---------- */
const MANCHESTER = {
  bounds: { x0: -35, x1: 35, z0: -29, z1: 42 },
  spawn: { x: 0, z: -4, rot: 0 },
  returnBoard: { x: 8, z: -10.5, r: 8 },
  departureBoard: { x: 7.5, z: -139.5, r: 10 },
  arrivalWorld: { x: -5, z: -152, rot: 0 },
  train: { x: 17.2, z: 8, r: 6 },
  thieves: [
    { id: 'thief-jack', name: '居民·杰克', path: [[-14,8],[10,8],[12,20],[2,30],[-12,28],[-16,18]], speed: 1.35 },
    { id: 'thief-mia', name: '居民·米娅', path: [[8,2],[12,14],[8,28],[-6,30],[-12,20],[-6,10]], speed: 1.25 },
  ],
};
const MANCHESTER_THIEF_CD = 30 * 60 * 1000;
const MANCHESTER_ROB_MS = 30000;
const MANCHESTER_STEAL_RANGE = 2.35;
const MANCHESTER_ROB_RANGE = 2.1;
const MANCHESTER_ROB_READY = 1500;
const manchesterCooldown = new Map();
function manchesterThiefPos(th, at) {
  const pts = th.path, lens = [];
  let total = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const l = Math.hypot(b[0] - a[0], b[1] - a[1]);
    lens.push(l); total += l;
  }
  if (!total) return { x: pts[0][0], z: pts[0][1], angle: 0 };
  let d = ((at || 0) / 1000 * th.speed) % total;
  if (d < 0) d += total;
  for (let i = 0; i < pts.length; i++) {
    if (d <= lens[i] || i === pts.length - 1) {
      const a = pts[i], b = pts[(i + 1) % pts.length];
      const k = lens[i] ? Math.min(1, d / lens[i]) : 0;
      return { x: a[0] + (b[0] - a[0]) * k, z: a[1] + (b[1] - a[1]) * k, angle: Math.atan2(b[0] - a[0], b[1] - a[1]) };
    }
    d -= lens[i];
  }
  return { x: pts[0][0], z: pts[0][1], angle: 0 };
}
function manchesterCd(identityId) {
  if (manchesterCooldown.has(identityId)) return manchesterCooldown.get(identityId);
  let v = 0;
  try { v = stmt.getManchesterCooldown.get(identityId)?.next_at || 0; } catch (_) {}
  manchesterCooldown.set(identityId, v);
  return v;
}
function handleManchesterTravel(session, msg) {
  const p = session.player;
  if (!p || p.state !== 'alive' || p.hp <= 0) return;
  const to = String(msg.to || '');
  const at = now();
  if (to === 'manchester') {
    if (p.room === 'manchester') return;
    if ((p.room || 'world') !== 'world') return sendError(p.ws, '请回到主岛首都机场再登机。', 'manchester');
    if (Math.hypot(p.x - MANCHESTER.departureBoard.x, p.z - MANCHESTER.departureBoard.z) > MANCHESTER.departureBoard.r)
      return sendError(p.ws, '请走到首都机场国际出发大屏前再登机。', 'manchester');
    p.room = 'manchester'; p.hall = true;
    Object.assign(p, { x: MANCHESTER.spawn.x, y: 0, z: MANCHESTER.spawn.z, rot: MANCHESTER.spawn.rot, moving: false });
  } else if (to === 'world') {
    if (p.room !== 'manchester') return;
    if (Math.hypot(p.x - MANCHESTER.returnBoard.x, p.z - MANCHESTER.returnBoard.z) > MANCHESTER.returnBoard.r)
      return sendError(p.ws, '请走到曼彻斯特机场出发大屏前再登机。', 'manchester');
    p.room = 'world'; p.hall = false;
    Object.assign(p, { x: MANCHESTER.arrivalWorld.x, y: 0, z: MANCHESTER.arrivalWorld.z, rot: MANCHESTER.arrivalWorld.rot, moving: false });
  } else if (to === 'train') {
    if (p.room !== 'manchester') return;
    if (Math.hypot(p.x - MANCHESTER.train.x, p.z - MANCHESTER.train.z) > MANCHESTER.train.r)
      return sendError(p.ws, '请走到曼彻斯特火车站站台的车门前。', 'manchester');
    // 下一站是后续要制作的独立场景：建成后在这里切换 room 与出生点即可。
    return send(p.ws, { type: 'notice', text: '🚆 列车已进站：下一站的新场景还在建设中，先在站台逛逛吧。' });
  } else return;
  if (p.muscleSuit) { p.muscleSuit = false; loseTiger(at); }
  p.combatEpoch = (p.combatEpoch || 0) + 1;
  p.mirror = null; p.voice = false; p.hiddenUntil = 0;
  delete p.manchesterRob;
  if (p.room === 'hall') spirits.delete(p.identityId);
  const sp = spirits.get(p.identityId);
  if (sp) Object.assign(sp, { room: p.room, x: p.x + 1, z: p.z, targetId: null });
  Companions.reset(p);
  saveCharacter(p);
  send(p.ws, { type: 'session', status: 'alive', identityId: p.identityId, character: publicCharacter(p), serverTime: at, manchester: true });
  sendPickups(p.ws);
}
function manchesterTick(at) {
  for (const p of players.values()) {
    if ((p.room || 'world') !== 'manchester' || p.state !== 'alive' || p.hp <= 0 || !p.ws) {
      if (p.manchesterRob) delete p.manchesterRob;
      continue;
    }
    if (p.manchesterRob) {
      const r = p.manchesterRob;
      if (at > r.until) {
        delete p.manchesterRob;
        send(p.ws, { type: 'manchesterRobEnd', reason: 'timeout', thiefName: r.thiefName, amount: r.amount });
      } else {
        const th = MANCHESTER.thieves.find(t => t.id === r.thiefId);
        if (th) {
          const pos = manchesterThiefPos(th, at);
          const moved = Math.hypot(p.x - r.fromX, p.z - r.fromZ) > 1.0;
          if (at >= r.readyAt && moved && Math.hypot(p.x - pos.x, p.z - pos.z) <= MANCHESTER_ROB_RANGE) {
            const amount = r.amount;
            p.gold = Math.floor((p.gold || 0) + amount);
            delete p.manchesterRob;
            saveCharacter(p); sendCombat(p);
            send(p.ws, { type: 'manchesterRecover', amount, thiefId: th.id, thiefName: th.name });
          }
        }
      }
    }
    if (!p.manchesterRob && (p.gold || 0) > 0 && at >= manchesterCd(p.identityId)) {
      for (const th of MANCHESTER.thieves) {
        const pos = manchesterThiefPos(th, at);
        if (Math.hypot(p.x - pos.x, p.z - pos.z) > MANCHESTER_STEAL_RANGE) continue;
        const pct = 0.01 + Math.random() * 0.04;
        const amount = Math.max(1, Math.min(200, Math.floor((p.gold || 0) * pct)));
        if (amount <= 0 || amount > (p.gold || 0)) continue;
        p.gold = Math.floor((p.gold || 0) - amount);
        const next = at + MANCHESTER_THIEF_CD;
        manchesterCooldown.set(p.identityId, next);
        try { stmt.setManchesterCooldown.run(p.identityId, next); } catch (_) {}
        p.manchesterRob = { amount, until: at + MANCHESTER_ROB_MS, readyAt: at + MANCHESTER_ROB_READY, fromX: p.x, fromZ: p.z, thiefId: th.id, thiefName: th.name };
        saveCharacter(p); sendCombat(p);
        send(p.ws, { type: 'manchesterRob', amount, thiefId: th.id, thiefName: th.name, until: p.manchesterRob.until, cooldownUntil: next, gold: p.gold });
        break;
      }
    }
  }
}
function handleDoor(session,msg){
  const p=session.player;
  if(!p || p.state!=='alive') return;
  if(p.muscleSuit){ p.muscleSuit=false; loseTiger(now()); }
  const enter=!!msg.enter;
  const internalSwitch = enter && p.hall && p.room === 'hall' && msg.room === 'theater';
  if(enter===!!p.hall && !internalSwitch) return;
  if(enter){
    const room = msg.room==='theater' ? 'theater' : 'hall';
    const def = ROOMS[room];
    if(room==='hall' && !p.invite)
      return sendError(p.ws,'没有邀请函进不去——先找两位魔术师各要一封推荐信，再去城堡门口找守门人陆伯兑换。','door');
    if(internalSwitch){
      if(Math.hypot(p.x-4.5,p.z+9.5)>4.5)
        return sendError(p.ws,'请先走到厅内剧场门前。','door');
    }else if(Math.hypot(p.x-def.door.x,p.z-def.door.z)>def.door.r)
      return sendError(p.ws, room==='theater'?'请先走到旮旯剧场门口。':'请先走到城堡正门。','door');
    p.room=room;
    Object.assign(p,{x:def.spawn.x,y:0,z:def.spawn.z,rot:def.spawn.rot,moving:false});
  }else{
    const def = ROOMS[p.room] || ROOMS.hall;
    Object.assign(p,{x:def.exit.x,y:0,z:def.exit.z,rot:def.exit.rot,moving:false});
    p.room='world';
  }
  p.hall = p.room!=='world';
  syncBearRoom(p);
  if(p.room==='hall')spirits.delete(p.identityId);
  const sp=spirits.get(p.identityId);
  if(sp)Object.assign(sp,{room:p.room,x:p.x+1,z:p.z,targetId:null});
  Companions.reset(p);
  p.combatEpoch=(p.combatEpoch||0)+1;
  p.mirror=null;p.voice=false;p.hiddenUntil=0;
  saveCharacter(p);
  send(p.ws,{type:'session',status:'alive',identityId:p.identityId,character:publicCharacter(p),serverTime:now()});
  sendPickups(p.ws);
}
const letterAskAt=new Map();   // 玩家:魔术师 -> 下次可再问的时间（被拒后冷却）
function handleAskLetter(session,msg){
  const p=session.player;
  if(!p||p.state!=='alive'||p.hall) return;
  const npcId=String(msg.npcId||'');
  const reply=(ok,text)=>send(p.ws,{type:'letterResult',npcId,ok,text});
  const RECOMMENDERS=new Set(['cards','coin','fan','party-fan','party-mage','camp-fan','camp-f1','camp-f2','camp-healer']);
  const npc=RECOMMENDERS.has(npcId)?npcs.find(n=>n.id===npcId):null;
  if(!npc) return reply(false,'你找的人不在这儿。');
  if(Math.hypot(p.x-npc.x,p.z-npc.z)>5) return reply(false,`请站到${npc.name}跟前再问。`);
  if(p.invite) return reply(false,`${npc.name}：你已经有邀请函了，推荐信用不上啦，快进城堡看演出吧。`);
  p.letterFrom ||= [];
  if(p.letterFrom.includes(npcId)) return reply(false,`${npc.name}：推荐信我已经给过你啦，去找另一位魔术师吧。`);
  if((p.letterFrom||[]).length>=2) return reply(false,`${npc.name}：你已经有两封推荐信了，快去城堡门口找陆伯换邀请函。`);
  const at=now(), key=p.identityId+':'+npcId;
  if(at<(letterAskAt.get(key)||0)) return reply(false,`${npc.name}：先让我想想……过一会儿再来问我。`);
  if(crypto.randomInt(100)<55){
    p.letterFrom.push(npcId);
    saveCharacter(p); sendCombat(p);
    return reply(true,`${npc.name}：好吧，这封推荐信给你！集齐两封，去城堡正门找守门人陆伯换邀请函。`);
  }
  letterAskAt.set(key, at+8000);
  return reply(false,`${npc.name}：推荐信可不能随便给……你再表现表现。`);
}
function handleExchangeInvite(session){
  const p=session.player;
  if(!p||p.state!=='alive'||p.hall) return;
  if(Math.hypot(p.x-2,p.z+60)>5) return send(p.ws,{type:'notice',text:'请走到城堡正门，找守门人陆伯兑换邀请函。'});
  if(p.invite){
    return send(p.ws,{type:'notice',text:'你已经有邀请函了，直接进门吧。'});
  }
  const n=(p.letterFrom||[]).length;
  if(n<2) return send(p.ws,{type:'notice',text:`推荐信还不够（${n}/2），先去找两位魔术师各要一封。`});
  p.letterFrom=[]; p.invite=true;
  saveCharacter(p); sendCombat(p);
  return send(p.ws,{type:'notice',text:'守门人·陆伯：两封推荐信齐了，邀请函给你，进门看演出吧！'});
}
function nearCoinTrader(p) {
  return !!p && Math.hypot(p.x - COIN_TRADER.x, p.z - COIN_TRADER.z) <= COIN_TRADER.range;
}
function sendCoinTraderState(p) {
  if (!p?.ws) return;
  const at = now();
  const quote = silverQuote(at);
  p.silver = normalizeSilver(p.silver);
  send(p.ws, {
    type: 'coinState',
    trader: { id: COIN_TRADER.id, name: COIN_TRADER.name, x: COIN_TRADER.x, z: COIN_TRADER.z },
    coins: Object.values(SILVER_COINS).map(c => ({
      id: c.id, name: c.name, fullName: c.fullName, desc: c.desc, img: c.img,
      basePrice: c.basePrice, price: quote[c.id], count: p.silver[c.id] || 0,
    })),
    gold: p.gold || 0,
    silver: p.silver,
    expiresAt: quote.expiresAt,
    serverTime: at,
  });
}
function handleGetCoinTrader(session) {
  const p = session.player;
  if (!p || p.state !== 'alive' || p.hall) return;
  if (!nearCoinTrader(p)) return sendError(p.ws, '请走到培根魔术东侧的资深硬币玩家跟前。', 'coin');
  sendCoinTraderState(p);
}
function handleCoinTrade(session, msg) {
  const p = session.player;
  if (!p || p.state !== 'alive' || p.hall || drivenCar(p)) return sendError(session.ws, '当前状态不能换银币。', 'coin');
  if (!nearCoinTrader(p)) return sendError(p.ws, '请站到资深硬币玩家跟前再换。', 'coin');
  const coinId = String(msg.coinId || '');
  const coin = own(SILVER_COINS, coinId) ? SILVER_COINS[coinId] : null;
  if (!coin) return sendError(p.ws, '没有这枚银币。', 'coin');
  const side = msg.side === 'sell' ? 'sell' : 'buy';
  const at = now();
  const price = silverPriceAt(coin.id, at);
  if (Number(msg.price) !== price) {
    sendCoinTraderState(p);
    return send(p.ws, { type: 'notice', text: '行情变了，已刷新价格，看最新价再换。' });
  }
  p.silver = normalizeSilver(p.silver);
  if (side === 'buy') {
    if ((p.gold || 0) < price) return sendError(p.ws, `金币不够，${coin.name}现在要 ${price} 金。`, 'coin');
    p.gold -= price;
    p.silver[coin.id] += 1;
    saveCharacter(p);
    sendCombat(p);
    sendCoinTraderState(p);
    return send(p.ws, { type: 'notice', text: `换到 1 枚${coin.name}，花了 ${price} 金。银币进背包，死亡只掉金币、不掉银币。` });
  }
  if ((p.silver[coin.id] || 0) <= 0) return sendError(p.ws, `背包里没有${coin.name}，不能卖。`, 'coin');
  p.silver[coin.id] -= 1;
  p.gold += price;
  saveCharacter(p);
  sendCombat(p);
  sendCoinTraderState(p);
  return send(p.ws, { type: 'notice', text: `卖出 1 枚${coin.name}，得到 ${price} 金。` });
}
function questNear(p, x, z, r) { return Math.hypot(p.x - x, p.z - z) <= r; }
function handleQuestInteract(session, msg) {
  const p = session.player;
  const err = text => sendError(session.ws, text, 'quest');
  if (!p || p.state !== 'alive' || p.hall || drivenCar(p)) return err('当前状态不能做任务。');
  ensureQuests(p);
  const lineId = String(msg.lineId || '');
  const action = String(msg.action || '');
  if (action === 'setTrack') {
    if (!own(QUEST_LINES, lineId)||!questStepDef(lineId,p.quests[lineId])) return;
    p.trackQuestLine = lineId;
    saveCharacter(p);
    return sendQuestState(p);
  }
  if(action==='sign'){
    if(eventPhase()==='invited')return err('12 月 18 日晚七点开放签到。');
    const note=party.notes[p.identityId];
    if(note&&!note.early)return err('已经签过名啦。');
    const wish=Show.wishText(msg);
    if(!wish)return err('请选一句祝福或写下想说的话。');
    party.notes[p.identityId]={name:p.name,wish};
    persistParty();announceParty();
    return;
  }
  if(action==='light'||action==='reveal'){
    if(!['stage','catchup'].includes(eventPhase())||!onStage(p))return err('12 月 18 日 20:00 起，请到西舞台中央集合。');
    if(party.revealedAt)return err('第 40 张牌已揭晓，可在任务簿里重看。');
    if(action==='reveal'){
      if(!party.curtain||!canReveal(p))return err('等四十盏灯全亮，由寿星揭牌。');
      return revealBirthday();
    }
    if(!enoughSeals(p))return err('请先集齐印章。');
    if(party.curtain||msg.wave!==party.waves.length||!['left','right'].includes(msg.side))return err('这轮已结束，请看下一轮提示。');
    if(party.votes[p.identityId]===msg.side)return;
    party.votes[p.identityId]=msg.side;
    party.firstAt ||= now();
    persistParty();announceParty();
    return;
  }
  if(!own(QUEST_LINES,lineId))return err('请在任务簿选择一幕。');
  const line=p.quests[lineId],step=questStepDef(lineId,line);
  if(!step||action!==step.id||step.kind)return err('请按任务簿中的当前步骤操作。');
  const spot=step.spots?(Number.isInteger(msg.index)&&step.spots[msg.index]):step.target;
  if(!spot||!questNear(p,...spot,step.radius))return err('请再靠近一点，跟着金色菱形走。');
  if(step.spots){
    const taken=line.flags[action] ||= [];
    if(taken.includes(msg.index))return err('这里已经找过了，去下一处吧。');
    taken.push(msg.index);
  }
  if(step.game){
    const deal=p.questHand;
    if(msg.picks===undefined){
      p.questHand={...Show.deal(step.game,line.count),id:crypto.randomUUID(),lineId,action};
      return send(p.ws,{type:'questHand',hand:p.questHand});
    }
    if(!deal||deal.lineId!==lineId||deal.action!==action||deal.id!==msg.handId)return err('这手牌已结束，请重新发牌。');
    if(!Show.valid(deal,msg.picks))return send(p.ws,{type:'questRetry',handId:deal.id});
    p.questHand=null;
  }
  if(step.choice){
    const wish=Show.wishText(msg);
    if(!wish)return err('请选一句祝福或写下想说的话。');
    const early=eventPhase()==='invited';
    party.notes[p.identityId]={name:p.name,wish,early};
    persistParty();
    if(!early)announceParty();
  }
  if(action==='deliver'&&!party.cake){party.cake=true;persistParty();announceParty();}
  p.trackQuestLine=lineId;
  const done=bumpQuestCount(p,lineId,1);
  if(step.game&&!done)return handleQuestInteract(session,{lineId,action});
}
function handleTable(p){
  if(!p?.hall || Math.hypot(p.x,p.z)>5) return;
  if(now()<nextCard) return sendError(p.ws,'请稍等，演示桌正在翻牌。','table');
  nextCard=now()+1200;
  table.name=p.name;
  table.card='♠♥♣♦'[crypto.randomInt(4)]+['A',2,3,4,5,6,7,8,9,10,'J','Q','K'][crypto.randomInt(13)];
  broadcast(table,null,'hall');
}
function celebrate(p,at){
  if(p.hall||drivenCar(p)||Math.hypot(p.x-tiger.x,p.z-tiger.z)>4.5)return;
  const gift=stmt.snack.get(p.identityId,p.version);
  if(at<(p.nextWish||0))return;
  p.nextWish=at+5000;
  ensureSnack(at);
  let reply;
  if(gift?.available)reply='烤串还热乎着呢，饿了就吃！';
  else if(snackState.count<=0)reply='正在烤，待会儿再来。';
  else if(gift&&at-gift.received<60000)reply='刚吃完呢，下一串还在烤，一会儿再来。';
  else{
    snackState.count -= 1;
    snackState.updated_at = at;
    stmt.saveSnackStock.run(snackState.count, at);
    stmt.give.run(p.identityId,p.version,at);
    sendCombat(p);
    reply='谢谢你！送你一串刚烤好的，吃了回 30 点血！';
  }
  for(const q of players.values())if(!q.hall&&Math.hypot(q.x-tiger.x,q.z-tiger.z)<30)
    send(q.ws,{type:'wish',name:p.name,reply:q===p?reply:''});
}
function handleChat(session,msg) {
  const p=session.player, at=now();
  if (!p || p.state!=='alive' || typeof msg.text!=='string') return;
  const text=Array.from(msg.text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim()).slice(0,80).join('');
  if (!text) return sendError(session.ws,'请输入聊天内容。','chat');
  if (at < (session.nextChat || 0)) return sendError(session.ws,'说慢一点，稍后再发。','chat');
  const kind=['idea','suggestion','quick'].includes(msg.kind) ? msg.kind : 'chat';
  // 保留发言时的角色名和版本，重建角色后历史记录仍可区分。
  try {
    stmt.recordChat.run(at,p.identityId,p.version,p.name,veil.here(p)?'veil':inTrial(p)?'encore':p.hall?(p.room==='theater'?'theater':p.room==='manchester'?'manchester':'hall'):'plaza',kind,text);
  } catch(err) {
    console.error('[chat] save failed',err.code);
    return sendError(session.ws,'消息未保存，请稍后重试。','chat');
  }
  session.nextChat=at+800;
  for(const q of players.values())if((p.room||'world')===(q.room||'world')&&!club.blocked(p.identityId,q.identityId))
    send(q.ws,{type:'chat',from:p.identityId,name:p.name,text,kind});
  if(text.includes('生日快乐')){
    for(const q of players.values()){
      if(q===p||!q.muscleSuit||q.hall||(q.room||'world')!==(p.room||'world'))continue;
      if(Math.hypot(q.x-p.x,q.z-p.z)>12||at<(q.nextMuscleReplyAt||0))continue;
      q.nextMuscleReplyAt=at+5000;
      for(const r of players.values())if((r.room||'world')===(p.room||'world')&&!club.blocked(q.identityId,r.identityId))
        send(r.ws,{type:'chat',from:q.identityId,name:q.name,text:'同乐同乐！',kind:'special'});
    }
  }
  if(text.replace(/\s/g,'').includes('生日快乐'))celebrate(p,at);
}
// 星空中的坐标仅用于合影，角色本人留在西舞台安全区。无存档、无战斗和经济效果。
function sendStarRoster(){
  const group=[...players.values()].filter(p=>p.star && onStage(p) && !p.racing);
  const members=group.map(p=>{
    const {id,name,color,classId,gender,robeId,hatId,wandId,magicBunny,fashionId}=snapshotPlayer(p,now());
    return {id,name,color,classId,gender,robeId,hatId,wandId,magicBunny,fashionId,
      host:id===BIRTHDAY_PLAYER_ID,pose:p.star.pose};
  });
  for(const p of group)send(p.ws,{type:'starRoster',members,serverTime:now(),curtain:party.curtain,at:party.revealedAt});
}
function leaveStars(p){
  if(!p?.star)return;
  delete p.star;sendStarRoster();
}
function handleStars(session,m){
  const p=session.player,at=now();
  if(!p)return;
  if(m.action==='leave')return leaveStars(p);
  if(!onStage(p)||p.racing||(!party.curtain&&!party.revealedAt)){
    leaveStars(p);
    return send(p.ws,{type:'starDenied'});
  }
  if(m.action==='join'){
    if(!p.star){p.star={};sendStarRoster()}
    return;
  }
  if(!p.star||!party.revealedAt)return;
  const event={type:'starPulse',id:p.identityId,action:m.action};
  if(m.action==='move'){
    if(at<(session.starMoveAt||0)||!Number.isFinite(m.x)||!Number.isFinite(m.z)||Math.hypot(m.x,m.z)>6.46)return;
    session.starMoveAt=at+65;
    p.star.pose={x:m.x,z:m.z};Object.assign(event,p.star.pose,{jump:m.jump===true});
  }else if(m.action==='heart'||m.action==='fire'){
    if(at<(session.starFxAt||0))return;
    session.starFxAt=at+3000;
  }else return;
  for(const q of players.values())if(q!==p&&q.star&&onStage(q)&&!club.blocked(p.identityId,q.identityId))send(q.ws,event);
}


function handleMessage(session, msg) {
  if (!msg || typeof msg !== 'object') return;
  const type = String(msg.type || '');
  try {
    if (type === 'hello') return handleHello(session, msg);
    if (!session.authenticated) { sendError(session.ws, '连接还没有完成登录。', 'auth'); return; }
    const actor=session.player;
    if(type==='squad')return squad.handle(actor,msg);
    if(veil.here(actor)){
      if(type==='chat'||(type==='veil'&&msg.op==='chat'))return handleChat(session,msg);
      if(type==='club')return club.handle(actor,msg);
    }
    if(type==='veil')return veil.handle(actor,msg);
    if(veil.here(actor)){
      if(type==='leaderboard')return handleLeaderboard(session);
      if(type==='race'&&msg.action==='board')return racing.handle(actor,msg);
      if(!['getRecoveryCode','getPets','petAction'].includes(type))return;
    }
    if(type==='stack')return stack.handle(session,msg);
    if(actor&&type==='fate')return fate.handle(actor,msg);
    if(actor?.fate){
      if(type==='potion')return fate.potion(actor);
      if(type==='encore'||(actor.fate.phase!=='fight'&&!['chat','getRecoveryCode'].includes(type)))return;
    }
    if(actor&&type==='encore'&&actor.state==='alive')return encore.handle(actor,msg);
    if(inTrial(actor)){
      if(!['move','cast','skill','potion','chat','getRecoveryCode'].includes(type))return;
      if(!actor.hp&&type!=='chat')return;
    }
    if(type==='starParty')return handleStars(session,msg);
    if(session.player?.star && !['chat','getRecoveryCode','club'].includes(type)){
      if(type!=='questInteract'||msg.lineId!=='final'||msg.action!=='reveal')return;
    }
    if(type==='race')return racing.handle(session.player,msg);
    if(session.player?.racing&&!['chat','getRecoveryCode'].includes(type))return;
    if (type === 'quizAnswer') return handleQuizAnswer(session, msg);
    if(session.player && isQuizTarget(session.player) && session.player.quizPending) return;
    if(session.player && now() < (session.player.stunUntil || 0) && !['chat','club','getRecoveryCode'].includes(type)) return;
    if(session.player && now() < (session.player.sleepUntil || 0) && !['chat','club','getRecoveryCode'].includes(type)) return;
    if(type==='club')return club.handle(session.player,msg);
    if(type==='ride')return ride(session.player,msg);
    if(cars.some(c=>c.driver===session.identityId)&&!['move','chat','getRecoveryCode','leaderboard'].includes(type))return;
    if(session.player?.muscleSuit&&!['move','chat','club','getRecoveryCode','special','leaderboard','getPets','petAction','recall','sellDvd','getGear','buyDrink','rename'].includes(type))return;
    if(session.player?.hall && !combatRoom(session.player) && !['door','table','move','chat','getRecoveryCode','barDrink','getPets','petAction','getGear','equipGear','setFashion','recall','sellDvd','manchesterTravel','rename'].includes(type)) return;
    if(session.player?.hall && session.player.room==='theater' && !['door','move','chat','getRecoveryCode','getPets','petAction','getGear','equipGear','setFashion','cast','skill','special','pickup','potion','recall','sellDvd','leaderboard','spiritMode','rename'].includes(type)) return;
    switch (type) {
      case 'glory':
        if(actor&&!actor.hall&&actor.state==='alive'&&actor.hp>0)return glory.handle(actor,msg);
        return;
      case 'seven':
        if(actor&&actor.state==='alive'&&actor.hp>0)return handleSeven(session,msg);
        return;
      case 'fitness':
        if(actor&&!actor.hall&&actor.state==='alive'&&actor.hp>0)return handleFitness(session,msg);
        return;
      case 'eat':{
        const p=session.player;
        if(!p||p.hp<=0)return;
        if(p.hp>=p.maxHp)return send(p.ws,{type:'notice',text:'生命已满，烤串留着下次吃。'});
        const heal=Math.min(30,p.maxHp-p.hp);
        db.transaction(()=>{
          if(!stmt.eat.run(p.identityId,p.version).changes)return;
          p.hp+=heal;saveCharacter(p);
          sendCombat(p);send(p.ws,{type:'notice',text:`🍢 吃掉烤串，恢复 ${heal} 点生命`});
        })();
        return;
      }
      case 'getDream':{
        const p=session.player;
        if(!p)return;
        const owned=!!stmt.getDream.get(p.identityId);
        if(owned && !parseSpecialSkills(p.mySpecials).includes('aforce')) {
          p.mySpecials=[...new Set([...parseSpecialSkills(p.mySpecials),'aforce'])];
          saveCharacter(p);
        }
        send(p.ws,{type:'dreamState',owned,price:10000});
        return;
      }
      case 'buyDream':{
        const p=session.player;
        if(!p||p.hp<=0)return;
        if(Math.hypot(p.x+34,p.z-69)>6)return send(p.ws,{type:'notice',text:'请走到造梦工厂摊位前再购买。'});
        if(stmt.getDream.get(p.identityId))return send(p.ws,{type:'dreamState',owned:true,price:10000});
        if(p.gold<10000)return send(p.ws,{type:'notice',text:'金币不够，啊Force教学要 10000 金币。'});
        p.gold-=10000;
        stmt.grantDream.run(p.identityId,now());
        p.mySpecials = [...new Set([...parseSpecialSkills(p.mySpecials), 'aforce'])];
        saveCharacter(p);
        sendCombat(p);
        payDreamSeller(p);
        send(p.ws,{type:'dreamState',owned:true,price:10000,bought:true});
        return;
      }
      case 'getGear':{
        const p=session.player;
        if(!p)return;
        sendGearState(p);
        return;
      }
      case 'buyFashion':
      case 'setFashion': return handleFashion(session,msg);
      case 'buyGear': return handleGearBuy(session,msg);
      case 'equipGear': return handleGearEquip(session,msg);
      case 'getTigerVideos':{
        const p=session.player;
        if(!p)return;
        sendTigerVideos(p);
        return;
      }
      case 'buyTigerVideo':{
        const p=session.player;
        if(!p||p.hp<=0)return;
        if(Math.hypot(p.x-dragonX,p.z-dragonZ)>7.5)return send(p.ws,{type:'notice',text:'请走到后台龙龙跟前再买。'});
        const prod=PRIVATE_VIDEOS.find(v=>v.id===String(msg.videoId||''));
        if(!prod)return;
        const owned=stmt.ownedPrivate.all(p.identityId).some(r=>r.video_id===prod.id);
        if(owned){
          sendTigerVideos(p);
          return send(p.ws,{type:'tigerSealed',videoId:prod.id,text:'对不起，该视频违反有关规定，已被查封。请合法使用互联网。'});
        }
        if(p.gold<prod.price)return send(p.ws,{type:'notice',text:'金币不够，胖虎私密视频要 50 金币。'});
        p.gold-=prod.price;
        stmt.grantPrivate.run(p.identityId,prod.id,now());
        saveCharacter(p);
        sendCombat(p);
        sendTigerVideos(p,prod.id);
        send(p.ws,{type:'tigerSealed',videoId:prod.id,text:'对不起，该视频违反有关规定，已被查封。请合法使用互联网。'});
        return;
      }
      case 'door': return handleDoor(session,msg);
      case 'manchesterTravel': return handleManchesterTravel(session,msg);
      case 'askLetter': return handleAskLetter(session,msg);
      case 'exchangeInvite': return handleExchangeInvite(session);
      case 'questInteract': return handleQuestInteract(session, msg);
      case 'getCoinTrader': return handleGetCoinTrader(session);
      case 'coinTrade': return handleCoinTrade(session, msg);
      case 'table': return handleTable(session.player);
      case 'createCharacter': return handleCreateCharacter(session, msg);
      case 'move': return handleMove(session, msg);
      case 'cast': return handleCast(session, msg);
      case 'sweep': return; // 老页面的横扫请求不结算
      case 'special': return handleSpecial(session, msg);
      case 'leaderboard': return handleLeaderboard(session);
      case 'getPets': return sendPetsState(session.player);
      case 'petAction': return handlePetAction(session, msg);
      case 'barDrink': return handleBarDrink(session);
      case 'getBpcc': return handleGetBpcc(session);
      case 'bpccTake': return handleBpccTake(session);
      case 'bpccPrint': return handleBpccPrint(session);
      case 'bpccSell': return handleBpccSell(session,msg);
      case 'skill':
        return classSkill(session.player,msg);
      case 'spiritMode': {
        const sp=spirits.get(session.identityId);
        if(sp && ['attack','follow','stop'].includes(msg.mode)) sp.mode=msg.mode;
        return;
      }
      case 'chat': return handleChat(session,msg);
      case 'hitClaim': return; // 旧页面兼容，伤害只由服务端结算
      case 'buy': return handleBuy(session, msg);
      case 'rename': return handleRename(session, msg);
      case 'equip': return sendError(session.ws,'普攻已固定，请在装备栏更换法杖外观。','equip');
      case 'pickup': return handlePickup(session, msg);
      case 'potion': return handlePotion(session);
      case 'sellDvd': return handleSellDvd(session, msg);
      case 'buyDrink': return handleDrink(session, msg);
      case 'recall': return handleRecall(session);
      case 'awaken': return handleAwaken(session);
      case 'getRecoveryCode': return handleRecoveryCode(session);
      default: return;
    }
  } catch (err) {
    console.error('[ws] handler error', err && err.stack || err);
    sendError(session.ws, '服务器处理请求时出错。', 'server');
  }
}
function snapshotPlayer(p, at) {
  return {
    glory:glory.look(p),
    id: p.identityId,
    name: p.name,
    color: colorToCss(p.color),
    classId: p.classId,
    x: p.x, y: p.y, z: p.z, rot: p.rot,
    moving: !!p.moving,
    hp: Math.max(0, Math.ceil(p.hp)),
    maxHp: p.maxHp,
    level: p.level || 1,
    robeId: p.robeId || '',
    hatId: p.hatId || '',
    wandId: p.wandId || '',
    dead: p.state === 'dead' || (inTrial(p)&&p.hp<=0),
    ribbon:at<p.ribbonUntil,
    gender: p.gender === 'female' ? 'female' : 'male',
    magicBunny: !!p.magicBunny, fashionId: p.fashionId || '',
    shielded: at < (p.shieldUntil || 0),
    stunned: at < (p.stunUntil || 0),
    asleep: at < (p.sleepUntil || 0) || (p.room==='veil' && p.sleep>at),
    vuln: at < (p.vulnerableUntil || 0),
    muscleSuit: !!p.muscleSuit,
    pet: !p.muscleSuit && !drivenCar(p) && p.pets?.active && p.pets.pets[p.pets.active]?.n ? p.pets.active : '',
    bear: !!(p.collection?.bear && p.collection?.bearOut && !p.hall && p.state==='alive'),
    petBond:p.pets?.pets?.[p.pets.active]?.bond||0,
  };
}
function sendSnapshots() {
  const at = now();
  const playing=[...players.values()].filter(p=>p.room==='world'||combatRoom(p));
  for(const p of playing)if(Master.aura(p,playing,squad,now()))sendCombat(p);
  try{veil.tick()}catch(e){console.error("veil tick",e.message)}
  try{manchesterTick(at)}catch(e){console.error("manchester tick",e.message)}

  // 空间哈希先把玩家分桶，避免稀疏分布时每位玩家都扫描全体玩家。
  // 桶宽等于可见距离，因此只需检查自身及相邻 8 个桶，再做精确圆形距离过滤。
  const buckets = new Map();
  const bucketOf = p => ({
    x: Math.floor(p.x / NEARBY_RANGE),
    z: Math.floor(p.z / NEARBY_RANGE),
  });
  for (const q of players.values()) {
    const { x, z } = bucketOf(q);
    const key = `${x},${z}`;
    let bucket = buckets.get(key);
    if (!bucket) buckets.set(key, bucket = []);
    bucket.push(q);
  }
  for (const p of players.values()) {
    if (!p.ws) continue;
    const list = [];
    const { x: bx, z: bz } = bucketOf(p);
    for (let ox = -1; ox <= 1; ox++) {
      for (let oz = -1; oz <= 1; oz++) {
        const bucket = buckets.get(`${bx + ox},${bz + oz}`);
        if (!bucket) continue;
        for (const q of bucket) {
          if ((p.room||'world') !== (q.room||'world') || q.identityId === p.identityId) continue;
          if (Math.hypot(p.x - q.x, p.z - q.z) > NEARBY_RANGE) continue;
          if(q.racing||at<q.hiddenUntil)continue;
          const state=snapshotPlayer(q,at);
          if(p.voice && q.voice && club.near(p,q))state.voice=true;
          list.push(state);
          if(q.mirror?.until>at)list.push({...state,id:'mirror-'+state.id,x:q.mirror.x,z:q.mirror.z,y:0,voice:false,moving:false});
        }
      }
    }
    send(p.ws, { type: 'snapshot', glory:glory.look(p), players: list, bear:!!(p.collection?.bear&&p.collection?.bearOut&&!p.hall&&p.state==='alive'), online: players.size, car:p.hall?undefined:publicCar(car),cars:p.hall?undefined:cars.map(publicCar),hall:!!p.hall, room:p.room||'world', serverTime: at });
  }
}
// 死亡只掉金币；到点回出生点复活，保留原角色。
function reviveCharacter(ch) {
  const at = now();
  ch.state = 'alive';
  ch.hp = ch.maxHp;
  // 死亡时已扣本次损失，复活不再扣除。
  // 奥莱内死亡（医院复活点）：在奥莱医院门口复活；其他地方仍在出生点。
  if (inMall(ch.x, ch.z)) {
    ch.x = HOSPITAL.spawn.x; ch.z = HOSPITAL.spawn.z; ch.rot = HOSPITAL.spawn.rot;
  } else {
    ch.x = 0; ch.z = 28; ch.rot = Math.PI;
  }
  ch.y = 0;
  ch.deadUntil = 0;
  ch.vulnerableUntil = 0;
  ch.slowUntil = 0;
  ch.stunUntil = 0;
  ch.sleepUntil = 0;
  ch.shieldUntil = at + 30000;
  ch.updatedAt = at;
  return ch;
}
function checkDeaths() {
  const at = now();
  for (const p of [...players.values()]) {
    if (p.state === 'dead' && at >= p.deadUntil) {
      const oldRoom=p.room||'world';
      reviveCharacter(p);
      p.moving = false;
      syncBearRoom(p);
      saveCharacter(p);
      sendCombat(p);
      send(p.ws, { type: 'respawn', x: p.x, z: p.z, hp: p.hp, shieldUntil: p.shieldUntil, room:p.room||'world' });
      sendPickups(p.ws);
    }
  }
}

const club=require('./club')({db,players,send,broadcast,stmt,saveCharacter});
const {PROTECT,create:createSquad}=require('./squad');
const squad=createSquad({players,send,now});
const veil=require('./veil').create({db,squad,save:saveCharacter,players,publicCharacter,send,combat:sendCombat,
  glory,fashionCatalog,driving:drivenCar,spirits,baseHP:derivedMaxHp,equip:handleGearEquip,fashion:handleFashion});
const manage=require('./admin')({db,players,send,keyFile:DB_PATH===':memory:'?null:DB_PATH+'.admin-key'});
// 祭坛 AI 之神：密钥只从服务器环境/run/oracle.env 读取，浏览器拿不到。
function loadEnvFile(file) {
  try {
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
    }
  } catch {}
}
loadEnvFile(path.join(ROOT, 'run', 'oracle.env'));
const identityFromToken = token => {
  const t = String(token || '').trim().slice(0, 512);
  if (!t) return null;
  return stmt.identityByToken.get(hashValue(t)) || null;
};
const characterNameOf = identityId => {
  const row = stmt.getCharacter.get(identityId);
  return row ? row.name : null;
};
const oracle = require('./oracle')({
  db, now, identityFromToken, characterNameOf,
  accountOfIdentity: id => stmt.accountByIdentity.get(id) || null,
  anonDaily: Number(process.env.ORACLE_ANON_DAILY || 12),
  boundDaily: Number(process.env.ORACLE_BOUND_DAILY || 120),
  globalDaily: Number(process.env.ORACLE_GLOBAL_DAILY || 2000),
  apiKey: process.env.OPENROUTER_API_KEY || '',
  model: process.env.OPENROUTER_MODEL || 'openrouter/free',
  referer: process.env.PUBLIC_URL || 'http://198.44.7.20:8000/',
});
function identityFromAuth(body) {
  const at = now();
  const accountToken = String(body?.accountToken || '').trim().slice(0, 256);
  if (accountToken) {
    const acc = stmt.accountBySession.get(hashValue(accountToken));
    if (acc && at - (acc.last_login_at || 0) > 30 * 86400000) {
      stmt.clearAccountSession.run(acc.identity_id);
    } else if (acc) {
      const identity = stmt.identityById.get(acc.identity_id);
      if (identity) {
        stmt.touchIdentity.run(at, identity.id);
        stmt.updateAccountSession.run(hashValue(accountToken), at, acc.identity_id);
        return identity;
      }
    }
  }
  const token = String(body?.token || '').trim().slice(0, 512);
  if (!token) return null;
  return stmt.identityByToken.get(hashValue(token)) || null;
}
function replyJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function readJsonBody(req, limit = 4096) {
  return new Promise((resolve, reject) => {
    let size = 0, done = false;
    const chunks = [];
    req.on('data', c => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; reject(Object.assign(new Error('too large'), { status: 413 })); req.resume(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString() || '{}')); }
      catch { reject(Object.assign(new Error('bad json'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}
const STATIC_FILES = {
  '/admin':'admin.html',
  '/club.js':'club.js',
  '/': 'index.html',
  '/index.html': 'index.html',
  '/preview.png': 'preview.png',
  '/castle-v3-front.png': 'media/castle-v3-front.png',
  '/castle-v3-iso.png': 'media/castle-v3-iso.png',
  '/castle-ai.glb': 'media/castle-ai.glb',
  '/castle-ai-compare.png': 'media/castle-ai-compare.png',
  '/three.module.js': 'node_modules/three/build/three.module.js',
  '/art.js': 'art.js',
  '/combat.js': 'combat.js',
  '/sounds.js': 'sounds.js',
  '/flying-card.js': 'flying-card.js',
  '/wardrobe.js': 'wardrobe.js',
  '/magic-bunny.js': 'magic-bunny.js',
  '/fashions.js': 'fashions.js',
  '/fashion-ui.js': 'fashion-ui.js',
  '/thumbs.js': 'thumbs.js',
  '/panels.css': 'panels.css',
  '/stack-machine.js':'stack-machine.js',
  '/stack-ui.js':'stack-ui.js',
  '/stack-deck.js':'stack-deck.js',
  '/stack.css':'stack.css',
  '/stack/cabinet.glb':'media/stack/cabinet.glb',
  '/stack/back.png':'media/stack/back.png',
  '/stack/cup.png':'media/stack/cup.png',
  '/fate.js':'fate.js',
  '/fate.css':'fate.css',
  '/encore.js':'encore.js',
  '/regalia.js':'regalia.js',
  '/encore.css':'encore.css',
  '/star-party.js': 'star-party.js',
  '/circuit.js': 'circuit.js',
  '/circuit.css': 'circuit.css',
  '/bacon-magic.png': 'bacon-magic.png',
  '/bicycle-logo.png': 'media/bicycle-logo.png',
  '/dream-logo.png': 'media/dream-logo.png',
  '/walking-coin.jpg': 'media/coins/walking-liberty-obverse.jpg',
  '/morgan-coin.jpg': 'media/coins/morgan-obverse.jpg',
  '/dream-video.mp4': 'media/dream-force.mp4',
  '/app.apk': 'app.apk',
};
for (const s of ['S', 'H', 'C', 'D']) {
  for (const r of ['2', '3', '4', '5', '6', '7', '8', '9', '10', 'J', 'Q', 'K', 'A']) STATIC_FILES[`/cardspirit/sprites/${s}${r}.png`] = `media/cardspirit/sprites/${s}${r}.png`;
  STATIC_FILES[`/cardspirit/sprites/${s}-back.png`] = `media/cardspirit/sprites/${s}-back.png`;
}
STATIC_FILES['/cardspirit/box.webp'] = 'media/cardspirit/box.webp';
STATIC_FILES['/cardspirit/tuck-preview.png'] = 'media/cardspirit/tuck-preview.png';
for(const file of ['arcana.js','veil.html','veil.js','veil-ui.js','veil.css','veil-core.js','veil-map.js','team-ui.js','veil-hud.js','world-icons.js','community.js','bolts.js','veil-allies.js','item-icons.js'])
  STATIC_FILES['/'+file]=file;
for(const name of require('../veil-core').monsters)STATIC_FILES['/veil/'+name+'.glb']='media/veil/'+name+'.glb';
STATIC_FILES['/skeleton.js']='node_modules/three/examples/jsm/utils/SkeletonUtils.js';
STATIC_FILES['/cardspirit/red-tuck.glb'] = 'media/cardspirit/red-tuck.glb';
STATIC_FILES['/castle-ai.glb'] = 'media/castle-ai.glb';
STATIC_FILES['/airport/terminal-real.glb'] = 'media/airport/terminal-real.glb';
for (const n of ['sedan','hatch','suv','van','pickup','ambulance']) STATIC_FILES['/airport/car-'+n+'.glb'] = 'media/airport/car-'+n+'.glb';
for (const n of ['c919','a320','b787']) STATIC_FILES['/airport/plane-'+n+'.glb'] = 'media/airport/plane-'+n+'.glb';
STATIC_FILES['/vendor/three/examples/jsm/loaders/GLTFLoader.js'] = 'vendor/three/examples/jsm/loaders/GLTFLoader.js';
STATIC_FILES['/vendor/three/examples/jsm/utils/BufferGeometryUtils.js'] = 'vendor/three/examples/jsm/utils/BufferGeometryUtils.js';
for (const f of ['card-mysteries.txt', 'modern-magic.txt', 'magicians-own-book.txt', 'hoffmann-tricks-with-cards.txt', 'erdnase-artifice-ruse-and-subterfuge.txt', 'downs-art-of-magic.txt', 'robert-houdin-memoirs.txt', 'hanky-panky.txt', 'indian-conjuring.txt'])
  STATIC_FILES[`/library/${f}`] = `media/library/${f}`;
const INDEX_RAW=fs.readFileSync(path.join(ROOT,'index.html'));
const INDEX_GZ=zlib.gzipSync(INDEX_RAW,{level:9});
const INDEX_BR=zlib.brotliCompressSync(INDEX_RAW,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:9}});
const INDEX_ETAG='"'+crypto.createHash('sha1').update(INDEX_RAW).digest('hex').slice(0,20)+'"';
const mainlandHTML=Buffer.from(require('./world-hud')(
  fs.readFileSync(path.join(ROOT,'index.html'),'utf8'),fs.readFileSync(path.join(ROOT,'veil.html'),'utf8')));
const VEIL_GZ=zlib.gzipSync(mainlandHTML,{level:9});
const VEIL_BR=zlib.brotliCompressSync(mainlandHTML,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:9}});
const VEIL_ETAG='"'+crypto.createHash('sha1').update(mainlandHTML).digest('hex').slice(0,20)+'"';
const STATIC_ETAG_CACHE=new Map();
function sendPrecompressed(req,res,raw,gz,br,etag,type,cache){
  if(String(req.headers['if-none-match']||'')===etag){
    res.writeHead(304,{ETag:etag,'Cache-Control':cache,'Vary':'Accept-Encoding'});res.end();return;
  }
  const ae=String(req.headers['accept-encoding']||'');
  let body=raw,enc='';
  if(/\bbr\b/.test(ae)){body=br;enc='br';}
  else if(/\bgzip\b/.test(ae)){body=gz;enc='gzip';}
  const headers={'Content-Type':type,'Content-Length':body.length,'Cache-Control':cache,'ETag':etag,'Vary':'Accept-Encoding'};
  if(enc)headers['Content-Encoding']=enc;
  res.writeHead(200,headers);
  if(req.method==='HEAD'){res.end();return;}
  res.end(body);
}
const server = http.createServer((req, res) => {
  try {
    const url = new URL(req.url || '/', 'http://localhost');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Permissions-Policy', 'camera=(), geolocation=(), microphone=(self)');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self' ws: wss:; font-src 'self' data:; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; worker-src 'self' blob:");
    if(url.pathname==='/manage')return manage(req,res,url);
    if(url.pathname==='/api/dream/ticket'){
      if(req.method!=='POST')return replyJson(res,405,{error:'只接受 POST'});
      readJsonBody(req,4096).then(body=>{
        const identity=identityFromAuth(body);
        if(!identity)return replyJson(res,401,{error:'身份已失效，请刷新页面后重试'});
        if(!stmt.getDream.get(identity.id))return replyJson(res,403,{error:'还没有购买啊Force教学。'});
        return replyJson(res,200,{ticket:signDreamTicket(identity.id),expiresIn:Math.floor(DREAM_TICKET_TTL_MS/1000)});
      }).catch(err=>replyJson(res,err.status||400,{error:err.status===413?'请求太大':'请求格式不对'}));
      return;
    }
    if(url.pathname.startsWith('/api/oracle/'))return oracle(req,res,url);
    if(url.pathname==='/api/account/login'||url.pathname==='/api/account/bind'||url.pathname==='/api/account/logout'){
      const reply=(code,obj)=>{res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});res.end(JSON.stringify(obj));};
      if(req.method!=='POST'){reply(405,{error:'只接受 POST'});return;}
      if(httpRateLimited('acct:'+clientIp(req),120,60000))return reply(429,{error:'操作太频繁，稍等一会儿再试。'});
      const chunks=[];let size=0;
      req.on('data',c=>{size+=c.length;if(size>4096)req.destroy();else chunks.push(c);});
      req.on('end',()=>{
        try{
          let body;
          try{body=JSON.parse(Buffer.concat(chunks).toString()||'{}');}catch{return reply(400,{error:'请求格式不对。'});}
          const username=String(body.username||'').trim().slice(0,32);
          const password=String(body.password||'').slice(0,128);
          if(url.pathname.endsWith('/logout')){
            const tok=String(body.accountToken||'').trim().slice(0,256);
            let cleared=false, identityId=null;
            if(tok){ const acc=stmt.accountBySession.get(hashValue(tok)); if(acc){ identityId=acc.identity_id; stmt.clearAccountSession.run(identityId); cleared=true; } }
            if(!cleared){
              const dt=String(body.deviceToken||'').trim().slice(0,512);
              const ide=dt?stmt.identityByToken.get(hashValue(dt)):null;
              if(ide && stmt.accountByIdentity.get(ide.id)){ identityId=ide.id; stmt.clearAccountSession.run(ide.id); }
            }
            reply(200,{ok:true});
            if(identityId)closeIdentitySessions(identityId);
            return;
          }
          if(url.pathname.endsWith('/login')){
            const ip=req.socket.remoteAddress||'';
            const uname=username.toLowerCase();
            const rec=loginFails.get(uname);
            if(rec && now()<rec.until) return reply(429,{error:'这个账号试错太多次了，稍等一会儿再试。'});
            if(accountRateLimited(ip+':'+uname))return reply(429,{error:'试太多次了，稍等一分钟再试。'});
            const acc=username?stmt.accountByName.get(username):null;
            if(!acc||!verifyPassword(password,acc.password_hash)){
              const fails=(rec?.count||0)+1;
              const lockMs=fails>=5?Math.min(15*60000, 60000*(2**Math.min(4,fails-5))):0;
              loginFails.set(uname,{count:fails,until:now()+lockMs});
              if(loginFails.size>10000)loginFails.clear();
              return reply(401,{error:'用户名或密码不对。'});
            }
            loginFails.delete(uname);
            const token=crypto.randomBytes(32).toString('hex');
            stmt.updateAccountSession.run(hashValue(token),now(),acc.identity_id);
            return reply(200,{token,username:acc.username});
          }
          const deviceToken=String(body.deviceToken||'').trim().slice(0,512);
          if(!username||!password)return reply(400,{error:'用户名和密码都填上，随便输也行。'});
          const identity=deviceToken?stmt.identityByToken.get(hashValue(deviceToken)):null;
          if(!identity)return reply(401,{error:'当前身份已失效，请刷新页面再试。'});
          const taken=stmt.accountByName.get(username);
          if(taken&&taken.identity_id!==identity.id)return reply(409,{error:'这个用户名已被占用，换一个试试。'});
          const mine=stmt.accountByIdentity.get(identity.id);
          if(mine&&mine.username.toLowerCase()!==username.toLowerCase())
            return reply(409,{error:'这个角色已绑定用户名 '+mine.username+'。'});
          const token=crypto.randomBytes(32).toString('hex');
          const at=now();
          if(taken)stmt.updateAccountPassword.run(hashPassword(password),hashValue(token),at,identity.id);
          else stmt.insertAccount.run(identity.id,username,hashPassword(password),hashValue(token),at,at);
          return reply(200,{token,username});
        }catch(err){
          console.error('[account]',err&&err.message||err);
          return reply(500,{error:'服务器忙，稍后再试。'});
        }
      });
      return;
    }
    if (url.pathname === '/api/client-error' && req.method === 'POST') {
      let body = '', tooBig = false;
      req.on('data', c => { if (body.length + c.length > 8192) tooBig = true; else body += c; });
      req.on('end', () => {
        if (!tooBig) {
          try {
            const line = JSON.stringify({ at: now(), ip: clientIp(req), ua: String(req.headers['user-agent'] || '').slice(0, 300), raw: body.slice(0, 7000) }) + '\n';
            fs.mkdirSync(path.join(ROOT, 'logs'), { recursive: true });
            fs.appendFileSync(path.join(ROOT, 'logs', 'client-errors.log'), line);
          } catch (_) {}
        }
        res.writeHead(204, { 'Cache-Control': 'no-store' });
        res.end();
      });
      return;
    }
    if (url.pathname === '/health') {
      const body = JSON.stringify({ ok: true, pid: process.pid, dbPath: DB_PATH, players: players.size, pickups: pickups.size, uptimeMs: now() - startedAt });
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    let file = STATIC_FILES[url.pathname];
    if (!file || !['GET', 'HEAD'].includes(req.method)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    if (url.pathname === '/dream-video.mp4') {
      const identityId = verifyDreamTicket(url.searchParams.get('ticket'));
      if (!identityId || !stmt.identityById.get(identityId) || !stmt.getDream.get(identityId)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end('需要先购买啊Force教学。');
        return;
      }
    }
    const full = path.join(ROOT, file);
    const ext = path.extname(file).toLowerCase();
    if (ext === '.mp4') {
      fs.stat(full, (err, st) => {
        if (err) { res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }); res.end('Not found'); return; }
        const m = String(req.headers.range || '').match(/bytes=(\d*)-(\d*)/);
        let start = 0, end = st.size - 1;
        if (m) { if (m[1]) start = Number(m[1]); if (m[2]) end = Number(m[2]); }
        start = Math.max(0, Math.min(start, st.size - 1));
        end = Math.max(start, Math.min(end, st.size - 1));
        res.writeHead(206, {
          'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${st.size}`,
          'Content-Length': end - start + 1, 'Cache-Control': 'no-store',
        });
        fs.createReadStream(full, { start, end }).pipe(res);
      });
      return;
    }
    const type = ext === '.glb' ? 'model/gltf-binary' : ext === '.apk' ? 'application/vnd.android.package-archive' : ext === '.css' ? 'text/css; charset=utf-8' : ext === '.png' ? 'image/png' : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : ext === '.webp' ? 'image/webp' : ext === '.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8';
    if(file==='index.html')return sendPrecompressed(req,res,INDEX_RAW,INDEX_GZ,INDEX_BR,INDEX_ETAG,'text/html; charset=utf-8','no-cache');
    if(file==='veil.html')return sendPrecompressed(req,res,mainlandHTML,VEIL_GZ,VEIL_BR,VEIL_ETAG,'text/html; charset=utf-8','no-cache');
    const versioned=/[?&]v=/.test(req.url||'');
    const longCache=['three.module.js','bacon-magic.png','walking-coin.jpg','morgan-coin.jpg'].includes(url.pathname.slice(1));
    const cache=versioned?'public, max-age=31536000, immutable':(longCache?'public, max-age=86400':'no-cache');
    let st;
    try{ st=fs.statSync(full); }catch(_){ res.writeHead(404,{'Content-Type':'text/plain; charset=utf-8'}); res.end('Not found'); return; }
    let etag=STATIC_ETAG_CACHE.get(full);
    if(!etag){etag='"'+st.size.toString(16)+'-'+Math.floor(st.mtimeMs).toString(16)+'"';STATIC_ETAG_CACHE.set(full,etag);}
    if(String(req.headers['if-none-match']||'')===etag){res.writeHead(304,{ETag:etag,'Cache-Control':cache});res.end();return;}
    const compressible=!['.png','.jpg','.jpeg','.webp','.apk','.glb','.mp4'].includes(ext)&&st.size<=2*1024*1024;
    if(compressible){
      const raw=fs.readFileSync(full);
      const ae=String(req.headers['accept-encoding']||'');
      let body=raw,enc='';
      if(/\bbr\b/.test(ae)){body=zlib.brotliCompressSync(raw,{params:{[zlib.constants.BROTLI_PARAM_QUALITY]:6}});enc='br';}
      else if(/\bgzip\b/.test(ae)){body=zlib.gzipSync(raw,{level:6});enc='gzip';}
      const headers={'Content-Type':type,'Content-Length':body.length,'Cache-Control':cache,'ETag':etag,'Vary':'Accept-Encoding'};
      if(enc)headers['Content-Encoding']=enc;
      res.writeHead(200,headers);
      if(req.method==='HEAD'){res.end();return;}
      res.end(body);return;
    }
    res.writeHead(200,{'Content-Type':type,'Content-Length':st.size,'Cache-Control':cache,'ETag':etag});
    if(req.method==='HEAD')return res.end();
    const stream=fs.createReadStream(full);
    stream.on('error',err=>{console.error('[static]',err&&err.message||err);if(!res.headersSent)res.writeHead(404);res.end();});
    stream.pipe(res);
  } catch (err) {
    console.error('[http]', err && err.stack || err);
    if (!res.headersSent) res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Server error');
  }
});

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });
const heartbeatTimer = setInterval(() => {
  for (const ws of wss.clients) {
    if (ws.isAlive === false) { ws.terminate(); continue; }
    ws.isAlive = false;
    try { ws.ping(); } catch (_) { ws.terminate(); }
  }
}, 30000);
if (heartbeatTimer.unref) heartbeatTimer.unref();
function closeIdentitySessions(identityId) {
  for (const ws of wss.clients) {
    const s = ws._mwSession;
    if (!s || s.identityId !== identityId) continue;
    send(ws, { type: 'loggedOut', message: '已退出账号登录。' });
    try { ws.close(4002, 'logged out'); } catch (_) {}
    setTimeout(() => { try { ws.terminate(); } catch (_) {} }, 1500).unref?.();
  }
}
wss.on('connection', (ws, req) => {
  const origin = req?.headers?.origin;
  if (origin) {
    let ok = false;
    try {
      const u = new URL(origin);
      const host = String(req.headers.host || '');
      ok = (u.protocol === 'https:' || u.protocol === 'http:') && u.host === host;
    } catch (_) {}
    if (!ok) { try { ws.close(1008, 'origin not allowed'); } catch (_) {} return; }
  }
  ws.isAlive = true;
  ws.on('pong', () => { ws.isAlive = true; });
  const session = { ws, identityId: null, player: null, authenticated: false };
  ws._mwSession = session;
  ws.on('message', raw => {
    const at = now();
    if (!ws._mwRate || at - ws._mwRate.start >= 1000) ws._mwRate = { start: at, count: 0 };
    if (++ws._mwRate.count > 120) { ws.close(1008, 'message rate exceeded'); return; }
    let msg;
    try { msg = JSON.parse(String(raw)); } catch (_) { sendError(ws, '消息格式不正确。', 'protocol'); return; }
    handleMessage(session, msg);
  });
  ws.on('close', () => {
    if (session.identityId && sessionsByIdentity.get(session.identityId) === session) {
      sessionsByIdentity.delete(session.identityId);
    }
    deactivateSession(session);
  });
  ws.on('error', () => {});
});

loadPickups();
function fountainHealTick() {
  for (const p of players.values()) {
    if (p.hall || p.state !== 'alive' || p.hp <= 0 || p.hp >= p.maxHp) continue;
    if (Math.hypot(p.x, p.z) > FOUNTAIN_HEAL_R) continue;
    const before = Math.ceil(p.hp);
    p.hp = Math.min(p.maxHp, p.hp + FOUNTAIN_HEAL_PER_SEC * 0.25);
    if (Math.ceil(p.hp) !== before) sendCombat(p);
  }
  hospitalHealTick();
}
function hospitalHealTick() {
  const at=now();
  for (const p of players.values()) {
    if (p.hall || p.state !== 'alive' || p.hp <= 0 || p.hp >= p.maxHp) continue;
    if (Math.hypot(p.x-HOSPITAL_HEAL.x, p.z-HOSPITAL_HEAL.z) > HOSPITAL_HEAL.r) continue;
    const before = Math.ceil(p.hp);
    const prev = p.hp;
    p.hp = Math.min(p.maxHp, p.hp + HOSPITAL_HEAL.perSec * 0.25);
    if (Math.ceil(p.hp) !== before) {
      p.hospitalHealAcc = (p.hospitalHealAcc || 0) + (p.hp - prev);
      sendCombat(p);
      if(at>=(p.hospitalFxAt||0)){
        p.hospitalFxAt=at+900;
        const amount=Math.max(1,Math.round(p.hospitalHealAcc));
        p.hospitalHealAcc=0;
        send(p.ws,{type:'hospitalHeal',amount});
        send(p.ws,{type:'npcHeal'});
      }
    }
  }
}

const raceTimer=setInterval(()=>{
  try{racing.tick();}catch(e){console.error('Race tick failed',e.message);}
},40);
const snapshotTimer = setInterval(sendSnapshots, SNAPSHOT_MS);
const pickupTimer = setInterval(() => { refreshPickups(true);squad.tick(); }, 500);
const petTimer=setInterval(petTick,40);
const deathTimer = setInterval(() => { checkDeaths(); showTick(); fountainHealTick(); npcTick(); quizTick(); }, 250);
const ambulanceTimer=setInterval(()=>{try{ambulanceNpcTick(now());}catch(e){console.error('Ambulance AI failed',e.message);}},60);
for (const t of [snapshotTimer, pickupTimer, deathTimer, petTimer, ambulanceTimer]) if (t.unref) t.unref();

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log('[server] shutting down', signal || '');
  clearInterval(raceTimer);
  clearInterval(snapshotTimer);
  clearInterval(pickupTimer);
  clearInterval(deathTimer);
  clearInterval(petTimer);
  clearInterval(ambulanceTimer);
  clearInterval(heartbeatTimer);
  saveAllVehicles();
  for (const p of players.values()) saveCharacter(p);
  for (const client of wss.clients) {
    try { client.close(1001, 'server shutdown'); } catch (_) {}
  }
  setTimeout(()=>{for(const client of wss.clients)client.terminate();},1000).unref();
  wss.close(() => {
    server.close(() => {
      try { db.close(); } catch (_) {}
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

server.listen(PORT, HOST, () => {
  console.log(`[server] Magic World listening on http://${HOST}:${PORT} db=${DB_PATH}`);
});
