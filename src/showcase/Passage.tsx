import { useEffect, useRef, useState } from 'react'
import atlas from './walk.png'
import { Pause, Play, MoveHorizontal } from 'lucide-react'

// A moving frontispiece, independent of the measured Woxsen replay below.
// Positions use passage coordinates. The same walkers pass through either aperture.
// Bake shadows and resize once. Per-frame downsampling of the full atlas is
// expensive on integrated graphics and software-rendered Chromium.
function sprites(img: HTMLImageElement, k: number) {
  const tiles = document.createElement('canvas')
  const size = Math.max(20, Math.ceil(k * 46))
  tiles.width = 8 * size
  tiles.height = 8 * size
  const c = tiles.getContext('2d')!
  c.imageSmoothingQuality = 'high'
  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      c.globalAlpha = 0.19
      c.drawImage(img, i * 128, 8 * 128, 128, 128, i * size, j * size, size, size)
      c.globalAlpha = 1
      c.drawImage(img, i * 128, j * 128, 128, 128, i * size, j * size, size, size)
    }
  return { tiles, size }
}
function scaleOf({ width, height }: HTMLCanvasElement, compact: boolean) {
  return compact ? width / 730 : Math.min(height / 850, width / 1190)
}
function draw(
  ctx: CanvasRenderingContext2D,
  sheet: ReturnType<typeof sprites>,
  time: number,
  aperture: number,
  compact: boolean,
) {
  const { width, height } = ctx.canvas
  const k = scaleOf(ctx.canvas, compact)
  const ox = width * (compact ? 0.52 : 0.695),
    oy = height * (compact ? 0.52 : 0.54)
  ctx.resetTransform()
  ctx.clearRect(0, 0, width, height)
  const angle = 0.32,
    c = Math.cos(angle),
    s = Math.sin(angle)
  const gap = 60 + aperture * 115
  const walkers: number[][] = []
  let seed = 112
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) | 0) >>> 0) / 4294967296
  for (let i = 0; i < 2600; i++) {
    const r = ((i * 0.618033989 + time * 0.02) % 1) * 1040 - 845
    const lane = (rand() - 0.5) * 2
    const shade = rand(),
      tone = rand(),
      pace = rand()
    const out = r > 0
    const u = out ? r * 3.7 : r * 0.76
    const depth = Math.abs(u)
    const edge = out ? gap + depth * 0.82 : gap + (410 - gap) * (1 - Math.exp(-depth / 200))
    const v = lane * edge * (0.8 + rand() * 0.28) + Math.sin(u * 0.012 + lane * 2) * Math.min(depth * 0.12, 13)
    const x = v * c - u * s,
      y = u * c + v * s
    if (y * k < -oy - 32 || y * k > height - oy + 40 || x * k > width - ox + 45) continue
    if (!compact && x < (-width / k) * 0.264) continue
    const heat = Math.hypot(v * 0.95, u * 0.77) + (tone - 0.5) * 123
    const hot = heat < (out ? 68 : 162) * (1 - aperture * 0.68)
    const color = hot ? (shade < 0.5 ? 4 : shade < 0.78 ? 5 : 6) : shade < 0.53 ? 0 : shade < 0.8 ? 1 : shade < 0.95 ? 2 : 7
    walkers.push([x, y, color, Math.floor((pace * 8 + time * (out ? 8 : 3)) % 8)])
  }
  walkers.sort((a, b) => a[1] - b[1])
  const { tiles, size } = sheet
  for (const [x, y, color, phase] of walkers) {
    ctx.drawImage(
      tiles,
      phase * size,
      color * size,
      size,
      size,
      Math.round(ox + x * k - size * 0.625),
      Math.round(oy + y * k - (size * 74) / 128),
      size,
      size,
    )
  }
  ctx.save()
  ctx.setTransform(k, 0, 0, k, ox, oy)
  ctx.rotate(angle)
  for (const side of [-1, 1]) {
    ctx.scale(side, 1)
    ctx.fillStyle = '#c2c2b9'
    ctx.shadowBlur = 14 * k
    ctx.shadowColor = '#10152455'
    ctx.shadowOffsetX = -10 * k
    ctx.shadowOffsetY = 12 * k
    ctx.fillRect(gap + 12, -4, 326 - gap, 14)
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = '#fcfcf8'
    ctx.fillRect(gap + 12, -13, 326 - gap, 14)
    ctx.fillStyle = '#ff4319'
    ctx.fillRect(gap + 12, -13, 4, 23)
    ctx.scale(side, 1)
  }
  ctx.restore()
}

export default function Passage({ fallback }: { fallback: string }) {
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLCanvasElement>(null)
  const [playing, setPlaying] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [wide, setWide] = useState(false)
  const time = useRef(0),
    aperture = useRef(0)
  useEffect(() => {
    if (failed) return
    const canvas = ref.current!,
      ctx = canvas.getContext('2d')
    if (!ctx) {
      setFailed(true)
      return
    }
    const image = new Image()
    let sheet: ReturnType<typeof sprites> | undefined
    let raf = 0,
      visible = true,
      last = 0
    const render = (now: number) => {
      if (!visible || !sheet || document.hidden) return
      const dt = Math.min(0.06, (now - last) / 1000)
      if (dt >= 0.03 || !last) {
        if (playing) time.current += dt
        aperture.current = playing ? aperture.current + (Number(wide) - aperture.current) * Math.min(1, dt * 6) : Number(wide)
        draw(ctx, sheet, time.current, aperture.current, canvas.clientWidth <= 760)
        last = now
      }
      if (playing) raf = requestAnimationFrame(render)
    }
    const refresh = () => {
      cancelAnimationFrame(raf)
      const scale = Math.min(2, devicePixelRatio)
      canvas.width = Math.round(canvas.clientWidth * scale)
      canvas.height = Math.round(canvas.clientHeight * scale)
      if (image.naturalWidth) sheet = sprites(image, scaleOf(canvas, canvas.clientWidth <= 760))
      last = 0
      render(performance.now())
    }
    const io = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting
      refresh()
    })
    io.observe(canvas)
    const ro = new ResizeObserver(refresh)
    ro.observe(canvas)
    document.addEventListener('visibilitychange', refresh)
    image.onerror = () => setFailed(true)
    image.onload = refresh
    image.src = atlas
    return () => {
      cancelAnimationFrame(raf)
      ro.disconnect()
      io.disconnect()
      image.onload = null
      image.onerror = null
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [wide, playing, failed])
  if (failed)
    return (
      <div className="passage venue-fallback">
        <img src={fallback} alt="Woxsen auditorium seating" />
      </div>
    )
  return (
    <div className="passage">
      <canvas ref={ref} aria-hidden="true" />
      <div className="art-controls" role="group" aria-label="Illustrative crowd flow">
        <button onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause illustration' : 'Play illustration'}>
          {playing ? <Pause /> : <Play />}
        </button>
        <button onClick={() => setWide(!wide)} aria-pressed={wide}>
          <MoveHorizontal />
          {wide ? 'Narrow passage' : 'Widen passage'}
        </button>
      </div>
    </div>
  )
}
