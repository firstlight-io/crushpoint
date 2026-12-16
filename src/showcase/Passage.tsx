import { useEffect, useRef, useState } from 'react'
import atlas from './walk.png'
import { Pause, Play, MoveHorizontal } from 'lucide-react'

// Full-bleed obsidian frontispiece: 2,600 walkers streaming through an illuminated
// architectural aperture. Supports both the discrete Widen/Narrow toggle and live
// drag scrubbing across the aperture width.
const tintMap: Record<number, string> = {
  0: '#e2e9f2', // luminous silver-white free flow
  1: '#9aa8bc', // architectural slate
  2: '#637185', // deep slate
  4: '#ff4f28', // critical compression vermilion
  5: '#ff7c42', // elevated compression orange
  6: '#f6c160', // warning compression amber
  7: '#86dacf', // sensor-teal flow tracer
}

function sprites(img: HTMLImageElement, k: number) {
  const tiles = document.createElement('canvas')
  const size = Math.max(20, Math.ceil(k * 46))
  tiles.width = 8 * size
  tiles.height = 8 * size
  const c = tiles.getContext('2d')!
  c.imageSmoothingQuality = 'high'

  const tmp = document.createElement('canvas')
  tmp.width = size
  tmp.height = size
  const tc = tmp.getContext('2d')!
  tc.imageSmoothingQuality = 'high'

  for (let i = 0; i < 8; i++)
    for (let j = 0; j < 8; j++) {
      c.globalAlpha = 0.45
      c.drawImage(img, i * 128, 8 * 128, 128, 128, i * size, j * size, size, size)
      c.globalAlpha = 1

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
  return compact ? width / 680 : Math.min(height / 820, width / 1280)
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
  // On desktop, compose the crowd cleanly on the right 62% so monumental typography
  // floats over deep obsidian air on the left with zero collision.
  const ox = width * (compact ? 0.52 : 0.675),
    oy = height * (compact ? 0.54 : 0.53)
  ctx.resetTransform()
  ctx.clearRect(0, 0, width, height)

  // Architectural survey dot grid across the full canvas
  const step = Math.max(20, Math.round(30 * k))
  ctx.fillStyle = 'rgba(255, 255, 255, 0.055)'
  for (let gx = step / 2; gx < width; gx += step) {
    for (let gy = step / 2; gy < height; gy += step) {
      ctx.fillRect(gx, gy, 1.2, 1.2)
    }
  }

  const angle = 0.3,
    c = Math.cos(angle),
    s = Math.sin(angle)
  const gap = 58 + aperture * 122
  const flowing = aperture > 0.55

  // State-driven atmospheric floor illumination beneath the compression arch
  ctx.save()
  ctx.setTransform(k, 0, 0, k, ox, oy)
  ctx.rotate(angle)
  const glowR = 270 + aperture * 45
  const grad = ctx.createRadialGradient(0, -42, 8, 0, -42, glowR)
  if (!flowing) {
    const str = (1 - aperture / 0.55) * 0.28 + 0.07
    grad.addColorStop(0, `rgba(255, 79, 40, ${str.toFixed(3)})`)
    grad.addColorStop(0.45, `rgba(255, 118, 60, ${(str * 0.36).toFixed(3)})`)
    grad.addColorStop(1, 'rgba(6, 7, 9, 0)')
  } else {
    const str = ((aperture - 0.55) / 0.45) * 0.2 + 0.06
    grad.addColorStop(0, `rgba(134, 218, 207, ${str.toFixed(3)})`)
    grad.addColorStop(0.5, `rgba(134, 218, 207, ${(str * 0.3).toFixed(3)})`)
    grad.addColorStop(1, 'rgba(6, 7, 9, 0)')
  }
  ctx.fillStyle = grad
  ctx.beginPath()
  ctx.arc(0, -42, glowR, 0, Math.PI * 2)
  ctx.fill()

  // Subtle concentric acoustic/density isoline rings around the bottleneck mouth
  ctx.strokeStyle = flowing ? 'rgba(134, 218, 207, 0.12)' : 'rgba(255, 85, 44, 0.16)'
  ctx.lineWidth = 1
  ctx.setLineDash([4, 6])
  for (const r of [90, 155]) {
    ctx.beginPath()
    ctx.arc(0, -28, r, Math.PI, Math.PI * 2)
    ctx.stroke()
  }
  ctx.setLineDash([])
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
    if (y * k < -oy - 32 || y * k > height - oy + 40 || x * k > width - ox + 45) continue
    if (!compact && x < (-width / k) * 0.31) continue
    const heat = Math.hypot(v * 0.95, u * 0.77) + (tone - 0.5) * 123
    const hot = heat < (out ? 68 : 162) * (1 - aperture * 0.68)
    const color = hot ? (shade < 0.5 ? 4 : shade < 0.78 ? 5 : 6) : shade < 0.52 ? 0 : shade < 0.8 ? 1 : shade < 0.92 ? 2 : 7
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

  // Matte architectural barrier walls + top specular catch-light + optical laser break-beam across the gap
  const edgeAccent = flowing ? '#86dacf' : '#ff4f28'
  ctx.save()
  ctx.setTransform(k, 0, 0, k, ox, oy)
  ctx.rotate(angle)

  // Luminous horizontal optical sensor beam spanning the doorway aperture
  ctx.strokeStyle = flowing ? 'rgba(134, 218, 207, 0.55)' : 'rgba(255, 79, 40, 0.75)'
  ctx.lineWidth = 1.6
  ctx.beginPath()
  ctx.moveTo(-gap - 10, -2)
  ctx.lineTo(gap + 10, -2)
  ctx.stroke()

  for (const side of [-1, 1]) {
    ctx.scale(side, 1)
    ctx.fillStyle = '#0e1117'
    ctx.shadowBlur = 20 * k
    ctx.shadowColor = 'rgba(0, 0, 0, 0.78)'
    ctx.shadowOffsetX = -8 * k
    ctx.shadowOffsetY = 12 * k
    ctx.fillRect(gap + 12, -3, 420 - gap, 15)
    ctx.shadowColor = 'transparent'
    ctx.fillStyle = '#202631'
    ctx.fillRect(gap + 12, -14, 420 - gap, 14)
    ctx.fillStyle = 'rgba(255, 255, 255, 0.2)'
    ctx.fillRect(gap + 12, -14, 420 - gap, 1.4)
    ctx.fillStyle = edgeAccent
    ctx.fillRect(gap + 12, -14, 4.5, 26)
    ctx.scale(side, 1)
  }

  // Live architectural CAD measurement pill across the moving aperture
  if (!compact) {
    const dimY = 40
    const meters = (1.2 + aperture * 2.3).toFixed(1) + ' m'
    const peak = (5.4 - aperture * 3.7).toFixed(1) + '/m²'
    ctx.strokeStyle = flowing ? 'rgba(134, 218, 207, 0.65)' : 'rgba(255, 85, 44, 0.8)'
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
    const pillW = 188,
      pillH = 26
    ctx.fillStyle = 'rgba(9, 11, 15, 0.94)'
    ctx.fillRect(-pillW / 2, dimY - pillH / 2, pillW, pillH)
    ctx.strokeStyle = flowing ? 'rgba(134, 218, 207, 0.5)' : 'rgba(255, 85, 44, 0.6)'
    ctx.lineWidth = 1
    ctx.strokeRect(-pillW / 2, dimY - pillH / 2, pillW, pillH)
    ctx.fillStyle = flowing ? '#86dacf' : '#ff7b5f'
    ctx.fillText(meters + ' · ' + peak + ' · ' + (flowing ? 'FREE' : 'ARCHED'), 0, dimY + 0.5)
  }
  ctx.restore()

  // Soft edge vignette so left typography and bottom seam blend seamlessly into #060709
  if (!compact) {
    const leftFade = ctx.createLinearGradient(0, 0, width * 0.46, 0)
    leftFade.addColorStop(0, '#060709')
    leftFade.addColorStop(0.68, 'rgba(6, 7, 9, 0.82)')
    leftFade.addColorStop(1, 'rgba(6, 7, 9, 0)')
    ctx.fillStyle = leftFade
    ctx.fillRect(0, 0, width * 0.48, height)
  }
  const bottomFade = ctx.createLinearGradient(0, height * 0.78, 0, height)
  bottomFade.addColorStop(0, 'rgba(6, 7, 9, 0)')
  bottomFade.addColorStop(1, '#060709')
  ctx.fillStyle = bottomFade
  ctx.fillRect(0, height * 0.78, width, height * 0.22)
}

export default function Passage({ fallback }: { fallback: string }) {
  const [failed, setFailed] = useState(false)
  const ref = useRef<HTMLCanvasElement>(null)
  const [playing, setPlaying] = useState(() => !matchMedia('(prefers-reduced-motion: reduce)').matches)
  const [wide, setWide] = useState(false)
  const [customAperture, setCustomAperture] = useState<number | null>(null)
  const time = useRef(0),
    aperture = useRef(0)

  const targetAperture = customAperture !== null ? customAperture : Number(wide)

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
        aperture.current = playing
          ? aperture.current + (targetAperture - aperture.current) * Math.min(1, dt * 7)
          : targetAperture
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
  }, [targetAperture, playing, failed])

  if (failed)
    return (
      <div className="passage venue-fallback">
        <img src={fallback} alt="Woxsen auditorium seating" />
      </div>
    )

  const meters = (1.2 + targetAperture * 2.3).toFixed(1)
  const density = (5.4 - targetAperture * 3.7).toFixed(1)
  const flowing = targetAperture > 0.55

  return (
    <div className="passage">
      <canvas ref={ref} aria-hidden="true" />
      <div className="art-controls" role="group" aria-label="Illustrative crowd flow">
        <button type="button" onClick={() => setPlaying(!playing)} aria-label={playing ? 'Pause illustration' : 'Play illustration'}>
          {playing ? <Pause /> : <Play />}
        </button>
        <button
          type="button"
          className={flowing ? 'wide' : ''}
          onClick={() => {
            const next = !flowing
            setWide(next)
            setCustomAperture(null)
          }}
          aria-pressed={flowing}
        >
          <MoveHorizontal />
          {flowing ? 'Narrow passage' : 'Widen passage'}
        </button>
        <label className="aperture-scrub desktop">
          <span className="sr-only">Adjust passage width</span>
          <input
            type="range"
            min={0}
            max={100}
            value={Math.round(targetAperture * 100)}
            onChange={(e) => {
              const v = Number(e.target.value) / 100
              setCustomAperture(v)
              setWide(v > 0.55)
            }}
          />
          <span className={'hud-pill ' + (flowing ? 'calm' : 'hot')}>
            {meters} m · {density} /m²
          </span>
        </label>
      </div>
    </div>
  )
}
