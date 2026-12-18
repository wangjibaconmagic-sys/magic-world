'use strict';
const { randomUUID } = require('node:crypto');
const PROTECT = 30000;
function create({ players, send, now = Date.now }) {
  const groups = new Map(),
    invites = new Map(),
    offline = new Map();
  const active = (p) =>
    p &&
    players.get(p.identityId) === p &&
    ['world', 'veil'].includes(p.room) &&
    p.state === 'alive' &&
    p.hp > 0;
  const same = (a, b) => a === b || (!!groups.get(a) && groups.get(a) === groups.get(b));
  const modes = ['peace', 'team', 'all'];
  const mode = (p) => (modes.includes(p.attackMode) ? p.attackMode : 'peace');
  function canAttack(p, t, policy = mode(p)) {
    if (!['world', 'veil'].includes(p.room) || t.room !== p.room || p.identityId === t.identityId)
      return false;
    return policy === 'all' || (policy === 'team' && !same(p.identityId, t.identityId));
  }
  // Map changes reload the page. Carry the mode through that one reconnect only.
  const transfers = new Map();
  function depart(p) {
    transfers.set(p.identityId, { room: p.room, mode: mode(p), version: p.version, until: now() + 30000 });
  }
  function arrive(p) {
    const entry = transfers.get(p.identityId);
    transfers.delete(p.identityId);
    if (entry && entry.room === p.room && entry.version === p.version && entry.until > now())
      p.attackMode = entry.mode;
  }
  function roster(id) {
    const g = groups.get(id);
    return g && { leader: g.leader, members: [...g.members] };
  }
  const allowed = (p, owner, until) => !owner || now() >= until || same(p.identityId, owner);
  const info = (p) => ({ id: p.identityId, name: p.name, level: p.level, room: p.room });
  function sync(id, list = false) {
    const p = players.get(id);
    if (!p) return;
    const group = groups.get(id);
    const m = {
      type: 'squadState',
      me: id,
      room: p.room,
      mode: mode(p),
      leader: group?.leader,
      members: group
        ? [...group.members].map(([key, name]) =>
            players.has(key) ? info(players.get(key)) : { id: key, name, room: 'offline' }
          )
        : [],
    };
    const inv = invites.get(id);
    if (inv && inv.until > now()) m.invite = { key: inv.key, name: inv.name, ms: inv.until - now() };
    if (list)
      m.peers = [...players.values()]
        .filter((q) => active(q) && p !== q && !groups.has(q.identityId) && p.room === q.room)
        .map(info);
    send(p.ws, m);
  }
  const notify = (g) => {
    for (const id of g.members.keys()) sync(id);
  };
  function leave(id) {
    const g = groups.get(id);
    if (!g) return;
    groups.delete(id);
    g.members.delete(id);
    offline.delete(id);
    sync(id);
    if (g.leader === id) g.leader = g.members.keys().next().value;

    notify(g);
  }
  function tick() {
    for (const [id, v] of transfers) if (v.until <= now()) transfers.delete(id);
    for (const [id, inv] of invites)
      if (
        inv.until <= now() ||
        !active(players.get(inv.from)) ||
        !active(players.get(id)) ||
        players.get(inv.from).room !== players.get(id).room ||
        inv.group.members.size >= 5 ||
        groups.get(inv.from) !== inv.group ||
        inv.group.leader !== inv.from
      ) {
        invites.delete(id);
        sync(id);
      }
    for (const id of groups.keys()) {
      if (players.has(id)) {
        offline.delete(id);
        continue;
      }
      if (!offline.has(id)) offline.set(id, now() + 90000);
      if (now() >= offline.get(id)) leave(id);
    }
  }
  function handle(p, m) {
    if (!p || players.get(p.identityId) !== p) return;
    const id = p.identityId;
    const note = (text) => send(p.ws, { type: 'squadNote', text });
    let g = groups.get(id);
    if(m.op==='pin'){
      if(!g||g.leader!==id)return note('仅队长可以标点');
      if(!['world','veil'].includes(p.room)||!active(p)||p.pinUntil>now())return;
      const limit=p.room==='veil'?325:600;
      if(![m.x,m.z].every(v=>Number.isFinite(v)&&Math.abs(v)<=limit))return;
      p.pinUntil=now()+1500;
      for(const key of g.members.keys()){
        const q=players.get(key);
        if(q?.room===p.room)send(q.ws,{type:'squadPin',room:p.room,x:Math.round(m.x),z:Math.round(m.z),from:id});
      }
      return;
    }
    if (m.op === 'mode') {
      if (!modes.includes(m.mode)) return note('未知攻击模式');
      p.attackMode = m.mode;
      return sync(id);
    }
    if (m.op === 'list') return sync(id, true);
    if (m.op === 'leave') return leave(id);
    if (m.op === 'kick' && g?.leader === id && g.members.has(m.to)) return leave(m.to);
    if (m.op === 'decline') {
      if (m.key && m.key !== invites.get(id)?.key) return sync(id);
      invites.delete(id);
      return sync(id);
    }
    if (!active(p)) return note('请在主岛或幻术大陆组队');
    if (m.op === 'create' || m.op === 'invite') {
      if (!g) {
        g = { leader: id, members: new Map([[id, p.name]]) };
        groups.set(id, g);
        invites.delete(id);
        sync(id);
      }
      if (m.op === 'create') return;
      const q = players.get(m.to);
      if (g.leader !== id || g.members.size >= 5) return note('只有队长能邀请，最多 5 人');
      if (!active(q) || q.room !== p.room || groups.has(m.to)) return note('对方不在当前地图或已有队伍');
      if (p.inviteSquadAt > now() || invites.get(m.to)?.until > now()) return note('请稍后再邀请');
      p.inviteSquadAt = now() + 1500;
      invites.set(m.to, { group: g, from: id, key: randomUUID(), until: now() + 30000, name: p.name });
      sync(m.to);
      return note('已邀请 ' + q.name);
    }
    if (m.op === 'accept') {
      const inv = invites.get(id);
      if (!inv || inv.key !== m.key) return note('邀请已失效');
      invites.delete(id);
      const leader = players.get(inv.from);
      const target = inv.group;
      if (
        g ||
        !active(leader) ||
        leader.room !== p.room ||
        inv.until <= now() ||
        target.leader !== inv.from ||
        groups.get(inv.from) !== target ||
        target.members.size >= 5
      ) {
        sync(id);
        return note('邀请已过期、跨图或队伍已满');
      }
      groups.set(id, target);
      target.members.set(id, p.name);
      notify(target);
    }
  }
  return { handle, sync, tick, allowed, same, roster, canAttack, mode, depart, arrive };
}
module.exports = { create, PROTECT };
