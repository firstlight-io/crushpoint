# Crushpoint

**Real-time crowd-safety monitoring, evacuation simulation, and computational venue design for crowded campus spaces.**

Crushpoint models individual pedestrian movement in a venue, monitors live egress through a simulated doorway and zone sensor network, reacts to exit blockages and crowd-pressure buildup with alerts and corrective actions, and searches for safer room layouts under explicit physical constraints. Everything runs locally and deterministically in the browser using Web Workers with zero external runtime requests.

---

## Hackathon Alignment — SolvEx Theme 08 (IoT & Smart Infrastructure)

> **Theme 08:** *Campuses and homes lack visibility into energy, water and safety. Build a physical or simulated monitor that reacts to sensor data with actions or alerts.*

Crushpoint directly addresses **campus crowd safety** for large auditoriums and lecture halls (modeled on the Woxsen University auditorium):

1. **Simulated Sensor Network (`src/monitor.ts`):** Derived automatically from venue geometry—doorway beam people-counters (`C-D1`–`C-D4`, rolling 5 s people/min) and zone/aisle-mouth density sensors (`A-D1`–`A-D4`, `S-1`–`S-4`, people/m² with deterministic ±8% sensor noise).
2. **Sensor-Only Safety Monitor:** The monitor reads **only** the sampled sensor stream and never accesses simulator ground truth (such as internal door-closed flags or exact headcount). It raises severity-graded alerts with plain-English numerical evidence for:
   - **Blocked exits** (sudden flow collapse while nearby crowd remains and other exits are still flowing)
   - **Crowd pressure** (Fruin Level-of-Service E at `≥ 4.0 people/m²` and Level-of-Service F at `≥ 5.5 people/m²`)
   - **Exit flow imbalance** (single exit carrying `> 55%` of outflow while an open alternative has low approach density)
3. **Actions & Counterfactual Proof:** Alerts offer one-click or autonomous responses—**Dispatch steward to clear blocked exit** (15 s simulated response delay) and **Announce nearest exit / reroute signage** (disabling main-entrance familiarity bias)—and run a matched **Without-Monitor counterfactual** side by side on the exact same crowd seed to measure the real impact on density exposure, time to 95% out, and final clearance.
4. **Preventive Layout Optimization:** Beyond real-time response, Crushpoint uses a deterministic multi-generation evolutionary search across paired confirmation seeds to discover lower-congestion seating and fixture layouts without reducing attendance or altering the building footprint.

---

## Views & Routes

- **`/?showcase`** — Interactive landing page with live bottleneck passage simulation, auditorium overview, held-out monitor evaluation results, and direct entry into live scenarios.
- **`/`** (or **`/?scene=ready`**) — Live safety monitor & simulator (`A-101 Plan` 2D architectural drawing + `A-103` cutaway 3D axonometric view, interactive door blocking, live sensor overlays, and side-by-side counterfactual timelines).
- **`/?scene=alert`** — Jumps directly into an active exit-blockage alert ready for operator response.

---

## Measured Verification & Evaluation

All numbers come from reproducible local runs (never hand-tuned on evaluation seeds):

| Check | Measured Result |
|---|---|
| Unit & physics tests (`npx vitest run`) | **51 passing** (includes bit-identical physics replay anchors & `< 1 ms` monitor overhead at 2,000 people) |
| Held-out blocked-exit detection (`seeds 100–139`, 160 runs across `D1`–`D4`) | **160 / 160 (100.0%)**, median **8 s**, p90 **8 s** |
| False blocked alarms on unblocked baselines (`seeds 100–139`, 40 runs) | **0 / 40 runs** (0 false alarms) |
| Paired monitor action impact (`seeds 100–139`, 160 pairs) | **155 / 160** improved exposure, median **−8.91%** exposure, **−4.45 s** to 95% out, **−0.35 s** final clearance (`D3` clearance traded off at `+2.68 s`) |
| Main-thread sensor sampling + monitor latency (`n = 2,000`) | **0.27 ms / sample** |
| Accessibility (`npm run a11y`, axe-core WCAG 2.2 A/AA) | **0 violations** |
| External network requests at runtime | **0** (100% offline-capable) |

---

## Quick Start

Requires **Node.js 22+**:

```bash
npm ci
npm run build
npm run demo
```

Then open:
- **Landing page:** `http://127.0.0.1:4173/?showcase`
- **Live simulator:** `http://127.0.0.1:4173/`

### Useful Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start Vite development server |
| `npm run build` | Strict TypeScript type check (`tsc --noEmit`) + production Vite bundle |
| `npm run demo` | Serve production build locally on `http://127.0.0.1:4173` |
| `npm test` | Run full Vitest suite (`vitest run`) |
| `npm run verify` | Full verification gate: unit tests, benchmark, build, Chromium walkthrough, PDF report, axe-core audit, and replay check |
| `npx tsx checks/monitor-eval.ts` | Re-run the 160-pair held-out sensor monitor evaluation |

---

## Architecture

- **`src/engine.ts` & `src/navigation.ts`** — Deterministic 20 Hz pedestrian engine on a 0.25 m navigation grid with per-exit Dijkstra fields, Weidmann density-speed response, spatial exposure/occupancy fields, and cryptographic `stateHash()` replay verification.
- **`src/monitor.ts`** — Pure, DOM-free sensor layout generator (`sensorLayout`), deterministic noisy sensor sampler (`SensorBus`), and rule-based safety monitor (`Monitor`).
- **`src/optimizer.ts` & `src/analysis.ts`** — Measurement-guided evolutionary layout search, constraint validators, Pareto trade-off frontier, and multi-seed paired confirmation.
- **`src/render.tsx` & `src/axon.tsx`** — 2D architectural plan canvas renderer and lazy-loaded Three.js orthographic cutaway 3D view.
- **`src/showcase/`** — Editorial landing page (`Showcase.tsx`, interactive `Passage.tsx`, and `Playbook.tsx`).
- **`src/worker.ts` & `src/runtime.ts`** — Dedicated Web Worker pool keeping the UI responsive during live playback and layout search.

---

## Scope & Assumptions

Woxsen auditorium geometry (`28 × 23 m = 644 m²`) is estimated from published carpet area and campus data, with assumptions labelled on every drawing plate. Outputs are comparative simulation results under shared assumptions; they do not certify a venue, establish legal safe capacity, or predict exact real-world evacuation times.
