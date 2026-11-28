import React, { useState, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useSelector } from 'react-redux';
import {
  Dialog,
  DialogContent,
  TextField,
  InputAdornment,
  Box,
  Typography,
  Chip,
  List,
  ListItem,
  ListItemButton,
  ListItemIcon,
  ListItemText,
  Divider,
  Paper
} from '@mui/material';
import {
  Search as SearchIcon,
  PointOfSale as PosIcon,
  Dashboard as DashboardIcon,
  ReceiptLong as InvoiceIcon,
  Inventory2 as ProductIcon,
  QrCodeScanner as InwardIcon,
  Description as PoIcon,
  Undo as ReturnIcon,
  LocalShipping as VendorIcon,
  People as CustomerIcon,
  BarChart as ReportIcon,
  Settings as SettingsIcon,
  ManageAccounts as UserIcon,
  AddCircleOutline as AddIcon,
  FlashOn as ActionIcon,
  ArrowForward as ArrowIcon,
  KeyboardReturn as EnterIcon
} from '@mui/icons-material';

export default function CommandPaletteDialog({ open, onClose }) {
  const navigate = useNavigate();
  const { user } = useSelector(state => state.auth);
  const currentRole = user?.role || 'Cashier';

  const [search, setSearch] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const listRef = useRef(null);

  const allItems = [
    // --- QUICK ACTIONS ---
    {
      id: 'act-pos',
      title: 'New POS Bill / Counter Sale',
      category: 'Quick Actions',
      keywords: 'bill sale counter checkout pos',
      icon: <ActionIcon sx={{ color: '#2563EB' }} />,
      shortcut: 'F2',
      roles: ['Admin', 'Store Manager', 'Cashier'],
      action: () => navigate('/apps/bucket')
    },
    {
      id: 'act-inward',
      title: 'New Material Inward (GRN & QR Labels)',
      category: 'Quick Actions',
      keywords: 'grn inward stock receive qr labels batch',
      icon: <ActionIcon sx={{ color: '#2563EB' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/materialInward')
    },
    {
      id: 'act-po',
      title: 'Create Purchase Order (PO)',
      category: 'Quick Actions',
      keywords: 'purchase order po vendor buy',
      icon: <ActionIcon sx={{ color: '#2563EB' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/purchaseOrder')
    },
    {
      id: 'act-product',
      title: 'Add New Product to Catalog',
      category: 'Quick Actions',
      keywords: 'add new product item sku barcode catalog',
      icon: <AddIcon sx={{ color: '#059669' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/product')
    },
    {
      id: 'act-customer',
      title: 'Register New Customer',
      category: 'Quick Actions',
      keywords: 'customer client phone gstin add register',
      icon: <AddIcon sx={{ color: '#059669' }} />,
      roles: ['Admin', 'Store Manager', 'Cashier'],
      action: () => navigate('/apps/customer')
    },
    {
      id: 'act-vendor',
      title: 'Register New Vendor / Supplier',
      category: 'Quick Actions',
      keywords: 'vendor supplier distributor contact add',
      icon: <AddIcon sx={{ color: '#059669' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/vendor')
    },

    // --- NAVIGATION ---
    {
      id: 'nav-pos',
      title: 'POS Terminal',
      category: 'Navigation',
      keywords: 'pos terminal billing counter scanner',
      icon: <PosIcon sx={{ color: '#3B5BDB' }} />,
      shortcut: 'F2',
      roles: ['Admin', 'Store Manager', 'Cashier'],
      action: () => navigate('/apps/bucket')
    },
    {
      id: 'nav-dashboard',
      title: 'Executive Dashboard',
      category: 'Navigation',
      keywords: 'dashboard home kpi telemetry analytics',
      icon: <DashboardIcon sx={{ color: '#6366F1' }} />,
      roles: ['Admin', 'Store Manager'],
      action: () => navigate('/dashboard')
    },
    {
      id: 'nav-invoices',
      title: 'Invoices & Billing History',
      category: 'Navigation',
      keywords: 'invoices history sales receipts returns reprint',
      icon: <InvoiceIcon sx={{ color: '#0284C7' }} />,
      roles: ['Admin', 'Store Manager', 'Cashier'],
      action: () => navigate('/apps/invoice')
    },
    {
      id: 'nav-products',
      title: 'Product Catalog & Inventory',
      category: 'Navigation',
      keywords: 'products items stock catalog inventory uom',
      icon: <ProductIcon sx={{ color: '#D97706' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/product')
    },
    {
      id: 'nav-inward',
      title: 'Material Inward & GRN',
      category: 'Navigation',
      keywords: 'material inward grn batch expiry qr label',
      icon: <InwardIcon sx={{ color: '#059669' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/materialInward')
    },
    {
      id: 'nav-po',
      title: 'Purchase Orders',
      category: 'Navigation',
      keywords: 'po purchase orders procurement vendors',
      icon: <PoIcon sx={{ color: '#7C3AED' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/purchaseOrder')
    },
    {
      id: 'nav-returns',
      title: 'Material Returns (RTV)',
      category: 'Navigation',
      keywords: 'returns rtv vendor damaged refund',
      icon: <ReturnIcon sx={{ color: '#DC2626' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/returns')
    },
    {
      id: 'nav-customers',
      title: 'Customers Directory',
      category: 'Navigation',
      keywords: 'customers directory clients mobile loyalty',
      icon: <CustomerIcon sx={{ color: '#2563EB' }} />,
      roles: ['Admin', 'Store Manager', 'Cashier'],
      action: () => navigate('/apps/customer')
    },
    {
      id: 'nav-vendors',
      title: 'Vendors Directory',
      category: 'Navigation',
      keywords: 'vendors suppliers directory gstin phone',
      icon: <VendorIcon sx={{ color: '#4B5563' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/vendor')
    },
    {
      id: 'nav-reports',
      title: 'Financial & Sales Reports',
      category: 'Navigation',
      keywords: 'reports sales tax profit gst eod analytics',
      icon: <ReportIcon sx={{ color: '#0D9488' }} />,
      roles: ['Admin', 'Store Manager', 'Inventory', 'Inventory Manager'],
      action: () => navigate('/apps/reports')
    },
    {
      id: 'nav-settings',
      title: 'Store Settings & Tax Slabs',
      category: 'Navigation',
      keywords: 'settings outlets tax gst printers thermal config',
      icon: <SettingsIcon sx={{ color: '#475569' }} />,
      roles: ['Admin', 'Store Manager'],
      action: () => navigate('/apps/settings')
    },
    {
      id: 'nav-users',
      title: 'User Management & Roles',
      category: 'Navigation',
      keywords: 'users accounts cashier manager permissions password',
      icon: <UserIcon sx={{ color: '#64748B' }} />,
      roles: ['Admin', 'Store Manager'],
      action: () => navigate('/apps/users')
    }
  ];

  // Filter items by role and search query
  const query = search.trim().toLowerCase();
  const filteredItems = allItems.filter(item => {
    const hasRole = !user || item.roles.includes(currentRole);
    if (!hasRole) return false;
    if (!query) return true;
    return (
      item.title.toLowerCase().includes(query) ||
      item.category.toLowerCase().includes(query) ||
      item.keywords.toLowerCase().includes(query)
    );
  });

  // Reset index when search changes
  useEffect(() => {
    setSelectedIndex(0);
  }, [search]);

  // Handle keyboard navigation
  const handleKeyDown = (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex(prev => (prev < filteredItems.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex(prev => (prev > 0 ? prev - 1 : filteredItems.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredItems[selectedIndex]) {
        executeItem(filteredItems[selectedIndex]);
      }
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  const executeItem = (item) => {
    onClose();
    item.action();
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      maxWidth="sm"
      fullWidth
      PaperProps={{
        sx: {
          borderRadius: 3,
          boxShadow: '0 1px 2px rgba(0, 0, 0, 0.05)',
          overflow: 'hidden',
          border: '1px solid #E2E8F0',
          top: { xs: 20, md: -100 }
        }
      }}
    >
      <Box sx={{ p: 2, pb: 1, borderBottom: '1px solid #F1F5F9', bgcolor: '#FFFFFF' }}>
        <TextField
          autoFocus
          fullWidth
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder="Type a command or search (e.g. pos, inward, invoice, report)..."
          InputProps={{
            startAdornment: (
              <InputAdornment position="start">
                <SearchIcon sx={{ color: '#3B5BDB', fontSize: 24, mr: 0.5 }} />
              </InputAdornment>
            ),
            endAdornment: (
              <InputAdornment position="end">
                <Chip
                  label="ESC"
                  size="small"
                  onClick={onClose}
                  sx={{
                    height: 20,
                    fontSize: 10,
                    fontWeight: 700,
                    bgcolor: '#F1F5F9',
                    color: '#64748B',
                    cursor: 'pointer'
                  }}
                />
              </InputAdornment>
            )
          }}
          sx={{
            '& .MuiOutlinedInput-root': {
              borderRadius: 2,
              bgcolor: '#F8FAFC',
              fontSize: '1rem',
              fontWeight: 500
            }
          }}
        />
      </Box>

      <DialogContent sx={{ p: 1, maxHeight: 420, minHeight: 180, bgcolor: '#FFFFFF' }}>
        {filteredItems.length === 0 ? (
          <Box sx={{ py: 6, textAlign: 'center', color: '#94A3B8' }}>
            <Typography variant="body1" sx={{ fontWeight: 600 }}>
              No commands or pages found for "{search}"
            </Typography>
            <Typography variant="caption" sx={{ mt: 0.5, display: 'block' }}>
              Try searching for "POS", "Inward", "Sale", "Invoice", "Product", or "Settings".
            </Typography>
          </Box>
        ) : (
          <List ref={listRef} dense sx={{ py: 0 }}>
            {filteredItems.map((item, idx) => {
              const isSelected = idx === selectedIndex;
              const isFirstOfCategory = idx === 0 || filteredItems[idx - 1].category !== item.category;

              return (
                <React.Fragment key={item.id}>
                  {isFirstOfCategory && (
                    <Box sx={{ px: 2, pt: idx === 0 ? 0.5 : 1.5, pb: 0.5 }}>
                      <Typography
                        variant="caption"
                        sx={{
                          fontWeight: 600,
                          fontSize: 10,
                          letterSpacing: '0.06em',
                          textTransform: 'uppercase',
                          color: '#94A3B8'
                        }}
                      >
                        {item.category}
                      </Typography>
                    </Box>
                  )}
                  <ListItem disablePadding sx={{ mb: 0.5 }}>
                    <ListItemButton
                      selected={isSelected}
                      onClick={() => executeItem(item)}
                      onMouseEnter={() => setSelectedIndex(idx)}
                      sx={{
                        borderRadius: 2,
                        py: 1,
                        px: 1.5,
                        transition: 'background-color 150ms ease-out, color 150ms ease-out',
                        '&.Mui-selected': {
                          bgcolor: '#EFF6FF',
                          color: '#1D4ED8',
                          '&:hover': { bgcolor: '#DBEAFE' }
                        }
                      }}
                    >
                      <ListItemIcon sx={{ minWidth: 36 }}>
                        {item.icon}
                      </ListItemIcon>
                      <ListItemText
                        primary={item.title}
                        primaryTypographyProps={{
                          fontSize: '0.9rem',
                          fontWeight: isSelected ? 600 : 500,
                          color: isSelected ? '#1E40AF' : '#1E293B'
                        }}
                      />
                      <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>
                        {item.shortcut && (
                          <Chip
                            label={item.shortcut}
                            size="small"
                            sx={{
                              height: 18,
                              fontSize: 10,
                              fontWeight: 600,
                              bgcolor: isSelected ? '#BFDBFE' : '#F1F5F9',
                              color: isSelected ? '#1D4ED8' : '#64748B'
                            }}
                          />
                        )}
                        {isSelected && (
                          <EnterIcon sx={{ fontSize: 16, color: '#2563EB' }} />
                        )}
                      </Box>
                    </ListItemButton>
                  </ListItem>
                </React.Fragment>
              );
            })}
          </List>
        )}
      </DialogContent>

      <Box
        sx={{
          p: 1.5,
          px: 2,
          bgcolor: '#F8FAFC',
          borderTop: '1px solid #F1F5F9',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          color: '#64748B',
          fontSize: 11
        }}
      >
        <Box sx={{ display: 'flex', gap: 2, alignItems: 'center' }}>
          <span>Navigation: <strong>↑ ↓</strong></span>
          <span>Select: <strong>↵ Enter</strong></span>
          <span>Close: <strong>Esc</strong></span>
        </Box>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5 }}>
          <span>Active Role:</span>
          <Chip label={currentRole} size="small" sx={{ height: 16, fontSize: 9, fontWeight: 700, bgcolor: '#EEF2FF', color: '#3B5BDB' }} />
        </Box>
      </Box>
    </Dialog>
  );
}
