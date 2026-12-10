import '@fontsource/inter/400.css';
import '@fontsource/inter/500.css';
import '@fontsource/inter/600.css';
import '@fontsource/jetbrains-mono/400.css';
import '@fontsource/jetbrains-mono/500.css';
import './theme.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { token } from './api';
import { App } from './App';
import { Home } from './Home';
import { route } from './route';
import { Snapshot, snapshotSpec } from './Snapshot';

token(); // take the token off the URL before anything else reads it
const spec = snapshotSpec(window.location.search);
createRoot(document.getElementById('root')!).render(<StrictMode>{spec ? <Snapshot spec={spec} /> : route().page === 'home' ? <Home /> : <App />}</StrictMode>);
