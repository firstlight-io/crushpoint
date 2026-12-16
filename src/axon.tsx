// A-103 Axonometric: the venue as a cutaway architectural model.
// Materials follow photographs of the Woxsen hall taken on 16 Dec 2026:
// board-formed concrete, grey granite, light-oak desks, olive seats,
// dark grey doors and linear pendant lights. The floor stays flat because the
// simulation models a flat floor.
import { useEffect, useRef } from 'react'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js'
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { X, ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from 'lucide-react'
import type { Snapshot } from './engine'
import { banks, depth, doorPoint, pitch, type Door, type Venue } from './venue'
import { contours, displayStep, splat } from './fields'
import { rampColor } from './render'

export type AxonSensor = {
  id: string
  kind: 'counter' | 'density'
  at: { x: number; y: number }
  box?: { x: number; y: number; w: number; h: number }
  door?: number
  level?: 'info' | 'warning' | 'critical'
}

const WALL = 0.3,
  HEIGHT = 5.2,
  CUT = 1.1,
  DOOR_H = 2.2,
  CELL = displayStep
const C = {
  ground: 0x0b0c0e,
  concrete: '#cbc9c3',
  granite: '#b9b9b5',
  nosing: 0x1c1e21,
  poche: 0x26282b,
  oak: 0xd8c39b,
  seat: 0x5b4c3d,
  door: 0x3a3e43,
  stage: 0x35302b,
  lectern: 0x5a3825,
  teal: new THREE.Color('#89dacc'),
  red: new THREE.Color('#ff2e4d'),
  amber: new THREE.Color('#e8c547'),
  person: new THREE.Color('#ece6da'),
}
const arrows = { N: ArrowUp, S: ArrowDown, W: ArrowLeft, E: ArrowRight }

// Small seeded generator so the procedural textures never change between visits.
function rng(seed: number) {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function canvasTexture(size: number, draw: (c: CanvasRenderingContext2D, r: () => number) => void, seed: number) {
  const cv = document.createElement('canvas')
  cv.width = cv.height = size
  const c = cv.getContext('2d')!
  draw(c, rng(seed))
  const t = new THREE.CanvasTexture(cv)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.colorSpace = THREE.SRGBColorSpace
  t.anisotropy = 4
  return t
}

// Board-formed concrete: 1.2 × 2.4 m panels with tie holes. One tile = 2.4 m square.
const concreteTexture = () =>
  canvasTexture(
    512,
    (c, r) => {
      c.fillStyle = C.concrete
      c.fillRect(0, 0, 512, 512)
      for (let i = 0; i < 260; i++) {
        c.fillStyle = `rgba(${r() < 0.5 ? '90,88,84' : '255,255,250'},${0.02 + r() * 0.04})`
        const x = r() * 512,
          y = r() * 512,
          s = 8 + r() * 60
        c.beginPath()
        c.ellipse(x, y, s, s * (0.3 + r()), r() * 3, 0, Math.PI * 2)
        c.fill()
      }
      c.strokeStyle = 'rgba(70,68,64,0.35)'
      c.lineWidth = 2
      c.beginPath()
      c.moveTo(256, 0)
      c.lineTo(256, 512)
      c.moveTo(0, 1)
      c.lineTo(512, 1)
      c.moveTo(1, 0)
      c.lineTo(1, 512)
      c.stroke()
      c.fillStyle = 'rgba(55,53,50,0.55)'
      for (const px of [64, 192, 320, 448]) for (const py of [96, 416]) c.fillRect(px - 2, py - 2, 5, 5)
    },
    7,
  )

// Grey granite with the long swirls visible in the photographs. One tile = 2.4 m square.
const graniteTexture = () =>
  canvasTexture(
    512,
    (c, r) => {
      c.fillStyle = C.granite
      c.fillRect(0, 0, 512, 512)
      for (let i = 0; i < 900; i++) {
        c.fillStyle = `rgba(${r() < 0.55 ? '60,60,62' : '240,240,238'},${0.05 + r() * 0.12})`
        c.fillRect(r() * 512, r() * 512, 1 + r() * 2, 1 + r() * 2)
      }
      c.lineCap = 'round'
      for (let i = 0; i < 34; i++) {
        c.strokeStyle = `rgba(${r() < 0.6 ? '80,80,82' : '235,235,232'},${0.06 + r() * 0.1})`
        c.lineWidth = 1 + r() * 4
        let x = r() * 512,
          y = r() * 512
        c.beginPath()
        c.moveTo(x, y)
        for (let k = 0; k < 5; k++) {
          const nx = x + 40 + r() * 90,
            ny = y + (r() - 0.5) * 60
          c.quadraticCurveTo(x + 30, y + (r() - 0.5) * 90, nx, ny)
          x = nx
          y = ny
        }
        c.stroke()
      }
      c.strokeStyle = 'rgba(90,90,92,0.45)'
      c.lineWidth = 1.5
      c.strokeRect(0.5, 0.5, 256, 512)
      c.strokeRect(256.5, 0.5, 255, 512)
    },
    11,
  )

const blobTexture = () => {
  const cv = document.createElement('canvas')
  cv.width = cv.height = 64
  const c = cv.getContext('2d')!
  const g = c.createRadialGradient(32, 32, 2, 32, 32, 31)
  g.addColorStop(0, 'rgba(0,0,0,0.55)')
  g.addColorStop(1, 'rgba(0,0,0,0)')
  c.fillStyle = g
  c.fillRect(0, 0, 64, 64)
  return new THREE.CanvasTexture(cv)
}

const screenTexture = () =>
  canvasTexture(
    512,
    (c) => {
      c.fillStyle = '#f4f2ec'
      c.fillRect(0, 0, 512, 512)
      c.fillStyle = '#2b2e32'
      c.font = '600 54px Geist Variable, sans-serif'
      c.textAlign = 'center'
      c.fillText('Crushpoint Live', 256, 250)
      c.font = '400 26px Geist Variable, sans-serif'
      c.fillStyle = '#6d6a64'
      c.fillText('crowd safety monitor', 256, 300)
    },
    3,
  )

type Built = { dispose: () => void }

class AxonScene {
  renderer: THREE.WebGLRenderer
  scene = new THREE.Scene()
  camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 400)
  controls: OrbitControls
  composer: EffectComposer
  bloom: UnrealBloomPass
  people!: THREE.InstancedMesh
  blobs!: THREE.InstancedMesh
  reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  private sensorKey = ''
  private contour!: THREE.BufferGeometry
  private segments: number[] = []
  private heatTick = -100
  heat!: THREE.Mesh
  heatData!: Uint8Array
  heatTex!: THREE.DataTexture
  heatGrid!: Float32Array
  cols = 0
  rows = 0
  doorParts: { leaves: THREE.Object3D[]; barrier: THREE.Mesh; strip: THREE.MeshBasicMaterial; sign: THREE.MeshBasicMaterial }[] = []
  sensorGroup = new THREE.Group()
  sensorMats = new Map<string, THREE.MeshBasicMaterial>()
  tx = new Float32Array(0)
  tz = new Float32Array(0)
  px = new Float32Array(0)
  pz = new Float32Array(0)
  dens = new Float32Array(0)
  alive = new Uint8Array(0)
  venue!: Venue
  built: Built | null = null
  raf = 0
  last = performance.now()
  frameMs = 16
  slow = 0
  lite = false
  time = 0
  onFrame: () => void = () => {}
  private m = new THREE.Matrix4()
  private col = new THREE.Color()

  constructor(private host: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
    this.renderer.setClearColor(C.ground)
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping
    this.renderer.toneMappingExposure = 1.05
    this.renderer.domElement.setAttribute('aria-hidden', 'true')
    host.appendChild(this.renderer.domElement)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement)
    this.controls.enableDamping = !this.reduced
    this.controls.dampingFactor = 0.1
    this.controls.minZoom = 0.7
    this.controls.maxZoom = 4
    this.controls.minPolarAngle = THREE.MathUtils.degToRad(30)
    this.controls.maxPolarAngle = THREE.MathUtils.degToRad(70)
    this.controls.screenSpacePanning = true
    this.scene.add(new THREE.HemisphereLight(0xf2f5ff, 0x4a4742, 1.7))
    const sun = new THREE.DirectionalLight(0xfff8ee, 2.1)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    sun.shadow.bias = -0.0004
    sun.shadow.normalBias = 0.02
    this.scene.add(sun, sun.target)
    this.scene.userData.sun = sun
    this.scene.add(this.sensorGroup)
    this.composer = new EffectComposer(this.renderer)
    this.composer.addPass(new RenderPass(this.scene, this.camera))
    this.bloom = new UnrealBloomPass(new THREE.Vector2(256, 256), 0.26, 0.35, 1.1)
    this.composer.addPass(this.bloom)
    this.composer.addPass(new OutputPass())
    addEventListener('resize', this.resize)
    this.loop()
  }

  dispose() {
    cancelAnimationFrame(this.raf)
    removeEventListener('resize', this.resize)
    this.built?.dispose()
    this.setSensors([])
    this.controls.dispose()
    this.composer.passes.forEach(pass => pass.dispose())
    this.composer.dispose()
    this.scene.userData.sun.shadow.dispose()
    this.renderer.dispose()
    this.renderer.domElement.remove()
  }

  setLite(lite: boolean) {
    this.lite = lite
    this.bloom.enabled = !lite
    this.renderer.setPixelRatio(lite ? 1 : Math.min(devicePixelRatio, 1.5))
    this.resize()
  }

  build(v: Venue) {
    this.built?.dispose()
    this.sensorKey = 'reset'
    this.heatTick = -100
    this.venue = v
    const g = new THREE.Group()
    const disposables: { dispose: () => void }[] = []
    const keep = <T extends { dispose: () => void }>(x: T) => (disposables.push(x), x)
    const box = (w: number, h: number, d: number, mat: THREE.Material | THREE.Material[], x: number, y: number, z: number, shadow = true) => {
      const m = new THREE.Mesh(keep(new THREE.BoxGeometry(w, h, d)), mat)
      m.position.set(x, y, z)
      m.castShadow = shadow
      m.receiveShadow = true
      g.add(m)
      return m
    }

    // Ground, soft contact shadow and floor.
    const ground = new THREE.Mesh(keep(new THREE.PlaneGeometry(400, 400)), keep(new THREE.MeshStandardMaterial({ color: C.ground, roughness: 1 })))
    ground.rotation.x = -Math.PI / 2
    ground.position.set(v.w / 2, -0.32, v.h / 2)
    ground.receiveShadow = true
    g.add(ground)
    const contact = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(v.w + 6, v.h + 6)),
      keep(new THREE.MeshBasicMaterial({ map: keep(blobTexture()), transparent: true, depthWrite: false, opacity: 0.9 })),
    )
    contact.rotation.x = -Math.PI / 2
    contact.position.set(v.w / 2, -0.31, v.h / 2)
    g.add(contact)
    const granite = keep(graniteTexture())
    granite.repeat.set(v.w / 2.4, v.h / 2.4)
    const floorMat = keep(new THREE.MeshStandardMaterial({ map: granite, roughness: 0.42, metalness: 0.02 }))
    const slabSide = keep(new THREE.MeshStandardMaterial({ color: C.poche, roughness: 0.9 }))
    box(v.w + WALL * 2, 0.3, v.h + WALL * 2, [slabSide, slabSide, floorMat, slabSide, slabSide, slabSide], v.w / 2, -0.15, v.h / 2, false)

    // Walls: north and west full height, south and east cut down for the view.
    const concrete = keep(concreteTexture())
    const wallMat = (len: number, h: number) => {
      const t = concrete.clone()
      t.needsUpdate = true
      t.repeat.set(len / 2.4, h / 2.4)
      keep(t)
      return keep(new THREE.MeshStandardMaterial({ map: t, roughness: 0.95 }))
    }
    const poche = keep(new THREE.MeshStandardMaterial({ color: C.poche, roughness: 0.9 }))
    const sides: { side: Door['side']; len: number; cut: boolean }[] = [
      { side: 'N', len: v.w, cut: false },
      { side: 'W', len: v.h, cut: false },
      { side: 'S', len: v.w, cut: true },
      { side: 'E', len: v.h, cut: true },
    ]
    for (const { side, len, cut } of sides) {
      const top = cut ? CUT : HEIGHT
      const openings = v.doors
        .map((d) => (d.side === side ? [Math.max(0, d.at - d.width / 2), Math.min(len, d.at + d.width / 2)] : null))
        .filter((o): o is number[] => !!o)
        .sort((a, b) => a[0] - b[0])
      const pieces: [number, number, number, number][] = []
      let from = -WALL
      for (const [a, b] of openings) {
        pieces.push([from, a, 0, top])
        if (!cut) pieces.push([a, b, DOOR_H, top])
        from = b
      }
      pieces.push([from, len + WALL, 0, top])
      for (const [a, b, y0, y1] of pieces) {
        if (b - a < 0.01 || y1 - y0 < 0.01) continue
        const mid = (a + b) / 2,
          l = b - a,
          hh = y1 - y0
        const face = wallMat(l, hh)
        const mats = side === 'N' || side === 'S' ? [poche, poche, poche, poche, face, face] : [face, face, poche, poche, poche, poche]
        if (side === 'N') box(l, hh, WALL, mats, mid, y0 + hh / 2, -WALL / 2)
        if (side === 'S') box(l, hh, WALL, mats, mid, y0 + hh / 2, v.h + WALL / 2)
        if (side === 'W') box(WALL, hh, l, mats, -WALL / 2, y0 + hh / 2, mid)
        if (side === 'E') box(WALL, hh, l, mats, v.w + WALL / 2, y0 + hh / 2, mid)
      }
    }

    // Doors: dark grey leaves with warm glass slits, exit signs and a threshold light.
    this.doorParts = []
    const doorMat = keep(new THREE.MeshStandardMaterial({ color: C.door, roughness: 0.6 }))
    const slitMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color('#ffd7a0').multiplyScalar(1.6) }))
    v.doors.forEach((d) => {
      const p = doorPoint(v, d)
      const horizontal = d.side === 'N' || d.side === 'S'
      const out = d.side === 'N' ? -1 : d.side === 'S' ? 1 : d.side === 'W' ? -1 : 1
      const leaves: THREE.Object3D[] = []
      const count = d.width >= 1.6 ? 2 : 1
      const lw = d.width / count
      for (let k = 0; k < count; k++) {
        const hinge = new THREE.Group()
        const along = k === 0 ? -d.width / 2 : d.width / 2
        if (horizontal) hinge.position.set(p.x + along, 0, p.y + out * WALL)
        else hinge.position.set(p.x + out * WALL, 0, p.y + along)
        const leaf = new THREE.Mesh(keep(new THREE.BoxGeometry(horizontal ? lw : 0.05, DOOR_H - 0.05, horizontal ? 0.05 : lw)), doorMat)
        const dir = k === 0 ? 1 : -1
        if (horizontal) leaf.position.set((dir * lw) / 2, DOOR_H / 2, 0)
        else leaf.position.set(0, DOOR_H / 2, (dir * lw) / 2)
        leaf.castShadow = true
        const slit = new THREE.Mesh(keep(new THREE.BoxGeometry(horizontal ? 0.1 : 0.06, 0.75, horizontal ? 0.06 : 0.1)), slitMat)
        if (horizontal) slit.position.set((dir * lw) / 2 + (dir * -lw) / 4, DOOR_H * 0.62, 0)
        else slit.position.set(0, DOOR_H * 0.62, (dir * lw) / 2 + (dir * -lw) / 4)
        hinge.add(leaf, slit)
        hinge.userData = { horizontal, dir, out }
        g.add(hinge)
        leaves.push(hinge)
      }
      const strip = keep(new THREE.MeshBasicMaterial({ color: C.teal.clone().multiplyScalar(1.8), transparent: true, opacity: 0.9 }))
      const s = new THREE.Mesh(keep(new THREE.BoxGeometry(horizontal ? d.width : 0.12, 0.02, horizontal ? 0.12 : d.width)), strip)
      s.position.set(p.x, 0.012, p.y)
      g.add(s)
      const barrier = box(horizontal ? d.width : 0.12, 1.1, horizontal ? 0.12 : d.width, keep(new THREE.MeshStandardMaterial({ color: C.red, emissive: C.red, emissiveIntensity: 0.6 })), p.x, 0.55, p.y)
      barrier.visible = false
      const sign = keep(new THREE.MeshBasicMaterial({ color: C.teal.clone().multiplyScalar(2.2) }))
      const sg = new THREE.Mesh(keep(new THREE.BoxGeometry(horizontal ? 0.5 : 0.08, 0.18, horizontal ? 0.08 : 0.5)), sign)
      sg.position.set(p.x - (horizontal ? 0 : out * 0.2), DOOR_H + 0.35, p.y - (horizontal ? out * 0.2 : 0))
      g.add(sg)
      this.doorParts.push({ leaves, barrier, strip, sign })
    })

    // Fixtures: stage with lectern and screen, desks, barriers.
    const stageMat = keep(new THREE.MeshStandardMaterial({ color: C.stage, roughness: 0.7 }))
    const oakMat = keep(new THREE.MeshStandardMaterial({ color: C.oak, roughness: 0.65 }))
    const darkMat = keep(new THREE.MeshStandardMaterial({ color: 0x2b2d30, roughness: 0.6 }))
    for (const f of v.objects) {
      if (f.kind === 'stage') {
        box(f.w, 0.9, f.h, stageMat, f.x + f.w / 2, 0.45, f.y + f.h / 2)
        box(f.w, 0.06, 0.08, oakMat, f.x + f.w / 2, 0.9, f.y + f.h)
        box(0.65, 1.15, 0.5, keep(new THREE.MeshStandardMaterial({ color: C.lectern, roughness: 0.55 })), f.x + f.w * 0.78, 0.9 + 0.575, f.y + f.h * 0.6)
        const sw = Math.min(f.w * 0.55, 9),
          sh = sw * 0.56
        const screen = new THREE.Mesh(
          keep(new THREE.PlaneGeometry(sw, sh)),
          keep(new THREE.MeshBasicMaterial({ map: keep(screenTexture()), color: new THREE.Color(0.82, 0.82, 0.82) })),
        )
        screen.position.set(f.x + f.w / 2, Math.min(HEIGHT - 0.4 - sh / 2, 1.6 + sh / 2), 0.02)
        g.add(screen)
      } else if (f.kind === 'desk') {
        box(f.w, 0.86, f.h, darkMat, f.x + f.w / 2, 0.43, f.y + f.h / 2)
        box(f.w + 0.04, 0.04, f.h + 0.04, oakMat, f.x + f.w / 2, 0.88, f.y + f.h / 2)
      } else {
        box(f.w, 1.1, f.h, keep(new THREE.MeshStandardMaterial({ color: 0x55595e, roughness: 0.4, metalness: 0.5 })), f.x + f.w / 2, 0.55, f.y + f.h / 2)
      }
    }

    // Seats and continuous oak desks, row by row.
    const seatCount = v.seats.banks * v.seats.rows * v.seats.cols
    const chair = mergeGeometries([
      new THREE.BoxGeometry(0.46, 0.08, 0.42).translate(0, 0.45, 0.04),
      new THREE.BoxGeometry(0.46, 0.55, 0.07).translate(0, 0.74, 0.25),
      new THREE.BoxGeometry(0.05, 0.45, 0.05).translate(0, 0.22, 0.1),
    ])!
    keep(chair)
    const seats = new THREE.InstancedMesh(chair, keep(new THREE.MeshStandardMaterial({ color: C.seat, roughness: 0.92 })), seatCount)
    const deskTop = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 0.035, 0.32)), oakMat, v.seats.banks * v.seats.rows)
    const deskFront = new THREE.InstancedMesh(keep(new THREE.BoxGeometry(1, 0.42, 0.025)), oakMat, v.seats.banks * v.seats.rows)
    let si = 0,
      di = 0
    const m = new THREE.Matrix4()
    for (const b of banks(v)) {
      for (let r = 0; r < v.seats.rows; r++) {
        const y0 = b.y + r * depth
        for (let c = 0; c < v.seats.cols; c++) {
          m.makeTranslation(b.x + (c + 0.5) * pitch, 0, y0 + depth * 0.58)
          seats.setMatrixAt(si++, m)
        }
        m.makeScale(b.w, 1, 1).setPosition(b.x + b.w / 2, 0.74, y0 + 0.2)
        deskTop.setMatrixAt(di, m)
        m.makeScale(b.w, 1, 1).setPosition(b.x + b.w / 2, 0.52, y0 + 0.06)
        deskFront.setMatrixAt(di++, m)
      }
    }
    for (const im of [seats, deskTop, deskFront]) {
      im.castShadow = im.receiveShadow = true
      g.add(im)
    }

    // Linear pendant lights in rows, as in the hall.
    const lightMat = keep(new THREE.MeshBasicMaterial({ color: new THREE.Color(1.2, 1.2, 1.1), transparent: true, opacity: 0.32, depthWrite: false }))
    const wires: number[] = []
    const lampY = HEIGHT - 0.55
    for (let z = 3; z < v.h - 1; z += 3.2)
      for (let x = 2.2; x < v.w - 1.5; x += 4.2) {
        const lx = x + ((Math.round(z) % 2) * 1.4),
          len = 1.7
        if (lx + len / 2 > v.w - 0.5) continue
        // Seen from above, the pendants read as glowing bars.
        const tube = new THREE.Mesh(keep(new THREE.BoxGeometry(len, 0.07, 0.11)), lightMat)
        tube.position.set(lx, lampY, z)
        g.add(tube)
        wires.push(lx - len / 2 + 0.1, lampY, z, lx - len / 2 + 0.1, HEIGHT, z, lx + len / 2 - 0.1, lampY, z, lx + len / 2 - 0.1, HEIGHT, z)
      }
    const wireGeo = keep(new THREE.BufferGeometry())
    wireGeo.setAttribute('position', new THREE.Float32BufferAttribute(wires, 3))
    g.add(new THREE.LineSegments(wireGeo, keep(new THREE.LineBasicMaterial({ color: 0x55585c, transparent: true, opacity: 0.6 }))))

    // Density glow across the floor.
    this.cols = Math.ceil(v.w / CELL)
    this.rows = Math.ceil(v.h / CELL)
    this.heatGrid = new Float32Array(this.cols * this.rows)
    this.heatData = new Uint8Array(this.cols * this.rows * 4)
    this.heatTex = keep(new THREE.DataTexture(this.heatData, this.cols, this.rows, THREE.RGBAFormat))
    this.heatTex.magFilter = this.heatTex.minFilter = THREE.LinearFilter
    this.heatTex.colorSpace = THREE.SRGBColorSpace
    this.heatTex.flipY = false
    this.heatTex.needsUpdate = true
    this.heat = new THREE.Mesh(
      keep(new THREE.PlaneGeometry(this.cols * CELL, this.rows * CELL)),
      keep(new THREE.MeshBasicMaterial({ map: this.heatTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 })),
    )
    this.heat.rotation.x = -Math.PI / 2
    this.heat.position.set((this.cols * CELL) / 2, 0.02, (this.rows * CELL) / 2)
    this.heat.renderOrder = 1
    g.add(this.heat)
    this.contour = keep(new THREE.BufferGeometry())
    this.contour.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.cols * this.rows * 12), 3).setUsage(THREE.DynamicDrawUsage))
    this.contour.setDrawRange(0, 0)
    const line = new THREE.LineSegments(this.contour, keep(new THREE.LineBasicMaterial({ color: 0xffe49d })))
    line.frustumCulled = false
    g.add(line)

    // People: 1.7 m capsules with soft blob shadows.
    const n = v.n
    const body = keep(new THREE.CapsuleGeometry(0.21, 1.28, 3, 8).translate(0, 0.85, 0))
    this.people = new THREE.InstancedMesh(body, keep(new THREE.MeshStandardMaterial({ roughness: 0.65 })), n)
    this.people.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.people.setColorAt(0, C.person)
    this.people.count = 0
    this.people.frustumCulled = false
    const blob = keep(new THREE.PlaneGeometry(0.95, 0.95).rotateX(-Math.PI / 2))
    this.blobs = new THREE.InstancedMesh(blob, keep(new THREE.MeshBasicMaterial({ map: keep(blobTexture()), transparent: true, depthWrite: false })), n)
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    this.blobs.count = 0
    this.blobs.frustumCulled = false
    this.blobs.renderOrder = 2
    g.add(this.people, this.blobs)
    this.tx = new Float32Array(n)
    this.tz = new Float32Array(n)
    this.px = new Float32Array(n)
    this.pz = new Float32Array(n)
    this.dens = new Float32Array(n)
    this.alive = new Uint8Array(n)

    this.scene.add(g)
    // Shadows from the static architecture are rendered once.
    const sun = this.scene.userData.sun as THREE.DirectionalLight
    sun.position.set(v.w * 0.15, 30, v.h * 0.85)
    sun.target.position.set(v.w / 2, 0, v.h / 2)
    const r = Math.max(v.w, v.h) * 0.8
    Object.assign(sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 1, far: 80 })
    sun.shadow.camera.updateProjectionMatrix()
    this.renderer.shadowMap.needsUpdate = true
    this.frameView(true)
    this.built = {
      dispose: () => {
        this.scene.remove(g)
        g.traverse(obj => { if (obj instanceof THREE.InstancedMesh) obj.dispose() })
        disposables.forEach((d) => d.dispose())
      },
    }
  }

  frameView(reset = false) {
    const v = this.venue
    const target = new THREE.Vector3(v.w / 2, 1.2, v.h / 2)
    if (reset) {
      const az = THREE.MathUtils.degToRad(32),
        el = THREE.MathUtils.degToRad(36),
        r = 80
      this.camera.position.set(target.x + r * Math.sin(az) * Math.cos(el), target.y + r * Math.sin(el), target.z + r * Math.cos(az) * Math.cos(el))
      this.controls.target.copy(target)
      this.camera.zoom = 1
      this.controls.minAzimuthAngle = az - THREE.MathUtils.degToRad(60)
      this.controls.maxAzimuthAngle = az + THREE.MathUtils.degToRad(60)
    }
    this.resize()
  }

  resize = () => {
    const w = this.host.clientWidth,
      h = this.host.clientHeight
    if (!w || !h || !this.venue) return
    const v = this.venue
    // Fit the diagonal of the room with a margin, whatever the aspect.
    const span = Math.hypot(v.w, v.h) * 0.43
    const aspect = w / h
    const half = aspect >= 1 ? span : span / aspect
    this.camera.left = -half * aspect
    this.camera.right = half * aspect
    this.camera.top = half
    this.camera.bottom = -half
    this.camera.updateProjectionMatrix()
    this.renderer.setSize(w, h, false)
    this.composer.setSize(w, h)
    this.bloom.resolution.set(w / 2, h / 2)
  }

  setFrame(f?: Snapshot) {
    if (!f || !this.venue) return
    const pts = f.points,
      n = Math.min(this.tx.length, pts.length / 5)
    for (let i = 0; i < n; i++) {
      const x = pts[i * 5]
      if (x < 0) {
        this.alive[i] = 0
        continue
      }
      const z = pts[i * 5 + 1]
      if (!this.alive[i] || Math.hypot(x - this.px[i], z - this.pz[i]) > 3) {
        this.px[i] = x
        this.pz[i] = z
      }
      this.alive[i] = 1
      this.tx[i] = x
      this.tz[i] = z
      this.dens[i] = pts[i * 5 + 4]
    }
    // Door states.
    f.stats.closed.forEach((closed, d) => {
      const part = this.doorParts[d]
      if (!part) return
      part.barrier.visible = closed
      part.strip.color.copy(closed ? C.red : C.teal).multiplyScalar(1.8)
      part.sign.color.copy(closed ? C.red : C.teal).multiplyScalar(2.2)
      for (const leaf of part.leaves) leaf.userData.open = !closed
    })
    // Use the same display estimate as Plan. Limit texture uploads at 1x.
    if (f.stats.tick >= this.heatTick && f.stats.tick - this.heatTick < 2 && f.stats.left) return
    this.heatTick = f.stats.tick
    const g = this.heatGrid, d = this.heatData
    splat(pts, this.cols, this.rows, g)
    const path = contours(g, this.cols, this.rows, CELL, 3, this.segments)
    const attr = this.contour.getAttribute('position')
    for (let i = 0; i < path.length; i += 2) attr.setXYZ(i/2, path[i], 0.04, path[i+1])
    attr.needsUpdate = true
    this.contour.setDrawRange(0, path.length/2)
    d.fill(0)
    for (let r = 0; r < this.rows; r++)
      for (let c = 0; c < this.cols; c++) {
        const val = g[r*this.cols+c]
        if (val <= 1.2) continue
        const k = ((this.rows - 1 - r) * this.cols + c) * 4
        const [R, G, B] = rampColor(val)
        d[k] = R
        d[k + 1] = G
        d[k + 2] = B
        d[k + 3] = Math.round(255 * Math.min(0.78, Math.max(0, (val - 1.2) / 2.6)))
      }
    this.heatTex.needsUpdate = true
  }

  setSensors(sensors: AxonSensor[] = []) {
    const key = sensors.map(s => s.id + s.level).join('|')
    if (key === this.sensorKey) return
    this.sensorKey = key
    for (const child of this.sensorGroup.children) {
      if (child instanceof THREE.Mesh || child instanceof THREE.LineSegments) {
        child.geometry.dispose()
        child.material.dispose()
      }
    }
    this.sensorGroup.clear()
    this.sensorMats.clear()
    for (const s of sensors) {
      const level = s.level
      const color = level === 'critical' ? C.red : level === 'warning' ? C.amber : C.teal
      const mat = new THREE.MeshBasicMaterial({ color: color.clone().multiplyScalar(level ? 2.4 : 1.4), transparent: true, opacity: level ? 1 : 0.85 })
      mat.userData.alert = !!level
      this.sensorMats.set(s.id, mat)
      if (s.kind === 'density' && s.box) {
        const { x, y, w, h } = s.box
        const puck = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.08, 16), mat)
        puck.position.set(x + w / 2, HEIGHT - 0.25, y + h / 2)
        const frame = new THREE.LineSegments(
          new THREE.EdgesGeometry(new THREE.BoxGeometry(w, 0.01, h)),
          new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: level ? 0.95 : 0.35 }),
        )
        frame.position.set(x + w / 2, 0.04, y + h / 2)
        const beam = new THREE.LineSegments(
          new THREE.BufferGeometry().setFromPoints([
            new THREE.Vector3(x + w / 2, HEIGHT - 0.3, y + h / 2),
            new THREE.Vector3(x, 0.05, y),
            new THREE.Vector3(x + w / 2, HEIGHT - 0.3, y + h / 2),
            new THREE.Vector3(x + w, 0.05, y + h),
          ]),
          new THREE.LineBasicMaterial({ color: color, transparent: true, opacity: level ? 0.5 : 0.12 }),
        )
        this.sensorGroup.add(puck, frame, beam)
      } else if (s.kind === 'counter' && s.door !== undefined) {
        const d = this.venue.doors[s.door]
        const p = doorPoint(this.venue, d)
        const horizontal = d.side === 'N' || d.side === 'S'
        const beam = new THREE.Mesh(new THREE.BoxGeometry(horizontal ? d.width : 0.03, 0.03, horizontal ? 0.03 : d.width), mat)
        beam.position.set(p.x, 1.15, p.y)
        this.sensorGroup.add(beam)
      }
    }
  }

  private loop = () => {
    this.raf = requestAnimationFrame(this.loop)
    if (document.hidden) return
    const now = performance.now()
    const dt = Math.min(0.05, (now - this.last) / 1000)
    this.last = now
    this.time += dt
    this.frameMs = this.frameMs * 0.95 + dt * 1000 * 0.05
    if (!this.lite && this.frameMs > 26) {
      this.slow += dt
      if (this.slow > 3) this.setLite(true)
    } else this.slow = 0
    this.controls.update()
    if (this.venue) {
      const k = this.reduced ? 1 : 1 - Math.exp(-dt * 14)
      let count = 0
      for (let i = 0; i < this.tx.length; i++) {
        if (!this.alive[i]) continue
        this.px[i] += (this.tx[i] - this.px[i]) * k
        this.pz[i] += (this.tz[i] - this.pz[i]) * k
        this.m.makeTranslation(this.px[i], 0, this.pz[i])
        this.people.setMatrixAt(count, this.m)
        this.blobs.setMatrixAt(count, this.m)
        const dd = this.dens[i]
        const t = Math.min(1, Math.max(0, (dd - 1.5) / 1.5))
        const [R, G, B] = rampColor(dd)
        this.col.setRGB(R / 255, G / 255, B / 255, THREE.SRGBColorSpace)
        this.col.lerpColors(C.person, this.col, t)
        if (dd >= 4) this.col.multiplyScalar(1 + Math.min(1.2, (dd - 4) * 0.6))
        this.people.setColorAt(count, this.col)
        count++
      }
      this.people.count = count
      this.blobs.count = count
      this.people.instanceMatrix.needsUpdate = true
      this.blobs.instanceMatrix.needsUpdate = true
      if (this.people.instanceColor) this.people.instanceColor.needsUpdate = true
      // Door leaves swing open or shut.
      for (const part of this.doorParts)
        for (const leaf of part.leaves) {
          const { horizontal, dir, out } = leaf.userData
          const target = leaf.userData.open === false ? 0 : (Math.PI / 2) * dir * out * (horizontal ? -1 : 1)
          leaf.rotation.y += (target - leaf.rotation.y) * (this.reduced ? 1 : Math.min(1, dt * 6))
        }
      // Alerting sensors pulse.
      const pulse = this.reduced ? 1 : 0.55 + 0.45 * Math.sin(this.time * 6)
      this.sensorMats.forEach((mat) => {
        if (mat.userData.alert) mat.opacity = pulse
      })
    }
    if (this.lite) this.renderer.render(this.scene, this.camera)
    else this.composer.render()
    this.onFrame()
  }
}

export default function Axon({
  venue,
  frame,
  onDoor,
  sensors,
  onUnavailable,
}: {
  onUnavailable: () => void
  venue: Venue
  frame?: Snapshot
  onDoor?: (d: number) => void
  sensors?: AxonSensor[]
}) {
  const host = useRef<HTMLDivElement>(null)
  const scene = useRef<AxonScene | null>(null)
  const tags = useRef<(HTMLButtonElement | null)[]>([])
  useEffect(() => {
    const el = host.current!
    let s: AxonScene
    try {
      s = new AxonScene(el)
    } catch {
      onUnavailable()
      return
    }
    s.renderer.domElement.addEventListener('webglcontextlost', onUnavailable)
    const size = new ResizeObserver(s.resize)
    size.observe(el)
    const key = (event: KeyboardEvent) => {
      if (event.altKey || event.metaKey || event.ctrlKey || document.querySelector('dialog[open]')) return
      if (event.key === '0') s.frameView(true)
      if (event.target !== el) return
      if (event.key === '+' || event.key === '-' || event.key === '=') {
        s.camera.zoom = THREE.MathUtils.clamp(s.camera.zoom * (event.key === '-' ? 0.8 : 1.25), 0.7, 4)
        s.camera.updateProjectionMatrix()
      }
      if (event.key.startsWith('Arrow')) {
        event.preventDefault()
        const offset = s.camera.position.clone().sub(s.controls.target)
        const polar = new THREE.Spherical().setFromVector3(offset)
        polar.theta += event.key === 'ArrowRight' ? 0.1 : event.key === 'ArrowLeft' ? -0.1 : 0
        polar.phi += event.key === 'ArrowDown' ? 0.1 : event.key === 'ArrowUp' ? -0.1 : 0
        s.camera.position.copy(s.controls.target).add(offset.setFromSpherical(polar))
        s.controls.update()
      }
    }
    window.addEventListener('keydown', key)
    scene.current = s
    return () => {
      window.removeEventListener('keydown', key)
      size.disconnect()
      s.renderer.domElement.removeEventListener('webglcontextlost', onUnavailable)
      s.dispose()
      scene.current = null
    }
  }, [])
  useEffect(() => {
    scene.current?.build(venue)
  }, [venue])
  useEffect(() => {
    scene.current?.setFrame(frame)
  }, [frame])
  useEffect(() => {
    scene.current?.setSensors(sensors)
  }, [sensors, venue])
  // Keep the door tags pinned to their doors.
  useEffect(() => {
    const s = scene.current
    if (!s) return
    const v3 = new THREE.Vector3()
    s.onFrame = () => {
      const el = host.current
      if (!el) return
      const w = el.clientWidth,
        h = el.clientHeight
      venue.doors.forEach((d, i) => {
        const tag = tags.current[i]
        if (!tag) return
        const p = doorPoint(venue, d)
        v3.set(p.x, DOOR_H + 0.9, p.y).project(s.camera)
        tag.style.left = ((v3.x + 1) / 2) * w + 'px'
        tag.style.top = ((1 - v3.y) / 2) * h + 'px'
      })
    }
  }, [venue])
  return (
    <div className="plan axon navigable" tabIndex={0} role="group" aria-label="Axonometric view. Arrow keys orbit, plus and minus zoom, 0 fits the venue." data-tick={frame?.stats.tick} ref={host} onDoubleClick={() => scene.current?.frameView(true)}>
      {venue.doors.map((d, i) => {
        const closed = frame?.stats.closed[i]
        const Arrow = closed ? X : arrows[d.side]
        return (
          <button
            key={i}
            ref={(el) => {
              tags.current[i] = el
            }}
            className={'door ' + (closed ? 'closed' : '')}
            disabled={!onDoor}
            aria-label={(closed ? 'Reopen' : 'Block') + ' D' + (i + 1)}
            title={'D' + (i + 1) + ' · ' + d.width.toFixed(2) + ' m · ' + (closed ? 'Blocked' : 'Open')}
            onClick={() => onDoor?.(i)}
          >
            <Arrow size={14} />D{i + 1}
          </button>
        )
      })}
    </div>
  )
}
