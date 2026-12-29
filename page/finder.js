// The planet-finding maths. Same steps and same numbers as find_planet.py and stack_planet.py.

const SETTINGS = {
  // Simple finder
  sameDipHours: 1.0,   // low stretches closer together than this are one dip
  onTimeHours: 0.5,    // how far from the regular schedule a dip may be
  minOnTime: 0.7,      // at least this share of the dips must be on schedule
  // Stacking finder
  strengthLimit: 9,    // the stacked dip must be this many times bigger than the other bumps
  minDips: 3,          // we must have seen at least this many separate dips
  minRealDips: 0.7,    // at least this share of them must look like dips on their own
  shortestOrbit: 0.4,  // days
  longestOrbit: 10,    // days
  dipHours: [0.5, 1, 1.5, 2, 3, 4],
  maxDipShare: 0.15,   // a dip may last at most this share of the orbit
  binMinutes: 10,
  orbitStepMinutes: 10,
};
const JUPITERS_PER_SUN = 9.731;

// ------------------------------------------------------------ small helpers
function median(values) {
  const sorted = Float64Array.from(values).sort();
  const half = sorted.length >> 1;
  if (!sorted.length) return NaN;
  return sorted.length % 2 ? sorted[half] : (sorted[half - 1] + sorted[half]) / 2;
}
function spread(values) {  // typical distance from the middle, ignoring odd ones out
  const middle = median(values);
  return 1.4826 * median(values.map((v) => Math.abs(v - middle)));
}
function unpack(text, Kind) {
  const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
  return new Kind(bytes.buffer);
}
function loadStar(packed) {
  return {
    ...packed,
    time: Float64Array.from(unpack(packed.time, Uint16Array), (v) => packed.start + v / 65535 * packed.length),
    raw: Float64Array.from(unpack(packed.raw, Int16Array), (v) => v / 1e6),   // 0 = normal, -0.01 = 1% dimmer
    flat: Float64Array.from(unpack(packed.flat, Int16Array), (v) => v / 1e6),
  };
}

// ------------------------------------------------------------ simple finder
function measureNoise(light) {
  const jumps = new Float64Array(light.length - 1);
  for (let i = 0; i < jumps.length; i++) jumps[i] = light[i + 1] - light[i];
  return spread(jumps) / Math.SQRT2;
}

function findDips(time, light, line, minPoints) {
  const dips = [];
  let start = -1;
  for (let i = 0; i <= light.length; i++) {
    const low = i < light.length && light[i] < line;
    if (low && start < 0) start = i;
    if (!low && start >= 0) {
      if (i - start >= minPoints) {
        const last = dips[dips.length - 1];
        if (last && (time[start] - last.end) * 24 < SETTINGS.sameDipHours) last.end = time[i - 1];
        else dips.push({ start: time[start], end: time[i - 1] });
      }
      start = -1;
    }
  }
  return dips.map((d) => (d.start + d.end) / 2);
}

function findOrbit(dips) {
  if (dips.length < 3) return null;
  let orbit = median(dips.slice(1).map((d, i) => d - dips[i]));
  let first = dips[0];
  let onTime = dips.map(() => true);
  for (let round = 0; round < 5; round++) {
    const number = dips.map((d) => Math.round((d - first) / orbit));
    const used = dips.map((_, i) => i).filter((i) => onTime[i]);
    if (new Set(used.map((i) => number[i])).size < 3) return null;
    // Best straight line through (dip number, dip time). Its slope is the orbit.
    const meanN = used.reduce((s, i) => s + number[i], 0) / used.length;
    const meanT = used.reduce((s, i) => s + dips[i], 0) / used.length;
    let top = 0, bottom = 0;
    for (const i of used) {
      top += (number[i] - meanN) * (dips[i] - meanT);
      bottom += (number[i] - meanN) ** 2;
    }
    orbit = top / bottom;
    first = meanT - orbit * meanN;
    onTime = dips.map((d, i) => Math.abs(d - (first + orbit * number[i])) * 24 < SETTINGS.onTimeHours);
  }
  return { orbit, first, onTime };
}

// ------------------------------------------------------------ stacking finder
function hoursFromDip(time, orbit, middle) {
  const x = (time - middle + orbit / 2) % orbit;
  return ((x < 0 ? x + orbit : x) - orbit / 2) * 24;
}

function group(time, light, minutes) {  // average neighbouring readings, to go faster
  const total = Math.floor((time[time.length - 1] - time[0]) * 1440 / minutes) + 1;
  const sum = new Float64Array(total), count = new Float64Array(total);
  for (let i = 0; i < time.length; i++) {
    const g = Math.floor((time[i] - time[0]) * 1440 / minutes);
    sum[g] += light[i];
    count[g]++;
  }
  const out = { time: [], sum: [], count: [], minutes };
  for (let g = 0; g < total; g++) {
    if (!count[g]) continue;
    out.time.push(time[0] + (g + 0.5) * minutes / 1440);
    out.sum.push(sum[g]);
    out.count.push(count[g]);
  }
  for (const key of ["time", "sum", "count"]) out[key] = Float64Array.from(out[key]);
  return out;
}

function stack(grouped, orbit) {  // pile all orbits on top of each other
  const slots = Math.max(Math.round(orbit * 1440 / grouped.minutes), 8);
  const light = new Float64Array(slots), readings = new Float64Array(slots);
  for (let i = 0; i < grouped.time.length; i++) {
    const slot = Math.floor(grouped.time[i] / orbit % 1 * slots) % slots;
    light[slot] += grouped.sum[i];
    readings[slot] += grouped.count[i];
  }
  let lightTotal = 0, readingsTotal = 0;
  for (let s = 0; s < slots; s++) { lightTotal += light[s]; readingsTotal += readings[s]; }
  return { light, readings, lightTotal, readingsTotal, slots };
}

// Slide a dip-shaped window along the pile and report how much darker it is inside than outside.
function slide(pile, hours, minutes, visit) {
  const { light, readings, slots } = pile;
  const width = Math.max(Math.round(hours * 60 / minutes), 1);
  let sum = 0, count = 0;
  for (let s = 0; s < width; s++) { sum += light[s % slots]; count += readings[s % slots]; }
  for (let s = 0; s < slots; s++) {
    const outside = Math.max(pile.readingsTotal - count, 1);
    const depth = count < 5 ? 0 : (pile.lightTotal - sum) / outside - sum / count;
    visit(s, depth, count);
    const next = (s + width) % slots;
    sum += light[next] - light[s];
    count += readings[next] - readings[s];
  }
}

// Best dip at one orbit. More readings inside = less noise = higher score.
function scoreOrbit(grouped, orbit, noise) {
  const pile = stack(grouped, orbit);
  let best = { score: 0, orbit, hours: SETTINGS.dipHours[0], middle: 0 };
  for (const hours of SETTINGS.dipHours) {
    if (hours > orbit * 24 * SETTINGS.maxDipShare) continue;
    slide(pile, hours, grouped.minutes, (slot, depth, count) => {
      const score = depth * Math.sqrt(count) / noise;
      if (score > best.score) {
        best = { score, orbit, hours, middle: (slot + hours * 60 / grouped.minutes / 2) / pile.slots % 1 * orbit };
      }
    });
  }
  return best;
}

function orbitsToTry(length) {
  const ratio = 1 + SETTINGS.orbitStepMinutes / 1440 / length;
  const total = Math.ceil(Math.log(SETTINGS.longestOrbit / SETTINGS.shortestOrbit) / Math.log(ratio));
  return Float64Array.from({ length: total }, (_, i) => SETTINGS.shortestOrbit * ratio ** i);
}

function prepareStack(star) {
  return {
    noise: spread(star.flat),
    rough: group(star.time, star.flat, SETTINGS.binMinutes),
    fine: group(star.time, star.flat, 2),
    orbits: orbitsToTry(star.length),
  };
}

function lookClosely(star, prepared, orbit) {  // try 61 orbits right around the winner
  const step = SETTINGS.orbitStepMinutes / 1440 / star.length;
  let best = { score: 0, orbit };
  for (let i = 0; i <= 60; i++) {
    const tried = scoreOrbit(prepared.fine, orbit * (1 + (i / 30 - 1) * step), prepared.noise);
    if (tried.score > best.score) best = tried;
  }
  return best.orbit;
}

// Everything we want to know about one chosen orbit, including the verdict.
function judgeOrbit(star, prepared, orbit) {
  const { time, flat } = star;
  const { hours, middle } = scoreOrbit(prepared.fine, orbit, prepared.noise);

  const pile = stack(prepared.rough, orbit);
  const bumps = [];
  let deepest = 0, deepestCount = 1;
  slide(pile, hours, SETTINGS.binMinutes, (slot, depth, count) => {
    if (depth > deepest) { deepest = depth; deepestCount = count; }
    const where = (slot + hours * 60 / SETTINGS.binMinutes / 2) / pile.slots * orbit;
    if (Math.abs(hoursFromDip(where, orbit, middle)) > 1.5 * hours) bumps.push(depth);
  });
  const mean = bumps.reduce((s, b) => s + b, 0) / bumps.length;
  const scatter = Math.sqrt(bumps.reduce((s, b) => s + (b - mean) ** 2, 0) / bumps.length);
  const strength = (deepest - mean) / Math.max(scatter, prepared.noise / Math.sqrt(deepestCount));

  const single = new Map();
  const centre = [], beside = [];
  for (let i = 0; i < time.length; i++) {
    const away = Math.abs(hoursFromDip(time[i], orbit, middle));
    if (away >= 3 * hours) continue;
    const number = Math.round((time[i] - middle) / orbit);
    if (!single.has(number)) single.set(number, { inside: 0, nInside: 0, beside: 0, nBeside: 0 });
    const dip = single.get(number);
    if (away < hours / 2) { dip.inside += flat[i]; dip.nInside++; }
    if (away > hours) { dip.beside += flat[i]; dip.nBeside++; beside.push(flat[i]); }
    if (away < hours / 4) centre.push(flat[i]);
  }
  const depth = 1 - (1 + median(centre)) / (1 + median(beside));
  const dips = [];
  let real = 0;
  for (const [number, dip] of single) {
    if (dip.nInside < hours * 15 || dip.nBeside < 10) continue;  // at least half the dip was recorded
    dips.push(middle + number * orbit);
    if (dip.beside / dip.nBeside - dip.inside / dip.nInside > depth / 3) real++;
  }

  let found = false, why;
  const enough = dips.length >= SETTINGS.minDips;
  if (!enough) why = `only ${dips.length} dips were recorded, and we need ${SETTINGS.minDips}`;
  else if (strength < SETTINGS.strengthLimit) why = `strength is under ${SETTINGS.strengthLimit}`;
  else if (real / dips.length < SETTINGS.minRealDips) why = `only ${real} of ${dips.length} dips look real`;
  else { found = true; why = `${real} of ${dips.length} dips look real`; }
  return { orbit, hours, middle, strength, depth, dips, real, found, why };
}

function planetRadius(depth, starRadius) {
  return Math.sqrt(depth) * starRadius * JUPITERS_PER_SUN;
}
