// Shared by the island and the mainland. Team state and permissions come from the server.
export function createSquad({ send, notice, interrupt = () => {} }) {
  const button = document.getElementById('btnSquad');
  const box = document.createElement('dialog');
  box.className = 'vpanel squadPanel';
  let state = {},
    peers = [],
    timer;
  const issue = (op, extra = {}) => send({ type: 'squad', op, ...extra });
  const modes = {
    peace: ['和平', '只攻击怪物'],
    team: ['组队', '攻击怪物和队外玩家'],
    all: ['全体', '也能攻击队友'],
  };
  const modeButton = document.createElement('button');
  modeButton.type = 'button';
  modeButton.id = 'attackMode';
  modeButton.className = 'hudShortcut';
  modeButton.innerHTML =
    '<svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round" aria-hidden="true"><path d="M12 2 3 6v5q0 7 9 11 9-4 9-11V6z"/><path d="m8 12 3 3 5-6"/></svg><span></span>';
  button.after(modeButton);
  const picker = document.createElement('dialog');
  picker.className = 'vpanel attackPicker';
  picker.onkeydown = box.onkeydown = (e) => e.stopPropagation();
  const banner = document.createElement('aside');
  banner.className = 'squadInvite';
  banner.hidden = true;
  banner.setAttribute('aria-label', '组队邀请');
  document.body.append(box, picker, banner);
  const head = el('header', '', picker);
  el('b', '攻击模式', head);
  el('button', '关闭', head).onclick = () => picker.close();
  const choices = Object.entries(modes).map(([key, [name, desc]]) => {
    const b = el('button', '', picker);
    el('b', name + '攻击', b);
    el('span', desc, b);
    b.onclick = () => {
      issue('mode', { mode: key });
      picker.close();
    };
    return [key, b];
  });
  const hint = el('small', '', picker);
  function displayMode(mode = 'peace') {
    const [name, desc] = modes[mode];
    modeButton.dataset.mode = mode;
    modeButton.querySelector('span').textContent = mode === 'team' ? '队外' : name;
    modeButton.setAttribute('aria-label', '攻击模式 · ' + name + '攻击');
    modeButton.title = name + '攻击 · ' + desc;
    for (const [key, b] of choices) {
      b.classList.toggle('sel', key === mode);
      b.setAttribute('aria-pressed', String(key === mode));
    }
  }
  displayMode();
  modeButton.onclick = () => {
    interrupt();
    hint.textContent = ['world', 'veil'].includes(state.room)
      ? '只影响你打谁，不提供免伤。安全区仍受保护。'
      : '当前区域无法攻击玩家，回到主岛后按此模式生效。';
    picker.showModal();
  };
  let countdown;
  function showInvite(invite) {
    clearInterval(countdown);
    banner.replaceChildren();
    banner.hidden = !invite;
    if (!invite) return;
    const title = el('strong', invite.name + ' 邀请你组队', banner);
    title.setAttribute('role', 'alert');
    const clock = el('span', '', banner);
    action(banner, '拒绝', 'decline', { key: invite.key });
    action(banner, box.open ? '接受' : '接受邀请', 'accept', { key: invite.key });
    const key = invite.key;
    const update = () => {
      const left = Math.ceil((deadline - performance.now()) / 1000);
      if (left <= 0) {
        clearInterval(countdown);
        banner.hidden = true;
        if (state.invite?.key === key) issue('list');
      } else clock.textContent = left + ' 秒';
    };
    countdown = setInterval(update, 500);
    update();
  }
  let deadline = 0;
  box.onclose = () => {
    document.body.append(banner);
    showInvite(state.invite);
  };
  function el(tag, text, parent = box) {
    const n = document.createElement(tag);
    n.textContent = text;
    parent.append(n);
    return n;
  }
  function action(parent, text, op, params) {
    const b = el('button', text, parent);
    b.onclick = () => issue(op, params);
  }
  function row() {
    const n = el('div', '');
    n.className = 'vrow';
    return n;
  }
  function render() {
    const { leader, me, members = [], invite } = state;
    box.replaceChildren();
    const h = el('header', '');
    el('b', '组队 · ' + members.length + '/5', h);
    el('button', '关闭', h).onclick = () => box.close();
    el('small', '怪物掉落前 30 秒限击杀者和队友拾取。谁捡谁得，之后所有人都能捡。');
    if (invite) {
      h.after(banner);
      showInvite(invite);
    }
    for (const q of members) {
      const r = row();
      el(
        'span',
        (leader === q.id ? '★ ' : '') +
          q.name +
          (q.id === me ? '（我）' : '') +
          ' · ' +
          ({ world: '主岛', veil: '幻术大陆', offline: '离线' }[q.room] ||
            (q.room?.startsWith('encore-') ? '秘境中' : '其他区域')),
        r
      );
      if(q.id!==me&&q.room===state.room&&['world','veil'].includes(state.room)){
        const follow=el('button','追踪',r);
        follow.onclick=()=>{box.close();window.dispatchEvent(new CustomEvent('trackMate',{detail:q}))};
      }
      if (leader === me && q.id !== me) action(r, '移出', 'kick', { to: q.id });
    }
    const ops = row();
    if (leader) action(ops, '退出队伍', 'leave');
    else if (!invite) action(ops, '创建队伍', 'create');
    action(ops, '刷新', 'list');
    if (!invite && (!leader || leader === me) && members.length < 5) {
      el('b', '同地图可邀请的玩家');
      const list = el('section', '');
      for (const q of peers)
        if (!members.some((a) => a.id === q.id) && q.id !== me)
          action(list, '邀请 ' + q.name + ' · Lv.' + q.level, 'invite', { to: q.id });
      if (!list.children.length) el('p', '暂无可邀请的玩家', list);
    }
    el('small', '').className = 'squadMessage';
  }
  function open() {
    interrupt();
    box.showModal();
    render();
    issue('list');
  }
  button.onclick = open;
  function receive(m) {
    if (m.type === 'squadNote') {
      if (box.open) box.querySelector('.squadMessage').textContent = m.text;
      else notice(m.text);
      return true;
    }
    if (m.type !== 'squadState') return false;
    const fresh = m.invite && m.invite.key !== state.invite?.key;
    if (m.mode && state.mode && m.mode !== state.mode)
      notice(modes[m.mode][0] + '攻击 · ' + modes[m.mode][1]);
    displayMode(m.mode);
    if (m.invite) deadline = performance.now() + m.invite.ms;
    state = m;
    if (m.peers) peers = m.peers;
    button.querySelector('span').textContent = m.invite
      ? '邀请'
      : m.members.length
        ? '队 ' + m.members.length
        : '组队';
    button.classList.toggle('invited', !!m.invite);
    if (!m.invite || (!box.open && (fresh || banner.hidden))) showInvite(m.invite);
    if (box.open) render();
    clearTimeout(timer);
    if (m.members.length || m.invite) timer = setTimeout(() => issue('list'), box.open ? 4500 : 12000);
    return true;
  }
  return {
    receive,
    open,
    close() {
      box.close();
      picker.close();
    },
    canAttack(id) {
      return state.mode === 'all' || (state.mode === 'team' && !state.members.some((q) => q.id === id));
    },
    canPick: (g, t) =>
      !g.owner || g.unlock <= t || state.me === g.owner || state.members?.some((q) => q.id === g.owner),
    leader: () => state.leader,
    member: (id) => state.members?.some((q) => q.id === id),
    reset() {
      clearTimeout(timer);
      state = {};
      peers = [];
      showInvite();
      displayMode();
      picker.close();
      box.close();
      button.querySelector('span').textContent = '组队';
      button.classList.remove('invited');
    },
  };
}
