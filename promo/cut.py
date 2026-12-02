#!/usr/bin/env python3
"""Cut the side-by-side video: the reference clip on the left, the game's shots (promo/film.cjs) on the right.

    python3 promo/cut.py <reference.mp4> [out.mp4]

Each shot in promo/shots.json plays over its `ref` interval of the reference, so the cuts land on the reference's cuts
and the reference's audio fits. Needs ffmpeg and Pillow (for the labels: this ffmpeg build has no text filter).
"""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
OUT = HERE / 'out'
FPS = 30
W, H = 1920, 1080
PANE_W, PANE_H = 960, 540
PANE_Y = (H - PANE_H) // 2
BG = (10, 18, 32)
BLUE, GOLD = (39, 116, 174), (255, 209, 0)


def run(cmd):
    subprocess.run(cmd, check=True)


def font(size):
    for path in ('/System/Library/Fonts/Supplemental/Arial Bold.ttf', '/System/Library/Fonts/HelveticaNeue.ttc'):
        try:
            return ImageFont.truetype(path, size)
        except OSError:
            continue
    return ImageFont.load_default()


def frame_png(path):
    """The still layer behind both panes: background, a label over each pane, a gold rule under each label."""
    img = Image.new('RGB', (W, H), BG)
    d = ImageDraw.Draw(img)
    f = font(34)
    for i, (text, color) in enumerate((('REAL UCLA', (255, 255, 255)), ('UCLA CAMPUS WORLD', GOLD))):
        x0 = i * PANE_W
        tw = d.textlength(text, font=f)
        d.text((x0 + (PANE_W - tw) / 2, PANE_Y - 70), text, font=f, fill=color)
        d.rectangle((x0 + PANE_W / 2 - 40, PANE_Y - 22, x0 + PANE_W / 2 + 40, PANE_Y - 18), fill=BLUE if i == 0 else GOLD)
    img.save(path)


def game_track(shots, path):
    """All shots back to back at 30 fps, each trimmed or held to its reference interval."""
    parts = []
    for s in shots:
        frames = OUT / 'frames' / s['id']
        if not any(frames.glob('*.jpg')):
            sys.exit(f'missing frames for {s["id"]}: run promo/film.cjs first')
        dur = s['ref'][1] - s['ref'][0]
        part = OUT / 'parts' / f'{s["id"]}.mp4'
        part.parent.mkdir(parents=True, exist_ok=True)
        run(['ffmpeg', '-loglevel', 'error', '-y', '-framerate', str(FPS), '-i', str(frames / '%05d.jpg'),
             '-vf', f'scale={PANE_W}:{PANE_H}:flags=lanczos,tpad=stop_mode=clone:stop_duration=1,fps={FPS}',
             '-t', f'{dur:.3f}', '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', str(part)])
        parts.append(part)
    lst = OUT / 'parts' / 'list.txt'
    lst.write_text(''.join(f"file '{p}'\n" for p in parts))
    run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(lst), '-c', 'copy', str(path)])


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    ref = Path(sys.argv[1])
    out = Path(sys.argv[2]) if len(sys.argv) > 2 else OUT / 'ucla-side-by-side.mp4'
    shots = sorted((s for s in json.loads((HERE / 'shots.json').read_text())['shots'] if not s.get('skip')),
                   key=lambda s: s['ref'][0])
    OUT.mkdir(exist_ok=True)
    bg, game = OUT / 'backdrop.png', OUT / 'game-track.mp4'
    frame_png(bg)
    game_track(shots, game)
    run(['ffmpeg', '-loglevel', 'error', '-y', '-loop', '1', '-framerate', str(FPS), '-i', str(bg),
         '-i', str(ref), '-i', str(game),
         '-filter_complex',
         f'[1:v]scale={PANE_W}:{PANE_H}:flags=lanczos,fps={FPS}[r];'
         f'[0:v][r]overlay=0:{PANE_Y}:shortest=1[a];[a][2:v]overlay={PANE_W}:{PANE_Y}:shortest=1,format=yuv420p[v]',
         '-map', '[v]', '-map', '1:a?', '-c:v', 'libx264', '-crf', '17', '-preset', 'slow', '-c:a', 'aac', '-b:a', '192k',
         '-movflags', '+faststart', '-shortest', str(out)])
    print(out)


if __name__ == '__main__':
    main()
