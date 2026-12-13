# tree.sirmoe.com — Moe & Blima Family Genealogy Atlas

Live, searchable, clickable family genealogy archive spanning 16 generations for Daniel, Sara & Ariel Friedman.

## Features
- **Interactive Family Tree:** Pan, zoom, filter by lineage/generation, and trace direct ancestors & descendants of any family member.
- **Generational Atlas & Sortable Directory:** Browse all 509+ documented family members with Hebrew/Yiddish names, vital dates, locations, and verification badges.
- **Clickable Person Dossiers & Deep Links:** Share any relative directly via `https://tree.sirmoe.com/#person/FAM-001`.
- **Stories & Quadrant Chronicles:** Full narrative essays from all 4 Quadrant Google Docs with clickable `FAM-xxx` cross-links stitched directly into every person's dossier.
- **Archival Document Lightbox:** Zoomable scans (census records, Ellis Island manifests, Yad Vashem testimonies, marriage certificates), PDFs, and exported transcripts with zero Google login walls.
- **Interactive Migration Map:** Explore 59 geocoded ancestral shtetls, cities, and modern family hubs with 184 multi-generational migration arcs and clickable resident lists.
- **Living-Person Privacy Shield:** One-click header toggle (or shareable `?privacy=1` link) that masks birth dates, locations, stories, and records for living relatives while keeping all 278 historical ancestors fully open.
- **Submit a Story / Correction Form:** Accessible from the top bar and inside every person's dossier — sends pre-formatted family stories or fixes via Email, WhatsApp/Text clipboard copy, GitHub Issue, or an optional `submission_endpoint` in `data/config.json`.
- **Yahrzeits & Research Hub:** Unified Yahrzeit calendar, Open Research Gaps, and Ruled-Out Records.

## How to Update the Website (Option A Workflow)

1. Edit your **Master Family Tree & Genealogy Hub** Google Sheet, update any **Quadrant Narrative Doc**, or drop new archival scans into **02 — Primary Sources** on Google Drive.
2. Run the sync script to pull the latest data & optimize any new images:
   ```bash
   python3 scripts/sync_from_drive.py
   ```
   *(Tip: pass `--skip-media` for a 5-second update when only editing text in the Sheet/Docs.)*
3. Commit and push to `main`:
   ```bash
   git add -A
   git commit -m "Sync genealogy updates from Google Drive"
   git push
   ```
4. GitHub Actions automatically deploys the updated site to **https://tree.sirmoe.com** within ~30 seconds.

## GoDaddy DNS Setup for `tree.sirmoe.com`

In your GoDaddy DNS Management panel for `sirmoe.com`, add a single **CNAME** record:

| Type  | Name   | Value                | TTL     |
|-------|--------|----------------------|---------|
| CNAME | `tree` | `iamsirmoe.github.io` | Default |

Then in GitHub → **Settings → Pages**:
- Set **Source** to **GitHub Actions**
- Confirm **Custom domain** is `tree.sirmoe.com`
- Check **Enforce HTTPS** once DNS propagates (~5–15 minutes)
