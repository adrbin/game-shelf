import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CachedHttp } from '../src/http.js';
import { epicSlug, parseEpic } from '../src/epic.js';
import { parseLibrary, safeUrl, readLibraries } from '../src/importer.js';
import { groupEntries, normalizeTitle } from '../src/normalize.js';
import { deckStatus, enrichGroup, findSteamId, parseDate, parseGog, parseRatings, parseReviews, parseSteamDetails, plainText } from '../src/providers.js';
import { defaultFilters, filterGames, sortGames } from '../src/query.js';
import { gameDataScript, scriptJson } from '../src/serialize.js';
import type { Game, SourceEntry, Store } from '../src/types.js';

const source = (store: Store, id: string, title: string): SourceEntry => ({ key: `${store}:${id}`, store, id, title });
const game = (id: string, title: string, extra: Partial<Game> = {}): Game => ({
  id, title, stores: [source('gog', id, title)], ...extra,
});

test('all export formats import public fields and reject invalid data', () => {
  const row = { title: 'Example', app_name: '123', store_url: 'https://example.com/game', install: { path: '/private' } };
  for (const [file, field, store] of [
    ['legendary_library.json', 'library', 'epic'],
    ['gog_library.json', 'games', 'gog'],
    ['nile_library.json', 'library', 'nile'],
  ] as const) {
    const [entry] = parseLibrary(file, { [field]: [row] });
    assert.equal(entry.store, store);
    assert.equal(entry.key, `${store}:123`);
    assert.equal(entry.url, 'https://example.com/game');
    assert.equal('install' in entry, false);
    assert.throws(() => parseLibrary(file, { [field]: [row, row] }), /Duplicate/);
    assert.throws(() => parseLibrary(file, { [field]: [{}] }), /title and app_name/);
    assert.throws(() => parseLibrary(file, {}), /array/);
  }
  assert.equal(safeUrl('javascript:alert(1)'), undefined);
  assert.equal(safeUrl('http://example.com'), undefined);
});

test('active exports retain every source identity through grouping', async () => {
  const entries = await readLibraries('libraries');
  const groups = groupEntries(entries, {});
  assert.ok(entries.length > 0);
  assert.deepEqual(groups.flatMap(g => g.entries.map(e => e.key)).sort(), entries.map(e => e.key).sort());
});

test('local exports take precedence over examples independently for each store', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'game-libraries-test-'));
  try {
    await writeFile(join(directory, 'gog_library.example.json'), JSON.stringify({ games: [{ app_name: 'demo', title: 'Demo' }] }));
    await writeFile(join(directory, 'nile_library.example.json'), JSON.stringify({ library: [{ app_name: 'sample', title: 'Sample' }] }));
    await writeFile(join(directory, 'gog_library.json'), JSON.stringify({ games: [{ app_name: 'local', title: 'Local' }] }));
    assert.deepEqual((await readLibraries(directory)).map(entry => entry.key), ['gog:local', 'nile:sample']);
    await writeFile(join(directory, 'gog_library.json'), '{');
    await assert.rejects(readLibraries(directory), /Invalid JSON in gog_library\.json/);
    await rm(join(directory, 'gog_library.json'));
    assert.deepEqual((await readLibraries(directory)).map(entry => entry.key), ['gog:demo', 'nile:sample']);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('normalization merges clear cross-store matches and preserves ambiguous editions', () => {
  assert.equal(normalizeTitle('Game® — The Final Cut'), normalizeTitle('game - the final cut'));
  const entries = [source('gog', '1', 'Game'), source('epic', '2', 'GAME'), source('nile', '3', 'Game Deluxe')];
  assert.equal(groupEntries(entries, {}).length, 2);
  const ambiguous = [...entries, source('gog', '4', 'Game')];
  const groups = groupEntries(ambiguous, {});
  assert.equal(groups.length, 4);
  assert.equal(groups.filter(g => g.ambiguousTitle).length, 3);
  assert.equal(groupEntries(ambiguous, { 'gog:1': { groupId: 'one' }, 'epic:2': { groupId: 'one' } }).length, 3);
});

test('Steam identity matching requires an unambiguous exact title', () => {
  const items = [{ type: 'app', id: 1, name: 'Game' }, { type: 'app', id: 2, name: 'Game Deluxe' }];
  assert.equal(findSteamId('Game', { items }), 1);
  assert.equal(findSteamId('Game', { items: [...items, { type: 'app', id: 3, name: 'Game' }] }), undefined);
  assert.equal(findSteamId('Missing', { items }), undefined);
  const details = { '1': { success: true, data: { name: 'Game', type: 'game',
    short_description: '<p>Hello &amp; welcome</p>', platforms: { windows: true, mac: false },
    release_date: { date: '12 May, 2020' }, genres: [{ description: 'Adventure' }],
    metacritic: { score: 85 }, ratings: { pegi: { rating: '12' } } } } };
  assert.equal(parseSteamDetails(details, 1, 'Wrong'), undefined);
  const parsed = parseSteamDetails(details, 1, 'Game')!;
  assert.equal(parsed.releaseDate, '2020-05-12');
  assert.equal(parsed.description, 'Hello & welcome');
  assert.equal(parsed.platforms?.windows, true);
  assert.equal(parsed.ratings?.[0].minimumAge, 12);
  assert.equal(parsed.criticScore, 85);
});

test('launcher artwork and descriptions survive unavailable store APIs', async () => {
  const [entry] = parseLibrary('legendary_library.json', { library: [{
    app_name: 'example', title: 'Example', art_cover: 'https://images.example.com/cover.jpg',
    developer: 'Studio', extra: { about: { description: '<p>A &amp; B</p>' }, genres: ['Adventure'] },
    install: { path: '/private' },
  }] });
  const http = new CachedHttp({ directory: '/unused', offline: true });
  const [group] = groupEntries([entry], {});
  const result = await enrichGroup(group, http, {});
  assert.equal(result.description, 'A & B');
  assert.equal(result.artwork, 'https://images.example.com/cover.jpg');
  assert.equal(result.developer, 'Studio');
  assert.deepEqual(result.genres, ['Adventure']);
  assert.equal(result.metadataSource, 'Epic Games library');
  assert.equal('metadata' in result.stores[0], false);
  assert.equal('install' in result.stores[0], false);
  const overridden = await enrichGroup(group, http, { 'epic:example': { metadata: { description: 'Manual' } } });
  assert.equal(overridden.description, 'Manual');
});

test('export metadata rejects unsafe artwork and Steam IDs provide a cover fallback', async () => {
  const [entry] = parseLibrary('nile_library.json', { library: [{
    app_name: 'example', title: 'Example', art_cover: 'javascript:alert(1)', description: '<script>bad()</script>',
  }] });
  assert.equal(entry.metadata, undefined);
  const [group] = groupEntries([source('steam', '123', 'Example')], {});
  const result = await enrichGroup(group, new CachedHttp({ directory: '/unused', offline: true }), {});
  assert.equal(result.artwork, 'https://cdn.akamai.steamstatic.com/steam/apps/123/header.jpg');
  assert.equal(result.description, undefined);
});

test('ratings, review summaries, dates, GOG and Deck data are normalized', () => {
  const ratings = parseRatings({ esrb: { rating: 'm' }, pegi: { rating: '16' },
    usk: { rating: '12', rating_generated: '1' } });
  assert.deepEqual(ratings.map(r => [r.system, r.minimumAge]), [['ESRB', 17], ['PEGI', 16], ['USK', 12]]);
  assert.equal(ratings[2].generated, true);
  assert.deepEqual(parseReviews({ response: { query_summary: { total_reviews: 10, total_positive: 8 } } }),
    { total: 10, positive: 8, score: 80 });
  assert.deepEqual(parseReviews({ response: { query_summary: { total_reviews: 0, total_positive: 0 } } }),
    { total: 0, positive: 0, score: undefined });
  assert.equal(parseReviews({ response: { query_summary: { total_reviews: 10, total_positive: 12 } } }), undefined);
  assert.equal(deckStatus({ results: { resolved_category: 3 } }), 'verified');
  assert.equal(deckStatus({ results: { resolved_category: 2 } }), 'playable');
  assert.equal(deckStatus({}), 'unknown');
  assert.equal(parseDate('invalid'), undefined);
  assert.equal(plainText('<script>alert(1)</script><b>Hi</b> &amp; bye'), 'Hi & bye');
  const gog = parseGog({ description: { lead: '<p>Story</p>' }, images: { background: '//images.example.com/a' },
    content_system_compatibility: { windows: true, osx: true }, links: { product_card: 'https://www.gog.com/game/example' } });
  assert.equal(gog.metadata.artwork, 'https://images.example.com/a');
  assert.equal(gog.platforms.mac, true);
  assert.equal(gog.url, 'https://www.gog.com/game/example');
});

test('Epic fallback only accepts the matching product edition', () => {
  assert.equal(epicSlug('https://www.epicgames.com/store/product/example--edition'), 'example--edition');
  assert.equal(epicSlug('https://example.com/store/product/example'), undefined);
  const product = { pages: [
    { _slug: 'home', data: { navTitle: 'Example', about: { shortDescription: 'A story', developerAttribution: 'Studio' },
      hero: { backgroundImageUrl: 'https://example.com/cover.jpg' }, requirements: { systems: [{ systemType: 'Windows' }] } },
      productRatings: { ratings: [{ title: '16+', countryCodes: 'DE' }] } },
    { _slug: 'deluxe', data: { navTitle: 'Example Deluxe' } },
  ] };
  const result = parseEpic(product, 'Example')!;
  assert.equal(result.artwork, 'https://example.com/cover.jpg');
  assert.equal(result.platforms?.windows, true);
  assert.equal(result.ratings?.[0].minimumAge, 16);
  assert.equal(parseEpic(product, 'Different'), undefined);
});

test('cache reuses responses, supports offline mode and deduplicates requests', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'game-cache-test-'));
  try {
    let calls = 0;
    const fetcher: typeof fetch = async () => { calls++; return Response.json({ value: 42 }); };
    const http = new CachedHttp({ directory, fetcher, spacingMs: 0 });
    const url = 'https://example.com/game';
    const values = await Promise.all([http.get(url, 10000), http.get(url, 10000)]);
    assert.deepEqual(values, [{ value: 42 }, { value: 42 }]);
    assert.equal(calls, 1);
    const offline = new CachedHttp({ directory, offline: true, fetcher });
    assert.deepEqual(await offline.get(url, 0), { value: 42 });
    assert.equal(await offline.get('https://example.com/missing', 0), undefined);
    assert.equal(calls, 1);
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('embedded data cannot terminate the script element', () => {
  const value = { title: '</script><img src=x onerror=alert(1)>\u2028' };
  const json = scriptJson(value);
  assert.equal(json.includes('<'), false);
  assert.deepEqual(JSON.parse(json), value);
  assert.equal(gameDataScript(value).includes('</script>'), false);
});

test('HTTP retries a rate-limited response and retains stale data on failure', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'game-retry-test-'));
  try {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      return calls === 1 ? new Response('', { status: 429, headers: { 'Retry-After': '0.001' } }) : Response.json({ value: 7 });
    };
    const http = new CachedHttp({ directory, fetcher, spacingMs: 0 });
    const url = 'https://example.com/retry';
    assert.deepEqual(await http.get(url, 1000), { value: 7 });
    assert.equal(calls, 2);
    const failing: typeof fetch = async () => { throw new Error('timeout'); };
    const refresh = new CachedHttp({ directory, fetcher: failing, refresh: true, spacingMs: 0 });
    assert.deepEqual(await refresh.get(url, 0), { value: 7 });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('combined filters exclude unknown values only when relevant and sort unknowns last', () => {
  const games = [
    game('1', 'Alpha', { genres: ['Adventure'], releaseDate: '2020-01-01', platforms: { windows: true },
      ratings: [{ system: 'PEGI', value: '12', minimumAge: 12 }], reviews: { total: 10, positive: 9, score: 90 } }),
    game('2', 'Beta', { stores: [source('epic', '2', 'Beta')], genres: ['Strategy'] }),
    game('3', 'Gamma', { releaseDate: '2010-01-01', stores: [{ ...source('gog', '3', 'Gamma'), platforms: { mac: true } }],
      reviews: { total: 100, positive: 80, score: 80 }, deck: 'playable' }),
  ];
  assert.equal(filterGames(games, defaultFilters()).length, 3);
  assert.deepEqual(filterGames(games, { ...defaultFilters(), search: 'alpha adventure', stores: ['gog'], minScore: '80' }).map(g => g.id), ['1']);
  assert.deepEqual(filterGames(games, { ...defaultFilters(), platform: 'mac' }).map(g => g.id), ['3']);
  assert.deepEqual(filterGames(games, { ...defaultFilters(), ratingSystem: 'PEGI', maxAge: '12' }).map(g => g.id), ['1']);
  assert.deepEqual(filterGames(games, { ...defaultFilters(), yearFrom: '2015' }).map(g => g.id), ['1']);
  assert.deepEqual(sortGames(games, 'score-desc').map(g => g.id), ['1', '3', '2']);
  assert.deepEqual(sortGames(games, 'reviews-asc').map(g => g.id), ['1', '3', '2']);
  assert.deepEqual(sortGames(games, 'year-asc').map(g => g.id), ['3', '1', '2']);
});

test('age limits respect restrictive ratings and never treat bans as age zero', () => {
  const parsed = parseRatings({
    dejus: { rating: '18', required_age: '18' },
    steam_germany: { rating: 'BANNED', required_age: '0', rating_generated: '1' },
  });
  assert.equal(parsed[1].minimumAge, undefined);
  const games = [
    game('1', 'Banned 18+', { ratings: parsed }),
    game('2', 'Mixed', { ratings: [
      { system: 'USK', value: '6', minimumAge: 6 },
      { system: 'ESRB', value: 'M', minimumAge: 17 },
    ] }),
    game('3', 'Family', { ratings: [{ system: 'PEGI', value: '3', minimumAge: 3 }] }),
    game('4', 'Unknown', { ratings: [{ system: 'CERO', value: 'A' }] }),
    game('5', 'Legacy ban', { ratings: [{ system: 'STEAM_GERMANY', value: 'BANNED', minimumAge: 0 }] }),
  ];
  assert.deepEqual(filterGames(games, { ...defaultFilters(), maxAge: '6' }).map(g => g.id), ['3']);
  assert.deepEqual(filterGames(games, { ...defaultFilters(), ratingSystem: 'USK', maxAge: '6' }).map(g => g.id), ['2']);
  assert.deepEqual(filterGames(games, { ...defaultFilters(), ratingSystem: 'DEJUS', maxAge: '18' }).map(g => g.id), []);
  assert.deepEqual(filterGames(games, { ...defaultFilters(), ratingSystem: 'DEJUS' }).map(g => g.id), ['1']);
  assert.equal(parseRatings({ dejus: { rating: '18', required_age: '0' } })[0].minimumAge, 18);
});
