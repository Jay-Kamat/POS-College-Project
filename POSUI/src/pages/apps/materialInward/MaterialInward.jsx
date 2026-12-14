import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSelector } from 'react-redux';
import {
  Box,
  Paper,
  Typography,
  Stepper,
  Step,
  StepLabel,
  Button,
  Grid,
  FormControl,
  InputLabel,
  Select,
  MenuItem,
  TextField,
  Table,
  TableHead,
  TableBody,
  TableRow,
  TableCell,
  TableContainer,
  TablePagination,
  Card,
  CardContent,
  Chip,
  Divider,
  Snackbar,
  Alert,
  Tabs,
  Tab,
  IconButton,
  Tooltip,
  Dialog,
  DialogTitle,
  DialogContent,
  DialogActions,
  InputAdornment,
  CircularProgress
} from '@mui/material';
import {
  QrCodeScanner as InwardIcon,
  Print as PrintIcon,
  CheckCircle as SuccessIcon,
  Search as SearchIcon,
  Clear as ClearIcon,
  Add as AddIcon,
  DeleteOutline as DeleteIcon,
  Visibility as ViewIcon,
  Close as CloseIcon,
  FileDownload as ExportIcon,
  ReceiptLong as ThermalIcon
} from '@mui/icons-material';
import { QRCodeSVG } from 'qrcode.react';
import materialInwardService from '../../../_api/materialInwardService';
import purchaseOrderService from '../../../_api/purchaseOrderService';
import vendorService from '../../../_api/vendorService';
import productService from '../../../_api/productService';
import { printBarcodeLabels, printTestLabel } from '../../../utils/printService';
import { getUnitMeta } from '../../../utils/uomHelper';
import labelService from '../../../_api/labelService';
import { LABEL_SIZES, DEFAULT_LABEL_SIZE } from '../../../utils/labelHelper';
import { toLocalDateString, localDateAfterDays } from '../../../utils/dateHelper';

// Default batch expiry for a product that tracks expiry: today + its shelf life (local date)
const defaultExpiryDate = (prod) => localDateAfterDays(prod?.Days ?? prod?.days ?? 7);

const steps = ['Receipt Mode & Vendor', 'Verify Quantities & Expiry', 'Generate & Print Barcodes'];

export default function MaterialInward() {
  const { activeStore } = useSelector(state => state.auth);
  const [currentTab, setCurrentTab] = useState(0); // 0: New Inward Wizard, 1: History List
  const [activeStep, setActiveStep] = useState(0);

  // Data states
  const [inwards, setInwards] = useState([]);
  const [stats, setStats] = useState({
    TotalInwards: 0,
    TodayInwards: 0,
    ActiveVendors: 0,
    PoInwards: 0
  });
  const [purchaseOrders, setPurchaseOrders] = useState([]);
  const [vendors, setVendors] = useState([]);
  const [availableProducts, setAvailableProducts] = useState([]);
  const [loading, setLoading] = useState(true);

  // Docket history is paged and searched on the server so older dockets are always reachable
  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [historyPage, setHistoryPage] = useState(0);
  const [historyRowsPerPage, setHistoryRowsPerPage] = useState(25);
  const [historyItems, setHistoryItems] = useState([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);

  // Wizard state
  const [mode, setMode] = useState('with_po'); // 'with_po' | 'without_po'
  const [selectedPoId, setSelectedPoId] = useState('');
  const [selectedVendorId, setSelectedVendorId] = useState('');

  const [inwardItems, setInwardItems] = useState([]);

  // For adding products directly in "without_po" mode
  const [newProdId, setNewProdId] = useState('');
  const [newProdQty, setNewProdQty] = useState(10);

  // Result state after creation
  const [generatedInward, setGeneratedInward] = useState(null);
  const [generatedLabels, setGeneratedLabels] = useState([]);

  // Docket detail view dialog state
  const [viewDocket, setViewDocket] = useState(null);
  const [docketLabels, setDocketLabels] = useState([]);
  const [docketViewTab, setDocketViewTab] = useState(0); // 0: SKU Summary, 1: Unit QR Labels
  const [docketUnitFilter, setDocketUnitFilter] = useState('all');

  // Filter state for Step 3 unit barcodes preview
  const [selectedUnitFilter, setSelectedUnitFilter] = useState('all');
  const [labelSize, setLabelSize] = useState(DEFAULT_LABEL_SIZE);

  // Toast notification
  const [toast, setToast] = useState({ open: false, message: '', severity: 'info' });

  // Fetch persisted labels when opening a docket from history
  useEffect(() => {
    if (!viewDocket?.Id) {
      setDocketLabels([]);
      return;
    }
    let isMounted = true;
    const fetchLabels = async () => {
      try {
        const res = await labelService.getLabels({ grnId: viewDocket.Id, pageSize: 500 });
        const items = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
        if (isMounted) setDocketLabels(items);
      } catch (err) {
        console.warn('Could not load docket labels:', err);
      }
    };
    fetchLabels();
    return () => { isMounted = false; };
  }, [viewDocket?.Id]);

  const enrichLabelUnits = (labels) => {
    const countsByGroup = {};
    labels.forEach((u) => {
      const grp = `${u.ProductId || u.productId || 'p'}::${u.BatchNo || u.batchNo || u.BatchId || ''}`;
      countsByGroup[grp] = (countsByGroup[grp] || 0) + 1;
    });
    const seenByGroup = {};
    return labels.map((u, idx) => {
      const grp = `${u.ProductId || u.productId || 'p'}::${u.BatchNo || u.batchNo || u.BatchId || ''}`;
      seenByGroup[grp] = (seenByGroup[grp] || 0) + 1;
      const code = u.Code || u.code || u.Serial || u.serial || '';
      return {
        ...u,
        Code: code,
        Serial: u.Serial || code,
        UnitIndex: u.UnitIndex || seenByGroup[grp],
        TotalUnits: u.TotalUnits || countsByGroup[grp] || 1,
        _reactKey: u.Id || u.id || code || `${idx}`
      };
    });
  };

  // Memoized Unit Barcodes for Step 3
  const allGeneratedUnits = useMemo(() => {
    if (generatedLabels.length > 0) return enrichLabelUnits(generatedLabels);
    if (!generatedInward || !Array.isArray(generatedInward.Items)) return [];
    return enrichLabelUnits(generatedInward.Items.flatMap((itm) => itm.UnitBarcodes || []));
  }, [generatedInward, generatedLabels]);

  const filteredGeneratedUnits = useMemo(() => {
    if (selectedUnitFilter === 'all') return allGeneratedUnits;
    return allGeneratedUnits.filter((u) => (u.ProductId || u.productId) === selectedUnitFilter);
  }, [allGeneratedUnits, selectedUnitFilter]);

  // Memoized Unit Barcodes for Docket View Dialog
  const allDocketUnits = useMemo(() => {
    if (docketLabels.length > 0) return enrichLabelUnits(docketLabels);
    if (!viewDocket || !Array.isArray(viewDocket.Items)) return [];
    return enrichLabelUnits(viewDocket.Items.flatMap((itm) => itm.UnitBarcodes || []));
  }, [viewDocket, docketLabels]);

  const filteredDocketUnits = useMemo(() => {
    if (docketUnitFilter === 'all') return allDocketUnits;
    return allDocketUnits.filter((u) => (u.ProductId || u.productId) === docketUnitFilter);
  }, [allDocketUnits, docketUnitFilter]);

  // Load live data from PostgreSQL API
  const loadData = async () => {
    try {
      setLoading(true);
      const [inwList, statData, poList, vndList, prodList] = await Promise.all([
        materialInwardService.getInwards(),
        materialInwardService.getInwardStats(),
        purchaseOrderService.getPurchaseOrders(),
        vendorService.getVendors(),
        productService.getProducts()
      ]);
      setInwards(inwList || []);
      if (statData) setStats(statData);
      setPurchaseOrders(poList || []);
      setVendors(vndList || []);
      setAvailableProducts(prodList || []);
    } catch (err) {
      console.error('Error loading material inward data:', err);
      setToast({ open: true, message: 'Failed to load inward data: ' + err.message, severity: 'error' });
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [activeStore?.id]);

  // Only POs with status 'Sent' that have not already been inwarded should be let in
  const availablePurchaseOrders = useMemo(() => {
    return purchaseOrders.filter((po) => {
      const status = (po.Status || po.status || '').trim().toLowerCase();
      // Only 'Sent' purchase orders can be inwarded
      if (status !== 'sent') return false;
      // Exclude if already inwarded / received in material inward records
      const poId = po.Id || po.id;
      const poDoc = po.DocumentNumber || po.documentNumber;
      const alreadyInwarded = inwards.some(
        (inw) => {
          const inwPo = inw.PurchaseOrderId || inw.purchaseOrderId;
          return inwPo && (inwPo === poId || inwPo === poDoc);
        }
      );
      if (alreadyInwarded) return false;
      return true;
    });
  }, [purchaseOrders, inwards]);

  // If selected PO is no longer available, reset selection
  useEffect(() => {
    if (activeStep === 0 && selectedPoId && !availablePurchaseOrders.some((p) => (p.Id || p.id) === selectedPoId)) {
      setSelectedPoId('');
      setInwardItems([]);
    }
  }, [availablePurchaseOrders, selectedPoId, activeStep]);

  // When PO is selected in wizard
  const handlePoSelect = (poId) => {
    const po = purchaseOrders.find((p) => (p.Id || p.id) === poId);
    if (!po) return;

    const status = (po.Status || po.status || '').trim().toLowerCase();
    if (status !== 'sent') {
      setToast({
        open: true,
        message: `PO ${po.DocumentNumber || po.documentNumber || poId} cannot be selected. Only orders with status "Sent" are allowed (status is "${po.Status || po.status || 'Unknown'}").`,
        severity: 'error'
      });
      setSelectedPoId('');
      setInwardItems([]);
      return;
    }

    setSelectedPoId(poId);
    const items = po.Items || po.items;
    if (items) {
      let itemsList = items;
      if (typeof itemsList === 'string') {
        try {
          itemsList = JSON.parse(itemsList);
        } catch (e) {
          itemsList = [];
        }
      }
      setSelectedVendorId(po.VendorId || po.vendorId);
      setInwardItems(
        (Array.isArray(itemsList) ? itemsList : []).map((item) => {
          const itemPid = item.ProductId || item.productId;
          const prod = availableProducts.find((p) => (p.Id || p.id) === itemPid || (p.ProductNumber || p.productNumber) === itemPid);
          // Unknown product: keep the field; the server ignores it for products that don't track expiry
          const tracksExpiry = prod ? Boolean(prod.IsExpDate ?? prod.isExpDate) : true;
          return {
            ProductId: itemPid,
            ProductName: item.ProductName || item.productName || prod?.Name || prod?.name || 'Product',
            OrderedQty: Number(item.Quantity || item.quantity || 0),
            ReceivedQty: Number(item.Quantity || item.quantity || 0),
            Rate: Number(item.Rate || item.rate || item.Cost || item.cost || 0),
            Unit: item.Unit || item.unit || prod?.Unit || prod?.unit || 'PCS',
            TracksExpiry: tracksExpiry,
            ExpiryDate: tracksExpiry ? defaultExpiryDate(prod) : '',
            Barcode: prod?.ProductNumber || prod?.productNumber || item.Barcode || item.barcode || `200100${String(Date.now()).slice(-6)}`
          };
        })
      );
    }
  };

  // Add product to items in "without_po" mode
  const handleAddDirectItem = () => {
    if (!newProdId) return;
    const prod = availableProducts.find((p) => p.Id === newProdId);
    if (!prod) return;

    // Check if already in list
    if (inwardItems.some((i) => i.ProductId === prod.Id)) {
      setToast({ open: true, message: 'Product is already added to inward list', severity: 'warning' });
      return;
    }

    const tracksExpiry = Boolean(prod.IsExpDate ?? prod.isExpDate);
    const newItem = {
      ProductId: prod.Id,
      ProductName: prod.Name,
      OrderedQty: Number(newProdQty),
      ReceivedQty: Number(newProdQty),
      Rate: Number(prod.Cost || 0),
      Unit: prod.Unit || 'PCS',
      TracksExpiry: tracksExpiry,
      ExpiryDate: tracksExpiry ? defaultExpiryDate(prod) : '',
      Barcode: prod.ProductNumber || `200100${String(Date.now()).slice(-6)}`
    };

    setInwardItems([...inwardItems, newItem]);
    setNewProdId('');
    setNewProdQty(10);
  };

  // Remove direct item
  const handleRemoveItem = (index) => {
    setInwardItems(inwardItems.filter((_, idx) => idx !== index));
  };

  // Wizard Navigation
  const handleNext = async () => {
    if (activeStep === 0) {
      if (mode === 'with_po') {
        if (!selectedPoId) {
          setToast({
            open: true,
            message: availablePurchaseOrders.length === 0
              ? 'No purchase orders with status "Sent" are available. Only "Sent" orders can be received.'
              : 'Please select a Purchase Order',
            severity: 'warning'
          });
          return;
        }

        const po = purchaseOrders.find((p) => (p.Id || p.id) === selectedPoId);
        const status = (po?.Status || po?.status || '').trim().toLowerCase();
        if (!po || status !== 'sent') {
          setToast({
            open: true,
            message: `Selected PO has status "${po?.Status || po?.status || 'Unknown'}". Only orders with status "Sent" can be inwarded (cancelled & received orders are not allowed).`,
            severity: 'error'
          });
          return;
        }
      }
      if (mode === 'without_po' && !selectedVendorId) {
        setToast({ open: true, message: 'Please select a Supplier / Vendor', severity: 'warning' });
        return;
      }
      if (inwardItems.length === 0) {
        setToast({ open: true, message: 'Please add at least one product to receive', severity: 'warning' });
        return;
      }
      setActiveStep(1);
    } else if (activeStep === 1) {
      // Validate quantities
      if (inwardItems.some((i) => i.ReceivedQty <= 0)) {
        setToast({ open: true, message: 'Received quantity must be greater than 0 for all items', severity: 'warning' });
        return;
      }

      // Create Inward Record and generate barcodes in PostgreSQL (once, even on a double-click)
      if (submittingRef.current) return;
      submittingRef.current = true;
      setSubmitting(true);
      try {
        const vendor = vendors.find((v) => v.Id === selectedVendorId);
        const result = await materialInwardService.createInward({
          PurchaseOrderId: mode === 'with_po' ? selectedPoId : null,
          VendorId: selectedVendorId || 'vnd_01',
          VendorName: vendor ? vendor.Name : 'Supplier',
          IsPoAvailable: mode === 'with_po',
          Items: inwardItems
        });

        // Ensure PO is updated to Received
        if (mode === 'with_po' && selectedPoId) {
          try {
            await purchaseOrderService.updatePurchaseOrderStatus(selectedPoId, 'Received');
          } catch (poErr) {
            console.warn('PO status sync notice:', poErr);
          }
        }

        // Fetch persisted serialized label units from PostgreSQL
        let fetchedLabels = [];
        try {
          const lblRes = await labelService.getLabels({ grnId: result.Id || result.id, pageSize: 500 });
          fetchedLabels = Array.isArray(lblRes?.data) ? lblRes.data : (Array.isArray(lblRes) ? lblRes : []);
        } catch (lblErr) {
          console.warn('Could not load labels by GRN ID:', lblErr);
        }

        setGeneratedInward(result);
        setGeneratedLabels(fetchedLabels);
        setActiveStep(2);
        setToast({
          open: true,
          message: `Inward saved! ${fetchedLabels.length} unique QR labels ready for printing.`,
          severity: 'success'
        });
        loadData();
        setHistoryRefreshKey((k) => k + 1);
      } catch (err) {
        setToast({ open: true, message: 'Inward creation failed: ' + err.message, severity: 'error' });
      } finally {
        submittingRef.current = false;
        setSubmitting(false);
      }
    }
  };

  const handleReset = () => {
    setActiveStep(0);
    setSelectedPoId('');
    setSelectedVendorId('');
    setInwardItems([]);
    setGeneratedInward(null);
    setGeneratedLabels([]);
    setSelectedUnitFilter('all');
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setDebouncedSearch(search);
      setHistoryPage(0);
    }, 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (currentTab !== 1) return;
    let isCurrent = true;
    setHistoryLoading(true);
    materialInwardService
      .getInwardHistory({ page: historyPage + 1, pageSize: historyRowsPerPage, search: debouncedSearch })
      .then(({ items, total }) => {
        if (!isCurrent) return;
        setHistoryItems(items);
        setHistoryTotal(total);
      })
      .catch((err) => {
        if (isCurrent) setToast({ open: true, message: 'Failed to load inward history: ' + err.message, severity: 'error' });
      })
      .finally(() => {
        if (isCurrent) setHistoryLoading(false);
      });
    return () => {
      isCurrent = false;
    };
  }, [currentTab, historyPage, historyRowsPerPage, debouncedSearch, historyRefreshKey, activeStore?.id]);

  // Export CSV of Inwards
  const handleExportCSV = async () => {
    let allInwards = [];
    try {
      for (let page = 1; ; page++) {
        const { items, total } = await materialInwardService.getInwardHistory({ page, pageSize: 200 });
        allInwards = allInwards.concat(items);
        if (!items.length || allInwards.length >= total) break;
      }
    } catch (err) {
      setToast({ open: true, message: 'Export failed: ' + err.message, severity: 'error' });
      return;
    }
    if (!allInwards.length) {
      setToast({ open: true, message: 'No inward records to export', severity: 'warning' });
      return;
    }

    const headers = ['Inward Docket ID', 'Date & Time', 'Vendor Name', 'Reference PO', 'Total Items', 'Total Value (INR)'];
    const rows = allInwards.map((inw) => {
      const items = Array.isArray(inw.Items) ? inw.Items : [];
      const totalVal = items.reduce((sum, itm) => sum + (Number(itm.Rate || 0) * Number(itm.ReceivedQty || 0)), 0);
      return [
        `"${inw.Id || ''}"`,
        `"${inw.Date ? new Date(inw.Date).toLocaleString('en-IN') : ''}"`,
        `"${(inw.VendorName || 'Supplier').replace(/"/g, '""')}"`,
        `"${inw.PurchaseOrderId || 'Direct Inward'}"`,
        items.length,
        totalVal.toFixed(2)
      ];
    });

    const csvContent = '\uFEFF' + [headers.join(','), ...rows.map((r) => r.join(','))].join('\r\n');
    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Material_Inward_Register_${toLocalDateString()}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setToast({ open: true, message: 'Inward register exported to CSV!', severity: 'success' });
  };

  return (
    <Box sx={{ pb: 6 }}>
      {/* Header & Main Actions */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2, mb: 3 }}>
        <Typography variant="h3" sx={{ fontWeight: 600, color: '#0F172A' }}>
          Material Inward
        </Typography>
        <Box sx={{ display: 'flex', gap: 1.5 }}>
          <Button
            variant="outlined"
            startIcon={<ExportIcon />}
            onClick={handleExportCSV}
            sx={{
              borderColor: '#CBD5E1',
              color: '#334155',
              fontWeight: 600,
              textTransform: 'none',
              borderRadius: 2
            }}
          >
            Export Register
          </Button>
          <Button
            variant="contained"
            color="primary"
            startIcon={<AddIcon />}
            onClick={() => {
              setCurrentTab(0);
              handleReset();
            }}
            sx={{
              fontWeight: 700,
              textTransform: 'none',
              borderRadius: 2,
              boxShadow: 'none',
              bgcolor: '#10B981',
              '&:hover': { bgcolor: '#059669' }
            }}
          >
            Receive Inward
          </Button>
        </Box>
      </Box>

      {/* KPI Metric Cards */}
      <Grid container spacing={2.5} sx={{ mb: 3 }}>
        <Grid item xs={12} sm={6} md={3}>
          <Card sx={{ borderRadius: 2.5, boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #E2E8F0', height: '100%' }}>
            <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Inward Dockets
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 600, color: '#0F172A', mt: 0.5 }}>
                {stats.TotalInwards || inwards.length}
              </Typography>
            </CardContent>
          </Card>
        </Grid>

        <Grid item xs={12} sm={6} md={3}>
          <Card sx={{ borderRadius: 2.5, boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #E2E8F0', height: '100%' }}>
            <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Today's Receipts
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 600, color: '#3B82F6', mt: 0.5 }}>
                {stats.TodayInwards || 0}
              </Typography>
            </CardContent>
          </Card>
        </Grid>

        <Grid item xs={12} sm={6} md={3}>
          <Card sx={{ borderRadius: 2.5, boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #E2E8F0', height: '100%' }}>
            <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                Active Vendors
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 600, color: '#8B5CF6', mt: 0.5 }}>
                {stats.ActiveVendors || vendors.length}
              </Typography>
            </CardContent>
          </Card>
        </Grid>

        <Grid item xs={12} sm={6} md={3}>
          <Card sx={{ borderRadius: 2.5, boxShadow: '0 1px 2px rgba(0,0,0,0.05)', border: '1px solid #E2E8F0', height: '100%' }}>
            <CardContent sx={{ p: 2.5, '&:last-child': { pb: 2.5 } }}>
              <Typography variant="caption" sx={{ fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: 0.5 }}>
                POs Fulfilled
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 600, color: '#0F172A', mt: 0.5 }}>
                {stats.PoInwards || 0}
              </Typography>
            </CardContent>
          </Card>
        </Grid>
      </Grid>

      {/* Tabs */}
      <Paper sx={{ mb: 3, borderRadius: 2.5, border: '1px solid #E2E8F0', boxShadow: 'none' }}>
        <Tabs
          value={currentTab}
          onChange={(_, val) => setCurrentTab(val)}
          sx={{ borderBottom: 1, borderColor: 'divider', px: 2 }}
        >
          <Tab label="New Material Inward (GRN)" sx={{ fontWeight: 700, textTransform: 'none' }} />
          <Tab label="Inward Dockets History" sx={{ fontWeight: 700, textTransform: 'none' }} />
        </Tabs>

        {/* TAB 1: Inward Dockets History */}
        {currentTab === 1 && (
          <Box sx={{ p: 2.5 }}>
            <Box sx={{ mb: 2.5, display: 'flex', gap: 2, alignItems: 'center' }}>
              <TextField
                size="small"
                placeholder="Search by Inward Docket ID, PO Number, or Vendor Name..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                sx={{ width: { xs: '100%', sm: 380 } }}
                InputProps={{
                  startAdornment: (
                    <InputAdornment position="start">
                      <SearchIcon sx={{ color: '#94A3B8' }} />
                    </InputAdornment>
                  ),
                  endAdornment: search ? (
                    <InputAdornment position="end">
                      <IconButton size="small" onClick={() => setSearch('')}>
                        <ClearIcon sx={{ fontSize: 18, color: '#94A3B8' }} />
                      </IconButton>
                    </InputAdornment>
                  ) : null
                }}
              />
            </Box>

            <TableContainer sx={{ borderRadius: 2, border: '1px solid #E2E8F0' }}>
              <Table>
                <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                  <TableRow>
                    <TableCell sx={{ fontWeight: 700, color: '#475569' }}>Docket ID</TableCell>
                    <TableCell sx={{ fontWeight: 700, color: '#475569' }}>Received Date</TableCell>
                    <TableCell sx={{ fontWeight: 700, color: '#475569' }}>Supplier / Vendor</TableCell>
                    <TableCell sx={{ fontWeight: 700, color: '#475569' }}>Mode & Reference</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700, color: '#475569' }}>Items Count</TableCell>
                    <TableCell align="right" sx={{ fontWeight: 700, color: '#475569' }}>Consignment Value</TableCell>
                    <TableCell align="center" sx={{ fontWeight: 700, color: '#475569' }}>Actions</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {historyLoading ? (
                    <TableRow>
                      <TableCell colSpan={7} align="center" sx={{ py: 6 }}>
                        <CircularProgress size={32} sx={{ color: '#10B981' }} />
                        <Typography variant="body2" sx={{ mt: 1, color: '#64748B' }}>
                          Loading material inwards from database...
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : historyItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} align="center" sx={{ py: 6, color: '#94A3B8' }}>
                        <InwardIcon sx={{ fontSize: 48, mb: 1, color: '#CBD5E1' }} />
                        <Typography variant="body1" sx={{ fontWeight: 600, color: '#64748B' }}>
                          No Material Inwards Found
                        </Typography>
                        <Typography variant="body2" sx={{ color: '#94A3B8' }}>
                          {debouncedSearch.trim()
                            ? `No dockets match "${debouncedSearch.trim()}".`
                            : 'Receive your first consignment using the "New Material Inward" tab.'}
                        </Typography>
                      </TableCell>
                    </TableRow>
                  ) : (
                    historyItems.map((inw) => {
                      const items = Array.isArray(inw.Items) ? inw.Items : [];
                      const totalQty = items.reduce((sum, itm) => sum + (Number(itm.ReceivedQty || 0)), 0);
                      const totalVal = items.reduce((sum, itm) => sum + (Number(itm.Rate || 0) * Number(itm.ReceivedQty || 0)), 0);

                      return (
                        <TableRow key={inw.Id} hover>
                          <TableCell sx={{ fontFamily: 'monospace', fontWeight: 700, color: '#0F172A' }}>
                            {inw.Id}
                          </TableCell>
                          <TableCell sx={{ color: '#334155' }}>
                            {inw.Date ? new Date(inw.Date).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'N/A'}
                          </TableCell>
                          <TableCell sx={{ fontWeight: 600, color: '#0F172A' }}>
                            {inw.VendorName || 'Supplier'}
                          </TableCell>
                          <TableCell>
                            {inw.PurchaseOrderId ? (
                              <Chip
                                label={`PO: ${inw.PurchaseOrderId}`}
                                size="small"
                                sx={{ bgcolor: '#EFF6FF', color: '#2563EB', fontWeight: 600, borderRadius: 1 }}
                              />
                            ) : (
                              <Chip
                                label="Direct Inward"
                                size="small"
                                sx={{ bgcolor: '#F1F5F9', color: '#475569', fontWeight: 600, borderRadius: 1 }}
                              />
                            )}
                          </TableCell>
                          <TableCell align="center">
                            <Typography sx={{ fontWeight: 700, color: '#0F172A' }}>
                              {items.length} SKUs
                            </Typography>
                            <Typography variant="caption" sx={{ color: '#64748B' }}>
                              ({totalQty} units)
                            </Typography>
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 600, color: '#0F172A' }}>
                            ₹{totalVal.toFixed(2)}
                          </TableCell>
                          <TableCell align="center">
                            <Box sx={{ display: 'flex', justifyContent: 'center', gap: 1 }}>
                              <Tooltip title="View Docket Items & Barcodes">
                                <IconButton
                                  size="small"
                                  onClick={() => setViewDocket(inw)}
                                  sx={{ color: '#3B82F6', '&:hover': { bgcolor: '#EFF6FF' } }}
                                >
                                  <ViewIcon sx={{ fontSize: 19 }} />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title="Print All QR Stickers (PDF Sheet)">
                                <IconButton
                                  size="small"
                                  onClick={() => printBarcodeLabels(items, { layout: 'sheet', storeName: activeStore?.name || 'DailyMart', labelSize })}
                                  sx={{ color: '#10B981', '&:hover': { bgcolor: '#ECFDF5' } }}
                                >
                                  <PrintIcon sx={{ fontSize: 19 }} />
                                </IconButton>
                              </Tooltip>
                              <Tooltip title="Print Thermal Roll Stickers">
                                <IconButton
                                  size="small"
                                  onClick={() => printBarcodeLabels(items, { layout: 'thermal', storeName: activeStore?.name || 'DailyMart', labelSize })}
                                  sx={{ color: '#F59F00', '&:hover': { bgcolor: '#FFFBEB' } }}
                                >
                                  <ThermalIcon sx={{ fontSize: 19 }} />
                                </IconButton>
                              </Tooltip>
                            </Box>
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
              <TablePagination
                component="div"
                count={historyTotal}
                page={historyPage}
                onPageChange={(_, p) => setHistoryPage(p)}
                rowsPerPage={historyRowsPerPage}
                onRowsPerPageChange={(e) => {
                  setHistoryRowsPerPage(parseInt(e.target.value, 10));
                  setHistoryPage(0);
                }}
                rowsPerPageOptions={[10, 25, 50, 100]}
                labelRowsPerPage="Dockets per page"
              />
            </TableContainer>
          </Box>
        )}

        {/* TAB 0: New Inward Wizard */}
        {currentTab === 0 && (
          <Box sx={{ p: 3 }}>
            <Stepper activeStep={activeStep} sx={{ mb: 4, maxWidth: 800, mx: 'auto' }}>
              {steps.map((label) => (
                <Step key={label}>
                  <StepLabel>{label}</StepLabel>
                </Step>
              ))}
            </Stepper>

            {/* STEP 1: PO & Mode Selection */}
            {activeStep === 0 && (
              <Box sx={{ maxWidth: 680, mx: 'auto', py: 2 }}>
                <Typography variant="h5" sx={{ fontWeight: 600, color: '#0F172A', mb: 1 }}>
                  Select inward mode
                </Typography>
                <Typography variant="body2" sx={{ color: '#64748B', mb: 3 }}>
                  Receive stock against an approved purchase order or log a direct supplier consignment.
                </Typography>

                <FormControl fullWidth margin="normal">
                  <InputLabel>Inward Mode *</InputLabel>
                  <Select value={mode} label="Inward Mode *" onChange={(e) => {
                    setMode(e.target.value);
                    if (e.target.value === 'without_po') {
                      setSelectedPoId('');
                      setInwardItems([]);
                    }
                  }}>
                    <MenuItem value="with_po">Against an Existing Purchase Order (Recommended)</MenuItem>
                    <MenuItem value="without_po">Direct Consignment Inward (Without PO)</MenuItem>
                  </Select>
                </FormControl>

                {mode === 'with_po' ? (
                  availablePurchaseOrders.length === 0 ? (
                    <Paper
                      variant="outlined"
                      sx={{
                        p: 3,
                        my: 2,
                        borderRadius: 2.5,
                        bgcolor: '#F8FAFC',
                        borderColor: '#E2E8F0',
                        textAlign: 'center'
                      }}
                    >
                      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 1, mb: 1 }}>
                        <SuccessIcon sx={{ color: '#10B981', fontSize: 24 }} />
                        <Typography variant="subtitle1" sx={{ fontWeight: 600, color: '#0F172A' }}>
                          No 'Sent' Purchase Orders Available
                        </Typography>
                      </Box>
                      <Typography variant="body2" sx={{ color: '#64748B', maxWidth: 480, mx: 'auto', mb: 2 }}>
                        Only purchase orders with status <strong>Sent</strong> can be received. All cancelled, received, and partial orders are excluded. You can receive stock directly without a PO or create a new PO first.
                      </Typography>
                      <Button
                        variant="outlined"
                        size="small"
                        onClick={() => setMode('without_po')}
                        sx={{
                          textTransform: 'none',
                          fontWeight: 700,
                          borderRadius: 2,
                          borderColor: '#CBD5E1',
                          color: '#334155',
                          '&:hover': { borderColor: '#94A3B8', bgcolor: '#FFFFFF' }
                        }}
                      >
                        Switch to Direct Consignment Inward
                      </Button>
                    </Paper>
                  ) : (
                    <FormControl fullWidth margin="normal">
                      <InputLabel>Select Purchase Order *</InputLabel>
                      <Select
                        value={selectedPoId}
                        label="Select Purchase Order *"
                        onChange={(e) => handlePoSelect(e.target.value)}
                      >
                        {availablePurchaseOrders.map((po) => {
                          const poKey = po.Id || po.id;
                          return (
                            <MenuItem key={poKey} value={poKey}>
                              <Box sx={{ display: 'flex', justifyContent: 'space-between', width: '100%', alignItems: 'center' }}>
                                <span><strong>{po.DocumentNumber || po.documentNumber}</strong> ({po.VendorName || po.vendorName})</span>
                                <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                                  <Chip label={po.Status || po.status || 'Sent'} size="small" sx={{ fontSize: 11, height: 20 }} />
                                  <Typography variant="caption" sx={{ fontWeight: 700 }}>₹{Number(po.TotalAmount || po.totalAmount || 0).toFixed(2)}</Typography>
                                </Box>
                              </Box>
                            </MenuItem>
                          );
                        })}
                      </Select>
                      <Typography variant="caption" sx={{ color: '#64748B', mt: 1, display: 'block' }}>
                        {availablePurchaseOrders.length} sent order{availablePurchaseOrders.length === 1 ? '' : 's'} available.
                      </Typography>
                    </FormControl>
                  )
                ) : (
                  <Box>
                    <FormControl fullWidth margin="normal">
                      <InputLabel>Select Supplier / Vendor *</InputLabel>
                      <Select
                        value={selectedVendorId}
                        label="Select Supplier / Vendor *"
                        onChange={(e) => setSelectedVendorId(e.target.value)}
                      >
                        {vendors.map((vnd) => (
                          <MenuItem key={vnd.Id} value={vnd.Id}>
                            {vnd.Name} {vnd.City ? `(${vnd.City})` : ''}
                          </MenuItem>
                        ))}
                      </Select>
                    </FormControl>

                    {/* Direct Product Picker */}
                    <Box sx={{ mt: 3, p: 2.5, bgcolor: '#F8FAFC', borderRadius: 2, border: '1px solid #E2E8F0' }}>
                      <Typography variant="subtitle2" sx={{ fontWeight: 700, mb: 1.5, color: '#0F172A' }}>
                        Add Consignment Products
                      </Typography>
                      <Grid container spacing={2} alignItems="center">
                        <Grid item xs={12} sm={7}>
                          <FormControl fullWidth size="small">
                            <InputLabel>Select Product</InputLabel>
                            <Select
                              value={newProdId}
                              label="Select Product"
                              onChange={(e) => setNewProdId(e.target.value)}
                            >
                              {availableProducts.map((p) => (
                                <MenuItem key={p.Id} value={p.Id}>
                                  {p.Name} (₹{Number(p.Cost).toFixed(2)} / {p.Unit})
                                </MenuItem>
                              ))}
                            </Select>
                          </FormControl>
                        </Grid>
                        <Grid item xs={6} sm={3}>
                          <TextField
                            fullWidth
                            size="small"
                            type="number"
                            label="Qty"
                            value={newProdQty}
                            onChange={(e) => setNewProdQty(parseFloat(e.target.value) || 1)}
                          />
                        </Grid>
                        <Grid item xs={6} sm={2}>
                          <Button
                            fullWidth
                            variant="contained"
                            color="primary"
                            startIcon={<AddIcon />}
                            onClick={handleAddDirectItem}
                            disabled={!newProdId}
                            sx={{ height: 40, borderRadius: 1.5 }}
                          >
                            Add
                          </Button>
                        </Grid>
                      </Grid>

                      {inwardItems.length > 0 && (
                        <Box sx={{ mt: 2 }}>
                          <Typography variant="caption" sx={{ fontWeight: 700, color: '#64748B', display: 'block', mb: 1 }}>
                            Products to Inward ({inwardItems.length})
                          </Typography>
                          {inwardItems.map((item, idx) => (
                            <Box key={idx} sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', py: 1, px: 1.5, bgcolor: '#FFF', borderRadius: 1, mb: 1, border: '1px solid #E2E8F0' }}>
                              <Typography variant="body2" sx={{ fontWeight: 600 }}>{item.ProductName}</Typography>
                              <Box sx={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                                <Typography variant="body2" sx={{ fontWeight: 700 }}>{item.ReceivedQty} {item.Unit}</Typography>
                                <Typography variant="body2" sx={{ color: '#64748B' }}>@ ₹{item.Rate}</Typography>
                                <IconButton size="small" onClick={() => handleRemoveItem(idx)} sx={{ color: '#EF4444' }}>
                                  <DeleteIcon sx={{ fontSize: 18 }} />
                                </IconButton>
                              </Box>
                            </Box>
                          ))}
                        </Box>
                      )}
                    </Box>
                  </Box>
                )}

                <Box sx={{ display: 'flex', justifyContent: 'flex-end', mt: 4 }}>
                  <Button
                    variant="contained"
                    color="primary"
                    onClick={handleNext}
                    sx={{ px: 3, py: 1, fontWeight: 700, borderRadius: 2 }}
                  >
                    Verify items
                  </Button>
                </Box>
              </Box>
            )}

            {/* STEP 2: Items Table & Expiry */}
            {activeStep === 1 && (
              <Box sx={{ maxWidth: 960, mx: 'auto' }}>
                <Typography variant="h5" sx={{ fontWeight: 600, color: '#0F172A', mb: 3 }}>
                  Verify quantities and expiry
                </Typography>

                <TableContainer component={Paper} sx={{ mb: 3, borderRadius: 2.5, border: '1px solid #E2E8F0' }}>
                  <Table>
                    <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700, color: '#475569' }}>Product Name</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, color: '#475569' }}>Ordered Qty</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700, color: '#475569' }}>Received Qty *</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700, color: '#475569' }}>Cost Rate (₹)</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700, color: '#475569' }}>Total (₹)</TableCell>
                        <TableCell sx={{ fontWeight: 700, color: '#475569' }}>Batch Expiry Date</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {inwardItems.map((item, idx) => (
                        <TableRow key={idx} hover>
                          <TableCell sx={{ fontWeight: 700, color: '#0F172A' }}>
                            {item.ProductName}
                            <Typography variant="caption" sx={{ color: '#64748B', display: 'block' }}>
                              UoM: {item.Unit || 'PCS'}
                            </Typography>
                          </TableCell>
                          <TableCell align="center" sx={{ color: '#64748B' }}>
                            {item.OrderedQty || item.ReceivedQty} {item.Unit || 'PCS'}
                          </TableCell>
                          <TableCell align="center">
                            <TextField
                              size="small"
                              type="number"
                              inputProps={{ step: 'any', min: '0.01' }}
                              value={item.ReceivedQty}
                              onChange={(e) => {
                                const val = parseFloat(e.target.value) || 0;
                                const updated = [...inwardItems];
                                updated[idx].ReceivedQty = val;
                                setInwardItems(updated);
                              }}
                              sx={{ width: 110 }}
                            />
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 600 }}>
                            ₹{Number(item.Rate || 0).toFixed(2)}
                          </TableCell>
                          <TableCell align="right" sx={{ fontWeight: 600, color: '#0F172A' }}>
                            ₹{(Number(item.Rate || 0) * Number(item.ReceivedQty || 0)).toFixed(2)}
                          </TableCell>
                          <TableCell>
                            {item.TracksExpiry === false ? (
                              <Typography variant="body2" sx={{ color: '#64748B' }}>
                                No expiry
                              </Typography>
                            ) : (
                            <TextField
                              size="small"
                              type="date"
                              value={item.ExpiryDate}
                              onChange={(e) => {
                                const updated = [...inwardItems];
                                updated[idx].ExpiryDate = e.target.value;
                                setInwardItems(updated);
                              }}
                              // Expiry must be after today; the server rejects anything earlier
                              inputProps={{ min: localDateAfterDays(1) }}
                              sx={{ width: 160 }}
                            />
                            )}
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>

                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Button variant="outlined" onClick={() => setActiveStep(0)} sx={{ borderRadius: 2 }}>
                    Back
                  </Button>
                  <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
                    <Typography variant="subtitle1" sx={{ fontWeight: 600 }}>
                      Total Consignment: ₹{inwardItems.reduce((acc, itm) => acc + (Number(itm.Rate || 0) * Number(itm.ReceivedQty || 0)), 0).toFixed(2)}
                    </Typography>
                    <Button
                      variant="contained"
                      color="primary"
                      onClick={handleNext}
                      disabled={submitting}
                      sx={{
                        px: 3,
                        py: 1,
                        fontWeight: 700,
                        borderRadius: 2,
                        bgcolor: '#10B981',
                        '&:hover': { bgcolor: '#059669' }
                      }}
                    >
                      {submitting ? 'Saving…' : 'Confirm inward'}
                    </Button>
                  </Box>
                </Box>
              </Box>
            )}

            {/* STEP 3: Printable Unique Unit Barcode & QR Labels */}
            {activeStep === 2 && generatedInward && (
              <Box sx={{ maxWidth: 1040, mx: 'auto' }}>
                <Box sx={{ p: 3, bgcolor: '#ECFDF5', borderRadius: 2.5, border: '1px solid #A7F3D0', mb: 3 }}>
                  <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 2 }}>
                    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
                      <SuccessIcon sx={{ color: '#059669', fontSize: 44 }} />
                      <Box>
                        <Typography variant="h5" sx={{ fontWeight: 600, color: '#065F46' }}>
                          Inward docket saved
                        </Typography>
                        <Typography variant="body2" sx={{ color: '#047857' }}>
                          Docket ID: <strong>{generatedInward.Id}</strong>. Generated <strong>{allGeneratedUnits.length} unique packet QR codes & barcodes</strong> across {generatedInward.Items?.length || 0} SKU(s).
                        </Typography>
                      </Box>
                    </Box>
                    <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', alignItems: 'center' }}>
                      <FormControl size="small" sx={{ minWidth: 180 }}>
                        <InputLabel id="label-size-select">Label Sticker Size</InputLabel>
                        <Select
                          labelId="label-size-select"
                          value={labelSize}
                          label="Label Sticker Size"
                          onChange={(e) => setLabelSize(e.target.value)}
                          sx={{ height: 40, bgcolor: '#FFFFFF', borderRadius: 2, fontWeight: 700, fontSize: 13 }}
                        >
                          {Object.entries(LABEL_SIZES).map(([key, opt]) => (
                            <MenuItem key={key} value={key} sx={{ fontSize: 13, fontWeight: 600 }}>
                              {opt.name}
                            </MenuItem>
                          ))}
                        </Select>
                      </FormControl>
                      <Button
                        variant="contained"
                        startIcon={<ThermalIcon />}
                        onClick={() => printBarcodeLabels(filteredGeneratedUnits, { layout: 'thermal', storeName: activeStore?.name || 'DailyMart', labelSize })}
                        sx={{
                          bgcolor: '#059669',
                          '&:hover': { bgcolor: '#047857' },
                          fontWeight: 700,
                          px: 2,
                          borderRadius: 2,
                          boxShadow: 'none'
                        }}
                      >
                        Print Thermal Roll
                      </Button>
                      <Button
                        variant="outlined"
                        startIcon={<PrintIcon />}
                        onClick={() => printBarcodeLabels(filteredGeneratedUnits, { layout: 'sheet', storeName: activeStore?.name || 'DailyMart', labelSize })}
                        sx={{
                          borderColor: '#059669',
                          color: '#059669',
                          fontWeight: 700,
                          borderRadius: 2,
                          '&:hover': { bgcolor: '#F0FDF4', borderColor: '#047857' }
                        }}
                      >
                        Print A4 Sheet (PDF)
                      </Button>
                      <Button
                        variant="text"
                        onClick={() => printTestLabel({ layout: 'thermal', storeName: activeStore?.name || 'DailyMart', labelSize })}
                        sx={{
                          color: '#64748B',
                          fontWeight: 600,
                          fontSize: 12,
                          textTransform: 'none',
                          '&:hover': { color: '#0F172A', bgcolor: '#F1F5F9' }
                        }}
                      >
                        Test Alignment
                      </Button>
                    </Box>
                  </Box>
                </Box>

                {/* Filter Chips if multiple SKUs */}
                {generatedInward.Items?.length > 1 && (
                  <Box sx={{ display: 'flex', gap: 1, mb: 2.5, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Typography variant="caption" sx={{ fontWeight: 700, color: '#64748B', mr: 0.5 }}>
                      FILTER PACKETS:
                    </Typography>
                    <Chip
                      label={`All Packets (${allGeneratedUnits.length})`}
                      onClick={() => setSelectedUnitFilter('all')}
                      color={selectedUnitFilter === 'all' ? 'primary' : 'default'}
                      variant={selectedUnitFilter === 'all' ? 'filled' : 'outlined'}
                      sx={{ fontWeight: 700, cursor: 'pointer' }}
                    />
                    {generatedInward.Items.map((itm) => (
                      <Chip
                        key={itm.ProductId}
                        label={`${itm.ProductName} (${itm.UnitBarcodes?.length || itm.ReceivedQty})`}
                        onClick={() => setSelectedUnitFilter(itm.ProductId)}
                        color={selectedUnitFilter === itm.ProductId ? 'primary' : 'default'}
                        variant={selectedUnitFilter === itm.ProductId ? 'filled' : 'outlined'}
                        sx={{ fontWeight: 700, cursor: 'pointer' }}
                      />
                    ))}
                  </Box>
                )}

                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2, flexWrap: 'wrap', gap: 1 }}>
                  <Typography variant="subtitle1" sx={{ fontWeight: 600, color: '#0F172A' }}>
                    Packet labels ({filteredGeneratedUnits.length} of {allGeneratedUnits.length})
                  </Typography>
                  <Typography variant="caption" sx={{ color: '#64748B', fontWeight: 600 }}>
                    Individual serial code &amp; QR label per packet
                  </Typography>
                </Box>

                {/* Barcode Labels Preview Grid */}
                <Grid container spacing={2.5}>
                  {filteredGeneratedUnits.map((unit, idx) => (
                    <Grid item xs={12} sm={6} md={4} key={unit._reactKey || unit.Code || unit.Serial || idx}>
                      <Card sx={{
                        p: 2,
                        border: '1.5px solid #CBD5E1',
                        borderRadius: 2.5,
                        bgcolor: '#FFFFFF',
                        boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        transition: 'border-color 150ms ease-out',
                        '&:hover': { borderColor: '#10B981' }
                      }}>
                        <Box>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 1, borderBottom: '1px solid #F1F5F9', pb: 1 }}>
                            <Typography variant="overline" sx={{ fontWeight: 600, letterSpacing: 1, color: '#475569', fontSize: 10 }}>
                              POS SUPERMARKET
                            </Typography>
                            <Chip
                              label={unit.TotalUnits ? `Packet ${unit.UnitIndex} of ${unit.TotalUnits}` : 'Unit 1'}
                              size="small"
                              sx={{ bgcolor: '#0F172A', color: '#FFF', fontWeight: 600, fontSize: 10, height: 20 }}
                            />
                          </Box>
                          <Typography variant="subtitle2" sx={{ fontWeight: 600, color: '#0F172A', lineHeight: 1.25, mb: 1, minHeight: 34 }}>
                            {unit.ProductName}
                          </Typography>

                          {/* QR Code Scannable */}
                          <Box sx={{ my: 1, display: 'flex', justifyContent: 'center', p: 1, bgcolor: '#F8FAFC', borderRadius: 2 }}>
                            <QRCodeSVG
                              value={unit.Code || unit.Serial || unit.Barcode || 'QR'}
                              size={110}
                              level="M"
                              includeMargin
                            />
                          </Box>

                          <Typography variant="body2" sx={{ fontFamily: 'monospace', fontWeight: 600, letterSpacing: 1.5, color: '#0F172A', textAlign: 'center', mt: 0.5 }}>
                            {unit.Code || unit.Serial}
                          </Typography>
                        </Box>

                        <Box sx={{ mt: 1.5, pt: 1, borderTop: '1px dashed #CBD5E1' }}>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: '#475569', fontWeight: 600, mb: 1 }}>
                            <span>Exp: <strong style={{ color: '#D97706' }}>{unit.ExpiryDate ? String(unit.ExpiryDate).split('T')[0] : 'None'}</strong></span>
                            <span>MRP: <strong style={{ color: '#0F172A' }}>₹{Number(unit.Mrp || 0).toFixed(2)}</strong></span>
                          </Box>
                          <Button
                            fullWidth
                            size="small"
                            variant="outlined"
                            startIcon={<ThermalIcon sx={{ fontSize: 14 }} />}
                            onClick={() => printBarcodeLabels([unit], { layout: 'thermal', storeName: activeStore?.name || 'DailyMart', labelSize })}
                            sx={{
                              textTransform: 'none',
                              fontSize: 11,
                              py: 0.5,
                              borderRadius: 1.5,
                              borderColor: '#E2E8F0',
                              color: '#475569',
                              '&:hover': { borderColor: '#10B981', color: '#10B981', bgcolor: '#F0FDF4' }
                            }}
                          >
                            Print Single Sticker
                          </Button>
                        </Box>
                      </Card>
                    </Grid>
                  ))}
                </Grid>

                <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mt: 4, flexWrap: 'wrap', gap: 2 }}>
                  <Button
                    variant="outlined"
                    onClick={() => {
                      setCurrentTab(1);
                      handleReset();
                    }}
                    sx={{ borderRadius: 2, fontWeight: 600 }}
                  >
                    View in Dockets Registry
                  </Button>
                  <Box sx={{ display: 'flex', gap: 1.5 }}>
                    <Button
                      variant="outlined"
                      startIcon={<ThermalIcon />}
                      onClick={() => printBarcodeLabels(allGeneratedUnits, { layout: 'thermal', storeName: activeStore?.name || 'DailyMart', labelSize })}
                      sx={{
                        borderRadius: 2,
                        fontWeight: 700,
                        borderColor: '#059669',
                        color: '#059669',
                        '&:hover': { bgcolor: '#F0FDF4', borderColor: '#047857' }
                      }}
                    >
                      Thermal Roll ({LABEL_SIZES[labelSize]?.name || labelSize})
                    </Button>
                    <Button
                      variant="contained"
                      startIcon={<PrintIcon />}
                      onClick={() => printBarcodeLabels(allGeneratedUnits, { layout: 'sheet', storeName: activeStore?.name || 'DailyMart', labelSize })}
                      sx={{
                        borderRadius: 2,
                        fontWeight: 700,
                        bgcolor: '#10B981',
                        '&:hover': { bgcolor: '#059669' }
                      }}
                    >
                      Print All {allGeneratedUnits.length} Labels (PDF)
                    </Button>
                    <Button
                      variant="contained"
                      color="primary"
                      onClick={handleReset}
                      sx={{ borderRadius: 2, fontWeight: 700 }}
                    >
                      Process Another Inward
                    </Button>
                  </Box>
                </Box>
              </Box>
            )}
          </Box>
        )}
      </Paper>

      {/* View Inward Docket Dialog */}
      <Dialog
        open={Boolean(viewDocket)}
        onClose={() => {
          setViewDocket(null);
          setDocketViewTab(0);
          setDocketUnitFilter('all');
        }}
        maxWidth="md"
        fullWidth
        PaperProps={{ sx: { borderRadius: 3, p: 1 } }}
      >
        <DialogTitle sx={{ fontWeight: 600, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <Box>
            <Typography variant="h6" sx={{ fontWeight: 600, color: '#0F172A' }}>
              Material Inward Docket: {viewDocket?.Id}
            </Typography>
            <Typography variant="caption" sx={{ color: '#64748B' }}>
              Supplier: <strong>{viewDocket?.VendorName || 'Supplier'}</strong> &bull; Date: {viewDocket?.Date ? new Date(viewDocket.Date).toLocaleString('en-IN') : ''}
            </Typography>
          </Box>
          <IconButton onClick={() => setViewDocket(null)}>
            <CloseIcon />
          </IconButton>
        </DialogTitle>
        <DialogContent dividers>
          {viewDocket && (
            <Box>
              <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 2.5, flexWrap: 'wrap', gap: 1.5 }}>
                <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap' }}>
                  <Chip
                    label={viewDocket.PurchaseOrderId ? `Against PO: ${viewDocket.PurchaseOrderId}` : 'Direct Inward'}
                    size="small"
                    sx={{ bgcolor: viewDocket.PurchaseOrderId ? '#EFF6FF' : '#F1F5F9', color: viewDocket.PurchaseOrderId ? '#2563EB' : '#475569', fontWeight: 700 }}
                  />
                  <Chip
                    label={`SKUs: ${(viewDocket.Items || []).length}`}
                    size="small"
                    sx={{ bgcolor: '#ECFDF5', color: '#059669', fontWeight: 700 }}
                  />
                  <Chip
                    label={`Total Packets: ${allDocketUnits.length}`}
                    size="small"
                    sx={{ bgcolor: '#F0FDF4', color: '#16A34A', fontWeight: 700, border: '1px solid #BBF7D0' }}
                  />
                </Box>
                <Tabs
                  value={docketViewTab}
                  onChange={(_, val) => setDocketViewTab(val)}
                  sx={{ minHeight: 36, '& .MuiTab-root': { minHeight: 36, py: 0.5, textTransform: 'none', fontWeight: 700, fontSize: 13 } }}
                >
                  <Tab label="Consignment SKUs" />
                  <Tab label={`Unit QR Stickers (${allDocketUnits.length})`} />
                </Tabs>
              </Box>

              {docketViewTab === 0 ? (
                <TableContainer sx={{ border: '1px solid #E2E8F0', borderRadius: 2 }}>
                  <Table size="small">
                    <TableHead sx={{ bgcolor: '#F8FAFC' }}>
                      <TableRow>
                        <TableCell sx={{ fontWeight: 700 }}>Barcode / SKU</TableCell>
                        <TableCell sx={{ fontWeight: 700 }}>Product Name</TableCell>
                        <TableCell align="center" sx={{ fontWeight: 700 }}>Received Qty</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>Rate (₹)</TableCell>
                        <TableCell align="right" sx={{ fontWeight: 700 }}>Amount (₹)</TableCell>
                        <TableCell sx={{ fontWeight: 700 }}>Batch Expiry</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(viewDocket.Items || []).map((itm, idx) => (
                        <TableRow key={idx} hover>
                          <TableCell sx={{ fontFamily: 'monospace', fontWeight: 700 }}>
                            {itm.Barcode || itm.ProductId}
                          </TableCell>
                          <TableCell sx={{ fontWeight: 600 }}>{itm.ProductName}</TableCell>
                          <TableCell align="center" sx={{ fontWeight: 700 }}>{itm.ReceivedQty} {itm.Unit || 'PCS'}</TableCell>
                          <TableCell align="right">₹{Number(itm.Rate || 0).toFixed(2)}</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>₹{(Number(itm.Rate || 0) * Number(itm.ReceivedQty || 0)).toFixed(2)}</TableCell>
                          <TableCell sx={{ color: '#D97706', fontWeight: 600 }}>{itm.ExpiryDate || 'No expiry'}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </TableContainer>
              ) : (
                <Box>
                  {/* Filter chips if multiple SKUs */}
                  {viewDocket.Items?.length > 1 && (
                    <Box sx={{ display: 'flex', gap: 1, mb: 2, flexWrap: 'wrap' }}>
                      <Chip
                        label={`All Packets (${allDocketUnits.length})`}
                        size="small"
                        onClick={() => setDocketUnitFilter('all')}
                        color={docketUnitFilter === 'all' ? 'primary' : 'default'}
                        variant={docketUnitFilter === 'all' ? 'filled' : 'outlined'}
                        sx={{ fontWeight: 700, cursor: 'pointer' }}
                      />
                      {viewDocket.Items.map((itm) => (
                        <Chip
                          key={itm.ProductId}
                          size="small"
                          label={`${itm.ProductName} (${itm.UnitBarcodes?.length || itm.ReceivedQty})`}
                          onClick={() => setDocketUnitFilter(itm.ProductId)}
                          color={docketUnitFilter === itm.ProductId ? 'primary' : 'default'}
                          variant={docketUnitFilter === itm.ProductId ? 'filled' : 'outlined'}
                          sx={{ fontWeight: 700, cursor: 'pointer' }}
                        />
                      ))}
                    </Box>
                  )}

                  <Grid container spacing={2}>
                    {filteredDocketUnits.map((unit, idx) => (
                      <Grid item xs={12} sm={6} md={4} key={unit._reactKey || unit.Code || unit.Serial || idx}>
                        <Card sx={{ p: 1.5, border: '1px solid #E2E8F0', borderRadius: 2, textAlign: 'center' }}>
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', mb: 0.5 }}>
                            <Typography variant="caption" sx={{ fontWeight: 600, color: '#64748B' }}>DailyMart</Typography>
                            <Chip label={unit.TotalUnits ? `Pkt ${unit.UnitIndex || 1}/${unit.TotalUnits}` : 'Unit 1'} size="small" sx={{ height: 18, fontSize: 9.5, fontWeight: 600 }} />
                          </Box>
                          <Typography variant="body2" sx={{ fontWeight: 700, noWrap: true, mb: 1 }}>{unit.ProductName}</Typography>
                          <Box sx={{ display: 'flex', justifyContent: 'center', my: 1 }}>
                            <QRCodeSVG value={unit.Code || unit.QrPayload || unit.Serial || 'QR'} size={90} level="M" />
                          </Box>
                          <Typography variant="caption" sx={{ fontFamily: 'monospace', fontWeight: 600, display: 'block' }}>
                            {unit.Code || unit.Serial}
                          </Typography>
                          <Divider sx={{ my: 1 }} />
                          <Box sx={{ display: 'flex', justifyContent: 'space-between', fontSize: 10.5, color: '#475569' }}>
                            <span>Exp: {unit.ExpiryDate ? String(unit.ExpiryDate).split('T')[0] : 'None'}</span>
                            <span>MRP: ₹{Number(unit.Mrp || 0).toFixed(2)}</span>
                          </Box>
                        </Card>
                      </Grid>
                    ))}
                  </Grid>
                </Box>
              )}
            </Box>
          )}
        </DialogContent>
        <DialogActions sx={{ p: 2, display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: 1 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
            <FormControl size="small" sx={{ minWidth: 160 }}>
              <InputLabel id="docket-label-size">Sticker Size</InputLabel>
              <Select
                labelId="docket-label-size"
                value={labelSize}
                label="Sticker Size"
                onChange={(e) => setLabelSize(e.target.value)}
                sx={{ height: 38, fontSize: 12.5, fontWeight: 700 }}
              >
                {Object.entries(LABEL_SIZES).map(([key, opt]) => (
                  <MenuItem key={key} value={key} sx={{ fontSize: 12.5 }}>
                    {opt.name}
                  </MenuItem>
                ))}
              </Select>
            </FormControl>
            <Button
              size="small"
              variant="text"
              onClick={() => printTestLabel({ layout: 'thermal', storeName: activeStore?.name || 'DailyMart', labelSize })}
              sx={{ textTransform: 'none', fontSize: 12, color: '#64748B' }}
            >
              Test Alignment
            </Button>
          </Box>
          <Box sx={{ display: 'flex', gap: 1 }}>
            <Button onClick={() => setViewDocket(null)} sx={{ color: '#64748B' }}>
              Close
            </Button>
            <Button
              variant="outlined"
              startIcon={<ThermalIcon />}
              onClick={() => {
                if (allDocketUnits.length > 0) printBarcodeLabels(allDocketUnits, { layout: 'thermal', storeName: activeStore?.name || 'DailyMart', labelSize });
              }}
              sx={{ fontWeight: 700, borderRadius: 2 }}
            >
              Print Thermal Stickers ({allDocketUnits.length})
            </Button>
            <Button
              variant="contained"
              color="primary"
              startIcon={<PrintIcon />}
              onClick={() => {
                if (allDocketUnits.length > 0) printBarcodeLabels(allDocketUnits, { layout: 'sheet', storeName: activeStore?.name || 'DailyMart', labelSize });
              }}
              sx={{ fontWeight: 700, px: 2.5, borderRadius: 2, bgcolor: '#10B981', '&:hover': { bgcolor: '#059669' } }}
            >
              Print A4 Sheet
            </Button>
          </Box>
        </DialogActions>
      </Dialog>

      {/* Toast Alert */}
      <Snackbar
        open={toast.open}
        autoHideDuration={3500}
        onClose={() => setToast({ ...toast, open: false })}
        anchorOrigin={{ vertical: 'bottom', horizontal: 'left' }}
      >
        <Alert severity={toast.severity} onClose={() => setToast({ ...toast, open: false })} sx={{ borderRadius: 2 }}>
          {toast.message}
        </Alert>
      </Snackbar>
    </Box>
  );
}
