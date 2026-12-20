export const overviewRenderer = String.raw`
import base64, io, json, sys
from PIL import Image, ImageDraw, ImageFont, ImageOps
Image.MAX_IMAGE_PIXELS=8_000_000
spec=json.loads(sys.argv[3])
rich=len(sys.argv)>6 and sys.argv[6].startswith('rich')
show_png=not (len(sys.argv)>6 and sys.argv[6]=='rich-cells')
pair=[]
for idx,path in enumerate(sys.argv[1:3]):
    with Image.open(path,formats=['PNG']) as src:
        im=src.convert('RGB')
    preview=ImageOps.contain(im,((1160,2400) if rich else (720,1600)),Image.Resampling.LANCZOS)
    scale=preview.width/im.width
    d=ImageDraw.Draw(preview)
    font=ImageFont.load_default(size=18)
    for row in spec:
        box=row.get('before' if idx==0 else 'after')
        if not box: continue
        x,y,w,h=box
        x1=max(1,round(x*scale)); y1=max(1,round(y*scale))
        x2=min(preview.width-2,round((x+w)*scale));y2=min(preview.height-2,round((y+h)*scale))
        if x2<=x1 or y2<=y1: continue
        c={'新增':'#047857','移除':'#c43242'}.get(row['kind'],'#bf520c')
        if row.get('detached'):
            for pos in range(x1,x2,15):
                d.line((pos,y1,min(pos+9,x2),y1),fill=c,width=4)
                d.line((pos,y2,min(pos+9,x2),y2),fill=c,width=4)
            for pos in range(y1,y2,15):
                d.line((x1,pos,x1,min(pos+9,y2)),fill=c,width=4)
                d.line((x2,pos,x2,min(pos+9,y2)),fill=c,width=4)
        else:
            d.rectangle((x1,y1,x2,y2),outline=c,width=6)
        tx=min(x1+5,max(0,preview.width-34)); ty=max(0,y1-24)
        d.rounded_rectangle((tx,ty,tx+32,ty+24),radius=5,fill=c)
        d.text((tx+16,ty+12),str(row['n']),font=font,fill='white',anchor='mm')
    pair.append(preview)
a,b=pair
w=max(a.width,b.width); h=max(a.height,b.height)
mode=sys.argv[4] if len(sys.argv)>4 else 'split'
level=max(0,min(100,int(sys.argv[5]))) if len(sys.argv)>5 else 50
if mode=='stack':
    canvas=Image.new('RGB',(w,h*2+14),'#253449')
    canvas.paste(a,((w-a.width)//2,0))
    canvas.paste(b,((w-b.width)//2,h+14))
elif mode=='swipe':
    before=Image.new('RGB',(w,h),'#253449'); before.paste(a,(0,0))
    canvas=Image.new('RGB',(w,h),'#253449'); canvas.paste(b,(0,0))
    x=w*level//100
    if x:canvas.paste(before.crop((0,0,x,h)),(0,0))
    if 0<x<w:ImageDraw.Draw(canvas).line((x,0,x,h-1),fill='#f8fafc',width=2)
else:
    canvas=Image.new('RGB',(w*2+14,h+12),'#253449')
    canvas.paste(a,((w-a.width)//2,6))
    canvas.paste(b,(w+14+(w-b.width)//2,6))
dimensions=list(canvas.size)
def pack(im,budget):
    while True:
        buf=io.BytesIO()
        im.save(buf,format='PNG',compress_level=2)
        if buf.tell()>budget:
            buf.seek(0);buf.truncate();im.save(buf,format='PNG',compress_level=7)
        if buf.tell()<=budget:return dict(png=base64.b64encode(buf.getvalue()).decode(),dimensions=list(im.size))
        if im.width<24 or im.height<12:raise ValueError('preview exceeds size budget')
        im=im.resize((max(1,int(im.width*.9)),max(1,int(im.height*.9))),Image.Resampling.LANCZOS)
r=ImageOps.contain(canvas,(62,55))
rgb=base64.b64encode(bytes((r.width,r.height))+r.tobytes()).decode()
out=dict(dimensions=dimensions,rgb=rgb)
if show_png:
    if rich and mode=='stack':out.update(parts=[pack(i,153000) for i in (a,b)])
    else:out.update(pack(canvas,310000 if rich else 185000))
print(json.dumps(out))
`
