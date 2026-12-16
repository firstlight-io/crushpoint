// Contact sheet of the backup recording, one frame every 9 s, using ffmpeg.
//   node checks/video-frames.mjs [dist-check/Crushpoint.webm] [dist-check/frames/contact.png]
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
const src = process.argv[2] ?? 'dist-check/Crushpoint.webm',
  out = process.argv[3] ?? 'dist-check/frames/contact.png'
const local = join(homedir(), '.agent-reach', 'tools', 'ffmpeg', 'bin', 'ffmpeg.exe')
const ffmpeg = existsSync(local) ? local : 'ffmpeg'
mkdirSync(dirname(out), { recursive: true })
execFileSync(ffmpeg, ['-y', '-hide_banner', '-loglevel', 'error', '-i', src, '-vf', 'fps=1/9,scale=640:-1,tile=3x5', '-frames:v', '1', out], { stdio: 'inherit' })
console.log('wrote', out)
