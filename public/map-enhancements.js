/* GHOST PANEL additive enhancements. Loaded after the original app script. */
(() => {
  'use strict';
  if (!window.L) return;

  const $ = (id) => document.getElementById(id);
  const radioKey = (value) => {
    const v = String(value || '').trim().toUpperCase();
    return ({'2G':'GSM','3G':'UMTS','4G':'LTE','5G':'NR','WCDMA':'UMTS'})[v] || v;
  };
  const escapeText = (value) => String(value ?? 'N/A');

  // Explain that coordinates are only required for the manual fallback path.
  const gcBox = document.querySelector('.cell-gc-box');
  if (gcBox && !$('ghostCoordinateNote')) {
    const note = document.createElement('div');
    note.id = 'ghostCoordinateNote';
    note.className = 'ghost-coordinate-note';
    note.innerHTML = '<strong>OPTIONAL:</strong> Coordinates are not needed when Local DB / OpenCelliD returns a valid location. They are used only when lookup has no usable coordinates.';
    gcBox.appendChild(note);
  }

  let mapStatusNode = null;
  let mapResizeObserver = null;
  let activeBaseName = 'Satellite';
  let mapLayerControl = null;

  function mapStatus(message, isError = false) {
    if (!mapStatusNode) return;
    mapStatusNode.textContent = message;
    mapStatusNode.classList.toggle('is-error', Boolean(isError));
  }

  function makeTileLayer(url, attribution, options = {}) {
    return L.tileLayer(url, {
      minZoom: 2,
      maxZoom: 20,
      maxNativeZoom: options.maxNativeZoom || 19,
      keepBuffer: 3,
      updateWhenIdle: true,
      updateWhenZooming: false,
      crossOrigin: true,
      attribution,
      ...options
    });
  }

  function installTileStatus(layer, label) {
    let loaded = 0;
    let errors = 0;
    layer.on('loading', () => mapStatus(`LOADING ${label.toUpperCase()} TILES…`));
    layer.on('tileload', () => {
      loaded += 1;
      if (loaded > 0) mapStatus(`${label.toUpperCase()} MAP READY · ${loaded} TILES LOADED`);
    });
    layer.on('tileerror', () => {
      errors += 1;
      if (!loaded && errors >= 3) mapStatus(`${label.toUpperCase()} TILE ERRORS · CHECK CONNECTION / PROVIDER`, true);
    });
    layer.on('load', () => {
      if (loaded > 0) mapStatus(`${label.toUpperCase()} MAP READY`);
    });
    return layer;
  }

  // Replace only the map initializer; the original function remains in the source.
  window.initCellMap = function initCellMapEnhanced() {
    if (typeof cellMap !== 'undefined' && cellMap) return;
    const host = $('cellMap');
    if (!host) return;
    cellMap = L.map(host, {
      zoomControl: false,
      attributionControl: true,
      minZoom: 2,
      maxZoom: 20,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 80,
      scrollWheelZoom: true,
      doubleClickZoom: true,
      touchZoom: true,
      dragging: true,
      inertia: true,
      keyboard: true,
      tap: true,
      preferCanvas: true,
      fadeAnimation: true,
      markerZoomAnimation: true
    }).setView([6.79622, 124.74494], 15);

    const satellite = installTileStatus(makeTileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      'Tiles © Esri — Sources: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
      { maxNativeZoom: 19 }
    ), 'Satellite');
    const street = makeTileLayer(
      'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      '© OpenStreetMap contributors',
      { subdomains: ['a','b','c'], maxNativeZoom: 19 }
    );
    const dark = makeTileLayer(
      'https://{s}.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}{r}.png',
      '© OpenStreetMap contributors © CARTO',
      { subdomains: 'abcd', maxNativeZoom: 20 }
    );
    cellSatLayer = satellite;
    cellDarkLayer = dark;
    cellLabelsLayer = null;
    satellite.addTo(cellMap);
    mapLayerControl = L.control.layers(
      { 'Satellite imagery': satellite, 'Street map': street, 'Dark map': dark },
      {},
      { position: 'topleft', collapsed: true }
    ).addTo(cellMap);
    mapLayerControl.getContainer().classList.add('cell-map-layer-control');
    cellMap.on('baselayerchange', (event) => {
      activeBaseName = event.name;
      mapStatus(`${event.name.toUpperCase()} LAYER SELECTED`);
    });

    // If Esri imagery is unavailable, switch to a clearly-labelled street basemap.
    let fallbackTimer = window.setTimeout(() => {
      if (!satellite._ghostHasLoaded && cellMap && cellMap.hasLayer(satellite)) {
        cellMap.removeLayer(satellite);
        street.addTo(cellMap);
        mapStatus('SATELLITE UNAVAILABLE · STREET MAP FALLBACK ACTIVE', true);
      }
    }, 9000);
    satellite.once('tileload', () => {
      satellite._ghostHasLoaded = true;
      window.clearTimeout(fallbackTimer);
    });

    const wrap = host.closest('.cell-map-wrap');
    if (wrap) {
      if (!mapStatusNode) {
        mapStatusNode = document.createElement('div');
        mapStatusNode.className = 'ghost-map-status';
        mapStatusNode.setAttribute('role', 'status');
        mapStatusNode.setAttribute('aria-live', 'polite');
        wrap.appendChild(mapStatusNode);
      }
      const controls = wrap.querySelector('.map-ctrl-stack');
      if (controls && !$('ghostMapFullscreen')) {
        const fs = document.createElement('button');
        fs.type = 'button';
        fs.id = 'ghostMapFullscreen';
        fs.className = 'ghost-map-fullscreen';
        fs.title = 'Toggle map fullscreen';
        fs.setAttribute('aria-label', 'Toggle map fullscreen');
        fs.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"/><path d="M3 8l6-5M21 8l-6-5M3 16l6 5M21 16l-6 5"/></svg>';
        fs.addEventListener('click', async () => {
          try {
            if (!document.fullscreenElement) await wrap.requestFullscreen();
            else await document.exitFullscreen();
          } catch { mapStatus('FULLSCREEN NOT AVAILABLE IN THIS BROWSER', true); }
          window.setTimeout(() => cellMap && cellMap.invalidateSize({ pan: false }), 180);
        });
        controls.prepend(fs);
      }
      if ('ResizeObserver' in window) {
        mapResizeObserver = new ResizeObserver(() => {
          if (cellMap) cellMap.invalidateSize({ pan: false, debounceMoveend: true });
        });
        mapResizeObserver.observe(wrap);
      }
    }
    document.addEventListener('fullscreenchange', () => window.setTimeout(() => {
      if (cellMap) cellMap.invalidateSize({ pan: false });
    }, 180));
    window.addEventListener('orientationchange', () => window.setTimeout(() => {
      if (cellMap) cellMap.invalidateSize({ pan: false });
    }, 300));
    window.setTimeout(() => cellMap && cellMap.invalidateSize({ pan: false }), 250);
  };

  function makeTowerIcon() {
    return L.divIcon({
      className: '',
      html: '<div class="ghost-tower-marker"><div class="tower-core"><svg viewBox="0 0 32 32" aria-hidden="true"><path d="M16 27 10 6h12l-6 21ZM12 13h8M13.5 19h5M16 6V3M8 9a11 11 0 0 0-3 8M24 9a11 11 0 0 1 3 8M5 5a16 16 0 0 0-4 12M27 5a16 16 0 0 1 4 12M12 27h8"/></svg></div></div>',
      iconSize: [42, 48],
      iconAnchor: [21, 44],
      tooltipAnchor: [0, -42]
    });
  }

  function popupElement(info, range, bearing, sectorWidth) {
    const root = document.createElement('div');
    root.className = 'ghost-map-popup';
    const title = document.createElement('strong');
    title.textContent = 'CELL SITE / TOWER RECORD';
    root.appendChild(title);
    const rows = [
      ['MCC / MNC', `${escapeText(info.mcc)} / ${escapeText(info.mnc)}`],
      ['LAC / TAC', escapeText(info.lac)],
      ['CELL ID', escapeText(info.cid)],
      ['RADIO', escapeText(info.radio)],
      ['RANGE', `${range} m (estimated)`],
      ['PCI / PSC', info.pci || 'Not supplied'],
      ['BANDS', info.bands || 'Not supplied'],
      ['SIGNAL', info.averageSignal ?? info.signal ?? 'Not supplied'],
      ['AZIMUTH', `${bearing}°`],
      ['SECTOR WIDTH', `${sectorWidth}°`]
    ];
    rows.forEach(([label, value]) => {
      const row = document.createElement('div');
      row.className = 'popup-row';
      const a = document.createElement('span');
      const b = document.createElement('span');
      a.textContent = label;
      b.textContent = escapeText(value);
      row.append(a, b);
      root.appendChild(row);
    });
    const source = document.createElement('div');
    source.className = 'popup-source';
    source.textContent = `SOURCE: ${escapeText(info.source)} · COORDINATES ARE APPROXIMATE`;
    root.appendChild(source);
    return root;
  }

  // Replace the original renderer to remove synthetic/random green squares.
  // Only actual tower coordinates and explicitly-entered sector parameters are plotted.
  window.renderTowerOnCellMap = function renderTowerOnCellMapEnhanced(info) {
    window.initCellMap();
    if (!cellMap || !info) return;
    const lat = Number(info.lat);
    const lon = Number(info.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) {
      mapStatus('INVALID TOWER COORDINATES — MAP NOT PLOTTED', true);
      return;
    }
    if (typeof clearCellMapLayers === 'function') clearCellMapLayers();
    lastCellLoc = info;
    const range = Math.max(1, Math.min(100000, Number(info.range) || 2000));
    const bearing = ((Number($('cellBearing')?.value) || 0) % 360 + 360) % 360;
    const sectorWidth = Math.max(1, Math.min(360, Number($('cellSectorWidth')?.value) || 120));
    const pci = $('cellPci')?.value.trim() || info.pci || '';
    const bands = $('cellBands')?.value.trim() || info.bands || '';
    const signal = $('cellSignal')?.value.trim() || info.averageSignal || '';

    if ($('cellMapCoords')) $('cellMapCoords').textContent = `${lat.toFixed(6)}, ${lon.toFixed(6)}`;
    cellMap.invalidateSize({ pan: false });
    cellMap.setView([lat, lon], Math.max(15, Math.min(cellMap.getZoom(), 18)), { animate: true });

    cellRangeCircle = L.circle([lat, lon], {
      radius: range, color: '#65ff9a', weight: 1.5, dashArray: '7 5',
      fillColor: '#65ff9a', fillOpacity: 0.035
    }).addTo(cellMap);
    // Three 120-degree sectors are a visualization model, not measured RF coverage.
    for (let index = 0; index < 3; index += 1) {
      const center = bearing + index * 120;
      const points = typeof buildSectorPolygon === 'function'
        ? buildSectorPolygon(lat, lon, range * 0.85, center - sectorWidth / 2, center + sectorWidth / 2, 32)
        : [[lat, lon]];
      const sector = L.polygon(points, {
        color: '#65ff9a', weight: 1.15, dashArray: '5 4',
        fillColor: '#35e982', fillOpacity: index === 0 ? 0.17 : 0.075
      }).addTo(cellMap);
      cellSectorLayers.push(sector);
    }

    const marker = L.marker([lat, lon], { icon: makeTowerIcon(), keyboard: true, title: 'Cell tower record location' }).addTo(cellMap);
    marker.bindPopup(popupElement({ ...info, pci, bands, signal }, range, bearing, sectorWidth), { maxWidth: 280 });
    const label = [`CELL SITE · ${radioKey(info.radio)}`, `CID ${escapeText(info.cid)}`];
    if (pci) label.push(`PCI ${escapeText(pci)}`);
    marker.bindTooltip(label.join(' | '), {
      permanent: true, direction: 'top', offset: [0, -34], className: 'ghost-tower-tooltip'
    });
    cellTowerMarker = marker;
    if ($('hudRadio')) $('hudRadio').textContent = radioKey(info.radio);
    if ($('hudSignal')) $('hudSignal').textContent = signal ? `${signal} dBm` : 'SIGNAL N/A';
    if ($('hudGci')) $('hudGci').textContent = `LAC/TAC ${escapeText(info.lac)} | CID ${escapeText(info.cid)}`;
    mapStatus(`TOWER RECORD PLOTTED · ${String(info.source || 'UNKNOWN SOURCE').toUpperCase()} · RANGE IS ESTIMATED`);
  };

  // Capture the Find button before the original listener to prevent a stale radio
  // record (e.g. GSM returned for an LTE request) from being presented as LTE.
  const findButton = $('cellFindBtn');
  if (findButton) {
    findButton.addEventListener('click', async (event) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      const fields = {
        mcc: $('cellMcc').value.trim(), mnc: $('cellMnc').value.trim(),
        lac: $('cellLac').value.trim(), cid: $('cellCid').value.trim(),
        radio: $('cellRadio').value
      };
      for (const [name, value] of Object.entries(fields)) {
        if (name !== 'radio' && !/^\d+$/.test(value)) {
          $('cellStatus').className = 'cell-status err';
          $('cellStatus').textContent = `${name.toUpperCase()} must contain digits only.`;
          return;
        }
      }
      findButton.disabled = true;
      $('cellResult').classList.remove('show');
      $('cellStatus').className = 'cell-status';
      $('cellStatus').textContent = `Checking Local DB / OpenCelliD for ${fields.radio}…`;
      let loc = null;
      let failure = 'No matching cell record found';
      try {
        const query = new URLSearchParams(fields);
        const response = await fetch(`/api/cell-lookup?${query}`, {
          headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(15000)
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
        if (data.ok) {
          const returnedRadio = radioKey(data.radio);
          if (returnedRadio !== radioKey(fields.radio)) {
            failure = `Radio mismatch: requested ${fields.radio}, database returned ${data.radio || 'unknown'}`;
          } else {
            const lat = Number(data.lat), lon = Number(data.lon);
            if (Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
              loc = {
                ...data, lat, lon, radio: fields.radio,
                range: Number($('cellRangeOverride').value) > 0 ? Number($('cellRangeOverride').value) : Number(data.range) || 2000,
                mcc: data.mcc || fields.mcc, mnc: data.mnc || fields.mnc,
                lac: data.lac || fields.lac, cid: data.cellid || fields.cid,
                pci: data.pci || $('cellPci').value.trim() || null,
                bands: data.bands || $('cellBands').value.trim() || null,
                source: data.source || 'Cell database'
              };
            } else failure = 'Lookup returned invalid coordinates';
          }
        } else failure = data.error || failure;
      } catch (error) {
        failure = error.name === 'TimeoutError' || error.name === 'AbortError'
          ? 'Cell lookup timed out after 15 seconds' : (error.message || 'Network error');
      }

      let manual = false;
      if (!loc) {
        const latText = $('cellGcLat').value.trim();
        const lonText = $('cellGcLon').value.trim();
        const lat = Number(latText), lon = Number(lonText);
        if (latText && lonText && Number.isFinite(lat) && Number.isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180) {
          loc = {
            lat, lon, range: Number($('cellRangeOverride').value) > 0 ? Number($('cellRangeOverride').value) : 2000,
            samples: 'N/A (manual coordinates)', radio: fields.radio,
            averageSignal: $('cellSignal').value ? Number($('cellSignal').value) : null,
            pci: $('cellPci').value.trim() || null, bands: $('cellBands').value.trim() || null,
            bearing: Number($('cellBearing').value) || 0, sectorWidth: Number($('cellSectorWidth').value) || 120,
            mcc: fields.mcc, mnc: fields.mnc, lac: fields.lac, cid: fields.cid,
            source: 'Manual coordinates (fallback)'
          };
          manual = true;
        }
      }
      findButton.disabled = false;
      if (!loc) {
        $('cellStatus').className = 'cell-status err';
        $('cellStatus').textContent = `${failure}. Enter valid manual coordinates only if you have a verified location.`;
        return;
      }
      $('cellStatus').className = `cell-status ${manual ? 'warn' : 'ok'}`;
      $('cellStatus').textContent = manual
        ? `${failure}. Plotted using manual coordinates; radio shown is the requested radio, not a confirmed network lookup.`
        : `Matching ${fields.radio} record located via ${loc.source}. Coordinates are approximate.`;

      const result = $('cellResult');
      result.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><b>CELL TOWER RESULT</b><span class="badge" id="cellResultBadge"></span></div><div class="cell-result-grid"><div>MCC / MNC: <b id="crMcc"></b></div><div>LAC / TAC: <b id="crLac"></b></div><div>CID: <b id="crCid"></b></div><div>Requested Radio: <b id="crRadio"></b></div><div>Latitude: <span class="coords" id="crLat"></span></div><div>Longitude: <span class="coords" id="crLon"></span></div><div>Range: <b id="crRange"></b></div><div>Samples: <b id="crSamples"></b></div><div style="grid-column:1/-1">Source: <b id="crSource"></b></div></div><span class="meta">Approximate cell-site location, not a handset/person location. Sector and range overlays are estimates.</span>';
      const put = (id, value) => { const node = $(id); if (node) node.textContent = escapeText(value); };
      put('cellResultBadge', manual ? 'MANUAL FALLBACK' : loc.source);
      put('crMcc', `${loc.mcc}/${loc.mnc}`); put('crLac', loc.lac); put('crCid', loc.cid);
      put('crRadio', fields.radio); put('crLat', loc.lat.toFixed(6)); put('crLon', loc.lon.toFixed(6));
      put('crRange', `${loc.range} m (estimated)`); put('crSamples', loc.samples ?? 'N/A'); put('crSource', loc.source);
      result.classList.add('show');
      window.renderTowerOnCellMap(loc);
    }, true);
  }

  // Recalculate Leaflet's dimensions after opening the cell panel or changing viewport.
  const toggle = $('cellToggleBtn');
  if (toggle) toggle.addEventListener('click', () => window.setTimeout(() => {
    if (typeof cellMap !== 'undefined' && cellMap) cellMap.invalidateSize({ pan: false });
  }, 220));
  window.addEventListener('resize', () => window.setTimeout(() => {
    if (typeof cellMap !== 'undefined' && cellMap) cellMap.invalidateSize({ pan: false });
  }, 120));
})();
