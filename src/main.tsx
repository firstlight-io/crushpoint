import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
const root = createRoot(document.getElementById('root')!)
const query = new URLSearchParams(location.search)
if (query.has('showcase')) {
  document.title = 'Crushpoint | Crowd simulation and monitoring'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#f2f2ed')
  document.body.style.background = '#f2f2ed'
  import('./showcase/Showcase').then(({ default: Showcase }) => root.render(<Showcase />))
} else {
  // The projector shortcut also works while the simulator chunk loads.
  let enter = false
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Enter' && !event.metaKey && !event.altKey && !event.ctrlKey) enter = true
  }
  window.addEventListener('keydown', onKey)
  Promise.all([import('./App'), import('./style.css')]).then(([{ default: App }]) => {
    window.removeEventListener('keydown', onKey)
    root.render(<App scene={query.get('scene')} skipIntro={enter} />)
  })
}
