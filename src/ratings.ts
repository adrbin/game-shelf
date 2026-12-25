import type { Rating } from './types.js';

const numericAgeSystems = new Set([
  'DEJUS', 'PEGI', 'USK', 'STEAM_GERMANY', 'BBFC', 'KGRB', 'FPB', 'CRL', 'GMEDIA', 'IGRS', 'CADPA', 'AGCOM',
]);
const esrbAges: Record<string, number> = { E: 0, E10: 10, 'E10+': 10, T: 13, M: 17, AO: 18 };

export function isBannedRating(rating: Pick<Rating, 'value'>): boolean {
  return /^(BANNED|RC|REFUSED CLASSIFICATION)$/i.test(rating.value.trim());
}

// Some store records supply required_age=0 even for a banned rating.
// Numeric category labels can also carry a higher age than required_age.
export function ratingMinimumAge(rating: Rating): number | undefined {
  if (isBannedRating(rating)) return undefined;
  const value = rating.value.trim().toUpperCase();
  const categoryAge = rating.system === 'ESRB' ? esrbAges[value]
    : rating.system === 'DEJUS' && value === 'L' ? 0
    : numericAgeSystems.has(rating.system) && /^\d{1,2}$/.test(value) ? Number(value)
    : undefined;
  const ages = [rating.minimumAge, categoryAge].filter((age): age is number =>
    age !== undefined && Number.isInteger(age) && age >= 0 && age <= 21);
  return ages.length ? Math.max(...ages) : undefined;
}
