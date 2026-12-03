// Memóriában tárolt háttérfeladatok; a felület lekérdezi őket (polling).
// Felhasználónként egyszerre egy feladat fut, hogy ne fogyjon kétszer az API-keret.
// A memóriaigényes feladatok (könyv, előnézet, archívumimport) közös sorban állnak: egyszerre csak annyi fut,
// amennyi a gép memóriájába biztosan belefér; a többi felhasználó a sorban lévő helyét látja.
import crypto from 'node:crypto';
import os from 'node:os';
import { nextWindow, nextUtcMidnight } from './strava.js';

const jobs = new Map();
const MAX_AGE_MS = 6 * 3600 * 1000;

export const HEAVY_KINDS = new Set(['book', 'preview', 'archive']);
const PER_HEAVY_JOB_MB = 450; // mért csúcs ~370 MB egy 400 oldalas könyvnél + tartalék
const BASE_MB = 200; // a futó Node-folyamat és a gyorsítótárak

/** Hány nehéz feladat futhat egyszerre: MAX_HEAVY_JOBS, vagy a konténer memóriakorlátjából számolva. */
export function heavyLimit(env = process.env, memBytes = memoryLimit(), cpus = os.availableParallelism()) {
  const fixed = Number(env.MAX_HEAVY_JOBS);
  if (Number.isInteger(fixed) && fixed > 0) return fixed;
  const mb = memBytes / 1024 ** 2;
  return Math.max(1, Math.min(cpus, Math.floor((mb - BASE_MB) / PER_HEAVY_JOB_MB)));
}

function memoryLimit() {
  // cgroup-korlát (konténerben ez a valós keret); ha nincs, a gép teljes memóriája
  const c = typeof process.constrainedMemory === 'function' ? process.constrainedMemory() : 0;
  return c > 0 && c < os.totalmem() ? c : os.totalmem();
}

const LIMIT = heavyLimit();
let heavyRunning = 0;
const heavyQueue = [];

function acquireHeavy(job) {
  if (heavyRunning < LIMIT) {
    heavyRunning++;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    heavyQueue.push({ job, resolve });
    job.phase = 'phaseQueued';
    renumberQueue();
  });
}

function releaseHeavy() {
  const next = heavyQueue.shift();
  if (next) {
    next.job.queuePos = null; // a helyet közvetlenül átadjuk, a számláló változatlan
    renumberQueue();
    next.resolve();
  } else heavyRunning--;
}

function renumberQueue() {
  heavyQueue.forEach((q, i) => {
    q.job.queuePos = i + 1;
  });
}

export function queueStats() {
  return { limit: LIMIT, running: heavyRunning, queued: heavyQueue.length };
}

export function activeJob(owner) {
  for (const j of jobs.values()) if (j.owner === owner && j.status === 'running') return j;
  return null;
}

export function createJob(owner, kind, run) {
  const job = {
    id: crypto.randomUUID(),
    owner,
    kind,
    status: 'running',
    phase: null,
    queuePos: null,
    done: 0,
    total: 0,
    phases: [],
    upcoming: [],
    startedAt: null,
    phaseStartedAt: null,
    phaseWaitMs: 0,
    phaseCalls: 0,
    phaseBase: null,
    apiCalls: 0,
    usage: null,
    waitUntil: null,
    waitKind: null,
    skipApi: false,
    result: null,
    error: null,
    createdAt: Date.now(),
    finishedAt: null,
  };
  jobs.set(job.id, job);

  const ctx = {
    job,
    phase(key, total = 0) {
      if (job.phase && job.phase !== 'phaseQueued' && !job.phases.includes(job.phase)) job.phases.push(job.phase);
      learn(job);
      job.phase = key;
      job.done = 0;
      job.total = total;
      job.phaseStartedAt = Date.now();
      job.phaseWaitMs = 0;
      job.phaseCalls = job.apiCalls;
      job.phaseBase = null;
      job.upcoming = job.upcoming.filter((u) => u[0] !== key);
    },
    /** A későbbi, már ismert méretű lépések ([kulcs, darab]) – a hátralévő idő becsléséhez. */
    expect(list) {
      job.upcoming = list.filter(([, n]) => n > 0).map(([k, n]) => [k, n]);
    },
    tick(n = 1) {
      job.done += n;
      // A sebességet az első kész elemtől mérjük: az előkészítés (pl. borító, áttekintő oldalak) ne torzítson.
      if (job.phaseBase === null) {
        const now = Date.now();
        job.phaseBase = job.done;
        job.phaseStartedAt = now;
        job.phaseWaitMs = Math.max(0, (job.waitUntil || 0) - now);
        job.phaseCalls = job.apiCalls;
      }
    },
    wait(until, kind) {
      setWait(job, until, kind);
    },
    clearWait() {
      if (job.waitUntil && job.waitUntil <= Date.now()) job.waitUntil = null;
    },
  };

  const heavy = HEAVY_KINDS.has(kind);
  // Memóriacsúcs naplózása: a konténer memóriakerete körüli gondok a logból azonnal látszanak.
  let peakRss = process.memoryUsage.rss();
  const sampler = setInterval(() => {
    peakRss = Math.max(peakRss, process.memoryUsage.rss());
  }, 2000);
  sampler.unref();
  (heavy ? acquireHeavy(job) : Promise.resolve())
    .then(() => {
      if (job.phase === 'phaseQueued') job.phase = null;
      job.startedAt = Date.now();
      return run(ctx);
    })
    .then((result) => {
      job.status = 'done';
      job.result = result;
    })
    .catch((err) => {
      console.error(`[job ${job.id}]`, err);
      job.status = 'error';
      job.error = err.message || String(err);
    })
    .finally(() => {
      clearInterval(sampler);
      job.waitUntil = null;
      job.finishedAt = Date.now();
      const secs = Math.round((job.finishedAt - job.createdAt) / 1000);
      console.log(`[job ${job.id}] ${kind} ${job.status} in ${secs}s, peak rss ${Math.round(peakRss / 1e6)} MB`);
      if (heavy) releaseHeavy();
    });

  for (const [id, j] of jobs) if (j.finishedAt && Date.now() - j.finishedAt > MAX_AGE_MS) jobs.delete(id);
  return job;
}

export function getJob(id, owner) {
  const job = jobs.get(id);
  if (!job || job.owner !== owner) return null;
  if (job.waitUntil && job.waitUntil <= Date.now()) job.waitUntil = null;
  return job;
}

export function publicJob(job) {
  const { owner, upcoming, phaseStartedAt, phaseWaitMs, phaseCalls, phaseBase, apiCalls, usage, ...rest } = job;
  return { ...rest, eta: estimate(job) };
}

// ------------------------------------------------------------------ hátralévő idő becslése

/** Strava-kérést küldő lépések: ezeknél a keret miatti várakozást is előre számoljuk. */
const API_PHASES = new Set(['phasePhotoLists', 'phaseDetails', 'phaseStreams']);
// Elemenkénti kiinduló időigény (ms); a befejezett lépések mért értékei folyamatosan pontosítják.
const rates = new Map(Object.entries({
  phasePhotoLists: 350, phaseImages: 250, phaseDetails: 350, phaseStreams: 350, phaseWeather: 250,
  phaseLayout: 250, phasePdf: 2500, phaseUpload: 1500, phaseArchivePhotos: 40, phaseArchiveTracks: 30,
}));

/** Várakozás beállítása; a lépés saját munkaidejéből a várakozást kivonjuk. */
export function setWait(job, until, kind) {
  const now = Date.now();
  const from = Math.max(now, job.waitUntil || 0);
  if (until > from) job.phaseWaitMs += until - from;
  job.waitUntil = until;
  job.waitKind = kind;
}

/** Minden Strava-kérés után: a kérésszám és a keret aktuális állása. */
export function noteRequest(job, usage) {
  job.apiCalls++;
  if (usage) job.usage = usage;
}

function activeMs(job, now) {
  const waitLeft = Math.max(0, (job.waitUntil || 0) - now);
  return now - job.phaseStartedAt - (job.phaseWaitMs - waitLeft);
}

/** Az első kész elem óta elkészült elemek száma (ezekre vonatkozik a mért idő). */
const measured = (job) => (job.phaseBase === null ? 0 : job.done - job.phaseBase);

function learn(job) {
  if (!job.phase || !job.phaseStartedAt || measured(job) < 3 || !rates.has(job.phase)) return;
  const per = activeMs(job, Date.now()) / measured(job);
  if (per > 0 && Number.isFinite(per)) rates.set(job.phase, rates.get(job.phase) * 0.7 + per * 0.3);
}

/**
 * Ennyi idő (ms) múlva kezdhető el n további Strava-kérés utolsója, a 15 perces és a napi keretet is
 * figyelembe véve (a futó várakozással együtt).
 */
export function apiDelay(n, usage, now, waitUntil = 0, waitKind = null) {
  const waiting = waitUntil > now;
  let t = waiting ? waitUntil : now;
  if (n <= 0 || !usage) return t - now;
  const per = Math.max(1, usage.l15 - 3);
  const perDay = Math.max(1, usage.lDay - 3);
  let u15 = waiting ? 0 : usage.u15;
  let uDay = waiting && waitKind === 'daily' ? 0 : usage.uDay;
  for (let i = 0; n > 0 && i < 1000; i++) {
    const take = Math.min(n, Math.max(0, per - u15), Math.max(0, perDay - uDay));
    n -= take;
    u15 += take;
    uDay += take;
    if (n <= 0) break;
    if (uDay >= perDay) {
      t = nextUtcMidnight(t);
      uDay = 0;
    } else t = nextWindow(t);
    u15 = 0;
  }
  return t - now;
}

/** A feladat becsült hátralévő ideje ms-ban; null, ha még nem becsülhető (pl. ismeretlen elemszám). */
export function estimate(job, now = Date.now()) {
  if (job.status !== 'running' || !job.phase || job.phase === 'phaseQueued' || !job.phaseStartedAt) return null;
  const waitLeft = job.skipApi ? 0 : Math.max(0, (job.waitUntil || 0) - now);
  const upcoming = job.upcoming.reduce((s, [k, n]) => s + (rates.get(k) ?? 0) * n, 0);
  if (!job.total) return waitLeft || upcoming ? Math.round(waitLeft + upcoming) : null;
  const left = Math.max(0, job.total - job.done);
  const known = rates.get(job.phase);
  const m = measured(job);
  const active = m ? Math.max(0, activeMs(job, now)) : 0;
  // Az elején a tapasztalati értékre támaszkodunk, ahogy fogynak az elemek, egyre inkább a mért sebességre.
  const per = known !== undefined ? (active + known * 3) / (m + 3) : m >= 2 ? active / m : null;
  if (per === null) return null;
  let wait = waitLeft;
  if (API_PHASES.has(job.phase) && !job.skipApi && job.usage) {
    const callsPer = m ? (job.apiCalls - job.phaseCalls) / m : 1;
    wait = apiDelay(Math.round(left * callsPer), job.usage, now, job.waitUntil || 0, job.waitKind);
  }
  return Math.round(left * per + wait + upcoming);
}
