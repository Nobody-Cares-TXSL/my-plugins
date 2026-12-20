// Bound image decode and compute metrics before downsampling to terminal cells.
export const renderer = String.raw`
import base64, json, sys
from PIL import Image, ImageChops, ImageDraw, ImageOps
Image.MAX_IMAGE_PIXELS = 8_000_000
def load(path):
    if path == '/dev/null': return None
    with Image.open(path, formats=['PNG','JPEG','WEBP','AVIF']) as im:
        if im.width * im.height > 8_000_000: raise ValueError('image too large')
        return ImageOps.exif_transpose(im).convert('RGBA')
a,b=map(load,sys.argv[1:3]); mode=sys.argv[3]; t=max(0,min(100,int(sys.argv[4])))
sizes=[list(im.size) if im else None for im in [a,b]]
n=0; total=0
if a and b and a.size==b.size and not (len(sys.argv)>7 and sys.argv[7]=='no-metrics'):
    from functools import reduce
    mask=reduce(ImageChops.lighter,ImageChops.difference(a,b).split())
    total=a.width*a.height; n=total-mask.histogram()[0]
native=len(sys.argv)>5 and sys.argv[5]=='native'
mw=max((im.width for im in (a,b) if im),default=144)
mh=max((im.height for im in (a,b) if im),default=84)
rich=len(sys.argv)>6 and sys.argv[6]=='rich'
scale=min(1,(1200 if rich else 700)/mw,(1500 if rich else 390)/mh)
canvas=(max(1,round(mw*scale))+8,max(1,round(mh*scale))+8)
def small(im):
    c=Image.new('RGBA',canvas if native else (144,84),'#111827')
    if im:
        im=im.resize((max(1,round(im.width*scale)),max(1,round(im.height*scale))),Image.Resampling.LANCZOS) if native else ImageOps.contain(im,c.size,Image.Resampling.LANCZOS)
        c.alpha_composite(im,((c.width-im.width)//2,(c.height-im.height)//2))
    return c.convert('RGB')
a,b=small(a),small(b); w,h=a.size
if mode=='stack':
    out=Image.new('RGB',(w,h*2+10),'#64748b'); out.paste(a);out.paste(b,(0,h+10))
elif mode=='split':
    out=Image.new('RGB',(w*2+4,h),'#64748b'); out.paste(a);out.paste(b,(w+4,0))
elif mode=='swipe':
    out=b.copy();x=w*t//100
    out.paste(a.crop((0,0,x,h)),(0,0))
    if 0<x<w: ImageDraw.Draw(out).line((x,0,x,h),fill='#ffffff')
else:
    raise ValueError('unknown mode')
dimensions=list(out.size)
def pack(im,budget):
    while True:
        buf=__import__('io').BytesIO()
        im.save(buf,format='PNG',compress_level=2)
        if buf.tell()>budget:
            buf.seek(0);buf.truncate();im.save(buf,format='PNG',compress_level=7)
        if buf.tell()<=budget:return dict(png=base64.b64encode(buf.getvalue()).decode(),dimensions=list(im.size))
        if im.width<24 or im.height<12:raise ValueError('preview exceeds size budget')
        im=im.resize((max(1,int(im.width*.9)),max(1,int(im.height*.9))),Image.Resampling.LANCZOS)
tiny=ImageOps.contain(out,(52,30))
raw=bytes((tiny.width,tiny.height))+tiny.tobytes()
v=dict(sizes=sizes,n=n,total=total,rgb=base64.b64encode(raw).decode(),native=native)
if native:
    if rich and mode=='stack':v.update(parts=[pack(i,153000) for i in (a,b)],dimensions=dimensions)
    else:v.update(pack(out,310000 if rich else 120000))
print(json.dumps(v))
`
