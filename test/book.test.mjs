// A PDF-könyv tördelése a beállítások széles körével, kitalált adatokon. Minden változatnál ellenőrizzük,
// hogy a PDF megnyitható, az oldalszám egyezik a jelentéssel, és a nyomdai beállítások (kifutó, 4-gyel osztható
// oldalszám, borító-terítő) ténylegesen megjelennek.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { tmpDir, seedAthlete, ctxStub, inspectPdf } from './helpers.mjs';

const DATA = tmpDir();
process.env.LAPBYLAP_NO_DOTENV = '1';
process.env.DATA_DIR = DATA;

const { buildBook, buildCoverSpread, PAGE_SIZES, MM } = await import('../src/pdf/book.js');
const { ImagePrep } = await import('../src/pdf/images.js');
const { Fmt } = await import('../src/format.js');
const { prepareEntries, loadActivities, loadAthlete } = await import('../src/sync.js');
const { sanitizeOptions, slugify } = await import('../src/options.js');

const seeded = await seedAthlete(DATA, { id: 701, count: 14, photoEvery: 2, photosPer: 4, years: [2025, 2026], img: [1200, 800] });
const athlete = await loadAthlete(701);
const all = await loadActivities(701);
// A fotólisták "archív" forrásúak, így nincs API-hívás; a kliens csak biztosíték.
const noApi = { photos: () => assert.fail('API'), activity: () => assert.fail('API'), streams: () => assert.fail('API') };
const { entries: baseEntries } = await prepareEntries(noApi, 701, all, ctxStub(), { descriptions: false, streams: false });
const images = new ImagePrep({ dpi: 150, quality: 70 });
const out = tmpDir('lbl-pdf-');

async function build(over = {}, name = 'book') {
  const options = { ...sanitizeOptions({ quality: 'screen', ...over }, 'hu'), coverFile: null, volumeLabel: '' };
  const fmt = new Fmt(options.lang, options.units === 'imperial' ? 'imperial' : 'metric');
  const file = path.join(out, `${name}-${slugify(JSON.stringify(over))}.pdf`);
  const entries = over.entries || baseEntries;
  const rep = await buildBook({ entries, athlete, avatarFile: null, options, outFile: file, ctx: ctxStub(), fmt, images });
  const pdf = await inspectPdf(file);
  assert.equal(pdf.head.slice(0, 5), '%PDF-');
  assert.equal(pdf.pages, rep.pages, 'a jelentés oldalszáma egyezik a PDF-fel');
  return { rep, pdf, file, options };
}

test('sanitizeOptions: ismeretlen értékek helyett biztonságos alapértékek', () => {
  const o = sanitizeOptions({ pageSize: 'x', theme: 'y', layout: 'z', privacyMeters: 7, maxPhotos: 5, title: 'a'.repeat(200), stats: ['distance', 'evil'], excludePhotos: ['1/a', '../x'] }, 'hu');
  assert.equal(o.pageSize, 'a4');
  assert.equal(o.theme, 'sunrise');
  assert.equal(o.layout, 'magazine');
  assert.equal(o.privacyMeters, 200);
  assert.equal(o.maxPhotos, 0);
  assert.equal(o.title.length, 80);
  assert.deepEqual(o.stats, ['distance']);
  assert.deepEqual([...o.excludePhotos], ['1/a']);
  assert.equal(o.lang, 'hu');
  assert.equal(slugify('Árvíztűrő Tükörfúrógép!'), 'arvizturo-tukorfurogep');
});

test('alapkönyv: borító, tartalomjegyzék, évnyitók, aktivitások, 4-gyel osztható oldalszám', async () => {
  const { rep, pdf } = await build({ title: 'Teszt könyv' });
  assert.equal(rep.pages % 4, 0);
  assert.ok(rep.photos >= seeded.photoActs.length * 3, `fotók: ${rep.photos}`);
  const all = pdf.text.join('\n');
  assert.match(all, /Teszt tura 1/);
  assert.match(all, /2025/);
  assert.match(all, /2026/);
  assert.ok(rep.preflight && rep.preflight.pagesDivisibleBy4);
});

test('nincs üres oldal (fotó nélküli év is) és az emojik kimaradnak', async () => {
  const noPhotoYear = baseEntries.filter((e) => !e.photos.length).slice(0, 3).map((e, i) => ({
    ...e,
    activity: { ...e.activity, id: 990000 + i, start_date: `2019-05-0${i + 1}T08:00:00Z`, start_date_local: `2019-05-0${i + 1}T08:00:00Z` },
  }));
  const entries = [...noPhotoYear, ...baseEntries].map((e, i) => (i === noPhotoYear.length
    ? { ...e, activity: { ...e.activity, name: 'Reggeli futás 🏃‍♂️🔥 (😀) a hegyen', description: 'Szép nap ☀️! Köszi 👍🏻' } }
    : e));
  for (const yearPages of [true, false]) {
    const { pdf } = await build({ entries, yearPages, chapters: 'year' }, `blank-${yearPages}`);
    assert.deepEqual(pdf.blank, [], `üres oldalak: ${pdf.blank}`);
    const all = pdf.text.join('\n');
    assert.match(all, /Reggeli futás a hegyen/);
    assert.doesNotMatch(all, /\p{Extended_Pictographic}|�|️/u);
  }
});

for (const layout of ['magazine', 'gallery', 'journal']) {
  for (const tone of ['white', 'cream', 'night']) {
    test(`elrendezés: ${layout} · ${tone}`, async () => {
      await build({ layout, tone, typeface: tone === 'night' ? 'elegant' : 'sport' });
    });
  }
}

for (const pageSize of Object.keys(PAGE_SIZES)) {
  test(`oldalméret: ${pageSize} – a MediaBox a vágott mérettel egyezik`, async () => {
    const { pdf } = await build({ pageSize, chapters: 'none', yearPages: false });
    const [x0, y0, x1, y1] = pdf.mediaBox;
    assert.ok(Math.abs((x1 - x0) / MM - PAGE_SIZES[pageSize].w) < 1, `szélesség ${(x1 - x0) / MM}`);
    assert.ok(Math.abs((y1 - y0) / MM - PAGE_SIZES[pageSize].h) < 1, `magasság ${(y1 - y0) / MM}`);
  });
}

test('nyomdai mód: 3 mm kifutó TrimBox/BleedBox-szal és vágójelekkel', async () => {
  const { pdf } = await build({ bleed: true, cropMarks: true });
  assert.ok(pdf.trimBox && pdf.bleedBox, 'van TrimBox és BleedBox');
  const trimW = (pdf.trimBox[2] - pdf.trimBox[0]) / MM;
  const mediaW = (pdf.mediaBox[2] - pdf.mediaBox[0]) / MM;
  assert.ok(Math.abs(trimW - 210) < 0.5, `vágott szélesség ${trimW}`);
  assert.ok(mediaW > trimW + 5.9, 'a lap a kifutóval és a vágójelekkel nagyobb');
});

test('fejezetek és sorrend: hónap, évszak, sportág, fordított sorrend', async () => {
  for (const chapters of ['month', 'season', 'sport']) await build({ chapters, order: 'desc' }, chapters);
});

test('tartalom kikapcsolva: térkép, profil, leírás, felirat, tartalomjegyzék, évoldalak, napló nélkül', async () => {
  const { rep } = await build({ showMaps: false, elevation: false, showDescriptions: false, showCaptions: false, toc: false, yearPages: false, routesPage: false, listNoPhoto: false, runningHeads: false, padToFour: false });
  assert.ok(rep.pages > 0);
});

test('extrák: ajánlás, utószó, jegyzetoldalak, kedvencek, max fotó, adatvédelmi zóna, saját színek', async () => {
  const fav = String(seeded.photoActs[0].id);
  const { rep, pdf } = await build({
    dedication: 'Mindenkinek, aki velem futott.', afterword: 'Köszönöm!', notesPages: 4, favorites: [fav], maxPhotos: 3,
    privacyMeters: 1000, accent: '#123456', routeColor: 'ink', titlePos: 'top', coverStyle: 'routes', subtitle: 'Alcím',
  });
  const text = pdf.text.join('\n');
  assert.match(text, /Mindenkinek, aki velem futott\./);
  assert.match(text, /Köszönöm!/);
  assert.ok(rep.pages > 0);
});

test('max fotó / aktivitás: az előkészítés a legjobb képeket tartja meg, eredeti sorrendben', async () => {
  const { entries } = await prepareEntries(noApi, 701, all, ctxStub(), { descriptions: false, streams: false, maxPhotos: 3 });
  for (const e of entries.filter((x) => x.photos.length)) {
    assert.equal(e.photos.length, 3);
    const idx = e.photos.map((p) => Number(p.file.match(/_(\d+)\.jpg$/)[1]));
    assert.deepEqual(idx, [...idx].sort((a, b) => a - b), 'eredeti sorrend');
  }
});

test('angol nyelv, angolszász mértékegységek', async () => {
  const { pdf } = await build({ lang: 'en', units: 'imperial' });
  const text = pdf.text.join('\n');
  assert.match(text, /\bmi\b/);
  assert.match(text, /Contents|CONTENTS/);
});

test('időjárás és QR-kód: az időjárás megjelenik, a QR kikapcsolható', async () => {
  const entries = baseEntries.map((e, i) => (i === 0 && e.photos.length ? { ...e, activity: { ...e.activity, weather: { t: 4.6, code: 45, wind: 12 } } } : e));
  const first = entries.find((e) => e.photos.length);
  first.activity = { ...first.activity, weather: { t: 4.6, code: 45, wind: 12 } };
  const withQr = await build({ entries, qr: true, stats: ['distance', 'weather'] }, 'qr');
  const text = withQr.pdf.text.join('\n');
  assert.match(text, /5 °C/);
  assert.match(text, /köd/i);
  const noQr = await build({ entries, qr: false, stats: ['distance', 'weather'] }, 'noqr');
  assert.ok(withQr.pdf.pages >= noQr.pdf.pages);
});

test('fotó kihagyása a könyvből: a kihagyott kép nem kerül be', async () => {
  const act = seeded.photoActs[0].id;
  const ex = new Set([`${act}/p${act}_0`, `${act}/p${act}_1`]);
  const { entries } = await prepareEntries(noApi, 701, all, ctxStub(), { descriptions: false, streams: false, excludePhotos: ex });
  const e = entries.find((x) => x.activity.id === act);
  assert.equal(e.photos.length, 2);
  assert.ok(e.photos.every((p) => !/_0\.jpg$|_1\.jpg$/.test(p.file)));
});

test('évenkénti kötetek és borító-terítő gerinccel', async () => {
  const options = { ...sanitizeOptions({ quality: 'screen', coverSpread: true, paper: 'thick' }, 'hu'), coverFile: null, volumeLabel: '' };
  const fmt = new Fmt('hu', 'metric');
  const y2025 = baseEntries.filter((e) => e.activity.start_date_local.startsWith('2025'));
  const file = path.join(out, 'vol.pdf');
  const rep = await buildBook({ entries: y2025, athlete, avatarFile: null, options: { ...options, volumeLabel: '1. kötet · 2025' }, outFile: file, ctx: ctxStub(), fmt, images });
  const coverFile = path.join(out, 'vol-cover.pdf');
  const cs = await buildCoverSpread({ entries: y2025, athlete, options, outFile: coverFile, fmt, images, pages: rep.pages });
  assert.ok(cs.spineMm > 0, 'van gerinc');
  const cover = await inspectPdf(coverFile);
  assert.equal(cover.pages, 1);
  const w = (cover.mediaBox[2] - cover.mediaBox[0]) / MM;
  assert.ok(w > 2 * 210 + cs.spineMm - 1, `terítő szélessége ${w}`);
});

test('üres fotójú aktivitások: csak napló-lista, nem dől el', async () => {
  const entries = baseEntries.map((e) => ({ ...e, photos: [] }));
  const { rep } = await build({ entries }, 'nophotos');
  assert.ok(rep.pages >= 4);
  assert.equal(rep.photos, 0);
});

test('sportág-kiadás felismerése: fő sportág a mozgásidő alapján, terep a meredekségből, kézi és kikapcsolt mód', async () => {
  const { detectNiche, milestones, badge } = await import('../src/pdf/niche.js');
  const act = (type, km, up = 0, h = 1) => ({ sport_type: type, distance: km * 1000, total_elevation_gain: up, moving_time: h * 3600, average_speed: (km * 1000) / (h * 3600), start_date_local: '2025-05-01T08:00:00Z' });
  assert.equal(detectNiche([act('Run', 10), act('Run', 12), act('Ride', 40)]), 'run');
  assert.equal(detectNiche([act('Run', 10, 400), act('TrailRun', 20, 900, 3)]), 'trail');
  assert.equal(detectNiche([act('GravelRide', 80, 900, 4), act('Run', 10)]), 'offroad');
  assert.equal(detectNiche([act('Run', 10), act('Ride', 30), act('Swim', 2), act('Yoga', 0)]), null, 'vegyes: nincs kiadás');
  assert.equal(detectNiche([act('Run', 10)], 'swim'), 'swim');
  assert.equal(detectNiche([act('Run', 10)], 'off'), null);
  assert.equal(detectNiche([act('Run', 10)], 'constructor'), 'run', 'prototípus-kulcs nem kiadás');
  const fmt = new Fmt('hu', 'metric');
  const ms = milestones('run', [act('Run', 21.1, 0, 2), act('Run', 42.2, 0, 4), act('Run', 5)], fmt);
  assert.deepEqual(ms.slice(0, 3).map((m) => m[1]), ['2', '2', '1']);
  assert.equal(badge('run', act('Run', 42.2), fmt), 'Maraton');
  assert.equal(badge('run', act('Ride', 120), fmt), null, 'más sportág nem kap jelvényt');
  assert.equal(badge('road', act('Ride', 120), fmt), '100 km+');
  assert.equal(sanitizeOptions({ niche: 'trail' }).niche, 'trail');
  assert.equal(sanitizeOptions({ niche: '__proto__' }).niche, 'auto');
});

test('elektronikus használat: kattintható tartalomjegyzék, belső hivatkozások, QR-link, könyvszerű nézet', async () => {
  const m = await (await import('./helpers.mjs')).mupdf();
  for (const niche of ['auto', 'trail', 'road', 'swim', 'off']) {
    const { file, rep } = await build({ niche, qr: true, coverStyle: 'routes' }, `nav-${niche}`);
    const doc = m.Document.openDocument(fs.readFileSync(file), 'application/pdf');
    const root = doc.asPDF().getTrailer().get('Root');
    assert.equal(root.get('PageLayout').asName(), 'TwoPageRight');
    let internal = 0;
    let strava = 0;
    for (let i = 0; i < doc.countPages(); i++) {
      for (const l of doc.loadPage(i).getLinks()) {
        if (l.isExternal()) {
          assert.match(l.getURI(), /^https:\/\/www\.strava\.com\/activities\/\d+$/);
          strava++;
        } else {
          const target = doc.resolveLink(l);
          assert.ok(target >= 0 && target < rep.pages, `${l.getURI()} → ${target}`);
          internal++;
        }
      }
    }
    assert.ok(internal > 10, `belső hivatkozások: ${internal}`);
    assert.equal(strava, seeded.photoActs.length, 'minden fotós aktivitás QR-kódja kattintható');
    const tocLinks = doc.loadPage(1).getLinks().map((l) => l.getURI()); // borító után a tartalomjegyzék
    assert.ok(tocLinks.includes('#nameddest=sec-overview') && tocLinks.some((u) => u.startsWith('#nameddest=act-')), tocLinks.join(','));
    let back = 0;
    for (let i = 2; i < doc.countPages(); i++) if (doc.loadPage(i).getLinks().some((l) => l.getURI() === '#nameddest=toc')) back++;
    assert.ok(back >= rep.pages / 2, `az élőfej visszavisz a tartalomhoz (${back} oldalon)`);
  }
});
