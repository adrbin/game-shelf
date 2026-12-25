import type { Game, Store } from './types.js';
import { isBannedRating, ratingMinimumAge } from './ratings.js';

export interface Filters {
  search: string;
  stores: Store[];
  contentType: string;
  genre: string;
  platform: string;
  ratingSystem: string;
  maxAge: string;
  yearFrom: string;
  yearTo: string;
  minScore: string;
  sort: string;
}

export const defaultFilters = (): Filters => ({
  search: '', stores: [], contentType: '', genre: '', platform: '', ratingSystem: '', maxAge: '',
  yearFrom: '', yearTo: '', minScore: '', sort: 'title-asc',
});

export function filterGames(games: Game[], filters: Filters): Game[] {
  const query = filters.search.trim().normalize('NFKC').toLocaleLowerCase();
  return games.filter(game => {
    const text = [game.title, game.developer, game.publisher, ...(game.genres ?? [])].join(' ').normalize('NFKC').toLocaleLowerCase();
    if (query && !query.split(/\s+/).every(term => text.includes(term))) return false;
    if (filters.stores.length && !game.stores.some(s => filters.stores.includes(s.store))) return false;
    if (filters.contentType && (game.contentType ?? 'unknown') !== filters.contentType) return false;
    if (filters.genre && !game.genres?.includes(filters.genre)) return false;
    if (filters.platform === 'windows' && game.platforms?.windows !== true && !game.stores.some(s => s.platforms?.windows === true)) return false;
    if (filters.platform === 'mac' && game.platforms?.mac !== true && !game.stores.some(s => s.platforms?.mac === true)) return false;
    if (filters.platform === 'deck-verified' && game.deck !== 'verified') return false;
    if (filters.platform === 'deck-playable' && game.deck !== 'playable' && game.deck !== 'verified') return false;
    if (filters.ratingSystem || filters.maxAge) {
      const ratings = game.ratings ?? [];
      const matching = filters.ratingSystem ? ratings.filter(r => r.system === filters.ratingSystem) : ratings;
      if (!matching.length) return false;
      if (filters.maxAge) {
        // A ban is never suitable for an age-limited result, even if another
        // system supplies a lower rating. With all systems selected, use the
        // highest known age rather than accepting any low rating.
        if (ratings.some(isBannedRating)) return false;
        const ages = matching.map(ratingMinimumAge).filter((age): age is number => age !== undefined);
        if (!ages.length || Math.max(...ages) > Number(filters.maxAge)) return false;
      }
    }
    const year = game.releaseDate ? Number(game.releaseDate.slice(0, 4)) : undefined;
    if (filters.yearFrom && (year === undefined || year < Number(filters.yearFrom))) return false;
    if (filters.yearTo && (year === undefined || year > Number(filters.yearTo))) return false;
    if (filters.minScore && (game.reviews?.score === undefined || game.reviews.score < Number(filters.minScore))) return false;
    return true;
  });
}

export function sortGames(games: Game[], sort: string): Game[] {
  const [field, direction] = sort.split('-');
  const sign = direction === 'desc' ? -1 : 1;
  const metric = (g: Game): number | undefined => field === 'year' ? (g.releaseDate ? Number(g.releaseDate.slice(0, 4)) : undefined)
    : field === 'score' ? g.reviews?.score : field === 'reviews' ? g.reviews?.total : undefined;
  return [...games].sort((a, b) => {
    const title = () => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }) || a.id.localeCompare(b.id);
    if (field === 'title') return sign * title();
    const x = metric(a), y = metric(b);
    if (x === undefined && y !== undefined) return 1;
    if (y === undefined && x !== undefined) return -1;
    return (x !== undefined && y !== undefined ? sign * (x - y) : 0) || title();
  });
}
