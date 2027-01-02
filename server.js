const express = require('express');
const path = require('path');
const cors = require('cors');
const pool = require('./db');
require('dotenv').config();

const app = express();

app.use(express.json({ limit: '2mb' }));
app.use(cors({ origin: '*' }));
app.use(express.static(path.join(__dirname, 'public')));

// ============================================================
// SIMPLE IN-MEMORY CACHE (TTL 5 mins) — para hindi bombarded ang OpenCelliD
// ============================================================
const lookupCache = new Map();
const CACHE_TTL = 5 * 60 * 1000;

function cacheGet(key) {
  const item = lookupCache.get(key);
  if (!item) return null;
  if (Date.now() - item.ts > CACHE_TTL) {
    lookupCache.delete(key);
    return null;
  }
  return item.data;
}

function cacheSet(key, data) {
  lookupCache.set(key, { ts: Date.now(), data });
}

// ============================================================
// SERVE WEB PANEL
// ============================================================
app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// ============================================================
// API — RECEIVE FROM GRABBER
// ============================================================
app.post('/api/submit', async (req, res) => {
  try {
    const d = req.body || {};
    if (!d || Object.keys(d).length === 0) {
      return res.status(400).json({ ok: false, error: 'Empty payload' });
    }

    const cols = [
      'ip','ipv6','city','region','country','continent','lat','lon',
      'gps_accuracy','accuracy_class','location_source','exact_address',
      'timezone','currency','languages','calling','postal','asn','isp',
      'vpn','hosting','tor','map',
      'os','os_version','device_type','device_brand','device_model',
      'device_full_name','model_source','platform','platform_version',
      'cpu_arch','cpu_bitness','cpu_source','cpu_cores','device_memory',
      'screen','color_depth','pixel_depth','viewport','dpr','max_touch',
      'battery','charging','storage_avail','webgl',
      'device_motion','device_orientation','device_id',
      'browser_name','browser_version','user_agent','browser_language',
      'browser_languages','cookies','java','pdf','vendor','dnt',
      'webrtc','canvas_fp','audio_fp','fonts','plugins','mime_types','online',
      'network_type','download_speed','rtt','connection_type',
      'data_saver','est_bandwidth','max_bandwidth','network_provider',
      'system_time','tz_offset','page_url','referrer','page_title',
      'history_len','protocol','hostname','port','hash','search_params',
      'page_load','dns','tcp','ssl','total_load',
      'logical_cores','hw_memory','hw_touch','vibration',
      'bluetooth','usb','gamepad','gpu_info','audio_context','media_devices',
      'local_storage','session_storage','indexed_db','cache_api',
      'quota','web_sql',
      'https','mixed_content','csp','referrer_policy','permissions','credential_api'
    ];

    const placeholders = cols.map((_, i) => '$' + (i + 1)).join(',');
    const values = cols.map(c => d[c] ?? 'Unknown');

    const result = await pool.query(
      `INSERT INTO submissions (${cols.join(',')}) VALUES (${placeholders}) RETURNING id`,
      values
    );

    res.json({ ok: true, id: result.rows[0].id });
  } catch (e) {
    console.error('Submit error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================================
// API — GET RECORDS
// ============================================================
app.get('/api/records', async (req, res) => {
  try {
    const { rows } = await pool.query(
      'SELECT * FROM submissions ORDER BY created_at DESC LIMIT 200'
    );
    res.json({ ok: true, records: rows });
  } catch (e) {
    console.error('Records error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================================
// HELPER — OPENCELLID QUERY (with timeout + retry)
// ============================================================
async function queryOpenCellId(apiKey, mcc, mnc, lac, cid, radio) {
  const radios = new Set();
  if (radio) radios.add(String(radio).toLowerCase());
  ['gsm', 'lte', 'umts', 'nr'].forEach(r => radios.add(r));

  const mncVariants = new Set([String(mnc)]);
  if (String(mnc).startsWith('0') && String(mnc).length > 1) {
    mncVariants.add(String(Number(mnc)));
  } else if (String(mnc).length === 1) {
    mncVariants.add('0' + String(mnc));
  }

  const headers = {
    'User-Agent': 'Mozilla/5.0 (Linux; Android 12; Mobile) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36',
    'Accept': 'application/json, text/plain, */*'
  };

  let lastError = null;

  for (const mncTry of mncVariants) {
    for (const rad of radios) {
      const params = new URLSearchParams({
        key: apiKey,
        mcc: String(mcc),
        mnc: mncTry,
        lac: String(lac),
        cellid: String(cid),
        radio: rad,
        format: 'json'
      });

      const url = `https://opencellid.org/cell/get?${params.toString()}`;
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 8000);

        const r = await fetch(url, { headers, signal: controller.signal });
        clearTimeout(timeout);

        const text = await r.text();
        let data = null;
        try { data = JSON.parse(text); } catch { data = null; }

        if (data && data.lat && data.lon) {
          return { ok: true, data, mncUsed: mncTry, radioUsed: rad };
        }
        if (data && (data.error || data.message)) {
          lastError = data.error || data.message;
        } else if (!r.ok) {
          lastError = `HTTP ${r.status}: ${text.slice(0, 120)}`;
        } else {
          lastError = 'Cell not found in OpenCelliD';
        }
      } catch (e) {
        lastError = e.name === 'AbortError' ? 'Request timeout' : e.message;
      }
    }
  }

  return { ok: false, error: lastError || 'Not found in OpenCelliD' };
}

// ============================================================
// API — CELL TOWER LOOKUP (OPENCELLID + LOCAL DB FALLBACK)
// ============================================================
app.get('/api/cell-lookup', async (req, res) => {
  const { mcc, mnc, lac, cid, radio } = req.query;
  const apiKey = process.env.OPENCELLID_API_KEY;

  if (!mcc || !mnc || !lac || !cid) {
    return res.status(400).json({ ok: false, error: 'Missing mcc, mnc, lac, or cid' });
  }

  const cacheKey = `${mcc}|${mnc}|${lac}|${cid}|${radio || ''}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  // 1. Check local Neon cell_towers DB first
  try {
    const q = await pool.query(
      `SELECT * FROM cell_towers WHERE mcc=$1 AND mnc=$2 AND lac=$3 AND cid=$4 LIMIT 1`,
      [String(mcc), String(mnc), String(lac), String(cid)]
    );
    if (q.rows.length > 0) {
      const t = q.rows[0];
      const result = {
        ok: true,
        lat: t.lat,
        lon: t.lon,
        range: t.range,
        samples: t.samples || 'N/A',
        radio: t.radio || radio || 'GSM',
        averageSignal: t.average_signal,
        pci: t.pci,
        bands: t.bands,
        bearing: t.bearing,
        sectorWidth: t.sector_width,
        mcc: t.mcc,
        mnc: t.mnc,
        lac: t.lac,
        cellid: t.cid,
        source: t.source || 'Local Cell DB'
      };
      cacheSet(cacheKey, result);
      return res.json(result);
    }
  } catch (e) {
    console.error('Local cell DB read error:', e.message);
  }

  // 2. Query OpenCelliD if API key exists
  let ocidError = 'OPENCELLID_API_KEY not configured';
  if (apiKey) {
    const result = await queryOpenCellId(apiKey, mcc, mnc, lac, cid, radio);
    if (result.ok) {
      const d = result.data;
      const final = {
        ok: true,
        lat: parseFloat(d.lat),
        lon: parseFloat(d.lon),
        range: d.range ? parseFloat(d.range) : 2000,
        samples: d.samples ?? 'N/A',
        radio: (d.radio || result.radioUsed || radio || 'GSM').toUpperCase(),
        averageSignal: d.averageSignal ?? null,
        mcc: d.mcc || mcc,
        mnc: d.mnc || mnc,
        lac: d.lac || lac,
        cellid: d.cellid || cid,
        source: 'OpenCelliD'
      };
      cacheSet(cacheKey, final);
      return res.json(final);
    }
    ocidError = result.error;
  }

  return res.json({
    ok: false,
    notFound: true,
    error: ocidError,
    hint: 'Cell not in OpenCelliD public DB. Enter GC coordinates from signaling/LocUp and save to local DB.'
  });
});

// ============================================================
// API — SAVE MANUAL/GC CELL TOWER TO NEON DB
// ============================================================
app.post('/api/cell-save', async (req, res) => {
  try {
    const {
      mcc, mnc, lac, cid, radio, lat, lon, range,
      samples, averageSignal, pci, bands, bearing, sectorWidth, source
    } = req.body || {};

    if (!mcc || !mnc || !lac || !cid || lat == null || lon == null) {
      return res.status(400).json({ ok: false, error: 'Missing required fields' });
    }

    const q = await pool.query(`
      INSERT INTO cell_towers (
        mcc, mnc, lac, cid, radio, lat, lon, range, samples,
        average_signal, pci, bands, bearing, sector_width, source
      ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
      ON CONFLICT (mcc, mnc, lac, cid) DO UPDATE SET
        radio = EXCLUDED.radio,
        lat = EXCLUDED.lat,
        lon = EXCLUDED.lon,
        range = EXCLUDED.range,
        samples = EXCLUDED.samples,
        average_signal = EXCLUDED.average_signal,
        pci = EXCLUDED.pci,
        bands = EXCLUDED.bands,
        bearing = EXCLUDED.bearing,
        sector_width = EXCLUDED.sector_width,
        source = EXCLUDED.source
      RETURNING *
    `, [
      String(mcc), String(mnc), String(lac), String(cid),
      radio || 'GSM',
      parseFloat(lat), parseFloat(lon),
      range ? parseFloat(range) : 2000,
      samples || 'N/A',
      averageSignal ? parseFloat(averageSignal) : null,
      pci || null,
      bands || null,
      bearing ? parseFloat(bearing) : 0,
      sectorWidth ? parseFloat(sectorWidth) : 120,
      source || 'Manual GC'
    ]);

    res.json({ ok: true, tower: q.rows[0] });
  } catch (e) {
    console.error('Cell save error:', e);
    res.status(500).json({ ok: false, error: e.message });
  }
});

// ============================================================
// HEALTH
// ============================================================
app.get('/health', (req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('[SERVER] Listening on ' + PORT));
