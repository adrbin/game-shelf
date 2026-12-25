import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CachedHttp } from '../src/http.js';
import { parseSteamLibrary, readLibraries, readOverrides } from '../src/importer.js';
import { groupEntries } from '../src/normalize.js';
import { enrichGroup } from '../src/providers.js';
import { gameDataScript } from '../src/serialize.js';

test('Steam CSV imports identity only with BOM, CRLF and quoted fields', () => {
  const csv = '\uFEFFHours played,Game,App ID,Achievements,Store URL\r\n' +
    '42,"A, ""Quoted"" Game",00123,secret,https://untrusted.example/\r\n' +
    '7,"Two\r\nLines",456,private,\r\n';
  const entries = parseSteamLibrary(csv);
  assert.deepEqual(entries, [
    { key: 'steam:123', store: 'steam', id: '123', title: 'A, "Quoted" Game', url: 'https://store.steampowered.com/app/123/' },
    { key: 'steam:456', store: 'steam', id: '456', title: 'Two\r\nLines', url: 'https://store.steampowered.com/app/456/' },
  ]);
  assert.doesNotMatch(gameDataScript(entries), /secret|private|untrusted|Hours played/);
});

test('Steam CSV rejects invalid headers, IDs, duplicates and malformed quotes', () => {
  assert.throws(() => parseSteamLibrary('Game,Other\nDemo,1'), /App ID/);
  assert.throws(() => parseSteamLibrary('Game,Game,App ID\nA,B,1'), /exactly one "Game"/);
  assert.throws(() => parseSteamLibrary('Game,App ID\n,1'), /needs a Game/);
  for (const id of ['', '0', '-1', '1.5', '1e3', '9007199254740992']) {
    assert.throws(() => parseSteamLibrary(`Game,App ID\nDemo,${id}`), /positive integer App ID/);
  }
  assert.throws(() => parseSteamLibrary('Game,App ID\nA,1\nB,001'), /duplicate store identifier steam:1/);
  assert.throws(() => parseSteamLibrary('Game,App ID\n"Unclosed,1'), /unterminated/);
  assert.throws(() => parseSteamLibrary('Game,App ID\n"Closed"x,1'), /invalid CSV quoting/);
  assert.deepEqual(parseSteamLibrary('Game,App ID\n\n'), []);
});

test('Steam local CSV takes precedence and falls back to the sample', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shelf-steam-import-'));
  try {
    await writeFile(join(directory, 'steam-library.example.csv'), 'Game,App ID\nSample,10\n');
    assert.equal((await readLibraries(directory))[0].key, 'steam:10');
    await writeFile(join(directory, 'steam-library.csv'), 'Game,App ID\nLocal,20\n');
    assert.equal((await readLibraries(directory))[0].key, 'steam:20');
    await writeFile(join(directory, 'steam-library.csv'), 'Game,App ID\nInvalid,0\n');
    await assert.rejects(readLibraries(directory), /steam-library.csv.*positive integer/);
    await rm(join(directory, 'steam-library.csv'));
    assert.equal((await readLibraries(directory))[0].key, 'steam:10');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('owned Steam ID drives metadata, reviews and Deck without title search', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shelf-steam-provider-'));
  const [steam] = parseSteamLibrary('Game,App ID\nLocal title,123\n');
  const epic = { key: 'epic:demo', store: 'epic' as const, id: 'demo', title: 'Local title' };
  const [group] = groupEntries([epic, steam], {});
  assert.equal(group.entries.length, 2);
  const calls: string[] = [];
  const fetcher: typeof fetch = async input => {
    const url = String(input);
    calls.push(url);
    if (url.includes('/api/appdetails')) return Response.json({ '123': { success: true, data: {
      name: 'Localized title', type: 'game', short_description: 'Description',
      platforms: { windows: true }, release_date: { date: '2020-01-02' },
    } } });
    if (url.includes('GetAppReviews')) return Response.json({ response: { query_summary: { total_reviews: 10, total_positive: 8 } } });
    if (url.includes('getdeckappcompatibilityreport')) return Response.json({ results: { resolved_category: 3 } });
    throw new Error('Unexpected request');
  };
  try {
    const http = new CachedHttp({ directory, fetcher, spacingMs: 0, detailsSpacingMs: 0 });
    const game = await enrichGroup(group, http, {});
    assert.equal(game.steamAppId, 123);
    assert.equal(game.steamUrl, 'https://store.steampowered.com/app/123/');
    assert.equal(game.reviews?.score, 80);
    assert.equal(game.deck, 'verified');
    assert.equal(game.stores.find(s => s.store === 'steam')?.platforms?.windows, true);
    assert.equal(calls.length, 3);
    assert.ok(calls.every(url => !url.includes('storesearch')));
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('offline Steam ownership survives missing metadata and conflicting IDs fail', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'shelf-steam-offline-'));
  try {
    const [steam] = parseSteamLibrary('Game,App ID\nDemo,123\n');
    const [group] = groupEntries([steam], {});
    const http = new CachedHttp({ directory, offline: true });
    const game = await enrichGroup(group, http, {});
    assert.equal(game.title, 'Demo');
    assert.equal(game.steamAppId, 123);
    assert.equal(game.stores[0].url, 'https://store.steampowered.com/app/123/');
    await assert.rejects(enrichGroup(group, http, { 'steam:123': { steamAppId: 456 } }), /Conflicting Steam IDs/);
    const overridesPath = join(directory, 'overrides.json');
    await writeFile(overridesPath, JSON.stringify({ 'steam:123': { groupId: 'demo' } }));
    assert.deepEqual(await readOverrides(overridesPath), { 'steam:123': { groupId: 'demo' } });
  } finally { await rm(directory, { recursive: true, force: true }); }
});
