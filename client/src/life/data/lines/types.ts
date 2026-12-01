// Chatter line bank schema. Lines are ORIGINAL, short (<= 90 characters), overheard-snippet style.
// No living / real UCLA people's names (long-dead canonical figures as topics and eponyms - Kant, Bach, Dijkstra - are
// fine), no slurs, nothing mean-spirited about any group, no politics, no claims about specific real facilities
// (hours, prices, rules, what is on which floor), and nothing that asserts facts about real UCLA courses or professors.

/** Academic / place areas derived from building data (see ../../areas.ts). */
export type AcademicArea =
  | 'engineering' | 'physical' | 'life' | 'humanities' | 'music' | 'arts' | 'medicine'
  | 'law' | 'management' | 'education' | 'library' | 'hill' | 'athletics' | 'general';

/** Situational buckets mixed in on top of the area lines. */
export type SituationBucket =
  | 'morning'    // before ~9:30 am, 8 am classes, coffee
  | 'lateNight'  // 10 pm - 3 am
  | 'midterms'   // weeks 4-7 of a quarter
  | 'finals'     // finals week (week 11) and week 10
  | 'weekend'
  | 'rain' | 'hot' | 'cold' | 'gloom' | 'wind'   // live weather
  | 'hurry'      // said while rushing to class (very short)
  | 'tour'       // a campus tour guide walking backwards (generic, no invented facts)
  | 'dining'     // on the way to / from a dining hall
  | 'skate';     // skateboard / scooter riders

/** One bank file: bucket -> lines. */
export type LineBank = Partial<Record<AcademicArea | SituationBucket, readonly string[]>>;

/** A two-line exchange when the player presses E on a non-hurrying NPC: NPC line, then an optional follow-up. */
export interface Exchange { npc: string; follow?: string }
export type ExchangeBank = Partial<Record<AcademicArea, readonly Exchange[]>>;
