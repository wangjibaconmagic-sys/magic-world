// Small, shared inventory paintings. The ground sprites use the same pixels as the bag.
const tints = ['#d4dfed', '#58edab', '#52bbff', '#c182ff', '#ffce56','#ff762b'];
const cache = new Map();
export function itemArt(slot, q = 0) {
  const key = slot + q;
  if (cache.has(key)) return cache.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 144;
  const g = canvas.getContext('2d');
  g.scale(3, 3);
  const gem = tints[q] || tints[0];
  function gradient(a, b, c) {
    const f = g.createLinearGradient(9, 7, 36, 40);
    f.addColorStop(0, a);
    f.addColorStop(0.48, b);
    f.addColorStop(1, c);
    return f;
  }
  const brass = gradient('#fff9cd', '#ffd271', '#ab6828'),
    steel = gradient('#c5ddfa', '#586285', '#302847'),
    cloth = gradient(gem, '#554078', '#211b3d');
  const shape = (d, fill, stroke = '#110e20', width = 1.5) => {
    const p = new Path2D(d);
    g.strokeStyle = stroke;
    g.lineWidth = width;
    if (fill) {
      g.fillStyle = fill;
      g.fill(p);
    }
    g.stroke(p);
  };
  const line = (d, c, w = 1.5) => shape(d, null, c, w);
  function jewel(x, y, r) {
    g.save();
    g.translate(x, y);
    g.scale(r / 8, r / 8);
    shape('M0 -10 L8 -4 7 4 0 10 -7 4 -8 -4Z', gem, brass, 2.4);
    shape('M-7 -4 L0 -9 5 -5 -2 0Z', '#ffffffb0', '#ffffff60', 0.6);
    shape('M0 9 L-2 0 7 -4 6 4Z', '#29174970', '#29174940', 0.4);
    line('M-4 -4 L-1 -6', '#fff', 1.8);
    g.restore();
  }
  g.lineJoin = 'round';
  g.lineCap = 'round';
  switch (slot) {
    case 'left':
    case 'right':
      if (slot === 'right') {
        g.translate(48, 0);
        g.scale(-1, 1);
      }
      g.translate(24, 27);
      g.rotate(-0.64);
      for (const [w, c] of [
        [8, '#130e24'],
        [6, brass],
        [2, '#fff7bc'],
      ]) {
        g.beginPath();
        g.ellipse(0, 0, 15, 10, 0, 0, Math.PI * 2);
        g.strokeStyle = c;
        g.lineWidth = w;
        g.stroke();
      }
      shape('M-11 -14 L-5 -6 6 -6 11 -14 0 -10Z', brass);
      jewel(0, -14, 8);
      break;
    case 'neck':
      line('M5 7 Q7 21 24 27 Q41 21 43 7', brass, 4);
      line('M5 7 Q7 21 24 27 Q41 21 43 7', '#fff6bf', 1.5);
      for (const [x, y] of [
        [9, 15],
        [15, 21],
        [33, 21],
        [39, 15],
      ])
        jewel(x, y, 2.7);
      jewel(24, 32, 9);
      break;
    case 'charm':
      shape('M13 6 L22 6 25 16 29 6 36 6 29 22 18 22Z', cloth, brass);
      shape('M24 13 L29 22 40 24 33 31 34 41 24 37 14 41 15 31 8 24 19 22Z', brass);
      jewel(24, 28, 8);
      break;
    case 'feet':
      shape('M15 7 L37 11 31 30 Q41 30 43 37 L40 40 15 40 10 36 17 24Z', steel);
      shape('M15 7 L38 10 36 17 14 13Z', brass);
      line('M13 34 Q27 38 42 36 M18 22 L31 24', brass, 2.5);
      jewel(24, 23, 5);
      break;
    case 'hat':
      shape('M6 34 Q15 29 19 16 L34 5 41 14 33 12 31 22 36 30 44 33 Q47 42 22 41 Q1 41 6 34Z', cloth);
      line('M7 35 Q24 39 42 33 M16 25 Q22 29 33 25', brass, 3);
      jewel(25, 28, 5);
      break;
    case 'robe':
      shape('M16 7 L24 13 32 7 43 16 38 26 33 22 38 39 Q24 45 10 39 L15 22 10 26 5 16Z', cloth);
      line('M15 8 L24 22 33 8 M14 24 H34 M24 22 V40 M12 37 Q24 42 36 37', brass, 2);
      jewel(24, 20, 4);
      break;
    case 'wand':
      line('M7 42 L34 13', '#201535', 7);
      line('M7 42 L34 13', brass, 4);
      shape('M20 10 L30 17 42 14 39 22 28 25 21 20Z', brass);
      jewel(33, 12, 8);
      break;
    case 'gem':
      jewel(24, 24, 16);
      break;
    case 'tonic':
      shape('M18 6 H30 L28 16 C51 34 29 47 16 40 Q2 32 20 16Z', '#e66782', brass, 2.4);
      line('M17 11 H31 M18 29 H30 M24 23 V35', '#fff1ce', 3);
      break;
    case 'scroll':
    case 'rune':
      shape('M11 9 H39 L35 37 9 39Z', '#f9dea6');
      line('M10 8 H40 M8 39 H36', brass, 5);
      line('M17 16 H31 M17 21 H24 M16 26 H22', '#88563a');
      jewel(29, 29, 5);
      break;
  }
  const art = { canvas, url: canvas.toDataURL(), color: gem };
  cache.set(key, art);
  return art;
}
