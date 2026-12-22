'use strict';

const $ = id => document.getElementById(id);
const icon = k => k === 'soulseek' ? '<span class="soulMark" aria-hidden="true"></span>' : glyphs[k] || '';
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));

for (const el of document.querySelectorAll('[data-icon]')) {
  el.innerHTML = icon(el.dataset.icon);
}

const A = $('audio');
const main = $('content');
const modal = $('modal');
const store = localStorage;

const themes = {
  spotify: ['Spotify', '#29df77'],
  deezer: ['Deezer', '#b48eff'],
  apple: ['Apple Music', '#d62845']
};

const prefGet = (k, legacy, def) => store.getItem(k) ?? (legacy ? store.getItem(legacy) : null) ?? def;
const prefSet = (k, v) => { store.setItem(k, String(v)); };

const state = {
  config: { classicUrl: '/app/', uploadUrl: '', appName: 'Groovefold' },
  user: null,
  songs: [],
  queue: [],
  at: -1,
  lists: [],
  genres: [],
  folderSongs: null,
  serial: 0,
  repeat: Number(prefGet('gfRepeat', null, '0')) || 0,
  shuffled: prefGet('gfShuffle', null, '0') === '1',
  played: false,
  fallbackTried: false,
  drawerOpen: false,
  drawerTab: 'queue',
  lyrics: [],
  lyricsPlain: '',
  lyricsForId: '',
  activeLyricIdx: -1,
  albumView: prefGet('gfAlbumView', null, 'grid'),
  albumsState: { preset: 'all', sort: 'recently_added', order: 'DESC', genreId: '', page: 0 },
  songsState: { q: '', genreId: '', starred: false, sort: 'title', order: 'ASC', page: 0 },
  artistsState: { q: '', starred: false, sort: 'name', order: 'ASC', page: 0 },
  likesTab: 'songs',
  adminTab: 'users',
  queueSync: prefGet('gfQueueSync', null, '1') === '1',
  replayGain: prefGet('gfReplayGain', null, 'off'),
  baseVolume: Math.min(1, Math.max(0, Number(prefGet('gfVolume', 'polyVolume', '80')) / 100)),
  rate: prefGet('gfRate', 'polyRate', 'raw'),
  activityTimer: null,
  queueSaveTimer: null,
  searchTimer: null,
  toastTimer: null,
  currentPlaylist: null,
  currentPlaylistTracks: [],
  currentAlbum: null,
  currentArtist: null,
  currentRadios: [],
  currentShares: [],
  nowPlaying: [],
  followingUser: '',
  followLastId: '',
  heartbeatTimer: null,
  followTimer: null,
  liveSig: '',
};

const PAGE_SIZE = 50;
const ALBUM_PAGE = 48;

const current = () => state.queue[state.at] || null;
const fmtTime = t => {
  if (!Number.isFinite(t) || t < 0) return '0:00';
  const h = Math.floor(t / 3600);
  const m = Math.floor((t % 3600) / 60);
  const s = Math.floor(t % 60);
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
};
const fmtBytes = b => {
  if (!b) return '';
  if (b < 1024 * 1024) return `${Math.round(b / 1024)} КБ`;
  if (b < 1024 * 1024 * 1024) return `${(b / 1024 / 1024).toFixed(1)} МБ`;
  return `${(b / 1024 / 1024 / 1024).toFixed(2)} ГБ`;
};
const fmtDate = iso => {
  if (!iso || iso.startsWith('0001-')) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleDateString('ru-RU');
};

const btn = (act, ico, title, val = '', label = '', cls = '') =>
  `<button type="button" class="${cls}" data-act="${act}" data-val="${esc(val)}" title="${esc(title)}" aria-label="${esc(title)}">${ico ? icon(ico) : ''}${label ? esc(label) : ''}</button>`;

function setRangePct(el, pct) {
  if (el) el.style.setProperty('--p', `${Math.min(100, Math.max(0, pct))}%`);
}

const desktop = matchMedia('(min-width: 721px)');
function positionHeader() {
  const header = document.querySelector('#app header');
  const target = desktop.matches && document.documentElement.matches('[data-theme=apple]') ? $('nav') : main;
  if (header.nextElementSibling !== target) target.before(header);
}
desktop.addEventListener('change', positionHeader);

function applyTheme(key, mode = prefGet('gfMode', null, key === 'apple' ? 'light' : 'dark')) {
  if (key === 'apple-dark') key = 'apple';
  document.documentElement.dataset.mode = mode;
  prefSet('gfMode', mode);
  if (!Object.hasOwn(themes, key)) key = 'spotify';
  document.documentElement.dataset.theme = key;
  positionHeader();
  prefSet('gfTheme', key);
  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) metaTheme.content = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
  document.querySelectorAll('.switch').forEach(el => {
    if (!el.children.length) el.innerHTML = Object.entries(themes).map(([k, [name, color]]) =>
      `<button type="button" aria-pressed="${k === key}" data-act="theme" data-val="${k}" style="--dot:${color}">${name}</button>`
    ).join('') + '<button type="button" class="mode-toggle" role="switch" data-act="mode">Светлый режим</button>';
    for (const button of el.querySelectorAll('[data-act="theme"]')) {
      button.setAttribute('aria-pressed', String(button.dataset.val === key));
    }
    el.querySelector('.mode-toggle').setAttribute('aria-checked', String(mode === 'light'));
  });
  let paths = '';
  for (let i = 0; i < 42; i++) {
    const y = 125 + i * 6;
    paths += key === 'apple'
      ? `<ellipse cx="${100 + i * 5}" cy="275" rx="96" ry="155" transform="rotate(${i - 25} 200 275)"/>`
      : key === 'deezer'
        ? `<path d="M${10 + i * 9.4} 405V${215 + 80 * Math.sin(i * 0.22) + 30 * Math.cos(i * 0.51)}" stroke-width="6"/>`
        : `<path d="M-20 ${y + 48} C140 ${y - 260 + i * 3} 213 ${y + 220 - i * 2} 420 ${y - 44}"/>`;
  }
  const pat = $('pattern');
  if (pat) pat.innerHTML = `<g stroke="currentColor" fill="none" stroke-width="2.4">${paths}</g>`;
}
applyTheme(prefGet('gfTheme', 'polyTheme', 'spotify'));

function notify(msg) {
  const n = $('notice');
  n.textContent = msg;
  n.hidden = false;
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => { n.hidden = true; }, 3200);
}

const apiUrl = (method, params = {}) => {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    if (Array.isArray(v)) v.forEach(item => qs.append(k, String(item)));
    else qs.append(k, String(v));
  }
  const s = qs.toString();
  return 'api/' + method + (s ? '?' + s : '');
};

function signedOut() {
  clearTimeout(state.searchTimer);
  clearTimeout(state.queueSaveTimer);
  clearInterval(state.activityTimer);
  clearInterval(state.heartbeatTimer);
  clearInterval(state.followTimer);
  state.user = null;
  state.nowPlaying = [];
  state.followingUser = '';
  state.followLastId = '';
  state.liveSig = '';
  state.serial++;
  state.queue = [];
  state.songs = [];
  state.lists = [];
  state.genres = [];
  state.folderSongs = null;
  state.at = -1;
  A.pause();
  A.removeAttribute('src');
  A.load();
  document.body.classList.remove('is-playing');
  $('query').value = '';
  $('username').textContent = '';
  main.replaceChildren();
  $('lists').replaceChildren();
  if (modal.open) modal.close();
  setDrawer(false);
  $('app').hidden = true;
  $('login').hidden = false;
  renderPlayer();
}

async function api(method, params = {}, post = false) {
  const opts = {
    credentials: 'same-origin',
    cache: 'no-store',
    ...(post ? {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Player': '1' },
      body: JSON.stringify(params),
    } : {}),
  };
  const r = await fetch(post ? 'api/' + method : apiUrl(method, params), opts);
  if (r.status === 401) {
    signedOut();
    throw Error(method === 'login' ? 'Проверьте логин и пароль' : 'Сессия истекла. Войдите снова');
  }
  if (!r.ok) {
    let msg = 'Не удалось выполнить запрос';
    try { const e = await r.json(); if (e?.error) msg = e.error; } catch {}
    if (method === 'admin/ui' || method === 'config') {
      const ray = r.headers.get('cf-ray');
      const detail = msg === 'Не удалось выполнить запрос' ? (r.statusText || 'Сервер не передал описание ошибки') : msg;
      throw Error(`HTTP ${r.status} — ${detail}${ray ? '\nCloudflare Ray ID: ' + ray : ''}`);
    }
    throw Error(msg);
  }
  return r.json();
}

async function nd(path, opts = {}) {
  const method = opts.method || 'GET';
  const headers = {};
  if (method !== 'GET') headers['X-Player'] = '1';
  let body;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const qs = new URLSearchParams();
  if (opts.params) {
    for (const [k, v] of Object.entries(opts.params)) {
      if (v === undefined || v === null || v === '') continue;
      qs.append(k, String(v));
    }
  }
  const url = 'api/nd/' + path.replace(/^\/+/, '') + (qs.toString() ? '?' + qs.toString() : '');
  const r = await fetch(url, { method, headers, body, credentials: 'same-origin', cache: 'no-store' });
  if (r.status === 401) {
    signedOut();
    throw Error('Сессия истекла. Войдите снова');
  }
  if (!r.ok) {
    let msg = r.status === 403 ? 'Недостаточно прав' : 'Не удалось выполнить запрос';
    try { const e = await r.json(); if (e?.error) msg = e.error; } catch {}
    throw Error(msg);
  }
  const total = Number(r.headers.get('X-Total-Count'));
  const text = await r.text();
  const data = text ? JSON.parse(text) : null;
  if (opts.withTotal) return { data, total: Number.isFinite(total) ? total : (Array.isArray(data) ? data.length : 0) };
  return data;
}

const safe = fn => async (...args) => {
  try { await fn(...args); }
  catch (e) { if (e?.message) notify(e.message); }
};

// Normalize songs from Subsonic or native Navidrome API
function normSong(x) {
  if (!x) return null;
  const id = x.mediaFileId || x.id;
  const coverId = x.coverArt || (x.hasCoverArt !== false && id ? 'mf-' + id : '');
  return {
    id,
    rowId: x.mediaFileId ? String(x.id) : null,
    title: x.title || 'Без названия',
    artist: x.artist || 'Неизвестный артист',
    artistId: x.artistId || '',
    album: x.album || '',
    albumId: x.albumId || '',
    duration: Number(x.duration) || 0,
    trackNumber: Number(x.trackNumber ?? x.track) || 0,
    discNumber: Number(x.discNumber ?? x.disc) || 1,
    year: Number(x.year) || 0,
    genre: x.genre || '',
    genres: x.genres || [],
    bitRate: Number(x.bitRate) || 0,
    sampleRate: Number(x.sampleRate) || 0,
    bitDepth: Number(x.bitDepth) || 0,
    channels: Number(x.channels) || 0,
    suffix: x.suffix || '',
    size: Number(x.size) || 0,
    path: x.path || '',
    playCount: Number(x.playCount) || 0,
    playDate: x.playDate || '',
    rating: Number(x.rating ?? x.userRating) || 0,
    starred: Boolean(x.starred),
    rgTrackGain: x.rgTrackGain ?? null,
    rgAlbumGain: x.rgAlbumGain ?? null,
    lyrics: x.lyrics || '',
    coverArt: coverId,
    isRadio: Boolean(x.isRadio),
    streamUrl: x.streamUrl || '',
    homePageUrl: x.homePageUrl || '',
  };
}

function normAlbum(x) {
  const id = x.id;
  return {
    id,
    name: x.name || x.title || 'Без названия',
    artist: x.albumArtist || x.artist || '',
    artistId: x.albumArtistId || x.artistId || '',
    year: Number(x.maxYear ?? x.year) || 0,
    songCount: Number(x.songCount) || 0,
    duration: Number(x.duration) || 0,
    size: Number(x.size) || 0,
    playCount: Number(x.playCount) || 0,
    rating: Number(x.rating ?? x.userRating) || 0,
    starred: Boolean(x.starred),
    genre: x.genre || '',
    genres: x.genres || [],
    coverArt: x.coverArt || (id ? 'al-' + id : ''),
  };
}

function normArtist(x) {
  const id = x.id;
  return {
    id,
    name: x.name || 'Без имени',
    albumCount: Number(x.albumCount) || 0,
    songCount: Number(x.songCount) || 0,
    playCount: Number(x.playCount) || 0,
    rating: Number(x.rating ?? x.userRating) || 0,
    starred: Boolean(x.starred),
    coverArt: x.coverArt || (id ? 'ar-' + id : ''),
  };
}

function coverUrl(cid, size = 480) {
  return cid ? apiUrl('getCoverArt', { id: cid, size }) : '';
}

function coverHtml(cid, ico = 'disc-3', size = 480) {
  const url = cid ? coverUrl(cid, size) : '';
  return `<span class="cover">${icon(ico)}${url ? `<img loading="lazy" alt="" src="${esc(url)}">` : ''}</span>`;
}
document.addEventListener('error', e => {
  if (e.target && e.target.tagName === 'IMG') e.target.remove();
}, true);

function starsHtml(rating, kind, id) {
  let s = '<span class="stars" role="group" aria-label="Рейтинг">';
  for (let n = 1; n <= 5; n++) {
    s += `<button type="button" class="${n <= rating ? 'filled' : ''}" data-act="rate" data-val="${esc(kind + ':' + id + ':' + n)}" aria-label="${n} из 5">${icon('star')}</button>`;
  }
  return s + '</span>';
}

function albumTile(x) {
  const a = normAlbum(x);
  return `<div class="tile album" role="button" tabindex="0" data-act="go" data-val="album/${esc(a.id)}">
    <div class="cover-wrap">
      ${coverHtml(a.coverArt, 'disc-3', 360)}
      <button type="button" class="quick-play" data-act="albumPlay" data-val="${esc(a.id)}" title="Слушать альбом" aria-label="Слушать ${esc(a.name)}">${icon('play')}</button>
    </div>
    <span class="label"><b>${esc(a.name)}</b><small>${esc(a.artist || (a.year ? String(a.year) : ''))}</small></span>
  </div>`;
}

function artistTile(x) {
  const a = normArtist(x);
  return `<div class="tile artist" role="button" tabindex="0" data-act="go" data-val="artist/${esc(a.id)}">
    <div class="cover-wrap">
      ${coverHtml(a.coverArt, 'mic-2', 360)}
      <button type="button" class="quick-play" data-act="artistPlay" data-val="${esc(a.id)}" title="Слушать артиста" aria-label="Слушать ${esc(a.name)}">${icon('play')}</button>
    </div>
    <span class="label"><b>${esc(a.name)}</b><small>${a.albumCount} альб.</small></span>
  </div>`;
}

function playlistTile(x) {
  const cid = x.id ? 'pl-' + x.id : '';
  return `<div class="tile playlist" role="button" tabindex="0" data-act="go" data-val="playlist/${esc(x.id)}">
    <div class="cover-wrap">
      ${coverHtml(cid, 'list-music', 360)}
      <button type="button" class="quick-play" data-act="playlistPlay" data-val="${esc(x.id)}" title="Слушать плейлист" aria-label="Слушать ${esc(x.name)}">${icon('play')}</button>
    </div>
    <span class="label"><b>${esc(x.name)}</b><small>${x.songCount || 0} тр.${x.public ? ' · публичный' : ''}${x.rules ? ' · умный' : ''}</small></span>
  </div>`;
}

const heading = (title, right = '') => `<div class="head"><h2>${title === 'Soulseek' ? icon('soulseek') : ''}${esc(title)}</h2><div class="head-actions">${right}</div></div>`;
const empty = msg => `<div class="empty">${esc(msg)}</div>`;
const eqHtml = () => '<span class="eq" aria-hidden="true"><span></span><span></span><span></span></span>';

function trackSortNum(s) {
  if (s && s.trackNumber > 0) return s.trackNumber;
  const base = String(s?.path || '').split('/').pop() || '';
  const m = base.match(/^(\d{1,3})[\s._-]+/);
  return m ? Number(m[1]) : Infinity;
}

function sortAlbumTracks(items) {
  return items.slice().sort((a, b) =>
    ((a.discNumber || 1) - (b.discNumber || 1)) ||
    (trackSortNum(a) - trackSortNum(b)) ||
    String(a.title || '').localeCompare(String(b.title || ''))
  );
}

function sortArtistTracks(items) {
  return items.slice().sort((a, b) =>
    ((a.year || 0) - (b.year || 0)) ||
    String(a.album || '').localeCompare(String(b.album || '')) ||
    ((a.discNumber || 1) - (b.discNumber || 1)) ||
    (trackSortNum(a) - trackSortNum(b)) ||
    String(a.title || '').localeCompare(String(b.title || ''))
  );
}

function tracksHtml(items, opts = {}) {
  state.songs = items;
  const cur = current();
  const compact = Boolean(opts.compact);
  const plEdit = Boolean(opts.playlistEdit);
  const showDiscs = Boolean(opts.groupDiscs) && new Set(items.map(s => s.discNumber || 1)).size > 1;
  let lastDisc = -1;
  let out = '';

  items.forEach((raw, j) => {
    const s = normSong(raw);
    items[j] = s;
    if (showDiscs && s.discNumber !== lastDisc) {
      lastDisc = s.discNumber;
      out += `<div class="disc-head">${icon('disc-3')} Диск ${lastDisc}</div>`;
    }
    const isCur = cur && !cur.isRadio && cur.id === s.id;
    const idxText = opts.useTrackNum && s.trackNumber ? s.trackNumber : (j + 1);
    const idxHtml = isCur ? eqHtml() : String(idxText);

    if (plEdit) {
      out += `<div class="track pl-row${isCur ? ' current' : ''}" data-index="${j}" data-num="${esc(idxText)}" data-id="${esc(s.id)}">
        <span class="idx">${idxHtml}</span>
        <button type="button" class="song" data-act="song" data-val="${j}">${coverHtml(s.coverArt, 'music-2', 120)}<span class="label"><b>${esc(s.title)}</b><small>${esc(s.artist)}</small></span></button>
        ${s.albumId ? `<button type="button" class="albumname" data-act="go" data-val="album/${esc(s.albumId)}">${esc(s.album)}</button>` : '<span></span>'}
        <span class="row-ops">
          ${btn('plMove', 'arrow-up', 'Вверх', `${j}:-1`)}
          ${btn('plMove', 'arrow-down', 'Вниз', `${j}:1`)}
          ${btn('plRemove', 'x', 'Убрать из плейлиста', j)}
        </span>
        <button type="button" class="${s.starred ? 'liked' : ''}" data-act="star" data-val="${j}" aria-label="Избранное">${icon('heart')}</button>
        <time>${fmtTime(s.duration)}</time>
        ${btn('more', 'ellipsis', 'Действия', j)}
      </div>`;
      return;
    }

    if (compact) {
      out += `<div class="track compact${isCur ? ' current' : ''}" data-index="${j}" data-num="${esc(idxText)}" data-id="${esc(s.id)}">
        <span class="idx">${idxHtml}</span>
        <button type="button" class="song" data-act="song" data-val="${j}">${coverHtml(s.coverArt, 'music-2', 120)}<span class="label"><b>${esc(s.title)}</b><small>${esc(s.artist)}</small></span></button>
        <button type="button" class="${s.starred ? 'liked' : ''}" data-act="star" data-val="${j}" aria-label="Избранное">${icon('heart')}</button>
        <time>${fmtTime(s.duration)}</time>
        ${btn('more', 'ellipsis', 'Действия', j)}
      </div>`;
      return;
    }

    out += `<div class="track${isCur ? ' current' : ''}" data-index="${j}" data-num="${esc(idxText)}" data-id="${esc(s.id)}">
      <span class="idx">${idxHtml}</span>
      <button type="button" class="song" data-act="song" data-val="${j}">${coverHtml(s.coverArt, 'music-2', 120)}<span class="label"><b>${esc(s.title)}</b><small>${esc(s.artist)}</small></span></button>
      ${s.albumId ? `<button type="button" class="albumname" data-act="go" data-val="album/${esc(s.albumId)}">${esc(s.album)}</button>` : '<span></span>'}
      <span class="plays" title="Прослушивания">${s.playCount || ''}</span>
      ${starsHtml(s.rating, 'song', s.id)}
      <button type="button" class="${s.starred ? 'liked' : ''}" data-act="star" data-val="${j}" aria-label="Избранное">${icon('heart')}</button>
      <time>${fmtTime(s.duration)}</time>
      ${btn('more', 'ellipsis', 'Действия', j)}
    </div>`;
  });
  return out;
}

function pagerHtml(page, pageSize, total, act) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return '';
  const from = page * pageSize + 1;
  const to = Math.min(total, (page + 1) * pageSize);
  return `<div class="pager">
    <span>${from}–${to} из ${total}</span>
    <div class="head-actions">
      <button type="button" class="secondary" data-act="${act}" data-val="${page - 1}" ${page <= 0 ? 'disabled' : ''}>${icon('chevron-left')}Назад</button>
      <span>${page + 1} / ${pages}</span>
      <button type="button" class="secondary" data-act="${act}" data-val="${page + 1}" ${page + 1 >= pages ? 'disabled' : ''}>Далее${icon('chevron-right')}</button>
    </div>
  </div>`;
}

// Config & Auth
async function loadConfig() {
  try {
    const cfg = await fetch('api/config', { cache: 'no-store' }).then(r => r.ok ? r.json() : null);
    if (cfg) {
      state.config = cfg;
      $('loginClassic').href = cfg.classicUrl || '/app/';
      $('classicLink').href = cfg.classicUrl || '/app/';
      if (cfg.uploadUrl) {
        $('uploadLink').href = cfg.uploadUrl;
        $('uploadLink').hidden = false;
      }
      if (cfg.registerUrl) {
        $('registerLink').href = cfg.registerUrl;
        if (cfg.registerLabel) $('registerText').textContent = cfg.registerLabel;
        $('registerLink').hidden = false;
      }
    }
  } catch {}
}

$('auth').onsubmit = async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const submit = form.querySelector('button.primary');
  submit.disabled = true;
  $('authError').textContent = '';
  try {
    const user = await api('login', Object.fromEntries(new FormData(form)), true);
    form.reset();
    await enter(user);
  } catch (err) {
    $('authError').textContent = err.message;
  } finally {
    submit.disabled = false;
  }
};

const navPages = [
  ['home', 'house', 'Главная'],
  ['live', 'headphones', 'Слушают'],
  ['albums', 'disc-3', 'Альбомы'],
  ['songs', 'music-2', 'Треки'],
  ['artists', 'mic-2', 'Артисты'],
  ['likes', 'heart', 'Избранное'],
  ['genres', 'tag', 'Жанры'],
  ['folders', 'folder', 'Папки'],
  ['playlists', 'library', 'Плейлисты'],
  ['radios', 'radio', 'Радио'],
  ['shares', 'share-2', 'Ссылки'],
];

function renderNav() {
  const items = [...navPages];
  if (state.user?.soulseek) items.push(['soulseek', 'soulseek', 'Soulseek']);
  if (state.user?.isAdmin) items.push(['admin', 'shield', 'Админ']);
  const activePage = (location.hash.slice(1) || 'home').split('/')[0];
  const liveCnt = state.nowPlaying.length;
  $('nav').innerHTML = items.map(([id, ico, name]) => {
    const active = activePage === id || (id === 'albums' && activePage === 'album') || (id === 'artists' && activePage === 'artist') || (id === 'genres' && activePage === 'genre') || (id === 'playlists' && activePage === 'playlist');
    const badge = id === 'live' && liveCnt ? `<span class="nav-count">${liveCnt}</span>` : '';
    return `<button type="button" class="${active ? 'active' : ''}" data-act="go" data-val="${id}">${icon(ico)}<span>${name}</span>${badge}</button>`;
  }).join('');

  const curPl = activePage === 'playlist' ? (location.hash.slice(1).split('/')[1] || '') : '';
  $('lists').innerHTML = `<span class="list-label">Плейлисты</span>` +
    btn('new', 'plus', 'Новый плейлист', '', 'Новый плейлист') +
    state.lists.map(x => `<button type="button" class="${curPl === x.id ? 'active' : ''}" data-act="go" data-val="playlist/${esc(x.id)}">${icon('list-music')}<span class="label">${esc(x.name)}</span></button>`).join('');
}

async function refreshLists() {
  try {
    state.lists = await nd('playlist', { params: { _sort: 'name', _order: 'ASC', _end: 200 } }) || [];
    renderNav();
  } catch {}
}

async function refreshGenres() {
  if (state.genres.length) return state.genres;
  try {
    state.genres = await nd('genre', { params: { _sort: 'name', _order: 'ASC', _end: 500 } }) || [];
  } catch {}
  return state.genres;
}

async function restoreQueue() {
  if (!state.queueSync || state.queue.length) return;
  try {
    const q = await nd('queue');
    if (q?.items?.length) {
      state.queue = q.items.map(normSong).filter(Boolean);
      state.at = Math.min(Math.max(0, Number(q.current) || 0), state.queue.length - 1);
      renderPlayer();
      if (state.drawerOpen && state.drawerTab === 'queue') renderDrawer();
    }
  } catch {}
}

function scheduleQueueSave() {
  if (!state.queueSync || !state.user) return;
  const ids = state.queue.filter(x => !x.isRadio && x.id).map(x => x.id);
  if (!ids.length) return;
  clearTimeout(state.queueSaveTimer);
  state.queueSaveTimer = setTimeout(() => {
    const cur = current();
    const curIdx = cur && !cur.isRadio ? ids.indexOf(cur.id) : 0;
    nd('queue', {
      method: 'PUT',
      body: { ids, current: Math.max(0, curIdx), position: Math.round((A.currentTime || 0) * 1000) }
    }).catch(() => {});
  }, 1500);
}

function renderFollowPill() {
  const pill = $('followPill');
  if (!pill) return;
  if (state.followingUser) {
    $('followLabel').textContent = `Слежу: ${state.followingUser}`;
    pill.hidden = false;
  } else {
    pill.hidden = true;
  }
}

function nowPlayingSig(entries) {
  return (entries || []).map(e => `${e.username}:${e.id}:${e.minutesAgo || 0}`).join('|');
}

function liveCardsHtml(entries, compact = false) {
  if (!entries.length) return '';
  return `<div class="${compact ? 'np-strip' : 'live-grid'}">` + entries.map((e, idx) => {
    const isSelf = e.username === state.user?.username;
    const isFollow = state.followingUser === e.username;
    const who = [e.username, e.playerName || ''].filter(Boolean).join(' · ');
    const mins = e.minutesAgo ? `${e.minutesAgo} мин. назад` : 'прямо сейчас';
    return `<div class="${compact ? 'np-card' : 'live-card'}">
      <div class="live-card-top">
        ${coverHtml(e.coverArt || ('mf-' + e.id), 'music-2', compact ? 120 : 200)}
        <span class="label">
          <b>${esc(e.title || 'Без названия')}</b>
          <small>${esc(e.artist || '')}</small>
          <small class="live-who">${esc(who)} · ${esc(mins)}</small>
        </span>
      </div>
      <div class="live-card-actions">
        ${btn('playNowItem', 'play', 'Слушать этот трек', e.id, 'Слушать', 'primary')}
        ${!isSelf ? btn('followUser', isFollow ? 'x' : 'headphones', isFollow ? 'Перестать следить' : 'Следить за пользователем', e.username, isFollow ? 'Отписаться' : 'Следить', isFollow ? 'danger' : 'secondary') : ''}
        ${e.albumId ? btn('go', 'disc-3', 'К альбому', 'album/' + e.albumId, '', 'secondary') : ''}
      </div>
    </div>`;
  }).join('') + `</div>`;
}

async function playBySongId(songId, albumId = '') {
  if (!songId) return;
  try {
    if (albumId) {
      const rawList = await nd('song', { params: { album_id: albumId, _sort: 'album', _order: 'ASC', _end: 500 } }).catch(() => []);
      const list = sortAlbumTracks((rawList || []).map(normSong));
      if (list?.length) {
        const idx = list.findIndex(s => s.id === songId);
        if (idx >= 0) { startQueue(list, idx); return; }
      }
    }
    const s = await nd(`song/${songId}`);
    if (s) { startQueue([s], 0); return; }
  } catch {}
  try {
    const r = await api('getSong', { id: songId });
    if (r?.song) startQueue([r.song], 0);
  } catch {
    notify('Не удалось открыть трек');
  }
}

function setFollowUser(username) {
  clearInterval(state.followTimer);
  if (!username || state.followingUser === username) {
    state.followingUser = '';
    state.followLastId = '';
    renderFollowPill();
    if ((location.hash.slice(1) || 'home').split('/')[0] === 'live') updateLiveViewIfOpen();
    if (username) notify('Вы перестали следить за ' + username);
    return;
  }
  state.followingUser = username;
  state.followLastId = '';
  renderFollowPill();
  notify(`Слежу за ${username}`);
  const syncFollow = async () => {
    if (!state.followingUser || !state.user) return;
    try {
      const np = await api('getNowPlaying');
      const entries = np?.nowPlaying?.entry || [];
      state.nowPlaying = entries;
      updateLiveIndicators(entries);
      const match = entries.find(e => e.username === state.followingUser);
      if (match && match.id && match.id !== state.followLastId) {
        const first = !state.followLastId;
        state.followLastId = match.id;
        await playBySongId(match.id, match.albumId || '');
        if (!first) notify(`${state.followingUser}: «${match.title}»`);
      }
      if ((location.hash.slice(1) || 'home').split('/')[0] === 'live') updateLiveViewIfOpen();
    } catch {}
  };
  syncFollow();
  state.followTimer = setInterval(syncFollow, 5000);
  if ((location.hash.slice(1) || 'home').split('/')[0] === 'live') updateLiveViewIfOpen();
}

function updateLiveIndicators(entries, scanning = false) {
  const count = entries.length;
  const lc = $('liveCount');
  if (lc) {
    lc.textContent = String(count);
    lc.hidden = count === 0;
  }
  $('activityDot').hidden = !scanning;
  renderNav();
}

function updateLiveViewIfOpen() {
  const wrap = $('liveWrap');
  if (!wrap) return;
  const sig = nowPlayingSig(state.nowPlaying) + '#' + state.followingUser;
  if (sig === state.liveSig) return;
  state.liveSig = sig;
  wrap.innerHTML = state.nowPlaying.length
    ? liveCardsHtml(state.nowPlaying, false)
    : empty('Сейчас никто ничего не слушает. Когда кто-то включит трек, он появится здесь автоматически.');
}

async function checkActivityDot() {
  if (!state.user) return;
  try {
    const [np, sc] = await Promise.all([api('getNowPlaying'), api('getScanStatus')]);
    const entries = np?.nowPlaying?.entry || [];
    state.nowPlaying = entries;
    updateLiveIndicators(entries, Boolean(sc?.scanStatus?.scanning));
    if ((location.hash.slice(1) || 'home').split('/')[0] === 'live') updateLiveViewIfOpen();
  } catch {}
}

async function enter(user) {
  state.user = user;
  $('username').textContent = user.name || user.username;
  $('login').hidden = true;
  $('app').hidden = false;
  renderNav();
  renderFollowPill();
  renderPlayer();
  updateVolumeUI();
  safe(refreshLists)();
  safe(restoreQueue)();
  safe(checkActivityDot)();
  clearInterval(state.activityTimer);
  state.activityTimer = setInterval(() => { if (state.user && !document.hidden) checkActivityDot(); }, 8000);
  clearInterval(state.heartbeatTimer);
  state.heartbeatTimer = setInterval(() => {
    const cur = current();
    if (state.user && cur && !cur.isRadio && !A.paused) {
      api('scrobble', { id: cur.id, submission: false }, true).catch(() => {});
    }
  }, 45000);
  await route();
}

function go(value) {
  clearTimeout(state.searchTimer);
  if (modal.open) modal.close();
  if (location.hash.slice(1) === value) route();
  else location.hash = value;
}

function animateMain() {
  main.classList.remove('view-enter');
  void main.offsetWidth;
  main.classList.add('view-enter');
}

// Routing & Views
async function route() {
  if ($('app').hidden) return;
  clearTimeout(state.searchTimer);
  const seq = ++state.serial;
  const raw = location.hash.slice(1) || 'home';
  const slash = raw.indexOf('/');
  const page = slash >= 0 ? raw.slice(0, slash) : raw;
  const param = slash >= 0 ? decodeURIComponent(raw.slice(slash + 1)) : '';

  if (page === 'find') $('query').value = param;
  else if (document.activeElement !== $('query')) $('query').value = '';

  renderNav();
  $('workspace').scrollTop = 0;
  state.songs = [];
  main.innerHTML = empty('Загрузка…');

  try {
    let html = '';
    if (page === 'home') html = await viewHome(seq);
    else if (page === 'live') html = await viewLive(seq);
    else if (page === 'albums') html = await viewAlbums(seq);
    else if (page === 'songs') html = await viewSongs(seq);
    else if (page === 'album') html = await viewAlbum(param, seq);
    else if (page === 'artists') html = await viewArtists(seq);
    else if (page === 'artist') html = await viewArtist(param, seq);
    else if (page === 'likes') html = await viewLikes(seq);
    else if (page === 'genres') html = await viewGenres(seq);
    else if (page === 'genre') html = await viewGenre(param, seq);
    else if (page === 'folders') html = await viewFolders(param, seq);
    else if (page === 'playlists') html = await viewPlaylists(seq);
    else if (page === 'playlist') html = await viewPlaylist(param, seq);
    else if (page === 'radios') html = await viewRadios(seq);
    else if (page === 'shares') html = await viewShares(seq);
    else if (page === 'soulseek' && state.user?.soulseek) html = soulView();
    else if (page === 'admin' && state.user?.isAdmin) html = await viewAdmin(seq);
    else if (page === 'find') html = await viewSearch(param, seq);
    else if (page === 'queue') { setDrawer(true, 'queue'); return go('home'); }
    else return go('home');

    if (seq !== state.serial || html === null) return;
    main.innerHTML = html || empty('В библиотеке пока нет музыки');
    bindSoul(page === 'soulseek' ? param : '');
    animateMain();
    renderPlayer();
  } catch (e) {
    if (seq === state.serial) {
      main.innerHTML = empty(e.message) + `<div style="text-align:center">${btn('retry', 'refresh-cw', 'Повторить', '', 'Повторить', 'secondary')}</div>`;
    }
  }
}
window.onhashchange = route;

async function viewHome(seq) {
  const [recent, played, freq, rand, npRes] = await Promise.all([
    nd('album', { params: { _sort: 'recently_added', _order: 'DESC', _end: 12 } }).catch(() => []),
    nd('album', { params: { _sort: 'play_date', _order: 'DESC', _end: 12 } }).catch(() => []),
    nd('album', { params: { _sort: 'play_count', _order: 'DESC', _end: 12 } }).catch(() => []),
    nd('album', { params: { _sort: 'random', _order: 'ASC', _end: 12 } }).catch(() => []),
    api('getNowPlaying').catch(() => ({ nowPlaying: {} })),
  ]);
  if (seq !== state.serial) return null;
  const pool = freq?.length ? freq : recent;
  let html = '';

  if (pool?.length) {
    const pick = normAlbum(pool[Math.floor(Date.now() / 86400000) % pool.length]);
    const picks = [...new Map([pick, ...recent.map(normAlbum), ...rand.map(normAlbum)]
      .map(album => [album.id, album])).values()].slice(0, 4);
    html += `<section class="apple-picks">
      <h1>Главная</h1><h2>Для вас</h2>
      <div class="pick-row">${picks.map((album, i) => `
        <button type="button" data-act="go" data-val="album/${esc(album.id)}">
          ${coverHtml(album.coverArt, 'disc-3', 640)}
          <span class="label"><small>${i ? esc(album.artist) : 'Альбом дня'}</small><b>${esc(album.name)}</b></span>
        </button>`).join('')}</div>
    </section><div class="feature">
      <button type="button" class="cover-btn" data-act="go" data-val="album/${esc(pick.id)}">${coverHtml(pick.coverArt, 'disc-3', 480)}</button>
      <section>
        <small>Альбом дня</small>
        <h1>${esc(pick.name)}</h1>
        <p class="meta-line">${esc([pick.artist, pick.year || '', pick.songCount ? pick.songCount + ' тр.' : ''].filter(Boolean).join(' · '))}</p>
        <div class="actions">
          ${btn('albumPlay', 'play', 'Слушать', pick.id, 'Слушать', 'primary')}
          ${btn('albumShuffle', 'shuffle', 'Перемешать', pick.id, 'Перемешать', 'secondary')}
          ${btn('go', 'disc-3', 'К альбому', 'album/' + pick.id, 'Открыть', 'secondary')}
        </div>
      </section>
    </div>`;
  }

  const entries = npRes?.nowPlaying?.entry || [];
  state.nowPlaying = entries;
  updateLiveIndicators(entries);
  const shelves = [];
  function shelf(title, albums, kind, actions = '') {
    if (albums?.length) shelves.push(`<section class="${kind}">${heading(title, actions)}
      <div class="grid">${albums.map(albumTile).join('')}</div></section>`);
  }
  if (entries.length) {
    shelves.push('<section>' + heading('Сейчас слушают', btn('go', 'headphones', 'Все слушатели', 'live', 'Открыть', 'secondary')) + liveCardsHtml(entries, true) + '</section>');
  }
  shelf('Недавно добавлено', recent, 'added', btn('go', 'layout-grid', 'Все альбомы', 'albums', 'Все', 'secondary'));
  shelf('Недавно слушали', played.filter(a => a.playCount > 0), 'played');
  shelf('Часто слушаете', freq.filter(a => a.playCount > 0), 'frequent');
  shelf('Случайный выбор', rand, 'random');
  html += `<div class="home-shelves">${shelves.join('')}</div>`;
  return html;
}

async function viewLive(seq) {
  const [npRes, played] = await Promise.all([
    api('getNowPlaying').catch(() => ({ nowPlaying: {} })),
    nd('album', { params: { _sort: 'play_date', _order: 'DESC', _end: 12 } }).catch(() => []),
  ]);
  if (seq !== state.serial) return null;
  const entries = npRes?.nowPlaying?.entry || [];
  state.nowPlaying = entries;
  updateLiveIndicators(entries);
  state.liveSig = nowPlayingSig(entries) + '#' + state.followingUser;

  let html = heading('Сейчас слушают',
    `${btn('refreshLive', 'refresh-cw', 'Обновить', '', 'Обновить', 'secondary')}${btn('go', 'folder', 'Папки пользователей', 'folders', 'Папки', 'secondary')}`
  );
  html += `<div id="liveWrap">` + (entries.length
    ? liveCardsHtml(entries, false)
    : empty('Сейчас никто ничего не слушает. Когда кто-то включит трек, он появится здесь автоматически.')) + `</div>`;

  const recentPlayed = (played || []).filter(a => a.playCount > 0);
  if (recentPlayed.length) {
    html += heading('Недавно слушали в библиотеке') + `<div class="grid">${recentPlayed.slice(0, 12).map(albumTile).join('')}</div>`;
  }
  return html;
}

async function viewAlbums(seq) {
  const st = state.albumsState;
  await refreshGenres();
  const params = {
    _start: st.page * ALBUM_PAGE,
    _end: (st.page + 1) * ALBUM_PAGE,
    _sort: st.sort,
    _order: st.order,
  };
  if (st.preset === 'recent') { params._sort = 'recently_added'; params._order = 'DESC'; }
  else if (st.preset === 'played') { params._sort = 'play_date'; params._order = 'DESC'; }
  else if (st.preset === 'frequent') { params._sort = 'play_count'; params._order = 'DESC'; }
  else if (st.preset === 'random') { params._sort = 'random'; params._order = 'ASC'; }
  else if (st.preset === 'rating') { params._sort = 'rating'; params._order = 'DESC'; }
  else if (st.preset === 'starred') { params.starred = 'true'; }
  if (st.genreId) params.genre_id = st.genreId;

  const { data, total } = await nd('album', { params, withTotal: true });
  if (seq !== state.serial) return null;
  const presets = [
    ['all', 'Все'],
    ['recent', 'Недавние'],
    ['played', 'Прослушанные'],
    ['frequent', 'Частые'],
    ['random', 'Случайные'],
    ['rating', 'По рейтингу'],
    ['starred', 'Избранные'],
  ];
  const genreOpts = `<option value="">Все жанры</option>` + state.genres.map(g => `<option value="${esc(g.id)}"${st.genreId === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('');
  let html = heading('Альбомы',
    btn('albumView', state.albumView === 'grid' ? 'list' : 'layout-grid', 'Переключить вид', '', state.albumView === 'grid' ? 'Список' : 'Сетка', 'secondary')
  );
  html += `<div class="toolbar">
    <div class="chips">${presets.map(([k, lbl]) => `<button type="button" class="chip${st.preset === k ? ' active' : ''}" data-act="albumPreset" data-val="${k}">${lbl}</button>`).join('')}</div>
    <select id="albumGenre" aria-label="Жанр">${genreOpts}</select>
    <select id="albumSort" aria-label="Сортировка">
      <option value="recently_added"${st.sort === 'recently_added' ? ' selected' : ''}>По добавлению</option>
      <option value="name"${st.sort === 'name' ? ' selected' : ''}>По названию</option>
      <option value="album_artist"${st.sort === 'album_artist' ? ' selected' : ''}>По артисту</option>
      <option value="max_year"${st.sort === 'max_year' ? ' selected' : ''}>По году</option>
      <option value="play_count"${st.sort === 'play_count' ? ' selected' : ''}>По прослушиваниям</option>
      <option value="rating"${st.sort === 'rating' ? ' selected' : ''}>По рейтингу</option>
      <option value="duration"${st.sort === 'duration' ? ' selected' : ''}>По длительности</option>
    </select>
    ${btn('albumOrder', st.order === 'ASC' ? 'arrow-up' : 'arrow-down', 'Направление сортировки', '', '', 'secondary')}
  </div>`;

  if (!data?.length) return html + empty('Альбомы не найдены');

  if (state.albumView === 'grid') {
    html += `<div class="grid">${data.map(albumTile).join('')}</div>`;
  } else {
    html += `<div class="data-list">` + data.map(raw => {
      const a = normAlbum(raw);
      return `<div class="data-row">
        ${coverHtml(a.coverArt, 'disc-3', 120)}
        <button type="button" class="grow" style="justify-content:flex-start;padding:0;text-align:left" data-act="go" data-val="album/${esc(a.id)}"><span class="label"><b>${esc(a.name)}</b><small>${esc(a.artist)}</small></span></button>
        <span class="meta">${a.year || ''}</span>
        <span class="meta">${a.songCount} тр. · ${fmtTime(a.duration)}</span>
        ${btn('albumPlay', 'play', 'Слушать', a.id)}
      </div>`;
    }).join('') + `</div>`;
  }
  return html + pagerHtml(st.page, ALBUM_PAGE, total, 'albumPage');
}

async function viewSongs(seq) {
  const st = state.songsState;
  await refreshGenres();
  const params = {
    _start: st.page * PAGE_SIZE,
    _end: (st.page + 1) * PAGE_SIZE,
    _sort: st.sort,
    _order: st.order,
  };
  if (st.q) params.title = st.q;
  if (st.genreId) params.genre_id = st.genreId;
  if (st.starred) params.starred = 'true';

  const { data, total } = await nd('song', { params, withTotal: true });
  if (seq !== state.serial) return null;
  const genreOpts = `<option value="">Все жанры</option>` + state.genres.map(g => `<option value="${esc(g.id)}"${st.genreId === g.id ? ' selected' : ''}>${esc(g.name)}</option>`).join('');
  let html = heading(`Треки (${total})`,
    `${btn('playAllSongs', 'play', 'Слушать страницу', '', 'Слушать', 'primary')}${btn('shuffleAllSongs', 'shuffle', 'Перемешать', '', 'Перемешать', 'secondary')}`
  );
  html += `<div class="toolbar">
    <input id="songsFilter" type="search" placeholder="Фильтр по названию" value="${esc(st.q)}" aria-label="Фильтр по названию">
    <select id="songsGenre" aria-label="Жанр">${genreOpts}</select>
    <button type="button" class="chip${st.starred ? ' active' : ''}" data-act="songsStarred">${icon('heart')}Избранные</button>
    <select id="songsSort" aria-label="Сортировка">
      <option value="title"${st.sort === 'title' ? ' selected' : ''}>По названию</option>
      <option value="artist"${st.sort === 'artist' ? ' selected' : ''}>По артисту</option>
      <option value="album"${st.sort === 'album' ? ' selected' : ''}>По альбому</option>
      <option value="year"${st.sort === 'year' ? ' selected' : ''}>По году</option>
      <option value="play_count"${st.sort === 'play_count' ? ' selected' : ''}>По прослушиваниям</option>
      <option value="play_date"${st.sort === 'play_date' ? ' selected' : ''}>По дате прослушивания</option>
      <option value="rating"${st.sort === 'rating' ? ' selected' : ''}>По рейтингу</option>
      <option value="duration"${st.sort === 'duration' ? ' selected' : ''}>По длительности</option>
      <option value="created_at"${st.sort === 'created_at' ? ' selected' : ''}>По дате добавления</option>
      <option value="bit_rate"${st.sort === 'bit_rate' ? ' selected' : ''}>По битрейту</option>
    </select>
    ${btn('songsOrder', st.order === 'ASC' ? 'arrow-up' : 'arrow-down', 'Направление сортировки', '', '', 'secondary')}
  </div>`;
  if (!data?.length) return html + empty('Треки не найдены');
  return html + tracksHtml(data.map(normSong)) + pagerHtml(st.page, PAGE_SIZE, total, 'songsPage');
}

async function viewAlbum(id, seq) {
  const [albumRaw, songsRaw, infoRes] = await Promise.all([
    nd(`album/${id}`),
    nd('song', { params: { album_id: id, _sort: 'album', _order: 'ASC', _end: 500 } }),
    api('getAlbumInfo2', { id }).catch(() => null),
  ]);
  if (seq !== state.serial) return null;
  const a = normAlbum(albumRaw);
  const items = sortAlbumTracks((songsRaw || []).map(normSong));
  state.currentAlbum = a;
  const notes = (infoRes?.albumInfo?.notes || '').replace(/<[^>]+>/g, '').trim();
  const genresHtml = (a.genres || []).length
    ? `<div class="genre-pills">${a.genres.map(g => `<button type="button" class="genre-pill" data-act="go" data-val="genre/${esc(g.id)}">${esc(g.name)}</button>`).join('')}</div>`
    : '';
  const metaParts = [a.artist, a.year || '', `${items.length} тр.`, fmtTime(a.duration), fmtBytes(a.size)].filter(Boolean);

  let html = `<div class="feature">
    <button type="button" class="cover-btn" data-act="lightbox" data-val="${esc(a.coverArt)}" aria-label="Увеличить обложку">${coverHtml(a.coverArt, 'disc-3', 480)}</button>
    <section>
      <small>Альбом</small>
      <h1>${esc(a.name)}</h1>
      <p class="meta-line">${esc(metaParts.join(' · '))}</p>
      ${genresHtml}
      ${notes ? `<p class="bio">${esc(notes.slice(0, 420))}${notes.length > 420 ? '…' : ''}</p>` : ''}
      <div style="margin-bottom:14px;display:flex;align-items:center;gap:12px">
        ${starsHtml(a.rating, 'album', a.id)}
        <button type="button" class="${a.starred ? 'liked' : ''}" data-act="starAlbum" data-val="${esc(a.id)}" aria-label="В избранное">${icon('heart')}</button>
      </div>
      <div class="actions">
        ${btn('playAllSongs', 'play', 'Слушать', '', 'Слушать', 'primary')}
        ${btn('shuffleAllSongs', 'shuffle', 'Перемешать', '', 'Перемешать', 'secondary')}
        ${btn('queueAlbum', 'list-end', 'В очередь', '', 'В очередь', 'secondary')}
        ${btn('shareModal', 'share-2', 'Поделиться', `album:${a.id}:${a.name}`, 'Поделиться', 'secondary')}
        <a class="secondary" href="${esc(apiUrl('download', { id: a.id }))}" download>${icon('download')}Скачать ZIP</a>
        ${a.artistId ? btn('go', 'mic-2', 'К артисту', 'artist/' + a.artistId, 'Артист', 'secondary') : ''}
      </div>
    </section>
  </div>`;
  return html + (items.length ? tracksHtml(items, { useTrackNum: true, groupDiscs: true }) : empty('В альбоме нет треков'));
}

async function viewArtists(seq) {
  const st = state.artistsState;
  const params = {
    _start: st.page * ALBUM_PAGE,
    _end: (st.page + 1) * ALBUM_PAGE,
    _sort: st.sort,
    _order: st.order,
  };
  if (st.q) params.name = st.q;
  if (st.starred) params.starred = 'true';
  const { data, total } = await nd('artist', { params, withTotal: true });
  if (seq !== state.serial) return null;
  let html = heading(`Артисты (${total})`);
  html += `<div class="toolbar">
    <input id="artistsFilter" type="search" placeholder="Фильтр по имени" value="${esc(st.q)}" aria-label="Фильтр по имени">
    <button type="button" class="chip${st.starred ? ' active' : ''}" data-act="artistsStarred">${icon('heart')}Избранные</button>
    <select id="artistsSort" aria-label="Сортировка">
      <option value="name"${st.sort === 'name' ? ' selected' : ''}>По имени</option>
      <option value="album_count"${st.sort === 'album_count' ? ' selected' : ''}>По альбомам</option>
      <option value="song_count"${st.sort === 'song_count' ? ' selected' : ''}>По трекам</option>
      <option value="play_count"${st.sort === 'play_count' ? ' selected' : ''}>По прослушиваниям</option>
      <option value="rating"${st.sort === 'rating' ? ' selected' : ''}>По рейтингу</option>
    </select>
    ${btn('artistsOrder', st.order === 'ASC' ? 'arrow-up' : 'arrow-down', 'Направление', '', '', 'secondary')}
  </div>`;
  if (!data?.length) return html + empty('Артисты не найдены');
  return html + `<div class="grid">${data.map(artistTile).join('')}</div>` + pagerHtml(st.page, ALBUM_PAGE, total, 'artistsPage');
}

async function viewArtist(id, seq) {
  const [arRaw, alRaw, infoRes] = await Promise.all([
    nd(`artist/${id}`),
    nd('album', { params: { artist_id: id, _sort: 'max_year', _order: 'DESC', _end: 200 } }),
    api('getArtistInfo2', { id, count: 12 }).catch(() => null),
  ]);
  if (seq !== state.serial) return null;
  const ar = normArtist(arRaw);
  state.currentArtist = ar;
  const [topRes, simRes] = await Promise.all([
    api('getTopSongs', { artist: ar.name, count: 10 }).catch(() => null),
    api('getSimilarSongs2', { id, count: 25 }).catch(() => null),
  ]);
  if (seq !== state.serial) return null;
  const info = infoRes?.artistInfo2 || {};
  const bio = (info.biography || '').replace(/<[^>]+>/g, '').trim();
  const topSongs = (topRes?.topSongs?.song || []).map(normSong);
  const similarArtists = info.similarArtist || [];
  const hasSim = Boolean(simRes?.similarSongs2?.song?.length);

  let html = `<div class="feature artist-hero">
    <button type="button" class="cover-btn" data-act="lightbox" data-val="${esc(ar.coverArt)}" aria-label="Увеличить фото">${coverHtml(ar.coverArt, 'mic-2', 480)}</button>
    <section>
      <small>Артист</small>
      <h1>${esc(ar.name)}</h1>
      <p class="meta-line">${ar.albumCount} альб. · ${ar.songCount} тр.${ar.playCount ? ` · ${ar.playCount} просл.` : ''}</p>
      ${bio ? `<p class="bio">${esc(bio.slice(0, 480))}${bio.length > 480 ? '…' : ''}</p>` : ''}
      <div style="margin-bottom:14px;display:flex;align-items:center;gap:12px">
        ${starsHtml(ar.rating, 'artist', ar.id)}
        <button type="button" class="${ar.starred ? 'liked' : ''}" data-act="starArtist" data-val="${esc(ar.id)}" aria-label="В избранное">${icon('heart')}</button>
      </div>
      <div class="actions">
        ${btn('artistPlay', 'play', 'Слушать', ar.id, 'Слушать', 'primary')}
        ${btn('artistShuffle', 'shuffle', 'Перемешать', ar.id, 'Перемешать', 'secondary')}
        ${hasSim ? btn('artistRadio', 'radio', 'Радио по артисту', ar.id, 'Радио', 'secondary') : ''}
        ${btn('shareModal', 'share-2', 'Поделиться', `artist:${ar.id}:${ar.name}`, 'Поделиться', 'secondary')}
        ${info.lastFmUrl ? `<a class="secondary" href="${esc(info.lastFmUrl)}" target="_blank" rel="noopener noreferrer">${icon('globe')}Last.fm</a>` : ''}
      </div>
    </section>
  </div>`;

  if (topSongs.length) html += heading('Популярные треки') + tracksHtml(topSongs, { compact: true });
  if (alRaw?.length) html += heading('Альбомы') + `<div class="grid">${alRaw.map(albumTile).join('')}</div>`;
  if (similarArtists.length) html += heading('Похожие артисты') + `<div class="grid">${similarArtists.map(artistTile).join('')}</div>`;
  return html;
}

async function viewLikes(seq) {
  const tabs = [['songs', 'Треки'], ['albums', 'Альбомы'], ['artists', 'Артисты']];
  let html = heading('Избранное',
    state.likesTab === 'songs' ? `${btn('playAllSongs', 'play', 'Слушать', '', 'Слушать', 'primary')}${btn('shuffleAllSongs', 'shuffle', 'Перемешать', '', 'Перемешать', 'secondary')}` : ''
  );
  html += `<div class="toolbar"><div class="tabs">${tabs.map(([k, l]) => `<button type="button" class="${state.likesTab === k ? 'active' : ''}" data-act="likesTab" data-val="${k}">${l}</button>`).join('')}</div></div>`;
  if (state.likesTab === 'songs') {
    const data = await nd('song', { params: { starred: 'true', _end: 500, _sort: 'title', _order: 'ASC' } });
    if (seq !== state.serial) return null;
    html += data?.length ? tracksHtml(data.map(normSong)) : empty('Нажмите на сердце рядом с треком');
  } else if (state.likesTab === 'albums') {
    const data = await nd('album', { params: { starred: 'true', _end: 500, _sort: 'name', _order: 'ASC' } });
    if (seq !== state.serial) return null;
    html += data?.length ? `<div class="grid">${data.map(albumTile).join('')}</div>` : empty('Нет избранных альбомов');
  } else {
    const data = await nd('artist', { params: { starred: 'true', _end: 500, _sort: 'name', _order: 'ASC' } });
    if (seq !== state.serial) return null;
    html += data?.length ? `<div class="grid">${data.map(artistTile).join('')}</div>` : empty('Нет избранных артистов');
  }
  return html;
}

async function viewGenres(seq) {
  const [gList, gSub] = await Promise.all([
    refreshGenres(),
    api('getGenres').catch(() => ({ genres: { genre: [] } })),
  ]);
  if (seq !== state.serial) return null;
  const counts = Object.fromEntries((gSub?.genres?.genre || []).map(x => [x.value, x]));
  if (!gList.length) return heading('Жанры') + empty('Жанры не найдены');
  return heading(`Жанры (${gList.length})`) + `<div class="folder-grid">` + gList.map(g => {
    const c = counts[g.name] || {};
    const meta = [c.songCount ? `${c.songCount} тр.` : '', c.albumCount ? `${c.albumCount} альб.` : ''].filter(Boolean).join(' · ');
    return `<button type="button" class="folder-card" data-act="go" data-val="genre/${esc(g.id)}">${icon('tag')}<span class="label"><b>${esc(g.name)}</b><small>${esc(meta || 'Открыть')}</small></span></button>`;
  }).join('') + `</div>`;
}

async function viewGenre(id, seq) {
  await refreshGenres();
  const genre = state.genres.find(g => g.id === id);
  const [albums, songs] = await Promise.all([
    nd('album', { params: { genre_id: id, _end: 200, _sort: 'name', _order: 'ASC' } }),
    nd('song', { params: { genre_id: id, _end: 200, _sort: 'title', _order: 'ASC' } }),
  ]);
  if (seq !== state.serial) return null;
  let html = heading(genre?.name || 'Жанр',
    songs?.length ? `${btn('playAllSongs', 'play', 'Слушать', '', 'Слушать', 'primary')}${btn('shuffleAllSongs', 'shuffle', 'Перемешать', '', 'Перемешать', 'secondary')}` : ''
  );
  if (albums?.length) html += heading('Альбомы') + `<div class="grid">${albums.map(albumTile).join('')}</div>`;
  if (songs?.length) html += heading('Треки') + tracksHtml(songs.map(normSong));
  if (!albums?.length && !songs?.length) html += empty('В этом жанре пока нет музыки');
  return html;
}

async function ensureFolderSongs() {
  if (state.folderSongs) return state.folderSongs;
  const all = [];
  let start = 0;
  while (start < 5000) {
    const { data, total } = await nd('song', { params: { _start: start, _end: start + 500, _sort: 'path', _order: 'ASC' }, withTotal: true });
    if (!data?.length) break;
    all.push(...data.map(normSong));
    start += data.length;
    if (start >= total) break;
  }
  state.folderSongs = all;
  return all;
}

async function viewFolders(prefix, seq) {
  const all = await ensureFolderSongs();
  if (seq !== state.serial) return null;
  const cleanPrefix = prefix ? prefix.replace(/^\/+|\/+$/g, '') : '';
  const parts = cleanPrefix ? cleanPrefix.split('/') : [];

  const subDirs = new Map();
  const direct = [];
  const inSubtree = [];
  for (const s of all) {
    const rel = s.path || '';
    if (cleanPrefix) {
      if (!rel.startsWith(cleanPrefix + '/')) continue;
    }
    inSubtree.push(s);
    const rest = cleanPrefix ? rel.slice(cleanPrefix.length + 1) : rel;
    const idx = rest.indexOf('/');
    if (idx === -1) direct.push(s);
    else {
      const dir = rest.slice(0, idx);
      subDirs.set(dir, (subDirs.get(dir) || 0) + 1);
    }
  }

  let crumbs = `<div class="crumbs"><button type="button" data-act="go" data-val="folders">${icon('folder')}Библиотека</button>`;
  let acc = '';
  for (const p of parts) {
    acc = acc ? `${acc}/${p}` : p;
    crumbs += icon('chevron-right') + `<button type="button" data-act="go" data-val="folders/${esc(encodeURIComponent(acc))}">${esc(p)}</button>`;
  }
  crumbs += `</div>`;

  state.songs = inSubtree;
  let html = heading(parts[parts.length - 1] || 'Папки',
    `${btn('refreshFolders', 'refresh-cw', 'Обновить дерево', '', '', 'secondary')}${inSubtree.length ? btn('playFolder', 'play', 'Слушать папку', cleanPrefix, 'Слушать папку', 'primary') + btn('shuffleFolder', 'shuffle', 'Перемешать папку', cleanPrefix, 'Перемешать', 'secondary') : ''}`
  ) + crumbs;

  if (subDirs.size) {
    html += `<div class="folder-grid">` + [...subDirs.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([dir, cnt]) => {
      const nextPath = cleanPrefix ? `${cleanPrefix}/${dir}` : dir;
      return `<button type="button" class="folder-card" data-act="go" data-val="folders/${esc(encodeURIComponent(nextPath))}">${icon('folder')}<span class="label"><b>${esc(dir)}</b><small>${cnt} тр.</small></span></button>`;
    }).join('') + `</div>`;
  }
  if (direct.length) {
    html += heading(`Файлы (${direct.length})`) + tracksHtml(direct, { compact: true });
  }
  if (!subDirs.size && !direct.length) html += empty('Папка пуста');
  return html;
}

async function viewPlaylists(seq) {
  await refreshLists();
  if (seq !== state.serial) return null;
  return heading(`Плейлисты (${state.lists.length})`, btn('new', 'plus', 'Создать плейлист', '', 'Создать', 'primary')) +
    (state.lists.length ? `<div class="grid">${state.lists.map(playlistTile).join('')}</div>` : empty('Создайте первый плейлист'));
}

async function viewPlaylist(id, seq) {
  const [pl, tracksRaw] = await Promise.all([
    nd(`playlist/${id}`),
    nd(`playlist/${id}/tracks`, { params: { _end: 1000 } }),
  ]);
  if (seq !== state.serial) return null;
  const items = (tracksRaw || []).map(normSong);
  state.currentPlaylist = pl;
  state.currentPlaylistTracks = items;
  const isSmart = Boolean(pl.rules);
  const meta = [`${items.length} тр.`, fmtTime(pl.duration), pl.ownerName || '', pl.public ? 'публичный' : 'приватный', isSmart ? 'умный' : ''].filter(Boolean);
  let html = `<div class="feature">
    ${coverHtml('pl-' + pl.id, 'list-music', 480)}
    <section>
      <small>Плейлист</small>
      <h1>${esc(pl.name)}</h1>
      <p class="meta-line">${esc(meta.join(' · '))}</p>
      ${pl.comment ? `<p class="bio">${esc(pl.comment)}</p>` : ''}
      <div class="actions">
        ${items.length ? btn('playAllSongs', 'play', 'Слушать', '', 'Слушать', 'primary') + btn('shuffleAllSongs', 'shuffle', 'Перемешать', '', 'Перемешать', 'secondary') : ''}
        ${btn('plEdit', 'pencil', 'Редактировать', pl.id, 'Изменить', 'secondary')}
        ${btn('plExport', 'file-text', 'Экспорт M3U', pl.id, 'M3U', 'secondary')}
        <a class="secondary" href="${esc(apiUrl('download', { id: pl.id }))}" download>${icon('download')}ZIP</a>
        ${btn('shareModal', 'share-2', 'Поделиться', `playlist:${pl.id}:${pl.name}`, 'Поделиться', 'secondary')}
        ${btn('plDelete', 'trash-2', 'Удалить плейлист', pl.id, '', 'danger')}
      </div>
    </section>
  </div>`;
  return html + (items.length ? tracksHtml(items, { playlistEdit: !isSmart }) : empty('В плейлисте пока нет треков'));
}

async function viewRadios(seq) {
  const list = await nd('radio', { params: { _sort: 'name', _order: 'ASC', _end: 200 } }) || [];
  if (seq !== state.serial) return null;
  state.currentRadios = list;
  let html = heading(`Радио (${list.length})`, btn('radioNew', 'plus', 'Добавить станцию', '', 'Добавить', 'primary'));
  if (!list.length) return html + empty('Добавьте интернет-радиостанцию по ссылке на поток');
  return html + `<div class="data-list">` + list.map((r, j) => `<div class="data-row">
    ${icon('radio')}
    <div class="grow">
      <b>${esc(r.name)}</b>
      <small>${esc(r.streamUrl)}</small>
    </div>
    ${r.homePageUrl ? `<a class="secondary" href="${esc(r.homePageUrl)}" target="_blank" rel="noopener noreferrer">${icon('globe')}</a>` : ''}
    ${btn('radioPlay', 'play', 'Слушать', j, 'Эфир', 'primary')}
    ${btn('radioEdit', 'pencil', 'Изменить', j, '', 'secondary')}
    ${btn('radioDelete', 'trash-2', 'Удалить', r.id, '', 'danger')}
  </div>`).join('') + `</div>`;
}

async function viewShares(seq) {
  const list = await nd('share', { params: { _sort: 'createdAt', _order: 'DESC', _end: 200 } }) || [];
  if (seq !== state.serial) return null;
  state.currentShares = list;
  let html = heading(`Ссылки (${list.length})`);
  if (!list.length) return html + empty('Откройте альбом, трек или плейлист и нажмите «Поделиться»');
  return html + `<div class="data-list">` + list.map((s, j) => {
    const shareUrl = `${location.origin}/share/${s.id}`;
    return `<div class="data-row">
      ${icon('share-2')}
      <div class="grow">
        <b>${esc(s.description || s.contents || s.id)}</b>
        <small>${esc(shareUrl)} · просмотров: ${s.visitCount || 0} · до: ${fmtDate(s.expiresAt)}${s.downloadable ? ' · скачивание' : ''}</small>
      </div>
      ${btn('copyShare', 'copy', 'Скопировать ссылку', shareUrl, '', 'secondary')}
      ${btn('shareEdit', 'pencil', 'Изменить', j, '', 'secondary')}
      ${btn('shareDelete', 'trash-2', 'Удалить', s.id, '', 'danger')}
    </div>`;
  }).join('') + `</div>`;
}

async function viewSearch(query, seq) {
  if (!query) return go('home');
  const data = (await api('search3', { query, songCount: 100, albumCount: 24, artistCount: 12 })).searchResult3 || {};
  if (seq !== state.serial) return null;
  let html = heading(`Поиск: ${query}`);
  if (data.song?.length) html += heading('Треки') + tracksHtml(data.song.map(normSong));
  if (data.album?.length) html += heading('Альбомы') + `<div class="grid">${data.album.map(albumTile).join('')}</div>`;
  if (data.artist?.length) html += heading('Артисты') + `<div class="grid">${data.artist.map(artistTile).join('')}</div>`;
  if (!data.song?.length && !data.album?.length && !data.artist?.length) html += empty('Ничего не найдено');
  return html;
}

const soulApi = (op, body = {}) => api('soulseek/' + op, body, true);
async function soulAdmin() {
  const [cfg, users] = await Promise.all([soulApi('config'), nd('user', {params: {_sort:'userName', _order:'ASC', _end:10000}})]);
  return `<form id="soulConfig">
    <label class="check-row"><input type="checkbox" name="enabled" ${cfg.enabled ? 'checked' : ''}>Включить Soulseek</label>
    <label>Адрес slskd<input name="url" type="url" placeholder="http://slskd:5030" value="${esc(cfg.url)}"></label>
    <label>Ключ API<input name="key" type="password" autocomplete="new-password" placeholder="${cfg.url ? 'Оставьте пустым, чтобы сохранить ключ' : 'Ключ slskd'}"></label>
    <p>Укажите адрес, доступный серверу Groovefold. Ключу нужны права на поиск и загрузку</p>
    <fieldset><legend>Кто может искать и скачивать</legend>
      <p>У администраторов доступ есть всегда</p>
      ${users.filter(u => !u.isAdmin).map(u => `<label class="check-row"><input type="checkbox" name="users" value="${esc(u.id)}" ${cfg.users?.includes(u.id) ? 'checked' : ''}>${esc(u.userName)}</label>`).join('')}
    </fieldset>
    <div><button class="primary" value="save">Сохранить</button>
    <button class="secondary" value="test">Проверить связь</button></div>
    <output></output></form>`;
}

function soulView() {
  return heading('Soulseek', state.user.isAdmin ? btn('soulConfig','settings-2','Подключение','','Подключение','secondary') : '') +
    `<section id="soul">
      <form id="soulSearch"><input name="query" type="search" aria-label="Поиск в Soulseek" placeholder="Исполнитель, альбом или трек" required minlength="2" maxlength="200">
        <button class="primary">Найти</button></form>
      <section id="soulQueue"></section>
      <div class="slTools"><p id="soulStatus" role="status"></p><select hidden id="slFormat" aria-label="Формат"></select></div><div id="soulFiles"></div>
    </section>`;
}

const slPlural = new Intl.PluralRules('ru');
const slTracks = n => n + ' ' + ({one: 'трек', few: 'трека', many: 'треков'})[slPlural.select(n)];
const slFormat = file => file.filename.split('.').pop().toUpperCase();
const slSize = bytes => (bytes / 1048576).toFixed(1) + ' МБ';

function soulRows(files, queued) {
  const groups = new Map();
  const format = $('slFormat').value;
  files.forEach((file, i) => {
    const {peer, filename, size, bitRate, bitDepth, sampleRate, length} = file;
    if (format && format !== slFormat(file)) return;
    const rate = sampleRate && (sampleRate / 1000).toLocaleString('ru');
    const duration = length && Math.floor(length / 60) + ':' + String(length % 60).padStart(2, '0');
    const quality = [bitRate && bitRate + ' кбит/с', bitDepth && bitDepth + ' бит',
      rate && rate + ' кГц', duration].filter(Boolean).join(' · ');
    const parts = filename.split(/[\\/]/);
    const title = parts.pop().replace(/\.[^.]+$/, '');
    const folder = parts.join('/');
    const key = JSON.stringify([peer, folder]);
    const sent = queued.has(JSON.stringify([peer, filename]));
    const download = `<button type="button" data-file="${i}" aria-label="Скачать ${esc(title)}" title="${sent ? 'В очереди' : 'Скачать'}" ${sent ? 'disabled' : ''}>${icon(sent ? 'check' : 'download')}</button>`;
    const name = `<span title="${esc(filename)}">${esc(title)}<small>${esc(quality)}</small></span>`;
    if (!groups.has(key)) groups.set(key, {peer, folder, i, tracks: []});
    groups.get(key).tracks.push(`<div class="slCut">${name}<span>${esc(slFormat(file))}</span><span>${slSize(size)}</span>${download}</div>`);
  });
  return [...groups].map(([key, {peer, folder, i, tracks}]) =>
    `<section class="slGroup" data-group="${esc(key)}">
      <div class="slBand">
        <button type="button" class="slToggle" aria-expanded="true">
          <span title="${esc(folder)}">${esc(folder.split('/').pop() || peer)}
          <small>${esc(peer)} · ${slTracks(tracks.length)}</small></span>
        </button>
        ${folder ? `<button class="secondary" data-folder="${i}">${icon('folder')}Весь альбом</button>` : ''}
      </div>
      <div class="slTracks">${tracks.join('')}</div>
    </section>`).join('');
}

function bindSoul(initialQuery) {
  const form = $('soulConfig');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const fd = new FormData(form);
    const op = e.submitter?.value || 'save';
    const out = form.querySelector('output');
    out.textContent = 'Проверяем настройки…';
    try {
      await soulApi(op, {...Object.fromEntries(fd), users:fd.getAll('users'), enabled:fd.has('enabled')});
      if (op === 'save') {
        form.elements.key.value = '';
        form.elements.key.placeholder = 'Оставьте пустым, чтобы сохранить ключ';
      }
      out.textContent = op === 'save' ? 'Настройки сохранены' : 'slskd отвечает';
    } catch (err) { out.textContent = err.message; }
  };
  const root = $('soul');
  if (!root) return;
  const list = $('soulFiles'), status = $('soulStatus'), queue = $('soulQueue');
  let id, files = [], run = 0, queueTimer;
  const queued = new Set();
  const filter = $('slFormat');
  const count = () => filter.value
    ? files.filter(f => slFormat(f) === filter.value).length + ' из ' + files.length
    : files.length;
  const draw = () => {
    const format = filter.value;
    filter.hidden = !files.length;
    filter.innerHTML = '<option value="">Все форматы</option>' + [...new Set(files.map(slFormat))].sort().map(f => `<option>${esc(f)}</option>`).join('');
    filter.value = format;
    const closed = new Set([...list.querySelectorAll('.slGroup:has([aria-expanded=false])')].map(g => g.dataset.group));
    list.innerHTML = soulRows(files, queued);
    for (const group of list.children) {
      if (closed.has(group.dataset.group)) group.querySelector('.slToggle').setAttribute('aria-expanded', 'false');
    }
  };
  filter.onchange = () => {
    draw();
    status.textContent = status.textContent.split(' · ')[0] + ' · ' + count();
  };
  async function refresh() {
    clearTimeout(queueTimer);
    if (!root.isConnected) return;
    try {
      const jobs = await soulApi('queue');
      queue.innerHTML = jobs.length ? '<h3>Загрузки</h3>' + jobs.map(j => {
        const pct = Math.round(j.percentComplete || 0);
        const label = /Succeeded/.test(j.state) ? 'Готово' : /Errored|Rejected|Cancelled|TimedOut|Aborted/.test(j.state) ? 'Ошибка' : /InProgress/.test(j.state) ? pct + '%' : 'В очереди';
        return `<div><span>${esc(j.filename.split(/[\\/]/).pop())}</span><progress max="100" value="${pct}"></progress>${label}</div>`;
      }).join('') : '';
      if (jobs.some(j => !/Completed/.test(j.state))) queueTimer = setTimeout(refresh, 3000);
    } catch (err) { queue.textContent = err.message; }
  }
  refresh();
  $('soulSearch').onsubmit = async e => {
    e.preventDefault();
    const token = ++run;
    files = [];
    draw();
    status.textContent = 'Ищем в Soulseek…';
    try {
      const search = await soulApi('search', {query:e.target.elements.query.value});
      if (token !== run) return;
      id = search.id;
      queue.textContent = '';
      refresh();
      for (let attempt = 0; attempt < 30 && root.isConnected && token === run; attempt++) {
        const res = await soulApi('results', {id});
        if (token !== run || !root.isConnected) return;
        if (files.length !== res.files.length) {
          files = res.files;
          draw();
        }
        status.textContent = res.done && !files.length ? 'Ничего не найдено. Попробуйте другое название' :
          (res.done ? 'Найдено' : 'Идёт поиск') + ' · ' + count();
        if (res.done) return;
        await new Promise(resolve => setTimeout(resolve, 1200));
      }
      if (token === run) status.textContent = 'Поиск остановлен · ' + count();
    } catch (err) { if (token === run) status.textContent = err.message; }
  };
  if (initialQuery) {
    $('soulSearch').elements.query.value = initialQuery;
    $('soulSearch').requestSubmit();
  }
  list.onclick = safe(async e => {
    const toggle = e.target.closest('.slToggle');
    if (toggle) {
      toggle.setAttribute('aria-expanded', String(toggle.getAttribute('aria-expanded') !== 'true'));
      return;
    }
    const folder = e.target.closest('[data-folder]');
    if (folder) {
      const {peer, filename} = files[folder.dataset.folder];
      const request = {id, peer, filename};
      dialog('Папка альбома', '<p id="slLoading">Запрашиваем список треков…</p>');
      const loading = $('slLoading');
      try {
        const {tracks, token} = await soulApi('folder', request);
        if (!modal.open || !loading.isConnected || !root.isConnected) return;
        const names = Object.keys(tracks).sort((a,b) => a.localeCompare(b, 'ru', {numeric:true}));
        const total = Object.values(tracks).reduce((a,b) => a + b, 0);
        dialog('Папка альбома', `<p class="slPath">${esc(filename.split('\\').slice(-2,-1)[0])} · ${esc(peer)}</p>
          <div class="slAlbum">${names.map(n => `<div><span>${esc(n.split('\\').pop())}</span>${slSize(tracks[n])}</div>`).join('')}</div>
          <button class="primary" id="slBatch">Скачать всё · ${slTracks(names.length)} · ${slSize(total)}</button><p id="slError"></p>`);
        $('slBatch').onclick = async ev => {
          const batch = ev.target;
          batch.disabled = true;
          try {
            await soulApi('download', {...request, token});
            names.forEach(n => queued.add(JSON.stringify([peer,n])));
            if (batch.isConnected) modal.close();
            if (root.isConnected) { draw(); refresh(); }
            notify('Альбом передан в slskd');
          } catch (err) {
            batch.disabled = false;
            if (batch.isConnected) $('slError').textContent = err.message;
          }
        };
      } catch (err) { loading.textContent = err.message; }
      return;
    }
    const button = e.target.closest('[data-file]');
    if (!button) return;
    const {peer, filename} = files[button.dataset.file];
    button.disabled = true;
    try {
      await soulApi('download', {id, peer, filename});
      queued.add(JSON.stringify([peer, filename]));
      button.innerHTML = icon('check');
      button.title = 'В очереди';
      notify('Передано в slskd');
      refresh();
    } catch (err) { button.disabled = false; throw err; }
  });
}

const musicApi = (op, path, extra = {}) => api('music/' + op, {path, ...extra}, true);
const tagLabels = {title:'Название', artist:'Исполнитель', album:'Альбом', albumartist:'Исполнитель альбома', genre:'Жанр', date:'Дата', tracknumber:'Номер трека'};

function trackFileActions(path) {
  const formats = state.config.musicTagFormats;
  if (!state.user?.isAdmin || !formats?.length || !path ||
      path.split('/').some(part => !part || part === '.' || part === '..')) return '';
  const editable = formats.some(ext => path.toLowerCase().endsWith(ext));
  return (editable ? btn('musicTags', 'pencil', 'Изменить теги', path, 'Изменить теги') : '') +
    btn('musicDelete', 'trash-2', 'Удалить файл', path, 'Удалить файл', 'danger');
}

async function musicAdmin() {
  const path = state.musicPath || '';
  const up = path.split('/').slice(0, -1).join('/');
  const header = heading('/' + path, path ? btn('musicOpen', '', 'Вверх', up, 'Вверх', 'secondary') : '');
  try {
    const {entries} = await musicApi('list', path);
    if (!entries.length) return header + empty('Папка пуста');
    return header + '<div class="data-list">' + entries.map(({name, folder, editable}) => {
      const file = path ? path + '/' + name : name;
      return `<div class="data-row"><div class="grow">${folder ? btn('musicOpen', '', 'Открыть папку', file, name, 'secondary') : esc(name)}</div>
        ${editable ? btn('musicTags', 'pencil', 'Изменить теги', file, '', 'secondary') : ''}
        ${btn(folder ? 'musicDeleteFolder' : 'musicDelete', 'trash-2', 'Удалить', file, '', 'danger')}</div>`;
    }).join('') + '</div>';
  } catch (e) { return header + empty(e.message); }
}

async function refreshMusic() {
  try {
    await api('startScan', {}, true);
    notify('Готово. Запущено сканирование');
  } catch { notify('Изменения сохранены. Запустите сканирование вручную'); }
  return route();
}

async function viewAdmin(seq) {
  const tabs = [
    ['users', 'Пользователи'],
    ['files', 'Файлы'],
    ['soulseek', 'Soulseek'],
    ['players', 'Плееры'],
    ['transcoding', 'Транскодирование'],
    ['missing', 'Пропавшие файлы'],
    ['system', 'Система'],
  ];
  let html = heading('Администрирование',
    `${btn('updateUi', 'refresh-cw', 'Обновить интерфейс и перезагрузить страницу', '', 'Обновить UI из GitHub', 'secondary')}${btn('scanQuick', 'refresh-cw', 'Быстрое сканирование', '', 'Скан', 'secondary')}${btn('scanFull', 'hard-drive', 'Полное сканирование', '', 'Полный скан', 'secondary')}`
  );
  html += `<div class="toolbar"><div class="tabs">${tabs.map(([k, l]) => `<button type="button" class="${state.adminTab === k ? 'active' : ''}" data-act="adminTab" data-val="${k}">${l}</button>`).join('')}</div></div>`;

  if (state.adminTab === 'files') return html + await musicAdmin();
  if (state.adminTab === 'soulseek') return html + await soulAdmin();
  if (state.adminTab === 'users') {
    const users = await nd('user', { params: { _sort: 'userName', _order: 'ASC', _end: 200 } }) || [];
    if (seq !== state.serial) return null;
    state._adminUsers = users;
    html += `<div style="margin-bottom:12px">${btn('userNew', 'plus', 'Создать пользователя', '', 'Новый пользователь', 'primary')}</div>`;
    html += `<div class="data-list">` + users.map((u, j) => `<div class="data-row">
      ${icon('user-round')}
      <div class="grow">
        <b>${esc(u.name || u.userName)} ${u.isAdmin ? '<span class="badge accent">админ</span>' : ''}</b>
        <small>${esc(u.userName)}${u.email ? ' · ' + esc(u.email) : ''} · вход: ${fmtDate(u.lastLoginAt)}</small>
      </div>
      ${btn('userEdit', 'pencil', 'Изменить', j, '', 'secondary')}
      ${u.id !== state.user.id ? btn('userDelete', 'trash-2', 'Удалить', u.id, '', 'danger') : ''}
    </div>`).join('') + `</div>`;
  } else if (state.adminTab === 'players') {
    const [players, tc] = await Promise.all([
      nd('player', { params: { _sort: 'lastSeen', _order: 'DESC', _end: 200 } }),
      nd('transcoding'),
    ]);
    if (seq !== state.serial) return null;
    state._adminPlayers = players || [];
    state._transcodings = tc || [];
    html += players?.length ? `<div class="data-list">` + players.map((p, j) => `<div class="data-row">
      ${icon('headphones')}
      <div class="grow">
        <b>${esc(p.name || p.client)}</b>
        <small>${esc(p.userName || '')} · ${esc(p.ip || '')} · ${fmtDate(p.lastSeen)}${p.maxBitRate ? ` · ${p.maxBitRate} кбит/с` : ''}</small>
      </div>
      ${btn('playerEdit', 'sliders-horizontal', 'Настроить', j, '', 'secondary')}
      ${btn('playerDelete', 'trash-2', 'Удалить', p.id, '', 'danger')}
    </div>`).join('') + `</div>` : empty('Плееры не найдены');
  } else if (state.adminTab === 'transcoding') {
    const tc = await nd('transcoding') || [];
    if (seq !== state.serial) return null;
    html += `<div class="data-list">` + tc.map(t => `<div class="data-row">
      ${icon('sliders-horizontal')}
      <div class="grow">
        <b>${esc(t.name)}</b>
        <small>Формат: ${esc(t.targetFormat)} · по умолчанию: ${t.defaultBitRate || 'оригинал'}</small>
      </div>
    </div>`).join('') + `</div>`;
  } else if (state.adminTab === 'missing') {
    const missing = await nd('missing', { params: { _end: 200 } }) || [];
    if (seq !== state.serial) return null;
    if (missing.length) html += `<div style="margin-bottom:12px">${btn('missingPurge', 'trash-2', 'Очистить список', '', 'Удалить все записи', 'danger')}</div>`;
    html += missing.length ? `<div class="data-list">` + missing.map(m => `<div class="data-row">
      ${icon('file-text')}
      <div class="grow"><b>${esc(m.title || m.path)}</b><small>${esc(m.path)}</small></div>
    </div>`).join('') + `</div>` : empty('Пропавших файлов нет');
  } else if (state.adminTab === 'system') {
    const [plugins, libs] = await Promise.all([
      nd('plugin').catch(() => []),
      nd('library').catch(() => []),
    ]);
    if (seq !== state.serial) return null;
    html += heading('Библиотеки') + `<div class="data-list" style="margin-bottom:24px">` + (libs || []).map(l => `<div class="data-row">
      ${icon('hard-drive')}
      <div class="grow"><b>${esc(l.name)}</b><small>${esc(l.path)} · ${l.totalSongs || 0} тр. · ${l.totalAlbums || 0} альб.</small></div>
    </div>`).join('') + `</div>`;
    html += heading('Плагины', btn('pluginRescan', 'refresh-cw', 'Пересканировать плагины', '', 'Обновить', 'secondary')) +
      ((plugins || []).length ? `<div class="data-list">` + plugins.map(p => `<div class="data-row">
        ${icon('plug')}
        <div class="grow"><b>${esc(p.name || p.id)} <span class="badge${p.enabled ? ' accent' : ''}">${p.enabled ? 'включён' : 'выключен'}</span></b><small>${esc(p.version || '')} ${esc(p.manifest?.description || '')}</small></div>
        ${btn('pluginToggle', p.enabled ? 'x' : 'check', p.enabled ? 'Выключить' : 'Включить', `${p.id}:${p.enabled ? 0 : 1}`, p.enabled ? 'Выкл' : 'Вкл', 'secondary')}
      </div>`).join('') + `</div>` : empty('Плагинов нет'));
  }
  return html;
}

// Search debounced input
$('query').oninput = e => {
  const q = e.target.value.trim();
  clearTimeout(state.searchTimer);
  state.searchTimer = setTimeout(() => go(q ? 'find/' + encodeURIComponent(q) : 'home'), 260);
};
$('back').onclick = () => {
  if (history.length > 1 && location.hash && location.hash !== '#home') history.back();
  else go('home');
};

// Delegated filter / sort change listeners
document.addEventListener('change', e => {
  const t = e.target;
  if (t.id === 'albumGenre') { state.albumsState.genreId = t.value; state.albumsState.page = 0; route(); }
  else if (t.id === 'albumSort') { state.albumsState.preset = 'all'; state.albumsState.sort = t.value; state.albumsState.page = 0; route(); }
  else if (t.id === 'songsGenre') { state.songsState.genreId = t.value; state.songsState.page = 0; route(); }
  else if (t.id === 'songsSort') { state.songsState.sort = t.value; state.songsState.page = 0; route(); }
  else if (t.id === 'artistsSort') { state.artistsState.sort = t.value; state.artistsState.page = 0; route(); }
});
let filterTimer;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.id === 'songsFilter') {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => { state.songsState.q = t.value.trim(); state.songsState.page = 0; route(); }, 300);
  } else if (t.id === 'artistsFilter') {
    clearTimeout(filterTimer);
    filterTimer = setTimeout(() => { state.artistsState.q = t.value.trim(); state.artistsState.page = 0; route(); }, 300);
  }
});

// Audio & Playback
function effectiveVolume() {
  const x = current();
  let gainDb = 0;
  if (x && !x.isRadio && state.replayGain !== 'off') {
    const raw = state.replayGain === 'album' ? (x.rgAlbumGain ?? x.rgTrackGain) : x.rgTrackGain;
    if (typeof raw === 'number' && Number.isFinite(raw)) gainDb = raw;
  }
  const factor = gainDb ? Math.pow(10, gainDb / 20) : 1;
  return Math.min(1, Math.max(0, state.baseVolume * factor));
}

function applyVolume() {
  A.volume = effectiveVolume();
  updateVolumeUI();
}

function updateVolumeUI() {
  const pct = Math.round(state.baseVolume * 100);
  $('volume').value = pct;
  setRangePct($('volume'), pct);
  const ico = A.muted || pct === 0 ? 'volume-x' : pct < 35 ? 'volume-1' : 'volume-2';
  $('mute').innerHTML = icon(ico);
}

function renderPlayer() {
  const x = current();
  document.body.classList.toggle('is-playing', !A.paused && Boolean(x));
  $('showAlbum').innerHTML = coverHtml(x?.coverArt || '', x?.isRadio ? 'radio' : 'disc-3', 120) +
    `<span class="label"><b>${esc(x?.title || 'Выберите трек')}</b><small>${esc(x?.isRadio ? 'Радио · эфир' : (x?.artist || ''))}</small></span>`;
  $('fav').hidden = !x || x.isRadio;
  $('trackInfo').hidden = !x || x.isRadio;
  $('fav').classList.toggle('liked', Boolean(x?.starred));
  $('play').innerHTML = icon(A.paused ? 'play' : 'pause');
  $('shuffle').classList.toggle('active', state.shuffled);
  $('repeat').classList.toggle('active', Boolean(state.repeat));
  $('repeat').innerHTML = icon(state.repeat === 2 ? 'repeat-1' : 'repeat');
  $('queueBtn').classList.toggle('active', state.drawerOpen && state.drawerTab === 'queue');
  $('lyricsBtn').classList.toggle('active', state.drawerOpen && state.drawerTab === 'lyrics');

  const isLive = Boolean(x?.isRadio);
  $('elapsed').hidden = isLive;
  $('duration').hidden = isLive;
  $('seek').hidden = isLive;
  $('liveBadge').hidden = !isLive;

  for (const el of main.querySelectorAll('.track')) {
    const s = state.songs[Number(el.dataset.index)];
    const isCur = Boolean(x && !x.isRadio && s?.id === x.id);
    el.classList.toggle('current', isCur);
    const idxEl = el.querySelector('.idx');
    if (idxEl) idxEl.innerHTML = isCur ? eqHtml() : (el.dataset.num || String(Number(el.dataset.index) + 1));
    const heart = el.querySelector('[data-act=star]');
    if (heart && s) heart.classList.toggle('liked', Boolean(s.starred));
  }
  if (state.drawerOpen && state.drawerTab === 'queue') renderQueueDrawer();
}

function clock() {
  const x = current();
  if (x?.isRadio) return;
  const end = Number.isFinite(A.duration) && A.duration > 0 ? A.duration : (x?.duration || 0);
  $('elapsed').textContent = fmtTime(A.currentTime);
  $('duration').textContent = fmtTime(end);
  const pct = end ? (A.currentTime / end) * 100 : 0;
  $('seek').value = Math.round(pct * 10);
  setRangePct($('seek'), pct);

  if (x && !state.played && end && A.currentTime >= Math.min(240, end / 2)) {
    state.played = true;
    api('scrobble', { id: x.id, submission: true }, true).catch(() => {});
  }
  if (state.drawerOpen && state.drawerTab === 'lyrics' && state.lyrics.length) {
    highlightLyric(A.currentTime);
  }
}

function streamParams(id, rate) {
  if (rate === 'raw') return { id, format: 'raw' };
  if (rate.startsWith('opus-')) return { id, format: 'opus', maxBitRate: rate.slice(5) };
  return { id, format: 'mp3', maxBitRate: rate };
}

function play(i, forceRate = null) {
  const x = state.queue[i];
  if (!x) return;
  state.at = i;
  state.played = false;
  state.fallbackTried = Boolean(forceRate);
  state.activeLyricIdx = -1;

  if (x.isRadio) {
    A.src = x.streamUrl;
  } else {
    const rate = forceRate || state.rate || 'raw';
    A.src = apiUrl('stream', streamParams(x.id, rate));
    api('scrobble', { id: x.id, submission: false }, true).catch(() => {});
  }
  applyVolume();
  A.play().catch(e => {
    if (e.name !== 'AbortError') notify('Не удалось воспроизвести');
  });

  if ('mediaSession' in navigator) {
    const artwork = x.coverArt ? [{ src: coverUrl(x.coverArt, 480), sizes: '480x480', type: 'image/jpeg' }] : [];
    navigator.mediaSession.metadata = new MediaMetadata({
      title: x.title,
      artist: x.isRadio ? 'Радио' : x.artist,
      album: x.album || '',
      artwork,
    });
  }
  renderPlayer();
  clock();
  scheduleQueueSave();
  if (state.drawerOpen && state.drawerTab === 'lyrics' && !x.isRadio) loadLyrics(x);
}

function startQueue(items, i = 0) {
  state.queue = items.map(normSong).filter(Boolean);
  play(i);
}

function shuffleArray(arr) {
  const copy = arr.slice();
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function next(ended = false) {
  if (!state.queue.length) return;
  if (ended && state.repeat === 2) return play(state.at);
  if (state.shuffled && state.queue.length > 1) {
    return play((state.at + 1 + Math.floor(Math.random() * (state.queue.length - 1))) % state.queue.length);
  }
  if (ended && !state.repeat && state.at === state.queue.length - 1) return renderPlayer();
  play((state.at + 1) % state.queue.length);
}

function prev() {
  const x = current();
  if (!x) return;
  if (!x.isRadio && A.currentTime > 4) { A.currentTime = 0; clock(); return; }
  play(Math.max(0, state.at - 1));
}

function togglePlay() {
  const x = current();
  if (!x) {
    if (state.songs.length) startQueue(state.songs, 0);
    else safe(async () => {
      const r = await api('getRandomSongs', { size: 30 });
      const list = r.randomSongs?.song || [];
      if (list.length) startQueue(list, 0);
    })();
    return;
  }
  if (A.paused) A.play().catch(() => notify('Не удалось воспроизвести'));
  else A.pause();
}

function seekBy(delta) {
  const x = current();
  if (!x || x.isRadio || !Number.isFinite(A.duration)) return;
  A.currentTime = Math.min(A.duration, Math.max(0, A.currentTime + delta));
  clock();
}

function setVolumePct(pct) {
  const clamped = Math.min(100, Math.max(0, Math.round(pct)));
  state.baseVolume = clamped / 100;
  prefSet('gfVolume', clamped);
  A.muted = false;
  applyVolume();
}

A.onended = () => next(true);
A.onplay = A.onpause = renderPlayer;
A.ontimeupdate = A.onloadedmetadata = clock;
A.onvolumechange = updateVolumeUI;
A.onerror = () => {
  if (!A.getAttribute('src')) return;
  const x = current();
  if (x && !x.isRadio && state.rate === 'raw' && !state.fallbackTried) {
    notify('Оригинал не воспроизвёлся, пробую MP3 320');
    play(state.at, '320');
    return;
  }
  notify('Аудио недоступно');
};

$('next').onclick = () => next();
$('prev').onclick = prev;
$('play').onclick = togglePlay;
$('shuffle').onclick = () => { state.shuffled = !state.shuffled; prefSet('gfShuffle', state.shuffled ? '1' : '0'); renderPlayer(); };
$('repeat').onclick = () => { state.repeat = (state.repeat + 1) % 3; prefSet('gfRepeat', state.repeat); renderPlayer(); };
$('seek').oninput = e => {
  const x = current();
  if (x?.isRadio || !Number.isFinite(A.duration)) return;
  A.currentTime = (A.duration * Number(e.target.value)) / 1000;
  setRangePct($('seek'), Number(e.target.value) / 10);
};
$('volume').oninput = e => setVolumePct(Number(e.target.value));
$('mute').onclick = () => { A.muted = !A.muted; updateVolumeUI(); };
$('showAlbum').onclick = () => {
  const x = current();
  if (x?.isRadio) go('radios');
  else if (x?.albumId) go('album/' + x.albumId);
};
$('fav').onclick = safe(() => toggleStar(current()));
$('trackInfo').onclick = safe(() => { const x = current(); if (x && !x.isRadio) openInspector(x); });

async function toggleStar(x) {
  if (!x || x.isRadio) return;
  const add = !x.starred;
  await api(add ? 'star' : 'unstar', { id: x.id }, true);
  for (const s of [...state.songs, ...state.queue]) if (s.id === x.id) s.starred = add;
  renderPlayer();
  if (location.hash === '#likes') route();
}

// Drawer: Queue & Lyrics
function setDrawer(open, tab = state.drawerTab) {
  state.drawerOpen = open;
  state.drawerTab = tab;
  $('drawer').hidden = !open;
  $('app').classList.toggle('drawer-open', open);
  document.querySelectorAll('[data-drawer-tab]').forEach(b => {
    b.setAttribute('aria-selected', String(b.dataset.drawerTab === tab));
  });
  renderPlayer();
  if (open) renderDrawer();
}

function renderDrawer() {
  if (state.drawerTab === 'queue') renderQueueDrawer();
  else renderLyricsDrawer();
}

function renderQueueDrawer() {
  const body = $('drawerBody');
  if (!state.queue.length) {
    body.innerHTML = empty('Очередь пуста');
    return;
  }
  const acts = `<div class="drawer-actions">
    ${btn('qShuffle', 'shuffle', 'Перемешать', '', 'Перемешать', 'secondary')}
    ${btn('qSaveList', 'list-plus', 'Сохранить как плейлист', '', 'В плейлист', 'secondary')}
    ${btn('qClear', 'trash-2', 'Очистить', '', '', 'danger')}
  </div>`;
  body.innerHTML = acts + state.queue.map((x, j) => `<div class="q-item${j === state.at ? ' current' : ''}">
    <button type="button" class="song" data-act="jump" data-val="${j}">${coverHtml(x.coverArt, x.isRadio ? 'radio' : 'music-2', 120)}<span class="label"><b>${esc(x.title)}</b><small>${esc(x.artist)}</small></span></button>
    ${btn('qMove', 'arrow-up', 'Вверх', `${j}:-1`)}
    ${btn('qMove', 'arrow-down', 'Вниз', `${j}:1`)}
    ${btn('qRemove', 'x', 'Удалить', j)}
  </div>`).join('');
}

function parseLrcText(raw) {
  const lines = [];
  for (const line of String(raw).split('\n')) {
    const m = line.match(/^\[(\d+):(\d+(?:\.\d+)?)\]\s*(.*)$/);
    if (m) lines.push({ start: (Number(m[1]) * 60 + Number(m[2])) * 1000, value: m[3] });
  }
  return lines;
}

async function loadLyrics(x) {
  if (!x || x.isRadio) { state.lyrics = []; state.lyricsPlain = ''; state.lyricsForId = ''; renderLyricsDrawer(); return; }
  if (state.lyricsForId === x.id) return renderLyricsDrawer();
  state.lyricsForId = x.id;
  state.lyrics = [];
  state.lyricsPlain = '';
  $('drawerBody').innerHTML = empty('Загрузка текста…');
  try {
    const res = await api('getLyricsBySongId', { id: x.id });
    const list = res?.lyricsList?.structuredLyrics || [];
    if (list.length) {
      const sl = list[0];
      if (sl.synced && sl.line?.length) {
        state.lyrics = sl.line.filter(l => l.value !== undefined);
      } else if (sl.line?.length) {
        state.lyricsPlain = sl.line.map(l => l.value).join('\n');
      }
    }
    if (!state.lyrics.length && !state.lyricsPlain && x.lyrics) {
      try {
        const parsed = JSON.parse(x.lyrics);
        if (Array.isArray(parsed) && parsed.length) {
          const item = parsed[0];
          if (item.synced && Array.isArray(item.line)) state.lyrics = item.line;
          else if (Array.isArray(item.line)) state.lyricsPlain = item.line.map(l => l.value).join('\n');
        }
      } catch {
        const lrc = parseLrcText(x.lyrics);
        if (lrc.length) state.lyrics = lrc;
        else state.lyricsPlain = x.lyrics;
      }
    }
  } catch {}
  if (state.drawerOpen && state.drawerTab === 'lyrics' && state.lyricsForId === x.id) renderLyricsDrawer();
}

function renderLyricsDrawer() {
  const x = current();
  const body = $('drawerBody');
  if (!x || x.isRadio) { body.innerHTML = empty('Выберите трек'); return; }
  if (state.lyricsForId !== x.id) { loadLyrics(x); return; }
  if (state.lyrics.length) {
    body.innerHTML = `<div class="lyrics-wrap">` + state.lyrics.map((l, j) =>
      `<button type="button" class="lyric-line" data-act="seekMs" data-val="${Number(l.start) || 0}" data-lidx="${j}">${esc(l.value || '♪')}</button>`
    ).join('') + `</div>`;
    highlightLyric(A.currentTime);
  } else if (state.lyricsPlain) {
    body.innerHTML = `<div class="lyric-plain">${esc(state.lyricsPlain)}</div>`;
  } else {
    body.innerHTML = empty('Текст для этого трека не найден');
  }
}

function highlightLyric(sec) {
  const ms = sec * 1000;
  let active = -1;
  for (let i = 0; i < state.lyrics.length; i++) {
    if ((Number(state.lyrics[i].start) || 0) <= ms) active = i;
    else break;
  }
  if (active === state.activeLyricIdx) return;
  state.activeLyricIdx = active;
  const wrap = $('drawerBody');
  wrap.querySelectorAll('.lyric-line').forEach((el, j) => {
    const on = j === active;
    el.classList.toggle('active', on);
    if (on) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

$('queueBtn').onclick = () => setDrawer(!(state.drawerOpen && state.drawerTab === 'queue'), 'queue');
$('lyricsBtn').onclick = () => setDrawer(!(state.drawerOpen && state.drawerTab === 'lyrics'), 'lyrics');
$('closeDrawer').onclick = () => setDrawer(false);
document.querySelectorAll('[data-drawer-tab]').forEach(b => {
  b.onclick = () => setDrawer(true, b.dataset.drawerTab);
});

// Dialog Helpers
function dialog(title, html) {
  modal.innerHTML = heading(title, btn('close', 'x', 'Закрыть')) + html;
  if (!modal.open) modal.showModal();
}
modal.onclick = e => { if (e.target === modal) modal.close(); };

function openShortcuts() {
  const list = [
    ['Пробел / K', 'Пауза / Старт'],
    ['← / J', 'Назад 10 с'],
    ['→ / L', 'Вперёд 10 с'],
    ['Shift + ← / →', 'Назад / Вперёд 30 с'],
    ['N / ]', 'Следующий трек'],
    ['P / [', 'Предыдущий трек'],
    ['↑ / ↓', 'Громкость ±5%'],
    ['M', 'Без звука'],
    ['0–9', 'Переход на 0–90%'],
    ['S', 'Перемешивание'],
    ['R', 'Режим повтора'],
    ['F', 'Избранное'],
    ['Q', 'Очередь'],
    ['T', 'Текст песни'],
    ['/', 'Поиск'],
    ['?', 'Эта справка'],
    ['Esc', 'Закрыть панель'],
  ];
  dialog('Горячие клавиши', `<p style="margin-bottom:12px">Работают на русской и английской раскладках</p><div class="keys-grid">` +
    list.map(([k, v]) => `<div class="key-row"><span>${esc(v)}</span><kbd>${esc(k)}</kbd></div>`).join('') + `</div>`);
}
$('keysBtn').onclick = openShortcuts;

async function openInspector(s) {
  const kv = [
    ['Название', s.title],
    ['Артист', s.artist],
    ['Альбом', s.album],
    ['Год', s.year || '—'],
    ['Жанр', s.genre || '—'],
    ['Формат', [s.suffix?.toUpperCase(), s.bitRate ? s.bitRate + ' кбит/с' : '', s.sampleRate ? s.sampleRate + ' Гц' : '', s.bitDepth ? s.bitDepth + ' бит' : ''].filter(Boolean).join(' · ') || '—'],
    ['Каналы', s.channels || '—'],
    ['Длительность', fmtTime(s.duration)],
    ['Размер', fmtBytes(s.size) || '—'],
    ['Прослушиваний', s.playCount || 0],
    ['ReplayGain', [s.rgTrackGain != null ? `трек ${s.rgTrackGain} дБ` : '', s.rgAlbumGain != null ? `альбом ${s.rgAlbumGain} дБ` : ''].filter(Boolean).join(' · ') || '—'],
    ['Путь', s.path || '—'],
  ];
  let html = `<dl class="kv-grid">${kv.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join('')}</dl>`;
  if (state.user?.isAdmin) {
    html += `<div id="rawInspect" style="margin-top:16px">${btn('loadInspect', 'info', 'Показать сырые теги', s.id, 'Сырые теги (админ)', 'secondary')}</div>`;
  }
  dialog('Информация о треке', html);
}

async function openActivity() {
  const [np, sc] = await Promise.all([api('getNowPlaying'), api('getScanStatus')]);
  const st = sc?.scanStatus || {};
  const entries = np?.nowPlaying?.entry || [];
  let html = `<p style="margin-bottom:12px">Сканирование: <b>${st.scanning ? 'выполняется…' : 'завершено'}</b> · треков: ${st.count ?? '—'} · папок: ${st.folderCount ?? '—'}</p>`;
  if (state.user?.isAdmin) {
    html += `<div class="head-actions" style="margin-bottom:16px">
      ${btn('scanQuick', 'refresh-cw', 'Быстрое сканирование', '', 'Быстрый скан', 'secondary')}
      ${btn('scanFull', 'hard-drive', 'Полное сканирование', '', 'Полный скан', 'secondary')}
    </div>`;
  }
  html += `<h3 style="margin-bottom:8px">Сейчас слушают</h3>`;
  state.nowPlaying = entries;
  updateLiveIndicators(entries, Boolean(st.scanning));
  html += entries.length ? liveCardsHtml(entries, false) : empty('Сейчас никто не слушает');
  dialog('Активность', html);
}
$('activityBtn').onclick = safe(openActivity);

async function openShareModal(resourceType, resourceId, label) {
  dialog('Поделиться', `<form id="shareForm">
    <p>${esc(label)}</p>
    <label>Описание<input name="description" value="${esc(label)}" maxlength="200"></label>
    <label>Срок действия (необязательно)<input name="expires" type="date"></label>
    <label class="check-row"><input type="checkbox" name="downloadable">Разрешить скачивание</label>
    <div id="shareResult" style="margin-top:12px"></div>
    <div style="margin-top:16px"><button type="submit" class="primary">Создать ссылку</button></div>
  </form>`);
  $('shareForm').onsubmit = safe(async ev => {
    ev.preventDefault();
    const fd = new FormData(ev.target);
    const body = {
      resourceIds: resourceId,
      resourceType,
      description: String(fd.get('description') || '').trim(),
      downloadable: fd.get('downloadable') === 'on',
    };
    const exp = String(fd.get('expires') || '').trim();
    if (exp) body.expires = new Date(exp + 'T23:59:59Z').toISOString();
    const res = await nd('share', { method: 'POST', body });
    const url = `${location.origin}/share/${res.id}`;
    $('shareResult').innerHTML = `<div class="data-row" style="border:1px solid var(--line);border-radius:8px">
      <div class="grow"><small>${esc(url)}</small></div>
      ${btn('copyShare', 'copy', 'Скопировать', url, 'Копировать', 'secondary')}
    </div>`;
    notify('Ссылка создана');
  });
}

async function openMyPlayers() {
  const [players, tc] = await Promise.all([
    nd('player', { params: { _sort: 'lastSeen', _order: 'DESC', _end: 100 } }),
    nd('transcoding'),
  ]);
  state._adminPlayers = players || [];
  state._transcodings = tc || [];
  dialog('Мои плееры', (players || []).length ? `<div class="data-list">` + players.map((p, j) => `<div class="data-row">
    ${icon('headphones')}
    <div class="grow"><b>${esc(p.name || p.client)}</b><small>${fmtDate(p.lastSeen)}${p.maxBitRate ? ` · ${p.maxBitRate} кбит/с` : ''}</small></div>
    ${btn('playerEdit', 'sliders-horizontal', 'Настроить', j, '', 'secondary')}
  </div>`).join('') + `</div>` : empty('Плееры не найдены'));
}

async function openIntegrations() {
  const [lfm, lb] = await Promise.all([
    nd('lastfm/link').catch(() => null),
    nd('listenbrainz/link').catch(() => null),
  ]);
  let html = `<h3 style="margin-bottom:8px">Last.fm</h3>`;
  if (lfm?.status) html += `<p>Подключён ${lfm.username ? esc(lfm.username) : ''}</p>${btn('lfmUnlink', 'x', 'Отключить Last.fm', '', 'Отключить', 'danger')}`;
  else html += `<p>${lfm?.apiKey ? 'Нажмите, чтобы привязать Last.fm' : 'Last.fm не настроен на сервере'}</p>`;
  html += `<h3 style="margin:20px 0 8px">ListenBrainz</h3>`;
  if (lb?.status) {
    html += `<p>Подключён</p><div style="margin-top:8px">${btn('lbUnlink', 'x', 'Отключить ListenBrainz', '', 'Отключить', 'danger')}</div>`;
  } else {
    html += `<form id="lbForm"><label>Токен ListenBrainz<input name="token" required maxlength="200" placeholder="UUID токен"></label><div style="margin-top:12px"><button type="submit" class="primary">Подключить</button></div></form>`;
  }
  dialog('Скробблинг', html);
  const f = $('lbForm');
  if (f) f.onsubmit = safe(async ev => {
    ev.preventDefault();
    const token = String(new FormData(ev.target).get('token') || '').trim();
    await nd('listenbrainz/link', { method: 'PUT', body: { token } });
    notify('ListenBrainz подключён');
    openIntegrations();
  });
}

$('settings').onclick = () => {
  dialog('Настройки', `
    <p>Оформление</p>
    <div class="switch" role="group" aria-label="Оформление"></div>
    <label>Качество со следующего трека
      <select id="rateSel">
        <option value="raw">Оригинал</option>
        <option value="opus-256">Opus · 256 кбит/с</option>
        <option value="opus-192">Opus · 192 кбит/с</option>
        <option value="opus-128">Opus · 128 кбит/с</option>
        <option value="opus-96">Opus · 96 кбит/с</option>
        <option value="320">MP3 · 320 кбит/с</option>
        <option value="192">MP3 · 192 кбит/с</option>
        <option value="128">MP3 · 128 кбит/с</option>
      </select>
    </label>
    <label>ReplayGain
      <select id="rgSel">
        <option value="off">Выключен</option>
        <option value="track">По треку</option>
        <option value="album">По альбому</option>
      </select>
    </label>
    <label>Повтор
      <select id="repeatSel">
        <option value="0">Выключен</option>
        <option value="1">Вся очередь</option>
        <option value="2">Один трек</option>
      </select>
    </label>
    <label class="check-row"><input type="checkbox" id="qSyncChk"${state.queueSync ? ' checked' : ''}>Синхронизировать очередь с Navidrome</label>
    <div class="modal-list" style="margin-top:16px">
      ${btn('myPlayers', 'headphones', 'Мои плееры', '', 'Мои плееры')}
      ${btn('integrations', 'activity', 'Last.fm и ListenBrainz', '', 'Скробблинг')}
      ${btn('shortcuts', 'keyboard', 'Горячие клавиши', '', 'Горячие клавиши (?)')}
      ${state.config.uploadUrl ? `<a href="${esc(state.config.uploadUrl)}" target="_blank" rel="noopener noreferrer">${icon('upload')}Загрузить музыку</a>` : ''}
      <a href="${esc(state.config.classicUrl || '/app/')}">${icon('arrow-up-right')}Классический Navidrome</a>
      ${btn('logout', 'log-out', 'Выйти', '', 'Выйти · ' + (state.user?.username || ''))}
    </div>
    <p class="made-by">Made with <span class="made-heart">&lt;3</span> by <a href="https://github.com/p0lymatic" target="_blank" rel="noopener noreferrer">p0lymatic</a></p>
  `);
  applyTheme(prefGet('gfTheme', 'polyTheme', 'spotify'));
  $('rateSel').value = state.rate;
  $('rateSel').onchange = e => { state.rate = e.target.value; prefSet('gfRate', state.rate); };
  $('rgSel').value = state.replayGain;
  $('rgSel').onchange = e => { state.replayGain = e.target.value; prefSet('gfReplayGain', state.replayGain); applyVolume(); };
  $('repeatSel').value = String(state.repeat);
  $('repeatSel').onchange = e => { state.repeat = Number(e.target.value); prefSet('gfRepeat', state.repeat); renderPlayer(); };
  $('qSyncChk').onchange = e => { state.queueSync = e.target.checked; prefSet('gfQueueSync', state.queueSync ? '1' : '0'); };
};

// Click action dispatcher
document.addEventListener('click', safe(async e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  if (b.classList.contains('quick-play') || b.closest('.quick-play')) e.stopPropagation();
  const { act, val } = b.dataset;
  const s = state.songs[Number(val)];

  if (act === 'mode') return applyTheme(document.documentElement.dataset.theme,
    document.documentElement.dataset.mode === 'light' ? 'dark' : 'light');
  if (act === 'theme') return applyTheme(val);
  if (act === 'go') return go(val);
  if (act === 'refreshLive') return checkActivityDot();
  if (act === 'playNowItem') {
    const entry = state.nowPlaying.find(x => x.id === val);
    return playBySongId(val, entry?.albumId || '');
  }
  if (act === 'followUser') {
    if (modal.open) modal.close();
    return setFollowUser(val);
  }
  if (act === 'retry') return route();
  if (act === 'close') return modal.close();
  if (act === 'shortcuts') return openShortcuts();
  if (act === 'myPlayers') return openMyPlayers();
  if (act === 'integrations') return openIntegrations();
  if (act === 'lightbox') {
    $('lightboxImg').src = coverUrl(val, 1000);
    $('lightbox').hidden = false;
    return;
  }
  if (act === 'logout') {
    await api('logout', {}, true);
    signedOut();
    history.replaceState(null, '', location.pathname);
    return;
  }
  if (act === 'song') return startQueue(state.songs, Number(val));
  if (act === 'jump') return play(Number(val));
  if (act === 'playAllSongs') return state.songs.length ? startQueue(state.songs, 0) : null;
  if (act === 'shuffleAllSongs') return state.songs.length ? startQueue(shuffleArray(state.songs), 0) : null;
  if (act === 'queueAlbum') {
    state.queue = state.queue.concat(state.songs);
    if (state.at < 0 && state.queue.length) play(0);
    scheduleQueueSave();
    notify('Альбом добавлен в очередь');
    return;
  }
  if (act === 'albumPlay' || act === 'albumShuffle') {
    const raw = await nd('song', { params: { album_id: val, _sort: 'album', _order: 'ASC', _end: 500 } });
    const songs = sortAlbumTracks((raw || []).map(normSong));
    if (songs.length) startQueue(act === 'albumShuffle' ? shuffleArray(songs) : songs, 0);
    return;
  }
  if (act === 'artistPlay' || act === 'artistShuffle') {
    const raw = await nd('song', { params: { artist_id: val, _sort: 'album', _order: 'ASC', _end: 500 } });
    const songs = sortArtistTracks((raw || []).map(normSong));
    if (songs.length) startQueue(act === 'artistShuffle' ? shuffleArray(songs) : songs, 0);
    return;
  }
  if (act === 'artistRadio') {
    const res = await api('getSimilarSongs2', { id: val, count: 30 });
    const list = res?.similarSongs2?.song || [];
    if (list.length) startQueue(list, 0);
    else notify('Похожих треков не найдено');
    return;
  }
  if (act === 'playlistPlay') {
    const tracks = await nd(`playlist/${val}/tracks`, { params: { _end: 1000 } });
    if (tracks?.length) startQueue(tracks, 0);
    return;
  }
  if (act === 'albumView') {
    state.albumView = state.albumView === 'grid' ? 'list' : 'grid';
    prefSet('gfAlbumView', state.albumView);
    return route();
  }
  if (act === 'albumPreset') { state.albumsState.preset = val; state.albumsState.page = 0; return route(); }
  if (act === 'albumOrder') { state.albumsState.order = state.albumsState.order === 'ASC' ? 'DESC' : 'ASC'; return route(); }
  if (act === 'albumPage') { state.albumsState.page = Math.max(0, Number(val)); return route(); }
  if (act === 'songsStarred') { state.songsState.starred = !state.songsState.starred; state.songsState.page = 0; return route(); }
  if (act === 'songsOrder') { state.songsState.order = state.songsState.order === 'ASC' ? 'DESC' : 'ASC'; return route(); }
  if (act === 'songsPage') { state.songsState.page = Math.max(0, Number(val)); return route(); }
  if (act === 'artistsStarred') { state.artistsState.starred = !state.artistsState.starred; state.artistsState.page = 0; return route(); }
  if (act === 'artistsOrder') { state.artistsState.order = state.artistsState.order === 'ASC' ? 'DESC' : 'ASC'; return route(); }
  if (act === 'artistsPage') { state.artistsState.page = Math.max(0, Number(val)); return route(); }
  if (act === 'likesTab') { state.likesTab = val; return route(); }
  if (act === 'soulConfig') { state.adminTab = 'soulseek'; return go('admin'); }
  if (act === 'musicOpen') { state.musicPath = val; return route(); }
  if (act === 'musicDelete' || act === 'musicDeleteFolder') {
    const folder = act === 'musicDeleteFolder';
    if (!confirm(`Удалить ${folder ? 'папку со всем содержимым' : 'файл'} без возможности восстановления?\n/${val}`)) return;
    await musicApi('delete', val, {folder});
    if (modal.open) modal.close();
    return refreshMusic();
  }
  if (act === 'musicTags') {
    const {tags, version} = await musicApi('tags', val);
    dialog('Изменить теги', `<form id="musicForm"><small>${esc(val)}</small>
      ${Object.entries(tagLabels).map(([key, label]) => `<label>${label}<input name="${key}" maxlength="1024" value="${esc(tags[key])}"></label>`).join('')}
      <button class="primary" type="submit">Сохранить</button></form>`);
    $('musicForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const changes = Object.fromEntries([...new FormData(ev.target)].filter(([k,v]) => tags[k] !== v));
      if (!Object.keys(changes).length) return modal.close();
      await musicApi('save', val, {version, tags: changes});
      modal.close();
      return refreshMusic();
    });
    return;
  }
  if (act === 'updateUi') {
    b.disabled = true;
    const label = b.innerHTML;
    b.textContent = 'Загрузка…';
    let stage = 'Проверка конфигурации · GET api/config';
    const started = Date.now();
    try {
      const config = await api('config');
      if (config.uiUpdate === false) return notify('Для обновления UI включите SERVE_STATIC=1 на сервере');
      if (!config.uiUpdate) return notify('Сначала обновите сервер Groovefold. Эта версия не поддерживает обновление UI');
      stage = 'Обновление UI · POST api/admin/ui';
      await api('admin/ui', {}, true);
      location.reload();
    } catch (err) {
      const elapsed = ((Date.now() - started) / 1000).toFixed(1);
      const message = err instanceof TypeError ? 'Ошибка сети: ' + err.message : err.message;
      dialog('Не удалось обновить интерфейс',
        `<p>${esc(stage)}</p><p style="white-space:pre-wrap;overflow-wrap:anywhere;user-select:text">${esc(message)}</p><small>${elapsed} с · ${new Date().toISOString()}</small>`);
    } finally {
      b.disabled = false;
      b.innerHTML = label;
    }
    return;
  }
  if (act === 'adminTab') { state.adminTab = val; return route(); }
  if (act === 'refreshFolders') { state.folderSongs = null; return route(); }
  if (act === 'playFolder' || act === 'shuffleFolder') {
    const all = await ensureFolderSongs();
    const list = val ? all.filter(t => (t.path || '').startsWith(val + '/')) : all;
    if (list.length) startQueue(act === 'shuffleFolder' ? shuffleArray(list) : list, 0);
    return;
  }
  if (act === 'star') return toggleStar(s);
  if (act === 'starAlbum' && state.currentAlbum) {
    const add = !state.currentAlbum.starred;
    await api(add ? 'star' : 'unstar', { albumId: val }, true);
    state.currentAlbum.starred = add;
    b.classList.toggle('liked', add);
    return;
  }
  if (act === 'starArtist' && state.currentArtist) {
    const add = !state.currentArtist.starred;
    await api(add ? 'star' : 'unstar', { artistId: val }, true);
    state.currentArtist.starred = add;
    b.classList.toggle('liked', add);
    return;
  }
  if (act === 'rate') {
    const [kind, id, nStr] = val.split(':');
    const n = Number(nStr);
    const prevEl = b.closest('.stars');
    const curCount = prevEl ? prevEl.querySelectorAll('.filled').length : 0;
    const nextRating = curCount === n ? 0 : n;
    await api('setRating', { id, rating: nextRating }, true);
    if (prevEl) prevEl.querySelectorAll('button').forEach((sb, idx) => sb.classList.toggle('filled', idx < nextRating));
    if (kind === 'song') for (const t of [...state.songs, ...state.queue]) if (t.id === id) t.rating = nextRating;
    return;
  }
  if (act === 'more' && s) {
    dialog(s.title, `<div class="modal-list">
      ${btn('insert', 'list-start', 'Слушать следующим', val, 'Слушать следующим')}
      ${btn('append', 'list-end', 'Добавить в очередь', val, 'Добавить в очередь')}
      ${btn('addToPl', 'list-plus', 'В плейлист', val, 'В плейлист')}
      ${btn('inspect', 'info', 'Информация о треке', val, 'Информация о треке')}
      ${btn('shareModal', 'share-2', 'Поделиться', `song:${s.id}:${s.title}`, 'Поделиться')}
      <a href="${esc(apiUrl('download', { id: s.id }))}" download>${icon('download')}Скачать файл</a>
      ${trackFileActions(s.path)}
      ${s.artistId ? btn('go', 'mic-2', 'К артисту', 'artist/' + s.artistId, s.artist) : ''}
      ${s.albumId ? btn('go', 'disc-3', 'К альбому', 'album/' + s.albumId, s.album) : ''}
    </div>`);
    return;
  }
  if (act === 'inspect' && s) return openInspector(s);
  if (act === 'loadInspect') {
    const data = await nd('inspect', { params: { id: val } });
    $('rawInspect').innerHTML = `<pre class="raw-tags">${esc(JSON.stringify(data, null, 2))}</pre>`;
    return;
  }
  if (act === 'append' && s) {
    modal.close();
    state.queue = [...state.queue, s];
    if (state.at < 0) play(0);
    scheduleQueueSave();
    notify('Добавлено в очередь');
    if (state.drawerOpen && state.drawerTab === 'queue') renderQueueDrawer();
    return;
  }
  if (act === 'insert' && s) {
    modal.close();
    const copy = state.queue.slice();
    copy.splice(state.at + 1, 0, s);
    state.queue = copy;
    if (state.at < 0) play(0);
    scheduleQueueSave();
    notify('Будет следующим');
    if (state.drawerOpen && state.drawerTab === 'queue') renderQueueDrawer();
    return;
  }
  if (act === 'addToPl' && s) {
    await refreshLists();
    return dialog('В плейлист', `<div class="modal-list">` +
      btn('new', 'plus', 'Новый плейлист', s.id, 'Новый плейлист') +
      state.lists.filter(x => !x.rules).map(x => btn('toList', 'list-music', x.name, `${x.id}:${s.id}`, x.name)).join('') +
      `</div>`);
  }
  if (act === 'toList') {
    const [pid, sid] = val.split(':');
    await nd(`playlist/${pid}/tracks`, { method: 'POST', body: { ids: [sid] } });
    modal.close();
    notify('Добавлено в плейлист');
    return refreshLists();
  }
  if (act === 'new') {
    dialog('Новый плейлист', `<form id="newPlForm">
      <label>Название<input name="name" required maxlength="120"></label>
      <label>Описание<textarea name="comment" maxlength="500"></textarea></label>
      <label class="check-row"><input type="checkbox" name="public">Публичный</label>
      <div style="margin-top:16px"><button type="submit" class="primary">Создать</button></div>
    </form>`);
    $('newPlForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const pl = await nd('playlist', {
        method: 'POST',
        body: { name: String(fd.get('name')).trim(), comment: String(fd.get('comment') || '').trim(), public: fd.get('public') === 'on' }
      });
      if (val) await nd(`playlist/${pl.id}/tracks`, { method: 'POST', body: { ids: [val] } });
      modal.close();
      notify('Плейлист создан');
      await refreshLists();
      if (!val) go('playlist/' + pl.id);
    });
    return;
  }
  if (act === 'plEdit' && state.currentPlaylist) {
    const pl = state.currentPlaylist;
    dialog('Изменить плейлист', `<form id="editPlForm">
      <label>Название<input name="name" required maxlength="120" value="${esc(pl.name)}"></label>
      <label>Описание<textarea name="comment" maxlength="500">${esc(pl.comment || '')}</textarea></label>
      <label class="check-row"><input type="checkbox" name="public"${pl.public ? ' checked' : ''}>Публичный</label>
      <div style="margin-top:16px"><button type="submit" class="primary">Сохранить</button></div>
    </form>`);
    $('editPlForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      await nd(`playlist/${pl.id}`, {
        method: 'PUT',
        body: { name: String(fd.get('name')).trim(), comment: String(fd.get('comment') || '').trim(), public: fd.get('public') === 'on' }
      });
      modal.close();
      notify('Сохранено');
      await refreshLists();
      return route();
    });
    return;
  }
  if (act === 'plDelete') {
    if (!confirm('Удалить плейлист?')) return;
    await nd(`playlist/${val}`, { method: 'DELETE' });
    notify('Плейлист удалён');
    await refreshLists();
    return go('playlists');
  }
  if (act === 'plMove' && state.currentPlaylist) {
    const [idxStr, dirStr] = val.split(':');
    const idx = Number(idxStr), dir = Number(dirStr), to = idx + dir;
    const list = state.currentPlaylistTracks;
    if (to < 0 || to >= list.length || !list[idx]?.rowId) return;
    const insertBefore = dir < 0 ? list[to].rowId : (list[to + 1]?.rowId ?? '');
    await nd(`playlist/${state.currentPlaylist.id}/tracks/${list[idx].rowId}`, { method: 'PUT', body: { insert_before: String(insertBefore) } });
    return route();
  }
  if (act === 'plRemove' && state.currentPlaylist) {
    const t = state.currentPlaylistTracks[Number(val)];
    if (!t?.rowId) return;
    await nd(`playlist/${state.currentPlaylist.id}/tracks`, { method: 'DELETE', params: { id: t.rowId } });
    return route();
  }
  if (act === 'plExport' && state.currentPlaylist) {
    const lines = ['#EXTM3U'];
    for (const t of state.currentPlaylistTracks) {
      lines.push(`#EXTINF:${Math.round(t.duration)},${t.artist} - ${t.title}`);
      lines.push(t.path || `${t.artist} - ${t.title}`);
    }
    const blob = new Blob([lines.join('\n') + '\n'], { type: 'audio/x-mpegurl' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${state.currentPlaylist.name || 'playlist'}.m3u8`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    return;
  }
  if (act === 'radioPlay') {
    const r = state.currentRadios[Number(val)];
    if (!r) return;
    state.queue = [{ id: 'radio-' + r.id, title: r.name, artist: r.homePageUrl || 'Интернет-радио', album: '', isRadio: true, streamUrl: r.streamUrl, coverArt: '' }];
    play(0);
    return;
  }
  if (act === 'radioNew' || act === 'radioEdit') {
    const r = act === 'radioEdit' ? state.currentRadios[Number(val)] : null;
    dialog(r ? 'Изменить станцию' : 'Новая станция', `<form id="radioForm">
      <label>Название<input name="name" required maxlength="120" value="${esc(r?.name || '')}"></label>
      <label>URL потока<input name="streamUrl" type="url" required value="${esc(r?.streamUrl || '')}"></label>
      <label>Сайт (необязательно)<input name="homePageUrl" type="url" value="${esc(r?.homePageUrl || '')}"></label>
      <div style="margin-top:16px"><button type="submit" class="primary">Сохранить</button></div>
    </form>`);
    $('radioForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const body = Object.fromEntries(new FormData(ev.target));
      await nd(r ? `radio/${r.id}` : 'radio', { method: r ? 'PUT' : 'POST', body });
      modal.close();
      notify('Сохранено');
      return route();
    });
    return;
  }
  if (act === 'radioDelete') {
    if (!confirm('Удалить радиостанцию?')) return;
    await nd(`radio/${val}`, { method: 'DELETE' });
    notify('Удалено');
    return route();
  }
  if (act === 'shareModal') {
    const idx1 = val.indexOf(':');
    const idx2 = val.indexOf(':', idx1 + 1);
    return openShareModal(val.slice(0, idx1), val.slice(idx1 + 1, idx2), val.slice(idx2 + 1));
  }
  if (act === 'copyShare') {
    await navigator.clipboard.writeText(val);
    notify('Ссылка скопирована');
    return;
  }
  if (act === 'shareEdit') {
    const s = state.currentShares[Number(val)];
    if (!s) return;
    dialog('Изменить ссылку', `<form id="shareEditForm">
      <label>Описание<input name="description" value="${esc(s.description || '')}" maxlength="200"></label>
      <label class="check-row"><input type="checkbox" name="downloadable"${s.downloadable ? ' checked' : ''}>Разрешить скачивание</label>
      <div style="margin-top:16px"><button type="submit" class="primary">Сохранить</button></div>
    </form>`);
    $('shareEditForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      await nd(`share/${s.id}`, { method: 'PUT', body: { description: String(fd.get('description') || '').trim(), downloadable: fd.get('downloadable') === 'on' } });
      modal.close();
      notify('Обновлено');
      return route();
    });
    return;
  }
  if (act === 'shareDelete') {
    if (!confirm('Удалить публичную ссылку?')) return;
    await nd(`share/${val}`, { method: 'DELETE' });
    notify('Удалено');
    return route();
  }
  if (act === 'qShuffle') {
    const cur = current();
    state.queue = shuffleArray(state.queue);
    state.at = cur ? Math.max(0, state.queue.findIndex(x => x.id === cur.id)) : 0;
    renderQueueDrawer();
    scheduleQueueSave();
    return;
  }
  if (act === 'qClear') {
    state.queue = [];
    state.at = -1;
    A.pause();
    A.removeAttribute('src');
    A.load();
    renderPlayer();
    renderQueueDrawer();
    return;
  }
  if (act === 'qMove') {
    const [idxStr, dirStr] = val.split(':');
    const idx = Number(idxStr), to = idx + Number(dirStr);
    if (to < 0 || to >= state.queue.length) return;
    const copy = state.queue.slice();
    const [item] = copy.splice(idx, 1);
    copy.splice(to, 0, item);
    if (state.at === idx) state.at = to;
    else if (state.at === to) state.at = idx;
    state.queue = copy;
    renderQueueDrawer();
    scheduleQueueSave();
    return;
  }
  if (act === 'qRemove') {
    const idx = Number(val);
    state.queue.splice(idx, 1);
    if (idx < state.at) state.at--;
    else if (idx === state.at) state.at = Math.min(state.at, state.queue.length - 1);
    renderQueueDrawer();
    scheduleQueueSave();
    return;
  }
  if (act === 'qSaveList') {
    const ids = state.queue.filter(x => !x.isRadio).map(x => x.id);
    if (!ids.length) return;
    dialog('Сохранить очередь', `<form id="qListForm"><label>Название плейлиста<input name="name" required maxlength="120"></label><div style="margin-top:16px"><button type="submit" class="primary">Создать</button></div></form>`);
    $('qListForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const name = String(new FormData(ev.target).get('name') || '').trim();
      const pl = await nd('playlist', { method: 'POST', body: { name, public: false } });
      await nd(`playlist/${pl.id}/tracks`, { method: 'POST', body: { ids } });
      modal.close();
      notify('Очередь сохранена в плейлист');
      await refreshLists();
    });
    return;
  }
  if (act === 'seekMs') {
    const x = current();
    if (x && !x.isRadio) { A.currentTime = Number(val) / 1000; clock(); }
    return;
  }
  if (act === 'scanQuick' || act === 'scanFull') {
    await api('startScan', act === 'scanFull' ? { fullScan: true } : {}, true);
    notify(act === 'scanFull' ? 'Полное сканирование запущено' : 'Сканирование запущено');
    checkActivityDot();
    return;
  }
  if (act === 'userNew' || act === 'userEdit') {
    const u = act === 'userEdit' ? state._adminUsers?.[Number(val)] : null;
    dialog(u ? 'Изменить пользователя' : 'Новый пользователь', `<form id="userForm">
      <label>Логин<input name="userName" required maxlength="100" value="${esc(u?.userName || '')}"${u ? ' readonly' : ''}></label>
      <label>Имя<input name="name" required maxlength="100" value="${esc(u?.name || '')}"></label>
      <label>Email<input name="email" type="email" value="${esc(u?.email || '')}"></label>
      <label>${u ? 'Новый пароль (необязательно)' : 'Пароль'}<input name="password" type="password"${u ? '' : ' required'} maxlength="1024"></label>
      <label class="check-row"><input type="checkbox" name="isAdmin"${u?.isAdmin ? ' checked' : ''}>Администратор</label>
      <div style="margin-top:16px"><button type="submit" class="primary">Сохранить</button></div>
    </form>`);
    $('userForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      const body = {
        userName: String(fd.get('userName')).trim(),
        name: String(fd.get('name')).trim(),
        email: String(fd.get('email') || '').trim(),
        isAdmin: fd.get('isAdmin') === 'on',
      };
      const pw = String(fd.get('password') || '');
      if (pw) { body.password = pw; if (u) body.changePassword = true; }
      await nd(u ? `user/${u.id}` : 'user', { method: u ? 'PUT' : 'POST', body });
      modal.close();
      notify('Сохранено');
      return route();
    });
    return;
  }
  if (act === 'userDelete') {
    if (!confirm('Удалить пользователя?')) return;
    await nd(`user/${val}`, { method: 'DELETE' });
    notify('Пользователь удалён');
    return route();
  }
  if (act === 'playerEdit') {
    const p = state._adminPlayers?.[Number(val)];
    if (!p) return;
    const tcOpts = `<option value="">Без транскодирования</option>` + (state._transcodings || []).map(t => `<option value="${esc(t.id)}"${p.transcodingId === t.id ? ' selected' : ''}>${esc(t.name)}</option>`).join('');
    dialog(`Плеер: ${p.name}`, `<form id="playerForm">
      <label>Транскодирование<select name="transcodingId">${tcOpts}</select></label>
      <label>Макс. битрейт (0 = без лимита)<input name="maxBitRate" type="number" min="0" max="3200" value="${Number(p.maxBitRate) || 0}"></label>
      <label class="check-row"><input type="checkbox" name="scrobbleEnabled"${p.scrobbleEnabled !== false ? ' checked' : ''}>Скробблинг включён</label>
      <label class="check-row"><input type="checkbox" name="reportRealPath"${p.reportRealPath ? ' checked' : ''}>Передавать реальный путь</label>
      <div style="margin-top:16px"><button type="submit" class="primary">Сохранить</button></div>
    </form>`);
    $('playerForm').onsubmit = safe(async ev => {
      ev.preventDefault();
      const fd = new FormData(ev.target);
      await nd(`player/${p.id}`, {
        method: 'PUT',
        body: {
          ...p,
          transcodingId: String(fd.get('transcodingId') || ''),
          maxBitRate: Number(fd.get('maxBitRate')) || 0,
          scrobbleEnabled: fd.get('scrobbleEnabled') === 'on',
          reportRealPath: fd.get('reportRealPath') === 'on',
        }
      });
      modal.close();
      notify('Плеер обновлён');
      if (location.hash === '#admin') return route();
      return openMyPlayers();
    });
    return;
  }
  if (act === 'playerDelete') {
    await nd(`player/${val}`, { method: 'DELETE' });
    notify('Плеер удалён');
    return route();
  }
  if (act === 'missingPurge') {
    if (!confirm('Удалить все записи о пропавших файлах?')) return;
    await nd('missing', { method: 'DELETE' });
    notify('Очищено');
    return route();
  }
  if (act === 'pluginToggle') {
    const [id, on] = val.split(':');
    await nd(`plugin/${id}`, { method: 'PUT', body: { enabled: on === '1' } });
    notify('Плагин обновлён');
    return route();
  }
  if (act === 'pluginRescan') {
    await nd('plugin/rescan', { method: 'POST', body: {} });
    notify('Плагины пересканированы');
    return route();
  }
  if (act === 'lfmUnlink') {
    await nd('lastfm/link', { method: 'DELETE' });
    notify('Last.fm отключён');
    return openIntegrations();
  }
  if (act === 'lbUnlink') {
    await nd('listenbrainz/link', { method: 'DELETE' });
    notify('ListenBrainz отключён');
    return openIntegrations();
  }
}));

// Keyboard activation on role="button" tiles
document.addEventListener('keydown', e => {
  if (e.key === 'Enter' && e.target.classList?.contains('tile')) {
    e.preventDefault();
    e.target.click();
  }
});

// Close lightbox & unfollow
$('unfollowBtn').onclick = () => setFollowUser('');
$('closeLightbox').onclick = () => { $('lightbox').hidden = true; };
$('lightbox').onclick = e => { if (e.target === $('lightbox')) $('lightbox').hidden = true; };

// Layout-independent Keyboard Playback Controls (works identically on Cyrillic & QWERTY)
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') {
    if (!$('lightbox').hidden) { $('lightbox').hidden = true; return; }
    if (modal.open) { modal.close(); return; }
    if (state.drawerOpen) { setDrawer(false); return; }
    if (document.activeElement === $('query')) $('query').blur();
    return;
  }
  if ($('app').hidden || modal.open || !$('lightbox').hidden) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const target = e.target;
  if (target && (target.matches('input, textarea, select') || target.isContentEditable)) return;

  switch (e.code) {
    case 'Space':
    case 'KeyK':
      e.preventDefault();
      togglePlay();
      break;
    case 'ArrowRight':
    case 'KeyL':
      e.preventDefault();
      seekBy(e.shiftKey ? 30 : 10);
      break;
    case 'ArrowLeft':
    case 'KeyJ':
      e.preventDefault();
      seekBy(e.shiftKey ? -30 : -10);
      break;
    case 'KeyN':
    case 'BracketRight':
      e.preventDefault();
      next();
      break;
    case 'KeyP':
    case 'BracketLeft':
      e.preventDefault();
      prev();
      break;
    case 'ArrowUp':
      e.preventDefault();
      setVolumePct(Math.round(state.baseVolume * 100) + 5);
      notify(`Громкость ${Math.round(state.baseVolume * 100)}%`);
      break;
    case 'ArrowDown':
      e.preventDefault();
      setVolumePct(Math.round(state.baseVolume * 100) - 5);
      notify(`Громкость ${Math.round(state.baseVolume * 100)}%`);
      break;
    case 'KeyM':
      e.preventDefault();
      A.muted = !A.muted;
      updateVolumeUI();
      notify(A.muted ? 'Звук выключен' : 'Звук включён');
      break;
    case 'KeyS':
      e.preventDefault();
      $('shuffle').click();
      notify(state.shuffled ? 'Перемешивание включено' : 'Перемешивание выключено');
      break;
    case 'KeyR':
      e.preventDefault();
      $('repeat').click();
      notify(['Повтор выключен', 'Повтор очереди', 'Повтор трека'][state.repeat]);
      break;
    case 'KeyF':
      e.preventDefault();
      safe(() => toggleStar(current()))();
      break;
    case 'KeyQ':
      e.preventDefault();
      $('queueBtn').click();
      break;
    case 'KeyT':
      e.preventDefault();
      $('lyricsBtn').click();
      break;
    case 'Slash':
      e.preventDefault();
      if (e.shiftKey) openShortcuts();
      else $('query').focus();
      break;
    default:
      if (/^Digit[0-9]$/.test(e.code)) {
        const x = current();
        if (x && !x.isRadio && Number.isFinite(A.duration)) {
          e.preventDefault();
          const d = Number(e.code.slice(5));
          A.currentTime = (A.duration * d) / 10;
          clock();
        }
      }
      break;
  }
});

// MediaSession handlers
if ('mediaSession' in navigator) {
  navigator.mediaSession.setActionHandler('play', () => A.play().catch(() => {}));
  navigator.mediaSession.setActionHandler('pause', () => A.pause());
  navigator.mediaSession.setActionHandler('previoustrack', prev);
  navigator.mediaSession.setActionHandler('nexttrack', () => next());
  navigator.mediaSession.setActionHandler('seekbackward', d => seekBy(-(d.seekOffset || 10)));
  navigator.mediaSession.setActionHandler('seekforward', d => seekBy(d.seekOffset || 10));
  navigator.mediaSession.setActionHandler('seekto', d => { if (Number.isFinite(d.seekTime) && !current()?.isRadio) { A.currentTime = d.seekTime; clock(); } });
  navigator.mediaSession.setActionHandler('stop', () => { A.pause(); A.currentTime = 0; });
}

// Init
applyVolume();
loadConfig();
$('auth').querySelector('.primary').disabled = true;
api('me').then(enter).catch(() => { $('login').hidden = false; }).finally(() => { $('auth').querySelector('.primary').disabled = false; });
