import { defaultFilters, filterGames, sortGames, type Filters } from './query.js';
import type { Game, Store } from './types.js';

const $ = <T extends HTMLElement>(id: string) => {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element ${id}`);
  return node as T;
};
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};
declare global {
  interface Window { gameShelfData: Game[] }
}
const games = window.gameShelfData;
if (!Array.isArray(games)) throw new Error('Game data could not be loaded');

if ('serviceWorker' in navigator && window.isSecureContext && location.protocol !== 'file:') {
  const workerVersion = document.querySelector<HTMLMetaElement>('meta[name="game-shelf-worker"]')?.content;
  const hadController = Boolean(navigator.serviceWorker.controller);
  if (hadController) {
    navigator.serviceWorker.addEventListener('controllerchange', () => location.reload(), { once: true });
  }
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js' + (workerVersion ? '?v=' + workerVersion : ''), { updateViaCache: 'none' })
      .catch(error => console.warn('Offline support could not be enabled', error));
  });
}
const storeNames: Record<Store, string> = { epic: 'Epic Games', gog: 'GOG', nile: 'Amazon Games', steam: 'Steam' };
const formatNumber = new Intl.NumberFormat();
const pageSize = 48;
let limit = pageSize;
let filters = defaultFilters();

function safeHref(value?: string): string | undefined {
  if (!value) return undefined;
  try { const url = new URL(value); return url.protocol === 'https:' ? url.href : undefined; }
  catch { return undefined; }
}

function cover(game: Game, detail = false): HTMLElement {
  const box = make('span', detail ? 'cover detail-art' : 'cover');
  let hash = 0;
  for (const char of game.title) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  box.style.setProperty('--hue', String(hash % 360));
  const words = game.title.match(/[\p{L}\p{N}]+/gu) ?? [];
  const fallback = make('span', 'cover-fallback');
  fallback.append(make('span', 'fallback-initials', words.slice(0, 2).map(w => [...w][0]).join('').toUpperCase() || 'GS'),
    make('span', 'fallback-label', 'No artwork'));
  fallback.setAttribute('aria-hidden', 'true');
  box.append(fallback);
  const url = safeHref(game.artwork);
  if (url) {
    const img = make('img');
    img.alt = '';
    img.loading = detail ? 'eager' : 'lazy';
    img.decoding = 'async';
    img.addEventListener('error', () => { img.remove(); fallback.style.display = ''; }, { once: true });
    fallback.style.display = 'none';
    img.src = url;
    box.append(img);
  }
  if (!detail && game.reviews?.score !== undefined) {
    const score = make('span', 'score', `${game.reviews.score}%`);
    score.title = 'Positive Steam reviews';
    box.append(score);
  }
  return box;
}

function badges(game: Game): HTMLElement {
  const container = make('span', 'badges');
  for (const store of new Set(game.stores.map(s => s.store))) {
    container.append(make('span', `badge ${store}`, storeNames[store]));
  }
  if (game.contentType === 'addon') container.append(make('span', 'badge', 'Add-on'));
  if (game.contentType === 'other') container.append(make('span', 'badge', 'Other'));
  return container;
}

function card(game: Game): HTMLButtonElement {
  const button = make('button', 'game-card');
  button.type = 'button';
  button.setAttribute('aria-label', `View details for ${game.title}${game.reviews?.score !== undefined ? `, ${game.reviews.score}% positive Steam reviews` : ''}`);
  const body = make('span', 'card-body');
  body.append(make('span', 'card-title', game.title));
  const meta = [game.releaseDate?.slice(0, 4), game.reviews ? `${formatNumber.format(game.reviews.total)} reviews` : undefined].filter(Boolean);
  if (meta.length) body.append(make('span', 'card-meta', meta.join(' · ')));
  body.append(badges(game));
  button.append(cover(game), body);
  button.addEventListener('click', () => showDetails(game));
  return button;
}

function section(title: string, lines: string[]): HTMLElement {
  const area = make('section', 'detail-section');
  area.append(make('h3', '', title));
  const list = make('div', 'detail-list');
  for (const line of lines) list.append(make('p', '', line));
  area.append(list);
  return area;
}

function showDetails(game: Game) {
  const content = $('detail-content');
  content.replaceChildren();
  const body = make('div', 'detail-content');
  const title = make('h2', '', game.title);
  title.id = 'detail-title';
  body.append(title, badges(game));
  if (game.description) body.append(make('p', '', game.description));
  else body.append(make('p', '', 'Description unavailable.'));
  if (game.longDescription && game.longDescription !== game.description) {
    const expanded = make('details', 'full-description');
    expanded.append(make('summary', '', 'Full description'), make('p', '', game.longDescription));
    body.append(expanded);
  }
  const info: string[] = [];
  if (game.releaseDate) info.push(`Release date (${game.releaseSource ?? game.metadataSource ?? 'store'}) · ${game.releaseDate}`);
  if (game.genres?.length) info.push(`Genres · ${game.genres.join(', ')}`);
  if (game.developer) info.push(`Developer · ${game.developer}`);
  if (game.publisher) info.push(`Publisher · ${game.publisher}`);
  if (game.reviews) info.push(`Steam · ${game.reviews.score !== undefined ? `${game.reviews.score}% positive from ` : ''}${formatNumber.format(game.reviews.total)} reviews`);
  if (game.criticScore) info.push(`Metacritic · ${game.criticScore}/100`);
  if (info.length) body.append(section('Game information', info));
  body.append(section('Age ratings', game.ratings?.length
    ? game.ratings.map(r => `${r.system} · ${r.value}${r.generated ? ' (generated)' : ''}${r.descriptors ? ` — ${r.descriptors}` : ''}`)
    : ['No rating available.']));
  const platforms: string[] = [];
  function platformLine(label: string, value: Game['platforms']) {
    const names = [value?.windows ? 'Windows' : '', value?.mac ? 'Mac' : '', value?.linux ? 'Linux' : ''].filter(Boolean);
    if (names.length) platforms.push(`${label} · ${names.join(', ')}`);
  }
  platformLine(game.platformSource ?? 'Store', game.platforms);
  for (const store of game.stores) {
    if (store.platforms && game.platformSource !== storeNames[store.store]) platformLine(storeNames[store.store], store.platforms);
    if (store.releaseDate && store.releaseDate !== game.releaseDate) platforms.push(`${storeNames[store.store]} release · ${store.releaseDate}`);
  }
  if (game.deck && game.deck !== 'unknown') platforms.push(`Steam Deck (Steam version) · ${game.deck}`);
  body.append(section('Compatibility', platforms.length ? platforms : ['Compatibility unknown.']));
  const linkSection = make('section', 'detail-section');
  linkSection.append(make('h3', '', 'Store links'));
  const links = make('div', 'detail-links');
  function link(label: string, href?: string) {
    const url = safeHref(href);
    if (!url) return;
    const anchor = make('a', '', label);
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    links.append(anchor);
  }
  for (const store of game.stores) {
    const query = encodeURIComponent(store.title);
    const fallback = store.store === 'epic' ? `https://store.epicgames.com/en-US/browse?q=${query}`
      : store.store === 'gog' ? `https://www.gog.com/en/games?search=${query}`
      : store.store === 'steam' ? `https://store.steampowered.com/app/${store.id}/`
      : 'https://gaming.amazon.com/home';
    link(store.url ? storeNames[store.store] : `${storeNames[store.store]} · ${store.store === 'nile' ? 'Library' : 'Search'}`, store.url ?? fallback);
  }
  if (game.stores.some(store => store.store === 'nile')) link('Browse Amazon Luna', 'https://luna.amazon.com/');
  if (game.steamUrl && !game.stores.some(store => store.store === 'steam')) link('Steam store', game.steamUrl);
  linkSection.append(links);
  if (game.stores.some(store => store.store === 'nile')) {
    linkSection.append(make('p', '', 'Luna availability is unverified. Nile entries come from Amazon Games.'));
  }
  body.append(linkSection);
  content.append(cover(game, true), body);
  const dialog = $<HTMLDialogElement>('details');
  dialog.showModal();
  document.body.style.overflow = 'hidden';
  $<HTMLButtonElement>('close-details').focus();
}

function updateOptions() {
  const genre = $<HTMLSelectElement>('genre');
  const systems = $<HTMLSelectElement>('rating-system');
  const genres = [...new Set(games.flatMap(g => g.genres ?? []))].sort();
  const ratings = [...new Set(games.flatMap(g => (g.ratings ?? []).map(r => r.system)))].sort();
  for (const name of genres) genre.add(new Option(name, name));
  for (const name of ratings) systems.add(new Option(name, name));
  const ages = $<HTMLSelectElement>('max-age');
  for (const age of [0, 3, 6, 7, 10, 12, 13, 16, 17, 18]) ages.add(new Option(age === 0 ? 'Everyone' : `Age ${age} or younger`, String(age)));
}

function showStats() {
  const stats = $('stats');
  for (const [value, label] of [
    [games.length, 'Games'],
    [new Set(games.flatMap(g => g.stores.map(s => s.store))).size, 'Stores'],
    [games.filter(g => g.deck === 'verified').length, 'Deck verified'],
  ] as const) {
    const item = make('div', 'stat');
    item.append(make('strong', '', formatNumber.format(value)), make('span', '', label));
    stats.append(item);
  }
}

const fields = {
  search: 'search', contentType: 'content-type', genre: 'genre', platform: 'platform', ratingSystem: 'rating-system',
  maxAge: 'max-age', yearFrom: 'year-from', yearTo: 'year-to', minScore: 'min-score', sort: 'sort',
} as const;
type Field = keyof typeof fields;
const storeChecks = [...document.querySelectorAll<HTMLInputElement>('input[name="store"]')];

function readControls() {
  for (const [key, id] of Object.entries(fields) as [Field, string][]) {
    let value = $<HTMLInputElement | HTMLSelectElement>(id).value;
    if ((key === 'yearFrom' || key === 'yearTo') && (!/^\d{4}$/.test(value) || Number(value) < 1900 || Number(value) > 2100)) value = '';
    filters[key] = value;
  }
  filters.stores = storeChecks.filter(c => c.checked).map(c => c.value as Store);
}

function syncControls() {
  for (const [key, id] of Object.entries(fields) as [Field, string][]) $<HTMLInputElement | HTMLSelectElement>(id).value = filters[key];
  for (const check of storeChecks) check.checked = filters.stores.includes(check.value as Store);
}

function reset() {
  filters = defaultFilters();
  syncControls();
  limit = pageSize;
  render();
}

function renderChips() {
  const container = $('active-filters');
  container.replaceChildren();
  function chip(label: string, remove: () => void) {
    const button = make('button', 'filter-chip', `${label} ×`);
    button.type = 'button';
    button.setAttribute('aria-label', `Remove ${label} filter`);
    button.addEventListener('click', () => { remove(); syncControls(); limit = pageSize; render(); });
    container.append(button);
  }
  for (const store of filters.stores) chip(storeNames[store], () => { filters.stores = filters.stores.filter(s => s !== store); });
  const labels: Partial<Record<Field, string>> = { search: 'Search', contentType: 'Type', genre: 'Genre', platform: 'Platform', ratingSystem: 'Rating',
    maxAge: 'Max age', yearFrom: 'From', yearTo: 'To', minScore: 'Steam score' };
  for (const [key, label] of Object.entries(labels) as [Field, string][]) {
    if (filters[key]) chip(`${label} · ${filters[key]}`, () => { filters[key] = ''; });
  }
}

function render() {
  const result = sortGames(filterGames(games, filters), filters.sort);
  const grid = $('games');
  grid.replaceChildren(...result.slice(0, limit).map(card));
  $('result-count').textContent = `${formatNumber.format(result.length)} of ${formatNumber.format(games.length)} games`;
  $('empty').hidden = result.length > 0;
  $('more').hidden = result.length <= limit;
  $('more').textContent = `Show more games (${formatNumber.format(result.length - limit)} remaining)`;
  renderChips();
}

const sidebar = $('filters');
const toggle = $<HTMLButtonElement>('toggle-filters');
const backdrop = $('filter-backdrop');
const mobile = window.matchMedia('(max-width: 800px)');
function closeFilters(restore = true) {
  sidebar.classList.remove('open');
  sidebar.removeAttribute('role');
  sidebar.removeAttribute('aria-modal');
  toggle.setAttribute('aria-expanded', 'false');
  backdrop.hidden = true;
  document.body.style.overflow = '';
  if (restore && mobile.matches) toggle.focus();
}
toggle.addEventListener('click', () => {
  sidebar.classList.add('open');
  sidebar.setAttribute('role', 'dialog');
  sidebar.setAttribute('aria-modal', 'true');
  toggle.setAttribute('aria-expanded', 'true');
  backdrop.hidden = false;
  document.body.style.overflow = 'hidden';
  storeChecks[0].focus();
});
$('close-filters').addEventListener('click', () => closeFilters());
backdrop.addEventListener('click', () => closeFilters());
mobile.addEventListener('change', () => closeFilters(false));
sidebar.addEventListener('keydown', event => {
  if (!sidebar.classList.contains('open')) return;
  if (event.key === 'Escape') { event.preventDefault(); closeFilters(); }
  if (event.key === 'Tab') {
    const focusable = [...sidebar.querySelectorAll<HTMLElement>('button, input, select')].filter(e => !e.hasAttribute('disabled'));
    const first = focusable[0], last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
    else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
  }
});

for (const [key, id] of Object.entries(fields) as [Field, string][]) {
  $(id).addEventListener(key === 'search' || key === 'yearFrom' || key === 'yearTo' ? 'input' : 'change', () => {
    readControls(); limit = pageSize; render();
  });
}
for (const check of storeChecks) check.addEventListener('change', () => { readControls(); limit = pageSize; render(); });
$('reset').addEventListener('click', reset);
$('empty-reset').addEventListener('click', reset);
$('more').addEventListener('click', () => {
  const old = limit;
  limit += pageSize;
  render();
  document.querySelectorAll<HTMLButtonElement>('.game-card')[old]?.focus();
});
const dialog = $<HTMLDialogElement>('details');
$('close-details').addEventListener('click', () => dialog.close());
dialog.addEventListener('close', () => { document.body.style.overflow = ''; });
dialog.addEventListener('click', event => { if (event.target === dialog) dialog.close(); });
updateOptions();
showStats();
render();
