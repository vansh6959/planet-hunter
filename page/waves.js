// Removes quick waves from restless stars. Same steps and numbers as wave_remover.py.

const WAVES = {
  restless: 1.5,             // stars changing more than this many times their noise can use this tool
  calmEnough: 1.3,           // the tools worked if the leftover waves are below this
  curveDays: [0.5, 0.35],    // length of the sliding curve. Too short eats dips
  spins: 3,                  // how many spins before and after to compare with
  fastestWave: 0.08,         // days
  slowestWave: 3.0,          // days
  flare: 4,                  // throw away readings this many noises ABOVE normal
  binMinutes: 6,
};

// 1 = only random noise. 3 = the star itself changes three times more than that.
const restlessness = (light) => spread(light) / measureNoise(light);

function averages(time, light, minutes) {
  const grouped = { time: [], light: [] };
  let slot = -1, t = 0, y = 0, n = 0;
  const close = () => { if (n) { grouped.time.push(t / n); grouped.light.push(y / n); } t = y = n = 0; };
  for (let i = 0; i < time.length; i++) {
    const now = Math.floor((time[i] - time[0]) * 1440 / minutes);
    if (now !== slot) { close(); slot = now; }
    t += time[i]; y += light[i]; n++;
  }
  close();
  return grouped;
}
function firstAtOrAfter(sorted, wanted) {
  let low = 0, high = sorted.length;
  while (low < high) { const mid = (low + high) >> 1; if (sorted[mid] < wanted) low = mid + 1; else high = mid; }
  return low;
}
function readOff(xs, ys, x) {  // straight lines between the points
  const i = firstAtOrAfter(xs, x);
  if (i === 0) return ys[0];
  if (i === xs.length) return ys[i - 1];
  return ys[i - 1] + (ys[i] - ys[i - 1]) * (x - xs[i - 1]) / (xs[i] - xs[i - 1]);
}

function fitBend(x, y, keep) {  // best curve a + b x + c x^2 through the kept points
  const s = [0, 0, 0, 0, 0], r = [0, 0, 0];
  for (let i = 0; i < x.length; i++) {
    if (!keep[i]) continue;
    let power = 1;
    for (let k = 0; k < 5; k++) { s[k] += power; if (k < 3) r[k] += power * y[i]; power *= x[i]; }
  }
  const rows = [[s[0], s[1], s[2], r[0]], [s[1], s[2], s[3], r[1]], [s[2], s[3], s[4], r[2]]];
  for (let c = 0; c < 3; c++) {
    let best = c;
    for (let k = c + 1; k < 3; k++) if (Math.abs(rows[k][c]) > Math.abs(rows[best][c])) best = k;
    [rows[c], rows[best]] = [rows[best], rows[c]];
    for (let k = 0; k < 3; k++) {
      if (k === c) continue;
      const share = rows[k][c] / rows[c][c];
      for (let m = c; m < 4; m++) rows[k][m] -= share * rows[c][m];
    }
  }
  return rows.map((row, k) => row[3] / row[k]);
}

// Fit a gentle bend to every stretch, ignoring dips and flares, and divide it out.
function slideCurve(time, light, days) {
  const { time: t, light: y } = averages(time, light, WAVES.binMinutes);
  const noise = measureNoise(light) / Math.sqrt(WAVES.binMinutes / 2);
  const centres = [], levels = [], end = time[time.length - 1] + 0.02;
  for (let centre = time[0]; centre < end; centre += 0.02) {
    const a = firstAtOrAfter(t, centre - days / 2), b = firstAtOrAfter(t, centre + days / 2);
    if (b - a < 10) continue;
    const x = t.slice(a, b).map((v) => (v - centre) / (days / 2)), part = y.slice(a, b);
    let keep = part.map(() => true), bend;
    for (let round = 0; round < 5; round++) {
      bend = fitBend(x, part, keep);
      const off = part.map((v, i) => v - (bend[0] + bend[1] * x[i] + bend[2] * x[i] ** 2));
      const middle = median(off.filter((_, i) => keep[i]));
      const limit = 3 * Math.max(spread(off.filter((_, i) => keep[i])), noise);
      const better = off.map((v) => Math.abs(v - middle) < limit);
      if (better.filter(Boolean).length < 10 || better.every((v, i) => v === keep[i])) break;
      keep = better;
    }
    centres.push(centre);
    levels.push(bend[0]);
  }
  return light.map((v, i) => v / readOff(centres, levels, time[i]));
}

function strongestWave(time, light) {  // the wave length, in days, that fits best
  const { time: t, light: raw } = averages(time, light, 10);
  const middle = median(raw), sorted = Float64Array.from(raw, (v) => v - middle).sort();
  const low = sorted[Math.round(0.01 * (sorted.length - 1))], high = sorted[Math.round(0.99 * (sorted.length - 1))];
  const y = raw.map((v) => Math.min(Math.max(v - middle, low), high));
  const step = 1 / (time[time.length - 1] - time[0]) / 8;
  const power = (speed) => {
    let c = 0, s = 0;
    for (let i = 0; i < t.length; i++) { const turn = 2 * Math.PI * t[i] * speed; c += y[i] * Math.cos(turn); s += y[i] * Math.sin(turn); }
    return c * c + s * s;
  };
  let best = 0, top = -1;
  const look = (speed) => { const p = power(speed); if (p > top) { top = p; best = speed; } };
  for (let speed = 1 / WAVES.slowestWave; speed < 1 / WAVES.fastestWave; speed += step) look(speed);
  const rough = best;
  for (let i = 0; i <= 40; i++) look(rough + (i / 20 - 1) * step);
  return 1 / best;
}

// A spinning star repeats itself: compare every moment with the spins before and after.
function removeRepeats(time, light, spin) {
  const { time: t, light: y } = averages(time, light, WAVES.binMinutes);
  const known = [], guesses = [];
  for (const now of t) {
    const others = [];
    for (let turn = -WAVES.spins; turn <= WAVES.spins; turn++) {
      const wanted = now + turn * spin;
      if (!turn || wanted < t[0] || wanted > t[t.length - 1]) continue;
      const after = Math.min(Math.max(firstAtOrAfter(t, wanted), 1), t.length - 1);
      if (t[after] - t[after - 1] <= 0.02) others.push(readOff(t, y, wanted));
    }
    if (others.length >= 2) { known.push(now); guesses.push(median(others)); }
  }
  return light.map((v, i) => v / readOff(known, guesses, time[i]));
}

// The star with its quick waves removed, or null if they will not go away. "raw" is the brightness change, 0 = normal.
function calmDown(star, raw = star.raw) {
  const { time } = star, light = raw.map((v) => 1 + v), tries = [];
  for (const days of WAVES.curveDays) {
    tries.push(slideCurve(time, light, days));
    if (restlessness(tries[tries.length - 1]) < WAVES.calmEnough) break;
  }
  if (restlessness(tries[tries.length - 1]) >= WAVES.calmEnough) {
    // Two spots, or two humps, look the same twice per spin, but never exactly. So use both.
    tries.push(slideCurve(time, removeRepeats(time, light, 2 * strongestWave(time, light)), WAVES.curveDays[0]));
  }
  const scores = tries.map(restlessness), flat = tries[scores.indexOf(Math.min(...scores))];
  if (Math.min(...scores) >= WAVES.calmEnough) return null;  // a short curve would only eat long dips
  const roof = 1 + WAVES.flare * spread(flat);
  const keep = (_, i) => flat[i] < roof;
  return { ...star, time: time.filter(keep), raw: raw.filter(keep), flat: flat.filter(keep).map((v) => v - 1) };
}

// ------------------------------------------------------------ slow waves, same as flatten() in stack_planet.py
// The middle value of the day around every moment.
function dailyLevel(time, values, step, extra = 0) {
  const points = [], levels = [], total = Math.ceil((time[time.length - 1] + extra - time[0]) / step);
  for (let k = 0; k < total; k++) {
    const point = time[0] + k * step;
    const a = firstAtOrAfter(time, point - 0.5), b = firstAtOrAfter(time, point + 0.5);
    if (b - a <= 30) continue;
    points.push(point);
    levels.push(median(values.subarray(a, b).filter(Number.isFinite)));
  }
  return (now) => readOff(points, levels, now);
}
function removeSlowWaves(time, light) {
  const level = dailyLevel(time, light, 0.02, 0.02);
  return light.map((v, i) => v / level(time[i]));
}
