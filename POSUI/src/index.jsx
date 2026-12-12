import React from 'react';
import ReactDOM from 'react-dom/client';
import { Provider } from 'react-redux';
import { ThemeProvider } from '@mui/material/styles';
import CssBaseline from '@mui/material/CssBaseline';
import store from './store';
import { theme } from './themes';
import App from './App';
import './print.css';

// After a new deploy the old build's screens are gone, so opening one fails and the page went blank.
// Reload once to pick up the new build; the time check stops a reload loop if the server is really down.
window.addEventListener('vite:preloadError', (event) => {
  const lastReload = Number(sessionStorage.getItem('pos_chunk_reload_at') || 0);
  if (Date.now() - lastReload < 10000) return;
  sessionStorage.setItem('pos_chunk_reload_at', String(Date.now()));
  event.preventDefault();
  window.location.reload();
});

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <Provider store={store}>
      <ThemeProvider theme={theme}>
        <CssBaseline />
        <App />
      </ThemeProvider>
    </Provider>
  </React.StrictMode>
);
