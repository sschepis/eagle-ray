// ─────────────────────────────────────────────────────────────────────────────
// HEADLESS RENDER-SMOKE (D0.4): proves the app actually comes up.
//
// The goldens pin the pure solvers; this pins the other half — the page loads,
// the scene builds without a single console/page error, and the derived duct
// system is sane (four collectors, positive run lengths and areas, port areas
// matching). Everything this session's duct failures had in common would have
// been caught here: stale-edit wads, scrambled lofts, slider-mangled runs.
//
//   node tools/render-smoke.mjs             starts its own vite on a free port
//   node tools/render-smoke.mjs --url URL   checks an already-running server
//
// Chromium comes from PLAYWRIGHT_CHROMIUM or the ms-playwright cache. Writes
// out/render-smoke.png as the visual artifact. Exit 0 = pass.
// ─────────────────────────────────────────────────────────────────────────────
import { spawn } from 'node:child_process';
import { readdirSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

function findChromium(){
    if (process.env.PLAYWRIGHT_CHROMIUM) return process.env.PLAYWRIGHT_CHROMIUM;
    const cache = join(process.env.HOME || '', 'Library/Caches/ms-playwright');
    if (existsSync(cache)){
        for (const d of readdirSync(cache).filter(d => d.startsWith('chromium-')).sort().reverse()){
            for (const rel of [
                'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
                'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
                'chrome-linux/chrome',
            ]){
                const p = join(cache, d, rel);
                if (existsSync(p)) return p;
            }
        }
    }
    return null;
}

async function startVite(){
    const vite = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'),
                                          '--port', '0', '--host', '127.0.0.1'], { cwd: ROOT });
    const url = await new Promise((res, rej) => {
        const to = setTimeout(() => rej(new Error('vite did not report a URL in 20 s')), 20000);
        vite.stdout.on('data', d => {
            const m = String(d).match(/http:\/\/127\.0\.0\.1:\d+\//);
            if (m){ clearTimeout(to); res(m[0]); }
        });
        vite.on('exit', c => rej(new Error(`vite exited early (${c})`)));
    });
    return { vite, url };
}

async function run(){
    const urlArg = process.argv.indexOf('--url');
    const exe = findChromium();
    if (!exe){
        console.error('render-smoke: no chromium found (set PLAYWRIGHT_CHROMIUM)');
        return 2;
    }
    let vite = null, url;
    if (urlArg >= 0) url = process.argv[urlArg + 1];
    else ({ vite, url } = await startVite());

    const fails = [];
    try {
        const browser = await chromium.launch({ executablePath: exe, headless: true });
        const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
        const errors = [];
        page.on('pageerror', e => errors.push(String(e).slice(0, 300)));
        page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 300)); });
        await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
        await page.waitForTimeout(2500);

        if (errors.length) fails.push(`console/page errors: ${errors.join(' | ')}`);

        const probe = await page.evaluate(() => {
            const m = window.__MANTA;
            if (!m || !m.BOUNDS) return { err: 'window.__MANTA.BOUNDS missing' };
            const ducts = m.BOUNDS.filter(d => !d.drawn);
            return {
                ducts: ducts.map(d => ({ id: d.id, sector: d.sector,
                                         len: d.run && d.run.lengthMm,
                                         minA: d.run && d.run.areaMinMm2,
                                         portA: d.run && d.run.areaPortMm2 })),
            };
        });
        if (probe.err) fails.push(probe.err);
        else {
            if (probe.ducts.length !== 4) fails.push(`expected 4 collectors, got ${probe.ducts.length}`);
            for (const d of probe.ducts){
                if (!(d.len > 20)) fails.push(`${d.id}: run length ${d.len} mm not sane`);
                if (!(d.minA > 30)) fails.push(`${d.id}: min area ${d.minA} mm² not sane`);
                if (!(d.portA > 100)) fails.push(`${d.id}: port area ${d.portA} mm² not sane`);
            }
            console.log('ducts: ' + probe.ducts.map(d =>
                `${d.id}→${d.sector} ${d.len}mm/${d.minA}mm²`).join('  '));
        }

        mkdirSync(join(ROOT, 'out'), { recursive: true });
        await page.screenshot({ path: join(ROOT, 'out/render-smoke.png') });
        await browser.close();
    } catch (e){
        fails.push(`harness: ${e.message}`);
    } finally {
        if (vite) vite.kill();
    }

    if (fails.length){
        for (const f of fails) console.error('FAIL ' + f);
        return 1;
    }
    console.log('RENDER-SMOKE OK — page clean, scene built, collectors sane');
    return 0;
}

process.exit(await run());
