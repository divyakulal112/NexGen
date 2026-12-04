import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import ProtectedRoute from './components/ProtectedRoute.jsx';
import { AuthProvider } from './context/AuthContext.jsx';
import { ROLES } from './lib/constants.js';
import DemoGuidePage from './pages/DemoGuidePage.jsx';
import LandingPage from './pages/LandingPage.jsx';
import LoginPage from './pages/LoginPage.jsx';
import RegisterPage from './pages/RegisterPage.jsx';
import AdminDashboardPage from './pages/admin/AdminDashboardPage.jsx';
import CitizenComplaintDetailPage from './pages/citizen/CitizenComplaintDetailPage.jsx';
import CitizenDashboardPage from './pages/citizen/CitizenDashboardPage.jsx';
import CitizenHistoryPage from './pages/citizen/CitizenHistoryPage.jsx';
import SubmitComplaintPage from './pages/citizen/SubmitComplaintPage.jsx';
import OfficerCasePage from './pages/officer/OfficerCasePage.jsx';
import OfficerDashboardPage from './pages/officer/OfficerDashboardPage.jsx';

export default function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<LandingPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/demo" element={<DemoGuidePage />} />

          {/* Citizen Portal */}
          <Route
            path="/citizen"
            element={
              <ProtectedRoute allowedRoles={[ROLES.CITIZEN, ROLES.ADMIN]}>
                <CitizenDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/citizen/submit"
            element={
              <ProtectedRoute allowedRoles={[ROLES.CITIZEN, ROLES.ADMIN]}>
                <SubmitComplaintPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/citizen/history"
            element={
              <ProtectedRoute allowedRoles={[ROLES.CITIZEN, ROLES.ADMIN]}>
                <CitizenHistoryPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/citizen/complaints/:id"
            element={
              <ProtectedRoute allowedRoles={[ROLES.CITIZEN, ROLES.ADMIN]}>
                <CitizenComplaintDetailPage />
              </ProtectedRoute>
            }
          />

          {/* Officer Portal */}
          <Route
            path="/officer"
            element={
              <ProtectedRoute allowedRoles={[ROLES.OFFICER, ROLES.ADMIN]}>
                <OfficerDashboardPage />
              </ProtectedRoute>
            }
          />
          <Route
            path="/officer/cases/:id"
            element={
              <ProtectedRoute allowedRoles={[ROLES.OFFICER, ROLES.ADMIN]}>
                <OfficerCasePage />
              </ProtectedRoute>
            }
          />

          {/* Admin Portal */}
          <Route
            path="/admin"
            element={
              <ProtectedRoute allowedRoles={[ROLES.ADMIN]}>
                <AdminDashboardPage />
              </ProtectedRoute>
            }
          />

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}
