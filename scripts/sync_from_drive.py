#!/usr/bin/env python3
"""
sync_from_drive.py — Option A Sync Engine for tree.sirmoe.com

Pulls live data from Moe & Blima's Google Drive Genealogy Hub:
  1. Master Family Tree & Genealogy Hub (Google Sheet -> .xlsx)
  2. Four Quadrant Narrative Lineage Chronicles (Google Docs -> .md)
  3. Primary Source archival scans, PDFs, and Google Docs (02 — Primary Sources + cited Drive IDs)

Outputs:
  - assets/data/genealogy.json  (unified relational dataset for the web app)
  - assets/docs/<id>.webp|pdf|md (web-optimized archival documents & scans)
  - assets/thumbs/<id>.webp      (fast gallery & dossier thumbnails)

Usage:
  python3 scripts/sync_from_drive.py              # full incremental sync from Drive
  python3 scripts/sync_from_drive.py --skip-media # update Sheet + Stories only (fast, ~5s)
  python3 scripts/sync_from_drive.py --force      # re-download and re-compress all media
"""

import argparse
import concurrent.futures
import datetime
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
import zipfile
from pathlib import Path

try:
    from PIL import Image
    HAS_PIL = True
except ImportError:
    HAS_PIL = False

ROOT_DIR = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT_DIR / "data"
ASSETS_DIR = ROOT_DIR / "assets"
DOCS_DIR = ASSETS_DIR / "docs"
THUMBS_DIR = ASSETS_DIR / "thumbs"
OUT_JSON = ASSETS_DIR / "data" / "genealogy.json"
CACHE_DIR = Path("/tmp/sirmoe_sync_cache")

EXCEL_EPOCH = datetime.datetime(1899, 12, 30)

GENERATION_META = {
    "Gen 4":  {"order": 4,   "roman": "Gen IV",    "label": "Generation 4 — The Children",           "short_label": "Children",           "era": "2000s–Present"},
    "Gen 3":  {"order": 3,   "roman": "Gen III",   "label": "Generation 3 — Parents, Aunts & Uncles","short_label": "Parents & Siblings", "era": "1970s–2000s"},
    "Gen 2":  {"order": 2,   "roman": "Gen II",    "label": "Generation 2 — Grandparents",           "short_label": "Grandparents",       "era": "1940s–1970s"},
    "Gen 1":  {"order": 1,   "roman": "Gen I",     "label": "Generation 1 — Great-Grandparents",     "short_label": "Great-Grandparents", "era": "1910s–1945"},
    "Gen 0":  {"order": 0,   "roman": "Gen 0",     "label": "Generation 0 — 2× Great-Grandparents",  "short_label": "2× Great-GP",        "era": "1880s–1920s"},
    "Gen -1": {"order": -1,  "roman": "Gen -I",    "label": "Generation -1 — 3× Great-Grandparents", "short_label": "3× Great-GP",        "era": "1850s–1890s"},
    "Gen -2": {"order": -2,  "roman": "Gen -II",   "label": "Generation -2 — 4× Great-Grandparents", "short_label": "4× Great-GP",        "era": "1820s–1860s"},
    "Gen -3": {"order": -3,  "roman": "Gen -III",  "label": "Generation -3 — 5× Great-Grandparents", "short_label": "5× Great-GP",        "era": "1790s–1830s"},
    "Gen -4": {"order": -4,  "roman": "Gen -IV",   "label": "Generation -4 — 6× Great-Grandparents", "short_label": "6× Great-GP",        "era": "1760s–1800s"},
    "Gen -5": {"order": -5,  "roman": "Gen -V",    "label": "Generation -5 — 7× Great-Grandparents", "short_label": "7× Great-GP",        "era": "1730s–1770s"},
    "Gen -6": {"order": -6,  "roman": "Gen -VI",   "label": "Generation -6 — 8× Great-Grandparents", "short_label": "8× Great-GP",        "era": "1700s–1740s"},
    "Gen -7": {"order": -7,  "roman": "Gen -VII",  "label": "Generation -7 — 9× Great-Grandparents", "short_label": "9× Great-GP",        "era": "1670s–1710s"},
    "Gen -8": {"order": -8,  "roman": "Gen -VIII", "label": "Generation -8 — 10× Great-Grandparents","short_label": "10× Great-GP",       "era": "1640s–1680s"},
    "Gen -9": {"order": -9,  "roman": "Gen -IX",   "label": "Generation -9 — 11× Great-Grandparents","short_label": "11× Great-GP",       "era": "1610s–1650s"},
    "Gen -10":{"order": -10, "roman": "Gen -X",    "label": "Generation -10 — 12× Great-Grandparents","short_label": "12× Great-GP",      "era": "1580s–1620s"},
    "Gen -11":{"order": -11, "roman": "Gen -XI",   "label": "Generation -11 — 13× Great-Grandparents","short_label": "13× Great-GP",      "era": "1550s–1590s"},
    "Gen -12":{"order": -12, "roman": "Gen -XII",  "label": "Generation -12 — 14× Great-Grandparents","short_label": "14× Great-GP",      "era": "1520s–1560s"},
}

QUADRANT_KEY_MAP = {
    "Core Household": "core",
    "Moe Paternal — Friedman & Goldman": "moe_paternal",
    "Moe Maternal — Lieberman, Angerman & Braun": "moe_maternal",
    "Blima Paternal — Weinschneider, Weingarten & Meyers": "blima_paternal",
    "Blima Maternal — Yablonovich & Feldman": "blima_maternal",
}

# Curated gazetteer of ancestral shtetls, cities, memorial sites, and modern family hubs
# Ordered specific-first so city names match before country-level fallbacks.
PLACE_GAZETTEER = [
    # Hungary & Carpathian Ruthenia / Zakarpattia
    ("hajdunanas", "Hajdúnánás, Hungary", "Central Europe", 47.845, 21.428, [r"hajd[uú]n[aá]n[aá]s"]),
    ("abaujszanto", "Abaújszántó, Hungary", "Central Europe", 48.278, 21.192, [r"aba[uú]jsz[aá]nt[oó]"]),
    ("nagykaroly", "Nagykároly (Carei), Romania", "Central Europe", 47.684, 22.467, [r"nagyk[aá]roly", r"\bcarei\b"]),
    ("budapest", "Budapest, Hungary", "Central Europe", 47.498, 19.040, [r"budapest", r"[uú]jpest"]),
    ("debrecen", "Debrecen, Hungary", "Central Europe", 47.532, 21.627, [r"debrecen"]),
    ("bilke", "Bilky (Bilke), Zakarpattia", "Carpathian Ruthenia", 48.329, 23.139, [r"\bbilke\b", r"\bbilky\b"]),
    ("hreblia", "Felsőkaraszló (Hreblia), Zakarpattia", "Carpathian Ruthenia", 48.288, 23.060, [r"fels[oő]karaszl[oó]", r"\bhreblia\b"]),
    ("vlachovo", "Ölyvös (Vlachovo), Zakarpattia", "Carpathian Ruthenia", 48.165, 23.046, [r"[oö]lyv[oö]s", r"vlachovo"]),
    ("roztoka", "Beregrosztoka (Roztoka), Zakarpattia", "Carpathian Ruthenia", 48.545, 23.134, [r"beregrosztoka", r"\broztoka\b"]),
    ("mukachevo", "Mukachevo (Munkács), Zakarpattia", "Carpathian Ruthenia", 48.441, 22.718, [r"mukachevo", r"munk[aá]cs"]),
    ("reghin", "Reghin (Mureș), Transylvania", "Central Europe", 46.776, 24.709, [r"\breghin\b", r"mure[sș]"]),
    ("oradea", "Oradea (Nagyvárad), Romania", "Central Europe", 47.046, 21.919, [r"\boradea\b", r"nagyv[aá]rad"]),
    ("suceava", "Shatz (Suceava), Bukovina", "Central Europe", 47.651, 26.255, [r"\bshatz\b", r"suceava"]),
    # Poland, Galicia, Czechia, Belarus, Ukraine, Lithuania
    ("krakow", "Kraków, Poland", "Eastern Europe", 50.064, 19.945, [r"krak[oó]w", r"cracow"]),
    ("prague", "Prague, Bohemia", "Central Europe", 50.075, 14.437, [r"\bprague\b", r"praha"]),
    ("warsaw", "Warsaw, Poland", "Eastern Europe", 52.230, 21.012, [r"\bwarsaw\b", r"warszawa"]),
    ("lukow", "Łuków, Poland", "Eastern Europe", 51.929, 22.382, [r"[lł]uk[oó]w", r"olsznica", r"olszewnica"]),
    ("lomza", "Łomża, Poland", "Eastern Europe", 53.178, 22.059, [r"[lł]om[zż]a"]),
    ("ostroleka", "Ostrołęka, Poland", "Eastern Europe", 53.084, 21.576, [r"ostro[lł][eę]ka"]),
    ("myszyniec", "Myszyniec, Poland", "Eastern Europe", 53.384, 21.345, [r"myszyniec"]),
    ("mezerich", "Mezerich (Międzyrzec), Poland", "Eastern Europe", 51.984, 22.783, [r"mezerich", r"mi[eę]dzyrzec"]),
    ("pistyn", "Pistyń, Galicia", "Eastern Europe", 48.361, 25.022, [r"pisty[nń]"]),
    ("minsk", "Minsk, Belarus", "Eastern Europe", 53.900, 27.559, [r"\bminsk\b"]),
    ("pinsk", "Pinsk, Belarus", "Eastern Europe", 52.115, 26.103, [r"\bpinsk\b"]),
    ("dovid_horodok", "Dovid-Horodok, Belarus", "Eastern Europe", 52.056, 27.213, [r"dovid[- ]horodok", r"david[- ]horodok"]),
    ("wileika", "Wileika (Vileyka), Belarus", "Eastern Europe", 54.491, 26.911, [r"wileika", r"vileyka"]),
    ("lubashov", "Lubashov (Liubeshiv), Volhynia", "Eastern Europe", 51.763, 25.500, [r"lubashov", r"liubeshiv", r"volhynia"]),
    ("bila_tserkva", "Bila Tserkva, Ukraine", "Eastern Europe", 49.796, 30.116, [r"bila tserkva"]),
    ("vilnius", "Vilnius (Vilna), Lithuania", "Eastern Europe", 54.687, 25.280, [r"\bvilna\b", r"vilnius", r"\blithuania\b"]),
    ("auschwitz", "Auschwitz (Memorial)", "Holocaust Memorial", 50.027, 19.203, [r"auschwitz"]),
    ("bergen_belsen", "Bergen-Belsen (Memorial)", "Holocaust Memorial", 52.758, 9.908, [r"bergen[- ]belsen"]),
    ("london", "London, United Kingdom", "Western Europe", 51.507, -0.128, [r"\blondon\b"]),
    # Israel
    ("jerusalem", "Jerusalem, Israel", "Israel", 31.777, 35.235, [r"jerusalem", r"old city", r"mea shearim", r"har hazetim", r"har hamenuchot", r"old yishuv"]),
    ("tel_aviv", "Tel Aviv, Israel", "Israel", 32.085, 34.782, [r"tel aviv", r"ramat chen", r"jaffa"]),
    ("haifa", "Haifa, Israel", "Israel", 32.794, 34.990, [r"\bhaifa\b", r"kiryat shmuel"]),
    ("rehovot", "Rehovot, Israel", "Israel", 31.893, 34.811, [r"rehovot"]),
    ("avnei_eitan", "Avnei Eitan, Golan Heights", "Israel", 32.819, 35.764, [r"avnei eitan", r"golan"]),
    ("bnei_brak", "Bnei Brak, Israel", "Israel", 32.084, 34.834, [r"bnei brak"]),
    # Latin America
    ("bogota", "Bogotá, Colombia", "South America", 4.711, -74.072, [r"bogot[aá]", r"colombia"]),
    ("mexico_city", "Mexico City, Mexico", "Latin America", 19.433, -99.133, [r"mexico city", r"\bcdmx\b", r"polanco"]),
    ("guadalajara", "Guadalajara, Mexico", "Latin America", 20.659, -103.350, [r"guadalajara", r"jalisco"]),
    # United States
    ("brooklyn", "Brooklyn, NY", "United States", 40.678, -73.944, [r"brooklyn", r"williamsburg", r"boro park", r"borough park", r"flatbush", r"crown heights", r"kensington"]),
    ("manhattan", "New York City, NY", "United States", 40.713, -74.006, [r"manhattan", r"\bbronx\b", r"staten island", r"laurelton", r"queens", r"\bnyc\b", r"new york"]),
    ("monroe", "Monroe & Monsey, NY", "United States", 41.331, -74.187, [r"\bmonroe\b", r"\bmonsey\b", r"kiryas joel"]),
    ("lakewood", "Lakewood & Ocean County, NJ", "United States", 40.098, -74.218, [r"lakewood", r"toms river", r"ocean county"]),
    ("parsippany", "Parsippany / Northern NJ", "United States", 40.865, -74.417, [r"parsippany", r"lake hiawatha", r"woodbridge"]),
    ("chicago", "Chicago, IL", "United States", 41.878, -87.630, [r"\bchicago\b", r"skokie", r"highland park"]),
    ("detroit", "Detroit, MI", "United States", 42.331, -83.046, [r"\bdetroit\b"]),
    ("cincinnati", "Cincinnati, OH", "United States", 39.103, -84.512, [r"cincinnati"]),
    ("kansas_city", "Kansas City, MO", "United States", 39.100, -94.579, [r"kansas city"]),
    ("new_orleans", "New Orleans, LA", "United States", 29.951, -90.072, [r"new orleans"]),
    ("maryland", "Columbia & Baltimore, MD", "United States", 39.204, -76.861, [r"columbia,\s*md", r"baltimore", r"maryland"]),
    ("hollywood_fl", "Hollywood & South Florida", "United States", 26.011, -80.149, [r"hollywood,\s*fl", r"south fl", r"south florida", r"boca raton", r"aventura"]),
    ("miami_beach", "Miami Beach & Surfside, FL", "United States", 25.791, -80.130, [r"miami", r"surfside", r"bal harbour"]),
    ("orlando_fl", "Central Florida", "United States", 28.161, -81.602, [r"davenport,\s*fl", r"orlando"]),
    ("california", "Los Angeles & California", "United States", 34.052, -118.244, [r"los angeles", r"oakland", r"california"]),
    # Broad regional fallbacks (only used if no specific city matched)
    ("zakarpattia", "Zakarpattia (Subcarpathia)", "Carpathian Ruthenia", 48.400, 23.000, [r"zakarpattia", r"subcarpathia", r"carpathian"]),
    ("hungary", "Hungary", "Central Europe", 47.162, 19.503, [r"\bhungary\b"]),
    ("poland", "Poland", "Eastern Europe", 52.069, 19.480, [r"\bpoland\b", r"\bgalicia\b"]),
    ("romania", "Transylvania / Romania", "Central Europe", 46.771, 23.623, [r"transylvania", r"\bromania\b"]),
    ("belarus", "Belarus", "Eastern Europe", 53.710, 27.953, [r"\bbelarus\b", r"\brussia\b"]),
    ("israel_general", "Israel", "Israel", 31.950, 35.050, [r"\bisrael\b"]),
    ("mexico_general", "Mexico", "Latin America", 19.433, -99.133, [r"\bmexico\b"]),
]

FALLBACK_PLACE_KEYS = {"zakarpattia", "hungary", "poland", "romania", "belarus", "israel_general", "mexico_general"}


def extract_places_from_location(loc_str):
    """Return ordered list of matched place keys from a person's location string."""
    if not loc_str:
        return []
    # Strip URLs & source citations inside location text so they don't false-match
    clean = re.sub(r"https?://\S+", " ", loc_str)
    clean = re.sub(r"Source[s]?:.*", " ", clean, flags=re.I)
    lower = clean.lower()

    hits = []
    for key, label, region, lat, lng, patterns in PLACE_GAZETTEER:
        earliest = None
        for pat in patterns:
            m = re.search(pat, lower)
            if m and (earliest is None or m.start() < earliest):
                earliest = m.start()
        if earliest is not None:
            hits.append((earliest, key))

    if not hits:
        return []
    hits.sort(key=lambda x: x[0])
    # Drop country-level fallbacks if specific cities were matched
    specific = [k for _, k in hits if k not in FALLBACK_PLACE_KEYS]
    ordered = specific if specific else [k for _, k in hits]
    # Deduplicate preserving order
    out = []
    for k in ordered:
        if k not in out:
            out.append(k)
    return out


def run_cmd(cmd):
    res = subprocess.run(cmd, capture_output=True, text=True)
    if res.returncode != 0:
        raise RuntimeError(f"Command failed ({' '.join(cmd)}): {res.stderr.strip()}")
    return res.stdout


def excel_serial_to_date(val, fmt="%Y-%m-%d"):
    if val is None:
        return ""
    s = str(val).strip()
    if re.fullmatch(r"\d{5}(\.0+)?", s):
        num = int(float(s))
        if 10000 <= num <= 75000:
            dt = EXCEL_EPOCH + datetime.timedelta(days=num)
            return dt.strftime(fmt)
    if re.fullmatch(r"\d{4}\.0+", s):
        return s.split(".")[0]
    return s


def clean_md(text):
    """Strip inline base64 data URIs and unescape Google Docs markdown artifacts."""
    if not text:
        return ""
    text = re.sub(r"\[image\d+\]:\s*<data:image/[^>]+>", "", text)
    text = re.sub(r"!\[[^\]]*\]\[image\d+\]", "", text)
    text = re.sub(r"data:image/[^\s)>\"]+", "", text)
    # Unescape common Google Docs markdown backslash escapes
    text = re.sub(r"\\([#.\-()!_*+\[\]])", r"\1", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def read_xlsx_sheets(xlsx_path):
    """Parse all sheets of an .xlsx file using pure stdlib XML parsing."""
    ns = {"m": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
    result = {}
    with zipfile.ZipFile(xlsx_path) as z:
        ss = []
        if "xl/sharedStrings.xml" in z.namelist():
            root = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in root.findall("m:si", ns):
                ss.append("".join(
                    t.text or "" for t in si.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")
                ))
        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rmap = {rel.attrib["Id"]: rel.attrib["Target"] for rel in rels}
        for sh in wb.findall(".//m:sheet", ns):
            name = sh.attrib["name"]
            rid = sh.attrib["{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"]
            target = "xl/" + rmap[rid].lstrip("/")
            if target not in z.namelist():
                continue
            root = ET.fromstring(z.read(target))
            rows = []
            for row in root.findall(".//m:sheetData/m:row", ns):
                r = {}
                for c in row.findall("m:c", ns):
                    col = re.match(r"[A-Z]+", c.attrib["r"]).group(0)
                    t = c.attrib.get("t")
                    v = c.find("m:v", ns)
                    if v is not None and v.text is not None:
                        val = ss[int(v.text)] if t == "s" else v.text
                    else:
                        is_el = c.find("m:is", ns)
                        val = "".join(
                            x.text or "" for x in is_el.iter("{http://schemas.openxmlformats.org/spreadsheetml/2006/main}t")
                        ) if is_el is not None else ""
                    r[col] = val.strip()
                rows.append(r)
            result[name] = rows
    return result


def parse_fam_ids(raw):
    """Extract all FAM-NNN IDs (including ranges like FAM-001–FAM-005)."""
    if not raw:
        return []
    found = []
    # Expand ranges like FAM-134–FAM-141 or FAM-134-FAM-141
    for m in re.finditer(r"FAM-(\d+)\s*[–—-]\s*FAM-(\d+)", raw):
        a, b = int(m.group(1)), int(m.group(2))
        if 0 < b - a <= 40:
            for n in range(a, b + 1):
                found.append(f"FAM-{n:03d}")
    for m in re.finditer(r"FAM-(\d+)", raw):
        found.append(f"FAM-{int(m.group(1)):03d}")
    # Deduplicate preserving order
    seen = set()
    out = []
    for fid in found:
        if fid not in seen:
            seen.add(fid)
            out.append(fid)
    return out


def extract_urls(raw):
    """Extract all HTTP(S) URLs and Google Drive IDs from a citation/URL cell."""
    if not raw:
        return [], []
    urls = re.findall(r"https?://[^\s|;,)>\"]+", raw)
    urls = [u.rstrip(".,;") for u in urls]
    drive_ids = []
    ext_urls = []
    for u in urls:
        if "drive.google.com" in u or "docs.google.com" in u:
            m = re.search(r"(?:/d/|id=|folders/)([a-zA-Z0-9_-]{20,})", u)
            if m:
                did = m.group(1)
                if did not in drive_ids:
                    drive_ids.append(did)
                continue
        if u not in ext_urls:
            ext_urls.append(u)
    return drive_ids, ext_urls


def extract_stories_from_markdown(md_text, doc_title, q_key):
    """
    Extract bullet points and narrative paragraphs referencing FAM-xxx IDs
    from a Quadrant Narrative Markdown document.
    """
    stories_by_fam = {}
    current_section = ""
    lines = md_text.splitlines()
    blocks = []
    buf = []

    def flush():
        if buf:
            blocks.append((current_section, "\n".join(buf).strip()))
            buf.clear()

    for line in lines:
        s = line.strip()
        if s.startswith("#"):
            flush()
            current_section = re.sub(r"^#+\s*", "", s).replace("**", "").strip()
        elif not s:
            flush()
        elif re.match(r"^[-*•]\s+", s):
            flush()
            buf.append(s)
        else:
            buf.append(s)
    flush()

    for sec, blk in blocks:
        fams = parse_fam_ids(blk)
        if not fams:
            continue
        # Clean leading bullet
        clean_blk = re.sub(r"^[-*•]\s+", "", blk).strip()
        # Ignore tiny one-line index bullets without real narrative
        if len(clean_blk) < 40:
            continue
        # Only attribute a block to a person if they are one of the primary subjects
        # (first 3 FAMs or in a small group mention <= 8 FAMs)
        target_fams = fams if len(fams) <= 8 else fams[:3]
        for fid in target_fams:
            stories_by_fam.setdefault(fid, []).append({
                "source_doc": doc_title,
                "section": sec,
                "q_key": q_key,
                "markdown": clean_blk,
            })
    return stories_by_fam


def list_drive_folder_recursive(folder_id, rel_path=""):
    out = run_cmd(["gdrive", "readonly", "ls", folder_id, "--json"])
    items = json.loads(out) if out.strip() else []
    files = []
    for it in items:
        mt = it.get("mimeType", "")
        name = it.get("name", "")
        if mt == "application/vnd.google-apps.folder":
            sub = f"{rel_path}/{name}".lstrip("/")
            files.extend(list_drive_folder_recursive(it["id"], sub))
        else:
            files.append({
                "id": it["id"],
                "name": name,
                "folder": rel_path or "Root",
                "mimeType": mt,
                "size": int(it.get("size", 0) or 0),
                "webViewLink": it.get("webViewLink", f"https://drive.google.com/file/d/{it['id']}/view"),
            })
    return files


def get_drive_file_meta(file_id):
    try:
        out = run_cmd(["gdrive", "readonly", "info", file_id, "--json"])
        it = json.loads(out)
        return {
            "id": it["id"],
            "name": it.get("name", file_id),
            "folder": "Linked Primary Sources",
            "mimeType": it.get("mimeType", ""),
            "size": int(it.get("size", 0) or 0),
            "webViewLink": it.get("webViewLink", f"https://drive.google.com/file/d/{file_id}/view"),
        }
    except Exception as e:
        return None


def sync_single_asset(file_meta, cfg, force=False):
    """Download/export one Drive file into assets/docs/ and assets/thumbs/."""
    fid = file_meta["id"]
    mt = file_meta.get("mimeType", "")
    size = int(file_meta.get("size", 0) or 0)
    max_bytes = cfg.get("max_asset_bytes", 45_000_000)

    result = {
        "drive_id": fid,
        "name": file_meta.get("name", fid),
        "folder": file_meta.get("folder", "Archive"),
        "mime_type": mt,
        "size_bytes": size,
        "drive_url": file_meta.get("webViewLink", f"https://drive.google.com/file/d/{fid}/view"),
        "asset_type": "external_drive",
        "asset_path": None,
        "thumb_path": None,
        "status": "skipped",
    }

    # Skip folders or huge binaries (e.g. 143MB raw audio exceeding GitHub limits)
    if mt == "application/vnd.google-apps.folder":
        result["status"] = "folder"
        return result
    if size > max_bytes:
        result["asset_type"] = "audio_large" if "audio" in mt else "large_file"
        result["status"] = f"too_large ({size/1024/1024:.1f}MB)"
        return result

    # 1. Google Docs -> export as Markdown
    if mt == "application/vnd.google-apps.document":
        out_md = DOCS_DIR / f"{fid}.md"
        result["asset_type"] = "doc"
        result["asset_path"] = f"assets/docs/{fid}.md"
        if out_md.exists() and not force:
            result["status"] = "cached"
            return result
        tmp = CACHE_DIR / f"{fid}.md"
        try:
            run_cmd(["gdrive", "readonly", "export", fid, str(tmp), "--format", "md"])
            cleaned = clean_md(tmp.read_text(encoding="utf-8", errors="replace"))
            out_md.write_text(cleaned, encoding="utf-8")
            result["status"] = "exported"
        except Exception as e:
            result["asset_path"] = None
            result["asset_type"] = "external_drive"
            result["status"] = f"error: {e}"
        return result

    # 2. Google Sheets -> export as CSV/markdown summary table (skip huge sheets)
    if mt == "application/vnd.google-apps.spreadsheet":
        result["asset_type"] = "spreadsheet"
        result["status"] = "sheet_link"
        return result

    # 3. Images -> download + optimize to WebP + thumbnail
    if mt.startswith("image/"):
        out_webp = DOCS_DIR / f"{fid}.webp"
        out_thumb = THUMBS_DIR / f"{fid}.webp"
        result["asset_type"] = "image"
        result["asset_path"] = f"assets/docs/{fid}.webp"
        result["thumb_path"] = f"assets/thumbs/{fid}.webp"
        if out_webp.exists() and out_thumb.exists() and not force:
            result["status"] = "cached"
            return result
        ext = ".png" if "png" in mt else ".jpg"
        tmp = CACHE_DIR / f"{fid}{ext}"
        try:
            run_cmd(["gdrive", "readonly", "download", fid, "--out", str(tmp)])
            if HAS_PIL:
                with Image.open(tmp) as im:
                    if im.mode in ("RGBA", "LA", "P"):
                        bg = Image.new("RGB", im.size, (255, 255, 255))
                        if im.mode == "P":
                            im = im.convert("RGBA")
                        if im.mode in ("RGBA", "LA"):
                            bg.paste(im, mask=im.split()[-1])
                        else:
                            bg.paste(im)
                        im = bg
                    elif im.mode != "RGB":
                        im = im.convert("RGB")
                    # Full web-optimized scan
                    max_d = cfg.get("image_max_dim", 2000)
                    im_full = im.copy()
                    im_full.thumbnail((max_d, max_d), Image.Resampling.LANCZOS)
                    im_full.save(out_webp, "WEBP", quality=cfg.get("image_quality", 84), method=4)
                    # Thumbnail
                    th_d = cfg.get("thumb_max_dim", 440)
                    im_th = im.copy()
                    im_th.thumbnail((th_d, th_d), Image.Resampling.LANCZOS)
                    im_th.save(out_thumb, "WEBP", quality=cfg.get("thumb_quality", 76), method=4)
                    result["width"], result["height"] = im_full.size
                result["status"] = "optimized"
            else:
                out_raw = DOCS_DIR / f"{fid}{ext}"
                shutil.copy2(tmp, out_raw)
                result["asset_path"] = f"assets/docs/{fid}{ext}"
                result["thumb_path"] = result["asset_path"]
                result["status"] = "copied_raw"
        except Exception as e:
            result["asset_path"] = None
            result["thumb_path"] = None
            result["asset_type"] = "external_drive"
            result["status"] = f"error: {e}"
        return result

    # 4. PDFs -> download directly
    if mt == "application/pdf":
        out_pdf = DOCS_DIR / f"{fid}.pdf"
        result["asset_type"] = "pdf"
        result["asset_path"] = f"assets/docs/{fid}.pdf"
        if out_pdf.exists() and not force:
            result["status"] = "cached"
            return result
        try:
            run_cmd(["gdrive", "readonly", "download", fid, "--out", str(out_pdf)])
            result["status"] = "downloaded"
        except Exception as e:
            result["asset_path"] = None
            result["asset_type"] = "external_drive"
            result["status"] = f"error: {e}"
        return result

    # 5. Moderate audio (<= max_bytes)
    if mt.startswith("audio/"):
        ext = ".mp3" if "mpeg" in mt else ".m4a"
        out_aud = DOCS_DIR / f"{fid}{ext}"
        result["asset_type"] = "audio"
        result["asset_path"] = f"assets/docs/{fid}{ext}"
        if out_aud.exists() and not force:
            result["status"] = "cached"
            return result
        try:
            run_cmd(["gdrive", "readonly", "download", fid, "--out", str(out_aud)])
            result["status"] = "downloaded"
        except Exception as e:
            result["asset_path"] = None
            result["asset_type"] = "external_drive"
            result["status"] = f"error: {e}"
        return result

    result["status"] = "unhandled_mime"
    return result


def infer_quadrant_from_folder(folder_name):
    fn = folder_name.lower()
    if "friedman" in fn or "goldman" in fn:
        return "moe_paternal"
    if "lieberman" in fn or "angerman" in fn or "braun" in fn:
        return "moe_maternal"
    if "weinschneider" in fn or "weingarten" in fn or "meyers" in fn:
        return "blima_paternal"
    if "yablonovich" in fn or "feldman" in fn:
        return "blima_maternal"
    if "cohen" in fn or "diamond" in fn:
        return "core"
    return "all"


def build_tags(p, sources_list):
    tags = []
    if p["is_root"]:
        tags.append("Core Child")
    if p["is_direct_ancestor"]:
        tags.append("Direct Ancestor")
    if p["living"] == "Living":
        tags.append("Living")
    elif p["living"] == "Deceased":
        tags.append("In Memoriam")
    if "Primary" in p["verification"] or "Verified" in p["verification"]:
        tags.append("Primary Verified")
    elif "Candidate" in p["verification"]:
        tags.append("Candidate Lead")
    if p.get("hebrew_yahrzeit"):
        tags.append("Yahrzeit")
    if sources_list:
        tags.append(f"{len(sources_list)} Source{'s' if len(sources_list) != 1 else ''}")
    return tags


def main():
    parser = argparse.ArgumentParser(description="Sync genealogy data from Google Drive")
    parser.add_argument("--xlsx", help="Optional local .xlsx path instead of exporting from Drive")
    parser.add_argument("--skip-media", action="store_true", help="Skip downloading/optimizing archival media")
    parser.add_argument("--force", action="store_true", help="Force re-download and re-compress all assets")
    args = parser.parse_args()

    cfg = json.loads((DATA_DIR / "config.json").read_text(encoding="utf-8"))
    baseline_bios = {}
    if (DATA_DIR / "baseline_bios.json").exists():
        baseline_bios = json.loads((DATA_DIR / "baseline_bios.json").read_text(encoding="utf-8"))
    overrides = {}
    if (DATA_DIR / "stories_override.json").exists():
        overrides = {
            k: v for k, v in json.loads((DATA_DIR / "stories_override.json").read_text(encoding="utf-8")).items()
            if not k.startswith("_")
        }

    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    THUMBS_DIR.mkdir(parents=True, exist_ok=True)
    OUT_JSON.parent.mkdir(parents=True, exist_ok=True)

    # 1. Export Master Sheet
    xlsx_path = Path(args.xlsx) if args.xlsx else CACHE_DIR / "master_genealogy.xlsx"
    if not args.xlsx:
        print(f"[1/5] Exporting Master Sheet ({cfg['master_sheet_id']})...")
        run_cmd(["gdrive", "readonly", "export", cfg["master_sheet_id"], str(xlsx_path), "--format", "xlsx"])
    else:
        print(f"[1/5] Using local spreadsheet: {xlsx_path}")

    sheets = read_xlsx_sheets(xlsx_path)

    # 2. Export Quadrant Narrative Chronicles
    print(f"[2/5] Exporting {len(cfg['quadrant_docs'])} Quadrant Narrative Chronicles...")
    chronicles = []
    doc_stories_by_fam = {}
    for qd in cfg["quadrant_docs"]:
        md_file = CACHE_DIR / f"chronicle_{qd['q_key']}.md"
        try:
            run_cmd(["gdrive", "readonly", "export", qd["drive_id"], str(md_file), "--format", "md"])
            raw_md = md_file.read_text(encoding="utf-8", errors="replace")
            cleaned = clean_md(raw_md)
            chronicles.append({
                "q_key": qd["q_key"],
                "title": qd["title"],
                "subtitle": qd["subtitle"],
                "drive_id": qd["drive_id"],
                "word_count": len(cleaned.split()),
                "markdown": cleaned,
            })
            extracted = extract_stories_from_markdown(cleaned, qd["title"], qd["q_key"])
            for fid, items in extracted.items():
                doc_stories_by_fam.setdefault(fid, []).extend(items)
        except Exception as e:
            print(f"  WARN: Could not export {qd['title']}: {e}")

    # 3. Parse Spreadsheet Tabs
    print("[3/5] Parsing people, yahrzeits, sources, ruled-out leads & research gaps...")

    # 3a. Yahrzeits
    yahrzeits = []
    yahrzeit_by_person = {}
    for r in sheets.get("Yahrzeits (Unified)", []):
        yid = r.get("A", "")
        if not yid.startswith("YHR-"):
            continue
        pid = r.get("B", "")
        y = {
            "id": yid,
            "person_id": pid,
            "full_name": r.get("C", ""),
            "hebrew_name": r.get("D", ""),
            "gregorian_passing": excel_serial_to_date(r.get("E", "")),
            "hebrew_yahrzeit": r.get("F", ""),
            "english_date": excel_serial_to_date(r.get("G", ""), "%b %d"),
            "branch": r.get("H", ""),
            "resting_place": r.get("I", ""),
            "citation": r.get("J", ""),
            "notes": r.get("K", ""),
        }
        yahrzeits.append(y)
        if pid:
            yahrzeit_by_person[pid] = y

    # 3b. Primary Sources
    sources = []
    sources_by_id = {}
    referenced_drive_ids = set()
    for r in sheets.get("Primary Sources", []):
        sid = r.get("A", "")
        if not sid.startswith("SRC-"):
            continue
        pids = parse_fam_ids(r.get("B", ""))
        raw_url = r.get("H", "")
        dids, ext_urls = extract_urls(raw_url)
        for did in dids:
            referenced_drive_ids.add(did)
        src = {
            "id": sid,
            "person_ids": pids,
            "names": r.get("C", ""),
            "type": r.get("D", ""),
            "title": r.get("E", ""),
            "repo": r.get("F", ""),
            "date": excel_serial_to_date(r.get("G", "")),
            "raw_citation": raw_url,
            "drive_ids": dids,
            "external_urls": ext_urls,
            "summary": r.get("I", ""),
            "confidence": r.get("J", ""),
            "assets": [],
        }
        sources.append(src)
        sources_by_id[sid] = src

    # 3c. Ruled-Out Records
    ruled_out = []
    for r in sheets.get("Ruled-Out Records", []):
        eid = r.get("A", "")
        if not eid.startswith("EX-"):
            continue
        ruled_out.append({
            "id": eid,
            "target": r.get("B", ""),
            "disproven": r.get("C", ""),
            "source_ref": r.get("D", ""),
            "reason": r.get("E", ""),
            "ruled_out_by": r.get("F", ""),
            "date": excel_serial_to_date(r.get("G", "")),
            "alternative": r.get("H", ""),
            "person_ids": parse_fam_ids(" ".join([r.get("B", ""), r.get("E", ""), r.get("H", "")])),
        })

    # 3d. Open Research Gaps
    gaps = []
    gaps_by_person = {}
    for r in sheets.get("Open Research Gaps", []):
        gid = r.get("A", "")
        if not gid.startswith("GAP-"):
            continue
        pids = parse_fam_ids(r.get("B", ""))
        g = {
            "id": gid,
            "person_ids": pids,
            "full_name": r.get("C", ""),
            "quadrant": r.get("D", ""),
            "q_key": QUADRANT_KEY_MAP.get(r.get("D", ""), "core"),
            "question": r.get("E", ""),
            "archives": r.get("F", ""),
            "priority": r.get("G", ""),
            "status": r.get("H", ""),
            "researcher": r.get("I", ""),
            "notes": r.get("J", ""),
        }
        gaps.append(g)
        for pid in pids:
            gaps_by_person.setdefault(pid, []).append(g["id"])

    # 4. Sync Archival Media & Documents from Google Drive
    archive_files = []
    asset_by_drive_id = {}
    if not args.skip_media:
        print("[4/5] Inventorying & syncing archival documents from Google Drive...")
        folder_files = list_drive_folder_recursive(cfg["primary_sources_folder_id"], "")
        drive_meta_map = {f["id"]: f for f in folder_files}

        # Fetch metadata for any Drive ID cited in Primary Sources outside 02 — Primary Sources
        extra_ids = [did for did in referenced_drive_ids if did not in drive_meta_map]
        if extra_ids:
            print(f"  Fetching metadata for {len(extra_ids)} linked Drive files outside Primary Sources folder...")
            for did in extra_ids:
                meta = get_drive_file_meta(did)
                if meta:
                    drive_meta_map[did] = meta

        all_to_sync = list(drive_meta_map.values())
        print(f"  Syncing {len(all_to_sync)} archival files (parallel x6, WebP optimization={'ON' if HAS_PIL else 'OFF'})...")
        with concurrent.futures.ThreadPoolExecutor(max_workers=6) as ex:
            futs = [ex.submit(sync_single_asset, fm, cfg, args.force) for fm in all_to_sync]
            for fut in concurrent.futures.as_completed(futs):
                res = fut.result()
                asset_by_drive_id[res["drive_id"]] = res
                archive_files.append(res)
        archive_files.sort(key=lambda x: (x["folder"], x["name"]))
        ok_cnt = sum(1 for a in archive_files if a["asset_path"])
        print(f"  Synced {ok_cnt}/{len(archive_files)} files into local assets/docs/.")
    else:
        print("[4/5] --skip-media set; reusing existing local assets/docs/ if present...")
        if OUT_JSON.exists():
            prev = json.loads(OUT_JSON.read_text(encoding="utf-8"))
            for af in prev.get("archive_files", []):
                asset_by_drive_id[af["drive_id"]] = af
                archive_files.append(af)

    # Wire local assets onto Primary Sources & tag archive files with source/person IDs
    drive_to_src_ids = {}
    drive_to_person_ids = {}
    asset_by_name = {af["name"].lower(): af for af in archive_files if af.get("name")}
    for src in sources:
        matched_dids = list(src["drive_ids"])
        # Also detect any synced archival filenames referenced directly in raw_citation
        raw_low = (src.get("raw_citation") or "").lower()
        if raw_low:
            for fname_low, af in asset_by_name.items():
                if len(fname_low) >= 8 and fname_low in raw_low and af["drive_id"] not in matched_dids:
                    matched_dids.append(af["drive_id"])

        for did in matched_dids:
            drive_to_src_ids.setdefault(did, []).append(src["id"])
            for pid in src["person_ids"]:
                drive_to_person_ids.setdefault(did, set()).add(pid)
            if did in asset_by_drive_id:
                af = asset_by_drive_id[did]
                src["assets"].append({
                    "drive_id": did,
                    "name": af["name"],
                    "asset_type": af["asset_type"],
                    "asset_path": af["asset_path"],
                    "thumb_path": af["thumb_path"],
                    "drive_url": af["drive_url"],
                })

    for af in archive_files:
        did = af["drive_id"]
        af["source_ids"] = drive_to_src_ids.get(did, [])
        af["person_ids"] = sorted(drive_to_person_ids.get(did, set()))
        af["q_key"] = infer_quadrant_from_folder(af["folder"])

    # 3e. Parse All People (Master)
    print("[5/5] Building relational person graph & assembling genealogy.json...")
    people_map = {}
    people = []
    for r in sheets.get("All People (Master)", []):
        pid = r.get("A", "")
        if not pid.startswith("FAM-"):
            continue
        quad = r.get("B", "")
        q_key = QUADRANT_KEY_MAP.get(quad, "core")
        gen = r.get("C", "")
        gmeta = GENERATION_META.get(gen, {"order": 0})
        father_ids = parse_fam_ids(r.get("J", ""))
        mother_ids = parse_fam_ids(r.get("K", ""))
        spouse_ids = parse_fam_ids(r.get("L", ""))
        base = baseline_bios.get(pid, {})
        yhr = yahrzeit_by_person.get(pid)

        p = {
            "id": pid,
            "quadrant": quad,
            "q_key": q_key,
            "gen": gen,
            "gen_order": gmeta["order"],
            "branch": r.get("D", ""),
            "full_name": r.get("E", ""),
            "display_name": r.get("F", "") or r.get("E", ""),
            "hebrew_name": r.get("G", ""),
            "birth_surname": r.get("H", ""),
            "relationship": r.get("I", ""),
            "father_id": father_ids[0] if father_ids else "",
            "mother_id": mother_ids[0] if mother_ids else "",
            "spouse_ids": spouse_ids,
            "children_ids": [],
            "birth": excel_serial_to_date(r.get("M", "")),
            "passing": excel_serial_to_date(r.get("N", "")),
            "location": r.get("O", ""),
            "living": r.get("P", "") or "Unknown",
            "verification": r.get("Q", ""),
            "art_tier": r.get("R", ""),
            "life_archive_id": r.get("S", ""),
            "legacy_mfd_id": r.get("T", ""),
            "is_root": (gen == "Gen 4" and q_key == "core"),
            "is_direct_ancestor": False,
            "bio": base.get("bio", ""),
            "stories": doc_stories_by_fam.get(pid, []),
            "resting_place": (yhr["resting_place"] if yhr and yhr.get("resting_place") else base.get("resting_place", "")),
            "hebrew_yahrzeit": (yhr["hebrew_yahrzeit"] if yhr and yhr.get("hebrew_yahrzeit") else base.get("hebrew_yahrzeit", "")),
            "source_ids": [],
            "gap_ids": gaps_by_person.get(pid, []),
        }

        # Apply manual story overrides if present
        if pid in overrides:
            ov = overrides[pid]
            if isinstance(ov, str):
                p["bio"] = ov
            elif isinstance(ov, dict) and ov.get("bio"):
                p["bio"] = ov["bio"]

        people.append(p)
        people_map[pid] = p

    # Populate children_ids
    for p in people:
        for parent_id in (p["father_id"], p["mother_id"]):
            if parent_id and parent_id in people_map:
                if p["id"] not in people_map[parent_id]["children_ids"]:
                    people_map[parent_id]["children_ids"].append(p["id"])

    # Compute direct ancestors starting from Gen 4 core children (Daniel, Sara, Ariel) + Moe & Blima
    roots = [p["id"] for p in people if p["is_root"]]
    if not roots:
        roots = [p["id"] for p in people if p["gen_order"] == 4]
    queue = list(roots)
    visited = set()
    while queue:
        cur = queue.pop(0)
        if cur in visited or cur not in people_map:
            continue
        visited.add(cur)
        if cur not in roots:
            people_map[cur]["is_direct_ancestor"] = True
        node = people_map[cur]
        if node["father_id"] and node["father_id"] in people_map:
            queue.append(node["father_id"])
        if node["mother_id"] and node["mother_id"] in people_map:
            queue.append(node["mother_id"])

    # Attach source_ids to people & craft helpful summary bio if missing
    sources_by_person = {}
    for src in sources:
        for pid in src["person_ids"]:
            if pid in people_map:
                sources_by_person.setdefault(pid, []).append(src["id"])

    for p in people:
        p["source_ids"] = sources_by_person.get(p["id"], [])
        # If no curated bio exists yet, synthesize a clean archival summary from doc stories or primary sources
        if not p["bio"] and not p["stories"]:
            parts = []
            if p["relationship"]:
                parts.append(f"{p['relationship']} in the {p['branch'] or p['quadrant']} line.")
            if p["birth"] or p["location"]:
                vital = []
                if p["birth"]:
                    vital.append(f"Born {p['birth']}")
                if p["location"]:
                    vital.append(f"connected to {p['location']}")
                if p["passing"]:
                    vital.append(f"passed {p['passing']}")
                parts.append("; ".join(vital) + ".")
            if p["source_ids"]:
                first_src = sources_by_id.get(p["source_ids"][0])
                if first_src and first_src.get("summary"):
                    parts.append(first_src["summary"])
            p["bio"] = " ".join(parts).strip()
        p["tags"] = build_tags(p, p["source_ids"])
        p["places"] = extract_places_from_location(p["location"])

    # Build geocoded migration places & routes
    gaz_lookup = {k: {"key": k, "label": lbl, "region": reg, "lat": lat, "lng": lng} for k, lbl, reg, lat, lng, _ in PLACE_GAZETTEER}
    place_people = {}
    for p in people:
        for pk in p["places"]:
            place_people.setdefault(pk, []).append(p["id"])

    migration_places = []
    for pk, pids in place_people.items():
        g = gaz_lookup[pk]
        quad_breakdown = {}
        for pid in pids:
            qk = people_map[pid]["q_key"]
            quad_breakdown[qk] = quad_breakdown.get(qk, 0) + 1
        migration_places.append({
            **g,
            "person_ids": pids,
            "count": len(pids),
            "quadrants": quad_breakdown,
        })
    migration_places.sort(key=lambda x: x["count"], reverse=True)

    # Aggregate migration routes: within-person (A -> B) AND parent -> child generational moves
    route_agg = {}

    def add_route(fk, tk, qk, label_ex, is_living):
        if fk == tk or fk not in gaz_lookup or tk not in gaz_lookup:
            return
        # Skip memorial destinations as starting hubs unless authentic
        rk = (fk, tk, qk)
        entry = route_agg.setdefault(rk, {
            "from_key": fk,
            "to_key": tk,
            "q_key": qk,
            "count": 0,
            "deceased_count": 0,
            "examples": [],
        })
        entry["count"] += 1
        if not is_living:
            entry["deceased_count"] += 1
        if len(entry["examples"]) < 5 and label_ex not in entry["examples"]:
            entry["examples"].append(label_ex)

    for p in people:
        is_liv = (p["living"] == "Living")
        # 1. Lifetime migration steps (e.g., Bogotá -> Williamsburg -> Hollywood)
        if len(p["places"]) >= 2:
            for i in range(len(p["places"]) - 1):
                add_route(p["places"][i], p["places"][i + 1], p["q_key"], p["display_name"] or p["full_name"], is_liv)
        # 2. Parent -> Child generational migration
        if p["places"]:
            child_first = p["places"][0]
            for parent_id in (p["father_id"], p["mother_id"]):
                if parent_id and parent_id in people_map:
                    par = people_map[parent_id]
                    if par["places"]:
                        par_origin = par["places"][0]
                        if par_origin != child_first:
                            add_route(par_origin, child_first, p["q_key"], f"{par['display_name']} → {p['display_name']}", is_liv)

    migration_routes = sorted(route_agg.values(), key=lambda x: x["count"], reverse=True)

    # Build generations list sorted newest (Gen 4) to oldest (Gen -12)
    gen_counts = {}
    for p in people:
        gen_counts[p["gen"]] = gen_counts.get(p["gen"], 0) + 1
    generations = []
    for gcode, cnt in gen_counts.items():
        gm = GENERATION_META.get(gcode, {"order": -99, "roman": gcode, "label": gcode, "short_label": gcode, "era": ""})
        generations.append({
            "gen_code": gcode,
            "order": gm["order"],
            "roman": gm["roman"],
            "label": gm["label"],
            "short_label": gm["short_label"],
            "era": gm["era"],
            "count": cnt,
        })
    generations.sort(key=lambda x: x["order"], reverse=True)

    # Quadrant summaries
    quad_counts = {}
    for p in people:
        quad_counts[p["q_key"]] = quad_counts.get(p["q_key"], 0) + 1

    dataset = {
        "meta": {
            "title": cfg["site_title"],
            "subtitle": cfg["site_subtitle"],
            "domain": cfg["domain"],
            "contact_email": cfg.get("contact_email", "sirmoe@gmail.com"),
            "github_repo": cfg.get("github_repo", "IamSirMoe/tree-sirmoe-com"),
            "submission_endpoint": cfg.get("submission_endpoint", ""),
            "synced_at": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
            "total_people": len(people),
            "living_count": sum(1 for p in people if p["living"] == "Living"),
            "deceased_count": sum(1 for p in people if p["living"] == "Deceased"),
            "unknown_living_count": sum(1 for p in people if p["living"] not in ("Living", "Deceased")),
            "confirmed_count": sum(1 for p in people if "Candidate" not in p["verification"]),
            "candidate_count": sum(1 for p in people if "Candidate" in p["verification"]),
            "direct_ancestors_count": sum(1 for p in people if p["is_direct_ancestor"]),
            "generations_count": len(generations),
            "sources_count": len(sources),
            "local_docs_count": sum(1 for a in archive_files if a.get("asset_path")),
            "yahrzeits_count": len(yahrzeits),
            "ruled_out_count": len(ruled_out),
            "gaps_count": len(gaps),
            "mapped_places_count": len(migration_places),
            "mapped_people_count": sum(1 for p in people if p["places"]),
            "quadrant_counts": quad_counts,
        },
        "generations": generations,
        "people": people,
        "sources": sources,
        "archive_files": archive_files,
        "chronicles": chronicles,
        "yahrzeits": yahrzeits,
        "ruled_out": ruled_out,
        "gaps": gaps,
        "migration": {
            "places": migration_places,
            "routes": migration_routes,
        },
    }

    OUT_JSON.write_text(json.dumps(dataset, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    size_kb = OUT_JSON.stat().st_size / 1024
    print(f"\nDONE! Wrote {OUT_JSON} ({size_kb:.1f} KB)")
    print(f"  People: {len(people)} | Mapped: {dataset['meta']['mapped_people_count']} across {len(migration_places)} places & {len(migration_routes)} routes")
    print(f"  Sources: {len(sources)} | Local docs: {dataset['meta']['local_docs_count']} | Chronicles: {len(chronicles)}")


if __name__ == "__main__":
    main()
