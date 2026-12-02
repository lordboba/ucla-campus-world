# Promo video: real UCLA vs. the game, side by side

The real clip plays on the left and the game on the right. Every game shot is timed to its stretch of the real clip (`ref` in `shots.json`), so the cuts and the music line up.

```sh
V=.claude/skills/verify-ucla-campus-world
$V/bin/launch promo                                   # private server; prints BASE
BASE=<url> NODE_PATH=$V/.tools/node_modules node promo/film.cjs --preview   # 3 stills per shot -> promo/out/preview
BASE=<url> NODE_PATH=$V/.tools/node_modules node promo/film.cjs             # every frame -> promo/out/frames
python3 promo/cut.py ~/Downloads/videoplayback.mp4    # -> promo/out/ucla-side-by-side.mp4
python3 promo/cut.py --game-only ~/Downloads/videoplayback.mp4   # game full screen over the reference audio -> promo/out/ucla-game-only.mp4
```

- **Shots** (`shots.json`): `anchor` names a building, path or area in the zone data. Camera keys are metres from it (x east, z south, y above its ground). `"field": true` switches to Rose Bowl field metres (x across, z along, origin at midfield on the grass). `gameDay` fills the stands and starts the scrimmage. `scrimmageAt` jumps the play (2 is the snap).
- **How it films** (`client/src/debug/film.ts`): the game clock advances exactly 1/30 s per frame, so NPCs and players move at real speed however slow the capture runs. Chromium runs headless on the Mac GPU (ANGLE/Metal).
- **Settings**: ambient occlusion is off (it turns distant ground black from high cameras). `?students=` and `?crowd=` raise the NPC and stadium crowd limits.
- `promo/out/` is gitignored. Re-film one shot with `--only <id>`.
