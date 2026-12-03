// Sportág-specifikus („niche”) kiadások: a könyv a fő sportághoz igazítja a mutatók sorrendjét,
// a mérföldköveket, a jelvényeket, a havi diagram mértékét és a díszítő motívumot.
//
// Csak valós adatokból számolunk; a motívumok tisztán díszítő minták (borító, fejezetnyitó, kolofon),
// a térképekre és a profilokra soha nem kerülnek, így nem kelthetik valódi domborzat látszatát.
import { activityType } from '../format.js';

const EVEREST = 8848.86;
const CHANNEL = 33300; // La Manche-csatorna legkeskenyebb pontja (Dover–Calais), méterben

export const NICHES = {
  run: {
    types: ['Run', 'TrailRun', 'VirtualRun'],
    motif: 'lanes',
    monthly: 'distance',
    order: ['distance', 'pace', 'time', 'hr', 'elevation', 'weather', 'power', 'calories', 'high', 'kudos'],
  },
  trail: {
    types: ['TrailRun', 'Run', 'VirtualRun'],
    motif: 'contour',
    monthly: 'elevation',
    order: ['distance', 'elevation', 'vert', 'time', 'pace', 'high', 'hr', 'weather', 'calories', 'kudos'],
  },
  road: {
    types: ['Ride', 'VirtualRide', 'EBikeRide', 'Velomobile', 'Handcycle'],
    motif: 'stripes',
    monthly: 'distance',
    order: ['distance', 'pace', 'elevation', 'power', 'time', 'hr', 'weather', 'calories', 'high', 'kudos'],
  },
  offroad: {
    types: ['GravelRide', 'MountainBikeRide', 'EMountainBikeRide'],
    motif: 'contour',
    monthly: 'distance',
    order: ['distance', 'elevation', 'vert', 'pace', 'time', 'high', 'power', 'hr', 'weather', 'kudos'],
  },
  hike: {
    types: ['Hike', 'Walk', 'Snowshoe'],
    motif: 'contour',
    monthly: 'elevation',
    order: ['distance', 'elevation', 'high', 'time', 'vert', 'pace', 'weather', 'hr', 'calories', 'kudos'],
  },
  snow: {
    types: ['AlpineSki', 'BackcountrySki', 'NordicSki', 'Snowboard', 'Snowshoe', 'RollerSki'],
    motif: 'contour',
    monthly: 'elevation',
    order: ['elevation', 'high', 'distance', 'time', 'vert', 'pace', 'weather', 'hr', 'calories', 'kudos'],
  },
  swim: {
    types: ['Swim'],
    motif: 'waves',
    monthly: 'distance',
    order: ['distance', 'pace', 'time', 'hr', 'calories', 'weather', 'kudos'],
  },
  paddle: {
    types: ['Kayaking', 'Canoeing', 'StandUpPaddling', 'Rowing', 'VirtualRow'],
    motif: 'waves',
    monthly: 'distance',
    order: ['distance', 'pace', 'time', 'hr', 'weather', 'calories', 'kudos'],
  },
};

const climbDensity = (a) => (a.distance > 0 ? (a.total_elevation_gain || 0) / (a.distance / 1000) : 0);

/**
 * A könyv kiadása: kézzel választott, vagy (auto) az a sportágcsalád, amely a mozgásidő legalább 45%-át adja.
 * A futáson belül terepfutó a kiadás, ha a terepfutások aránya vagy a futások átlagos meredeksége jelentős.
 */
export function detectNiche(acts, choice = 'auto') {
  if (choice === 'off') return null;
  if (Object.hasOwn(NICHES, choice)) return choice;
  const time = (a) => a.moving_time || a.elapsed_time || 0;
  const total = acts.reduce((t, a) => t + time(a), 0);
  if (!total) return null;
  const share = {};
  for (const [key, n] of Object.entries(NICHES)) {
    if (key === 'trail') continue;
    const types = new Set(n.types);
    share[key] = acts.filter((a) => types.has(activityType(a))).reduce((t, a) => t + time(a), 0) / total;
  }
  const [best, frac] = Object.entries(share).sort((a, b) => b[1] - a[1])[0];
  if (frac < 0.45) return null;
  if (best === 'run') {
    const runs = acts.filter((a) => ['Run', 'TrailRun', 'VirtualRun'].includes(activityType(a)));
    const trailTime = runs.filter((a) => activityType(a) === 'TrailRun').reduce((t, a) => t + time(a), 0);
    const dist = runs.reduce((t, a) => t + (a.distance || 0), 0);
    const climb = runs.reduce((t, a) => t + (a.total_elevation_gain || 0), 0);
    const runTime = runs.reduce((t, a) => t + time(a), 0);
    if (trailTime / Math.max(runTime, 1) >= 0.3 || (dist > 0 && climb / (dist / 1000) >= 20)) return 'trail';
  }
  return best;
}

export function nicheActs(niche, acts) {
  if (!NICHES[niche]) return [];
  const types = new Set(NICHES[niche].types);
  return acts.filter((a) => types.has(activityType(a)));
}

/** Mutatók sorrendje a kiadás szerint (az ismeretlen kulcsok a végére kerülnek, eredeti sorrendben). */
export function orderStats(niche, stats) {
  const order = NICHES[niche]?.order;
  if (!order) return stats;
  const rank = (k) => {
    const i = order.indexOf(k);
    return i < 0 ? 99 : i;
  };
  return stats.map((s, i) => [s, i]).sort((a, b) => rank(a[0][2]) - rank(b[0][2]) || a[1] - b[1]).map(([s]) => s);
}

/** Szint/km (szintemelkedés kilométerenként), csak hegyi kiadásokban és érdemi emelkedésnél. */
export function vertStat(niche, a, f) {
  if (!['trail', 'offroad', 'hike', 'snow'].includes(niche)) return null;
  if (!(a.distance > 1000) || !(a.total_elevation_gain > 30)) return null;
  const v = climbDensity(a);
  return f.imperial ? `${f.n0(v * 5.28)} ft/mi` : `${f.n0(v)} m/km`;
}

/** Jelvény egy kiemelkedő aktivitáshoz (pl. félmaraton, 100 km+, 1000 m+ szint); null, ha nincs. */
export function badge(niche, a, f) {
  if (!NICHES[niche]?.types.includes(activityType(a))) return null;
  const km = (a.distance || 0) / 1000;
  const up = a.total_elevation_gain || 0;
  switch (niche) {
    case 'run':
    case 'trail':
      if (km >= 50) return f.t('bdgUltra');
      if (km >= 42.195) return f.t('bdgMarathon');
      if (km >= 21.0975) return f.t('bdgHalf');
      if (niche === 'trail' && up >= 1000) return f.t('bdgVert', { v: f.elevation(1000) });
      return null;
    case 'road':
    case 'offroad':
      if (km >= 200) return f.t('bdgKm', { v: f.imperial ? '125 mi' : '200 km' });
      if (km >= 100) return f.t('bdgKm', { v: f.imperial ? '62 mi' : '100 km' });
      if (up >= 2000) return f.t('bdgVert', { v: f.elevation(2000) });
      return null;
    case 'hike':
    case 'snow':
      if (up >= 1000) return f.t('bdgVert', { v: f.elevation(1000) });
      if (km >= 30) return f.t('bdgKm', { v: f.imperial ? '18 mi' : '30 km' });
      return null;
    case 'swim':
      if (km >= 3.8) return f.t('bdgIronSwim');
      if (km >= 1.9) return f.t('bdgHalfIronSwim');
      return null;
    case 'paddle':
      if (km >= 30) return f.t('bdgKm', { v: f.imperial ? '18 mi' : '30 km' });
      return null;
    default:
      return null;
  }
}

const times = (f, x) => `${f.n1(x)}×`;

/**
 * A kiadás mérföldkövei: [címke, érték, aktivitás?] – az áttekintésben és (rövidítve) a fejezetnyitókon.
 * Az aktivitás (ha van) a hozzá tartozó oldalra mutató hivatkozáshoz kell.
 */
export function milestones(niche, allActs, f) {
  const acts = nicheActs(niche, allActs);
  if (!acts.length) return [];
  const km = (a) => (a.distance || 0) / 1000;
  const count = (fn) => acts.filter(fn).length;
  const sum = (fn) => acts.reduce((t, a) => t + (fn(a) || 0), 0);
  const best = (fn, ok = () => true) => acts.filter(ok).reduce((b, a) => (b == null || fn(a) > fn(b) ? a : b), null);
  const days = new Set(acts.map((a) => (a.start_date_local || '').slice(0, 10))).size;
  const out = [];
  const add = (label, value, a = null) => out.push([label, value, a]);
  const everest = sum((a) => a.total_elevation_gain) / EVEREST;
  switch (niche) {
    case 'run':
    case 'trail': {
      add(f.t('ms10k'), f.n0(count((a) => km(a) >= 10)));
      add(f.t('msHalf'), f.n0(count((a) => km(a) >= 21.0975)));
      add(f.t('msMarathon'), f.n0(count((a) => km(a) >= 42.195)));
      if (niche === 'trail') {
        add(f.t('msEverest'), times(f, everest));
        const steep = best(climbDensity, (a) => km(a) >= 5);
        if (steep && climbDensity(steep) > 10) add(f.t('msSteepest'), vertStat('trail', steep, f), steep);
      } else {
        const fast = best((a) => a.average_speed || 0, (a) => km(a) >= 10 && a.average_speed > 0);
        if (fast) add(f.t('msFastest10'), f.speedOrPace(fast).value, fast);
      }
      break;
    }
    case 'road':
    case 'offroad': {
      add(f.t('msCentury'), f.n0(count((a) => km(a) >= 100)));
      add(f.t('msEverest'), times(f, everest));
      if (niche === 'road') {
        add(f.t('ms200'), f.n0(count((a) => km(a) >= 200)));
        const fast = best((a) => a.average_speed || 0, (a) => km(a) >= 50 && a.average_speed > 0);
        if (fast) add(f.t('msFastest50'), f.speedOrPace(fast).value, fast);
      } else {
        add(f.t('ms1000'), f.n0(count((a) => (a.total_elevation_gain || 0) >= 1000)));
        const steep = best(climbDensity, (a) => km(a) >= 10);
        if (steep && climbDensity(steep) > 5) add(f.t('msSteepest'), vertStat('offroad', steep, f), steep);
      }
      break;
    }
    case 'hike':
    case 'snow': {
      add(f.t('msEverest'), times(f, everest));
      add(f.t('ms1000'), f.n0(count((a) => (a.total_elevation_gain || 0) >= 1000)));
      const high = best((a) => a.elev_high || 0, (a) => a.elev_high != null);
      if (high?.elev_high > 0) add(f.t('msHighest'), f.elevation(high.elev_high), high);
      add(niche === 'snow' ? f.t('msSnowDays') : f.t('msDays'), f.n0(days));
      break;
    }
    case 'swim':
    case 'paddle': {
      add(f.t('msChannel'), times(f, sum((a) => a.distance) / CHANNEL));
      const long = best(km);
      if (long?.distance) add(f.t('msLongest'), f.distance(long.distance), long);
      const fast = best((a) => a.average_speed || 0, (a) => km(a) >= (niche === 'swim' ? 1 : 5) && a.average_speed > 0);
      if (fast) add(niche === 'swim' ? f.t('msFastestSwim') : f.t('msFastestPaddle'), f.speedOrPace(fast).value, fast);
      add(f.t('msWaterDays'), f.n0(days));
      break;
    }
    default:
      break;
  }
  return out.slice(0, 4);
}

// ---------------------------------------------------------------------- díszítő motívumok

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hashSeed(str) {
  let h = 2166136261;
  for (const ch of String(str)) h = Math.imul(h ^ ch.codePointAt(0), 16777619);
  return h >>> 0;
}

/**
 * Motívum kirajzolása egy (x, y, w, h) keretbe, vágva. A vonalvastagság az oldal méretével arányos (s).
 * contour: szintvonalas „domborzat” (hegyi kiadások) · lanes: atlétikapálya-sávok (futás)
 * stripes: átlós versenycsíkok (országúti kerékpár) · waves: hullámvonalak (víz).
 */
export function drawMotif(doc, motif, x, y, w, h, { color, opacity = 0.16, seed = 1, s = 1 } = {}) {
  if (!motif || w <= 0 || h <= 0) return;
  doc.save();
  doc.rect(x, y, w, h).clip();
  // A vonalas minták kevesebb festéket visznek fel, mint a kitöltöttek: erősebb fedettséggel azonos súlyúak.
  doc.strokeColor(color).strokeOpacity(Math.min(1, opacity * 2)).lineJoin('round').lineCap('round');
  const r = rng(seed);
  if (motif === 'contour') contour(doc, x, y, w, h, r, s);
  else if (motif === 'lanes') lanes(doc, x, y, w, h, s);
  else if (motif === 'stripes') stripes(doc, x, y, w, h, r, s, color, opacity);
  else if (motif === 'waves') waves(doc, x, y, w, h, r, s);
  doc.restore();
}

/** Szintvonalak: néhány véletlen „domb” összegének izovonalai, marching squares módszerrel. */
function contour(doc, x, y, w, h, r, s) {
  const hills = Array.from({ length: 7 }, () => ({
    cx: r() * w, cy: r() * h, rad: (0.18 + r() * 0.32) * Math.max(w, h), amp: 0.5 + r() * 0.9,
  }));
  const ph = [r() * 6.28, r() * 6.28];
  const field = (px, py) => {
    let v = 0;
    for (const hl of hills) {
      const dx = px - hl.cx;
      const dy = py - hl.cy;
      v += hl.amp * Math.exp(-(dx * dx + dy * dy) / (hl.rad * hl.rad));
    }
    return v + 0.08 * Math.sin(px / w * 7 + ph[0]) * Math.cos(py / h * 5 + ph[1]);
  };
  const cell = Math.max(4, Math.min(w, h) / 70);
  const nx = Math.ceil(w / cell) + 1;
  const ny = Math.ceil(h / cell) + 1;
  const g = new Float64Array(nx * ny);
  let lo = Infinity;
  let hi = -Infinity;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const v = field(i * cell, j * cell);
      g[j * nx + i] = v;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  const levels = 22;
  for (let k = 1; k < levels; k++) {
    const t = lo + ((hi - lo) * k) / levels;
    const index = k % 5 === 0; // minden ötödik „főszintvonal” vastagabb, mint a turistatérképeken
    for (let j = 0; j < ny - 1; j++) {
      for (let i = 0; i < nx - 1; i++) {
        const a = g[j * nx + i];
        const b = g[j * nx + i + 1];
        const c = g[(j + 1) * nx + i + 1];
        const d = g[(j + 1) * nx + i];
        const code = (a > t ? 8 : 0) | (b > t ? 4 : 0) | (c > t ? 2 : 0) | (d > t ? 1 : 0);
        if (code === 0 || code === 15) continue;
        const px = x + i * cell;
        const py = y + j * cell;
        const lerp = (v1, v2) => (t - v1) / (v2 - v1);
        const top = [px + lerp(a, b) * cell, py];
        const right = [px + cell, py + lerp(b, c) * cell];
        const bottom = [px + lerp(d, c) * cell, py + cell];
        const left = [px, py + lerp(a, d) * cell];
        const segs = {
          1: [[left, bottom]], 2: [[bottom, right]], 3: [[left, right]], 4: [[top, right]],
          5: [[left, top], [bottom, right]], 6: [[top, bottom]], 7: [[left, top]], 8: [[left, top]],
          9: [[top, bottom]], 10: [[left, bottom], [top, right]], 11: [[top, right]], 12: [[left, right]],
          13: [[bottom, right]], 14: [[left, bottom]],
        }[code];
        for (const [p, q] of segs) doc.moveTo(...p).lineTo(...q);
      }
    }
    doc.lineWidth((index ? 1.3 : 0.6) * s).stroke();
  }
}

/** Atlétikapálya: fekvő stadionforma sávjai, a kanyar a keret jobb oldalán fut ki. */
function lanes(doc, x, y, w, h, s) {
  const unit = Math.min(Math.max(h, w * 0.3), w * 0.55); // sávban a magasság, álló lapon a szélesség a mérce
  const laneW = unit * 0.07;
  const r0 = unit * 0.42;
  const cx = x + w * 0.74; // a kanyar középpontja
  const cy = y + h * 0.62;
  for (let k = 0; k < 9; k++) {
    const r = r0 + k * laneW;
    // egyenes a bal szélig, félkör jobbra, vissza az egyenesen
    doc.moveTo(x - 10, cy - r).lineTo(cx, cy - r);
    doc.bezierCurveTo(cx + r * 0.5523, cy - r, cx + r, cy - r * 0.5523, cx + r, cy);
    doc.bezierCurveTo(cx + r, cy + r * 0.5523, cx + r * 0.5523, cy + r, cx, cy + r);
    doc.lineTo(x - 10, cy + r);
  }
  doc.lineWidth(1.2 * s).stroke();
  // lépcsőzetes rajtvonalak a kanyar előtt
  for (let k = 0; k < 8; k++) {
    const r = r0 + k * laneW;
    const xx = cx - w * 0.04 - k * laneW * 0.9;
    doc.moveTo(xx, cy - r).lineTo(xx, cy - r - laneW);
  }
  doc.lineWidth(1.6 * s).stroke();
}

/** Átlós versenycsíkok változó vastagsággal (mezek, a sebesség érzete). */
function stripes(doc, x, y, w, h, r, s, color, opacity) {
  const span = w + h;
  let p = -h;
  doc.fillColor(color).fillOpacity(opacity * 0.6);
  while (p < span) {
    const bw = (0.006 + r() * 0.03) * span;
    const gapW = (0.01 + r() * 0.05) * span;
    doc.polygon([x + p, y + h], [x + p + bw, y + h], [x + p + bw + h * 0.7, y], [x + p + h * 0.7, y]);
    p += bw + gapW;
  }
  doc.fill();
}

/** Hullámok: fázisban eltolt szinuszvonalak, finoman változó amplitúdóval. */
function waves(doc, x, y, w, h, r, s) {
  const rows = Math.max(3, Math.round(h / (22 * s)));
  const step = h / rows;
  for (let k = 0; k <= rows; k++) {
    const yy = y + k * step;
    const amp = step * (0.18 + 0.22 * Math.sin(k * 0.7 + r()));
    const len = w / (3 + r() * 3);
    const phase = r() * Math.PI * 2;
    for (let px = 0; px <= w; px += 4 * s) {
      const py = yy + amp * Math.sin((px / len) * Math.PI * 2 + phase);
      if (px === 0) doc.moveTo(x + px, py);
      else doc.lineTo(x + px, py);
    }
  }
  doc.lineWidth(1 * s).stroke();
}
