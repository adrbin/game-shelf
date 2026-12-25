const string = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value.trim() : undefined;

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

