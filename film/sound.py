"""The opening's music and small sounds, made here from nothing, on the film's own beat (100 a minute)."""
import numpy as np, wave
SR=48000; B=0.6; N=int(SR*42*B)
rng=np.random.default_rng(11)
dry=np.zeros((N+SR*4,2)); wet=np.zeros_like(dry)
def put(x,beat,gain=1,pan=0,send=.3):
    i=int(beat*B*SR); 
    if i<0: x=x[-i:]; i=0
    x=x[:len(dry)-i]; l,r=np.cos((pan+1)*np.pi/4),np.sin((pan+1)*np.pi/4)
    s=np.stack([x*l,x*r],1)*gain*1.2
    dry[i:i+len(x)]+=s; wet[i:i+len(x)]+=s*send
hz=lambda m:440*2**((m-69)/12)
def T(s): return np.arange(int(s*SR))/SR
def fade(x,a=.004,b=.02):
    n,m=max(1,int(a*SR)),max(1,int(b*SR)); x=x.copy(); x[:n]*=np.linspace(0,1,n); x[-m:]*=np.linspace(1,0,m); return x
def felt(m,s=2.6,bright=1.0):
    """A soft piano: upper partials die first."""
    t=T(s); f=hz(m); x=np.zeros_like(t)
    for n in range(1,9):
        fn=f*n*np.sqrt(1+.0004*n*n)
        if fn>9000: break
        a=n**-(1.9-.5*bright)*np.exp(-t*(1.1+.75*n+f/500))
        x+=a*(np.sin(2*np.pi*fn*t)+.6*np.sin(2*np.pi*fn*1.0014*t+n))
    knock=np.exp(-t*140)*np.sin(2*np.pi*170*t)*.25
    return fade((x+knock)*.42,.003,.2)
def mallet(m,s=1.0):
    t=T(s); f=hz(m)
    return fade((np.sin(2*np.pi*f*t)*np.exp(-t*7)+.28*np.sin(2*np.pi*f*3.93*t)*np.exp(-t*26))*.5,.002,.05)
def pad(ms,s,a,r,cut=5,wob=.0):
    t=T(s); out=np.zeros_like(t)
    for m in ms:
        f=hz(m)
        for det in (-.0032,0,.0036):
            ph=rng.random()*6
            for n in range(1,cut+1): out+=n**-1.75*np.sin(2*np.pi*f*n*(1+det)*t+ph*n)
    env=np.minimum(1,t/a)*np.minimum(1,(s-t)/r); env=np.sin(np.clip(env,0,1)*np.pi/2)
    return out/len(ms)*env*.22
def noise(s): return rng.standard_normal(int(s*SR))
def band(x,lo,hi):
    F=np.fft.rfft(x); f=np.fft.rfftfreq(len(x),1/SR)
    F*=1/(1+(lo/np.maximum(f,1))**4)/(1+(f/hi)**4); return np.fft.irfft(F,len(x))
def whoosh(s,lo=250,hi=2400,peak=.55):
    t=T(s)/s; e=np.where(t<peak,(t/peak)**2.2,((1-t)/(1-peak))**1.8)
    low=band(noise(s),lo,hi*.45); high=band(noise(s),hi*.5,hi*1.6)
    return (low*e+high*e**2*.7)*.5
def thump(f=52,s=.5):
    t=T(s); return fade(np.sin(2*np.pi*(f*t+26*(1-np.exp(-t*34))/34*2))*np.exp(-t*8.5),.002,.05)
def click(f=2600,s=.03,g=1): 
    t=T(s); return fade(band(noise(s),f*.5,f*2)*np.exp(-t*190)*g,.0005,.005)
def paper(s=.32):
    t=T(s)/s; e=(np.exp(-((t-.3)/.13)**2)+.6*np.exp(-((t-.62)/.12)**2)); return band(noise(s),1500,7500)*e*.35
def pop(f=420):
    t=T(.12); return fade(np.sin(2*np.pi*(f*t+900*t*t))*np.exp(-t*34),.002,.02)

arr=lambda i:4+3*i
# Night: a low held chord, a slow pulse, and one note for each program.
put(pad([35,42,47,50],24.0*B,1.6,.7,4),0,.62,0,.5)
put(pad([59,62],20*B,5,2.5,2),3,.16,.3,.8)
for b in range(2,23,2): put(thump(46,.5),b,.34 if b<19 else .24,0,.1)
put(felt(59,3),.35,.34,-.15,.6); put(felt(66,3),1.35,.42,.15,.7); put(felt(50,3),1.35,.3,0,.5)
tune=[59,62,64,66,69]
for i,m in enumerate(tune):
    put(whoosh(.78,220,1700),arr(i)-.85,.17,(-.3 if i%2 else .3),.35)
    put(thump(58,.4),arr(i)+.1,.4,0,.15)
    put(felt(m,2.6),arr(i)+.12,.5,(i-2)*.14,.6); put(felt(m-12,2.4),arr(i)+.12,.22,0,.5)
    # And the same five again as each is named.
    put(mallet(m+12),20.5+i*.5,.34,(i-2)*.34,.6); put(click(3200),20.5+i*.5,.12,(i-2)*.34,.2)
# What happens in each of them.
put(pop(520),4.6,.12,0,.3)
put(band(noise(.6),1800,5200)*np.sin(np.linspace(0,np.pi,int(.6*SR)))**1.2*.12,arr(1)+.75,.4,.05,.1)
for j in range(17): put(click(1700+rng.random()*900,.035),arr(2)+.45+j*.105+rng.random()*.025,.34+rng.random()*.14,-.06+.12*rng.random(),.12)
for j in range(3): put(pop(300),arr(3)+.28+j*.2,.03,-.1,.1)
put(pop(560),arr(3)+1.02,.27,-.1,.35)
for j in range(4): put(band(noise(.2),2200,6200)*np.sin(np.linspace(0,np.pi,int(.2*SR)))*.13,arr(4)+.42+j*.45,.38,-.1+.1*j,.1)
put(whoosh(1.0,180,1300,.5),18.3,.2,-.2,.4)
# The prism: a breath in, then the ring of light.
s=1.0*B*1.15; t=T(s); rise=band(noise(s),900,6500)*(t/s)**3*.32; put(fade(rise,.01,.012),24-1.15,.55,0,.5)
g=pad([62,69,74],1.2*B,1.0*B,.03,3); put(g,22.8,.3,0,.6)
put(thump(41,1.2),24,.85,0,.2); put(whoosh(1.5,300,3600,.16),23.85,.3,0,.5)
for k,m in enumerate([74,78,81,86,90,93]): put(mallet(m,1.8),24+k*.09,.16,(k-2.5)*.28,1.1)
# Day: D, G, B minor, A, D.
bars=[(24,[38,50,57,62,66,69],4.4),(28,[43,50,55,59,62,69],4.4),(32,[35,47,54,57,62,66],4.4),(36,[33,45,52,57,61,64],3.4),(39,[38,50,57,62,66,69],3.4)]
for b,ch,l in bars:
    put(pad(ch,l*B+.5,.5 if b>24 else .06,.8,4),b,.56,0,.55)
    for q,m in enumerate(ch[1:4]): put(felt(m,3),b+q*.02,.3,(q-1)*.2,.5)
arp={24:[62,66,69,74],28:[59,62,67,74],32:[59,62,66,71],36:[57,61,64,69],39:[62,66,69,74]}
for b,ch,l in bars:
    if b==24: continue
    for q in range(int((3 if b>=36 else 4)*2)):
        put(mallet(arp[b][[0,2,1,3,2,1,3,2][q]]+12),b+q*.5,.15 if q%2 else .2,.35*np.sin(q*1.7),.55)
for b in range(28,40,2): put(thump(50,.42),b,.42,0,.06); put(click(5200,.05,.7),b+1,.2,.15,.25)
# The sleeve and its papers.
put(whoosh(.9,160,900,.6),25.0,.17,0,.3)
for i,m in enumerate([62,66,69,74,78]):
    put(paper(),25.5+.42+i*.25,.3,(i-2)*.22,.2); put(felt(m,2.2,.8),26.5+i*.25,.34,(i-2)*.2,.6)
put(paper(.42),31.1,.24,-.1,.2); put(whoosh(.9,220,1500,.5),31.8,.17,.4,.3)
for j in range(9): put(click(2300,.03),33.45+j*.13,.13,.1+.04*j,.12)
# Each part of the plan goes into the week, and lands on the beat.
for i,m in enumerate([69,73,76]):
    put(whoosh(.5,500,2600,.6),35.2+i-.02,.12,-.4+.4*i,.3); put(felt(m,2.4,1.1),36+i-.03,.46,.1+.15*i,.6); put(mallet(m+12),36+i-.03,.2,.1+.15*i,.6); put(thump(74,.2),36+i-.03,.24,.1,.1)
put(whoosh(1.1,160,1100,.55),39,.15,0,.4); put(felt(74,3),40.6,.36,0,.7); put(felt(62,3),40.6,.26,0,.6)

# A room.
n=int(2.4*SR); tt=np.arange(n)/SR
ir=rng.standard_normal((n,2))*np.exp(-tt*2.9)[:,None]; ir[:int(.012*SR)]=0
for c in range(2): ir[:,c]=band(ir[:,c],260,5200)
ir/=np.sqrt((ir**2).sum(0))
L=len(wet)+n; size=1<<int(np.ceil(np.log2(L)))
room=np.stack([np.fft.irfft(np.fft.rfft(wet[:,c],size)*np.fft.rfft(ir[:,c],size),size)[:len(wet)] for c in range(2)],1)
mix=(dry+room*.75)[:N]
# A breath of silence before the light.
t=np.arange(N)/SR/B; duck=1-.75*np.exp(-((t-23.05)/.42)**2); mix*=duck[:,None]
mix*=np.clip((42-t)/2.0,0,1)[:,None]**1.1
mix=np.tanh(mix/np.abs(mix).max()*1.5)/np.tanh(1.5)*.84
wave_out=wave.open('public/raw.wav','wb'); wave_out.setnchannels(2); wave_out.setsampwidth(2); wave_out.setframerate(SR)
wave_out.writeframes((mix*32767).astype('<i2').tobytes()); wave_out.close()
for a in range(0,42,3):
    seg_=mix[int(a*B*SR):int((a+3)*B*SR)]; print(a, 'rms %.1f dB  peak %.1f dB'%(20*np.log10(np.sqrt((seg_**2).mean())+1e-9),20*np.log10(np.abs(seg_).max()+1e-9)))
