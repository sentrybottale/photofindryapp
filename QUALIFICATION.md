# PhotoFindry 0.3.0-beta.14 / build 152 qualification

Mac build 152 was published on 7 December 2026. Windows keeps 0.3.0-beta.11 / build 149 and Linux keeps 0.3.0-beta.8 / build 142; their receipts are in those releases.

## Changes

- **Household addresses.** A paired helper's saved address can be changed without pairing again. **Change address…** on the library connects to the new address and checks the helper's pinned key; another PhotoFindry computer answering there is refused and nothing is saved, and an address where nothing answers is saved with its reason and checked whenever tagging starts. **Change address…** on a helping computer changes the numeric library address it connects out to. When a saved helper address fails, or a different device now answers there, the library also tries the helper's own outgoing connection with the pinned key, and saves the host it connected from only after a direct pinned connection there succeeds; host names are never changed automatically. The household protocol is unchanged, so build 149 helpers keep working.
- **Face finding memory.** A warm face helper holds about 1.6–2.0 GB of network memory whatever the photo size, against its fixed 2 GiB limit; with build 151, automatic face finding on these camera photos (up to 40 megapixels) reached 2.28 GB after 13 photos and paused every job. The worker now restarts the helper between photos once its memory reaches 1.25 GiB (or cannot be read). Twenty photos analysed by one long-lived helper and by a fresh helper per photo gave identical results (24 faces, every embedding value equal), so saved faces, names and matching are unchanged.
- **Gallery controls.** The pager position is an editable page number; Previous, Next and Refresh no longer switch off for each page of the same list; the order menu sits beside the status tabs and offers only orders that fit the status; originals set aside while tagging runs are explained once in the activity strip, which no longer has its own Jobs button; and **Files** has one source-scoped **Rescan folder** action in place of **Check now**/**Check locations** and **Find new photographs**.

No library migration, retagging or folder review is required.

## Qualification library

From this release, the installed checks run on a small representative library instead of a 93,807-photo copy of a personal library (changed on 7 December 2026). It was built once by the release tooling with the candidate itself: 303 real camera photographs (2.7 to 39.8 megapixels, median 39.6) in two folders (300 and 3), each tagged by Qwen3.5 4B Q4_K_M with its BF16 projector, with the semantic index, camera and location metadata and automatic face finding complete (333 faces). Building it took 96 minutes and it occupies 145 MB; its originals are cloned outside it. Every check below gets a fresh clone of it. Search latency, AI candidate pools and recovery at 93,000-photo scale are therefore not re-measured for this release.

Building it is also the face-finding check: all 303 photos and 333 faces were processed while tagging ran, with no memory pause; the face helper's highest sampled footprint was 1.8 GiB. Run one photo at a time in a fresh helper, the per-photo peak was 1.69–1.70 GiB for all 300 photos in the larger folder.

## Exact candidate checks

The candidate was built and signed from source revision 82a5d75 (rebuilding from it reproduced byte-identical archive and envelope). Every check below ran against those exact signed bytes on an Apple M5 MacBook Pro (32 GiB, macOS 27.2.1).

- **Signed lifecycle:** 17 of 17 checks from the published build 151 to candidate 152.
- **Real removable-volume churn:** 7 of 7, no skips.
- **Source matrix (against the exact package):** 1,639 JavaScript tests with zero failures; 32 were skipped because the fresh release checkout lacked the pinned face sample and grammar validator, and with those inputs present the 6 skips beyond build 151's set all passed against the candidate's own binaries, leaving the same skips as build 151. 262 Python tests (two opt-in skips); every Rust test passed (630 worker tests among them); and the Swift build.

The installed candidate ran the real-core checks on a fresh clone of the qualification library, using Qwen3.5 4B Q4_K_M with its BF16 projector and Qwen3 reranker 0.6B Q8:

| Check | Result |
| --- | --- |
| Ordinary search ("umbrella") | 38 matches; 0.34 s |
| Completed scoped AI (3-photo folder) | 3 candidates, all refined; 9.2 s |
| Real tagging | 1 photograph; 41 observations; 32.4 s |
| Whole-library retrieval to saved scores | 303 candidates; 8.1 s |
| Active Stop | 1.05 s with 125 scores saved |
| Recovery, retained folder-access owner, uninstall | Completed results reopened; 303 photos and all 13 jobs preserved |

The Karate user-journey suite ran against the exact signed package; all 7 scenarios passed with no skips. Source remount (2; 3,000 photos reconnected in 4.13 s while reading 1.4 MB of 225 MB of originals), job control, the library from another Mac, install lifecycle (signed update in 10.2 s) and tagging, search and AI (tagging 36.4 s, ordinary search 39 matches, whole-library AI 303 candidates with Stop in 0.58 s) passed in the first run. The Showcase lens journey's build first measured none of its example photos: the release tooling had built the qualification library in a temporary folder and renamed it, so its saved preview paths still named the temporary folder. With the library back at the folder it was built in, the lens journey passed on the same bytes: the lens built in 22.5 s and a Local AI Search through it kept 303 candidates, 62 of them in the lens.

## Limits

Not tested: an 8 GB Mac, another Mac, macOS 15 or 26, household tagging between two real computers in this release (the Windows PC was not on the network; the address change, the impostor refusal and the relay recovery were checked by integration tests with real helper processes and pinned TLS on this Mac), three or more computers in one household batch, and Windows or Linux as the library (they keep builds 149 and 142). The face helper restart was measured on macOS; Windows and Linux do not receive this release.

## Public delivery

Candidate results do not qualify public downloads. Publication requires fresh anonymous asset and signature verification, the live feed, installed public update/core/Stop/recovery, required source and churn tests, the exact served installer command and both websites. Completion is recorded only after those delivered-byte checks pass.
