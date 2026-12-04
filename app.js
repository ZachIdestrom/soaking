import { buildOrder, nextPos } from './queue.js';
import { fixMp3 } from './mp3fix.js';

const $ = (id) => document.getElementById(id);
const audio = $('audio');

// ---- storage: songs live in IndexedDB on this device only ----
const dbReady = new Promise((resolve, reject) => {
  const req = indexedDB.open('soaking', 1);
  req.onupgradeneeded = () => req.result.createObjectStore('songs', { keyPath: 'id', autoIncrement: true });
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});
async function tx(mode, fn) {
  const db = await dbReady;
  return new Promise((resolve, reject) => {
    const t = db.transaction('songs', mode);
    const req = fn(t.objectStore('songs'));
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

// ---- state ----
let songs = [];          // [{id, name, blob}]
let order = [];          // indexes into songs
let pos = -1;            // position in order, -1 = nothing loaded
let shuffle = localStorage.getItem('shuffle') === '1';
let loop = localStorage.getItem('loop') === '1';
let url = null;

const current = () => (pos >= 0 ? songs[order[pos]] : null);

function load(p, autoplay = true) {
  pos = p;
  const song = current();
  if (url) URL.revokeObjectURL(url);
  url = song ? URL.createObjectURL(song.blob) : null;
  if (url) audio.src = url; else audio.removeAttribute('src');
  audio.load();
  if (song && autoplay) audio.play().catch(() => {});
  render();
  setMeta(song);
}

function setMeta(song) {
  if (!('mediaSession' in navigator) || !song) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: song.name, artist: 'Soaking Music',
    artwork: [{ src: 'icon-512.png', sizes: '512x512', type: 'image/png' }],
  });
}

function playIndex(i) {
  order = buildOrder(songs.length, shuffle, i);
  load(order.indexOf(i));
}

function stop() {
  audio.pause();
  load(-1, false);
}

function next(manual) {
  // a manual skip past the last song wraps; reaching the end on its own obeys Loop
  const p = nextPos(pos, order.length, manual || loop);
  if (p === -1) return stop();
  if (p === 0 && shuffle) {
    order = buildOrder(songs.length, true, order[Math.floor(Math.random() * order.length)]);
  }
  load(p);
}

function prev() {
  if (audio.currentTime > 3 || pos <= 0) { audio.currentTime = 0; return; }
  load(pos - 1);
}

function togglePlay() {
  if (!songs.length) return;
  if (pos === -1) return playIndex(0);
  audio.paused ? audio.play().catch(() => {}) : audio.pause();
}

// ---- UI ----
const fmt = (s) => {
  if (!isFinite(s)) return '0:00';
  s = Math.floor(s);
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};

function render() {
  const song = current();
  $('title').textContent = song ? song.name : songs.length ? 'Tap play to begin' : 'Add songs to begin';
  $('shuffle').setAttribute('aria-pressed', shuffle);
  $('loop').setAttribute('aria-pressed', loop);
  $('empty').hidden = songs.length > 0;
  const list = $('list');
  list.replaceChildren(...songs.map((s, i) => {
    const li = document.createElement('li');
    if (song && song.id === s.id) li.className = 'current';
    const name = document.createElement('button');
    name.className = 'name';
    name.textContent = s.name;
    name.onclick = () => playIndex(i);
    const more = document.createElement('button');
    more.className = 'more';
    more.innerHTML = '<svg viewBox="0 0 24 24" class="fill"><circle cx="5" cy="12" r="1.8"/><circle cx="12" cy="12" r="1.8"/><circle cx="19" cy="12" r="1.8"/></svg>';
    more.setAttribute('aria-label', `Options for ${s.name}`);
    more.onclick = () => openSheet(s);
    li.append(name, more);
    return li;
  }));
}

function renderPlaying() {
  const playing = !audio.paused;
  $('app').classList.toggle('playing', playing);
  // svg elements ignore .hidden, so set the attribute
  $('playIcon').toggleAttribute('hidden', playing);
  $('pauseIcon').toggleAttribute('hidden', !playing);
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

let seeking = false;
const fillSeek = () => {
  const max = +$('seek').max;
  $('seek').style.setProperty('--p', max ? `${(+$('seek').value / max) * 100}%` : '0%');
};
function renderTime() {
  $('cur').textContent = fmt(audio.currentTime);
  $('dur').textContent = fmt(audio.duration);
  if (!seeking) {
    $('seek').max = isFinite(audio.duration) ? Math.floor(audio.duration) : 0;
    $('seek').value = Math.floor(audio.currentTime);
  }
  fillSeek();
}

function updatePositionState() {
  if (!('mediaSession' in navigator) || !isFinite(audio.duration)) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: audio.duration, playbackRate: audio.playbackRate,
      position: Math.min(audio.currentTime, audio.duration),
    });
  } catch {}
}

// ---- songs ----
async function addFiles(files) {
  const status = $('status');
  let added = 0;
  for (const file of files) {
    status.textContent = `Adding ${file.name}…`;
    const name = file.name.replace(/\.[^.]+$/, '');
    try {
      const blob = (await fixMp3(file).catch(() => null)) || file;
      await tx('readwrite', (s) => s.add({ name, blob, checked: true }));
      added++;
    } catch (e) {
      status.textContent = `Couldn't save ${file.name} (phone storage full?)`;
      return reloadSongs();
    }
  }
  status.textContent = added ? `Added ${added} song${added > 1 ? 's' : ''}.` : '';
  await reloadSongs();
}

// ---- song options sheet ----
let sheetSong = null;
function openSheet(song) {
  sheetSong = song;
  $('sheetTitle').textContent = song.name;
  $('sheet').showModal();
}
$('sheetCancel').onclick = () => $('sheet').close();
$('sheet').onclick = (e) => { if (e.target === $('sheet')) $('sheet').close(); }; // tap outside
$('sheetRename').onclick = () => { $('sheet').close(); renameSong(sheetSong); };
$('sheetDel').onclick = () => { $('sheet').close(); removeSong(sheetSong); };

async function renameSong(song) {
  const name = prompt('Song name', song.name)?.trim();
  if (!name || name === song.name) return;
  await tx('readwrite', (s) => s.put({ ...song, name }));
  await reloadSongs();
  if (current()?.id === song.id) setMeta(current());
}

async function removeSong(song) {
  if (!confirm(`Remove "${song.name}" from this app?`)) return;
  const wasCurrent = current()?.id === song.id;
  await tx('readwrite', (s) => s.delete(song.id));
  if (wasCurrent) stop();
  await reloadSongs();
}

// One-time repair of songs saved before the MP3 length fix existed.
async function repairOld() {
  const todo = songs.filter((s) => !s.checked);
  for (const [n, song] of todo.entries()) {
    $('status').textContent = `Fixing song lengths… ${n + 1}/${todo.length}`;
    const fixed = await fixMp3(song.blob).catch(() => null);
    await tx('readwrite', (s) => s.put({ ...song, blob: fixed || song.blob, checked: true }));
  }
  if (todo.length) { $('status').textContent = ''; await reloadSongs(); }
}

async function reloadSongs() {
  const playingId = current()?.id;
  songs = await tx('readonly', (s) => s.getAll());
  const i = songs.findIndex((s) => s.id === playingId);
  if (i === -1) { pos = -1; order = buildOrder(songs.length, shuffle); }
  else { order = buildOrder(songs.length, shuffle, i); pos = order.indexOf(i); }
  render();
}

// ---- wiring ----
$('play').onclick = togglePlay;
$('next').onclick = () => songs.length && next(true);
$('prev').onclick = () => songs.length && prev();
$('shuffle').onclick = () => {
  shuffle = !shuffle;
  localStorage.setItem('shuffle', shuffle ? '1' : '0');
  const i = pos >= 0 ? order[pos] : 0;
  order = buildOrder(songs.length, shuffle, i);
  if (pos >= 0) pos = order.indexOf(i);
  render();
};
$('loop').onclick = () => {
  loop = !loop;
  localStorage.setItem('loop', loop ? '1' : '0');
  render();
};
$('file').onchange = (e) => { addFiles([...e.target.files]); e.target.value = ''; };
$('seek').oninput = () => { seeking = true; $('cur').textContent = fmt(+$('seek').value); fillSeek(); };
$('seek').onchange = () => { audio.currentTime = +$('seek').value; seeking = false; };

audio.addEventListener('play', renderPlaying);
audio.addEventListener('pause', renderPlaying);
audio.addEventListener('ended', () => next(false));
audio.addEventListener('timeupdate', renderTime);
audio.addEventListener('loadedmetadata', () => { renderTime(); updatePositionState(); });
audio.addEventListener('seeked', updatePositionState);

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch {} };
  set('play', () => togglePlay());
  set('pause', () => audio.pause());
  set('nexttrack', () => next(true));
  set('previoustrack', () => prev());
  set('seekto', (d) => { audio.currentTime = d.seekTime; });
}

// ask the browser not to evict saved songs
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

reloadSongs().then(repairOld);
renderPlaying();
