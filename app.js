
import { 
  STORAGE_KEY, load, save, emptyState, exportJSON, importJSON, exportCSV, isEldenRing
} from './data.js';
import { icon } from './icons.js';
import { collectionTotals, collectionShowcaseGames, collectionEntries } from './collection-model.js';
import { sessionDashboardData, sessionRank, sessionChartPoints, sessionJournalData, sessionEventKey, groupSessionDays } from './session-model.js';
import { gameHours, trophyFor, achievementPercent, displayName, collectionRate, gameCompletion, gameProgressState, countGameStatuses } from './game-model.js';
import { mergeSteam, fetchLibrary, connect, disconnect, connected, steamCover, steamCover2x, steamHeader, steamHero, fetchSteamArtwork,
  fetchAchievements, cachedAchievements, achievementRecords, achievementIconAlternatives,
  cachedSteamProfile, fetchSteamProfile, fetchSteamFeed } from './steam.js';
import { dayNumber, calendarDate, addDaily, streaks,
  parseSteamProcessLog, sessionsWithLocalHistory, withArchivedActivity } from './activity-view.js';

const app = document.querySelector('#app');
const dialog = document.querySelector('#dialog');
const sectionDialog = document.querySelector('#section-dialog');
let libraryHash = '#library';
let gameReturnHash = '#library';
const toast = document.querySelector('#toast');
const labels = { library: 'Игры', 'all-games': 'Все игры', wishlist: 'Список желаемого', achievements: 'Достижения', collections: 'Коллекции', sessions: 'Игровые сессии', stats: 'Статистика', news: 'Новости', settings: 'Настройки', game: 'Игра' };
const sectionIcons = {'all-games':'library',wishlist:'heart',achievements:'trophy',collections:'layers',sessions:'clock',
  stats:'chart',news:'news',settings:'gear'};
const HOME_GAME_LIMIT = 8;
const storeFeeds = new Map();
const renderedParts = new WeakMap();
let wishSearch = '', lockedSearch = '';
function searchLine(id, label, value) {
  return `<label class="trace-search">${icon('search',17)}<input type="search" id="${id}" placeholder="${label}" aria-label="${label}" value="${esc(value)}"></label>`;
}
function pinnedNews(item) {
  const age = Date.now()/1000 - item.date;
  return age >= 0 && age < 48*3600 && (item.major ||
    /(?:\b(?:patch(?:es)?|hotfix|update|patch notes)\b|обновлени|патч|исправлени)/iu.test(item.title));
}
function newsOrder(items) {
  return items.filter(newsUrl).sort((a,b)=>Number(pinnedNews(b))-Number(pinnedNews(a)) || b.date-a.date);
}
const filter = { query: '', status: '' };
const cups = { platinum: 'Платина', silver: 'Серебро', sapphire: 'Сапфир' };
const number = new Intl.NumberFormat('ru', { maximumFractionDigits: 2 });
const achievementPlural = new Intl.PluralRules('ru');
const dateFormat = new Intl.DateTimeFormat('ru', { day: 'numeric', month: 'long', year: 'numeric' });
const STEAM_AUTO_SYNC_MS = 5 * 60 * 1000;
const STEAM_RECENT_PLAY_MS = 2 * 60 * 60 * 1000;
const openedAt = Date.now();
const completionMemory = new Map();
const animatedCompletions = new Set();

let state;
let storageError = '';
try { state = load(); } catch (error) { state = emptyState(); storageError = error.message; }
// Remove the obsolete per-device tracker identifier; library data is untouched.
try { localStorage.removeItem(STORAGE_KEY + ':boss-device'); } catch { /* Storage can be unavailable. */ }
let steamProfile = cachedSteamProfile(state.steam?.account);
let loadingSteamProfile = false;
let libraryHidden = false;
let achievementQuery = '';
let achievementSort = 'common';
let collectionSort = 'games';
let collectionQuery = '';
let collectionView = 'grid';
let memberOrder = 'activity';
let memberFilter = 'all';
let memberQuery = '';
let autoRecapReady = false;
let autoRecapVisitDay = dayNumber(Date.now());
let sessionPeriod = '30';
let sessionGrouping = 'days';
let statsTab = 'activity';
let journalPeriod = '30';
let journalQuery = '';
let journalSelected = '';
let journalLimit = 30;
const journalCompact = matchMedia('(max-width: 1050px)');
let revealHidden = true;
let toastTimer;
let route = getRoute();
let navigationCollectionsOpen = route.section === 'collections';
let storagePending = false;
let appUpdateReady = false;
let syncingSteam = false;
let lastSteamAttempt = 0;
let refreshingRecent = false;
let steamMessage = '';
let steamError = false;
let librarySearchOpen = true;
let collectionLimit = 24;
let achievementFilter = '';
let achievementLimit = 24;
let achievementView = 0;
let summaries = new Map();
let summaryAccount = null;
let feedLimit = 24;
let lockedFeed = false;
let lockedAchievementOrder = 'common';
let achievementYear = '';
let earnedAchievementOrder = 'newest';
let recentRevealStartedAt;
let scanningAchievements = false;
let stopAchievementScan = false;
let scanMessage = '';
const steamDate = value => value ? dateFormat.format(new Date(value * 1000)) : '—';

const esc = value => String(value ?? '').replace(/[&<>"']/g, char =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]);
const numeric = value => number.format(value);
const percent = value => Math.min(100, Math.max(0, Number(value) || 0));
const games = () => state.games;
let steamRosterIds;
let steamRoster = null;

function ownedSteamApps() {
  const ids = state.steam?.ownedAppIds;
  if (ids !== steamRosterIds) {
    steamRosterIds = ids;
    steamRoster = ids ? new Set(ids) : null;
  }
  return steamRoster;
}

function isInLibrary(game, owned = ownedSteamApps()) {
  return !game.steam || !owned || owned.has(game.steam.appid);
}

const currentGames = () => games().filter(game => isInLibrary(game));
const collections = () => state.collections;
const coverUrl = value => {
  if (/^\.?\/?assets\/covers\/[a-z0-9-]+\.jpg$/i.test(value ?? '')) return './' + value.replace(/^\.?\//, '');
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch { return ''; }
};

function getRoute() {
  const [original, id, tab, extra] = location.hash.slice(1).split('/');
  const target = original === 'profile' ? 'settings' : original;
  const section = Object.hasOwn(sectionIcons,target) ? target : '';
  return {page:target === 'game' ? 'game' : 'library', section, id,
    tab: !extra && ['notes', 'sessions'].includes(tab) ? tab : 'overview',
    trophy: !section && target === 'library' && id === 'cup' && Object.hasOwn(cups,tab) ? tab : '' };
}

function go(page, id = '') {
  const target = page === 'library' ? '#library' : '#' + page + (id ? '/' + encodeURIComponent(id) : '');
  if (location.hash === target || (!location.hash && page === 'library')) return;
  location.hash = target;
}

function findByRoute(items) {
  return items.find(item => encodeURIComponent(item.id) === route.id);
}

function button(action, label, glyph, kind = 'secondary', extra = '') {
  return `<button type="button" class="btn btn-${kind}" data-action="${action}" ${extra}>${glyph ? icon(glyph, 17) : ''}<span>${label}</span></button>`;
}

function iconButton(action, label, glyph, extra = '') {
  return `<button type="button" class="icon-btn" data-action="${action}" aria-label="${label}" title="${label}" ${extra}>${icon(glyph, 18)}</button>`;
}

function notify(message, isError = false) {
  clearTimeout(toastTimer);
  toast.classList.toggle('toast-error', isError);
  toast.innerHTML = icon(isError ? 'shield' : 'check', 19) + `<span>${esc(message)}</span>`;
  toast.hidden = false;
  toastTimer = setTimeout(() => { toast.hidden = true; }, isError ? 7000 : 3200);
}

function commit(next, message, options) {
  if (storageError && !options?.replace) {
    notify('Откройте настройки, чтобы восстановить библиотеку из копии.', true);
    return false;
  }
  try {
    state = save(next, options);
    storageError = '';
    if (message) notify(message);
    return true;
  } catch (error) {
    notify(error.message || 'Не удалось сохранить данные.', true);
    if (dialog.open) formError(dialog.querySelector('form') || dialog, error.message);
    return false;
  }
}

function updateNotice() {
  return `<div class="app-update-notice" role="status">
    <span>${icon('download',18)} Обновление PLAYTRACE готово</span>
    ${button('reload-after-update', 'Обновить', 'refresh', 'primary')}
  </div>`;
}

function shell(content, enter) {
  const workspace = route.page === 'library';
  return `<main id="main" tabindex="-1" class="page page-${route.page}${workspace ? ' desk-workspace home-page' : ''}${enter ? ' route-enter' : ''}">
    ${appUpdateReady ? updateNotice() : ''}
    ${storageError ? `<div class="alert">${icon('shield',19)}<span>${esc(storageError)}</span><a href="#settings">Восстановить данные</a></div>` : ''}
    ${content}
  </main>`;
}

function cover(game, className = '', {detailed = false, eager = false} = {}) {
  const id = game.steam?.appid;
  const stored = coverUrl(game.cover);
  const stock = steamCover(id);
  const original = id && stored === `https://cdn.cloudflare.steamstatic.com/steam/apps/${id}/library_600x900.jpg` ? stock : stored;
  const bundled = id && game.catalogId && original === './assets/covers/' + game.catalogId + '.jpg';
  const detailedUrl = detailed ? steamCover2x(id, bundled ? stock : original || stock) : '';
  const url = detailedUrl || original || stock;
  return `<div class="cover ${className}" style="--cover-accent:${/^#[\da-f]{6}$/i.test(game.accent ?? '') ? game.accent : '#6896b3'}">
    <span class="cover-fallback">${icon('game', 42)}</span>${url ? `<img src="${esc(url)}" alt="" decoding="async" loading="${eager ? 'eager' : 'lazy'}"
      referrerpolicy="no-referrer" data-steam-art="${id ?? ''}" data-art-kind="cover"${detailedUrl ? ' data-detailed-cover' : ''}
      ${detailedUrl && original ? `data-cover-fallback="${esc(original)}"` : ''}>` : ''}</div>`;
}

function progressBar(value) {
  return `<div class="progress-track" role="progressbar" aria-label="Прогресс" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent(value)}"><span style="width:${percent(value)}%"></span></div>`;
}





const byLastPlayed = (a,b) => (b.steam?.lastPlayed ?? 0) - (a.steam?.lastPlayed ?? 0);

function filtered(source, applyFilters) {
  const query = applyFilters ? filter.query.trim().toLocaleLowerCase('ru') : '';
  const status = applyFilters ? filter.status : '';
  return source.filter(game => {
    const haystack = [game.title, displayName(game), game.genre, game.platform, game.steam?.appid, ...game.tags].join(' ').toLocaleLowerCase('ru');
    return (!query || query.split(/\s+/).every(term => haystack.includes(term))) &&
      (!status || gameProgressState(game,summaryFor(game)) === status);
  }).sort((a,b) => byLastPlayed(a,b) || displayName(a).localeCompare(displayName(b),'ru'));
}

function gameCard(game, inLibrary, canRestore) {
  const total = summaryFor(game);
  const achieved = total?.total ? achievementPercent(total) : null;
  const status = completionFor(game,total);
  const recent = recentUnlocks(total);
  const identity = `<div class="card-art">${cover(game)}</div>`;
  const name = esc(displayName(game));
  const results = `data-action="completion-results" data-id="${esc(game.id)}" aria-haspopup="dialog"`;
  const notice = status === 'perfect' && inLibrary && !canRestore && completionNotice(total);
  if (notice?.pending) {
    const key = completionKey(total) + ':' + notice.event;
    const animate = !document.hidden && !animatedCompletions.has(key);
    if (animate) animatedCompletions.add(key);
    return `<article class="game-card desk-game perfect desk-celebration${animate ? ' desk-celebration-new' : ''}">
      <div class="card-link desk-celebration-row" aria-hidden="true">
        <div class="desk-identity">${identity}<strong>${name}</strong></div>
        <span class="desk-celebration-message">${icon('perfect',21)} Все достижения получены</span>
        <span class="desk-celebration-action">Посмотреть итоги ${icon('right',16)}</span>
      </div>
      <button type="button" class="desk-celebration-button" ${results} aria-label="${name}. Все достижения получены. Посмотреть итоги"></button>
    </article>`;
  }
  const link = `href="${gameHref(game)}" aria-label="Открыть ${name}"`;
  const perfect = status === 'perfect';
  return `<article class="game-card desk-game ${status}${canRestore ? ' desk-can-restore' : ''}">
    <div class="card-link">
      <div class="desk-identity">${identity}<div><h3><a class="desk-game-stretched" ${link}>${name}</a>
        ${perfect ? `<button class="desk-results-link" type="button" ${results} aria-label="Идеально. Итоги игры ${name}" title="Посмотреть итоги">${completionBadge(status)}</button>` :
          completionBadge(status)}</h3>
        ${game.steam ? '' : `<small>${esc(game.platform)}</small>`}</div></div>
      <div class="desk-progress">${achieved === null ? '<span>Нет достижений</span>' : progressBar(achieved) + '<span>' + icon('trophy',13) + ' ' + total.unlocked + ' / ' + total.total + '</span>'}</div>
      <div class="desk-recent">${recent.length ? `<div>${recent.slice(0,5).map(item => trophyIcon(item,{href:gameHref(game,'achievements')})).join('')}${recent.length > 5 ? `<small>+${recent.length-5}</small>` : ''}</div>
        ${recent[0].time ? `<small title="Дата последнего достижения">${relativeDate(recent[0].time * 1000)}</small>` : ''}` : (total?.total ? '—' : '')}</div>
      <div class="desk-activity"><strong title="Общее игровое время">${icon('clock',14)} ${duration(game.steam?.minutes ?? Math.round(gameHours(game)*60))}</strong><small title="Последний запуск">${game.steam?.lastPlayed ? relativeDate(game.steam.lastPlayed*1000) : '—'}</small></div>
    </div>
    ${canRestore ? iconButton('restore-game','Вернуть в библиотеку','eye',`data-id="${esc(game.id)}"`) : ''}
  </article>`;
}

function gameList(source, inLibrary, full = false, result = filtered(source,full)) {
  if (!result.length) {
    const isFiltered = inLibrary && Boolean(route.trophy || (full && (filter.query || filter.status || libraryHidden)));
    return `<div class="empty"><span class="empty-icon">${icon(isFiltered ? 'search' : 'game',29)}</span>
      <h2>${isFiltered ? 'Игры не найдены' : 'Здесь пока пусто'}</h2>
      <p>${isFiltered ? 'Попробуйте другой запрос или сбросьте фильтры.' :
        inLibrary ? 'Подключи Steam в настройках, чтобы загрузить библиотеку.' : 'Выбери игры из своей библиотеки.'}</p>
      ${isFiltered ? button('clear-filters','Сбросить фильтры','x') : inLibrary ?
        '<a class="btn btn-primary" href="#settings">Настройки Steam</a>' : button('pick-collection','Выбрать игру','plus','primary')}</div>`;
  }
  const limit = inLibrary ? (full ? result.length : HOME_GAME_LIMIT) : collectionLimit;
  const showHidden = full && libraryHidden;
  return `<div class="library-columns desk-columns${showHidden ? ' desk-can-restore' : ''}" aria-hidden="true"><span>Игра</span><span>Прогресс</span><span>Последние достижения</span><span>Активность</span></div>
    <div class="game-grid list-view">${result.slice(0,limit).map(game => gameCard(game,inLibrary,showHidden && game.hidden)).join('')}</div>
    ${!inLibrary && result.length > limit ? `<div class="home-more">${button('more-games','Показать ещё','down','quiet')}</div>` : ''}`;
}

function option(value, title, selected) {
  return `<option value="${esc(value)}" ${String(value) === String(selected) ? 'selected' : ''}>${esc(title)}</option>`;
}

function libraryTools() {
  const id = 'all-games-search';
  return `<div class="desk-library-tools">
    <label class="searchbox home-search" id="${id}-box" ${librarySearchOpen ? '' : 'hidden'}>${icon('search',17)}<input type="search" id="${id}"
      data-library-search placeholder="Поиск по библиотеке" aria-label="Поиск по библиотеке" value="${esc(filter.query)}"></label>
    ${iconButton('library-search','Поиск по библиотеке','search',`aria-controls="${id}-box" aria-expanded="${librarySearchOpen}"`)}
    <details class="desk-library-filter">
      <summary class="icon-btn" aria-label="Фильтры библиотеки" title="Фильтры библиотеки" data-active="${Boolean(filter.status || libraryHidden)}">${icon('filter',18)}</summary>
      <div class="desk-library-filter-panel" role="group" aria-label="Статус игры">
        ${[['','Все'],['perfect','Идеально'],['beaten','Пройдено'],['active','Начато'],['unstarted','Не начато']].map(([value,label]) => {
          const active = filter.status === value;
          return button('library-status',label,'check','quiet',`data-value="${value}" aria-pressed="${active}"`);
        }).join('')}
        ${!route.trophy && currentGames().some(game => game.hidden) ? `<label class="desk-hidden-filter"><input type="checkbox" data-library-hidden ${libraryHidden ? 'checked' : ''}> Ранее скрытые игры</label>` : ''}
      </div>
    </details>
  </div>`;
}

function setLibrarySearch(open) {
  const input = sectionDialog.querySelector('#all-games-search');
  if (!input) return;
  const button = sectionDialog.querySelector('[data-action="library-search"]');
  librarySearchOpen = open;
  if (!open && filter.query) {
    filter.query = '';
    renderLibraryList(true);
  }
  input.value = filter.query;
  input.closest('label').hidden = !open;
  button.setAttribute('aria-expanded',String(open));
  (open ? input : button).focus({preventScroll:true});
}

function updateLibraryFilters() {
  const menu = sectionDialog.querySelector('.desk-library-filter');
  menu.querySelector('summary').dataset.active = String(Boolean(filter.status || libraryHidden));
  const hidden = menu.querySelector('[data-library-hidden]');
  if (hidden) hidden.checked = libraryHidden;
  for (const item of menu.querySelectorAll('[data-action="library-status"]')) {
    item.setAttribute('aria-pressed',String(item.dataset.value === filter.status));
  }
}

function libraryGames(full = false) {
  return currentGames().filter(game => game.hidden === (full && libraryHidden) &&
    (!route.trophy || trophyFor(summaryFor(game)) === route.trophy));
}

function gameResults(source, inLibrary = true, full = false) {
  const id = full ? 'all-game-results' : inLibrary ? 'game-results' : 'collection-game-results';
  return `<div id="${id}">${gameList(source,inLibrary,full)}</div>`;
}

function allGamesPage() {
  return `<div class="all-games-tools">${libraryTools()}</div><div id="all-game-results">${launcherCards(true)}</div>`;
}

function homePanel(page, title) {
  return `<section class="home-panel home-${page}" aria-labelledby="home-${page}-title">
    <header><h2 id="home-${page}-title"><a href="#${page}">${icon(sectionIcons[page],20)}${title}${icon('right',18)}</a></h2></header>
    <div class="home-panel-items" data-home-feed="${page}">${homePreview(page)}</div></section>`;
}

function homePreview(page) {
  if (page === 'achievements') {
    const recent = achievementEntries().filter(({item}) => item.unlocked && item.time > 0)
      .sort((a,b) => b.item.time-a.item.time).slice(0,3);
    return recent.map(({game,item}) => homeRow(gameHref(game,'achievements'),trophyIcon(item),
      item.name,displayName(game),'',achievementTipAttributes(item))).join('') || homeEmpty('Пока нет полученных достижений.');
  }
  if (page === 'sessions') {
    return sessionContext().events.slice(0,3).map(({game,minutes,day}) =>
      homeRow(gameHref(game),cover(game,'',{detailed:true}),displayName(game),sessionDuration(minutes),shortDay.format(calendarDate(day)))
    ).join('') || homeEmpty('Пока нет записей об игровых сессиях.');
  }
  if (page === 'collections') {
    return collectionEntries(currentGames(),collections(),collectionSort,summaryFor).slice(0,3).map(({item,grouped,total,unlocked}) => {
      const leader = collectionShowcaseGames(grouped,1)[0];
      const count = grouped.length;
      const noun = {one:'игра',few:'игры'}[achievementPlural.select(count)] ?? 'игр';
      const rate = total ? ' · '+numeric(Math.round(unlocked/total*100))+'% достижений' : '';
      const art = coverUrl(item.banner) || gameArtwork(leader);
      const thumb = art ? `<div class="trace-thumb"><img loading="lazy" src="${esc(art)}" alt="" data-steam-art="${leader?.steam?.appid || ''}" data-art-kind="wide"></div>` : icon('layers',25);
      return homeRow('#collections/'+encodeURIComponent(item.id),thumb,item.name,count+' '+noun+rate);
    }).join('') || homeEmpty('Пока нет коллекций.');
  }
  const record = storeFeeds.get(page);
  const data = record?.account === state.steam?.account ? record?.data : null;
  if (!state.steam?.account || !connected()) return homeEmpty('Подключи Steam в настройках.');
  if (!data?.items.length) {
    if (record?.error) return homeEmpty('Не удалось загрузить данные Steam.');
    if (data?.status === 'unavailable') return homeEmpty('Steam не предоставил список желаемого.');
    if (!data || ['pending','updating'].includes(data.status)) return homeEmpty('Ожидаем данные Steam…');
    return homeEmpty(page === 'wishlist' ? 'Список желаемого пуст.' : 'Свежих публикаций пока нет.');
  }
  if (page === 'wishlist') {
    return wishlistGroups(unownedWishlist(data.items)).flatMap(([,rows]) => rows).slice(0,3).map(({item}) =>
      homeRow('#wishlist',wideCover({steam:{appid:item.appid}},true,{lazy:true}),item.name,wishlistDate(item.releaseDate))
    ).join('') || homeEmpty('Список желаемого пуст.');
  }
  return newsOrder(data.items).slice(0,3).map(item => {
    const url = newsUrl(item);
    if (!url) return '';
    const game = item.games[0];
    const artwork = coverUrl(item.image);
    const art = wideCover({steam:{appid:game.appid}},true,{lazy:true,image:artwork});
    return homeRow(url,art,item.title,steamDate(item.date),'','target="_blank" rel="noopener noreferrer"');
  }).join('') || homeEmpty('Свежих публикаций пока нет.');
}

function homeRow(href, art, title, subtitle, detail = '', attrs = '') {
  return `<a class="home-row" href="${esc(href)}" ${attrs}>${art}
    <span class="home-row-copy"><strong>${esc(title)}</strong><small>${esc(subtitle)}</small></span>
    ${detail ? `<small class="home-row-detail">${esc(detail)}</small>` : ''}</a>`;
}

function homeEmpty(message) {
  return `<p class="home-empty">${esc(message)}</p>`;
}

function refreshHomePreview(page) {
  const content = app.querySelector(`[data-home-feed="${page}"]`);
  if (!content) return;
  updateViewChildren(content,parseView(homePreview(page)));
}


function launcherCards(full = false) {
  const source = filtered(libraryGames(full),full);
  // The featured last launch occupies its own slot: never duplicate it on the right.
  const shown = full ? source : source.filter(game => game.id !== source[0]?.id).slice(0,HOME_GAME_LIMIT);
  return '<div class="launcher-grid">'+shown.map(game=>{
    const record = summaryFor(game);
    const name = esc(displayName(game));
    const status = completionFor(game,record);
    return '<article class="launcher-tile" data-game="'+esc(game.id)+'"><a class="launcher-game" href="'+gameHref(game)+'" aria-label="Открыть '+name+'">'+
      cover(game,'poster',{eager:!full})+'<span class="launcher-game-copy"><strong>'+name+'</strong>'+
      (status === 'perfect' ? '' : completionBadge(status))+
      '<small>'+icon('clock',14)+duration(game.steam?.minutes ?? Math.round(game.hours*60))+(full && record?.total ? ' · '+record.unlocked+' / '+record.total : '')+'</small>'+
      (record?.total ? progressBar(achievementPercent(record)) : '')+'</span></a>'+
      (status === 'perfect' ? '<button type="button" class="launcher-perfect" data-action="completion-results" data-id="'+esc(game.id)+'" aria-haspopup="dialog" aria-label="'+name+'. Посмотреть итоги идеальной игры">'+icon('trophy',16)+'</button>' : '')+
      (full && libraryHidden && game.hidden ? iconButton('restore-game','Вернуть в библиотеку','eye','data-id="'+esc(game.id)+'"') : '')+'</article>';
  }).join('')+'</div>'+(shown.length ? '' : homeEmpty('Игры не найдены.'));
}
function gameArtwork(game) {
  if (!game) return '';
  return isEldenRing(game) ? './assets/elden-ring-hero.jpg' : steamHero(game.steam?.appid) || coverUrl(game.cover);
}

function launcherFeature(focusGame) {
  const game = focusGame || filtered(libraryGames(),false)[0];
  setLighting(game);
  if (!game) return '<div class="launcher-feature launcher-feature-empty"><h2>Твоя игровая библиотека</h2><a class="btn btn-primary" href="#settings">Подключить Steam</a></div>';
  const record = summaryFor(game);
  const art = gameArtwork(game);
  const rate = record?.total ? Math.round(achievementPercent(record)) : null;
  return `<article class="launcher-feature" data-feature="${esc(game.id)}"${focusGame ? ' data-preview' : ''}>
    ${art ? `<img class="launcher-feature-art" src="${esc(art)}" alt="" referrerpolicy="no-referrer" data-steam-art="${game.steam?.appid ?? ''}" data-art-kind="hero">` : ''}
    <div class="launcher-feature-copy">
      <small><i></i>${focusGame ? 'Недавние игры' : 'Последний запуск'}</small>
      <h2 class="${isEldenRing(game) ? 'ring-title':''}">${esc(displayName(game))}</h2>
      <div class="hero-facts">
        <span>${icon('clock',17)}${duration(game.steam?.minutes ?? Math.round(game.hours*60))}</span>
        ${rate === null ? '' : `<span>${icon('trophy',17)}${record.unlocked} из ${record.total} достижений</span>`}
      </div>
      ${rate === null ? '' : `<div class="hero-progress">${progressBar(rate)}<b>${rate}%</b></div>`}
      <a class="btn btn-primary" href="${gameHref(game)}">Карточка игры ${icon('right',18)}</a>
    </div>
  </article>`;
}
function library() {
  return '<div class="home-dashboard">'+
    '<div class="launcher-main"><div id="launcher-feature">'+launcherFeature()+'</div>'+
    '<section class="launcher-recent"><header><h1>Недавние игры</h1><a class="all-link" href="#all-games">Все игры '+icon('right',16)+'</a></header>'+
    '<div id="game-results">'+launcherCards()+'</div></section></div>'+
    '<div class="home-secondary">'+homePanel('collections','Коллекции')+
    homePanel('wishlist','Желаемое')+homePanel('news','Новости')+'</div>'+
    '<div class="home-activity">'+homePanel('achievements','Последние достижения')+
    homePanel('sessions','Игровые сессии')+'</div></div>';
}

function librarySummary() {
  const linked = games().filter(game => game.steam);
  const hours = linked.reduce((total,game) => total + game.steam.minutes, 0) / 60;
  const earned = linked.reduce((total,game) => total + (summaryFor(game)?.unlocked ?? 0), 0);
  const active = linked.filter(game => isInLibrary(game));
  const perfect = active.filter(game => trophyFor(summaryFor(game)) === 'platinum').length;
  const metrics = [[numeric(active.length),'Игр в Steam','game'],[numeric(Math.round(hours))+' ч','Время в играх','clock'],
    [numeric(earned),'Получено достижений','trophy'],[numeric(perfect),'Идеально','perfect']];
  return `<dl id="library-summary" class="library-summary" aria-label="Сводка Steam">${metrics.map(([value,label,glyph]) =>
    `<div><dt>${label}</dt><dd class="desk-metric" data-glyph="${glyph}">${icon(glyph,17)}${value}</dd></div>`).join('')}</dl>`;
}




const shortDay = new Intl.DateTimeFormat('ru', { day:'2-digit', month:'2-digit', year:'numeric', timeZone:'UTC' });
const heatDate = new Intl.DateTimeFormat('ru', { weekday:'short', day:'numeric', month:'short', year:'numeric', timeZone:'UTC' });
const heatMonth = new Intl.DateTimeFormat('ru', { month:'short', timeZone:'UTC' });
const fullMoment = new Intl.DateTimeFormat('ru', { day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' });
const relativeTime = new Intl.RelativeTimeFormat('ru', { numeric:'auto' });

function duration(minutes) {
  const hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours ? numeric(hours) + ' ч' : '', rest || !hours ? rest + ' мин' : ''].filter(Boolean).join(' ');
}

function relativeDate(value) {
  const elapsed = Math.max(0, Date.now() - value);
  if (elapsed < 3600000) return elapsed < 60000 ? 'только что' : relativeTime.format(-Math.floor(elapsed/60000),'minute');
  if (elapsed < 86400000) return relativeTime.format(-Math.floor(elapsed/3600000),'hour');
  const days = dayNumber(Date.now()) - dayNumber(value);
  return days < 14 ? relativeTime.format(-days,'day') : shortDay.format(calendarDate(dayNumber(value)));
}

function recentUnlocks(record) {
  return (record?.items ?? []).filter(item => item.unlocked).sort((a,b) => b.time-a.time);
}

function completionFor(game, record = summaryFor(game)) {
  return gameCompletion(game,record);
}

function completionBadge(status) {
  return status ? `<span class="desk-badge ${status}">${status === 'perfect' ? icon('perfect',16) : icon('check',13)} ${status === 'perfect' ? 'Идеально' : 'Пройдено'}</span>` : '';
}

function completionKey(record) {
  return `${STORAGE_KEY}:completion:${record.account}:${record.appid}`;
}

function completionNotice(record) {
  const key = completionKey(record);
  try { return JSON.parse(localStorage.getItem(key)) ?? completionMemory.get(key); }
  catch { return completionMemory.get(key); }
}

function saveCompletionNotice(record, notice) {
  const key = completionKey(record);
  try { localStorage.setItem(key, JSON.stringify(notice)); }
  catch { completionMemory.set(key,notice); }
}

function trackCompletion(record, previous) {
  if (trophyFor(record) !== 'platinum' || trophyFor(previous) === 'platinum') return;
  const last = recentUnlocks(record).find(item => item.time > 0);
  const fresh = record.fetchedAt >= openedAt && last && last.time * 1000 >= Date.now() - 2 * 86400000;
  if (previous ? record.unlocked <= previous.unlocked : !fresh) return;
  const event = JSON.stringify([record.total,last?.id,last?.time]);
  if (completionNotice(record)?.event !== event) saveCompletionNotice(record,{event,pending:true,automatic:true});
}

function achievementTipAttributes(item) {
  const date = item.time > 0 ? achievementMomentLabel(item.time) : '';
  const rarity = Number.isFinite(item.percent) ? numeric(item.percent) + '% игроков' : '';
  return `data-achievement-tip="${esc(item.name)}" data-description="${esc(item.description)}" data-earned-on="${date}" data-rarity="${rarity}"`;
}

function trophyIcon(item, {href, tip = false} = {}) {
  const tag = href ? 'a' : 'span';
  const attrs = href ? `href="${esc(href)}" aria-label="${esc(item.name)}" ${achievementTipAttributes(item)}` :
    tip ? `tabindex="0" role="img" aria-label="${esc(item.name)}" ${achievementTipAttributes(item)}` : `title="${esc(item.name)}"`;
  return `<${tag} class="desk-trophy-icon${item.unlocked && isRare(item) ? ' rare-achievement' : ''}" ${attrs}>${icon('trophy',14)}
    ${item.icon ? `<img src="${esc(item.icon)}" data-achievement-icon data-fallback-icon="${esc(item.fallbackIcon)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}</${tag}>`;
}

const achievementTip = document.createElement('div');
achievementTip.id = 'achievement-tip';
achievementTip.setAttribute('role','tooltip');
const nativeAchievementTip = typeof achievementTip.showPopover === 'function';
if (nativeAchievementTip) achievementTip.setAttribute('popover','manual');

let achievementTipAnchor;
let achievementTipCloseTimer;
const achievementTipObserver = new MutationObserver(() => {
  if (!achievementTipAnchor?.isConnected) hideAchievementTip();
});

function hideAchievementTip() {
  clearTimeout(achievementTipCloseTimer);
  if (!achievementTipAnchor) return;
  achievementTipObserver.disconnect();
  achievementTipAnchor.removeAttribute('aria-describedby');
  achievementTipAnchor = null;
  if (nativeAchievementTip && achievementTip.matches(':popover-open')) achievementTip.hidePopover();
  achievementTip.remove();
}

function showAchievementTip(anchor) {
  clearTimeout(achievementTipCloseTimer);
  if (achievementTipAnchor === anchor) return;
  hideAchievementTip();
  const {achievementTip:title,description,earnedOn,rarity} = anchor.dataset;
  achievementTip.innerHTML = '<strong>' + esc(title) + '</strong>' +
    (description ? '<p>' + esc(description) + '</p>' : '') +
    (earnedOn || rarity ? '<div class="achievement-tip-meta">' +
      (earnedOn ? '<span>' + icon('calendar',14) + esc(earnedOn) + '</span>' : '') +
      (rarity ? '<span>' + icon('user',14) + esc(rarity) + '</span>' : '') + '</div>' : '');
  const container = anchor.closest('dialog') ?? document.body;
  container.append(achievementTip);
  if (nativeAchievementTip) achievementTip.showPopover();
  achievementTipAnchor = anchor;
  anchor.setAttribute('aria-describedby',achievementTip.id);
  achievementTipObserver.observe(container,{childList:true,subtree:true});
  const target = (anchor.querySelector('.desk-trophy-icon') ?? anchor).getBoundingClientRect();
  const width = achievementTip.offsetWidth;
  const height = achievementTip.offsetHeight;
  const inset = 8;
  const left = Math.max(inset,Math.min(target.left + (target.width-width)/2,document.documentElement.clientWidth-width-inset));
  const above = target.top - height - inset;
  achievementTip.style.left = left + 'px';
  achievementTip.style.top = (above >= inset ? above :
    Math.max(inset,Math.min(target.bottom+inset,innerHeight-height-inset))) + 'px';
}

for (const type of ['pointerover','focusin']) document.addEventListener(type,event => {
  if (type === 'pointerover' && event.pointerType === 'touch') return;
  if (achievementTip.contains(event.target)) {
    clearTimeout(achievementTipCloseTimer);
    return;
  }
  const anchor = event.target.closest('[data-achievement-tip]');
  if (anchor) showAchievementTip(anchor);
});

for (const type of ['pointerout','focusout']) document.addEventListener(type,event => {
  const anchor = achievementTipAnchor;
  if (!anchor || !(anchor.contains(event.target) || achievementTip.contains(event.target)) ||
      anchor.contains(event.relatedTarget) || achievementTip.contains(event.relatedTarget)) return;
  if (type === 'pointerout' && document.activeElement === anchor && anchor.matches(':focus-visible')) return;
  clearTimeout(achievementTipCloseTimer);
  achievementTipCloseTimer = setTimeout(hideAchievementTip,140);
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || !achievementTipAnchor) return;
  event.preventDefault();
  hideAchievementTip();
}, true);
document.addEventListener('scroll', hideAchievementTip, {capture:true,passive:true});
window.addEventListener('resize', hideAchievementTip);
window.addEventListener('hashchange', hideAchievementTip);
for (const modal of [dialog]) modal.addEventListener('close', hideAchievementTip);


function gameHref(game, tab = '') {
  return '#game/' + encodeURIComponent(game.id) + (tab ? '/' + tab : '');
}

function deskAccount() {
  const profile = steamProfile;
  if (!profile || profile.account !== state.steam?.account) {
    return `<div id="desk-account" class="desk-account"><span class="desk-avatar" aria-hidden="true">${icon('user',28)}</span><div class="desk-account-info"><span class="desk-persona">Профиль</span></div></div>`;
  }
  const { name, avatar, account, level, xp, levelStart, remaining } = profile;
  const gained = xp !== null && levelStart !== null && xp >= levelStart ? xp-levelStart : null;
  const span = gained !== null && remaining !== null ? gained+remaining : 0;
  return `<div id="desk-account" class="desk-account">
    <span class="desk-avatar" aria-hidden="true">
      ${icon('steam',30)}${avatar ? `<img src="${esc(avatar)}" alt="" referrerpolicy="no-referrer">` : ''}
    </span>
    <div class="desk-account-info">
      <div class="desk-persona"><span class="desk-persona-name">${esc(name)}</span><a class="desk-steam-profile-link" href="https://steamcommunity.com/profiles/${account}/" target="_blank" rel="noopener noreferrer" aria-label="Открыть профиль Steam" title="Открыть профиль Steam">${icon('steam',17)}</a></div>
      ${level !== null || xp !== null || remaining !== null ? `<div class="desk-steam-rank">
        ${level !== null ? `<span class="desk-steam-level" aria-label="Уровень Steam ${level}" title="Уровень Steam">${level}</span>` : ''}
        ${xp !== null || remaining !== null ? `<div class="desk-xp"><div class="desk-xp-label">
          ${xp !== null ? `<span>${numeric(xp)} XP</span>` : ''}
          ${remaining !== null && level !== null ? `<span>${numeric(remaining)} XP до ${level+1}-го уровня</span>` : ''}</div>
          ${span > 0 ? `<progress aria-label="Прогресс уровня Steam" value="${gained}" max="${span}"></progress>` : ''}
        </div>` : ''}
      </div>` : ''}
    </div>
  </div>`;
}

async function refreshSteamProfile() {
  const account = state.steam?.account;
  if (!account || !connected() || loadingSteamProfile || !navigator.onLine) return;
  loadingSteamProfile = true;
  try {
    const profile = await fetchSteamProfile(account);
    if (!profile || account !== state.steam?.account || !connected()) return;
    if (JSON.stringify(profile) === JSON.stringify(steamProfile)) return;
    steamProfile = profile;
    // The sidebar owns the profile; update it without rebuilding the active view.
    refreshNavigation();
    const accountElement = document.querySelector('#navigation #desk-account');
    if (accountElement) imageFallbacks(accountElement);
  } catch { /* The header keeps the last available profile. */ }
  finally { loadingSteamProfile = false; }
}


function refreshNavigation() {
  const selected = route.section || (route.page === 'game' ? 'all-games' : 'library');
  const link = (path,title,glyph,active,extra='') => `<a class="${extra}" href="#${esc(path)}"${active ? ' aria-current="page"' : ''}>${icon(glyph,19)}<span>${esc(title)}</span></a>`;
  const primary = ['library','all-games','wishlist','achievements'].map(page =>
    link(page,page==="wishlist"?"Желаемое":labels[page],sectionIcons[page] || 'game',selected === page)).join('');
  const children = collections().map(item => {
    const id = encodeURIComponent(item.id);
    return link('collections/'+id,item.name,'layers',selected === 'collections' && route.id === id,'nav-child');
  }).join('');
  const nav = document.querySelector('#navigation');
  const markup = `<nav aria-label="Навигация"><div class="brand"><svg viewBox="0 0 37 24" aria-hidden="true"><path fill="currentColor" d="M19 2Q16 0 16 4V20Q16 24 19 22L35 13Q37 12 35 11Z"/><path stroke="currentColor" stroke-width="1.6" d="M4 9H13M0 15H12"/></svg>PLAYTRACE</div><div>${primary}</div>
    <div class="nav-collections"><div class="nav-collection-head">${link('collections','Коллекции','layers',selected === 'collections')}<button type="button" class="nav-collection-toggle" data-action="toggle-nav-collections" aria-controls="nav-collection-children" aria-expanded="${navigationCollectionsOpen}" aria-label="${navigationCollectionsOpen ? 'Свернуть список коллекций' : 'Развернуть список коллекций'}">${icon('down',16)}</button></div><div class="nav-children" id="nav-collection-children"${navigationCollectionsOpen ? '' : ' hidden'}>${children}</div></div>
    <div>${['sessions','stats','news'].map(page=>link(page,labels[page],sectionIcons[page],selected === page)).join('')}</div>
    <footer>${link('settings','Настройки','gear',selected === 'settings')}${steamProfile?.account && steamProfile.account === state.steam?.account ? deskAccount() : ''}</footer>
    </nav>`;
  if (nav.dataset.lastMarkup !== markup) {
    const scroll = nav.querySelector('.nav-children')?.scrollTop || 0;
    nav.innerHTML = markup;
    nav.dataset.lastMarkup = markup;
    nav.querySelector('.nav-children').scrollTop = scroll;
    if (matchMedia('(max-width: 760px)').matches) {
      const current = selected === 'collections' ? nav.querySelector('.nav-collection-head a') : nav.querySelector('[aria-current]');
      const bar = nav.querySelector('nav');
      if (current) bar.scrollLeft += current.getBoundingClientRect().left - (bar.clientWidth - current.offsetWidth)/2;
    } else if (navigationCollectionsOpen) nav.querySelector('.nav-child[aria-current]')?.scrollIntoView({block:'nearest'});
  }
}

function storeFeedPage(page) {
  return `<section class="desk-store-feed" aria-label="${labels[page]}">
    ${page === 'news' ? '<small id="store-feed-checked"></small>' : searchLine('wish-search','Поиск игр',wishSearch)}
    <div id="store-feed-content">${storeFeedContent(page)}</div>
  </section>`;
}

function releaseSortDate(label = '') {
  if (/^\d{4}-\d{2}-\d{2}$/.test(label)) return Date.parse(label);
  const yearMatch = /\b[1-9]\d{3}\b/.exec(label);
  if (!yearMatch) return NaN;
  const year = Number(yearMatch[0]);
  const period = label.toLowerCase().replace(/\s+(?:г\.?|года)\s*$/u, '').replace(yearMatch[0], '').trim();
  const quarter = /(?:\bq\s*([1-4])\b|\b([1-4])\s*(?:-?й\s*)?(?:кв\.|квартал))/u.exec(period);
  if (quarter) return Date.UTC(year, Number(quarter[1] ?? quarter[2]) * 3, 0);
  const monthName = /[а-яёa-z]{3,}/u.exec(period)?.[0].slice(0,3);
  const months = monthName && /^[a-z]/.test(monthName) ?
    ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'] :
    ['янв','фев','мар','апр','май','июн','июл','авг','сен','окт','ноя','дек'];
  const month = months.indexOf(monthName === 'мая' ? 'май' : monthName);
  if (month >= 0) {
    const day = /\b(?:[1-9]|[12]\d|3[01])\b/.exec(period);
    return day ? Date.UTC(year,month,Number(day[0])) : Date.UTC(year,month+1,0);
  }
  return period ? NaN : Date.UTC(year,11,31);
}

function unownedWishlist(items) {
  const owned = ownedSteamApps() ?? new Set(games().flatMap(game => game.steam ? [game.steam.appid] : []));
  return items.filter(item => !owned.has(item.appid));
}

function wishlistGroups(items) {
  const today = Date.parse(dateStamp());
  const released = [], upcoming = [], undated = [];
  for (const item of items) {
    if (!item.name) continue;
    const date = releaseSortDate(item.releaseDate);
    const group = !Number.isFinite(date) ? undated : date < today ? released : upcoming;
    group.push({item,date});
  }
  return [
    ['Уже вышли', released.sort((a,b) => b.date-a.date)],
    ...upcoming.sort((a,b)=>a.date-b.date).reduce((groups,row)=>{
      const raw = String(row.item.releaseDate).trim();
      const month = new Date(row.date).toLocaleDateString('ru',{month:'long',year:'numeric',timeZone:'UTC'});
      const label = /^\d{4}$|квартал|\bq[1-4]/i.test(raw) ? 'Скоро · '+new Date(row.date).getUTCFullYear() :
        'Скоро · '+month[0].toUpperCase()+month.slice(1);
      if (!groups.has(label)) groups.set(label,[]);
      groups.get(label).push(row);
      return groups;
    },new Map()),
    ['Дата не объявлена', undated]
  ];
}

function wishlistDate(value) {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) ? dateLabel(value) : value || 'Дата не объявлена';
}

function storeFeedContent(page) {
  if (!state.steam?.account || !connected()) {
    return '<p class="dash-empty">Подключи Steam в <a href="#settings">настройках</a>.</p>';
  }
  const record = storeFeeds.get(page);
  const data = record?.account === state.steam.account ? record.data : null;
  if (!data || data.status === 'pending' || data.status === 'unavailable') {
    const message = record?.error ? record.error : data?.status === 'pending' ?
      'Первая загрузка начнётся при ближайшей проверке Steam.' : data?.status === 'unavailable' ?
      'Steam не вернул список желаемого. Возможно, он пуст или скрыт настройками приватности.' : 'Загрузка данных Steam…';
    return `<p class="dash-empty" role="status">${esc(message)}</p>`;
  }
  if (page === 'wishlist') {
    const items = unownedWishlist(data.items).filter(item=>!wishSearch.trim() || item.name?.toLowerCase().includes(wishSearch.trim().toLowerCase()));
    const groups = wishlistGroups(items);
    const shown = groups.reduce((count,[,rows]) => count + rows.length,0);
    return (record.error ? `<p class="dash-empty" role="status">${esc(record.error)}</p>` : '') +
      groups.filter(([,rows]) => rows.length).map(([label,rows]) => `<section class="desk-wishlist-group">
        <h2>${label}</h2>
        <ul class="desk-wishlist">${rows.map(({item}) => `<li>
          ${wideCover({steam:{appid:item.appid}},true,{lazy:true})}
          <strong>${esc(item.name)}</strong><span class="desk-wishlist-date">${esc(wishlistDate(item.releaseDate))}</span>
        </li>`).join('')}</ul>
      </section>`).join('') +
      (data.status === 'updating' ? '<p class="dash-empty" role="status">Загружаем данные игр…</p>' :
        !items.length ? (wishSearch ? '<p class="dash-empty">Игры не найдены.</p>' : '<p class="dash-empty">Список желаемого пуст.</p>') :
          shown < items.length ? '<p class="dash-empty">Для некоторых игр Steam не предоставил данные магазина.</p>' : '');
  }
  const items = newsOrder(data.items);
  const featured = items[0];
  const latest = items.filter(item => item !== featured && newsUrl(item));
  return (record.error ? `<p class="dash-empty" role="status">${esc(record.error)}</p>` : '') +
    (featured ? '<div class="news-lead">' + newsCard(featured,true) + latest.slice(0,2).map(item=>newsCard(item)).join('') + '</div>' : '') +
    (latest.length > 2 ? `<h2>Последние публикации</h2><ul class="desk-news-list">${latest.slice(2).map(item => `<li>${newsCard(item)}</li>`).join('')}</ul>` :
      featured ? '' : `<p class="dash-empty">${data.status === 'updating' ? 'Проверяем новости по библиотеке…' :
        data.status === 'partial' && !data.items.length ? 'Steam пока не загрузил новости для всей библиотеки.' :
        'Свежих публикаций пока нет.'}</p>`);
}

function newsUrl(item) {
  const first = item.games?.[0];
  return first && Number.isInteger(first.appid) && /^\d{1,24}$/.test(item.gid) ?
    `https://steamcommunity.com/games/${first.appid}/announcements/detail/${item.gid}` : '';
}

function newsCard(item, featured = false) {
  const url = newsUrl(item);
  if (!url) return '';
  const first = item.games[0];
  const art = coverUrl(item.image) || (featured ? steamHero(first.appid) : steamHeader(first.appid));
  const gameNames = item.games.map(game => game.name).filter(Boolean);
  const names = gameNames.slice(0,2).join(', ') + (gameNames.length > 2 ? ` и ещё ${gameNames.length-2}` : '');
  return `<a class="desk-news-card${featured ? ' desk-news-featured' : ''}" href="${url}" target="_blank" rel="noopener noreferrer">
    <span class="desk-news-art">${icon('news',24)}<img src="${esc(art)}" alt="" loading="lazy" data-steam-art="${first.appid}" data-art-kind="${featured ? 'hero' : 'wide'}"></span>
    <span class="desk-news-copy">${pinnedNews(item) ? '<small class="desk-news-tag">Обновление</small>' : ''}
      <strong>${esc(item.title)}</strong><small title="${esc(gameNames.join(', '))}">${esc(names || 'Steam')}</small>
      ${featured ? `<small class="desk-news-link">Читать в Steam ${icon('upRight',14)}</small>` : ''}
    </span>
    <time datetime="${new Date(item.date*1000).toISOString()}">${steamDate(item.date)}</time>${featured ? '' : icon('upRight',16)}
  </a>`;
}

function updateStoreFeed(page, animate = false) {
  if (route.section !== page) return;
  const content = sectionDialog.querySelector('#store-feed-content');
  if (!content) return;
  updateViewChildren(content,parseView(storeFeedContent(page)));
  content.classList.toggle('store-enter',animate);
  const data = storeFeeds.get(page)?.data;
  const checked = sectionDialog.querySelector('#store-feed-checked');
  if (checked) checked.textContent = data?.status === 'updating' ? 'Проверяем новости…' :
    data?.checked ? 'Проверено · ' + fullMoment.format(data.checked*1000) : '';
}

async function refreshStoreFeed(page) {
  const account = state.steam?.account;
  if (!account || !connected()) return;
  let record = storeFeeds.get(page);
  if (record?.account !== account) {
    record = {account};
    storeFeeds.set(page,record);
  }
  const now = Date.now();
  const retryAt = (record.attempted ?? 0) + (record.error ? 5 : 15)*60000;
  const nextCheck = !record.error && Number.isFinite(record.data?.nextCheck)
    ? Math.max((record.attempted ?? 0)+60000,record.data.nextCheck*1000) : retryAt;
  if (record.loading || now < nextCheck || !navigator.onLine) return;
  record.loading = true;
  record.attempted = now;
  try {
    const data = await fetchSteamFeed(page);
    if (data?.account !== account || !Array.isArray(data.items)) throw new Error('Steam вернул некорректные данные.');
    record.data = data;
    record.error = '';
  } catch (error) {
    record.error = error.message;
  } finally {
    record.loading = false;
    if (state.steam?.account === account) {
      updateStoreFeed(page);
      refreshHomePreview(page);
    }
  }
}

function refreshStoreFeeds() {
  if (route.page === 'library') {
    void refreshStoreFeed('wishlist');
    void refreshStoreFeed('news');
  }
}

function achievementEntries(game) {
  return (game ? [game] : games().filter(item => !item.hidden)).flatMap(game =>
    (summaryFor(game)?.items ?? []).map(item => ({game,item})));
}

function heatmap(days, today, firstKnown, count, unlocks) {
  const thresholds = unlocks ? [60,120,240] : [2,5,12];
  const start = today-count+1;
  const offset = (calendarDate(start).getUTCDay()+6)%7;
  const weeks = Math.ceil((count+offset)/7);
  const months = [];
  const cells = Array.from({length:count},(_,i) => {
    const day = start+i, amount = days.get(day) ?? 0;
    const calendar = calendarDate(day);
    const column = Math.floor((i+offset)/7)+1;
    const row = (i+offset)%7+1;
    if ((i === 0 || calendar.getUTCDate() === 1) && column <= weeks-1 && (months.at(-1)?.column ?? -2) <= column-3) {
      months.push({column,label:heatMonth.format(calendar)});
    }
    const level = day < firstKnown ? 'unknown' : amount > 0 ? 1 + thresholds.filter(min => amount >= min).length : 0;
    const date = heatDate.format(calendar);
    const time = unlocks ? (day < firstKnown ? 'Время неизвестно' : amount > 0 && amount < .5 ? 'Меньше минуты' : duration(Math.round(amount))) : '';
    const earned = numeric(unlocks ? unlocks.get(day) ?? 0 : amount);
    return `<button type="button" class="heat-${level}" style="grid-column:${column};grid-row:${row}" tabindex="${day === today ? 0 : -1}"
      data-heat-day="${day}" data-date="${esc(date)}" data-time="${esc(time)}" data-earned="${earned}"
      aria-label="${esc([date,time,`Достижений: ${earned}`].filter(Boolean).join(' · '))}"></button>`;
  });
  return `<div class="desk-heat-scroll"><div class="desk-heat-chart" style="--weeks:${weeks}">
    <div class="desk-heat-months" aria-hidden="true">${months.map(({column,label}) => `<span style="grid-column:${column}">${label}</span>`).join('')}</div>
    <div class="desk-heat-weekdays" aria-hidden="true"><span>Пн</span><span>Ср</span><span>Пт</span><span>Вс</span></div>
    <div class="desk-heatmap" role="group" aria-label="Дни активности">${cells.join('')}</div>
    <div class="desk-heat-tooltip" aria-hidden="true" hidden><strong></strong><div>
      ${unlocks ? `<span class="desk-icon-text">${icon('clock',14)}<span data-heat-time></span></span>` : ''}
      <span class="desk-icon-text">${icon('trophy',14)}<span data-heat-earned></span></span>
    </div></div></div></div>`;
}

function streakPanel(days, today, firstKnown, total, unlocks) {
  const series = streaks(days,today);
  return `<section class="desk-panel desk-streak"><div><small>Текущая серия</small><strong class="desk-metric" data-glyph="flame">${icon('flame',17)}${series.current} дн.</strong></div>
    <div class="desk-week">${Array.from({length:7},(_,i) => {
      const day = today - 6 + i;
      return `<span class="${days.has(day) ? 'active' : ''}" title="${shortDay.format(calendarDate(day))}">${calendarDate(day).getUTCDate()}</span>`;
    }).join('')}</div></section>
    <section class="desk-panel desk-year"><h2 class="desk-heading">${icon('calendar',18)}За последний год</h2><div class="desk-year-values">
      ${unlocks ? '' : `<div><small>Самая длинная серия</small><strong class="desk-metric" data-glyph="flame">${icon('flame',16)}${series.best} дн.</strong></div>`}
      <div>${unlocks ? '<small title="Сумма записанных сессий за последние 365 дней">Время по сессиям</small>' : '<small>Получено достижений</small>'}<strong class="desk-metric">${icon(unlocks ? 'clock' : 'trophy',16)}${total}</strong></div>
    </div>${heatmap(days,today,firstKnown,147,unlocks)}
    ${button('desk-heat-year','Открыть годовую карту','calendar','quiet')}</section>`;
}

function feedMore(count) {
  return count > feedLimit ? `<div class="load-more">${button('desk-feed-more','Показать ещё','down')}</div>` : '';
}

function achievementDays(entries) {
  const days = new Map();
  for (const {item} of entries) if (item.unlocked && item.time) addDaily(days,dayNumber(item.time*1000),1);
  return days;
}

function achievementRarityLabel(item) {
  return Number.isFinite(item.percent) ?
    icon('trophy',14) + '<span' + (item.unlocked && isRare(item) ? ' class="rare-achievement-percent"' : '') + '>' +
      numeric(Math.round(item.percent*10)/10) + '%</span>' :
    '<span title="Редкость неизвестна" aria-label="Редкость неизвестна">—</span>';
}

function achievementItemRow(entry, locked = false) {
  const {game,item} = entry;
  return '<article class="ach-item">' +
    trophyIcon(item) +
    '<div class="ach-item-info"><strong>' + esc(item.name) + '</strong>' +
      (locked && (item.description || item.hidden) ? '<p>' + esc(item.description || 'Условие скрыто в Steam') + '</p>' : '') +
      '<a class="ach-item-game" href="' + gameHref(game,'achievements') + '">' + icon('steam',13) + esc(displayName(game)) + '</a>' +
    '</div>' +
    '<span class="ach-item-rarity">' + achievementRarityLabel(item) + '</span>' +
    (locked ? '' : '<div class="ach-item-date"><time datetime="' + new Date(item.time*1000).toISOString() + '">' +
      esc(achievementMomentLabel(item.time)) + '</time></div>') +
    '<a class="ach-item-open" href="' + gameHref(game,'achievements') + '" aria-label="Открыть достижения игры ' +
      esc(displayName(game)) + '">' + icon('right',16) + '</a>' +
  '</article>';
}

function achievementFeatureRow(entry) {
  const {game,item} = entry;
  return '<div class="ach-feature-row">' +
    trophyIcon(item) +
    '<div class="ach-feature-info"><strong>' + esc(item.name) + '</strong>' +
      '<small>' + esc(displayName(game)) + '</small></div>' +
    '<span class="ach-feature-date">' + esc(achievementMomentLabel(item.time)) + '</span>' +
    '<span class="ach-feature-rarity">' + achievementRarityLabel(item) + '</span>' +
  '</div>';
}

function achievementIncompleteGames() {
  return currentGames().filter(game => !game.hidden && game.steam).map(game => {
    const record = summaryFor(game);
    if (!record?.total || !Array.isArray(record.items)) return null;
    const remaining = record.items.filter(item => !item.unlocked);
    if (!remaining.length) return null;
    return {game,record,remaining,missing:remaining.length,
      ratio:record.unlocked/record.total*100,hours:gameHours(game)};
  }).filter(Boolean);
}

function compareAchievementPercent(a,b, order = 'common') {
  const direction = order === 'rare' ? 1 : -1;
  const rank = item => Number.isFinite(item.percent) ? item.percent * direction : Infinity;
  return rank(a) - rank(b) || a.name.localeCompare(b.name,'ru') || a.id.localeCompare(b.id);
}

function achievementMomentLabel(time) {
  const date = new Date(time*1000);
  return [String(date.getDate()).padStart(2,'0'),
    String(date.getMonth()+1).padStart(2,'0'),
    date.getFullYear()].join('.');
}

function earnedAchievementSortButton(label, field, ascending, descending) {
  const active = [ascending,descending].includes(earnedAchievementOrder);
  const reverse = earnedAchievementOrder === ascending;
  const direction = active ? (reverse ? ', по возрастанию' : ', по убыванию') : '';
  return `<button type="button" id="earned-sort-${field}" class="ach-history-sort" data-action="earned-achievement-sort"
    data-value="${field}" aria-pressed="${active}" aria-label="${label}${direction}">${label}
    <span aria-hidden="true">${active ? (reverse ? '↑' : '↓') : '↕'}</span></button>`;
}

function achievementBackdrop(game) {
  const id = game.steam?.appid;
  const art = gameArtwork(game);
  return art ? `<img alt="" src="${esc(art)}" data-art-kind="hero" data-steam-art="${id ?? ''}">` : '';
}

function achievementEarnedContent(earned, totalUnlocked) {
  const selected = achievementYear ? earned.filter(({item}) =>
    String(new Date(item.time*1000).getFullYear()) === achievementYear) : earned;
  const recent=selected.slice(0,5);
  const remaining=selected.slice(5);
  if (earnedAchievementOrder === 'oldest') remaining.sort((a,b)=>a.item.time-b.item.time);
  if (['rare','common'].includes(earnedAchievementOrder)) {
    remaining.sort((a,b)=>compareAchievementPercent(a.item,b.item,earnedAchievementOrder));
  }
  const since=Date.now()-7*24*60*60*1000;
  const lastWeek=earned.filter(({item})=>item.time*1000 >= since && item.time*1000 <= Date.now()).length;
  const now = performance.now();
  if (recent.length) recentRevealStartedAt ??= now;
  const elapsed = now - (recentRevealStartedAt ?? -Infinity);
  const historyDelay = 480 + Math.max(0,recent.length - 1) * 250;
  const reveal = recent.length > 0 && elapsed < historyDelay + 270;
  return '<div class="ach-earned-content' + (reveal ?
    ' ach-recent-reveal" style="--reveal-elapsed:' + elapsed + 'ms;--history-delay:' + historyDelay + 'ms"' : '"') + '>' +
    '<section class="ach-feature ach-earned-feature" aria-label="Недавние полученные достижения">' +
    (recent.length ? '<div class="achievement-banner">' + achievementBackdrop(recent[0].game) + achievementFeatureRow(recent[0]) + '</div>' : '') +
    '<div class="ach-earned-intro">' +
      '<div class="ach-intro-copy"><h1>Недавние достижения</h1>' +
        '<p>Последние разблокированные достижения<br>из ваших игр</p></div>' +
      '<div class="ach-hero-metrics">' +
        '<div class="ach-hero-metric ach-hero-total">' + icon('trophy',34) +
          '<div><strong>' + numeric(totalUnlocked) + '</strong><small>всего достижений</small></div></div>' +
        '<div class="ach-hero-metric ach-hero-week"><div><strong>+' + numeric(lastWeek) +
          '</strong><small>за последние 7 дней</small></div></div>' +
      '</div>' +
    '</div>' +
    '<div class="ach-feature-list">' +
      (recent.length ? recent.slice(1).map(achievementFeatureRow).join('') :
      '<p class="ach-feature-empty">В выбранном году нет полученных достижений с известной датой.</p>') +
    '</div></section>' +
    '<div class="ach-earned-history">' +
    (remaining.length ? '<div class="ach-items ach-history-table ach-earned-items">' +
      '<div class="ach-history-columns"><span>Достижение</span>' +
      earnedAchievementSortButton('Редкость','rarity','rare','common') +
      earnedAchievementSortButton('Получено','date','oldest','newest') + '</div>' +
      remaining.slice(0,feedLimit).map(entry=>achievementItemRow(entry)).join('') + '</div>' :
      '<p class="ach-empty">' + (recent.length ? 'Других достижений за выбранный период нет.' :
      'Попробуй выбрать другой год или обновить достижения Steam.') + '</p>') +
    feedMore(remaining.length) + '</div></div>';
}

function achievementLockedContent(locked) {
  const available=achievementIncompleteGames();
  const near=available.filter(entry => entry.ratio >= 80 && entry.missing <= 20);
  const candidates=near.length ? near : available;
  const featured=[...candidates].sort((a,b)=>b.hours-a.hours||b.ratio-a.ratio||a.missing-b.missing)[0];
  const other=[...available].filter(entry => entry !== featured)
    .sort((a,b)=>a.missing-b.missing||b.ratio-a.ratio||b.hours-a.hours).slice(0,5);
  const query=lockedSearch.trim().toLowerCase();
  const all=locked.filter(({game,item})=>!query || [displayName(game),item.name,item.description].join(' ').toLowerCase().includes(query)).sort((a,b)=>compareAchievementPercent(a.item,b.item,lockedAchievementOrder) ||
    displayName(a.game).localeCompare(displayName(b.game),'ru'));
  const remaining = featured ? [...featured.remaining].sort(compareAchievementPercent).slice(0,4) : [];
  const missing = featured?.missing ?? 0;
  const noun = {one:'достижение',few:'достижения',many:'достижений'}[achievementPlural.select(missing)];
  const art=gameArtwork(featured?.game);
  const feature=featured ? '<section class="ach-feature ach-locked-feature" aria-label="Игра с незавершёнными достижениями">' +
    (art ? `<img class="trace-landscape" alt="" src="${esc(art)}" data-steam-art="${featured.game.steam?.appid || ''}" data-art-kind="hero">` : '') +
    '<div class="ach-locked-spotlight"><a class="ach-feature-cover" href="' + gameHref(featured.game,'achievements') +
      '">' + cover(featured.game) + '</a><div class="ach-locked-info">' +
      '<h1><a href="' + gameHref(featured.game,'achievements') + '">' + esc(displayName(featured.game)) + '</a></h1>' +
      '<div class="ach-locked-count">' + icon('trophy',17) + '<strong>' + numeric(featured.record.unlocked) +
      ' / ' + numeric(featured.record.total) + '</strong> достижений <b>' +
      numeric(Math.round(featured.ratio)) + '%</b></div>' +
      '<div class="ach-progress-track" role="progressbar" aria-label="Прогресс достижений игры" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
        percent(featured.ratio) + '"><i style="width:' + percent(featured.ratio) + '%"></i></div>' +
      '<p>' + icon('clock',15) + duration(Math.round(featured.hours*60)) + ' в игре</p>' +
    '</div></div>' +
    '<div class="ach-locked-missing"><h2>' + icon('lock',18) + 'Осталось ' + numeric(missing) + ' ' + noun + '</h2>' +
      '<div class="ach-missing-list">' +
        remaining.map(item => '<div class="ach-missing-row">' + trophyIcon(item) +
          '<div><strong>' + esc(item.name) + '</strong><p>' +
          esc(item.description || (item.hidden ? 'Условие скрыто в Steam' : 'Описание недоступно')) +
          '</p></div><span class="ach-missing-rarity">' + achievementRarityLabel(item) + '</span></div>').join('') +
      '</div>' + (missing > remaining.length ? '<a class="ach-missing-more" href="' +
        gameHref(featured.game,'achievements') + '">Все достижения игры ' + icon('right',15) + '</a>' : '') +
    '</div></section>' :
    '<section class="ach-feature ach-feature-empty"><h1>Пока нет незавершённых игр</h1>' +
      '<p>Загрузи достижения Steam, чтобы увидеть оставшиеся цели.</p></section>';
  return feature +
    '<div class="ach-locked-columns">' +
      '<section class="ach-near-games"><header class="ach-column-heading"><h2>' + icon('trophy',19) +
        'Близкие к завершению</h2></header>' +
        (other.length ? other.map(({game,record,missing,ratio}) =>
          '<a class="ach-near-game" href="' + gameHref(game,'achievements') + '">' +
            cover(game) + '<div><strong>' + esc(displayName(game)) + '</strong>' +
            '<small>' + numeric(record.unlocked) + ' / ' + numeric(record.total) +
            ' · Осталось ' + numeric(missing) + '</small>' +
            '<div class="ach-progress-track" aria-hidden="true"><i style="width:' + percent(ratio) +
            '%"></i></div></div>' + icon('right',16) + '</a>'
        ).join('') : '<p class="ach-empty">Других незавершённых игр с загруженными достижениями нет.</p>') +
      '</section>' +
      '<section class="ach-locked-all"><header class="ach-column-heading ach-locked-list-head"><h2>' +
        icon('lock',19) + 'Все неполученные</h2>' + searchLine('locked-search','Поиск достижений',lockedSearch) +
        '<label>Сортировка <select id="ach-locked-order" aria-label="Сортировка заблокированных достижений">' +
          option('common','Популярные',lockedAchievementOrder) +
          option('rare','Редкие',lockedAchievementOrder) +
        '</select></label></header>' +
        (all.length ? '<div class="ach-items ach-history-table ach-locked-items">' +
          '<div class="ach-history-columns" aria-hidden="true"><span>Достижение</span><span>Редкость</span></div>' +
          all.slice(0,feedLimit).map(entry=>achievementItemRow(entry,true)).join('') + '</div>' :
          '<p class="ach-empty">Достижения не найдены.</p>') +
        feedMore(all.length) +
      '</section>' +
    '</div>';
}

function achievementsPage() {
  const entries=achievementEntries();
  const earned=entries.filter(({item})=>item.unlocked && item.time && Number.isFinite(item.time))
    .sort((a,b)=>b.item.time-a.item.time);
  const locked=lockedFeed ? entries.filter(({game,item})=>!item.unlocked && isInLibrary(game)) : [];
  const years=[...new Set(earned.map(({item})=>new Date(item.time*1000).getFullYear()))]
    .sort((a,b)=>b-a);
  return '<div id="desk-feed" class="achievements-v3">' +
    '<div class="ach-toolbar"><div class="ach-tabs" role="group" aria-label="Тип достижений">' +
      '<button type="button" data-action="desk-locked" data-value="earned" class="ach-tab' +
        (!lockedFeed ? ' is-active' : '') + '" aria-pressed="' + (!lockedFeed) + '">' +
        icon('trophy',16) + 'Полученные</button>' +
      '<button type="button" data-action="desk-locked" data-value="locked" class="ach-tab' +
        (lockedFeed ? ' is-active' : '') + '" aria-pressed="' + lockedFeed + '">' +
        icon('lock',16) + 'Не получены</button></div>' +
    (!lockedFeed && years.length ? '<label class="ach-select-label"><select id="desk-unlock-year" aria-label="Год получения">' +
      option('','Все годы',achievementYear) +
      years.map(year=>option(year,year,achievementYear)).join('') + '</select></label>' : '') +
    '</div>' +
    (lockedFeed ? achievementLockedContent(locked) : achievementEarnedContent(earned, entries.filter(({item})=>item.unlocked).length)) +
  '</div>';
}


function sessionContext(game) {
  const linked = new Map((game ? [game] : games().filter(item => !item.hidden)).filter(item => item.steam).map(item => [item.steam.appid,item]));
  const activity = state.steam?.activity;
  const events = sessionsWithLocalHistory(activity?.windows,state.steam?.localSessions,linked);
  const launches = [...linked.values()].filter(item => item.steam.lastPlayed).sort(byLastPlayed);
  const unlocks = new Map();
  const dailyUnlocks = new Map();
  for (const {item,game:owner} of achievementEntries(game)) {
    if (!item.unlocked || !item.time || !linked.has(owner.steam?.appid)) continue;
    const day = dayNumber(item.time*1000);
    addDaily(dailyUnlocks,day,1);
    const key = owner.steam.appid + ':' + day;
    const items = unlocks.get(key) ?? [];
    items.push(item);
    unlocks.set(key,items);
  }
  return { events, launches, unlocks, dailyUnlocks };
}

function sessionRows({events,launches,unlocks}, limit, modal = false) {
  if (!events.length) return `<p class="desk-panel desk-muted">${launches.length ? 'Steam передал дату последнего запуска. Длительность сессии пока неизвестна.' :
    modal ? 'Пока нет данных о запусках этой игры.' : 'Пока нет данных об игровых сессиях.'}</p>
    ${launches.slice(0,limit).map(item => `<article class="desk-panel desk-session"><div>${cover(item,'',{detailed:true})}<a href="${gameHref(item)}">${esc(displayName(item))}</a>
    <time class="desk-icon-text">${icon('calendar',14)}${steamDate(item.steam.lastPlayed)}</time></div></article>`).join('')}`;
  return events.slice(0,limit).map(({game,minutes,day,estimated,uncertain}) => {
    const earned = unlocks.get(game.steam.appid+':'+day) ?? [];
    const date = shortDay.format(calendarDate(day));
    const rounded = Math.round(minutes);
    const label = rounded ? duration(rounded) : 'меньше минуты';
    const approximate = estimated || uncertain;
    return `<article class="desk-panel desk-session"><div>${cover(game,'',{detailed:true})}<p>Играл <strong${approximate ? ' title="Прирост игрового времени в Steam между проверками"' : ''}>${label}</strong>
      ${modal ? '' : ` в <a href="${gameHref(game)}">${esc(displayName(game))}</a>`}
      ${earned.length ? `<small class="desk-icon-text">${icon('trophy',14)}Достижений за день · ${earned.length}</small>` : ''}</p><time class="desk-icon-text">${icon('calendar',14)}${date}</time></div>
      ${earned.length ? `<footer>${earned.slice(0,modal ? 12 : 6).map(item => trophyIcon(item,{tip:true})).join('')}${earned.length > (modal ? 12 : 6) ? `<small>ещё ${earned.length-(modal ? 12 : 6)}</small>` : ''}</footer>` : ''}</article>`;
  }).join('');
}

function openGameSessions(game, control, limit = 15) {
  if (!game?.steam) return;
  const context = sessionContext(game);
  control?.focus({preventScroll:true});
  const content = `<div class="dialog-body desk-session-modal">
    ${sessionRows(context,limit,true)}
    ${context.events.length > limit ? button('desk-game-sessions-more','Показать ещё','down','quiet',`data-limit="${limit+15}"`) : ''}
  </div>`;
  if (dialog.open && dialog.matches('.desk-sessions-dialog')) {
    const current = dialog.querySelector('.desk-session-modal');
    const scroll = current.scrollTop;
    current.outerHTML = content;
    const panel = dialog.querySelector('.desk-session-modal');
    panel.scrollTop = scroll;
    (panel.querySelector('[data-action="desk-game-sessions-more"]') ?? dialog.querySelector('[data-action="close-dialog"]')).focus({preventScroll:true});
  } else {
    showDialog('Игровые сессии',esc(displayName(game,true)),content,'desk-sessions-dialog');
  }
  imageFallbacks(dialog);
}

function sessionYear(events, today) {
  const activity = state.steam?.activity;
  const days = new Map();
  for (const event of events) if (event.day >= today-364 && event.day <= today) addDaily(days,event.day,event.minutes);
  const observed = activity?.startedAt ? Math.max(today-89,dayNumber(activity.startedAt)) : Infinity;
  return {days,first:events.reduce((value,event) => Math.min(value,event.day),observed)};
}

function openHeatYear(control) {
  const today = dayNumber(Date.now());
  const sessions = route.section !== 'achievements';
  let days, first = -Infinity, unlocks;
  if (sessions) {
    const {events,dailyUnlocks} = sessionContext(route.page === 'game' ? findByRoute(games()) : undefined);
    ({days,first} = sessionYear(events,today));
    unlocks = dailyUnlocks;
  } else days = achievementDays(achievementEntries());
  const start = calendarDate(today-364), end = calendarDate(today);
  control.focus({preventScroll:true});
  showDialog(sessions ? 'Игровая активность' : 'История достижений',
    `${shortDay.format(start)} — ${shortDay.format(end)}`,`<div class="dialog-body">${heatmap(days,today,first,365,unlocks)}</div>`,
    'desk-heat-dialog');
  const scroll = dialog.querySelector('.desk-heat-scroll');
  scroll.scrollLeft = scroll.scrollWidth;
}

function legacySessionsPage(game) {
  const context = sessionContext(game);
  const {events,launches,dailyUnlocks} = context;
  const today = dayNumber(Date.now()), {days,first} = sessionYear(events,today);
  const dailyMinutes = [...days.values()].reduce((sum,minutes) => sum+minutes,0);
  return `<div id="desk-feed" class="desk-split"><div>
    <div class="desk-feed-head"><h1 class="desk-heading">${icon('clock',20)}Игровые сессии</h1><div class="desk-feed-actions">
      ${button('steam-sync','Обновить','download','quiet',syncingSteam ? 'disabled' : '')}
    </div></div>
    ${steamMessage && (syncingSteam || steamError) ? `<p class="steam-message desk-muted" role="status">${esc(steamMessage)}</p>` : ''}
    ${sessionRows(context,feedLimit)}${feedMore(events.length || launches.length)}
  </div><aside>${streakPanel(days,today,first,duration(Math.round(dailyMinutes)),dailyUnlocks)}</aside></div>`;
}



function sessionDuration(minutes) {
  return minutes > 0 && minutes < .5 ? 'меньше минуты' : duration(Math.round(minutes));
}

function sessionRecordCount(count) {
  const form = new Intl.PluralRules('ru').select(count);
  return numeric(count) + ' ' + ({one:'запись',few:'записи'}[form] ?? 'записей');
}

function sessionSwitch(action, label, options, selected) {
  return `<div class="session-switch" role="group" aria-label="${label}">
    ${options.map(([value,name]) => `<button type="button" data-action="${action}" data-value="${value}"
      aria-pressed="${selected === value}">${name}</button>`).join('')}</div>`;
}

function sessionChartTooltip(point) {
  const multiple = point.games.length > 1;
  const extra = point.games.slice(3);
  const labels = multiple ? `<header><time>${esc(point.title)}</time><b>${sessionDuration(point.minutes)} всего</b></header>` : '';
  return `<div class="session-tip-content">${labels}
    ${point.games.slice(0,3).map(({game,minutes}) => `<div class="session-tip-game${multiple ? '' : ' is-single'}">
      ${cover(game,'',{detailed:true,eager:true})}<div>
        ${multiple ? '' : `<time>${esc(sessionGrouping === 'days' ? point.label : point.title)}</time>`}
        <span>${esc(displayName(game))}</span>
        <strong>${sessionDuration(minutes)}</strong>
      </div></div>`).join('')}
    ${extra.length ? `<footer><span>Другие игры · ${numeric(extra.length)}</span>
      <b>${sessionDuration(extra.reduce((sum,item) => sum+item.minutes,0))}</b></footer>` : ''}
    </div>`;
}

// Align each vertex with the original focusable chart column and its tooltip.
function activityArea(points, ceiling) {
  const vertices = points.map(({minutes}, index) =>
    `${index + .5},${100 - minutes / ceiling * 100}`).join(' ');
  const last = points.length - .5;
  return `<svg class="activity-area" aria-hidden="true" viewBox="0 0 ${points.length} 100" preserveAspectRatio="none">
    <defs><linearGradient id="activity-fill" x2="0" y2="1">
      <stop stop-color="currentColor" stop-opacity=".66"/>
      <stop offset="1" stop-color="currentColor" stop-opacity=".04"/>
    </linearGradient></defs>
    <polygon fill="url(#activity-fill)" points="0.5,100 ${vertices} ${last},100"/>
    <polyline points="${vertices}" vector-effect="non-scaling-stroke" fill="none" stroke="currentColor" stroke-width="3" stroke-linejoin="round"/>
  </svg>`;
}

function sessionActivityChart(data) {
  const points = sessionChartPoints(data,sessionGrouping);
  const max = Math.max(0,...points.map(point => point.minutes));
  const magnitude = 10 ** Math.floor(Math.log10(Math.max(1,max/300)));
  const step = [1,2,3,5,10].map(value => value*magnitude).find(value => value >= max/300);
  const divisions = Math.ceil(max/(step*60)) || 1;
  const options = sessionPeriod === 'all' ? [['months','По месяцам'],['years','По годам']] : [['days','По дням'],['weeks','По неделям'],['months','По месяцам']];
  const heading = {days:'по дням',weeks:'по неделям',months:'по месяцам',years:'по годам'}[sessionGrouping];
  const labelEvery = Math.max(1,Math.ceil(points.length/9));
  const area = route.section === 'stats' && max && points.length > 1 ?
    activityArea(points,divisions*step*60) : '';
  return `<section class="session-card session-chart-panel">
    <div class="session-panel-head"><h2>${icon('chart',19)}Игровое время ${heading}</h2>
      ${sessionSwitch('session-group','Группировка графика',options,sessionGrouping)}</div>
    ${max ? `<div class="session-chart-frame">
      <div class="session-chart-axis" aria-hidden="true">${Array.from({length:divisions+1},(_,index) =>
        `<span>${numeric((divisions-index)*step)} ч</span>`).join('')}</div>
      <div class="session-chart-scroll" aria-label="Игровое время за выбранный период">
        <div class="session-bars" style="--session-bars:${points.length};--session-ticks:${divisions}">
          ${area}
          ${points.map((point,index) => `<div class="session-bar-col">
            ${point.minutes ? `<button type="button" class="session-bar-track" data-session-bar
              ${sessionGrouping === 'days' ? `data-action="journal-day" data-day="${point.periodKey}"` : `data-action="stats-period-recap" data-mode="${sessionGrouping}" data-period="${point.periodKey}" aria-haspopup="dialog"`}
              aria-label="${esc([point.title,sessionDuration(point.minutes),...point.games.map(({game,minutes}) =>
                displayName(game) + ' — ' + sessionDuration(minutes))].join(', '))}">
              <i style="--session-height:${point.minutes/(divisions*step*60)*100}%;--item-delay:${Math.min(index,24)*12}ms"></i>
              <template>${sessionChartTooltip(point)}</template>
            </button>` : '<div class="session-bar-track"></div>'}
            <small aria-hidden="true">${index%labelEvery === 0 ? esc(point.label) : ''}</small></div>`).join('')}
        </div>
      </div></div><div class="session-chart-tooltip" role="tooltip" hidden></div>` :
      '<p class="session-empty">За этот период игровое время пока не записано.</p>'}
  </section>`;
}

function sessionTopRows(ranking, visual = false) {
  const max = ranking[0]?.minutes || 1;
  return `<ul class="session-top-list">${ranking.map(({game,count,minutes},index) => `<li>
    <a href="${gameHref(game)}" class="session-top-game${visual && index===0 ? ' is-leader' : ''}" style="--trace-tone:${lightingColor(game)}">${visual ? `<span class="analytics-rank">${index+1}</span>` : ''}${cover(game,'',{detailed:true})}
      <span class="session-top-copy"><strong>${esc(displayName(game))}</strong>
        ${visual ? `<span class="analytics-meter"><i style="width:${percent(minutes/max*100)}%"></i></span>` : `<small>${icon('clock',12)}${sessionRecordCount(count)}</small>`}</span>
      <strong class="session-top-time">${sessionDuration(minutes)}</strong>
    </a></li>`).join('')}</ul>`;
}

function sessionTopGames(data) {
  return `<section class="session-card session-top-panel">
    <div class="session-panel-head"><h2>${icon('game',19)}Топ игр за период</h2>
      ${data.ranking.length > 5 ? `<button type="button" class="session-text-action" data-action="session-top" aria-haspopup="dialog">Подробнее ${icon('right',15)}</button>` : ''}
    </div>${data.ranking.length ? sessionTopRows(data.ranking.slice(0,5),true) : '<p class="session-empty">Нет данных за этот период.</p>'}
  </section>`;
}

function sessionDelta(value, previous, mode) {
  if (!previous) return '';
  const difference = value - previous;
  const amount = mode === 'percent' ? Math.round(Math.abs(difference)/previous*100) : Math.abs(difference);
  if (!amount) return '';
  const sign = difference > 0 ? '+' : '−';
  const text = numeric(amount) + (mode === 'percent' ? '%' : '');
  return `<span class="session-delta ${difference < 0 ? 'is-down' : ''}" title="По сравнению с предыдущим таким же периодом">
    ${sign}${text}</span>`;
}

function sessionsPage(game) { return legacySessionsPage(game); }

function showSessionChartHover(event) {
  const target = event.target instanceof Element ? event.target : null;
  const from = target?.closest('[data-session-bar]');
  const to = event.relatedTarget instanceof Element ? event.relatedTarget.closest('[data-session-bar]') : null;
  if (!from || from === to) return;
  const panel = from.closest('.session-chart-panel');
  const tooltip = panel.querySelector('.session-chart-tooltip');
  const isLeaving = event.type === 'pointerout' || event.type === 'focusout';
  if (isLeaving) {
    if (!to && (event.type === 'focusout' || document.activeElement !== from)) tooltip.hidden = true;
    return;
  }
  tooltip.replaceChildren(from.querySelector('template').content.cloneNode(true));
  tooltip.hidden = false;
  imageFallbacks(tooltip);
  const anchor = from.querySelector('i').getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const viewport = panel.closest('.section-dialog-body')?.getBoundingClientRect();
  const center = anchor.left + anchor.width/2 - box.left;
  const left = Math.max(8,Math.min(center-tooltip.offsetWidth/2,box.width-tooltip.offsetWidth-8));
  const above = anchor.top-tooltip.offsetHeight-10 >= Math.max(0,viewport?.top ?? 0);
  tooltip.classList.toggle('is-below',!above);
  tooltip.style.setProperty('--session-tip-arrow',Math.max(12,Math.min(center-left,tooltip.offsetWidth-12)) + 'px');
  tooltip.style.left = left + 'px';
  tooltip.style.top = (above ? anchor.top-tooltip.offsetHeight-10 : anchor.top+10) - box.top + 'px';
}

for (const event of ['pointerover','pointerout','focusin','focusout']) {
  sectionDialog.addEventListener(event,showSessionChartHover);
}


async function importSteamLog(file) {
  const account = state.steam?.account;
  if (!account) return;
  if (file.size > 20 * 1024 * 1024) return notify('Журнал Steam превышает 20 МБ.',true);
  try {
    const sessions = parseSteamProcessLog(await file.text());
    if (!sessions.length) return notify('Не найдены завершённые сессии. Выбери gameprocess_log.txt.',true);
    if (account !== state.steam?.account) return;
    const old = state.steam.localSessions ?? [];
    const unique = new Map([...old,...sessions].map(item => [[item.appid,item.startedAt,item.endedAt].join(':'),item]));
    const localSessions = [...unique.values()].sort((a,b)=>b.endedAt-a.endedAt).slice(0,10000);
    const library = new Set(state.games.map(game => game.steam?.appid));
    const matched = localSessions.filter(item => library.has(item.appid)).length;
    commit({...state,steam:{...state.steam,localSessions}}, `Сессий из журнала по играм библиотеки · ${numeric(matched)}`);
  } catch (error) { notify(error.message || 'Не удалось прочитать журнал Steam.',true); }
}

const statsPeriods = {
  weeks: {count:10, label:'По неделям', title:'Итоги недели', unit:'недели', topLimit:3},
  months: {count:12, label:'По месяцам', title:'Итоги месяца', unit:'месяца', topLimit:5},
  years: {count:7, label:'По годам', title:'Итоги года', unit:'года', topLimit:10}
};
const statsMonth = new Intl.DateTimeFormat('ru',{month:'short',timeZone:'UTC'});
const statsMonthYear = new Intl.DateTimeFormat('ru',{month:'long',year:'numeric',timeZone:'UTC'});
const statsWeekDates = new Intl.DateTimeFormat('ru',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
const monthDay = new Intl.DateTimeFormat('ru',{day:'2-digit',month:'2-digit',timeZone:'UTC'});
const statsDay = date => Math.floor(date.getTime()/86400000);

function statsSessionEvents() {
  const linked = new Map(games().filter(game => game.steam && !game.hidden).map(game => [game.steam.appid,game]));
  const events = sessionsWithLocalHistory(state.steam?.activity?.windows,state.steam?.localSessions,linked);
  return withArchivedActivity(events,state.steam?.activityDays,linked);
}

function statsPeriodKey(day, mode) {
  if (mode === 'weeks') return Math.floor((day+3)/7);
  const date = calendarDate(day);
  return mode === 'years' ? date.getUTCFullYear() : date.getUTCFullYear()*12+date.getUTCMonth();
}

function statsPeriodDate(key, mode) {
  if (mode === 'weeks') return calendarDate(key*7-3);
  if (mode === 'years') return new Date(Date.UTC(key,0,1));
  return new Date(Date.UTC(Math.floor(key/12),key%12,1));
}

function statsPeriodLabel(key, mode, short = false) {
  const first = statsPeriodDate(key,mode);
  if (mode === 'years') return short ? String(key) : key + ' год';
  if (mode === 'months') return (short ? statsMonth : statsMonthYear).format(first).replace(/\.$/,'');
  const last = statsPeriodDate(key+1,mode);
  last.setUTCDate(last.getUTCDate()-1);
  return short ? monthDay.format(first) : statsWeekDates.formatRange(first,last);
}

function periodRecapMetrics(mode, daily, total, gameCount, achievements, from, to) {
  const metrics = [
    ['Игровых дней',numeric(daily.size)],
    ['Игр запущено',numeric(gameCount)],
    ['Получено достижений',numeric(achievements.length)]
  ];
  if (mode === 'weeks') return metrics;
  const [bestDay,bestMinutes] = [...daily].sort(([dayA,minutesA],[dayB,minutesB])=>
    minutesB-minutesA || dayB-dayA)[0];
  metrics.push(
    ['В среднем за игровой день',sessionDuration(total/daily.size)],
    ['Самый игровой день',sessionDuration(bestMinutes),shortDay.format(calendarDate(bestDay))]
  );
  if (mode === 'months') return metrics;

  const months = new Set([...daily.keys()].map(day=>statsPeriodKey(day,'months')));
  const gamesWithUnlocks = new Set(achievements.map(({game})=>game.id));
  const perfect = games().filter(game => {
    if (game.hidden) return false;
    const record = summaryFor(game);
    if (trophyFor(record) !== 'platinum') return false;
    const unlocked = recentUnlocks(record);
    if (unlocked.length !== record.total || !unlocked.every(item=>item.time > 0)) return false;
    const finish = dayNumber(unlocked[0].time*1000);
    return finish >= from && finish < to && unlocked[0].time*1000 <= Date.now();
  }).length;
  return [...metrics,
    ['Активных месяцев',numeric(months.size)],
    ['Лучшая серия игровых дней',numeric(streaks(daily,to-1,from).best)+' дн.'],
    ['Игр с новыми достижениями',numeric(gamesWithUnlocks.size)],
    ['Редких достижений',numeric(achievements.filter(({item})=>isRare(item)).length)],
    ['Игр на «Идеально»',numeric(perfect)]
  ];
}

function statsPeriodActivity(mode, key, sessions, now) {
  const from = statsDay(statsPeriodDate(key,mode));
  const to = Math.min(statsDay(statsPeriodDate(key+1,mode)),dayNumber(now)+1);
  return {from,to,events:sessions.filter(({day,minutes})=>day >= from && day < to && minutes > 0)};
}

function openStatsPeriod(control) {
  const key = Number(control.dataset.period);
  if (!Number.isSafeInteger(key)) return;
  const now = Date.now();
  const mode = control.dataset.mode;
  if (!Object.hasOwn(statsPeriods,mode)) return;
  const activity = statsPeriodActivity(mode,key,statsSessionEvents(),now);
  if (!activity.events.length) return;
  control.focus({preventScroll:true});
  showStatsPeriod(mode,key,activity,now);
}

function recapRanking(entries, limit, row) {
  return '<ol class="period-recap-ranking" role="list">' + entries.slice(0,limit).map((entry,index)=>
    '<li>'+row(entry,'<span class="period-recap-rank" aria-hidden="true">'+(index+1)+'</span>')+'</li>'
  ).join('')+'</ol>';
}

function showStatsPeriod(mode, key, {from,to,events}, now) {
  const inPeriod = day => day >= from && day < to;
  const period = statsPeriods[mode];
  const ranked = sessionRank(events);
  const daily = new Map();
  for (const {day,minutes} of events) addDaily(daily,day,minutes);
  const total = [...daily.values()].reduce((sum,minutes)=>sum+minutes,0);
  const achievements = achievementEntries().filter(({item})=>item.unlocked && item.time > 0 &&
    item.time*1000 <= now && inPeriod(dayNumber(item.time*1000)));
  const rarity = item => Number.isFinite(item.percent) ? item.percent : Infinity;
  const rankedAchievements = [...achievements].sort((a,b)=>rarity(a.item)-rarity(b.item) || b.item.time-a.item.time);
  const metrics = periodRecapMetrics(mode,daily,total,ranked.length,achievements,from,to);
  dialog.className = 'period-recap-dialog';
  dialog.innerHTML = [
    '<div class="period-recap-inner" data-recap-period="'+mode+'">',
    '<div class="period-recap-art" aria-hidden="true"></div><div class="period-recap-light" aria-hidden="true"></div>',
    '<div class="period-recap-close">'+iconButton('close-dialog','Закрыть','x')+'</div>',
    '<header class="period-recap-header"><p class="period-recap-date">'+esc(statsPeriodLabel(key,mode))+'</p>',
    '<h2 id="dialog-title">'+period.title+'</h2>',
    '<strong class="period-recap-total">'+esc(sessionDuration(total))+'</strong>',
    '<p class="period-recap-caption">Игровое время · по записанным сессиям</p></header>',
    '<dl class="period-recap-metrics">',
    metrics.map(([label,value,detail],index)=>
      '<div style="--recap-delay:'+(760+index*73)+'ms"><dt>'+esc(label)+'</dt><dd>'+esc(value)+'</dd>'+
      (detail ? '<dd class="period-recap-metric-detail">'+esc(detail)+'</dd>' : '')+'</div>'
    ).join('')+'</dl>',
    '<div class="period-recap-highlights"><section><h3>Топ игр '+period.unit+'</h3>',
    recapRanking(ranked,period.topLimit,({game,minutes},rank)=>{
      const name = esc(displayName(game));
      return '<a href="'+gameHref(game)+'">'+rank+cover(game,'',{detailed:true})+'<span><strong title="'+name+'">'+name+
        '</strong><small>'+esc(sessionDuration(minutes))+'</small></span></a>';
    }),
    '</section><section><h3>Топ достижений по редкости</h3>',
    rankedAchievements.length ? recapRanking(rankedAchievements,period.topLimit,({game,item},rank)=>{
      const title = esc(item.name);
      const gameName = esc(displayName(game));
      const share = Number.isFinite(item.percent) ? numeric(Math.round(item.percent*10)/10)+'%' : '';
      return '<a href="'+gameHref(game,'achievements')+'">'+rank+trophyIcon(item)+
        '<span><strong title="'+title+'">'+title+'</strong><small class="period-recap-ranking-meta">'+
        '<span title="'+gameName+'">'+gameName+'</span>'+
        (share ? '<span title="'+share+' игроков Steam" aria-label="'+share+' игроков Steam">'+share+'</span>' : '')+
        '</small></span></a>';
    }) :
      '<p class="period-recap-caption">За этот период достижений нет.</p>',
    '</section></div></div>'
  ].join('');
  dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector('[data-action="close-dialog"]').focus({preventScroll:true});
  imageFallbacks(dialog);
}

function dueStatsPeriods(now) {
  const today = dayNumber(now);
  const date = calendarDate(today);
  const periods = [['months',statsPeriodKey(today,'months')-1],['weeks',statsPeriodKey(today,'weeks')-1]];
  if (date.getUTCMonth() === 11 && date.getUTCDate() === 31) periods.unshift(['years',date.getUTCFullYear()]);
  return periods;
}

function showResultOnce(storageKey, value, show) {
  const previous = localStorage.getItem(storageKey);
  localStorage.setItem(storageKey,value);
  try {
    show();
  } catch (error) {
    if (previous === null) localStorage.removeItem(storageKey);
    else localStorage.setItem(storageKey,previous);
    throw error;
  }
}

function showQueuedCompletion() {
  for (const game of currentGames()) {
    const record = summaryFor(game);
    if (game.hidden || trophyFor(record) !== 'platinum') continue;
    const notice = completionNotice(record);
    if (!notice?.automatic || !notice.pending) continue;
    const storageKey = completionKey(record) + ':automatic';
    if (localStorage.getItem(storageKey) === notice.event) continue;
    showResultOnce(storageKey,notice.event,()=>showCompletionResults(game,record));
    return true;
  }
  return false;
}

async function maybeShowAutomaticResults() {
  const account = state.steam?.account;
  const ready = () => autoRecapReady && account && account === state.steam?.account &&
    !dialog.open && !route.section && route.page === 'library' && !syncingSteam && !document.hidden;
  if (!ready()) return;
  const storagePrefix = STORAGE_KEY + ':period-recaps:' + account;
  const open = () => {
    if (!ready()) return;
    if (showQueuedCompletion()) return;
    const now = Date.now();
    if (route.page !== 'library' || route.section || route.trophy || dayNumber(now) !== autoRecapVisitDay) return;
    const due = dueStatsPeriods(now).filter(([mode,key])=>
      Number(localStorage.getItem(storagePrefix + ':' + mode)) < key);
    if (!due.length) return;
    const sessions = statsSessionEvents();
    for (const [mode,key] of due) {
      const activity = statsPeriodActivity(mode,key,sessions,now);
      if (!activity.events.length) continue;
      const storageKey = storagePrefix + ':' + mode;
      showResultOnce(storageKey,String(key),()=>showStatsPeriod(mode,key,activity,now));
      break;
    }
  };
  try {
    if (navigator.locks) await navigator.locks.request(storagePrefix,open);
    else open();
  } catch (error) {
    console.warn('PLAYTRACE recap:',error);
  }
}

function checkRecapsOnVisit() {
  autoRecapVisitDay = dayNumber(Date.now());
  void maybeShowAutomaticResults();
}


function analyticsContext() {
  const context = sessionContext();
  const linked = new Map(games().filter(game=>game.steam && !game.hidden).map(game=>[game.steam.appid,game]));
  context.events = withArchivedActivity(context.events,state.steam?.activityDays,linked)
    .sort((a,b)=>b.day-a.day || (b.observedTo??0)-(a.observedTo??0));
  return context;
}

function analyticsPanel(title,glyph,body,cls='',action='') {
  return '<section class="session-card analytics-panel '+cls+'"><div class="session-panel-head"><h2>'+
    icon(glyph,19)+title+'</h2>'+action+'</div>'+body+'</section>';
}

function analyticsLibrary(library, totals) {
  const counts = countGameStatuses(library,summaryFor);
  const total = library.length;
  const rate = value => total ? value/total*100 : 0;
  const complete = counts.perfect+counts.beaten;
  const fmt = value => numeric(Math.round(value*10)/10)+'%';
  const labels = [['perfect','Идеально','Все достижения получены','#a7e4c9'],
    ['beaten','Пройдено','Отмечено прохождение','#8bbcd0'],
    ['active','Начато','Есть игровой прогресс','#758a9a'],
    ['unstarted','Не начато','Нет игрового прогресса','#3c4b57']];
  const progress = total ? fmt(rate(complete)) : '—';
  const achRate = totals.total ? totals.unlocked/totals.total*100 : 0;
  return `<div class="trace-library-grid">
    ${analyticsPanel('Прогресс прохождения','layers',`
      <div class="trace-library-result"><strong>${progress}</strong><span>${numeric(complete)} из ${numeric(total)} игр пройдено</span></div>
      <div class="trace-library-meter" role="img" aria-label="Пройдено ${progress}">${labels.map(([key,,,color])=>
        counts[key] ? `<i style="--tone:${color};flex:${counts[key]}"></i>` : '').join('')}</div>
      <div class="trace-library-statuses">${labels.map(([key,label,description,color])=>`
        <button type="button" class="trace-status-row" data-action="stats-library-status" data-value="${key}" style="--tone:${color}">
          <i></i><span><strong>${label}</strong><small>${description}</small></span><b>${numeric(counts[key])}</b><small>${fmt(rate(counts[key]))}</small>${icon('right',16)}
        </button>`).join('')}</div>`,'trace-library-progress',
      '<a class="session-text-action" href="#all-games">Все игры '+icon('right',15)+'</a>')}
    ${analyticsPanel('Прогресс достижений','trophy',`
      <div class="trace-ach-overview">
        <div class="trace-ach-ring" style="--rate:${percent(achRate)}%" role="img" aria-label="Получено ${totals.total ? fmt(achRate) : 'нет данных'} достижений"><div><strong>${totals.total ? fmt(achRate) : '—'}</strong><small>получено</small></div></div>
        <div class="trace-ach-facts">
          <div><small>Получено</small><strong>${numeric(totals.unlocked)}</strong></div>
          <div><small>Осталось</small><strong>${numeric(Math.max(0,totals.total-totals.unlocked))}</strong></div>
          <div><small>Всего известных достижений</small><strong>${numeric(totals.total)}</strong></div>
        </div>
      </div>
      <p class="trace-note">Учитываются достижения, данные о которых уже получены из Steam.</p>`,'trace-ach-progress',
      '<a class="session-text-action" href="#achievements">Достижения '+icon('right',15)+'</a>')}
  </div>`;
}

function analyticsAchievements(dated) {
  const known=dated.filter(({item})=>Number.isFinite(item.percent));
  const rare=known.filter(({item})=>item.percent<10).length;
  const ultra=known.filter(({item})=>item.percent<3).length;
  const groups=new Map();
  for (const {game} of dated) {
    const entry=groups.get(game.id)??{game,count:0};entry.count++;groups.set(game.id,entry);
  }
  const ranked=[...groups.values()].sort((a,b)=>b.count-a.count || displayName(a.game).localeCompare(displayName(b.game),'ru'));
  const metric=(glyph,label,value,tip='')=>'<div'+(tip?' title="'+esc(tip)+'"':'')+'>'+icon(glyph,24)+'<span><small>'+label+'</small><strong>'+value+'</strong></span></div>';
  return analyticsPanel('Достижения за период','trophy',
    '<div class="analytics-ach-metrics">'+metric('game','Игр с достижениями',numeric(ranked.length))+
    metric('trophy','Редкие',known.length?numeric(rare):'—','Менее 10% игроков Steam')+
    metric('gem','Очень редкие',known.length?numeric(ultra):'—','Менее 3% игроков Steam; входят в число редких')+'</div>'+
    '<div class="analytics-subheading">Больше всего достижений</div>'+
    (ranked.length?'<div class="analytics-ach-ranking">'+ranked.slice(0,3).map(({game,count})=>
      '<a href="'+gameHref(game,'achievements')+'">'+cover(game,'',{detailed:true})+'<strong>'+esc(displayName(game))+'</strong><b>+'+numeric(count)+'</b></a>').join('')+'</div>':
      '<p class="session-empty">Нет датированных достижений за период.</p>'),
    'analytics-achievements','<a class="session-text-action" href="#achievements">Достижения '+icon('right',15)+'</a>');
}

function analyticsSessionSummary(data) {
  const count=data.events.length, days=new Set(data.events.map(event=>event.day)).size;
  const longest=data.events.reduce((max,event)=>Math.max(max,event.minutes),0);
  const metrics=[
    ['game','Игровых записей',numeric(count)],
    ['chart','В среднем на запись',count?sessionDuration(data.metrics.minutes/count):'—'],
    ['trophy','Самая длинная запись',count?sessionDuration(longest):'—'],
    ['flame','Текущая серия (все дни)',numeric(data.metrics.currentStreak)+' дн.'],
    ['calendar','Записей в игровой день',days?numeric(Math.round(count/days*10)/10):'—']
  ];
  return analyticsPanel('Сводка по сессиям','clock','<div class="analytics-session-metrics">'+metrics.map(([glyph,label,value])=>
    '<div>'+icon(glyph,24)+'<span><small>'+label+'</small><strong>'+value+'</strong></span></div>').join('')+
    '</div>','analytics-summary','<button class="session-text-action" data-action="stats-journal">Журнал '+icon('right',15)+'</button>');
}

const periodOptions = [['7','7 дней'],['30','30 дней'],['90','90 дней'],['all','Всё время']];
const journalDateFormat = new Intl.DateTimeFormat('ru-RU',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'});
function journalDayFilter() {
  const match = /^day-(-?\d+)$/.exec(route.id ?? '');
  const day = match ? Number(match[1]) : null;
  return Number.isSafeInteger(day) && day >= dayNumber(new Date(2003,0,1)) && day <= dayNumber(Date.now()) ? day : null;
}
function journalData() {
  return sessionJournalData(analyticsContext(),journalPeriod,{query:journalQuery,day:journalDayFilter()});
}
function journalDate(day,today) {
  const formatted = journalDateFormat.format(calendarDate(day));
  return day === today ? 'Сегодня, '+formatted : day === today-1 ? 'Вчера, '+formatted : formatted;
}
function journalEntry(data,event) {
  const {game,day,minutes} = event;
  const id = sessionEventKey(event);
  const earned = data.context.unlocks.get(id) ?? [];
  return `<button class="trace-journal-row" type="button" data-action="journal-select" data-key="${id}" data-game-id="${esc(game.id)}" aria-pressed="${id===journalSelected}" style="--trace-tone:${lightingColor(game)}">
    ${wideCover(game,true,{lazy:true})}<span class="trace-journal-name"><strong>${esc(displayName(game))}</strong>
    ${earned.length ? `<small class="trace-journal-earned">${icon('trophy',14)} +${numeric(earned.length)} за день</small>` : ''}</span>
    <span class="trace-journal-duration">${icon('clock',16)} <b>${sessionDuration(minutes)}</b></span>${icon('right',17)}
  </button>`;
}
function journalSelectedEvent(data) {
  const selected = data.events.slice(0,journalLimit).find(event=>sessionEventKey(event)===journalSelected);
  if (selected) return selected;
  const first = data.events[0];
  journalSelected = first ? sessionEventKey(first) : '';
  return first;
}
function journalDetails(data,event) {
  if (!event) return '<div class="trace-journal-empty"><h2>Нет выбранной записи</h2><p>Записи появятся здесь после синхронизации игрового времени.</p></div>';
  const {game,day,minutes,local,estimated,uncertain}=event;
  const earned=data.context.unlocks.get(sessionEventKey(event)) ?? [];
  const art=gameArtwork(game);
  const source=uncertain ? 'Игровое время зафиксировано при синхронизации. Часть времени могла относиться к предыдущим дням.' :
    estimated ? (local ? 'Время из журнала Steam и прирост при синхронизации.' : 'Прирост игрового времени по данным Steam.') : local ? 'Игровое время из журнала Steam.' : 'Записанное игровое время.';
  return `<article class="trace-journal-detail" data-game-id="${esc(game.id)}" style="--trace-tone:${lightingColor(game)}">
    <div class="trace-detail-hero">
      ${art ? `<img class="trace-detail-art" src="${esc(art)}" alt="" decoding="async" referrerpolicy="no-referrer" data-steam-art="${game.steam.appid}" data-art-kind="hero">` : ''}
      <div class="trace-detail-title"><small>${icon('calendar',15)} ${esc(journalDate(day,data.today))}</small><h2>${esc(displayName(game))}</h2></div>
    </div>
    <div class="trace-detail-body">
      <div class="trace-detail-facts">
        <div>${icon('clock',19)}<small>Игровое время за день</small><strong>${sessionDuration(minutes)}</strong></div>
        <div>${icon('trophy',19)}<small>Зафиксировано достижений за день</small><strong>${earned.length ? '+'+numeric(earned.length) : '—'}</strong></div>
      </div>
      ${earned.length ? `<section class="trace-detail-unlocks"><h3>Достижения за этот день</h3><ul>${earned.slice(0,8).map(item=>`<li>${trophyIcon(item,{tip:true})}<span>${esc(item.name)}</span></li>`).join('')}</ul>
        ${earned.length>8 ? `<a href="${gameHref(game,'achievements')}" class="session-text-action">Ещё ${numeric(earned.length-8)} ${icon('right',15)}</a>` : ''}</section>` : ''}
      <p class="trace-note">${source} Записи объединены по игре и календарному дню.${earned.length ? '' : ' Данных о полученных достижениях за этот день нет.'}</p>
      <a class="btn btn-primary trace-detail-open" href="${gameHref(game)}">Карточка игры ${icon('right',18)}</a>
    </div>
  </article>`;
}
function journalList(data) {
  const groups=groupSessionDays(data.events.slice(0,journalLimit));
  // Use complete day totals even when pagination splits a day.
  const completeDays=new Map(groupSessionDays(data.events).map(group=>[group.day,group.minutes]));
  return `<div id="trace-journal-list" class="trace-journal-list">
    <div class="trace-journal-label"><h2>История игр</h2><small>${sessionRecordCount(data.events.length)}</small></div>
    ${groups.length ? groups.map(({day,events})=>`<section class="trace-journal-day">
      <header><h3>${esc(journalDate(day,data.today))}</h3><small>${sessionDuration(completeDays.get(day))}</small></header>
      ${events.map(event=>journalEntry(data,event)).join('')}
    </section>`).join('') : `<p class="trace-journal-empty">${journalQuery.trim() ? 'По запросу ничего не найдено.' : 'За выбранный период игровых записей пока нет.'}</p>`}
    ${data.events.length>journalLimit ? '<div class="load-more">'+button('journal-more','Показать ещё','down','quiet')+'</div>' : ''}
  </div>`;
}
function sessionOverview() {
  const data=journalData();
  const selected=journalSelectedEvent(data);
  const day=journalDayFilter();
  return `<div id="desk-feed" class="session-dashboard trace-journal">
    <div class="session-dashboard-head"><h1>Игровые сессии</h1>${button('steam-sync','Обновить','refresh','quiet',syncingSteam?'disabled':'')}</div>
    <div class="trace-journal-toolbar">${searchLine('journal-search','Поиск по играм',journalQuery)}
      ${day===null ? sessionSwitch('journal-period','Период',periodOptions,journalPeriod) :
        `<button class="trace-day-filter" data-action="journal-clear-day">${icon('calendar',16)} ${esc(journalDateFormat.format(calendarDate(day)))} ${icon('x',16)}</button>`}
    </div>
    ${steamMessage&&(syncingSteam||steamError)?'<p class="steam-message" role="status">'+esc(steamMessage)+'</p>':''}
    <div class="trace-journal-layout">${journalList(data)}<aside id="trace-journal-details" aria-label="Подробности записи">${journalDetails(data,selected)}</aside></div>
  </div>`;
}
function updateJournalList({animate = false} = {}) {
  const data=journalData();
  const selected=journalSelectedEvent(data);
  const list=sectionDialog.querySelector('#trace-journal-list');
  const details=sectionDialog.querySelector('#trace-journal-details');
  if (!list || !details) return;
  const next=parseView(journalList(data)).firstElementChild;
  updateViewChildren(list,next);
  const nextDetails=journalDetails(data,selected);
  if (renderedParts.get(details)!==nextDetails) {
    details.innerHTML=nextDetails;
    renderedParts.set(details,nextDetails);
    imageFallbacks(details);
    if (animate && selected) details.firstElementChild.classList.add('trace-detail-enter');
  }
  setSectionLight();
}
function selectJournalEntry(control) {
  const data=journalData();
  const event=data.events.find(entry=>sessionEventKey(entry)===control.dataset.key);
  if (!event) return;
  journalSelected=control.dataset.key;
  sectionDialog.querySelectorAll('[data-action="journal-select"]').forEach(row=>row.setAttribute('aria-pressed',String(row===control)));
  const details=sectionDialog.querySelector('#trace-journal-details');
  const next=journalDetails(data,event);
  if (renderedParts.get(details)!==next) {
    details.innerHTML=next;
    renderedParts.set(details,next);
    details.firstElementChild.classList.add('trace-detail-enter');
    imageFallbacks(details);
  }
  setSectionLight();
  if (journalCompact.matches) {
    control.focus({preventScroll:true});
    showDialog('Игровая запись','',`<div class="dialog-body">${next}</div>`,'trace-session-sheet');
    imageFallbacks(dialog);
  }
}
function statsCards(cards) {
  return '<div class="session-kpis trace-stats-kpis" style="--metric-count:'+cards.length+'">'+cards.map(([glyph,label,value,delta=''])=>
    '<section class="session-card session-kpi"><div class="session-kpi-icon">'+icon(glyph,22)+'</div><div><small>'+label+'</small><div class="session-kpi-value"><strong>'+value+'</strong>'+delta+'</div></div></section>').join('')+'</div>';
}
function statsPage() {
  const lifetime=statsTab==='library';
  let content;
  if (lifetime) {
    const library=currentGames().filter(game=>!game.hidden);
    const totals=collectionTotals(library,summaryFor);
    const trackedSteam=games().filter(game=>game.steam&&!game.hidden);
    const steamMinutes=collectionTotals(trackedSteam,()=>null).minutes;
    content=statsCards([
      ['game','Игр в библиотеке',numeric(library.length)],
      ['clock','Общее время Steam',sessionDuration(steamMinutes)],
      ['trophy','Получено достижений',numeric(totals.unlocked)]
    ])+analyticsLibrary(library,totals);
  } else {
    const context=analyticsContext();
    const data=sessionDashboardData(context,sessionPeriod);
    const now=Date.now();
    const first=sessionPeriod==='all'?-Infinity:data.today-Number(sessionPeriod)+1;
    const dated=achievementEntries().filter(({item})=>item.unlocked && item.time>0 && item.time*1000<=now && dayNumber(item.time*1000)>=first);
    const distinctDays=new Set(data.events.map(event=>event.day)).size;
    content=statsCards([
      ['clock','Игровое время',sessionDuration(data.metrics.minutes),sessionDelta(data.metrics.minutes,data.previous?.minutes,'percent')],
      ['game','Игр за период',numeric(data.ranking.length)],
      ['calendar','Игровых дней',numeric(distinctDays)],
      ['trophy','Получено достижений','+'+numeric(dated.length)]
    ])+'<div class="trace-stats-main">'+sessionActivityChart(data)+sessionTopGames(data)+'</div>'+
    '<div class="trace-stats-secondary">'+analyticsAchievements(dated)+analyticsSessionSummary(data)+'</div>';
  }
  return '<div id="desk-feed" class="session-dashboard analytics-dashboard trace-stats '+(lifetime?'trace-stats-library':'trace-stats-activity')+'">'+
    '<div class="session-dashboard-head"><h1>Статистика</h1>'+
    button('steam-sync','Обновить','refresh','quiet',syncingSteam?'disabled':'')+'</div>'+
    '<div class="trace-stats-toolbar">'+sessionSwitch('stats-tab','Раздел статистики',[['activity','Активность'],['library','Библиотека']],statsTab)+
    (lifetime?'':sessionSwitch('session-period','Период',periodOptions,sessionPeriod))+'</div>'+
    (steamMessage&&(syncingSteam||steamError)?'<p class="steam-message" role="status">'+esc(steamMessage)+'</p>':'')+content+'</div>';
}

function showHeatDay(event) {
  const cell = event.target.closest('[data-heat-day]');
  if (!cell) return;
  const chart = cell.closest('.desk-heat-chart');
  const tooltip = chart.querySelector('.desk-heat-tooltip');
  const time = tooltip.querySelector('[data-heat-time]');
  tooltip.querySelector('strong').textContent = cell.dataset.date;
  if (time) time.textContent = cell.dataset.time;
  tooltip.querySelector('[data-heat-earned]').textContent = cell.dataset.earned;
  tooltip.hidden = false;
  const bounds = chart.getBoundingClientRect();
  const viewport = chart.parentElement.getBoundingClientRect();
  const target = cell.getBoundingClientRect();
  const maxX = Math.min(bounds.right,viewport.right)-tooltip.offsetWidth;
  const left = Math.max(Math.max(bounds.left,viewport.left),Math.min(maxX,target.left + (target.width-tooltip.offsetWidth)/2));
  const above = target.top-tooltip.offsetHeight-5 >= bounds.top;
  tooltip.style.left = left-bounds.left+'px';
  tooltip.style.top = (above ? target.top-tooltip.offsetHeight-5 : target.bottom+5)-bounds.top+'px';
}
for (const event of ['pointerover','click','focusin']) document.addEventListener(event,showHeatDay);
document.addEventListener('pointerout',event => {
  const chart = event.target.closest('.desk-heat-chart');
  if (chart && !chart.contains(event.relatedTarget)) chart.querySelector('.desk-heat-tooltip').hidden = true;
});
document.addEventListener('keydown',event => {
  const cell = event.target.closest('[data-heat-day]');
  if (!cell) return;
  const steps = {ArrowLeft:-7,ArrowRight:7,ArrowUp:-1,ArrowDown:1};
  const step = steps[event.key];
  if (!step) return;
  event.preventDefault();
  const grid = cell.parentElement;
  const next = grid.querySelector(`[data-heat-day="${Number(cell.dataset.heatDay)+step}"]`);
  if (!next) return;
  grid.querySelector('[tabindex="0"]').tabIndex = -1;
  next.tabIndex = 0;
  next.focus();
});

function parseView(markup) {
  const template = document.createElement('template');
  template.innerHTML = markup;
  return template.content;
}

function updateViewChildren(current, nextView) {
  const children = [...nextView.children];
  const existing = [...current.children];
  children.forEach((next,index) => {
    const old = existing[index];
    if (old && (renderedParts.get(old) ?? old.outerHTML) === next.outerHTML) return;
    if (old) old.replaceWith(next);
    else current.append(next);
    imageFallbacks(next);
  });
  existing.slice(children.length).forEach(node => node.remove());
}

function refreshDeskFeed(motionClass, background = false) {
  const root = route.section ? sectionDialog : app;
  const feed = root.querySelector('#desk-feed');
  if (!feed) return;
  if (background && route.section === 'sessions') {
    updateJournalList();
    return;
  }
  const view = route.section === 'achievements' ? achievementsPage() : route.section === 'stats' ? statsPage() :
    route.section === 'sessions' ? sessionOverview() :
    sessionsPage(findByRoute(games()));
  if (background && ['stats','sessions'].includes(route.section) && !motionClass) {
    updateViewChildren(feed,parseView(view).firstElementChild);
    return;
  }
  const searching = document.activeElement?.id === 'locked-search';
  const cursor = searching && document.activeElement.selectionStart;
  feed.outerHTML = view;
  const updated = root.querySelector('#desk-feed');
  if (motionClass) updated.classList.add(motionClass);
  imageFallbacks(updated);
  if (route.section === 'achievements') setSectionLight();
  if (searching) {
    const input = updated.querySelector('#locked-search');
    input?.focus({preventScroll:true});
    input?.setSelectionRange(cursor,cursor);
  }
}

function collectionStatusCounts(grouped) {
  return countGameStatuses(grouped, summaryFor);
}

function collectionArt(entry) {
  const {item,grouped} = entry;
  const leading = grouped.find(game => game.id === item.artGameId) || collectionShowcaseGames(grouped,1)[0];
  const id = leading?.steam?.appid;
  const background = item.banner || gameArtwork(leading);
  return background ? '<img src="' + esc(background) + '" alt="" loading="lazy" decoding="async"' +
    (!item.banner && id ? ' data-steam-art="' + id + '" data-art-kind="collection-hero"' : '') + '>' : '';
}

function collectionPosters(grouped,limit) {
  const selected = collectionShowcaseGames(grouped,limit);
  return '<div class="cv3-posters" aria-hidden="true">' +
    selected.map(game => cover(game,'cv3-poster')).join('') +
    (grouped.length > selected.length ? '<span class="cv3-poster-more">+' +
      numeric(grouped.length-selected.length) + '</span>' : '') + '</div>';
}

function collectionFacts(entry) {
  return '<div class="cv3-facts">' +
    '<span>' + icon('game',16) + '<strong>' + numeric(entry.grouped.length) + '</strong><small>игр</small></span>' +
    '<span>' + icon('clock',16) + '<strong>' + duration(entry.minutes) + '</strong><small>время</small></span>' +
    '<span>' + icon('trophy',16) + '<strong>' + numeric(entry.unlocked) + ' / ' + numeric(entry.total) +
      '</strong><small>достижений</small></span></div>';
}

function collectionBreakdown(grouped) {
  const status = collectionStatusCounts(grouped);
  // Three rows in every collection card. The full status breakdown remains
  // available inside collection analytics, including games not started.
  return '<div class="cv3-breakdown" aria-label="Статусы игр">' +
    '<span>' + icon('perfect',15) + '<span>Идеально</span><b>' + numeric(status.perfect) + '</b></span>' +
    '<span>' + icon('check',15) + '<span>Пройдено</span><b>' + numeric(status.beaten) + '</b></span>' +
    '<span>' + icon('clock',15) + '<span>Начато</span><b>' + numeric(status.active) + '</b></span>' +
    '</div>';
}

function collectionProgress(entry, featured = false) {
  const rate = collectionRate(entry);
  const label = entry.total ? 'Достижения' : 'Нет данных о достижениях';
  return '<div class="cv3-progress' + (featured ? ' cv3-progress-large' : '') + '">' +
    '<div class="cv3-progress-caption"><strong>' + numeric(rate) + '%</strong>' +
      '<span>' + label + '</span></div>' +
    '<div class="cv3-progress-track" role="progressbar" aria-label="Прогресс достижений" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' +
      rate + '"><span style="width:' + rate + '%"></span></div></div>';
}

function collectionRow(entry) {
  const {item,grouped} = entry;
  return '<a href="#collections/' + encodeURIComponent(item.id) + '" class="cv3-card">' +
    '<div class="cv3-card-image" aria-hidden="true">' + collectionArt(entry) + '</div>' +
    collectionFacts(entry) +
    '<div class="cv3-card-main"><div class="cv3-card-heading"><h2>' + esc(item.name) + '</h2>' +
      collectionProgress(entry) + '</div>' +
      collectionBreakdown(grouped) + collectionPosters(grouped,4) + '</div></a>';
}

function memberProgressState(game, record = summaryFor(game)) {
  return gameProgressState(game,record);
}

function memberCard(game) {
  const record = summaryFor(game);
  const status = memberProgressState(game,record);
  const rate = record?.total ? Math.min(100,Math.round(record.unlocked / record.total * 100)) : null;
  const labels = {perfect:'Идеально',beaten:'Пройдено',active:'Начато',unstarted:'Не начато'};
  const statusIcon = status === 'beaten' ? 'check' : status === 'unstarted' ? 'layers' : 'clock';
  return '<article class="member-card member-v2-card ' + status + '">' +
    '<a class="member-v2-link" href="' + gameHref(game) + '">' +
      '<div class="member-v2-art">' + (collectionView === 'list' ? wideCover(game,true,{lazy:true}) : cover(game,'poster')) +
        (status === 'perfect' ? '' : '<span class="member-v2-state ' + status + '">' +
        icon(statusIcon,14) + esc(labels[status]) + '</span>') + '</div>' +
      '<div class="member-v2-copy">' +
        '<strong class="member-v2-game-title">' + esc(displayName(game)) + '</strong>' +
        '<div class="member-v2-data"><span>' + icon('clock',15) + duration(Math.round(gameHours(game)*60)) + '</span>' +
        (record?.total ? '<span>' + icon('trophy',15) + numeric(record.unlocked) + ' / ' + numeric(record.total) + '</span>' : '') + '</div>' +
        '<div class="member-v2-achievement">' +
          '<span>' + (rate === null ? 'Нет данных о достижениях' : 'Прогресс достижений') + '</span>' +
          (rate === null ? '' : '<strong>' + rate + '%</strong>') + '</div>' +
        '<div class="member-v2-track"' + (rate === null ? '' :
          ' role="progressbar" aria-label="Полученные достижения" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + rate + '"') +
          '><span style="width:' + (rate ?? 0) + '%"></span></div>' +
      '</div></a>' +
    (status === 'perfect' ? button('completion-results','Идеально','perfect','quiet',
      'data-id="' + esc(game.id) + '" aria-haspopup="dialog" title="Открыть идеальное завершение"') : '') +
    '</article>';
}

function memberResults(source) {
  const query = memberQuery.trim().toLocaleLowerCase('ru');
  const matches = source.filter(game => {
    const status = memberProgressState(game);
    const passesStatus = memberFilter === 'all' || memberFilter === status;
    return passesStatus && (!query || displayName(game).toLocaleLowerCase('ru').includes(query));
  });
  matches.sort((a,b) => {
    if (memberOrder === 'activity' && byLastPlayed(a,b)) return byLastPlayed(a,b);
    if (memberOrder === 'time' && gameHours(a) !== gameHours(b)) return gameHours(b)-gameHours(a);
    return displayName(a).localeCompare(displayName(b),'ru');
  });
  if (!matches.length) return '<div class="member-v2-empty">' +
    (source.length ? 'Игры с такими параметрами не найдены.' : 'В этой коллекции пока нет игр.') + '</div>';
  return '<div class="member-grid member-v2-grid' + (collectionView === 'list' ? ' is-list' : '') + '">' +
    matches.slice(0,collectionLimit).map(memberCard).join('') + '</div>' +
    (matches.length > collectionLimit ? '<div class="member-v2-more">' +
      button('more-games','Показать ещё','down','secondary') + '</div>' : '');
}

function memberAnalytics(source,totals) {
  const counts = source.reduce((all,game) => {
    all[memberProgressState(game)]++;
    return all;
  },{perfect:0,beaten:0,active:0,unstarted:0});
  const complete = counts.perfect + counts.beaten;
  const count = source.length;
  const ratio = num => count ? Math.round(num / count * 100) : 0;
  const completedRate = ratio(complete);
  const achievementRate = totals.total ? Math.round(totals.unlocked / totals.total * 100) : 0;
  const rows = [['perfect','Идеально'],['beaten','Пройдено'],['active','Начато'],['unstarted','Не начато']];
  const leader = collectionShowcaseGames(source,1)[0];
  const leaderTime = leader ? duration(Math.round(gameHours(leader)*60)) : '';
  return `<section class="trace-summary" aria-label="Аналитика коллекции">
    <dl><div><dt>Пройдено</dt><dd>${completedRate}%</dd><small>${complete} из ${count} игр</small></div>
    <div><dt>Достижения</dt><dd>${totals.total ? achievementRate+'%' : '—'}</dd><small>${numeric(totals.unlocked)} из ${numeric(totals.total)}</small></div>
    <div><dt>Общее время</dt><dd>${duration(totals.minutes)}</dd>
    ${leader && gameHours(leader)>0 ? `<small>Больше всего · ${esc(displayName(leader))} · ${leaderTime}</small>` : ''}</div>
    <div><dt>Идеально</dt><dd>${counts.perfect}</dd></div></dl>
    <div class="trace-meter" aria-hidden="true">${rows.map(([key])=>`<i style="flex:${counts[key]}" class="${key}" ${counts[key]?'':'hidden'}></i>`).join('')}</div>
    <div class="trace-key">${rows.map(([key,label])=>`<span class="${key}">${label} <b>${counts[key]}</b></span>`).join('')}</div>
  </section>`;
}

function memberTabs() {
  return `<div class="trace-tabs">${[['all','Все'],['active','Начато'],['beaten','Пройдено'],['perfect','Идеально'],['unstarted','Не начато']].map(([key,label])=>button('member-status',label,'','quiet',`data-value="${key}" aria-pressed="${key===memberFilter}"`)).join('')}</div>`;
}

function collectionsPage(collection) {
  if (collection) {
    const source = currentGames().filter(game => game.collectionIds.includes(collection.id));
    const totals = collectionTotals(source,summaryFor);
    const leader = source.find(game => game.id === collection.artGameId) || collectionShowcaseGames(source,1)[0];
    const id = leader?.steam?.appid;
    const art = collection.banner || gameArtwork(leader);
    return '<div class="desk-collection-detail member-v2">' +
      '<a class="back-link member-v2-back" href="#collections">' + icon('back',17) + ' Все коллекции</a>' +
      '<header class="member-hero member-v2-hero">' +
        (art ? '<img src="' + esc(art) + '" alt="" loading="eager" decoding="async"' +
          (!collection.banner && id ? ' data-steam-art="' + id + '" data-art-kind="collection-hero"' : '') + '>' : '') +
        '<div class="member-v2-hero-copy"><h2 id="section-dialog-title">' + esc(collection.name) + '</h2><span class="collection-summary">' + icon('game',18) + source.length + icon('clock',18) + duration(totals.minutes) + '</span>' +
          '<div class="heading-actions">' + button('pick-collection','Добавить игру','plus','primary') +
            button('edit-collection','Редактировать','edit','secondary',
            'data-id="' + esc(collection.id) + '"') + '</div></div></header>' +
      '<div class="member-v2-layout"><aside class="member-v2-analytics">' +
        memberAnalytics(source,totals) + '</aside>' +
        '<div class="member-v2-content">' +
        '<div class="member-tools member-v2-toolbar"><label class="member-v2-search">' +
          icon('search',17) + '<input type="search" id="member-game-query" aria-label="Поиск игр в коллекции" placeholder="Поиск по играм..." value="' +
            esc(memberQuery) + '"></label>' +
          memberTabs() + '<select id="member-filter" aria-label="Статус игры">' +
            [['all','Все статусы'],['perfect','Идеально'],['beaten','Пройдено'],['active','Начато'],
              ['unstarted','Не начато']].map(([k,v])=>option(k,v,memberFilter)).join('') + '</select>' +
          '<select id="member-order" aria-label="Сортировка игр">' +
            [['activity','По активности'],['name','По названию'],['time','По времени']].map(([k,v])=>option(k,v,memberOrder)).join('') + '</select>' +
          '<div class="member-switch">' +
            [['grid','Сетка'],['list','Список']].map(([k,v])=>button('member-view',v,k === 'grid' ? 'library' : 'checklist','quiet',
              'data-view="' + k + '" aria-label="' + v + '" aria-pressed="' + (collectionView === k) + '"')).join('') +
          '</div></div>' +
        '<div id="collection-game-results">' + memberResults(source) + '</div>' +
        '</div></div></div>';
  }
  const entries = collectionEntries(currentGames(),collections(),collectionSort,summaryFor);
  const query = collectionQuery.trim().toLocaleLowerCase('ru');
  const list = query ? entries.filter(entry => entry.item.name.toLocaleLowerCase('ru').includes(query)) : entries;

  // Collections can overlap: do not count the same game twice in global totals.
  const uniqueGames = new Map();
  entries.forEach(entry => entry.grouped.forEach(game => uniqueGames.set(game.id,game)));
  const all = collectionTotals([...uniqueGames.values()],summaryFor);
  const totalRate = all.total ? Math.round(all.unlocked / all.total * 100) : 0;
  const sorts = [['games','По количеству игр','game'],['time','По времени','clock'],['achievements','По достижениям','trophy']];
  const sortTitle = sorts.find(([value]) => value === collectionSort)?.[1] || 'По количеству игр';
  const sortControls = '<details class="desk-collection-sort cv3-sort">' +
    '<summary class="desk-collection-filter-trigger cv3-sort-trigger" aria-label="Сортировка коллекций">' +
      icon('filter',16) + '<span>' + sortTitle + '</span>' + icon('down',14) + '</summary>' +
    '<div class="desk-collection-sort-controls cv3-sort-menu" role="group" aria-label="Сортировать коллекции по убыванию">' +
      sorts.map(([value,label,glyph]) => '<button type="button" class="desk-collection-sort-btn" data-action="collection-sort" data-value="' + value +
        '" aria-pressed="' + (collectionSort === value) + '">' + icon(glyph,16) + '<span>' + label + '</span></button>').join('') +
    '</div></details>';
  const overview = '<div class="cv3-overview" aria-label="Общая статистика без повторного подсчёта игр">' +
    '<div>' + icon('layers',20) + '<span><strong>' + numeric(entries.length) + '</strong><small>коллекций</small></span></div>' +
    '<div>' + icon('game',20) + '<span><strong>' + numeric(uniqueGames.size) + '</strong><small>уникальных игр</small></span></div>' +
    '<div>' + icon('clock',20) + '<span><strong>' + duration(all.minutes) + '</strong><small>времени в играх</small></span></div>' +
    '<div>' + icon('trophy',20) + '<span><strong>' + numeric(all.unlocked) + ' / ' + numeric(all.total) + '</strong><small>достижений</small></span></div>' +
    '<div class="cv3-overview-rate">' + icon('chart',20) + '<span><strong>' + numeric(totalRate) + '%</strong><small>общий прогресс</small>' +
      '<i class="cv3-summary-track"><i style="width:' + totalRate + '%"></i></i></span></div></div>';
  return '<div class="desk-collections cv3-page">' +
    '<div class="cv3-toolbar"><label class="cv3-search">' + icon('search',18) +
      '<input id="cv3-collection-search" type="search" placeholder="Поиск по коллекциям" aria-label="Поиск по коллекциям" value="' + esc(collectionQuery) + '"></label>' +
      sortControls + button('new-collection','Новая коллекция','plus','primary') + '</div>' +
    overview +
    '<div class="cv3-grid">' +
      (list.length ? list.map(collectionRow).join('') :
        '<p class="cv3-empty">' + (query ? 'По запросу ничего не найдено.' : 'Коллекций пока нет. Создай первую подборку.') + '</p>') +
    '</div></div>';
}


function dateLabel(value) {
  if (!value) return '—';
  const date = new Date(value + 'T12:00:00');
  return Number.isNaN(date.valueOf()) ? '—' : dateFormat.format(date);
}

function gamePage() { return gameDashboard(); }

// Steam's legacy /appid/header.jpg is absent for some newer releases.
// Prefer this verified, official, correctly proportioned wide capsule for Valor Mortis.
const VERIFIED_WIDE_ART = new Map([
  [2828710, 'https://shared.fastly.steamstatic.com/store_item_assets/steam/apps/2828710/e729c7f909db5c52ea780923d9b258517162866a/header.jpg']
]);

function wideCover(game, showFallback = false, {lazy = false, image = ''} = {}) {
  const id = game.steam?.appid;
  const artwork = image || VERIFIED_WIDE_ART.get(id) || steamHeader(id);
  return id ? `<div class="cover wide-cover" style="--cover-accent:#6896b3">${showFallback ? `<span class="cover-fallback">${icon('game',24)}</span>` : ''}<img src="${esc(artwork)}" alt="" decoding="async" ${lazy ? 'loading="lazy"' : ''} referrerpolicy="no-referrer" data-steam-art="${id}" data-art-kind="wide"></div>` : cover(game,'wide-cover');
}

function settingsPage() {
  return `<div class="settings-grid">
      <section class="panel settings-panel"><span class="metric-icon">${icon('shield', 21)}</span><h2>Данные на устройстве</h2>
        <p>Библиотека сохраняется в этом браузере. Сделай копию перед очисткой данных, сменой браузера или переносом на другое устройство.</p>
        <div class="settings-actions">${button('export-json', 'Скачать JSON', 'download', 'primary', storageError ? 'disabled' : '')}
          ${button('import-json', 'Восстановить JSON', 'upload')}
          ${button('export-csv', 'Скачать CSV', 'download', 'secondary', storageError ? 'disabled' : '')}</div>
        <input id="backup-file" type="file" accept=".json,application/json" hidden></section>
      <section class="panel settings-panel"><span class="metric-icon">${icon('steam',21)}</span>
        <h2>Steam</h2>${steamPanel()}
        ${connected() && currentGames().some(game => game.steam) ? `<div class="settings-actions">${button(scanningAchievements ? 'achievement-stop' : 'achievement-scan',
          scanningAchievements ? 'Остановить обновление' : 'Обновить достижения всех игр','download')}</div>` : ''}
        ${state.steam ? `<div class="settings-actions"><label class="btn btn-secondary desk-log-import">${icon('upload',16)} Импорт журнала Steam
          <input type="file" accept=".txt,text/plain" id="steam-log-file" aria-label="Импорт журнала Steam"></label></div>
          <p>Чтобы дополнить старые сессии, выбери <code>logs/gameprocess_log.txt</code> из папки Steam.</p>` : ''}
        ${scanMessage ? `<p class="scan-status" role="status">${esc(scanMessage)}</p>` : ''}</section>
    </div>`;
}

function render(focusMain = false, enter = false) {
  clearTimeout(previewTimeout);
  app.innerHTML = shell(route.section ? '' : route.page === 'game' ? gamePage() : library(),enter);
  imageFallbacks(app);
  if (route.page === 'game') showAchievements();
  else if (!route.section) refreshStoreFeeds();
  document.title = route.page === 'library' ? 'PLAYTRACE — игровая библиотека' : 'Игра · PLAYTRACE';
  if (focusMain) app.querySelector('#main').focus({preventScroll:true});
  renderSection();
  if (route.section) setSectionLight();
  else if (route.page === 'game') setLighting(findByRoute(games()));
}

function setSectionLight() {
  if (route.section === 'sessions') {
    const id=sectionDialog.querySelector('#trace-journal-details .trace-journal-detail')?.dataset.gameId;
    setLighting(games().find(game=>game.id===id));
    return;
  }
  const link=sectionDialog.querySelector('.ach-locked-spotlight .ach-feature-cover');
  const hero=sectionDialog.querySelector('.member-v2-hero img');
  const id=Number(hero?.dataset.steamArt);
  setLighting(link ? games().find(game=>gameHref(game,'achievements')===link.getAttribute('href')) :
    id ? {steam:{appid:id}} : null);
}

function renderSection() {
  refreshNavigation();
  const page = route.section;
  if (!page) {
    sectionDialog.hidden = true;
    sectionDialog.replaceChildren();
    return;
  }
  const main = app.querySelector('#main');
  if (sectionDialog.parentNode !== main) main.append(sectionDialog);
  document.title = labels[page] + ' · PLAYTRACE';
  const collection = page === 'collections' ? findByRoute(collections()) : null;
  const views = {'all-games':allGamesPage,wishlist:storeFeedPage,news:storeFeedPage,collections:() => collectionsPage(collection),
    achievements:achievementsPage,stats:statsPage,sessions:sessionOverview,settings:settingsPage};
  const wasOpen = !sectionDialog.hidden;
  const changed = sectionDialog.dataset.page !== page || sectionDialog.dataset.id !== (route.id ?? '');
  if (changed && page === 'collections') memberQuery = '';
  const active = sectionDialog.contains(document.activeElement) ? document.activeElement : null;
  const body = sectionDialog.querySelector('.section-dialog-body');
  const scroll = changed ? 0 : body?.scrollTop ?? 0;
  sectionDialog.dataset.page = page;
  sectionDialog.dataset.id = route.id ?? '';
  sectionDialog.classList.toggle('member-dialog',Boolean(collection));
  sectionDialog.hidden = false;
  const title = collection || ['stats','sessions'].includes(page) ? '' : `<h1 class="page-title">${labels[page]}</h1>`;
  sectionDialog.innerHTML = `<div class="section-dialog-body page page-${page}">${title}${views[page](page)}</div>`;
  if (!wasOpen || changed) {
    sectionDialog.firstElementChild.classList.add('trace-enter');
    sectionDialog.querySelector('.desk-collections')?.classList.add('collection-reveal');
    if (['stats','sessions'].includes(page)) sectionDialog.querySelector('.session-dashboard')?.classList.add('session-charts-enter');
  } else if (active) {
    const target = active.id ? sectionDialog.querySelector('#' + CSS.escape(active.id)) :
      active.dataset.action ? [...sectionDialog.querySelectorAll('[data-action="' + CSS.escape(active.dataset.action) + '"]')].find(node =>
        ['key','value','day','period'].every(key => active.dataset[key] === undefined || active.dataset[key]===node.dataset[key])) : null;
    (target ?? app.querySelector('#main')).focus({preventScroll:true});
  }
  sectionDialog.querySelector('.section-dialog-body').scrollTop = scroll;
  if (page === 'news' || page === 'wishlist') {
    updateStoreFeed(page,!wasOpen || changed);
    void refreshStoreFeed(page);
  }
  const journalDetailsNode=sectionDialog.querySelector('#trace-journal-details');
  if (journalDetailsNode) renderedParts.set(journalDetailsNode,journalDetailsNode.innerHTML);
  imageFallbacks(sectionDialog);
}

function renderLibraryList(full = false) {
  const id = full ? 'all-game-results' : 'game-results';
  const current = document.getElementById(id);
  if (!current) return;
  const feature = document.querySelector('#launcher-feature');
  if (!full && feature) {
    // Keep the selected poster while Steam updates achievement totals.
    const id = feature.querySelector('[data-preview]')?.dataset.feature;
    const selection = id && libraryGames().find(item => item.id === id);
    updateViewChildren(feature,parseView(launcherFeature(selection)));
  }
  if (current.querySelector('.launcher-grid')) {
    updateViewChildren(current,parseView(launcherCards(full)));
    return;
  }
  const grid = current.querySelector('.game-grid');
  const next = parseView(gameResults(libraryGames(full),true,full)).firstElementChild;
  const nextGrid = next.querySelector('.game-grid');
  if (grid && nextGrid && grid.previousElementSibling.isEqualNode(nextGrid.previousElementSibling)) {
    updateViewChildren(grid,nextGrid);
    return;
  }
  current.replaceWith(next);
  imageFallbacks(document.getElementById(id));
}

function renderCollectionGames() {
  const collection = findByRoute(collections());
  const current = sectionDialog.querySelector('#collection-game-results');
  if (!current || !collection) return;
  current.innerHTML = memberResults(currentGames().filter(game => game.collectionIds.includes(collection.id)));
  imageFallbacks(sectionDialog.querySelector('#collection-game-results'));
}

function showDialog(title, eyebrow, content, className = '') {
  dialog.className = className;
  dialog.innerHTML = `<div class="dialog-head"><div>${eyebrow ? `<div class="eyebrow"><i></i>${eyebrow}</div>` : ''}<h2 id="dialog-title">${title}</h2></div>${iconButton('close-dialog', 'Закрыть', 'x')}</div>${content}`;
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  dialog.querySelector('[autofocus], input:not([type=hidden]), .dialog-body button, .dialog-head button')?.focus();
}

function openCompletionResults(control) {
  const game = games().find(item => item.id === control.dataset.id);
  if (!game) return;
  const record = summaryFor(game);
  if (trophyFor(record) !== 'platinum') return;
  showCompletionResults(game,record,true);
}

function showCompletionResults(game, record, manual = false) {
  const unlocked = recentUnlocks(record);
  const dated = unlocked.filter(item => item.time > 0);
  const hasCompleteDates = dated.length === record.total;
  const last = hasCompleteDates ? dated[0] : null;
  const rarest = unlocked.filter(item => Number.isFinite(item.percent)).sort((a,b) => a.percent-b.percent)[0];
  const milestones = [
    ['Первое достижение', hasCompleteDates ? dated.at(-1) : null],
    ['Самое редкое', rarest],
    ['Последнее достижение', last]
  ];
  const finish = last ? last.time * 1000 : 0;
  const windows = state.steam?.activity?.windows?.filter(row => row.appid === game.steam.appid && row.observedTo <= finish);
  const local = state.steam?.localSessions?.filter(row => row.appid === game.steam.appid && row.startedAt < finish)
    .map(row => ({...row,endedAt:Math.min(row.endedAt,finish)}));
  const days = sessionsWithLocalHistory(windows,local,new Map([[game.steam.appid,game]]));
  const minutes = Math.round(days.reduce((sum,day) => sum + day.minutes,0));
  const hero = steamHero(game.steam.appid);
  const notice = completionNotice(record);
  if (notice?.pending) {
    saveCompletionNotice(record,{...notice,pending:false});
    renderLibraryList();
    renderLibraryList(true);
    if (manual) {
      [...(route.section ? sectionDialog : app).querySelectorAll('.desk-results-link')]
        .find(item => item.dataset.id === game.id)?.focus({preventScroll:true});
    }
  }
  showDialog(esc(displayName(game,true)), '', `<div class="desk-completion-body">
    <div class="desk-completion-art" aria-hidden="true">${hero ? `<img src="${esc(hero)}" alt="" referrerpolicy="no-referrer" data-steam-art="${game.steam.appid}" data-art-kind="hero">` : ''}</div>
    <div class="desk-completion-score">${icon('trophy',28)} <strong>${record.unlocked} / ${record.total}</strong></div>
    <p class="desk-completion-caption">Все достижения получены</p>
    <ol class="desk-completion-timeline">${milestones.map(([label,item]) => `<li>
      <small>${label}</small>
      ${item ? `${trophyIcon(item)}<strong>${esc(item.name)}</strong>
        ${item.time ? `<time>${steamDate(item.time)}</time>` : ''}
        ${label === 'Самое редкое' ? `<small>${numeric(item.percent)}% игроков Steam</small>` : ''}` : '<span class="desk-muted">Нет данных Steam</span>'}
    </li>`).join('')}</ol>
    ${days.length ? `<footer class="desk-completion-metrics" aria-label="Учтённые сессии до последнего достижения">
      <span>${icon('clock',16)} ${duration(minutes)} по сессиям до 100%</span>
      <span>${icon('calendar',16)} Игровых дней по журналу: ${numeric(days.length)}</span>
    </footer>` : ''}
  </div>`,'desk-completion-dialog');
  imageFallbacks(dialog);
}

function inputField(label, name, value, attrs = '', type = 'text') {
  return `<label class="field"><span>${label}</span><input type="${type}" name="${name}" value="${esc(value)}" ${attrs}></label>`;
}

function errorLine() { return '<p class="form-error" role="alert" hidden></p>'; }

function formError(form, message) {
  const line = form.querySelector('.form-error');
  if (line) { line.textContent = message; line.hidden = false; }
}

function formFooter(label, glyph = 'check') {
  return `<div class="dialog-footer">${button('close-dialog', 'Отмена', '', 'secondary')}<button type="submit" class="btn btn-primary">${icon(glyph, 17)}<span>${label}</span></button></div>`;
}

function previewCollectionBanner(form) {
  const picker = form.elements.artGameId;
  const choice = picker?.selectedOptions[0];
  const url = form.dataset.banner || choice?.dataset.art || '';
  const preview = form.querySelector('.editor-preview img');
  preview.hidden = !url;
  if (url) preview.src = url;
  else preview.removeAttribute('src');
  if (picker) picker.disabled = Boolean(form.dataset.banner);
  form.querySelector('[data-action="clear-banner"]').hidden = !form.dataset.banner;
}

async function readCollectionBanner(input) {
  const form = input.form;
  const file = input.files[0];
  if (!file) return;
  const submit = form.querySelector('[type="submit"]');
  submit.disabled = input.disabled = true;
  let bitmap;
  try {
    if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 16 * 1024 * 1024)
      throw new Error('Выбери JPG, PNG или WebP размером до 16 МБ.');
    bitmap = await createImageBitmap(file);
    const scale = Math.min(1,1920 / bitmap.width,1080 / bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1,Math.round(bitmap.width * scale));
    canvas.height = Math.max(1,Math.round(bitmap.height * scale));
    canvas.getContext('2d').drawImage(bitmap,0,0,canvas.width,canvas.height);
    const banner = canvas.toDataURL('image/webp',0.8);
    if (!banner.startsWith('data:image/webp;base64,') || banner.length > 1500000)
      throw new Error('Не удалось подготовить обложку. Попробуй изображение меньшего размера.');
    if (form.isConnected) {
      form.dataset.banner = banner;
      form.querySelector('.form-error').hidden = true;
      previewCollectionBanner(form);
    }
  } catch (error) {
    if (form.isConnected) formError(form,error.name === 'InvalidStateError' ? 'Не удалось прочитать изображение.' : error.message);
  } finally {
    bitmap?.close();
    submit.disabled = input.disabled = false;
    input.value = '';
  }
}

function openCollectionForm(item) {
  const members = item ? games().filter(game => game.collectionIds.includes(item.id)).sort(byLastPlayed) : [];
  const leader = collectionShowcaseGames(members,1)[0];
  const art = game => game ? steamHero(game.steam?.appid) || coverUrl(game.cover) || '' : '';
  showDialog(item ? 'Редактировать коллекцию' : 'Новая коллекция', '', `<form id="collection-form" data-id="${esc(item?.id)}">
    <div class="dialog-body editor-layout"><section class="editor-settings">
      ${inputField('Название коллекции','name',item?.name,'required maxlength="64" autofocus')}
      <div class="editor-preview"><img alt=""><strong>${esc(item?.name || '')}</strong></div>
      <div class="editor-cover-actions"><input id="collection-banner-file" type="file" accept="image/jpeg,image/png,image/webp" hidden>
        ${button('choose-banner','Добавить обложку','plus','primary')}${button('clear-banner','Убрать обложку','x','quiet')}</div>
      ${members.length ? `<label class="field"><span>Фон из игры</span><select name="artGameId"><option value="" data-art="${esc(art(leader))}">По игровому времени</option>${members.map(game => `<option value="${esc(game.id)}" data-art="${esc(art(game))}" ${game.id === item.artGameId ? 'selected' : ''}>${esc(displayName(game))}</option>`).join('')}</select></label>` : ''}
    </section>
    ${item ? `<section class="desk-collection-members"><h3>Игры в коллекции</h3>
      ${members.length ? '<label class="searchbox">'+icon('search',16)+'<input type="search" id="editor-member-search" placeholder="Найти игру" aria-label="Найти игру в коллекции"></label>' : ''}
      <ul class="desk-collection-member-list">${members.map(game => `<li data-member-title="${esc(displayName(game).toLocaleLowerCase('ru'))}">${cover(game)}<span>${esc(displayName(game))}</span>
        ${iconButton('remove-collection-member',`Убрать «${esc(displayName(game))}» из коллекции`,'x',`data-id="${esc(game.id)}"`)}</li>`).join('')}</ul>
      <p class="desk-muted" id="collection-members-empty" ${members.length ? 'hidden' : ''}>В коллекции пока нет игр.</p>
    </section>` : ''}${errorLine()}</div>
    <div class="dialog-footer">${item ? button('delete-collection','Удалить коллекцию','trash','quiet',`data-id="${esc(item.id)}"`) : ''}
    ${button('close-dialog','Отмена','','secondary')}<button type="submit" class="btn btn-primary">Сохранить</button></div></form>`,'desk-collection-dialog collection-editor');
  const form = dialog.querySelector('#collection-form');
  form.dataset.banner = item?.banner || '';
  previewCollectionBanner(form);
  form.elements.name.addEventListener('input',()=>{ form.querySelector('.editor-preview strong').textContent = form.elements.name.value; });
  form.elements.artGameId?.addEventListener('change',()=>previewCollectionBanner(form));
  form.querySelector('#editor-member-search')?.addEventListener('input',event=>{
    const query = event.target.value.trim().toLocaleLowerCase('ru');
    for (const row of form.querySelectorAll('[data-member-title]')) row.hidden = !row.dataset.memberTitle.includes(query);
    const empty = form.querySelector('#collection-members-empty');
    empty.textContent = query ? 'Игры не найдены.' : 'В коллекции пока нет игр.';
    empty.hidden = Boolean(form.querySelector('[data-member-title]:not([hidden])'));
  });
  form.querySelector('#collection-banner-file').addEventListener('change',event=>readCollectionBanner(event.target));
  imageFallbacks(form.querySelector('.desk-collection-member-list') || form.querySelector('.editor-cover-actions'));
}

function confirmAction(title, message, confirmLabel, action, danger = false) {
  showDialog(title, 'ПОДТВЕРЖДЕНИЕ', `<form id="confirm-form"><div class="dialog-body"><p>${message}</p>${errorLine()}</div>
    <div class="dialog-footer">${button('close-dialog', 'Отмена', '', 'secondary')}<button type="submit" class="btn btn-${danger ? 'danger' : 'primary'}">${confirmLabel}</button></div></form>`);
  dialog.querySelector('#confirm-form').addEventListener('submit', event => {
    event.preventDefault();
    if (action()) dialog.close();
  });
}

function clearFilters() {
  Object.assign(filter, { query: '', status: '' });
  libraryHidden = false;
  librarySearchOpen = false;
}

function download(name, data, mime) {
  const url = URL.createObjectURL(new Blob([data], { type: mime }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function dateStamp(now = new Date()) {
  return [now.getFullYear(), String(now.getMonth() + 1).padStart(2, '0'), String(now.getDate()).padStart(2, '0')].join('-');
}


const actions = {
  'launcher-search': () => {
    librarySearchOpen = true;
    if (route.section === 'all-games') setLibrarySearch(true);
    else {
      location.hash = '#all-games';
      requestAnimationFrame(()=>sectionDialog.querySelector('[data-library-search]')?.focus());
    }
  },
  'member-status': control => {
    const select=sectionDialog.querySelector('#member-filter');
    select.value=control.dataset.value;
    select.dispatchEvent(new Event('change',{bubbles:true}));
  },
  'stats-period-recap': openStatsPeriod,
  'stats-tab': control => {
    const value=control.dataset.value;
    if (!['activity','library'].includes(value) || value===statsTab) return;
    statsTab=value;
    refreshDeskFeed('session-charts-enter');
    sectionDialog.querySelector('[data-action="stats-tab"][aria-pressed="true"]')?.focus({preventScroll:true});
  },
  'stats-library-status': control => {
    const value=control.dataset.value;
    if (!['perfect','beaten','active','unstarted'].includes(value)) return;
    clearFilters();
    librarySearchOpen=true;
    filter.status=value;
    route.trophy='';
    go('all-games');
  },
  'stats-journal': () => {
    journalPeriod=sessionPeriod;
    journalLimit=30; journalSelected=''; journalQuery='';
    go('sessions');
  },
  'journal-day': control => {
    const day=Number(control.dataset.day);
    if (!Number.isSafeInteger(day)) return;
    journalLimit=30; journalSelected=''; journalQuery='';
    go('sessions','day-'+day);
  },
  'journal-clear-day': () => { journalSelected=''; journalLimit=30; go('sessions'); },
  'journal-period': control => {
    const value=control.dataset.value;
    if (!periodOptions.some(([key])=>key===value) || value===journalPeriod) return;
    journalPeriod=value; journalLimit=30; journalSelected='';
    sectionDialog.querySelectorAll('[data-action="journal-period"]').forEach(button=>button.setAttribute('aria-pressed',String(button===control)));
    updateJournalList({animate:true});
  },
  'journal-select': selectJournalEntry,
  'journal-more': () => {
    const previous=journalLimit;
    journalLimit+=30;
    updateJournalList();
    sectionDialog.querySelectorAll('[data-action="journal-select"]')[previous]?.focus({preventScroll:true});
  },
  'desk-feed-more': () => { feedLimit += 24; refreshDeskFeed(); },
  'earned-achievement-sort': control => {
    const id = control.id;
    earnedAchievementOrder = control.dataset.value === 'rarity' ?
      (earnedAchievementOrder === 'rare' ? 'common' : 'rare') :
      (earnedAchievementOrder === 'newest' ? 'oldest' : 'newest');
    refreshDeskFeed();
    document.getElementById(id)?.focus({preventScroll:true});
  },
  'session-period': control => {
    const value = control.dataset.value;
    if (!['7','30','90','all'].includes(value) || sessionPeriod === value) return;
    sessionPeriod = value;
    sessionGrouping = value === 'all' ? 'months' : 'days';
    refreshDeskFeed('session-charts-enter');
    sectionDialog.querySelector('[data-action="session-period"][aria-pressed="true"]')?.focus({preventScroll:true});
  },
  'session-group': control => {
    const value = control.dataset.value;
    const allowed = sessionPeriod === 'all' ? ['months','years'] : ['days','weeks','months'];
    if (!allowed.includes(value) || sessionGrouping === value) return;
    sessionGrouping = value;
    sectionDialog.querySelector('.session-chart-panel').outerHTML = sessionActivityChart(sessionDashboardData(analyticsContext(),sessionPeriod));
    const chart = sectionDialog.querySelector('.session-chart-panel');
    chart.classList.add('session-charts-enter');
    chart.querySelector('[data-action="session-group"][aria-pressed="true"]')?.focus({preventScroll:true});
  },
  'session-top': control => {
    const data = sessionDashboardData(analyticsContext(),sessionPeriod);
    control.focus({preventScroll:true});
    showDialog('Топ игр за период','', '<div class="dialog-body session-archive-body">' +
      sessionTopRows(data.ranking) + '</div>','session-archive-dialog');
    imageFallbacks(dialog);
  },
  'desk-locked': control => {
    const next = control.dataset.value === 'locked';
    if (lockedFeed === next) return;
    lockedFeed = next;
    feedLimit = 24;
    recentRevealStartedAt = undefined;
    refreshDeskFeed(lockedFeed ? 'locked-enter' : undefined);
    sectionDialog.querySelector('.ach-tab.is-active')?.focus({preventScroll:true});
  },
  'desk-heat-year': openHeatYear,
  'desk-game-sessions': control => openGameSessions(findByRoute(games()),control),
  'desk-game-sessions-more': control => openGameSessions(findByRoute(games()),null,Number(control.dataset.limit)),
  'toggle-nav-collections': () => {
    navigationCollectionsOpen = !navigationCollectionsOpen;
    refreshNavigation();
    document.querySelector('#navigation .nav-collection-toggle')?.focus({preventScroll:true});
  },
  'member-view': control => {
    collectionView = control.dataset.view;
    sectionDialog.querySelectorAll('[data-action=member-view]').forEach(btn => btn.setAttribute('aria-pressed',String(btn === control)));
    renderCollectionGames();
  },
  'more-games': () => {
    const previous = collectionLimit;
    collectionLimit += 24;
    renderCollectionGames();
    sectionDialog.querySelectorAll('#collection-game-results :is(.desk-game,.member-card)')[previous]?.querySelector('a')?.focus({preventScroll:true});
  },
  'library-search': () => setLibrarySearch(!librarySearchOpen),
  'completion-results': openCompletionResults,
  'steam-sync': () => steamSync(),
  'library-status': control => {
    filter.status = control.dataset.value;
    const menu = control.closest('details');
    updateLibraryFilters();
    menu.open = false;
    menu.querySelector('summary').focus({preventScroll:true});
    renderLibraryList(true);
  },
  'pick-collection': openCollectionPicker,
  'game-ach-filter': control => {
    const value = control.dataset.value;
    if (!['','yes','no'].includes(value)) return;
    achievementFilter = value;
    achievementLimit = 24;
    control.parentElement.querySelectorAll('button').forEach(button => {
      button.setAttribute('aria-pressed',String(button === control));
    });
    updateAchievementRows(false,true);
  },
  'achievement-more': () => {
    achievementLimit += 24;
    updateAchievementRows(true);
  },
  'restore-game': control => {
    const game = games().find(item => item.id === control.dataset.id && item.hidden);
    if (game && updateGame(game, { hidden: false }, 'Игра возвращена в библиотеку')) {
      if (!currentGames().some(item => item.hidden)) libraryHidden = false;
      render();
    }
  },
  'new-note': () => openJournal(),
  'edit-note': control => openJournal(control.dataset.id),
  'delete-journal': control => deleteJournal(control.dataset.id),
  'steam-disconnect': () => { disconnect(); stopAchievementScan = true; render(); },
  'achievement-reload': control => {
    control.disabled = true;
    control.setAttribute('aria-busy','true');
    showAchievements(true);
  },
  'achievement-scan': scanAchievements,
  'achievement-stop': () => { stopAchievementScan = true; },
  'new-run': () => openRun(),
  'edit-run': control => openRun(control.dataset.id),
  'delete-run': control => deleteRun(control.dataset.id),
  'clear-filters': () => {
    clearFilters();
    if (route.trophy) {
      if (route.section === 'all-games') {
        libraryHash = '#library';
        route = {...route,trophy:''};
        render(false);
      } else go('library');
    } else renderSection();
  },
  'collection-sort': control => {
    const value = control.dataset.value;
    if (!['games', 'time', 'achievements'].includes(value) || collectionSort === value) return;
    collectionSort = value;
    renderSection();
    sectionDialog.querySelector('.desk-collections')?.classList.add('collection-reveal','collection-sort-reveal');
    refreshHomePreview('collections');
    sectionDialog.querySelector('.desk-collection-filter-trigger')?.focus({preventScroll:true});
  },
  'new-collection': () => openCollectionForm(),
  'choose-banner': control => control.form.querySelector('#collection-banner-file').click(),
  'clear-banner': control => { control.form.dataset.banner = ''; previewCollectionBanner(control.form); },
  'edit-collection': control => {
    const item = state.collections.find(item => item.id === control.dataset.id);
    if (item) openCollectionForm(item);
  },
  'remove-collection-member': control => {
    const row = control.closest('li');
    const form = control.closest('form');
    const removed = document.createElement('input');
    removed.type = 'hidden';
    removed.name = 'removed';
    removed.value = control.dataset.id;
    form.append(removed);
    const focus = (row.nextElementSibling ?? row.previousElementSibling)?.querySelector('button');
    const list = row.parentElement;
    row.remove();
    form.querySelector('#collection-members-empty').hidden = list.children.length > 0;
    (focus ?? form.elements.name).focus({preventScroll:true});
  },
  'delete-collection': control => {
    const item = state.collections.find(item => item.id === control.dataset.id);
    if (!item) return;
    confirmAction('Удалить коллекцию?', `Подборка «${esc(item.name)}» исчезнет. Её игры останутся в библиотеке.`, 'Удалить коллекцию', () => {
      const next = state.collections.filter(collection => collection.id !== item.id);
      const updated = state.games.map(game => ({ ...game, collectionIds: game.collectionIds.filter(id => id !== item.id) }));
      if (!commit({ ...state, collections: next, games: updated }, 'Коллекция удалена')) return false;
      refreshHomePreview('collections');
      go('collections');
      return true;
    }, true);
  },
  'export-json': () => download(`aftersave-${dateStamp()}.json`, exportJSON(state), 'application/json;charset=utf-8'),
  'export-csv': () => download(`aftersave-${dateStamp()}.csv`, exportCSV(state), 'text/csv;charset=utf-8'),
  'import-json': () => sectionDialog.querySelector('#backup-file')?.click(),
  'reload-after-update': () => location.reload(),
  'close-dialog': () => dialog.close(),



};

document.addEventListener('click', event => {

  for (const menu of document.querySelectorAll('.desk-library-filter[open], .desk-collection-sort[open], .af-ach-extra[open]')) {
    if (!menu.contains(event.target)) menu.open = false;
  }
  const control = event.target.closest('[data-action]');
  const action = control?.dataset.action;
  if (Object.hasOwn(actions, action)) actions[action](control);
});

document.addEventListener('keydown', event => {
  if (event.target.id === 'game-playthrough-count' && (event.key === 'Enter' || event.key === 'Escape')) {
    const field = event.target;
    event.preventDefault();
    if (event.key === 'Escape') field.value = field.defaultValue;
    field.blur();
    return;
  }
  if (event.key !== 'Escape' || event.defaultPrevented || dialog.open) return;
  if (event.target.matches('[data-library-search]')) {
    event.preventDefault();
    setLibrarySearch(false);
    return;
  }
  const menu = document.querySelector('.desk-library-filter[open], .desk-collection-sort[open], .af-ach-extra[open]');
  if (menu) {
    menu.open = false;
    event.preventDefault();
    menu.querySelector('summary').focus({ preventScroll: true });
  }
});

document.addEventListener('input', event => {
  const input = event.target;
  if (input.id === 'journal-search') {
    journalQuery=input.value;
    journalLimit=30;
    updateJournalList({animate:true});
    return;
  }
  if (input.id === 'wish-search') {
    wishSearch=input.value;
    updateStoreFeed('wishlist');
    return;
  }
  if (input.id === 'locked-search') {
    lockedSearch=input.value;
    feedLimit=24;
    const next=parseView(achievementsPage()).querySelector('.ach-locked-all');
    const current=sectionDialog.querySelector('.ach-locked-all');
    // Preserve the live input and its selection.
    while (current.children.length>1) current.lastElementChild.remove();
    for (const node of [...next.children].slice(1)) { current.append(node); imageFallbacks(node); }
    return;
  }
  if (event.target.matches('[data-library-search]')) {
    filter.query = event.target.value;
    renderLibraryList(true);
  }
  if (event.target.id === 'collection-query') filterCollectionChoices(event.target.value);
  if (event.target.id === 'member-game-query') {
    memberQuery = event.target.value;
    collectionLimit = 24;
    renderCollectionGames();
  }
  if (event.target.id === 'cv3-collection-search') {
    collectionQuery = event.target.value;
    const caret = event.target.selectionStart;
    renderSection();
    const field = sectionDialog.querySelector('#cv3-collection-search');
    field?.focus({preventScroll:true});
    if (caret !== null && field) field.setSelectionRange(caret,caret);
  }
  if (event.target.id === 'achievement-query') {
    achievementQuery = event.target.value;
    achievementLimit = 24;
    updateAchievementRows();
  }
});

document.addEventListener('change', async event => {
  const field = event.target;
  if (field.id === 'member-order' || field.id === 'member-filter') {
    if (field.id === 'member-order') memberOrder = field.value;
    else {
      memberFilter = field.value;
      sectionDialog.querySelectorAll('.trace-tabs button').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.value===memberFilter)));
    }
    collectionLimit = 24;
    renderCollectionGames();
    return;
  }
  if (field.id === 'steam-log-file') {
    if (field.files.length) await importSteamLog(field.files[0]);
    return;
  }
  if (field.id === 'game-playthrough-count') {
    const game = findByRoute(games());
    if (!game) return;
    const count = field.value === '' ? 0 : field.valueAsNumber;
    const minimum = Number(field.min);
    if (!field.validity.valid || !Number.isSafeInteger(count) || count < minimum) {
      field.value = game.playthroughCount;
      notify(minimum ? 'У пройденной игры должно быть хотя бы одно прохождение.' : 'Введи целое число от нуля.', true);
    } else if (count === game.playthroughCount || updateGame(game,{playthroughCount:count},'Количество прохождений сохранено')) {
      field.defaultValue = field.value = count;
    } else field.value = game.playthroughCount;
    return;
  }
  if (field.id === 'game-completed') {
    const game = findByRoute(games());
    if (!game) return;
    if (updateGame(game,{status:field.checked ? 'completed' : 'planned',shelf:true})) {
      const updated = findByRoute(games());
      const badge = app.querySelector('#game-trophy');
      if (badge && !badge.querySelector('.perfect')) badge.innerHTML = completionBadge(completionFor(updated));
      const count = app.querySelector('#game-playthrough-count');
      if (count) {
        count.min = field.checked ? '1' : '0';
        count.defaultValue = count.value = updated.playthroughCount;
      }
    } else field.checked = game.status === 'completed';
    return;
  }
  if (field.id === 'desk-unlock-year') {
    achievementYear = field.value;
    feedLimit = 24;
    recentRevealStartedAt = undefined;
    refreshDeskFeed();
    sectionDialog.querySelector('#desk-unlock-year')?.focus({preventScroll:true});
  }
  if (field.id === 'ach-locked-order') {
    if (!['common','rare'].includes(field.value)) return;
    lockedAchievementOrder = field.value;
    feedLimit = 24;
    refreshDeskFeed('locked-list-enter');
    sectionDialog.querySelector('#ach-locked-order')?.focus({preventScroll:true});
  }
  if (field.id === 'achievement-order') {
    if (!['rare','common','recent'].includes(field.value)) return;
    achievementSort = field.value;
    achievementLimit = 24;
    updateAchievementRows(false,true);
  }
  if (field.id === 'achievement-state') {
    achievementFilter = field.value;
    achievementLimit = 24;
    updateAchievementRows();
  }
  if (field.id === 'achievement-reveal') {
    revealHidden = field.checked;
    updateAchievementRows();
  }
  if (field.matches('[data-library-hidden]')) {
    libraryHidden = field.checked;
    updateLibraryFilters();
    renderLibraryList(true);
  }
  if (field.id !== 'backup-file' || !field.files.length) return;
  const file = field.files[0];
  field.value = '';
  if (file.size > 12 * 1024 * 1024) return notify('Файл копии превышает 12 МБ.', true);
  try {
    const backup = importJSON(await file.text());
    confirmAction('Восстановить библиотеку?', `В копии ${backup.games.length} игр и ${backup.collections.length} коллекций. Она заменит текущую библиотеку и профиль.`, 'Восстановить', () => {
      if (!commit(backup, 'Библиотека восстановлена', { replace: true })) return false;
      clearFilters();
      render();
      return true;
    });
  } catch (error) { notify(error.message || 'Не удалось прочитать файл копии.', true); }
});

dialog.addEventListener('submit', event => {
  const form = event.target;
  event.preventDefault();
  if (form.id === 'steam-login-form') loginSteam(form);
  if (form.id === 'run-form') saveRun(form);
  if (form.id === 'journal-form') saveJournal(form);
  if (form.id === 'collection-picker') saveCollectionChoices(form);


  if (form.id === 'collection-form') {
    const fields = new FormData(form);
    const name = fields.get('name').trim();
    if (!name) return formError(form, 'Введите название коллекции.');
    const id = form.dataset.id || crypto.randomUUID();
    if (form.querySelector('[type=submit]').disabled) return;
    const banner = form.dataset.banner || '';
    const artGameId = form.elements.artGameId?.value || '';
    const list = form.dataset.id ? state.collections.map(record => record.id === id ? {...record,name,artGameId,banner} : record) : [...state.collections, {id,name,banner}];
    const removed = new Set(fields.getAll('removed'));
    const updatedAt = new Date().toISOString();
    const next = removed.size ? games().map(game => removed.has(game.id) ? setCollectionMembership(game,id,false,updatedAt) : game) : games();
    if (commit({ ...state, showDemo: false, collections: list, games:next }, 'Коллекция сохранена')) {
      dialog.close();
      refreshHomePreview('collections');
      if (route.id === encodeURIComponent(id)) renderSection();
      else go('collections',id);
    }
  }
});



// Accent colours follow the current title. A muted blue belongs to the library itself.
const motion = matchMedia('(prefers-reduced-motion: no-preference)');
const pointerPreview = matchMedia('(hover:hover) and (pointer:fine)');
const tones = new Map([
  [1245620,'#89e4ce'], [292030,'#b7dbe7'], [1091500,'#8de9ee'], [1145360,'#ff9679'],
  [632470,'#b6dac5'], [367520,'#a5d6ff'], [870780,'#ff8676'], [1259420,'#accebc'],
  [1174180,'#ff996b'], [1086940,'#97cfe2']
]);
// Choose a repeatable accent even when a cross-origin cover cannot be sampled.
const palette = [...tones.values(), '#8bdfd2', '#97d8b1', '#f7a899'];
function lightingColor(game) {
  let color = '#acd5e6';
  if (game) {
    const id = game.steam?.appid;
    let hash = 0;
    for (const ch of String(id || game.id)) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0;
    color = isEldenRing(game) ? tones.get(1245620) : tones.get(id) || palette[hash % palette.length];
  }
  return color;
}
function setLighting(game) {
  document.documentElement.style.setProperty('--light',lightingColor(game));
}

let previewTimeout;
function spotlight(tile, delay = 0) {
  clearTimeout(previewTimeout);
  const host = app.querySelector('#launcher-feature');
  if (!host) return;
  previewTimeout = setTimeout(() => {
    if (!host.isConnected || (tile && !tile.isConnected)) return;
    const game = tile && games().find(item => item.id === tile.dataset.game);
    const current = host.querySelector('.launcher-feature');
    if (game ? game.id === current?.dataset.feature : !current?.hasAttribute('data-preview')) return;
    const before = current?.querySelector('.launcher-feature-art');
    host.innerHTML = launcherFeature(game);
    imageFallbacks(host);
    if (before?.naturalWidth && motion.matches) {
      before.className = 'last-frame';
      host.firstElementChild.prepend(before);
      const fade = before.animate([{opacity:1},{opacity:0}], {duration:460,fill:'both'});
      fade.onfinish = () => before.remove();
    }
  }, delay);
}
app.addEventListener('pointerover', event => {
  if (!pointerPreview.matches || event.pointerType === 'touch') return;
  const tile = event.target.closest('#game-results .launcher-tile');
  if (tile && !tile.contains(event.relatedTarget)) spotlight(tile,115);
  // Keep the preview's destination stable on the way to its button.
  if (event.target.closest('#launcher-feature')) clearTimeout(previewTimeout);
});
app.addEventListener('pointerout', event => {
  if (!pointerPreview.matches || event.pointerType === 'touch') return;
  const area = event.target.closest('#game-results .launcher-tile, #launcher-feature');
  if (area && !area.contains(event.relatedTarget)) spotlight(null,260);
});
document.addEventListener('pointerdown',event=>{
  if(!motion.matches || event.button!==0) return;
  const control=event.target.closest('button,a,summary,.desk-completed span');
  if(control && !control.matches(':disabled')) control.animate(
    [{scale:'1'},{scale:control.offsetWidth>250?'.986':'.955',offset:.3},{scale:'1'}],
    {duration:260,easing:'ease-out'});
});
document.addEventListener('pointermove',event=>{
  if(!motion.matches || !pointerPreview.matches || event.pointerType==='touch') return;
  const tile=event.target.closest('.launcher-game,.cv3-card,.desk-news-card,.member-v2-card,.session-recent-card');
  if(!tile) return;
  const r=tile.getBoundingClientRect();
  tile.style.setProperty('--px',event.clientX-r.left+'px');
  tile.style.setProperty('--py',event.clientY-r.top+'px');
}, {passive:true});
let swipeStart;
app.addEventListener('pointerdown', e=>{
  swipeStart = e.pointerType==='touch' && e.isPrimary && e.target.closest('#launcher-feature') ? {id:e.pointerId,x:e.clientX,y:e.clientY} : null;
});
app.addEventListener('pointercancel',()=>{swipeStart=null});
app.addEventListener('pointerup',e=>{
  const start=swipeStart;
  swipeStart=null;
  if(!start || e.pointerId!==start.id) return;
  const dx=e.clientX-start.x;
  if(Math.abs(dx)<48 || Math.abs(dx)<1.5*Math.abs(e.clientY-start.y)) return;
  const tiles=[null,...app.querySelectorAll('#game-results .launcher-tile')];
  const id=app.querySelector('.launcher-feature')?.dataset.feature;
  const index=Math.max(0,tiles.findIndex(tile=>tile?.dataset.game===id));
  spotlight(tiles[(index+tiles.length+(dx<0?1:-1))%tiles.length]);
});

function updateRoute() {
  if (location.hash === '#main') {
    app.querySelector('#main')?.focus();
    return;
  }
  const next = getRoute();
  if (route.section !== next.section) { wishSearch=''; lockedSearch=''; }
  if (next.section === 'sessions' && next.id !== route.id) journalLimit=30;
  const previous = route;
  if (next.page === 'game' && previous.page === 'library') gameReturnHash = previous.section ? '#' + previous.section + (previous.id ? '/' + previous.id : '') : libraryHash;
  if (next.section !== previous.section) recentRevealStartedAt = undefined;
  if (!next.section && next.page === 'library') libraryHash = location.hash || '#library';
  route = next.section && previous.page === 'library' ? {...next,trophy:previous.trophy} : next;
  if (next.page === 'library' && previous.page === 'library' && (next.section || previous.section)) {
    if (dialog.open) dialog.close();
    if (!next.section && next.trophy !== previous.trophy) libraryHidden = false;
    if (next.section !== previous.section) {
      feedLimit = 24;
      lockedFeed = false;
      lockedAchievementOrder = 'common';
      achievementYear = '';
      earnedAchievementOrder = 'newest';
    }
    if (next.id !== previous.id) { collectionLimit = 24; memberFilter = 'all'; }
    window.scrollTo(0,0);
    render(true,true);
    return;
  }
  if (next.trophy) libraryHidden = false;
  if (next.id !== previous.id) {
    achievementSort = 'common';
    revealHidden = true;
  }
  feedLimit = 24;
  lockedFeed = false;
  lockedAchievementOrder = 'common';
  achievementYear = '';
  earnedAchievementOrder = 'newest';
  achievementFilter = '';
  achievementQuery = '';
  achievementLimit = 24;
  if (dialog.open) dialog.close();
  window.scrollTo(0,0);
  render(true,true);
}

window.addEventListener('hashchange',() => {
  const next = getRoute();
  const tile = next.page === 'game' && motion.matches ?
    app.querySelector(':is(.launcher-game,.member-v2-link,.ach-near-game,.ach-feature-cover)[href="' + CSS.escape(location.hash) + '"]') : null;
  const source = tile?.querySelector('.cover');
  const origin = source?.getBoundingClientRect();
  updateRoute();
  const poster = app.querySelector('.game-poster');
  if (poster?.offsetWidth && poster.offsetHeight && origin?.width && origin.bottom > 0 && origin.top < innerHeight) {
    const dest = poster.getBoundingClientRect();
    poster.animate([
      { transformOrigin:'top left', transform:`translate(${origin.left-dest.left}px,${origin.top-dest.top}px) scale(${origin.width/dest.width})` },
      { transformOrigin:'top left', transform:'none' }
    ], {duration:540,easing:'cubic-bezier(.18,.77,.18,1)'});
  }
  checkRecapsOnVisit();
});

for (const modal of [dialog]) {
  let pressedOutside = false;
  const outside = event => {
    if (event.target !== modal) return false;
    const bounds = modal.getBoundingClientRect();
    return event.clientX < bounds.left || event.clientX >= bounds.right ||
      event.clientY < bounds.top || event.clientY >= bounds.bottom;
  };
  modal.addEventListener('pointerdown',event => { pressedOutside = outside(event); });
  modal.addEventListener('pointercancel',() => { pressedOutside = false; });
  modal.addEventListener('click',event => {
    const dismiss = pressedOutside && outside(event);
    pressedOutside = false;
    if (!dismiss) return;
    modal.close();
  });
}
function refreshFromStorage() {
  try {
    state = load();
    storageError = '';
  } catch (error) {
    storageError = error.message;
  }
  render();
}

window.addEventListener('storage', event => {
  if (event.storageArea !== localStorage || (event.key !== null && event.key !== STORAGE_KEY)) return;
  if (dialog.open) {
    storagePending = true;
    const form = dialog.querySelector('form');
    if (form) formError(form, 'Библиотека изменилась в другой вкладке. Закройте форму и откройте её снова.');
  } else refreshFromStorage();
});

dialog.addEventListener('close', () => {
  if (dialog.open) return;
  if (storagePending) {
    storagePending = false;
    refreshFromStorage();
  }
  void maybeShowAutomaticResults();
});

document.addEventListener('keydown', event => {
  if (event.key !== '/' || event.altKey || event.ctrlKey || event.metaKey || dialog.open || route.section !== 'all-games' ||
    event.target.closest('input,textarea,select,[contenteditable]')) return;
  event.preventDefault();
  setLibrarySearch(true);
});


function imageFallbacks(root) {
  const images = root.matches('img') ? [root] : [...root.querySelectorAll('img')];
  images.forEach(image => {
    const id = Number(image.dataset.steamArt);
    const kind = image.dataset.artKind;
    const detailed = image.hasAttribute('data-detailed-cover');
    const tried = new Set([image.src]);
    let artwork;
    let pending = false;
    const fail = async () => {
      if (pending) return;
      image.hidden = true;
      pending = true;
      const portrait = steamCover(id);
      // Try a regular portrait before looking up newer, versioned Steam assets.
      if (id && artwork === undefined && (kind === 'hero' ? tried.has(steamHeader(id)) : kind !== 'cover' || tried.has(portrait))) artwork = await fetchSteamArtwork(id);
      if (!image.isConnected) return;
      for (let part = image.parentElement; part; part = part.parentElement) {
        if (part.matches('.game-grid > *, [data-home-feed] > *, #store-feed-content > *, .stats-dashboard > *') &&
            !renderedParts.has(part)) renderedParts.set(part,part.outerHTML);
        if (part === app || part === sectionDialog) break;
      }
      const alternatives = image.hasAttribute('data-achievement-icon') ?
        [image.dataset.fallbackIcon, ...achievementIconAlternatives(image.src), ...achievementIconAlternatives(image.dataset.fallbackIcon)] :
        kind === 'cover' ? [portrait, image.dataset.coverFallback, detailed ? steamCover2x(id,artwork?.cover) : '',
          artwork?.cover, artwork?.header, steamHeader(id), artwork?.hero, steamHero(id)] :
        kind === 'wide' ? [VERIFIED_WIDE_ART.get(id), steamHeader(id), artwork?.header,
          artwork?.hero, steamHero(id), portrait, artwork?.cover] :
        kind === 'collection-hero' ? [steamHeader(id), artwork?.hero, artwork?.header, portrait] :
        [artwork?.hero, steamHeader(id), artwork?.header, portrait, artwork?.cover];
      const next = alternatives.find(url => url && !tried.has(url));
      pending = false;
      if (next) {
        tried.add(next);
        image.src = next;
      } else {
        image.hidden = true;
        image.removeEventListener('error', fail);
      }
    };
    const onArtworkLoaded = () => {
      image.hidden = false;
      // Store headers are ~460:215; unknown assets may be portrait or panoramic.
      // Preserve the whole nonstandard picture, with artwork in the background rather than black bars.
      if (kind === 'wide' && image.parentElement?.classList.contains('wide-cover')) {
        const frame = image.parentElement;
        const ratio = image.naturalHeight ? image.naturalWidth / image.naturalHeight : 0;
        const nonstandard = ratio > 0 && (ratio < 1.9 || ratio > 2.42);
        frame.classList.toggle('wide-cover-nonstandard', nonstandard);
        if (nonstandard) frame.style.setProperty('--wide-cover-backdrop',
          'url(' + JSON.stringify(image.currentSrc || image.src) + ')');
        else frame.style.removeProperty('--wide-cover-backdrop');
      }
    };
    image.addEventListener('load', onArtworkLoaded);
    image.addEventListener('error', fail);
    // Cached images can be complete before these listeners are attached.
    if (image.complete) {
      if (image.naturalWidth) onArtworkLoaded();
      else fail();
    }
  });
}

function steamPanel() {
  const active = connected();
  const last = state.steam ? 'Последняя синхронизация · ' + new Date(state.steam.lastSync).toLocaleString('ru') :
    'Игры и время появятся после первого импорта.';
  return `<div class="steam-panel"><p>${esc(last)}</p>
    <div class="settings-actions">${button('steam-sync', 'Синхронизировать Steam', 'download', 'primary', syncingSteam ? 'disabled' : '')}
      ${active ? button('steam-disconnect', 'Выйти на этом устройстве', 'x', 'secondary', syncingSteam ? 'disabled' : '') : ''}</div>
    ${syncingSteam ? '<progress class="steam-progress" aria-label="Синхронизация Steam"></progress>' : ''}
    ${steamMessage ? `<p class="steam-message ${steamError ? 'form-error' : ''}" role="status">${esc(steamMessage)}</p>` : ''}
  </div>`;
}

function openSteamLogin() {
  showDialog('Подключить Steam', 'ЗАЩИЩЁННЫЙ WORKER', `<form id="steam-login-form"><div class="dialog-body single-form">
    <p>Введи пароль PLAYTRACE. Вход сохранится на этом устройстве.</p>
    ${inputField('Пароль доступа', 'password', '', 'required autofocus autocomplete="current-password" maxlength="256"', 'password')}
    ${errorLine()}</div>${formFooter('Войти и синхронизировать', 'download')}</form>`);
}

async function loginSteam(form) {
  const submit = form.querySelector('[type=submit]');
  submit.disabled = true;
  try {
    await connect(new FormData(form).get('password'), state.steam?.account);
    if (form.isConnected && dialog.open) {
      dialog.close();
      await steamSync();
    } else disconnect();
  } catch (error) { formError(form, error.message); }
  finally { submit.disabled = false; }
}

async function steamSync({background = false} = {}) {
  if (syncingSteam) return;
  if (!connected()) return openSteamLogin();
  if (storageError) return notify('Сначала восстановите библиотеку из копии.', true);
  const originalAccount = state.steam?.account;
  const previousRoster = ownedSteamApps();
  let succeeded = false;
  const syncControl = document.activeElement?.matches('[data-action="steam-sync"]');
  syncingSteam = true;
  lastSteamAttempt = Date.now();
  if (!background) {
    steamError = false;
    steamMessage = 'Подключаемся к Worker…';
    if (route.section) renderSection();
    else render();
  }
  try {
    const response = await fetchLibrary(false, originalAccount, step => {
      if (background) return;
      steamMessage = step;
      const status = sectionDialog.querySelector('.steam-message');
      if (status) status.textContent = step;
    });
    if (storageError || state.steam?.account !== originalAccount) throw new Error('Библиотека изменилась во время синхронизации. Повторите попытку.');
    const result = mergeSteam(state, response);
    if (!commit(result.state)) throw new Error('Данные Steam не сохранены. Проверьте сообщение и повторите попытку.');
    succeeded = true;
    refreshSteamProfile();
    steamError = false;
    steamMessage = response.entries.length ? '' :
      'Steam вернул пустую библиотеку. Личные записи сохранены.';
    refreshRecentSteamAchievements();
  } catch (error) {
    if (!background) {
      steamError = true;
      steamMessage = error.message;
    }
  } finally {
    syncingSteam = false;
    const roster = ownedSteamApps();
    const rosterChanged = succeeded && roster && (!previousRoster || previousRoster.size !== roster.size ||
      [...roster].some(id => !previousRoster.has(id)));
    if (route.page === 'library') {
      if (succeeded) {
        if (rosterChanged && !currentGames().some(game => game.hidden)) libraryHidden = false;
        refreshLibrary();
      }
      if (route.section && !dialog.open &&
          (!background || rosterChanged && ['all-games','collections'].includes(route.section))) {
        renderSection();
        if (syncControl) sectionDialog.querySelector('[data-action="steam-sync"]')?.focus({preventScroll:true});
      }
    } else if (!dialog.open && (!background || rosterChanged)) {
      const game = findByRoute(games());
      if (!background || game && isInLibrary(game,previousRoster) !== isInLibrary(game,roster)) render();
    }
    void maybeShowAutomaticResults();
  }
}

function maybeSyncSteam() {
  if (!state.steam || syncingSteam || storageError || !connected() || document.hidden || dialog.open || !navigator.onLine) return;
  const lastSync = Date.parse(state.steam.lastSync) || 0;
  if (Date.now() - Math.max(lastSteamAttempt,lastSync) >= STEAM_AUTO_SYNC_MS) void steamSync({background:true});
}


function refreshLibrary() {
  const summary = app.querySelector('#library-summary');
  if (summary) updateViewChildren(summary,parseView(librarySummary()).firstElementChild);
  renderLibraryList();
  renderLibraryList(true);
  for (const page of ['achievements','sessions','collections','wishlist']) refreshHomePreview(page);
  updateStoreFeed('wishlist');
}

async function refreshSteamSummaries(repaint = true) {
  const account = state.steam?.account ?? null;
  const records = await achievementRecords(account);
  if (account !== (state.steam?.account ?? null)) return;
  const firstLoad = summaries.size === 0 && records.length > 0;
  for (const record of records) trackCompletion(record, summaryAccount === account ? summaries.get(record.appid) : null);
  summaryAccount = account;
  summaries = new Map(records.map(record => [record.appid,record]));
  void maybeShowAutomaticResults();
  if (!repaint || dialog.open) return;
  if (route.page === 'library') refreshLibrary();
  if (['achievements','sessions','stats'].includes(route.section) || route.page === 'game' && route.tab === 'sessions') {
    refreshDeskFeed(firstLoad && route.section==='stats' ? 'session-charts-enter' : undefined,true);
  }
  const game = route.page === 'game' ? findByRoute(games()) : null;
  if (game?.steam && displayedAchievements) {
    const box = app.querySelector('#steam-achievements');
    const record = summaryFor(game);
    const refresh = app.querySelector('[data-action="achievement-reload"]');
    if (box && !refresh?.disabled && record?.key === displayedAchievements.key &&
        record.fetchedAt > displayedAchievements.fetchedAt) {
      const items = isInLibrary(game) ? record.items : recentUnlocks(record);
      if (record.total !== displayedAchievements.total || record.unlocked !== displayedAchievements.unlocked ||
          JSON.stringify(items) !== JSON.stringify(displayedAchievements.items)) drawAchievements(box,record);
      else displayedAchievements = {...record,items};
    }
  }
}

async function refreshRecentSteamAchievements() {
  if (refreshingRecent) return;
  refreshingRecent = true;
  const account = state.steam?.account;
  try {
    await refreshSteamSummaries();
    if (account !== state.steam?.account || scanningAchievements || !connected()) return;
    const now = Date.now();
    const observed = new Map();
    for (const {appid,observedTo} of state.steam?.activity?.windows ?? []) {
      observed.set(appid,Math.max(observed.get(appid) ?? 0,observedTo));
    }
    const recent = currentGames().filter(game => game.steam && !game.hidden).map(game => ({
      game, last:Math.max(game.steam.lastPlayed * 1000,observed.get(game.steam.appid) ?? 0)
    })).filter(({game,last}) => {
      const fetchedAt = summaryFor(game)?.fetchedAt ?? 0;
      // The previous achievement request can finish just after its library poll.
      return last >= now - 7 * 86400000 && (fetchedAt < last ||
        last >= now - STEAM_RECENT_PLAY_MS && now - fetchedAt >= STEAM_AUTO_SYNC_MS - 30000);
    }).sort((a,b) => b.last-a.last).slice(0,5);
    for (const {game} of recent) {
      if (account !== state.steam?.account || scanningAchievements || !connected()) break;
      if (!isInLibrary(game)) continue;
      try { await fetchAchievements(account,game.steam.appid,false,true); }
      catch (error) {
        if (/ограничил запросы|Worker недоступен|Требуется вход/.test(error.message)) break;
      }
    }
    if (recent.length && account === state.steam?.account) await refreshSteamSummaries();
  } finally { refreshingRecent = false; }
}



async function scanAchievements() {
  if (scanningAchievements) return;
  if (!connected()) return openSteamLogin();
  const account = state.steam?.account;
  const linked = currentGames().filter(game => game.steam).sort(byLastPlayed);
  scanningAchievements = true;
  stopAchievementScan = false;
  let checked = 0;
  let failed = 0;
  let interruption = '';
  scanMessage = 'Загружаем сводку по очереди…';
  renderSection();
  for (const game of linked) {
    if (stopAchievementScan || state.steam?.account !== account || !connected()) break;
    if (!isInLibrary(game)) continue;
    try { await fetchAchievements(account, game.steam.appid, false, true); }
    catch (error) {
      failed++;
      if (/ограничил запросы|с Cloudflare недоступна|Worker недоступен|Войди в Steam|продлить вход/i.test(error.message)) {
        interruption = error.message;
        break;
      }
    }
    checked++;
    scanMessage = `Проверено ${checked} из ${linked.length} · недоступно ${failed}.`;
    const status = sectionDialog.querySelector('.scan-status');
    if (status) status.textContent = scanMessage;
    await new Promise(resolve => setTimeout(resolve, 1100));
  }
  scanningAchievements = false;
  scanMessage = `${interruption ? interruption + ' ' : ''}Проверено ${checked} из ${linked.length} · недоступно ${failed}.`;
  await refreshSteamSummaries();
  if (route.section === 'settings' && !dialog.open) renderSection();
}

function updateGame(game, changes, message) {
  const next = { ...game, ...changes, updatedAt: new Date().toISOString() };
  return commit({ ...state, games: state.games.map(item => item.id === game.id ? next : item) }, message);
}

function runsPanel(game) {
  return `<section class="panel steam-section"><div class="steam-section-head"><div><div class="eyebrow"><i></i>ЛИЧНЫЙ ЖУРНАЛ</div>
    <h2>Прохождения</h2><p>${game.runs.length} записей · даты, билды и циклы NG+</p></div>${button('new-run', 'Добавить прохождение', 'plus')}</div>
    ${game.runs.length ? `<div class="runs-grid">${game.runs.map((run, index) => `<article class="run-card"><div class="steam-section-head">
      <div><small>ПРОХОЖДЕНИЕ ${index + 1}${run.cycle ? ' · ' + esc(run.cycle) : ''}</small><h3>${esc(run.title)}</h3></div>
      ${iconButton('edit-run', 'Редактировать прохождение', 'edit', `data-id="${esc(run.id)}"`)}</div>
      <p>${dateLabel(run.startedAt)} → ${dateLabel(run.finishedAt)}</p>
      ${run.build || run.difficulty ? `<p>${[run.build, run.difficulty].filter(Boolean).map(esc).join(' · ')}</p>` : ''}
      ${run.notes ? `<p class="notes">${esc(run.notes)}</p>` : ''}</article>`).join('')}</div>` : ''}</section>`;
}

function openRun(id) {
  const game = findByRoute(state.games);
  if (!game) return;
  const run = game.runs.find(item => item.id === id);
  if (id && !run) return;
  showDialog(run ? 'Редактировать прохождение' : 'Новое прохождение', 'ЛИЧНЫЙ ЖУРНАЛ', `<form id="run-form" data-id="${esc(id)}"><div class="dialog-body form-grid">
    ${inputField('Название', 'title', run?.title, 'required maxlength="120" placeholder="Например, Путь Миледи" autofocus')}
    ${inputField('Цикл', 'cycle', run?.cycle, 'maxlength="40" placeholder="Например, NG+"')}
    ${inputField('Дата начала', 'startedAt', run?.startedAt, '', 'date')}
    ${inputField('Дата завершения', 'finishedAt', run?.finishedAt, '', 'date')}
    ${inputField('Билд или персонаж', 'build', run?.build, 'maxlength="150"')}
    ${inputField('Сложность', 'difficulty', run?.difficulty, 'maxlength="80"')}
    <label class="field span-all"><span>Заметки</span><textarea name="notes" rows="4" maxlength="5000">${esc(run?.notes)}</textarea></label>
    ${run ? button('delete-run', 'Удалить прохождение', 'trash', 'danger', `data-id="${esc(run.id)}"`) : ''}${errorLine()}</div>
    ${formFooter('Сохранить')}</form>`);
}

function saveRun(form) {
  const game = findByRoute(state.games);
  if (!game) return;
  const fields = Object.fromEntries(new FormData(form));
  if (!fields.title.trim()) return formError(form, 'Введите название прохождения.');
  const id = form.dataset.id || crypto.randomUUID();
  const run = { ...game.runs.find(item => item.id === id), ...fields, id };
  const runs = form.dataset.id ? game.runs.map(item => item.id === id ? run : item) : [...game.runs, run];
  if (updateGame(game, { runs }, 'Прохождение сохранено')) {
    dialog.close();
    render();
  }
}

function deleteRun(id) {
  const game = findByRoute(state.games);
  if (!game || !game.runs.some(run => run.id === id)) return;
  confirmAction('Удалить прохождение?', 'Запись исчезнет из личного журнала.', 'Удалить', () => {
    if (!updateGame(game, { runs: game.runs.filter(run => run.id !== id) }, 'Прохождение удалено')) return false;
    render();
    return true;
  }, true);
}

function summaryFor(game) {
  return summaryAccount === state.steam?.account && game.steam ?
    summaries.get(game.steam.appid) : undefined;
}

function steamEntry() {
  if (connected()) return steamSync();
  openSteamLogin();
}

function panelHeading(glyph, title, action = '', subtitle = '') {
  return `<div class="dashboard-panel-head"><div><h2>${icon(glyph, 20)}<span>${title}</span></h2>
    ${subtitle ? `<p>${subtitle}</p>` : ''}</div>${action}</div>`;
}

function journalOrder(items) {
  return [...items].reverse().sort((a, b) => b.date.localeCompare(a.date));
}




function gameDashboard() {
  const game = findByRoute(games());
  if (!game) return `<div class="empty"><h2>Игра не найдена</h2><a class="btn btn-secondary" href="#library">К играм</a></div>`;
  const url = gameHref(game);
  const archived = !isInLibrary(game);
  const summary = summaryFor(game);
  const status = completionFor(game,summary);
  const achievementBox = `<section class="game-achievements af-game-achievements" id="steam-achievements" aria-label="Достижения">
    <p class="dash-empty" role="status">${game.steam ? 'Загружаем достижения…' : 'Для этой игры нет данных Steam.'}</p></section>`;
  const recent = game.steam && route.tab === 'overview' ? sessionContext(game).events.slice(0,5) : [];
  const history = recent.length ? `<aside class="game-history"><h2>Игровые сессии</h2>
    ${recent.map(({day,minutes,estimated,uncertain})=>`<div><time>${shortDay.format(calendarDate(day))}</time><strong>${estimated || uncertain ? '≈ ' : ''}${sessionDuration(minutes)}</strong></div>`).join('')}
    <button class="session-text-action" data-action="desk-game-sessions" aria-haspopup="dialog">Все сессии ${icon('right',16)}</button></aside>` : '';
  const content = route.tab === 'sessions' ? sessionsPage(game) : route.tab === 'notes'
    ? notesPanel(game) + (game.runs.length ? `<details class="panel saved-runs"><summary>Прохождения · ${game.runs.length}</summary>${runsPanel(game)}</details>` : '')
    : `<div class="desk-game-content">${achievementBox}${history}</div>`;
  const hero = gameArtwork(game);
  return `<div class="desk-game-page${route.tab === 'overview' ? ' desk-game-achievement-view' : ''}">
    <section class="desk-game-hero">
      ${hero ? `<img class="desk-hero-art" src="${esc(hero)}" alt="" referrerpolicy="no-referrer" ${game.steam ? `data-steam-art="${game.steam.appid}" data-art-kind="hero"` : ''}>` : ''}
      <div class="desk-game-inner">
        <div class="desk-game-crumb"><a href="${esc(gameReturnHash)}">${icon('back',17)} Назад</a>
          <div class="desk-game-actions">
            <label class="desk-completed" title="Игра пройдена"><input type="checkbox" id="game-completed" aria-label="Игра пройдена" ${game.status === 'completed' ? 'checked' : ''}>
              <span aria-hidden="true">${icon('check',20)}</span></label>
            ${game.steam && !archived && !['sessions','notes'].includes(route.tab) ? iconButton('achievement-reload',connected() ? 'Обновить достижения Steam' : 'Подключить Steam','cloudDownload') : ''}
          </div>
        </div>
        <div class="desk-game-heading">${route.tab === "overview" ? cover(game,"game-poster",{detailed:true,eager:true}) : wideCover(game,true)}
          <div class="desk-game-title"><h1>${esc(displayName(game,true))} <span id="game-trophy">${completionBadge(status)}</span></h1>
            ${route.tab === 'overview' ? '' : '<small>' + (game.steam ? icon('steam',14) + ' Steam' : esc(game.platform)) + '</small>'}
            <div class="desk-game-links">
            ${archived ? '<span class="desk-game-archived">Вне библиотеки Steam</span>' : ''}
            ${game.steam ? `<a href="https://store.steampowered.com/app/${game.steam.appid}/" target="_blank" rel="noopener">${icon('upRight',14)} Страница игры</a>
              <button type="button" data-action="desk-game-sessions" aria-haspopup="dialog">${icon('clock',14)} Игровые сессии</button>` : ''}
            ${game.journal.length || game.runs.length ? `<a href="${url}/notes">${icon('edit',14)} Личный журнал</a>` : ''}
            </div>
          </div>
          <dl class="desk-game-metrics">
            <div class="desk-playthrough">
              <dt><label class="desk-icon-text" for="game-playthrough-count">${icon('checklist',15)}Прохождения</label></dt>
              <dd><input id="game-playthrough-count" type="number" inputmode="numeric" min="${game.status === 'completed' ? 1 : 0}" max="${Number.MAX_SAFE_INTEGER}"
                step="1" value="${game.playthroughCount}" title="Изменить количество прохождений"></dd>
            </div>
            <div><dt class="desk-icon-text">${icon('trophy',15)}Достижения</dt><dd id="game-achievement-count">${summary?.total ? summary.unlocked+' / '+summary.total : 'Нет достижений'}</dd><dd id="game-progress">${summary?.total ? progressBar(achievementPercent(summary)) : ''}</dd></div>
            <div><dt class="desk-icon-text">${icon('clock',15)}Время игры</dt><dd>${duration(game.steam?.minutes ?? Math.round(game.hours*60))}</dd></div>
            <div><dt class="desk-icon-text">${icon('calendar',15)}Последний запуск</dt><dd>${steamDate(game.steam?.lastPlayed)}</dd></div>
          </dl>
        </div>
        ${route.tab === 'sessions' || route.tab === 'notes' ? `<a class="quiet-link" href="${url}">${icon('back',15)} К достижениям</a>` : ''}
      </div>
    </section>
    <div class="desk-game-inner desk-game-body">${content}</div>
  </div>`;
}

function notesPanel(game) {
  const rows = journalOrder(game.journal);
  const action = button('new-note', 'Новая заметка','plus');
  return `<section class="panel dash-panel journal-panel">${panelHeading('edit', 'Заметки', action)}
    ${rows.length ? `<ul class="journal-list">${rows.map(item=>`<li>
      <div><strong>${item.date ? dateLabel(item.date) : 'Без даты'}</strong></div>
      ${item.text ? `<p class="notes">${esc(item.text)}</p>` : ''}
      ${iconButton('edit-note', 'Редактировать заметку','edit', `data-id="${esc(item.id)}"`)}
    </li>`).join('')}</ul>` : '<p class="dash-empty">Заметок пока нет.</p>'}
  </section>`;
}

function openCollectionPicker() {
  const collection = findByRoute(collections());
  if (!collection) return;
  const source = currentGames().sort((a,b)=>displayName(a).localeCompare(displayName(b),'ru'));
  showDialog('Выбрать игру',esc(collection.name),`<form id="collection-picker"><div class="dialog-body">
    ${source.length ? `<label class="searchbox">${icon('search',20)}<input id="collection-query" type="search" placeholder="Найти игру в библиотеке" aria-label="Поиск игры" autofocus></label>
    <div class="collection-choices" role="group" aria-label="Игры библиотеки">${source.map(game=>`<label class="desk-collection-choice" data-title="${esc((displayName(game)+' '+game.title).toLowerCase())}">
      ${cover(game)}<span>${esc(displayName(game))}${game.hidden ? '<small>Скрытая</small>' : ''}</span>
      <input type="checkbox" name="game" value="${esc(game.id)}" ${game.collectionIds.includes(collection.id) ? 'checked' : ''}>
      </label>`).join('')}
    </div><p id="collection-no-matches" hidden>По этому запросу игр нет.</p>` : '<p>После импорта Steam здесь появятся игры библиотеки.</p>'}
    ${errorLine()}</div>${formFooter('Сохранить состав')}</form>`,'desk-collection-dialog');
  imageFallbacks(dialog);
}

function filterCollectionChoices(value) {
  const query = value.trim().toLowerCase();
  const choices = [...dialog.querySelectorAll('.collection-choices [data-title]')];
  for (const choice of choices) choice.hidden = !choice.dataset.title.includes(query);
  const empty = dialog.querySelector('#collection-no-matches');
  if (empty) empty.hidden = choices.some(choice=>!choice.hidden);
}

function setCollectionMembership(game, id, included, updatedAt) {
  if (game.collectionIds.includes(id) === included) return game;
  const collectionIds = included ? [...game.collectionIds,id] : game.collectionIds.filter(item => item !== id);
  return {...game,collectionIds,updatedAt};
}

function saveCollectionChoices(form) {
  const collection = findByRoute(collections());
  if (!collection) return;
  const selected = new Set(new FormData(form).getAll('game'));
  const updatedAt = new Date().toISOString();
  const shown = new Set([...form.querySelectorAll('input[name="game"]')].map(input => input.value));
  const next = games().map(game => shown.has(game.id) && isInLibrary(game)
    ? setCollectionMembership(game,collection.id,selected.has(game.id),updatedAt) : game);
  if (commit({...state,games:next},'Коллекция сохранена')) {
    dialog.close();
    renderSection();
    refreshHomePreview('collections');
  }
}

function openJournal(id) {
  const game = findByRoute(state.games);
  if (!game) return;
  const item = game.journal.find(row => row.id === id);
  if (id && !item) return;
  showDialog(id ? 'Редактировать заметку' : 'Новая заметка', 'ЛИЧНЫЙ ЖУРНАЛ',
    `<form id="journal-form" data-id="${esc(id)}"><div class="dialog-body single-form">
      <label class="field"><span>Текст заметки</span><textarea name="text" rows="5" maxlength="5000" required autofocus>${esc(item?.text)}</textarea></label>
      ${id ? button('delete-journal','Удалить запись','trash','danger',`data-id="${esc(id)}"`) : ''}
      ${errorLine()}</div>${formFooter('Сохранить')}</form>`);
}

function saveJournal(form) {
  const game = findByRoute(state.games);
  const { id } = form.dataset;
  if (!game) return;
  const fields = new FormData(form);
  const text = fields.get('text').trim();
  if (!text) return formError(form,'Введите текст заметки.');
  const existing = game.journal.find(item => item.id === id);
  if (id && !existing) return formError(form,'Запись больше недоступна.');
  const item = { id: id || crypto.randomUUID(), date: existing?.date ?? dateStamp(), text };
  const entries = existing ? game.journal.map(row => row.id === id ? item : row) : [...game.journal, item];
  if (updateGame(game, { journal: entries }, 'Запись сохранена')) { dialog.close(); render(); }
}

function deleteJournal(id) {
  const game = findByRoute(state.games);
  if (!game) return;
  confirmAction('Удалить запись?', 'Запись будет удалена из журнала игры.', 'Удалить', () => {
    if (!updateGame(game, { journal: game.journal.filter(row => row.id !== id) }, 'Запись удалена')) return false;
    render();
    return true;
  }, true);
}

let displayedAchievements;
const iconRefreshes = new Set();
async function showAchievements(force = false) {
  const game = findByRoute(games());
  const box = document.querySelector('#steam-achievements');
  if (!game?.steam || !box) return;
  const account = state.steam?.account;
  const id = game.steam.appid;
  const view = ++achievementView;
  const cached = await cachedAchievements(account, id);
  if (view !== achievementView || route.page !== 'game' || findByRoute(games())?.steam?.appid !== id) return;
  if (!isInLibrary(game)) {
    drawAchievements(box,cached,cached?.unlocked ? '' : 'Сохранённых достижений пока нет.');
    return;
  }
  const active = connected();
  const repairKey = account + ':' + id;
  const needsIcons = cached?.items.some(item => item.unlocked && !item.icon) && !iconRefreshes.has(repairKey);
  const fresh = cached && Date.now() - cached.fetchedAt < 24 * 60 * 60 * 1000;
  if (!active || (!force && fresh && !needsIcons)) {
    drawAchievements(box, cached, !active && !cached ? 'Подключи Steam, чтобы загрузить достижения.' : '');
    if (force && !active) steamEntry();
    return;
  }
  if (needsIcons) iconRefreshes.add(repairKey);
  drawAchievements(box, cached, 'Загружаем достижения…',true);
  try {
    const record = await fetchAchievements(account,id,false,force || needsIcons);
    if (view === achievementView) {
      drawAchievements(box, record);
      if (force) notify('Достижения обновлены');
    }
    await refreshSteamSummaries(false);
  } catch (error) {
    if (view === achievementView) drawAchievements(box, cached,
      /\(404\)/.test(error.message) ? 'Нет достижений' : error.message);
  }
}

function gameAchievementDate(time) {
  if (!(time > 0)) return '';
  const when = new Date(time*1000);
  if (Number.isNaN(when.valueOf())) return '';
  return achievementMomentLabel(time) + ', ' +
    new Intl.DateTimeFormat('ru-RU',{hour:'2-digit',minute:'2-digit'}).format(when);
}

function drawAchievements(box, record, message = '', loading = false) {
  if (!box?.isConnected) return;
  const game = findByRoute(games());
  const archived = game && !isInLibrary(game);
  const total = Number(record?.total) || 0;
  const earned = Number(record?.unlocked) || 0;
  const hasList = archived ? earned > 0 : total > 0;
  const firstDraw = hasList && !box.querySelector('.af-game-ach-shell');
  const refresh = app.querySelector('.desk-game-actions [data-action="achievement-reload"]');
  if (refresh) {
    refresh.disabled = loading;
    refresh.setAttribute('aria-busy',String(loading));
  }
  const count = document.querySelector('#game-achievement-count');
  if (count && record) {
    count.textContent = record.total ? record.unlocked + ' / ' + record.total : 'Нет достижений';
    document.querySelector('#game-progress').innerHTML = record.total ? progressBar(achievementPercent(record)) : '';
    const badge = document.querySelector('#game-trophy');
    if (badge && game) badge.innerHTML = completionBadge(completionFor(game,record));
  }
  displayedAchievements = archived && record ? {...record,items:recentUnlocks(record)} : record;
  if (archived) achievementFilter = '';
  const extraOpen = box.querySelector('.af-ach-extra')?.open;
  const focusedField = box.contains(document.activeElement) ? document.activeElement.id : '';
  box.innerHTML = (message ? '<p class="dash-empty" role="status">' + esc(message) + '</p>' : '') +
    (!hasList && !message ? '<p class="dash-empty">' + (record ? 'Нет достижений' : 'Данные пока недоступны.') + '</p>' : '') +
    (hasList ? '<div class="af-game-ach-shell">' +
      '<div class="af-game-ach-toolbar">' +
        '<label class="searchbox">' + icon('search',19) +
          '<input type="search" id="achievement-query" aria-label="Поиск достижений" placeholder="Поиск достижений…" value="' + esc(achievementQuery) + '"></label>' +
        '<div class="af-game-ach-filters">' +
          (archived ? '' : '<div class="af-ach-status-tabs" role="group" aria-label="Фильтр по статусу достижений">' +
            [['','Все ('+total+')'],['yes','Полученные ('+earned+')'],['no','Не полученные ('+(total-earned)+')']].map(([value,label]) =>
              '<button type="button" data-action="game-ach-filter" data-value="'+value+'" aria-pressed="'+(achievementFilter === value)+'">'+label+'</button>'
            ).join('') + '</div>') +
          '<label class="af-ach-select-label"><span>Сортировка</span><select id="achievement-order" aria-label="Сортировка достижений">' +
            option('common','Сначала распространённые',achievementSort) +
            option('rare','Сначала редкие',achievementSort) +
            option('recent','Сначала полученные',achievementSort) +
          '</select></label>' +
          (archived ? '' : '<details class="af-ach-extra"' + (extraOpen ? ' open' : '') + '><summary title="Дополнительно" aria-label="Дополнительные настройки достижений">' +
             icon('settings',18) + '</summary><label><input id="achievement-reveal" type="checkbox" ' +
             (revealHidden ? 'checked' : '') + '> Показывать условия секретных достижений</label></details>') +
        '</div>' +
      '</div>' +
      '<div id="achievement-rows"></div>' +
    '</div>' : '');
  updateAchievementRows(false,firstDraw);
  if (focusedField) document.getElementById(focusedField)?.focus({preventScroll:true});
}

const isRare = item => Number.isFinite(item.percent) && item.percent < 10;

function updateAchievementRows(more = false, animate = false) {
  const target = document.querySelector('#achievement-rows');
  if (!target || !displayedAchievements) return;
  const query = achievementQuery.trim().toLocaleLowerCase('ru');
  const items = displayedAchievements.items.filter(item =>
    (!achievementFilter || item.unlocked === (achievementFilter === 'yes')) &&
    (!query || (item.name + ' ' + (item.hidden && !item.unlocked && !revealHidden ? '' : item.description)).toLocaleLowerCase('ru').includes(query))
  );
  items.sort(achievementSort === 'recent'
    ? (a,b)=>Number(b.unlocked)-Number(a.unlocked) || b.time-a.time || compareAchievementPercent(a,b)
    : (a,b)=>compareAchievementPercent(a,b,achievementSort));
  target.innerHTML = items.length ? '<ul class="achievement-list af-ach-list">' +
    items.slice(0,achievementLimit).map(item => {
      const concealed = item.hidden && !item.unlocked && !revealHidden;
      const stamp = item.unlocked ? gameAchievementDate(item.time) : '';
      const rare = item.unlocked && isRare(item);
      return '<li class="af-ach-row' + (item.unlocked ? ' is-earned' : ' is-locked') + '">' +
        '<span class="achievement-icon af-ach-icon' + (rare ? ' rare-achievement' : '') + '">' +
          icon(item.unlocked ? 'trophy' : 'lock',22) +
          (item.icon && !concealed ? '<img src="' + esc(item.icon) +
            '" data-achievement-icon data-fallback-icon="' + esc(item.fallbackIcon) +
            '" alt="" loading="lazy" referrerpolicy="no-referrer">' : '') +
        '</span>' +
        '<div class="af-ach-copy"><strong>' + esc(item.name) + '</strong>' +
          (concealed ? '<p>Скрытое условие</p>' : item.description ? '<p>' + esc(item.description) + '</p>' : '') +
        '</div>' +
        '<span class="af-ach-rarity" title="Доля игроков Steam">' +
          '<span' + (rare ? ' class="rare-achievement-percent"' : '') + '>' +
          (Number.isFinite(item.percent) ? numeric(item.percent) + '%' : '—') +
          '</span></span>' +
        '<span class="af-ach-status">' +
          (item.unlocked ? '<span class="af-ach-status-earned">' + icon('check',13) + ' Получено</span>' +
            (stamp ? '<time datetime="' + new Date(item.time*1000).toISOString() + '">' + esc(stamp) + '</time>' : '') :
            '<span class="af-ach-status-locked">Не получено</span>') +
        '</span>' +
      '</li>';
    }).join('') + '</ul>' +
    (items.length > achievementLimit ?
      '<div class="load-more">' + button('achievement-more','Показать ещё · ' + (items.length-achievementLimit),'down') + '</div>' : '') :
    '<p class="dash-empty" role="status">Достижения по этим фильтрам не найдены.</p>';
  if (animate) target.querySelector('.af-ach-list')?.classList.add('game-achievements-enter');
  imageFallbacks(target);
  if (more) {
    const firstNew = target.querySelectorAll('li')[achievementLimit - 24];
    if (firstNew) { firstNew.tabIndex = -1;firstNew.focus(); }
  }
}

if (!route.section && route.page === 'library') libraryHash = location.hash || '#library';
render(false,true);
refreshSteamSummaries().finally(() => {
  autoRecapReady = true;
  void maybeShowAutomaticResults();
});
refreshSteamProfile();
window.addEventListener('online', () => { refreshSteamProfile(); maybeSyncSteam(); refreshStoreFeeds(); });
window.addEventListener('pageshow',checkRecapsOnVisit);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) {
    maybeSyncSteam();
    refreshStoreFeeds();
    checkRecapsOnVisit();
  }
});
setInterval(() => {
  if (!document.hidden) { refreshStoreFeeds(); }
}, 60 * 1000);
setInterval(maybeSyncSteam, 15 * 1000);
maybeSyncSteam();
if ('serviceWorker' in navigator) {
  const controlledAtStart = Boolean(navigator.serviceWorker.controller);
  navigator.serviceWorker.register(new URL('./sw.js', import.meta.url))
    .then(registration => registration.update().catch(() => {}))
    .catch(error => console.warn('PLAYTRACE offline:', error));
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // Do not discard in-progress form edits when an update becomes active.
    if (!controlledAtStart || appUpdateReady) return;
    appUpdateReady = true;
    if (!app.querySelector('.app-update-notice')) {
      app.querySelector('#main')?.insertAdjacentHTML('afterbegin', updateNotice());
    }
  });
}
