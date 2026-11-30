import fs from 'node:fs';
import sharp from 'sharp';
const z = JSON.parse(fs.readFileSync('/home/user/ucla-campus-world/client/public/world/ucla.json', 'utf8'));
const t = JSON.parse(fs.readFileSync('/home/user/ucla-campus-world/client/public/world/tunnels.json', 'utf8'));
const [x0, x1, z0, z1] = process.argv.slice(3).map(Number);
const sc = 1800 / (x1 - x0);
const P = p => `${((p[0] - x0) * sc).toFixed(1)},${((p[1] - z0) * sc).toFixed(1)}`;
let s = `<svg xmlns="http://www.w3.org/2000/svg" width="1800" height="${Math.round((z1 - z0) * sc)}"><rect width="100%" height="100%" fill="#fff"/>`;
for (const b of z.buildings) { if (b.kind === 'part') continue; s += `<polygon points="${b.footprint.map(P).join(' ')}" fill="#ddd" stroke="#999"/>`; }
for (const c of t.culverts) s += `<polyline points="${c.points.map(P).join(' ')}" fill="none" stroke="#6bf" stroke-width="2" stroke-dasharray="6 4"/>`;
for (const c of t.passages) s += `<polyline points="${c.points.map(P).join(' ')}" fill="none" stroke="#c7c" stroke-width="3"/>`;
const col = { trunk: '#d22', lateral: '#e80', spur: '#080', link: '#808' };
for (const g of t.segments) s += `<polyline points="${g.points.map(P).join(' ')}" fill="none" stroke="${g.source === 'osm' ? '#00c' : col[g.role]}" stroke-width="${g.source === 'osm' ? 4 : g.role === 'trunk' ? 3 : 2}"/>`;
const nc = { junction: '#000', access: '#0a0', chamber: '#f0f', deadend: '#666' };
for (const n of t.nodes) { const [x, y] = P(n.pos).split(','); s += `<circle cx="${x}" cy="${y}" r="${n.kind === 'chamber' ? 7 : 3.5}" fill="${n.accessKind === 'portal' ? '#00f' : n.accessKind && n.accessKind !== 'basement-door' ? '#0ff' : nc[n.kind]}" stroke="#000"/>`; }
for (const b of z.buildings) { if (b.kind === 'part' || !b.name) continue; const a = Math.abs(b.footprint.reduce((q, p, i) => { const r = b.footprint[(i + 1) % b.footprint.length]; return q + p[0] * r[1] - r[0] * p[1]; }, 0) / 2); if (a < 900) continue; const [x, y] = P(b.centroid).split(','); s += `<text x="${x}" y="${y}" font-size="11" text-anchor="middle" fill="#333">${b.name.replace(/&/g, '+').slice(0, 22)}</text>`; }
s += '</svg>';
await sharp(Buffer.from(s)).png().toFile(process.argv[2]);
