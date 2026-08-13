// extracted from eagleray.html
import { P } from './model.js';
import { dClOf } from './aero.js';

// ═════════ readout ═════════
function report(S){
    const f = (x, d) => isFinite(x) ? x.toFixed(d === undefined ? 1 : d) : '—';
    const row = (a, b, c) => '<div class="r"><span>' + a + '</span><b' + (c ? ' style="color:' + c + '"' : '') + '>' + b + '</b></div>';
    let h = '';
    h += row('plenum', (S.gate > 0 ? 'SUCKING ' : S.gate < 0 ? 'BLOWING ' : 'shut ') + f(S.dpPl, 0) + ' Pa',
             Math.abs(S.gate) < 0.02 ? 'var(--warn)' : 'var(--accent)');
    h += row('jet velocity', f(S.vJet) + ' m/s · C\u03bc ' + f(S.cmuRef, 3), 'var(--dim)');
    h += row('cruise CL', f(S.clBase, 3) + ' at ' + f(P.vAir) + ' m/s', 'var(--dim)');
    h += row('peak \u0394CL', f(S.dCLmaxUsed, 2) + ' on a station',
             S.dCLmaxUsed > 0.02 ? 'var(--green)' : 'var(--dim)');
    h += row('net lift change', (S.dL >= 0 ? '+' : '') + f(S.dL/9.81e-3, 1) + ' gf',
             Math.abs(S.dL) > 1e-4 ? 'var(--green)' : 'var(--dim)');
    h += row('roll moment', f(S.M*1000, 1) + ' mN·m', Math.abs(S.M) > 1e-5 ? 'var(--green)' : 'var(--dim)');
    h += row('roll accel', f(S.alpha*180/Math.PI, 0) + ' °/s²');
    h += row('\u2514 to 30° roll', Math.abs(S.alpha) > 1e-6
        ? f(Math.sqrt(2*(30*Math.PI/180)/Math.abs(S.alpha)), 2) + ' s' : '—');
    h += row('pitch moment', (S.Mp >= 0 ? '+' : '') + f(S.Mp*1000, 1) + ' mN·m '
             + (Math.abs(S.Mp) < 1e-6 ? '' : S.Mp > 0 ? 'nose UP' : 'nose DOWN'),
             Math.abs(S.Mp) > 1e-5 ? 'var(--warn)' : 'var(--dim)');
    h += row('pitch accel', f(S.alphaP*180/Math.PI, 0) + ' °/s²', 'var(--dim)');
    h += '<div class="r" style="border-top:1px solid var(--bord);padding-top:3px;margin-top:4px">'
       + '<span>TAIL vane</span><b>' + f(P.tailDef, 0) + '° at ' + f(P.tailAz, 0) + '° az</b></div>';
    h += row('jet · thrust', f(S.vEx, 0) + ' m/s · ' + f(S.thrust/9.81e-3, 0) + ' gf', 'var(--dim)');
    h += row('vane force', f(S.Ft/9.81e-3, 1) + ' gf (spans ' + f(100*S.grab, 0) + '% of the jet)', 'var(--accent)');
    h += row('\u2514 pitch', (S.MpT >= 0 ? '+' : '') + f(S.MpT*1000, 1) + ' mN·m '
             + (Math.abs(S.MpT) < 1e-6 ? '' : S.MpT > 0 ? 'nose UP' : 'nose DOWN'), 'var(--green)');
    h += row('\u2514 yaw', (S.MyT >= 0 ? '+' : '') + f(S.MyT*1000, 1) + ' mN·m '
             + (Math.abs(S.MyT) < 1e-6 ? '' : S.MyT > 0 ? 'nose to stbd' : 'nose to port'), 'var(--green)');
    h += row('pitch, wing + tail', (S.Mp + S.MpT >= 0 ? '+' : '') + f((S.Mp + S.MpT)*1000, 1) + ' mN·m');
    document.getElementById('out').innerHTML = h;

    const M = [];
    const add = (ok, t) => M.push({ ok, t });
    add(Math.abs(S.gate) > 0.02, Math.abs(S.gate) > 0.02
        ? 'plenum is ' + (S.sucking ? 'sub-ambient (balance > 1) — ports SUCK: boundary-layer control, bounded by how much separation there is to prevent'
            : 'pressurised (balance < 1) — ports BLOW: circulation control, the strong mode')
        : 'balance \u2248 1: the plenum is neither sucking nor blowing, so the ports do nothing whichever you open');
    const anyPort = P.portsTop.length + P.portsBot.length > 0;
    add(!anyPort || Math.abs(S.dL) > 1e-9 || P.vAir < 0.5, anyPort
        ? P.portsTop.length + ' top and ' + P.portsBot.length + ' bottom ports open'
        : 'no ports open — clean wing, zero increment by construction');
    // A symmetric pattern must roll not at all: the null case a sign error cannot survive.
    if (anyPort){
        let sym = true;
        for (const s of S.st){
            const mate = S.st.find(o => o.side === -s.side && o.i === s.i);
            if (!mate || mate.top !== s.top || mate.bot !== s.bot){ sym = false; break; }
        }
        if (sym) add(Math.abs(S.M) < 1e-9, Math.abs(S.M) < 1e-9
            ? 'symmetric pattern \u2192 zero roll, pure lift change (this is the null case)'
            : 'symmetric pattern but roll is ' + f(S.M*1000, 3) + ' mN·m — the spanwise sum is not balanced');
        else {
            // direction: more lift on +x must roll toward \u2212x
            let lx = 0;
            for (const s of S.st) if (s.top || s.bot) lx += s.side;
            if (lx !== 0) add(true, 'asymmetric: ' + (lx > 0 ? 'starboard' : 'port') + '-heavy pattern, roll moment '
                + (S.M > 0 ? '+' : '') + f(S.M*1000, 1) + ' mN·m');
        }
    }
    add(P.vAir > 1, P.vAir > 1
        ? 'at ' + f(P.vAir) + ' m/s the wing has circulation to modulate'
        : 'AT REST the wing makes no lift, so there is nothing to control — the ports are useless in hover');
    // The handover is the point of having two systems: wing authority goes as q, the tail does not.
    if (Math.abs(S.MpT) > 1e-9 || Math.abs(S.Mp) > 1e-9){
        const wingP = Math.abs(S.Mp), tailP = Math.abs(S.MpT);
        add(true, tailP > wingP
            ? 'TAIL dominates pitch here (' + f(tailP*1000, 1) + ' vs ' + f(wingP*1000, 1)
              + ' mN·m) — it turns jet momentum, which does not care about airspeed'
            : 'WING dominates pitch here (' + f(wingP*1000, 1) + ' vs ' + f(tailP*1000, 1)
              + ' mN·m) — circulation control scales with q², so it takes over as speed builds');
    }
    add(P.tailDef < 22, P.tailDef < 22
        ? 'vane at ' + f(P.tailDef, 0) + '° — attached flow, so sin\u03b4 is a fair model'
        : 'vane at ' + f(P.tailDef, 0) + '° will be stalled; past roughly 20° a flat vane sheds and the force collapses instead of growing');
    add(S.dCLmaxUsed < 2.0, S.dCLmaxUsed < 2.0
        ? 'peak \u0394CL ' + f(S.dCLmaxUsed, 2) + ' — within what blown circulation control achieves'
        : 'peak \u0394CL ' + f(S.dCLmaxUsed, 2) + ' is beyond credible; ccGain is a free coefficient, not a measurement');
    document.getElementById('msg').innerHTML = M.map(m =>
        '<div class="' + (m.ok ? 'p' : 'f') + '">' + (m.ok ? '✓ ' : '✗ ') + m.t + '</div>').join('');
}
// ═════════ spanwise lift map ═════════
// An azimuthal rose made sense for a band around a fuselage. For a wing the meaningful picture is
// lift per unit span, so the chart follows the physics rather than the other way round.
function rose(S){
    const c = document.getElementById('rose');
    const w = c.clientWidth || 300, hh = c.clientHeight || 150;
    if (c.width !== w || c.height !== hh){ c.width = w; c.height = hh; }
    const g = c.getContext('2d');
    g.clearRect(0, 0, w, hh); g.fillStyle = '#0a0a16'; g.fillRect(0, 0, w, hh);
    const mid = hh*0.62, pad = 10;
    g.strokeStyle = '#242438'; g.beginPath(); g.moveTo(pad, mid); g.lineTo(w - pad, mid); g.stroke();
    const base = S.clBase*S.q*(S.st[0] ? S.st[0].area : 0);
    let peak = Math.max(1e-9, base);
    const val = [];
    for (const s of S.st){
        const { dCl } = dClOf(s, S.ctx);         // same law the solver used, not a copy of it
        const L = (S.clBase + dCl)*S.q*s.area;
        val.push({ x: s.x, L, ported: s.top || s.bot, spoil: s.top && s.bot });
        peak = Math.max(peak, Math.abs(L));
    }
    const S2 = P.span/2, X = x => pad + (x + S2)/(2*S2)*(w - 2*pad);
    const bw = (w - 2*pad)/(2*S.N) - 2;
    for (const v of val){
        const h = (v.L/peak)*(mid - 12);
        g.fillStyle = v.spoil ? 'rgba(255,84,69,.62)' : v.ported ? 'rgba(90,212,106,.62)' : 'rgba(89,199,255,.34)';
        g.fillRect(X(v.x) - bw/2, mid - h, bw, h);
        g.strokeStyle = v.spoil ? '#ff5445' : v.ported ? '#5ad46a' : '#2f6d8c';
        g.strokeRect(X(v.x) - bw/2, mid - h, bw, h);
    }
    // clean-wing reference line
    const hb = (base/peak)*(mid - 12);
    g.strokeStyle = '#59c7ff'; g.setLineDash([3,3]);
    g.beginPath(); g.moveTo(pad, mid - hb); g.lineTo(w - pad, mid - hb); g.stroke(); g.setLineDash([]);
    g.fillStyle = '#55556a'; g.font = '9px ui-monospace,monospace';
    g.fillText('port', pad, hh - 4); g.fillText('stbd', w - pad - 24, hh - 4);
    g.fillText('lift per station · dashed = clean wing', pad, 11);
}

export { report, rose };
