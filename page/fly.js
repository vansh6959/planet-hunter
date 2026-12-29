// Moves the planet and the camera, and draws the real dip below. The 3D drawing is in space.js.

// ------------------------------------------------------------ CHANGE THESE
const SECONDS_PER_ORBIT = 24;     // how fast the planet goes round
const SECONDS_PER_CROSSING = 12;  // how slowly it crosses in "Watch it cross"
const FLIGHT_SECONDS = 5;
const DRIFT = 0.1;                // how fast the camera circles in "Visit the planet"
// The made-up part. kind: 0 = gas giant, 1 = rock, 2 = hazy. Colours are red, green, blue from 0 to 1.
const LOOKS = {
  "WASP-18 b": { kind: 0, dark: [.24, .10, .10], light: [.80, .48, .34], seed: 1, words: "a dark, glowing gas giant" },
  "WASP-121 b": { kind: 0, dark: [.16, .12, .24], light: [.62, .50, .72], seed: 5, words: "a pink striped gas giant" },
  "HD 209458 b": { kind: 0, dark: [.10, .20, .42], light: [.62, .76, .92], seed: 9, words: "a blue banded gas giant" },
  "WASP-126 b": { kind: 0, dark: [.42, .27, .15], light: [.93, .82, .62], seed: 13, words: "a cream and brown gas giant" },
  "LHS 3844 b": { kind: 1, dark: [.07, .06, .06], light: [.36, .31, .28], seed: 3, words: "a dark, bare, cracked rock" },
  "pi Men c": { kind: 2, dark: [.16, .42, .48], light: [.72, .88, .88], seed: 7, words: "a hazy blue-green world" },
};

const $ = (id) => document.getElementById(id);
const JUPITER_IN_EARTHS = 11.21;
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const drawSpace = openSpace($("view"));
const state = { world: null, mode: "overview", hours: 0, playing: !calm, flight: 1, yaw: 0, pitch: 0, far: 1, seconds: 0 };

// ------------------------------------------------------------ small vector maths
const add = (a, b, k = 1) => a.map((v, i) => v + b[i] * k);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = Math.hypot(...a); return a.map((v) => v / l); };

// ------------------------------------------------------------ where things are
// The telescope looks from far away along the third direction. At hours = 0 the planet is
// exactly between us and the star, passing "crossing" star radii above the middle.
function planetPlace(world, hours) {
  const angle = hours / 24 / world.orbitDays * 2 * Math.PI, a = world.distanceInStars;
  const lift = world.crossing, reach = Math.sqrt(a * a - lift * lift);
  return [a * Math.sin(angle), lift * Math.cos(angle), reach * Math.cos(angle)];
}
function orbitTop(world) {
  const a = world.distanceInStars, lift = world.crossing;
  return [0, Math.sqrt(a * a - lift * lift) / a, -lift / a];
}
function timeRange() {  // "Watch it cross" only plays the hours around the dip
  const half = state.world.orbitDays * 12;
  if (state.mode !== "tess") return [-half, half];
  const view = Math.min(-state.world.curve[0][0], half);
  return [-view, view];
}

function camera(planet) {
  const { world, mode, yaw, pitch } = state;
  let target = [0, 0, 0], forward = [0, 0, 1], zoom = 0.5, far = state.far;
  const top = orbitTop(world);
  if (mode === "tess") zoom = 1.7 / (world.distanceInStars * 12);
  if (mode === "visit") { target = planet; forward = unit(planet); }
  if (state.flight < 1) far *= Math.exp((1 - state.flight) ** 2 * 7);  // start 1000 times further out
  const base = mode === "tess" ? [0, 1, 0] : top;
  const side = unit(cross(base, forward)), front = cross(side, base);
  const flat = add(front.map((v) => v * Math.cos(yaw)), side, Math.sin(yaw));
  const direction = add(flat.map((v) => v * Math.cos(pitch)), base, Math.sin(pitch));
  const eye = add(target, direction, far);
  const ahead = direction.map((v) => -v), right = unit(cross(ahead, base));
  return { eye, ahead, right, up: cross(right, ahead), zoom };
}

function setMode(mode) {
  state.mode = mode;
  const { distanceInStars: a, planetInStars: k } = state.world;
  [state.yaw, state.pitch, state.far] = {
    overview: [0.5, 0.42, a * 2.9],
    tess: [0, 0, a * 12],
    visit: [2.1, 0.1, k * 5],    // start on the sunny side, then drift round (see tick)
  }[mode];
  const [from, to] = timeRange();
  state.hours = mode === "tess" ? from : Math.min(Math.max(state.hours, from), to);
  for (const button of document.querySelectorAll("[data-mode]")) button.setAttribute("aria-pressed", button.dataset.mode === mode);
  $("where").textContent = {
    overview: "True sizes and distance. The grey line is only a guide",
    tess: "Seen from TESS's direction. TESS itself only sees one blurry dot",
    visit: `Next to ${state.world.planet}`,
  }[mode];
  draw();
}

// ------------------------------------------------------------ drawing
function starColour(kelvin) {  // hot stars are bluish white, cool stars are orange
  const t = kelvin / 100, clamp = (v) => Math.min(Math.max(v / 255, 0), 1);
  return [t <= 66 ? 1 : clamp(329.7 * (t - 60) ** -0.1332), clamp(99.47 * Math.log(t) - 161.12), clamp(138.52 * Math.log(t - 10) - 305.04)];
}
function draw() {
  const { world } = state;
  if (!world) return;
  const place = planetPlace(world, state.hours), view = camera(place), look = LOOKS[world.planet];
  const heat = glowAmount(world);
  drawSpace?.({
    eye: view.eye, ahead: view.ahead, right: view.right, up: view.up, zoom: view.zoom,
    planet: place, planetSize: world.planetInStars, orbitTop: orbitTop(world), orbitSize: world.distanceInStars,
    starColour: starColour(world.starTemperature), dark: look.dark, light: look.light,
    glow: [heat, heat * heat * .45, heat ** 3 * .15], kind: look.kind, seed: look.seed,
    time: state.seconds, ring: state.mode === "overview" ? 1 : 0,
  });
  pointAtPlanet(place, view);
  const [from, to] = timeRange();
  $("clock").value = (state.hours - from) / (to - from) * 1000;
  const sign = state.hours < 0 ? "before" : "after";
  $("clockText").textContent = `${Math.abs(state.hours).toFixed(1)} hours ${sign} the middle of the dip`;
  drawCurve();
  describe(place);
}
function pointAtPlanet(place, view) {  // a small ring, because at true size planets are easy to lose
  const label = $("pointer"), canvas = $("view");
  const away = add(place, view.eye, -1), depth = dot(away, view.ahead);
  const scale = canvas.clientHeight / 2 / view.zoom / depth;
  const x = canvas.clientWidth / 2 + dot(away, view.right) * scale, y = canvas.clientHeight / 2 - dot(away, view.up) * scale;
  const toStar = add([0, 0, 0], view.eye, -1), starDepth = dot(toStar, view.ahead);
  const ray = unit(away), near = add(view.eye, ray, dot(toStar, ray));
  const hidden = depth > starDepth && Math.hypot(...near) < 1;
  const show = depth > 0 && !hidden && state.mode === "overview" && state.world.planetInStars * scale < 14
    && x > 0 && y > 0 && x < canvas.clientWidth && y < canvas.clientHeight;
  label.style.visibility = show ? "visible" : "hidden";
  label.textContent = state.world.planet;
  label.style.transform = `translate(${x - 8}px, ${y - 8}px)`;
}
function curveAt(hours) {  // real brightness change at this moment, or null outside the graph
  const { curve } = state.world;
  if (hours < curve[0][0] || hours > curve[curve.length - 1][0]) return null;
  const i = Math.max(curve.findIndex(([h]) => h >= hours), 1), [h0, v0] = curve[i - 1], [h1, v1] = curve[i];
  return v0 + (v1 - v0) * (hours - h0) / (h1 - h0);
}
function drawCurve() {
  const canvas = $("curve"), { curve } = state.world, sharp = window.devicePixelRatio || 1;
  const width = canvas.clientWidth, height = canvas.clientHeight;
  canvas.width = width * sharp;
  canvas.height = height * sharp;
  const pen = canvas.getContext("2d");
  pen.scale(sharp, sharp);
  const view = -curve[0][0], values = curve.map(([, v]) => v);
  const low = Math.min(...values), high = Math.max(...values), room = (high - low) * .12;
  const x = (h) => 66 + (h + view) / (2 * view) * (width - 78);
  const y = (v) => 10 + (high + room - v) / (high - low + 2 * room) * (height - 52);
  const minus = (v) => String(v).replace("-", "\u2212");
  pen.font = "13px system-ui, 'Segoe UI', sans-serif";
  pen.fillStyle = "#a8a8a8";
  pen.strokeStyle = "#2a2a2a";
  pen.textAlign = "right";
  pen.textBaseline = "middle";
  const rough = (high - low) / 3, power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((m) => m * power).find((s) => s >= rough);
  for (let n = Math.ceil((low - room) / step); n * step <= high + room; n++) {
    pen.beginPath(); pen.moveTo(66, y(n * step)); pen.lineTo(width - 12, y(n * step)); pen.stroke();
    pen.fillText(minus(+(n * step).toPrecision(2)), 58, y(n * step));
  }
  pen.textAlign = "center";
  pen.textBaseline = "top";
  for (const h of [-1, -.5, 0, .5, 1]) pen.fillText(minus(+(h * Math.floor(view)).toFixed(1)), x(h * Math.floor(view)), height - 36);
  pen.fillText("Hours from the middle of the dip", 66 + (width - 78) / 2, height - 17);
  pen.save();
  pen.translate(2, height / 2 - 16); pen.rotate(-Math.PI / 2); pen.fillText("Brightness change (%)", 0, 0);
  pen.restore();
  pen.fillStyle = "#e76624";
  for (const [h, v] of curve) { pen.beginPath(); pen.arc(x(h), y(v), 4, 0, 7); pen.fill(); }
  const now = curveAt(state.hours);
  if (now === null) return;
  pen.strokeStyle = pen.fillStyle = "#efefef";
  pen.lineWidth = 1.5;
  pen.beginPath(); pen.moveTo(x(state.hours), 10); pen.lineTo(x(state.hours), height - 42); pen.stroke();
  pen.beginPath(); pen.arc(x(state.hours), y(now), 6, 0, 7); pen.fill();
}
function describe(place) {
  const { world } = state, miss = Math.hypot(place[0], place[1]), k = world.planetInStars;
  let text;
  if (miss > 1 + k) text = "<b>Beside the star.</b> TESS sees normal brightness.";
  else if (place[2] < 0) text = "<b>Behind the star.</b> The star blocks the planet, so there is no big dip.";
  else if (miss > 1 - k) text = "<b>On the edge.</b> Only part of the planet is in front of the star, so the dots are on the slope of the U.";
  else text = `<b>In front of the star.</b> At its deepest, it blocks about ${(world.depth * 100).toFixed(world.depth < .001 ? 3 : 2)}% of the light.`;
  if ($("status").innerHTML !== text) $("status").innerHTML = text;
}

// ------------------------------------------------------------ facts
function planetHeat(world) { return world.starTemperature * Math.sqrt(1 / (2 * world.distanceInStars)); }
function glowAmount(world) {  // 0 = no visible glow, 1 = glowing brightly
  return Math.min(Math.max((planetHeat(world) - 1200) / 1500, 0), 1);
}
function showFacts() {
  const { world } = state, list = (rows) => rows.map(([a, b]) => `<dt>${a}</dt><dd>${b}</dd>`).join("");
  const earths = world.planetJupiters * JUPITER_IN_EARTHS;
  const width = world.planetJupiters > .5 ? `${world.planetJupiters.toFixed(2)} times Jupiter's` : `${earths.toFixed(1)} times Earth's`;
  $("measured").innerHTML = list([
    ["One year there", world.orbitDays < 2 ? `${(world.orbitDays * 24).toFixed(1)} hours` : `${world.orbitDays.toFixed(2)} days`],
    ["Planet's width", `${width} (likely about 5% too big)`],
    ["Dips we stacked", world.dips],
  ]);
  $("published").innerHTML = list([
    ["Distance from us", `${Math.round(world.lightYears)} light years`],
    ["Star's width", `${world.starRadius.toFixed(2)} times the Sun's`],
    ["Star's temperature", `${Math.round((world.starTemperature - 273) / 10) * 10} \u00b0C`],
    ["Star's weight and tilt of the orbit", "used to place the planet"],
  ]);
  $("invented").textContent = `Everything about how the planet looks. We drew ${LOOKS[world.planet].words}, but nobody has a photo of it. `
    + `We estimate it is very roughly ${Math.round((planetHeat(world) - 273) / 100) * 100} \u00b0C there${glowAmount(world) ? ", so we made the side facing the star glow a little" : ""}. `
    + "The spots on the star, the background stars and which way round the planet travels are made up too.";
}

// ------------------------------------------------------------ controls
function choose(name) {
  state.world = PLANETS.find((p) => p.star === name) || PLANETS[0];
  $("planet").value = state.world.star;
  state.hours = -state.world.orbitDays * 24 * .3;
  showFacts();
  fly();
}
function fly() {
  setMode("overview");
  state.flight = calm ? 1 : 0;
}
for (const world of PLANETS) $("planet").append(new Option(world.planet, world.star));
$("planet").addEventListener("change", () => choose($("planet").value));
$("fly").addEventListener("click", fly);
for (const button of document.querySelectorAll("[data-mode]")) {
  button.addEventListener("click", () => { state.flight = 1; setMode(button.dataset.mode); });
}
function setPlaying(playing) {
  state.playing = playing;
  $("play").textContent = playing ? "Pause" : "Play";
}
$("play").addEventListener("click", () => setPlaying(!state.playing));
$("clock").addEventListener("input", () => {
  const [from, to] = timeRange();
  state.hours = from + $("clock").value / 1000 * (to - from);
  setPlaying(false);
  draw();
});

let grab = null;
$("view").addEventListener("pointerdown", (event) => {
  grab = [event.clientX, event.clientY];
  $("view").setPointerCapture(event.pointerId);
});
$("view").addEventListener("pointermove", (event) => {
  if (!grab) return;
  state.yaw -= (event.clientX - grab[0]) * .006;
  state.pitch = Math.min(Math.max(state.pitch + (event.clientY - grab[1]) * .006, -1.5), 1.5);
  grab = [event.clientX, event.clientY];
  draw();
});
for (const end of ["pointerup", "pointercancel"]) $("view").addEventListener(end, () => { grab = null; });
$("view").addEventListener("wheel", (event) => {
  event.preventDefault();
  const { distanceInStars: a, planetInStars: k } = state.world;
  const [near, far] = { overview: [1.6, a * 12], tess: [a * 4, a * 40], visit: [k * 1.6, a * .6] }[state.mode];
  state.far = Math.min(Math.max(state.far * Math.exp(event.deltaY * .001), near), far);
  draw();
}, { passive: false });
addEventListener("hashchange", () => choose(decodeURIComponent(location.hash.slice(1))));
new ResizeObserver(draw).observe($("view"));

let before = 0;
function tick(now) {
  const passed = Math.min((now - before) / 1000, .1);
  before = now;
  if (state.playing || state.flight < 1) {
    state.flight = Math.min(state.flight + passed / FLIGHT_SECONDS, 1);
    if (state.playing) {
      const [from, to] = timeRange();
      state.hours += passed / (state.mode === "tess" ? SECONDS_PER_CROSSING : SECONDS_PER_ORBIT) * (to - from);
      if (state.hours > to) state.hours = from;
      state.seconds += passed;
      if (state.mode === "visit" && !grab) state.yaw -= passed * DRIFT;
    }
    draw();
  }
  requestAnimationFrame(tick);
}
setPlaying(state.playing);
choose(decodeURIComponent(location.hash.slice(1)));
if (!drawSpace) $("where").textContent = "This browser cannot draw 3D (it needs WebGL 2)";
requestAnimationFrame(tick);
