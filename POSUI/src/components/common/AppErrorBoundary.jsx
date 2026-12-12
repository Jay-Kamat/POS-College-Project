import React from 'react';
import { Box, Button, Typography } from '@mui/material';

// Shows a way out instead of a blank page when a screen fails to load or render
export default class AppErrorBoundary extends React.Component {
  constructor(props) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError() {
    return { hasError: true };
  }

  componentDidCatch(error) {
    console.error('Screen failed to load:', error);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <Box sx={{ minHeight: '60vh', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 2, p: 3, textAlign: 'center' }}>
        <Typography variant="h6">This screen couldn't load.</Typography>
        <Typography variant="body2" color="text.secondary">
          The app may have just been updated, or the connection dropped.
        </Typography>
        <Button variant="contained" onClick={() => window.location.reload()}>
          Reload
        </Button>
      </Box>
    );
  }
}
