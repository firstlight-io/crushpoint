// Run after a production build. Optional argument selects a separate output directory.
import { preview } from 'vite'
import { chromium } from 'playwright'
import { mkdir } from 'node:fs/promises'
import assert from 'node:assert/strict'

const folder = 'dist-check/panel'
await mkdir(folder, { recursive: true })
const server = await preview({
  build: { outDir: process.argv[2] ?? 'dist' },
  preview: { host: '127.0.0.1', port: 5268, strictPort: true },
})
const base = 'http://127.0.0.1:5268/'
const browser = await chromium.launch()
const errors = []
const nav = async (width, height, reducedMotion, hasTouch = false) => {
  const p = await browser.newPage({ viewport: { width, height }, hasTouch, reducedMotion })
  p.setDefaultTimeout(15000)
  p.on('pageerror', (error) => errors.push(error.message))
  await p.route('**/*', (r) => {
    if (r.request().url().startsWith(base)) return r.continue()
    errors.push(r.request().url())
    return r.abort()
  })
  return p
}
async function audit(p, label) {
  await p.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  const v = await p.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      })
    ).violations.map((i) => [i.id, i.nodes.map((n) => n.target)]),
  )
  if (v.length) errors.push([label, v])
  console.log(label, v.length, 'axe violations')
}
try {
  const root = await nav(1280, 720, 'no-preference')
  await root.goto(base + '?app')
  await root.keyboard.press('Enter')
  await root.locator('.reading').waitFor({ timeout: 5000 })
  await root.close()
  for (const [width, height, reduced] of [
    [1440, 900, true],
    [1280, 720, false],
    [900, 1024, true],
    [390, 844, false],
    [320, 700, true],
  ]) {
    const mobile = width <= 400
    const p = await nav(width, height, reduced ? 'reduce' : 'no-preference', mobile)
    const shot = (name, fullPage = false) => p.screenshot({ path: folder + '/' + name + '-' + width + '.png', fullPage })
    const activate = (locator) => (mobile ? locator.tap() : locator.click())
    await p.goto(base + '?showcase')
    await p.getByText('All four exits are open').waitFor()
    await p.evaluate(() => document.fonts.ready)
    await p.locator('.platform img').evaluate((img) => img.decode())
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'overflow at ' + width)
    await shot('opening')
    await shot('page', true)
    await p.getByRole('button', { name: (reduced ? 'Play' : 'Pause') + ' illustration' }).waitFor()
    await activate(p.getByText('Widen passage'))
    await p.waitForTimeout(260)
    await shot('wide')
    await activate(p.getByText('Narrow passage'))
    if (mobile) {
      await p.locator('#menu-toggle').tap()
      await p.keyboard.press('Escape')
      assert.equal(await p.evaluate(() => document.activeElement.id), 'menu-toggle')
      await p.locator('#menu-toggle').tap()
      await p.getByRole('link', { name: 'Simulation', exact: true }).tap()
    } else {
      const run = p.getByText('Run the scenario')
      await run.focus()
      await p.keyboard.press('Enter')
    }
    await p.waitForTimeout(reduced ? 150 : 1250)
    await shot('stage')
    const button = p.getByRole('button', { name: 'Block exit D2' })
    if (mobile) await button.tap()
    else {
      await button.focus()
      await p.keyboard.press('Enter')
    }
    if (!reduced) {
      await p.waitForTimeout(650)
      await shot('working')
    }
    await p.getByText('Exit D2 likely blocked').waitFor()
    await shot('alert')
    const inside = await p.locator('.telemetry b').nth(1).innerText()
    assert.equal(await p.locator('.telemetry b').last().innerText(), '0 /min')
    if (width === 1440 || width === 390 || width === 320) await audit(p, 'alert ' + width)
    if (width === 1440) {
      await p.getByText('Take over at 18 s').click()
      await p.getByRole('button', { name: 'Send steward to clear D2' }).waitFor()
      assert.equal(await p.locator('.reading').innerText(), inside)
      assert.equal(await p.locator('.plan').getAttribute('data-tick'), '360')
      await shot('simulator')
      await p.getByRole('button', { name: 'Crushpoint, back to the opening' }).click()
      await p.getByText('All four exits are open').waitFor()
      await p.getByText('Take over at 10 s').click()
      await p.waitForSelector('.plan[data-tick="200"]')
      assert.equal(await p.locator('.door.closed').count(), 0)
      await p.goto(base + '?showcase')
      await p.getByText('All four exits are open').waitFor()
    }
    assert.equal(await p.locator('.module button').first().getAttribute('aria-expanded'), 'true')
    await activate(p.locator('.module button').first())
    assert.equal(await p.locator('.module button').first().getAttribute('aria-expanded'), 'false')
    for (const button of await p.locator('.module button').all()) {
      await activate(button)
      assert.equal(await button.getAttribute('aria-expanded'), 'true')
    }
    await shot('platform')
    await activate(p.getByText('Back to top'))
    await p.waitForTimeout(reduced ? 100 : 1600)
    assert(await p.evaluate(() => window.scrollY < 3))
    await activate(p.getByText('Open simulator'))
    await p.waitForSelector('.plan[data-tick="0"]')
    assert.equal(await p.locator('.reading').innerText(), '600')
    console.log('Passed', width, height, reduced ? 'reduced' : 'normal', mobile ? 'touch' : 'keyboard')
    await p.close()
  }
  const fallback = await nav(1280, 720, 'reduce')
  await fallback.route('**/walk-*.png', (r) => r.abort())
  await fallback.goto(base + '?showcase')
  await fallback.locator('.venue-fallback img').waitFor()
  await fallback.getByRole('link', { name: 'Open simulator' }).click()
  await fallback.waitForSelector('.plan[data-tick="0"]')
  await fallback.close()
  assert.deepEqual(errors, [])
} finally {
  await browser.close()
  await server.close()
}
