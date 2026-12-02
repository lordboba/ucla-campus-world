// Quest definitions and the cosmetic rewards catalogue. All names and items are original to this game.
import type { CosmeticReward, QuestDef, QuestId } from './types.ts';

const r = (id: string, slot: CosmeticReward['slot'], name: string, description: string, color?: string): CosmeticReward =>
  color === undefined ? { id, slot, name, description, cosmetic: true } : { id, slot, name, description, color, cosmetic: true };

/** Every reward is a title, trail, hat-like accessory, stamp-book page or grapple line colour. Nothing else exists. */
export const COSMETIC_REWARDS: readonly CosmeticReward[] = [
  // quest completion
  r('title-punctual', 'title', 'Syllabus Survivor', 'Made it through a four-class first day.'),
  r('trail-bell-schedule', 'trail', 'Bell Schedule Trail', 'A ribbon of tiny ringing clocks. Awarded for a first day with zero tardies.', '#f2c14e'),
  r('title-sharp-eye', 'title', 'Room Whisperer', 'Found a classroom from a single unlabeled photo.'),
  r('acc-viewfinder', 'accessory', 'Viewfinder Visor', 'A flip-up cardboard viewfinder. Awarded for a Photo Hunt solved with no hints.'),
  r('trail-honey-paws', 'trail', 'Honey Paw Prints', 'Leaves glowing paw prints. Awarded for finishing a round of Bruin Bear Tag.', '#e0a030'),
  r('title-untaggable', 'title', 'Slippery Cub', 'Won a round of Bruin Bear Tag.'),
  r('acc-scantron-crown', 'accessory', 'Bubble Sheet Crown', 'A paper crown of filled-in answer bubbles. Awarded for a Finals Week delivery run.'),
  r('line-espresso', 'line-color', 'Espresso Line', 'A dark roast grapple line. Awarded for a delivery run with time to spare.', '#5a3a22'),
  r('acc-foam-paw', 'accessory', 'Foam Paw', 'An oversized foam paw worn like a hat. Awarded for a Game Day visit.'),
  r('trail-confetti-eight-clap', 'trail', 'Confetti Clap Trail', 'Blue and gold confetti. Awarded for a perfect kicking set.', '#2774ae'),
  r('page-explorer-cover', 'stamp-page', 'Explorer Cover Page', 'The first page of the Campus Explorer stamp book.', '#2774ae'),
  r('title-good-hider', 'title', 'Back Row Ghost', 'Played a round of Hide and Seek in Classrooms.'),
  r('acc-desk-fort', 'accessory', 'Desk Fort Hat', 'A tiny overturned desk for your head. Awarded for winning Hide and Seek.'),
  r('acc-cardboard-box', 'accessory', 'Moving Box Helmet', 'A cardboard box with eye holes. Awarded for a Dorm Move-In.'),
  r('title-floor-legend', 'title', 'Floor Legend', 'Moved in using the cart, like a professional.'),
  r('line-gold-thread', 'line-color', 'Gold Thread Line', 'A golden grapple line. Awarded for finishing a Hoop Dash.', '#ffd100'),
  r('trail-slipstream', 'trail', 'Slipstream Trail', 'A streak of sky blue. Awarded for a gold medal Hoop Dash.', '#8bb8e8'),
  r('title-tour-guide', 'title', 'Backwards Walker', 'Completed the Landmark Tour (campus tour guides walk backwards).'),
  r('page-landmarks', 'stamp-page', 'Landmark Postcards Page', 'A stamp-book page of postcards. Awarded for a tour including the bus legs.', '#c69214'),
  r('line-steam-pipe', 'line-color', 'Steam Pipe Line', 'A copper grapple line that hisses a little. Awarded for a Steam Tunnel Survey.', '#b87333'),
  r('acc-hard-hat-lamp', 'accessory', 'Survey Lamp Cap', 'A dented cap with a headlamp. Awarded for surveying every stamp on the sheet.'),
  r('title-rush-regular', 'title', 'Rush Regular', 'Won a Class Rush round.'),
  // stamp-book category pages
  r('page-buildings', 'stamp-page', 'Bricks and Arches Page', 'Every named building stamped.', '#b5651d'),
  r('page-classrooms', 'stamp-page', 'Chalk Dust Page', 'Every classroom stamped.', '#6b8e6b'),
  r('page-dorms', 'stamp-page', 'Hill Life Page', 'Every residence stamped.', '#d98880'),
  r('page-facts', 'stamp-page', 'Did You Know Page', 'Every fun fact read.', '#7d6b9e'),
  r('page-dining', 'stamp-page', 'Snack Map Page', 'Every cafe and eatery stamped.', '#e67e22'),
  r('page-libraries', 'stamp-page', 'Quiet Floors Page', 'Every library stamped.', '#34607a'),
  r('page-sports', 'stamp-page', 'Home Turf Page', 'Every sports venue stamped.', '#3a9d5d'),
  r('page-sculptures', 'stamp-page', 'Bronze and Steel Page', 'Every sculpture and fountain stamped.', '#8c7853'),
  r('page-tunnels', 'stamp-page', 'Underfoot Page', 'Every tunnel stamp collected.', '#5d6d7e'),
  // stamp-book milestones
  r('title-wanderer', 'title', 'Wanderer', '10 stamps collected.'),
  r('trail-ink-drops', 'trail', 'Ink Drop Trail', '50 stamps collected.', '#1f3a5f'),
  r('line-postmark', 'line-color', 'Postmark Line', '150 stamps collected.', '#c0392b'),
  r('acc-compass-beanie', 'accessory', 'Compass Beanie', '400 stamps collected.'),
  r('title-knows-every-door', 'title', 'Knows Every Door', '1000 stamps collected.'),
  // minigame medals (shared/minigames.ts ACTIVITIES[].rewards: bronze / silver / gold of each activity)
  r('mini-ft-wristband', 'accessory', 'Shooter Headband', 'Bronze in the Pauley Free-Throw Shootout.', '#2774ae'),
  r('mini-ft-title-sharpshooter', 'title', 'Sharpshooter', 'Silver in the Pauley Free-Throw Shootout.'),
  r('mini-ft-gold-net-trail', 'trail', 'Golden Net Trail', 'Gold in the Pauley Free-Throw Shootout.', '#ffd100'),
  r('mini-hr-batting-cap', 'accessory', 'Batting Practice Cap', 'Bronze in the Jackie Robinson Home-Run Derby.', '#1f3a5f'),
  r('mini-hr-title-slugger', 'title', 'Steele Field Slugger', 'Silver in the Jackie Robinson Home-Run Derby.'),
  r('mini-hr-comet-trail', 'trail', 'Comet Trail', 'Gold in the Jackie Robinson Home-Run Derby.', '#ff8a3d'),
  r('mini-fg-kicking-sock', 'accessory', 'Kicker Beanie', 'Bronze in the Rose Bowl Field Goal Challenge.', '#d9534f'),
  r('mini-fg-title-ice-cold', 'title', 'Ice Cold', 'Silver in the Rose Bowl Field Goal Challenge.'),
  r('mini-fg-golden-tee', 'accessory', 'Golden Tee Cap', 'Gold in the Rose Bowl Field Goal Challenge.', '#ffd100'),
  r('mini-trial-goggles', 'accessory', 'Trial Goggles Cap', 'Bronze in the Swing Ghost Race.', '#8bb8e8'),
  r('mini-trial-title-pacesetter', 'title', 'Pacesetter', 'Silver in the Swing Ghost Race.'),
  r('mini-trial-ghost-line', 'line-color', 'Ghost Line', 'A pale spectral grapple line. Gold in the Swing Ghost Race.', '#bfe9ff'),
  r('mini-hunt-magnifier', 'accessory', 'Fact Finder Cap', 'Bronze in the Fun-Fact Scavenger Hunt.', '#6b8e6b'),
  r('mini-hunt-title-fact-finder', 'title', 'Fact Finder', 'Silver in the Fun-Fact Scavenger Hunt.'),
  r('mini-hunt-lantern', 'accessory', 'Lantern Hat', 'Gold in the Fun-Fact Scavenger Hunt.', '#f2c14e'),
  r('mini-dash-headlamp', 'accessory', 'Dash Headlamp', 'Bronze in the Tunnel Maze Dash.', '#f4f1e8'),
  r('mini-dash-title-pathfinder', 'title', 'Pathfinder', 'Silver in the Tunnel Maze Dash.'),
  r('mini-dash-glow-trail', 'trail', 'Glow Stick Trail', 'Gold in the Tunnel Maze Dash.', '#7dffb0'),
];

const REWARD_BY_ID = new Map(COSMETIC_REWARDS.map((x) => [x.id, x]));
export function getReward(id: string): CosmeticReward | undefined { return REWARD_BY_ID.get(id); }

const def = (
  id: QuestId, title: string, blurb: string, kind: QuestDef['kind'], mode: QuestDef['mode'], estimatedMinutes: number,
  zones: QuestDef['zones'], players: [number, number], rewardId: string, mastery?: [string, string],
): QuestDef => ({
  id, title, blurb, kind, mode, estimatedMinutes, zones, minPlayers: players[0], maxPlayers: players[1], rewardId,
  ...(mastery ? { masteryRewardId: mastery[0], masteryHint: mastery[1] } : {}),
  abandonable: true, gatesContent: false,
});

/**
 * The quest board. Free roam is the default; every entry here is opt-in and can be ignored forever.
 * estimatedMinutes: a steady walk on the real campus data with the integrated clocks (measured over 300 seeds).
 */
export const QUEST_DEFS: readonly QuestDef[] = [
  def('first-day', 'First Day Schedule', 'Four classes, four buildings, and passing periods that looked fine on paper. Find each real classroom before the bell.', 'solo', 'quest', 8, ['ucla'], [1, 1], 'title-punctual', ['trail-bell-schedule', 'Arrive on time to all four classes.']),
  def('photo-hunt', 'Photo Hunt', 'One unlabeled photo of a real classroom. Find the room and walk in. Hints unlock if you want them.', 'solo', 'quest', 6, ['ucla'], [1, 1], 'title-sharp-eye', ['acc-viewfinder', 'Find the room before any hint unlocks.']),
  def('bear-tag', 'Bruin Bear Tag', 'Tag that starts at the Bruin Bear. The plinth is safe for five seconds, then you are on your own.', 'multiplayer', 'activity', 4, ['ucla'], [2, 16], 'trail-honey-paws', ['title-untaggable', 'Spend the least time as "it".']),
  def('finals-delivery', 'Finals Week Delivery', 'Run blue books and coffee from libraries and cafes to exam rooms across campus before time is called.', 'solo', 'quest', 9, ['ucla'], [1, 1], 'acc-scantron-crown', ['line-espresso', 'Finish with at least a quarter of the clock left.']),
  def('game-day', 'Game Day at the Rose Bowl', 'Ride the bus to Pasadena, find your seat section, then try a few field goals in the wind.', 'solo', 'quest', 8, ['ucla', 'rosebowl'], [1, 1], 'acc-foam-paw', ['trail-confetti-eight-clap', 'Make every kick.']),
  def('explorer-stamps', 'Campus Explorer Stamps', 'A stamp book that fills itself as you wander: buildings, classrooms, dorms, facts, landmarks, food, libraries, venues, sculptures and tunnels. No timer, ever.', 'solo', 'collection', 0, ['ucla', 'rosebowl'], [1, 1], 'page-explorer-cover'),
  def('hide-seek', 'Hide and Seek in Classrooms', 'Hiders pick any classroom in one building; the seeker checks them room by room.', 'multiplayer', 'activity', 6, ['ucla'], [2, 12], 'title-good-hider', ['acc-desk-fort', 'Win the round.']),
  def('dorm-move-in', 'Dorm Move-In', 'Carry boxes from the curb to a room on the Hill. There is a cart if you can find it.', 'solo', 'quest', 6, ['ucla'], [1, 1], 'acc-cardboard-box', ['title-floor-legend', 'Use the cart.']),
  def('swing-trials', 'Hoop Dash', 'A new random hoop course between two landmarks every run. Bronze is a stroll; gold takes chained swings. (One fixed course with ghosts and a leaderboard: Swing Ghost Race, under Activities.)', 'solo', 'quest', 3, ['ucla'], [1, 1], 'line-gold-thread', ['trail-slipstream', 'Earn a gold medal.']),
  def('landmark-tour', 'Landmark Tour', 'Royce, Powell, Janss Steps, the Bear, the Inverted Fountain and more. Read each plaque at your own pace.', 'solo', 'quest', 15, ['ucla', 'rosebowl'], [1, 1], 'title-tour-guide', ['page-landmarks', 'Include the optional bus legs.']),
  def('tunnel-survey', 'Steam Tunnel Survey', 'Go below and stamp your survey sheet at tunnel markers (the tunnel layout is imagined, the fun is real).', 'solo', 'quest', 10, ['ucla'], [1, 1], 'line-steam-pipe', ['acc-hard-hat-lamp', 'Stamp every marker on the sheet.']),
  def('class-rush', 'Class Rush', 'Everybody who opted in races to the same classroom. Opt out whenever you like.', 'multiplayer', 'activity', 3, ['ucla'], [1, 64], 'title-rush-regular'),
];

const DEF_BY_ID = new Map(QUEST_DEFS.map((d) => [d.id, d]));
export function getQuestDef(id: QuestId): QuestDef { return DEF_BY_ID.get(id)!; }
export function isQuestId(x: unknown): x is QuestId { return typeof x === 'string' && DEF_BY_ID.has(x as QuestId); }
