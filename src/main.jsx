import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { applyTheme, getTheme } from './theme.js';
import './styles.css';

applyTheme(getTheme()); // before first paint, so there's no flash of the wrong theme

createRoot(document.getElementById('root')).render(<App />);
