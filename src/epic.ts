import { safeUrl } from './importer.js';
import { normalizeTitle } from './normalize.js';
import type { CachedHttp } from './http.js';
import type { GameMetadata, Platforms, Rating } from './types.js';

type Obj = Record<string, unknown>;
const object = (value: unknown): Obj => value && typeof value === 'object' && !Array.isArray(value) ? value as Obj : {};
const text = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined;
const clean = (value: unknown) => text(value)?.replace(/<[^>]*>/g, ' ').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim();

export function epicSlug(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    const parsed = new URL(url);
    if (!['epicgames.com', 'www.epicgames.com', 'store.epicgames.com'].includes(parsed.hostname)) return undefined;
    return /\/(?:store\/product|p)\/([a-z0-9-]+)(?:\/|$)/i.exec(parsed.pathname)?.[1];
  } catch { return undefined; }
}

export function parseEpic(value: unknown, title: string): GameMetadata | undefined {
  const product = object(value);
  if (!Array.isArray(product.pages)) return undefined;
  const pages = product.pages.map(object).filter(page => {
    const name = text(object(page.data).navTitle) ?? (page._slug === 'home' ? text(product.productName) : undefined);
    return name && normalizeTitle(name) === normalizeTitle(title);
  });
  if (pages.length !== 1) return undefined;
  const page = pages[0], data = object(page.data), about = object(data.about), hero = object(data.hero);
  const systems = object(data.requirements).systems;
  const platforms: Platforms = {};
  if (Array.isArray(systems)) {
    const names = systems.map(s => text(object(s).systemType)?.toLowerCase());
    if (names.includes('windows')) platforms.windows = true;
    if (names.some(n => n === 'mac' || n === 'macos' || n === 'mac os')) platforms.mac = true;
    if (names.includes('linux')) platforms.linux = true;
  }
  const rawRatings = object(page.productRatings ?? product.productRatings).ratings;
  const ratings: Rating[] = Array.isArray(rawRatings) ? rawRatings.flatMap(raw => {
    const row = object(raw), value = text(row.title), country = text(row.countryCodes);
    if (!value) return [];
    const age = /^(\d{1,2})\+?$/.exec(value)?.[1];
    return [{ system: country ? `EPIC (${country})` : 'EPIC', value,
      minimumAge: age ? Number(age) : undefined }];
  }) : [];
  return { description: clean(about.shortDescription) ?? clean(about.description),
    longDescription: clean(about.description), artwork: safeUrl(hero.backgroundImageUrl) ?? safeUrl(object(about.image).src),
    developer: text(about.developerAttribution), publisher: text(about.publisherAttribution),
    platforms: Object.keys(platforms).length ? platforms : undefined,
    platformSource: Object.keys(platforms).length ? 'Epic Games' : undefined,
    ratings: ratings.length ? ratings : undefined, metadataSource: 'Epic Games' };
}

export async function fetchEpic(url: string | undefined, title: string, http: CachedHttp): Promise<GameMetadata | undefined> {
  const slug = epicSlug(url);
  if (!slug) return undefined;
  const ttl = 7 * 86_400_000;
  for (const candidate of [...new Set([slug, slug.split('--')[0]])]) {
    const raw = await http.get(`https://store-content.ak.epicgames.com/api/en-US/content/products/${candidate}`, ttl);
    const metadata = parseEpic(raw, title);
    if (metadata) return metadata;
  }
  return undefined;
}
