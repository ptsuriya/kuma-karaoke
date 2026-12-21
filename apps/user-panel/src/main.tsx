import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { Aquarium, MotionToggle, ThemeToggle, applyTheme, readTheme } from './Ambient.tsx'

// Set the remembered theme before the first paint, so there is no flash.
applyTheme(readTheme())

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Aquarium />
    <ThemeToggle />
    <MotionToggle />
    <App />
  </StrictMode>,
)
