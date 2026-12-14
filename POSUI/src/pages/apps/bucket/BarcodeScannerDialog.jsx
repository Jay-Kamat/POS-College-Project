import React, { useState, useEffect, useRef } from 'react';
import {
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Button,
  Typography,
  Box,
  IconButton,
  Alert,
  CircularProgress,
  FormControlLabel,
  Switch,
  Select,
  MenuItem,
  FormControl,
  InputLabel,
  Chip,
  Paper,
  Fade
} from '@mui/material';
import {
  Close as CloseIcon,
  QrCodeScanner as QrIcon,
  CheckCircle as CheckIcon,
  Replay as RetryIcon,
  PhotoCamera as PhotoIcon
} from '@mui/icons-material';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';

// Audio feedback helper using Web Audio API
const playBeep = () => {
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime); // 880 Hz high beep
    gain.gain.setValueAtTime(0.25, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.12);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
  } catch (e) {
    // Ignore audio errors if context is blocked
  }
};

const SCAN_FORMATS = [
  Html5QrcodeSupportedFormats.QR_CODE,
  Html5QrcodeSupportedFormats.EAN_13,
  Html5QrcodeSupportedFormats.EAN_8,
  Html5QrcodeSupportedFormats.CODE_128,
  Html5QrcodeSupportedFormats.CODE_39,
  Html5QrcodeSupportedFormats.UPC_A,
  Html5QrcodeSupportedFormats.UPC_E
];

// The decoder misses some codes at particular pixel sizes, so a photo is also tried redrawn at a few
// sizes with a white border; the first size that reads wins
const PHOTO_WIDTHS = [480, 640, 360, 800, 300];
const photoVariants = async (file) => {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const variants = [];
    for (const width of PHOTO_WIDTHS) {
      const scale = width / Math.max(img.width, img.height);
      const pad = Math.round(width * 0.08);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale) + 2 * pad;
      canvas.height = Math.round(img.height * scale) + 2 * pad;
      const ctx = canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, pad, pad, img.width * scale, img.height * scale);
      const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (blob) variants.push(new File([blob], 'scan.png', { type: 'image/png' }));
    }
    return variants;
  } finally {
    URL.revokeObjectURL(url);
  }
};

// html5-qrcode reports camera failures as plain strings, so match on the text as well as the error name
const describeCameraError = (err) => {
  const text = `${err?.name || ''} ${err?.message || ''} ${typeof err === 'string' ? err : ''}`.toLowerCase();
  if (typeof window !== 'undefined' && !window.isSecureContext) {
    return 'The camera only works on a secure (https) page. Open the app from its https address.';
  }
  if (text.includes('notallowed') || text.includes('permission') || text.includes('denied')) {
    return 'Camera access is blocked. Click the camera icon in the address bar and choose Allow. On Windows, also turn on Settings > Privacy & security > Camera > "Let desktop apps access your camera". Then press Retry.';
  }
  if (text.includes('notreadable') || text.includes('could not start video') || text.includes('in use') || text.includes('trackstart')) {
    return 'The camera is being used by another app (Camera, Zoom, Teams, Meet). Close that app, then press Retry.';
  }
  if (text.includes('notfound') || text.includes('not found') || text.includes('no camera') || text.includes('devicesnotfound')) {
    return 'No camera was found. Use "Scan from photo" below, or a USB barcode scanner in the search box.';
  }
  return 'Could not start the camera. Press Retry, or use "Scan from photo" below.';
};

export default function BarcodeScannerDialog({ open, onClose, onScanSuccess, lastScannedInfo }) {
  const [cameras, setCameras] = useState([]);
  const [selectedCameraId, setSelectedCameraId] = useState('');
  const [isScanning, setIsScanning] = useState(false);
  const [cameraError, setCameraError] = useState(null);
  const [isContinuous, setIsContinuous] = useState(true);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [recentScan, setRecentScan] = useState(null);
  const [retryKey, setRetryKey] = useState(0);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState('');
  const photoInputRef = useRef(null);

  const scannerRef = useRef(null);
  const lastScannedCodeRef = useRef({ code: '', time: 0 });
  const containerId = 'pos-barcode-scanner-viewport';

  // The scanner keeps one callback for its whole run, so it reads the latest handler and switches through refs
  const scanHandlerRef = useRef(null);
  const settingsRef = useRef({ isContinuous: true, soundEnabled: true });
  settingsRef.current = { isContinuous, soundEnabled };

  // Open the rear camera straight away; the camera list (for the switcher) is read once it is running
  useEffect(() => {
    if (!open) return;
    setCameraError(null);
    setRecentScan(null);
    setSelectedCameraId('default');
  }, [open]);

  useEffect(() => {
    if (!open || !isScanning || cameras.length > 0) return;
    let isMounted = true;
    Html5Qrcode.getCameras()
      .then((devices) => { if (isMounted && devices?.length) setCameras(devices); })
      .catch(() => {});
    return () => { isMounted = false; };
  }, [open, isScanning, cameras.length]);

  // Start scanning when camera is selected and modal is open
  useEffect(() => {
    if (!open || !selectedCameraId) return;

    let isMounted = true;
    let activeScanner = null;

    async function startScanner() {
      // Wait one frame so the dialog's viewport element is mounted
      await new Promise(res => requestAnimationFrame(() => res()));
      if (!isMounted) return;

      const element = document.getElementById(containerId);
      if (!element) return;

      // Clean up any existing scanner instance
      if (scannerRef.current) {
        try {
          if (scannerRef.current.isScanning) {
            await scannerRef.current.stop();
          }
          await scannerRef.current.clear();
        } catch (e) {
          // Ignore cleanup errors
        }
        scannerRef.current = null;
      }

      try {
        const makeScanner = () => {
          const instance = new Html5Qrcode(containerId, {
            verbose: false,
            // Use the browser's native BarcodeDetector (Chrome, Android) when present: it decodes far faster
            useBarCodeDetectorIfSupported: true,
            formatsToSupport: SCAN_FORMATS
          });
          activeScanner = instance;
          scannerRef.current = instance;
          return instance;
        };
        const scanner = makeScanner();

        const cameraConfig = selectedCameraId === 'default'
          ? { facingMode: 'environment' }
          : { deviceId: { exact: selectedCameraId } };

        const baseConfig = {
          fps: 30,
          // Read most of the picture, so a code doesn't have to sit inside a small box to be found
          qrbox: (viewW, viewH) => ({
            width: Math.max(160, Math.floor(viewW * 0.85)),
            height: Math.max(120, Math.floor(viewH * 0.7))
          }),
          disableFlip: true
        };
        const onDecoded = (decodedText) => scanHandlerRef.current?.(decodedText);

        try {
          // HD with continuous autofocus, so small label QR codes are sharp enough to read
          await scanner.start(cameraConfig, {
            ...baseConfig,
            videoConstraints: {
              ...cameraConfig,
              width: { ideal: 1280 },
              height: { ideal: 720 },
              advanced: [{ focusMode: 'continuous' }]
            }
          }, onDecoded, () => {});
        } catch (hdErr) {
          // A camera that refuses the HD request still gets a plain start; a blocked camera fails both
          const hdText = `${hdErr?.name || ''} ${hdErr?.message || ''} ${typeof hdErr === 'string' ? hdErr : ''}`.toLowerCase();
          if (hdText.includes('notallowed') || hdText.includes('permission') || hdText.includes('denied') || !isMounted) throw hdErr;
          try { scanner.clear(); } catch { /* the failed start may have left nothing to clear */ }
          await makeScanner().start(cameraConfig, baseConfig, onDecoded, () => {});
        }

        if (isMounted) {
          setIsScanning(true);
          setCameraError(null);
        }
      } catch (err) {
        console.error('Failed to start camera scanner:', err);
        if (isMounted) {
          setIsScanning(false);
          setCameraError(describeCameraError(err));
        }
      }
    }

    startScanner();

    return () => {
      isMounted = false;
      if (activeScanner) {
        try {
          if (activeScanner.isScanning) {
            activeScanner.stop().catch(() => {});
          }
          activeScanner.clear();
        } catch (e) {
          // Ignore
        }
      }
      setIsScanning(false);
    };
  }, [open, selectedCameraId, retryKey]);

  // Handle scanned barcode
  const handleScanMatch = (decodedText) => {
    const raw = String(decodedText || '').trim();
    if (!raw) return;

    // The same code seen again within 1.5 s is the same item still in front of the camera
    const now = Date.now();
    if (lastScannedCodeRef.current.code === raw && now - lastScannedCodeRef.current.time < 1500) {
      return;
    }

    lastScannedCodeRef.current = { code: raw, time: now };

    if (settingsRef.current.soundEnabled) {
      playBeep();
    }

    setRecentScan({
      code: raw,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    });

    if (onScanSuccess) {
      onScanSuccess(raw);
    }

    // If single-scan mode, close modal
    if (!settingsRef.current.isContinuous) {
      handleClose();
    }
  };
  scanHandlerRef.current = handleScanMatch;

  const handleClose = async () => {
    if (scannerRef.current) {
      try {
        if (scannerRef.current.isScanning) {
          await scannerRef.current.stop();
        }
        await scannerRef.current.clear();
      } catch (e) {
        console.warn('Error stopping scanner on close:', e);
      }
      scannerRef.current = null;
    }
    setIsScanning(false);
    onClose();
  };

  // Read a code from a photo: works without a live camera feed (blocked webcam, or a phone's camera app)
  const handlePhotoPicked = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setPhotoBusy(true);
    setPhotoError('');
    try {
      const reader = new Html5Qrcode('pos-barcode-photo-reader', { verbose: false, formatsToSupport: SCAN_FORMATS });
      let text = null;
      const tryRead = async (img) => {
        try { return await reader.scanFile(img, false); } catch { return null; }
      };
      try {
        text = await tryRead(file);
        if (!text) {
          for (const variant of await photoVariants(file)) {
            text = await tryRead(variant);
            if (text) break;
          }
        }
      } finally {
        try { reader.clear(); } catch { /* nothing rendered */ }
      }
      if (!text) throw new Error('not found');
      handleScanMatch(text);
    } catch {
      setPhotoError('No barcode or QR code found in that photo. Take it closer, in good light, with the code filling most of the picture.');
    } finally {
      setPhotoBusy(false);
    }
  };

  // Sample quick barcodes for convenient testing
  const sampleBarcodes = [
    { label: 'Full Cream Milk 1L', code: '8907100000001' },
    { label: 'Multigrain Bread', code: '8907100000008' },
    { label: 'Toor Dal 1kg', code: '8907100000020' },
    { label: 'Masala Tea 250g', code: '8907100000026' }
  ];

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: 3,
          overflow: 'hidden',
          boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
        }
      }}
    >
      <DialogTitle
        sx={{
          bgcolor: '#1E293B',
          color: 'white',
          py: 1.5,
          px: 2.5,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between'
        }}
      >
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
          <QrIcon sx={{ color: '#60A5FA', fontSize: 26 }} />
          <Box>
            <Typography variant="subtitle1" sx={{ fontWeight: 700, lineHeight: 1.2 }}>
              Camera Barcode & QR Scanner
            </Typography>
            <Typography variant="caption" sx={{ color: '#94A3B8' }}>
              Point camera at product barcode or UPI QR
            </Typography>
          </Box>
        </Box>
        <IconButton onClick={handleClose} size="small" sx={{ color: '#94A3B8', '&:hover': { color: 'white' } }}>
          <CloseIcon fontSize="small" />
        </IconButton>
      </DialogTitle>

      <DialogContent sx={{ p: 2.5, bgcolor: '#0F172A', color: 'white' }}>
        {/* Camera Selector & Sound Controls */}
        <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 2, flexWrap: 'wrap', gap: 1 }}>
          {cameras.length > 1 && (
            <FormControl size="small" sx={{ minWidth: 200 }}>
              <InputLabel sx={{ color: '#94A3B8' }}>Camera</InputLabel>
              <Select
                value={selectedCameraId}
                label="Camera"
                onChange={(e) => setSelectedCameraId(e.target.value)}
                sx={{
                  color: 'white',
                  bgcolor: '#1E293B',
                  borderRadius: 1.5,
                  '.MuiOutlinedInput-notchedOutline': { borderColor: '#334155' },
                  '&:hover .MuiOutlinedInput-notchedOutline': { borderColor: '#60A5FA' },
                  '.MuiSvgIcon-root': { color: '#94A3B8' }
                }}
              >
                {cameras.map((c) => (
                  <MenuItem key={c.id} value={c.id}>
                    {c.label || `Camera ${c.id.slice(0, 5)}`}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
          )}

          <Box sx={{ display: 'flex', alignItems: 'center', gap: 2, ml: 'auto' }}>
            <FormControlLabel
              control={
                <Switch
                  checked={isContinuous}
                  onChange={(e) => setIsContinuous(e.target.checked)}
                  size="small"
                  sx={{ '& .MuiSwitch-switchBase.Mui-checked': { color: '#3B82F6' } }}
                />
              }
              label={<Typography variant="caption" sx={{ color: '#CBD5E1' }}>Continuous Scan</Typography>}
            />
            <FormControlLabel
              control={
                <Switch
                  checked={soundEnabled}
                  onChange={(e) => setSoundEnabled(e.target.checked)}
                  size="small"
                  sx={{ '& .MuiSwitch-switchBase.Mui-checked': { color: '#10B981' } }}
                />
              }
              label={<Typography variant="caption" sx={{ color: '#CBD5E1' }}>Beep</Typography>}
            />
          </Box>
        </Box>

        {/* Camera Error Alert */}
        {cameraError && (
          <Alert
            severity="warning"
            sx={{ mb: 2, bgcolor: '#451A03', color: '#FDBA74', '& .MuiAlert-icon': { color: '#FB923C' } }}
            action={
              <Button
                color="inherit"
                size="small"
                startIcon={<RetryIcon />}
                onClick={() => {
                  setCameraError(null);
                  setSelectedCameraId((prev) => prev || 'default');
                  setRetryKey((k) => k + 1);
                }}
              >
                Retry
              </Button>
            }
          >
            {cameraError}
          </Alert>
        )}

        {/* Viewfinder Area */}
          <Box
            sx={{
              position: 'relative',
              width: '100%',
              minHeight: 280,
              bgcolor: '#000000',
              borderRadius: 2.5,
              overflow: 'hidden',
              border: '2px solid #334155',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
          >
            {/* HTML5 QR Code Mount Node */}
            <Box
              id={containerId}
              sx={{
                width: '100%',
                // Show the whole camera frame (no cropping), so what's on screen is exactly what gets read
                '& video': {
                  width: '100% !important',
                  height: 'auto !important',
                  maxHeight: '55vh',
                  objectFit: 'contain',
                  display: 'block',
                  borderRadius: '8px'
                }
              }}
            />

            {/* Loading Overlay */}
            {!isScanning && !cameraError && (
              <Box
                sx={{
                  position: 'absolute',
                  display: 'flex',
                  flexDirection: 'column',
                  alignItems: 'center',
                  gap: 1.5,
                  color: '#94A3B8'
                }}
              >
                <CircularProgress size={36} sx={{ color: '#3B82F6' }} />
                <Typography variant="body2">Starting camera feed...</Typography>
              </Box>
            )}

            {/* Viewfinder Target Reticle Animation */}
            {isScanning && (
              <Box
                sx={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  right: 0,
                  bottom: 0,
                  pointerEvents: 'none',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center'
                }}
              >
                <Box
                  sx={{
                    width: '85%',
                    height: '70%',
                    border: '2px dashed rgba(59, 130, 246, 0.7)',
                    borderRadius: 2,
                    position: 'relative',
                    '&::after': {
                      content: '""',
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      right: 0,
                      height: '2px',
                      bgcolor: '#38BDF8',
                      animation: 'scanLine 2s infinite ease-in-out'
                    },
                    '@keyframes scanLine': {
                      '0%': { top: '0%' },
                      '50%': { top: '98%' },
                      '100%': { top: '0%' }
                    }
                  }}
                />
              </Box>
            )}
          </Box>

        {/* Last Scanned Feedback Banner */}
        {recentScan && (
          <Fade in={Boolean(recentScan)}>
            <Paper
              elevation={0}
              sx={{
                mt: 2,
                p: 1.5,
                bgcolor: '#064E3B',
                color: '#6EE7B7',
                borderRadius: 2,
                border: '1px solid #059669',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}
            >
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                <CheckIcon sx={{ color: '#10B981' }} />
                <Box>
                  <Typography variant="body2" sx={{ fontWeight: 700, color: 'white' }}>
                    Scanned: {recentScan.code}
                  </Typography>
                  <Typography variant="caption" sx={{ color: '#A7F3D0' }}>
                    Added to cart at {recentScan.time}
                  </Typography>
                </Box>
              </Box>
              <Chip label="Success" size="small" sx={{ bgcolor: '#10B981', color: 'white', fontWeight: 600 }} />
            </Paper>
          </Fade>
        )}

        {/* Scan from a photo */}
        <Box sx={{ mt: 2, display: 'flex', alignItems: 'center', gap: 1.5, flexWrap: 'wrap' }}>
          <Button
            variant="outlined"
            startIcon={photoBusy ? <CircularProgress size={16} sx={{ color: '#93C5FD' }} /> : <PhotoIcon />}
            disabled={photoBusy}
            onClick={() => photoInputRef.current?.click()}
            sx={{ color: '#BFDBFE', borderColor: '#3B82F6', textTransform: 'none', fontWeight: 600, '&:hover': { borderColor: '#60A5FA', bgcolor: '#1E293B' } }}
          >
            {photoBusy ? 'Reading photo...' : 'Scan from photo'}
          </Button>
          <Typography variant="caption" sx={{ color: '#94A3B8' }}>
            No camera feed? Take or choose a photo of the barcode.
          </Typography>
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            hidden
            onChange={handlePhotoPicked}
            data-testid="scan-photo-input"
          />
          <div id="pos-barcode-photo-reader" style={{ display: 'none' }} />
        </Box>
        {photoError && (
          <Alert severity="warning" sx={{ mt: 1.5, bgcolor: '#451A03', color: '#FDBA74', '& .MuiAlert-icon': { color: '#FB923C' } }}>
            {photoError}
          </Alert>
        )}

        {/* Quick Test Barcode Simulations */}
        <Box sx={{ mt: 2.5, pt: 2, borderTop: '1px solid #1E293B' }}>
          <Typography variant="caption" sx={{ color: '#94A3B8', display: 'block', mb: 1, fontWeight: 600 }}>
            Simulate scan
          </Typography>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            {sampleBarcodes.map((item) => (
              <Chip
                key={item.code}
                label={`${item.label} (${item.code})`}
                size="small"
                onClick={() => handleScanMatch(item.code)}
                sx={{
                  bgcolor: '#1E293B',
                  color: '#CBD5E1',
                  border: '1px solid #334155',
                  cursor: 'pointer',
                  '&:hover': { bgcolor: '#2563EB', color: 'white', borderColor: '#2563EB' }
                }}
              />
            ))}
          </Box>
        </Box>
      </DialogContent>

      <DialogActions sx={{ bgcolor: '#1E293B', px: 2.5, py: 1.5, justifyContent: 'space-between' }}>
        <Typography variant="caption" sx={{ color: '#94A3B8' }}>
          Supports QR, EAN-13, EAN-8, Code-128, UPC-A
        </Typography>
        <Button onClick={handleClose} variant="contained" sx={{ bgcolor: '#334155', color: 'white', '&:hover': { bgcolor: '#475569' } }}>
          Done / Close
        </Button>
      </DialogActions>
    </Dialog>
  );
}
