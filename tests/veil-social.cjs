'use strict';
const assert = require('node:assert/strict'),
  DB = require('better-sqlite3');
const { run, join, start, stop, db } = require('./local-world.cjs');
const wait = require('node:timers/promises').setTimeout;
const squad = (p, op, extra) => p.send({ type: 'squad', op, ...extra });
const club = (p, action, extra) => p.send({ type: 'club', action, ...extra });
const act = (p, op, target, id) => p.send({ type: 'veil', op, target, id });
run(async () => {
  const users = ['stage', 'card', 'mentalist', 'card', 'stage'].map((job, i) => [job, 'social-35-' + i]);
  const connect = () => Promise.all(users.map((u) => join(...u)));
  await start();
  const initial = await connect();
  await stop();
  const d = new DB(db);
  for (const [i, c] of initial.entries())
    d.prepare(
      'UPDATE characters SET name=?,level=10,room=?,hall=?,shield_until=0,x=?,z=?,hp=155 WHERE identity_id=?'
    ).run('社交' + i, i === 4 ? 'world' : 'veil', +(i !== 4), i === 3 ? 39 : 44, 5 - i * 2, c.id);
  await start();
  const [a, b, c, safe, other] = await connect();
  const said = '今天一起打怪';
  a.send({ type: 'chat', text: said, kind: 'quick' });
  for (const q of [a, b, c, safe]) await q.take('chat', (m) => m.text === said && m.kind === 'quick');
  assert(!other.events.some((m) => m.type === 'chat'));
  assert.equal(d.prepare('SELECT area from chat_messages where body=?').get(said).area, 'veil');
  a.send({ type: 'chat', text: '太快' });
  await a.take('error', (m) => m.code === 'chat');
  club(a, 'add', { to: other.id });
  await other.take('people', (m) =>
    m.list.some((q) => q.id === a.id && q.room === 'veil' && q.status === 'incoming')
  );
  club(other, 'add', { to: a.id });
  await a.take('people', (m) => m.list.some((q) => q.id === other.id && q.status === 'friend'));
  await wait(850);
  club(a, 'dm', { to: other.id, text: '私聊验证' });
  await other.take('dm', (m) => m.text === '私聊验证');
  assert(!b.events.some((m) => m.type === 'dm'));
  // Wait for the same proximity snapshot the real client uses before sending an offer.
  const nearby = new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('no voice peer in snapshot')), 3500);
    function receive(raw) {
      const m = JSON.parse(raw);
      if (m.type !== 'snapshot' || !m.players.some((q) => q.id === b.id && q.voice)) return;
      clearTimeout(timeout);
      a.ws.off('message', receive);
      resolve();
    }
    a.ws.on('message', receive);
  });
  for (const q of [a, b, other]) club(q, 'voice', { on: true });
  await nearby;
  club(a, 'signal', { to: other.id, data: { type: 'offer' } });
  club(a, 'signal', { to: b.id, data: { type: 'offer' } });
  await b.take('signal');
  assert(!other.events.some((m) => m.type === 'signal'));
  club(b, 'block', { to: a.id });
  await b.take('people', (m) => m.list.some((q) => q.status === 'block' && q.id === a.id));
  await wait(850);
  a.send({ type: 'veil', op: 'chat', text: '屏蔽验证' });
  await c.take('chat', (m) => m.text === '屏蔽验证');
  assert(!b.events.some((m) => m.text === '屏蔽验证'));
  console.log('PASS map chat, chat log, rate limit, DM, voice signal isolation, block, legacy chat');
  squad(a, 'invite', { to: b.id });
  const { invite } = await b.take('squadState', (m) => m.invite);
  squad(b, 'accept', { key: invite.key });
  await a.take('squadState', (m) => m.members.length === 2);
  const reject = async (q) => {
    act(a, 'hit', q.id);
    await a.take('veilNote', (m) => m.text.includes('没有敌人'));
  };
  const mode = async (mode) => {
    squad(a, 'mode', { mode });
    await a.take('squadState', (m) => m.mode === mode && m.room === 'veil');
  };
  await reject(c);
  await mode('team');
  await reject(b);
  await reject(safe);
  await reject(other);
  act(a,'hit',c.id);
  await c.take('veilFx',m=>m.tag==='闪避'&&m.id===c.id);
  act(a, 'skill', c.id, 'snowfall');
  await c.take('veilFx', (m) => m.tag === 'snowfall' && m.id === c.id && m.n > 0);
  assert(!a.events.some((m) => m.tag === 'snowfall' && m.id === b.id && m.n > 0));
  await wait(720);await mode('all');
  act(a, 'hit', b.id);
  await b.take('veilFx', (m) => m.tag === 'basic' && m.id === b.id && m.n > 0);
  await wait(500);
  act(a, 'skill', c.id, 'bonfire');
  await c.take('veilFx', (m) => m.tag === '吞火' && m.id === c.id);
  await mode('peace');
  await wait(1250);
  assert(!c.events.some((m) => m.tag === '吞火' && m.id === c.id));
  await reject(c);
  console.log(
    'PASS peace/team/all, player damage, protected teammate, safe town and map, fire stops on switch'
  );
  await stop();
  d.prepare("UPDATE characters SET room='world',hall=0,x=-168,z=-111").run();
  await start();
  const island = await join(...users[0]);
  squad(island, 'mode', { mode: 'team' });
  await island.take('squadState', (m) => m.mode === 'team');
  act(island, 'travel');
  await island.take('veilTravel');
  island.ws.terminate();
  await wait(200);
  const land = await join(...users[0]);
  await land.take('squadState', (m) => m.room === 'veil' && m.mode === 'team');
  land.ws.terminate();
  await wait(200);
  const fresh = await join(...users[0]);
  await fresh.take('squadState', (m) => m.mode === 'peace');
  console.log('PASS portal retains mode once, normal reconnect returns to peace');
  d.close();
});
