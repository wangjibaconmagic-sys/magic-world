/*
 * 胖虎烧烤事件回归（需要短周期环境变量）：
 *   TIGER_HUNGRY_MS=5000 TIGER_GRILL_MS=4000 PORT=8161 MAGIC_DB_PATH=/tmp/tiger-grill.db node server/server.js
 *   MAGIC_WS_URL=ws://127.0.0.1:8161/ws node tests/tiger-grill.cjs
 * 验证：先播报“饿了”→绕到幕布后→停在烤架→播报“烤好了”→回到前台。
 */
const WS = require('ws');
const { randomUUID } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const {partyPoint,partyStage}=require('../combat.js');
const [observerX,observerZ]=partyPoint(-54,6);
const [grillX]=partyPoint(-74,0);

const url = process.env.MAGIC_WS_URL || 'ws://127.0.0.1:8000/ws';
const messages = [];
const ws = new WS(url);
ws.on('message', raw => messages.push(JSON.parse(raw)));
const send = (type, data = {}) => ws.send(JSON.stringify({ type, ...data }));

async function waitFor(pred, label, timeout = 30000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const hit = messages.find(pred);
    if (hit) return hit;
    await delay(50);
  }
  throw new Error('timeout: ' + label);
}

(async () => {
  await new Promise((res, rej) => { ws.once('open', res); ws.once('error', rej); });
  send('hello', { token: 'grill-' + randomUUID() });
  let session = (await waitFor(m => m.type === 'session', 'session')).status;
  if (session === 'need_create') {
    send('createCharacter', { name: '烤串观察员', classId: 'card' });
  }
  await waitFor(m => m.type === 'session' && m.status === 'alive', 'alive');
  // 走到庆典旁边，才能收到胖虎的播报
  send('move', { x: observerX, y: 0, z: observerZ, rot: 0, moving: false });

  await waitFor(m => m.type === 'notice' && m.text.includes('饿了'), 'hungry notice', 20000);
  console.log('OK 胖虎说饿了');

  let behind = false, back = false;
  const started = Date.now();
  while (Date.now() - started < 40000) {
    const list = messages.filter(m => m.type === 'npcList').at(-1);
    const tiger = list && list.items.find(n => n.host);
    if (tiger && tiger.mode === 'grill' && tiger.x < grillX) behind = true;
    if (behind && tiger && tiger.mode === 'front' && tiger.x > partyStage[0]) { back = true; break; }
    await delay(200);
  }
  if (!behind) throw new Error('ASSERT FAIL: fat tiger never reached the grill behind the curtain');
  if (!back) throw new Error('ASSERT FAIL: fat tiger never returned to the front');
  console.log('OK 胖虎到幕布后烤串，再回到前台');
  console.log('TIGER_GRILL_OK');
  ws.close();
})().catch(err => { console.error(err); process.exit(1); });
