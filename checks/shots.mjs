// Visual walkthrough: serves the production build and captures every plate.
//   node checks/shots.mjs [width] [height] [outdir]
import { chromium } from 'playwright'
import { preview } from 'vite'
import { mkdir } from 'node:fs/promises'

const [width = 1280, height = 720] = process.argv.slice(2, 4).map(Number)
const dir = process.argv[4] ?? 'dist-check/shots'
await mkdir(dir, { recursive: true })
const port = 4274,
  origin = 'http://127.0.0.1:' + port
const server = await preview({ preview: { host: '127.0.0.1', port, strictPort: true } })
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width, height } })
const external = []
await ctx.route('**/*', (r) => (new URL(r.request().url()).origin === origin ? r.continue() : (external.push(r.request().url()), r.abort())))
const p = await ctx.newPage()
const errors = []
p.on('pageerror', (e) => errors.push(e.message))
p.on('console', (m) => m.type() === 'error' && errors.push(m.text()))
p.setDefaultTimeout(90000)
const shot = async (name, ms = 300) => {
  await p.waitForTimeout(ms)
  await p.screenshot({ path: `${dir}/${name}-${width}.png` })
  console.log('shot', name)
}
const t0 = Date.now()
try {
  await p.goto(origin)
  await p.evaluate(() => document.fonts.ready)
  await shot('01-opening', 1800)
  await p.keyboard.press('Enter')
  await p.locator('.reading').waitFor()
  await shot('02-plan', 900)
  await p.getByRole('button', { name: 'Play', exact: true }).click()
  await p.waitForTimeout(3500)
  await shot('03-running', 100)
  await p.getByRole('button', { name: 'Block D2', exact: true }).click()
  await p.waitForTimeout(2500)
  await p.getByRole('radio', { name: 'Flow' }).click()
  await shot('04-flow', 2600)
  await p.getByRole('radio', { name: 'Exposure' }).click()
  await shot('05-exposure', 1500)
  await p.getByRole('radio', { name: 'Combined' }).click()
  await p.getByRole('button', { name: 'Timelines' }).click()
  await shot('06-timelines', 1500)
  await p.getByRole('button', { name: 'Find a better layout' }).click()
  await p.getByText(/Original measured on|Measuring the original/).waitFor()
  await p.locator('.hotspots b').first().waitFor()
  await shot('07-brief', 600)
  const mode = process.env.MODE ?? 'Movable seating'
  await p.getByRole('radio', { name: new RegExp(mode) }).click()
  await p.getByText(/Original measured on/).waitFor({ timeout: 120000 })
  const t1 = Date.now()
  await p.getByRole('button', { name: /Search layouts/ }).click()
  await shot('08-search-early', 3000)
  await shot('09-search-mid', 5000)
  await p.locator('.verdict').waitFor({ timeout: 180000 })
  console.log('search seconds', ((Date.now() - t1) / 1000).toFixed(1))
  await shot('10-search-done', 800)
  console.log((await p.locator('.verdict').innerText()).replace(/\n/g, ' | '))
  const cmp = p.getByRole('button', { name: /Compare with original|Compare as exploratory/ }).first()
  await cmp.click()
  await p.locator('.comparison').waitFor()
  await p.getByRole('button', { name: '12×' }).click()
  await shot('11-compare', 4000)
  await p.getByRole('radio', { name: 'Difference' }).click()
  await p.mouse.move(width * 0.38, height * 0.62)
  await shot('12-difference', 900)
  await p.getByRole('radio', { name: 'Wipe' }).click()
  await shot('13-wipe', 900)
  await p.getByRole('button', { name: 'View report' }).click()
  await p.locator('.paper').waitFor()
  await shot('14-report', 2500)
  await p.pdf({ path: `${dir}/report.pdf`, printBackground: true, preferCSSPageSize: true }).catch((e) => console.log('pdf', e.message))
  await p.keyboard.press('Escape')
  await p.getByRole('button', { name: /Evidence/ }).click()
  await p.locator('.lab').waitFor()
  await shot('15-lab', 4000)
  await p.mouse.wheel(0, 1400)
  await shot('16-lab-2', 600)
  console.log('total seconds', ((Date.now() - t0) / 1000).toFixed(1))
} catch (e) {
  console.log('FAILED', e.message)
  await p.screenshot({ path: `${dir}/failure-${width}.png` })
} finally {
  console.log('errors', JSON.stringify(errors.slice(0, 8)), 'external', external.length)
  await browser.close()
  await server.close()
}
