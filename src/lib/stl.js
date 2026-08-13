// extracted from kenodyne2.html


function buildSTLBuffer(parts, noseOffX){
    let triCount = 0;
    for (const p of parts) for (const s of p.solids) triCount += s.I.length/3;
    const buf = new ArrayBuffer(84 + triCount*50);
    const dv = new DataView(buf);
    dv.setUint32(80, triCount, true);
    let off = 84;
    for (const p of parts){
        const dx = p.name === 'nose' ? noseOffX : 0;
        // nose exports FLIPPED (tip-up prints tip-up already; it is tip-up in model space — export as-is)
        for (const s of p.solids){
            const V = s.V, I = s.I;
            for (let i = 0; i < I.length; i += 3){
                const a = I[i]*3, b = I[i+1]*3, c = I[i+2]*3;
                const ux = V[b]-V[a], uy = V[b+1]-V[a+1], uz = V[b+2]-V[a+2];
                const vx = V[c]-V[a], vy = V[c+1]-V[a+1], vz = V[c+2]-V[a+2];
                let nx = uy*vz-uz*vy, ny = uz*vx-ux*vz, nz = ux*vy-uy*vx;
                const nl = Math.hypot(nx,ny,nz) || 1; nx/=nl; ny/=nl; nz/=nl;
                dv.setFloat32(off, nx, true); dv.setFloat32(off+4, ny, true); dv.setFloat32(off+8, nz, true);
                dv.setFloat32(off+12, V[a]+dx, true); dv.setFloat32(off+16, V[a+1], true); dv.setFloat32(off+20, V[a+2], true);
                dv.setFloat32(off+24, V[b]+dx, true); dv.setFloat32(off+28, V[b+1], true); dv.setFloat32(off+32, V[b+2], true);
                dv.setFloat32(off+36, V[c]+dx, true); dv.setFloat32(off+40, V[c+1], true); dv.setFloat32(off+44, V[c+2], true);
                dv.setUint16(off+48, 0, true);
                off += 50;
            }
        }
    }
    return { buf, triCount };
}
function downloadBlob(blob, filename){
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(()=>URL.revokeObjectURL(url), 4000);
}

export { buildSTLBuffer, downloadBlob };
