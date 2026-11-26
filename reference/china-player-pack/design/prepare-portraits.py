"""Build the transparent card-art layer from each retained player's source photograph."""
import argparse
import json
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image, ImageChops, ImageDraw, ImageOps
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT.parents[1] / 'outputs/china-art-work/matted'

# Coordinates on a 230 x 310 reference view. These trim touching subjects or
# interview furniture that the foreground classifier can mistake for the player.
SINGLE_SUBJECT = {
    3: [(80,17),(134,10),(155,26),(154,70),(149,108),(138,116),(158,119),(185,116),(196,135),(206,185),(214,226),(201,248),(182,256),(183,310),(52,310),(51,254),(17,242),(6,230),(6,188),(29,132),(72,123),(90,118),(90,85),(80,62)],
    23: [(86,36),(88,13),(110,4),(130,6),(144,18),(147,46),(141,66),(145,73),(160,75),(174,91),(178,126),(199,135),(217,135),(230,142),(230,155),(212,165),(186,152),(175,149),(180,184),(188,204),(206,228),(211,255),(220,310),(168,310),(151,263),(132,252),(104,310),(68,310),(74,257),(83,216),(91,193),(106,177),(99,154),(74,160),(57,155),(50,144),(55,125),(66,106),(79,82),(93,68),(99,63)],
    28: [(49,102),(54,70),(68,39),(91,23),(119,14),(142,14),(160,19),(183,25),(209,39),(223,59),(230,83),(229,117),(218,145),(202,172),(198,185),(214,202),(230,219),(230,310),(0,310),(0,222),(18,194),(36,179),(43,165),(42,138)],
    46: [(12,72),(22,39),(44,15),(66,7),(94,4),(134,1),(164,15),(184,34),(202,68),(202,104),(197,141),(206,150),(223,147),(230,155),(230,310),(45,310),(48,279),(34,265),(26,234),(20,204),(17,180),(12,144)],
}

def boundary(size, points, reference):
    width, height = size
    canvas = Image.new('L',(width*4,height*4))
    vertices = [(round(x*width*4/reference[0]),round(y*height*4/reference[1])) for x,y in points]
    ImageDraw.Draw(canvas).polygon(vertices,fill=255)
    return canvas.resize(size,Image.Resampling.LANCZOS)


def open_model(filename):
    options = ort.SessionOptions()
    options.intra_op_num_threads = 6
    return ort.InferenceSession(str(filename), sess_options=options,
                                providers=['CUDAExecutionProvider', 'CPUExecutionProvider'])


def portrait_mask(photo, session):
    rgb = np.asarray(photo.resize((1024, 1024), Image.Resampling.LANCZOS), dtype=np.float32)
    rgb /= max(float(rgb.max()), 1)
    rgb = (rgb - [0.485, 0.456, 0.406]) / [0.229, 0.224, 0.225]
    inputs = {session.get_inputs()[0].name: rgb.transpose(2, 0, 1)[None].astype(np.float32)}
    prediction = session.run([session.get_outputs()[0].name], inputs)[0].squeeze()
    mask = 1 / (1 + np.exp(-np.clip(prediction, -40, 40)))
    mask = (mask-mask.min()) / max(float(np.ptp(mask)), 1e-8)
    alpha = Image.fromarray((mask*255).astype(np.uint8)).resize(photo.size, Image.Resampling.LANCZOS)
    # Remove detached people, logos and speckles while keeping antialiased boundaries.
    values = np.asarray(alpha)
    components, count = ndimage.label(values > 32)
    if not count:
        raise ValueError('No subject found')
    main = np.argmax(np.bincount(components.ravel())[1:]) + 1
    region = ndimage.binary_dilation(components == main, iterations=3)
    return Image.fromarray(np.where(region & (values > 5), values, 0).astype(np.uint8))


def make_art(record, number, session):
    if 'cardPosition' in record:
        # The reviewed transparent canvas includes padding for the saved card position.
        return Image.open(ROOT / record['file']).convert('RGBA')
    if record['transparent']:
        picture = Image.open(ROOT / record['file']).convert('RGBA')
    else:
        photo = ImageOps.exif_transpose(Image.open(ROOT / record['source'])).convert('RGB')
        if number==103:
            # Dalian's number nine on the right; omit the staff on the touchline.
            photo=photo.crop((round(.41*photo.width),0,round(.97*photo.width),photo.height))
        if number == 98:
            # China U17 #10 in mint. Isolate his head and upper body from both opponents.
            hull = [(213,204),(213,146),(217,103),(224,78),(241,67),(251,57),(256,27),
                    (266,14),(285,12),(307,17),(317,30),(316,52),(307,71),(302,80),
                    (322,93),(304,108),(280,123),(284,139),(306,130),(307,154),(301,180),(304,204)]
            matte=Image.new('L',photo.size)
            ImageDraw.Draw(matte).polygon([(round(x*photo.width/620),round(y*photo.height/413)) for x,y in hull],fill=255)
            photo=Image.composite(photo,Image.new('RGB',photo.size,(130,130,130)),matte).crop(matte.getbbox())
            matte=matte.crop(matte.getbbox())
        alpha=portrait_mask(photo,session)
        if number in SINGLE_SUBJECT:
            alpha=ImageChops.multiply(alpha,boundary(photo.size,SINGLE_SUBJECT[number],(230,310)))
        if number==98:
            alpha=ImageChops.multiply(alpha,matte)
        picture=photo.convert('RGBA')
        picture.putalpha(alpha)
    alpha=picture.getchannel('A')
    box=alpha.point(lambda value: 255 if value>=16 else 0).getbbox()
    if box is None or alpha.getextrema()[0]>12:
        raise ValueError('Missing transparent background for '+record['name'])
    return picture.crop(box)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--model',type=Path,default=Path.home()/'.u2net/birefnet-portrait.onnx')
    parser.add_argument('--only',type=int,nargs='+')
    args=parser.parse_args()
    roster=json.loads((ROOT/'roster.json').read_text('utf8'))
    OUTPUT.mkdir(exist_ok=True,parents=True)
    session=None
    for player in roster:
        number=player['id']
        if args.only and number not in args.only:
            continue
        stem=f"{number:03}-{player['name']}"
        record=json.loads((ROOT/'records'/('player-'+stem+'.json')).read_text('utf8'))
        if not record['transparent'] and session is None:
            session=open_model(args.model)
            print(session.get_providers(),flush=True)
        image=make_art(record,number,session)
        image.save(OUTPUT/(stem+'.webp'), lossless=True)
        print(stem, image.size, flush=True)
