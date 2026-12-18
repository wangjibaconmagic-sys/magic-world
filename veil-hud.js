import { paintAtlas } from './veil-ui.js?v=37';
import { communityPanels } from './community.js?v=35';
import { magicIcon, classIcons, bindTouchPotion } from './world-icons.js?v=36';
import { createSquad } from './team-ui.js?v=37';
const $ = (id) => document.getElementById(id),
  R = MagicCombat;
const text = (id, value) => {
  const n = $(id);
  if (n.textContent !== String(value)) n.textContent = value;
};
function el(parent, tag, label, action) {
  const n = document.createElement(tag);
  n.textContent = label;
  if (action) n.onclick = action;
  parent.append(n);
  return n;
}
export function createHUD({ ui, send, notice, interrupt, attack, leap, hold, run, zoom }) {
  const squad = createSquad({ send, notice, interrupt });
  const settings = $('profile');
  let pack,
    offset = 0,
    controls = [],
    potionCount = 0;
  $('btnBagProfile').onclick = () => {
    settings.close();
    ui.open();
  };
  $('mwSkills').onclick = () => {
    settings.close();
    ui.open('skill');
  };
  $('closeProfile').onclick = () => settings.close();
  $('btnBag').onclick = () => ui.open();
  $('trade').onclick = () => ui.open('trade');
  $('btnQuestLog').onclick = () => ui.open('quest');
  $('map').onclick = () => {
    settings.close();
    ui.open('map');
  };
  $('minimap').title = '打开大陆地图';
  $('minimap').onclick = () => ui.open('map');
  $('recall').onclick = () => {
    settings.close();
    ui.issue('recall');
  };
  $('menuButton').onclick = () => {
    interrupt();
    settings.showModal();
  };
  $('zoomIn').onclick = () => zoom(-1.8);
  $('zoomOut').onclick = () => zoom(1.8);
  $('runToggle').onclick = () => {
    const enabled = run(),
      n = $('runToggle');
    n.setAttribute('aria-pressed', String(enabled));
    n.querySelector('span').textContent = enabled ? '跑步' : '走路';
    n.title = enabled ? '切换到走路' : '切换到跑步';
  };
  function collapse(value) {
    $('questTracker').hidden = value;
    $('questMini').hidden = !value;
  }
  collapse(false);
  $('collapseQuest').onclick = () => collapse(true);
  $('questMini').onclick = () => collapse(false);
  $('qHead').onclick = () => ui.open('map');
  text('questMini', '幻术大陆');
  const community = communityPanels({
    send,
    myId: () => pack?.me.id,
    clock: () => Date.now() + offset,
    showToast: notice,
    interrupt,
    mainland: true,
    onPets: (m) => {
      if (m.type === 'petsResult') ui.issue('get');
    },
  });
  for (const id of ['btnCast', 'abBasic']) {
    const n = $(id);
    n.onpointerdown = (e) => {
      n.setPointerCapture(e.pointerId);
      hold(true);
      attack();
    };
    n.onlostpointercapture = () => hold(false);
    n.onclick = (e) => {
      if (!e.detail) attack();
    };
  }
  $('abJump').onclick = $('btnJump').onclick = leap;
  const drink = () => ui.issue('potion');
  $('abPotion').onclick = $('btnPotion').onclick = drink;
  const updateTouchPotion = bindTouchPotion(drink);
  function setup(me) {
    controls = [];
    for (const id of ['classBtns', 'abClassSkills']) {
      const mobile = id === 'classBtns',
        host = $(id);
      host.replaceChildren();
      R.skills[me.classId].forEach((s, i) => {
        const n = el(host, 'button', '', () => (s.id === 'doubleFlip' ? ui.open('skill') : attack(s.id)));
        ui.bindSkill(n, s.id);
        if (!mobile) n.className = 'actionBtn classSkillBtn desktopOnly';
        const title = el(n, 'span', s.name);
        title.className = 'spLabel';
        if (!mobile) el(n, 'em', i + 1);
        controls.push({ n, title, i, s });
      });
    }
    $('classGlyph').innerHTML = magicIcon(classIcons[me.classId]);
    send({ type: 'squad', op: 'list' });
  }
  function update(m) {
    pack = m;
    const { me, b, stats } = m;
    const lv = me.level,
      base = R.XP_FOR_LEVEL[lv],
      need = R.XP_FOR_LEVEL[lv + 1] - base;
    const xp = need ? me.xp - base + ' / ' + need + ' 经验' : '满级';
    text('hudName', 'Lv.' + lv + ' ' + me.name);
    $('xpBar').style.width = (need ? (100 * (me.xp - base)) / need : 100) + '%';
    $('xpBarWrap').title = xp;
    $('goldText').innerHTML = magicIcon('coin') + me.gold;
    $('killText').innerHTML = magicIcon('kills') + me.kills;
    potionCount = me.potions + b.tonic;
    $('btnPotion').hidden = !potionCount;
    text('whoName', me.name);
    text('whoClassText', R.classes[me.classId].name);
    $('whoDot').style.background =
      typeof me.color === 'number' ? '#' + me.color.toString(16).padStart(6, '0') : me.color;
    text('whoLevel', '等级 ' + lv + ' · ' + xp);
    text(
      'whoStats',
      '攻击 ' + stats.atk + ' · 护甲 ' + stats.def + ' · 暴击 ' + (R.critChanceFor(lv) + stats.crit) + '%'
    );
    text('recall', '使用回城卷轴 · 剩余 ' + b.scroll);
    $('recall').disabled = !b.scroll;
    text(
      'skillInfo',
      R.basicName(me.classId) +
        ' · ' +
        R.basicRange(me.classId) +
        ' 米\n' +
        R.skills[me.classId].map((s, i) => i + 1 + ' ' + s.name + ' · ' + s.tip).join('\n')
    );
    const k = b.goals.findIndex((v, i) => !b.claimed.includes(i));
    text(
      'questTitle',
      k < 0
        ? '今日悬赏已完成'
        : ['击败野怪', '挑战精英', '挑战领主'][k] +
            ' · ' +
            Math.min(b.done[k], b.goals[k]) +
            '/' +
            b.goals[k] +
            (b.done[k] >= b.goals[k] ? ' · 到公会领奖' : '')
    );
    text('questRoom', xp + ' · ' + m.stamps + ' 印章');
  }
  function frame(f, me) {
    offset = f.t - Date.now();
    $('hpBar').style.width = (100 * f.hp) / f.max + '%';
    text(
      'hpText',
      f.down
        ? '复活中'
        : (f.disabled || (f.rooted ? '禁锢' : '')) +
            ' ' +
            f.hp +
            '/' +
            f.max +
            (f.guard ? ' 盾' + f.guard : '')
    );
    const left = Math.max(0, (f.potionUntil || 0) - f.t);
    for (const n of [$('btnPotion'), $('abPotion')]) {
      n.disabled = !!left || f.down;
      n.style.setProperty('--cd', left / R.POTION_MS);
    }
    const sec = left ? Math.ceil(left / 1000) + '秒' : '';
    updateTouchPotion(potionCount, sec, f.down || f.disabled);
    if ($('btnPotion').dataset.last !== sec + potionCount) {
      $('btnPotion').innerHTML = magicIcon('potion') + (sec || potionCount);
      $('btnPotion').dataset.last = sec + potionCount;
      $('abPotion').querySelector('span').textContent = sec || '药水';
    }
    const ally = f.allies.find((row) => row[0] === me.id);
    const mode = ally?.[1] || 0;
    const spirit = ally?.[2] > 0 ? '火灵' : ally?.[2] < 0 ? '水灵' : '通灵';
    for (const { s, n, title, i } of controls) {
      if (s.id === 'summon') n.classList.toggle('vSpirit', !!mode);
      const remain = Math.max(0, f.cd[i + 1] - f.t);
      n.style.setProperty('--cd', Math.min(1, remain / (s.cd || 1)));
      const fore = s.id === 'foretell' && f.fore;
      n.classList.toggle('foretold', !!fore);
      title.textContent = fore
        ? '必闪'
        : remain
          ? Math.ceil(remain / 100) / 10 + '秒'
          : s.id === 'summon' && mode
            ? spirit + '·' + ['', '攻击', '跟随', '停止'][mode]
            : s.name;
    }
    const rest = Math.max(0, f.cd[0] - f.t),
      caption = rest ? (Math.ceil(rest / 100) / 10).toFixed(1) : R.basicName(me.classId);
    text('btnCast', caption);
    $('abBasic').querySelector('span').textContent = caption;
    for (const id of ['btnCast', 'abBasic'])
      $(id).style.setProperty('--cd', Math.min(1, rest / R.attackMs(R.classes[me.classId])));
  }
  const ctx = $('minimap').getContext('2d');
  function route({ aim, me, place, tip, msg, p, mobs, actors, angle, radar, follow }) {
    text('qHead', place);
    text('questDesc', tip);
    $('interactPrompt').hidden = !msg;
    text('interactTitle', msg.replace(/^E · /, ''));
    text('interactIcon', msg.includes('拾取') ? '◆' : '✦');
    text('interactSub', '点击互动或按 E');
    $('targetFrame').hidden = !aim;
    if (aim) {
      text('tfRank', aim.player ? '对手' : ['普通', '精英', '领主', '首领'][aim.rank]);
      text('tfName', aim.name.replace(/^Lv\.\d+ (?:领主 · |精英 · )?/, ''));
      $('tfName').title = aim.title;
      text('tfHpText', aim.hp + '/' + aim.max);
      $('tfHpBar').style.width = (100 * aim.hp) / aim.max + '%';
      text(
        'tfStatus',
        Math.ceil(R.range(p, aim)) +
          ' 米' +
          (aim.status || aim.trait ? ' · ' + (aim.status || aim.trait) : '') +
          (aim.cast ? ' · 注意躲避' : R.range(p, aim) > R.basicRange(me.classId) ? ' · 超出普攻距离' : '')
      );
    }
    Object.assign(radar, { leader: squad.leader(), angle, p });
    paintAtlas(ctx.canvas, p, radar, true, angle, follow, mobs.values());
    ui.setRadar(radar);
  }
  function receive(m) {
    if (squad.receive(m)) return true;
    if (community.receive(m)) return true;
    return false;
  }
  return {
    canAttack: squad.canAttack,
    setup,
    update,
    frame,
    route,
    receive,
    reset() {
      settings.close();
      squad.reset();
    },
  };
}
