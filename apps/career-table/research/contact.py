from prepare import *
from PIL import Image,ImageDraw
a=json.load(open(D/'eligible.json',encoding='utf8'))
keys={s['badge']:s['club'] for x in a for s in x['route']}
out=Image.new('RGB',(900,74*((len(keys)+9)//10)),'#dedede');draw=ImageDraw.Draw(out)
for i,(b,n) in enumerate(sorted(keys.items())):
 f=pathlib.Path('../badges/'+b+'.webp')
 if b.startswith('tm-'):f=D/('crests/'+b[3:]+'.webp')
 if not f.exists():f=pathlib.Path('../../../versus/public/assets/club-badges/'+b+'.webp')
 im=Image.open(f).convert('RGBA');im.thumbnail((43,44));x=i%10*90;y=i//10*74
 out.paste(im,(x+10,y),im);draw.text((x,y+44),n[:15],fill='black');draw.text((x,y+55),b[:15],fill='black')
for i in range(0,out.height,814):out.crop((0,i,900,min(out.height,i+814))).save(D/('crest-check-'+str(i//814)+'.png'))
print(len(keys))

