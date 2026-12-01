// Street View capture helpers, injected into a google.com/maps tab (the preview browser) with
// preview_evaluate. Direct image fetches from outside the page return 403; from inside a Maps tab
// the photometa and tile endpoints answer normally. Results leave the page as browser downloads.
//
//   await svCrawl([[lat, lon], ...], radius)  -> {id: {id, lat, lon, elev, yaw, pitch, roll}}
//                                                 official (Google) panoramas near each point
//   await svStitch(id, zoom=4)                -> downloads pano_<id>_z<zoom>.jpg (equirect,
//                                                 6656x3328 at zoom 4; image centre = pano yaw)
//   svSaveMeta(name)                          -> downloads the crawled metadata as JSON
//
// Then cut posed frames with tools/blender/refs_tool/sv_frame.py.
(() => {
  const SI = (la, lo, r) => `https://www.google.com/maps/photometa/si/v1?authuser=0&hl=en&gl=us&pb=!1m4!1smaps_sv.tactile!11m2!2m1!1b1!2m4!1m2!3d${la}!4d${lo}!2d${r}!3m17!1m2!1m1!1e2!2m2!1sen!2sus!9m1!1e2!11m8!1m3!1e2!2b1!3e2!1m3!1e3!2b1!3e2!4m61!1e1!1e2!1e3!1e4!1e5!1e6!1e8!1e12!1e17!2m1!1e1!4m1!1i48!5m1!1e1!5m1!1e2!6m1!1e1!6m1!1e2!9m36!1m3!1e2!2b1!3e2!1m3!1e2!2b0!3e3!1m3!1e3!2b1!3e2!1m3!1e3!2b0!3e3!1m3!1e8!2b0!3e3!1m3!1e1!2b0!3e3!1m3!1e4!2b0!3e3!1m3!1e10!2b1!3e2!1m3!1e10!2b0!3e3!11m2!3m1!4b1`;
  // official panoramas are type 2: [[2,"id"],null,[[null,null,lat,lon],[elev(,null,alt)],[yaw,pitch,roll]]]
  const LINK = /\[\[2,"([^"]+)"\],null,\[\[null,null,([-\d.]+),([-\d.]+)\],\[([-\d.]+)(?:,null,([-\d.]+))?\],\[([-\d.]+),([-\d.]+),([-\d.]+)\]\]\]/g;
  const P = (window.__svPanos = window.__svPanos || {});

  window.svCrawl = async (points, radius = 15) => {
    for (const [la, lo] of points) {
      const t = await (await fetch(SI(la, lo, radius))).text();
      let m;
      while ((m = LINK.exec(t))) P[m[1]] = { id: m[1], lat: +m[2], lon: +m[3], elev: +m[4], yaw: +m[6], pitch: +m[7], roll: +m[8] };
      const head = t.match(/\[\[3\],\[2,"([^"]+)"\]/);
      const date = t.match(/\[\[(20\d\d),(\d+)\]\]/);
      if (head && P[head[1]] && date) P[head[1]].date = `${date[1]}-${date[2].padStart(2, '0')}`;
    }
    return P;
  };

  const download = (blob, name) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  window.svStitch = async (id, zoom = 4) => {
    const W = 416 * 2 ** zoom, H = W / 2;
    const cols = Math.ceil(W / 512), rows = Math.ceil(H / 512);
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    const jobs = [];
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) jobs.push((async () => {
      const r = await fetch(`https://streetviewpixels-pa.googleapis.com/v1/tile?cb_client=maps_sv.tactile&panoid=${id}&x=${x}&y=${y}&zoom=${zoom}&nbt=1&fover=2`);
      if (!r.ok) return 0;
      g.drawImage(await createImageBitmap(await r.blob()), x * 512, y * 512);
      return 1;
    })());
    const ok = (await Promise.all(jobs)).reduce((a, b) => a + b, 0);
    const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
    download(blob, `pano_${id}_z${zoom}.jpg`);
    return [id, ok, cols * rows, blob.size];
  };

  window.svSaveMeta = (name = 'panos_meta.json') => download(new Blob([JSON.stringify(P)], { type: 'application/json' }), name);
  return 'sv helpers ready';
})();
