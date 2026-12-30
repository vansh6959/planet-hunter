// Graph drawing shared by index.html and hide.html.

const BLUE = "#338ced", ORANGE = "#e76624", INK = "#efefef", SOFT = "#a8a8a8", GRID = "#2a2a2a";
const MARGIN = { left: 58, right: 12, top: 10, bottom: 40 };
const $ = (id) => document.getElementById(id);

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
  for (const [v, words] of options.yTicks || niceSteps(y0, y1, 5).map((step) => [step, tidy(step)])) {
    pen.beginPath(); pen.moveTo(MARGIN.left, graph.y(v)); pen.lineTo(right, graph.y(v)); pen.stroke();
    pen.fillText(words, MARGIN.left - 8, graph.y(v));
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

// Marks for a brightness axis: "normal" at zero, and percent everywhere else.
const brightnessMarks = (low, high) => niceSteps(low, high, 5).map((v) => [v, v === 0 ? "normal" : `${tidy(v)}%`]);

// A dashed level line with its name written on it.
function namedLine(graph, value, name) {
  const { pen } = graph, y = graph.y(value);
  pen.strokeStyle = INK;
  pen.setLineDash([6, 5]);
  pen.beginPath(); pen.moveTo(MARGIN.left, y); pen.lineTo(graph.right, y); pen.stroke();
  pen.setLineDash([]);
  nameTag(graph, name, graph.right - pen.measureText(name).width / 2 - 10, y + 13);
}
function nameTag(graph, name, px, py) {
  const { pen } = graph, half = pen.measureText(name).width / 2 + 6;
  pen.fillStyle = "#191919";
  pen.fillRect(px - half, py - 9, 2 * half, 18);
  pen.fillStyle = INK;
  pen.textAlign = "center";
  pen.textBaseline = "middle";
  pen.fillText(name, px, py);
}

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
