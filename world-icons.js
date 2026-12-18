const iconPaths = {
  cards: '<rect x="6" y="3" width="12" height="18" rx="2"/><path d="m12 7 4 5-4 5-4-5Z"/>',
  coin: '<circle cx="12" cy="12" r="8.5"/><path d="m12 7 2 3 3 2-3 2-2 3-2-3-3-2 3-2Z"/>',
  rings: '<ellipse cx="9" cy="12" rx="6" ry="5"/><ellipse cx="15" cy="12" rx="6" ry="5"/>',
  vanish: '<path d="m5 20 12-12m-4-4 1.5 2.5L17 8l2.5 1.5L21 12m-4-4 4-4M5 7h4M7 5v4"/>',
  potion: '<path d="M9 3h6m-5 0v6l-5 7a3 3 0 0 0 2.5 4.5h9A3 3 0 0 0 19 16l-5-7V3M7 14h10"/>',
  renameCard: '<path d="M4 20h4L19.5 8.5a2.1 2.1 0 0 0-3-3L5 17v3Z"/><path d="m13.5 6.5 3 3"/>',
  kills: '<path d="M8 17v3h8v-3a7 7 0 1 0-8 0Zm2-4h.1m3.9 0h.1m-2 3v1"/>',
};
export function magicIcon(id) {
  return `<svg class="magicIcon" aria-hidden="true" viewBox="0 0 24 24">${iconPaths[id]}</svg>`;
}
export const classIcons = { card: 'cards', mentalist: 'coin', stage: 'rings' };

/** Both maps use the same touch shortcut and their existing potion action. */
export function bindTouchPotion(drink) {
  const button = document.getElementById('touchPotion');
  button.insertAdjacentHTML('afterbegin', magicIcon('potion'));
  button.addEventListener('click', drink);
  const label = button.querySelector('span'), badge = button.querySelector('b');
  let last = '';
  return (count, seconds, blocked) => {
    const key = count + '/' + seconds + '/' + !!blocked;
    if (key === last) return;
    last = key;
    label.textContent = seconds || '药水';
    badge.textContent = count > 99 ? '99+' : count;
    button.disabled = !!seconds || !count || !!blocked;
    button.classList.toggle('empty', !count);
    button.setAttribute('aria-label', '喝药水，剩余 ' + count + ' 瓶' + (seconds ? '，冷却 ' + seconds : ''));
  };
}
