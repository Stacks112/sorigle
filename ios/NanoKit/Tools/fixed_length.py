# fix.py CohereEncoder.mlmodelc : 소리 길이를 35초(3501) 하나로 굳힌다. 무게 파일은 건드리지 않는다
import re,sys,json,collections
R=sys.argv[1]; p=R+'/model.mil'; s=open(p,encoding='utf-8').read()
i=s.index('func main<ios18>('); j=s.index(' {\n',i); s=s[:i]+'func main<ios18>(tensor<fp32, [1, 3501]> feature_mask, tensor<fp32, [1, 3501, 128]> features)'+s[j:]
T=[3501,1751,876,438]; L=s.split('\n'); mask=iter(T[1:]); col=iter(T); n=collections.Counter()
freq={64:1751,32:876,16:438}
for k,l in enumerate(L):
    m=re.match(r'(\s*)(.*?)( = (\w+)\(.*)$',l)
    if not m or '?' not in m[2]: continue
    t,op=m[2],m[4]; v=438
    d=re.search(r'\[1, 256, \?, (\d+)\]',t)
    if op=='cast' or '[1, 1, ?, 128]' in t: v=3501
    elif op=='slice_by_index' and '[1, ?]' in t: v=next(mask)
    elif op=='reshape' and '[1, 1, ?, 1]' in t: v=next(col)
    elif d: v=freq[int(d[1])]
    n[v]+=t.count('?'); L[k]=m[1]+t.replace('?',str(v))+m[3]
assert next(mask,None) is None and next(col,None) is None
s='\n'.join(L); assert '?' not in s,[l[:200] for l in L if '?' in l][:3]; open(p,'w',encoding='utf-8').write(s); print('채운 자리',dict(n))
# 설명 파일
p=R+'/coremldata.bin'; b=open(p,'rb').read(); at=0x4b; z=int.from_bytes(b[at:at+8],'little'); m=b[at+8:at+8+z]; tail=b[at+8+z:]
def var(x):
    o=b''
    while True:
        c=x&127; x>>=7; o+=bytes([c|(128 if x else 0)])
        if not x: return o
def rd(d,i):
    r=q=0
    while True:
        c=d[i]; i+=1; r|=(c&127)<<q; q+=7
        if not c&128: return r,i
def fields(d):
    i=0; out=[]
    while i<len(d):
        t,i=rd(d,i)
        if t&7==2: l,i=rd(d,i); out.append((t,d[i:i+l])); i+=l
        else: assert t&7==0; v,i=rd(d,i); out.append((t,v))
    return out
pack=lambda f:b''.join(var(t)+(var(len(v))+v if t&7==2 else var(v)) for t,v in f)
assert pack(fields(m))==m; F=fields(m); done=0
for k,(t,v) in enumerate(F):
    if t!=10: continue
    I=fields(v); A=fields(dict(fields(dict(I)[26]))[42]); most=fields(dict(A)[170])[-1][1]; shape=fields(most)[0][1]
    A=[(10,shape) if x[0]==10 else x for x in A if x[0]!=170]; F[k]=(10,pack([(26,pack([(42,pack(A))])) if x[0]==26 else x for x in I])); done+=1
assert done==2; m2=pack(F); open(p,'wb').write(b[:at]+len(m2).to_bytes(8,'little')+m2+tail)
# 사람이 읽는 설명
p=R+'/metadata.json'; d=json.load(open(p,encoding='utf-8'))
for x in d[0]['inputSchema']:
    big=json.loads(x.pop('enumeratedShapes'))[-1]; x.pop('shapeFlexibility'); x['hasShapeFlexibility']='0'; x['shape']=str(big); x['formattedType']='MultiArray (Float32 '+' × '.join(map(str,big))+')'
d[0]['userDefinedMetadata']['mel_frames']='[3501]'; json.dump(d,open(p,'w',encoding='utf-8'),ensure_ascii=False,indent=2)
