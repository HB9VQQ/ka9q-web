# ka9q-web — HB9VQQ Fork

**Fork by:** Roland, HB9VQQ  
**Upstream:** https://github.com/scottnewell/ka9q-web  
**Live instances:** https://rx888.hb9vqq.ch:8081 · https://rx888.hb9vqq.ch:8082 · https://rx888.hb9vqq.ch:8083

---

## What's new in this fork

### Beam direction compass (`compass.js`, `rotator-proxy.py`)

* **Live rotator display** — floating draggable compass panel showing current beam heading in real time
* Polls the PstRotatorAz web server every 5 seconds via a local proxy (`rotator-proxy.py`)
* Canvas compass rose with N/E/S/W labels, beam needle, ±15° beam cone, and degree readout
* Only shown for directional antennas (configurable in `station-config.js`); hidden for omni antennas
* Opens automatically on page load; remembers open/closed state across reloads
* Requires `rotator-proxy.service` running on the ka9q-web host server (see Deployment below)

### RMNoise AI Denoising (`rmnoise.js`, `ka9q-rmnoise-worklet.js`)

* **AI-powered noise reduction** via [rmnoise.com](https://rmnoise.com) — requires a free rmnoise.com account
* Integrated natively into the ka9q-web UI — no OS audio routing or browser extensions required
* Floating draggable modal: credentials, AI filter model selector, mix slider (0–100%), bypass button, statistics, log
* **Mix slider** — blend from 0% (original) to 100% (fully denoised) with no echo at any value
* **AudioWorklet path** (HTTPS) — echo-free blend with no latency artifacts
* **JS fallback path** (HTTP) — full blend functionality on plain HTTP connections
* **Auto-bypass** — active only in USB/LSB/CW: bypassed in all other modes however the mode was changed (list, band button, frequency, memory), resumes on return to SSB/CW
* **3 kHz send-path LPF** — removes SDR noise above voice band before AI processing, preventing aliasing artifacts
* Requires HTTPS for AudioWorklet (nginx + Let's Encrypt setup documented below)

### C source changes (`ka9q-web.c`)

* **`listen_mcast()` 2-arg adaptation** — upstream scottnewell/ka9q-radio uses a 2-argument `listen_mcast()` signature; the first `NULL` source-specific argument is removed from both call sites
* **`Z:SIZE` zoom table handler** — responds to `Z:SIZE` WebSocket command with `ZSIZE:<n>`, enabling the JS zoom slider to set its max range dynamically from the server's zoom table
* **Idle timeout** — a listener who has not clicked or pressed anything for 55 minutes is asked "Still listening?" and disconnected after 60. `-t <minutes>` changes the time, `-t 0` turns it off

### Dark theme UI (`radio.html`)

* Full dark theme with teal/amber/violet accent colors and scanline texture
* Solar indices bar: SFI, A, K, Kp, SWS, DRAP — live data from dxmap.hb9vqq.ch
* UTC clock in header
* Band selector with Amateur / Broadcast / Utility categories
* Mode auto-switching by frequency: on the amateur bands by band plan (IARU Region 1: CWU in the CW segments, LSB/USB for phone, USB for digital), also when tuning by click, drag, wheel or keys; a mode chosen by hand stays until the next segment. Elsewhere LSB below 10 MHz, USB above, AM for broadcast. Option "Switch Modes by Frequency"
* Changing from another mode to LSB or USB sets the step to 100 Hz; a step chosen by hand in SSB stays. On the amateur bands the frequency also moves up to the next full kHz (not for typed frequencies, memories, spots and share links)
* Options dialog in groups (windows, tuning, spectrum and waterfall, broadcast stations); data export and maintenance folded away
* Phone layout (portrait, up to 760 px wide): large controls in rows, the less used ones behind a **More** button, swipe to pan and pinch to zoom in the spectrum. Up to 1600 px wide the control strip is narrower, so that it fits on a laptop
* Frequency input Enter-to-tune support
* **Frequency memories** (`memories-panel.js`) — button **★ Memories**: save up to 50 frequencies with mode and name, click to tune, export and import as a file. Stored in the visitor's browser, same format as upstream
* Resizable spectrum/waterfall with live DX overlay tracking
* Analog S-meter floating panel (draggable, analog/digital modes)
* Audio recording, pan control, passband drag (middle: tune, edge: filter narrower or wider)
* **Same filter width on both sides in AM and SAM** — changing one edge changes the other, too (one sideband only: SAM, see below)
* **Filter edge save/restore** — low/high filter values persisted across reloads

### Audio dynamics compressor (`pcm-player.js`)

* **Improves SSB intelligibility** — automatically levels weak and strong signals so you stop reaching for the volume knob
* Weak DX stations fading in and out become consistently audible
* Strong nearby stations are pulled back without clipping
* Toggle button in the Audio panel — state remembered across reloads
* Works alongside RMNoise AI denoising — compresses the already-denoised audio for best results

### Automatic equalizer (`auto-eq.js`)

* **Balances unbalanced station audio** — measures each voice and cuts excessive bass, raises missing treble slightly
* A balanced voice passes unchanged; adapts to a new station within a few seconds of speech
* "EQ" button in the Audio panel, on by default, state remembered; tooltip shows the current correction
* Slider next to the button (while EQ is on): darker ↔ brighter, to taste
* AM and SAM use a broadcast profile: music keeps its bass, dull audio gets more treble (not if it is only noise), and the darker side of the slider also reduces hiss
* Works after RMNoise and before the compressor; inactive in CW and IQ

### Automatic notch (`auto-notch.js`)

* **Removes steady whistles and carriers** (tuning stations, heterodynes) — up to four tones at once, about 0.7 s after they start
* Voice stays untouched: only a 60 Hz wide slot at the tone is removed
* "Notch" button in the Audio panel, off by default, state remembered; tooltip shows the tones being removed
* Inactive in CW and IQ; turn it off when listening to digital modes in USB

The Notch, NR and EQ buttons are greyed out in the modes where they have no effect; the on/off choice is kept.

### Noise reduction for AM and SSB (`am-noise.js`)

* **Turns down the noise between voice and music** in AM, SAM, USB and LSB, by at most 10 dB so that music stays natural
* Learns the noise from the quietest moments of the last seconds; full effect about 2 s after tuning
* "NR" button in the Audio panel, on by default, state remembered; in USB and LSB it works only while RMNoise is off or bypassed; no effect in other modes. Turn it off when decoding weak digital signals from the audio
* Runs in the browser and adds 85 ms of delay

### Automatic sideband selection in SAM (`sam-side.js`)

* **Avoids interference from the neighbouring channel** — compares the two sidebands of an AM station and uses only the cleaner one while the other has interference
* Uses both sidebands on a clean channel, where they are up to 3 dB better than one
* Works by itself; hold the mouse over the **Station** list to see why a sideband was chosen
* To force one sideband, set the filter edges by hand, e.g. -100 to 5000 (an edge below 300 Hz does not change the other one); equal edges go back to automatic
* Needs both sidebands in the visible spectrum (zoomed in to 250 Hz per bin or finer); decides about 6 s after tuning

### Two stations on one frequency (`co-channel.js`)
The list **Station** (All / A / B) next to the mode, visible in SAM, separates two AM stations whose carriers
are at least 2 Hz apart (e.g. 648 kHz). A is always the one with the higher carrier frequency. Normal audio goes on
for some seconds until both are found ("…" in the list, "weak" if the station is more than 15 dB below the other); the separated audio is about 2 s late. Tuning goes
back to normal SAM. The page uses the `iq` preset meanwhile and computes
in a Web Worker. Hold the mouse over the list to see the carriers that were found.

### BCL/SWL broadcast listener features

* **Broadcast band plan** — LW (216 kHz), MW (1000 kHz), 120M–11M (16 bands total)
* **AM mode auto-switch** — selecting any broadcast band automatically sets AM demodulation
* **BCL station overlay** (`bcl-overlay.js`) — amber dashed lines with station names on the spectrum waterfall:
  * Always on, filtered to visible frequency range
  * Three or four names per frequency, the likely ones first (on the air now, then the nearest country); `+5` counts the rest, grey = off the air now
  * Mouse over a label: all stations with country, language and times; click: tune (AM, or SAM if already chosen)
  * On LW and MW stations in countries more than 5000 km from the receiver (`locator` in `station-config.js`) are left out, Options: "Distant stations on LW and MW"
  * Varying line heights, labels shortened or left out when too crowded
* **EiBi + AOKI dual database** — ~6700 unique stations merged from both sources
* **Local overrides** (`bcl_local.json`) — for stations missing from both databases
* **User-selectable database** via Options dialog: EiBi only / AOKI only / merged
* **Twice-yearly cron update** via `bcl_to_json.py`
* **On-air filter** — "Now on air only" checkbox hides stations not currently broadcasting

### DX cluster spot overlay (`dx-cluster.js`)

* Live DX cluster spots overlaid on the spectrum as vertical dashed lines
* Callsign labels with ◇ prefix, color-coded by mode:
  * CW: cyan · SSB: yellow · FT8/FT4: magenta · RTTY: orange
* Age fade over configurable window (default 30 min)
* Row staggering for overlapping spots
* Click a label or its line (within 5 pixels) to tune to the spot; a click anywhere else tunes to the clicked frequency
* Mode filter: tick one or several of CW / SSB / FT8 / FT4 / RTTY / Other (DIGI, PSK, JS8 ...), nothing ticked shows all
* Spotter region filter (ALL / EU / NA / SA / AS / AF / OC)
* Reconnecting WebSocket with exponential backoff
* **ON AIR badge for DXpeditions** — spots of DXpeditions that are running now get a red ON AIR badge, a solid line and their own rows. One spot per band and mode is kept for them. The list comes from [DA6IT.de](https://da6it.de/en/dxpeditions/) via `dxpeditions-to-json.py`; without the list all spots look normal
* **Info box on a callsign** (`dxcc.js`) — hover over the callsign of any spot to see the country, spotter, comment and a link to QRZ.com. The country comes from the prefix (table made from [@ham2k/lib-dxcc-data](https://www.npmjs.com/package/@ham2k/lib-dxcc-data), MIT license). With the optional `qrz-lookup.py` also name, town, locator and picture from QRZ.com
* **Info box on the ON AIR badge** — hover to see country, spotter and comment, other active bands, dates, IOTA, operator info, QSL and links to QRZ.com and, where the [NG3K ADXO](https://www.ng3k.com/Misc/adxo.html) calendar has one, the homepage of the DXpedition. Click the badge to tune
* **Known frequencies** (`freq-markers.js`) — labels in the noise at the bottom of the spectrum for FT8, FT4, SSTV, WSPR, JS8, PSK31, VarAC, Olivia, NCDXF beacons, the aurora beacon DK0WCY, QRP, digital voice and emergency frequencies on the HF amateur bands (IARU Region 1). Click a label to tune to the dial frequency in the right mode, hover for the full name (on DK0WCY with a link to the meaning of its CW report). On FT8, FT4, SSTV, WSPR, JS8, PSK31, VarAC and Olivia the click also leaves out NR, EQ, Notch, RMNoise and Compress until another frequency is tuned (`digital-tune.js`). Labels without room are left out until you zoom in. Hidden in the Broadcast category; switch under Options, on by default
* **VarAC window** (`varac-panel.js`) — optional list of the VarAC beacons, CQ calls and broadcast messages to all heard in the last hour on the calling frequency of the tuned band, with locator, services (email, AI, BBS, EmComm), SNR (the decoder's estimate on the VARA scale; it reads low for strong stations). A CQ shows, and a click tunes to, the slot where the station listens for answers. Switch it on under Options or click the VarAC label in the spectrum (it closes again when you leave that frequency), click a row to tune (the hint shows only where that changes the frequency). The **Map** button (`varac-map.js`) shows the stations with a known locator, coloured by SNR, and the receiver (callsign and locator from `station-config.js`), and fits the view to them; the map comes from this server (`world-map.json`, made from [Natural Earth](https://www.naturalearthdata.com/) data, public domain). Decoded on the server by `varac-monitor.py` with the receive-only `xara-monitor`; only the 500 Hz calling channel is decoded, chats move to other frequencies
* **DXpeditions ON AIR window** (`onair-panel.js`) — optional list of all DXpeditions being spotted now, on all bands the receiver covers, newest spot first. Switch it on under Options; it is shown while the band category is Amateur, hidden while it is Broadcast, and with Utility shown only if the tuned frequency is in an amateur band. Click a row to tune, hover for the info box. The Age, Mode and Spotter Region settings apply

### CW decoder (`cw-panel.js`, `cw-decoder-worker.js`)

* Window with the decoded text, opens by itself in the modes CWU and CWL. Once closed it stays closed until "CW decoder" is switched on again under Options
* Grey text at the end is still provisional, a new line starts after every change of frequency
* Always decodes the received audio before RMNoise, equalizer and volume (on four frequencies compared side by side, RMNoise gave more errors), in the visitor's browser (no load on the server). Any signal in the CW filter (tone 300-700 Hz) is decoded, so with several stations in the filter narrow it or tune to one
* The model and its runtime (16 MB) are loaded only when the window is shown for the first time
* Uses the [DeepCW](https://github.com/e04/deepcw-engine) model and ONNX Runtime Web, both MIT License, see `html/cw-licenses.txt`

### RTTY decoder (`rtty-panel.js`, `rtty-decoder-worker.js`)

* Window with the decoded text, switched on and off with "RTTY decoder" under Options, off by default. It works in any mode: both tones only have to be in the filter, e.g. in USB tuned 1.5 kHz below the signal
* Nothing to set: it finds the tones, the direction and the variant by itself (45.45 and 75 baud with 170 Hz shift, 50 baud with 450 Hz shift as used by the German weather service DWD). With several signals in the filter it takes the strongest. Text starts after about 3 seconds of signal, including those seconds; the window stays empty on noise and Morse
* On the frequencies of the beacon DK0WCY (10144 and 3579 kHz) the CW window listens for RTTY too and switches by itself, because the beacon sends its report in both. A click on the DK0WCY label opens the window, leaving the frequency closes it again unless it was open before

### Olivia decoder (`olivia-panel.js`, `olivia-decoder-worker.js`)

A click on an OLIVIA label in the spectrum tunes there and opens a window with the decoded text. The decoder runs in the visitor's browser and only while the window is open; leaving the frequency closes it. *Auto* tries 8/250, 8/500, 16/500, 32/1000, 4/250, 4/125 and 16/1000 at once, or pick one. A signal may be up to 150 Hz off. Text comes in blocks, 2 to 6 seconds late at 8/250. Only text that clearly stands out of the noise is shown, so the window stays empty on a free frequency. Olivia was created by Pawel Jalocha, SP9VRC; the decoder follows his modem as found in fldigi and was checked against it: same error rate in steady noise down to -15 dB (noise in 2500 Hz, 8/250), some more gaps in deep fading.

### DX cluster bridge (`dx-cluster-bridge.py`)

* Python asyncio bridge: DX Spider telnet → WebSocket JSON
* In-memory spot cache with age pruning
* FT8/FT4 mode inference from frequency windows (only a fallback: the page works out the mode itself, `SpotMode` in `dx-cluster.js`)
* Systemd service included

---

## Deployment

### Quick start

This gets you the dark theme UI with spectrum, waterfall, S-meter, and zoom slider working. Optional features (DX cluster, RMNoise, BCL overlay, compass) are set up separately below.

```bash
# 1. Install build dependencies
sudo apt install libonion-dev libbsd-dev

# 2. Clone this fork and the required build headers
git clone https://github.com/HB9VQQ/ka9q-web ~/ka9q-web
git clone https://github.com/scottnewell/ka9q-radio ~/ka9q-radio-scottnewell
ln -s ~/ka9q-radio-scottnewell ~/ka9q-radio

# 3. Build
cd ~/ka9q-web
make

# 4. Back up the existing binary (in case you need to roll back)
sudo cp /usr/local/sbin/ka9q-web /usr/local/sbin/ka9q-web.stock
sudo cp -r /usr/local/share/ka9q-web/html /usr/local/share/ka9q-web/html.stock

# 5. Install (replaces both the binary and all HTML/JS files)
sudo make install

# 6. Restart ka9q-web
kill $(pgrep -f "ka9q-web")
# wsprdaemon or systemd will respawn it automatically
```

To roll back to the stock binary at any time:

```bash
sudo cp /usr/local/sbin/ka9q-web.stock /usr/local/sbin/ka9q-web
sudo cp /usr/local/share/ka9q-web/html.stock/* /usr/local/share/ka9q-web/html/
kill $(pgrep -f "ka9q-web")
```

> **What this replaces:** `sudo make install` overwrites `/usr/local/sbin/ka9q-web` (the binary) and everything in `/usr/local/share/ka9q-web/html/` (the UI). The stock scottnewell or wa2n-code binary is replaced. The running radiod is not affected.

> **Why two ka9q-radio repos?** The running radiod (from [ka9q/ka9q-radio](https://github.com/ka9q/ka9q-radio) or wsprdaemon's managed copy) uses newer headers that are incompatible with the upstream scottnewell `ka9q-web.c`. The [scottnewell/ka9q-radio](https://github.com/scottnewell/ka9q-radio) fork has the matching headers. The compiled binary works correctly with any radiod version — the TLV status protocol is backward-compatible.

### wsprdaemon integration

If you run [wsprdaemon](https://github.com/rrobinett/wsprdaemon), it manages its own copy of ka9q-web and will overwrite your fork on restart unless you prevent it.

**Comment out these lines** in `wsprdaemon.conf`:

```bash
# KA9Q_WEB_GIT_URL="https://github.com/HB9VQQ/ka9q-web"
# KA9Q_WEB_COMMIT="..."
```

With both lines commented out, WD will still respawn the ka9q-web process if it dies, but won't try to clone, build, or replace the binary.

If WD has multiple radiod instances, you may also need:

```bash
KA9Q_WEB_DNS="hf_0-status.local"     # tells ka9q-web which radiod to connect to
```

### Customizing for your station

Several files contain HB9VQQ-specific URLs and settings. Edit these for your own station:

**`html/station-config.js`** — antenna names, port assignments, rotator URL:

```javascript
ports: {
    8081: { name: 'My omni antenna', type: 'omni' },
    8082: { name: 'My beam', type: 'directional',
            rotatorUrl: 'http://192.168.1.x/PstRotatorAz.htm' }
}
```

**`html/hb9vqq-init.js`** — solar indices bar data source URL (defaults to `dxmap.hb9vqq.ch`). If you don't have your own solar data endpoint, the bar will show but with no data.

**`dx-cluster-bridge.service`** — DX cluster host, your callsign, ports:

```ini
ExecStart=/usr/local/bin/dx-cluster-bridge.py \
    --cluster-host your-cluster.example.com \
    --callsign YOURCALL \
    --cluster-port 7300 \
    --ws-port 9373 \
    --max-age 30
```

### Prerequisites

* **[ka9q-radio](https://github.com/ka9q/ka9q-radio)** radiod must be installed and running
* **[scottnewell/ka9q-radio](https://github.com/scottnewell/ka9q-radio)** — build headers (cloned during Quick Start)
* **libonion-dev**, **libbsd-dev** — C build dependencies
* Python 3.10+ (for optional services): `sudo apt install python3-websockets python3-aiohttp`
* nginx + certbot (only needed for RMNoise HTTPS AudioWorklet path)

### Files

| File | Location |
| --- | --- |
| `ka9q-web.c` | compiled → `/usr/local/sbin/ka9q-web` |
| `html/radio.html` | `/usr/local/share/ka9q-web/html/` |
| `html/radio.js` | `/usr/local/share/ka9q-web/html/` |
| `html/spectrum.js` | `/usr/local/share/ka9q-web/html/` |
| `html/compass.js` | `/usr/local/share/ka9q-web/html/` |
| `html/station-config.js` | `/usr/local/share/ka9q-web/html/` |
| `html/rmnoise.js` | `/usr/local/share/ka9q-web/html/` |
| `html/ka9q-rmnoise-worklet.js` | `/usr/local/share/ka9q-web/html/` |
| `html/pcm-player.js` | `/usr/local/share/ka9q-web/html/` |
| `html/auto-eq.js` | `/usr/local/share/ka9q-web/html/` |
| `html/auto-notch.js` | `/usr/local/share/ka9q-web/html/` |
| `html/sam-side.js` | `/usr/local/share/ka9q-web/html/` |
| `html/co-channel.js` | `/usr/local/share/ka9q-web/html/` |
| `html/am-noise.js` | `/usr/local/share/ka9q-web/html/` |
| `html/hb9vqq-ui.js` | `/usr/local/share/ka9q-web/html/` |
| `html/hb9vqq-init.js` | `/usr/local/share/ka9q-web/html/` |
| `html/dx-cluster.js` | `/usr/local/share/ka9q-web/html/` |
| `html/dxcc.js` | `/usr/local/share/ka9q-web/html/` |
| `html/onair-panel.js` | `/usr/local/share/ka9q-web/html/` |
| `html/floating-window.js`, `html/cw-*`, `html/rtty-*`, `html/olivia-*` | `/usr/local/share/ka9q-web/html/` |
| `html/bcl-overlay.js` | `/usr/local/share/ka9q-web/html/` |
| `dx-cluster-bridge.py` | `/usr/local/bin/` |
| `dx-cluster-bridge.service` | `/etc/systemd/system/` |
| `dxpeditions-to-json.py` | `/usr/local/bin/` |
| `dxpeditions.service`, `dxpeditions.timer` | `/etc/systemd/system/` |
| `html/varac-panel.js`, `html/varac-map.js`, `html/world-map.json`, `html/digital-tune.js` | `/usr/local/share/ka9q-web/html/` |
| `qrz-lookup.py` | `/usr/local/bin/` |
| `qrz-lookup.service` | `/etc/systemd/system/` |
| `varac-monitor.py` | `/usr/local/bin/` |
| `varac-monitor.service` | `/etc/systemd/system/` |
| `rmnoise-proxy.py` | `/usr/local/bin/` |
| `rmnoise-proxy.service` | `/etc/systemd/system/` |
| `rotator-proxy.py` | `/usr/local/bin/` |
| `rotator-proxy.service` | `/etc/systemd/system/` |
| `nginx/rx888.conf` | `/etc/nginx/sites-available/` |

### Updating after initial install

After the initial build, HTML/JS-only changes (most updates) can be deployed without restarting:

```bash
cd ~/ka9q-web
git pull
sudo cp html/* /usr/local/share/ka9q-web/html/
```

If `ka9q-web.c` changed, rebuild and restart:

```bash
cd ~/ka9q-web
git pull
rm -f ka9q-web.o ka9q-web
make
sudo make install
kill $(pgrep -f "ka9q-web")
```

### Optional: Compass / rotator proxy

```bash
sudo cp rotator-proxy.py /usr/local/bin/
sudo cp rotator-proxy.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now rotator-proxy
```

Then patch nginx to proxy the rotator API:

```bash
sudo python3 patch_nginx_rotator.py
sudo nginx -t && sudo systemctl reload nginx
```

### Optional: RMNoise AI denoising

RMNoise requires HTTPS. Set up nginx as a reverse proxy with Let's Encrypt:

```bash
sudo apt install certbot python3-certbot-dns-cloudflare python3-aiohttp
sudo cp nginx/rx888.conf /etc/nginx/sites-available/
sudo ln -s /etc/nginx/sites-available/rx888.conf /etc/nginx/sites-enabled/
sudo systemctl reload nginx
sudo cp rmnoise-proxy.py /usr/local/bin/
sudo cp rmnoise-proxy.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now rmnoise-proxy
```

Users must have their own [rmnoise.com](https://rmnoise.com/register/) account.

### Optional: BCL station database

```bash
sudo cp bcl_to_json.py /usr/local/bin/
sudo python3 /usr/local/bin/bcl_to_json.py
echo '[]' | sudo tee /usr/local/share/ka9q-web/html/bcl_local.json
echo '0 3 29 3  * root python3 /usr/local/bin/bcl_to_json.py
0 3 29 10 * root python3 /usr/local/bin/bcl_to_json.py' | sudo tee /etc/cron.d/eibi-update
```

### Optional: DX cluster bridge

```bash
sudo cp dx-cluster-bridge.py /usr/local/bin/
sudo chmod +x /usr/local/bin/dx-cluster-bridge.py
sudo cp dx-cluster-bridge.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now dx-cluster-bridge
sudo ufw allow 9373/tcp comment "DX cluster WS bridge"
```

### Optional: DXpedition list (ON AIR badge)

Needed on every host that serves the web page. The list is updated every 15 minutes.

```bash
sudo install -m 755 dxpeditions-to-json.py /usr/local/bin/
sudo install -m 644 dxpeditions.service dxpeditions.timer /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now dxpeditions.timer
sudo systemctl start dxpeditions.service
```

### Optional: QRZ.com data in the info box

Needs a QRZ.com account with an XML subscription. Check with QRZ.com whether your subscription covers showing
the data on a public page. The login stays on the server, in a file that only root can read. Street, email and
date of birth are not passed on. Answers are kept for a day, at most 500 callsigns are looked up in 24 hours.

```bash
sudo install -m 755 qrz-lookup.py /usr/local/bin/
sudo install -m 644 qrz-lookup.service /etc/systemd/system/
sudo install -m 600 /dev/null /etc/qrz-lookup.conf
sudo nano /etc/qrz-lookup.conf      # two lines: username=YOURCALL and password=...
sudo systemctl daemon-reload
sudo systemctl enable --now qrz-lookup
journalctl -u qrz-lookup -n 5
```

### Optional: VarAC window

Needed on one host per antenna; the service listens through the ka9q-web on port 8082 (change it in
`varac-monitor.service`) and shows up there as one listener per frequency. Building the decoder needs
Rust 1.85 or newer from [rustup.rs](https://rustup.rs).

```bash
sudo apt install git pkg-config libasound2-dev
./build-xara-monitor.sh
sudo install -m 755 varac-monitor.py /usr/local/bin/
sudo install -m 644 varac-monitor.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now varac-monitor
journalctl -u varac-monitor -f
```

---

## Known issues / TODO

* GitHub Actions CI not yet configured for this fork
* BCL overlay: scheduled filtering uses EiBi data only — AOKI-only entries hidden when filter is active
