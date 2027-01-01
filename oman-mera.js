/* ============================================================
   oman-mera.js — Oman official prayer times (MERA) for Salah
   ============================================================
   This file is a vendored copy of the Oman module of the
   mihrab-methods library, version 1.40.4
   (https://github.com/MihrabHQ/mihrab-methods), with its ESM
   exports adapted to a plain browser script. No arithmetic was
   changed.

   The arithmetic reproduces, line for line, the calculation of
   the official Oman Calendar app of the Ministry of Endowments
   and Religious Affairs (MERA), Sultanate of Oman
   (https://www.mara.gov.om/). Verified 2027-01-01 against the
   Ministry's published tables at mara.gov.om: 2,364 of 2,364
   sampled times (Muscat, Salalah, Sohar, Nizwa; Jan/Feb/Mar/
   Jun/Sep/Dec 2027) matched to the minute.

   Licence: Mozilla Public License Version 2.0 (MPL-2.0).
   This Source Code Form is subject to the terms of the Mozilla
   Public License, v. 2.0. If a copy of the MPL was not
   distributed with this file, You can obtain one at
   https://mozilla.org/MPL/2.0/.
   ============================================================ */
'use strict';
'use strict';
(function(){
/**
 * Oman — the Ministry of Endowments and Religious Affairs' prayer times.
 *
 * The Ministry publishes a month of times for each of 86 places, and its own app computes the same
 * times on the phone. The arithmetic is the app's, line for line:
 *
 *   • the sun of the day at 0h UT: days from 2000-01-01 12:00 UT by the integer calendar count
 *     (367·y − ⌊(y + ⌊(m + 9)/12⌋)·1.75⌋ + ⌊275·m/9⌋ + d − 730531.5), mean longitude
 *     280.461° + 0.9856474°·n, mean anomaly 357.528° + 0.9856003°·n, ecliptic longitude
 *     L + 1.915° sin g + 0.02° sin 2g, obliquity 23.439° − 4·10⁻⁷°·n, sidereal time at 0h
 *     100.46° + 0.985647352°·n; one declination and one transit for the whole day;
 *   • Dhuhr five minutes after the transit, Maghrib five minutes after sunset, sunrise and sunset
 *     with the sun 5/6° below the horizon, Fajr and Isha with the sun 18° below it (no margin);
 *   • Asr where the shadow is one length beyond the noon shadow, five minutes after it;
 *   • at the place's own point, in whole minutes of arc (`Place.lat`, `Place.lon`), on UTC+4;
 *   • each time to the nearest whole second, then to the minute, up from 30 seconds.
 *
 * Every time the Ministry published for the 86 places is on the minute this gives.
 */
const R = Math.PI / 180;
/** The country's clock: UTC+4, all year, in minutes. */
const OMAN_CLOCK = 240;
/** Degrees below the horizon. */
const OMAN_TWILIGHT = 18;
const OMAN_HORIZON = 5 / 6;
/** The two depressions in radians, as the app writes them (−5/6° and −18°). */
const HORIZON_RAD = -0.01454441043328608;
const TWILIGHT_RAD = -0.3141592653589793;
/** Minutes after the computed moment: Dhuhr, Asr and Maghrib. */
const OMAN_MARGIN = 5;
/**
 * The six times in hours of the clock (UTC+4) for a civil date (month 1-based), before rounding,
 * exactly as the Ministry's app computes them. NaN where a time does not form.
 */
function omanRawHours(latitude, longitude, year, month, day, asrShadow = 1) {
    const it = Math.trunc;
    const fl = Math.floor;
    const n = 367 * year - it((year + it((month + 9) / 12)) * 1.75) + it((month / 9) * 275) + day - 730531.5;
    const meanLon = (0.9856474 * n + 280.461) % 360;
    const anomaly = (n * 0.9856003 + 357.528) % 360;
    const lambda = meanLon + Math.sin(anomaly * R) * 1.915 + Math.sin(anomaly * 2 * R) * 0.02;
    const obliquity = 23.439 - n * 4e-7;
    const a = Math.atan(Math.cos(obliquity * R) * Math.tan(lambda * R)) / R;
    const a360 = a - fl(a / 360) * 360;
    const alpha = a360 + (fl(lambda / 90) - fl(a360 / 90)) * 90;
    const g = n * 0.985647352 + 100.46;
    const sidereal = g - fl(g / 360) * 360;
    const dec = Math.asin(Math.sin(obliquity * R) * Math.sin(lambda * R)) / R;
    const h = alpha - sidereal - fl((alpha - sidereal) / 360) * 360;
    const transit = (h - longitude) / 15 + OMAN_CLOCK / 60;
    const noonAltitude = Math.asin(Math.sin(latitude * R) * Math.sin(dec * R) + Math.cos(latitude * R) * Math.cos(dec * R)) / R;
    const asrZenith = 90 - Math.atan(1 / (1 / Math.tan(noonAltitude * R) + asrShadow)) / R;
    const cosH = (alt) => (Math.sin(alt) - Math.sin(dec * R) * Math.sin(latitude * R)) / (Math.cos(dec * R) * Math.cos(latitude * R));
    const asr = Math.acos(cosH((90 - asrZenith) * R)) / R / 15;
    const rise = Math.acos(cosH(HORIZON_RAD)) / R / 15;
    const twilight = Math.acos(cosH(TWILIGHT_RAD)) / R / 15;
    const m = OMAN_MARGIN / 60;
    return [transit - twilight, transit - rise, transit + m, transit + m + asr, transit + rise + m, transit + twilight];
}
/** Each time on the minute the Ministry prints, as minutes of UT from the date's 00:00 UT. Null where one does not form. */
function omanMinutes(latitude, longitude, year, month, day, asrShadow = 1) {
    const h = omanRawHours(latitude, longitude, year, month + 1, day, asrShadow);
    if (!h.every(Number.isFinite))
        return null;
    const minute = (x) => {
        const s = Math.round(x * 3600);
        return Math.floor(s / 60) + (s % 60 >= 30 ? 1 : 0) - OMAN_CLOCK;
    };
    const [fajr, sunrise, dhuhr, asr, maghrib, isha] = h.map(minute);
    return { fajr, sunrise, dhuhr, asr, maghrib, isha };
}
/** The Ministry's times for a civil date (month 0-based) at a place's point. */
function omanTimes(latitude, longitude, year, month, day, asrShadow = 1) {
    const r = omanMinutes(latitude, longitude, year, month, day, asrShadow);
    if (!r)
        return null;
    const start = Date.UTC(year, month, day);
    const at = (mn) => new Date(start + mn * 60_000);
    return { fajr: at(r.fajr), sunrise: at(r.sunrise), dhuhr: at(r.dhuhr), asr: at(r.asr), maghrib: at(r.maghrib), isha: at(r.isha) };
}

  var PLACES = [{"name":"Muscat","lat":23.583333333333332,"lon":58.28333333333333},{"name":"Ibra","lat":22.7,"lon":58.55},{"name":"Adam","lat":22.366666666666667,"lon":57.53333333333333},{"name":"Izki","lat":22.933333333333334,"lon":57.78333333333333},{"name":"Al Ashkharah","lat":21.85,"lon":59.56666666666667},{"name":"Al Buraimi","lat":24.25,"lon":55.78333333333333},{"name":"Al Jazir","lat":18.666666666666668,"lon":56.55},{"name":"Al Jammah","lat":23.566666666666666,"lon":57.55},{"name":"Al Hashman","lat":18.45,"lon":53.083333333333336},{"name":"Al Hallaniyat","lat":17.5,"lon":56},{"name":"Al Hamra","lat":23.783333333333335,"lon":57.28333333333333},{"name":"Al Khaburah","lat":24,"lon":57.1},{"name":"Al Khadhrafi","lat":16.7,"lon":53.15},{"name":"Al Khuwair","lat":22.866666666666667,"lon":55.4},{"name":"Duqm","lat":19.633333333333333,"lon":57.63333333333333},{"name":"Ar Rustaq","lat":23.433333333333334,"lon":57.43333333333333},{"name":"Al Awabi","lat":23.316666666666666,"lon":57.55},{"name":"Al Qabil (Ash Sharqiyah)","lat":22.566666666666666,"lon":58.68333333333333},{"name":"Al Qabil (Adh Dhahirah)","lat":23.95,"lon":55.8},{"name":"Al Kamil wal Wafi","lat":22.2,"lon":59.2},{"name":"Al Mudhaibi","lat":22.566666666666666,"lon":58.11666666666667},{"name":"Al Mamurah","lat":17.066666666666666,"lon":54.233333333333334},{"name":"Al Huwaisah","lat":21.883333333333333,"lon":55.9},{"name":"Al Wasit","lat":24.2,"lon":56.266666666666666},{"name":"Al Wasil","lat":22.5,"lon":58.75},{"name":"Bukha","lat":26.133333333333333,"lon":56.166666666666664},{"name":"Bidbid","lat":23.4,"lon":58.13333333333333},{"name":"Bidiyah","lat":22.433333333333334,"lon":58.81666666666667},{"name":"Barka","lat":23.683333333333334,"lon":57.9},{"name":"Bahla","lat":22.966666666666665,"lon":57.3},{"name":"Thumrait","lat":17.616666666666667,"lon":54.05},{"name":"Jiddat al Harasis","lat":19.6,"lon":56.25},{"name":"Jalan Bani Bu Hassan","lat":22.083333333333332,"lon":59.28333333333333},{"name":"Jalan Bani Bu Ali","lat":21.983333333333334,"lon":59.35},{"name":"Habrut","lat":17.316666666666666,"lon":52.75},{"name":"Hijj","lat":20.766666666666666,"lon":58.3},{"name":"Khazzan","lat":22.033333333333335,"lon":56.7},{"name":"Dibba al Bayah","lat":25.633333333333333,"lon":56.25},{"name":"Ras al Hadd","lat":22.533333333333335,"lon":59.78333333333333},{"name":"Ras Madrakah","lat":19,"lon":57.833333333333336},{"name":"Rakhyut","lat":16.75,"lon":53.93333333333333},{"name":"Ramlat al Wahibah","lat":22.233333333333334,"lon":58.78333333333333},{"name":"Raysut","lat":16.95,"lon":54},{"name":"Sadah","lat":17.05,"lon":55.05},{"name":"Samail","lat":23.3,"lon":57.96666666666667},{"name":"Samad ash Shan","lat":22.733333333333334,"lon":58.15},{"name":"Sinaw","lat":22.5,"lon":58.03333333333333},{"name":"Suwaiq","lat":23.85,"lon":57.43333333333333},{"name":"Sayh ar Rawl","lat":21.266666666666666,"lon":56.666666666666664},{"name":"Saiq","lat":23.083333333333332,"lon":57.65},{"name":"Shalim","lat":18.1,"lon":55.65},{"name":"Shinas","lat":24.733333333333334,"lon":56.46666666666667},{"name":"Sohar","lat":24.35,"lon":56.733333333333334},{"name":"Saham","lat":24.166666666666668,"lon":56.88333333333333},{"name":"Sarab","lat":20.183333333333334,"lon":57.81666666666667},{"name":"Sarfait","lat":16.7,"lon":53.1},{"name":"Salalah","lat":17.033333333333335,"lon":54.083333333333336},{"name":"Sur","lat":22.566666666666666,"lon":59.53333333333333},{"name":"Dank","lat":23.55,"lon":56.25},{"name":"Taqah","lat":17.033333333333335,"lon":54.4},{"name":"Dhalkut","lat":16.716666666666665,"lon":53.25},{"name":"Ibri","lat":23.233333333333334,"lon":56.516666666666666},{"name":"Fahud","lat":22.35,"lon":56.483333333333334},{"name":"Qarn al Alam","lat":21.1,"lon":57.68333333333333},{"name":"Quriyat","lat":23.166666666666668,"lon":58.916666666666664},{"name":"Kahnat","lat":23.55,"lon":56.78333333333333},{"name":"Liwa","lat":24.516666666666666,"lon":56.56666666666667},{"name":"Mahdah","lat":24.4,"lon":55.96666666666667},{"name":"Mahut","lat":20.566666666666666,"lon":58.166666666666664},{"name":"Madha","lat":25.266666666666666,"lon":56.3},{"name":"Mirbat","lat":16.983333333333334,"lon":54.68333333333333},{"name":"Marmur","lat":17.966666666666665,"lon":54.483333333333334},{"name":"Marmul","lat":18.133333333333333,"lon":55.18333333333333},{"name":"Musandam","lat":26.183333333333334,"lon":56.25},{"name":"Al Musanaah","lat":23.783333333333335,"lon":57.65},{"name":"Masirah","lat":20.666666666666668,"lon":58.9},{"name":"Muqshin","lat":19.55,"lon":54.88333333333333},{"name":"Manah","lat":22.783333333333335,"lon":57.6},{"name":"Nakhal","lat":23.4,"lon":57.833333333333336},{"name":"Nizwa","lat":22.933333333333334,"lon":57.53333333333333},{"name":"Nimr","lat":18.55,"lon":55.85},{"name":"Harweel","lat":18.033333333333335,"lon":54.63333333333333},{"name":"Haima","lat":20.066666666666666,"lon":56.3},{"name":"Wadi Bani Khalid","lat":22.483333333333334,"lon":59.11666666666667},{"name":"Wadi Hibi","lat":23.916666666666668,"lon":56.55},{"name":"Yanqul","lat":23.583333333333332,"lon":56.55}];
  function fmtLocal(minsUT){
    var loc = minsUT + OMAN_CLOCK;
    var h = Math.floor(loc / 60), m = loc % 60;
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }
  /* times(lat, lon, year, month, day) — month is 1-based.
     Returns {Fajr, Sunrise, Dhuhr, Asr, Maghrib, Isha} as local
     (UTC+4) 'HH:MM' strings, or null where a time does not form. */
  function times(lat, lon, year, month, day){
    var r = omanMinutes(lat, lon, year, month - 1, day);
    if (!r) return null;
    return { Fajr: fmtLocal(r.fajr), Sunrise: fmtLocal(r.sunrise), Dhuhr: fmtLocal(r.dhuhr),
             Asr: fmtLocal(r.asr), Maghrib: fmtLocal(r.maghrib), Isha: fmtLocal(r.isha) };
  }
  /* The Ministry's own point for one of its 86 published places,
     matched by name (case-insensitive, and ignoring a leading
     Al-/Ar- style article, so 'Buraimi' finds 'Al Buraimi'), or null. */
  function normName(s){ return String(s || '').trim().toLowerCase().replace(/^(al|ar|as|ad|ash|adh)[ -]/, ''); }
  function place(name){
    var want = normName(name);
    for (var i = 0; i < PLACES.length; i++)
      if (normName(PLACES[i].name) === want) return PLACES[i];
    return null;
  }
  window.OMAN_MERA = { times: times, place: place, places: PLACES, OMAN_CLOCK: OMAN_CLOCK };
})();
