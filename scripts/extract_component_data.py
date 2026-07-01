#!/usr/bin/env python3
"""Extract the OrcQuest Warpath component list workbook into normalized JSON.

Source:  notes/OrcQuest_-_Full_Component_List_-_English.xlsx
Output:  data/orcquest_components.json

The .xlsx is an OpenXML (zip) workbook. We read it with the stdlib only so this
runs anywhere Python 3 is available -- no pandas/openpyxl dependency. Cell text
comes from xl/sharedStrings.xml; everything is decoded as UTF-8 so accented
names (Heckarr -> Heckaerr, Gold'igger(R), the "..." ellipsis placeholders on
Enchant cards) are preserved correctly.

Re-run after editing the workbook:
    python scripts/extract_component_data.py
"""

import json
import re
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
REL_NS = "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}"

ROOT = Path(__file__).resolve().parent.parent
XLSX = ROOT / "notes" / "OrcQuest_-_Full_Component_List_-_English.xlsx"
OUT = ROOT / "data" / "orcquest_components.json"
# Lookup consumed by generate_asset_manifest.ps1 to tag image assets with their
# canonical expansion / tile geometry when (re)building scripts/asset-manifest.js.
ENRICH_OUT = ROOT / "data" / "manifest_enrichment.json"


def col_index(ref):
    letters = re.match(r"[A-Z]+", ref).group(0)
    n = 0
    for ch in letters:
        n = n * 26 + (ord(ch) - 64)
    return n


def read_workbook(path):
    """Return {sheet_name: [ [cell, ...], ... ]} preserving sheet order."""
    z = zipfile.ZipFile(path)

    shared = []
    if "xl/sharedStrings.xml" in z.namelist():
        root = ET.fromstring(z.read("xl/sharedStrings.xml"))
        for si in root.findall(f"{NS}si"):
            shared.append("".join(t.text or "" for t in si.iter(f"{NS}t")))

    rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
    relmap = {r.get("Id"): r.get("Target") for r in rels}

    wb = ET.fromstring(z.read("xl/workbook.xml"))
    result = {}
    for s in wb.find(f"{NS}sheets"):
        name = s.get("name")
        target = relmap[s.get(f"{REL_NS}id")]
        if not target.startswith("xl/"):
            target = "xl/" + target
        result[name] = read_sheet(z, target, shared)
    return result


def read_sheet(z, target, shared):
    root = ET.fromstring(z.read(target))
    rows = []
    for row in root.iter(f"{NS}row"):
        cells, width = {}, 0
        for c in row.findall(f"{NS}c"):
            ci = col_index(c.get("r"))
            width = max(width, ci)
            t = c.get("t")
            v = c.find(f"{NS}v")
            inline = c.find(f"{NS}is")
            if t == "s" and v is not None:
                val = shared[int(v.text)]
            elif inline is not None:
                val = "".join(x.text or "" for x in inline.iter(f"{NS}t"))
            elif v is not None:
                val = v.text
            else:
                val = ""
            cells[ci] = (val or "").strip()
        rows.append([cells.get(i, "") for i in range(1, width + 1)])
    # drop fully-empty rows
    return [r for r in rows if any(c for c in r)]


def data_rows(rows):
    """Skip the header row and any blank rows."""
    return [r for r in rows[1:] if any(c for c in r)]


def parse_card_function(fn):
    """'Skill Card - Orrus - 20' -> (type, hero/None, tier/craftTier/None)."""
    parts = [p.strip() for p in fn.split(" - ")]
    head = parts[0]
    craft = None
    # Source spells these both "Kraft Card" (corebox) and "Craft Card"
    # (expansions); normalize to one canonical type and capture the ** / *** tier.
    m = re.match(r"(?:Kraft|Craft) Card\s*(\*+)?", head)
    if m:
        card_type = "Kraft Card"
        craft = m.group(1) or None
    else:
        card_type = head
    hero = tier = None
    if card_type == "Skill Card":
        hero = parts[1] if len(parts) > 1 else None
        tier = parts[2] if len(parts) > 2 else None
    elif card_type == "Event Card":
        hero = parts[1] if len(parts) > 1 else None
    return card_type, hero, tier, craft


def parse_tile_size(size):
    m = re.match(r"(\d+)\s*x\s*(\d+)", size)
    return (int(m.group(1)), int(m.group(2))) if m else (None, None)


def build(sheets):
    cards = []
    for code, name, fn, exp, pack in [(r + [""] * 5)[:5] for r in data_rows(sheets["Cards"])]:
        if not code and not name:
            continue  # stray junk row in the source sheet
        ctype, hero, tier, craft = parse_card_function(fn)
        entry = {"code": code, "name": name, "type": ctype, "expansion": exp, "pack": pack}
        if hero:
            entry["hero"] = hero
        if tier:
            entry["tier"] = tier
        if craft:
            entry["craftTier"] = craft
        cards.append(entry)

    character_sheets = []
    for name, fn, exp in [(r + [""] * 3)[:3] for r in data_rows(sheets["Sheets"])]:
        character_sheets.append({
            "name": name,
            "role": fn.replace(" Sheet", "").strip(),  # Boss / Enemy / Hero
            "expansion": exp,
        })

    tokens = []
    for count, name, exp in [(r + [""] * 3)[:3] for r in data_rows(sheets["Tokens"])]:
        tokens.append({
            "count": int(count) if str(count).isdigit() else count,
            "name": name,
            "expansion": exp,
        })

    minis = []
    for mcode, count, name, fn, exp, box in [(r + [""] * 6)[:6] for r in data_rows(sheets["Miniatures"])]:
        minis.append({
            "code": mcode,
            "count": int(count) if str(count).isdigit() else count,
            "name": name,
            "role": fn,
            "expansion": exp,
            "kickstarterBox": box,
        })

    tiles = []
    for code, size, exp in [(r + [""] * 3)[:3] for r in data_rows(sheets["Tiles"])]:
        # The first Tiles row is malformed in the source ("llll"); it is the two
        # faces of physical tile 01 (10x10, Corebox), which the artwork names 01A/01B.
        if code.strip().lower() == "llll":
            code = "01A / 01B"
        cols, rows = parse_tile_size(size)
        sides = [s.strip() for s in code.split("/")] if "/" in code else [code]
        tiles.append({
            "code": code,
            "sides": sides,
            "size": {"raw": size, "cols": cols, "rows": rows},
            "expansion": exp,
        })

    other = []
    for count, name in [(r + [""] * 2)[:2] for r in data_rows(sheets["Other"])]:
        other.append({
            "count": int(count) if str(count).isdigit() else count,
            "name": name,
        })

    return {
        "meta": {
            "game": "OrcQuest Warpath",
            "source": "notes/OrcQuest_-_Full_Component_List_-_English.xlsx",
            "language": "English",
            "note": "Generated by scripts/extract_component_data.py; do not hand-edit.",
            "counts": {
                "cards": len(cards),
                "characterSheets": len(character_sheets),
                "tokenEntries": len(tokens),
                "miniatures": len(minis),
                "tiles": len(tiles),
                "other": len(other),
            },
        },
        "cards": cards,
        "characterSheets": character_sheets,
        "tokens": tokens,
        "miniatures": minis,
        "tiles": tiles,
        "other": other,
    }


def build_enrichment(dataset):
    """Lookup the manifest generator applies to image assets.

    Tiles map losslessly (artwork is code-named 01A/01B... exactly like the Excel
    tile faces), so we key expansion + geometry by face code. Characters do NOT
    map cleanly -- the current art uses placeholder names -- so those are left to
    the hand-maintained scripts/asset_expansion_overrides.json instead of guessed
    here. Expansion order preserves first-appearance order in the workbook.
    """
    expansion_order = []
    for coll in (dataset["tiles"], dataset["characterSheets"], dataset["miniatures"]):
        for row in coll:
            exp = row.get("expansion")
            if exp and exp not in expansion_order:
                expansion_order.append(exp)

    tiles = {}
    for t in dataset["tiles"]:
        for face in t["sides"]:
            face = face.upper().replace(" ", "")
            physical = re.match(r"(\d+)", face)
            tiles[face] = {
                "expansion": t["expansion"],
                "cols": t["size"]["cols"],
                "rows": t["size"]["rows"],
                "physicalTile": physical.group(1) if physical else None,
            }

    return {
        "note": "Generated by scripts/extract_component_data.py; consumed by generate_asset_manifest.ps1.",
        "expansionOrder": expansion_order,
        "tiles": tiles,
    }


def main():
    sheets = read_workbook(XLSX)
    dataset = build(sheets)
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(dataset, indent=2, ensure_ascii=False), encoding="utf-8")
    enrichment = build_enrichment(dataset)
    ENRICH_OUT.write_text(json.dumps(enrichment, indent=2, ensure_ascii=False), encoding="utf-8")
    c = dataset["meta"]["counts"]
    print(f"Wrote {OUT.relative_to(ROOT)}")
    for k, v in c.items():
        print(f"  {k}: {v}")
    print(f"Wrote {ENRICH_OUT.relative_to(ROOT)} "
          f"({len(enrichment['tiles'])} tile faces, {len(enrichment['expansionOrder'])} expansions)")


if __name__ == "__main__":
    main()
