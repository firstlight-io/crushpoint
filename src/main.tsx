import { createRoot } from 'react-dom/client'
import '@fontsource-variable/geist'
import '@fontsource-variable/geist-mono'
const root = createRoot(document.getElementById('root')!)
const query = new URLSearchParams(location.search)
if (query.has('scene') || query.has('app')) {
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
} else {
  document.title = 'Crushpoint | Crowd simulation and monitoring'
  document.querySelector('meta[name=theme-color]')?.setAttribute('content', '#07080a')
  document.body.style.background = '#07080a'
  import('./showcase/Showcase').then(({ default: Showcase }) => root.render(<Showcase />))
}
