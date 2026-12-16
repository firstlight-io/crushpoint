import assert from 'node:assert/strict'
import { chromium } from 'playwright'
import { previewBuild } from './preview.mjs'
import { mkdir, copyFile, writeFile, readFile } from 'node:fs/promises'
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs'

const dir = 'dist-check'
await mkdir(dir, { recursive: true })
const rehearsals = Number(process.env.REHEARSALS ?? 1),
  record = process.env.RECORD === '1'
const port = 4273,
  origin = 'http://127.0.0.1:' + port
const start = () => previewBuild(port)
let server = await start()
const errors = [],
  external = [],
  history = []
async function session(width, height, reduce = false, video = false) {
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader'] })
  const ctx = await browser.newContext({
    viewport: { width, height },
    reducedMotion: reduce ? 'reduce' : 'no-preference',
    // The page lays out at full size; the video encodes at 75% to leave the
    // CPU to the simulation.
    recordVideo: video ? { dir: dir + '/video', size: { width: Math.round(width * 0.75), height: Math.round(height * 0.75) } } : undefined,
  })
  await ctx.route('**/*', (route) => {
    if (new URL(route.request().url()).origin === origin) return route.continue()
    external.push(route.request().url())
    return route.abort()
  })
  const p = await ctx.newPage()
  const videoStart = Date.now()
  p.on('pageerror', (e) => {
    errors.push(e.message)
    console.error(e.message)
  })
  p.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  p.setDefaultTimeout(30000)
  await p.goto(origin + '/?app')
  await p.locator('.opening').waitFor()
  assert(
    await p.locator('.opening img').evaluate(async (im) => {
      await im.decode()
      return im.naturalWidth > 0
    }),
  )
  await p.evaluate(() => document.fonts.ready)
  const wait = (ms) => p.waitForTimeout(ms)
  const shot = async (name, ms = 200) => {
    await wait(ms)
    await p.screenshot({ path: dir + '/' + name + '.png', fullPage: true })
  }
  const btn = (name) => p.getByRole('button', { name, exact: true }),
    click = (name) => btn(name).click(),
    radio = (name) => p.getByRole('radio', { name })
  const enter = async (count = '600') => {
    await p.keyboard.press('Enter')
    await p.locator('.reading').waitFor()
    assert.equal(await p.locator('.reading').textContent(), count)
    await wait(reduce ? 50 : 600)
  }
  const close = async () => {
    const v = p.video()
    await ctx.close()
    await browser.close()
    if (video) await copyFile(await v.path(), dir + '/Crushpoint.webm')
  }
  const check = async () => assert.equal(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'horizontal overflow')
  return { p, ctx, wait, shot, btn, click, radio, enter, close, check, videoStart }
}
async function layouts() {
  for (const [w, h] of [
    [1920, 1080],
    [1440, 900],
    [390, 844],
  ]) {
    const { p, wait, click, btn, radio, enter, shot, close, check } = await session(w, h, true)
    try {
      await shot('opening' + w)
      await enter()
      await check()
      assert.equal(await p.locator('.plans').evaluate((el) => getComputedStyle(el).animationName), 'none')
      await shot('plan' + w)
      if (w === 390) {
        assert(await btn('Block D1').isDisabled())
        assert.equal(await btn('Edit venue').count(), 0)
        await click('Play')
        await shot('mobile-motion', 1700)
        await click('Pause')
        await p.goto(origin + '/?showcase')
        await p.locator('.hero').waitFor()
        await check()
        await shot('showcase-mobile')
        continue
      }
      if (w === 1440) {
        await p.goto(origin + '/?showcase')
        await p.locator('.hero').waitFor()
        await check()
        await shot('showcase-desktop')
        await p.locator('a[href="?scene=alert"]').last().click()
        await btn('Send steward to clear D2').waitFor()
        assert.equal(await p.locator('.plan').getAttribute('data-tick'), '360')
        await radio(/^Off$/).click()
        await click('Timelines')
        await p.getByText('All exits open', {exact:true}).waitFor()
        assert.equal(await p.locator('.pane').last().locator('.door.closed').count(), 0)
        await radio(/^Auto$/).click()
        await p.getByText('Without monitor', {exact:true}).waitFor()
        await click('12×')
        await click('Play')
        await p.locator('.status[data-state="Complete"]').waitFor({timeout:60000})
        assert.equal(await p.locator('.pane').first().locator('.door.closed').count(), 0)
        assert.equal(await p.locator('.pane').last().locator('.door.closed').count(), 1)
        assert(!/—/.test(await p.locator('.effect').innerText()))
        assert.equal(await p.locator('.alertList li').count(), 0)
        assert.match(await p.locator('.density').innerText(), /^0\.0/)
        await shot('auto-complete')
        await p.goto(origin)
        await p.locator('.opening').waitFor()
        await enter()
      }
      if (w === 1920) {
        await p.keyboard.press('p')
        assert.equal(await btn('Presentation mode').getAttribute('aria-pressed'), 'true')
        await p.keyboard.press('Space')
        await p.keyboard.press('3')
        assert.equal(await radio('Flow').getAttribute('aria-checked'), 'true')
        await shot('projector', 2500)
        await p.keyboard.press('1')
        // Camera: keyboard zoom on the focused drawing, then fit.
        await p.locator('.plan.navigable').first().focus()
        await p.keyboard.press('+')
        await p.keyboard.press('+')
        assert(Number(await p.locator('.plan.navigable').first().getAttribute('data-zoom')) > 1.4)
        await p.keyboard.press('0')
        assert.equal(await p.locator('.plan.navigable').first().getAttribute('data-zoom'), '1.00')
        await p.locator('body').click({ position: { x: 5, y: 300 } })
        await p.keyboard.press('Space')
        await p.keyboard.press('r')
        await btn('Limits').click()
        await p.keyboard.press('Escape')
        await p.emulateMedia({ forcedColors: 'active' })
        await shot('contrast')
        continue
      }
      await click('Edit venue')
      await shot('editor', 700)
      const count = p.getByLabel('People', { exact: true })
      await count.fill('700')
      await p.getByRole('alert').waitFor()
      assert(await btn('Apply venue').isDisabled())
      await shot('invalid')
      await click('Undo')
      await click('Redo')
      await click('Undo')
      await count.fill('98')
      await wait(430)
      await count.fill('75')
      await p.getByLabel('Venue name').fill('Open rehearsal')
      await click('Apply venue')
      await p.getByText('75', { exact: true }).waitFor()
      await p.reload()
      await p.locator('.opening').waitFor()
      await p.keyboard.press('Enter')
      await p.getByText('75', { exact: true }).waitFor()
      await click('Play')
      await shot('sparse', 1600)
      await click('Pause')
      await click('Open rehearsal')
      await shot('venues', 900)
      await p.getByRole('button', { name: /Woxsen concert floor/ }).click()
      await p.getByText('800', { exact: true }).waitFor()
      await click('Play')
      await shot('festival', 1800)
      await click('Worst failure')
      await click('Simulator')
      await click('Woxsen concert floor')
      await p.getByRole('button', { name: /Lecture hall/ }).click()
      await p.getByText('300', { exact: true }).waitFor()
      await click('Block D1')
      await click('Block D2')
      await p.getByText('Trapped', { exact: true }).waitFor()
      await click('Reopen D1')
      await click('12×')
      await click('Play')
      await wait(1600)
      assert(Number(await p.locator('.reading').textContent()) < 300)
      await check()
      // Worker cancellation: leave a running search, then return to a live plan.
      await click('Pause')
      await click('Find a better layout')
      await p.getByRole('button', { name: /Search layouts/ }).waitFor()
      await p.getByText(/Original measured on/).waitFor({ timeout: 60000 })
      await p.getByRole('button', { name: /Search layouts/ }).click()
      await p.locator('.chip').first().waitFor()
      await click('Stop')
      await p.getByText(/Stopped/).first().waitFor()
      await click('Simulator')
      await p.locator('.reading').waitFor()
      await click('Lecture hall')
      await p.getByRole('button', { name: /Woxsen auditorium/ }).click()
      await p.getByText('600', { exact: true }).waitFor()
    } finally {
      await close()
    }
  }
}
// Rehearsals vary the judge's door, the permitted changes and the objective.
const plans = [
  { pick: 2, mode: 'Movable seating', objective: 'Faster clearance', planned: true },
  { pick: 1, mode: 'Zero construction', objective: 'Reduce congestion', planned: false },
  { pick: 3, mode: 'Hypothetical redesign', objective: 'Faster clearance', planned: true },
  { pick: 4, mode: 'Movable seating', objective: 'Balanced', planned: true },
  { pick: 2, mode: 'Movable seating', objective: 'Least disruption', planned: false },
]
async function demo(i) {
  const video = record && i === 0
  const { p, click, radio, wait, enter, shot, close, check, btn, videoStart } = await session(1280, 720, false, video)
  const plan = plans[i % plans.length]
  try {
    const t0 = Date.now()
    if (!i) await shot('opening', video ? 3500 : 200)
    await enter()
    if (!i) await shot('campus', video ? 1500 : 300)
    await click('Play')
    // Visible simulation updates per second at 3×, plus frame-time distribution.
    const perf = await p.evaluate(async () => {
      let frames = 0,
        updates = 0
      const gaps = []
      const t = performance.now(),
        el = document.querySelector('.plan')
      let tick = el.dataset.tick,
        last = t
      return await new Promise((resolve) => {
        const next = (now) => {
          frames++
          gaps.push(now - last)
          last = now
          if (tick !== el.dataset.tick) {
            updates++
            tick = el.dataset.tick
          }
          if (now - t < 2600) requestAnimationFrame(next)
          else {
            gaps.sort((a, b) => a - b)
            resolve({ fps: Math.round((updates * 1000) / (now - t)), raf: Math.round((frames * 1000) / (now - t)), p50: +gaps[Math.floor(gaps.length * 0.5)].toFixed(1), p95: +gaps[Math.floor(gaps.length * 0.95)].toFixed(1) })
          }
        }
        requestAnimationFrame(next)
      })
    })
    if (!i) await shot('running', 100)
    if (!i) await p.waitForFunction(() => Number(document.querySelector('.plan').dataset.tick) >= 195)
    await btn('Block D' + plan.pick).focus()
    await p.keyboard.press('Enter')
    await btn('Reopen D' + plan.pick).waitFor()
    if (!i) {
      const send = btn('Send steward to clear D2')
      await send.waitFor()
      await click('Pause')
      assert.match(await p.locator('.alertCard').innerText(), /Exit D2 likely blocked/)
      await shot('monitor-alert', video ? 2500 : 200)
      await send.press('Enter')
      await click('Announce: use your nearest exit')
      await p.locator('.dispatched').filter({ hasText: 'Announcement made' }).waitFor()
      assert.equal(await p.getByRole('checkbox', { name: 'Favor main entrance' }).isChecked(), false)
      await click('Play')
      await btn('Block D2').waitFor()
      await click('Pause')
      await radio('Axon').click()
      await p.locator('.axon canvas').waitFor()
      await p.locator('.axon').focus()
      await p.keyboard.press('ArrowRight')
      await p.keyboard.press('+')
      await p.keyboard.press('0')
      await shot('monitor-axon', video ? 2200 : 450)
      await radio(/^Plan$/).click()
      await click('Play')
    } else await wait(video ? 4300 : 850)
    if (!i) await shot('blocked')
    await click('Timelines')
    await wait(video ? 4000 : 800)
    assert.equal(await p.locator('.pane').count(), 2)
    assert(
      await p.evaluate(() => {
        const [a, b] = document.querySelectorAll('.plans .plan')
        return a.dataset.tick === b.dataset.tick && Number(a.dataset.tick) > 0
      }),
    )
    if (!i) {
      assert.equal(await p.getByText('Without monitor', {exact:true}).count(), 1)
      assert.equal(await p.locator('.pane').first().locator('.door.closed').count(), 0)
      assert.equal(await p.locator('.pane').last().locator('.door.closed').count(), 1)
      await shot('timelines')
    }
    await click('Pause')
    const doors = await p.locator('.exit').count()
    await click('Worst failure')
    await p.waitForFunction(
      (n) => document.querySelectorAll('.failureList>div').length === n && ![...document.querySelectorAll('.failureList>div')].some((el) => el.textContent.includes('Computing')),
      doors + 1,
    )
    assert.equal(await p.getByText('Your pick').count(), 1)
    if (!i) {
      await shot('failures', video ? 2000 : 200)
      await click('Recompute')
      await p.waitForFunction((n) => [...document.querySelectorAll('.failureList small')].filter((s) => s.textContent.includes('Hash verified')).length === n, doors + 1)
    }
    const before = Date.now()
    await p.getByRole('button', { name: /Find a better layout/ }).click()
    await p.locator('.hotspots b').first().waitFor()
    if (plan.planned) await radio(/Planned evening/).click()
    await radio(new RegExp(plan.mode)).click()
    await radio(new RegExp(plan.objective)).click()
    if (!i) await shot('brief', video ? 3000 : 300)
    await p.getByText(/Original measured on/).waitFor({ timeout: 60000 })
    const prepared = Date.now() - before
    const t1 = Date.now()
    await p.getByRole('button', { name: /Search layouts/ }).click()
    await p.locator('.chip').first().waitFor()
    if (!i) await shot('evolution', video ? 4000 : 1500)
    await p.locator('.verdict').waitFor({ timeout: 120000 })
    const elapsed = Date.now() - t1
    // Where the search sits in the recording, for the labelled accelerated cut.
    if (video) await writeFile(dir + '/video-marks.json', JSON.stringify({ search: [(t1 - videoStart) / 1000, (Date.now() - videoStart) / 1000] }))
    if (!i) await shot('ranking', video ? 3200 : 850)
    const gens = Number((await p.locator('.counters dd').first().innerText()).split('/')[0])
    const simulated = await p.locator('.chip').count()
    const confirmed = (await p.getByRole('button', { name: 'Compare with original' }).count()) > 0
    const verdict = (await p.locator('.verdict').innerText()).replace(/\s+/g, ' ')
    if (confirmed) assert.match(verdict, /Confirmed improvement/)
    else assert.match(verdict, /No confirmed improvement/)
    // Open the comparison: the confirmed winner, or an explicitly exploratory layout.
    const compareBtn = confirmed ? p.getByRole('button', { name: 'Compare with original' }).first() : p.getByRole('button', { name: /Compare as exploratory/ })
    await compareBtn.click()
    await p.locator('.comparison .paneStats').last().waitFor({ timeout: 60000 })
    // What changed is listed, numbered like the badges on the proposed plan.
    assert((await p.locator('.changeList li').count()) >= 1, 'comparison shows no change list')
    const tag = await p.locator('.compareBar .tag').innerText()
    assert.equal(tag.trim(), confirmed ? 'Confirmed' : 'Exploratory')
    const pTitle = (await p.locator('.proposalName').innerText()).trim()
    const scrub = p.getByRole('slider', { name: 'Synchronized replay' })
    const bothAt = async (tick) =>
      p.waitForFunction((k) => {
        const plans = [...document.querySelectorAll('.comparison .plan')]
        return plans.length === 2 && plans.every((el) => Number(el.dataset.tick) === k)
      }, tick)
    let closure = null
    if (!plan.planned) {
      const jump = p.locator('.jump')
      closure = Math.round(20 * Number((await jump.innerText()).match(/([0-9.]+) s/)[1]))
      await jump.click()
      await bothAt(closure)
      assert.equal(await p.locator('.comparison .door.closed').count(), 2)
      await scrub.press('ArrowLeft')
      await bothAt(closure - 1)
      assert.equal(await p.locator('.comparison .door.closed').count(), 0)
      await scrub.press('ArrowRight')
      await bothAt(closure)
    } else {
      // Planned evening: no closures in either replay; seeking still aligns both.
      await click('Pause').catch(() => {})
      await scrub.press('End')
      await bothAt(3600)
      await scrub.press('Home')
      await bothAt(0)
      await p.waitForFunction(() => document.querySelector('.compareBar .status')?.textContent?.includes('Paused') || document.querySelector('.compareBar .status')?.textContent?.includes('Ready'))
      await scrub.press('ArrowRight')
      await bothAt(1)
      assert.equal(await p.locator('.comparison .door.closed').count(), 0)
    }
    await click('Play')
    await click('12×')
    await wait(video ? 5500 : 2100)
    if (!i) await shot('compare')
    assert(
      await p.evaluate(() => {
        const [a, b] = document.querySelectorAll('.comparison .plan')
        return a.dataset.tick === b.dataset.tick && Number(a.dataset.tick) > 0
      }),
    )
    await p.getByText(/Complete|Time limit/, { exact: false }).first().waitFor({ timeout: 40000 })
    if (!i) await shot('ending', video ? 2200 : 100)
    const finalStats = await p.locator('.comparison .paneStats').allTextContents()
    await scrub.press('Home')
    await bothAt(0)
    assert.equal(await p.locator('.comparison .door.closed').count(), 0)
    await scrub.press('End')
    await bothAt(3600)
    assert.deepEqual(await p.locator('.comparison .paneStats').allTextContents(), finalStats)
    // Difference and wipe views of the same pair.
    await radio('Difference').click()
    await p.locator('.diffview .plan').waitFor()
    await wait(700) // the plates draw in over 0.45 s; hit-testing follows the reveal
    const box = await p.locator('.diffview .plan').boundingBox()
    await p.mouse.move(box.x + box.width * 0.45, box.y + box.height * 0.5)
    await p.mouse.move(box.x + box.width * 0.46, box.y + box.height * 0.52)
    await p.locator('.probe .mono').first().waitFor()
    assert.match(await p.locator('.totals').innerText(), /Reduced where green/)
    if (!i) await shot('difference', video ? 3500 : 300)
    await radio('Wipe').click()
    await p.locator('.wipeStack').waitFor()
    if (!i) await shot('wipe', video ? 2500 : 300)
    await radio('Side by side').click()
    await click('View report')
    await p.locator('.paper .mono').filter({ hasText: /· Match/ }).waitFor()
    await p.waitForFunction(() => !document.querySelector('.paper').innerText.match(/Pending|Computing|Checking/))
    if (!i) {
      await shot('report', video ? 2500 : 250)
      const pdf = await p.pdf({ path: dir + '/report.pdf', printBackground: true, preferCSSPageSize: true })
      const doc = await getDocument({ data: new Uint8Array(pdf), useSystemFonts: true }).promise
      let contents = ''
      for (let n = 1; n <= doc.numPages; n++) {
        const page = await doc.getPage(n)
        contents += (await page.getTextContent()).items.map((x) => x.str).join(' ')
      }
      await writeFile(dir + '/print.txt', contents)
      for (const k of [/Experiment report/, /Executive summary/, /Venue geometry/, /Simulation assumptions/, /Original scenario/, /Evaluated alternatives/, /Reproduction/, /Model limitations/, /References/, /NIST/, /Woxsen/])
        assert.match(contents, k)
      const download = p.waitForEvent('download')
      await click('Run data')
      const dest = dir + '/reproduction.json'
      await (await download).saveAs(dest)
      const run = JSON.parse(await readFile(dest, 'utf8'))
      assert.equal(run.replay, run.proof)
      assert(run.source.events.some(e => e.door === 1 && e.closed === false))
      assert(run.source.events.some(e => e.bias === false))
      assert(run.source.events.some((e) => e.door === plan.pick - 1 && e.closed))
      assert(run.search && run.search.seeds.length === 6)
      assert.equal(run.reference.trial.events.some((e) => 'door' in e), !plan.planned)
      assert.equal(run.comparison.trial.name, pTitle)
      // The name must state the geometry that was simulated and exported.
      const named = pTitle.match(/([0-9.]+) m aisles/)
      if (named) {
        const st = run.comparison.trial.scenario.venue.seats,
          width = st.cols * 0.56,
          x0 = (run.comparison.trial.scenario.venue.w - (width + st.gap) * st.banks + st.gap) / 2
        assert.equal(named[1], (x0 + width + st.gap - (x0 + width)).toFixed(2), 'label aisle width differs from exported geometry')
      }
      assert.deepEqual(
        await p
          .locator('.comparison .paneStats')
          .allTextContents()
          .then((rows) => rows.map((r) => r.split('Cleared').at(-1).trim())),
        [run.reference.metrics.end, run.comparison.metrics.end].map((time) => (time === null ? '—' : time.toFixed(1) + ' s')),
      )
      console.log('Print report', doc.numPages, 'pages')
    }
    await p.keyboard.press('Escape')
    if (!i) {
      await p.getByRole('button', { name: /Evidence/ }).click()
      await p.locator('#lab-fd').waitFor()
      assert.equal(await p.locator('[aria-labelledby="lab-monitor"] tbody tr').count(), 4)
      await p.waitForFunction(() => document.querySelectorAll('.labSection:not([aria-labelledby="lab-monitor"]) table tbody tr').length > 6)
      await shot('evidence', 2500)
      await p.keyboard.press('Escape')
    }
    await check()
    const run = { ...plan, closure, ...perf, prepared, elapsed, gens, simulated, confirmed, verdict, layout: pTitle, finalStats, wallSeconds: (Date.now() - t0) / 1000 }
    console.log(JSON.stringify(run))
    history.push(run)
    assert.ok(gens >= 2 || /converged|No feasible/.test(verdict), 'search ran a single generation without converging')
    // A recorded capture shares the CPU with the video encoder, so its timings
    // are reported, not asserted. Every unrecorded rehearsal enforces them.
    if (!video) {
      assert.ok(elapsed <= 15000, 'layout search exceeded 15 seconds')
      assert.ok(perf.fps >= 30, 'rendering below 30 fps at 3x')
      assert.ok(run.wallSeconds < 120, 'demonstration exceeded two minutes')
    }
  } catch (e) {
    console.log((await p.locator('body').innerText()).slice(0, 1300))
    await shot('failure')
    throw e
  } finally {
    await close()
  }
}
try {
  if (!process.env.SKIP_LAYOUTS) await layouts()
  for (let i = 0; i < rehearsals; i++) {
    await server.close()
    server = await start()
    await demo(i)
  }
  assert.deepEqual(errors, [])
  assert.deepEqual(external, [])
  await writeFile(dir + '/runs.json', JSON.stringify({ history, errors, external }, null, 2))
  console.log('Browser checks passed. No external requests.')
} finally {
  await server.close()
}
