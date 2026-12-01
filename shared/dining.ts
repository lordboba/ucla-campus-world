// Contract of world/dining.json: the residential restaurants and quick-service spots on the Hill.
// Built by tools/src/dining.ts from the sourced dossier (data/hill/refs/dining-*.json) plus a curated
// layout table (tools/src/dining-curated.ts). Consumed by client/src/dining (lazy-loaded).
// Every fact carries a source; layout numbers that are not published are marked as estimates.

export type DiningStyle = 'ayce' | 'quick-service';

/** Serving-station archetypes the client knows how to model. */
export type DiningStationKind =
  | 'grill' | 'pizza' | 'salad' | 'hot-line' | 'wok' | 'deli' | 'dessert' | 'soft-serve' | 'beverage'
  | 'cereal' | 'bakery' | 'coffee' | 'grab-go' | 'pasta' | 'global' | 'smoothie' | 'breakfast';

export interface DiningStation {
  id: string;
  /** Station name as published by UCLA Dining (or a generic name when none is published: see `named`). */
  name: string;
  kind: DiningStationKind;
  /** Kinds of dishes the station is known for (descriptive, never a copied menu). */
  dishes: string[];
  /** false = generic placeholder name (no published station name). */
  named: boolean;
}

export type MealPeriodId = 'breakfast' | 'brunch' | 'lunch' | 'dinner' | 'late-night' | 'all-day';

export interface MealPeriod {
  period: MealPeriodId;
  /** "HH:MM" 24 h, America/Los_Angeles. close may be "24:00" or later than "24:00" (e.g. "26:00" = 2 am next day). */
  open: string;
  close: string;
}

export interface DiningHours {
  /** Monday-Friday. */
  weekday: MealPeriod[];
  /** Saturday-Sunday. */
  weekend: MealPeriod[];
  /** Whether the hours come from the Dining site (false = estimate). */
  sourced: boolean;
  note?: string;
}

export type DiningSide = 'N' | 'S' | 'E' | 'W';

export interface DiningSeating {
  /** Approximate seats (published or estimate). */
  seats: number;
  seatsSourced: boolean;
  booths: boolean;
  communal: boolean;
  highTops: boolean;
  lounge: boolean;
  /** Outdoor patio: which side of the hall (venue-local, entry wall = S) and what you see from it. */
  patio?: { side: DiningSide; view: string };
}

export interface DiningClaim { claim: string; source: string; estimate: boolean; }

export interface DiningVenue {
  id: string;
  name: string;
  shortName: string;
  style: DiningStyle;
  /** One line: what the place is. */
  concept: string;
  /** Building (Building.id in world/ucla.json) the venue is in; may be shared with a dorm. */
  buildingId: string | null;
  /** Building name for signage ("Covel Commons", "Rieber Hall"). */
  buildingName: string;
  /** Dorm (world/dorms.json id) whose ground floor hosts the venue, when it is inside a residence hall. */
  hostDormId: string | null;
  /** 'own' = the building's exterior door leads into the venue; 'dorm' = entered from the host dorm's ground floor; 'none' = location not published (info only). */
  entry: 'own' | 'dorm' | 'none';
  /** Interior floor plate (metres, estimate unless stated): width along the entry wall, depth into the hall. */
  size: { w: number; d: number };
  stations: DiningStation[];
  seating: DiningSeating;
  hours: DiningHours;
  /** How you get in / pay (one or two sentences). */
  swipe: string;
  /** What it looks like (palette hints for the procedural interior). */
  look: { floor: string; wall: string; accent: string; ceiling: 'acoustic' | 'open' | 'wood'; windows: 'band' | 'tall' | 'few'; /** chair / stool finish */ chair?: string;
    /** ceiling height (m), column finish, pendant / lantern colour, a large wall mural, a fireplace (dossier appearance) */
    height?: number; column?: string; pendant?: string; mural?: 'map' | 'abstract'; fireplace?: boolean; aisle?: string; umbrella?: string };
  claims: DiningClaim[];
  /** Things looked for and not found. */
  notFound: string[];
}

export interface DiningFile {
  generatedAt: string;
  sources: string[];
  disclaimer: string;
  /** How a meal swipe works on the Hill (sourced). */
  swipeFlow: string;
  venues: DiningVenue[];
}
