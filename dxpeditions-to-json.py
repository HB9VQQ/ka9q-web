#!/usr/bin/env python3
"""
dxpeditions-to-json.py — DXpedition list for the DX cluster overlay
HB9VQQ ka9q-web fork

Reads the DXpedition calendar of DA6IT.de and writes the callsigns with start and end
date, and the details for the info box, as dxpeditions.json into the html directory of ka9q-web. dx-cluster.js marks the
spots of these callsigns with ON AIR while the DXpedition runs.

The homepage of a DXpedition, where there is one, comes from the ADXO calendar of NG3K.
That page is read only every 6 hours. If it fails, the homepages known so far are kept.

Only the Python standard library is needed.
Run:      sudo python3 dxpeditions-to-json.py
Systemd:  see dxpeditions.service and dxpeditions.timer (every 15 minutes)

If the page cannot be read or its layout has changed, the old file stays as it is and
the exit code is 1.
"""

import argparse
import html
import json
import os
import re
import sys
import tempfile
import urllib.parse
import urllib.request
from datetime import datetime, timezone

URL = 'https://da6it.de/en/dxpeditions/'
HOMEPAGE_URL = 'https://www.ng3k.com/Misc/adxo.html'
HOMEPAGE_HOURS = 6
OUT = '/usr/local/share/ka9q-web/html/dxpeditions.json'

CARD_RE = re.compile(r'<article class="ddx-card(.*?)</article>', re.S)
ADXO_RE = re.compile(r'<tr class="adxoitem"(.*?)</tr>', re.S)
CALL_RE = re.compile(r'[A-Z0-9]{1,8}(?:/[A-Z0-9]{1,8}){0,2}')
DATE_RE = re.compile(r'\d{4}-\d\d-\d\d')
# Often only the prefix is the title (EA8) and the text has the call: "By M9WHU as EA8/M9WHU"
ALIAS_RE = re.compile(r'\b(?:as|using)\s+(' + CALL_RE.pattern + r')(?![A-Za-z0-9/])')


def _find(pattern: str, card: str) -> str:
    m = re.search(pattern, card, re.S)
    return html.unescape(re.sub(r'<[^>]+>', '', m.group(1))).strip() if m else ''


def _calls(title: str, info: str) -> list:
    """Callsigns of one calendar entry: its title and the calls named in its text."""
    return [c for c in dict.fromkeys([title.upper(), *ALIAS_RE.findall(info)])
            if CALL_RE.fullmatch(c) and re.search(r'\d', c) and re.search(r'[A-Z]', c)]


def parse(page: str, today: str) -> list:
    """Return [{call, start, end, entity, iota, info, qsl}] for all DXpeditions that are not over yet."""
    out = []
    for card in CARD_RE.findall(page):
        start = _find(r'data-start="([^"]*)"', card)
        end = _find(r'data-end="([^"]*)"', card)
        title = _find(r'<h2>(.*?)</h2>', card)
        if not (DATE_RE.fullmatch(start) and DATE_RE.fullmatch(end)):
            continue
        info = _find(r'class="ddx-info">(.*?)</p>', card)
        if end < today:
            continue
        entity = _find(r'class="ddx-dxcc">(.*?)</p>', card)
        details = {'entity': entity,
                   'iota': _find(r'class="ddx-tag">IOTA ([A-Z]{2}-\d{3})<', card),
                   'info': info[:500],
                   'qsl': _find(r'<strong>QSL:</strong>(.*?)</span>', card)[:100]}
        for call in _calls(title, info):
            out.append({'call': call, 'start': start, 'end': end, **details})
    return out


def parse_homepages(page: str) -> dict:
    """Return {call: homepage} from ADXO. Links to QRZ.com are not homepages."""
    out = {}
    for row in ADXO_RE.findall(page):
        m = re.search(r'<span class="call"><a href="([^"]+)">(.*?)</a>', row, re.S)
        if not m:
            continue
        url = html.unescape(m.group(1)).strip()
        parts = urllib.parse.urlsplit(url)
        host = (parts.hostname or '').lower()
        if parts.scheme not in ('http', 'https') or not host or len(url) > 300 \
                or host == 'qrz.com' or host.endswith('.qrz.com'):
            continue
        for call in _calls(m.group(2).strip(), _find(r'<td class="info">(.*?)</td>', row)):
            out.setdefault(call, url)
    return out


def fetch(url: str) -> str:
    req = urllib.request.Request(url, headers={'User-Agent': 'ka9q-web dxpeditions-to-json'})
    with urllib.request.urlopen(req, timeout=30) as resp:
        return resp.read().decode('utf-8', errors='replace')


def homepages(url: str, old: dict, now: datetime) -> dict:
    """Homepages from the old file, or read again when they are older than HOMEPAGE_HOURS."""
    known = {'homepages_updated': old.get('homepages_updated', ''),
             'homepages': old.get('homepages', {})}
    try:
        age = now - datetime.fromisoformat(known['homepages_updated'].replace('Z', '+00:00'))
        if age.total_seconds() < HOMEPAGE_HOURS * 3600:
            return known
    except ValueError:
        pass
    try:
        page = fetch(url)
        if not ADXO_RE.search(page):
            raise ValueError('no entries found, page layout changed?')
        return {'homepages_updated': now.strftime('%Y-%m-%dT%H:%M:%SZ'),
                'homepages': parse_homepages(page)}
    except (OSError, ValueError) as exc:
        print(f'dxpeditions-to-json: homepages not updated: {exc}', file=sys.stderr)
        return known


def read_old(path: str) -> dict:
    try:
        with open(path) as f:
            data = json.load(f)
        return data if isinstance(data, dict) else {}
    except (OSError, ValueError):
        return {}


def write_atomic(path: str, data: dict) -> None:
    """Write via a temporary file, so that a browser never reads half a file."""
    fd, tmp = tempfile.mkstemp(dir=os.path.dirname(os.path.abspath(path)))
    try:
        with os.fdopen(fd, 'w') as f:
            json.dump(data, f, ensure_ascii=False, indent=1)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except BaseException:
        os.unlink(tmp)
        raise


def main() -> int:
    ap = argparse.ArgumentParser(description='Write the DXpedition list for ka9q-web')
    ap.add_argument('--url', default=URL)
    ap.add_argument('--homepage-url', default=HOMEPAGE_URL)
    ap.add_argument('--out', default=OUT)
    args = ap.parse_args()
    now = datetime.now(timezone.utc)
    try:
        entries = parse(fetch(args.url), now.strftime('%Y-%m-%d'))
        if not entries:
            raise ValueError('no DXpeditions found, page layout changed?')
        pages = homepages(args.homepage_url, read_old(args.out), now)
        for entry in entries:
            if entry['call'] in pages['homepages']:
                entry['homepage'] = pages['homepages'][entry['call']]
        write_atomic(args.out, {'source': args.url,
                                'updated': now.strftime('%Y-%m-%dT%H:%M:%SZ'),
                                **pages,
                                'dxpeditions': entries})
    except (OSError, ValueError) as exc:
        print(f'dxpeditions-to-json: {exc}; {args.out} not changed', file=sys.stderr)
        return 1
    print(f'{len(entries)} callsigns written to {args.out}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
