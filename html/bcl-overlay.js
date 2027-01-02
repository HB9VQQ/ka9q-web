// bcl-overlay.js — HB9VQQ fork: BCL/SWL broadcast station overlay
// Draws station names + frequency lines on the spectrum, only in the band category Broadcast.
// Three or four names per frequency, the likely ones first; the info box has the whole list, a click tunes.
// On long and medium wave stations from distant countries are left out (Options).
// Do NOT merge this file with upstream radio.html.
//
// Entries of bcl_stations.json: f = kHz, n = name, l = language, t = country (ITU code), s = [{ t: 'hhmm-hhmm' UTC,
// d: days '1'..'7', Monday = 1 }], without s the times are unknown.

// ── HB9VQQ BEGIN: BCL overlay ──

(function initBCLOverlay() {

  let BCL_JSON_URL = localStorage.getItem('bcl_db') || 'bcl_stations.json';
  const LINE_COLOR = 'rgba(255, 200, 50, 0.70)';
  const FONT = '11px "JetBrains Mono", monospace';
  const ROW = 14, MAX_NAMES = 3, MIN_WIDTH = 60, GAP = 8;
  // Line height tiers: fraction of specH the line extends down from label bottom
  const TIERS = [1.0, 0.72, 0.48, 0.28];
  const LABEL_TOP = 32;      // below the frequency axis of spectrum.js
  const MW_TOP = 1710, FAR_KM = 5000;

  // ITU country code: rough position (where most people live) and name
  const COUNTRIES = Object.fromEntries(`
AFG 34 67 Afghanistan|AFS -28 27 South Africa|AGL -10 15 Angola|ALB 41 20 Albania|ALG 35 3 Algeria|AND 42.5 1.5 Andorra
ARG -34 -61 Argentina|ARM 40 44.5 Armenia|ARS 24 45 Saudi Arabia|AUS -33 145 Australia|AUT 48 15 Austria|AZE 40 49 Azerbaijan
B -20 -45 Brazil|BEL 51 4.5 Belgium|BEN 7 2.5 Benin|BFA 12 -1.5 Burkina Faso|BGD 24 90 Bangladesh|BHR 26 50.5 Bahrain
BIH 44 18 Bosnia and Herzegovina|BLR 53.5 28 Belarus|BOL -17 -66 Bolivia|BOT -24 26 Botswana|BRM 19 96 Myanmar|BTN 27.5 90 Bhutan
BUL 42.5 25 Bulgaria|CAF 5 19 Central African Republic|CAN 45 -76 Canada|CBG 12 105 Cambodia|CHL -33 -71 Chile|CHN 34 112 China
CLM 5 -74 Colombia|CLN 7 80 Sri Lanka|CME 4 11 Cameroon|COD -4 16 DR Congo|COG -4 15 Congo|CTI 6 -4 Ivory Coast
CTR 10 -84 Costa Rica|CUB 23 -82 Cuba|CVA 42 12.5 Vatican|CYP 35 33 Cyprus|CZE 50 15 Czechia|D 51 10 Germany
DJI 11.5 43 Djibouti|DNK 56 10 Denmark|DOM 19 -70 Dominican Republic|E 40 -4 Spain|EGY 30 31 Egypt|EQA -1 -79 Ecuador
ERI 15 39 Eritrea|EST 59 25 Estonia|ETH 9 39 Ethiopia|F 47 2 France|FIN 61 25 Finland|FRO 62 -7 Faroe Islands
G 52 -1 United Kingdom|GAB 0 9.5 Gabon|GEO 42 44.5 Georgia|GHA 6 0 Ghana|GIB 36 -5 Gibraltar|GMB 13 -16 Gambia
GRC 38 23.5 Greece|GTM 15 -90 Guatemala|GUI 10 -13 Guinea|GUM 13.5 145 Guam|HKG 22 114 Hong Kong|HND 14 -87 Honduras
HNG 47 19 Hungary|HOL 52 5 Netherlands|HRV 45 16 Croatia|I 43 12 Italy|IND 24 78 India|INS -6 107 Indonesia
IRL 53 -7 Ireland|IRN 35 51 Iran|IRQ 33 44 Iraq|ISL 64 -21 Iceland|ISR 32 35 Israel|J 36 138 Japan
JOR 32 36 Jordan|KAZ 45 75 Kazakhstan|KEN -1 37 Kenya|KGZ 43 74.5 Kyrgyzstan|KOR 37 127.5 South Korea|KRE 39 126 North Korea
KWT 29 48 Kuwait|LAO 18 103 Laos|LBN 34 35.5 Lebanon|LBR 6 -11 Liberia|LBY 32.5 15 Libya|LTU 55 24 Lithuania
LUX 49.5 6 Luxembourg|LVA 57 24 Latvia|MAC 22 113.5 Macao|MCO 43.7 7.4 Monaco|MDA 47 29 Moldova|MDG -19 47.5 Madagascar
MEX 20 -100 Mexico|MKD 41.5 21.5 North Macedonia|MLA 3 102 Malaysia|MLI 13 -8 Mali|MLT 36 14.5 Malta|MNE 42.5 19 Montenegro
MNG 48 107 Mongolia|MOZ -20 35 Mozambique|MRC 34 -6 Morocco|MTN 18 -16 Mauritania|MWI -14 34 Malawi|NGR 13.5 2 Niger
NIG 7 4 Nigeria|NMB -22 17 Namibia|NOR 60 10 Norway|NPL 27.5 85 Nepal|NZL -40 175 New Zealand|OMA 23.5 58 Oman
PAK 31 72 Pakistan|PHL 14.5 121 Philippines|PNG -9 147 Papua New Guinea|POL 52 20 Poland|POR 39 -9 Portugal|PRG -25 -57 Paraguay
PRU -12 -77 Peru|PTR 18 -66 Puerto Rico|QAT 25 51 Qatar|ROU 46 25 Romania|RRW -2 30 Rwanda|RUS 55.5 38 Russia
S 59 16 Sweden|SDN 15.5 32.5 Sudan|SEN 14.5 -17 Senegal|SLM -9 160 Solomon Islands|SNG 1 104 Singapore|SOM 2 45 Somalia
SRB 44.5 20.5 Serbia|SSD 5 31.5 South Sudan|STP 0 6.5 Sao Tome|SUI 47 8 Switzerland|SVK 48.5 18.5 Slovakia|SVN 46 15 Slovenia
SWZ -26.5 31 Eswatini|SYR 34 36.5 Syria|TCD 12 15 Chad|TGO 6 1 Togo|THA 14 100.5 Thailand|TJK 38.5 69 Tajikistan
TKM 38 58 Turkmenistan|TUN 36.5 10 Tunisia|TUR 40 31 Turkey|TWN 24 121 Taiwan|TZA -6 37 Tanzania|UAE 24.5 54.5 United Arab Emirates
UGA 0 32.5 Uganda|UKR 50 31 Ukraine|URG -34 -56 Uruguay|USA 40 -85 USA|UZB 41 69 Uzbekistan|VEN 10 -67 Venezuela
VTN 18 106 Vietnam|YEM 15 44.5 Yemen|ZMB -14 28 Zambia|ZWE -18 31 Zimbabwe`.trim().split(/[|\n]/).map(line => {
    const [code, lat, lon, ...name] = line.split(' ');
    return [code, { lat: +lat, lon: +lon, name: name.join(' ') }];
  }));
  const LANGUAGES = { Eng: 'English', E: 'English', D: 'German', Ger: 'German', F: 'French', Fre: 'French', S: 'Spanish', Spa: 'Spanish',
    I: 'Italian', Ita: 'Italian', R: 'Russian', Rus: 'Russian', A: 'Arabic', Ara: 'Arabic', P: 'Portuguese', Por: 'Portuguese', Rom: 'Romanian',
    Jpn: 'Japanese', J: 'Japanese', Kor: 'Korean', M: 'Mandarin', Chi: 'Chinese', Tur: 'Turkish', Gre: 'Greek', Hun: 'Hungarian',
    Pol: 'Polish', Cze: 'Czech', Cro: 'Croatian', Ser: 'Serbian', Bul: 'Bulgarian', Dut: 'Dutch', Per: 'Persian', Ukr: 'Ukrainian' };

  let _stations = [], _loaded = false, _canvas = null, _spectrum = null, _boxes = [], _drawn = '';

  function getSpecH(H) {
    // Read spec-resizer top position — most reliable source
    const t = parseFloat(document.getElementById('spec-resizer')?.style.top);
    if (t > 10) return t;
    return Math.round(H * (_spectrum.spectrumPercent ?? 40) / 100);
  }

  // Simple hash of frequency → tier index (deterministic, looks varied)
  function tier(freqKhz) { return ((freqKhz * 2654435761) >>> 0) % TIERS.length; }

  // Receiver position from the locator in station-config.js, null if there is none
  const HOME = (() => {
    const loc = (typeof STATION_CONFIG === 'undefined' ? '' : STATION_CONFIG.locator || '').toUpperCase();
    if (!/^[A-R]{2}\d\d/.test(loc)) return null;
    const c = i => loc.charCodeAt(i) - 65;
    return { lat: c(1) * 10 + +loc[3] - 90 + 0.5, lon: c(0) * 20 + loc[2] * 2 - 180 + 1 };
  })();
  // km to the country, null if unknown
  function distance(code) {
    const c = COUNTRIES[code];
    if (!c || !HOME) return null;
    const r = Math.PI / 180, a = HOME.lat * r, b = c.lat * r;
    const cos = Math.sin(a) * Math.sin(b) + Math.cos(a) * Math.cos(b) * Math.cos((c.lon - HOME.lon) * r);
    return 6371 * Math.acos(Math.max(-1, Math.min(1, cos)));
  }

  function isOnAir(station) {
    if (!station.s || station.s.length === 0) return null;
    var now=new Date(), utcMins=now.getUTCHours()*60+now.getUTCMinutes();
    var dayNum=now.getUTCDay(); if(dayNum===0) dayNum=7;
    return station.s.some(function(slot) {
      if(slot.d && slot.d.indexOf(String(dayNum))===-1) return false;
      var s=parseInt(slot.t.substring(0,4)), e=parseInt(slot.t.substring(5,9));
      var sm=Math.floor(s/100)*60+(s%100), em=Math.floor(e/100)*60+(e%100);
      if(em<=sm) return utcMins>=sm||utcMins<em;
      return utcMins>=sm&&utcMins<em;
    });
  }
  const checked = id => !!document.getElementById(id)?.checked;

  function loadStations() {
    const bust = '?t=' + Math.floor(Date.now() / 3600000);
    Promise.all([
      fetch(BCL_JSON_URL + bust).then(r => r.ok ? r.json() : []),
      fetch('bcl_local.json' + bust).then(r => r.ok ? r.json() : []).catch(() => [])
    ]).then(([db, local]) => {
      // local entries replace those of the database with the same frequency and name
      const own = new Set(local.map(e => e.f + '|' + e.n));
      _stations = [...db.filter(e => !own.has(e.f + '|' + e.n)), ...local].sort((a, b) => a.f - b.f);
      _loaded = true;
      prepare();
      draw();
    }).catch(err => console.warn('BCL overlay:', err));
  }

  // One entry per frequency, its stations once each: NHK 1 Toyama and NHK 1 Oita are both NHK 1
  let _byFreq = [];
  function prepare() {
    const map = new Map();
    for (const e of _stations) {
      if (!e.n) continue;
      if (!map.has(e.f)) map.set(e.f, new Map());
      const name = e.n.trim().replace(/^(NHK \d)\b.*/, '$1'), names = map.get(e.f), key = name.toLowerCase();
      const km = distance(e.t), old = names.get(key);
      if (old) { old.slots = old.slots && e.s ? [...old.slots, ...e.s] : old.slots || e.s; continue; }
      names.set(key, { name, lang: e.l, country: e.t, km, far: e.f < MW_TOP && km > FAR_KM, slots: e.s });
    }
    _byFreq = [...map].map(([f, names]) => ({ f, stations: [...names.values()] }));
  }

  // Stations to show on a frequency, the likely ones first: on the air now, times unknown, off the air; then by distance
  function current({ f, stations }) {
    const onlyAir = checked('bclOnAirCb'), far = checked('bclFarCb');
    const rank = { true: 0, null: 1, false: 2 };
    const list = stations.map(s => ({ ...s, air: isOnAir({ s: s.slots }) }))
      .filter(s => (far || !s.far) && (!onlyAir || s.air))
      .sort((a, b) => a.far - b.far || rank[a.air] - rank[b.air] || (a.km ?? 1e5) - (b.km ?? 1e5));
    return { f, list };
  }

  function draw() {
    if (!_canvas || !_spectrum || !_loaded) return;
    const dpr = window.devicePixelRatio || 1, W = _canvas.width / dpr, H = _canvas.height / dpr;
    const ctx = _canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    _boxes = [];

    // Only show overlay when Broadcast category is selected
    if (document.getElementById('band_category')?.value !== 'broadcast') return;
    const start = _spectrum.start_freq / 1000, span = _spectrum.spanHz / 1000;
    if (!(span > 0)) return;
    const specH = getSpecH(H), rows = Math.floor((specH - LABEL_TOP - 12) / ROW);

    const entries = _byFreq.filter(e => e.f >= start && e.f <= start + span).map(current).filter(e => e.list.length)
      .map(e => ({ ...e, x: Math.round((e.f - start) / span * W) })).sort((a, b) => a.x - b.x);

    ctx.font = FONT;
    ctx.textBaseline = 'middle';
    // The tuned frequency gets its label first, then from left to right what does not overlap. Room: up to the
    // next frequency; where that is too narrow, the label goes over the next ones and they get none.
    const tuned = entries.findIndex(e => Math.abs(e.f * 1000 - _spectrum.frequency) < 1000);
    const order = [...entries.keys()].sort((a, b) => (b === tuned) - (a === tuned) || a - b);
    for (const i of order) {
      const e = entries[i], room = (entries[i + 1]?.x ?? Infinity) - e.x - GAP;
      const lines = rows < 1 ? [] : label(ctx, e.list, Math.min(rows, MAX_NAMES + 1), room >= MIN_WIDTH ? room : Infinity);
      if (!lines.length) continue;
      const w = Math.ceil(Math.max(...lines.map(l => ctx.measureText(l.text).width))) + 9;
      const x = Math.max(0, Math.min(e.x, W - w)), h = lines.length * ROW + 2;
      if (_boxes.some(b => x < b.x + b.w + GAP / 2 && x + w + GAP / 2 > b.x)) continue;
      _boxes.push({ x, y: LABEL_TOP, w, h, entry: e, lines });
    }

    ctx.strokeStyle = LINE_COLOR; ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    for (const e of entries) {
      const bottom = LABEL_TOP + (_boxes.find(b => b.entry === e)?.h ?? 0);
      ctx.beginPath(); ctx.moveTo(e.x + 0.5, bottom);
      ctx.lineTo(e.x + 0.5, Math.min(specH, bottom + Math.round((specH - bottom) * TIERS[tier(e.f)]))); ctx.stroke();
    }
    ctx.setLineDash([]);
    for (const { x, y, w, h, lines } of _boxes) {
      ctx.fillStyle = '#04080f'; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#ffc832'; ctx.fillRect(x, y, 2, h);
      lines.forEach((l, row) => { ctx.fillStyle = l.color; ctx.fillText(l.text, x + 5, y + 1 + (row + 0.5) * ROW); });
    }
  }

  // Names as lines of text, shortened to the width; the last line counts the rest
  function label(ctx, list, rows, width) {
    const shown = list.length <= rows ? list.length : Math.max(1, rows - 1);   // no +1: the name fits there
    const fit = text => {
      if (ctx.measureText(text).width + 9 <= width) return text;
      while (text.length > 3 && ctx.measureText(text + '\u2026').width + 9 > width) text = text.slice(0, -1).trimEnd();
      return text + '\u2026';
    };
    const lines = list.slice(0, shown).map(s => ({ text: fit(s.name), color: s.air === false ? '#8a9aaa' : '#ffffff' }));
    if (list.length > shown && rows > 1) lines.push({ text: `+${list.length - shown}`, color: '#ffc832' });
    return lines;
  }

  // Frequency whose label is at this point in CSS pixels, or undefined
  function atPoint(x, y) {
    return _boxes.find(b => x >= b.x && x <= b.x + b.w && y >= b.y && y <= b.y + b.h)?.entry;
  }

  // Text for the info box: [class, text] per line
  function info({ f, list }) {
    const MAX = 14, days = ' Mo Tu We Th Fr Sa Su'.split(' ');
    const times = s => s.slots.slice(0, 3).map(t => t.t + (t.d && t.d.length < 7 ? ' ' + [...t.d].map(d => days[d] || '').join(' ') : '')).join(', ') +
      (s.slots.length > 3 ? ' ...' : '');
    const lines = [['n', `${f} kHz`], ['', 'Click the label to tune']];
    for (const s of list.slice(0, MAX)) {
      const where = [COUNTRIES[s.country]?.name || s.country, LANGUAGES[s.lang] || s.lang].filter(Boolean).join(', ');
      lines.push([s.air === false ? 'd' : '', s.name + (where ? ` \u2013 ${where}` : '') +
        (s.air === null ? '' : `, ${s.air ? 'on the air' : 'off the air'} (${times(s)} UTC)`)]);
    }
    if (list.length > MAX) lines.push(['d', `and ${list.length - MAX} more`]);
    return lines;
  }

  function syncSize() {
    if (!_canvas) return;
    const wfw = document.getElementById('wf-wrap');
    if (!wfw) return;
    const dpr = window.devicePixelRatio || 1;
    _canvas.width  = Math.round(wfw.offsetWidth * dpr);
    _canvas.height = Math.round(wfw.offsetHeight * dpr);
  }

  (function waitForSpectrum() {
    if (typeof spectrum === 'undefined' || spectrum === null) {
      setTimeout(waitForSpectrum, 50);
      return;
    }
    _spectrum = spectrum;

    const wfw = document.getElementById('wf-wrap');
    _canvas = document.createElement('canvas');
    _canvas.id                  = 'bcl-overlay';
    _canvas.style.position      = 'absolute';
    _canvas.style.top           = '0';
    _canvas.style.left          = '0';
    _canvas.style.width         = '100%';
    _canvas.style.height        = '100%';
    _canvas.style.pointerEvents = 'none';
    _canvas.style.zIndex        = '2';
    wfw.appendChild(_canvas);

    syncSize();
    loadStations();

    if (window.ResizeObserver) {
      new ResizeObserver(() => { syncSize(); draw(); }).observe(wfw);
    }
    window.addEventListener('resize', () => { syncSize(); draw(); });

    document.fonts?.ready.then(draw);
    setInterval(() => {
      // once a minute for the stations that start or stop
      const key = [_spectrum.start_freq, _spectrum.spanHz, _spectrum.frequency, getSpecH(wfw.offsetHeight), Math.floor(Date.now() / 60000)].join();
      if (key !== _drawn) { _drawn = key; draw(); }
    }, 250);

    // Restore saved DB + on-air checkbox state
    const _sel = document.getElementById('bclDbSelect');
    if (_sel) _sel.value = BCL_JSON_URL;
    for (const [id, key] of [['bclOnAirCb', 'bcl_onair'], ['bclFarCb', 'bcl_far']]) {
      const cb = document.getElementById(id);
      if (!cb) continue;
      cb.checked = localStorage.getItem(key) === 'true';
      cb.addEventListener('change', () => { localStorage.setItem(key, cb.checked); draw(); });
    }

    // Redraw (clear) when band category changes
    const _catEl = document.getElementById('band_category');
    if (_catEl) _catEl.addEventListener('change', () => draw());

    window._bclOverlay = {
      draw,
      syncSize,
      atPoint,
      info,
      setDb: function(url) {
        BCL_JSON_URL = url;
        _loaded = false;
        _stations = [];
        loadStations();
        // Keep options dialog in sync
        const sel = document.getElementById('bclDbSelect');
        if (sel) sel.value = url;
      }
    };
  })();

})();

// ── HB9VQQ END: BCL overlay ──
