// Golden regression pins: numeric fingerprints of the current pure solvers, so future
// conversions can be proven behavior-neutral. `--update` recomputes and writes the pins;
// the default mode recomputes and deep-compares against them. No DOM, no THREE, no timestamps.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIR = join(HERE, 'goldens');
const PINS = [
    { name: 'kenodyne', file: join(GOLDEN_DIR, 'kenodyne.json'), compute: computeKenodyne },
    { name: 'eagle-ray', file: join(GOLDEN_DIR, 'eagle-ray.json'), compute: computeEagleRay },
];

const round = (x, d = 4) => +(x.toFixed(d));

// ── A) Kenodyne: layout → body → validate, the same call chain the app runs on rebuild ──
async function computeKenodyne(){
    const { P } = await import('../src/kenodyne/params.js');
    const { computeLayout } = await import('../src/kenodyne/layout.js');
    const { buildBody } = await import('../src/kenodyne/body.js');
    const { validateParts } = await import('../src/kenodyne/validate.js');
    const { solidVolume } = await import('../src/lib/solid.js');

    const L = computeLayout(P);
    const parts = buildBody(P, L);
    let totalVolume = 0;
    for (const p of parts) for (const s of p.solids) totalVolume += Math.abs(solidVolume(s));
    const msgs = validateParts(parts, { csg: false });

    return {
        layout: {
            rCrown: round(L.rCrown),
            zCrown: round(L.zCrown),
            sternCanName: L.sternCanName,
            dpCore: round(L.dpCore),
            fPulse: round(L.fPulse),
            fNose: round(L.fNose),
            fStern: round(L.fStern),
            propTEffG: round(L.propTEffG),
            suctionN: round(L.suctionN),
            Qop: round(L.Qop),
            sternW: round(L.sternW),
            warnCount: L.warn.length,
            infoCount: L.info.length,
            warnHead: L.warn.slice(0, 5),
            infoHead: L.info.slice(0, 5),
        },
        parts: parts.map(p => ({ name: p.name, solidCount: p.solids.length })),
        totalVolume: round(totalVolume, 1),
        validate: { msgCount: msgs.length, msgHead: msgs.slice(0, 5) },
    };
}

// ── B) Eagle Ray: the pure aero solve, exactly as main.js calls it (report.js touches the DOM) ──
async function computeEagleRay(){
    const { solve } = await import('../src/eagle-ray/aero.js');
    await import('../src/eagle-ray/model.js');
    const S = solve();
    // DUCT-HEALTH PIN (D0.2): run length, min bore area, and barrel clearance per collector,
    // from the same derivation the printed tubes use. A routing regression — a re-route, a
    // gate change, a collar move — shows up here as a numeric diff instead of a bad render.
    const { mkModel, ductRunHealth } = await import('../src/eagle-ray/solids.js');
    const { defaults } = await import('../src/core/spec.js');
    const ducts = ductRunHealth(mkModel(defaults()));
    return {
        N: S.N,
        stCount: S.st.length,
        q: round(S.q),
        clBase: round(S.clBase, 6),
        dpPl: round(S.dpPl),
        vJet: round(S.vJet),
        vEx: round(S.vEx),
        thrust: round(S.thrust),
        Ft: round(S.Ft),
        zCG: round(S.zCG),
        MpT: round(S.MpT, 6),
        alphaPT: round(S.alphaPT),
        cmuRef: round(S.cmuRef, 6),
        ducts,
        // D5.4 authority matrix pin: the port patterns the D6 mixer will consume
        authority: (await (await import('../src/eagle-ray/windtunnel.js')).portAuthoritySweep(defaults())).patterns,
    };
}

// Recursive deep compare; every mismatch reported as a dotted path with expected vs actual.
function deepDiff(expected, actual, path = ''){
    const diffs = [];
    const p = path ? path + '.' : '';
    if (typeof expected !== typeof actual){
        diffs.push(`${path || '(root)'}: type expected ${typeof expected}, got ${typeof actual}`);
        return diffs;
    }
    if (expected === null || typeof expected !== 'object'){
        if (expected !== actual) diffs.push(`${path || '(root)'}: expected ${JSON.stringify(expected)}, actual ${JSON.stringify(actual)}`);
        return diffs;
    }
    if (Array.isArray(expected) !== Array.isArray(actual)){
        diffs.push(`${path || '(root)'}: array-ness mismatch`);
        return diffs;
    }
    const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
    for (const k of keys){
        if (!(k in actual)) diffs.push(`${p}${k}: missing in actual`);
        else if (!(k in expected)) diffs.push(`${p}${k}: unexpected in actual (${JSON.stringify(actual[k])})`);
        else diffs.push(...deepDiff(expected[k], actual[k], p + k));
    }
    return diffs;
}

export async function run(args = []){
    const update = args.includes('--update');
    let anyFail = false;

    for (const pin of PINS){
        let actual;
        try {
            actual = await pin.compute();
        } catch (err){
            console.error(`FAIL ${pin.name}: solver threw: ${err && err.stack ? err.stack : err}`);
            anyFail = true;
            continue;
        }
        if (update){
            mkdirSync(GOLDEN_DIR, { recursive: true });
            writeFileSync(pin.file, JSON.stringify(actual, null, 2) + '\n');
            continue;
        }
        if (!existsSync(pin.file)){
            console.error(`FAIL ${pin.name}: pin missing at ${pin.file} — run \`node tools/goldens.mjs --update\` first`);
            anyFail = true;
            continue;
        }
        let expected;
        try {
            expected = JSON.parse(readFileSync(pin.file, 'utf8'));
        } catch (err){
            console.error(`FAIL ${pin.name}: cannot parse ${pin.file}: ${err.message}`);
            anyFail = true;
            continue;
        }
        const diffs = deepDiff(expected, actual);
        if (diffs.length){
            console.error(`FAIL ${pin.name}: ${diffs.length} difference(s) vs ${pin.file}`);
            for (const d of diffs) console.error('  ' + d);
            anyFail = true;
        }
    }

    if (update){
        console.log('goldens updated');
        return 0;
    }
    if (anyFail) return 1;
    console.log('GOLDEN PASS \u2014 kenodyne \u2713 eagle-ray \u2713');
    return 0;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) process.exit(await run(process.argv.slice(2)));
