/**
 * station-config.js — HB9VQQ fork station configuration
 *
 * Edit this file to customise the fork for your station.
 * All other JS files read from this object — no other changes needed.
 */

const STATION_CONFIG = {

    // ── Station identity ──────────────────────────────────────────────────────
    callsign:    'HB9VQQ',
    locator:     'JN47KH',
    siteUrl:     'rx888.hb9vqq.ch',

    // ── External services ─────────────────────────────────────────────────────
    dxClusterWs: 'wss://dxmap.hb9vqq.ch/dx-ws',
    solarApiUrl: 'https://dxmap.hb9vqq.ch/data/eu_v4.json',

    // ── First-visit default frequency (Hz) ──────────────────────────────────
    // Used when a visitor has no saved settings. A port entry below may set its
    // own defaultHz / defaultMode ('usb', 'lsb', 'am', ...). Mode defaults to
    // LSB below 10 MHz, USB above. A frequency from the band list also selects
    // its band in the Band dropdown.
    defaultHz:   14185000,
    // Zoom level index into ka9q-web.c zoom_table: 6 = 1 kHz/bin (1.6 MHz wide),
    // 8 = 400 Hz/bin (650 kHz), 9 = 200 Hz/bin (324 kHz), 10 = 120 Hz/bin (194 kHz).
    defaultZoom: 10,

    // ── Per-port antenna configuration ───────────────────────────────────────
    // WAN ports (nginx HTTPS) and LAN ports (direct HTTP) both listed.
    // type: 'omni'        — omnidirectional, no rotator
    // type: 'directional' — beam antenna with rotator
    ports: {
        8081: { name: 'Wellgood Loop',          type: 'omni',        wanPort: 8081 },
        9081: { name: 'Wellgood Loop',          type: 'omni',        wanPort: 8081 },
        8082: { name: 'Spiderbeam HD Yagi', type: 'directional', wanPort: 8082,
                rotatorUrl: 'http://192.168.1.44/PstRotatorAz.htm' },
        9082: { name: 'Spiderbeam HD Yagi', type: 'directional', wanPort: 8082,
                rotatorUrl: 'http://192.168.1.44/PstRotatorAz.htm' },
        // LAN HTTPS via the local nginx on .22 (18081/18082)
        18081: { name: 'Wellgood Loop',      type: 'omni',        wanPort: 8081 },
        18082: { name: 'Spiderbeam HD Yagi', type: 'directional', wanPort: 8082,
                 rotatorUrl: 'http://192.168.1.44/PstRotatorAz.htm' },
        // 80m homebrew vertical on ka9q-radio2 (.55): public via DMZ 8083, LAN 8084.
        // First visit opens 80m (LSB) instead of 20m.
        8083: { name: '80m homebrew vertical', type: 'omni', wanPort: 8083, defaultHz: 3715000 },
        8084: { name: '80m homebrew vertical', type: 'omni', wanPort: 8083, defaultHz: 3715000 }
    }
};
