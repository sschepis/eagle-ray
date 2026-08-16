#!/usr/bin/env node
import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const REGISTRIES_DIR = path.join(ROOT, 'registries');
const CORE_DIR = path.join(ROOT, 'src', 'core');
const TEMPLATES_DIR = path.join(import.meta.dirname, 'ray-templates');
const COMPONENTS_DIR = path.join(ROOT, 'components');
const MANIFEST_PATH = path.join(COMPONENTS_DIR, 'manifest.json');

const USAGE = 'usage: node tools/ray.mjs <command> [args]';

const COMMANDS = {
  help: 'show this help',
  lint: 'validate a DeviceSpec against the schema',
  registries: 'parse every registries/*.json and show key counts',
  golden: 'run the golden regression suite',
  scaffold: 'generate a component folder from templates and register it',
  convert: 'migrate a legacy save to DeviceSpec JSON',
  preset: 'deep-diff two DeviceSpec JSON files',
  export: 'export geometry as STL/3MF from a DeviceSpec (--single: whole craft as one STL)',
  'fit-engine': "size a KENODYNE to the drone's power needs (--apply writes it into the spec)",
  simulate: 'run a static operating-point report from a DeviceSpec',
  optimize: 'optimize a spec (not wired yet)',
};

function kebabCase(name) {
  return String(name)
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase();
}

function fmtPath(p) {
  if (Array.isArray(p)) {
    return p
      .map((seg, i) =>
        typeof seg === 'number' ? `[${seg}]` : i === 0 ? seg : `.${seg}`,
      )
      .join('');
  }
  return String(p ?? '');
}

async function loadSpec() {
  try {
    return await import('../src/core/spec.js');
  } catch {
    console.log('src/core/spec.js not built yet');
    return null;
  }
}

async function cmdHelp() {
  console.log('ray — Eagle Ray build tool');
  console.log();
  console.log(`usage: node tools/ray.mjs <command> [args]`);
  console.log();
  console.log('commands:');
  const width = Math.max(...Object.keys(COMMANDS).map((k) => k.length));
  for (const [name, desc] of Object.entries(COMMANDS)) {
    console.log(`  ${name.padEnd(width)}  ${desc}`);
  }
}

async function cmdLint(specPath) {
  if (!specPath) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  const mod = await loadSpec();
  if (!mod) {
    process.exitCode = 1;
    return;
  }
  if (typeof mod.validate !== 'function') {
    console.log('src/core/spec.js has no validate() export');
    process.exitCode = 1;
    return;
  }
  let spec;
  try {
    spec = JSON.parse(await readFile(specPath, 'utf8'));
  } catch (e) {
    console.log(`lint: cannot read ${specPath}: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const result = mod.validate(spec);
  const errors = Array.isArray(result) ? result : (result?.errors ?? []);
  if (errors.length > 0) {
    for (const e of errors) {
      if (typeof e === 'string') {
        console.log(e);
        continue;
      }
      const p = fmtPath(e?.path);
      const m = e?.message ?? String(e);
      console.log(p ? `${p}: ${m}` : m);
    }
    process.exitCode = 1;
    return;
  }
  let n = 0;
  if (typeof mod.SCHEMA === 'object' && mod.SCHEMA?.groups) {
    for (const group of Object.values(mod.SCHEMA.groups)) n += Array.isArray(group) ? group.length : 0;
  }
  console.log(`spec OK (${n} params)`);
}

async function cmdRegistries() {
  let files;
  try {
    files = (await readdir(REGISTRIES_DIR)).filter((f) => f.endsWith('.json')).sort();
  } catch {
    files = [];
  }
  if (files.length === 0) {
    console.log('no registries yet');
    return;
  }
  let failed = false;
  for (const file of files) {
    try {
      const data = JSON.parse(await readFile(path.join(REGISTRIES_DIR, file), 'utf8'));
      const counts = Object.entries(data).map(([k, v]) => {
        let n;
        if (Array.isArray(v)) n = v.length;
        else if (v && typeof v === 'object') n = Object.keys(v).length;
        else n = 1;
        return `${k}=${n}`;
      });
      console.log(`${file} → ${counts.join(', ')}`);
    } catch (e) {
      console.log(`${file} → parse error: ${e.message}`);
      failed = true;
    }
  }
  if (failed) process.exitCode = 1;
  if (args.includes('--emit')) {
    try {
      const emitted = await emitRegistries(files);
      console.log(`registries emitted → ${emitted}`);
    } catch (e) {
      console.log(`registries emit failed: ${e.message}`);
      process.exitCode = 1;
    }
  }
}

// Regenerate the src/core/registries-data/* modules from the JSON files. The app
// imports the generated ES modules (one per registry, plus a barrel) so the
// registries also work on plain static hosting (native browsers can't import
// .json modules).
async function emitRegistries(files) {
  const varOf = (f) => f.replace(/\.json$/, '').replace(/[^a-z0-9]/gi, '_') + 'Data';
  const subdir = path.join(CORE_DIR, 'registries-data');
  await mkdir(subdir, { recursive: true });
  const header = '// GENERATED by `ray registries --emit` — do not edit by hand. Source: registries/*.json\n';
  const barrel = ['// GENERATED by `ray registries --emit` — do not edit by hand. Source: registries/*.json',
    '// The JSON files stay canonical; these modules exist so browsers without JSON-module',
    '// support (plain static hosting) can still load the registries. One module per registry.\n'];
  for (const file of files) {
    const data = await readFile(path.join(REGISTRIES_DIR, file), 'utf8');
    const name = file.replace(/\.json$/, '');
    await writeFile(path.join(subdir, name + '.js'), header + `export const ${varOf(file)} = ${data};\n`);
    barrel.push(`export { ${varOf(file)} } from './registries-data/${name}.js';`);
  }
  const out = path.join(CORE_DIR, 'registries-data.js');
  await writeFile(out, barrel.join('\n') + '\n');
  return out;
}

async function cmdGolden(args) {
  let mod = null;
  try {
    mod = await import('./goldens.mjs');
  } catch {
    mod = null;
  }
  if (!mod || typeof mod.run !== 'function') {
    console.log('goldens.mjs not wired for import yet');
    process.exitCode = 1;
    return;
  }
  try {
    process.exitCode = await mod.run(args);
  } catch (e) {
    console.log(`golden: ${e.message}`);
    process.exitCode = 1;
  }
}

async function cmdScaffold(rawName) {
  if (!rawName) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  const name = kebabCase(rawName);
  if (!name) {
    console.log('scaffold: invalid component name');
    process.exitCode = 1;
    return;
  }
  const dir = path.join(COMPONENTS_DIR, name);
  if (existsSync(dir)) {
    console.log(`scaffold: ${name} already exists`);
    process.exitCode = 1;
    return;
  }
  let tplFiles;
  try {
    tplFiles = (await readdir(TEMPLATES_DIR)).sort();
  } catch {
    console.log('scaffold: tools/ray-templates/ missing');
    process.exitCode = 1;
    return;
  }
  await mkdir(dir, { recursive: true });
  const created = [];
  for (const file of tplFiles) {
    const content = (await readFile(path.join(TEMPLATES_DIR, file), 'utf8')).replaceAll(
      '{{NAME}}',
      name,
    );
    const out = path.join(dir, file);
    await writeFile(out, content);
    created.push(out);
  }
  let manifest;
  if (existsSync(MANIFEST_PATH)) {
    try {
      manifest = JSON.parse(await readFile(MANIFEST_PATH, 'utf8'));
    } catch (e) {
      console.log(`scaffold: cannot parse components/manifest.json: ${e.message}`);
      process.exitCode = 1;
      return;
    }
    if (!Array.isArray(manifest.components)) manifest.components = [];
  } else {
    manifest = { version: 1, components: [] };
  }
  if (!manifest.components.includes(name)) {
    manifest.components.push(name);
    await mkdir(COMPONENTS_DIR, { recursive: true });
    await writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n');
    console.log(`registered ${name} in components/manifest.json`);
  }
  for (const f of created) {
    console.log(path.relative(process.cwd(), f));
  }
}

async function cmdConvert(legacyPath) {
  if (!legacyPath) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  const mod = await loadSpec();
  if (!mod) {
    process.exitCode = 1;
    return;
  }
  if (typeof mod.migrate !== 'function') {
    console.log('src/core/spec.js has no migrate() export');
    process.exitCode = 1;
    return;
  }
  let legacy;
  try {
    legacy = JSON.parse(await readFile(legacyPath, 'utf8'));
  } catch (e) {
    console.log(`convert: cannot read ${legacyPath}: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const out = await mod.migrate(legacy);
  console.log(JSON.stringify(out, null, 2));
}

function isPlainObj(v) {
  return v !== null && typeof v === 'object' && !Array.isArray(v);
}

function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  if (isPlainObj(a) && isPlainObj(b)) {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return (
      ka.length === kb.length &&
      ka.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k]))
    );
  }
  return false;
}

function fmtVal(v) {
  return v === undefined ? '(missing)' : JSON.stringify(v);
}

function deepDiff(a, b, prefix, out) {
  if (isPlainObj(a) && isPlainObj(b)) {
    const keys = [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
    for (const k of keys) {
      deepDiff(a[k], b[k], prefix ? `${prefix}.${k}` : k, out);
    }
    return;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    const len = Math.max(a.length, b.length);
    for (let i = 0; i < len; i++) {
      deepDiff(a[i], b[i], `${prefix}[${i}]`, out);
    }
    return;
  }
  if (!deepEqual(a, b)) out.push([prefix, a, b]);
}

async function cmdPreset(aPath, bPath) {
  if (!aPath || !bPath) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  let a;
  let b;
  try {
    a = JSON.parse(await readFile(aPath, 'utf8'));
  } catch (e) {
    console.log(`preset: cannot read ${aPath}: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  try {
    b = JSON.parse(await readFile(bPath, 'utf8'));
  } catch (e) {
    console.log(`preset: cannot read ${bPath}: ${e.message}`);
    process.exitCode = 1;
    return;
  }
  const diffs = [];
  deepDiff(a, b, '', diffs);
  if (diffs.length === 0) {
    console.log('(identical)');
    return;
  }
  diffs.sort(([p1], [p2]) => p1.localeCompare(p2));
  for (const [p, oldV, newV] of diffs) {
    console.log(`${p}: ${fmtVal(oldV)} → ${fmtVal(newV)}`);
  }
}

function parseExportArgs(argv) {
  const opts = { stl: false, m3f: false, out: 'out/', single: false, kit: false };
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--stl') opts.stl = true;
    else if (a === '--3mf') opts.m3f = true;
    else if (a === '--single') opts.single = true;
    else if (a === '--kit') opts.kit = true;
    else if (a === '--out') opts.out = argv[++i];
    else if (a.startsWith('-')) continue;
    else positional.push(a);
  }
  if (!opts.stl && !opts.m3f) opts.stl = true;   // no format flags → STL by default
  return { specPath: positional[0], opts };
}

// Read + validate a DeviceSpec, mirroring the lint command's contract.
// Returns the parsed spec, or null (with exitCode set) on failure.
async function readValidSpec(cmd, specPath) {
  if (!specPath) {
    console.log(USAGE);
    process.exitCode = 2;
    return null;
  }
  const mod = await loadSpec();
  if (!mod || typeof mod.validate !== 'function') {
    console.log(`${cmd}: src/core/spec.js unavailable`);
    process.exitCode = 1;
    return null;
  }
  let spec;
  try {
    spec = JSON.parse(await readFile(specPath, 'utf8'));
  } catch (e) {
    console.log(`${cmd}: cannot read ${specPath}: ${e.message}`);
    process.exitCode = 1;
    return null;
  }
  const result = mod.validate(spec);
  const errors = Array.isArray(result) ? result : (result?.errors ?? []);
  if (errors.length > 0) {
    for (const e of errors) {
      if (typeof e === 'string') console.log(e);
      else {
        const p = fmtPath(e?.path);
        const m = e?.message ?? String(e);
        console.log(p ? `${p}: ${m}` : m);
      }
    }
    process.exitCode = 1;
    return null;
  }
  return spec;
}

// Clone the kenodyne P defaults under spec.motor (P itself is never mutated),
// then run the layout + body build. Imported on demand so the other commands
// stay cheap and the web build never pulls the CLI path.
async function buildMotorKit(spec) {
  const paramsMod = await import('../src/kenodyne/params.js');
  const layoutMod = await import('../src/kenodyne/layout.js');
  const bodyMod = await import('../src/kenodyne/body.js');
  const P = Object.assign({}, paramsMod.P, spec.motor);
  const L = layoutMod.computeLayout(P);
  const parts = bodyMod.buildBody(P, L);
  return { P, L, parts };
}

// Layout warn/info strings → diagnostics.js shapes so summarize() can count them.
async function layoutDiags(L) {
  const { diag } = await import('../src/core/diagnostics.js');
  const out = [];
  for (const m of L.warn ?? []) out.push(diag('layout-warn', 'warn', 'motor', null, m));
  for (const m of L.info ?? []) out.push(diag('layout-info', 'info', 'motor', null, m));
  return out;
}

function opPointOf(L) {
  return {
    Q_L_s: +((L.Q ?? 0) * 1000).toFixed(2),               // m³/s → L/s
    dpCore_Pa: +(L.dpCore ?? 0).toFixed(1),
    thrust_g: +(L.propTEffG ?? 0).toFixed(1),
    suction_g: +((L.suctionN ?? 0) / 9.81e-3).toFixed(1), // N → gf
  };
}

async function partVolumeMm3(solids) {
  const { solidVolume } = await import('../src/lib/solid.js');
  let v = 0;
  for (const s of solids) v += Math.abs(solidVolume(s));
  return v;
}

async function writePartFormats(p, wantStl, wantM3f, outDir) {
  const { buildSTLBuffer } = await import('../src/lib/stl.js');
  const convert = await import('../src/core/convert.js');
  const files = [];
  if (wantStl) {
    const { buf } = buildSTLBuffer([{ name: p.name, solids: p.solids }]);
    const f = path.join(outDir, `${p.name}.stl`);
    await writeFile(f, Buffer.from(buf));
    files.push(f);
  }
  if (wantM3f) {
    const bytes = await convert.jscadTo3MF(convert.solidsToJscad(p.solids));
    const f = path.join(outDir, `${p.name}.3mf`);
    await writeFile(f, typeof bytes === 'string' ? bytes : Buffer.from(bytes));
    files.push(f);
  }
  return files;
}

async function cmdExport(args) {
  const { specPath, opts } = parseExportArgs(args);
  const spec = await readValidSpec('export', specPath);
  if (!spec) return;
  const outDir = path.resolve(opts.out);
  await mkdir(outDir, { recursive: true });

  // Whole-airframe export channel: if src/core/export-drone.js exists and exports
  // exportDevice, it owns the export (full device, including airframe geometry).
  const dronePath = path.join(CORE_DIR, 'export-drone.js');
  if (existsSync(dronePath)) {
    let drone = null;
    try { drone = await import(dronePath); } catch { drone = null; }
    if (drone && typeof drone.exportDevice === 'function') {
      let res;
      try {
        res = await drone.exportDevice(spec, { outDir, stl: opts.stl, m3f: opts.m3f, single: opts.single, kit: opts.kit });
      } catch (e) {
        console.log(`export: exportDevice failed: ${e.message}`);
        process.exitCode = 1;
        return;
      }
      const written = Array.isArray(res?.written) ? res.written : (Array.isArray(res) ? res : []);
      console.log(`export: wrote ${written.length} file(s)`);
      for (const w of written) console.log(`  ${typeof w === 'string' ? w : JSON.stringify(w)}`);
      return;
    }
  }

  console.log('airframe export not built yet — motor only');
  try {
    const { L, parts } = await buildMotorKit(spec);
    const diags = await layoutDiags(L);
    const op = opPointOf(L);
    const { summarize } = await import('../src/core/diagnostics.js');
    console.log(`op point: Q ${op.Q_L_s} L/s · dpCore ${op.dpCore_Pa} Pa · thrust ${op.thrust_g} g · suction ${op.suction_g} g · ${summarize(diags)}`);

    const { buildSTLBuffer } = await import('../src/lib/stl.js');
    const summary = { parts: [], diags: diags.map((d) => ({ severity: d.severity, code: d.code, hint: d.hint })), opPoint: op };
    const rows = [];
    for (const p of parts) {
      const { triCount } = buildSTLBuffer([{ name: p.name, solids: p.solids }]);
      const volumeMm3 = await partVolumeMm3(p.solids);
      await writePartFormats(p, opts.stl, opts.m3f, outDir);
      summary.parts.push({ name: p.name, solids: p.solids.length, volumeMm3: +volumeMm3.toFixed(1) });
      rows.push({ name: p.name, volumeCm3: volumeMm3 / 1000, triCount });
    }
    await writeFile(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2) + '\n');

    console.log('part'.padEnd(16), 'volume cm³'.padStart(10), 'triangles'.padStart(12));
    for (const r of rows) {
      console.log(r.name.padEnd(16), r.volumeCm3.toFixed(2).padStart(10), r.triCount.toLocaleString().padStart(12));
    }
    console.log(`wrote ${summary.parts.length} part(s) → ${outDir}`);
  } catch (e) {
    console.log(`export: build failed: ${e.message}`);
    process.exitCode = 1;
  }
}


// ═══ fit-engine: design a KENODYNE to the drone's stated power needs ═══
async function cmdFitEngine(args) {
  const specPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--out'));
  const spec = await readValidSpec('fit-engine', specPath);
  if (!spec) return;
  const { engineFit } = await import('../src/kenodyne/fit.js');
  const res = engineFit(spec, { twTarget: 1.25 });
  const n = res.report.need, inv = res.report.inversions;
  console.log(`drone: ${n.massG} g · cruise ${n.cruise} m/s · CL ${n.CL} · drag ${n.dragG} g · wants ${n.thrustNeedG} g (1.6x)`);
  console.log(`belly: r ${res.report.envelope.rMax} mm x ${res.report.envelope.bodyL} mm run, duct up to \u2300${res.report.envelope.ductMax}`);
  console.log(`search: ${res.report.evals} candidates, ${res.report.feasible} feasible`);
  for (const t of res.report.top.slice(0, 3))
    console.log(`  ${t.can} ${t.cells}S ${t.powerW}W ${t.impRpm} rpm x${t.stages} \u00b7 duct \u2300${t.ductD} throat \u2300${t.throatD}` +
                ` \u2192 ${t.thrustG} g (T/D ${t.td}, climb ${t.climbDeg}\u00b0) \u00b7 ${t.dpOp} Pa \u00b7 ${t.engG} g \u00b7 ${t.blocks}b/${t.warns}w`);
  for (const d of res.diagnostics) console.log(`  [${d.severity}] ${d.code}: ${d.hint}`);
  if (res.motor && args.includes('--apply')) {
    const out = { ...spec, motor: { ...spec.motor, ...res.motor } };
    const dest = optsOut(args) || (specPath ? specPath.replace(/\.json$/, '') + '.fitted.json' : 'fitted.spec.json');
    await writeFile(dest, JSON.stringify(out, null, 2) + '\n');
    console.log(`applied \u2192 ${dest}`);
  } else if (res.motor) {
    console.log('(run with --apply to write the fitted motor group into a spec)');
  }
  if (!res.motor) process.exitCode = 1;
}

async function cmdSimulate(args) {
  // D6.5: --mission runs the scripted mission (spool → hover → transition →
  // cruise → land) through the 6-DOF sim + cascaded autopilot
  if (args.includes('--mission')){
    const specPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--out'));
    const spec = await readValidSpec('simulate', specPath);
    if (!spec) return;
    try {
      const { runMission } = await import('../src/eagle-ray/mission.js');
      const res = runMission(spec);
      const outPath = path.resolve(optsOut(args) || 'out/');
      await mkdir(outPath, { recursive: true });
      const f = path.join(outPath, 'mission-telemetry.json');
      await writeFile(f, JSON.stringify(res.telemetry, null, 2) + '\n');
      console.log(`mission: ${res.ok ? 'GREEN' : 'RED'} · vMax ${res.telemetry.vMax} m/s · alt ${res.telemetry.altMin}..${res.telemetry.altMax} m → ${f}`);
      for (const d of res.diagnostics)
        console.log(`  [${d.severity}] ${d.code}: ${d.hint}`);
      if (!res.ok) process.exitCode = 1;
      return;
    } catch (e){
      console.log(`simulate --mission failed: ${e.message}`);
      process.exitCode = 1;
      return;
    }
  }
  // D5.4: --sweep runs the port-authority matrix (patterns × airspeed, L0 solver)
  if (args.includes('--sweep')){
    const specPath = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1] === '--out'));
    const spec = await readValidSpec('simulate', specPath);
    if (!spec) return;
    try {
      const { portAuthoritySweep } = await import('../src/eagle-ray/windtunnel.js');
      const res = portAuthoritySweep(spec);
      const outPath = path.resolve(optsOut(args) || 'out/');
      await mkdir(outPath, { recursive: true });
      const f = path.join(outPath, 'authority-sweep.json');
      await writeFile(f, JSON.stringify(res, null, 2) + '\n');
      console.log(`sweep: ${res.rows.length} points · ${res.patterns.length} patterns (L0) → ${f}`);
      for (const p of res.patterns){
        const r = p.at25mps;
        console.log(`  ${p.pattern.padEnd(9)} @20 m/s: ΔL ${r.dL_N} N · roll ${r.roll_Nm} N·m · pitch ${r.pitch_Nm} N·m · ` +
                    `lat ${r.latAcc_g} g`);
      }
      return;
    } catch (e){
      console.log(`simulate --sweep failed: ${e.message}`);
      process.exitCode = 1;
      return;
    }
  }
  const spec = await readValidSpec('simulate', args[0]);
  if (!spec) return;
  try {
    const { P, L, parts } = await buildMotorKit(spec);
    const diags = await layoutDiags(L);
    const op = opPointOf(L);
    const { summarize } = await import('../src/core/diagnostics.js');
    const { material } = await import('../src/core/registries.js');
    const { validateParts } = await import('../src/kenodyne/validate.js');

    const mat = material(P.mat);
    const density = (mat && typeof mat.density === 'number') ? mat.density : 1.24;
    let volumeMm3 = 0;
    for (const p of parts) volumeMm3 += await partVolumeMm3(p.solids);
    const massG = volumeMm3 / 1000 * density;   // mm³ → cm³ × g/cm³
    const tw = massG > 0 ? op.thrust_g / massG : 0;

    let vmsgs = [];
    try { vmsgs = validateParts(parts, { csg: false }); } catch (e) { vmsgs = [`validateParts threw: ${e.message}`]; }

    console.log('simulate report');
    console.log(`  op point: Q ${op.Q_L_s} L/s · dp ${op.dpCore_Pa} Pa · thrust ${op.thrust_g} g · suction ${op.suction_g} g`);
    console.log(`  mass: ${massG.toFixed(1)} g (${Math.round(volumeMm3).toLocaleString()} mm³ × ${density} g/cm³ ${mat?.name ?? P.mat})`);
    console.log(`  T/W: ${tw.toFixed(2)}`);
    console.log(`  diags: ${summarize(diags)}`);
    console.log(`  validate: ${vmsgs.length} message(s)`);
    for (const m of vmsgs.slice(0, 12)) console.log(`    ${m}`);
  } catch (e) {
    console.log(`simulate: failed: ${e.message}`);
    process.exitCode = 1;
  }
}

async function cmdOptimize() {
  console.log('optimize: lands in Step 7 (not wired yet)');
}

const [cmd, ...args] = process.argv.slice(2);

const handlers = {
  help: () => cmdHelp(),
  lint: () => cmdLint(args[0]),
  registries: () => cmdRegistries(),
  golden: () => cmdGolden(args),
  scaffold: () => cmdScaffold(args[0]),
  convert: () => cmdConvert(args[0]),
  preset: () => cmdPreset(args[0], args[1]),
  export: () => cmdExport(args),
  simulate: () => cmdSimulate(args),
  'fit-engine': () => cmdFitEngine(args),
  optimize: () => cmdOptimize(),
};

async function main() {
  if (!cmd) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  const handler = handlers[cmd];
  if (!handler) {
    console.log(USAGE);
    process.exitCode = 2;
    return;
  }
  await handler();
}

await main();

// --out flag for simulate --sweep (kept tiny; the export parser owns its own)
function optsOut(argv){
    const i = argv.indexOf('--out');
    return i >= 0 ? argv[i + 1] : null;
}
