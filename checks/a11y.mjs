// Independent accessibility audit: axe-core (WCAG 2.2 A and AA rules) on every
// plate and dialog of the demo journey.   node checks/a11y.mjs
import { chromium } from 'playwright'
import { previewBuild } from './preview.mjs'
import { writeFile, mkdir } from 'node:fs/promises'

await mkdir('dist-check', { recursive: true })
const port = 4278,
  origin = 'http://127.0.0.1:' + port
const server = await previewBuild(port)
const browser = await chromium.launch({args:['--enable-unsafe-swiftshader']})
const p = await (await browser.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
p.setDefaultTimeout(120000)
const results = []
async function audit(name) {
  await p.waitForTimeout(700)
  await p.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  const r = await p.evaluate(() =>
    window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] } }),
  )
  const v = r.violations.map((x) => ({
    id: x.id,
    impact: x.impact,
    help: x.help,
    nodes: x.nodes.slice(0, 6).map((n) => ({ target: n.target.join(' '), summary: n.failureSummary?.split('\n').slice(1, 3).join(' ') })),
    count: x.nodes.length,
  }))
  results.push({ screen: name, violations: v, passes: r.passes.length })
  console.log(name.padEnd(22), v.length ? v.map((x) => x.id + '×' + x.count).join(', ') : 'clean', '·', r.passes.length, 'rules passed')
}
const btn = (name) => p.getByRole('button', { name, exact: true })
try {
  await p.goto(origin)
  await p.locator('.opening').waitFor()
  await audit('opening')
  await p.keyboard.press('Enter')
  await p.locator('.reading').waitFor()
  await audit('plan')
  await btn('Play').click()
  await p.waitForFunction(() => Number(document.querySelector('.plan').dataset.tick) >= 195)
  await btn('Block D2').click()
  await btn('Send steward to clear D2').waitFor()
  await btn('Pause').click()
  await audit('monitor alert')
  await btn('Send steward to clear D2').click()
  await p.getByRole('radio', { name: 'Axon' }).click()
  await p.locator('.axon canvas').waitFor()
  await audit('axon')
  await p.getByRole('radio', { name: 'Plan', exact: true }).click()
  await btn('Play').click()
  await btn('Timelines').click()
  await audit('plan running')
  await btn('Pause').click()
  await btn('Woxsen auditorium').click()
  await audit('venues dialog')
  await p.keyboard.press('Escape')
  await btn('Limits').click()
  await audit('limits dialog')
  await p.keyboard.press('Escape')
  await btn('Edit venue').click()
  await p.locator('.editGrid').waitFor()
  await audit('editor dialog')
  await p.keyboard.press('Escape')
  await btn('Worst failure').click()
  await p.waitForFunction(() => ![...document.querySelectorAll('.failureList>div')].some((el) => el.textContent.includes('Computing')))
  await audit('failure tests')
  await p.getByRole('button', { name: /Find a better layout/ }).first().click()
  await p.getByRole('radio', { name: /Planned evening/ }).click()
  await p.getByRole('radio', { name: /Movable seating/ }).click()
  await p.getByRole('radio', { name: /Faster clearance/ }).click()
  await p.getByText(/Original measured on/).waitFor()
  await audit('design brief')
  await p.getByRole('button', { name: /Search layouts/ }).click()
  await p.locator('.chip').first().waitFor()
  await audit('search running')
  await p.locator('.verdict').waitFor()
  await audit('search done')
  await p.getByRole('button', { name: /Compare/ }).first().click()
  await p.locator('.comparison .paneStats').last().waitFor()
  await audit('comparison')
  await p.getByRole('radio', { name: 'Difference' }).click()
  await audit('difference')
  await p.getByRole('radio', { name: 'Wipe' }).click()
  await audit('wipe')
  await btn('View report').click()
  await p.locator('.paper .mono').filter({ hasText: /· Match/ }).waitFor()
  await audit('report')
  await p.keyboard.press('Escape')
  await p.getByRole('button', { name: /Evidence/ }).click()
  await p.locator('#lab-fd').waitFor()
  await audit('evidence')
} finally {
  await writeFile('dist-check/a11y.json', JSON.stringify(results, null, 1))
  await browser.close()
  await server.close()
}
const total = results.reduce((s, r) => s + r.violations.reduce((t, v) => t + v.count, 0), 0)
console.log(total ? total + ' violating nodes' : 'No axe violations on any screen.')
process.exitCode = total ? 1 : 0
