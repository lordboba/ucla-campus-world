# Recorded sound takes (ElevenLabs)

The game's sounds are synthesised in `client/src/audio/recipes.ts`. Where a synth cannot sound like the real
place, a recorded take replaces the recipe once it has downloaded (`client/src/audio/samples.ts`; the recipe
keeps playing until then, and wherever the file cannot load). The takes were generated with ElevenLabs Sound
Effects (`eleven_text_to_sound_v3`) on a paid plan, in the ElevenLabs flow `LyMl7UrOKyyH3qaaBMIl`.

## Rebuilding

```sh
# raw takes (git-ignored): data/raw/sfx/<sound>_<id>.mp3, downloaded from the flow above
python3 tools/audio/build_sfx.py            # writes client/public/audio/sfx/, prints periods and file levels
python3 tools/audio/build_sfx.py data/raw/sfx amb.birds sport.kick   # just some sounds
```

Needs `numpy` and `ffmpeg`. `build_sfx.py` lists which takes each sound uses. Loops are level-matched takes
joined with 1.5 s equal-power cross-fades into one seamless period (a multiple of 1/300 s) and written with
0.15 s of wrap-around on both sides, so an MP3 decoder delay only shifts the looped window (Chromium trims it;
the file length then equals period + 0.3 s exactly). One-shots are trimmed, faded and level-matched per take.

After a rebuild, copy the printed `period` values into `samples.ts`, then re-derive the gains: render each
sound's recipe through the engine offline (`renderSound` in `client/src/audio/verify.ts`) and match the take to
it, A-weighted RMS for beds and loudest 50 ms for one-shots. One-shot gains are capped at 1. The four sounds
the synth never had are set against the birds bed: crow and parrots peak about 8 dB over it, the helicopter
about 2 dB, and the Powell bells peak near the stadium cheer.

## Prompts

Loops were generated with `loop: true`, prompt influence 0.4 (0.6 for the second crickets and tunnel runs),
one-shots with the durations shown.

| Sound | Prompt | Length |
|---|---|---|
| `amb.birds` | Morning songbirds in tall eucalyptus and sycamore trees over a quiet campus lawn: mockingbird song, house finch warbles, mourning dove cooing, soft leaf rustle | 15 s loop |
| `amb.crickets` | Field crickets chirping steadily in the grass on a warm summer night, close, constant, no traffic, no wind | 12 s loop |
| `amb.traffic` | Distant busy city boulevard traffic, steady road hum, cars passing far away, occasional faraway horn | 15 s loop |
| `amb.fountain` | Small outdoor stone fountain, steady gentle water splashing into a basin, close | 15 s loop |
| `amb.fountainInverted` | Large circular fountain, water pouring over a stone rim and rushing down into a deep central drain, steady churning rush and gurgle | 15 s loop |
| `amb.sprinkler` | Impact lawn sprinkler watering grass, rhythmic tick-tick-tick spray, steady, outdoors | 10 s loop |
| `amb.busIdle` | City transit bus idling at a curb, low engine rumble and cooling fan whir, steady | 10 s loop |
| `amb.crowd` | Packed college football stadium crowd, steady excited roar and murmur with scattered cheers, open air | 15 s loop |
| `room.dining` | Busy college dining hall, many students chatting, trays, plates and cutlery clattering, indoor | 15 s loop |
| `room.classroom` | Quiet university classroom room tone, soft air conditioning hum, faint laptop keyboard tapping and paper rustling | 15 s loop |
| `room.lab3420` | Vintage 1960s computer room, teletype machine clattering in bursts, relay clicks, whirring cooling fans | 15 s loop |
| `room.tunnel` | Constant steady room tone of an underground concrete utility tunnel: low mechanical hum, faint continuous pipe hiss, occasional distant water drip, reverberant, no bursts | 15 s loop |
| `world.powellBells` | Campus bell tower chimes playing a short stately melody on the hour, warm bronze bells ringing out across an open brick quad, slight distance and natural echo | 10 s |
| `world.handclap` | One single sharp hand clap, close, dry, outdoors | 0.5 s |
| `world.cheer` | College stadium crowd erupting into a big cheer and applause, then settling | 4 s |
| `world.busDoor` | City bus doors opening with a pneumatic air hiss and a thunk | 2.5 s |
| `world.busApproach` | City bus pulling up to a stop, engine slowing down, air brakes hissing | 4 s |
| `sport.batCrack` | College baseball metal bat smashing a ball, sharp metallic ping crack, outdoor stadium | 1.2 s |
| `sport.crowdOoh` | Baseball stadium crowd reacting with a rising excited ooh | 2.5 s |
| `sport.bbBounce` | Single basketball bounce on a hardwood gym floor, indoor arena | 0.6 s |
| `sport.bbSwish` | Basketball swishing cleanly through a nylon net | 1 s |
| `sport.bbRim` | Basketball clanking hard off a metal rim | 1 s |
| `sport.kick` | Football kicked hard off a tee, deep leather thump, outdoors | 0.8 s |
| `sport.doink` | Football hitting a metal goal post upright, resonant hollow clang | 1.5 s |
| `grain.crow` | American crow cawing a few times from a tree, outdoors, mid distance | 2.5 s |
| `grain.parrots` | Flock of wild parrots squawking loudly as they fly overhead and fade into the distance | 6 s |
| `grain.helicopter` | Distant helicopter flying over a city, rotor thump slowly approaching then fading away | 10 s |

The first crickets prompt ("Warm Southern California summer night ... very faint distant city hum") came back as
mostly low hum and the first tunnel prompt as one loud steam burst per take; both were regenerated with the
prompts above. The build high-passes the crickets at 400 Hz for the same reason.

## Why these sounds

- Powell Library's cupola chimes the hour, 7 am to 10 pm: the carillon in Schoenberg Hall's basement drives
  speakers in the cupola (Daily Bruin, 2024; the hours are from a 2001 Daily Bruin piece). The game rings it on
  each LA hour of the sky's clock, from the cupola, while the player is outdoors on campus.
- Wild parrot flocks (mostly lilac-crowned and red-crowned) roost around Westwood and fly over campus; crows are
  everywhere on the lawns; helicopters cross the LA sky (the medical center has a pad). These ride on the birds
  bed as rare grains.
- The rest replace synth stand-ins one for one: the lawns' impact sprinklers, the Inverted Fountain, the buses,
  Bruin Plate / De Neve style dining halls, the stadium crowds of the Rose Bowl and Jackie Robinson Stadium,
  the 1969 Boelter 3420 lab, the steam tunnels, and the claps of the Eight Clap.
