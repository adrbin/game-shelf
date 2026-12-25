export type Store = 'epic' | 'gog' | 'nile' | 'steam';
export type DeckStatus = 'verified' | 'playable' | 'unsupported' | 'unknown';
export type Platforms = { windows?: boolean; mac?: boolean; linux?: boolean };
export type Rating = { system: string; value: string; minimumAge?: number; descriptors?: string; generated?: boolean };
export type ReviewSummary = { total: number; positive: number; score?: number };

export interface SourceEntry {
  key: string;
  store: Store;
  id: string;
  title: string;
  url?: string;
  metadata?: GameMetadata;
}

export interface StoreEntry extends SourceEntry {
  releaseDate?: string;
  platforms?: Platforms;
}

export interface GameMetadata {
  contentType?: 'game' | 'addon' | 'other';
  description?: string;
  longDescription?: string;
  artwork?: string;
  releaseDate?: string;
  releaseSource?: string;
  genres?: string[];
  developer?: string;
  publisher?: string;
  ratings?: Rating[];
  platforms?: Platforms;
  platformSource?: string;
  deck?: DeckStatus;
  reviews?: ReviewSummary;
  criticScore?: number;
  steamAppId?: number;
  steamUrl?: string;
  metadataSource?: string;
}

export interface Game extends GameMetadata {
  id: string;
  title: string;
  stores: StoreEntry[];
}

export interface Override {
  groupId?: string;
  steamAppId?: number;
  metadata?: GameMetadata;
}

export type Overrides = Record<string, Override>;
