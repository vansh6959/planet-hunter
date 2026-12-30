// Tries to prove that a dip is NOT a planet. Same tests and numbers as check_candidate.py.
// Passing everything does not make it a planet. It only means we failed to kill it.

const CHECKS = {
  sure: 4,                  // a difference counts if it is this many times bigger than its own error
  secondDipShare: 0.1,      // a second dip deeper than this share of the main one means a star
  biggestPlanet: 22,        // in Earths. Wider than this is almost certainly a star
  longestShare: 1.6,        // a dip may last this many times longer than a planet would need
  ourStarArcseconds: 10,    // closer than this, TESS cannot tell it apart from our star (1 pixel = 21)
  suspectDegrees: 25,       // a neighbour this close to the direction of the dimming is a suspect
};
const EARTHS_PER_STAR_WIDTH = 109.1, STAR_WIDTHS_PER_AU = 215.03;

// Average inside the dips minus average beside them, and how many errors that is.
function compareParts(time, values, inside, beside) {
  const sums = [[0, 0, 0], [0, 0, 0]];
  const add = (sum, v) => { sum[0]++; sum[1] += v; sum[2] += v * v; };
  const middle = median(values.filter(Number.isFinite));  // keeps the sums small, so nothing gets rounded away
  for (let i = 0; i < time.length; i++) {
    if (!Number.isFinite(values[i])) continue;
    if (inside(time[i])) add(sums[0], values[i] - middle);
    else if (beside(time[i])) add(sums[1], values[i] - middle);
  }
  const [a, b] = sums.map(([n, sum, squares]) => ({ n, mean: sum / n, error2: (squares / n - (sum / n) ** 2) / n }));
  const difference = a.mean - b.mean, error = Math.sqrt(a.error2 + b.error2);
  return { difference, error, sure: error ? difference / error : 0 };
}

function checkDip(star, judged, calmed = false) {
  const { orbit, hours, middle, depth } = judged, { full } = star;
  const away = (now) => Math.abs(hoursFromDip(now, orbit, middle));
  const inside = (now) => away(now) < hours * 0.4, beside = (now) => away(now) > hours && away(now) < 3 * hours;
  const percent = (v) => `${(v * 100).toFixed(3)}%`;
  const tests = [];
  const test = (passed, name, detail, meaning) => tests.push({ passed, name, detail, meaning });

  // 1. Two stars circling each other give a deep dip and a shallow dip in turn.
  const even = (now) => Math.round((now - middle) / orbit) % 2 === 0;
  const both = [true, false].map((wanted) => compareParts(star.time, star.flat,
    (now) => even(now) === wanted && inside(now), (now) => even(now) === wanted && beside(now)));
  const gap = Math.abs(both[0].difference - both[1].difference) / Math.hypot(both[0].error, both[1].error);
  test(Number.isFinite(gap) ? gap < CHECKS.sure : null, "Every other dip is the same depth",
    `${percent(-both[0].difference)} and ${percent(-both[1].difference)}`, "Two stars circling each other give a deep and a shallow dip in turn.");

  // 2. A second star also dims the light when it goes BEHIND. A planet barely does.
  const opposite = (now) => Math.abs(hoursFromDip(now, orbit, middle + orbit / 2));
  const second = compareParts(star.time, star.flat, (now) => opposite(now) < hours * 0.4,
    (now) => opposite(now) > hours && opposite(now) < 3 * hours);
  test(second.sure > -CHECKS.sure || -second.difference < depth * CHECKS.secondDipShare, "No big second dip halfway round",
    second.difference < 0 ? `${percent(-second.difference)} deep` : "no dip there", "A second star dims the light again when it goes behind. A planet barely does.");

  // 3. Too big for a planet?
  const earths = Math.sqrt(Math.max(depth, 0)) * star.starRadius * EARTHS_PER_STAR_WIDTH;
  test(star.starRadius ? earths < CHECKS.biggestPlanet : null, "Small enough to be a planet",
    star.starRadius ? `${earths.toFixed(1)} times as wide as Earth` : "We could not get this star's width from NASA", "Something this wide is almost certainly a star.");

  // 4. A planet on this orbit needs a certain time to cross this star.
  if (star.starRadius && star.mass) {
    const distance = (star.mass * (orbit / 365.25) ** 2) ** (1 / 3) * STAR_WIDTHS_PER_AU / star.starRadius;
    const longest = orbit * 24 / Math.PI / distance * (1 + Math.sqrt(Math.max(depth, 0)));
    test(hours < longest * CHECKS.longestShare, "Dip is not too long for this star",
      `about ${hours} hours. A planet needs up to ${longest.toFixed(1)}, and we allow ${CHECKS.longestShare} times that because our dip lengths are rough`, "A planet would cross faster. Maybe it is a spinning star with dark spots.");
  } else test(null, "Dip is not too long for this star", "We could not get this star's weight and width from NASA");

  // 5 and 6. If the light moves sideways during a dip, the dip belongs to a neighbour star.
  // If the background jumps, it is stray light or a glitch.
  const steady = (values) => { const level = dailyLevel(full.time, values, 0.05); return values.map((v, i) => v - level(full.time[i])); };
  const moves = ["across", "up"].map((way) => compareParts(full.time, steady(full[way]), inside, beside));
  const moved = moves.some((m) => Math.abs(m.sure) >= CHECKS.sure);
  test(!moved, "The light does not move sideways",
    `moves ${(Math.hypot(...moves.map((m) => m.difference)) * 1000).toFixed(1)} thousandths of a pixel, ${Math.max(...moves.map((m) => Math.abs(m.sure))).toFixed(1)} times its error`,
    "The dimming may come from a star next door.");
  const jump = compareParts(full.time, steady(full.background), inside, beside);
  const share = jump.difference / median(full.light.filter(Number.isFinite));
  test(Math.abs(share) < depth / 3 || Math.abs(jump.sure) < CHECKS.sure, "Background light stays calm",
    `changes by ${(Math.abs(share) * 100).toFixed(4)}% of the star's light`, "It could be stray light or a glitch in the telescope.");

  // 7. The dip must also be there before NASA's software cleaned the recording.
  const normal = median(full.light.filter(Number.isFinite)), light = full.light.map((v) => v / normal);
  const calm = calmed && calmDown({ time: full.time }, light.map((v) => v - 1));
  const raw = calm ? compareParts(calm.time, calm.flat, inside, beside)
    : compareParts(full.time, removeSlowWaves(full.time, light), inside, beside);
  const clean = compareParts(star.time, star.flat, inside, beside), ratio = raw.difference / clean.difference;
  test(ratio > 0.6 && ratio < 1.6, "Dip is also in the uncleaned recording",
    `${percent(-raw.difference)}, and ${percent(-clean.difference)} when cleaned`, "The cleaning itself may have made this dip.");

  return { tests, moved, source: moved ? dimmingSource(star.sky, moves.map((m) => m.difference), -clean.difference) : null, depth: -clean.difference };
}

// The light moves AWAY from whatever gets dimmer. The distance often comes out too short,
// because only part of a neighbour's light falls on our pixels. Trust the direction more.
function dimmingSource(sky, [across, up], depth) {
  const x = -across / depth, y = -up / depth;
  return directionOf(sky.east[0] * x + sky.east[1] * y, sky.north[0] * x + sky.north[1] * y);
}
function directionOf(east, north) {  // from degrees east and north. Direction: 0 = north, 90 = east
  return { direction: (Math.atan2(east, north) * 180 / Math.PI + 360) % 360, arcseconds: Math.hypot(east, north) * 3600 };
}

// Which neighbours are bright enough to make this dip, and do they lie in the right direction?
function findSuspects(sky, source, depth, neighbours) {
  const placed = neighbours.map((n) => ({
    id: String(n.ID), magnitude: n.Tmag ?? 99,
    ...directionOf((n.ra - sky.ra) * Math.cos(sky.dec * Math.PI / 180), n.dec - sky.dec),
  }));
  const ours = placed.reduce((a, b) => (b.arcseconds < a.arcseconds ? b : a));
  return placed.filter((n) => n !== ours)
    .map((n) => ({ ...n, light: 10 ** (-0.4 * (n.magnitude - ours.magnitude)), off: Math.abs((n.direction - source.direction + 540) % 360 - 180) }))
    .filter((n) => n.light >= depth)  // fainter ones could vanish completely and still not make this dip
    .map((n) => ({ ...n, suspect: n.off < CHECKS.suspectDegrees }))
    .sort((a, b) => a.magnitude - b.magnitude);
}
