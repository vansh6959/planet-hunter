// The hide-a-planet game. The finder's maths is in finder.js, the same as on the main page.

// ------------------------------------------------------------ CHANGE THESE
const SIZES = [0.3, 12];    // smallest and biggest planet, in Earth widths
const YEARS = [0.5, 13];    // shortest and longest year, in days (the finder only searches up to 10)
const RIGHT_YEAR = 0.002;   // the finder's year must be this close to yours (0.2%)

const EARTHS_PER_SUN = 109.1;
const SUN_RADII_PER_AU = 215.03;
const HOURS_SHOWN = 6;

const game = { star: null, base: null, calmed: null, hidden: null, planet: null, last: null, tries: [], guesses: 0, right: 0, busy: false };

// ------------------------------------------------------------ hiding a planet
const between = ([low, high], percent) => low * (high / low) ** (percent / 100);

function readPlanet() {
  const { star } = game;
  const earths = +between(SIZES, $("size").value).toPrecision(2), year = +between(YEARS, $("year").value).toPrecision(3);
  const width = earths / (star.radius * EARTHS_PER_SUN);                       // compared with the star
  const distance = (star.mass * (year / 365.25) ** 2) ** (1 / 3) * SUN_RADII_PER_AU / star.radius;
  return { earths, year, width, distance, first: star.start + game.phase * year };
}

// How much light is blocked at a moment. The planet slides over the middle of the star.
function blocked(planet, hours) {
  const apart = planet.distance * Math.abs(Math.sin(Math.PI * hours / 12 / planet.year));  // in star widths / 2
  const covered = Math.min(Math.max((1 + planet.width - apart) / (2 * planet.width), 0), 1);
  return covered * planet.width ** 2;
}

function darken(star, light, planet) {  // put the planet's dips into a recording
  const reach = (1 + planet.width) / planet.distance * planet.year * 12 / Math.PI * 1.1;  // hours
  const out = Float64Array.from(light), readings = new Map();
  for (let i = 0; i < out.length; i++) {
    const hours = hoursFromDip(star.time[i], planet.year, planet.first);
    if (Math.abs(hours) > reach) continue;
    const dark = blocked(planet, hours);
    if (!dark) continue;
    out[i] = (1 + out[i]) * (1 - dark) - 1;
    const number = Math.round((star.time[i] - planet.first) / planet.year);
    readings.set(number, (readings.get(number) || 0) + 1);
  }
  return { light: out, readings };
}

function hidePlanet() {
  const { base: star } = game, planet = game.planet = readPlanet();
  const { light: flat, readings } = darken(star, star.flat, planet);
  const fullDip = Math.max(...readings.values(), 1);
  planet.dips = [...readings].filter(([, n]) => n > fullDip / 2).map(([number]) => planet.first + number * planet.year);
  game.hidden = { ...star, flat };
}

// ------------------------------------------------------------ the hunt
function hunt(hidden, onStep) {  // the same steps as "Try every orbit" on the main page
  const prepared = prepareStack(hidden), { orbits } = prepared;
  let best = { score: 0, orbit: orbits[0] }, i = 0;
  return new Promise((finish) => {
    const work = () => {
      const stop = performance.now() + 30;
      while (i < orbits.length && performance.now() < stop) {
        const tried = scoreOrbit(prepared.rough, orbits[i++], prepared.noise);
        if (tried.score > best.score) best = tried;
      }
      onStep(i, orbits.length);
      if (i < orbits.length) setTimeout(work, 0);
      else finish(judgeOrbit(hidden, prepared, lookClosely(hidden, prepared, best.orbit)));
    };
    work();
  });
}

// "caught", "wrong year" (saw your planet, but doubled or halved its year) or "missed"
function compare(judged, planet) {
  if (!judged.found) return "missed";
  const near = (times) => Math.abs(judged.orbit / (planet.year * times) - 1) < RIGHT_YEAR;
  if (near(1)) return "caught";
  return [2, 3, 1 / 2, 1 / 3].some(near) ? "wrong year" : "missed";
}

function explain(outcome, judged, planet) {
  const strength = `Strength ${judged.strength.toFixed(1)}, and it needs ${SETTINGS.strengthLimit}.`;
  if (outcome === "caught") {
    const earths = Math.sqrt(Math.max(judged.depth, 0)) * game.star.radius * EARTHS_PER_SUN;
    return `It says the year is ${judged.orbit.toFixed(4)} days and the planet is ${earths.toFixed(1)} Earths wide. ${strength}`;
  }
  if (outcome === "wrong year") return `It saw your planet, but says the year is ${judged.orbit.toFixed(4)} days. ${strength}`;
  if (judged.found) return `It found something at ${judged.orbit.toFixed(4)} days, but that is not your planet. A false alarm!`;
  if (planet.dips.length < SETTINGS.minDips) {
    return `Your planet only made ${planet.dips.length} full ${planet.dips.length === 1 ? "dip" : "dips"} while TESS was recording. The finder wants at least ${SETTINGS.minDips}, because two dips always look evenly spaced.`;
  }
  if (planet.year > SETTINGS.longestOrbit) return `The finder only tries years up to ${SETTINGS.longestOrbit} days. ${strength}`;
  if (game.base.restless > WAVES.restless) {
    return `This star's own ups and downs drown your dip. ${strength} ${game.calmed ? "Try again with its quick waves removed." : "Even our stronger wave remover cannot calm this star."}`;
  }
  if (judged.strength < SETTINGS.strengthLimit) return `The stacked dip does not stand out enough from the other bumps. ${strength} Try a bigger planet, or a shorter year for more dips.`;
  return `It noticed something, but ${judged.why}.`;
}

async function play(guess) {
  if (game.busy) return;
  setBusy(true);
  const { star, planet } = game;
  let { hidden } = game;
  $("why").textContent = "";
  if (usingStrong()) {  // the real test: hide it in the untouched light, then remove the waves
    $("result").textContent = "Removing the star's waves";
    await new Promise((done) => setTimeout(done, 30));
    hidden = calmDown(star, darken(star, star.raw, planet).light) || hidden;
  }
  const judged = await hunt(hidden, (done, all) => { $("result").textContent = `Trying year ${done} of ${all}`; });
  const outcome = compare(judged, planet);
  const guessedRight = (guess === "yes") === (outcome !== "missed");
  game.guesses++;
  if (guessedRight) game.right++;
  game.tries.push({ star: triesKey(), earths: planet.earths, year: planet.year, outcome });
  game.last = { judged, hidden };
  const headline = { caught: "Caught!", "wrong year": "Caught, but with the wrong year.", missed: "Missed! Your planet stays hidden." }[outcome];
  $("result").innerHTML = `<b>${headline}</b> ${guessedRight ? "You called it." : "You guessed wrong this time."}`;
  $("why").textContent = explain(outcome, judged, planet);
  $("score").textContent = `You guessed right ${game.right} of ${game.guesses} times.`;
  $("foldedBox").hidden = false;
  drawFolded();
  drawTries();
  setBusy(false);
}
function setBusy(busy) {
  game.busy = busy;
  for (const control of document.querySelectorAll("[data-guess], #size, #year, #star, #strong")) control.disabled = busy;
}

// ------------------------------------------------------------ graphs
function drawRecording() {
  const { base: star, hidden, planet } = game;
  const percent = hidden.flat.map((v) => v * 100);
  const [low, high] = range(percent, 0.0005, 0.9995), room = (high - low) * 0.15;
  const graph = openGraph($("recording"), [star.start, star.start + star.length], [low - room, high + room / 2],
    "Time (days, TESS clock)", "Brightness change (%)");
  dots(graph, star.time, percent, BLUE, 1.6);
  for (const dip of planet.dips) triangle(graph, graph.x(dip), graph.bottom - 7, ORANGE, true);
}

function drawFolded() {
  if (!game.last) return;
  const { judged, hidden } = game.last, view = Math.min(HOURS_SHOWN, judged.orbit * 12), slots = 48;
  const hours = [], percent = [], sum = new Float64Array(slots), count = new Float64Array(slots);
  for (let i = 0; i < hidden.time.length; i++) {
    const h = hoursFromDip(hidden.time[i], judged.orbit, judged.middle);
    if (Math.abs(h) >= view) continue;
    hours.push(h);
    percent.push(hidden.flat[i] * 100);
    const slot = Math.floor((h + view) / (2 * view) * slots);
    sum[slot] += hidden.flat[i] * 100;
    count[slot]++;
  }
  const [low, high] = range(percent, 0.005, 0.995);
  const graph = openGraph($("folded"), [-view, view], [low * 1.15, high * 1.3], "Hours from the middle of the best dip", "Brightness change (%)");
  const { pen } = graph;
  pen.globalAlpha = 0.5;
  dots(graph, hours, percent, BLUE, 1.6);
  pen.globalAlpha = 1;
  const dot = (x, y) => { pen.beginPath(); pen.arc(x, y, 4, 0, 7); pen.fillStyle = ORANGE; pen.fill(); pen.strokeStyle = "#191919"; pen.stroke(); };
  for (let s = 0; s < slots; s++) if (count[s]) dot(graph.x(((s + 0.5) / slots * 2 - 1) * view), graph.y(sum[s] / count[s]));
  pen.textAlign = "left";
  pen.textBaseline = "middle";
  pen.fillStyle = "#191919"; pen.fillRect(MARGIN.left + 6, MARGIN.top, 190, 22);
  pen.fillStyle = BLUE; pen.fillRect(MARGIN.left + 14, MARGIN.top + 9, 4, 4);
  dot(MARGIN.left + 122, MARGIN.top + 11);
  pen.fillStyle = INK; pen.fillText("One reading", MARGIN.left + 26, MARGIN.top + 11); pen.fillText("Average", MARGIN.left + 132, MARGIN.top + 11);
}

function drawTries() {
  const [low, high] = SIZES.map(Math.log);
  const canvas = $("tries");
  const graph = openGraph(canvas, [YEARS[0] * 0.93, YEARS[1] * 1.07], [low - 0.1, high + 0.35], "Year (days)", "Width (Earths)",
    { log: true, xTicks: [0.5, 1, 2, 3, 5, 10], yTicks: [0.5, 1, 2, 4, 10].map((v) => [Math.log(v), v]) });
  const { pen } = graph;
  const mark = (x, y, outcome) => {
    pen.lineWidth = 2;
    pen.strokeStyle = pen.fillStyle = outcome === "missed" ? ORANGE : BLUE;
    pen.beginPath();
    if (outcome === "missed") { pen.moveTo(x - 5, y - 5); pen.lineTo(x + 5, y + 5); pen.moveTo(x + 5, y - 5); pen.lineTo(x - 5, y + 5); pen.stroke(); }
    else { pen.arc(x, y, 5, 0, 7); if (outcome === "caught") pen.fill(); else pen.stroke(); }
    pen.lineWidth = 1;
  };
  const mine = game.tries.filter((t) => t.star === triesKey());
  for (const t of mine) mark(graph.x(t.year), graph.y(Math.log(t.earths)), t.outcome);
  // Where your current planet would land.
  pen.strokeStyle = INK;
  pen.setLineDash([3, 3]);
  pen.beginPath(); pen.arc(graph.x(game.planet.year), graph.y(Math.log(game.planet.earths)), 10, 0, 7); pen.stroke();
  pen.setLineDash([]);
  pen.textAlign = "left";
  pen.textBaseline = "middle";
  let x = MARGIN.left + 12;
  for (const [outcome, words] of [["caught", "Caught"], ["wrong year", "Wrong year"], ["missed", "Missed"]]) {
    mark(x, MARGIN.top + 8, outcome);
    pen.fillStyle = INK;
    pen.fillText(words, x + 11, MARGIN.top + 8);
    x += pen.measureText(words).width + 34;
  }
}

// ------------------------------------------------------------ controls
function update() {
  hidePlanet();
  const { planet, base: star } = game, dips = planet.dips.length;
  $("sizeText").textContent = `${planet.earths} \u00d7 Earth${planet.earths >= 11 ? " (about Jupiter)" : ""}`;
  $("yearText").textContent = `${planet.year} days`;
  $("size").setAttribute("aria-valuetext", $("sizeText").textContent);
  $("year").setAttribute("aria-valuetext", $("yearText").textContent);
  $("facts").innerHTML = `This star is ${star.radius.toFixed(2)} times as wide as our Sun. Your planet blocks <b class="number">${(planet.width ** 2 * 100).toFixed(4)}%</b> of its light.
    The noise in one reading is <b class="number">${(star.noise * 100).toFixed(3)}%</b>. TESS recorded <b class="number">${dips}</b> of its dips.${star.restless > WAVES.restless ? ` Careful: this star keeps changing by itself, about ${star.restless.toFixed(1)} times more than its noise.` : ""}`;
  drawRecording();
  drawTries();
}
function newPlanetSpot() { game.phase = 0.1 + 0.8 * Math.random(); }  // when the first dip happens
function clearResult() {
  game.last = null;
  $("result").textContent = $("why").textContent = "";
  $("foldedBox").hidden = true;
}
function chooseStar(name) {
  const packed = GAME_STARS.find((s) => s.name === name);
  const star = {
    ...packed,
    time: Float64Array.from(unpack(packed.time, Uint16Array), (v) => packed.start + v / 65535 * packed.length),
    flat: Float64Array.from(unpack(packed.flat, Int16Array), (v) => v / 1e6),
  };
  if (packed.raw) star.raw = Float64Array.from(unpack(packed.raw, Int16Array), (v) => v / 1e6);
  game.star = measured(star);
  const calmed = star.raw && calmDown(star);
  game.calmed = calmed ? measured(calmed) : null;
  $("strongBox").hidden = !calmed;
  newPlanetSpot();
  chooseWaves();
}
function measured(star) {
  return { ...star, noise: measureNoise(star.flat), restless: restlessness(star.flat) };
}
const usingStrong = () => Boolean(game.calmed) && $("strong").checked;
const triesKey = () => `${game.star.name}${usingStrong() ? ", waves removed" : ""}`;  // each way gets its own map
function chooseWaves() {
  game.base = usingStrong() ? game.calmed : game.star;
  clearResult();
  update();
}
$("strong").addEventListener("change", chooseWaves);
for (const star of GAME_STARS) $("star").append(new Option(star.name));
$("star").addEventListener("change", () => chooseStar($("star").value));
for (const id of ["size", "year"]) $(id).addEventListener("input", () => { clearResult(); update(); });
for (const button of document.querySelectorAll("[data-guess]")) button.addEventListener("click", () => play(button.dataset.guess));

chooseStar(GAME_STARS[0].name);
new ResizeObserver(() => { drawRecording(); drawFolded(); drawTries(); }).observe(document.querySelector("main"));
