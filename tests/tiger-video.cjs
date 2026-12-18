/*
 * 龙龙摊位测试：攒劲视频 A-D 各 50 金币，买后提示已被查封且不再扣费。
 * 仅对临时测试服运行，需通过 TIGER_TEST_DB 指定临时数据库：
 *   TIGER_TEST_DB=/tmp/opencode/tiger-video.db MAGIC_WS_URL=ws://127.0.0.1:8180/ws node tests/tiger-video.cjs
 */
const assert = require('node:assert/strict');
const WebSocket = require('ws');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const Database = require('better-sqlite3');
const [standX,standZ]=require('../combat.js').partyPoint(-78,4);

const URL = process.env.MAGIC_WS_URL || 'ws://127.0.0.1:8180/ws';
const DB_PATH = process.env.TIGER_TEST_DB || '';
assert(DB_PATH.includes('tiger-video'), 'refusing non-test DB: ' + DB_PATH);

class Client {
  constructor(label) { this.label = label; this.messages = []; }
  async connect(token) {
    this.ws = new WebSocket(URL);
    this.ws.on('message', raw => this.messages.push(JSON.parse(raw)));
    await new Promise((res, rej) => { this.ws.once('open', res); this.ws.once('error', rej); });
    this.send({ type: 'hello', token });
    this.session = await this.waitFor(m => m.type === 'session', 'session');
    if (this.session.status === 'need_create') {
      this.send({ type: 'createCharacter', name: this.label, classId: 'card' });
      this.session = await this.waitFor(m => m.type === 'session' && m.status === 'alive', 'created');
    }
    this.id = this.session.identityId;
  }
  send(obj) { this.ws.send(JSON.stringify(obj)); }
  async waitFor(pred, label, timeout = 15000) {
    const started = Date.now();
    while (Date.now() - started < timeout) {
      const hit = [...this.messages].reverse().find(m => { try { return pred(m); } catch { return false; } });
      if (hit) return hit;
      await delay(25);
    }
    throw new Error(this.label + ' timeout: ' + label);
  }
  gold() { return this.messages.filter(m => m.type === 'combat').at(-1)?.character?.gold ?? this.session?.character?.gold; }
  close() { try { this.ws.close(); } catch {} }
}

(async () => {
  const token = 'tiger-buyer-' + randomUUID();
  const first = new Client('接盘侠');
  await first.connect(token);
  const id = first.id;
  first.close();
  await delay(300);
  const db = new Database(DB_PATH);
  db.prepare('UPDATE characters SET gold=500 WHERE identity_id=?').run(id);
  db.close();

  const buyer = new Client('接盘侠');
  await buyer.connect(token);
  assert.equal(buyer.gold(), 500, 'seeded 500 gold, got ' + buyer.gold());
  await delay(2400);
  buyer.send({ type: 'move', x: standX, y: 0, z: standZ, rot: 0, moving: false });
  await delay(250);

  buyer.send({ type: 'getTigerVideos' });
  const list = await buyer.waitFor(m => m.type === 'tigerVideos', 'video list');
  assert.deepEqual(list.items.map(i => i.id), ['tiger-a', 'tiger-b', 'tiger-c', 'tiger-d'], 'four options A-D');
  assert(list.items.every(i => i.price === 50), 'all priced 50');
  console.log('OK 四个选项攒劲视频 A-D，各 50 金币');

  buyer.send({ type: 'buyTigerVideo', videoId: 'tiger-b' });
  const sealed = await buyer.waitFor(m => m.type === 'tigerSealed', 'sealed popup');
  assert.equal(sealed.text, '对不起，该视频违反有关规定，已被查封。请合法使用互联网。', 'sealed message: ' + sealed.text);
  assert.equal(buyer.gold(), 450, 'paid 50, left 450, got ' + buyer.gold());
  const after = await buyer.waitFor(m => m.type === 'tigerVideos' && m.items.find(i => i.id === 'tiger-b')?.owned, 'owned after buy');
  assert(after, 'tiger-b owned');
  console.log('OK 买后提示已被查封，扣 50 金币');

  buyer.messages.length = 0;
  buyer.send({ type: 'buyTigerVideo', videoId: 'tiger-b' });
  await buyer.waitFor(m => m.type === 'tigerVideos' && m.boughtId === null, 'second buy list');
  const sealedAgain = await buyer.waitFor(m => m.type === 'tigerSealed' && m.videoId === 'tiger-b', 'sealed popup on owned view');
  assert.equal(sealedAgain.videoId, 'tiger-b', 'owned view reopens sealed popup: ' + JSON.stringify(sealedAgain));
  const db2 = new Database(DB_PATH, { readonly: true });
  const goldAfter = db2.prepare('SELECT gold FROM characters WHERE identity_id=?').get(buyer.id).gold;
  db2.close();
  assert.equal(goldAfter, 450, 'second buy no double charge, db gold ' + goldAfter);
  console.log('OK 已购买点击查看重弹查封提示，且不再扣费');

  buyer.close();
  console.log('TIGER_VIDEO_OK');
})().catch(err => { console.error(err); process.exit(1); });
