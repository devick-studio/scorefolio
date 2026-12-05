# 256px 아이콘에서 잰 도형을 고해상도로 다시 그린다(원본 벡터가 없음).
import math,sys
from PIL import Image,ImageDraw
def render(size):
    SS=4; N=size*SS; k=N/256
    im=Image.new('RGBA',(N,N),(0,0,0,0)); d=ImageDraw.Draw(im)
    P=lambda *v:[c*k for c in v]
    d.rounded_rectangle(P(9,9.5,246.5,246.5),radius=40*k,fill=(221,226,243,255),outline=(115,132,168,255),width=round(1.5*k))
    # 문서
    doc=Image.new('L',(N,N),0); ImageDraw.Draw(doc).rounded_rectangle(P(54,44.5,201,212.5),radius=9*k,fill=255)
    page=Image.new('RGBA',(N,N),(255,255,255,255))
    fold=Image.new('RGBA',(N,N),(0,0,0,0)); ImageDraw.Draw(fold).polygon(P(160,44.5,201,44.5,201,85.5),fill=(202,218,248,255))
    page.alpha_composite(fold); im.paste(page,(0,0),doc)
    d=ImageDraw.Draw(im)
    d.rounded_rectangle(P(54,44.5,201,212.5),radius=9*k,outline=(96,116,153,255),width=round(2*k))
    for y in (115,135,155): d.rectangle(P(67,y-1.5,188,y+1.5),fill=(183,196,223,255))
    ink=(47,84,150,255)
    d.rectangle(P(98,108,107.5,166),fill=ink); d.rectangle(P(158,88,166.8,155),fill=ink)
    d.polygon(P(98,101.8,166.8,81,166.8,98.3,98,117.7),fill=ink)
    def ell(cx,cy,rx,ry,a):
        a=math.radians(a); pts=[]
        for i in range(180):
            t=2*math.pi*i/180; x=rx*math.cos(t); y=ry*math.sin(t)
            pts+= [(cx+x*math.cos(a)-y*math.sin(a))*k,(cy+x*math.sin(a)+y*math.cos(a))*k]
        d.polygon(pts,fill=ink)
    ell(90,170.5,17.8,12.2,-22); ell(148.6,158.6,17.8,12.2,-22)
    return im.resize((size,size),Image.LANCZOS)
for s in map(int,sys.argv[1:]): render(s).save(f'logo-{s}.png')
render(256).save('logo-256-check.png')
