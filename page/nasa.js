// Opens any star's recording from NASA. Only works in the app, because a web page may not
// fetch files from another site. The app's small helper for that is src-tauri/src/main.rs.

const app = window.__TAURI__?.core;  // missing when the page is open in a normal browser
const SECONDS_BETWEEN_TRIES = 2;

async function askApp(command, details) {  // NASA's archive sometimes stumbles, so try twice
  try { return await app.invoke(command, details); }
  catch {
    await new Promise((done) => setTimeout(done, SECONDS_BETWEEN_TRIES * 1000));
    return app.invoke(command, details);
  }
}
async function askCatalogue(service, params) {
  const answer = JSON.parse(await askApp("ask_catalogue", {
    question: JSON.stringify({ service, format: "json", pagesize: 2000, page: 1, params }),
  }));
  if (!Array.isArray(answer.data)) throw new Error("NASA's catalogue sent an answer without data");
  return answer.data;
}

async function starFacts(tic) {
  const [facts] = await askCatalogue("Mast.Catalogs.Filtered.Tic", {
    columns: "ID,ra,dec,Tmag,rad,mass,Teff,d", filters: [{ paramName: "ID", values: [String(tic)] }],
  });
  return facts;
}
async function starRecordings(tic) {  // newest first
  const rows = await askCatalogue("Mast.Caom.Filtered", {
    columns: "target_name,sequence_number,dataURL",
    filters: [
      { paramName: "obs_collection", values: ["TESS"] },
      { paramName: "dataproduct_type", values: ["timeseries"] },
      { paramName: "target_name", values: [String(tic)] },
    ],
  });
  const bySector = new Map();
  for (const row of rows) {
    if (row.dataURL?.endsWith("-s_lc.fits")) bySector.set(row.sequence_number, row.dataURL.split("/").pop());
  }
  return [...bySector].map(([sector, file]) => ({ sector, file })).sort((a, b) => b.sector - a.sector);
}
async function starPlanets(tic) {
  const [confirmed, candidates] = (await Promise.all([false, true].map((c) => askApp("listed_planets", { tic, candidates: c })))).map((text) => JSON.parse(text));
  const words = { CP: "confirmed", KP: "confirmed", PC: "candidate", APC: "doubtful candidate", FP: "false alarm", FA: "false alarm" };
  return {
    planets: confirmed.filter((p) => p.pl_orbper).map((p) => ({ full: p.pl_name, orbit: p.pl_orbper, radius: p.pl_radj })),
    candidates: candidates.map((c) => ({ name: `TOI-${c.toi}`, orbit: c.pl_orbper, earths: c.pl_rade, status: words[c.tfopwg_disp] || "not judged yet" })),
  };
}
const nearbyStars = (sky) => askCatalogue("Mast.Catalogs.Tic.Cone", { ra: sky.ra, dec: sky.dec, radius: 0.035 });

// ------------------------------------------------------------ reading NASA's file format (FITS)
// A FITS file is a text header of 80-letter lines, then the numbers, then the next header.
function readHeader(bytes, start) {
  const header = {};
  for (let at = start; at < bytes.length; at += 80) {
    const line = String.fromCharCode(...bytes.subarray(at, at + 80));
    const key = line.slice(0, 8).trim();
    if (key === "END") return { header, end: start + Math.ceil((at + 80 - start) / 2880) * 2880 };
    if (line.slice(8, 10) !== "= ") continue;
    const text = line.slice(10).match(/^\s*'((?:[^']|'')*)'/);
    const plain = line.slice(10).split("/")[0].trim();
    header[key] = text ? text[1].trimEnd() : plain === "T" ? true : plain === "F" ? false : plain === "" ? null : Number(plain);
  }
  throw new Error("The recording is cut off");
}
const BYTES = { L: 1, X: 1 / 8, B: 1, I: 2, J: 4, K: 8, A: 1, E: 4, D: 8 };
const READERS = { D: "getFloat64", E: "getFloat32", J: "getInt32", I: "getInt16" };

function readTable(bytes, at, header, wanted) {
  const view = new DataView(bytes.buffer, bytes.byteOffset), rows = header.NAXIS2, table = {};
  let offset = 0;
  for (let field = 1; field <= header.TFIELDS; field++) {
    const [, count, kind] = header[`TFORM${field}`].match(/^(\d*)([A-Z])/), name = header[`TTYPE${field}`];
    if (wanted.includes(name)) {
      const read = READERS[kind];
      if (!read) throw new Error(`Cannot read the column ${name}`);
      table[name] = Float64Array.from({ length: rows }, (_, row) => view[read](at + row * header.NAXIS1 + offset, false));
    }
    offset += Math.ceil((count === "" ? 1 : +count) * BYTES[kind]);
  }
  for (const name of wanted) if (!table[name]) throw new Error(`The recording has no ${name}`);
  return table;
}

function readRecording(buffer) {
  const bytes = new Uint8Array(buffer);
  const first = readHeader(bytes, 0), second = readHeader(bytes, first.end);
  const table = readTable(bytes, second.end, second.header, ["TIME", "PDCSAP_FLUX", "SAP_FLUX", "SAP_BKG", "MOM_CENTR1", "MOM_CENTR2", "QUALITY"]);
  const third = readHeader(bytes, second.end + Math.ceil(second.header.NAXIS1 * second.header.NAXIS2 / 2880) * 2880);
  const good = (_, i) => table.QUALITY[i] === 0 && Number.isFinite(table.TIME[i]) && Number.isFinite(table.PDCSAP_FLUX[i]);
  const column = (name) => table[name].filter(good);
  const time = column("TIME"), flux = column("PDCSAP_FLUX"), normal = median(flux);
  if (time.length < 1000) throw new Error("This recording has too few usable readings");
  const { header: map } = third;
  return {
    sector: first.header.SECTOR, start: time[0], length: time[time.length - 1] - time[0],
    radius: first.header.RADIUS, warmth: first.header.TEFF,
    time, raw: flux.map((v) => v / normal - 1),
    // For the fake-checker: the uncleaned light, the background, and where the light sits on the camera.
    full: { time, light: column("SAP_FLUX"), background: column("SAP_BKG"), across: column("MOM_CENTR1"), up: column("MOM_CENTR2") },
    sky: {
      ra: first.header.RA_OBJ, dec: first.header.DEC_OBJ,
      // Degrees east and north for one pixel across, and for one pixel up.
      east: [map.CDELT1 * map.PC1_1, map.CDELT1 * map.PC1_2], north: [map.CDELT2 * map.PC2_1, map.CDELT2 * map.PC2_2],
    },
  };
}

async function openRecording(found, recording) {
  const star = readRecording(await askApp("get_recording", { name: recording.file }));
  return {
    ...star, name: `TIC ${found.tic}, sector ${recording.sector}`, tic: found.tic, sector: recording.sector,
    starRadius: found.facts?.rad || star.radius || null, mass: found.facts?.mass || null, temperature: found.facts?.Teff || star.warmth || null,
    planets: found.listed?.planets || [], candidates: found.listed?.candidates || [], listFailed: !found.listed,
    flat: removeSlowWaves(star.time, star.raw.map((v) => 1 + v)).map((v) => v - 1),
  };
}
// The star's facts and the planet lists are nice to have, so a slow NASA server may not hold up the hunt.
const PATIENCE_SECONDS = 10;
const inTime = (promise) => Promise.race([
  promise.catch(() => undefined),
  new Promise((done) => setTimeout(done, PATIENCE_SECONDS * 1000)),
]);
async function findStar(tic) {
  const found = { tic, facts: undefined, listed: undefined };  // undefined = NASA did not answer (yet)
  const facts = starFacts(tic).then((answer) => { found.facts = answer || null; });  // null = no such star
  const listed = starPlanets(tic).then((answer) => { found.listed = answer; });
  [found.recordings] = await Promise.all([starRecordings(tic), inTime(facts), inTime(listed)]);
  return found;
}
