// Builds the app without leaving this computer's folder names (and username) inside it.
//
//   npm run build       only the app
//   npm run installer   the app, plus one installer file to share

const { spawnSync } = require("node:child_process");
const { readFileSync, readdirSync, copyFileSync, mkdirSync } = require("node:fs");
const { homedir, userInfo } = require("node:os");
const { join } = require("node:path");

const APP = join(__dirname, "src-tauri", "target", "release", "planet-hunter.exe");
const BUNDLES = join(__dirname, "src-tauri", "target", "release", "bundle", "nsis");
const SHARE = join(__dirname, "installer");
const installer = process.argv.includes("installer");

// Rust writes the paths of its source files into the app, for error messages. Shorten them.
const flags = [`--remap-path-prefix=${homedir()}=home`, `--remap-path-prefix=${__dirname}=planet-hunter`];
const built = spawnSync("npx", ["tauri", "build", ...(installer ? ["--bundles", "nsis"] : ["--no-bundle"])], {
  cwd: __dirname, stdio: "inherit", shell: true,
  env: { ...process.env, CARGO_ENCODED_RUSTFLAGS: flags.join("\x1f") },
});
if (built.status !== 0) process.exit(built.status ?? 1);

const inside = readFileSync(APP).toString("latin1").toLowerCase(), name = userInfo().username.toLowerCase();
for (const form of [name, [...name].join("\0")]) {  // Windows also stores text with a zero after every letter
  const at = inside.indexOf(form);
  if (at >= 0) {
    console.error(`STOP: the app still contains your username: ${JSON.stringify(inside.slice(Math.max(0, at - 30), at + 60))}`);
    process.exit(1);
  }
}
console.log("No username inside the app.");

if (installer) {
  const { version } = JSON.parse(readFileSync(join(__dirname, "src-tauri", "tauri.conf.json"), "utf8"));
  const file = readdirSync(BUNDLES).find((f) => f.includes(`_${version}_`) && f.endsWith("-setup.exe"));
  mkdirSync(SHARE, { recursive: true });
  copyFileSync(join(BUNDLES, file), join(SHARE, "Planet Hunter Setup.exe"));
  console.log(`Installer: ${join(SHARE, "Planet Hunter Setup.exe")}`);
}
