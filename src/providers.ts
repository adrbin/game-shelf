import { safeUrl } from './importer.js';
import { fetchEpic } from './epic.js';
import { normalizeTitle, type GameGroup } from './normalize.js';
import { ratingMinimumAge } from './ratings.js';
import type { CachedHttp } from './http.js';
import type { DeckStatus, Game, GameMetadata, Overrides, Platforms, Rating, StoreEntry } from './types.js';

const DAY = 86_400_000;
const WEEK = 7 * DAY;
type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {};
const string = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const number = (value: unknown): number | undefined => typeof value === 'number' && Number.isFinite(value) ? value : undefined;
const https = (value: unknown) => safeUrl(typeof value === 'string' && value.startsWith('//') ? 'https:' + value : value);

// Store descriptions are HTML. Keep only plain text, including common entities.
export function plainText(value: unknown): string | undefined {
  const raw = string(value);
  if (!raw) return undefined;
  return raw.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp|rsquo|ndash|mdash);/gi, (whole, entity: string) => {
      const named: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '’', ndash: '–', mdash: '—' };
      if (entity[0] === '#') {
        const n = entity[1].toLowerCase() === 'x' ? parseInt(entity.slice(2), 16) : Number(entity.slice(1));
        return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : whole;
      }
      return named[entity.toLowerCase()] ?? whole;
    }).replace(/\s+/g, ' ').trim() || undefined;
}

export function parseRatings(value: unknown): Rating[] {
  const ratings: Rating[] = [];
  for (const [system, raw] of Object.entries(object(value))) {
    const row = object(raw);
    const rating = string(row.rating);
    if (!rating) continue;
    const suppliedAge = string(row.required_age);
    const parsed: Rating = { system: system.toUpperCase(), value: rating.toUpperCase(),
      minimumAge: suppliedAge && /^\d+$/.test(suppliedAge) ? Number(suppliedAge) : undefined,
      descriptors: plainText(row.descriptors), generated: row.rating_generated === '1' || row.rating_generated === true };
    parsed.minimumAge = ratingMinimumAge(parsed);
    ratings.push(parsed);
  }
  return ratings.sort((a, b) => a.system.localeCompare(b.system));
}

export function parsePlatforms(value: unknown, macKey = 'mac'): Platforms {
  const row = object(value);
  const bool = (v: unknown) => typeof v === 'boolean' ? v : undefined;
  return { windows: bool(row.windows), mac: bool(row[macKey]), linux: bool(row.linux) };
}

export function deckStatus(value: unknown): DeckStatus {
  const category = object(object(value).results).resolved_category;
  return category === 3 ? 'verified' : category === 2 ? 'playable' : category === 1 ? 'unsupported' : 'unknown';
}

export function parseReviews(value: unknown): GameMetadata['reviews'] {
  const summary = object(object(object(value).response).query_summary);
  const total = number(summary.total_reviews);
  const positive = number(summary.total_positive);
  if (total === undefined || positive === undefined || total < 0 || positive < 0 || positive > total) return undefined;
  return { total, positive, score: total > 0 ? Math.round(positive / total * 100) : undefined };
}

export function findSteamId(title: string, value: unknown): number | undefined {
  const items = object(value).items;
  if (!Array.isArray(items)) return undefined;
  const matches = items.map(object).filter(item => item.type === 'app' &&
    typeof item.name === 'string' && normalizeTitle(item.name) === normalizeTitle(title) &&
    Number.isSafeInteger(item.id) && Number(item.id) > 0);
  const ids = [...new Set(matches.map(item => Number(item.id)))];
  return ids.length === 1 ? ids[0] : undefined;
}

export function parseSteamDetails(value: unknown, id: number, title: string, explicit = false): GameMetadata | undefined {
  const result = object(object(value)[String(id)]);
  const data = object(result.data);
  if (result.success !== true || (!explicit && (!string(data.name) ||
    normalizeTitle(String(data.name)) !== normalizeTitle(title) || !['game', 'dlc'].includes(String(data.type))))) return undefined;
  const date = object(data.release_date);
  const releaseDate = date.coming_soon === true ? undefined : parseDate(string(date.date));
  const genres = Array.isArray(data.genres) ? data.genres.map(g => string(object(g).description)).filter((g): g is string => !!g) : [];
  const names = (v: unknown) => Array.isArray(v) ? v.map(string).filter((s): s is string => !!s).join(', ') || undefined : undefined;
  const critic = number(object(data.metacritic).score);
  return { contentType: data.type === 'game' ? 'game' : data.type === 'dlc' ? 'addon' : 'other',
    description: plainText(data.short_description), longDescription: plainText(data.about_the_game), artwork: https(data.header_image),
    releaseDate, releaseSource: releaseDate ? 'Steam' : undefined, genres, developer: names(data.developers), publisher: names(data.publishers),
    ratings: parseRatings(data.ratings), platforms: parsePlatforms(data.platforms), platformSource: 'Steam',
    criticScore: critic && critic <= 100 ? critic : undefined, steamAppId: id,
    steamUrl: `https://store.steampowered.com/app/${id}/`, metadataSource: 'Steam' };
}

export function parseDate(value?: string): string | undefined {
  if (!value) return undefined;
  const iso = /^(\d{4}-\d{2}-\d{2})/.exec(value)?.[1];
  if (iso) {
    const date = new Date(iso + 'T00:00:00Z');
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === iso ? iso : undefined;
  }
  const date = new Date(value + ' UTC');
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString().slice(0, 10);
}

export function parseGog(value: unknown): { metadata: GameMetadata; url?: string; releaseDate?: string; platforms: Platforms } {
  const data = object(value);
  const images = object(data.images);
  const platforms = parsePlatforms(data.content_system_compatibility, 'osx');
  const releaseDate = parseDate(string(data.release_date));
  return { metadata: { contentType: data.game_type === 'game' ? 'game' : data.game_type === 'dlc' ? 'addon' : data.game_type ? 'other' : undefined,
    description: plainText(object(data.description).lead), longDescription: plainText(object(data.description).full),
    artwork: https(images.background) ?? https(images.logo2x), releaseDate, releaseSource: releaseDate ? 'GOG' : undefined, metadataSource: 'GOG',
    platforms, platformSource: 'GOG' },
    url: safeUrl(object(data.links).product_card), releaseDate, platforms };
}

function fillMissing(primary: GameMetadata, fallback: GameMetadata): GameMetadata {
  const result = { ...fallback } as Record<string, unknown>;
  for (const [key, value] of Object.entries(primary)) {
    if (value !== undefined && (!Array.isArray(value) || value.length > 0)) result[key] = value;
  }
  return result as GameMetadata;
}

export async function enrichGroup(group: GameGroup, http: CachedHttp, overrides: Overrides): Promise<Game> {
  const stores: StoreEntry[] = group.entries.map(entry => ({ ...entry }));
  let metadata: GameMetadata = {};
  for (const store of stores.filter(s => s.store === 'gog' && /^\d+$/.test(s.id))) {
    const raw = await http.get<unknown>(`https://api.gog.com/products/${store.id}?expand=description`, WEEK);
    if (!raw || !object(raw).id) continue;
    const gog = parseGog(raw);
    store.url = gog.url ?? store.url;
    store.releaseDate = gog.releaseDate;
    store.platforms = gog.platforms;
    metadata = fillMissing(gog.metadata, metadata);
  }
  const manual = group.entries.map(entry => overrides[entry.key]).filter(Boolean);
  const ids = [...new Set(manual.map(o => o.steamAppId).filter((id): id is number => id !== undefined))];
  const ownedIds = stores.filter(s => s.store === 'steam').map(s => Number(s.id));
  const knownIds = [...new Set([...ownedIds, ...ids])];
  if (knownIds.length > 1) throw new Error(`Conflicting Steam IDs for ${group.title}`);
  let steamId: number | undefined = knownIds[0];
  if (!steamId && !group.ambiguousTitle) {
    const search = new URL('https://store.steampowered.com/api/storesearch/');
    search.search = new URLSearchParams({ term: group.title, l: 'english', cc: 'US' }).toString();
    steamId = findSteamId(group.title, await http.get(search.href, WEEK));
  }
  if (steamId) {
    if (ownedIds.length) {
      metadata.steamAppId = steamId;
      metadata.steamUrl = `https://store.steampowered.com/app/${steamId}/`;
    }
    const details = await http.get(`https://store.steampowered.com/api/appdetails?appids=${steamId}&cc=us&l=english`, WEEK);
    const steam = parseSteamDetails(details, steamId, group.title, knownIds.length > 0);
    if (steam) {
      metadata = fillMissing(steam, metadata);
      for (const store of stores.filter(s => s.store === 'steam')) {
        store.releaseDate = steam.releaseDate;
        store.platforms = steam.platforms;
      }
    }
    if (steam || ownedIds.length) {
      const input = encodeURIComponent(JSON.stringify({ appid: steamId, languages: ['all'], review_type: 0, purchase_type: 0, num_per_page: 1 }));
      const reviews = await http.get(`https://api.steampowered.com/IUserReviewsService/GetAppReviews/v1/?input_json=${input}`, DAY, parseReviews);
      const deck = await http.get(`https://store.steampowered.com/saleaction/ajaxgetdeckappcompatibilityreport?nAppID=${steamId}`, WEEK);
      metadata.reviews = reviews ?? undefined;
      metadata.deck = deckStatus(deck);
    }
  }
  if (!metadata.artwork || !metadata.description) {
    const epic = stores.find(store => store.store === 'epic');
    if (epic) {
      const fallback = await fetchEpic(epic.url, epic.title, http);
      if (fallback) metadata = fillMissing(metadata, fallback);
    }
  }
  for (const override of manual) if (override.metadata) metadata = { ...metadata, ...override.metadata };
  return { id: group.id, title: group.title, stores, ...metadata };
}
