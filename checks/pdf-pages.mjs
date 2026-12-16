// Render every page of a PDF to PNG with pdf.js in Chromium, from local files only.
//   node checks/pdf-pages.mjs [dist-check/report.pdf] [dist-check/pages]
import { chromium } from 'playwright'
import { readFile, mkdir } from 'node:fs/promises'
const pdf = process.argv[2] ?? 'dist-check/report.pdf',
  out = process.argv[3] ?? 'dist-check/pages'
await mkdir(out, { recursive: true })
const files = {
  '/pdf.mjs': ['node_modules/pdfjs-dist/legacy/build/pdf.mjs', 'text/javascript'],
  '/pdf.worker.mjs': ['node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs', 'text/javascript'],
  '/report.pdf': [pdf, 'application/pdf'],
}
const b = await chromium.launch(),
  p = await b.newPage({ viewport: { width: 900, height: 1200 } })
await p.route('http://pdf.local/**', async (r) => {
  const path = new URL(r.request().url()).pathname
  if (path === '/') return r.fulfill({ contentType: 'text/html', body: '<!doctype html><body style="margin:0;background:#777"></body>' })
  const f = files[path]
  return f ? r.fulfill({ contentType: f[1], body: await readFile(f[0]) }) : r.abort()
})
await p.goto('http://pdf.local/')
const count = await p.evaluate(async () => {
  const lib = await import('/pdf.mjs')
  lib.GlobalWorkerOptions.workerSrc = '/pdf.worker.mjs'
  const doc = await lib.getDocument('/report.pdf').promise
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n),
      vp = page.getViewport({ scale: 1.4 }),
      c = document.createElement('canvas')
    c.width = vp.width
    c.height = vp.height
    c.id = 'p' + n
    c.style.display = 'block'
    document.body.append(c)
    await page.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise
  }
  return doc.numPages
})
for (let n = 1; n <= count; n++) await p.locator('#p' + n).screenshot({ path: `${out}/page-${n}.png` })
console.log('rendered', count, 'pages to', out)
await b.close()
