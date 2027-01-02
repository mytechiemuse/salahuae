#!/usr/bin/env node
/**
 * fetch-official-calendar.mjs — Salah official UAE calendar robot.
 *
 * Extends the EMBEDDED official UAE (IACAD/Awqaf) prayer calendar in
 * ../index.html (OFFICIAL_CAL / OFFICIAL_HIJRI) and the source record
 * ../official-calendar-data.json with the next month's official rows, so
 * the Salah site never has to fall back to a calculated method.
 *
 * Sources (the only two reproductions of the official table we trust —
 * the same ones the manual monthly refresh has always used):
 *   - quranmajeed.com city pages (full CURRENT-month table; rolls over to
 *     the new month early in the month):
 *       https://www.quranmajeed.com/prayer-times/city/<slug>
 *     slugs: dubai, abu-dhabi, ajman, ras-al-khaimah, umm-al-quwain-city,
 *     fujairah (the Fujairah page carries the official Khor Fakkan table,
 *     which is what we embed for "Fujairah"). NEVER quranmajeed Sharjah —
 *     that page is calculated, not the official table.
 *   - athkarapp.com city pages (rolling ~16-day window, "Official times"),
 *     whose pages embed a machine-readable map  window.CITY.vt  of
 *     "DD/MM/YYYY" -> "HH:MM,HH:MM,HH:MM,HH:MM,HH:MM,HH:MM" (24h):
 *       https://www.athkarapp.com/prayer-times/united-arab-emirates/<slug>/
 *     slugs: dubai, abu-dhabi, sharjah, ajman, ras-al-khaimah,
 *     umm-al-quwain-city. The athkarapp FUJAIRAH page is Fujairah CITY,
 *     which does NOT match the official Khor Fakkan table we embed
 *     (verified 2026-12-30) — it is never fetched.
 *   - REFEREE ONLY (never a source of rows): invest-emirates.ae city
 *     pages, whose tables state their source as the General Authority
 *     of Islamic Affairs, Endowments and Zakat (Awqaf):
 *       https://invest-emirates.ae/living-in-the-uae/prayer-times-<city>
 *     Dedicated pages exist only for Dubai and Abu Dhabi (verified
 *     2027-01-02; the parser reproduces the referee tables saved during
 *     the manual January 2027 resolution EXACTLY, all 31 days x 6
 *     times for both cities). The referee is fetched LAZILY, only when
 *     a disagreement on an unfilled day needs settling, and only for
 *     that city. Its rows are never embedded directly — it can only
 *     pick a winner between the two trusted sources above.
 *
 * Rules (fail-safe — on ANY validation failure the script exits non-zero
 * and writes NOTHING):
 *   - A day is embedded only when its six times come from a source above
 *     and, where both sources cover the day, they agree EXACTLY — or the
 *     disagreement is settled by the referee: on an unfilled day where
 *     quranmajeed and athkarapp disagree, the referee's row for that day
 *     is consulted, and a winner is accepted ONLY when the referee's six
 *     times exactly equal one side's six times (the decision is logged
 *     as a warning). If the referee is unavailable, does not cover the
 *     city/day, or matches neither side, the run aborts exactly as it
 *     did before the referee existed — the referee changes nothing
 *     else: embedded rows are still never overwritten, the
 *     source-vs-embedded abort still stands, and disagreements on
 *     already-embedded days stay warning-only.
 *   - Any source value that disagrees with an already-embedded row for
 *     the same day aborts the whole run (possible source misprint — a
 *     human must look; quranmajeed once misprinted Abu Dhabi Asr by
 *     10 minutes, which is also why every prayer's day-to-day drift is
 *     capped at 3 minutes across the merged series).
 *   - Within a day the six times must be strictly increasing.
 *   - Hijri dates are never guessed: they are extended day-by-day from
 *     anchors (the embedded OFFICIAL_HIJRI and today's Hijri as printed
 *     by BOTH sources, which must agree). A Hijri month turn (29 or 30
 *     days) is crossed only when a later anchor pins the month length
 *     exactly; days past an unresolved turn stay null.
 *   - A day is embedded only when BOTH its times and its Hijri date are
 *     determined (the page needs both to serve the official row).
 *   - Existing non-null rows are never overwritten.
 *
 * Modes:
 *   (default)   fetch, validate, and rewrite index.html +
 *               official-calendar-data.json (backups written first).
 *   --dry-run   fetch, validate, print a diff/coverage report; write
 *               nothing.
 *   --month=YYYY-MM   restrict work to one Gregorian month.
 *   --date=YYYY-MM-DD override "today" (Asia/Dubai) — testing only.
 *
 * No external dependencies — Node 18+ built-in fetch only.
 */

import { readFile, writeFile, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INDEX = process.env.SALAH_INDEX_PATH || path.join(ROOT, 'index.html');
const RECORD = process.env.SALAH_RECORD_PATH || path.join(ROOT, 'official-calendar-data.json');

const DRY = process.argv.includes('--dry-run');
const argMonth = (process.argv.find(a => a.startsWith('--month=')) || '').slice(8) || null;
const argDate = (process.argv.find(a => a.startsWith('--date=')) || '').slice(7) || null;

const UA = { 'User-Agent': 'Mozilla/5.0 (compatible; SalahOfficialCalendarRobot/1.0; +https://salahqo.com/)' };

const CITIES = ['Dubai', 'Abu Dhabi', 'Sharjah', 'Ajman', 'Ras Al Khaimah', 'Fujairah', 'Umm Al Quwain'];
const QM_SLUG = { 'Dubai': 'dubai', 'Abu Dhabi': 'abu-dhabi', 'Ajman': 'ajman', 'Ras Al Khaimah': 'ras-al-khaimah', 'Fujairah': 'fujairah', 'Umm Al Quwain': 'umm-al-quwain-city' }; // no Sharjah — calculated there
const AK_SLUG = { 'Dubai': 'dubai', 'Abu Dhabi': 'abu-dhabi', 'Sharjah': 'sharjah', 'Ajman': 'ajman', 'Ras Al Khaimah': 'ras-al-khaimah', 'Umm Al Quwain': 'umm-al-quwain-city' }; // no Fujairah — wrong table there
const IE_SLUG = { 'Dubai': 'prayer-times-dubai', 'Abu Dhabi': 'prayer-times-abu-dhabi' }; // referee only — invest-emirates has dedicated pages for these two cities only (verified 2027-01-02)

const HIJRI_MONTHS = ['Muharram', 'Safar', 'Rabi al-awwal', 'Rabi al-thani', 'Jumada al-ula', 'Jumada al-akhirah', 'Rajab', 'Shaban', 'Ramadan', 'Shawwal', 'Dhu al-Qadah', 'Dhu al-Hijjah'];
function hijriMonthNum(name) {
  const norm = (s) => s.normalize('NFD').replace(/[̀-ͯʿʾ‘’']/g, '').toLowerCase().replace(/[^a-z]+/g, ' ').trim();
  const n = norm(name);
  for (let i = 0; i < 12; i++) { if (norm(HIJRI_MONTHS[i]) === n) return i + 1; }
  // loose prefix match (transliteration variants)
  for (let i = 0; i < 12; i++) { const c = norm(HIJRI_MONTHS[i]); if (c.startsWith(n.slice(0, 4)) && n.slice(0, 4) === c.slice(0, 4)) return i + 1; }
  return null;
}

function fail(msg) { console.error('ABORT: ' + msg); process.exit(1); }
const pad = (n) => String(n).padStart(2, '0');
const dayMs = 86400000;
function dkey(y, m, d) { return y + '-' + pad(m) + '-' + pad(d); }
function parseKey(k) { const [y, m, d] = k.split('-').map(Number); return Date.UTC(y, m - 1, d) / dayMs; }
function keyOf(dayNum) { const t = new Date(dayNum * dayMs); return dkey(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate()); }
function daysInMonth(y, m) { return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function toMin(t) { const [h, m] = t.split(':').map(Number); return h * 60 + m; }

async function fetchText(url, ms = 30000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: UA, signal: ctl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  } finally { clearTimeout(t); }
}

/* ---------- source parsers ---------- */

function to24(t) {
  const m = t.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (!m) return null;
  let h = Number(m[1]) % 12;
  if (/pm/i.test(m[3])) h += 12;
  return pad(h) + ':' + m[2];
}

/* quranmajeed month table -> Map<'YYYY-MM-DD', [6 x 'HH:MM']> for one month */
function parseQuranMajeed(html) {
  const tbl = html.match(/<table class="city-month">([\s\S]*?)<\/table>/);
  if (!tbl) return null;
  const out = new Map();
  const rowRe = /<time datetime="(\d{4}-\d{2}-\d{2})">[^<]*<\/time><\/th>((?:<td>[^<]*<\/td>){6})/g;
  let m;
  while ((m = rowRe.exec(tbl[1])) !== null) {
    const tds = [...m[2].matchAll(/<td>([^<]*)<\/td>/g)].map(x => to24(x[1]));
    if (tds.some(v => !v)) return null;
    out.set(m[1], tds);
  }
  return out.size ? out : null;
}

/* quranmajeed lead line: "Today, Wednesday, 30 December 2026 (Wednesday, Rajab 21, 1448 AH)" */
function parseQmHijriAnchor(html) {
  const m = html.match(/Today, \w+, (\d{1,2}) ([A-Z][a-z]+) (\d{4}) \(\w+, ([A-Za-z\u02bf\u02be\u1e25\u1e63\u0101\u012b\u016b\u2019' ]+?) (\d{1,2}), (\d{4}) AH\)/);
  if (!m) return null;
  const gMonths = { January: 1, February: 2, March: 3, April: 4, May: 5, June: 6, July: 7, August: 8, September: 9, October: 10, November: 11, December: 12 };
  const gm = gMonths[m[2]]; const hm = hijriMonthNum(m[4]);
  if (!gm || !hm) return null;
  return { date: dkey(Number(m[3]), gm, Number(m[1])), hijri: [Number(m[5]), hm, Number(m[6])] };
}

/* athkarapp window.CITY.vt -> Map<'YYYY-MM-DD', [6 x 'HH:MM']> */
function parseAthkar(html) {
  const m = html.match(/"vt":\{([^}]*)\}/);
  if (!m) return null;
  const out = new Map();
  for (const p of m[1].matchAll(/"(\d{2})\/(\d{2})\/(\d{4})":"([\d:,]+)"/g)) {
    const times = p[4].split(',');
    if (times.length !== 6 || times.some(t => !/^\d{2}:\d{2}$/.test(t))) return null;
    out.set(dkey(Number(p[3]), Number(p[2]), Number(p[1])), times);
  }
  return out.size ? out : null;
}

/* invest-emirates (REFEREE ONLY) month table -> Map<'YYYY-MM-DD', [6 x 'HH:MM']>.
   Rows are machine-readable: <tr data-day="YYYY-MM-DD"> with six
   <td data-time="0..5">12h times</td>. Any malformed row, out-of-order
   data-time, or conflicting duplicate day makes the whole table
   unusable (null) — a referee that cannot be parsed exactly settles
   nothing. Verified 2027-01-02: reproduces the saved January 2027
   referee tables for Abu Dhabi and Dubai EXACTLY (31 days x 6 times). */
function parseInvestEmirates(html) {
  const out = new Map();
  const rowRe = /<tr data-day="(\d{4}-\d{2}-\d{2})"[^>]*>([\s\S]*?)<\/tr>/g;
  let m;
  while ((m = rowRe.exec(html)) !== null) {
    const tds = [...m[2].matchAll(/<td data-time="(\d)">([^<]*)<\/td>/g)];
    if (tds.length !== 6) return null;
    const times = [];
    for (let i = 0; i < 6; i++) {
      if (Number(tds[i][1]) !== i) return null;
      const v = to24(tds[i][2]);
      if (!v) return null;
      times.push(v);
    }
    if (out.has(m[1]) && JSON.stringify(out.get(m[1])) !== JSON.stringify(times)) return null;
    out.set(m[1], times);
  }
  return out.size ? out : null;
}

/* athkarapp header card: <span class="pt-d-main">Rajab 21</span><span class="pt-d-year">1448 AH</span> */
function parseAkHijriAnchor(html) {
  const m = html.match(/pt-d-main">([A-Za-z\u02bf\u02be\u1e25\u1e63\u0101\u012b\u016b' ]+?) (\d{1,2})<\/span><span class="pt-d-year">(\d{4}) AH<\/span>/);
  if (!m) return null;
  const hm = hijriMonthNum(m[1]);
  if (!hm) return null;
  return { hijri: [Number(m[2]), hm, Number(m[3])] }; // date = fetch day (Dubai), set by caller
}

/* ---------- embedded data extraction ---------- */

function extractLiteral(html, varName) {
  const start = html.indexOf('var ' + varName + ' = ');
  if (start < 0) fail(varName + ' not found in index.html — page structure changed, refusing to guess.');
  const open = html.indexOf('{', start);
  let depth = 0, i = open, inStr = false, esc = false;
  for (; i < html.length; i++) {
    const c = html[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) { i++; break; } }
  }
  return { text: html.slice(open, i), start: open, end: i };
}

/* ---------- Hijri extension ---------- */
/* anchors: Map<dayNum, [hDay, hMonth, hYear]> sorted by dayNum.
   Returns Map<dayNum, [hDay,hMonth,hYear]> for every day from the first
   anchor through `throughDay`, filling only days that are CERTAIN. */
function extendHijri(anchors, throughDay) {
  const out = new Map(anchors);
  const sorted = [...anchors.keys()].sort((a, b) => a - b);
  for (let s = 0; s < sorted.length; s++) {
    let cur = sorted[s];
    let [hd, hm, hy] = anchors.get(cur);
    const nextAnchor = s + 1 < sorted.length ? sorted[s + 1] : null;
    const limit = nextAnchor !== null ? nextAnchor : throughDay;
    while (cur < limit) {
      let nxt = null;
      if (hd < 29) nxt = [hd + 1, hm, hy];
      else if (hd === 30) nxt = [1, hm === 12 ? 1 : hm + 1, hm === 12 ? hy + 1 : hy];
      else { // hd === 29: next is 30 (same month) or 1 (next month) — resolve only with a later anchor
        if (nextAnchor === null) break;
        const target = anchors.get(nextAnchor);
        const gap = nextAnchor - cur; // days from cur(29th) to anchor day
        // Path A: month has 30 days -> anchor hijri = advance(29 ->30 is +1, then +1 wraps to 1 of next month, ...)
        const tryLen = (len) => {
          let d = hd, mo = hm, y = hy;
          for (let k = 0; k < gap; k++) {
            if (d < len) d++;
            else { d = 1; mo = mo === 12 ? 1 : mo + 1; if (mo === 1) y++; }
            // after the first step the "len" of the NEXT month is unknown; only single-turn spans are supported:
            if (k > 0 && d === 29 && k < gap - 1) return null; // would need another turn decision
          }
          return [d, mo, y];
        };
        const a = tryLen(30), b = tryLen(29);
        const eq = (x, t) => x && x[0] === t[0] && x[1] === t[1] && x[2] === t[2];
        if (eq(a, target) && !eq(b, target)) nxt = [30, hm, hy];
        else if (eq(b, target) && !eq(a, target)) nxt = [1, hm === 12 ? 1 : hm + 1, hm === 12 ? hy + 1 : hy];
        else break; // ambiguous or inconsistent — stop
      }
      cur++;
      out.set(cur, nxt);
      [hd, hm, hy] = nxt;
    }
  }
  return out;
}

/* ---------- main ---------- */

async function main() {
  const todayDubai = argDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Dubai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const todayNum = parseKey(todayDubai);
  console.log('fetch-official-calendar' + (DRY ? ' (DRY RUN — nothing will be written)' : '') + ' — today (Dubai): ' + todayDubai);

  let html, record;
  try { html = await readFile(INDEX, 'utf8'); } catch (e) { fail('cannot read index.html: ' + e.message); }
  try { record = JSON.parse(await readFile(RECORD, 'utf8')); } catch (e) { fail('cannot read/parse official-calendar-data.json: ' + e.message); }

  const calLit = extractLiteral(html, 'OFFICIAL_CAL');
  const hijLit = extractLiteral(html, 'OFFICIAL_HIJRI');
  let CAL, HIJ;
  try { CAL = JSON.parse(calLit.text); } catch (e) { fail('OFFICIAL_CAL is not parseable JSON: ' + e.message); }
  try { HIJ = new Function('return (' + hijLit.text + ')')(); } catch (e) { fail('OFFICIAL_HIJRI is not parseable: ' + e.message); }

  /* candidate months: from the earliest embedded month to next month */
  const embeddedMonths = new Set();
  for (const c of Object.values(CAL)) for (const k of Object.keys(c)) embeddedMonths.add(k);
  const sortedMonths = [...embeddedMonths].sort();
  const nextMonthDate = new Date((todayNum + 32) * dayMs);
  const nextMonthKey = dkey(nextMonthDate.getUTCFullYear(), nextMonthDate.getUTCMonth() + 1, 1).slice(0, 7);
  let months = sortedMonths.filter(mk => mk >= sortedMonths[0]);
  if (!months.includes(nextMonthKey)) months.push(nextMonthKey);
  months = months.filter(mk => mk <= nextMonthKey);
  if (argMonth) months = months.filter(mk => mk === argMonth);
  if (!months.length) fail('no candidate months in range.');
  console.log('Candidate months: ' + months.join(', '));

  /* ---- fetch sources ---- */
  const qm = {};   // city -> Map<date, times>
  const ak = {};   // city -> Map<date, times>
  const anchors = new Map(); // dayNum -> [hd, hm, hy]
  // embedded Hijri anchors (trusted)
  for (const [mk, obj] of Object.entries(HIJ)) {
    const [y, mo] = mk.split('-').map(Number);
    obj.days.forEach((e, i) => { if (e) anchors.set(parseKey(dkey(y, mo, i + 1)), [e[0], e[1], obj.year]); });
  }
  let qmAnchor = null, akAnchor = null;

  for (const city of CITIES) {
    if (QM_SLUG[city]) {
      try {
        const h = await fetchText('https://www.quranmajeed.com/prayer-times/city/' + QM_SLUG[city]);
        const parsed = parseQuranMajeed(h);
        if (parsed) qm[city] = parsed; else console.log('  quranmajeed ' + city + ': month table not parseable (skipped)');
        if (!qmAnchor) qmAnchor = parseQmHijriAnchor(h);
      } catch (e) { console.log('  quranmajeed ' + city + ': fetch failed (' + e.message + ') — skipped'); }
    }
    if (AK_SLUG[city]) {
      try {
        const h = await fetchText('https://www.athkarapp.com/prayer-times/united-arab-emirates/' + AK_SLUG[city] + '/');
        const parsed = parseAthkar(h);
        if (parsed) ak[city] = parsed; else console.log('  athkarapp ' + city + ': vt map not parseable (skipped)');
        if (!akAnchor) { const a = parseAkHijriAnchor(h); if (a) akAnchor = { date: todayDubai, hijri: a.hijri }; }
      } catch (e) { console.log('  athkarapp ' + city + ': fetch failed (' + e.message + ') — skipped'); }
    }
  }
  // today's Hijri anchors: both sources must agree, and agree with embedded if present
  const srcAnchors = [qmAnchor, akAnchor].filter(Boolean);
  if (srcAnchors.length === 2) {
    const [a, b] = srcAnchors;
    if (a.date === b.date && JSON.stringify(a.hijri) !== JSON.stringify(b.hijri))
      fail('Hijri anchor disagreement: quranmajeed says ' + a.hijri.join('/') + ', athkarapp says ' + b.hijri.join('/') + ' for ' + a.date + '.');
  }
  for (const a of srcAnchors) {
    const dn = parseKey(a.date);
    const ex = anchors.get(dn);
    if (ex && JSON.stringify(ex) !== JSON.stringify(a.hijri))
      fail('Hijri anchor for ' + a.date + ' from source (' + a.hijri.join('/') + ') disagrees with embedded (' + ex.join('/') + ').');
    anchors.set(dn, a.hijri);
  }
  console.log('Hijri anchors: ' + anchors.size + ' (embedded + ' + srcAnchors.length + ' source anchor(s) today)');

  /* ---- referee (invest-emirates, Awqaf-sourced) — lazy, dispute-only ----
     Fetched per city ONLY when a disagreement on an unfilled day needs
     settling. Returns 'quranmajeed' or 'athkarapp' when the referee's
     six times exactly equal that side's six times; otherwise null
     (referee unavailable, city/day not covered, or matches neither
     side) and the caller aborts exactly as before. */
  const ieCache = {}; // city -> Map<date, times> | null (null = unavailable/unparseable)
  async function settleByReferee(city, dk, q, a) {
    if (!IE_SLUG[city]) return null;
    if (!(city in ieCache)) {
      ieCache[city] = null;
      try {
        const h = await fetchText('https://invest-emirates.ae/living-in-the-uae/' + IE_SLUG[city]);
        ieCache[city] = parseInvestEmirates(h);
        console.log('  referee (invest-emirates) ' + city + ': ' + (ieCache[city] ? ieCache[city].size + ' day(s) loaded — consulted for a dispute' : 'month table not parseable — settles nothing'));
      } catch (e) { console.log('  referee (invest-emirates) ' + city + ': fetch failed (' + e.message + ') — settles nothing'); }
    }
    const r = ieCache[city] ? ieCache[city].get(dk) : undefined;
    if (!r) return null;
    if (JSON.stringify(r) === JSON.stringify(q)) return 'quranmajeed';
    if (JSON.stringify(r) === JSON.stringify(a)) return 'athkarapp';
    return null;
  }

  /* ---- merge + validate ---- */
  const lastDayNeeded = parseKey(months[months.length - 1] + '-' + daysInMonth(...months[months.length - 1].split('-').map(Number)));
  const hijriExt = extendHijri(anchors, lastDayNeeded);

  const report = [];
  const warnings = [];
  let totalNew = 0;
  const newCal = JSON.parse(JSON.stringify(CAL));
  const newHij = JSON.parse(JSON.stringify(HIJ));

  for (const city of CITIES) {
    for (const mk of months) {
      const [y, mo] = mk.split('-').map(Number);
      const dim = daysInMonth(y, mo);
      if (!newCal[city]) newCal[city] = {};
      if (!newCal[city][mk]) newCal[city][mk] = Array(dim).fill(null);
      const existing = CAL[city] && CAL[city][mk] ? CAL[city][mk] : Array(dim).fill(null);

      // series for drift check: previous month's last embedded day + this month (existing or sourced)
      const prevMk = keyOf(parseKey(mk + '-01') - 1).slice(0, 7);
      const prevLast = CAL[city] && CAL[city][prevMk] ? CAL[city][prevMk][CAL[city][prevMk].length - 1] : null;

      const filled = [];
      const blockedHijri = [];
      const noSource = [];
      for (let d = 1; d <= dim; d++) {
        const dk = dkey(y, mo, d);
        const q = qm[city] ? qm[city].get(dk) : undefined;
        const a = ak[city] ? ak[city].get(dk) : undefined;
        const emb0 = existing[d - 1];
        let src = null;
        if (q && a && JSON.stringify(q) !== JSON.stringify(a)) {
          /* For an already-embedded day the embedded row is the referee:
             the disagreement is reported (found live 2026-12-30:
             athkarapp Abu Dhabi Asr runs 1 min later than
             quranmajeed/embedded on some days) and the source matching
             the embedded row is used for overlap purposes. For a day we
             would newly embed, the invest-emirates (Awqaf) referee is
             consulted: it settles the dispute ONLY by matching one
             side's six times exactly (added 2027-01-02, after
             quranmajeed's January tables proved to carry +1-minute
             misprints against both athkarapp and the Awqaf table). If
             it cannot settle the dispute, the run aborts, exactly as
             it did before the referee existed. */
          if (!emb0) {
            const winner = await settleByReferee(city, dk, q, a);
            if (!winner)
              fail(city + ' ' + dk + ': quranmajeed (' + q.join(' ') + ') and athkarapp (' + a.join(' ') + ') DISAGREE on an unfilled day, and the referee (invest-emirates/Awqaf) could not settle it — refusing to choose.');
            src = winner === 'quranmajeed' ? q : a;
            const note = city + ' ' + dk + ': REFEREE (invest-emirates/Awqaf) settled a source disagreement — quranmajeed (' + q.join(' ') + ') vs athkarapp (' + a.join(' ') + '); referee matches ' + winner + ' exactly, so the ' + winner + ' row is used.';
            warnings.push(note);
            console.log('  ' + note);
          } else {
            warnings.push(city + ' ' + dk + ': sources disagree (quranmajeed ' + q.join(' ') + ' vs athkarapp ' + a.join(' ') + '); embedded row kept as referee.');
          }
        }
        if (!src) src = q || a;
        const emb = existing[d - 1];
        if (emb && q && a && JSON.stringify(q) !== JSON.stringify(emb) && JSON.stringify(a) === JSON.stringify(emb)) src = a;
        if (emb && src && JSON.stringify(emb) !== JSON.stringify(src)) {
          /* Overlap spot-check: a source that no longer reproduces the
             embedded official table cannot be trusted for NEW days, so a
             mismatch aborts — but only for days in the robot's live scope
             (next month, or the last 7 days). Older mismatches are almost
             certainly source-side edits to long-past days (found live
             2026-12-30: quranmajeed Abu Dhabi Dec 8 Maghrib 17:37 vs the
             embedded 17:38 fetched from the same page on Dec 22); those
             are reported loudly but do not block, and embedded rows are
             never overwritten either way. */
          const inLiveScope = mk > todayDubai.slice(0, 7) || parseKey(dk) >= todayNum - 7;
          if (inLiveScope)
            fail(city + ' ' + dk + ': source (' + src.join(' ') + ') disagrees with EMBEDDED row (' + emb.join(' ') + ') — possible source misprint. Aborting; a human must check.');
          warnings.push(city + ' ' + dk + ': source (' + src.join(' ') + ') differs from embedded (' + emb.join(' ') + ') — past day, embedded kept, noted for a human.');
        }
        if (!emb && src) {
          const hj = hijriExt.get(parseKey(dk));
          if (!hj) { blockedHijri.push(d); continue; }
          newCal[city][mk][d - 1] = src;
          if (!newHij[mk]) newHij[mk] = { year: hj[2], days: Array(dim).fill(null) };
          if (newHij[mk].year !== hj[2]) fail('Hijri year changes inside ' + mk + ' — unsupported layout, aborting.');
          newHij[mk].days[d - 1] = [hj[0], hj[1]];
          filled.push(d);
        } else if (!emb && !src) noSource.push(d);
      }

      // validation of the merged month series (existing + newly filled)
      const series = newCal[city][mk].slice();
      let prev = prevLast;
      for (let d = 1; d <= dim; d++) {
        const row = series[d - 1];
        if (!row) { prev = null; continue; }
        if (!Array.isArray(row) || row.length !== 6 || row.some(t => !/^\d{2}:\d{2}$/.test(t)))
          fail(city + ' ' + mk + ' day ' + d + ': malformed row.');
        for (let i = 1; i < 6; i++)
          if (toMin(row[i]) <= toMin(row[i - 1])) fail(city + ' ' + dkey(y, mo, d) + ': times not strictly increasing (' + row.join(' ') + ').');
        if (prev) for (let i = 0; i < 6; i++)
          if (Math.abs(toMin(row[i]) - toMin(prev[i])) > 3)
            fail(city + ' ' + dkey(y, mo, d) + ': prayer ' + i + ' drifts ' + (toMin(row[i]) - toMin(prev[i])) + ' min vs previous day (' + prev[i] + ' -> ' + row[i] + ') — possible misprint. Aborting.');
        prev = row;
      }

      if (filled.length) totalNew += filled.length;
      report.push({ city, mk, filled, blockedHijri, noSource: noSource.length });
    }
  }

  /* ---- report ---- */
  console.log('\n--- Coverage report ---');
  for (const r of report) {
    const rng = (arr) => arr.length ? ' [' + arr[0] + (arr.length > 1 ? '–' + arr[arr.length - 1] : '') + ']' : '';
    console.log(r.city + ' ' + r.mk + ': would fill ' + r.filled.length + ' day(s)' + rng(r.filled) +
      (r.blockedHijri.length ? '; Hijri-blocked ' + r.blockedHijri.length + rng(r.blockedHijri) : '') +
      '; still no source for ' + r.noSource + ' day(s)');
  }
  console.log('Total new days: ' + totalNew);
  if (warnings.length) {
    console.log('\n--- Warnings (past-day source discrepancies; embedded rows kept) ---');
    for (const w of warnings) console.log('  WARN: ' + w);
  }

  if (DRY) { console.log('\nDRY RUN complete — validation ' + (totalNew ? 'PASSED' : 'passed (nothing new available)') + '; no files written.'); return; }
  if (!totalNew) { console.log('Nothing new to embed — files unchanged.'); return; }

  /* ---- regenerate ---- */
  const calText = serializeCal(newCal);
  const hijText = serializeHij(newHij);
  // validate our own serialization round-trips
  const chkCal = JSON.parse(calText);
  const chkHij = new Function('return (' + hijText + ')')();
  if (JSON.stringify(chkCal) !== JSON.stringify(newCal)) fail('internal: OFFICIAL_CAL serialization round-trip mismatch.');
  if (JSON.stringify(chkHij) !== JSON.stringify(newHij)) fail('internal: OFFICIAL_HIJRI serialization round-trip mismatch.');

  let out = html.slice(0, calLit.start) + calText + html.slice(calLit.end);
  const hijLit2 = extractLiteral(out, 'OFFICIAL_HIJRI');
  out = out.slice(0, hijLit2.start) + hijText + out.slice(hijLit2.end);

  // update the JSON record
  record.cities = newCal;
  record.hijri = newHij;
  record.coverage = describeCoverage(newCal);
  const stamp = new Date().toISOString().slice(0, 10);
  record.source = (record.source || '') + ' Robot refresh ' + stamp + ': fetch-official-calendar.mjs added ' + totalNew + ' day(s) from quranmajeed/athkarapp with exact cross-checks.';

  const bakTag = new Date().toISOString().replace(/[:.]/g, '-');
  await copyFile(INDEX, INDEX + '.bak-' + bakTag);
  await copyFile(RECORD, RECORD + '.bak-' + bakTag);
  await writeFile(INDEX, out, 'utf8');
  await writeFile(RECORD, JSON.stringify(record, null, 1) + '\n', 'utf8');
  console.log('\nWROTE index.html + official-calendar-data.json (' + totalNew + ' new day(s)); backups: *.bak-' + bakTag);
}

function serializeCal(cal) {
  const cities = Object.keys(cal);
  const parts = cities.map(c => {
    const months = Object.keys(cal[c]).sort().map(mk => JSON.stringify(mk) + ': ' + JSON.stringify(cal[c][mk])).join(', ');
    return '    ' + JSON.stringify(c) + ': {' + months + '}';
  });
  return '{\n' + parts.join(',\n') + '\n  }';
}
function serializeHij(hij) {
  const parts = Object.keys(hij).sort().map(mk => {
    const o = hij[mk];
    return JSON.stringify(mk) + ': { year: ' + o.year + ', days: ' + JSON.stringify(o.days) + ' }';
  });
  return '{ ' + parts.join(', ') + ' }';
}
function describeCoverage(cal) {
  const bits = [];
  for (const c of CITIES) {
    if (!cal[c]) continue;
    for (const mk of Object.keys(cal[c]).sort()) {
      const rows = cal[c][mk];
      const have = rows.map((r, i) => r ? i + 1 : null).filter(Boolean);
      bits.push(c + ' ' + mk + ': ' + (have.length ? have.length + ' day(s)' + (have.length < rows.length ? ' (partial)' : '') : 'none'));
    }
  }
  return bits.join('; ');
}

main().catch(e => fail(e && e.message ? e.message : String(e)));
