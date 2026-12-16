# Crushpoint Live

An offline simulator for campus crowd monitoring. Block an exit, inspect simulated sensor readings, approve a response and compare the result against the same crowd without that response. Layout search and the engineering report use the recorded commands.

All geometry is estimated. The model compares layouts under shared assumptions. It cannot certify a venue, determine safe capacity or predict what a real crowd will do.

## Run locally

Use Node 22 in this worktree. For a fresh checkout with connectivity, run `npm ci` and `npx playwright install chromium --only-shell` once. Playback needs only the built files and a browser; the app makes no external requests.

| Command | Purpose |
| --- | --- |
| `npm run gate` | Unit tests (engine, optimizer, fields, confirmation rule, Woxsen venues) and timed 180 s simulations |
| `npm run verify` | Gate, strict type check, production build, Chromium walkthrough at four viewports, printed PDF, axe-core accessibility audit of every screen, Node replay |
| `npm run check:showcase` | Keyboard, touch, accessibility and simulator handoff in the showcase |
| `npm run a11y` | axe-core WCAG 2.2 A/AA audit of the demo screens and dialogs |
| `npm run demo` | Serve the production build on [127.0.0.1:4173](http://127.0.0.1:4173) |
| `npm run replay -- path/to/crushpoint-run.json --all` | Recompute every exported hash in Node |
| `npm run bench:optimizer` | v1 against v2 on 17 scenarios, with holdout seeds. Add `live`, `woxsen` or `objective=clearance` |
| `npm run bench:monitor` | Rerun the held-out sensor evaluation and refresh the bundled evidence. Rebuild afterward. |
| `npm run bench:graphics` | Measure Plan and Axon at 1080p in Chrome. Set HEADED=1 for the visible GPU run. |
| `npm run bench:engine` | Wall time of full 180 s runs |

Run `npm run build` after source changes. For five rehearsals with a backup video, in PowerShell after building:

```powershell
$env:REHEARSALS = '5'; $env:RECORD = '1'; node checks/browser.mjs; Remove-Item Env:RECORD, Env:REHEARSALS
```

Screenshots, the PDF, the replay JSON, the timing log and the raw recording go to `dist-check`. Run `npm run video:cut` after recording to produce `Crushpoint-backup.webm`. Only the search may be accelerated, with the factor printed on screen. Keep the unedited recording for timing checks.

## Live monitor evidence

The Woxsen benchmark blocks one exit at 10 s on each of 40 held-out seeds (100–139). The monitor detected 160 of 160 simulated blockages with an 8 s median delay and an 8 s 90th percentile. The 40 unblocked baselines produced no false blockage alerts. This experiment does not measure real-world detection rates or cover all blockage times. A door with no previous flow may never trigger the rule.

With Auto enabled, exposure fell in 155 pairs and rose in 5. The median paired changes were −8.91% exposure, −4.45 s to 95% out and −0.35 s to last out. For D3 the median last departure was 2.68 s later. One run without actions and zero with actions were incomplete. The time comparison caps these runs at 180 s. Evidence shows the per-door breakdown.

## Earlier layout-search measurements

These figures describe the pre-Live optimizer build. Use the current logs for demonstration timings.

| Check | Result |
| --- | --- |
| Unit tests | 40 passing, including bit-identical cp-1 physics anchors |
| 180 s at 800 people (Node) | about 0.9–1.5 s |
| Live search, five rehearsals | 7.3–12.8 s, 13 discovery simulations plus 5 paired confirmation seeds |
| Visible updates at 3× (headless Chromium) | 33–38 per second |
| Rehearsals with a confirmed improvement | 3 of 5 (cp-1: 1 of 5), the other two honest negatives |
| Optimizer benchmark, 17 scenarios, congestion | cp-1 confirms 11 (9 hold on holdout seeds), cp-2 live 8 (all 8 hold), cp-2 thorough 7 (all 7 hold, and it discovers 14 of 17) |
| axe-core WCAG 2.2 A/AA, 15 screens and dialogs | 0 violations |
| External requests at runtime | 0 |

On these scenarios cp-2 live finds eight holdout-robust layouts to cp-1's nine, with none of cp-1's two fragile confirmations; the thorough budget discovers the most (14 of 17). cp-1 still confirms more layouts in total because it asks for two fresh seeds rather than five, and it alone confirms one synthetic venue where cp-2's first generation is too small. cp-2 adds a stricter evidence standard, four objectives, explicit constraint modes and measurement-guided proposals. For the Woxsen auditorium under Faster clearance, its confirmed layout held on 5 of 5 holdout seeds.

## Woxsen University

The flagship venue is the Woxsen auditorium at Kamkole. The only published dimension found is a carpet area of about 644 m² (CollegeBatch infrastructure listing), so the envelope is 28 × 23 m = 644 m². Doors, stage, the 624-seat layout and the Infinity-night fixtures (FOH console, two registration desks) are assumptions, labelled as such on every plate. The concert floor uses the same envelope for a standing crowd; the conference hall reflects the reported 100+ seat halls. The site key shows the real campus boundary and NH 65 from OpenStreetMap, embedded offline. OpenStreetMap does not map the auditorium, so no location on campus is claimed. To use surveyed dimensions, open Edit venue, change them, rename the source note and export the JSON.

## Two-minute demonstration

1. **0:00–0:12** Open the Woxsen auditorium. “Six hundred students are leaving. Can a set of simulated counters spot a blocked exit without seeing the door controls?”
2. **0:12–0:25** Choose Ask first, play at 1× and open Sensor readings. At about 10 simulated seconds, block D2. For a repeatable start, open [the 10 s scene](http://127.0.0.1:4173/?scene=doors).
3. **0:25–0:40** Pause at the warning. Show the drop in D2 flow while the other counters keep moving. [The 18 s scene](http://127.0.0.1:4173/?scene=alert) reconstructs the incident on the default seed if needed.
4. **0:40–0:55** Send the steward and announce the nearest exit. Resume at 3×. The announcement changes exit preference immediately. The steward takes 15 simulated seconds to arrive.
5. **0:55–1:15** Open Timelines. Both crowds experienced the blockage. Only the left run received the response. Set 12× and let both finish. Read the exposure, 95% and last-out differences, including any increases.
6. **1:15–1:30** Reset, select Axon and play at 3×. Drag to orbit. Point out the simulated coverage frames and the density contour. Press 0 to fit.
7. **1:30–1:55** Open Evidence. Show the false-alarm count, the five exposure increases and D3’s slower final departure. For a longer session, use Find a better layout and compare a candidate with the original.
8. **1:55–2:00** “This lets us test a response before an event. The model cannot certify the venue.”

Keyboard controls include Space for playback, R for reset, 1–4 for plan layers, P for presentation and Escape to go back. Focus the drawing to use the arrows, plus, minus and 0. The phone preview is read-only. Open [the showcase](http://127.0.0.1:4173/?showcase) for the illustrated walkthrough.

## How it works

The simulation worker samples door counters and density boxes every 20 ticks, including at high playback speeds. Door rates use a five-second window. The detector receives only timestamped readings. In Ask first, approve each recommendation individually. Auto accepts new responses. Off hides alerts and restores the all-open comparison. An already dispatched steward continues unless a manual door command supersedes it. Reset starts a new session.

Timelines uses the same seed and operator commands on both sides. Only the live engine receives the responses. Each applied command enters the replay log at its exact simulation tick. Negative deltas mean less exposure or less time. The 3 and 5 people/m² display contours visualize a smoothed field. The engine computes exposure from local neighbour counts.

**Engine.** 0.25 m grid, per-exit Dijkstra fields, 20 Hz fixed steps, a cell-sorted neighbour index and individual seeded speed, size, delay and entrance familiarity. Seated people wait for row headway, then walk their own row to the nearer aisle. Speed falls with local density by Weidmann's relation. Collisions are constrained independently of steering. Six physics hashes from cp-1 reproduce bit for bit after the cp-2 performance work. The engine accumulates spatial fields on a 0.5 m grid: exposure, occupancy and peak density.

**Search (cp-2).** A deterministic, measurement-guided evolutionary search. The original is simulated and its exposure hotspots located. Single changes are generated from the editable geometry: fixture moves in seven classes (nudges, rotations, wall slots, room corners, beside fixed construction, away from the nearest hotspot, least-used measured space), seat re-layouts with the same seat count, aisle widths, and in mode C wider or new openings. Every proposal must pass geometry, constraint and a 0.9 m accessible-route check before simulation, and near-identical layouts are skipped by fingerprint. The first generation covers every class; later ones combine compatible elites, refine their parameters and re-target the hotspots measured in each elite's own run. Runs certainly worse than the original stop early (exposure never decreases, time only advances). Everything uses seeds derived from the inputs, so the same search repeats exactly.

**Objectives.** Reduce congestion keeps the cp-1 rule: complete, at least 10% less exposure, at most 5% longer to 95% out. Faster clearance: at least 5% sooner last out, 95% out no later, exposure at most 5% higher. Least disruption: the congestion rule with the smallest physical change score. Balanced: 0.5 exposure + 0.3 time to 95% + 0.2 clearance, at least 7% better, nothing more than 5% worse. The trade-off chart draws the non-dominated set.

**Confirmation.** The finalist is re-run with the original on five fresh paired seeds fixed in advance (seed + 1 … seed + 5). It must meet the rule on the discovery seed, on all fresh seeds but one and on the seed average, and must never be worse than the original on any seed. If p is the chance of passing one fresh seed, cp-1 accepted with p² and cp-2 with 5p⁴(1 − p) + p⁵, lower for every p below 0.65, so marginal layouts are rejected more often. Six seeds describe variation; they are not a significance test.

**Difference map.** Proposal minus original exposure on the shared 0.5 m grid, in person-seconds per m², from the completed runs or up to the current playback time. Hatching marks cells whose geometry differs.

## Answers for engineering judges

- *Is the improvement real or seed luck?* The winner met the rule on paired seeds chosen before the search, then on five more holdout seeds in the benchmark. The Evidence plate shows the per-seed distribution.
- *Did you tune the demo?* No candidate coordinates are hardcoded. Proposals come from geometry and measured fields. The benchmark includes procedurally generated venues the optimizer was never tuned on, and the Woxsen geometry was set before any search ran.
- *Why does the congestion objective often fail for Woxsen?* 624 seats in 644 m² leaves no room to re-lay seats with the same count, and moving the furniture barely changes queues at the doors. The search reports this rather than hiding it.
- *Why not machine learning?* Every recommendation is a simulated, replayable experiment. A learned surrogate would add error without explanation.
- *How fast?* About 1 s per 180 s run at 800 people in Node; live search 7–13 s on this laptop; 33–38 visible simulation updates per second at 3× in headless Chromium.
- *Did the new optimizer beat the old one?* On reliability, yes: every cp-2 confirmation held on unseen seeds, while two of cp-1's eleven did not. On count, no: cp-1 has nine robust confirmations to cp-2 live's eight, because the live budget is sized to finish within 15 s on this laptop. The Evidence plate prints those numbers rather than a headline.
- *What would make it a safety tool?* Surveyed geometry, calibrated pre-movement times, validation against observed evacuations and professional review. None of these has been done.

Check the organisers' rules on pre-event preparation and disclose the development history accurately.
