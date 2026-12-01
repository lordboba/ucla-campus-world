"""Review sheets for the floor library.

    python tools/floors/review.py [--out data/floors/review] [--skip-render] [id ...]

1. Renders every material (or the ids given) in Blender under the game's golden-hour sun
   (review_blender.py: a 4 x 4 m swatch and a 40 m grazing strip) into <out>/renders/.
2. Composes <out>/materials_sheet.jpg: per material the swatch, the strip, tile size, unit and joint,
   mean albedo (linear and as a colour chip) and roughness.
3. Runs preview_place.py into <out>/places/ and composes <out>/places_sheet.jpg (aerial vs the
   materials laid by ucla.floors.json, tinted to the aerial, game sun).
"""

import argparse
import json
import os
import subprocess
import sys

from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
REPO = os.path.dirname(os.path.dirname(HERE))
TEX = os.path.join(REPO, 'client', 'public', 'textures', 'floors')
BLENDER = os.environ.get('BLENDER', '/Applications/Blender.app/Contents/MacOS/Blender')


def font(size):
    for p in ('/System/Library/Fonts/Helvetica.ttc', '/System/Library/Fonts/SFNS.ttf',
              '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf'):
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, size)
            except Exception:
                pass
    return ImageFont.load_default()


def materials_sheet(out, man, ids):
    cw, cols = 400, 4
    ch = cw + 225 + 92
    rows = (len(ids) + cols - 1) // cols
    sheet = Image.new('RGB', (cw * cols, 60 + ch * rows), (24, 24, 26))
    d = ImageDraw.Draw(sheet)
    d.text((14, 16), 'UCLA floor materials: 4 x 4 m swatch and a 40 m strip under the game sun (az 303, el 13, '
           'AgX Punchy). tools/floors/review.py', fill=(230, 230, 230), font=font(20))
    f1, f2 = font(17), font(13)
    for k, id in enumerate(ids):
        m = man[id]
        x, y = (k % cols) * cw, 60 + (k // cols) * ch
        near = Image.open(os.path.join(out, 'renders', id + '.png')).convert('RGB').resize((cw, cw), Image.LANCZOS)
        far = Image.open(os.path.join(out, 'renders', id + '_far.png')).convert('RGB').resize((cw, 225), Image.LANCZOS)
        sheet.paste(near, (x, y)); sheet.paste(far, (x, y + cw))
        ty = y + cw + 225 + 6
        d.text((x + 8, ty), id, fill=(255, 255, 255), font=f1)
        d.rectangle([x + cw - 40, ty, x + cw - 10, ty + 22], fill=m['meanAlbedoSRGB'])
        unit = ''
        if 'unitSize' in m:
            unit = '  unit %.0f x %.0f mm' % (m['unitSize'][0] * 1000, m['unitSize'][1] * 1000)
        if 'joint' in m:
            unit += '  joint %.1f mm' % (m['joint'] * 1000)
        d.text((x + 8, ty + 24), 'tile %.3f m @ %d px%s' % (m['tile'], m['px'], unit), fill=(200, 200, 200), font=f2)
        la = m['meanAlbedoLinear']
        d.text((x + 8, ty + 42), 'albedo lin (%.3f %.3f %.3f) %s  rough %.2f' % (la[0], la[1], la[2], m['meanAlbedoSRGB'],
               m['roughness']), fill=(200, 200, 200), font=f2)
        d.text((x + 8, ty + 60), (m.get('pattern') or '')[:60], fill=(160, 160, 160), font=f2)
    p = os.path.join(out, 'materials_sheet.jpg')
    sheet.save(p, quality=86)
    print('wrote', p)


def places_sheet(out):
    pdir = os.path.join(out, 'places')
    files = sorted(f for f in os.listdir(pdir) if f.startswith('place_'))
    ims = [Image.open(os.path.join(pdir, f)).convert('RGB') for f in files]
    w = 1000
    ims = [im.resize((w, int(im.height * w / im.width)), Image.LANCZOS) for im in ims]
    cols = 2
    rows = (len(ims) + 1) // cols
    hh = max(im.height for im in ims)
    sheet = Image.new('RGB', (w * cols, 50 + hh * rows), (24, 24, 26))
    d = ImageDraw.Draw(sheet)
    d.text((14, 14), 'In place, top-down at 2.5 cm/px: left = the game\'s aerial ground, right = ucla.floors.json materials '
           'tinted to it, lit by the game sun. tools/floors/preview_place.py', fill=(230, 230, 230), font=font(18))
    for k, im in enumerate(ims):
        sheet.paste(im, ((k % cols) * w, 50 + (k // cols) * hh))
    p = os.path.join(out, 'places_sheet.jpg')
    sheet.save(p, quality=84)
    print('wrote', p)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--out', default=os.path.join(REPO, 'data', 'floors', 'review'))
    ap.add_argument('--skip-render', action='store_true')
    ap.add_argument('ids', nargs='*')
    a = ap.parse_args()
    man = json.load(open(os.path.join(TEX, 'manifest.json')))['materials']
    ids = a.ids or list(man)
    if not a.skip_render:
        subprocess.run([BLENDER, '-b', '--factory-startup', '--python-exit-code', '1', '-P',
                        os.path.join(HERE, 'review_blender.py'), '--', os.path.join(a.out, 'renders')] + ids,
                       check=True, stdout=subprocess.DEVNULL)
        subprocess.run([sys.executable, os.path.join(HERE, 'preview_place.py'), os.path.join(a.out, 'places')], check=True)
    materials_sheet(a.out, man, list(man) if not a.ids else ids)
    places_sheet(a.out)


if __name__ == '__main__':
    main()
