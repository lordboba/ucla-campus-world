#!/usr/bin/env python3
"""Cut the side-by-side video: the reference clip on the left, the game's shots (promo/film.cjs) on the right.

    python3 promo/cut.py <reference.mp4> [out.mp4]              side by side
    python3 promo/cut.py --game-only <reference.mp4> [out.mp4]  the game full screen, over the reference's audio

Each shot in promo/shots.json plays over its `ref` interval of the reference, so the cuts land on the reference's cuts
and the reference's audio fits. Needs ffmpeg and Pillow.
"""
import json
import subprocess
import sys
from pathlib import Path

from PIL import Image

HERE = Path(__file__).resolve().parent
OUT = HERE / 'out'
FPS = 30
W, H = 1920, 1080
PANE_W, PANE_H = 960, 540
PANE_Y = (H - PANE_H) // 2
BG = (10, 18, 32)


def run(cmd):
    subprocess.run(cmd, check=True)


def frame_png(path):
    """The still layer behind both panes: a plain dark background."""
    Image.new('RGB', (W, H), BG).save(path)


def game_track(shots, path, size=(PANE_W, PANE_H)):
    """All shots back to back at 30 fps, each trimmed or held to its reference interval."""
    parts = []
    for s in shots:
        frames = OUT / 'frames' / s['id']
        if not any(frames.glob('*.jpg')):
            sys.exit(f'missing frames for {s["id"]}: run promo/film.cjs first')
        dur = s['ref'][1] - s['ref'][0]
        part = OUT / f'parts-{size[0]}' / f'{s["id"]}.mp4'
        part.parent.mkdir(parents=True, exist_ok=True)
        run(['ffmpeg', '-loglevel', 'error', '-y', '-framerate', str(FPS), '-i', str(frames / '%05d.jpg'),
             '-vf', f'scale={size[0]}:{size[1]}:flags=lanczos,tpad=stop_mode=clone:stop_duration=1,fps={FPS}',
             '-t', f'{dur:.3f}', '-c:v', 'libx264', '-crf', '14', '-pix_fmt', 'yuv420p', str(part)])
        parts.append(part)
    lst = parts[0].parent / 'list.txt'
    lst.write_text(''.join(f"file '{p}'\n" for p in parts))
    run(['ffmpeg', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', str(lst), '-c', 'copy', str(path)])


def main():
    args = sys.argv[1:]
    game_only = '--game-only' in args
    args = [a for a in args if a != '--game-only']
    if not args:
        sys.exit(__doc__)
    ref = Path(args[0])
    out = Path(args[1]) if len(args) > 1 else OUT / ('ucla-game-only.mp4' if game_only else 'ucla-side-by-side.mp4')
    shots = sorted((s for s in json.loads((HERE / 'shots.json').read_text())['shots'] if not s.get('skip')),
                   key=lambda s: s['ref'][0])
    OUT.mkdir(exist_ok=True)
    if game_only:
        game = OUT / 'game-track-full.mp4'
        game_track(shots, game, (W, H))
        run(['ffmpeg', '-loglevel', 'error', '-y', '-i', str(game), '-i', str(ref), '-map', '0:v', '-map', '1:a?',
             '-c:v', 'copy', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', '-shortest', str(out)])
        print(out)
        return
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
