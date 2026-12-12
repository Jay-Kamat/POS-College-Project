import React, { Suspense, lazy } from 'react';
import { BrowserRouter, Routes, Route, Navigate, useLocation } from 'react-router-dom';
import { useSelector } from 'react-redux';
import { Box, CircularProgress } from '@mui/material';
import MainLayout from './components/layout/MainLayout';
import Login from './pages/auth/Login';
import AppErrorBoundary from './components/common/AppErrorBoundary';
import { getToken } from './_api/apiClient';

// Each screen is its own chunk, so the login page does not download the whole app
const Dashboard = lazy(() => import('./pages/apps/dashboard/Dashboard'));
const PosTerminal = lazy(() => import('./pages/apps/bucket/PosTerminal'));
const InvoiceList = lazy(() => import('./pages/apps/invoice/InvoiceList'));
const InvoiceDetail = lazy(() => import('./pages/apps/invoice/InvoiceDetail'));
const ProductList = lazy(() => import('./pages/apps/product/ProductList'));
const MaterialInward = lazy(() => import('./pages/apps/materialInward/MaterialInward'));
const PurchaseOrderList = lazy(() => import('./pages/apps/purchaseOrder/PurchaseOrderList'));
const MaterialReturnList = lazy(() => import('./pages/apps/returns/MaterialReturnList'));
const VendorList = lazy(() => import('./pages/apps/vendor/VendorList'));
const CustomerList = lazy(() => import('./pages/apps/customer/CustomerList'));
const ReportsHub = lazy(() => import('./pages/apps/reports/ReportsHub'));
const DailySalesReport = lazy(() => import('./pages/apps/reports/DailySalesReport'));
const VendorWiseSalesReport = lazy(() => import('./pages/apps/reports/VendorWiseSalesReport'));
const VendorWiseExpiredStockReport = lazy(() => import('./pages/apps/reports/VendorWiseExpiredStockReport'));
const SettingsPage = lazy(() => import('./pages/apps/settings/SettingsPage'));
const UserManagement = lazy(() => import('./pages/apps/users/UserManagement'));
const Forbidden403 = lazy(() => import('./pages/maintenance/Forbidden403'));
const NotFound404 = lazy(() => import('./pages/maintenance/NotFound404'));

function PageLoader() {
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '40vh' }}>
      <CircularProgress size={32} />
    </Box>
  );
}

function ProtectedRoute({ children }) {
  const { isAuthenticated } = useSelector((state) => state.auth);
  const location = useLocation();
  const token = getToken();

  if (!isAuthenticated && !token) {
    return <Navigate to="/login" state={{ from: location }} replace />;
  }

  return children;
}

function RoleRoute({ allowedRoles, children }) {
  const { user } = useSelector((state) => state.auth);
  const currentRole = user?.role || 'Cashier';

  if (!allowedRoles.includes(currentRole)) {
    return <Navigate to="/403" replace />;
  }

  return children;
}

function RootIndexRedirect() {
  const { user } = useSelector((state) => state.auth);
  const role = user?.role || 'Cashier';

  if (role === 'Cashier') {
    return <Navigate to="/apps/bucket" replace />;
  }
  if (role === 'Inventory' || role === 'Inventory Manager') {
    return <Navigate to="/apps/materialInward" replace />;
  }
  return <Navigate to="/dashboard" replace />;
}

export default function App() {
  return (
    <BrowserRouter>
      <AppErrorBoundary>
      <Suspense fallback={<PageLoader />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        
        <Route
          path="/"
          element={
            <ProtectedRoute>
              <MainLayout />
            </ProtectedRoute>
          }
        >
          <Route index element={<RootIndexRedirect />} />
          <Route
            path="dashboard"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager']}>
                <Dashboard />
              </RoleRoute>
            }
          />
          <Route
            path="apps/bucket"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Cashier']}>
                <PosTerminal />
              </RoleRoute>
            }
          />
          <Route
            path="apps/invoice"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Cashier']}>
                <InvoiceList />
              </RoleRoute>
            }
          />
          <Route
            path="apps/invoice/:id"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Cashier']}>
                <InvoiceDetail />
              </RoleRoute>
            }
          />
          <Route
            path="apps/product"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <ProductList />
              </RoleRoute>
            }
          />
          <Route
            path="apps/materialInward"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <MaterialInward />
              </RoleRoute>
            }
          />
          <Route
            path="apps/purchaseOrder"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <PurchaseOrderList />
              </RoleRoute>
            }
          />
          <Route
            path="apps/returns"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <MaterialReturnList />
              </RoleRoute>
            }
          />
          <Route
            path="apps/vendor"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <VendorList />
              </RoleRoute>
            }
          />
          <Route
            path="apps/customer"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Cashier']}>
                <CustomerList />
              </RoleRoute>
            }
          />
          <Route
            path="apps/reports"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <ReportsHub />
              </RoleRoute>
            }
          />
          <Route
            path="apps/dailySales"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <DailySalesReport />
              </RoleRoute>
            }
          />
          <Route
            path="apps/vendorWiseSale"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <VendorWiseSalesReport />
              </RoleRoute>
            }
          />
          <Route
            path="apps/vendorWiseExpiredStock"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager', 'Inventory', 'Inventory Manager']}>
                <VendorWiseExpiredStockReport />
              </RoleRoute>
            }
          />
          <Route
            path="apps/settings"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager']}>
                <SettingsPage />
              </RoleRoute>
            }
          />
          <Route
            path="apps/users"
            element={
              <RoleRoute allowedRoles={['Admin', 'Store Manager']}>
                <UserManagement />
              </RoleRoute>
            }
          />
          <Route path="403" element={<Forbidden403 />} />
          <Route path="*" element={<NotFound404 />} />
        </Route>
      </Routes>
      </Suspense>
      </AppErrorBoundary>
    </BrowserRouter>
  );
}
