// Street View reference capture, run inside a google.com/maps tab (the preview browser).
//
// Direct tile/thumbnail requests from outside the browser return 403, but the Maps page can fetch
// pano metadata and tiles same-site. This script:
//   SV.meta(panoid)            -> {id, lat, lon, alt, heading, tilt, roll, levels, links:[{id,lat,lon}]}
//   SV.crawl(seed, box, max)   -> panos inside box {s,w,n,e} reached through the neighbour graph
//   SV.capture(cfg)            -> stitches the equirectangular pano and reprojects exact
//                                 perspective frames (heading, pitch, horizontal fov), then POSTs
//                                 each JPEG + its pose to the local receiver (svrefs.py serve).
// Load it with SV_LOAD (see svrefs.py) or paste it into the page; everything hangs off window.SV.
(() => {
  const PB = '!4m57!1e1!1e2!1e3!1e4!1e5!1e6!1e8!1e12!2m1!1e1!4m1!1i48!5m1!1e1!5m1!1e2!6m1!1e1!6m1!1e2' +
    '!9m36!1m3!1e2!2b1!3e2!1m3!1e2!2b0!3e3!1m3!1e3!2b1!3e2!1m3!1e3!2b0!3e3!1m3!1e8!2b0!3e3!1m3!1e1!2b0!3e3' +
    '!1m3!1e4!2b0!3e3!1m3!1e10!2b1!3e2!1m3!1e10!2b0!3e3';
  const NUM = '(-?[\\d.e-]+)';
  const RE = new RegExp('\\[\\[2,"([\\w-]{22})"\\],null,\\[\\[null,null,' + NUM + ',' + NUM + '\\],\\[' + NUM +
    ',null,' + NUM + '\\],\\[' + NUM + ',' + NUM + ',' + NUM + '\\]', 'g');

  async function meta(id) {
    const u = 'https://www.google.com/maps/photometa/v1?authuser=0&hl=en&gl=us&pb=!1m4!1smaps_sv.tactile!11m2!2m1!1b1' +
      '!2m2!1sen!2sus!3m3!1m2!1e2!2s' + id + PB;
    const t = await (await fetch(u)).text();
    const all = [...t.matchAll(RE)].map(m => ({ id: m[1], lat: +m[2], lon: +m[3], alt: +m[4], ground: +m[5],
      heading: +m[6], tilt: +m[7], roll: +m[8] }));
    const self = all.find(p => p.id === id);
    if (!self) throw new Error('no metadata for ' + id);
    // tile pyramid: [2,2,[H,W],[[[[h0,w0]],[[h1,w1]],...]],[512,512]] (sizes differ between camera generations)
    const lv = t.match(/\[\d+,\d+,\[\d+,\d+\],\[\[((?:,?\[\[\d+,\d+\]\])+)\]/);
    const levels = lv ? [...lv[1].matchAll(/\[(\d+),(\d+)\]/g)].map(m => [+m[2], +m[1]]) : null; // [w, h]
    const date = (t.match(/\[(20\d\d),(\d{1,2})\]/) || []).slice(1).join('-');
    const seen = new Set([id]);
    const links = all.filter(p => !seen.has(p.id) && seen.add(p.id));
    return { ...self, levels, date, links };
  }

  async function crawl(seed, box, max = 400) {
    const out = new Map(), queue = [seed], inBox = p => p.lat >= box.s && p.lat <= box.n && p.lon >= box.w && p.lon <= box.e;
    while (queue.length && out.size < max) {
      const id = queue.shift();
      if (out.has(id)) continue;
      let m;
      try { m = await meta(id); } catch (e) { continue; }
      out.set(id, { id, lat: m.lat, lon: m.lon, heading: m.heading, date: m.date });
      for (const l of m.links) if (!out.has(l.id) && inBox(l)) queue.push(l.id);
    }
    return [...out.values()];
  }

  async function stitch(id, m, zoom) {
    const [W, H] = m.levels[zoom];
    const cv = new OffscreenCanvas(W, H), cx = cv.getContext('2d');
    const jobs = [];
    for (let y = 0; y < Math.ceil(H / 512); y++) for (let x = 0; x < Math.ceil(W / 512); x++) {
      const u = `https://streetviewpixels-pa.clients6.google.com/v1/tile?cb_client=maps_sv.tactile&panoid=${id}&x=${x}&y=${y}&zoom=${zoom}&nbt=1&fover=2`;
      jobs.push(fetch(u).then(r => r.blob()).then(b => createImageBitmap(b)).then(bm => cx.drawImage(bm, x * 512, y * 512)).catch(() => 0));
    }
    await Promise.all(jobs);
    return { W, H, px: cx.getImageData(0, 0, W, H).data };
  }

  // Perspective frame: heading/pitch in degrees (pitch + up), fov = horizontal field of view.
  function project(pano, m, v) {
    const { W, H, px } = pano, w = v.w || 1600, h = v.h || 1000;
    const out = new ImageData(w, h), o = out.data, D = Math.PI / 180;
    const f = (w / 2) / Math.tan(v.fov * D / 2), hd = v.heading * D, pt = v.pitch * D;
    const fwd = [Math.sin(hd) * Math.cos(pt), Math.cos(hd) * Math.cos(pt), Math.sin(pt)];
    const rgt = [Math.cos(hd), -Math.sin(hd), 0];
    const up = [rgt[1] * fwd[2] - rgt[2] * fwd[1], rgt[2] * fwd[0] - rgt[0] * fwd[2], rgt[0] * fwd[1] - rgt[1] * fwd[0]];
    const h0 = m.heading;
    for (let j = 0; j < h; j++) {
      const y = -(j + 0.5 - h / 2) / f;
      for (let i = 0; i < w; i++) {
        const x = (i + 0.5 - w / 2) / f;
        const dx = fwd[0] + x * rgt[0] + y * up[0], dy = fwd[1] + x * rgt[1] + y * up[1], dz = fwd[2] + x * rgt[2] + y * up[2];
        const az = Math.atan2(dx, dy) / D, el = Math.atan2(dz, Math.hypot(dx, dy)) / D;
        let uu = (((az - h0) / 360 + 0.5) % 1 + 1) % 1 * W - 0.5, vv = (0.5 - el / 180) * H - 0.5;
        const x0 = Math.floor(uu), y0 = Math.max(0, Math.min(H - 2, Math.floor(vv))), fx = uu - x0, fy = Math.max(0, Math.min(1, vv - y0));
        const xa = (x0 + W) % W, xb = (x0 + 1) % W, k = (j * w + i) * 4;
        for (let c = 0; c < 3; c++) {
          const a = px[(y0 * W + xa) * 4 + c], b = px[(y0 * W + xb) * 4 + c];
          const cc = px[((y0 + 1) * W + xa) * 4 + c], d = px[((y0 + 1) * W + xb) * 4 + c];
          o[k + c] = (a * (1 - fx) + b * fx) * (1 - fy) + (cc * (1 - fx) + d * fx) * fy;
        }
        o[k + 3] = 255;
      }
    }
    return out;
  }

  async function post(port, path, body) {
    const r = await fetch(`http://127.0.0.1:${port}/upload?p=${encodeURIComponent(path)}`, { method: 'POST', body });
    if (!r.ok) throw new Error('upload failed ' + r.status + ' ' + path);
  }

  // cfg: {panoid, dir: 'haines_hall/refs', port: 8765, zoom: 4, views: [{name, heading, pitch, fov, w, h, note}]}
  async function capture(cfg) {
    const m = await meta(cfg.panoid), zoom = Math.min(cfg.zoom ?? 4, m.levels.length - 1);
    const pano = await stitch(cfg.panoid, m, zoom), done = [];
    for (const v of cfg.views) {
      const img = project(pano, m, v);
      const cv = new OffscreenCanvas(img.width, img.height);
      cv.getContext('2d').putImageData(img, 0, 0);
      const blob = await cv.convertToBlob({ type: 'image/jpeg', quality: 0.9 });
      const file = v.name + '.jpg';
      const pose = { file, lat: m.lat, lon: m.lon, heading: v.heading, pitch: v.pitch, fov: v.fov,
        height: v.height ?? 2.5, panoid: cfg.panoid, pano_date: m.date, pano_heading: m.heading,
        pano_tilt: m.tilt, pano_roll: m.roll, alt: m.alt, note: v.note || '' };
      await post(cfg.port || 8765, cfg.dir + '/' + file, blob);
      await post(cfg.port || 8765, cfg.dir + '/' + v.name + '.pose.json', JSON.stringify(pose));
      done.push(file);
    }
    return { date: m.date, lat: m.lat, lon: m.lon, done };
  }

  async function save(port, path, obj) { await post(port || 8765, path, JSON.stringify(obj, null, 1)); return path; }

  window.SV = { meta, crawl, capture, save };
  return 'SV ready';
})();
