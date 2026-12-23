import { buildOrder, nextPos } from './queue.js';
import { fixMp3 } from './mp3fix.js';
import { fixMp4 } from './mp4fix.js';
import { startWeather } from './weather.js';

const $ = (id) => document.getElementById(id);
const audio = $('audio');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const EASE_OUT = 'cubic-bezier(.23, 1, .32, 1)';
// iOS Safari only applies :active press styles when a touchstart listener exists
document.addEventListener('touchstart', () => {}, { passive: true });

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
let resumeAt = 0;        // where to start once the song's length is known (reopening the app)

const current = () => (pos >= 0 ? songs[order[pos]] : null);

function load(p, autoplay = true, at = 0) {
  pos = p;
  resumeAt = at;
  savedAt = 0; // save the new song's place right away
  const song = current();
  if (url) URL.revokeObjectURL(url);
  url = song ? URL.createObjectURL(song.blob) : null;
  if (url) audio.src = url; else audio.removeAttribute('src');
  audio.load();
  if (song && autoplay) start();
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
  hush.pause();
  load(-1, false);
  localStorage.removeItem('last');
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

function start() {
  stayAwake(); // inside the tap: iPhone only lets a player start by itself later if a tap started it once
  audio.play().catch(() => {});
}
function play() {
  if (!songs.length) return;
  if (pos === -1) return playIndex(0);
  start();
}
function pause() {
  if (audio.paused) return;
  stayAwake(); // before pausing, so there is never a moment without sound
  audio.pause();
}
const togglePlay = () => (audio.paused ? play() : pause());

// ---- staying in charge while paused ----
// iPhone freezes a silent web app after about 30 s in the background, and the lock-screen play
// button then goes to the Music app. Looping silence keeps this app awake until play is pressed.
// It also covers the gap between songs, where iPhone can refuse to start the next one.
// The clip outlasts AWAKE: when a player loops, iPhone puts that player's time on the lock screen.
const AWAKE = 30 * 60; // seconds; then let the phone sleep, the place in the song is saved
const hush = new Audio(URL.createObjectURL(silentWav()));
hush.loop = true;
let awakeUntil = 0;
function stayAwake() {
  awakeUntil = Date.now() + AWAKE * 1000;
  if (hush.paused) hush.play().catch(() => {});
}
hush.addEventListener('timeupdate', () => {
  if (Date.now() > awakeUntil) hush.pause();
  updatePositionState(); // a hiccup, such as the screen turning off, does the same: put the song's time back
});

function silentWav(rate = 8000, minutes = AWAKE / 60 + 1) { // 8-bit mono, where 128 is silence
  const n = rate * 60 * minutes, head = new Uint8Array(44), v = new DataView(head.buffer);
  const text = (at, t) => [...t].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, 36 + n, true); text(8, 'WAVEfmt '); v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, rate, true); v.setUint32(28, rate, true);
  v.setUint16(32, 1, true); v.setUint16(34, 8, true); text(36, 'data'); v.setUint32(40, n, true);
  return new Blob([head, ...Array(minutes).fill(new Uint8Array(rate * 60).fill(128))], { type: 'audio/wav' });
}

// ---- remember the song and the place in it, in case iPhone closes the app ----
let savedAt = 0;
function savePlace() {
  if (!current() || resumeAt) return; // resumeAt: not moved to the saved place yet
  savedAt = Date.now();
  localStorage.setItem('last', JSON.stringify({ id: current().id, t: audio.currentTime }));
}
function restorePlace() {
  const last = JSON.parse(localStorage.getItem('last') || 'null');
  const i = songs.findIndex((s) => s.id === last?.id);
  if (i === -1) return;
  order = buildOrder(songs.length, shuffle, i);
  load(order.indexOf(i), false, last.t);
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
  const title = song ? song.name : songs.length ? 'Tap play to begin' : 'Add songs to begin';
  if ($('title').textContent !== title) {
    $('title').textContent = title;
    $('title').animate(
      calm.matches ? [{ opacity: 0 }, { opacity: 1 }]
        : [{ opacity: 0, transform: 'translateY(6px)', filter: 'blur(4px)' }, { opacity: 1, transform: 'none', filter: 'blur(0)' }],
      { duration: 400, easing: EASE_OUT });
  }
  $('shuffle').setAttribute('aria-pressed', shuffle);
  $('loop').setAttribute('aria-pressed', loop);
  $('empty').hidden = songs.length > 0;
  const list = $('list');
  list.replaceChildren(...songs.map((s, i) => {
    const li = document.createElement('li');
    li.dataset.id = s.id;
    if (song && song.id === s.id) {
      li.className = 'current';
      const eq = document.createElement('span');
      eq.className = 'eq';
      eq.setAttribute('aria-hidden', 'true');
      eq.innerHTML = '<i></i><i></i><i></i>';
      li.append(eq);
    }
    const name = document.createElement('button');
    name.className = 'name';
    name.textContent = s.name;
    name.onclick = () => (song?.id === s.id ? togglePlay() : playIndex(i)); // never lose the place in a long song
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
  document.body.classList.toggle('playing', playing);
  $('play').classList.toggle('on', playing);
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
}

let seeking = false;
const fillSeek = () => {
  const max = +$('seek').max;
  $('seek').style.setProperty('--p', max ? `${(+$('seek').value / max) * 100}%` : '0%');
};
function renderTime() {
  const now = resumeAt || audio.currentTime;
  $('cur').textContent = fmt(now);
  $('dur').textContent = fmt(audio.duration);
  if (!seeking) {
    $('seek').max = isFinite(audio.duration) ? Math.floor(audio.duration) : 0;
    $('seek').value = Math.floor(now);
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
// make a file seekable on iPhone; null = already fine
const fixSong = async (blob, copy) => (await fixMp4(blob).catch(() => null)) || fixMp3(blob, copy);

async function addFiles(files) {
  const status = $('status');
  let added = 0;
  for (const file of files) {
    status.textContent = `Adding ${file.name}…`;
    const name = file.name.replace(/\.[^.]+$/, '');
    try {
      const blob = (await fixSong(file).catch(() => null)) || file;
      await tx('readwrite', (s) => s.add({ name, blob, fix: 3 }));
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
  $('sheetDel').textContent = 'Remove';
  $('sheet').showModal();
}
// slide the sheet away, then run the follow-up
function closeSheet(then) {
  const d = $('sheet');
  if (!d.open || d.classList.contains('closing')) return;
  d.classList.add('closing');
  d.addEventListener('animationend', () => {
    d.classList.remove('closing');
    d.close();
    then?.();
  }, { once: true });
}
$('sheetCancel').onclick = () => closeSheet();
$('sheet').onclick = (e) => { if (e.target === $('sheet')) closeSheet(); }; // tap outside
// No prompt()/confirm(): on iPhone the system prompt silenced a playing song until the app was restarted.
$('sheetRename').onclick = () => { // opened inside the tap, so the keyboard comes up
  $('sheet').close();
  $('renameInput').value = sheetSong.name;
  $('rename').showModal();
  $('renameInput').select();
};
$('renameCancel').onclick = () => $('rename').close();
$('rename').onclick = (e) => { if (e.target === $('rename')) $('rename').close(); }; // tap outside
$('renameForm').onsubmit = () => renameSong(sheetSong, $('renameInput').value.trim()); // method=dialog closes the box
$('sheetDel').onclick = () => { // second tap confirms
  if ($('sheetDel').textContent === 'Remove') $('sheetDel').textContent = 'Tap again to remove';
  else closeSheet(() => removeSong(sheetSong));
};

async function renameSong(song, name) {
  if (!name || name === song.name) return;
  await tx('readwrite', (s) => s.put({ ...song, name }));
  await reloadSongs();
  if (current()?.id === song.id) setMeta(current());
}

async function removeSong(song) {
  const wasCurrent = current()?.id === song.id;
  const row = document.querySelector(`li[data-id="${song.id}"]`);
  await row?.animate([{ opacity: 1 }, { opacity: 0, transform: calm.matches ? 'none' : 'translateX(-24px)' }],
    { duration: 220, easing: EASE_OUT, fill: 'forwards' }).finished;
  await tx('readwrite', (s) => s.delete(song.id));
  if (wasCurrent) stop();
  await reloadSongs();
}

// One-time repair of songs saved before the current fixes (fix: 3). Also undoes
// songs doubled by the first version (see undoSliceBug). Songs that need no change
// are only remembered in localStorage, never re-saved.
async function repairOld() {
  const ok = new Set(JSON.parse(localStorage.getItem('fix3') || '[]'));
  const todo = songs.filter((s) => s.fix !== 3 && !ok.has(s.id));
  for (const [n, song] of todo.entries()) {
    $('status').textContent = `Preparing songs… ${n + 1}/${todo.length}`;
    // song.checked = touched by the first version: always re-save it as one clean copy
    const fixed = await fixSong(song.blob, !!song.checked).catch(() => null);
    if (fixed) await tx('readwrite', (s) => s.put({ ...song, blob: fixed, fix: 3 }));
    else { ok.add(song.id); localStorage.setItem('fix3', JSON.stringify([...ok])); }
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
audio.addEventListener('playing', () => { hush.pause(); setLockScreenButtons(); updatePositionState(); });
audio.addEventListener('pause', () => { renderPlaying(); updatePositionState(); savePlace(); });
// stop() unloads the song right after pausing, which drops the 'pause' event; 'emptied' still fires
audio.addEventListener('emptied', () => { renderPlaying(); renderTime(); });
audio.addEventListener('ended', () => next(false));
audio.addEventListener('timeupdate', () => {
  renderTime();
  if (Date.now() - savedAt > 5000) savePlace();
  if (!audio.paused && audio.duration - audio.currentTime < 3) stayAwake(); // bridge to the next song
});
audio.addEventListener('loadedmetadata', () => {
  if (resumeAt) { audio.currentTime = resumeAt; resumeAt = 0; }
  renderTime(); updatePositionState();
});
audio.addEventListener('seeked', () => { updatePositionState(); savePlace(); });

// Set again each time a song starts: iPhone ignores buttons registered before anything has played.
function setLockScreenButtons() {
  if (!('mediaSession' in navigator)) return;
  const set = (a, fn) => { try { navigator.mediaSession.setActionHandler(a, fn); } catch {} };
  set('play', play);
  set('pause', pause);
  set('nexttrack', () => next(true));
  set('previoustrack', prev);
  set('seekto', (d) => { audio.currentTime = d.seekTime; });
}
setLockScreenButtons();
if (navigator.audioSession) navigator.audioSession.type = 'playback'; // tell iPhone this is a music player

// ask the browser not to evict saved songs
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

reloadSongs().then(restorePlace).then(repairOld);
startWeather();
renderPlaying();
