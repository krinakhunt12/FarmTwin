import React from 'react';
import ReactDOM from 'react-dom/client';
import './locales/i18n';
import './index.css';
import App from './App';

// Registered for production builds only, so it never interferes with hot reloading.
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => void navigator.serviceWorker.register('/sw.js'));
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
