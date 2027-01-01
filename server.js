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
// HEALTH
// ============================================================
app.get('/health', (req, res) => res.json({ ok: true }));

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => console.log('[SERVER] Listening on ' + PORT));
