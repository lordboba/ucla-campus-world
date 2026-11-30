// Optional, opt-in quest helper: "Steam Tunnel Survey" as plain data + a pure reducer / checker, for the quests
// module to adopt (it does not import anything from it). Nothing here runs unless the integrator feeds it events.
//
//   let state = newSurveyState();
//   state = surveyReduce(state, { t: 'enter', nodeId }, nav);    // came down through an access node
//   state = surveyReduce(state, { t: 'stamp', stampId }, nav);   // TunnelScene hooks.onStamp
//   state = surveyReduce(state, { t: 'exit', nodeId }, nav);     // TunnelScene hooks.onExit
//   surveyProgress(TUNNEL_SURVEY_QUEST, state, totalStamps)      // -> per-step progress + complete flag

import type { TunnelNav } from './nav.ts';

export type SurveyStep =
  | { kind: 'stamps'; count: number; text: string }
  | { kind: 'all-stamps'; text: string; optional: true }
  | { kind: 'traverse'; minDistance: number; text: string };

export interface TunnelSurveyQuest {
  /** Matches the quest board id used by shared/quests (catalog entry "tunnel-survey"). */
  id: 'tunnel-survey';
  title: string;
  blurb: string;
  optIn: true;
  steps: SurveyStep[];
}

export const TUNNEL_SURVEY_QUEST: TunnelSurveyQuest = {
  id: 'tunnel-survey',
  title: 'Steam Tunnel Survey',
  blurb: 'Go below and stamp your survey sheet at tunnel markers. The tunnel layout is imagined; the fun is real.',
  optIn: true,
  steps: [
    { kind: 'stamps', count: 5, text: 'Stamp your survey sheet at 5 tunnel markers' },
    { kind: 'traverse', minDistance: 250, text: 'Go down one entrance and come up a different one at least 250 m away underground' },
    { kind: 'all-stamps', text: 'Bonus: stamp every marker on the sheet', optional: true },
  ],
};

export interface TunnelSurveyState {
  /** Distinct stamp ids collected, in order. */
  stamps: string[];
  /** Access node the current underground trip started from (null on the surface). */
  enteredAt: string | null;
  /** Longest completed underground traverse between two different access nodes (metres along the tunnels). */
  bestTraverse: number;
  traverses: { from: string; to: string; length: number }[];
}

export type TunnelSurveyEvent =
  | { t: 'enter'; nodeId: string }
  | { t: 'exit'; nodeId: string }
  | { t: 'stamp'; stampId: string };

export function newSurveyState(): TunnelSurveyState { return { stamps: [], enteredAt: null, bestTraverse: 0, traverses: [] }; }

/** Pure reducer: returns a new state (the input is not modified). */
export function surveyReduce(state: TunnelSurveyState, ev: TunnelSurveyEvent, nav: TunnelNav): TunnelSurveyState {
  switch (ev.t) {
    case 'enter':
      return { ...state, enteredAt: ev.nodeId };
    case 'stamp':
      return state.stamps.includes(ev.stampId) ? state : { ...state, stamps: [...state.stamps, ev.stampId] };
    case 'exit': {
      const from = state.enteredAt;
      if (!from || from === ev.nodeId) return { ...state, enteredAt: null };
      const path = nav.shortestPath(from, ev.nodeId);
      if (!path) return { ...state, enteredAt: null };
      return {
        ...state, enteredAt: null, bestTraverse: Math.max(state.bestTraverse, path.length),
        traverses: [...state.traverses, { from, to: ev.nodeId, length: path.length }],
      };
    }
    default: return state;
  }
}

export interface SurveyProgress {
  steps: { text: string; progress: number; target: number; done: boolean; optional: boolean }[];
  /** All non-optional steps done. */
  complete: boolean;
  /** Optional steps done as well ("mastery"). */
  mastered: boolean;
}

export function surveyProgress(quest: TunnelSurveyQuest, state: TunnelSurveyState, totalStamps: number): SurveyProgress {
  const steps = quest.steps.map((s) => {
    if (s.kind === 'stamps') return { text: s.text, progress: Math.min(state.stamps.length, s.count), target: s.count, done: state.stamps.length >= s.count, optional: false };
    if (s.kind === 'all-stamps') return { text: s.text, progress: Math.min(state.stamps.length, totalStamps), target: totalStamps, done: totalStamps > 0 && state.stamps.length >= totalStamps, optional: true };
    return { text: s.text, progress: Math.min(Math.round(state.bestTraverse), s.minDistance), target: s.minDistance, done: state.bestTraverse >= s.minDistance, optional: false };
  });
  return { steps, complete: steps.every((s) => s.done || s.optional), mastered: steps.every((s) => s.done) };
}
