// Backup video with an honestly labelled accelerated search segment.
// The recorder competes with the simulation for CPU, so the recorded search
// runs slower than live. This cut keeps every other moment in real time and
// plays only the search segment faster, captioned with the factor and reason.
// The unedited recording stays in dist-check/Crushpoint.webm.
//   node checks/video-cut.mjs [targetSeconds=12]
import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const local = join(homedir(), '.agent-reach', 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe')
const ffmpeg = existsSync(local) ? local : 'ffmpeg'
const target = Number(process.argv[2] ?? 12)
const [a, b] = JSON.parse(readFileSync('dist-check/video-marks.json', 'utf8')).search
const k = Math.max(1, (b - a) / target)
// A relative font path keeps drive-letter colons out of the filter graph.
const fonts = ['C:/Windows/Fonts/consola.ttf', '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf', '/System/Library/Fonts/Menlo.ttc']
const font = fonts.find((f) => existsSync(f))
if (font) copyFileSync(font, 'dist-check/caption-font.ttf')
const caption = `Search shown ${k.toFixed(1)}x faster because recording slows the computation.`
const text = font
  ? `,drawbox=x=0:y=ih-34:w=iw:h=34:color=0x0b0c0e@0.85:t=fill,drawtext=fontfile=dist-check/caption-font.ttf:text='${caption}':fontcolor=0xe8c547:fontsize=15:x=(w-tw)/2:y=h-24`
  : ''
const filter = [
  `[0:v]trim=0:${a},setpts=PTS-STARTPTS[v0]`,
  `[0:v]trim=${a}:${b},setpts=(PTS-STARTPTS)/${k.toFixed(4)}${text}[v1]`,
  `[0:v]trim=${b},setpts=PTS-STARTPTS[v2]`,
  `[v0][v1][v2]concat=n=3:v=1:a=0,format=yuv420p[out]`,
].join(';')
execFileSync(
  ffmpeg,
  ['-y', '-hide_banner', '-loglevel', 'error', '-i', 'dist-check/Crushpoint.webm', '-filter_complex', filter, '-map', '[out]', '-c:v', 'libvpx-vp9', '-b:v', '1.5M', '-deadline', 'realtime', '-cpu-used', '8', 'dist-check/Crushpoint-backup.webm'],
  { stdio: 'inherit' },
)
console.log(`search segment ${(b - a).toFixed(1)} s shown at ${k.toFixed(2)}x (about ${target} s) · wrote dist-check/Crushpoint-backup.webm`)
