# Mini Bruin Bear mount (client/src/mount)

Ride a small, friendly, original bronze bear around campus. Wiring: `client/src/app/features/mount.ts`.

| file | what |
|---|---|
| tuning.ts | every number (speeds, accel, turn, jump, dash, body dimensions) |
| physics.ts | pure riding physics on the walker's world (Collider.resolveCircle, groundProbe, climbRule.canClimb) |
| gait.ts | walk / trot / gallop, phase locked to ground speed, footfalls |
| machine.ts | off / queued / mounting / riding / dismounting + auto-dismount rules |
| riderPose.ts | rider astride pose (social Pose channels, applied with social/rig.ts) |
| bearModel.ts | articulated procedural bear (bronze / gold / blanket) |
| sounds.ts | procedural WebAudio thud / huff / roar / skid on the audio layer's engine |
| props.ts | dust puffs, paw-print bear-stop pads |

## Controls
- **C** / touch **Bear**: summon or get off, anywhere outdoors (also **E** on a paw-print bear stop: Bruin Bear statue,
  Royce Quad, Inverted Fountain, Pauley Pavilion, Sculpture Garden).
- Riding: WASD steer (camera relative), **Shift** gallop, **Space** pounce, **F** / touch **Dash**: charge + roar
  (3.2 s cooldown), **S** against the motion: hard brake / skid, **Q** / right mouse: the rider leaps off and swings.
- C while airborne or on a swing line queues the bear: it meets you where you land (6 s window, C again cancels).

## Design decisions
- Movement: the feature wraps `PlayerController.mover` (the traversal mover). Riding uses the walker's world
  (Collider.resolveCircle, groundProbe = ZoneWorld.groundAt, climbRule.canClimb, scene bounds; softBounds pushes as
  usual). Solids taller than the feet block the bear (no 0.35 m step-up like the on-foot traversal): low walls are
  pounced over (1.38 m jump).
- Grapple: throwing the line dismounts instantly and the same press fires the line; the bear poofs. The traversal
  restarts at rest (its API has no velocity hand-over), so momentum is not carried into the swing.
- Auto-dismount (instant): indoors / tunnels / bus (scene not exterior), bus forcedAnim, seated (social sit phase),
  any activity except the scavenger hunt (minigames.active()), swing line.
- Network: `PlayerState.m = 1 + variant` (optional, display only, dropped indoors). Server: speed cap by state
  (`speedCap`): 42 m/s when both ends of a move are mounted, else the existing 60 m/s — the flag can only tighten.
- Bear races (time-trial reuse) and a second rider were NOT built (would touch minigames / leaderboards).

Progress log (newest last):
- core module + feature + protocol field `m` + server speed cap by state + unit tests
- e2e/mount.cjs: solo/route/multi/phone all passing against the real game (route via Bruin Walk footways, Janss Steps)
