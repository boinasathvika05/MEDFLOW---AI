import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { MediFlowControlCenter } from './components/controlcenter/MediFlowControlCenter';
import './index.css';
import './glass-theme.css';

createRoot(document.getElementById('control-center-root')!).render(
  <StrictMode>
    <MediFlowControlCenter />
  </StrictMode>
);
