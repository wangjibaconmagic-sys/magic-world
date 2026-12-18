'use strict';
const {run,join,start,stop,db}=require('./local-world.cjs');
const DB=require('better-sqlite3');
const {setTimeout:wait}=require('node:timers/promises');
function assert(c,m){ if(!c) throw new Error('ASSERT FAIL: '+m); console.log('OK',m); }
run(async()=>{
  await start();
  let a=await join('card','rename-a-token');
  const b=await join('stage','rename-b-token');
  assert(b.character.name==='测stage','second character exists for duplicate-name check');
  a.ws.close(); b.ws.close(); await wait(300); await stop();
  const conn=new DB(db); conn.prepare('UPDATE characters SET gold=500').run(); conn.close();
  await start();
  a=await join('card','rename-a-token');
  assert(a.character.name==='测card' && a.character.gold===500,'test character restored with 500 gold');
  // 不在培根魔术店门口不能购买
  a.move(0,28); await wait(150);
  a.send({type:'buy',act:'renameCard'});
  const e1=await a.take('error',m=>m.code==='shop');
  assert(/培根魔术/.test(e1.message),'buy rejected away from Bacon Magic shop');
  // 到店门口（10,69）购买：100 金一张
  a.move(10,69); await wait(150);
  a.send({type:'buy',act:'renameCard'});
  const bought=await a.take('shopResult',m=>m.act==='renameCard');
  assert(bought.ok && bought.renameCards===1,'rename card bought for 100 gold');
  const combat1=await a.take('combat',m=>m.character.inventory?.renameCard===1);
  assert(combat1.character.gold===400,'gold deducted to 400');
  // 空名字
  a.send({type:'rename',name:'   '});
  const e2=await a.take('error',m=>m.code==='rename');
  assert(/请输入/.test(e2.message),'empty name rejected');
  // 与现有角色重名
  a.send({type:'rename',name:'测stage'});
  const e3=await a.take('error',m=>m.code==='rename');
  assert(/已有其他角色/.test(e3.message),'duplicate name rejected');
  // 保留名
  a.send({type:'rename',name:'造梦工厂'});
  const e4=await a.take('error',m=>m.code==='rename');
  assert(/保留名/.test(e4.message),'reserved name rejected');
  // 与自己同名
  a.send({type:'rename',name:'测card'});
  const e5=await a.take('error',m=>m.code==='rename');
  assert(/相同/.test(e5.message),'same name rejected');
  // 成功改名：消耗卡，保留金币
  a.send({type:'rename',name:'新名字甲'});
  const renamed=await a.take('renamed',m=>m.name==='新名字甲');
  assert(renamed.renameCards===0,'rename card consumed');
  const combat2=await a.take('combat',m=>m.character.name==='新名字甲');
  assert(combat2.character.gold===400 && combat2.character.inventory.renameCard===0,'renamed, gold and inventory preserved');
  // 没卡不能改
  a.send({type:'rename',name:'新名字乙'});
  const e6=await a.take('error',m=>m.code==='rename');
  assert(/没有改名卡/.test(e6.message),'rename without card rejected');
  // 再买一张，名字首尾空格会被清理
  a.send({type:'buy',act:'renameCard'});
  await a.take('shopResult',m=>m.act==='renameCard'&&m.renameCards===1);
  a.send({type:'rename',name:'  多字 新名测试长名字啊  '});
  const renamed2=await a.take('renamed',m=>m.renameCards===0);
  assert(renamed2.name==='多字 新名测试长名字啊','second rename trims surrounding spaces: '+renamed2.name);
  console.log('PASS rename card shop flow');
});
