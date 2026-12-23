import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './styles.css'
import { App } from './App'
import { setLocale, t } from './i18n'

const root = document.getElementById('root')!

// Until the settings are read, the interface is in the computer's language: a failure to start is reported in it.
setLocale('system')

/** Shows a startup failure on the page instead of leaving the window blank. */
function showFatal(message: string): void {
  // Once the interface is on screen, a later error must not wipe it.
  if (root.querySelector('.app, .welcome')) return
  root.innerHTML = ''
  const box = document.createElement('pre')
  box.className = 'fatal'
  box.textContent = `${t('程序启动失败：')}\n${message}`
  root.append(box)
}

window.addEventListener('error', (event) => showFatal(String(event.error?.stack ?? event.message)))
window.addEventListener('unhandledrejection', (event) => showFatal(String(event.reason?.stack ?? event.reason)))

// How wide a scrollbar is on this computer, for what is laid out beside one.
const probe = document.createElement('div')
probe.style.cssText = 'position:absolute;top:-999px;width:100px;height:100px;overflow:scroll'
document.body.append(probe)
document.documentElement.style.setProperty('--scrollbar', `${probe.offsetWidth - probe.clientWidth}px`)
probe.remove()

if (!window.tutor) {
  showFatal(t('预加载脚本没有加载（window.tutor 不存在），界面无法与主进程通信。'))
} else {
  createRoot(root).render(<App />)
}
