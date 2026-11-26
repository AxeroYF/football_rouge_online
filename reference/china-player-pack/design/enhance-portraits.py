"""Run the ONNX Model Zoo 3x sub-pixel CNN on portraits undersized for the card."""
import argparse
import hashlib
import json
import shutil
from pathlib import Path

import numpy as np
import onnxruntime as ort
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parents[1]
CACHE = ROOT.parents[1] / 'outputs/china-art-work'
MODEL_SHA256 = '85f36ff88cc504a24af5e0602148bc56a8aa09a58eca8c0da2756f3e8186035e'


def enhance(image, session):
    alpha = image.getchannel('A')
    # Extend edge colours under zero alpha before inference. Black RGB in WebP's
    # transparent pixels would otherwise create dark halos around hair and shirts.
    rgba = np.asarray(image)
    outside = rgba[:,:,3] < 18
    nearest = ndimage.distance_transform_edt(outside,return_distances=False,return_indices=True)
    rgb = np.array(rgba[:,:,:3])
    rgb[outside] = rgb[nearest[0][outside],nearest[1][outside]]
    y,cb,cr = Image.fromarray(rgb).convert('YCbCr').split()
    w,h = image.size
    out = (3*w,3*h)
    halo,step=12,200
    padded=np.pad(np.asarray(y,dtype=np.float32)/255,((halo,224),(halo,224)),mode='edge')
    enhanced=Image.new('L',out)
    for top in range(0,h,step):
        for left in range(0,w,step):
            tile=padded[top:top+224,left:left+224]
            prediction=session.run(None,{'input':tile[None,None]})[0][0,0]
            tw,th=min(step,w-left),min(step,h-top)
            core=prediction[3*halo:3*(halo+th),3*halo:3*(halo+tw)]
            enhanced.paste(Image.fromarray(np.uint8(np.clip(core*255+.5,0,255))),(left*3,top*3))
    result=Image.merge('YCbCr',(enhanced,cb.resize(out,Image.Resampling.BICUBIC),cr.resize(out,Image.Resampling.BICUBIC))).convert('RGB')
    result.putalpha(alpha.resize(out,Image.Resampling.LANCZOS))
    return result


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--model',type=Path,default=CACHE/'super-resolution-10.onnx')
    args=parser.parse_args()
    assert hashlib.sha256(args.model.read_bytes()).hexdigest()==MODEL_SHA256
    opt=ort.SessionOptions()
    opt.log_severity_level=3
    opt.intra_op_num_threads=4
    session=ort.InferenceSession(str(args.model),opt,providers=['CPUExecutionProvider'])
    dest=ROOT/'card-art'
    dest.mkdir(exist_ok=True)
    enhanced=[]
    for p in json.loads((ROOT/'roster.json').read_text('utf8')):
        filename=f"{p['id']:03}-{p['name']}.webp"
        record=json.loads((ROOT/'records'/('player-'+filename[:-5]+'.json')).read_text('utf8'))
        if 'cardPosition' in record:
            shutil.copyfile(ROOT/record['file'],dest/filename)
            continue
        source=CACHE/'matted'/filename
        with Image.open(source) as image:
            if min(438/image.width,482/image.height)>=1.25:
                result=enhance(image.convert('RGBA'),session)
                result.save(dest/filename,lossless=True)
                enhanced.append(p['name'])
            else:
                shutil.copyfile(source,dest/filename)
    print(f'{len(enhanced)} upscaled:',', '.join(enhanced))
