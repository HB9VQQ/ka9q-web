#!/usr/bin/env python3
"""Record receiver audio from a running ka9q-web server into WAV files (12 kHz, 16 bit, mono).

  python3 record-audio.py HOST:PORT MINUTES KHZ [KHZ ...]

One listener per frequency, USB, 200-2800 Hz. Needs only the Python standard library.
"""
import base64, os, socket, struct, sys, threading, time, wave


class WebSocket:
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

    def _read(self, n):
        data = self.file.read(n)
        if len(data) < n:
            raise EOFError('connection closed')
        return data

    def send(self, data, opcode=1):
        data = data.encode() if isinstance(data, str) else data
        mask = os.urandom(4)
        head = bytes([0x80 | opcode]) + (bytes([0x80 | len(data)]) if len(data) < 126
                                         else struct.pack('>BH', 0xFE, len(data)))
        self.sock.sendall(head + mask + bytes(b ^ mask[i % 4] for i, b in enumerate(data)))

    def recv(self):
        """Next message: str or bytes"""
        kind, parts = 0, []
        while True:
            b0, b1 = self._read(2)
            n = b1 & 127
            if n == 126: n = struct.unpack('>H', self._read(2))[0]
            elif n == 127: n = struct.unpack('>Q', self._read(8))[0]
            mask = self._read(4) if b1 & 128 else None
            data = self._read(n)
            if mask: data = bytes(b ^ mask[i % 4] for i, b in enumerate(data))
            op = b0 & 15
            if op == 8: raise EOFError('closed by the server')
            if op == 9: self.send(data[:125], 10); continue
            if op == 10: continue
            kind = op or kind
            parts.append(data)
            if b0 & 128:
                data = b''.join(parts)
                return data.decode('utf-8', 'replace') if kind == 1 else data


def record(host, port, khz, seconds):
    name = f'vara_{khz}_{time.strftime("%Y%m%d_%H%M", time.gmtime())}.wav'
    frames = lost = 0
    last = None
    with wave.open(name, 'wb') as out:
        out.setnchannels(1); out.setsampwidth(2); out.setframerate(12000)
        try:
            ws = WebSocket(host, port)
            for cmd in ('S:', 'M:usb', f'F:{khz}', 'e:200:2800'):
                ws.send(cmd)
            start, started = time.time(), False
            while time.time() - start < seconds + 2:
                msg = ws.recv()
                if isinstance(msg, str):
                    if msg.startswith('S:') and not started:
                        started = True
                        ws.send('A:START:' + msg.split(':')[1])
                    continue
                word = struct.unpack('>I', msg[:4])[0]        # RTP header
                if (word >> 16) & 0x7F != 0x7A or time.time() - start < 2:
                    continue                                  # not audio, or still tuning
                pos = 12 + 4 * ((word >> 24) & 15)
                if word >> 28 & 1:
                    pos += 4 + struct.unpack('>I', msg[pos:pos + 4])[0]
                seq = word & 0xFFFF
                if last is not None: lost += (seq - last - 1) & 0xFFFF
                last = seq
                pcm = bytearray(msg[pos:])
                pcm[0::2], pcm[1::2] = pcm[1::2], pcm[0::2]   # big to little endian
                out.writeframes(pcm); frames += len(pcm) // 2
        except (OSError, EOFError) as e:
            print(f'{khz} kHz: stopped: {e}')
    print(f'{khz} kHz: {frames / 12000:.0f} s, {lost} packets lost -> {os.path.abspath(name)}')


if __name__ == '__main__':
    if len(sys.argv) < 4:
        sys.exit(__doc__)
    host, port = sys.argv[1].rsplit(':', 1)
    print(f'Recording for {sys.argv[2]} minutes ...', flush=True)
    jobs = [threading.Thread(target=record, args=(host, int(port), k, float(sys.argv[2]) * 60)) for k in sys.argv[3:]]
    for j in jobs: j.start()
    for j in jobs: j.join()
