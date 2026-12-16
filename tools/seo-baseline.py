#!/usr/bin/env python3
"""Baseline SEO audit for a built static site (no network).

Scans every index.html under --site and reports, per check id, how many pages
PASS / FAIL. Every number here is counted from the files on disk.

    python tools/seo-baseline.py --site E:/_rankmadar_site_out --out docs/SEO-BASELINE-AR.md
"""
import argparse
import json
import os
import re
import sys
from collections import Counter, defaultdict
from concurrent.futures import ThreadPoolExecutor

HEAD_RE = re.compile(r"<head\b[^>]*>([\s\S]*?)</head>", re.I)
TAG_RE = (r"<%s\b[^>]*>")
LD_RE = re.compile(r'<script[^>]*type="application/ld\+json"[^>]*>([\s\S]*?)</script>', re.I)
A_RE = re.compile(r"<a\b[^>]*href=[\"']([^\"']+)[\"']", re.I)
IMG_RE = re.compile(r"<img\b[^>]*>", re.I)
ATTR_RE = re.compile(r"([a-zA-Z:-]+)\s*=\s*([\"'])(.*?)\2", re.S)

SKIP_DIRS = {"assets", "img", "media", "fonts", "data", "_seo", "__rankmadar", "rankmadar-data", "downloads"}


def attrs(tag):
    return {m.group(1).lower(): m.group(3) for m in ATTR_RE.finditer(tag)}


def one(head, pattern):
    m = re.search(pattern, head, re.I | re.S)
    return m


def scan(path, site):
    rel = os.path.relpath(path, site).replace("\\", "/")
    url = "/" + re.sub(r"(^|/)index\.html?$", "", rel)
    with open(path, "r", encoding="utf-8", errors="replace") as fh:
        html = fh.read()
    size = len(html)
    m = HEAD_RE.search(html)
    head = m.group(1) if m else ""
    body = html[m.end():] if m else html

    t = re.search(r"<title[^>]*>([\s\S]*?)</title>", head, re.I)
    title = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", t.group(1))).strip() if t else ""
    metas = {}
    for mt in re.finditer(r"<meta\b[^>]*>", head, re.I):
        a = attrs(mt.group(0))
        k = (a.get("name") or a.get("property") or "").lower()
        if k and k not in metas:
            metas[k] = a.get("content", "")
    desc = metas.get("description", "")
    canon = re.search(r"<link[^>]*rel=[\"']canonical[\"'][^>]*>", head, re.I)
    robots = {"content": metas.get("robots", "")} if "robots" in metas else None
    ogt, ogd, ogi, ogu = ("og:title" in metas), ("og:description" in metas), ("og:image" in metas), ("og:url" in metas)
    tw = "twitter:card" in metas
    hrefl = re.findall(r'<link[^>]*hreflang="([^"]+)"', head, re.I)
    html_tag = one(html, TAG_RE % "html")
    lang = (attrs(html_tag.group(0)).get("lang", "") if html_tag else "")
    direction = (attrs(html_tag.group(0)).get("dir", "") if html_tag else "")

    h1 = re.findall(r"<h1\b", body, re.I)
    h2 = re.findall(r"<h2\b", body, re.I)
    imgs = IMG_RE.findall(body)
    no_alt = 0
    no_dim = 0
    lazy = 0
    webp = 0
    for tag in imgs:
        a = attrs(tag)
        alt = a.get("alt")
        if alt is None or not alt.strip():
            no_alt += 1
        if not (a.get("width") and a.get("height")):
            no_dim += 1
        if (a.get("loading") or "").lower() == "lazy":
            lazy += 1
        src = a.get("src", "") + " " + a.get("srcset", "")
        if ".webp" in src.lower():
            webp += 1

    links = A_RE.findall(body)
    internal = [u for u in links if u.startswith("/") or u.startswith("https://madeinegyptgate.com")]
    types = set()
    for block in LD_RE.findall(html):
        try:
            data = json.loads(block.strip())
        except Exception:
            types.add("__invalid__")
            continue
        items = data if isinstance(data, list) else [data]
        for it in items:
            if isinstance(it, dict):
                node = it.get("@graph") if isinstance(it.get("@graph"), list) else [it]
                for n in node:
                    if isinstance(n, dict) and n.get("@type"):
                        v = n["@type"]
                        for x in (v if isinstance(v, list) else [v]):
                            types.add(str(x))

    return {
        "url": url, "file": rel, "sec": url.strip("/").split("/")[0] or "(root)", "size": size,
        "title": title, "title_len": len(title),
        "desc": desc, "desc_len": len(desc),
        "canonical": bool(canon and attrs(canon.group(0)).get("href")),
        "robots": (robots or {}).get("content", ""),
        "og_title": ogt, "og_desc": ogd, "og_image": ogi, "og_url": ogu,
        "twitter": tw, "hreflang": hrefl,
        "lang": lang, "dir": direction,
        "h1": len(h1), "h2": len(h2),
        "imgs": len(imgs), "no_alt": no_alt, "no_dim": no_dim, "lazy": lazy, "webp": webp,
        "links": len(links), "internal": len(internal),
        "schema": sorted(types),
    }


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--site", required=True)
    ap.add_argument("--out", default="docs/SEO-BASELINE-AR.md")
    ap.add_argument("--json")
    args = ap.parse_args()

    files = []
    for root, dirs, names in os.walk(args.site):
        dirs[:] = [d for d in dirs if d.lower() not in SKIP_DIRS and not d.startswith(".")]
        for n in names:
            if re.match(r"index\.html?$", n, re.I):
                files.append(os.path.join(root, n))

    with ThreadPoolExecutor(max_workers=16) as ex:
        rows = list(ex.map(lambda p: scan(p, args.site), files))

    n = len(rows)
    if not n:
        print("no pages found", file=sys.stderr)
        return 2

    def pct(k):
        return (100.0 * k / n)

    noindex = [r for r in rows if "noindex" in r["robots"].lower()]

    # ---------- per-check counts ----------
    C = {}
    C["ssr"] = n
    C["title_missing"] = sum(1 for r in rows if not r["title"])
    C["title_long"] = sum(1 for r in rows if r["title_len"] > 60)
    C["title_good"] = sum(1 for r in rows if 25 <= r["title_len"] <= 60)
    C["desc_missing"] = sum(1 for r in rows if not r["desc"])
    C["desc_good"] = sum(1 for r in rows if 120 <= r["desc_len"] <= 160)
    C["desc_long"] = sum(1 for r in rows if r["desc_len"] > 160)
    C["canonical"] = sum(1 for r in rows if r["canonical"])
    C["og_all"] = sum(1 for r in rows if r["og_title"] and r["og_desc"] and r["og_image"] and r["og_url"])
    C["og_image"] = sum(1 for r in rows if r["og_image"])
    C["twitter"] = sum(1 for r in rows if r["twitter"])
    C["hreflang"] = sum(1 for r in rows if r["hreflang"])
    C["lang"] = sum(1 for r in rows if r["lang"])
    C["dir"] = sum(1 for r in rows if r["dir"])
    C["h1_one"] = sum(1 for r in rows if r["h1"] == 1)
    C["h1_zero"] = sum(1 for r in rows if r["h1"] == 0)
    C["h1_many"] = sum(1 for r in rows if r["h1"] > 1)
    C["h2"] = sum(1 for r in rows if r["h2"] >= 2)
    C["schema"] = sum(1 for r in rows if r["schema"])
    C["schema_invalid"] = sum(1 for r in rows if "__invalid__" in r["schema"])
    C["imgs"] = sum(r["imgs"] for r in rows)
    C["no_alt"] = sum(r["no_alt"] for r in rows)
    C["no_dim"] = sum(r["no_dim"] for r in rows)
    C["lazy"] = sum(r["lazy"] for r in rows)
    C["webp"] = sum(r["webp"] for r in rows)
    C["links"] = sum(r["internal"] for r in rows)
    C["no_schema"] = sum(1 for r in rows if not r["schema"])

    types = Counter()
    for r in rows:
        for t in r["schema"]:
            types[t] += 1

    secs = defaultdict(lambda: {"n": 0, "desc": 0, "canon": 0, "og": 0, "schema": 0, "h1": 0, "alt": 0, "imgs": 0})
    for r in rows:
        s = secs[r["sec"]]
        s["n"] += 1
        s["desc"] += 0 if r["desc"] else 1
        s["canon"] += 0 if r["canonical"] else 1
        s["og"] += 0 if r["og_image"] else 1
        s["schema"] += 0 if r["schema"] else 1
        s["h1"] += 0 if r["h1"] == 1 else 1
        s["alt"] += r["no_alt"]
        s["imgs"] += r["imgs"]

    data = {"pages": n, "checks": C, "schema_types": dict(types.most_common(30)),
            "sections": {k: v for k, v in sorted(secs.items(), key=lambda kv: -kv[1]["n"])[:25]},
            "noindex": len(noindex)}

    if args.json:
        with open(args.json, "w", encoding="utf-8") as fh:
            json.dump({"summary": data, "pages": rows}, fh, ensure_ascii=False)

    def row(label, key, total, unit="", good=True):
        v = C.get(key, 0)
        state = "✅" if (good and v == total) else ("⚠️" if v else "❌")
        return f"| {label} | `{key}` | {v:,}{unit} / {total:,} | {state} |"

    md = []
    md.append("# خط أساس SEO — فحص آلي للصفحات المبنية\n")
    md.append(f"- الموقع المفحوص: `{args.site}`\n- الصفحات: **{n:,}** · صفحات noindex: **{len(noindex):,}**\n")
    md.append("كل رقم أدناه محسوب من الملفات نفسها (لا تقديرات).\n")
    md.append("## 1 · الأساس التقني\n")
    md.append("| البند | المعرّف | النتيجة | الحالة |")
    md.append("|---|---|---|---|")
    md.append(f"| HTML مبني مسبقاً (SSR/SSG) | `tech/ssr` | {n:,} صفحة | ✅ |")
    md.append(f"| `<html lang>` | `tech/lang` | {C['lang']:,} / {n:,} | {'✅' if C['lang']==n else '⚠️'} |")
    md.append(f"| اتجاه RTL/LTR | `tech/dir` | {C['dir']:,} / {n:,} | {'✅' if C['dir']==n else '⚠️'} |")
    md.append(f"| canonical | `tech/canonical` | {C['canonical']:,} / {n:,} | {'✅' if C['canonical']==n else '⚠️'} |")
    md.append(f"| hreflang (ar/en) | `tech/hreflang` | {C['hreflang']:,} / {n:,} | {'✅' if C['hreflang']==n else '⚠️'} |")
    md.append("\n## 2 · وسوم الرأس\n")
    md.append("| البند | المعرّف | النتيجة | الحالة |")
    md.append("|---|---|---|---|")
    md.append(f"| عنوان موجود | `head/title` | {n-C['title_missing']:,} / {n:,} | {'✅' if not C['title_missing'] else '⚠️'} |")
    md.append(f"| طول العنوان 25–60 | `head/title_len` | {C['title_good']:,} / {n:,} | {'✅' if C['title_good']==n else '⚠️'} |")
    md.append(f"| عنوان > 60 حرفاً | `head/title_long` | {C['title_long']:,} | {'✅' if not C['title_long'] else '⚠️'} |")
    md.append(f"| وصف موجود | `head/desc` | {n-C['desc_missing']:,} / {n:,} | {'✅' if not C['desc_missing'] else '⚠️'} |")
    md.append(f"| طول الوصف 120–160 | `head/desc_len` | {C['desc_good']:,} / {n:,} | {'✅' if C['desc_good']==n else '⚠️'} |")
    md.append(f"| OG كامل (title/desc/image/url) | `head/og` | {C['og_all']:,} / {n:,} | {'✅' if C['og_all']==n else '⚠️'} |")
    md.append(f"| twitter:card | `head/twitter` | {C['twitter']:,} / {n:,} | {'✅' if C['twitter']==n else '⚠️'} |")
    md.append("\n## 3 · البيانات المهيكلة\n")
    md.append(f"- صفحات فيها JSON-LD: **{C['schema']:,} / {n:,}** · بلا مخطط: **{C['no_schema']:,}** · مخطط غير صالح: **{C['schema_invalid']:,}**\n")
    md.append("| النوع | صفحات |\n|---|---|")
    for t, c in types.most_common(20):
        md.append(f"| `{t}` | {c:,} |")
    md.append("\n## 4 · المحتوى والصور\n")
    md.append("| البند | المعرّف | النتيجة | الحالة |")
    md.append("|---|---|---|---|")
    md.append(f"| H1 واحد بالضبط | `onpage/h1` | {C['h1_one']:,} / {n:,} | {'✅' if C['h1_one']==n else '⚠️'} |")
    md.append(f"| بلا H1 | `onpage/h1_zero` | {C['h1_zero']:,} | {'✅' if not C['h1_zero'] else '❌'} |")
    md.append(f"| أكثر من H1 | `onpage/h1_many` | {C['h1_many']:,} | {'✅' if not C['h1_many'] else '⚠️'} |")
    md.append(f"| صورتان H2+ | `onpage/h2` | {C['h2']:,} / {n:,} | {'✅' if C['h2']==n else '⚠️'} |")
    md.append(f"| صور بلا alt | `onpage/alt` | {C['no_alt']:,} من {C['imgs']:,} | {'✅' if not C['no_alt'] else '⚠️'} |")
    md.append(f"| صور بلا width/height | `onpage/dim` | {C['no_dim']:,} من {C['imgs']:,} | {'✅' if not C['no_dim'] else '⚠️'} |")
    md.append(f"| loading=lazy | `perf/lazy` | {C['lazy']:,} من {C['imgs']:,} | {'✅' if C['lazy'] and C['lazy']>=C['imgs']*0.5 else '⚠️'} |")
    md.append(f"| صور WebP | `perf/webp` | {C['webp']:,} من {C['imgs']:,} | {'✅' if C['webp'] else '⚠️'} |")
    md.append(f"| روابط داخلية | `links/internal` | {C['links']:,} | ✅ |")
    md.append("\n## 5 · الأقسام الأكثر نقصاً\n")
    md.append("| القسم | صفحات | بلا وصف | بلا canonical | بلا og:image | بلا مخطط | H1≠1 | صور بلا alt |")
    md.append("|---|---|---|---|---|---|---|---|")
    for k, v in sorted(secs.items(), key=lambda kv: -kv[1]["n"])[:15]:
        md.append(f"| `{k}` | {v['n']:,} | {v['desc']:,} | {v['canon']:,} | {v['og']:,} | {v['schema']:,} | {v['h1']:,} | {v['alt']:,} |")

    with open(args.out, "w", encoding="utf-8") as fh:
        fh.write("\n".join(md) + "\n")
    print(json.dumps(data["checks"], ensure_ascii=False, indent=1))
    print("pages:", n, "→", args.out)
    return 0


if __name__ == "__main__":
    sys.exit(main())
