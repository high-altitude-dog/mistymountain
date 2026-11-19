// Misty Mountain Safety: "likely event area uphill" from an NRCan elevation grid.
// No network calls: the grid ships with the app (blackcomb-dem.bin + blackcomb-dem.json).
// Works in the browser (window.MistyUphill) and in Node (module.exports) for tests.
(function (root) {
  'use strict';
  const M_PER_DEG_LAT = 111320;

  // hdr: the JSON header; buf: ArrayBuffer of uint16 LE decimetres, row 0 = north.
  function create(hdr, buf) {
    const { rows, cols, north, west, dlat, dlon } = hdr;
    const raw = new Uint16Array(buf);
    if (raw.length !== rows * cols) throw new Error('DEM size mismatch');
    const z = new Float32Array(rows * cols);
    for (let i = 0; i < z.length; i++) z[i] = raw[i] / 10;
    // Smooth twice with a 7x7 box (about 60 m each way) so the path follows the
    // fall line of the slope rather than every bump.
    const s = blur(blur(z, rows, cols, 3), rows, cols, 3);
    const latMid = north - (rows * dlat) / 2;
    const mx = dlon * M_PER_DEG_LAT * Math.cos(latMid * Math.PI / 180); // metres per column
    const my = dlat * M_PER_DEG_LAT;                                      // metres per row

    const toRC = (lat, lon) => [(north - lat) / dlat, (lon - west) / dlon];
    const inside = (r, c) => r >= 1 && c >= 1 && r <= rows - 2 && c <= cols - 2;
    function sample(g, r, c) {
      const r0 = Math.floor(r), c0 = Math.floor(c), ar = r - r0, ac = c - c0, i = r0 * cols + c0;
      return g[i] * (1 - ar) * (1 - ac) + g[i + 1] * (1 - ar) * ac + g[i + cols] * ar * (1 - ac) + g[i + cols + 1] * ar * ac;
    }
    function elevation(lat, lon) {
      const [r, c] = toRC(lat, lon);
      return inside(r, c) ? sample(z, r, c) : null;
    }
    // Uphill gradient in metres of climb per metre, as [north, east].
    function gradient(r, c) {
      const dzE = (sample(s, r, c + 1) - sample(s, r, c - 1)) / (2 * mx);
      const dzN = (sample(s, r - 1, c) - sample(s, r + 1, c)) / (2 * my);
      return [dzN, dzE];
    }

    // Walk up the fall line from (lat, lon) for up to opts.distance metres.
    // Stops early on flat ground (slope under opts.minSlope) or at the grid edge.
    function uphill(lat, lon, opts) {
      const o = Object.assign({ distance: 1000, step: 15, minSlope: 0.03 }, opts);
      let [r, c] = toRC(lat, lon);
      if (!inside(r, c)) return null;
      const path = [[lat, lon]];
      const z0 = sample(z, r, c);
      let walked = 0, prev = null;
      while (walked < o.distance) {
        let [gn, ge] = gradient(r, c);
        const mag = Math.hypot(gn, ge);
        if (mag < o.minSlope) break;
        gn /= mag; ge /= mag;
        // Damp sudden turns: blend with the previous heading.
        if (prev) { gn = 0.6 * gn + 0.4 * prev[0]; ge = 0.6 * ge + 0.4 * prev[1]; const m = Math.hypot(gn, ge); gn /= m; ge /= m; }
        const nr = r - (gn * o.step) / my, nc = c + (ge * o.step) / mx;
        if (!inside(nr, nc)) break;
        if (sample(s, nr, nc) <= sample(s, r, c)) break; // reached a ridge or top
        r = nr; c = nc; prev = [gn, ge]; walked += o.step;
        path.push([north - r * dlat, west + c * dlon]);
      }
      const end = path[path.length - 1];
      return { path, metres: walked, climb: Math.round(sample(z, r, c) - z0), start: path[0], end };
    }
    return { elevation, uphill, header: hdr };
  }

  function blur(src, rows, cols, k) {
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length);
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let sum = 0, n = 0;
      for (let d = -k; d <= k; d++) { const cc = c + d; if (cc >= 0 && cc < cols) { sum += src[r * cols + cc]; n++; } }
      tmp[r * cols + c] = sum / n;
    }
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let sum = 0, n = 0;
      for (let d = -k; d <= k; d++) { const rr = r + d; if (rr >= 0 && rr < rows) { sum += tmp[rr * cols + c]; n++; } }
      out[r * cols + c] = sum / n;
    }
    return out;
  }

  // Leaflet helper: frame the staff member's position plus the uphill path.
  // Falls back to the caller's normal view (returns false) when there is no useful path.
  function frame(map, dem, pos, opts) {
    const o = Object.assign({ distance: 1000, minZoom: 14, maxZoom: 16.5, minMetres: 150 }, opts);
    const u = dem && pos ? dem.uphill(pos.lat, pos.lng, { distance: o.distance }) : null;
    if (!u) return false;
    // Keep only the part of the path that lies on the map (o.bounds: the map's bounds).
    if (o.bounds) {
      const mb = L.latLngBounds(o.bounds), k = u.path.findIndex(p => !mb.contains(p));
      if (k > 0) { u.metres = Math.round(u.metres * (k - 1) / (u.path.length - 1)); u.path = u.path.slice(0, k); u.end = u.path[k - 1]; }
    }
    if (u.metres < o.minMetres) return false;
    const b = L.latLngBounds(u.path);
    // Extra padding on the downhill side keeps the dot inside the frame, not on its edge.
    const dN = u.end[0] - u.start[0], dE = u.end[1] - u.start[1];
    const pad = 28, big = 64;
    map.fitBounds(b, {
      paddingTopLeft: [dE > 0 ? big : pad, dN < 0 ? big : pad],
      paddingBottomRight: [dE < 0 ? big : pad, dN > 0 ? big : pad],
      maxZoom: o.maxZoom,
    });
    if (map.getZoom() < o.minZoom) map.setZoom(o.minZoom);
    return u;
  }

  const api = { create, frame };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MistyUphill = api;
})(typeof window !== 'undefined' ? window : globalThis);
