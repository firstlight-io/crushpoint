// Measure presented frames separately from simulation updates at default 3x.
import { chromium } from 'playwright'
import { preview } from 'vite'
import { writeFile } from 'node:fs/promises'
const server = await preview({ preview: { host: '127.0.0.1', port: 4295, strictPort: true } })
const headed = process.env.HEADED === '1'
const browser = await chromium.launch({ channel: 'chrome', headless: !headed, args: ['--window-size=1920,1080', '--enable-gpu'] })
try {
  const p = await browser.newPage({ viewport: { width: 1920, height: 1080 } })
  await p.goto('http://127.0.0.1:4295')
  await p.locator('.opening').waitFor()
  await p.keyboard.press('Enter')
  await p.waitForSelector('.reading')
  const results = { headed }
  for (const view of ['Plan', 'Axon']) {
    await p.getByRole('radio', { name: view, exact: true }).click()
    if (view === 'Axon') {
      await p.waitForSelector('.axon canvas')
      results.gpu = await p.locator('.axon canvas').evaluate((canvas) => {
        const gl = canvas.getContext('webgl2')
        const debug = gl.getExtension('WEBGL_debug_renderer_info')
        return debug ? gl.getParameter(debug.UNMASKED_RENDERER_WEBGL) : 'unknown'
      })
    }
    await p.getByRole('button', { name: 'Play', exact: true }).click()
    await p.waitForTimeout(4500)
    results[view] = await p.evaluate(async () => {
      const drawing = document.querySelector('.plan')
      let start = performance.now(),
        last = start,
        tick = drawing.dataset.tick,
        updates = 0
      const samples = []
      while (last - start < 6000) {
        const time = await new Promise(requestAnimationFrame)
        samples.push(time - last)
        if (drawing.dataset.tick !== tick) updates++
        tick = drawing.dataset.tick
        last = time
      }
      samples.sort((a, b) => a - b)
      const median = samples[Math.floor(samples.length / 2)]
      return {
        medianFps: Math.round(1000 / median),
        meanFps: Math.round((samples.length * 1000) / (last - start)),
        updates: Math.round((updates * 1000) / (last - start)),
        p95ms: +samples[Math.floor(samples.length * 0.95)].toFixed(1),
      }
    })
    await p.getByRole('button', { name: 'Pause', exact: true }).click()
    await p.screenshot({ path: 'dist-check/graphics-' + view + '.png' })
    await p.getByRole('button', { name: 'Reset', exact: true }).click()
  }
  console.log(results)
  await writeFile('dist-check/graphics.json', JSON.stringify(results, null, 2))
} finally {
  await browser.close()
  await server.close()
}
