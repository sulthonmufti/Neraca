import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useAuthStore } from './stores/authStore';
import { LoginPage } from './features/auth/LoginPage';
import { MainLayout } from './components/layout/MainLayout';
import { OverviewPage } from './features/dashboard/OverviewPage';
import { ShiftPage } from './features/shift/ShiftPage';
import { PosPage } from './features/pos/PosPage';
import { CatalogPage } from './features/catalog/CatalogPage';
import { InventoryPage } from './features/inventory/InventoryPage';
import { MemberPage } from './features/member/MemberPage';
import { ReportPage } from './features/report/ReportPage';
import { SettingsPage } from './features/settings/SettingsPage';
import { CafeModifierPage } from './features/cafe/CafeModifierPage';

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
});

function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const token = useAuthStore((s) => s.token);
  if (!token) {
    return <Navigate to="/login" replace />;
  }
  return <>{children}</>;
}

function DefaultHomeRedirect() {
  const hasPermission = useAuthStore((s) => s.hasPermission);
  return <Navigate to={hasPermission('report.view') ? '/overview' : '/pos'} replace />;
}

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <Routes>
          <Route path="/login" element={<LoginPage />} />

          <Route
            path="/"
            element={
              <ProtectedRoute>
                <MainLayout />
              </ProtectedRoute>
            }
          >
            <Route index element={<DefaultHomeRedirect />} />
            <Route path="overview" element={<OverviewPage />} />
            <Route path="pos" element={<PosPage />} />
            <Route path="shift" element={<ShiftPage />} />
            <Route path="catalog" element={<CatalogPage />} />
            <Route path="inventory" element={<InventoryPage />} />
            <Route path="members" element={<MemberPage />} />
            <Route path="reports" element={<ReportPage />} />
            <Route path="cafe" element={<CafeModifierPage />} />
            <Route path="settings" element={<SettingsPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </QueryClientProvider>
  );
}