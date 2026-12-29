// Drawing and controls. The planet-finding maths is in finder.js.

const BLUE = "#338ced", ORANGE = "#e76624", INK = "#efefef", SOFT = "#a8a8a8", GRID = "#2a2a2a";
const MARGIN = { left: 58, right: 12, top: 10, bottom: 40 };
const FOLD_HOURS = 6;  // how far the stacked graph shows on each side of the dip

const $ = (id) => document.getElementById(id);
const state = { star: null, prepared: null, orbit: 2, simple: null, judged: null, scores: null, scanned: 0, job: 0 };

// ------------------------------------------------------------ graph basics
function openGraph(canvas, xRange, yRange, xLabel, yLabel, options = {}) {
  const width = canvas.clientWidth, height = canvas.clientHeight, sharp = window.devicePixelRatio || 1;
  canvas.width = width * sharp;
  canvas.height = height * sharp;
  const pen = canvas.getContext("2d");
  pen.scale(sharp, sharp);
  const right = width - MARGIN.right, bottom = height - MARGIN.bottom;
  const bend = options.log ? Math.log : (v) => v;
  const unbend = options.log ? Math.exp : (v) => v;
  const [x0, x1] = xRange.map(bend), [y0, y1] = yRange;
  const graph = {
    pen, right, bottom,
    x: (v) => MARGIN.left + (bend(v) - x0) / (x1 - x0) * (right - MARGIN.left),
    y: (v) => bottom - (v - y0) / (y1 - y0) * (bottom - MARGIN.top),
    xValue: (px) => unbend(x0 + (px - MARGIN.left) / (right - MARGIN.left) * (x1 - x0)),
    yValue: (px) => y0 + (bottom - px) / (bottom - MARGIN.top) * (y1 - y0),
  };
  pen.font = "13px system-ui, 'Segoe UI', sans-serif";
  pen.fillStyle = SOFT;
  pen.strokeStyle = GRID;
  pen.textAlign = "right";
  pen.textBaseline = "middle";
  for (const v of niceSteps(y0, y1, 5)) {
    pen.beginPath(); pen.moveTo(MARGIN.left, graph.y(v)); pen.lineTo(right, graph.y(v)); pen.stroke();
    pen.fillText(tidy(v), MARGIN.left - 8, graph.y(v));
  }
  pen.textAlign = "center";
  pen.textBaseline = "top";
  for (const v of options.xTicks || niceSteps(x0, x1, Math.min(8, width / 90))) {
    pen.fillText(tidy(v), graph.x(v), bottom + 6);
  }
  pen.fillText(xLabel, (MARGIN.left + right) / 2, height - 16);
  pen.save();
  pen.translate(8, (MARGIN.top + bottom) / 2);
  pen.rotate(-Math.PI / 2);
  pen.fillText(yLabel, 0, -6);
  pen.restore();
  canvas.graph = graph;
  return graph;
}
function niceSteps(from, to, about) {
  const rough = (to - from) / about, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough);
  const out = [];
  for (let k = Math.ceil(from / step); k * step <= to; k++) out.push(k * step);
  return out;
}
const tidy = (v) => String(+v.toPrecision(4)).replace("-", "\u2212");

function dots(graph, xs, ys, colour, size) {
  graph.pen.fillStyle = colour;
  for (let i = 0; i < xs.length; i++) {
    const y = graph.y(ys[i]);
    if (y >= MARGIN.top && y <= graph.bottom) graph.pen.fillRect(graph.x(xs[i]) - size / 2, y - size / 2, size, size);
  }
}
function triangle(graph, px, py, colour, filled) {
  const { pen } = graph;
  pen.beginPath(); pen.moveTo(px, py - 5); pen.lineTo(px + 5, py + 4); pen.lineTo(px - 5, py + 4); pen.closePath();
  pen.fillStyle = pen.strokeStyle = colour;
  pen.lineWidth = 1.5;
  if (filled) pen.fill(); else pen.stroke();
  pen.lineWidth = 1;
}
function range(values, low, high) {
  const sorted = Float64Array.from(values).sort();
  return [sorted[Math.floor(low * (sorted.length - 1))], sorted[Math.floor(high * (sorted.length - 1))]];
}

// ------------------------------------------------------------ 1. the limit
function updateSimple() {
  const { star } = state;
  const light = $("smooth").checked ? star.flat : star.raw;
  const limit = +$("limit").value, minPoints = +$("points").value;
  const noise = measureNoise(light), line = -limit * noise;
  const dips = findDips(star.time, light, line, minPoints);
  const result = findOrbit(dips);
  const onTime = result ? result.onTime.filter(Boolean).length : 0;
  const found = result && onTime / dips.length >= SETTINGS.minOnTime;
  state.simple = { light, noise, line, dips, result };

  $("limitText").textContent = `${limit} \u00d7 noise = ${(-line * 100).toFixed(3)}% below normal`;
  $("pointsText").textContent = `${minPoints} (${minPoints * 2} minutes)`;
  let text;
  if (!dips.length) text = "<b>No dips.</b> Nothing goes below the line for long enough.";
  else if (!result) text = `<b>${dips.length} ${dips.length === 1 ? "dip" : "dips"}, but no regular schedule.</b> At least 3 must repeat evenly.`;
  else if (!found) text = `<b>Probably noise.</b> Only ${onTime} of ${dips.length} dips fit a regular schedule.`;
  else text = `<b>Repeating dips!</b> ${onTime} of ${dips.length} fit an orbit of ${result.orbit.toFixed(4)} days.`;
  $("simpleVerdict").innerHTML = text;
  drawRecording();
}
function drawRecording() {
  const { star, simple } = state;
  const percent = simple.light.map((v) => v * 100);
  let [low, high] = range(percent, 0.0005, 0.9995);
  low = Math.min(low, simple.line * 100);
  const room = (high - low) * 0.12;
  const end = star.start + star.length;
  const graph = openGraph($("recording"), [star.start, end], [low - room, high + room / 2],
    "Time (days, TESS clock)", "Brightness change (%)");
  const above = [[], []], below = [[], []];
  for (let i = 0; i < percent.length; i++) {
    const side = simple.light[i] < simple.line ? below : above;
    side[0].push(star.time[i]);
    side[1].push(percent[i]);
  }
  dots(graph, ...above, BLUE, 1.6);
  dots(graph, ...below, ORANGE, 2.4);
  simple.dips.forEach((dip, i) =>
    triangle(graph, graph.x(dip), graph.bottom - 7, INK, !simple.result || simple.result.onTime[i]));
  const { pen } = graph, y = graph.y(simple.line * 100);
  pen.strokeStyle = INK;
  pen.setLineDash([6, 5]);
  pen.beginPath(); pen.moveTo(MARGIN.left, y); pen.lineTo(graph.right, y); pen.stroke();
  pen.setLineDash([]);
}

// ------------------------------------------------------------ 2. stacking
function setOrbit(orbit) {
  state.orbit = Math.min(Math.max(orbit, SETTINGS.shortestOrbit), SETTINGS.longestOrbit);
  $("orbit").value = nearestOrbit(state.orbit);
  $("orbitText").textContent = `${state.orbit.toFixed(4)} days`;
  $("orbit").setAttribute("aria-valuetext", `${state.orbit.toFixed(4)} days`);
  const judged = state.judged = judgeOrbit(state.star, state.prepared, state.orbit);
  const strength = `Strength ${judged.strength.toFixed(1)}, and we want at least ${SETTINGS.strengthLimit}.`;
  let text;
  if (!judged.found) text = `<b>Nothing found at this orbit:</b> ${judged.why}. ${strength}`;
  else {
    const radius = state.star.starRadius
      ? ` That makes a planet about ${planetRadius(judged.depth, state.star.starRadius).toFixed(2)} times as wide as Jupiter.` : "";
    text = `<b>A repeating dip!</b> ${judged.why}. It blocks ${(judged.depth * 100).toFixed(3)}% of the light.${radius} ${strength}`;
  }
  $("stackVerdict").innerHTML = text;
  drawFolded();
  drawSpectrum();
}
function nearestOrbit(orbit) {
  const { orbits } = state.prepared;
  const i = Math.round(Math.log(orbit / orbits[0]) / Math.log(orbits[1] / orbits[0]));
  return Math.min(Math.max(i, 0), orbits.length - 1);
}
function drawFolded() {
  const { star, judged, orbit } = state;
  const view = Math.min(FOLD_HOURS, orbit * 12);
  const slots = 60, sum = new Float64Array(slots), count = new Float64Array(slots);
  const hours = [], percent = [];
  for (let i = 0; i < star.time.length; i++) {
    const h = hoursFromDip(star.time[i], orbit, judged.middle);
    if (Math.abs(h) >= view) continue;
    hours.push(h);
    percent.push(star.flat[i] * 100);
    const slot = Math.floor((h + view) / (2 * view) * slots);
    sum[slot] += star.flat[i] * 100;
    count[slot]++;
  }
  const x = [], y = [];
  for (let s = 0; s < slots; s++) {
    if (!count[s]) continue;
    x.push(((s + 0.5) / slots * 2 - 1) * view);
    y.push(sum[s] / count[s]);
  }
  const graph = openGraph($("folded"), [-view, view], state.foldRange, "Hours from the middle of the best dip", "Brightness change (%)");
  graph.pen.globalAlpha = 0.5;
  dots(graph, hours, percent, BLUE, 1.6);
  graph.pen.globalAlpha = 1;
  for (let i = 0; i < x.length; i++) {
    graph.pen.beginPath();
    graph.pen.arc(graph.x(x[i]), graph.y(y[i]), 4, 0, 7);
    graph.pen.fillStyle = ORANGE;
    graph.pen.fill();
    graph.pen.strokeStyle = "#191919";
    graph.pen.stroke();
  }
  // Key, so the two kinds of dot are named on the graph itself.
  const { pen } = graph;
  pen.textAlign = "left";
  pen.textBaseline = "middle";
  pen.fillStyle = "#191919"; pen.fillRect(MARGIN.left + 6, graph.bottom - 28, 190, 22);
  pen.fillStyle = BLUE; pen.fillRect(MARGIN.left + 14, graph.bottom - 19, 4, 4);
  pen.fillStyle = ORANGE; pen.beginPath(); pen.arc(MARGIN.left + 122, graph.bottom - 17, 4, 0, 7); pen.fill();
  pen.fillStyle = INK; pen.fillText("One reading", MARGIN.left + 26, graph.bottom - 17); pen.fillText("Average", MARGIN.left + 132, graph.bottom - 17);
  $("folded").averages = { x, y };
}

function drawSpectrum() {
  const { prepared, scores, scanned, orbit } = state;
  let top = 10;
  for (let i = 0; i < scanned; i++) top = Math.max(top, scores[i]);
  const graph = openGraph($("spectrum"), [SETTINGS.shortestOrbit, SETTINGS.longestOrbit], [0, top * 1.12],
    "Orbit (days)", "Score", { log: true, xTicks: [0.5, 1, 2, 3, 5, 10] });
  const { pen } = graph;
  if (!scanned) {
    pen.textAlign = "center";
    pen.fillStyle = SOFT;
    pen.fillText("Press \u201cTry every orbit\u201d to fill this in", (MARGIN.left + graph.right) / 2, graph.bottom / 2);
  }
  const x = graph.x(orbit);
  pen.strokeStyle = ORANGE;
  pen.beginPath(); pen.moveTo(x, MARGIN.top); pen.lineTo(x, graph.bottom); pen.stroke();
  pen.strokeStyle = BLUE;
  pen.beginPath();
  for (let i = 0; i < scanned; i++) pen.lineTo(graph.x(prepared.orbits[i]), graph.y(scores[i]));
  pen.stroke();
}

function scanOrbits() {
  const job = ++state.job, { prepared, star } = state, { orbits } = prepared;
  state.scores = new Float64Array(orbits.length);
  state.scanned = 0;
  let best = { score: 0, orbit: orbits[0] };
  $("scan").disabled = true;
  const work = () => {
    if (job !== state.job) return;  // the star changed while we were busy
    const stop = performance.now() + 25;
    while (state.scanned < orbits.length && performance.now() < stop) {
      const tried = scoreOrbit(prepared.rough, orbits[state.scanned], prepared.noise);
      state.scores[state.scanned++] = tried.score;
      if (tried.score > best.score) best = tried;
    }
    $("scan").textContent = `Trying orbit ${state.scanned} of ${orbits.length}`;
    if (state.scanned < orbits.length) {
      drawSpectrum();
      setTimeout(work, 0);
      return;
    }
    $("scan").disabled = false;
    $("scan").textContent = "Try every orbit";
    setOrbit(lookClosely(star, prepared, best.orbit));
  };
  work();
}

// ------------------------------------------------------------ 3. the answer
function showAnswer(open) {
  $("reveal").setAttribute("aria-expanded", open);
  $("reveal").textContent = open ? "Hide the answer" : "Show what astronomers know";
  $("answer").hidden = !open;
  const { planets } = state.star;
  if (!planets.length) {
    $("answer").innerHTML = `<p style="margin-top:12px">No planet is listed for this star. That does not prove there is none:
      a small one could still be hiding in the noise.</p>`;
    return;
  }
  const rows = planets.map((p, i) => `<tr><td>${state.star.name} ${p.name}</td><td>${p.orbit.toFixed(4)} days</td>
    <td>${p.radius.toFixed(2)} Jupiters</td><td>${p.orbit <= SETTINGS.longestOrbit
      ? `<button type="button" data-planet="${i}">Stack at this orbit</button>` : "Longer than we search"}</td></tr>`).join("");
  $("answer").innerHTML = `<div class="scroll"><table><thead><tr><th>Planet</th><th>Orbit</th><th>Width</th><th></th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="soft">Our widths come out about 5% too big, most likely because stars look brighter in the middle than at the edges.
    Published numbers: NASA Exoplanet Archive.</p>`;
}

// ------------------------------------------------------------ hover labels
function hover(canvas, describe) {
  const tip = canvas.parentElement.querySelector(".tip");
  canvas.addEventListener("pointerleave", () => { tip.style.visibility = "hidden"; });
  canvas.addEventListener("pointermove", (event) => {
    const { graph } = canvas;
    const inside = event.offsetX >= MARGIN.left && event.offsetX <= graph.right && event.offsetY <= graph.bottom;
    const label = inside && describe(graph, event.offsetX);
    tip.style.visibility = label ? "visible" : "hidden";
    if (!label) return;
    tip.textContent = label.text;
    const left = label.x + 12 + tip.offsetWidth > canvas.clientWidth ? label.x - 12 - tip.offsetWidth : label.x + 12;
    tip.style.transform = `translate(${left}px, ${Math.max(label.y - 34, 0)}px)`;
  });
}
function closest(values, wanted) {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (Math.abs(values[i] - wanted) < Math.abs(values[best] - wanted)) best = i;
  return best;
}
const signed = (v) => `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v).toFixed(3)}%`;

hover($("recording"), (graph, px) => {
  const i = closest(state.star.time, graph.xValue(px)), value = state.simple.light[i] * 100;
  return { x: graph.x(state.star.time[i]), y: graph.y(value), text: `Day ${state.star.time[i].toFixed(2)}: ${signed(value)}` };
});
hover($("folded"), (graph, px) => {
  const { x, y } = $("folded").averages, i = closest(x, graph.xValue(px));
  return { x: graph.x(x[i]), y: graph.y(y[i]), text: `${tidy(+x[i].toFixed(1))} hours: average ${signed(y[i])}` };
});
hover($("spectrum"), (graph, px) => {
  const i = nearestOrbit(graph.xValue(px)), orbit = state.prepared.orbits[i];
  const score = i < state.scanned ? `, score ${state.scores[i].toFixed(1)}` : "";
  return { x: graph.x(orbit), y: 40, text: `${orbit.toFixed(4)} days${score}` };
});

// ------------------------------------------------------------ controls
function chooseStar(name) {
  state.job++;  // stops a search that is still running
  $("scan").disabled = false;
  $("scan").textContent = "Try every orbit";
  state.star = loadStar(STAR_DATA.find((s) => s.name === name));
  state.prepared = prepareStack(state.star);
  $("flyLink").href = `fly.html#${encodeURIComponent(name)}`;
  state.scores = null;
  state.scanned = 0;
  const [low, high] = range(state.star.flat, 0.003, 0.997);
  state.foldRange = [low * 115, high * 130];
  $("orbit").max = state.prepared.orbits.length - 1;
  showAnswer(false);
  updateSimple();
  setOrbit(2);
}
for (const [title, wanted] of [["Known planets", true], ["Nothing listed", false]]) {
  const box = document.createElement("optgroup");
  box.label = title;
  for (const star of STAR_DATA) if (star.planets.length > 0 === wanted) box.append(new Option(star.name));
  $("star").append(box);
}
$("star").addEventListener("change", () => chooseStar($("star").value));
for (const id of ["limit", "points", "smooth"]) $(id).addEventListener("input", updateSimple);
$("orbit").addEventListener("input", () => setOrbit(state.prepared.orbits[$("orbit").value]));
const nudge = SETTINGS.orbitStepMinutes / 1440 / 27 / 4;  // a quarter of one slider step
$("shorter").addEventListener("click", () => setOrbit(state.orbit * (1 - nudge)));
$("longer").addEventListener("click", () => setOrbit(state.orbit * (1 + nudge)));
$("scan").addEventListener("click", scanOrbits);
$("spectrum").addEventListener("click", (event) => setOrbit($("spectrum").graph.xValue(event.offsetX)));
$("reveal").addEventListener("click", () => showAnswer($("answer").hidden));
$("answer").addEventListener("click", (event) => {
  const button = event.target.closest("[data-planet]");
  if (!button) return;
  setOrbit(state.star.planets[button.dataset.planet].orbit);
  $("folded").scrollIntoView({ block: "center" });
});

// Drag the dashed line. Fingers use the slider, so the page can still scroll.
let dragging = false;
$("recording").addEventListener("pointerdown", (event) => {
  const y = $("recording").graph.y(state.simple.line * 100);
  if (event.pointerType === "touch" || Math.abs(event.offsetY - y) > 14) return;
  dragging = true;
  $("recording").setPointerCapture(event.pointerId);
});
$("recording").addEventListener("pointermove", (event) => {
  const { graph } = $("recording"), y = graph.y(state.simple.line * 100);
  $("recording").style.cursor = dragging || Math.abs(event.offsetY - y) <= 14 ? "ns-resize" : "default";
  if (!dragging) return;
  $("limit").value = -graph.yValue(event.offsetY) / 100 / state.simple.noise;
  updateSimple();
});
for (const end of ["pointerup", "pointercancel"]) $("recording").addEventListener(end, () => { dragging = false; });

new ResizeObserver(() => { drawRecording(); drawFolded(); drawSpectrum(); }).observe(document.querySelector("main"));
chooseStar("WASP-18");
