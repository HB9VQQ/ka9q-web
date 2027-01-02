// memories-panel.js — HB9VQQ fork
// Window with the visitor's own frequencies: save, tune, delete, export, import.
// Stored in the browser under 'frequency_memories' as [{ freq, desc, mode }], freq in kHz as text. This is the
// format of the original ka9q-web, which fills the list up with empty entries to 50; older lists hold texts only.

window.MemoriesPanel = class MemoriesPanel extends FloatingWindow {
  static KEY = 'frequency_memories';
  static MAX = 50;

  constructor(button) {
    super();
    this._posKey = 'memories_panel_pos';
    this._button = button;
    const el = this._el = document.createElement('div');
    el.id = 'memories-panel'; el.hidden = true;
    el.innerHTML = `
      <div class="oap-hdr"><span>MEMORIES</span><button type="button" title="Close">\u2715</button></div>
      <form><input type="text" class="num-inp" maxlength="30" placeholder="Name (optional)" aria-label="Name">
        <button class="cbtn on" title="Save the frequency and mode you are listening to. Saving it again changes the name"></button></form>
      <div class="mem-list"></div>
      <div class="mem-foot"><span class="mem-msg"></span>
        <button type="button" class="cbtn" title="Save all memories to a file">Export</button>
        <button type="button" class="cbtn" title="Add the memories of a file">Import</button>
        <input type="file" accept=".json,application/json" hidden></div>`;
    document.body.appendChild(el);
    this._list = el.querySelector('.mem-list');
    this._msg = el.querySelector('.mem-msg');
    this._name = el.querySelector('form input');
    this._save = el.querySelector('form button');
    const [exportBtn, importBtn] = el.querySelectorAll('.mem-foot .cbtn'), file = el.querySelector('[type=file]');
    button.addEventListener('click', () => this._show(el.hidden));
    el.querySelector('.oap-hdr button').addEventListener('click', () => this._show(false));
    el.querySelector('form').addEventListener('submit', e => { e.preventDefault(); this._add(); });
    exportBtn.addEventListener('click', () => this._export());
    importBtn.addEventListener('click', () => file.click());
    file.addEventListener('change', async () => {
      if (file.files[0]) this._import(await file.files[0].text());
      file.value = '';                             // the same file can be chosen again
    });
    this._makeDraggable(el.querySelector('.oap-hdr'));
    setInterval(() => this._showCurrent(), 300);
    window.addEventListener('storage', e => { if (e.key === MemoriesPanel.KEY) this._render(); });
  }

  _show(on) {
    this._el.hidden = !on;
    this._button.classList.toggle('on', on);
    if (!on) return;
    this._say('');
    this._render();
    this._showCurrent();
    this._restorePosition();
  }

  _current() {
    return { freq: (spectrum.frequency / 1000).toFixed(3), mode: document.getElementById('mode').value };
  }
  _showCurrent() {
    if (this._el.hidden) return;
    const { freq, mode } = this._current(), text = `Save ${freq} ${mode.toUpperCase()}`;
    if (this._save.textContent !== text) this._save.textContent = text;
  }

  // Valid entries of a stored or imported list
  static clean(list) {
    const modes = [...document.getElementById('mode').options].map(o => o.value);
    return (Array.isArray(list) ? list : []).map(m => typeof m === 'string' ? { freq: m } : m || {})
      .filter(m => Number(m.freq) > 0 && Number(m.freq) < 1e7)
      .map(m => ({ freq: Number(m.freq).toFixed(3), desc: String(m.desc || '').slice(0, 30), mode: modes.includes(m.mode) ? m.mode : '' }));
  }
  _load() {
    try { return MemoriesPanel.clean(JSON.parse(localStorage.getItem(MemoriesPanel.KEY))); } catch { return []; }
  }
  _filled(list) {
    return [...list, ...Array.from({ length: Math.max(0, MemoriesPanel.MAX - list.length) }, () => ({ freq: '', desc: '', mode: '' }))];
  }
  _store(list) {
    list.sort((a, b) => a.freq - b.freq);
    localStorage.setItem(MemoriesPanel.KEY, JSON.stringify(this._filled(list)));
    this._render();
  }
  static same(a, b) { return a.freq === b.freq && a.mode === b.mode; }

  _add() {
    const list = this._load(), now = this._current(), desc = this._name.value.trim();
    const old = list.find(m => MemoriesPanel.same(m, now));
    if (!old && list.length >= MemoriesPanel.MAX) return this._say(`All ${MemoriesPanel.MAX} are in use, delete one first`);
    if (old) old.desc = desc || old.desc; else list.push({ ...now, desc });
    this._store(list);
    this._name.value = '';
    this._say(old ? (desc ? 'Name changed' : 'Already saved') : 'Saved');
  }

  _delete(entry) {
    this._store(this._load().filter(m => !MemoriesPanel.same(m, entry)));
    this._say(`${entry.freq} deleted`, () => {
      const list = this._load();
      if (list.length < MemoriesPanel.MAX && !list.some(m => MemoriesPanel.same(m, entry))) this._store([...list, entry]);
      this._say('');
    });
  }

  _tune(entry) {
    if (!ws || ws.readyState !== WebSocket.OPEN) return this._say('Not connected');
    document.getElementById('freq').value = entry.freq;
    setFrequencyW(false, entry.mode || null);      // without a mode: by band plan
  }

  _export() {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(this._filled(this._load()), null, 2)], { type: 'application/json' }));
    a.download = `channel_memories_${location.hostname.replace(/:/g, '_')}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  _import(text) {
    let found;
    try { found = MemoriesPanel.clean(JSON.parse(text)); } catch { found = []; }
    if (!found.length) return this._say('No memories in this file');
    const list = this._load();
    let added = 0, full = 0;
    for (const m of found) {
      if (list.some(x => MemoriesPanel.same(x, m))) continue;
      if (list.length < MemoriesPanel.MAX) { list.push(m); added++; } else full++;
    }
    this._store(list);
    this._say(`${added} added` + (full ? `, no room for ${full}` : ''));
  }

  _say(text, undo) {
    this._msg.textContent = text;
    if (!undo) return;
    const b = document.createElement('button');
    b.type = 'button'; b.textContent = 'Undo';
    b.addEventListener('click', undo);
    this._msg.append(' ', b);
  }

  _render() {
    const list = this._load();
    this._list.replaceChildren(...list.map(m => {
      const row = document.createElement('div'), go = document.createElement('button'), del = document.createElement('button');
      go.type = del.type = 'button';
      go.className = 'mem-go'; go.title = `Tune to ${m.freq} kHz` + (m.desc ? `, ${m.desc}` : '');
      for (const [tag, text] of [['b', m.freq], ['i', m.mode.toUpperCase()], ['span', m.desc]])
        go.appendChild(document.createElement(tag)).textContent = text;
      del.className = 'mem-del'; del.title = 'Delete'; del.textContent = '\u2715';
      go.addEventListener('click', () => this._tune(m));
      del.addEventListener('click', () => this._delete(m));
      row.append(go, del);
      return row;
    }));
    if (!list.length) {
      const p = document.createElement('p');
      p.className = 'oap-empty'; p.textContent = 'Nothing saved yet. Tune to a frequency and press Save.';
      this._list.append(p);
    }
  }
};
