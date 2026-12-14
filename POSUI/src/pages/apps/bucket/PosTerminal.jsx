import React, { useState, useEffect, useRef, useMemo, Suspense, lazy } from 'react';
import { useSelector, useDispatch } from 'react-redux';
import { useOutletContext } from 'react-router-dom';
import {
  Box,
  Grid,
  Card,
  CardContent,
  Typography,
  TextField,
  InputAdornment,
  Chip,
  Button,
  ButtonGroup,
  IconButton,
  Divider,
  Paper,
  Tabs,
  Tab,
  Alert,
  Snackbar,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  Tooltip,
  Autocomplete,
  MenuItem,
  Select,
  FormControl,
  InputLabel,
  CircularProgress,
  useMediaQuery
} from '@mui/material';
import {
  QrCodeScanner as ScannerIcon,
  Search as SearchIcon,
  Add as AddIcon,
  Remove as RemoveIcon,
  DeleteOutline as DeleteIcon,
  PauseCircleOutline as HoldIcon,
  CheckCircle as PayIcon,
  Person as PersonIcon,
  PersonAdd as PersonAddIcon,
  Phone as PhoneIcon,
  QrCode2 as QrIcon,
  Payments as CashIcon,
  ClearAll as ClearIcon,
  CameraAlt as CameraIcon,
  Fullscreen as FullscreenIcon,
  FullscreenExit as FullscreenExitIcon,
  RestorePage as RestoreIcon,
  Layers as LayersIcon,
  Keyboard as KeyboardIcon,
  Scale as ScaleIcon
} from '@mui/icons-material';

import {
  addItem,
  updateQuantity,
  setQuantity,

  removeItem,
  setCustomer,
  setStoreState,
  setPaymentMode,
  setCashReceived,
  setIsPaymentReceived,
  clearCart,
  loadBucket
} from '../../../store/cartSlice';
import { QRCodeSVG } from 'qrcode.react';
import { addHeldBucket, removeHeldBucket, clearAllHeldBuckets } from '../../../store/heldBucketsSlice';
import productService from '../../../_api/productService';
import customerService from '../../../_api/customerService';
import invoiceService from '../../../_api/invoiceService';
import whatsappService from '../../../_api/whatsappService';
import bucketService from '../../../_api/bucketService';
import WeightModal from './WeightModal';
import InvoiceSuccessDialog from '../invoice/InvoiceSuccessDialog';
import labelService from '../../../_api/labelService';
import { parseLabelCode } from '../../../utils/labelHelper';
import posAudio from '../../../utils/audioHelper';
import {
  getUnitMeta,
  isWeighedOrMeasured,
  formatQuantity,
  formatQtyWithUnit,
  formatRatePerUnit
} from '../../../utils/uomHelper';

// The shop's own UPI ID for the payment QR. Without it the QR is hidden, so no customer pays a placeholder ID.
const STORE_UPI_ID = (import.meta.env.VITE_STORE_UPI_ID || '').trim();

// The camera scanner library is large, so it loads only when the scanner is opened
const loadScannerDialog = () => import('./BarcodeScannerDialog');
const BarcodeScannerDialog = lazy(loadScannerDialog);

export default function PosTerminal() {
  const dispatch = useDispatch();
  const cart = useSelector(state => state.cart);
  const heldBuckets = useSelector(state => state.heldBuckets.heldBuckets);
  const { user, activeStore } = useSelector(state => state.auth);

  const [categories, setCategories] = useState([]);
  const [selectedCategory, setSelectedCategory] = useState('cat_all');
  const [products, setProducts] = useState([]);
  const [searchQuery, setSearchQuery] = useState('');

  const [toast, setToast] = useState({ open: false, message: '', severity: 'info' });
  const [createdInvoice, setCreatedInvoice] = useState(null);
  const [showSuccessDialog, setShowSuccessDialog] = useState(false);
  const [isCheckingOut, setIsCheckingOut] = useState(false);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [heldBucketsDialogOpen, setHeldBucketsDialogOpen] = useState(false);
  const [shortcutsDialogOpen, setShortcutsDialogOpen] = useState(false);
  const [weightModalState, setWeightModalState] = useState({
    open: false,
    product: null,
    currentQty: 0,
    mode: 'add'
  });

  const handleOpenWeightModal = (product, currentQty = 0, mode = 'add') => {
    setWeightModalState({
      open: true,
      product,
      currentQty,
      mode
    });
  };

  const handleCloseWeightModal = () => {
    setWeightModalState(prev => ({ ...prev, open: false }));
  };

  const handleConfirmWeight = async (canonicalQty) => {
    if (!weightModalState.product) return;
    const prod = weightModalState.product;
    const prodUnit = prod.unit || prod.Unit || 'PCS';
    const prodId = String(prod.id || prod.Id || '');

    if (weightModalState.mode === 'edit') {
      const currentQty = weightModalState.currentQty || 0;
      const diff = parseFloat((canonicalQty - currentQty).toFixed(3));
      if (diff > 0) {
        try {
          const reserveRes = await bucketService.reserveItem({
            productId: prodId,
            quantity: diff,
            storeId: activeStore?.id
          });
          const isSuccess = reserveRes?.success === true || reserveRes?.status === 'success';
          if (!isSuccess) {
            setToast({
              open: true,
              message: reserveRes?.message || `Cannot add ${diff} more: Insufficient stock in inventory!`,
              severity: 'error'
            });
            return;
          }
          setProducts(prev => prev.map(p => String(p.Id || p.id) === prodId ? { ...p, StockQuantity: reserveRes.newStock !== undefined ? reserveRes.newStock : Math.max(0, parseFloat(p.StockQuantity || 0) - diff) } : p));
        } catch (err) {
          setToast({ open: true, message: `Reservation error: ${err.data?.message || err.message}`, severity: 'error' });
          return;
        }
      } else if (diff < 0) {
        const releaseQty = Math.abs(diff);
        try {
          const relRes = await bucketService.releaseItem({
            productId: prodId,
            quantity: releaseQty,
            storeId: activeStore?.id
          });
          setProducts(prev => prev.map(p => String(p.Id || p.id) === prodId ? { ...p, StockQuantity: relRes.newStock !== undefined ? relRes.newStock : (parseFloat(p.StockQuantity || 0) + releaseQty) } : p));
        } catch (err) {
          console.warn('Failed to release weight diff:', err);
        }
      }
      dispatch(setQuantity({ id: prod.id, quantity: canonicalQty }));
      setToast({
        open: true,
        message: `Updated: ${prod.name || prod.Name} (${formatQtyWithUnit(canonicalQty, prodUnit)})`,
        severity: 'info'
      });
    } else {
      await handleAddProductWithStockCheck(prod, canonicalQty);
    }
  };

  // Customer Search & Creation State
  const [customerOptions, setCustomerOptions] = useState([]);
  const [customerSearchInput, setCustomerSearchInput] = useState('');
  const [customerLoading, setCustomerLoading] = useState(false);
  const [addCustomerDialogOpen, setAddCustomerDialogOpen] = useState(false);
  const [newCustomerForm, setNewCustomerForm] = useState({
    name: '',
    mobileNumber: '',
    state: 'Maharashtra',
    gstin: ''
  });

  const barcodeInputRef = useRef(null);
  const cartPaneRef = useRef(null);
  // Phones stack the cart below the products; tablets and up keep it beside them
  const isSmallScreen = useMediaQuery(theme => theme.breakpoints.down('sm'));
  // Touch screens get bigger targets; touch screens and narrower windows drop the keyboard-shortcut hints
  const isTouch = useMediaQuery('(pointer: coarse)');
  const isNarrow = useMediaQuery(theme => theme.breakpoints.down('lg'));
  const showKeyHints = !isTouch && !isNarrow;
  const kbd = (key) => (showKeyHints ? ` (${key})` : '');
  // Full-screen mode lives in the layout (it hides the header and menu); the POS just shows the toggle
  const { posFullScreen = false, togglePosFullScreen } = useOutletContext() || {};
  const customerInputRef = useRef(null);
  const scannerBufferRef = useRef('');
  const lastKeyTimeRef = useRef(0);
  const checkoutInFlightRef = useRef(false);
  const checkoutKeyRef = useRef(null);
  const holdInFlightRef = useRef(false);

  // Fetch customer suggestions
  const fetchCustomers = async (search = '') => {
    try {
      setCustomerLoading(true);
      const list = await customerService.getCustomers(search);
      if (Array.isArray(list)) {
        setCustomerOptions(list);
      }
    } catch (err) {
      console.warn('Failed to load customers for suggestions:', err);
    } finally {
      setCustomerLoading(false);
    }
  };

  // Fetch the camera scanner's code in the background, so the Camera button opens it without a wait
  useEffect(() => {
    const id = setTimeout(() => { loadScannerDialog().catch(() => {}); }, 1500);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    fetchCustomers('');
  }, []);

  // Load staged held buckets from PostgreSQL for current active store
  useEffect(() => {
    async function loadHeldBuckets() {
      try {
        dispatch(clearAllHeldBuckets());
        const list = await bucketService.getBuckets();
        if (Array.isArray(list) && list.length > 0) {
          list.forEach(b => dispatch(addHeldBucket(b)));
        }
      } catch (err) {
        console.warn('Could not load held buckets from PostgreSQL:', err);
      }
    }
    loadHeldBuckets();
  }, [activeStore?.id]);

  // Sync store state for accurate IGST vs CGST/SGST calculation when active store changes
  useEffect(() => {
    if (activeStore?.state) {
      dispatch(setStoreState(activeStore.state));
    }
  }, [activeStore?.id, activeStore?.state, dispatch]);

  // Barcode -> product map of the store catalog, so a plain barcode scan skips a server lookup
  const catalogByCodeRef = useRef(new Map());

  const rememberCatalog = (prods) => {
    const map = new Map();
    (prods || []).forEach((p) => {
      [p.ProductNumber, p.productNumber, p.Id, p.id].forEach((code) => {
        if (code) map.set(String(code).toLowerCase(), p);
      });
    });
    catalogByCodeRef.current = map;
  };

  const updateCatalogStock = (prodId, newStock) => {
    if (newStock === undefined || newStock === null) return;
    catalogByCodeRef.current.forEach((p, code) => {
      if (String(p.Id || p.id) === String(prodId)) {
        catalogByCodeRef.current.set(code, { ...p, StockQuantity: newStock, stockQuantity: newStock });
      }
    });
  };

  // Load initial catalog and categories when component mounts or active store changes
  useEffect(() => {
    async function loadData() {
      const cats = await productService.getCategories();
      setCategories(cats);
      const prods = await productService.getProducts({ categoryId: 'cat_all', pageSize: 500 });
      rememberCatalog(prods);
    }
    loadData();
  }, [activeStore?.id]);

  // Filter products when category, search query, or active store changes.
  // Debounced: a hardware scanner types a whole code in milliseconds, and searching on every
  // keystroke flooded the server with requests that delayed the actual scan lookup.
  useEffect(() => {
    let isCurrent = true;
    const t = setTimeout(async () => {
      try {
        const prods = await productService.getProducts({
          categoryId: selectedCategory,
          searchTerm: searchQuery
        });
        if (isCurrent) setProducts(prods);
      } catch (err) {
        console.warn('Product search failed:', err);
      }
    }, searchQuery ? 250 : 0);
    return () => {
      isCurrent = false;
      clearTimeout(t);
    };
  }, [selectedCategory, searchQuery, activeStore?.id]);

  // Global Keyboard Shortcuts (F1: guide, F2: search, F4: customer, F7: held, F8: hold, F9: checkout, F10/Alt+P: pay, Alt+C: clear, Esc: cancel)
  useEffect(() => {
    const handleKeyDown = (e) => {
      // Hardware barcode scanner wedge listener when not typing in other inputs
      const isOtherInput = (e.target.tagName === 'INPUT' && e.target !== barcodeInputRef.current) || e.target.tagName === 'TEXTAREA';
      if (!isOtherInput) {
        if (e.key === 'Enter') {
          if (scannerBufferRef.current.length >= 2) {
            e.preventDefault();
            const scanned = scannerBufferRef.current;
            scannerBufferRef.current = '';
            processScannedCode(scanned);
            return;
          }
          scannerBufferRef.current = '';
        } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey && e.target !== barcodeInputRef.current) {
          const now = Date.now();
          if (now - lastKeyTimeRef.current > 250) {
            scannerBufferRef.current = '';
          }
          scannerBufferRef.current += e.key;
          lastKeyTimeRef.current = now;
        }
      }

      if (e.key === 'F1') {
        e.preventDefault();
        setShortcutsDialogOpen(prev => !prev);
      } else if (e.key === 'F2') {
        e.preventDefault();
        barcodeInputRef.current?.focus();
        barcodeInputRef.current?.select();
      } else if (e.key === 'F4') {
        e.preventDefault();
        if (e.shiftKey) {
          openAddNewCustomerModal('');
        } else {
          customerInputRef.current?.focus();
        }
      } else if (e.key === 'F7') {
        e.preventDefault();
        setHeldBucketsDialogOpen(true);
      } else if (e.key === 'F8') {
        e.preventDefault();
        handleHoldBucket();
      } else if (e.key === 'F9') {
        e.preventDefault();
        handleCheckout();
      } else if (e.key === 'F10' || (e.altKey && (e.key === 'p' || e.key === 'P'))) {
        e.preventDefault();
        dispatch(setPaymentMode(cart.paymentMode === 0 ? 1 : 0));
      } else if (e.altKey && (e.key === 'c' || e.key === 'C')) {
        e.preventDefault();
        handleClearCart();
      } else if (e.key === 'Escape') {
        if (shortcutsDialogOpen) {
          setShortcutsDialogOpen(false);
        } else if (heldBucketsDialogOpen) {
          setHeldBucketsDialogOpen(false);
        } else if (addCustomerDialogOpen) {
          setAddCustomerDialogOpen(false);
        } else if (scannerOpen) {
          setScannerOpen(false);
        } else if (searchQuery) {
          setSearchQuery('');
          barcodeInputRef.current?.focus();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [cart, shortcutsDialogOpen, heldBucketsDialogOpen, addCustomerDialogOpen, scannerOpen, searchQuery]);

  // Clear Cart with stock restoration to inventory
  const handleClearCart = async () => {
    if (!cart.items || cart.items.length === 0) return;
    try {
      await bucketService.releaseAll(cart.items, activeStore?.id);
      dispatch(clearCart());
      const refreshed = await productService.getProducts({
        categoryId: selectedCategory,
        searchTerm: searchQuery
      });
      setProducts(refreshed);
      setToast({ open: true, message: 'Cart cleared and stock restored to inventory', severity: 'info' });
    } catch (err) {
      console.error('Failed to release cart items:', err);
      dispatch(clearCart());
    }
  };

  // Stock-aware product adder with immediate inventory reservation
  const handleAddProductWithStockCheck = async (product, explicitQty = null, scannedMeta = null) => {
    if (!product) return false;

    // Expiry check
    const isExp = product.IsExpDate || product.isExpDate;
    const days = product.Days !== undefined ? product.Days : product.days;
    if (isExp && days !== undefined && days <= 0) {
      setToast({ open: true, message: `Blocked: "${product.Name || product.name || 'Product'}" batch has expired!`, severity: 'error' });
      return false;
    }

    const unit = product.Unit || product.unit || 'PCS';
    const prodId = String(product.Id || product.id || product.ProductNumber || product.productNumber || '');
    const stock = (product.StockQuantity !== undefined && product.StockQuantity !== null)
      ? parseFloat(product.StockQuantity)
      : ((product.stockQuantity !== undefined && product.stockQuantity !== null)
        ? parseFloat(product.stockQuantity)
        : 999999);
    const addQty = explicitQty !== null ? explicitQty : (isWeighedOrMeasured(unit) ? 1.0 : 1);

    if (stock <= 0 || stock < addQty) {
      setToast({
        open: true,
        message: stock <= 0
          ? `Blocked: "${product.Name || product.name || 'Product'}" is Out of Stock! (0 ${getUnitMeta(unit).short} available)`
          : `Stock limit reached: Only ${formatQtyWithUnit(stock, unit)} of "${product.Name || product.name || 'Product'}" available in inventory!`,
        severity: 'error'
      });
      return false;
    }

    try {
      const reserveRes = await bucketService.reserveItem({
        productId: prodId,
        quantity: addQty,
        labelUnitId: scannedMeta?.labelUnitId || product.LabelUnitId || product.labelUnitId,
        labelCode: scannedMeta?.labelCode || product.LabelCode || product.labelCode,
        storeId: activeStore?.id
      });

      const isSuccess = reserveRes?.success === true || reserveRes?.status === 'success';
      if (!isSuccess) {
        setToast({ open: true, message: reserveRes?.message || `Could not reserve "${product.Name || product.name || 'Product'}"`, severity: 'error' });
        return false;
      }

      updateCatalogStock(prodId, reserveRes?.newStock);
      // Deduct stock in local products state immediately
      setProducts(prev => prev.map(p => {
        if (String(p.Id || p.id) === prodId || (p.ProductNumber && String(p.ProductNumber) === String(product.ProductNumber || product.productNumber))) {
          const updatedStock = reserveRes?.newStock !== undefined ? reserveRes.newStock : Math.max(0, parseFloat(p.StockQuantity ?? p.stockQuantity ?? 0) - addQty);
          return { ...p, StockQuantity: updatedStock, stockQuantity: updatedStock };
        }
        return p;
      }));

      dispatch(addItem({ ...product, quantity: addQty }));
      const metaTag = scannedMeta?.unit ? ` (Packet ${scannedMeta.unit})` : (scannedMeta?.serial ? ` [${scannedMeta.serial}]` : '');
      setToast({
        open: true,
        message: `Added to Cart: ${product.Name || product.name || 'Product'}${metaTag} (+${formatQtyWithUnit(addQty, unit)})`,
        severity: 'success'
      });
      return true;
    } catch (err) {
      console.error('Failed to reserve bucket item:', err);
      const errMsg = err.data?.message || err.response?.data?.message || err.message || '';
      if (err.status === 409 || errMsg.toLowerCase().includes('insufficient') || errMsg.toLowerCase().includes('stock')) {
        setToast({
          open: true,
          message: errMsg || `Insufficient stock for "${product.Name || product.name || 'Product'}"`,
          severity: 'error'
        });
        return false;
      }

      // Non-blocking fallback: add to cart directly so checkout can proceed
      dispatch(addItem({ ...product, quantity: addQty }));
      setToast({
        open: true,
        message: `Added to Cart: ${product.Name || product.name || 'Product'} (+${formatQtyWithUnit(addQty, unit)})`,
        severity: 'success'
      });
      return true;
    }
  };

  // Unified QR / Barcode Scan Processor
  const processScannedCode = async (rawCode) => {
    if (!rawCode) return false;
    const clean = String(rawCode).trim();
    if (!clean) return false;

    const parsed = parseLabelCode(clean);

    // 1. If scanned as a serialized label unit (<ProductNumber>-<BatchNo>-<Serial>)
    if (parsed.isLabelCode) {
      // Check if already in cart
      const alreadyInCart = cart.items.some(
        i => i.labelCode && i.labelCode.toUpperCase() === parsed.cleanCode.toUpperCase()
      );
      if (alreadyInCart) {
        posAudio.playWarningBeep();
        setToast({
          open: true,
          message: `Label unit "${parsed.cleanCode}" is already in your cart. Each serialized packet can only be billed once!`,
          severity: 'warning'
        });
        setSearchQuery('');
        return false;
      }

      // When the product is already in the loaded catalog, reserve the packet while the label is looked up
      // (one round trip instead of two). The server checks the label is in this store, this product's and on
      // the shelf; if the lookup then shows it can't be sold (expired), the early hold is let go.
      const knownProd = parsed.productNumber ? catalogByCodeRef.current.get(parsed.productNumber.toLowerCase()) : null;
      const earlyReserve = knownProd
        ? bucketService.reserveItem({
            productId: String(knownProd.Id || knownProd.id),
            quantity: 1,
            labelCode: parsed.cleanCode,
            storeId: activeStore?.id
          }).then(
            (r) => ({ ok: r?.success === true || r?.status === 'success', newStock: r?.newStock }),
            (e) => ({ ok: false, message: e.data?.message || e.message || '' })
          )
        : null;
      const dropEarlyReserve = async () => {
        if (!earlyReserve) return;
        const r = await earlyReserve;
        if (!r.ok) return;
        try {
          await bucketService.releaseItem({ productId: String(knownProd.Id || knownProd.id), quantity: 1, labelCode: parsed.cleanCode, storeId: activeStore?.id });
        } catch (relErr) {
          console.warn('Could not release early hold:', relErr);
        }
      };

      try {
        let res;
        try {
          res = await labelService.getLabelByCode(parsed.cleanCode, activeStore?.id);
        } catch (lookupErr) {
          await dropEarlyReserve();
          throw lookupErr;
        }
        const labelData = res?.data || res;
        // Our own early hold may already have marked the packet Reserved by the time it was looked up
        const earlyResult = earlyReserve ? await earlyReserve : null;
        const labelStatus = String(labelData?.Status || '').toLowerCase();
        const sellable = labelStatus === 'instock' || (earlyResult?.ok && labelStatus === 'reserved');

        if (labelData && sellable) {
          const prod = labelData.Product || {};
          const batch = labelData.Batch || {};

          // Expiry check
          if (batch.ExpiryDate) {
            const expDate = new Date(batch.ExpiryDate);
            if (expDate < new Date()) {
              await dropEarlyReserve();
              posAudio.playErrorBeep();
              setToast({
                open: true,
                message: `BLOCKED: Batch "${batch.BatchNo}" expired on ${String(batch.ExpiryDate).split('T')[0]}! Cannot be sold.`,
                severity: 'error'
              });
              setSearchQuery('');
              return false;
            }
          }

          const prodId = String(prod.Id || prod.id || '');
          let reserveSuccess = false;
          let newStock = undefined;
          const resolvedLabelId = labelData.LabelId || labelData.Id || labelData.id;
          const resolvedLabelCode = labelData.LabelCode || labelData.Code || labelData.code || parsed.rawCode;
          let reserveMsg = '';
          const early = earlyResult && String(knownProd.Id || knownProd.id) === prodId ? earlyResult : null;
          if (early) {
            reserveSuccess = early.ok;
            newStock = early.newStock;
            reserveMsg = early.message || '';
          } else try {
            if (earlyReserve) await dropEarlyReserve();
            const reserveRes = await bucketService.reserveItem({
              productId: prodId,
              quantity: 1,
              labelUnitId: resolvedLabelId,
              labelCode: resolvedLabelCode,
              storeId: activeStore?.id
            });
            reserveSuccess = reserveRes?.success === true || reserveRes?.status === 'success';
            newStock = reserveRes?.newStock;
          } catch (resErr) {
            console.warn('Barcode reservation fallback:', resErr);
            reserveMsg = resErr.data?.message || resErr.message || '';
            reserveSuccess = !(resErr.status === 409 || reserveMsg.toLowerCase().includes('insufficient'));
          }

          if (!reserveSuccess) {
            posAudio.playErrorBeep();
            setToast({
              open: true,
              message: reserveMsg || `Unit "${parsed.cleanCode}" could not be reserved.`,
              severity: 'error'
            });
            setSearchQuery('');
            return false;
          }

          // Decrement local product stock in products state
          setProducts(prev => prev.map(p => {
            if (String(p.Id || p.id) === prodId) {
              const updatedStock = newStock !== undefined ? newStock : Math.max(0, parseFloat(p.StockQuantity || 0) - 1);
              return { ...p, StockQuantity: updatedStock };
            }
            return p;
          }));

          dispatch(addItem({
            ...prod,
            Id: prod.Id || prod.id,
            ProductNumber: prod.ProductNumber || prod.productNumber,
            Name: prod.Name || prod.name,
            Cost: prod.Cost !== undefined ? prod.Cost : prod.cost,
            Rate: prod.Cost !== undefined ? prod.Cost : prod.cost,
            Unit: prod.Unit || prod.unit || 'PCS',
            TaxPercent: prod.TaxPercent !== undefined ? prod.TaxPercent : prod.taxPercent,
            StockQuantity: newStock !== undefined ? newStock : prod.StockQuantity,
            LabelUnitId: resolvedLabelId,
            LabelCode: resolvedLabelCode,
            BatchNo: batch.BatchNo || batch.batchNo,
            BatchId: batch.Id || batch.id,
            ExpiryDate: batch.ExpiryDate || batch.expiryDate,
            quantity: 1
          }));

          posAudio.playSuccessBeep();
          setToast({
            open: true,
            message: `Added: ${prod.Name} [${labelData.Code}] (₹${Number(prod.Cost || 0).toFixed(2)})`,
            severity: 'success'
          });
          setSearchQuery('');
          return true;
        } else {
          await dropEarlyReserve();
          posAudio.playErrorBeep();
          setToast({
            open: true,
            message: `Label "${labelData?.Code || parsed.cleanCode}" status is "${labelData?.Status || 'Unknown'}". Cannot be sold!`,
            severity: 'error'
          });
          setSearchQuery('');
          return false;
        }
      } catch (err) {
        posAudio.playErrorBeep();
        const errData = err.data || err.response?.data;
        if (errData?.isSold) {
          setToast({
            open: true,
            message: errData.message || `Unit "${parsed.cleanCode}" has ALREADY BEEN SOLD!`,
            severity: 'error'
          });
        } else if (errData?.isVoid || errData?.isReturned) {
          setToast({
            open: true,
            message: errData.message || `Unit "${parsed.cleanCode}" is marked as VOID or RETURNED!`,
            severity: 'error'
          });
        } else {
          setToast({
            open: true,
            message: errData?.message || `Label lookup failed: ${err.message}`,
            severity: 'error'
          });
        }
        setSearchQuery('');
        return false;
      }
    }

    // 2. Standard Barcode / SKU / Fallback scan
    try {
      // A plain code that is in the loaded catalog with stock needs no lookup round trip;
      // the reservation still checks stock on the server. Anything else asks the server.
      const local = /^[\w.-]+$/.test(clean) ? catalogByCodeRef.current.get(clean.toLowerCase()) : null;
      const localStock = Number(local?.StockQuantity ?? local?.stockQuantity ?? 0);
      const matched = local && localStock >= 1 ? local : await productService.getProductByBarcode(clean);
      if (matched) {
        if (isWeighedOrMeasured(matched.Unit)) {
          const inCart = cart.items.find(i => String(i.id) === String(matched.Id || matched.ProductNumber));
          handleOpenWeightModal(matched, inCart ? inCart.quantity : 0, inCart ? 'edit' : 'add');
          setSearchQuery('');
          posAudio.playSuccessBeep();
          return true;
        }

        const added = await handleAddProductWithStockCheck(matched, 1, matched._scannedMeta);
        if (added) {
          posAudio.playSuccessBeep();
          setSearchQuery('');
          return true;
        } else {
          posAudio.playErrorBeep();
          return false;
        }
      } else {
        // Fallback: Check first product match if search results exist (for partial search terms)
        if (products.length > 0 && clean.length < 25 && !clean.includes('{')) {
          const p0 = products[0];
          if (isWeighedOrMeasured(p0.Unit)) {
            const inCart = cart.items.find(i => String(i.id) === String(p0.Id || p0.ProductNumber));
            handleOpenWeightModal(p0, inCart ? inCart.quantity : 0, inCart ? 'edit' : 'add');
            setSearchQuery('');
            posAudio.playSuccessBeep();
            return true;
          } else if (await handleAddProductWithStockCheck(p0)) {
            posAudio.playSuccessBeep();
            setSearchQuery('');
            return true;
          }
        }
        posAudio.playErrorBeep();
        setToast({
          open: true,
          message: `No product found for scanned code "${clean.length > 30 ? clean.slice(0, 30) + '...' : clean}"`,
          severity: 'warning'
        });
        return false;
      }
    } catch (err) {
      console.error('Scan resolution error:', err);
      posAudio.playErrorBeep();
      setToast({ open: true, message: `Scan error: ${err.message}`, severity: 'error' });
      return false;
    }
  };

  // Barcode Scan / Enter Key handler
  const handleBarcodeSubmit = async (e) => {
    if (e.key === 'Enter' && searchQuery.trim()) {
      e.preventDefault();
      await processScannedCode(searchQuery.trim());
    }
  };

  // Camera Barcode / QR Scan Handler
  const handleCameraScan = async (scannedCode) => {
    if (!scannedCode) return;
    await processScannedCode(scannedCode);
  };

  // Add Product Card click
  const handleProductCardClick = async (product) => {
    const unit = product.Unit || product.unit || 'PCS';
    if (isWeighedOrMeasured(unit)) {
      const prodId = String(product.Id || product.id || product.ProductNumber || product.productNumber || '');
      const inCart = cart.items.find(i => String(i.id) === prodId || (product.ProductNumber && String(i.productNumber) === String(product.ProductNumber)));
      handleOpenWeightModal(product, inCart ? inCart.quantity : 0, inCart ? 'edit' : 'add');
    } else {
      await handleAddProductWithStockCheck(product);
    }
  };

  // Edit Cart Item Weight
  const handleEditCartItemWeight = (item) => {
    handleOpenWeightModal(item, item.quantity, 'edit');
  };

  // Customer Search & Suggestion handlers
  const handleCustomerSearchInputChange = (newVal) => {
    setCustomerSearchInput(newVal);
    if (newVal && newVal.length >= 2) {
      fetchCustomers(newVal);
    } else if (!newVal) {
      fetchCustomers('');
    }
  };

  const handleSelectCustomer = (selectedCust) => {
    if (!selectedCust) {
      dispatch(setCustomer({ name: 'Walk-in Customer', mobileNumber: '', state: activeStore?.state || 'Maharashtra', gstin: '' }));
      return;
    }

    if (selectedCust.isAddNew) {
      openAddNewCustomerModal(selectedCust.typedValue);
      return;
    }

    dispatch(setCustomer({
      id: selectedCust.Id,
      name: selectedCust.Name,
      mobileNumber: selectedCust.MobileNumber,
      state: selectedCust.State || activeStore?.state || 'Maharashtra',
      gstin: selectedCust.GstNumber || ''
    }));
    setToast({
      open: true,
      message: `Customer selected: ${selectedCust.Name} (${selectedCust.MobileNumber})`,
      severity: 'success'
    });
  };

  const openAddNewCustomerModal = (presetQuery = '') => {
    const isDigits = /^\d+$/.test(presetQuery.trim());
    setNewCustomerForm({
      name: isDigits ? '' : presetQuery.trim(),
      mobileNumber: isDigits ? presetQuery.trim().slice(0, 10) : '',
      state: activeStore?.state || 'Maharashtra',
      gstin: ''
    });
    setAddCustomerDialogOpen(true);
  };

  const handleSaveNewCustomer = async () => {
    const { name, mobileNumber, state, gstin } = newCustomerForm;
    const cleanMobile = (mobileNumber || '').replace(/[^0-9]/g, '');

    if (!name || !name.trim()) {
      setToast({ open: true, message: 'Customer Name is required', severity: 'warning' });
      return;
    }

    if (cleanMobile.length !== 10) {
      setToast({ open: true, message: 'Please enter a valid 10-digit mobile number', severity: 'warning' });
      return;
    }

    try {
      const created = await customerService.createCustomer({
        Name: name.trim(),
        MobileNumber: cleanMobile,
        State: state || 'Maharashtra',
        GstNumber: gstin ? gstin.trim().toUpperCase() : ''
      });

      dispatch(setCustomer({
        id: created.Id,
        name: created.Name,
        mobileNumber: created.MobileNumber,
        state: created.State || 'Maharashtra',
        gstin: created.GstNumber || ''
      }));

      setCustomerOptions(prev => [created, ...prev.filter(c => c.Id !== created.Id)]);
      setAddCustomerDialogOpen(false);
      setCustomerSearchInput('');
      setToast({
        open: true,
        message: `Customer "${created.Name}" created & selected for billing!`,
        severity: 'success'
      });
    } catch (err) {
      setToast({ open: true, message: `Failed to create customer: ${err.message}`, severity: 'error' });
    }
  };

  // Generate next unique bucket number
  const getNextBucketNumber = () => {
    if (!heldBuckets || heldBuckets.length === 0) return 'BKT-01';
    const nums = heldBuckets.map(b => {
      const match = String(b.bucketNumber || '').match(/\d+/);
      return match ? parseInt(match[0], 10) : 0;
    });
    const max = Math.max(...nums, 0);
    return `BKT-${String(max + 1).padStart(2, '0')}`;
  };

  // Hold Bucket (F8)
  const handleHoldBucket = async () => {
    if (holdInFlightRef.current) return;
    if (!cart.items || cart.items.length === 0) {
      setToast({ open: true, message: 'Cart is empty. Nothing to hold.', severity: 'warning' });
      return;
    }
    const bucketNum = getNextBucketNumber();
    const custName = (cart.customer?.name && cart.customer?.name !== 'Walk-in Customer') ? cart.customer.name : 'Walk-in';
    const newHold = {
      id: `bkt_held_${Date.now()}`,
      bucketNumber: bucketNum,
      customerName: custName,
      itemsCount: cart.items.length,
      total: cart.grandTotal,
      cartData: {
        bucketId: `bkt_${Date.now()}`,
        bucketNumber: bucketNum,
        items: cart.items.map(i => ({ ...i })),
        customer: { ...cart.customer },
        paymentMode: cart.paymentMode
      },
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      storeId: activeStore?.id || 'store_mum_01'
    };
    holdInFlightRef.current = true;
    try {
      // Save first: the held bucket appears locally only once the server has it
      await bucketService.saveBucket(newHold, activeStore?.id);
      dispatch(addHeldBucket(newHold));
      // Stock is already reserved for these items; clear the active cart without releasing it
      dispatch(clearCart());
      setToast({ open: true, message: `Bucket held as ${newHold.bucketNumber} for ${custName} (Stock reserved in inventory)`, severity: 'info' });

      const refreshed = await productService.getProducts({
        categoryId: selectedCategory,
        searchTerm: searchQuery
      });
      setProducts(refreshed);
    } catch (err) {
      setToast({ open: true, message: `Couldn't hold this bill: ${err.message}. The cart is unchanged.`, severity: 'error' });
    } finally {
      holdInFlightRef.current = false;
    }
  };

  // Select / Restore Held Bucket
  const handleSelectBucket = async (hb) => {
    if (!hb || !hb.cartData) return;

    // If current cart has items, hold it first so nothing is lost!
    if (cart.items && cart.items.length > 0) {
      const autoNum = getNextBucketNumber();
      const currentCustName = (cart.customer?.name && cart.customer?.name !== 'Walk-in Customer') ? cart.customer.name : 'Walk-in';
      const autoHold = {
        id: `bkt_held_${Date.now()}`,
        bucketNumber: autoNum,
        customerName: currentCustName,
        itemsCount: cart.items.length,
        total: cart.grandTotal,
        cartData: {
          bucketId: `bkt_${Date.now()}`,
          bucketNumber: autoNum,
          items: cart.items.map(i => ({ ...i })),
          customer: { ...cart.customer },
          paymentMode: cart.paymentMode
        },
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        storeId: activeStore?.id || 'store_mum_01'
      };
      try {
        await bucketService.saveBucket(autoHold, activeStore?.id);
      } catch (err) {
        setToast({ open: true, message: `Couldn't hold the current cart: ${err.message}`, severity: 'error' });
        return;
      }
      dispatch(addHeldBucket(autoHold));
      setToast({ open: true, message: `Current cart held as ${autoNum}. Switched to ${hb.bucketNumber} (${hb.customerName})`, severity: 'info' });
    } else {
      setToast({ open: true, message: `Loaded ${hb.bucketNumber} (${hb.customerName})`, severity: 'success' });
    }

    dispatch(loadBucket(hb.cartData));
    dispatch(removeHeldBucket(hb.id));
    // When resuming/loading, delete the staged bucket record WITHOUT reverting stock!
    await bucketService.deleteBucket(hb.id, { revertStock: false, storeId: activeStore?.id });
  };

  // Finalize Checkout (F9)
  const handleCheckout = async () => {
    // A ref, not state: the keyboard handler can hold a stale isCheckingOut
    if (checkoutInFlightRef.current) return;

    if (cart.items.length === 0) {
      setToast({ open: true, message: 'Cannot generate invoice for an empty cart.', severity: 'error' });
      return;
    }

    // Auto-fill cash tender if unentered or zero in Cash mode
    let effectiveAmountReceived = cart.amountReceived;
    if (cart.paymentMode === 0) {
      if (!effectiveAmountReceived || effectiveAmountReceived <= 0) {
        effectiveAmountReceived = cart.grandTotal;
        dispatch(setCashReceived(cart.grandTotal));
      } else if (effectiveAmountReceived < cart.grandTotal) {
        setToast({
          open: true,
          message: `Tendered cash ₹${effectiveAmountReceived} is less than ₹${cart.grandTotal}`,
          severity: 'error'
        });
        return;
      }
    } else {
      effectiveAmountReceived = cart.grandTotal;
    }

    checkoutInFlightRef.current = true;
    setIsCheckingOut(true);
    // One idempotency key per cart: a retry of the same bill can never create a second invoice
    if (!checkoutKeyRef.current) {
      checkoutKeyRef.current = `pos_idemp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
    }
    try {
      const cartToSubmit = {
        ...cart,
        amountReceived: effectiveAmountReceived,
        isPaymentReceived: true,
        isStockPreDeducted: true
      };

      // Create Invoice atomically (with isStockPreDeducted: true to avoid secondary deduction)
      const invoice = await invoiceService.createInvoiceFromCart(cartToSubmit, activeStore, checkoutKeyRef.current);
      checkoutKeyRef.current = null;

      // Enrich invoice with store metadata for receipt display/print if missing
      const enrichedInvoice = {
        ...invoice,
        storeName: invoice.storeName || invoice.StoreName || activeStore?.name || 'DailyMart Express',
        storeAddress: invoice.storeAddress || invoice.StoreAddress || activeStore?.address || 'Plot 12, Commercial Hub, MG Road, Mumbai',
        storeGst: invoice.storeGst || invoice.StoreGst || activeStore?.gstin || activeStore?.gstNumber || '27AABCU9603R1ZM',
        storeFssai: invoice.storeFssai || invoice.StoreFssai || activeStore?.fssai || activeStore?.foodLicenseNumber || activeStore?.fssaiNumber || '11522001000123'
      };

      setCreatedInvoice(enrichedInvoice);
      setShowSuccessDialog(true);
      dispatch(clearCart());
      posAudio.playSuccessBeep();

      // Immediately re-fetch updated catalog from backend so stock deductions reflect live on screen!
      const refreshed = await productService.getProducts({
        categoryId: selectedCategory,
        searchTerm: searchQuery
      });
      setProducts(refreshed);
    } catch (err) {
      posAudio.playErrorBeep();
      const is409 = err.status === 409 || err.message?.includes('Insufficient stock');
      setToast({
        open: true,
        message: is409 ? `Stock Conflict (409): ${err.message}` : `Checkout error: ${err.message}`,
        severity: 'error'
      });
    } finally {
      checkoutInFlightRef.current = false;
      setIsCheckingOut(false);
    }
  };

  // The product grid only depends on the catalog and the cart. Memoizing it keeps typing or scanning
  // into the search box from redrawing every card on each keystroke. Clicks go through a ref so the
  // handler always sees current state.
  const productClickRef = useRef(handleProductCardClick);
  productClickRef.current = handleProductCardClick;
  const productCards = useMemo(
    () =>
      products.map((prod) => {
        const prodNum = String(prod.ProductNumber || '');
        const inCart = cart.items.find(i => String(i.id) === String(prod.Id) || (prodNum && String(i.productNumber) === prodNum));
        const inCartQty = inCart ? inCart.quantity : 0;
        const isOutOfStock = prod.StockQuantity <= 0;
        const isMaxInCart = inCartQty >= prod.StockQuantity && !isOutOfStock;

        return (
          <Grid item xs={6} sm={6} md={6} lg={4} xl={3} key={prod.Id}>
            <Card
              onClick={() => productClickRef.current(prod)}
              sx={{
                cursor: isOutOfStock ? 'not-allowed' : 'pointer',
                opacity: isOutOfStock ? 0.6 : 1,
                bgcolor: isOutOfStock ? '#F8FAFC' : '#FFFFFF',
                height: '100%',
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                borderRadius: 2,
                transition: 'border-color 150ms ease-out',
                border: isOutOfStock
                  ? '1px dashed #CBD5E1'
                  : (isMaxInCart ? '1.5px solid #F59F00' : (inCartQty > 0 ? '1.5px solid #3B5BDB' : '1px solid #E2E8F0')),
                boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
                '&:hover': {
                  borderColor: isOutOfStock ? '#CBD5E1' : '#3B5BDB'
                }
              }}
            >
              <CardContent sx={{ p: 1.5, pb: '12px !important', display: 'flex', flexDirection: 'column', height: '100%', justifyContent: 'space-between' }}>
                <Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 0.5, mb: 0.5 }}>
                    <Typography
                      variant="body2"
                      sx={{
                        fontWeight: 700,
                        color: isOutOfStock ? '#9CA3AF' : '#1E293B',
                        fontSize: 13,
                        display: '-webkit-box',
                        WebkitLineClamp: 2,
                        WebkitBoxOrient: 'vertical',
                        overflow: 'hidden',
                        minHeight: 38,
                        lineHeight: 1.35
                      }}
                    >
                      {prod.Name}
                    </Typography>
                    {prod.IsExpDate && (
                      <Chip
                        label={`${prod.Days}d`}
                        size="small"
                        sx={{ height: 18, fontSize: 10, bgcolor: '#FFF9DB', color: '#D9480F', fontWeight: 700, flexShrink: 0 }}
                      />
                    )}
                  </Box>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1 }}>
                    <Typography variant="caption" sx={{ color: '#64748B', fontSize: 11 }}>
                      #{prod.ProductNumber}
                    </Typography>
                    <Chip
                      label={prod.Unit || 'PCS'}
                      size="small"
                      icon={isWeighedOrMeasured(prod.Unit) ? <ScaleIcon sx={{ fontSize: '11px !important' }} /> : undefined}
                      sx={{
                        height: 18,
                        fontSize: 10,
                        fontWeight: 700,
                        bgcolor: ['KG', 'GM'].includes(prod.Unit) ? '#EBFBEE' : (['LTR', 'ML'].includes(prod.Unit) ? '#E0F2FE' : '#F1F5F9'),
                        color: ['KG', 'GM'].includes(prod.Unit) ? '#2B8A3E' : (['LTR', 'ML'].includes(prod.Unit) ? '#0284C7' : '#475569')
                      }}
                    />
                  </Box>
                </Box>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 0.5, mt: 'auto', pt: 0.5 }}>
                  <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 0.25 }}>
                    <Typography variant="h6" sx={{ fontWeight: 600, color: isOutOfStock ? '#94A3B8' : '#0F172A', fontSize: '1.05rem' }}>
                      ₹{prod.Cost.toFixed(2)}
                    </Typography>
                    <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                      /{getUnitMeta(prod.Unit).short}
                    </Typography>
                  </Box>
                  {isOutOfStock ? (
                    <Chip
                      label="Out of Stock"
                      size="small"
                      sx={{ height: 20, fontSize: 10, bgcolor: '#FFE3E3', color: '#E03131', fontWeight: 700 }}
                    />
                  ) : (
                    <Chip
                      label={isMaxInCart ? `Max (${formatQtyWithUnit(prod.StockQuantity, prod.Unit)})` : (inCartQty > 0 ? `In Cart: ${formatQtyWithUnit(inCartQty, prod.Unit)}` : `Stock: ${formatQtyWithUnit(prod.StockQuantity, prod.Unit)}`)}
                      size="small"
                      sx={{
                        height: 20,
                        fontSize: 10.5,
                        bgcolor: isMaxInCart ? '#FFF9DB' : (inCartQty > 0 ? '#EEF2FF' : '#EBFBEE'),
                        color: isMaxInCart ? '#D9480F' : (inCartQty > 0 ? '#3B5BDB' : '#2F9E44'),
                        fontWeight: 700
                      }}
                    />
                  )}
                </Box>
              </CardContent>
            </Card>
          </Grid>
        );
      }),
    [products, cart.items]
  );

  return (
    <Box
      sx={{
        // Fill the screen below the header (100dvh follows tablet browser bars as they show and hide)
        height: { xs: 'auto', sm: 'calc(100dvh - var(--pos-chrome, 96px))' },
        display: 'flex',
        flexDirection: 'column',
        '@media (pointer: coarse)': {
          '& .MuiIconButton-sizeSmall': { padding: '10px' },
          '& .MuiChip-clickable': { height: 34, fontSize: 13 },
          '& .MuiButtonGroup-root .MuiButton-root': { minHeight: 48 }
        }
      }}
    >
      <Grid container spacing={{ xs: 1.5, sm: 1.5, lg: 2 }} sx={{ height: '100%' }}>
        {/* ========================================================= */}
        {/* LEFT PANE (60%): PRODUCT DISCOVERY & BARCODE SCANNER       */}
        {/* ========================================================= */}
        <Grid item xs={12} sm={7} md={7} lg={7.5} sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
          <Paper sx={{ p: 2, mb: 2, borderRadius: 2 }}>
            <Box sx={{
              display: 'flex',
              gap: 1.5,
              alignItems: 'center',
              flexWrap: { xs: 'wrap', md: 'wrap', lg: 'nowrap' }
            }}>
              <TextField
                inputRef={barcodeInputRef}
                fullWidth
                size="small"
                autoFocus
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                onKeyDown={handleBarcodeSubmit}
                placeholder={`Scan barcode / QR or search product...${kbd('F2')}`}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon sx={{ color: '#64748B', fontSize: 20 }} />
                    </InputAdornment>
                  ),
                  endAdornment: !showKeyHints ? null : (
                    <InputAdornment position="end">
                      <Chip label="F2" size="small" sx={{ fontWeight: 600, bgcolor: '#EEF2FF', color: '#3B5BDB', height: 22, fontSize: 11 }} />
                    </InputAdornment>
                  )
                }}
                sx={{
                  flex: 1,
                  minWidth: { xs: '100%', sm: 180 },
                  '& .MuiOutlinedInput-root': {
                    height: 44,
                    borderRadius: 2
                  }
                }}
              />
              <Box sx={{
                display: 'flex',
                gap: 1,
                alignItems: 'center',
                flexShrink: 0,
                width: { xs: '100%', md: '100%', lg: 'auto' },
                justifyContent: { xs: 'flex-start', lg: 'flex-start' }
              }}>
                <Tooltip title="Scan product barcodes via camera">
                  <Button
                    variant="contained"
                    startIcon={<CameraIcon sx={{ fontSize: 18 }} />}
                    onClick={() => setScannerOpen(true)}
                    sx={{
                      height: 44,
                      px: 2,
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                      bgcolor: '#3B5BDB',
                      color: 'white',
                      borderRadius: 2,
                      fontWeight: 700,
                      fontSize: '0.875rem',
                      textTransform: 'none',
                      boxShadow: 'none',
                      '&:hover': { bgcolor: '#2B44B8' }
                    }}
                  >
                    Camera
                  </Button>
                </Tooltip>
                {!isTouch && (
                <Tooltip title="View POS Keyboard Shortcuts Cheat Sheet (F1)">
                  <Button
                    variant="outlined"
                    startIcon={<KeyboardIcon sx={{ fontSize: 18 }} />}
                    onClick={() => setShortcutsDialogOpen(true)}
                    sx={{
                      height: 44,
                      px: 1.75,
                      flexShrink: 0,
                      whiteSpace: 'nowrap',
                      borderColor: '#CBD5E1',
                      color: '#334155',
                      bgcolor: '#FFFFFF',
                      borderRadius: 2,
                      fontWeight: 700,
                      fontSize: '0.85rem',
                      textTransform: 'none',
                      '&:hover': { bgcolor: '#F8FAFC', borderColor: '#3B5BDB', color: '#3B5BDB' }
                    }}
                  >
                    <Box component="span" sx={{ display: { xs: 'none', lg: 'inline' } }}>Shortcuts (F1)</Box>
                    <Box component="span" sx={{ display: { xs: 'inline', lg: 'none' } }}>Shortcuts</Box>
                  </Button>
                </Tooltip>
                )}
                {togglePosFullScreen && (
                  <Tooltip title={posFullScreen ? 'Exit full screen' : 'Full screen: hide the menu and header'}>
                    <Button
                      variant={posFullScreen ? 'contained' : 'outlined'}
                      onClick={togglePosFullScreen}
                      aria-label={posFullScreen ? 'Exit full screen' : 'Full screen'}
                      startIcon={posFullScreen ? <FullscreenExitIcon sx={{ fontSize: 20 }} /> : <FullscreenIcon sx={{ fontSize: 20 }} />}
                      sx={{
                        height: 44,
                        px: 1.75,
                        flexShrink: 0,
                        whiteSpace: 'nowrap',
                        borderRadius: 2,
                        fontWeight: 700,
                        fontSize: '0.85rem',
                        textTransform: 'none',
                        boxShadow: 'none',
                        ...(posFullScreen
                          ? { bgcolor: '#334155', color: '#FFFFFF', '&:hover': { bgcolor: '#1E293B' } }
                          : { borderColor: '#CBD5E1', color: '#334155', bgcolor: '#FFFFFF', '&:hover': { bgcolor: '#F8FAFC', borderColor: '#3B5BDB', color: '#3B5BDB' } })
                      }}
                    >
                      {posFullScreen ? 'Exit full screen' : 'Full screen'}
                    </Button>
                  </Tooltip>
                )}
              </Box>
            </Box>

            {/* Category Filter Chips */}
            <Box sx={{
              display: 'flex',
              gap: 1,
              mt: 1.5,
              overflowX: 'auto',
              pb: 0.5,
              scrollbarWidth: 'none',
              '&::-webkit-scrollbar': { display: 'none' }
            }}>
              {categories.map((cat) => (
                <Chip
                  key={cat.Id}
                  label={cat.Name}
                  clickable
                  color={selectedCategory === cat.Id ? 'primary' : 'default'}
                  onClick={() => setSelectedCategory(cat.Id)}
                  sx={{
                    fontWeight: 600,
                    px: 0.75,
                    borderRadius: 3,
                    flexShrink: 0,
                    bgcolor: selectedCategory === cat.Id ? '#3B5BDB' : '#F1F5F9',
                    color: selectedCategory === cat.Id ? '#FFFFFF' : '#475569',
                    border: '1px solid',
                    borderColor: selectedCategory === cat.Id ? '#2B44B8' : '#E2E8F0',
                    transition: 'background-color 150ms ease-out, border-color 150ms ease-out',
                    '&:hover': {
                      bgcolor: selectedCategory === cat.Id ? '#2B44B8' : '#E2E8F0'
                    }
                  }}
                />
              ))}
            </Box>
          </Paper>

          {/* Product Cards Grid */}
          <Box sx={{ flexGrow: 1, overflowY: 'auto', pr: 1 }}>
            <Grid container spacing={1.5}>
              {productCards}
            </Grid>
          </Box>
        </Grid>

        {/* ========================================================= */}
        {/* RIGHT PANE (40%): CART, GST BREAKDOWN, PAYMENTS & CHECKOUT */}
        {/* ========================================================= */}
        <Grid item xs={12} sm={5} md={5} lg={4.5} ref={cartPaneRef} sx={{ display: 'flex', flexDirection: 'column', height: '100%', minHeight: 0 }}>
          <Paper sx={{ p: 2, flex: '1 1 auto', display: 'flex', flexDirection: 'column', borderRadius: 2, height: '100%', overflow: 'hidden' }}>
            {/* Cart Header: Active Cart, Held Buckets & Clear Action */}
            <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1.5, flexShrink: 0 }}>
              <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', flexWrap: 'wrap' }}>
                <Chip
                  label={`Active Cart (${cart.items.length})`}
                  color="primary"
                  size="small"
                  sx={{ fontWeight: 700, bgcolor: '#3B5BDB' }}
                />
                {heldBuckets.length > 0 && (
                  <Tooltip title="View and resume held customer carts (F7)">
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => setHeldBucketsDialogOpen(true)}
                      startIcon={<LayersIcon sx={{ fontSize: 16 }} />}
                      endIcon={!showKeyHints ? null : <Chip label="F7" size="small" sx={{ height: 16, fontSize: 9, bgcolor: '#FFE066', fontWeight: 600, color: '#D9480F' }} />}
                      sx={{
                        fontSize: 11,
                        py: 0.25,
                        px: 1,
                        fontWeight: 700,
                        color: '#D9480F',
                        bgcolor: '#FFF9DB',
                        border: '1px solid #FFE066',
                        textTransform: 'none',
                        borderRadius: 1.5,
                        boxShadow: 'none',
                        '&:hover': { bgcolor: '#FFE066', boxShadow: 'none' }
                      }}
                    >
                      Held ({heldBuckets.length})
                    </Button>
                  </Tooltip>
                )}
                {heldBuckets.length === 1 && (
                  <Tooltip title={`Resume ${heldBuckets[0].bucketNumber} - ${heldBuckets[0].customerName} (₹${Number(heldBuckets[0].total || 0).toFixed(2)})`}>
                    <Chip
                      clickable
                      icon={<RestoreIcon sx={{ fontSize: '14px !important', color: '#D9480F !important' }} />}
                      label={`⚡ Resume ${heldBuckets[0].bucketNumber}`}
                      size="small"
                      onClick={() => handleSelectBucket(heldBuckets[0])}
                      sx={{
                        fontWeight: 700,
                        fontSize: 10.5,
                        color: '#D9480F',
                        bgcolor: '#FFFDF5',
                        border: '1px dashed #F59F00',
                        cursor: 'pointer',
                        display: { xs: 'none', sm: 'inline-flex' },
                        '&:hover': { bgcolor: '#FFE066' }
                      }}
                    />
                  </Tooltip>
                )}
              </Box>
              <Tooltip title="Clear cart items (Alt + C)">
                <span>
                  <Button
                    size="small"
                    variant="outlined"
                    color="secondary"
                    disabled={cart.items.length === 0}
                    onClick={handleClearCart}
                    startIcon={<ClearIcon sx={{ fontSize: 14 }} />}
                    sx={{ fontSize: 11, py: 0.25, px: 0.75, textTransform: 'none', borderRadius: 1.5 }}
                  >
                    Clear
                  </Button>
                </span>
              </Tooltip>
            </Box>

            {/* Customer Search & Suggestion Bar */}
            <Box sx={{ mb: 1.5, p: 1, bgcolor: '#F8FAFC', borderRadius: 2, border: '1px solid #E3E8EF' }}>
              {(cart.customer?.mobileNumber || (cart.customer?.name && cart.customer?.name !== 'Walk-in Customer')) ? (
                // Selected Customer Profile Box
                <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                    <Box sx={{
                      bgcolor: '#EEF2FF',
                      color: '#3B5BDB',
                      borderRadius: '50%',
                      width: 32,
                      height: 32,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      border: '1px solid #C7D2FE'
                    }}>
                      <PersonIcon sx={{ fontSize: 18 }} />
                    </Box>
                    <Box>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Typography variant="body2" sx={{ fontWeight: 700, color: '#1F2937' }}>
                          {cart.customer.name}
                        </Typography>
                        {cart.customer.state && (
                          <Chip
                            label={cart.customer.state}
                            size="small"
                            sx={{ height: 18, fontSize: 10, bgcolor: '#F1F5F9', color: '#475569', fontWeight: 600 }}
                          />
                        )}
                      </Box>
                      <Typography variant="caption" sx={{ color: '#6B7280', display: 'flex', gap: 1, alignItems: 'center' }}>
                        <span>📱 {cart.customer.mobileNumber || 'No phone'}</span>
                        {cart.customer.gstin && (
                          <span>• GST: <strong>{cart.customer.gstin}</strong></span>
                        )}
                      </Typography>
                    </Box>
                  </Box>
                  <Tooltip title="Reset to Walk-in Customer">
                    <Button
                      size="small"
                      color="secondary"
                      onClick={() => {
                        dispatch(setCustomer({ name: 'Walk-in Customer', mobileNumber: '', gstin: '', state: 'Maharashtra' }));
                        setCustomerSearchInput('');
                      }}
                      startIcon={<ClearIcon sx={{ fontSize: 14 }} />}
                      sx={{ fontSize: 11, py: 0.25, px: 0.75, textTransform: 'none' }}
                    >
                      Clear
                    </Button>
                  </Tooltip>
                </Box>
              ) : (
                // Search with Autocomplete suggestions + "+ Customer" button
                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                  <Autocomplete
                    freeSolo
                    fullWidth
                    size="small"
                    options={customerOptions}
                    getOptionLabel={(option) => {
                      if (typeof option === 'string') return option;
                      return `${option.Name || ''} (${option.MobileNumber || ''})`;
                    }}
                    filterOptions={(options, params) => {
                      const q = params.inputValue.toLowerCase().trim();
                      const filtered = options.filter(opt => {
                        return (opt.Name && opt.Name.toLowerCase().includes(q)) ||
                          (opt.MobileNumber && opt.MobileNumber.includes(q)) ||
                          (opt.GstNumber && opt.GstNumber.toLowerCase().includes(q));
                      });
                      if (q !== '') {
                        filtered.push({
                          isAddNew: true,
                          typedValue: params.inputValue.trim(),
                          Name: `+ Add "${params.inputValue.trim()}" as new customer`,
                          MobileNumber: ''
                        });
                      }
                      return filtered;
                    }}
                    renderOption={(props, option) => {
                      if (option.isAddNew) {
                        return (
                          <li {...props} key="add-new-cust" style={{ backgroundColor: '#EEF2FF', color: '#3B5BDB', fontWeight: 700 }}>
                            <PersonAddIcon sx={{ fontSize: 18, mr: 1, color: '#3B5BDB' }} />
                            <span>{option.Name}</span>
                          </li>
                        );
                      }
                      return (
                        <li {...props} key={option.Id || option.MobileNumber}>
                          <Box sx={{ display: 'flex', flexDirection: 'column', width: '100%', py: 0.5 }}>
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                              <Typography variant="body2" sx={{ fontWeight: 600, color: '#1F2937' }}>
                                {option.Name}
                              </Typography>
                              <Chip
                                label={option.MobileNumber}
                                size="small"
                                sx={{ height: 18, fontSize: 11, bgcolor: '#EBFBEE', color: '#2F9E44', fontWeight: 600 }}
                              />
                            </Box>
                            <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 0.5 }}>
                              <Typography variant="caption" sx={{ color: '#6B7280' }}>
                                {option.State || 'Maharashtra'} {option.TotalVisits ? `• ${option.TotalVisits} visit(s)` : ''}
                              </Typography>
                              {option.GstNumber && (
                                <Typography variant="caption" sx={{ color: '#4F46E5', fontWeight: 600, fontSize: 10 }}>
                                  GST: {option.GstNumber}
                                </Typography>
                              )}
                            </Box>
                          </Box>
                        </li>
                      );
                    }}
                    onChange={(event, newValue) => {
                      if (typeof newValue === 'string') {
                        if (/^\d{10}$/.test(newValue.trim())) {
                          dispatch(setCustomer({ mobileNumber: newValue.trim() }));
                        } else {
                          dispatch(setCustomer({ name: newValue.trim() }));
                        }
                      } else if (newValue) {
                        handleSelectCustomer(newValue);
                      }
                    }}
                    inputValue={customerSearchInput}
                    onInputChange={(event, newInputValue) => {
                      handleCustomerSearchInputChange(newInputValue);
                    }}
                    renderInput={(params) => (
                      <TextField
                        {...params}
                        inputRef={customerInputRef}
                        placeholder={`Customer name or mobile${kbd('F4')}`}
                        InputProps={{
                          ...params.InputProps,
                          startAdornment: (
                            <InputAdornment position="start">
                              <SearchIcon sx={{ fontSize: 18, color: '#9CA3AF' }} />
                            </InputAdornment>
                          ),
                          endAdornment: (
                            <>
                              {showKeyHints && (
                                <InputAdornment position="end">
                                  <Chip label="F4" size="small" sx={{ height: 20, fontSize: 10, fontWeight: 700, bgcolor: '#EEF2FF', color: '#3B5BDB' }} />
                                </InputAdornment>
                              )}
                              {params.InputProps.endAdornment}
                            </>
                          )
                        }}
                      />
                    )}
                  />
                  <Tooltip title="Register new customer (Shift + F4)">
                    <Button
                      size="small"
                      variant="contained"
                      onClick={() => openAddNewCustomerModal(customerSearchInput)}
                      startIcon={<PersonAddIcon sx={{ fontSize: 16 }} />}
                      sx={{
                        whiteSpace: 'nowrap',
                        flexShrink: 0,
                        height: 40,
                        px: 1.5,
                        fontWeight: 700,
                        bgcolor: '#3B5BDB',
                        textTransform: 'none',
                        borderRadius: 1.5,
                        '&:hover': { bgcolor: '#2B44B8' }
                      }}
                    >
                      <Box component="span" sx={{ display: { xs: 'none', xl: 'inline' } }}>+ Customer</Box>
                      <Box component="span" sx={{ display: { xs: 'inline', xl: 'none' } }}>+ New</Box>
                    </Button>
                  </Tooltip>
                </Box>
              )}
            </Box>

            {/* Cart Items List */}
            <Box sx={{ flex: '1 1 auto', overflowY: 'auto', minHeight: 0, mb: 1, pr: 0.5 }}>
              {cart.items.length === 0 ? (
                <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', py: { xs: 2, lg: 3 }, color: '#9CA3AF' }}>
                  <ScannerIcon sx={{ fontSize: { xs: 36, lg: 44 }, mb: 0.5, color: '#CBD5E1' }} />
                  <Typography variant="body2" sx={{ fontWeight: 500, textAlign: 'center', px: 1 }}>
                    Cart is empty. Scan items or click products to bill.
                  </Typography>
                </Box>
              ) : (
                cart.items.map((item) => {
                  const itemUnit = item.unit || 'PCS';
                  const unitMeta = getUnitMeta(itemUnit);
                  const isWeighed = isWeighedOrMeasured(itemUnit);
                  const step = unitMeta.step || (isWeighed ? 0.25 : 1);
                  const prodId = String(item.productId || item.id || '');
                  const matchedProd = products.find(p => String(p.Id || p.id) === prodId || (p.ProductNumber && String(p.ProductNumber) === String(item.productNumber)));
                  const remainingStock = matchedProd ? parseFloat(matchedProd.StockQuantity || 0) : 999999;
                  const isAtMax = remainingStock < step;

                  return (
                    <Box
                      key={item.id}
                      sx={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        // In a narrow cart (portrait tablet) the name takes its own line above the controls
                        flexWrap: 'wrap',
                        rowGap: 0.5,
                        py: 1,
                        borderBottom: '1px solid #F1F5F9'
                      }}
                    >
                      <Box sx={{ flex: '1 1 150px', pr: 1, minWidth: 0 }}>
                        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                          <Typography variant="body2" sx={{ fontWeight: 600, color: '#1F2937', noWrap: true }}>
                            {item.name}
                          </Typography>
                          <Chip
                            label={itemUnit}
                            size="small"
                            sx={{
                              height: 16,
                              fontSize: 9,
                              fontWeight: 600,
                              bgcolor: ['KG', 'GM'].includes(itemUnit) ? '#EBFBEE' : (['LTR', 'ML'].includes(itemUnit) ? '#E0F2FE' : '#F1F5F9'),
                              color: ['KG', 'GM'].includes(itemUnit) ? '#2B8A3E' : (['LTR', 'ML'].includes(itemUnit) ? '#0284C7' : '#475569')
                            }}
                          />
                          {item.labelCode && (
                            <Chip
                              label={item.labelCode}
                              size="small"
                              sx={{
                                height: 16,
                                fontSize: 8.5,
                                fontFamily: 'monospace',
                                fontWeight: 600,
                                bgcolor: '#ECFDF5',
                                color: '#059669',
                                border: '1px solid #A7F3D0'
                              }}
                            />
                          )}
                        </Box>
                        <Typography variant="caption" sx={{ color: '#6B7280', display: 'block' }}>
                          ₹{item.rate.toFixed(2)}/{unitMeta.short} + GST {item.taxPercent}%
                          {item.expiryDate && (
                            <span style={{ marginLeft: 6, color: '#D97706', fontWeight: 600 }}>
                              Exp: {String(item.expiryDate).split('T')[0]}
                            </span>
                          )}
                          {!item.isSerialized && matchedProd && (
                            <span style={{ marginLeft: 6, color: isAtMax ? '#D9480F' : '#6B7280', fontWeight: 600 }}>
                              (Available: {formatQtyWithUnit(remainingStock, itemUnit)})
                            </span>
                          )}
                        </Typography>
                      </Box>

                      {/* Stepper Buttons with UoM support & touch-friendly tap targets */}
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, mr: 1, flexShrink: 0 }}>
                        {item.isSerialized ? (
                          <Chip
                            label="1 Unit"
                            size="small"
                            sx={{ fontWeight: 600, fontSize: 10, bgcolor: '#F1F5F9', color: '#475569', height: 24 }}
                          />
                        ) : (
                          <>
                            <IconButton
                              size="small"
                              onClick={async () => {
                                const nextQty = parseFloat((item.quantity - step).toFixed(3));
                                if (nextQty <= 0) {
                                  try {
                                    const relRes = await bucketService.releaseItem({
                                      productId: prodId,
                                      quantity: item.quantity,
                                      labelUnitId: item.labelUnitId,
                                      labelCode: item.labelCode,
                                      storeId: activeStore?.id
                                    });
                                    setProducts(prev => prev.map(p => String(p.Id || p.id) === prodId ? { ...p, StockQuantity: relRes.newStock !== undefined ? relRes.newStock : (parseFloat(p.StockQuantity || 0) + item.quantity) } : p));
                                  } catch (err) {
                                    console.warn('Release error:', err);
                                  }
                                  dispatch(removeItem(item.id));
                                } else {
                                  try {
                                    const relRes = await bucketService.releaseItem({
                                      productId: prodId,
                                      quantity: step,
                                      storeId: activeStore?.id
                                    });
                                    setProducts(prev => prev.map(p => String(p.Id || p.id) === prodId ? { ...p, StockQuantity: relRes.newStock !== undefined ? relRes.newStock : (parseFloat(p.StockQuantity || 0) + step) } : p));
                                  } catch (err) {
                                    console.warn('Release error:', err);
                                  }
                                  dispatch(updateQuantity({ id: item.id, quantity: nextQty }));
                                }
                              }}
                              sx={{
                                bgcolor: '#F1F5F9',
                                width: 32,
                                height: 32,
                                borderRadius: 1.5,
                                border: '1px solid #E2E8F0',
                                '&:hover': { bgcolor: '#E2E8F0' }
                              }}
                            >
                              <RemoveIcon sx={{ fontSize: 16 }} />
                            </IconButton>

                            <Tooltip title={isWeighed ? "Click to set precise scale weight or volume" : "Click to edit quantity"}>
                              <Chip
                                label={`${formatQuantity(item.quantity, itemUnit)} ${unitMeta.short}`}
                                onClick={() => handleEditCartItemWeight(item)}
                                size="small"
                                icon={isWeighed ? <ScaleIcon sx={{ fontSize: '13px !important' }} /> : undefined}
                                sx={{
                                  fontWeight: 700,
                                  fontSize: 11,
                                  height: 28,
                                  cursor: 'pointer',
                                  bgcolor: isWeighed ? '#EEF2FF' : '#F8FAFC',
                                  color: isWeighed ? '#3B5BDB' : '#1E293B',
                                  border: '1px solid',
                                  borderColor: isWeighed ? '#C7D2FE' : '#E2E8F0',
                                  transition: 'background-color 150ms ease-out, border-color 150ms ease-out',
                                  '&:hover': {
                                    bgcolor: '#E0E7FF',
                                    borderColor: '#3B5BDB'
                                  }
                                }}
                              />
                            </Tooltip>

                            <IconButton
                              size="small"
                              disabled={isAtMax}
                              onClick={async () => {
                                if (isAtMax) {
                                  setToast({
                                    open: true,
                                    message: `Stock limit reached: No more "${item.name}" available in inventory!`,
                                    severity: 'warning'
                                  });
                                  return;
                                }
                                try {
                                  const reserveRes = await bucketService.reserveItem({
                                    productId: prodId,
                                    quantity: step,
                                    storeId: activeStore?.id
                                  });
                                  const isSuccess = reserveRes?.success === true || reserveRes?.status === 'success';
                                  if (!isSuccess) {
                                    setToast({
                                      open: true,
                                      message: reserveRes?.message || `No more stock available in inventory!`,
                                      severity: 'warning'
                                    });
                                    return;
                                  }
                                  const nextQty = parseFloat((item.quantity + step).toFixed(3));
                                  dispatch(updateQuantity({ id: item.id, quantity: nextQty }));
                                  setProducts(prev => prev.map(p => String(p.Id || p.id) === prodId ? { ...p, StockQuantity: reserveRes.newStock !== undefined ? reserveRes.newStock : Math.max(0, parseFloat(p.StockQuantity || 0) - step) } : p));
                                } catch (err) {
                                  setToast({
                                    open: true,
                                    message: err.data?.message || err.response?.data?.message || err.message || 'Could not reserve item',
                                    severity: 'error'
                                  });
                                }
                              }}
                              sx={{
                                bgcolor: isAtMax ? '#F1F5F9' : '#EEF2FF',
                                color: isAtMax ? '#9CA3AF' : '#3B5BDB',
                                width: 32,
                                height: 32,
                                borderRadius: 1.5,
                                border: '1px solid',
                                borderColor: isAtMax ? '#E2E8F0' : '#C7D2FE',
                                '&:hover': { bgcolor: isAtMax ? '#F1F5F9' : '#DBEAFE' }
                              }}
                            >
                              <AddIcon sx={{ fontSize: 16 }} />
                            </IconButton>
                          </>
                        )}
                      </Box>

                      <Typography variant="body2" sx={{ fontWeight: 700, color: '#1F2937', minWidth: 60, textAlign: 'right' }}>
                        ₹{item.amount.toFixed(2)}
                      </Typography>

                      <IconButton
                        size="small"
                        onClick={async () => {
                          try {
                            const relRes = await bucketService.releaseItem({
                              productId: prodId,
                              quantity: item.quantity,
                              labelUnitId: item.labelUnitId,
                              labelCode: item.labelCode,
                              storeId: activeStore?.id
                            });
                            setProducts(prev => prev.map(p => String(p.Id || p.id) === prodId ? { ...p, StockQuantity: relRes.newStock !== undefined ? relRes.newStock : (parseFloat(p.StockQuantity || 0) + item.quantity) } : p));
                          } catch (err) {
                            console.warn('Release error on delete:', err);
                          }
                          dispatch(removeItem(item.id));
                          setToast({ open: true, message: `Removed ${item.name} and restored stock`, severity: 'info' });
                        }}
                        sx={{
                          color: '#EF4444',
                          ml: 0.5,
                          width: 32,
                          height: 32,
                          borderRadius: 1.5,
                          '&:hover': { bgcolor: '#FEE2E2' }
                        }}
                      >
                        <DeleteIcon sx={{ fontSize: 18 }} />
                      </IconButton>
                    </Box>
                  );
                })
              )}
            </Box>

            {/* Pinned Bottom Panel: Tax Summary, Payment Mode & Checkout */}
            <Box sx={{ flexShrink: 0, pt: 1, borderTop: '1px solid #E2E8F0', bgcolor: '#FFFFFF' }}>
              {/* Tax & Financial Summary */}
              <Box sx={{ p: 1.5, bgcolor: '#F8FAFC', borderRadius: 2, mb: 1.5, border: '1px solid #E3E8EF' }}>
                <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                  <Typography variant="caption" color="text.secondary">Taxable Subtotal</Typography>
                  <Typography variant="body2" sx={{ fontWeight: 600, color: '#334155' }}>₹{cart.subtotal.toFixed(2)}</Typography>
                </Box>
                {cart.igst > 0 ? (
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                    <Typography variant="caption" color="text.secondary">IGST (Inter-State)</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600, color: '#334155' }}>₹{cart.igst.toFixed(2)}</Typography>
                  </Box>
                ) : (
                  <>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                      <Typography variant="caption" color="text.secondary">CGST</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600, color: '#334155' }}>₹{cart.cgst.toFixed(2)}</Typography>
                    </Box>
                    <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                      <Typography variant="caption" color="text.secondary">SGST</Typography>
                      <Typography variant="body2" sx={{ fontWeight: 600, color: '#334155' }}>₹{cart.sgst.toFixed(2)}</Typography>
                    </Box>
                  </>
                )}
                {cart.roundOff !== 0 && (
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', mb: 0.5 }}>
                    <Typography variant="caption" color="text.secondary">Round Off</Typography>
                    <Typography variant="body2" sx={{ fontWeight: 600, color: '#334155' }}>₹{cart.roundOff.toFixed(2)}</Typography>
                  </Box>
                )}
                <Divider sx={{ my: 0.5 }} />
                {/* Grand Total */}
                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600, color: '#0F172A' }}>
                    Grand Total
                  </Typography>
                  <Typography sx={{ fontSize: '1.85rem', fontWeight: 600, color: '#2563EB', lineHeight: 1.1, letterSpacing: -0.5 }}>
                    ₹{cart.grandTotal.toFixed(2)}
                  </Typography>
                </Box>
              </Box>

              {/* Payment Mode Selector */}
              <Box sx={{ mb: 1.5 }}>
                <ButtonGroup fullWidth size="medium">
                  <Button
                    variant={cart.paymentMode === 0 ? 'contained' : 'outlined'}
                    color="primary"
                    startIcon={<CashIcon />}
                    onClick={() => dispatch(setPaymentMode(0))}
                    sx={{ py: 0.75, fontWeight: 700, borderRadius: '8px 0 0 8px' }}
                  >
                    {`CASH${kbd('F10')}`}
                  </Button>
                  <Button
                    variant={cart.paymentMode === 1 ? 'contained' : 'outlined'}
                    color="primary"
                    startIcon={<QrIcon />}
                    onClick={() => dispatch(setPaymentMode(1))}
                    sx={{ py: 0.75, fontWeight: 700, borderRadius: '0 8px 8px 0' }}
                  >
                    {`UPI / QR${kbd('F10')}`}
                  </Button>
                </ButtonGroup>

                {/* Cash Change Calculator & Quick Tender Pills */}
                {cart.paymentMode === 0 && (
                  <Box sx={{ mt: 1 }}>
                    {cart.grandTotal > 0 && (
                      <Box sx={{ display: 'flex', gap: 1, mb: 1, flexWrap: 'wrap', alignItems: 'center' }}>
                        <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                          Quick Tender:
                        </Typography>
                        {[
                          { label: `Exact (₹${Math.ceil(cart.grandTotal)})`, val: Math.ceil(cart.grandTotal) },
                          ...[50, 100, 200, 500, 1000, 2000]
                            .filter(amt => amt >= Math.ceil(cart.grandTotal))
                            .slice(0, 3)
                            .map(amt => ({ label: `₹${amt}`, val: amt }))
                        ].map((chip, idx) => (
                          <Chip
                            key={idx}
                            clickable
                            size="small"
                            label={chip.label}
                            onClick={() => dispatch(setCashReceived(chip.val))}
                            sx={{
                              fontWeight: 700,
                              fontSize: 10.5,
                              height: 22,
                              bgcolor: cart.amountReceived === chip.val ? '#3B5BDB' : '#F1F5F9',
                              color: cart.amountReceived === chip.val ? '#FFFFFF' : '#334155',
                              border: '1px solid',
                              borderColor: cart.amountReceived === chip.val ? '#2563EB' : '#E2E8F0',
                              '&:hover': { bgcolor: cart.amountReceived === chip.val ? '#2563EB' : '#E2E8F0' }
                            }}
                          />
                        ))}
                      </Box>
                    )}
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                      <TextField
                        size="small"
                        fullWidth
                        label="Cash Received (₹)"
                        type="number"
                        value={cart.amountReceived || ''}
                        onChange={(e) => dispatch(setCashReceived(parseFloat(e.target.value) || 0))}
                        sx={{ flex: 1, minWidth: 0 }}
                      />
                      <Box sx={{ flexShrink: 0, minWidth: 90, textAlign: 'right' }}>
                        <Typography variant="caption" color="text.secondary" sx={{ display: 'block', fontSize: 10 }}>Change Due</Typography>
                        <Typography variant="h6" sx={{ fontWeight: 600, color: '#2F9E44', lineHeight: 1.1 }}>
                          ₹{cart.changeDue.toFixed(2)}
                        </Typography>
                      </Box>
                    </Box>
                  </Box>
                )}

                {/* UPI Real QR Code */}
                {cart.paymentMode === 1 && (
                  <Box sx={{ mt: 1, p: 1.5, bgcolor: '#EEF2FF', borderRadius: 1.5, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: '#3B5BDB' }}>Scan to Pay ₹{cart.grandTotal.toFixed(2)}</Typography>
                    {STORE_UPI_ID ? (
                      <>
                        <Box sx={{ p: 1, bgcolor: '#FFFFFF', borderRadius: 1, border: '2px solid #3B5BDB', display: 'inline-flex' }}>
                          <QRCodeSVG
                            value={`upi://pay?pa=${encodeURIComponent(STORE_UPI_ID)}&pn=${encodeURIComponent(activeStore?.name || 'DailyMart')}&am=${cart.grandTotal.toFixed(2)}&cu=INR&tn=POS+Invoice`}
                            size={110}
                            level="M"
                            includeMargin={false}
                          />
                        </Box>
                        <Typography variant="caption" sx={{ color: '#6B7280', textAlign: 'center', fontSize: 10.5 }}>Scan with any UPI app</Typography>
                      </>
                    ) : (
                      <Typography variant="caption" sx={{ color: '#6B7280', textAlign: 'center', fontSize: 11 }}>
                        No shop UPI ID is set up, so no payment QR is shown. Collect UPI on the shop's own QR.
                      </Typography>
                    )}
                    <Button
                      size="small"
                      variant={cart.isPaymentReceived ? 'contained' : 'outlined'}
                      color={cart.isPaymentReceived ? 'success' : 'primary'}
                      onClick={() => dispatch(setIsPaymentReceived(!cart.isPaymentReceived))}
                      sx={{ fontWeight: 700, fontSize: 11, borderRadius: 1.5, py: 0.25 }}
                    >
                      {cart.isPaymentReceived ? 'Payment received' : 'Mark payment received'}
                    </Button>
                  </Box>
                )}
              </Box>

              {/* Action Buttons: Hold (F8) and Generate Invoice (F9) */}
              <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center' }}>
                <Tooltip title="Hold current cart as temporary bucket (F8)">
                  <span style={{ display: 'inline-flex', flexShrink: 0 }}>
                    <Button
                      variant="outlined"
                      color="warning"
                      disabled={cart.items.length === 0}
                      startIcon={<HoldIcon />}
                      onClick={handleHoldBucket}
                      sx={{
                        height: { xs: 46, sm: 52 },
                        px: 1.75,
                        fontWeight: 700,
                        textTransform: 'none',
                        borderRadius: 2,
                        borderColor: '#F59F00',
                        color: '#D9480F',
                        whiteSpace: 'nowrap',
                        '&:hover': { bgcolor: '#FFF9DB', borderColor: '#E67700' }
                      }}
                    >
                      {`Hold${kbd('F8')}`}
                    </Button>
                  </span>
                </Tooltip>
                <Tooltip title="Generate invoice and complete billing (F9)">
                  <span style={{ display: 'inline-flex', flex: 1, minWidth: 0 }}>
                    <Button
                      fullWidth
                      variant="contained"
                      color="success"
                      disabled={cart.items.length === 0 || isCheckingOut}
                      startIcon={isCheckingOut ? <CircularProgress size={20} color="inherit" /> : <PayIcon />}
                      onClick={handleCheckout}
                      sx={{
                        height: { xs: 46, sm: 52 },
                        fontSize: '0.95rem',
                        whiteSpace: 'nowrap',
                        fontWeight: 600,
                        borderRadius: 2,
                        bgcolor: '#2F9E44',
                        boxShadow: 'none',
                        '&:hover': { bgcolor: '#237B34' },
                        '&.Mui-disabled': { bgcolor: '#E2E8F0', color: '#94A3B8' }
                      }}
                    >
                      {isCheckingOut ? 'Processing...' : `Generate invoice${kbd('F9')}`}
                    </Button>
                  </span>
                </Tooltip>
              </Box>
            </Box>
          </Paper>
        </Grid>
      </Grid>

      {/* On phones the cart sits below the products, so keep its total in reach */}
      {isSmallScreen && cart.items.length > 0 && (
        <Paper
          elevation={8}
          sx={{ position: 'sticky', bottom: 0, mt: 1.5, p: 1.25, display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderRadius: 2, zIndex: 2 }}
        >
          <Typography sx={{ fontWeight: 700 }}>
            {cart.items.length} {cart.items.length === 1 ? 'item' : 'items'} · ₹{cart.grandTotal.toFixed(2)}
          </Typography>
          <Button variant="contained" size="small" onClick={() => cartPaneRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            View cart
          </Button>
        </Paper>
      )}

      {/* Camera Barcode / QR Scanner Dialog */}
      {scannerOpen && (
        <Suspense fallback={null}>
          <BarcodeScannerDialog
            open={scannerOpen}
            onClose={() => setScannerOpen(false)}
            onScanSuccess={handleCameraScan}
          />
        </Suspense>
      )}

      {/* Invoice Success & WhatsApp Share Dialog */}
      {showSuccessDialog && createdInvoice && (
        <InvoiceSuccessDialog
          open={showSuccessDialog}
          invoice={createdInvoice}
          onClose={async () => {
            setShowSuccessDialog(false);
            const refreshed = await productService.getProducts({
              categoryId: selectedCategory,
              searchTerm: searchQuery
            });
            setProducts(refreshed);
          }}
        />
      )}

      {/* Held Buckets Management Dialog */}
      <Dialog
        open={heldBucketsDialogOpen}
        onClose={() => setHeldBucketsDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <span>Held Buckets ({heldBuckets.length})</span>
          <Typography variant="caption" sx={{ color: '#6B7280' }}>
            Select any bucket to resume billing
          </Typography>
        </DialogTitle>
        <DialogContent dividers sx={{ p: 2 }}>
          {heldBuckets.length === 0 ? (
            <Typography sx={{ textAlign: 'center', py: 4, color: '#6B7280' }}>
              No buckets currently on hold.
            </Typography>
          ) : (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
              {heldBuckets.map((hb) => (
                <Paper
                  key={hb.id}
                  variant="outlined"
                  sx={{
                    p: 2,
                    borderRadius: 2,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    borderColor: '#FFE066',
                    bgcolor: '#FFFDF5',
                    transition: 'border-color 150ms ease-out',
                    '&:hover': { borderColor: '#F59F00' }
                  }}
                >
                  <Box sx={{ pr: 2 }}>
                    <Box sx={{ display: 'flex', gap: 1, alignItems: 'center', mb: 0.5 }}>
                      <Chip label={hb.bucketNumber} size="small" sx={{ fontWeight: 700, bgcolor: '#F59F00', color: 'white' }} />
                      <Typography variant="subtitle1" sx={{ fontWeight: 700, color: '#1F2937' }}>
                        {hb.customerName}
                      </Typography>
                      <Typography variant="caption" sx={{ color: '#9CA3AF' }}>
                        {hb.timestamp}
                      </Typography>
                    </Box>
                    <Typography variant="body2" sx={{ color: '#4B5563' }}>
                      {hb.itemsCount} item(s) • Total: <strong>₹{Number(hb.total || 0).toFixed(2)}</strong>
                    </Typography>
                    {hb.cartData?.items && hb.cartData.items.length > 0 && (
                      <Typography variant="caption" sx={{ color: '#6B7280', display: 'block', mt: 0.5 }}>
                        {hb.cartData.items.map(i => `${i.name} (x${i.quantity})`).join(', ')}
                      </Typography>
                    )}
                  </Box>
                  <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                    <Button
                      variant="contained"
                      size="small"
                      startIcon={<RestoreIcon />}
                      onClick={() => {
                        handleSelectBucket(hb);
                        setHeldBucketsDialogOpen(false);
                      }}
                      sx={{ bgcolor: '#3B5BDB', fontWeight: 700, textTransform: 'none', '&:hover': { bgcolor: '#2B44B8' } }}
                    >
                      Resume Cart
                    </Button>
                    <IconButton
                      size="small"
                      color="error"
                      title="Discard Bucket"
                      onClick={async () => {
                        dispatch(removeHeldBucket(hb.id));
                        await bucketService.deleteBucket(hb.id, { revertStock: true, storeId: activeStore?.id });
                        const refreshed = await productService.getProducts({
                          categoryId: selectedCategory,
                          searchTerm: searchQuery
                        });
                        setProducts(refreshed);
                        setToast({ open: true, message: `Discarded ${hb.bucketNumber} and restored stock to inventory`, severity: 'info' });
                      }}
                    >
                      <DeleteIcon fontSize="small" />
                    </IconButton>
                  </Box>
                </Paper>
              ))}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2, justifyContent: 'space-between' }}>
          {heldBuckets.length > 0 ? (
            <Button
              color="error"
              size="small"
              onClick={async () => {
                for (const b of heldBuckets) {
                  await bucketService.deleteBucket(b.id, { revertStock: true, storeId: activeStore?.id });
                }
                dispatch(clearAllHeldBuckets());
                setHeldBucketsDialogOpen(false);
                const refreshed = await productService.getProducts({
                  categoryId: selectedCategory,
                  searchTerm: searchQuery
                });
                setProducts(refreshed);
                setToast({ open: true, message: 'All held buckets cleared and stock restored to inventory', severity: 'info' });
              }}
            >
              Clear All Held
            </Button>
          ) : <Box />}
          <Button onClick={() => setHeldBucketsDialogOpen(false)} variant="outlined">
            Close
          </Button>
        </DialogActions>
      </Dialog>

      {/* Add New Customer Dialog */}
      <Dialog
        open={addCustomerDialogOpen}
        onClose={() => setAddCustomerDialogOpen(false)}
        maxWidth="xs"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 700, pb: 1, display: 'flex', alignItems: 'center', gap: 1 }}>
          <PersonAddIcon sx={{ color: '#3B5BDB' }} />
          <span>Register New Customer</span>
        </DialogTitle>
        <DialogContent dividers sx={{ display: 'flex', flexDirection: 'column', gap: 2, pt: 2 }}>
          <Typography variant="caption" sx={{ color: '#6B7280', mt: -0.5 }}>
            Add customer details to associate with this bill and track loyalty rewards.
          </Typography>

          <TextField
            autoFocus
            required
            size="small"
            label="Customer Full Name"
            placeholder="e.g. Ramesh Kumar"
            value={newCustomerForm.name}
            onChange={(e) => setNewCustomerForm({ ...newCustomerForm, name: e.target.value })}
            fullWidth
          />

          <TextField
            required
            size="small"
            label="Mobile Number (10 digits)"
            placeholder="e.g. 9876543210"
            value={newCustomerForm.mobileNumber}
            onChange={(e) => {
              const val = e.target.value.replace(/[^0-9]/g, '').slice(0, 10);
              setNewCustomerForm({ ...newCustomerForm, mobileNumber: val });
            }}
            fullWidth
            InputProps={{
              startAdornment: <InputAdornment position="start">+91</InputAdornment>
            }}
          />

          <FormControl size="small" fullWidth>
            <InputLabel>State (Place of Supply)</InputLabel>
            <Select
              label="State (Place of Supply)"
              value={newCustomerForm.state}
              onChange={(e) => setNewCustomerForm({ ...newCustomerForm, state: e.target.value })}
            >
              {[
                'Maharashtra',
                'Andhra Pradesh',
                'Delhi',
                'Goa',
                'Gujarat',
                'Karnataka',
                'Kerala',
                'Madhya Pradesh',
                'Punjab',
                'Rajasthan',
                'Tamil Nadu',
                'Telangana',
                'Uttar Pradesh',
                'West Bengal',
                'Other'
              ].map((st) => (
                <MenuItem key={st} value={st}>{st}</MenuItem>
              ))}
            </Select>
          </FormControl>

          <TextField
            size="small"
            label="GSTIN (Optional, for B2B billing)"
            placeholder="e.g. 27AABCZ1234P1ZR"
            value={newCustomerForm.gstin}
            onChange={(e) => setNewCustomerForm({ ...newCustomerForm, gstin: e.target.value.toUpperCase() })}
            fullWidth
          />
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setAddCustomerDialogOpen(false)} variant="outlined">
            Cancel
          </Button>
          <Button
            variant="contained"
            onClick={handleSaveNewCustomer}
            sx={{ bgcolor: '#3B5BDB', fontWeight: 700, '&:hover': { bgcolor: '#2B44B8' } }}
          >
            Save & Select
          </Button>
        </DialogActions>
      </Dialog>

      {/* POS Keyboard Shortcuts Cheat Sheet Dialog (F1) */}
      <Dialog
        open={shortcutsDialogOpen}
        onClose={() => setShortcutsDialogOpen(false)}
        maxWidth="sm"
        fullWidth
      >
        <DialogTitle sx={{ fontWeight: 600, pb: 1, display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <KeyboardIcon sx={{ color: '#3B5BDB' }} />
            <span>POS Keyboard Shortcuts</span>
          </Box>
          <Chip label="Cheat Sheet" size="small" sx={{ fontWeight: 700, bgcolor: '#EEF2FF', color: '#3B5BDB' }} />
        </DialogTitle>
        <DialogContent dividers sx={{ p: 2.5 }}>
          <Typography variant="body2" sx={{ color: '#64748B', mb: 2 }}>
            Use these global keyboard shortcuts for fast, hands-on-keyboard supermarket checkout:
          </Typography>
          <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', sm: '1fr 1fr' }, gap: 1.5 }}>
            {[
              { key: 'F1', desc: 'Open / Close Shortcuts Help' },
              { key: 'F2', desc: 'Focus Barcode & Product Search' },
              { key: 'F4', desc: 'Focus Customer Search' },
              { key: 'Shift + F4', desc: 'Register New Customer' },
              { key: 'F7', desc: 'View Held Buckets' },
              { key: 'F8', desc: 'Hold Current Bucket / Cart' },
              { key: 'F9', desc: 'Generate Invoice & Checkout' },
              { key: 'F10', desc: 'Toggle Payment (Cash / UPI)' },
              { key: 'Alt + C', desc: 'Clear Current Cart' },
              { key: 'Esc', desc: 'Close Dialogs / Clear Search' },
            ].map((sc) => (
              <Box
                key={sc.key}
                sx={{
                  p: 1.5,
                  bgcolor: '#F8FAFC',
                  borderRadius: 1.5,
                  border: '1px solid #E2E8F0',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between'
                }}
              >
                <Typography variant="body2" sx={{ color: '#334155', fontWeight: 600, fontSize: 13 }}>
                  {sc.desc}
                </Typography>
                <Chip
                  label={sc.key}
                  size="small"
                  sx={{
                    fontWeight: 600,
                    bgcolor: '#FFFFFF',
                    color: '#3B5BDB',
                    border: '1px solid #CBD5E1',
                    fontSize: 11
                  }}
                />
              </Box>
            ))}
          </Box>
        </DialogContent>
        <DialogActions sx={{ p: 2 }}>
          <Button onClick={() => setShortcutsDialogOpen(false)} variant="contained" sx={{ bgcolor: '#3B5BDB' }}>
            Got It
          </Button>
        </DialogActions>
      </Dialog>

      {/* Weigh & Measure Dialog */}
      <WeightModal
        open={weightModalState.open}
        onClose={handleCloseWeightModal}
        product={weightModalState.product}
        currentQty={weightModalState.currentQty}
        onConfirm={handleConfirmWeight}
      />

      {/* Toast Alert */}
      <Snackbar
        open={toast.open}
        autoHideDuration={3000}
        onClose={() => setToast({ ...toast, open: false })}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Alert severity={toast.severity} onClose={() => setToast({ ...toast, open: false })}>
          {toast.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
