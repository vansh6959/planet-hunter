// Controls and graphs of index.html. The maths is in finder.js, the graph basics in graph.js.

const FOLD_HOURS = 6;  // how far the stacked graph shows on each side of the dip
const ZOOM_HOURS = 4;  // how far the close-up shows on each side
const GAP_DAYS = 0.5;  // a longer pause than this gets a "no data" label

const state = { star: null, original: null, calmed: null, prepared: null, orbit: 2, simple: null, judged: null, scores: null, scanned: 0, job: 0, spot: null };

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

  $("limitText").textContent = `${limit} \u00d7 the noise, or ${(-line * 100).toFixed(3)}% dimmer than normal`;
  $("pointsText").textContent = `${minPoints} (${minPoints * 2} minutes)`;
  const tooShort = findDips(star.time, light, line, 1).length - dips.length;
  const brief = tooShort > 0 ? ` ${tooShort}${dips.length ? " more" : ""} ${tooShort === 1 ? "spot touches" : "spots touch"} the line, but too briefly to count.` : "";
  let text;
  if (!dips.length) text = `<b>No dips.</b> Nothing stays below your line long enough.${brief}`;
  else if (!result) text = `<b>${dips.length} ${dips.length === 1 ? "dip" : "dips"}, but no pattern.</b> A planet needs at least 3 dips that repeat evenly.${brief}`;
  else if (!found) text = `<b>Probably noise.</b> Only ${onTime} of ${dips.length} dips repeat evenly.${brief}`;
  else text = `<b>Repeating dips!</b> ${onTime} of ${dips.length} come back evenly, every ${result.orbit.toFixed(4)} days.${brief}`;
  $("simpleVerdict").innerHTML = text;
  if (state.spot === null) state.spot = dips.length ? dips[0] : star.time[lowest(light, 0, light.length)];
  drawRecording();
  drawZoom();
}
function lowest(light, from, to) {
  let best = from;
  for (let i = from; i < to; i++) if (light[i] < light[best]) best = i;
  return best;
}
function drawRecording() {
  const { star, simple } = state, day = (t) => t - star.start;  // count from the first reading
  const percent = simple.light.map((v) => v * 100);
  let [low, high] = range(percent, 0.0005, 0.9995);
  low = Math.min(low, simple.line * 100);
  const room = (high - low) * 0.12, yRange = [low - room, high + room / 2];
  $("recordingDays").textContent = Math.round(star.length);
  const graph = openGraph($("recording"), [0, star.length], yRange, "Days since the recording started", "",
    { yTicks: brightnessMarks(...yRange) });
  const { pen } = graph;
  // Show which part the close-up below is looking at.
  const left = Math.max(graph.x(day(state.spot) - ZOOM_HOURS / 24), MARGIN.left), right = Math.min(graph.x(day(state.spot) + ZOOM_HOURS / 24), graph.right);
  pen.fillStyle = "#3d3d3d";
  pen.fillRect(left, MARGIN.top, right - left, graph.bottom - MARGIN.top);

  const above = [[], []], below = [[], []];
  for (let i = 0; i < percent.length; i++) {
    const side = simple.light[i] < simple.line ? below : above;
    side[0].push(day(star.time[i]));
    side[1].push(percent[i]);
  }
  dots(graph, ...above, BLUE, 1.6);
  dots(graph, ...below, ORANGE, 2.4);
  simple.dips.forEach((dip, i) =>
    triangle(graph, graph.x(day(dip)), graph.bottom - 7, INK, !simple.result || simple.result.onTime[i]));
  for (let i = 1; i < star.time.length; i++) {
    const a = graph.x(day(star.time[i - 1])), b = graph.x(day(star.time[i]));
    if (star.time[i] - star.time[i - 1] > GAP_DAYS && b - a > pen.measureText("no data").width + 2) {
      pen.fillStyle = SOFT; pen.textAlign = "center"; pen.textBaseline = "middle";
      pen.fillText("no data", (a + b) / 2, graph.y(0));
    }
  }
  namedLine(graph, simple.line * 100, "your line");
}

// ------------------------------------------------------------ one dip, up close
function drawZoom() {
  const { star, simple, spot } = state, { light, line, dips } = simple, reach = ZOOM_HOURS / 24;
  const number = dips.findIndex((dip) => Math.abs(dip - spot) < 1 / 24);
  const middle = number >= 0 ? dips[number] : spot;
  const from = firstAtOrAfter(star.time, middle - reach), to = firstAtOrAfter(star.time, middle + reach);
  const hours = [], percent = [];
  let run = 0, longest = 0;
  for (let i = from; i < to; i++) {
    hours.push((star.time[i] - middle) * 24);
    percent.push(light[i] * 100);
    run = light[i] < line ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  const low = Math.min(line * 100, ...percent), high = Math.max(0, ...percent), room = (high - low) * 0.12;
  const yRange = [low - room, high + room];
  const graph = openGraph($("zoom"), [-ZOOM_HOURS, ZOOM_HOURS], yRange, "Hours", "",
    { xTicks: [-4, -2, 0, 2, 4], yTicks: brightnessMarks(...yRange) });
  const { pen } = graph;
  // Join the dots in time order, but not across a pause.
  pen.strokeStyle = "#666666";
  pen.beginPath();
  hours.forEach((h, i) => pen[i && h - hours[i - 1] < 0.2 ? "lineTo" : "moveTo"](graph.x(h), graph.y(percent[i])));
  pen.stroke();
  const pick = (wanted) => [hours, percent].map((list) => list.filter((_, i) => light[from + i] < line === wanted));
  dots(graph, ...pick(false), BLUE, 4);
  dots(graph, ...pick(true), ORANGE, 5);
  namedLine(graph, line * 100, "your line");
  $("zoom").readings = { hours, percent };

  const needed = +$("points").value;
  $("zoomTitle").textContent = number >= 0 ? `Dip ${number + 1} of ${dips.length}, up close` : "This spot, up close";
  $("zoomText").textContent = !longest ? "No dot here goes below your line."
    : `${longest} orange ${longest === 1 ? "dot" : "dots in a row"}. A dip needs ${needed}, so this ${number >= 0 ? "counts" : "does not count"}.`;
  $("previousDip").disabled = !dips.some((dip) => dip < middle - 1 / 24);
  $("nextDip").disabled = !dips.some((dip) => dip > middle + 1 / 24);
}
function zoomTo(spot) {
  state.spot = spot;
  drawRecording();
  drawZoom();
}
$("previousDip").addEventListener("click", () => zoomTo(state.simple.dips.findLast((dip) => dip < state.spot - 1 / 24)));
$("nextDip").addEventListener("click", () => zoomTo(state.simple.dips.find((dip) => dip > state.spot + 1 / 24)));
$("recording").addEventListener("click", (event) => {
  if (wasDragged) return;
  // Jump to the lowest reading close to the click, or to the dip it belongs to.
  const { graph } = $("recording"), { star, simple } = state;
  const time = (px) => star.start + graph.xValue(px);
  const from = firstAtOrAfter(star.time, time(event.offsetX - 8)), to = firstAtOrAfter(star.time, time(event.offsetX + 8));
  if (from >= to) return;  // nothing was recorded here
  const low = star.time[lowest(simple.light, from, to)];
  zoomTo(simple.dips.find((dip) => Math.abs(dip - low) < 2 / 24) ?? low);
});

// ------------------------------------------------------------ 2. stacking
function setOrbit(orbit) {
  state.orbit = Math.min(Math.max(orbit, SETTINGS.shortestOrbit), SETTINGS.longestOrbit);
  $("orbit").value = nearestOrbit(state.orbit);
  $("orbitText").textContent = `${state.orbit.toFixed(4)} days`;
  $("orbit").setAttribute("aria-valuetext", `${state.orbit.toFixed(4)} days`);
  const judged = state.judged = judgeOrbit(state.star, state.prepared, state.orbit);
  const strength = `Dip strength: ${judged.strength.toFixed(1)}. We need at least ${SETTINGS.strengthLimit}.`;
  $("meterFill").style.width = `${Math.min(Math.max(judged.strength, 0) / (SETTINGS.strengthLimit / 0.45), 1) * 100}%`;
  let text;
  if (!judged.found) text = `<b>Nothing found at this orbit:</b> ${judged.why}. ${strength}`;
  else {
    const jupiters = state.star.starRadius ? planetRadius(judged.depth, state.star.starRadius) : 0;
    const size = !jupiters ? "" : jupiters < 0.4 ? `about ${(jupiters * 11.2).toFixed(1)} times as wide as Earth` : `about ${jupiters.toFixed(2)} times as wide as Jupiter`;
    text = `<b>A repeating dip!</b> It comes back every ${state.orbit.toFixed(4)} days and blocks ${(judged.depth * 100).toFixed(3)}% of the light.
      ${size ? `If it is a planet, it is ${size}.` : ""} ${judged.why[0].toUpperCase()}${judged.why.slice(1)}. ${strength}`;
  }
  $("stackVerdict").innerHTML = text;
  updateCheck();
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
  const graph = openGraph($("folded"), [-view, view], state.foldRange, "Hours before and after the middle of the dip", "",
    { yTicks: brightnessMarks(...state.foldRange) });
  if (judged.found) {
    const left = graph.x(-judged.hours / 2);
    graph.pen.fillStyle = "#303030";
    graph.pen.fillRect(left, MARGIN.top, graph.x(judged.hours / 2) - left, graph.bottom - MARGIN.top);
  }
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
  if (judged.found) nameTag(graph, "the dip", graph.x(0), MARGIN.top + 12);
  $("folded").averages = { x, y };
}

function drawSpectrum() {
  if (!$("spectrum").clientWidth) return;  // folded away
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
function showAnswer(open, star = state.star) {
  $("reveal").setAttribute("aria-expanded", open);
  $("reveal").textContent = open ? "Hide the answer" : "Show what astronomers know";
  $("answer").hidden = !open;
  const { planets } = star;
  const extra = listedCandidates(star);
  if (!planets.length) {
    $("answer").innerHTML = extra || `<p style="margin-top:12px">No planet is listed for this star. That does not prove there is none:
      a small one could still be hiding in the noise.</p>`;
    return;
  }
  const rows = planets.map((p, i) => `<tr><td>${safe(p.full || `${star.name} ${p.name}`)}</td><td>${p.orbit.toFixed(4)} days</td>
    <td>${p.radius ? `${p.radius.toFixed(2)} Jupiters` : "Unknown"}</td><td>${p.orbit <= SETTINGS.longestOrbit
      ? `<button type="button" data-planet="${i}">Stack at this orbit</button>` : "Longer than we search"}</td></tr>`).join("");
  $("answer").innerHTML = `<div class="scroll"><table><thead><tr><th>Planet</th><th>Orbit</th><th>Width</th><th></th></tr></thead>
    <tbody>${rows}</tbody></table></div>
    <p class="soft">Our widths come out about 5% too big, most likely because stars look brighter in the middle than at the edges.
    Published numbers: NASA Exoplanet Archive.</p>${extra}`;
}
// Words from NASA's lists go into the page, so make sure they can only ever be words.
const safe = (words) => String(words).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
function listedCandidates(star) {
  if (star.listFailed) return `<p style="margin-top:12px">NASA's planet lists did not answer, so we do not know if a planet is listed. Open the star again to retry.</p>`;
  if (!star.candidates?.length) return "";
  const rows = star.candidates.map((c) => `<tr><td>${safe(c.name)}</td><td>${c.orbit ? `${c.orbit.toFixed(4)} days` : "Unknown"}</td>
    <td>${c.earths ? `${c.earths.toFixed(1)} Earths` : "Unknown"}</td><td>${safe(c.status)}</td></tr>`).join("");
  return `<h3>On NASA's list of TESS candidates</h3><div class="scroll"><table><thead><tr><th>Name</th><th>Orbit</th><th>Width</th><th>Status</th></tr></thead><tbody>${rows}</tbody></table></div>`;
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
const change = (v) => `${Math.abs(v).toFixed(3)}% ${v < 0 ? "dimmer" : "brighter"} than normal`;

hover($("recording"), (graph, px) => {
  const i = closest(state.star.time, state.star.start + graph.xValue(px)), value = state.simple.light[i] * 100;
  const day = state.star.time[i] - state.star.start;
  return { x: graph.x(day), y: graph.y(value), text: `Day ${day.toFixed(1)}: ${change(value)}. Click to zoom in` };
});
hover($("zoom"), (graph, px) => {
  const { hours, percent } = $("zoom").readings;
  if (!hours.length) return null;
  const i = closest(hours, graph.xValue(px));
  return { x: graph.x(hours[i]), y: graph.y(percent[i]), text: change(percent[i]) };
});
hover($("folded"), (graph, px) => {
  const { x, y } = $("folded").averages, i = closest(x, graph.xValue(px));
  return { x: graph.x(x[i]), y: graph.y(y[i]), text: `${tidy(+x[i].toFixed(1))} hours: average ${change(y[i])}` };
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
  state.original = opened.get(name) || loadStar(STAR_DATA.find((s) => s.name === name));
  const restless = restlessness(state.original.flat) > WAVES.restless;
  state.calmed = restless ? calmDown(state.original) : null;
  $("strongBox").hidden = !state.calmed;
  $("strong").checked = false;
  $("flyLink").href = `fly.html#${encodeURIComponent(name)}`;
  showAnswer(false, state.original);
  useStar(state.original);
}
function useStar(star) {
  state.star = star;
  state.prepared = prepareStack(star);
  state.scores = null;
  state.scanned = 0;
  state.spot = null;
  const [low, high] = range(state.star.flat, 0.003, 0.997);
  state.foldRange = [low * 115, high * 130];
  $("orbit").max = state.prepared.orbits.length - 1;
  updateSimple();
  setOrbit(2);
}
$("strong").addEventListener("change", () => {
  state.job++;
  $("scan").disabled = false;
  $("scan").textContent = "Try every orbit";
  if ($("strong").checked) $("smooth").checked = true;
  useStar($("strong").checked ? state.calmed : state.original);
});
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
let dragging = false, wasDragged = false;
$("recording").addEventListener("pointerdown", (event) => {
  wasDragged = false;
  const y = $("recording").graph.y(state.simple.line * 100);
  if (event.pointerType === "touch" || Math.abs(event.offsetY - y) > 14) return;
  dragging = true;
  $("recording").setPointerCapture(event.pointerId);
});
$("recording").addEventListener("pointermove", (event) => {
  const { graph } = $("recording"), y = graph.y(state.simple.line * 100);
  $("recording").style.cursor = dragging || Math.abs(event.offsetY - y) <= 14 ? "ns-resize" : "pointer";
  if (!dragging) return;
  wasDragged = true;
  $("limit").value = -graph.yValue(event.offsetY) / 100 / state.simple.noise;
  updateSimple();
});
for (const end of ["pointerup", "pointercancel"]) $("recording").addEventListener(end, () => { dragging = false; });

// ------------------------------------------------------------ 3. is it a fake? (only in the app)
// The packed stars carry only their brightness. The tests need NASA's whole recording.
function updateCheck() {
  const { star, judged } = state;
  $("checkResult").replaceChildren();
  $("check").textContent = star.full ? "Try to prove it wrong" : "Get the full recording first";
  $("check").disabled = star.full ? !judged.found : !star.tic;
  $("checkHint").textContent = star.full && !judged.found ? "Find a repeating dip first: press \u201cTry every orbit\u201d above." : "";
}
async function runCheck() {
  const { star, judged } = state, box = $("checkResult");
  if (!star.full) {
    $("huntBox").scrollIntoView({ block: "center" });
    $("tic").value = star.tic;
    return openStar(star.tic);
  }
  const result = checkDip(star, judged, star === state.calmed);
  const failed = result.tests.filter((t) => t.passed === false), unknown = result.tests.filter((t) => t.passed === null);
  const line = (t) => `<li><span class="mark ${t.passed === false ? "bad" : ""}">${t.passed === null ? "? Skip" : t.passed ? "\u2713 Pass" : "\u2717 Fail"}</span>${t.name}
    <span class="soft">${safe(t.detail)}.${t.passed === false ? ` ${t.meaning}` : ""}</span></li>`;
  const verdict = failed.length
    ? `<b>Probably not a planet.</b> It failed ${failed.length} of ${result.tests.length} tests.`
    : `<b>We could not prove it wrong.</b> That makes it a candidate, not a discovery.${unknown.length ? ` ${unknown.length} of the tests could not run.` : ""}`;
  box.innerHTML = `<ul class="tests">${result.tests.map(line).join("")}</ul><p class="verdict">${verdict}</p>
    ${star === state.calmed ? '<p class="soft">This star is restless, so trust these tests a little less.</p>' : ""}<div id="culprit"></div>`;
  if (!result.source) return;
  const { direction, arcseconds } = result.source, culprit = $("culprit");
  if (arcseconds < CHECKS.ourStarArcseconds) {
    culprit.innerHTML = `<p>The dimming comes from within ${Math.max(arcseconds, 1).toFixed(0)} arcseconds, so it is this star itself, or something right next to it.</p>`;
    return;
  }
  culprit.innerHTML = `<p>The dimming comes from ${arcseconds.toFixed(0)} arcseconds or more away, in direction ${direction.toFixed(0)}\u00b0. Asking NASA who lives there.</p>`;
  let list;
  try { list = findSuspects(star.sky, result.source, result.depth, await nearbyStars(star.sky)); }
  catch { culprit.innerHTML += "<p>NASA's catalogue did not answer. Press the button again to retry.</p>"; return; }
  const rows = list.slice(0, 8).map((n) => `<tr><td>TIC ${safe(n.id)}</td><td>${n.direction.toFixed(0)}\u00b0</td><td>${n.arcseconds.toFixed(0)} arcseconds</td>
    <td>${(n.light * 100).toFixed(1)}%</td><td>${n.suspect ? "<b>Suspect</b>" : ""}</td></tr>`).join("");
  culprit.innerHTML = `<p>The dimming comes from ${arcseconds.toFixed(0)} arcseconds or more away, in direction ${direction.toFixed(0)}\u00b0 (0 is north, 90 is east).
    ${list.some((n) => n.suspect) ? "A neighbour lies that way:" : list.length ? "No neighbour bright enough lies that way:" : "No neighbour is bright enough to make this dip."}</p>
    ${rows ? `<div class="scroll"><table><thead><tr><th>Neighbour</th><th>Direction</th><th>Distance</th><th>Its light compared with ours</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : ""}`;
}
$("checkBox").hidden = !app;
if (app) $("answerNumber").textContent = "4";
$("check").addEventListener("click", async () => {
  $("check").disabled = true;
  try { await runCheck(); }
  catch (error) { $("checkResult").textContent = `That did not work. ${error.message || error}`; }
  finally { $("check").disabled = state.star.full ? !state.judged.found : !state.star.tic; }
});

// ------------------------------------------------------------ open any star (only in the app)
const opened = new Map();  // name -> star
let foundStar = null;

function huntStatus(words) {
  $("huntStatus").hidden = false;
  $("huntStatus").textContent = words;
}
function huntBusy(busy) {
  for (const id of ["tic", "open", "recordings", "star"]) $(id).disabled = busy;
}
async function fetchRecording(recording) {
  huntStatus(`Getting the recording from sector ${recording.sector}`);
  const star = await openRecording(foundStar, recording);
  if (!opened.has(star.name)) {
    let box = $("openedStars");
    if (!box) {
      box = Object.assign(document.createElement("optgroup"), { id: "openedStars", label: "Opened from NASA" });
      $("star").prepend(box);
    }
    box.append(new Option(star.name));
  }
  opened.set(star.name, star);
  $("star").value = star.name;
  chooseStar(star.name);
  const size = star.starRadius ? `${star.starRadius.toFixed(2)} times as wide as our Sun` : "of unknown width";
  const warmth = star.temperature ? `, ${Math.round(star.temperature)} degrees (Kelvin)` : "";
  huntStatus(`${star.name} is open below: ${size}${warmth}. ${foundStar.recordings.length === 1 ? "This is its only recording." : `It has ${foundStar.recordings.length} recordings.`}${foundStar.facts ? "" : " NASA's star catalogue is slow right now, so one of the fake tests cannot run."}`);
}
async function openStar(tic) {
  huntBusy(true);
  $("recordingBox").hidden = true;
  huntStatus(`Asking NASA about TIC ${tic}`);
  try {
    const found = await findStar(tic);
    if (found.facts === null) return huntStatus(`NASA's catalogue has no star with the number ${tic}.`);
    if (!found.recordings.length) return huntStatus(found.facts === undefined ? `Found no recordings of TIC ${tic}. NASA's star catalogue is too slow right now to say if this star exists.` : `TIC ${tic} is a real star, but TESS never made a 2-minute recording of it. Try another one.`);
    foundStar = found;
    $("recordings").replaceChildren(...found.recordings.map((r, i) => new Option(`Sector ${r.sector}`, i)));
    await fetchRecording(found.recordings[0]);
    $("recordingBox").hidden = found.recordings.length < 2;
  } catch (error) {
    huntStatus(`That did not work. ${error.message || error}`);
  } finally { huntBusy(false); }
}
$("huntBox").hidden = !app;
$("huntForm").addEventListener("submit", (event) => {
  event.preventDefault();
  const tic = $("tic").value.replace(/^\s*TIC\s*/i, "").trim();
  if (!/^\d{1,11}$/.test(tic)) return huntStatus("A TIC number has only digits, like 307210830.");
  openStar(Number(tic));
});
$("recordings").addEventListener("change", async () => {
  huntBusy(true);
  try { await fetchRecording(foundStar.recordings[$("recordings").value]); }
  catch (error) { huntStatus(`That did not work. ${error.message || error}`); }
  finally { huntBusy(false); }
});

new ResizeObserver(() => { drawRecording(); drawZoom(); drawFolded(); drawSpectrum(); }).observe(document.querySelector("main"));
chooseStar("WASP-18");
