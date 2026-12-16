import { useEffect, useRef, useState } from 'react'
import atlas from './walk.png'
import { Pause, Play, MoveHorizontal } from 'lucide-react'

// Moving obsidian frontispiece, independent of the measured Woxsen replay below.
// Remaps the baked walker sprite sheet into luminous dark-mode tones once per resize.
const tintMap: Record<number, string> = {
  0: '#d8e1ec', // cool silver-white free flow
  1: '#9aa8ba', // muted architectural slate
  2: '#6d7c8f', // deep slate
  4: '#ff522b', // critical compression vermilion
  5: '#ff7d45', // elevated compression orange
  6: '#f5be5b', // warning compression amber
  7: '#86dacf', // sensor-teal flow highlight
}

function sprites(img: HTMLImageElement, k: number) {
  const tiles = document.createElement('canvas')
  const size = Math.max(20, Math.ceil(k * 44))
  tiles.width = 8 * size
  tiles.height = 8 * size
  const c = tiles.getContext('2d')!
  c.imageSmoothingQuality = 'high'

  // Scratch tile used to tint each walker silhouette cleanly onto obsidian ground.
  const tmp = document.createElement('canvas')
  tmp.width = size
  tmp.height = size
  const tc = tmp.getContext('2d')!
  tc.imageSmoothingQuality = 'high'

  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      // Subtle grounded shadow
      c.globalAlpha = 0.42
      c.drawImage(img, i * 128, 8 * 128, 128, 128, i * size, j * size, size, size)
      c.globalAlpha = 1

      // Tint walker silhouette to high-contrast obsidian palette
      tc.globalCompositeOperation = 'source-over'
      tc.clearRect(0, 0, size, size)
      tc.drawImage(img, i * 128, j * 128, 128, 128, 0, 0, size, size)
      const tint = tintMap[j]
      if (tint) {
        tc.globalCompositeOperation = 'source-atop'
        tc.fillStyle = tint
        tc.fillRect(0, 0, size, size)
      }
      c.drawImage(tmp, i * size, j * size)
    }
  return { tiles, size }
}

function scaleOf({ width, height }: HTMLCanvasElement, compact: boolean) {
  return compact ? width / 700 : Math.min(height / 760, width / 1180)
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
  const ox = width * 0.5,
    oy = height * (compact ? 0.52 : 0.54)
  ctx.resetTransform()
  ctx.clearRect(0, 0, width, height)

  // Subtle architectural drafting dot grid inside the stage canvas
  const step = Math.max(18, Math.round(28 * k))
  ctx.fillStyle = 'rgba(255, 255, 255, 0.055)'
  for (let gx = step / 2; gx < width; gx += step) {
    for (let gy = step / 2; gy < height; gy += step) {
      ctx.fillRect(gx, gy, 1.2, 1.2)
    }
  }

  const angle = 0.28,
    c = Math.cos(angle),
    s = Math.sin(angle)
  const gap = 58 + aperture * 120

  // State-driven volumetric floor glow under the aperture (vermilion under crush -> cool teal when widened)
  ctx.save()
  ctx.setTransform(k, 0, 0, k, ox, oy)
  ctx.rotate(angle)
  const glowR = 230 + aperture * 40
  const grad = ctx.createRadialGradient(0, -35, 10, 0, -35, glowR)
  if (aperture < 0.55) {
    const strength = (1 - aperture / 0.55) * 0.24 + 0.06
    grad.addColorStop(0, `rgba(255, 77, 46, ${strength.toFixed(3)})`)
    grad.addColorStop(0.55, `rgba(255, 118, 66, ${(strength * 0.35).toFixed(3)})`)
    grad.addColorStop(1, 'rgba(7, 8, 10, 0)')
  } else {
    const strength = ((aperture - 0.55) / 0.45) * 0.16 + 0.05
    grad.addColorStop(0, `rgba(134, 218, 207, ${strength.toFixed(3)})`)
    grad.addColorStop(0.55, `rgba(134, 218, 207, ${(strength * 0.28).toFixed(3)})`)
    grad.addColorStop(1, 'rgba(7, 8, 10, 0)')
  }
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(0, -35, glowR, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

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
    const edge = out ? gap + depth * 0.82 : gap + (420 - gap) * (1 - Math.exp(-depth / 200))
    const v = lane * edge * (0.8 + rand() * 0.28) + Math.sin(u * 0.012 + lane * 2) * Math.min(depth * 0.12, 13)
    const x = v * c - u * s,
      y = u * c + v * s
    if (y * k < -oy - 32 || y * k > height - oy + 40 || x * k < -ox - 45 || x * k > width - ox + 45) continue
    const heat = Math.hypot(v * 0.95, u * 0.77) + (tone - 0.5) * 123
    const hot = heat < (out ? 68 : 162) * (1 - aperture * 0.68)
    const color = hot ? (shade < 0.5 ? 4 : shade < 0.78 ? 5 : 6) : shade < 0.52 ? 0 : shade < 0.8 ? 1 : shade < 0.93 ? 2 : 7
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

  // Matte titanium-charcoal barrier walls + specular top rim + state-driven aperture edges
  const flowing = aperture > 0.55
  const edgeAccent = flowing ? '#86dacf' : '#ff4d2e'
  ctx.save()
  ctx.setTransform(k, 0, 0, k, ox, oy)
  ctx.rotate(angle)
  for (const side of [-1, 1]) {
    ctx.scale(side, 1)
    ctx.fillStyle = '#101319'
    ctx.shadowBlur = 18 * k
    ctx.shadowColor = 'rgba(0, 0, 0, 0.72)'
    ctx.shadowOffsetX = -6 * k
    ctx.shadowOffsetY = 10 * k
    ctx.fillRect(gap + 12, -3, 460 - gap, 14)
    ctx.shadowColor = 'transparent'
    // Top face
    ctx.fillStyle = '#1e232c'
    ctx.fillRect(gap + 12, -13, 460 - gap, 13)
    // Specular 1px architectural top catch-light
    ctx.fillStyle = 'rgba(255, 255, 255, 0.16)'
    ctx.fillRect(gap + 12, -13, 460 - gap, 1.4)
    // Glowing aperture jamb edge
    ctx.fillStyle = edgeAccent
    ctx.fillRect(gap + 12, -13, 4, 24)
    ctx.scale(side, 1)
  }

  // Architectural CAD dimension line + obsidian telemetry pill directly across the aperture
  if (!compact) {
    const dimY = 38
    const meters = (1.2 + aperture * 2.3).toFixed(1) + ' m'
    const label = flowing ? 'FLOWING' : 'BOTTLENECK'
    ctx.strokeStyle = flowing ? 'rgba(134, 218, 207, 0.65)' : 'rgba(255, 77, 46, 0.78)'
    ctx.lineWidth = 1.4
    ctx.beginPath()
    ctx.moveTo(-gap - 8, dimY)
    ctx.lineTo(gap + 8, dimY)
    ctx.moveTo(-gap - 8, dimY - 6)
    ctx.lineTo(-gap - 8, dimY + 6)
    ctx.moveTo(gap + 8, dimY - 6)
    ctx.lineTo(gap + 8, dimY + 6)
    ctx.stroke()
    ctx.font = '600 12px "Geist Mono Variable", monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    const pillW = 158,
      pillH = 26
    ctx.fillStyle = 'rgba(11, 13, 17, 0.94)'
    ctx.fillRect(-pillW / 2, dimY - pillH / 2, pillW, pillH)
    ctx.strokeStyle = flowing ? 'rgba(134, 218, 207, 0.45)' : 'rgba(255, 77, 46, 0.58)'
    ctx.lineWidth = 1
    ctx.strokeRect(-pillW / 2, dimY - pillH / 2, pillW, pillH)
    ctx.fillStyle = flowing ? '#86dacf' : '#ff7b5f'
    ctx.fillText(meters + ' · ' + label, 0, dimY + 0.5)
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
      <div className="stage-chrome" aria-hidden="true">
        <span className="chrome-live">
          <i className={wide ? 'calm' : 'hot'} />
          Live bottleneck physics
        </span>
        <span className="chrome-meta">
          2,600 walkers · {wide ? '3.5 m opening · flowing' : '1.2 m opening · compression arch'}
        </span>
      </div>
      <canvas ref={ref} aria-hidden="true" />
      <div className="art-controls" role="group" aria-label="Illustrative crowd flow">
        <button type="button" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause illustration' : 'Play illustration'}>
          {playing ? <Pause /> : <Play />}
        </button>
        <button type="button" className={wide ? 'wide' : ''} onClick={() => setWide(!wide)} aria-pressed={wide}>
          <MoveHorizontal />
          {wide ? 'Narrow passage' : 'Widen passage'}
        </button>
      </div>
    </div>
  )
}
