#!/usr/bin/env python3
"""VarAC calling frequencies for the ka9q-web page (HB9VQQ).

Listens on the VarAC calling frequencies through a running ka9q-web, lets xara-monitor
(receive-only VARA HF decoder, see build-xara-monitor.sh) decode them and writes the stations
of the last hour to varac.json, which the VarAC window (html/varac-panel.js) shows.

  varac-monitor.py [-s HOST:PORT] [-o varac.json] [-x xara-monitor] KHZ [KHZ ...]

Needs only the Python standard library.
"""
import argparse, base64, json, os, re, socket, struct, subprocess, sys, threading, time

KEEP = 3600            # seconds a station stays in the list
KEEPALIVE = 600        # repeat the tuning: ka9q-web closes listeners that send nothing for hours


class WebSocket:
    """Minimal client for ka9q-web"""
    def __init__(self, host, port):
        self.sock = socket.create_connection((host, port), 10)
        self.sock.settimeout(20)
        self.file = self.sock.makefile('rb')
        key = base64.b64encode(os.urandom(16)).decode()
        self.sock.sendall((f'GET / HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\n'
                           f'Connection: Upgrade\r\nSec-WebSocket-Key: {key}\r\n'
                           'Sec-WebSocket-Version: 13\r\n\r\n').encode())
        status = self.file.readline()
        if b' 101 ' not in status:
            raise OSError(f'no WebSocket: {status!r}')
        while self.file.readline() not in (b'\r\n', b''):
            pass

    def close(self):
        self.file.close()
        self.sock.close()

    def _read(self, n):
        data = self.file.read(n)
        if len(data) < n:
            raise EOFError('connection closed')
        return data

    def send(self, data, opcode=1):
        data = data.encode() if isinstance(data, str) else data
        mask = os.urandom(4)                                  # only short messages are sent (< 126 bytes)
        self.sock.sendall(bytes([0x80 | opcode, 0x80 | len(data)]) + mask
                          + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def recv(self):
        """Next message: str or bytes"""
        kind, parts = 0, []
        while True:
            b0, b1 = self._read(2)
            n = b1 & 127
            if n == 126: n = struct.unpack('>H', self._read(2))[0]
            elif n == 127: n = struct.unpack('>Q', self._read(8))[0]
            data, op = self._read(n), b0 & 15
            if op == 8: raise EOFError('closed by the server')
            if op == 9: self.send(data[:125], 10)
            if op > 8: continue
            kind = op or kind
            parts.append(data)
            if b0 & 128:
                data = b''.join(parts)
                return data.decode('utf-8', 'replace') if kind == 1 else data


def audio(host, port, khz):
    """Yields 12 kHz s16le mono audio; raises OSError or EOFError when the connection ends"""
    ws = WebSocket(host, port)
    try:
        for cmd in ('S:', 'M:usb', f'F:{khz}', 'e:200:2800'):
            ws.send(cmd)
        started, last, tuned = False, None, time.monotonic()
        while True:
            msg = ws.recv()
            if time.monotonic() - tuned > KEEPALIVE:
                tuned = time.monotonic()
                ws.send(f'F:{khz}')
            if isinstance(msg, str):
                if msg.startswith('S:') and not started:
                    started = True
                    ws.send('A:START:' + msg.split(':')[1])
                continue
            word = struct.unpack('>I', msg[:4])[0]            # RTP header
            if (word >> 16) & 0x7F != 0x7A:                   # not 12 kHz mono PCM
                continue
            pos = 12 + 4 * ((word >> 24) & 15)
            if word >> 28 & 1:
                pos += 4 + struct.unpack('>I', msg[pos:pos + 4])[0]
            pcm = bytearray(msg[pos:])
            pcm[0::2], pcm[1::2] = pcm[1::2], pcm[0::2]       # big to little endian
            seq = word & 0xFFFF
            lost = (seq - last - 1) & 0xFFFF if last is not None else 0
            last = seq
            if lost < 50:
                yield bytes(lost * len(pcm))                  # silence for lost packets keeps the timing
            yield bytes(pcm)
    finally:
        ws.close()


# VarAC sends fixed 20-character records: kind, two characters about the station, locator, callsign
RECORD = re.compile(r'([12])(..)([A-R]{2}[0-9]{2}[A-Xa-x ]{2})(.{7})')
CALL = re.compile(r'(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]{3,7}(-[0-9]{1,2})?')


def record(text):
    """Station from a VarAC record, or None"""
    m = RECORD.match(text)
    call = m and m[4].strip()
    if not m or not CALL.fullmatch(call):
        return None
    if m[1] == '1':
        return {'call': call, 'kind': 'CQ', 'loc': m[3].strip(), 'info': '', 'hz': slot_hz(m[2])}
    bits = ord(m[2][1]) - 65 if 'A' <= m[2][1] <= 'P' else 0
    info = [name for bit, name in ((1, 'EmComm'), (2, 'email'), (4, 'AI'), (8, 'BBS')) if bits & bit]
    return {'call': call, 'kind': 'Beacon', 'loc': m[3].strip(), 'info': ', '.join(info)}


def slot_hz(slot):
    """Offset from the calling frequency of the slot where a CQ is answered"""
    n = int(slot) if slot.isdecimal() else 0
    return -750 * n if 1 <= n <= 5 else 750 * (n - 10) if 11 <= n <= 15 else 0


def callsign_frame(call):
    """Station from a CQ frame, which has only a callsign. VarAC puts the meaning in the number after
    it (read from vara-by-ear): 9 and 8 are simple beacons, 8 of an EmComm station, others the slot."""
    base, _, n = call.partition('-')
    if n in ('8', '9'):
        return {'call': base, 'kind': 'Beacon', 'loc': '', 'info': 'EmComm' if n == '8' else ''}
    hz = slot_hz(n)
    return {'call': base if hz else call, 'kind': 'CQ', 'loc': '', 'info': '', 'hz': hz}


def broadcast(frame, n):
    """(from, to, text) of a text broadcast: an AX.25 UI frame with callsigns of n characters, or None"""
    def address(pos):
        call = bytes(b >> 1 for b in frame[pos:pos + n]).decode('latin-1').strip()
        ssid = frame[pos + n] >> 1 & 15
        return f'{call}-{ssid}' if ssid else call
    end = 2 * n + 1                                           # last byte of the two addresses
    while end < len(frame) and not frame[end] & 1:            # repeaters
        end += n + 1
    if len(frame) < end + 4 or frame[end + 1] != 3:
        return None
    text = ''.join(c if c.isprintable() else ' ' for c in frame[end + 3:].decode('utf-8', 'replace'))
    return address(n + 1), address(0), ' '.join(text.split())[:300]


def station(rec):
    """Station from one JSON record of xara-monitor, or None"""
    kind = rec.get('t')
    if kind == 'cq' and CALL.fullmatch(rec.get('call', '')):
        return callsign_frame(rec['call'])
    if kind == 'kiss' and rec.get('cmd', 2) & 15 in (0, 1):    # text broadcast
        got = broadcast(rec.get('data', '').encode('latin-1', 'replace'), 6 + (rec['cmd'] & 15))
        if got and CALL.fullmatch(got[0]) and got[2]:
            return {'call': got[0], 'kind': 'To all' if got[1] == 'ALL' else 'To ' + got[1],
                    'loc': '', 'info': '', 'text': got[2]}
        return None
    if kind == 'kiss':
        return record(rec.get('data', ''))
    if kind == 'payload':       # xara-monitor leaves out the text when it missed the announcement before it
        raw = rec.get('data', '').encode('latin-1', 'replace')
        if len(raw) == 19 and raw[0] & 1:                     # 7-bit characters
            bits = int.from_bytes(raw[1:], 'big')
            return record(''.join(chr(bits >> 137 - 7 * i & 127) for i in range(20)))
    return None


class Heard:
    """The list, written to the JSON file after every change"""
    def __init__(self, path, freqs):
        self.path, self.lock = path, threading.Lock()
        self.stations, self.audio = {}, {f: 0 for f in freqs}
        try:
            with open(path) as f:                             # keep the list over a restart
                for s in json.load(f)['stations']:
                    self.stations[s['call'], s['khz'], s['kind'], s.get('text')] = s
        except (OSError, ValueError, KeyError, TypeError):
            pass

    def add(self, khz, s):
        key, now = (s['call'], khz, s['kind'], s.get('text')), int(time.time())
        with self.lock:
            old = self.stations.get(key, {'time': 0})
            new = now - old['time'] > 20                       # one beacon gives two records
            if s['kind'] == 'Beacon' and not s['loc'] and old.get('loc'):   # simple after a full one
                s = {**s, 'loc': old['loc'], 'info': old['info']}
            if s['kind'] in ('CQ', 'Beacon', 'To all'):        # messages to one station only go to the log
                self.stations[key] = {**s, 'khz': khz, 'time': now}
        if new: log(*filter(None, (khz, s['kind'], s['call'], s['snr'] is not None and f"{s['snr']:+d} dB", s['loc'],
                                   s['info'], s.get('text'), s.get('hz') and f"slot {s['hz']:+d} Hz")))
        self.write()

    def write(self):
        now = time.time()
        with self.lock:
            self.stations = {k: s for k, s in self.stations.items() if now - s['time'] < KEEP}
            out = {'updated': int(now),
                   'listening': [f for f, t in self.audio.items() if now - t < 30],
                   'stations': sorted(self.stations.values(), key=lambda s: -s['time'])}
            tmp = self.path + '.tmp'
            with open(tmp, 'w') as f:
                json.dump(out, f, separators=(',', ':'))
            os.chmod(tmp, 0o644)
            os.replace(tmp, self.path)


def log(*a):
    print(*a, file=sys.stderr, flush=True)


def stations(lines):
    """Stations from the output of xara-monitor, with the SNR of the announcement before them"""
    snr, heard_at = None, 0
    for line in lines:
        try:
            rec = json.loads(line)
        except ValueError:
            continue
        if rec.get('t') == 'unproto':
            snr, heard_at = rec.get('snr'), rec.get('ts', 0)
        s = station(rec)
        if s:
            # Long broadcasts take a while. A bare payload may belong to a missed announcement.
            limit = 8 if rec['t'] == 'payload' else 60
            near = snr is not None and 0 <= rec.get('ts', 0) - heard_at < limit
            yield {**s, 'snr': round(snr) if near else None}


def read(proc, khz, heard):
    for s in stations(proc.stdout):
        heard.add(khz, s)


def listen(args, khz, heard):
    host, port = args.server.rsplit(':', 1)
    while True:
        proc = None
        try:
            proc = subprocess.Popen([args.xara, '--stdin', '12000', '--hf', '500', '--no-blind', '--json', '--dump'],
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=False)
            threading.Thread(target=read, args=(proc, khz, heard), daemon=True).start()
            for pcm in audio(host, int(port), khz):
                proc.stdin.write(pcm)
                proc.stdin.flush()
                if pcm: heard.audio[khz] = time.time()
        except (OSError, EOFError) as e:
            log(f'{khz} kHz: {e}, next try in 10 s')
        finally:
            if proc:
                try: proc.stdin.close()
                except OSError: pass
                try: proc.wait(15)
                except subprocess.TimeoutExpired: proc.kill(); proc.wait()
        time.sleep(10)


def main():
    p = argparse.ArgumentParser(description='VarAC calling frequencies for the ka9q-web page')
    p.add_argument('-s', '--server', default='127.0.0.1:8082', help='HOST:PORT of ka9q-web (default %(default)s)')
    p.add_argument('-o', '--output', default='/usr/local/share/ka9q-web/html/varac.json')
    p.add_argument('-x', '--xara', default='/usr/local/bin/xara-monitor')
    p.add_argument('khz', nargs='+', type=float, help='USB dial frequencies in kHz')
    args = p.parse_args()
    freqs = [int(f) if f == int(f) else f for f in args.khz]
    heard = Heard(args.output, freqs)
    for khz in freqs:
        threading.Thread(target=listen, args=(args, khz, heard), daemon=True).start()
    while True:
        heard.write()                                         # also tells the page that the service runs
        time.sleep(15)


if __name__ == '__main__':
    main()
