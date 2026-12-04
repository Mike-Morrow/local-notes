import { createRoot } from 'react-dom/client';
import App from './App.jsx';
import { applyAppearance, getAppearance, hasSavedAppearance, restoreSavedAppearance } from './theme.js';
import './styles.css';

const hadSaved = hasSavedAppearance(); // check before applying (applying stores it)
applyAppearance(getAppearance(), { sync: false }); // before first paint: no flash of the wrong look
restoreSavedAppearance(hadSaved);

createRoot(document.getElementById('root')).render(<App />);
