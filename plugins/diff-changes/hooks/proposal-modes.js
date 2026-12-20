// Display-only compositing; never reads from or writes to the reviewed worktree.
export const proposalModes = String.raw`
import base64, io, json, sys
from PIL import Image, ImageDraw
Image.MAX_IMAGE_PIXELS=2_000_000
def load(text):
    with Image.open(io.BytesIO(base64.b64decode(text,validate=True)),formats=['PNG']) as f:
        return f.convert('RGB')
mode,level,a,b=sys.argv[1:]
before,after=load(a),load(b)
if before.size!=after.size: raise ValueError('unpaired frames')
w,h=before.size
pos=max(0,min(100,int(level)))
if mode=='stack':
    result=Image.new('RGB',(w,h*2+10),'#64748b')
    result.paste(before,(0,0)); result.paste(after,(0,h+10))
elif mode=='swipe':
    split=w*pos//100
    result=after.copy()
    if split:result.paste(before.crop((0,0,split,h)),(0,0))
    if 0<split<w:ImageDraw.Draw(result).line((split,0,split,h-1),fill='#f8fafc',width=2)
else:raise ValueError('unknown mode')
out=io.BytesIO(); result.save(out,format='PNG')
if out.tell()>300000:raise ValueError('comparison too large')
print(json.dumps(dict(png=base64.b64encode(out.getvalue()).decode(),dimensions=list(result.size))))
`
