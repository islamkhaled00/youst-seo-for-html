"""Independent byte-diff of a region publish — no import of server/publish.mjs.

The document is split on the region's LITERAL markers, here, so this check shares no parser with the
code under test.

  open marker  : <article data-rm-region="main">      (the region the publish targets)
  close marker : </article>
"""
import hashlib, json, pathlib, sys

OPEN  = b'<article data-rm-region="main">'
CLOSE = b'</article>'
ORIG  = b'<article>'          # the same element before the attribute was added

def sha(b): return hashlib.sha256(b).hexdigest()

def split_on(doc, open_marker, label):
    assert doc.count(open_marker) == 1, f'{label}: {doc.count(open_marker)} x {open_marker!r}'
    i = doc.find(open_marker)
    j = doc.find(CLOSE, i + len(open_marker))
    assert j >= 0, f'{label}: no {CLOSE!r} after the open marker'
    return doc[:i + len(open_marker)], doc[i + len(open_marker):j], doc[j:]

base = pathlib.Path(r"C:/Users/lenovo/AppData/Local/Temp/s4b/ev")
pub  = pathlib.Path(r"E:/youst-demo/site/products/index.html").read_bytes()
bak  = pathlib.Path(r"E:/youst-demo/site/products/.bak/439cbf0af5a09850f9690fc2d019fc350ef2370a8e77984ccf470fbc846db7bf-2026-12-18T12-57-54.669Z.html").read_bytes()
pre  = pathlib.Path(r"E:/youst-demo/site/products/index.html.pre-region").read_bytes()
api  = json.loads((base / "30-get2-body.json").read_text(encoding="utf-8"))
sent = json.loads((base / "body-publish.json").read_text(encoding="utf-8"))["html"]

bpre, breg, bsuf = split_on(bak, OPEN, 'pre-publish backup')
ppre, preg, psuf = split_on(pub, OPEN, 'published file')

# 1. every byte outside the region is identical to the pre-publish file
prefix_same = bpre == ppre
suffix_same = bsuf == psuf

# 2. the region now holds exactly the sanitised body — the bytes GET returns and the bytes sent
preg_text   = preg.decode('utf-8')
get_ok      = preg_text == api["html"]
sent_ok     = preg_text == sent

# 3. against the ORIGINAL (pre-region) file, the only difference outside the region is the attribute
pub_norm = pub.replace(OPEN, ORIG, 1)
npre, nreg, nsuf = split_on(pub_norm, ORIG, 'published file with the attribute removed')
ostart = pre.find(ORIG); oend = pre.find(CLOSE, ostart + len(ORIG))
only_attribute = (npre == pre[:ostart + len(ORIG)]) and (nsuf == pre[oend:])

# 4. structural arithmetic: bytes outside the region before and after
outside_before = len(bpre) + len(bsuf)
outside_after  = len(ppre) + len(psuf)

lines = [
 f"pre-region original        : {sha(pre)}  {len(pre)} bytes",
 f"pre-publish (region-marked): {sha(bak)}  {len(bak)} bytes",
 f"published                  : {sha(pub)}  {len(pub)} bytes",
 f"bytes outside region before: {outside_before}   after: {outside_after}   (identical set: {prefix_same and suffix_same})",
 f"sha256 of outside bytes    : {sha(bpre + bsuf)}  ==  {sha(ppre + psuf)}  -> {sha(bpre+bsuf) == sha(ppre+psuf)}",
 f"prefix outside region identical: {prefix_same}  ({len(bpre)} bytes)",
 f"suffix outside region identical: {suffix_same}  ({len(bsuf)} bytes)",
 f"region bytes before -> after    : {len(breg)} -> {len(preg)}",
 f"region == GET .../content html  : {get_ok}",
 f"region == body that was POSTed  : {sent_ok}",
 f"outside-region diff vs original : {0 if only_attribute else 'NON-ZERO'} byte(s) beyond the inserted data-rm-region attribute ({only_attribute})",
]
ok = prefix_same and suffix_same and get_ok and sent_ok and only_attribute
lines.append("VERDICT: " + ("PASS — supported changes present, every byte outside <article data-rm-region=\"main\"> identical" if ok else "FAIL"))
print("\n".join(lines))
sys.exit(0 if ok else 1)
