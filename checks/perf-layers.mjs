// Visible simulation updates per second at 3x for each layer.
import { chromium } from 'playwright'
import { preview } from 'vite'
const server = await preview({ preview: { host: '127.0.0.1', port: 4276, strictPort: true } })
const b = await chromium.launch(), p = await (await b.newContext({ viewport: { width: 1280, height: 720 } })).newPage()
await p.goto('http://127.0.0.1:4276')
await p.keyboard.press('Enter')
await p.locator('.reading').waitFor()
const measure = () => p.evaluate(async () => {
  let updates = 0, frames = 0, worst = 0, last = performance.now()
  const t = performance.now(), el = document.querySelector('.plan')
  let tick = el.dataset.tick
  return await new Promise((resolve) => {
    const next = (now) => {
      frames++; worst = Math.max(worst, now - last); last = now
      if (tick !== el.dataset.tick) { updates++; tick = el.dataset.tick }
      if (now - t < 2500) requestAnimationFrame(next)
      else resolve({ updates: Math.round(updates * 1000 / (now - t)), raf: Math.round(frames * 1000 / (now - t)), worst: Math.round(worst) })
    }
    requestAnimationFrame(next)
  })
})
await p.getByRole('button', { name: 'Play', exact: true }).click()
await p.waitForTimeout(1500)
for (const layer of ['Combined', 'People', 'Flow', 'Exposure']) {
  await p.getByRole('radio', { name: layer }).click()
  await p.waitForTimeout(500)
  console.log(layer, JSON.stringify(await measure()))
}
await b.close(); await server.close()
