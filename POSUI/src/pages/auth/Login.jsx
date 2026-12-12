import React, { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useDispatch } from 'react-redux';
import {
  Box,
  Paper,
  Typography,
  TextField,
  Button,
  Divider,
  Chip,
  Alert,
  CircularProgress
} from '@mui/material';
import { setAuth, setActiveStore } from '../../store/authSlice';
import apiClient, { setAuthTokens } from '../../_api/apiClient';

// Seeded demo logins only work on a local database, so the live site hides them
// unless VITE_SHOW_DEMO_LOGINS=true is set for a demo deployment.
const SHOW_DEMO_LOGINS = import.meta.env.DEV || import.meta.env.VITE_SHOW_DEMO_LOGINS === 'true';

const PRECONFIGURED_CREDENTIALS = [
  { role: 'Admin', email: 'admin@dailymart.in', pass: 'Admin@Pass123', color: 'primary' },
  { role: 'Store Manager', email: 'manager.mumbai@dailymart.in', pass: 'Manager@Pass123', color: 'success' },
  { role: 'Cashier', email: 'cashier1@dailymart.in', pass: 'Cashier@Pass123', color: 'info' },
  { role: 'Inventory', email: 'inventory@dailymart.in', pass: 'Inventory@Pass123', color: 'warning' }
];

export default function Login() {
  const navigate = useNavigate();
  const location = useLocation();
  const dispatch = useDispatch();

  const [email, setEmail] = useState(SHOW_DEMO_LOGINS ? PRECONFIGURED_CREDENTIALS[0].email : '');
  const [password, setPassword] = useState(SHOW_DEMO_LOGINS ? PRECONFIGURED_CREDENTIALS[0].pass : '');
  const [loading, setLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  // Start waking the idle backend while the user is still typing, so sign-in doesn't wait for a cold start
  useEffect(() => {
    apiClient.get('/api/health').catch(() => {});
  }, []);

  const executeAuth = async (authEmail, authPassword) => {
    setLoading(true);
    setErrorMessage('');

    try {
      const response = await apiClient.post('/api/auth/login', {
        email: authEmail.trim(),
        password: authPassword
      });

      const token = response.token || response.Token;
      const refreshToken = response.refreshToken || response.RefreshToken;
      const user = response.user || response.User;
      const permissions = response.permissions || response.Permissions || [];

      if (!token || !user) {
        throw new Error('Authentication succeeded but response was malformed.');
      }

      setAuthTokens(token, refreshToken);

      dispatch(setAuth({
        token,
        refreshToken,
        user: {
          uid: user.id || user.Id,
          email: user.email || user.Email,
          displayName: user.displayName || user.DisplayName || user.name || user.Name,
          role: user.role || user.Role,
          storeId: user.storeId || user.StoreId,
          storeName: user.storeName || user.StoreName
        },
        permissions
      }));

      if (user.storeId) {
        dispatch(setActiveStore({
          id: user.storeId || user.StoreId,
          name: user.storeName || user.StoreName || 'DailyMart Store'
        }));
      }

      const role = user.role || user.Role;
      const from = location.state?.from?.pathname;

      if (from && from !== '/login') {
        navigate(from, { replace: true });
      } else if (role === 'Cashier') {
        navigate('/apps/bucket', { replace: true });
      } else if (role === 'Inventory' || role === 'Inventory Manager') {
        navigate('/apps/materialInward', { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      console.error('Login failure:', err);
      if (err.status === 423) {
        setErrorMessage('Account is temporarily locked due to consecutive failed login attempts. Please wait 15 minutes.');
      } else if (err.status === 429) {
        setErrorMessage('Too many login attempts. Please wait a minute and try again.');
      } else if (err.status === 401) {
        setErrorMessage('Invalid email or password. Please verify credentials.');
      } else {
        setErrorMessage(err.message || 'Unable to connect to the authentication server.');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleLogin = (e) => {
    e.preventDefault();
    if (!email.trim() || !password) {
      setErrorMessage('Please enter both email address and password.');
      return;
    }
    executeAuth(email, password);
  };

  const handleFillCredentials = (item) => {
    setEmail(item.email);
    setPassword(item.pass);
    setErrorMessage('');
  };

  return (
    <Box sx={{ minHeight: '100vh', display: 'flex', bgcolor: '#F5F7FB' }}>
      {/* Left Brand Panel */}
      <Box
        sx={{
          flex: 1,
          bgcolor: '#3B5BDB',
          color: 'white',
          p: 6,
          display: { xs: 'none', md: 'flex' },
          flexDirection: 'column',
          justifyContent: 'space-between'
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
          <Box
            component="img"
            src="/favicon.svg"
            alt="POS Logo"
            sx={{
              width: 48,
              height: 48,
              borderRadius: 2,
              bgcolor: 'white',
              p: 0.5,
              objectFit: 'contain',
              boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
            }}
          />
          <Typography variant="h3" sx={{ fontWeight: 700, color: 'white' }}>
            DailyMart Express
          </Typography>
        </Box>

        <Box>
          <Typography variant="h1" sx={{ color: 'white', fontWeight: 600, mb: 2, fontSize: 38 }}>
            Point of sale and GST billing
          </Typography>
          <Typography variant="body1" sx={{ color: '#DCE4F5', maxWidth: 440, fontSize: 16 }}>
            Manage counter sales and GST inventory across retail stores.
          </Typography>
        </Box>

        <Typography variant="caption" sx={{ color: '#BAC8FF' }}>
          © 2026 POS & Billing System
        </Typography>
      </Box>

      {/* Right Login Form */}
      <Box sx={{ flex: 1.2, display: 'flex', alignItems: 'center', justifyContent: 'center', p: 4 }}>
        <Paper sx={{ p: 4, width: '100%', maxWidth: 440, borderRadius: 3, border: '1px solid #E3E8EF', boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }}>
          <Typography variant="h4" sx={{ fontWeight: 600, mb: 3, color: '#1F2937' }}>
            Sign In
          </Typography>

          {errorMessage && (
            <Alert severity="error" sx={{ mb: 2.5, borderRadius: 2 }}>
              {errorMessage}
            </Alert>
          )}

          <Box component="form" onSubmit={handleLogin}>
            <TextField
              fullWidth
              label="Corporate Email Address"
              margin="normal"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={loading}
              autoComplete="username"
            />
            <TextField
              fullWidth
              label="Password"
              type="password"
              margin="normal"
              required
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              disabled={loading}
              autoComplete="current-password"
            />

            <Button
              fullWidth
              type="submit"
              variant="contained"
              color="primary"
              size="large"
              disabled={loading}
              startIcon={loading ? <CircularProgress size={20} color="inherit" /> : null}
              sx={{ mt: 3, mb: 2, py: 1.25, fontWeight: 600, borderRadius: 2 }}
            >
              {loading ? 'Signing in...' : 'Sign in'}
            </Button>
          </Box>

          {SHOW_DEMO_LOGINS && (
            <>
              <Divider sx={{ my: 2.5 }}>
                <Typography variant="caption" color="text.secondary">
                  Demo accounts
                </Typography>
              </Divider>

              {/* Quick-fill credential chips for seeded users */}
              <Box sx={{ display: 'flex', gap: 1, justifyContent: 'center', flexWrap: 'wrap' }}>
                {PRECONFIGURED_CREDENTIALS.map((cred) => (
                  <Chip
                    key={cred.role}
                    label={cred.role}
                    clickable
                    color={cred.color}
                    variant={email === cred.email ? 'filled' : 'outlined'}
                    onClick={() => handleFillCredentials(cred)}
                    size="small"
                    sx={{ fontWeight: 600, px: 0.5 }}
                  />
                ))}
              </Box>
            </>
          )}
        </Paper>
      </Box>
    </Box>
  );
}
