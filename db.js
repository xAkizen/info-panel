const { Pool } = require('pg');
require('dotenv').config();

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === 'production' ? { rejectUnauthorized: false } : false,
  max: 10,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 10000,
});

pool.on('error', (err) => {
  console.error('[DB] Unexpected error on idle client', err.message);
});

async function initTables() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS submissions (
        id SERIAL PRIMARY KEY,
        ip TEXT, ipv6 TEXT, city TEXT, region TEXT, country TEXT, continent TEXT,
        lat TEXT, lon TEXT, gps_accuracy TEXT, accuracy_class TEXT, location_source TEXT,
        exact_address TEXT, timezone TEXT, currency TEXT, languages TEXT, calling TEXT,
        postal TEXT, asn TEXT, isp TEXT, vpn TEXT, hosting TEXT, tor TEXT, map TEXT,
        os TEXT, os_version TEXT, device_type TEXT, device_brand TEXT, device_model TEXT,
        device_full_name TEXT, model_source TEXT, platform TEXT, platform_version TEXT,
        cpu_arch TEXT, cpu_bitness TEXT, cpu_source TEXT, cpu_cores TEXT, device_memory TEXT,
        screen TEXT, color_depth TEXT, pixel_depth TEXT, viewport TEXT, dpr TEXT, max_touch TEXT,
        battery TEXT, charging TEXT, storage_avail TEXT, webgl TEXT,
        device_motion TEXT, device_orientation TEXT, device_id TEXT,
        browser_name TEXT, browser_version TEXT, user_agent TEXT, browser_language TEXT,
        browser_languages TEXT, cookies TEXT, java TEXT, pdf TEXT, vendor TEXT, dnt TEXT,
        webrtc TEXT, canvas_fp TEXT, audio_fp TEXT, fonts TEXT, plugins TEXT, mime_types TEXT,
        online TEXT, network_type TEXT, download_speed TEXT, rtt TEXT, connection_type TEXT,
        data_saver TEXT, est_bandwidth TEXT, max_bandwidth TEXT, network_provider TEXT,
        system_time TEXT, tz_offset TEXT, page_url TEXT, referrer TEXT, page_title TEXT,
        history_len TEXT, protocol TEXT, hostname TEXT, port TEXT, hash TEXT, search_params TEXT,
        page_load TEXT, dns TEXT, tcp TEXT, ssl TEXT, total_load TEXT,
        logical_cores TEXT, hw_memory TEXT, hw_touch TEXT, vibration TEXT,
        bluetooth TEXT, usb TEXT, gamepad TEXT, gpu_info TEXT, audio_context TEXT,
        media_devices TEXT, local_storage TEXT, session_storage TEXT, indexed_db TEXT,
        cache_api TEXT, quota TEXT, web_sql TEXT,
        https TEXT, mixed_content TEXT, csp TEXT, referrer_policy TEXT, permissions TEXT,
        credential_api TEXT,
        created_at TIMESTAMPTZ DEFAULT NOW()
      );
    `);

    await pool.query(`
      CREATE TABLE IF NOT EXISTS cell_towers (
        id SERIAL PRIMARY KEY,
        mcc TEXT NOT NULL,
        mnc TEXT NOT NULL,
        lac TEXT NOT NULL,
        cid TEXT NOT NULL,
        radio TEXT DEFAULT 'GSM',
        lat DOUBLE PRECISION NOT NULL,
        lon DOUBLE PRECISION NOT NULL,
        range DOUBLE PRECISION DEFAULT 2000,
        samples TEXT DEFAULT 'N/A',
        average_signal DOUBLE PRECISION,
        pci TEXT,
        bands TEXT,
        bearing DOUBLE PRECISION DEFAULT 0,
        sector_width DOUBLE PRECISION DEFAULT 120,
        source TEXT DEFAULT 'Manual/GC',
        created_at TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (mcc, mnc, lac, cid)
      );
    `);

    // Index para mas mabilis ang lookup
    await pool.query(`
      CREATE INDEX IF NOT EXISTS idx_cell_towers_lookup
      ON cell_towers (mcc, mnc, lac, cid);
    `);

    console.log('[DB] Tables ready (submissions + cell_towers)');
  } catch (e) {
    console.error('[DB] Init error:', e.message);
  }
}

initTables();
module.exports = pool;
