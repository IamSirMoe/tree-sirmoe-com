#!/usr/bin/env python3
"""
apply_delta.py — Reconcile and verify a structured genealogy delta JSON
against assets/data/genealogy.json (after sync_from_drive.py).

Ensures:
  1. All peopleAdded and peopleUpdated records match the delta's canonical fields
     and maintain reciprocal parent/child & spouse links.
  2. All yahrzeitsDelta entries (UPDATED / ADDED) are present and synced onto their
     associated person's hebrew_yahrzeit and resting_place.
  3. All primarySourcesAdded entries are present, linked to their associated people,
     and matched by archiveFilenames to locally synced assets/docs/ files.
  4. All researchGapsAdded entries are present and linked onto their people.
  5. Meta KPIs accurately reflect the reconciled dataset.
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_JSON = ROOT / "assets" / "data" / "genealogy.json"

QUADRANT_KEY_MAP = {
    "Core Household": "core",
    "Moe Paternal — Friedman & Goldman": "moe_paternal",
    "Moe Maternal — Lieberman, Angerman & Braun": "moe_maternal",
    "Blima Paternal — Weinschneider, Weingarten & Meyers": "blima_paternal",
    "Blima Maternal — Yablonovich & Feldman": "blima_maternal",
}


def parse_fam_ids(raw):
    if not raw:
        return []
    out = []
    for m in re.finditer(r"FAM-(\d+)", str(raw)):
        fid = f"FAM-{int(m.group(1)):03d}"
        if fid not in out:
            out.append(fid)
    return out


def clean_val(v):
    if v is None:
        return ""
    s = str(v).strip()
    return "" if s == "—" else s


def main():
    if len(sys.argv) < 2:
        print("Usage: python3 scripts/apply_delta.py <path-to-delta.json>")
        sys.exit(1)

    delta_path = Path(sys.argv[1])
    delta = json.loads(delta_path.read_text(encoding="utf-8"))
    data = json.loads(DATA_JSON.read_text(encoding="utf-8"))

    people_by_id = {p["id"]: p for p in data["people"]}
    sources_by_id = {s["id"]: s for s in data["sources"]}
    yahrzeits_by_id = {y["id"]: y for y in data["yahrzeits"]}
    gaps_by_id = {g["id"]: g for g in data["gaps"]}
    archive_by_name = {af["name"].lower(): af for af in data.get("archive_files", [])}
    gen_order_map = {g["gen_code"]: g["order"] for g in data["generations"]}

    # 1. Upsert peopleAdded + peopleUpdated
    added_cnt = 0
    updated_cnt = 0
    for rec in delta.get("peopleAdded", []) + delta.get("peopleUpdated", []):
        pid = rec["personId"]
        is_new = pid not in people_by_id
        q_key = QUADRANT_KEY_MAP.get(rec.get("quadrant", ""), "blima_maternal")
        gen = rec.get("generation", "")
        spouses = rec.get("spouseIdsArray") or parse_fam_ids(rec.get("spousePartnerIds", ""))
        father_id = clean_val(rec.get("fatherId"))
        mother_id = clean_val(rec.get("motherId"))

        if is_new:
            p = {
                "id": pid,
                "quadrant": rec.get("quadrant", ""),
                "q_key": q_key,
                "gen": gen,
                "gen_order": gen_order_map.get(gen, 0),
                "branch": rec.get("branch", ""),
                "full_name": rec.get("fullName", ""),
                "display_name": rec.get("artDisplayName") or rec.get("fullName", ""),
                "hebrew_name": clean_val(rec.get("hebrewYiddishName")),
                "birth_surname": rec.get("birthSurname", ""),
                "relationship": rec.get("relationshipToChildren", ""),
                "father_id": father_id,
                "mother_id": mother_id,
                "spouse_ids": spouses,
                "children_ids": [],
                "birth": clean_val(rec.get("birthDateEst")),
                "passing": clean_val(rec.get("passingYahrzeit")),
                "location": clean_val(rec.get("locationOriginNotes")),
                "living": rec.get("livingStatus", "Unknown"),
                "verification": rec.get("verificationStatus", ""),
                "art_tier": rec.get("artTier", ""),
                "life_archive_id": clean_val(rec.get("lifeArchiveId")),
                "legacy_mfd_id": clean_val(rec.get("legacyMfdId")),
                "is_root": False,
                "is_direct_ancestor": False,
                "bio": "",
                "stories": [],
                "resting_place": "",
                "hebrew_yahrzeit": "",
                "source_ids": [],
                "gap_ids": [],
                "tags": [],
                "places": ["mexico_city"],
            }
            data["people"].append(p)
            people_by_id[pid] = p
            added_cnt += 1
        else:
            p = people_by_id[pid]
            p["quadrant"] = rec.get("quadrant", p["quadrant"])
            p["q_key"] = q_key
            p["gen"] = gen or p["gen"]
            p["gen_order"] = gen_order_map.get(p["gen"], p["gen_order"])
            p["branch"] = rec.get("branch", p["branch"])
            p["full_name"] = rec.get("fullName", p["full_name"])
            p["display_name"] = rec.get("artDisplayName") or p["display_name"]
            p["hebrew_name"] = clean_val(rec.get("hebrewYiddishName"))
            p["birth_surname"] = rec.get("birthSurname", p["birth_surname"])
            p["relationship"] = rec.get("relationshipToChildren", p["relationship"])
            if father_id:
                p["father_id"] = father_id
            if mother_id:
                p["mother_id"] = mother_id
            if spouses:
                p["spouse_ids"] = spouses
            if rec.get("birthDateEst") is not None:
                p["birth"] = clean_val(rec.get("birthDateEst"))
            if rec.get("passingYahrzeit") is not None:
                p["passing"] = clean_val(rec.get("passingYahrzeit"))
            if rec.get("locationOriginNotes"):
                p["location"] = clean_val(rec.get("locationOriginNotes"))
            p["living"] = rec.get("livingStatus", p["living"])
            p["verification"] = rec.get("verificationStatus", p["verification"])
            p["art_tier"] = rec.get("artTier", p["art_tier"])
            if clean_val(rec.get("lifeArchiveId")):
                p["life_archive_id"] = clean_val(rec.get("lifeArchiveId"))
            updated_cnt += 1

        # Keep bio rich for newly added or enriched people if empty
        if not p.get("bio"):
            p["bio"] = p.get("location", "")

    # Rebuild reciprocal children_ids & spouse_ids cleanly
    for p in data["people"]:
        p["children_ids"] = []
    for p in data["people"]:
        for par_id in (p.get("father_id"), p.get("mother_id")):
            if par_id and par_id in people_by_id:
                if p["id"] not in people_by_id[par_id]["children_ids"]:
                    people_by_id[par_id]["children_ids"].append(p["id"])
        for sp_id in p.get("spouse_ids", []):
            if sp_id in people_by_id:
                if p["id"] not in people_by_id[sp_id]["spouse_ids"]:
                    people_by_id[sp_id]["spouse_ids"].append(p["id"])

    # 2. Upsert yahrzeitsDelta
    for yrec in delta.get("yahrzeitsDelta", []):
        yid = yrec["recordId"]
        pid = yrec.get("personId", "")
        entry = {
            "id": yid,
            "person_id": pid,
            "full_name": yrec.get("fullName", ""),
            "hebrew_name": yrec.get("hebrewName", ""),
            "gregorian_passing": yrec.get("gregorianDateOfPassing", ""),
            "hebrew_yahrzeit": yrec.get("hebrewYahrzeit", ""),
            "english_date": yrec.get("nextUpcomingCivilDate", ""),
            "branch": yrec.get("relationshipBranch", ""),
            "resting_place": yrec.get("restingPlaceCemetery", ""),
            "citation": yrec.get("sourceCitation", ""),
            "notes": yrec.get("notes", ""),
        }
        if yid in yahrzeits_by_id:
            yahrzeits_by_id[yid].update(entry)
        else:
            data["yahrzeits"].append(entry)
            yahrzeits_by_id[yid] = entry

        if pid in people_by_id:
            people_by_id[pid]["hebrew_yahrzeit"] = entry["hebrew_yahrzeit"]
            people_by_id[pid]["resting_place"] = entry["resting_place"]

    # 3. Upsert primarySourcesAdded & match local synced assets by archiveFilenames
    for srec in delta.get("primarySourcesAdded", []):
        sid = srec["sourceId"]
        pids = parse_fam_ids(srec.get("associatedPersonIds", ""))
        existing = sources_by_id.get(sid)
        if not existing:
            existing = {
                "id": sid,
                "person_ids": pids,
                "names": srec.get("fullNames", ""),
                "type": srec.get("sourceType", ""),
                "title": srec.get("documentTitle", ""),
                "repo": srec.get("repositoryArchive", ""),
                "date": srec.get("recordDate", ""),
                "raw_citation": ", ".join(srec.get("archiveFilenames", [])),
                "drive_ids": [],
                "external_urls": [],
                "summary": srec.get("evidenceSummary", ""),
                "confidence": srec.get("verificationConfidence", ""),
                "assets": [],
            }
            data["sources"].append(existing)
            sources_by_id[sid] = existing
        else:
            existing["person_ids"] = sorted(set(existing.get("person_ids", [])) | set(pids))
            existing["title"] = srec.get("documentTitle", existing["title"])
            existing["summary"] = srec.get("evidenceSummary", existing["summary"])
            existing["confidence"] = srec.get("verificationConfidence", existing["confidence"])

        # Wire local assets from archive_files matching archiveFilenames only if not already linked via Drive URL
        if not existing.get("assets"):
            existing_asset_ids = set()
            for fname in srec.get("archiveFilenames", []):
                af = archive_by_name.get(fname.lower())
                if af and af["drive_id"] not in existing_asset_ids:
                    existing["assets"].append({
                        "drive_id": af["drive_id"],
                        "name": af["name"],
                        "asset_type": af["asset_type"],
                        "asset_path": af["asset_path"],
                        "thumb_path": af["thumb_path"],
                        "drive_url": af["drive_url"],
                    })
                    existing_asset_ids.add(af["drive_id"])
                    if sid not in af.get("source_ids", []):
                        af.setdefault("source_ids", []).append(sid)
                    for pid in pids:
                        if pid not in af.get("person_ids", []):
                            af.setdefault("person_ids", []).append(pid)

        # Ensure linked on every associated person
        for pid in pids:
            if pid in people_by_id and sid not in people_by_id[pid]["source_ids"]:
                people_by_id[pid]["source_ids"].append(sid)

    # 4. Upsert researchGapsAdded
    for grec in delta.get("researchGapsAdded", []):
        gid = grec["gapId"]
        pids = parse_fam_ids(grec.get("associatedPersonIds", ""))
        entry = {
            "id": gid,
            "person_ids": pids,
            "full_name": grec.get("fullName", ""),
            "quadrant": grec.get("quadrantBranch", ""),
            "q_key": QUADRANT_KEY_MAP.get(grec.get("quadrantBranch", ""), "blima_maternal"),
            "question": grec.get("researchQuestionObjective", ""),
            "archives": grec.get("targetArchivesRepositories", ""),
            "priority": grec.get("priority", "Medium"),
            "status": grec.get("status", "Open"),
            "researcher": grec.get("assignedResearcher", ""),
            "notes": grec.get("notes", ""),
        }
        if gid in gaps_by_id:
            gaps_by_id[gid].update(entry)
        else:
            data["gaps"].append(entry)
            gaps_by_id[gid] = entry
        for pid in pids:
            if pid in people_by_id and gid not in people_by_id[pid]["gap_ids"]:
                people_by_id[pid]["gap_ids"].append(gid)

    # 5. Recompute counts & KPIs cleanly
    gen_counts = {}
    quad_counts = {}
    for p in data["people"]:
        gen_counts[p["gen"]] = gen_counts.get(p["gen"], 0) + 1
        quad_counts[p["q_key"]] = quad_counts.get(p["q_key"], 0) + 1
    for g in data["generations"]:
        g["count"] = gen_counts.get(g["gen_code"], 0)

    m = data["meta"]
    m["total_people"] = len(data["people"])
    m["living_count"] = sum(1 for p in data["people"] if p["living"] == "Living")
    m["deceased_count"] = sum(1 for p in data["people"] if p["living"] == "Deceased")
    m["unknown_living_count"] = sum(1 for p in data["people"] if p["living"] not in ("Living", "Deceased"))
    m["confirmed_count"] = sum(1 for p in data["people"] if "Candidate" not in (p.get("verification") or ""))
    m["candidate_count"] = sum(1 for p in data["people"] if "Candidate" in (p.get("verification") or ""))
    m["sources_count"] = len(data["sources"])
    m["yahrzeits_count"] = len(data["yahrzeits"])
    m["ruled_out_count"] = len(data["ruled_out"])
    m["gaps_count"] = len(data["gaps"])
    m["quadrant_counts"] = quad_counts

    DATA_JSON.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    print(f"Reconciled delta: +{added_cnt} people added, {updated_cnt} people updated")
    print("Actual KPIs vs Delta Target:")
    hm = delta["meta"]["hubMetrics"]
    checks = [
        ("total_people", m["total_people"], hm["totalDocumentedPeople"]),
        ("confirmed_count", m["confirmed_count"], hm["confirmedOrPrimaryVerified"]),
        ("candidate_count", m["candidate_count"], hm["candidatesToVerify"]),
        ("yahrzeits_count", m["yahrzeits_count"], hm["unifiedYahrzeitsTracked"]),
        ("sources_count", m["sources_count"], hm["primarySourcesArchived"]),
        ("ruled_out_count", m["ruled_out_count"], hm["ruledOutRecords"]),
        ("gaps_count", m["gaps_count"], hm["openResearchGaps"]),
    ]
    for label, actual, target in checks:
        mark = "OK" if actual == target else "DIFF"
        print(f"  [{mark}] {label}: actual={actual}, target={target}")
    print("SRC-159 assets:", len(sources_by_id.get("SRC-159", {}).get("assets", [])))
    print("SRC-160 assets:", len(sources_by_id.get("SRC-160", {}).get("assets", [])))


if __name__ == "__main__":
    main()
