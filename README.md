# tree.sirmoe.com — Moe & Blima Family Genealogy Atlas

Live, searchable, clickable family genealogy archive spanning 16 generations for Daniel, Sara & Ariel Friedman.

## Features
- **Interactive Family Tree:** Pan, zoom, filter by lineage/generation, and trace direct ancestors & descendants of any family member.
- **Generational Atlas & Sortable Directory:** Browse all 509+ documented family members with Hebrew/Yiddish names, vital dates, locations, and verification badges.
- **Clickable Person Dossiers & Deep Links:** Share any relative directly via `https://tree.sirmoe.com/#person/FAM-001`.
- **Stories & Quadrant Chronicles:** Full narrative essays from all 4 Quadrant Google Docs with clickable `FAM-xxx` cross-links stitched directly into every person's dossier.
- **Archival Document Lightbox:** Zoomable scans (census records, Ellis Island manifests, Yad Vashem testimonies, marriage certificates), PDFs, and exported transcripts with zero Google login walls.
- **Interactive "Where We Lived & Traveled" Geographic Atlas (`#map` / `atlas.sirmoe.com`):** Explore 59+ geocoded ancestral shtetls, childhood blocks (Boro Park, Williamsburg, Miami Beach 33140, Hollywood FL), and family travels with 184 multi-generational migration arcs, a 16-generation animated timeline scrubber, linked historical archival photos per city, and a coordinate-picker for pinning new trips.
- **Digital Time Capsules & "Open When..." Letters (`#capsules` / `capsules.sirmoe.com`):** Permanent digital heirlooms for Daniel, Sara, and Ariel featuring yearly birthday letters, funny quotes by age, browser voice recordings, and date-locked / milestone-locked envelopes (18th Birthday, Bar/Bat Mitzvah, Wedding Day) with live countdowns and Parent Preview mode.
- **Living-Person Privacy Shield:** One-click header toggle (or shareable `?privacy=1` link) that masks birth dates, locations, stories, personal records, and children's Time Capsules for external sharing while keeping all 278 historical ancestors fully open.
- **Submit a Story / Correction Form:** Accessible from the top bar and inside every person's dossier — sends pre-formatted family stories or fixes via Email, WhatsApp/Text clipboard copy, GitHub Issue, or an optional `submission_endpoint` in `data/config.json`.
- **Yahrzeits & Research Hub:** Unified Yahrzeit calendar, Open Research Gaps, and Ruled-Out Records.

## How to Update the Website (Option A Workflow)

1. Edit your **Master Family Tree & Genealogy Hub** Google Sheet, update any **Quadrant Narrative Doc**, or drop new archival scans into **02 — Primary Sources** on Google Drive.
2. To add permanent **Time Capsule** letters/quotes/voice memos or **Where We Lived & Traveled** pins:
   - Use the in-app **+ Add to Capsule** / **+ Pin Place / Trip** buttons and click **Export**, then replace `data/capsules.json` or `data/places_stories.json` (or edit those JSON files directly).
   - Drop any MP3/M4A voice recordings into `assets/capsules/` and reference them in `data/capsules.json`.
3. Run the sync script when updating Drive genealogy data:
   ```bash
   python3 scripts/sync_from_drive.py
   ```
   *(Tip: pass `--skip-media` for a 5-second update when only editing text in the Sheet/Docs.)*
4. Commit and push to `main`:
   ```bash
   git add -A
   git commit -m "Sync genealogy, atlas, and capsule updates"
   git push
   ```
5. GitHub Actions automatically deploys the updated site to **https://tree.sirmoe.com** within ~30 seconds.

## GoDaddy DNS & Optional Subdomains

Primary DNS record for `tree.sirmoe.com` (HTTPS enforced via Let's Encrypt on GitHub Pages):

| Type  | Name   | Value                | TTL     |
|-------|--------|----------------------|---------|
| CNAME | `tree` | `iamsirmoe.github.io` | Default |

Optional GoDaddy **Subdomain Forwarding** (301/302 redirect) to give each experience its own memorable address:

| Subdomain | Forwards To |
|---|---|
| `atlas.sirmoe.com` | `https://tree.sirmoe.com/#map` |
| `capsules.sirmoe.com` | `https://tree.sirmoe.com/#capsules` |
| `daniel.sirmoe.com` | `https://tree.sirmoe.com/#capsules/daniel` |
| `sara.sirmoe.com` | `https://tree.sirmoe.com/#capsules/sara` |
| `ariel.sirmoe.com` | `https://tree.sirmoe.com/#capsules/ariel` |

