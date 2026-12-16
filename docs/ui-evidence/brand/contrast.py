def hx(s):
    s=s.lstrip('#')
    return tuple(int(s[i:i+2],16)/255 for i in (0,2,4))
def lin(c):
    return c/12.92 if c<=0.04045 else ((c+0.055)/1.055)**2.4
def lum(s):
    r,g,b=hx(s)
    return 0.2126*lin(r)+0.7152*lin(g)+0.0722*lin(b)
def cr(a,b):
    la,lb=lum(a),lum(b)
    hi,lo=max(la,lb),min(la,lb)
    return (hi+0.05)/(lo+0.05)
pairs=[
 ('LIGHT','fg #102033','on','canvas #F5F7FA','#102033','#F5F7FA'),
 ('LIGHT','muted #4B5B70','on','card #FFFFFF','#4b5b70','#ffffff'),
 ('LIGHT','white','on','primary #047857','#ffffff','#047857'),
 ('LIGHT','ink #102033','on','primary #047857 (old emerald)','#102033','#10b981'),
 ('LIGHT','status-good #15803D','on','card #FFFFFF','#15803d','#ffffff'),
 ('LIGHT','status-warning #B45309','on','card #FFFFFF','#b45309','#ffffff'),
 ('LIGHT','status-bad #B91C1C','on','card #FFFFFF','#b91c1c','#ffffff'),
 ('LIGHT','teal #00C9B7','on','canvas #F5F7FA (decorative only)','#00c9b7','#f5f7fa'),
 ('LIGHT','teal #00C9B7','on','card #FFFFFF (decorative only)','#00c9b7','#ffffff'),
 ('LIGHT','emerald #10B981','on','canvas #F5F7FA (decorative only)','#10b981','#f5f7fa'),
 ('LIGHT','cyan #06B6D4','on','canvas #F5F7FA (decorative only)','#06b6d4','#f5f7fa'),
 ('DARK','starlight #F8FAFC','on','midnight #070F23','#f8fafc','#070f23'),
 ('DARK','muted #B6C4D6','on','card #111D35','#b6c4d6','#111d35'),
 ('DARK','midnight #070F23','on','primary #10B981','#070f23','#10b981'),
 ('DARK','teal #00C9B7','on','midnight #070F23','#00c9b7','#070f23'),
 ('DARK','teal #00C9B7','on','card #111D35','#00c9b7','#111d35'),
 ('DARK','emerald #10B981','on','midnight #070F23','#10b981','#070f23'),
 ('DARK','cyan #06B6D4','on','midnight #070F23','#06b6d4','#070f23'),
 ('DARK','status-good #4ADE80','on','card #111D35','#4ade80','#111d35'),
 ('DARK','status-warning #FBBF24','on','card #111D35','#fbbf24','#111d35'),
 ('DARK','status-bad #F87171','on','card #111D35','#f87171','#111d35'),
 ('DARK','starlight/60 text on midnight (approx #98A0B1)','on','midnight','#98a0b1','#070f23'),
]
for row in pairs:
    th,lab1,_,lab2,a,b=row
    r=cr(a,b)
    verdict='PASS AA' if r>=4.5 else ('PASS AA large/UI 3:1' if r>=3 else 'below 3:1 — non-text only')
    print(f'{th:5} {lab1:46} {lab2:40} {r:5.2f}:1  {verdict}')
