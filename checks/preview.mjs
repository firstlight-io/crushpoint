import { cp, mkdir, mkdtemp } from 'node:fs/promises'
import { rmSync } from 'node:fs'
import { resolve } from 'node:path'
import { preview } from 'vite'

// A concurrent Vite build replaces hashed worker URLs. Serve one immutable
// copy throughout a walkthrough, even across the cold-start rehearsals.
let outDir
export async function previewBuild(port) {
  if (!outDir) {
    await mkdir('dist-check', { recursive: true })
    const folder = await mkdtemp(resolve('dist-check', 'preview-'))
    process.once('exit', () => rmSync(folder, { recursive: true, force: true, maxRetries: 3 }))
    await cp('dist', folder, { recursive: true })
    outDir = folder
  }
  return preview({ build: { outDir }, preview: { host: '127.0.0.1', port, strictPort: true } })
}
