import json,numpy as np
from PIL import Image,ImageDraw,ImageFont
N=1040;S=260;h=np.fromfile('docs/height.f32',np.float32).reshape(N,N);L=json.load(open('docs/layout.json'))
gy,gx=np.gradient(h,S/N);sh=np.clip(.62-.45*gx-.45*gy,.15,1.15)
c=np.zeros((N,N,3))
deep,shal=np.array([9,40,86]),np.array([36,120,170]);t=np.clip((h+9)/9,0,1)[...,None];sea=deep*(1-t)+shal*t
land=np.array([176,186,196])*sh[...,None]+np.clip(h/30,0,1)[...,None]*40
c=np.where((h<0)[...,None],sea,land)
p=L['PLACES']['pond'];yy,xx=np.mgrid[0:N,0:N]/N*S-S/2;w=(np.hypot(xx-p['x'],yy-p['z'])<16)&(h<p['level']);c[w]=[60,170,215]
iso=(np.floor(h/3)!=np.floor(np.roll(h,1,0)/3))|(np.floor(h/3)!=np.floor(np.roll(h,1,1)/3));c[iso&(h>0)]*=.72
im=Image.fromarray(np.clip(c,0,255).astype('uint8')).resize((1560,1560),3);d=ImageDraw.Draw(im,'RGBA');K=1560/S
f=lambda s:ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',s);P=lambda x,z:((x+S/2)*K,(z+S/2)*K)
for k in('PATH','PATH_W','PATH_E'):d.line([P(*q) for q in L[k]],fill=(255,214,120,255),width=7,joint='curve')
def circ(x,z,r,**k):
  a,b=P(x,z);r*=K;d.ellipse([a-r,b-r,a+r,b+r],**k)
for b in L['BOULDERS']:circ(b['x'],b['z'],(b['rx']+b['rz'])/2,fill=(70,76,88,255))
for t in L['CLIMB_TREES']:circ(t['x'],t['z'],{'broad':3,'palm':2,'elder':7}[t['kind']],fill={'broad':(30,140,90,210),'palm':(120,190,60,220),'elder':(10,100,70,230)}[t['kind']])
for s in L['SHARDS']:
  a,b=P(s['x'],s['z']);d.polygon([(a,b-11),(a+8,b),(a,b+11),(a-8,b)],fill=(0,216,255,255),outline=(0,30,80,255))
for k,q in L['PLACES'].items():
  a,b=P(q['x'],q['z']);w=d.textlength(q['label'],font=f(22));d.rounded_rectangle([a-w/2-9,b+16,a+w/2+9,b+48],7,fill=(6,24,60,215));d.text((a-w/2,b+19),q['label'],font=f(22),fill='white')
d.text((40,30),'PANTHER ISLAND  blueprint',font=f(40),fill='white')
d.text((40,84),'20 climbable trees (green), 18 climbable boulders (dark), 12 glass shards (cyan), walking trails (gold)',font=f(20),fill='white')
d.line([(40,1510),(40+50*K,1510)],fill='white',width=5);d.text((40,1476),'50 m',font=f(20),fill='white');d.text((1500,30),'N',font=f(40),fill='white')
im.save('docs/blueprint.png')
