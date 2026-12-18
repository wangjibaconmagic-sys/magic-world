'use strict';
// Server-only score for the four acts. Coordinates use [x, z] in the outdoor map.
const {randomInt}=require('node:crypto');
// Only the celebration and group finale have opening times. Acts are permanent.
const dates=Object.freeze({
  welcome:Date.parse('2026-12-18T19:00:00+08:00'),
  stage:Date.parse('2026-12-18T20:00:00+08:00'),
  catchup:Date.parse('2026-12-18T20:08:00+08:00'),
});
function phase(at,preview=false){
  if(preview)return 'stage';
  if(at<dates.welcome)return 'invited';
  if(at<dates.stage)return 'welcome';
  return at<dates.catchup?'stage':'catchup';
}
const wishes=['愿你四十岁，依旧天天有新点子！','愿你的每场演出，都有满堂喝彩！','愿我们每年都能凑齐这一桌！','愿你健康自在，永远玩得尽兴！'];
const {partyPoint,partyStage:stage,partyThief}=require('../combat.js');
const fountain=[-7,2], cloth=[-14,69], magic=partyPoint(-56,-12), cards=[-5,62];
const clean=[[-60,7],[-68,-9],[-78,8],[-72,-12],[-58,-6],[-80,10]].map(([x,z])=>partyPoint(x,z));
const mice=[[-80.5,-1.2],[-78.8,-7.6],[-77,-8],[-79,-5],[-74.3,6.5]].map(([x,z])=>partyPoint(x,z));
const step=(id,name,desc,target,more={})=>({id,name,desc,target,need:1,radius:target===cloth?7.5:5.5,xp:8,gold:12,...more});
const battle=(id,name,desc,target,kind,need)=>step(id,name,desc,target,{kind,need,xp:20,gold:30,potions:1});
const play=(id,name,desc,target,game,need=3)=>step(id,name,desc,target,{game,need,xp:16,gold:24});
const find=(id,name,desc,spots,need)=>step(id,name,desc,spots[0],{spots,need,radius:4.5});
const seal=(name,desc,target)=>step('seal',name,desc,target,{xp:40,gold:80,potions:2});
const lines={
  card40:{name:'消失的底牌',suit:'♠',story:'露娜数了三遍，牌盒里始终只有 39 张。那一张，被谁藏进了礼帽？',steps:[
    step('invite','收下空牌盒','到喷泉西侧找露娜，记住盒底的数字 40。',fountain,{potions:2}),
    battle('cards','兔子藏牌','去北边城堡小径，揍服 4 只礼帽兔，把牌角赎回来。',[0,-42],'rabbit',4),
    find('corners','四角归位','沿城堡南墙，拓下四处花色印记。',[[-18,-49],[-6,-54],[7,-54],[20,-49]],4),
    step('fold','对齐撕痕','到城门前找陆伯，把四角拼在一起。无需邀请函。',[2,-60]),
    play('stacks','四叠切牌','回喷泉西侧，每次挑四张，凑齐 40 点。',fountain,'sum'),
    step('mirror','泉水里的倒影','到喷泉东岸，用倒影找到反写的暗号。',[7,0]),
    play('reverse','镜中花色','留在东岸，倒着打出看到的花色。',[7,0],'reverse'),
    battle('shadow','拦住谢幕人','去城堡外把谢幕人拦下，夺回盖牌；野外首领也认。',[-18,-52],'shadowBoss',1),
    step('envelope','封好第 40 张','到城堡岔路口，把牌背朝外封进信封。',[0,-50]),
    seal('黑桃落印','交还露娜。她笑了，牌上的字要到最后才能看。',fountain),
  ]},
  party:{name:'一桌老朋友',suit:'♥',story:'小樱把蛋糕藏进了空盘子。等老朋友们把餐桌摆好，蛋糕才肯现身。',steps:[
    step('accept','接下小樱的餐单','到西边舞台东侧找小樱，领一张免单券。',magic,{potions:2}),
    find('clean','腾出场地','收拾后场四处散落的道具，给客人留位置。',clean,4),
    find('mice','追踪小脚印','沿后场找三只小鼠，请它们交还餐单。',mice,3),
    battle('thief','抢回餐券','从庆典入口沿北侧岔路找偷食材的小贼，拦下 4 个。',partyThief,'thief',4),
    find('market','东市赶集','去东南菜市，蔬菜、串肉、蛋糕坯各取一份，全程免费，梅姨老炮小圆都在。',[[120,86],[128,93],[136,99]],3),
    step('icing','写下寿星的名字','在小圆的蛋糕摊上，给糖牌写个大大的「胖虎」——别写错字！',[136,99]),
    step('deliver','送到后场','把食材带回舞台西侧的供串桌。',partyPoint(-74.3,3.6)),
    play('grill','记住朋友的口味','在烤架旁记下大伙的点单顺序，一个字都别记错。',partyPoint(-76.5,0),'menu'),
    play('candles','蜡烛的秘密','到蛋糕桌旁，挑出合计 40 点的四张牌。',partyPoint(-62,8.5),'sum'),
    seal('红心落印','回到小樱身边，揭开空盘的盖子，让蛋糕现身。',magic),
  ]},
  sideDress:{name:'鸽子的返场',suit:'♣',story:'今晚的搭档临时飞走了。把白鸽带回聚光灯下，和它排一段只演一次的返场。',steps:[
    step('accept','领取演出服','到南边魔术服饰店门口报到。',cloth,{xp:0,gold:0,potions:2}),
    step('tryOn','镜前变装','在店内试穿任一件装备，无需购买。',cloth,{xp:0,gold:0}),
    step('bow','第一声掌声','在店门鞠躬。听，掌声里夹着扑翅膀的声音。',cloth),
    battle('feathers','追回白羽','在剧场一带追上 4 只捣蛋鸽，顺便把羽毛收好。',[-24,34],'dove',4),
    find('ribbon','系上三条缎带','在剧场周围标记三处白鸽落脚点。',[[-28,42],[-41,33],[-49,46]],3),
    play('rhythm','花切排练','找奥莱街小满，记住亮出的花色再逐个打出。',cards,'memory'),
    step('coin','硬币变鸽粮','去街对面找阿洛，借一枚硬币变出鸽粮。',[5,62]),
    battle('rehearsal','最后一次试飞','回到剧场，收服 3 只捣蛋鸽。',[-30,58],'dove',3),
    play('duet','镜像双人舞','到舞台东南侧找大熊，反向复现花色。',partyPoint(-56,12),'reverse'),
    seal('梅花落印','到舞台中央，张开双手，让鸽子飞向观众。',stage),
  ]},
  sideBox:{name:'给未来的信',suit:'♦',story:'领位员把礼物装错了箱。找回四十岁这一封，留一句明年还能兑现的祝福。',steps:[
    step('accept','岔路口的便签','到城堡南侧岔路口，拾起一张沾着金粉的便签。',[0,-50],{potions:2}),
    battle('boxes','拆错的礼物','翻开 3 个张冠李戴的道具箱，找回那张空信纸。',[-16,-44],'box',3),
    battle('usher','追回寄件人','在城堡小径找到并击败迟到的领位员。',[10,-42],'usher',1),
    step('stamp','借一枚邮戳','到东北营地中央盖邮戳，盖歪了重盖，反正墨不要钱。',[44,-34],{radius:8}),
    play('code','邮戳密码','到喷泉西侧，按点数由小到大排好牌。',fountain,'sort'),
    find('ink','收集三色墨水','跑三处取三色墨水：出生地、奥莱街、剧场门口，腿脚要快。',[[0,28],[0,58],[-38,48]],3),
    play('decipher','藏在信里的数字','回奥莱街找小满，从牌阵中拼出 40。',cards,'sum'),
    step('promise','写给胖虎','在喷泉南岸选一句祝福，落款会出现在全场的贺卡上。',[0,7],{choice:true}),
    play('post','最后的暗号','到西舞台找小樱，按原顺序复现花色，封住信口。',magic,'memory'),
    seal('方块落印','到蛋糕桌旁把信藏在盘底，等大家一起揭晓。',partyPoint(-62,8.5)),
  ]},
};
const ids=Object.keys(lines);
for(const [index,id] of ids.entries())lines[id].stamp='生日快乐'[index];
function wishText(msg){
  if(typeof msg.text==='string'){
    return Array.from(msg.text.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,' ').trim()).slice(0,40).join('');
  }
  return Number.isInteger(msg.wish)?wishes[msg.wish]:null;
}
const seals=p=>ids.filter(id=>p.quests?.[id]?.step>=lines[id].steps.length).length;
function shuffle(a){
  for(let i=a.length-1;i>0;i--){const j=randomInt(i+1);[a[i],a[j]]=[a[j],a[i]];}
  return a;
}
// A new random hand per round. Only send visible information, never a client pass/fail flag.
function deal(game,round){
  if(game==='sum'){
    const a=[randomInt(8,12),randomInt(9,13),randomInt(10,14)];
    a.push(40-a[0]-a[1]-a[2]);
    while(a.length<8+round)a.push(randomInt(1,14));
    return {game,cards:shuffle(a)};
  }
  if(game==='sort')return {game,cards:shuffle(Array.from({length:13},(_,i)=>i+1)).slice(0,5+round)};
  return {game,cards:Array.from({length:4+round},()=>randomInt(4))};
}
function valid(hand,picks){
  const {cards,game}=hand;
  if(!Array.isArray(picks)||picks.length!==(game==='sum'?4:cards.length)||
      !picks.every(i=>Number.isInteger(i)&&i>=0&&i<((game==='sum'||game==='sort')?cards.length:4)))return false;
  if(game==='sum'||game==='sort'){
    if(new Set(picks).size!==picks.length)return false;
    const values=picks.map(i=>cards[i]);
    return game==='sum'?values.reduce((a,b)=>a+b,0)===40:values.every((v,i)=>!i||values[i-1]<v);
  }
  return picks.every((v,i)=>v===cards[game==='reverse'?cards.length-1-i:i]);
}
module.exports={dates,phase,lines,ids,stage,wishes,wishText,seals,deal,valid};
