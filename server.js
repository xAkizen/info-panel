'use strict';

// ✅ FIX: Load dotenv FIRST with explicit path to your 'env' file
require('dotenv').config({ path: './env' });

const express = require('express');
const path = require('path');
const cors = require('cors');
const rateLimit = require('express-rate-limit');
const pool = require('./db');

const CARTO_API_KEY = process.env.CARTO_API_KEY || '';
const OPENCELLID_API_KEY = process.env.OPENCELLID_API_KEY || '';

const app = express();
app.disable('x-powered-by');

// Security headers
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  next();
});

app.use(express.json({ limit: '2mb' }));
app.use(cors({
  origin: process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(',').map(x => x.trim())
    : '*'
}));
app.use(express.static(path.join(__dirname, 'public')));

app.get('/', (req, res) =>
  res.sendFile(path.join(__dirname, 'public', 'index.html'))
);

// ✅ Map config with fallback if no CARTO key
app.get('/api/map-config', (req, res) => {
  res.set('Cache-Control', 'no-store');

  const fallbackDark =
    'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
  const fallbackLight =
    'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';

  if (!CARTO_API_KEY) {
    console.warn('[MAP] CARTO_API_KEY missing – using Esri fallback tiles');
    return res.json({
      ok: true,
      carto: {
        darkTiles: fallbackDark,
        lightTiles: fallbackLight,
        attribution: 'Tiles © Esri — Esri, DeLorme, NAVTEQ',
        maxZoom: 19,
        fallback: true
      }
    });
  }

  res.json({
    ok: true,
    carto: {
      darkTiles: `https://basemaps.cartocdn.com/rastertiles/dark_all/{z}/{x}/{y}.png?key=${encodeURIComponent(CARTO_API_KEY)}`,
      lightTiles: `https://basemaps.cartocdn.com/rastertiles/light_all/{z}/{x}/{y}.png?key=${encodeURIComponent(CARTO_API_KEY)}`,
      attribution: '© OpenStreetMap contributors © CARTO',
      maxZoom: 20,
      fallback: false
    }
  });
});

// Keep ALL original submission columns
const SUBMISSION_COLUMNS = [
  'ip','ipv6','city','region','country','continent','lat','lon','gps_accuracy','accuracy_class',
  'location_source','exact_address','timezone','currency','languages','calling','postal','asn','isp',
  'vpn','hosting','tor','map','os','os_version','device_type','device_brand','device_model',
  'device_full_name','model_source','platform','platform_version','cpu_arch','cpu_bitness','cpu_source',
  'cpu_cores','device_memory','screen','color_depth','pixel_depth','viewport','dpr','max_touch','battery',
  'charging','storage_avail','webgl','device_motion','device_orientation','device_id','browser_name',
  'browser_version','user_agent','browser_language','browser_languages','cookies','java','pdf','vendor',
  'dnt','webrtc','canvas_fp','audio_fp','fonts','plugins','mime_types','online','network_type',
  'download_speed','rtt','connection_type','data_saver','est_bandwidth','max_bandwidth','network_provider',
  'system_time','tz_offset','page_url','referrer','page_title','history_len','protocol','hostname','port',
  'hash','search_params','page_load','dns','tcp','ssl','total_load','logical_cores','hw_memory','hw_touch',
  'vibration','bluetooth','usb','gamepad','gpu_info','audio_context','media_devices','local_storage',
  'session_storage','indexed_db','cache_api','quota','web_sql','https','mixed_content','csp',
  'referrer_policy','permissions','credential_api'
];

app.post('/api/submit', async (req, res) => {
  try {
    const d = req.body;
    if (!d || typeof d !== 'object' || Array.isArray(d) || !Object.keys(d).length) {
      return res.status(400).json({ ok: false, error: 'Empty or invalid payload' });
    }
    const placeholders = SUBMISSION_COLUMNS.map((_, i) => `$${i + 1}`).join(',');
    const values = SUBMISSION_COLUMNS.map(c =>
      d[c] == null ? 'Unknown' : String(d[c]).slice(0, 20000)
    );
    const result = await pool.query(
      `INSERT INTO submissions (${SUBMISSION_COLUMNS.join(',')}) VALUES (${placeholders}) RETURNING id`,
      values
    );
    res.json({ ok: true, id: result.rows[0].id });
  } catch (e) {
    console.error('[API] submit:', e.message);
    res.status(500).json({ ok: false, error: 'Database insert failed' });
  }
});

app.get('/api/records', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM submissions ORDER BY created_at DESC LIMIT 200'
    );
    res.json({ ok: true, records: rows });
  } catch (e) {
    console.error('[API] records:', e.message);
    res.status(500).json({ ok: false, error: 'Unable to load records' });
  }
});

const digits = value => /^\d+$/.test(String(value ?? ''));
const finiteIn = (value, min, max) =>
  Number.isFinite(Number(value)) && Number(value) >= min && Number(value) <= max;
const mncCandidates = value => [
  ...new Set([String(value), String(value).padStart(2, '0'), String(Number(value))])
];
const radioCandidates = value => {
  const map = {
    GSM: 'gsm', UMTS: 'umts', WCDMA: 'umts', LTE: 'lte',
    NR: 'nr', '5G': 'nr', '4G': 'lte', '3G': 'umts', '2G': 'gsm'
  };
  const requested =
    map[String(value || 'GSM').toUpperCase()] || String(value || 'gsm').toLowerCase();
  return [...new Set([requested])];
};

async function queryOpenCellId(apiKey, { mcc, mnc, lac, cid, radio }) {
  let lastError = 'Cell not found in OpenCelliD';
  for (const mncTry of mncCandidates(mnc)) {
    for (const radioTry of radioCandidates(radio)) {
      const params = new URLSearchParams({
        key: apiKey, mcc: String(mcc), mnc: mncTry,
        lac: String(lac), cellid: String(cid),
        radio: radioTry, format: 'json'
      });
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 10000);
        const response = await fetch(`https://opencellid.org/cell/get?${params}`, {
          headers: { Accept: 'application/json' },
          signal: controller.signal
        });
        clearTimeout(timeout);
        const body = await response.text();
        let data;
        try { data = JSON.parse(body); } catch { data = null; }
        if (!response.ok) { lastError = `OpenCelliD HTTP ${response.status}`; continue; }
        if (!data || typeof data !== 'object') {
          lastError = 'OpenCelliD returned invalid JSON'; continue;
        }
        const lat = Number(data.lat);
        const lon = Number(data.lon);
        if (data.lat != null && data.lon != null &&
            finiteIn(lat, -90, 90) && finiteIn(lon, -180, 180)) {
          return { ok: true, data, mncUsed: mncTry, radioUsed: radioTry };
        }
        lastError = data.error || data.message || 'Cell not found in OpenCelliD';
      } catch (e) {
        lastError = e.name === 'AbortError' || e.name === 'TimeoutError'
          ? 'OpenCelliD request timed out' : e.message;
      }
    }
  }
  return { ok: false, error: lastError };
}

// ✅ Rate limit cell lookup (20/min) to protect OpenCelliD quota
const cellLookupLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, error: 'Too many cell lookups, please slow down' }
});

app.get('/api/cell-lookup', cellLookupLimiter, async (req, res) => {
  const { mcc, mnc, lac, cid, radio = 'GSM' } = req.query;

  if (![mcc, mnc, lac, cid].every(digits)) {
    return res.status(400).json({
      ok: false, error: 'MCC, MNC, LAC and CID must be numeric digits'
    });
  }
  if (String(mcc).length > 3 || String(mnc).length > 3 ||
      String(lac).length > 10 || String(cid).length > 12) {
    return res.status(400).json({
      ok: false, error: 'Cell identifier length is invalid'
    });
  }

  // 1) Local cache
  try {
    for (const mncTry of mncCandidates(mnc)) {
      const q = await pool.query(
        'SELECT * FROM cell_towers WHERE mcc=$1 AND mnc=$2 AND lac=$3 AND cid=$4 LIMIT 1',
        [String(mcc), mncTry, String(lac), String(cid)]
      );
      if (q.rows.length) {
        const t = q.rows[0];
        return res.json({
          ok: true,
          lat: Number(t.lat), lon: Number(t.lon),
          range: Number(t.range) || 2000,
          samples: t.samples || 'N/A',
          radio: t.radio || radio,
          averageSignal: t.average_signal,
          pci: t.pci, bands: t.bands,
          bearing: t.bearing, sectorWidth: t.sector_width,
          mcc: t.mcc, mnc: t.mnc, lac: t.lac, cellid: t.cid,
          source: t.source || 'Local Cell DB'
        });
      }
    }
  } catch (e) {
    console.error('[CELL] local lookup:', e.message);
    return res.status(503).json({
      ok: false, error: 'Local cell database is temporarily unavailable'
    });
  }

  // 2) OpenCelliD
  if (!OPENCELLID_API_KEY) {
    console.error('[CELL] OPENCELLID_API_KEY is missing from env');
    return res.json({
      ok: false, notFound: true,
      error: 'OpenCelliD API key is not configured',
      hint: 'Set OPENCELLID_API_KEY in your env file and restart the server. Manual coordinates remain available.'
    });
  }

  const result = await queryOpenCellId(OPENCELLID_API_KEY, { mcc, mnc, lac, cid, radio });
  if (!result.ok) {
    console.warn(`[CELL] OpenCelliD failed for ${mcc}/${mnc}/${lac}/${cid}: ${result.error}`);
    return res.json({
      ok: false, notFound: true,
      error: result.error,
      hint: 'The cell may be absent from OpenCelliD. You can enter verified manual tower coordinates.'
    });
  }

  const d = result.data;
  return res.json({
    ok: true,
    lat: Number(d.lat), lon: Number(d.lon),
    range: Number(d.range) || 2000,
    samples: d.samples ?? 'N/A',
    radio: String(d.radio || result.radioUsed || radio).toUpperCase(),
    averageSignal: d.averageSignal ?? null,
    mcc: d.mcc || mcc,
    mnc: d.mnc || result.mncUsed,
    lac: d.lac || lac,
    cellid: d.cellid || cid,
    source: 'OpenCelliD'
  });
});

app.post('/api/cell-save', async (req, res) => {
  try {
    const d = req.body || {};
    const { mcc, mnc, lac, cid, radio = 'GSM', lat, lon } = d;
    if (![mcc, mnc, lac, cid].every(digits)) {
      return res.status(400).json({ ok: false, error: 'MCC, MNC, LAC and CID must be numeric digits' });
    }
    if (!finiteIn(lat, -90, 90) || !finiteIn(lon, -180, 180)) {
      return res.status(400).json({ ok: false, error: 'Latitude/longitude are invalid' });
    }
    const range = d.range == null || d.range === '' ? 2000 : Number(d.range);
    const bearing = d.bearing == null || d.bearing === '' ? 0 : Number(d.bearing);
    const sectorWidth = d.sectorWidth == null || d.sectorWidth === '' ? 120 : Number(d.sectorWidth);
    const averageSignal = d.averageSignal == null || d.averageSignal === '' ? null : Number(d.averageSignal);
    if (!finiteIn(range, 1, 100000) || !finiteIn(bearing, 0, 360) ||
        !finiteIn(sectorWidth, 1, 360) ||
        (averageSignal !== null && !finiteIn(averageSignal, -200, 100))) {
      return res.status(400).json({ ok: false, error: 'Range, bearing, sector width or signal value is out of bounds' });
    }
    const q = await pool.query(
      `INSERT INTO cell_towers (mcc,mnc,lac,cid,radio,lat,lon,range,samples,average_signal,pci,bands,bearing,sector_width,source)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       ON CONFLICT (mcc,mnc,lac,cid) DO UPDATE SET
         radio=EXCLUDED.radio, lat=EXCLUDED.lat, lon=EXCLUDED.lon,
         range=EXCLUDED.range, samples=EXCLUDED.samples,
         average_signal=EXCLUDED.average_signal, pci=EXCLUDED.pci,
         bands=EXCLUDED.bands, bearing=EXCLUDED.bearing,
         sector_width=EXCLUDED.sector_width, source=EXCLUDED.source
       RETURNING *`,
      [
        String(mcc), String(mnc), String(lac), String(cid),
        String(radio).slice(0, 16), Number(lat), Number(lon),
        range, String(d.samples ?? 'N/A').slice(0, 100), averageSignal,
        d.pci ? String(d.pci).slice(0, 30) : null,
        d.bands ? String(d.bands).slice(0, 100) : null,
        bearing, sectorWidth, String(d.source || 'Manual coordinates').slice(0, 100)
      ]
    );
    res.json({ ok: true, tower: q.rows[0] });
  } catch (e) {
    console.error('[CELL] save:', e.message);
    res.status(500).json({ ok: false, error: 'Unable to save cell tower' });
  }
});

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ ok: true, database: 'connected' });
  } catch {
    res.status(503).json({ ok: false, database: 'unavailable' });
  }
});

const PORT = Number(process.env.PORT) || 3000;
(async () => {
  try {
    await pool.initPromise;
    app.listen(PORT, () => {
      console.log(`[SERVER] Listening on ${PORT}`);
      console.log(`[CARTO] API key ${CARTO_API_KEY ? '✅ configured' : '❌ missing (using fallback)'}`);
      console.log(`[OPENCELLID] API key ${OPENCELLID_API_KEY ? '✅ configured' : '❌ missing'}`);
    });
  } catch (e) {
    console.error('[SERVER] Startup failed:', e.message);
    process.exit(1);
  }
})();
