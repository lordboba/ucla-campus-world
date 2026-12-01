// Romanesque texture set for Royce Hall / Powell Library.
//
// Converts the CC0 Poly Haven sources (downloaded by this script into data/raw/textures/src, which is
// gitignored) into the WebP set under client/public/textures/romanesque/, writes its manifest.json,
// data/textures/romanesque/SOURCES.json and the contact sheet.
//
//   node data/textures/romanesque/build.mjs            (from the repo root, after `npm run setup`)
//   node data/textures/romanesque/build.mjs --sheet    (also needs the reference photos in data/raw/textures/refs)
//
// Colour correction is deliberately modest and limited to sharp.modulate() = brightness / saturation / hue,
// applied to the albedo only; the values live in ROLES below and are copied into the manifest.
// Normals are Poly Haven "nor_gl" (OpenGL, +Y up) = what three.js expects: no channel flip.
// "orm" is Poly Haven "arm" unchanged in layout: R = ambient occlusion, G = roughness, B = metalness.

import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const sharp = createRequire(path.join(ROOT, 'tools/package.json'))('sharp');
const SRC = path.join(ROOT, 'data/raw/textures/src');
const REFS = path.join(ROOT, 'data/raw/textures/refs');
const OUT = path.join(ROOT, 'client/public/textures/romanesque');
const UA = 'campus-map-builder/0.1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// The contact sheet compares against, and colours were matched to, crops of an overcast (neutral light) photo of Royce Hall,
// "Royce hall small roof.jpg" (Wikimedia Commons, Alboychenko08, CC BY-SA 4.0).
const REF_PHOTOS = {
  small_roof: { file: 'Royce_hall_small_roof.jpg', title: 'Royce hall small roof.jpg', author: 'Alboychenko08', licence: 'CC BY-SA 4.0', url: 'https://commons.wikimedia.org/wiki/File:Royce_hall_small_roof.jpg' },
  walkway: { file: 'Royce_Hall_exterior_walkway.jpg', title: 'Royce Hall, exterior walkway.jpg', author: 'Eric Chan', licence: 'CC BY 2.0', url: 'https://commons.wikimedia.org/wiki/File:Royce_Hall,_exterior_walkway.jpg' },
};
const REF_CROPS = { // [photo, left, top, width, height] in the 1280 px wide Commons thumbnail
  brick: ['small_roof', 30, 260, 230, 250],
  roof: ['small_roof', 620, 400, 430, 45],
  stone: ['small_roof', 1190, 505, 85, 40],
  stone_sunlit: ['walkway', 560, 150, 300, 70],
  paving: ['walkway', 470, 1290, 380, 120],
};

// role -> source asset, output size, colour adjustment (sharp.modulate), reference crop it was matched to
const ROLES = {
  brick_wall: {
    asset: 'brick_wall_006', size: 2048, ref: 'brick', adjust: { brightness: 0.95, saturation: 0.8, hue: 0 },
    use: 'main wall brick (replaces ucla_brick on Royce/Powell)',
    why: 'closest to the photos in what reads at game distance: strongly variegated salmon / rose / dark-red bricks in light buff mortar, standard-size bricks (39 courses / 3 m = 77 mm), and a 3 m tile with no visible repeat on long walls. Caveat: the bricks are a little rougher and less regular than the crisp UCLA face brick',
  },
  brick_alt: {
    asset: 'red_brick', size: 2048, ref: 'brick', adjust: { brightness: 1.1, saturation: 0.95, hue: 0 },
    use: 'alternate wall brick: crisp, clean running bond (also the brick inside the banded / tower composites)',
    why: 'clean, well-kept running-bond facing brick; exactly 20 courses / 1.4 m = 70 mm courses, ~225 mm brick module. Caveats: grey rather than buff mortar, less variegated, and the 1.4 m tile shows a repeat grid on large plain walls',
  },
  stone_band: {
    asset: 'sandstone_blocks_08', size: 2048, ref: 'stone', adjust: { brightness: 1.06, saturation: 1.25, hue: 0 },
    use: 'buff cast stone / sandstone ashlar for bands, quoins and trim (replaces ucla_stone)',
    why: 'smooth, fine-jointed buff ashlar in 0.6 m courses with ~1 m blocks: reads as the cast-stone trim',
  },
  stone_ornament: {
    asset: 'sandstone_blocks_04', size: 1024, ref: 'stone', adjust: { brightness: 0.95, saturation: 0.95, hue: 0 },
    use: 'plain warm stone for voussoirs and carved ornament (replaces the base under ucla_ornament)',
    why: 'smooth warm sandstone with almost no joints, so it does not fight modelled or painted ornament',
  },
  roof_tile: {
    asset: 'clay_roof_tiles_02', size: 2048, ref: 'roof', adjust: { brightness: 1.18, saturation: 0.72, hue: 4 },
    use: 'red clay barrel (Mission) tile (replaces ucla_roof)', suggestedTileMetres: [4.0, 4.0],
    why: 'the only clean two-piece barrel tile in the library; variegated orange-red; toned down toward the salmon terracotta of the real roofs',
  },
  paving_brick: {
    asset: 'herringbone_brick_03', size: 1024, ref: 'paving', adjust: { brightness: 1.12, saturation: 1.15, hue: 0 },
    use: 'herringbone red brick paving (arcade floors, brick bands)',
    why: 'clean red/rose herringbone pavers as in the Royce arcade',
  },
  paving_stone: {
    asset: 'patio_tiles', size: 1024, ref: 'stone', adjust: { brightness: 1.08, saturation: 0.6, hue: 8 },
    use: 'buff stone / concrete slab paving',
    why: 'plain square slabs with fine joints; desaturated from orange to the buff of the plaza paving',
  },
};

// Composite replacements for the kit's `banded` and `tower` materials: those bake alternating brick and
// stone courses into ONE texture whose vertical period matches the modelled (projecting) stone courses,
// see tools/blender/ucla_arch/materials.py (tile, rustication) and textures.py (_banded, _tower).
// Layers are listed bottom-up; image row 0 is the TOP of the tile, so with flipY=false (GLTFLoader's
// convention) the bottom image row sits at V = 0 exactly like the embedded ucla_banded / ucla_tower.
const COMPOSITE_WIDTH_M = 2.8; // 2 x red_brick (1.4 m); sandstone_blocks_08 (3 m) is squeezed 7 % horizontally
const COMPOSITES = {
  banded: {
    glbTile: [2.0, 1.1], heightPx: 804, periodPx: 402, replaces: 'ucla_banded',
    layers: [{ kind: 'brick', px: 110, courses: 2, metres: 0.15 }, { kind: 'stone', px: 292, metres: 0.40 }],
  },
  tower: {
    glbTile: [2.0, 1.2], heightPx: 878, periodPx: 439, replaces: 'ucla_tower',
    layers: [{ kind: 'brick', px: 293, courses: 6, metres: 0.40 }, { kind: 'stone', px: 146, metres: 0.20 }],
  },
};
const BRICK_COURSE_PX = 2048 / 20;     // red_brick @2k: 20 courses, bed joints centred on y = 1 + k * 102.4
const BRICK_JOINT_Y0 = 1;
const STONE_COURSE_TOPS = [408, 818, 1228, 1634]; // sandstone_blocks_08 @2k: bed joints (rows), 0.6 m courses
const STONE_PX_PER_M = 2048 / 3;

const MAPS = { albedo: 'Diffuse', normal: 'nor_gl', orm: 'arm' };
const QUALITY = { albedo: 80, normal: 85, orm: 80 };

async function getJson(url, cache) {
  if (fs.existsSync(cache)) return JSON.parse(fs.readFileSync(cache, 'utf8'));
  const r = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  const j = await r.json();
  fs.mkdirSync(path.dirname(cache), { recursive: true });
  fs.writeFileSync(cache, JSON.stringify(j));
  await sleep(500);
  return j;
}

/** Download (md5-checked, cached) the 2K JPG maps of a Poly Haven texture; returns paths + provenance. */
async function fetchAsset(id) {
  const api = path.join(ROOT, 'data/raw/textures/api');
  const files = await getJson(`https://api.polyhaven.com/files/${id}`, path.join(api, `ph_files_${id}.json`));
  const info = await getJson(`https://api.polyhaven.com/info/${id}`, path.join(api, `ph_info_${id}.json`));
  const out = { id, info, maps: {}, sources: {} };
  for (const [map, key] of Object.entries(MAPS)) {
    const e = files[key]['2k'].jpg;
    const p = path.join(SRC, id, path.basename(e.url));
    const ok = () => fs.existsSync(p) && createHash('md5').update(fs.readFileSync(p)).digest('hex') === e.md5;
    if (!ok()) {
      const r = await fetch(e.url, { headers: { 'User-Agent': UA } });
      if (!r.ok) throw new Error(`${e.url}: HTTP ${r.status}`);
      fs.mkdirSync(path.dirname(p), { recursive: true });
      fs.writeFileSync(p, Buffer.from(await r.arrayBuffer()));
      await sleep(500);
      if (!ok()) throw new Error(`md5 mismatch for ${p}`);
    }
    out.maps[map] = p;
    out.sources[map] = { url: e.url, md5: e.md5 };
  }
  return out;
}

const webp = (img, map) => img.webp({ quality: QUALITY[map], effort: 5, smartSubsample: map === 'albedo' });
const meanRgb = async (buf) => (await sharp(buf).stats()).channels.slice(0, 3).map((c) => Math.round(c.mean));

/** Full-resolution (2K) PNG buffer of a map, colour-adjusted when it is the albedo. */
async function loadMap(asset, map, adjust) {
  let img = sharp(asset.maps[map]).removeAlpha();
  if (map === 'albedo' && adjust) img = img.modulate(adjust);
  return img.png({ compressionLevel: 1 }).toBuffer();
}

/** Green-channel convention check on the brick normal map: just below a bed joint (top arris of a brick,
 *  facing up the image) an OpenGL map has G > 0.5, just above the joint G < 0.5. */
async function checkNormalConvention(buf) {
  const { data, info } = await sharp(buf).raw().toBuffer({ resolveWithObject: true });
  const band = (y0) => {
    let s = 0, n = 0;
    for (let k = 0; k < 20; k++) for (let dy = 0; dy < 4; dy++) {
      const y = Math.round(BRICK_JOINT_Y0 + k * BRICK_COURSE_PX + y0 + dy + info.height) % info.height;
      for (let x = 0; x < info.width; x += 3) { s += data[(y * info.width + x) * info.channels + 1]; n++; }
    }
    return s / n / 255;
  };
  const topArris = band(7), bottomArris = band(-10);
  return { topArrisG: +topArris.toFixed(3), bottomArrisG: +bottomArris.toFixed(3), convention: topArris > bottomArris ? 'OpenGL (+Y)' : 'DirectX (-Y)' };
}

async function buildComposite(name, spec, full) {
  const W = 2048, H = spec.heightPx;
  const result = {};
  for (const map of Object.keys(MAPS)) {
    const comps = [];
    for (let p = 0; p < H / spec.periodPx; p++) {
      let yBottom = H - p * spec.periodPx; // image row just below this period's bottom edge
      for (const layer of spec.layers) {
        const top = yBottom - layer.px;
        if (layer.kind === 'brick') {
          // whole courses of red_brick, joint centre to joint centre; a different run of courses per period
          const k0 = 3 + p * 8;
          const sy = Math.round(BRICK_JOINT_Y0 + k0 * BRICK_COURSE_PX), sh = Math.round(layer.courses * BRICK_COURSE_PX);
          const strip = await sharp(full.brick[map]).extract({ left: 0, top: sy, width: 2048, height: sh })
            .resize(W / 2, layer.px, { fit: 'fill', kernel: 'lanczos3' }).png({ compressionLevel: 1 }).toBuffer();
          comps.push({ input: strip, left: 0, top }, { input: strip, left: W / 2, top });
        } else {
          // a strip from the middle of one ashlar course (no bed joint inside the band)
          const course = STONE_COURSE_TOPS[(p + (name === 'tower' ? 2 : 0)) % STONE_COURSE_TOPS.length];
          const sh = Math.round(layer.metres * STONE_PX_PER_M);
          const sy = course + Math.round((410 - sh) / 2);
          const strip = await sharp(full.stone[map]).extract({ left: 0, top: sy, width: 2048, height: sh })
            .resize(W, layer.px, { fit: 'fill', kernel: 'lanczos3' }).png({ compressionLevel: 1 }).toBuffer();
          comps.push({ input: strip, left: 0, top });
        }
        yBottom = top;
      }
    }
    const buf = await sharp({ create: { width: W, height: H, channels: 3, background: '#808080' } }).composite(comps).png({ compressionLevel: 1 }).toBuffer();
    const file = `${name}_${map}.webp`;
    await webp(sharp(buf), map).toFile(path.join(OUT, file));
    result[map] = file;
    if (map === 'albedo') result.mean = await meanRgb(buf);
  }
  return result;
}

async function contactSheet(manifest) {
  const cell = 384, lh = 20, gap = 6;
  const names = Object.keys(manifest.textures);
  const comps = [];
  const label = (t, w) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${lh}"><rect width="100%" height="100%" fill="#111"/><text x="4" y="14" font-family="sans-serif" font-size="12" fill="#fff">${t}</text></svg>`);
  let i = 0;
  for (const n of names) {
    const t = manifest.textures[n];
    const col = i % 3, row = Math.floor(i / 3); i++;
    const x = col * (cell * 2 + gap * 2), y = row * (cell + lh + gap);
    // 3 x 3 tiling of the albedo
    const [tw, th] = t.pixels;
    const s = cell / (3 * Math.max(tw, th));
    const w = Math.max(1, Math.round(tw * s)), h = Math.max(1, Math.round(th * s));
    const small = await sharp(path.join(OUT, t.files.albedo)).resize(w, h, { fit: 'fill' }).png().toBuffer();
    const tiles = [];
    for (let a = 0; a < Math.ceil(cell / w); a++) for (let b = 0; b < Math.ceil(cell / h); b++) tiles.push({ input: small, left: a * w, top: b * h });
    const tiled = await sharp({ create: { width: Math.ceil(cell / w) * w, height: Math.ceil(cell / h) * h, channels: 3, background: '#000' } }).composite(tiles).png().toBuffer();
    comps.push({ input: await sharp(tiled).extract({ left: 0, top: 0, width: cell, height: cell }).toBuffer(), left: x, top: y + lh });
    comps.push({ input: label(`${n} (${t.source.asset}) 3x3, mean ${t.albedoMeanSrgb.join(',')}`, cell), left: x, top: y });
    const rc = REF_CROPS[t.matchedTo.crop], photo = REF_PHOTOS[rc[0]];
    const crop = await sharp(path.join(REFS, photo.file)).extract({ left: rc[1], top: rc[2], width: rc[3], height: rc[4] }).png().toBuffer();
    const fitted = await sharp(crop).resize(cell, cell, { fit: 'cover' }).toBuffer();
    comps.push({ input: fitted, left: x + cell + 2, top: y + lh });
    comps.push({ input: label(`ref ${t.matchedTo.crop}: ${photo.author}, ${photo.licence}, mean ${(await meanRgb(crop)).join(',')}`, cell), left: x + cell + 2, top: y });
  }
  const rows = Math.ceil(names.length / 3);
  await sharp({ create: { width: 3 * (cell * 2 + gap * 2), height: rows * (cell + lh + gap), channels: 3, background: '#444' } })
    .composite(comps).jpeg({ quality: 84 }).toFile(path.join(HERE, 'contact-sheet.jpg'));
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  const manifest = {
    generatedBy: 'data/textures/romanesque/build.mjs',
    scope: 'Royce Hall and Powell Library only',
    conventions: {
      albedo: 'sRGB', normal: 'OpenGL (+Y), tangent space; linear', orm: 'linear; R = ambient occlusion, G = roughness, B = metalness (0)',
      uv: 'all maps tile on TEXCOORD_0 (planar UVs in metres / the kit tile); set flipY = false as GLTFLoader does; repeat = glbTile / tileMetres',
      wrap: 'RepeatWrapping on both axes; every texture is seamless',
    },
    textures: {},
  };
  const sources = {
    note: 'All shipped textures derive from Poly Haven assets, which are CC0 1.0 (public domain, https://polyhaven.com/license): no attribution is required; provenance is recorded here anyway. Poly Haven assets are photoscanned originals by the listed authors.',
    licenceCheckedAt: 'https://polyhaven.com/license ("Our assets are all licensed as CC0")',
    assets: {},
    referencePhotos: { note: 'Used only to judge colour/bond; not shipped with the game. Crops of them appear in contact-sheet.jpg, hence the attribution.', photos: REF_PHOTOS, crops: REF_CROPS },
    notUsed: 'ambientCG (CC0) was searched through its API but its download and preview hosts are not reachable from the build machine, so no ambientCG asset is included.',
  };
  const full = {};
  for (const [role, r] of Object.entries(ROLES)) {
    const asset = await fetchAsset(r.asset);
    const tileM = asset.info.dimensions.map((d) => +(d / 1000).toFixed(3));
    const entry = {
      use: r.use, files: {}, pixels: [r.size, r.size], tileMetres: tileM,
      source: { library: 'Poly Haven', asset: r.asset, url: `https://polyhaven.com/a/${r.asset}`, authors: Object.keys(asset.info.authors), licence: 'CC0 1.0', resolution: '2k jpg' },
      colourAdjust: { ...r.adjust, method: 'sharp.modulate on the albedo only (brightness x, saturation x, hue degrees)' },
      ...(r.suggestedTileMetres ? { suggestedTileMetres: r.suggestedTileMetres, suggestedTileNote: 'the scanned tiles are small (~0.1 m pitch at true scale); UCLA barrel tiles are ~0.2-0.25 m, so stretch the tile to ~4 m' } : {}),
      matchedTo: { crop: r.ref, photo: REF_PHOTOS[REF_CROPS[r.ref][0]].title }, why: r.why,
    };
    for (const map of Object.keys(MAPS)) {
      const buf = await loadMap(asset, map, r.adjust);
      if (r.asset === 'red_brick') (full.brick ??= {})[map] = buf;
      if (r.asset === 'sandstone_blocks_08') (full.stone ??= {})[map] = buf;
      const file = `${role}_${map}.webp`;
      await webp(sharp(buf).resize(r.size, r.size, { kernel: 'lanczos3' }), map).toFile(path.join(OUT, file));
      entry.files[map] = file;
      if (map === 'albedo') {
        entry.albedoMeanSrgb = await meanRgb(buf);
        entry.sourceMeanSrgb = await meanRgb(await loadMap(asset, map, null));
      }
      if (map === 'normal' && r.asset === 'red_brick') manifest.conventions.normalCheck = await checkNormalConvention(buf);
    }
    manifest.textures[role] = entry;
    sources.assets[r.asset] = {
      name: asset.info.name, url: `https://polyhaven.com/a/${r.asset}`, api: `https://api.polyhaven.com/info/${r.asset}`,
      authors: asset.info.authors, licence: 'CC0 1.0 Universal', datePublished: new Date(asset.info.date_published * 1000).toISOString().slice(0, 10),
      dimensionsMm: asset.info.dimensions, downloaded: asset.sources, usedFor: [role],
    };
    console.log(role.padEnd(16), 'src', entry.sourceMeanSrgb.join(','), '->', entry.albedoMeanSrgb.join(','));
  }
  for (const [name, spec] of Object.entries(COMPOSITES)) {
    const c = await buildComposite(name, spec, full);
    const brick = manifest.textures.brick_alt, stone = manifest.textures.stone_band;
    manifest.textures[name] = {
      use: `brick courses alternating with projecting stone courses (replaces ${spec.replaces}); the vertical period must stay locked to the geometry`,
      files: { albedo: c.albedo, normal: c.normal, orm: c.orm }, pixels: [2048, spec.heightPx],
      tileMetres: [COMPOSITE_WIDTH_M, spec.glbTile[1]],
      composite: {
        of: ['brick_alt', 'stone_band'], glbTileMetres: spec.glbTile, repeat: [+(spec.glbTile[0] / COMPOSITE_WIDTH_M).toFixed(6), 1],
        periodMetres: +(spec.glbTile[1] / 2).toFixed(3),
        layersBottomUp: spec.layers.map((l) => ({ kind: l.kind, metres: l.metres, ...(l.courses ? { courses: l.courses } : {}) })),
        note: 'V must not be rescaled or offset: image bottom row = V 0 (flipY = false). Only U repeats at a different period (2.8 m instead of the kit 2.0 m).',
      },
      source: { library: 'Poly Haven', asset: `${brick.source.asset} + ${stone.source.asset}`, url: [brick.source.url, stone.source.url], authors: [...new Set([...brick.source.authors, ...stone.source.authors])], licence: 'CC0 1.0' },
      colourAdjust: { brick: brick.colourAdjust, stone: stone.colourAdjust },
      matchedTo: { crop: 'brick', photo: brick.matchedTo.photo }, albedoMeanSrgb: c.mean,
      why: 'the kit bakes the brick/stone banding of the tower and base zones into one material, so a plain brick swap would lose the bands',
    };
    sources.assets.red_brick.usedFor.push(name); sources.assets.sandstone_blocks_08.usedFor.push(name);
  }
  let total = 0;
  for (const t of Object.values(manifest.textures)) {
    t.bytes = 0;
    for (const f of Object.values(t.files)) t.bytes += fs.statSync(path.join(OUT, f)).size;
    total += t.bytes;
  }
  manifest.totalBytes = total;
  fs.writeFileSync(path.join(OUT, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  fs.writeFileSync(path.join(HERE, 'SOURCES.json'), JSON.stringify(sources, null, 2) + '\n');
  console.log('total', (total / 1e6).toFixed(2), 'MB', JSON.stringify(manifest.conventions.normalCheck));
  if (process.argv.includes('--sheet')) await contactSheet(manifest);
}

await main();
