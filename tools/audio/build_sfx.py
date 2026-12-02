#!/usr/bin/env python3
"""Build the game's recorded sound takes (client/public/audio/sfx/) from raw ElevenLabs generations.

    python3 tools/audio/build_sfx.py [RAW_DIR]      # default RAW_DIR: data/raw/sfx (git-ignored)

Raw takes are named <sound>_<generation-id prefix>.mp3 (see README.md for the prompts and the flow they
came from). Needs numpy and ffmpeg. Prints the loop periods and file levels that client/src/audio/samples.ts
carries; it never edits that file.

Loops: the chosen takes are level-matched, joined with equal-power cross-fades into one seamless period
(the last take fades back into the first), trimmed to a whole number of 1/300 s, and written with
LOOP_MARGIN seconds of wrap-around audio on both sides so any MP3 decoder delay only shifts the looped window.
One-shots: each take is trimmed to its sound (a few ms of lead-in, tail cut at -60 dB under the peak) with
short fades, and written as <sound>-<n>.mp3.
"""
import json
import os
import subprocess
import sys

import numpy as np

SR = 44100
LOOP_MARGIN = 0.15            # samples.ts LOOP_MARGIN
PERIOD_QUANTUM = SR // 300    # 147 samples: whole samples at 44.1 and 48 kHz
XFADE = 1.5                   # seconds of cross-fade between takes in a loop

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
OUT = os.path.join(ROOT, 'client', 'public', 'audio', 'sfx')

# bed -> takes (in order), optional [start, end) seconds per take, high-pass Hz (rumble that another bed owns)
LOOPS = {
    'amb.birds': dict(takes=['AjuK', '4Uo', 'B4J0'], hp=180),
    'amb.crickets': dict(takes=['C3', 'C2'], hp=400),
    'amb.traffic': dict(takes=['hXF', 'ml8']),
    'amb.fountain': dict(takes=['nM4', 'mSa'], hp=80),
    'amb.fountainInverted': dict(takes=['D0j', 'N85']),
    'amb.sprinkler': dict(takes=['0R0', 'J37'], hp=120),
    'amb.busIdle': dict(takes=['KxU', 'lnO']),
    'amb.crowd': dict(takes=['qmi', '12b', '1fI'], hp=60),
    'room.dining': dict(takes=['rvk', 'ie0'], hp=60),
    'room.classroom': dict(takes=['4RC', 'tiG']),
    'room.lab3420': dict(takes=['8Y5', 'iWZ']),
    'room.tunnel': dict(takes=['T1', 'T2']),
}
# one-shot -> takes, stereo kept?
ONE_SHOTS = {
    'world.handclap': dict(takes=['1a1', 'z2w', 'XmN', '62G']),
    'world.cheer': dict(takes=['88f', 'pJB', 'Hp0', '76D'], stereo=True),
    'world.powellBells': dict(takes=['E2E', '0fB', 'v3Y', 'QMA'], stereo=True),
    'world.busDoor': dict(takes=['B1', 'B2', 'B3', 'B4']),
    'world.busApproach': dict(takes=['A1', 'A2', 'A3', 'A4'], stereo=True),
    'sport.batCrack': dict(takes=['K1', 'K2', 'K3', 'K4']),
    'sport.crowdOoh': dict(takes=['O1', 'O2', 'O3', 'O4'], stereo=True),
    'sport.bbBounce': dict(takes=['b1', 'b2', 'b3', 'b4']),
    'sport.bbSwish': dict(takes=['s1', 's2', 's3', 's4']),
    'sport.bbRim': dict(takes=['r1', 'r2', 'r3', 'r4']),
    'sport.kick': dict(takes=['k1', 'k2', 'k3', 'k4']),
    'sport.doink': dict(takes=['d1', 'd2', 'd3', 'd4']),
    'grain.crow': dict(takes=['1ZG', 'ftt', 'VcM', 'VuY']),
    'grain.parrots': dict(takes=['417', '6ay', 'EuC', '8j5'], stereo=True),
    'grain.helicopter': dict(takes=['H1', 'H2', 'H3', 'H4'], stereo=True),
}


def load(path):
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '2', '-ar', str(SR), '-'],
                         capture_output=True, check=True).stdout
    return np.frombuffer(raw, dtype=np.float32).reshape(-1, 2).astype(np.float64)


def encode(x, path, stereo, kbps):
    x = np.clip(x, -1, 1).astype(np.float32)
    if not stereo:
        x = x.mean(axis=1, keepdims=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-f', 'f32le', '-ar', str(SR), '-ac', str(x.shape[1]), '-i', '-',
                    '-codec:a', 'libmp3lame', '-b:a', f'{kbps}k', path], input=x.tobytes(), check=True)


def highpass(x, hz):
    """Zero-phase FFT high-pass with a gentle 1-octave ramp (offline, whole buffer)."""
    n = len(x)
    f = np.fft.rfftfreq(n, 1 / SR)
    gain = np.clip(np.log2(np.maximum(f, 1e-9) / (hz / 2)), 0, 1)
    return np.fft.irfft(np.fft.rfft(x, axis=0) * gain[:, None], n=n, axis=0)


def rms(x):
    return float(np.sqrt((x ** 2).mean()))


def take_path(raw, sound, tag):
    for name in os.listdir(raw):
        if name.startswith(f'{sound}_{tag}') and name.endswith('.mp3'):
            return os.path.join(raw, name)
    raise FileNotFoundError(f'{sound}_{tag}*.mp3 in {raw}')


def build_loop(raw, sound, spec):
    takes = [load(take_path(raw, sound, t)) for t in spec['takes']]
    if spec.get('hp'):
        takes = [highpass(t, spec['hp']) for t in takes]
    target = np.mean([rms(t) for t in takes])
    takes = [t * (target / max(rms(t), 1e-9)) for t in takes]
    x = int(XFADE * SR)
    total = sum(len(t) for t in takes) - len(takes) * x
    r = total % PERIOD_QUANTUM
    if r:
        takes[-1] = takes[-1][:-r]                      # shorten the last take, its own tail stays continuous
    ramp = np.linspace(0, 1, x, endpoint=False)[:, None]
    fade_out, fade_in = np.cos(ramp * np.pi / 2), np.sin(ramp * np.pi / 2)
    parts = []
    for i, cur in enumerate(takes):
        nxt = takes[(i + 1) % len(takes)]
        parts.append(cur[x:len(cur) - x])
        parts.append(cur[len(cur) - x:] * fade_out + nxt[:x] * fade_in)
    body = np.concatenate(parts)
    assert len(body) % PERIOD_QUANTUM == 0
    m = int(round(LOOP_MARGIN * SR))
    body *= 0.89 / float(np.abs(body).max())       # healthy file level; samples.ts gain sets the playback level
    out = np.concatenate([body[-m:], body, body[:m]])
    corr = float(np.corrcoef(body[:, 0], body[:, 1])[0, 1])
    stereo = corr < 0.95
    encode(out, os.path.join(OUT, f'{sound}.mp3'), stereo, 96 if stereo else 64)
    return dict(period=len(body) / SR, rms=rms(body.mean(axis=1)), stereo=stereo)


def trim(x):
    mono = np.abs(x).max(axis=1)
    peak = mono.max()
    above = np.nonzero(mono > peak * 10 ** (-40 / 20))[0]
    start = max(0, above[0] - int(0.004 * SR))
    tail = np.nonzero(mono > peak * 10 ** (-60 / 20))[0][-1]
    y = x[start:tail + 1].copy()
    fi, fo = int(0.002 * SR), min(int(0.03 * SR), len(y) // 4)
    y[:fi] *= np.linspace(0, 1, fi)[:, None]
    y[-fo:] *= np.linspace(1, 0, fo)[:, None]
    return y


def short_term_max(x, win=0.05):
    m = x.mean(axis=1)
    w = int(win * SR)
    if len(m) < w:
        return rms(m)
    c = np.cumsum(np.concatenate([[0], m ** 2]))
    return float(np.sqrt((c[w:] - c[:-w]).max() / w))


def build_one_shot(raw, sound, spec):
    takes = [trim(load(take_path(raw, sound, tag))) for tag in spec['takes']]
    # level-match the takes on their loudest 50 ms so the round-robin never jumps (generated takes differ by up to 25 dB)
    target = float(np.median([short_term_max(y) for y in takes]))
    takes = [y * (target / max(short_term_max(y), 1e-9)) for y in takes]
    peak = max(float(np.abs(y).max()) for y in takes)
    takes = [y * (0.89 / peak) for y in takes]
    stats = []
    for i, y in enumerate(takes):
        encode(y, os.path.join(OUT, f'{sound}-{i + 1}.mp3'), spec.get('stereo', False), 128 if spec.get('stereo') else 96)
        stats.append(dict(dur=len(y) / SR, rms=rms(y.mean(axis=1)), loud=short_term_max(y)))
    return dict(dur=[s['dur'] for s in stats], rms=float(np.mean([s['rms'] for s in stats])),
                loud=float(np.mean([s['loud'] for s in stats])))


def main():
    raw = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, 'data', 'raw', 'sfx')
    only = set(sys.argv[2:])
    os.makedirs(OUT, exist_ok=True)
    report = {}
    for sound, spec in LOOPS.items():
        if not only or sound in only:
            report[sound] = build_loop(raw, sound, spec)
    for sound, spec in ONE_SHOTS.items():
        if not only or sound in only:
            report[sound] = build_one_shot(raw, sound, spec)
    print(json.dumps(report, indent=1))


if __name__ == '__main__':
    main()
