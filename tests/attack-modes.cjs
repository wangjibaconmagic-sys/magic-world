'use strict';
const assert = require('node:assert/strict');
const { run, start, stop, db, join } = require('./local-world.cjs');
const DB = require('better-sqlite3'),
  wait = require('node:timers/promises').setTimeout;
const squad = (p, op, args) => p.send({ type: 'squad', op, ...args });
const act = (p, action, id) => p.send({ type: 'encore', action, id });
async function invite(a, b, n) {
  squad(a, 'invite', { to: b.id });
  const { invite } = await b.take('squadState', (m) => m.invite);
  squad(b, 'accept', { key: invite.key });
  await a.take('squadState', (m) => m.members.length === n);
}
run(async () => {
  const users = ['stage', 'card', 'mentalist', 'stage', 'card'].map((v, i) => [v, 'mode34-' + i]);
  await start();
  for (const args of users) await join(...args);
  await stop();
  const d = new DB(db);
  d.prepare('update characters set x=83,z=40,hp=145,level=10,shield_until=0').run();
  await start();
  const [a, b, c] = await Promise.all(users.slice(0, 3).map((u) => join(...u)));
  b.move(83, 43);
  c.move(83, 44);
  await wait(160);
  const mode = async (mode) => {
    squad(a, 'mode', { mode });
    await a.take('squadState', (e) => e.mode === mode);
  };
  const blocked = async (v) => {
    a.cast(v.id);
    await a.take('action', (e) => e.action === 'basic' && !e.until);
  };
  await a.take('squadState', (e) => e.mode === 'peace');
  squad(a, 'mode', { mode: 'ALL' });
  await a.take('squadNote', (e) => e.text.includes('未知'));
  await blocked(c);
  await invite(a, b, 2);
  await mode('team');
  await blocked(b);
  a.cast(c.id);
  await c.take('hit',e=>e.from===a.id&&e.dodged&&e.dmg===0);
  await wait(730);a.cast(c.id);
  await c.take('hit', (e) => e.from === a.id && e.dmg > 0);
  a.skill('snowfall', c.id);
  await c.take('hit', (e) => e.weaponId === 'snowfall');
  await wait(700);
  await mode('all');
  a.skill('dove', b.id);
  await a.take('classSkill', (e) => e.id === 'dove');
  await mode('team');
  await a.take('action', (e) => e.action === 'miss');
  assert(!b.events.some((m) => m.type === 'hit' && m.from === a.id));
  await mode('all');
  a.cast(b.id);
  await b.take('hit', (e) => e.from === a.id && e.weaponId === 'cards');
  await wait(800);
  await mode('peace');
  a.send({ type: 'skill', skillId: 'bonfire', aimX: 83, aimZ: 43 });
  await a.take('classSkill', (e) => e.id === 'bonfire');
  await mode('all');
  await wait(1500);
  assert(!b.events.some((e) => e.type === 'hit' && e.weaponId === 'bonfire'));
  console.log('PASS default peace, invalid mode, team AOE, delayed impact, all vs teammate, peaceful fire');
  await stop();
  d.prepare("update characters set x=125,z=-123,room='world',hp=150").run();
  d.close();
  await start();
  const team = await Promise.all(users.map((u) => join(...u)));
  const captain = team[0];
  await captain.take('squadState', (m) => m.mode === 'peace');
  for (let i = 1; i < team.length; i++) {
    if (i > 1) await wait(1560);
    await invite(captain, team[i], i + 1);
  }
  act(captain, 'team');
  act(captain, 'team');
  const { id } = await captain.take('encoreState', (m) => m.team.length === 5 && m.phase === 'fight');
  const positions = new Set();
  for (const p of team) {
    const { character } = await p.take('session', (m) => m.character.room === id);
    positions.add(character.x + ',' + character.z);
  }
  assert.equal(positions.size, 5);
  for (const p of team) {
    act(p, 'leave', id);
    await p.take('session', (m) => m.character.room === 'world');
    squad(p, 'list');
    await p.take('squadState', (m) => m.members.length === 5 && m.room === 'world' && m.peers);
    assert(!p.events.some((m) => m.type === 'session' && m.character.room.startsWith('encore-')));
  }
  console.log('PASS 5 players, distinct spawns, no duplicated run, roster preserved');
});
