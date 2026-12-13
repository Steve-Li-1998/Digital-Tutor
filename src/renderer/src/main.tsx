import { createRoot } from 'react-dom/client'
import 'katex/dist/katex.min.css'
import './styles.css'
import { App } from './App'

const root = document.getElementById('root')!

/** Shows a startup failure on the page instead of leaving the window blank. */
function showFatal(message: string): void {
  // Once the interface is on screen, a later error must not wipe it.
  if (root.querySelector('.app, .welcome')) return
  root.innerHTML = ''
  const box = document.createElement('pre')
  box.className = 'fatal'
  box.textContent = `程序启动失败：\n${message}`
  root.append(box)
}

window.addEventListener('error', (event) => showFatal(String(event.error?.stack ?? event.message)))
window.addEventListener('unhandledrejection', (event) => showFatal(String(event.reason?.stack ?? event.reason)))

if (!window.tutor) {
  showFatal('预加载脚本没有加载（window.tutor 不存在），界面无法与主进程通信。')
} else {
  createRoot(root).render(<App />)
}
