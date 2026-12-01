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

Progress log (newest last):
- core module + feature + protocol field `m` + server speed cap by state + unit tests
- e2e/mount.cjs: solo/route/multi/phone all passing against the real game (route via Bruin Walk footways, Janss Steps)
