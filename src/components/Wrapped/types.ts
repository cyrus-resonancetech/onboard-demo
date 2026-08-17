/** Mirror of the server's deck payload (server/wrapped.ts). */
export type CardType =
  | "opener" | "then-now" | "heatmap" | "clock" | "top-spots" | "biggest-day"
  | "streak" | "archetype" | "closer" | "recap";

export interface PhotoRef {
  url: string;
  date: string;
}

export interface DeckCard {
  type: CardType;
  field: "fetch" | "park" | "sun" | "forest" | "ink";
  title: { en: string; vi: string };
  line?: { en: string; vi: string };
  value?: number;
  unit?: { en: string; vi: string };
  photos?: PhotoRef[];
  data?: unknown;
}

export interface Deck {
  mode: "deck" | "single";
  periodKey: string;
  periodLabel: { en: string; vi: string };
  cards: DeckCard[];
}

export interface WrappedResponse {
  deck: Deck;
  sunset: boolean;
  coverage: { analyzed: number; total: number; share: number };
}
