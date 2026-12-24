import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import { Why } from './Why'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Why place="site" />
  </StrictMode>,
)
