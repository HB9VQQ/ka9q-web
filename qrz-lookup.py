#!/usr/bin/env python3
"""Station data from the QRZ.com XML service for the info box of a DX spot.

ka9q-web asks this service on 127.0.0.1 ("<call>\\n", the answer is one JSON object) when a visitor
moves the mouse over a callsign. Needs a QRZ.com account with an XML subscription. The login is read
from a file with two lines, username=... and password=..., that only root can read (see README.md).
Street, email and date of birth are never passed on.

Every answer is kept for a day. At most --max-per-day calls are looked up, so that nobody can use the
page to copy the QRZ database or to get the account blocked.
"""
import argparse
import asyncio
import json
import logging
import os
import re
import time
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

URL = 'https://xmldata.qrz.com/xml/current/'
AGENT = 'ka9q-web-qrz1.0'
CALL_RE = re.compile(r'(?=.*\d)(?=.*[A-Z])[A-Z0-9]{1,10}(/[A-Z0-9]{1,10}){0,2}')
KEEP = 24 * 3600
log = logging.getLogger('qrz-lookup')


class Wait(Exception):
    """No answer now; do not ask QRZ again for .seconds"""
    def __init__(self, text, seconds):
        super().__init__(text)
        self.seconds = seconds


class Qrz:
    def __init__(self, url, user, password):
        self.url, self.user, self.password, self.key = url, user, password, None

    def _get(self, **params):
        req = urllib.request.Request(self.url + '?' + urllib.parse.urlencode(params),
                                     headers={'User-Agent': AGENT})
        try:
            with urllib.request.urlopen(req, timeout=8) as r:
                root = ET.fromstring(r.read(200000))
        except (OSError, ET.ParseError) as e:      # without the URL: it has the password or the key
            # QRZ refuses connections for 24 hours after too many wrong logins
            refused = isinstance(getattr(e, 'reason', e), ConnectionRefusedError)
            raise Wait(f'QRZ.com not reachable ({type(e).__name__})', 3600 if refused else 60) from None
        for el in root.iter():
            el.tag = el.tag.split('}')[-1]
        return root

    def _login(self):
        root = self._get(username=self.user, password=self.password, agent=AGENT)
        self.key = root.findtext('Session/Key')
        if not self.key:
            raise Wait('login failed: ' + (root.findtext('Session/Error') or 'no reason given'), 3600)
        log.info('logged in, subscription until %s', root.findtext('Session/SubExp'))

    def lookup(self, call):
        """Data of exactly this call, or None"""
        for attempt in (1, 2):
            if not self.key:
                self._login()
            root = self._get(s=self.key, callsign=call)
            c = root.find('Callsign')
            if c is not None:
                return self._public(c)
            error = root.findtext('Session/Error') or ''
            if error.lower().startswith('not found'):
                return None
            self.key = None                        # expired: one new login
        raise Wait('lookup failed: ' + (error or 'empty answer'), 600)

    @staticmethod
    def _public(c):
        def get(tag):
            return ' '.join((c.findtext(tag) or '').split())[:100]
        image = (c.findtext('image') or '').strip()
        u = urllib.parse.urlsplit(image)
        host = u.hostname or ''
        if u.scheme != 'https' or not (host == 'qrz.com' or host.endswith('.qrz.com')
                                       or host.endswith('.amazonaws.com')):
            image = ''
        out = {
            'call': get('call').upper(),
            'name': get('name_fmt') or ' '.join(filter(None, (get('fname'), get('name')))),
            'town': ', '.join(filter(None, (get('addr2'), get('state')))),
            'country': get('country'), 'land': get('land'), 'grid': get('grid'), 'image': image,
        }
        return {k: v for k, v in out.items() if v}


class Service:
    def __init__(self, qrz, cache_file, max_per_day):
        self.qrz, self.cache_file, self.max = qrz, cache_file, max_per_day
        self.lock, self.pause, self.asked = asyncio.Lock(), 0, []
        self.cache = {}                            # call -> [time, data or None]
        try:
            with open(cache_file) as f:
                self.cache = json.load(f)
        except (OSError, ValueError):
            pass

    def _cached(self, call):
        hit = self.cache.get(call)
        return hit if hit and time.time() - hit[0] < KEEP else None

    async def find(self, call):
        """The data or {} if QRZ does not know the station"""
        # S79/OL1T has a page of its own, EA8/DL1ABC usually only the home call
        home = max(call.split('/'), key=len)
        for c in dict.fromkeys((call, home)):
            async with self.lock:                  # one request at a time
                if not self._cached(c):
                    await self._ask(c)
                data = self._cached(c)[1]
            if data:
                return data
        return {}

    async def _ask(self, call):
        now = time.time()
        if now < self.pause:
            raise Wait('paused', 0)
        self.asked = [t for t in self.asked if now - t < 86400]
        if len(self.asked) >= self.max:
            raise Wait(f'{self.max} lookups in 24 hours reached', 600)
        self.asked.append(now)
        data = await asyncio.to_thread(self.qrz.lookup, call)
        self.cache = {k: v for k, v in self.cache.items() if now - v[0] < KEEP}
        self.cache[call] = [now, data]
        try:
            with open(self.cache_file + '.new', 'w') as f:
                json.dump(self.cache, f)
            os.replace(self.cache_file + '.new', self.cache_file)
        except OSError as e:
            log.warning('cache not saved: %s', e)

    async def client(self, reader, writer):
        try:
            line = await asyncio.wait_for(reader.readline(), 5)
            call = line.decode('ascii', 'replace').strip().upper()
            try:
                answer = await self.find(call) if CALL_RE.fullmatch(call) else {}
            except Wait as e:
                if e.seconds:
                    self.pause = time.time() + e.seconds
                    log.warning('%s, next try in %d s', e, e.seconds)
                answer = {'error': 'not available'}
            writer.write(json.dumps(answer).encode())
            await writer.drain()
        except (OSError, ValueError, asyncio.TimeoutError):
            pass
        except Exception:
            log.exception('request failed')
        finally:
            writer.close()


def read_login(path):
    with open(path) as f:
        conf = dict(line.rstrip('\r\n').split('=', 1) for line in f if '=' in line and line[0] != '#')
    return conf['username'].strip(), conf['password'].strip()


async def main():
    p = argparse.ArgumentParser(description=__doc__.split('\n')[0])
    p.add_argument('--login', required=True, help='file with username=... and password=...')
    p.add_argument('--cache', default='/var/lib/qrz-lookup/cache.json')
    p.add_argument('--port', type=int, default=8097, help='on 127.0.0.1, ka9q-web expects 8097')
    p.add_argument('--max-per-day', type=int, default=500)
    p.add_argument('--url', default=URL, help=argparse.SUPPRESS)
    a = p.parse_args()
    service = Service(Qrz(a.url, *read_login(a.login)), a.cache, a.max_per_day)
    server = await asyncio.start_server(service.client, '127.0.0.1', a.port, limit=1024)
    log.info('ready on 127.0.0.1:%d', a.port)
    async with server:
        await server.serve_forever()


if __name__ == '__main__':
    logging.basicConfig(level=logging.INFO, format='%(levelname)s %(message)s')
    asyncio.run(main())
