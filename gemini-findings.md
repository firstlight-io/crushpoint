# Gemini Findings — Crushpoint Live Monitor Audit

Read-only review of `src/monitor.ts` and `checks/monitor-eval.ts` plus expanded unit/integration tests in `src/monitor.test.ts`. No production files or `dist-check/monitor-eval.json` were modified during this follow-up.

---

## 1. Test Results (`src/monitor.test.ts`)

Command: `npx vitest run --reporter=verbose src/monitor.test.ts`

- **Result:** **11 passed (11)** across 1 test file in `23.12 s` (`tests: 14.68 s`). Zero monitor test failures.
- **Type check note:** `npx tsc --noEmit` reported **0 errors** in `src/monitor.ts`, `src/monitor.test.ts`, and `checks/monitor-eval.ts`, and 1 unrelated in-progress error outside our scope (`src/main.tsx(10,10): error TS2307: Cannot find module './showcase/Showcase'`).

| Test case | Status | Measured time |
|---|---|---:|
| `sensorLayout(woxsen)` returns 12 unique in-room sensors + all presets valid | PASS | 90 ms |
| Sensor-only contract (hand-built `Readings`, no `Engine`/`Snapshot`, D2 blocked ≤ 5 readings) | PASS | 18 ms |
| Crush warning at Fruin LoS E (`≥ 4.0`) + escalation to critical at LoS F (`≥ 5.5`) | PASS | 11 ms |
| `SensorBus` determinism (identical readings across two instances, same-second returns `null`) | PASS | 1754 ms |
| Integration: D2 blocked at `10 s` (`tick 200`) on default `base(woxsen)` (`seed 41821`) detected ≤ `8 s` | PASS | 603 ms |
| No-blockage counterexamples: `base(woxsen)` (`41821`) and seeds `1, 2, 3` raise 0 blocked alerts | PASS | 6864 ms |
| Applying alert actions replays to bit-identical `stateHash()` | PASS | 2805 ms |
| Performance: `sample() + update()` `< 1 ms` per second at `n = 2,000` | PASS | 51 ms |
| **New:** Recovery after reopening D2 at `25 s` on `base(woxsen)` clears `blocked-D2` cleanly | PASS | 641 ms |
| **New:** Synthetic second blockage after recovery re-raises `blocked-D2` with fresh `since` (`16 > 7`) | PASS | 6 ms |
| **New:** Custom 5-door venue (`n = 420`): 5 counters + 5 approach boxes, 0 baseline false alarms, `D5` blocked at `10 s` detected ≤ `8 s` | PASS | 1814 ms |

---

## 2. Measured Timings

- **Main-thread `SensorBus.sample() + Monitor.update()` micro-benchmark** (500 steady-state samples after 20-sample warmup on `woxsen`, 12 sensors):
  - `n = 600` people: **`0.2052 ms` / sample** (`102.6 ms` total)
  - `n = 2,000` people: **`0.2696 ms` / sample** (`134.8 ms` total) — ~3.7× under the `1.0 ms` budget.
- **Held-out evaluation (`dist-check/monitor-eval.json`, untouched, `seeds 100–139`):**
  - Elapsed: `273.1 s`
  - Blocked detection: `160 / 160` (`100%`), median `8 s`, p90 `8 s` (`40/40` on each of `D1–D4`)
  - Baseline (`40` runs): `0` false blocked alarms (`0` runs), `0` runs with crush alert
  - Paired effect (`160` pairs): `155` improved exposure, `5` worse, median exposure `-8.91%`, `t95` `-4.45 s`, `end` `-0.35 s` (`D3` end `+2.68 s`)

---

## 3. Read-Only Audit Findings (Left for Integration Review)

### F1. Stale `blocked` alert persists after evacuation completes (`src/monitor.ts:608-611`)
- **Behavior:** `blockedSince[i]` only clears when `this.clearStreak[i] >= BLOCKED_CLEAR_HOLD_S` (`v >= 10 ppm` for `3 s`). If a blocked exit is never reopened and the venue finishes evacuating through the other exits, the `blocked` alert stays active indefinitely on an empty hall (`About 0 people still inside`, all counters `0`).
- **Reproduction:** Run `base(woxsen)` with `{ door: 1, closed: true }` at `tick = 200` and no steward action until `e.left === 0`, then feed 5 more idle readings (`values = all 0`). `blocked-D2` remains in the returned `Alert[]`.
- **Suggested fix:** Also clear `blockedSince[i]` if `estInside <= capacity * 0.02` and all counters read `0` for `≥ 5 s`.

### F2. `imbalance` alerts flap / repeat with changing `since` timestamps (`src/monitor.ts:739-767`)
- **Behavior:** `imbalance` has no hysteresis or hold/clear streak: whenever dominant share crosses `0.55` or an alternative exit's noisy approach density oscillates across `1.0` (`±8%` sensor noise), `imbalanceSince` is deleted on a single dip and recreated on the next second with a new `since`.
- **Reproduction (measured across all 6 built-in presets, unblocked):**
  - `Woxsen auditorium`: `imbalance-D1@49`, `imbalance-D1@63` (2 separate raises)
  - `Woxsen conference hall`: `imbalance-D1@8`, `imbalance-D1@13` (2 raises)
  - `Campus auditorium`: `imbalance-D2@8`, `imbalance-D1@45`, `imbalance-D1@58` (3 raises)
  - `Lecture hall`: `imbalance-D2@11`, `imbalance-D1@21`, `imbalance-D1@28`, `imbalance-D1@30` (4 raises; flaps at `28 s` / `30 s`)
  - *(Baseline `blocked` false positives across all 6 built-in presets: **0** on every preset — `Woxsen auditorium`, `Woxsen concert floor`, `Woxsen conference hall`, `Campus auditorium`, `Festival hall`, `Lecture hall`.)*
- **Suggested fix:** Require 3 consecutive seconds above `0.55` to raise `imbalance` and 3 consecutive seconds below `0.50` (or `totalMeanFlow < 30`) to clear.

### F3. Missing samples / `dt > 1 s` (e.g., `12×` playback or skipped UI frames) distort streaks & counter window (`src/monitor.ts:294, 499, 548, 661`)
- **Behavior:**
  1. `SensorBus.sample()` keeps a fixed count of `6` ring entries (`maxRing = COUNTER_WINDOW_S + 1`) rather than pruning by `t - oldest.t > COUNTER_WINDOW_S`. If the UI skips seconds (sampling every `2 s` or `3 s`), the 6-entry ring stretches to a `10–15 s` window instead of `5 s`, delaying counter decay and blockage detection.
  2. `Monitor.update()` counts streaks (`lowStreak`, `clearStreak`, `warnStreak`, `critStreak`, `crushClearStreak`) by **sample count (`++`)** instead of elapsed `dt` seconds. At `2 s` per sample, a `4 s` hold takes `8 s`.
  3. Exit integration (`src/monitor.ts:499`) clamps `dt = Math.min(5, t - lastT)`, which under-integrates exits if a single gap exceeds `5 s`.
- **Reproduction:** Feed `SensorBus.sample()` every `40` ticks (`2 s`) instead of `20` ticks (`1 s`) on `base(woxsen)` with `D2` blocked at `10 s`. Detection shifts well past `8 s`.
- **Suggested fix:** Prune `SensorBus.ring` by elapsed time (`t - buf[0].t > COUNTER_WINDOW_S`) and track Monitor streaks in simulated seconds (`+= dt`).

### F4. Incomplete runs in `checks/monitor-eval.ts` are censored to `180 s` inside the median (`checks/monitor-eval.ts:191-199`)
- **Behavior:** `without.metrics.end ?? limit / hz` and `withAct.metrics.end ?? limit / hz` replace `null` (incomplete evacuation at the `180 s` horizon) with `180` directly in `allEndDiff` / `doorEndDiff` (same for `t95`), without reporting the incomplete count separately.
- **Measured incidence on tuning seeds `0–19` (blocked at `10 s`, no actions):**
  - `D1`: `0/20` incomplete `end`, `0/20` incomplete `t95`
  - `D2`: `0/20` incomplete `end`, `0/20` incomplete `t95`
  - `D3`: **`1/20` incomplete `end`**, `0/20` incomplete `t95`
  - `D4`: `0/20` incomplete `end`, `0/20` incomplete `t95`
- **Impact:** Low on `woxsen` (`~1.25%` of runs), but when an unmonitored run times out past `180 s`, censoring to `180 s` understates the true clearance improvement (or masks a `null` vs `null` pair as `0 s`).
- **Suggested fix:** Report `incomplete_without` / `incomplete_with` counts alongside the median, and compute `median_end_change_s` over pairs where both completed (or explicitly flag censored values).

### F5. Minor edge cases (`src/monitor.ts`)
- **Crush alert does not de-escalate `critical -> warning` (`src/monitor.ts:684-690`):** Once a sensor hits Fruin LoS F (`≥ 5.5` for `3 s`), dropping to `4.2 people/m²` still reports `level: 'critical'` and `"reads 4.2 people/m² (Fruin LoS F)"` until density falls below `3.5` for `3 s`.
- **Evidence wording during 2 s partial recovery (`src/monitor.ts:624-626`):** If a blocked door briefly flows `> 2 ppm` for 1–2 s (`< BLOCKED_CLEAR_HOLD_S = 3`), `lowStreak` resets to `0` while `blockedSince` stays active, producing `"fell from 84 to 36 people/min and has stayed there for 4 s"`.
- **`Woxsen conference hall` gets 0 aisle-mouth sensors (`src/monitor.ts:174`):** Because `banksBottom = 10.56 m` and `h = 13 m` leaves `2.44 m < 3 m` below the seats, `banksBottom + bh > v.h` skips all aisle-mouth boxes instead of clamping depth to `2.44 m` (leaving 4 total sensors: 2 counters + 2 approach boxes).
- **UI re-approval on second blockage:** `Monitor` properly clears and re-raises `blocked-D2` with a new `since` on a second blockage, so the UI's action-dedup key should include `alert.since` (not just `JSON.stringify(act.command)` as in `checks/monitor-eval.ts:75`) if operators can re-dispatch a steward after a second blockage.

---

## 4. Threshold Changes Made During Earlier Tuning (`seeds 0–19` ONLY)

No thresholds were changed in this follow-up. For completeness, the thresholds tuned earlier strictly on `seeds 0–19` (before the held-out `100–139` run) were:

| Constant | Spec default | Tuned value | Reason (observed on seeds `0–19`) |
|---|---:|---:|---|
| `BLOCKED_PRIOR_FLOW_PPM` | `10` | `20` | A single late straggler crossing a door gives `1 × 12 = 12 ppm` for 5 s; `20 ppm` requires ≥ 2 people in 5 s. |
| `BLOCKED_LOCAL_RADIUS_M` | *(added)* | `8.0 m` | Associates only genuinely nearby aisle-mouth sensors with a door so front-corner `D4` is not coupled to rear aisles `15–18 m` away. |
| `BLOCKED_MIN_DECAY_DENSITY` | *(added)* | `0.25 p/m²` | Mean local density over `[t - 4, t - 1]` (the 4 s counter-decay window before `C-Dk ≤ 2`) separates natural tail-end door drain (`0.00 p/m²`) from true blockages (`0.40–1.35 p/m²`), eliminating baseline false alarms on `D2–D4` while achieving `80/80` detection on `0–19` and `160/160` on `100–139`. Bypassed automatically when a synthetic `Readings` stream contains no density values. |
| Exits integration rate | `v / 12` or window | `(v * dt) / 60` | Each exiting person contributes `+12 ppm` across 5 consecutive 1 s samples of the 5 s rolling counter; integrating `v * dt / 60` sums to `1.0` person instead of `5.0`. |
