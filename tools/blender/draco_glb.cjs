#!/usr/bin/env node
// Draco-compress the meshes of a GLB in place (KHR_draco_mesh_compression), for Blender builds that
// lack the Draco library (distro Blender: "Draco mesh compression is not available"). Uses the encoder
// three.js ships in client/node_modules, with the kit's quantization (16-bit positions and UVs,
// 10-bit normals). Images and materials are kept as they are.
//
//   node tools/blender/draco_glb.cjs client/public/models/<slug>.glb [...]

const fs = require('fs');
const path = require('path');

const DECODER = path.join(__dirname, '..', '..', 'client', 'node_modules', 'three', 'examples', 'jsm', 'libs', 'draco', 'draco_decoder.js');
const ENCODER = path.join(__dirname, '..', '..', 'client', 'node_modules', 'three', 'examples', 'jsm', 'libs', 'draco', 'draco_encoder.js');
const COMPONENTS = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4 };
const QUANT = { POSITION: 16, NORMAL: 10, TEXCOORD: 16, GENERIC: 12 };

function loadEncoder(file = ENCODER) {
  // the client package is an ES module package, so evaluate the UMD file as CommonJS by hand
  const mod = { exports: {} };
  new Function('module', 'exports', 'require', '__filename', '__dirname', fs.readFileSync(file, 'utf8'))(
    mod, mod.exports, require, file, path.dirname(file));
  const factory = mod.exports;
  return new Promise((resolve) => { factory({ onModuleLoaded: (m) => resolve({ M: m }) }); });  // wrapped: the module object is a thenable
}

function readGlb(buf) {
  if (buf.readUInt32LE(0) !== 0x46546c67) throw new Error('not a GLB');
  let off = 12, json = null, bin = null;
  while (off < buf.length) {
    const len = buf.readUInt32LE(off), type = buf.readUInt32LE(off + 4);
    const chunk = buf.subarray(off + 8, off + 8 + len);
    if (type === 0x4e4f534a) json = JSON.parse(chunk.toString('utf8'));
    else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  return { json, bin };
}

function accessorData(json, bin, idx) {
  const acc = json.accessors[idx];
  const bv = json.bufferViews[acc.bufferView];
  const n = COMPONENTS[acc.type];
  const start = (bv.byteOffset || 0) + (acc.byteOffset || 0);
  const count = acc.count * n;
  const slice = bin.buffer.slice(bin.byteOffset + start, bin.byteOffset + start + count * (acc.componentType === 5126 || acc.componentType === 5125 ? 4 : 2));
  if (acc.componentType === 5126) return new Float32Array(slice);
  if (acc.componentType === 5125) return new Uint32Array(slice);
  if (acc.componentType === 5123) return Uint32Array.from(new Uint16Array(slice));
  throw new Error('unsupported componentType ' + acc.componentType);
}

function encodePrimitive(M, json, bin, prim) {
  const enc = new M.Encoder();
  const builder = new M.MeshBuilder();
  const mesh = new M.Mesh();
  const idx = accessorData(json, bin, prim.indices);
  builder.AddFacesToMesh(mesh, idx.length / 3, idx);
  const ids = {};
  for (const [name, a] of Object.entries(prim.attributes)) {
    const acc = json.accessors[a];
    if (acc.componentType === 5123 && acc.normalized && name.startsWith('COLOR')) {   // 16-bit vertex colours (far models)
      ids[name] = builder.AddUInt16Attribute(mesh, M.COLOR, acc.count, COMPONENTS[acc.type], Uint16Array.from(accessorData(json, bin, a)));
      continue;
    }
    if (acc.componentType !== 5126) throw new Error('attribute ' + name + ' is not float');
    const data = accessorData(json, bin, a);
    const kind = name === 'POSITION' ? M.POSITION : name === 'NORMAL' ? M.NORMAL : name.startsWith('TEXCOORD') ? M.TEX_COORD : M.GENERIC;
    ids[name] = builder.AddFloatAttributeToMesh(mesh, kind, acc.count, COMPONENTS[acc.type], data);
  }
  enc.SetAttributeQuantization(M.POSITION, QUANT.POSITION);
  enc.SetAttributeQuantization(M.NORMAL, QUANT.NORMAL);
  enc.SetAttributeQuantization(M.TEX_COORD, QUANT.TEXCOORD);
  enc.SetAttributeQuantization(M.GENERIC, QUANT.GENERIC);
  enc.SetSpeedOptions(3, 3);
  enc.SetEncodingMethod(M.MESH_EDGEBREAKER_ENCODING);
  const out = new M.DracoInt8Array();
  const len = enc.EncodeMeshToDracoBuffer(mesh, out);
  if (!len) throw new Error('draco encoding failed');
  const bytes = Buffer.alloc(len);
  for (let i = 0; i < len; i++) bytes[i] = out.GetValue(i);
  M.destroy(out); M.destroy(mesh); M.destroy(builder); M.destroy(enc);
  // edgebreaker may split non-manifold vertices: the accessors must give the decoded vertex count
  const dec = new DM.Decoder(); const db = new DM.DecoderBuffer(); db.Init(new Int8Array(bytes), bytes.length);
  const dm = new DM.Mesh(); const st = dec.DecodeBufferToMesh(db, dm);
  if (!st.ok()) throw new Error('draco round trip failed: ' + st.error_msg());
  const points = dm.num_points();
  DM.destroy(dm); DM.destroy(db); DM.destroy(dec);
  return { bytes, ids, points };
}

let DM = null;

async function compress(file, M) {
  const { json, bin } = readGlb(fs.readFileSync(file));
  if ((json.extensionsUsed || []).includes('KHR_draco_mesh_compression')) { console.log(file, 'already Draco'); return; }
  const chunks = [];
  let size = 0;
  const views = [];
  const addView = (bytes) => {
    const pad = (4 - (size % 4)) % 4;
    if (pad) { chunks.push(Buffer.alloc(pad)); size += pad; }
    views.push({ buffer: 0, byteOffset: size, byteLength: bytes.length });
    chunks.push(bytes); size += bytes.length;
    return views.length - 1;
  };
  // keep every bufferView that isn't a mesh accessor's (images)
  const meshViews = new Set();
  for (const m of json.meshes) for (const p of m.primitives) {
    for (const a of [p.indices, ...Object.values(p.attributes)]) meshViews.add(json.accessors[a].bufferView);
  }
  const remap = {};
  json.bufferViews.forEach((bv, i) => {
    if (meshViews.has(i)) return;
    remap[i] = addView(Buffer.from(bin.subarray(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength)));
    for (const k of ['byteStride', 'target']) if (bv[k] !== undefined) views[remap[i]][k] = bv[k];
  });
  for (const m of json.meshes) for (const p of m.primitives) {
    if (p.mode !== undefined && p.mode !== 4) throw new Error('only triangle primitives');
    const { bytes, ids, points } = encodePrimitive(M, json, bin, p);
    for (const a of Object.values(p.attributes)) json.accessors[a].count = points;
    const v = addView(bytes);
    p.extensions = Object.assign(p.extensions || {}, { KHR_draco_mesh_compression: { bufferView: v, attributes: ids } });
    for (const a of [p.indices, ...Object.values(p.attributes)]) {
      delete json.accessors[a].bufferView; delete json.accessors[a].byteOffset;
    }
  }
  for (const im of json.images || []) if (im.bufferView !== undefined) im.bufferView = remap[im.bufferView];
  for (const acc of json.accessors) if (acc.bufferView !== undefined) acc.bufferView = remap[acc.bufferView];
  json.bufferViews = views;
  const total = Buffer.concat(chunks);
  const binPad = Buffer.concat([total, Buffer.alloc((4 - (total.length % 4)) % 4)]);
  json.buffers = [{ byteLength: binPad.length }];
  json.extensionsUsed = [...new Set([...(json.extensionsUsed || []), 'KHR_draco_mesh_compression'])];
  json.extensionsRequired = [...new Set([...(json.extensionsRequired || []), 'KHR_draco_mesh_compression'])];
  let js = Buffer.from(JSON.stringify(json), 'utf8');
  js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); header.writeUInt32LE(2, 4); header.writeUInt32LE(12 + 8 + js.length + 8 + binPad.length, 8);
  const ch = (len, type) => { const b = Buffer.alloc(8); b.writeUInt32LE(len, 0); b.writeUInt32LE(type, 4); return b; };
  const before = fs.statSync(file).size;
  fs.writeFileSync(file, Buffer.concat([header, ch(js.length, 0x4e4f534a), js, ch(binPad.length, 0x004e4942), binPad]));
  console.log('%s: %s MB -> %s MB', path.basename(file), (before / 1e6).toFixed(2), (fs.statSync(file).size / 1e6).toFixed(2));
}

(async () => {
  const { M } = await loadEncoder();
  DM = (await loadEncoder(DECODER)).M;
  for (const f of process.argv.slice(2)) await compress(f, M);
})().catch((e) => { console.error(e); process.exit(1); });
