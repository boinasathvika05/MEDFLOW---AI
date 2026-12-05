import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';
import { getFirebaseApp } from './lib/firebaseClient';

// Initialize Firebase Web App (and guarded Analytics) at startup using medflow-ai-d2e10 env config
getFirebaseApp();

createRoot(document.getElementById('root')!).render(<App />);
