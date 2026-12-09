import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App.jsx';
import './index.css';

// Vite raises this when a preloaded file from an older deploy is missing: reload once.
window.addEventListener('vite:preloadError', (event) => {
  if (!sessionStorage.getItem('techx_chunk_reload')) {
    sessionStorage.setItem('techx_chunk_reload', '1');
    event.preventDefault();
    window.location.reload();
  }
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
