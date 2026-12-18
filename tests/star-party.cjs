'use strict';
// Local-world starts an isolated server and temp database on 127.0.0.1:8001.
const {run,join,db,start,stop}=require('./local-world.cjs');
const DB=require('better-sqlite3'),assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const wait=require('node:timers/promises').setTimeout;
const Show=require('../server/birthday');
const tokens=[randomUUID(),randomUUID(),randomUUID()];
const load=()=>Promise.all(tokens.map((id,i)=>join(['stage','card','mentalist'][i],id)));
const star=(p,action,extra={})=>p.send({type:'starParty',action,...extra});
run(async()=>{
  process.env.MAGIC_BIRTHDAY_PREVIEW='1';
  await start();await load();await stop();
  const data=new DB(db);
  data.prepare('UPDATE characters SET quest_json=?, x=?,z=?').run(JSON.stringify({
    version:2,lines:Object.fromEntries(Show.ids.map(id=>[id,{step:10}]))}),...Show.stage);
  data.close();await start();
  const [a,b,away]=await load();
  away.move(0,28);
  star(a,'join');await a.take('starDenied');
  for(let wave=0;wave<4;wave++){
    for(const [p,side] of [[a,'left'],[b,'right']])p.send({type:'questInteract',lineId:'final',action:'light',side,wave});
    await a.take('partyState',m=>m.room.wave===wave+1,11500);
    console.log('PASS wave',wave+1);
  }
  star(away,'join');await away.take('starDenied');
  star(a,'join');star(b,'join');
  const ra=await a.take('starRoster',m=>m.members.length===2);
  assert.equal((await b.take('starRoster',m=>m.members.length===2)).curtain,ra.curtain);
  star(a,'heart');a.send({type:'questInteract',lineId:'final',action:'reveal'});await a.take('error',m=>m.code==='quest');
  const r=await a.take('birthdayReveal',()=>true,13000);
  assert.equal((await b.take('birthdayReveal')).at,r.at);
  assert(!b.events.some(m=>m.type==='starPulse'));
  console.log('PASS entry, permission, synchronized reveal');
  star(a,'fire');star(a,'heart');star(a,'move',{x:18,z:0});star(a,'move',{x:2,z:1,jump:true});
  assert.equal((await b.take('starPulse')).action,'fire');
  const pose=await b.take('starPulse');assert.equal(pose.x,2);assert.equal(pose.jump,true);
  a.move(0,80);a.send({type:'chat',text:'星空测试'});
  await b.take('chat',m=>m.text==='星空测试');await wait(260);
  assert(!b.events.some(m=>m.type==='starPulse'));
  assert(!away.events.some(m=>m.type==='starPulse'));
  star(b,'leave');await a.take('starRoster',m=>m.members.length===1&&m.members[0].pose?.x===2);
  star(b,'join');await b.take('starRoster',m=>m.at===r.at);
  b.ws.terminate();await a.take('starRoster',m=>m.members.length===1);
  star(a,'leave');await stop();
  const d=new DB(db);
  const saved=d.prepare('SELECT x,z FROM characters WHERE identity_id=?').get(a.id);d.close();
  assert.deepEqual([saved.x,saved.z],Show.stage);
  console.log('PASS fire, cooldown, movement, chat, re-entry, disconnect and original world position');
});
