import { useEffect, useState } from 'react';
import { Navigate, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import MainLayout from './components/MainLayout';
import PortalLayout from './components/PortalLayout';
import ResearcherPortalLayout from './components/ResearcherPortalLayout';
import About from './pages/About';
import AuthPages from './pages/AuthPages';
import Contact from './pages/Contact';
import Documents from './pages/Documents';
import { FeaturesPage, HowItWorksPage } from './pages/PublicPages';
import Home from './pages/Home';
import ImageAnalysis from './pages/ImageAnalysis';
import MedicalLibrary from './pages/MedicalLibrary';
import ModelInsights from './pages/ModelInsights';
import NotFound from './pages/NotFound';
import PortalPage from './pages/PortalPages';
import ResearchDeidentificationReviewPage from './pages/ResearchDeidentificationReviewPage';
import RoleAccessRequestsPage from './pages/RoleAccessRequestsPage';
import {
  CaseDetailPage,
  CaseExplorerPage,
  MRIComparisonPage,
  ResearchAnalyticsPage,
  ResearchDashboardPage,
  ResearchDatasetPage,
  ResearchProfilePage,
  ResearchReportsPage,
  ResearchSettingsPage,
  SavedCasesPage,
  SimilarCasesPage,
} from './pages/ResearcherPages';
import ReportExplainer from './pages/ReportExplainer';
import { apiRequest, clearAuthSession } from './lib/api';
import './App.css';

function ProtectedPortal({ role }) {
  const location = useLocation();
  const [expired, setExpired] = useState(false);
  const [sessionState, setSessionState] = useState({
    role: null,
    session: null,
    loading: true,
    error: '',
  });
  const currentSessionState = sessionState.role === role;
  const session = currentSessionState ? sessionState.session : null;
  const loading = !currentSessionState || sessionState.loading;
  const authError = currentSessionState ? sessionState.error : '';

  useEffect(() => {
    let active = true;
    const handleExpired = () => {
      clearAuthSession();
      setExpired(true);
    };
    window.addEventListener('medvision:session-expired', handleExpired);

    if (!sessionStorage.getItem('medvision_token')) {
      return () => window.removeEventListener('medvision:session-expired', handleExpired);
    }

    apiRequest('/auth/session')
      .then((result) => {
        if (!['patient', 'researcher'].includes(result.active_portal)
          || !Array.isArray(result.authorized_roles)
          || !result.authorized_roles.includes(result.active_portal)) {
          throw new Error('The server returned an invalid account session.');
        }
        if (active) {
          setSessionState({ role, session: result, loading: false, error: '' });
          sessionStorage.setItem('medvision_active_portal', result.active_portal);
          sessionStorage.setItem('medvision_authorized_roles', JSON.stringify(result.authorized_roles));
          sessionStorage.setItem('medvision_role', result.active_portal);
        }
      })
      .catch((error) => {
        if (active) {
          setSessionState({ role, session: null, loading: false, error: error.message });
        }
      });

    return () => {
      active = false;
      window.removeEventListener('medvision:session-expired', handleExpired);
    };
  }, [role]);

  if (!sessionStorage.getItem('medvision_token') || expired) {
    return (
      <Navigate
        to={`/login?role=${role}`}
        replace
        state={{ from: location.pathname, loginError: authError }}
      />
    );
  }

  if (loading) {
    return <main className="portal-session-check" role="status">Verifying account access…</main>;
  }

  if (!session) {
    return (
      <Navigate
        to={`/login?role=${role}`}
        replace
        state={{ from: location.pathname, loginError: authError }}
      />
    );
  }

  if (!session.authorized_roles.includes(role)) {
    return <Navigate to={`/login?role=${role}`} replace state={{ accessDenied: role }} />;
  }

  if (session.active_portal !== role) {
    return <Navigate to={`/${session.active_portal}/dashboard`} replace />;
  }

  return role === 'researcher'
    ? <ResearcherPortalLayout isAdmin={session.is_admin === true} />
    : <PortalLayout role="patient" isAdmin={session.is_admin === true} />;
}

export default function App() {
  return (
    <Routes>
      <Route element={<MainLayout><Outlet /></MainLayout>}>
        <Route path="/" element={<Home />} />
        <Route path="/features" element={<FeaturesPage />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/login" element={<AuthPages mode="login" />} />
        <Route path="/register" element={<AuthPages mode="register" />} />
        <Route path="/image-analysis" element={<ImageAnalysis />} />
        <Route path="/report-explainer" element={<ReportExplainer />} />
        <Route path="/documents" element={<Documents />} />
        <Route path="/model-insights" element={<ModelInsights />} />
        <Route path="/medical-library" element={<MedicalLibrary />} />
        <Route path="/about" element={<About />} />
        <Route path="/contact" element={<Contact />} />
        <Route path="*" element={<NotFound />} />
      </Route>
      <Route path="/patient" element={<ProtectedPortal role="patient" />}>
        <Route index element={<PortalPage role="patient" pageId="dashboard" />} />
        <Route path="dashboard" element={<PortalPage role="patient" pageId="dashboard" />} />
        <Route path="upload-mri" element={<ImageAnalysis />} />
        <Route path="image-analysis" element={<ImageAnalysis />} />
        <Route path="analysis-results" element={<PortalPage role="patient" pageId="analysis-results" />} />
        <Route path="analysis-results/:analysisId" element={<PortalPage role="patient" pageId="analysis-results" />} />
        <Route path="analysis-history" element={<PortalPage role="patient" pageId="analysis-history" />} />
        <Route path="previous-reports" element={<PortalPage role="patient" pageId="previous-reports" />} />
        <Route path="research-consent" element={<PortalPage role="patient" pageId="research-consent" />} />
        <Route path="profile" element={<PortalPage role="patient" pageId="profile" />} />
        <Route path="settings" element={<PortalPage role="patient" pageId="settings" />} />
        <Route path="role-access-requests" element={<RoleAccessRequestsPage />} />
        <Route path="research-review" element={<ResearchDeidentificationReviewPage />} />
        <Route path="*" element={<PortalPage role="patient" pageId="not-found" />} />
      </Route>
      <Route path="/researcher" element={<ProtectedPortal role="researcher" />}>
        <Route index element={<Navigate to="/researcher/dashboard" replace />} />
        <Route path="dashboard" element={<ResearchDashboardPage />} />
        <Route path="dataset" element={<ResearchDatasetPage />} />
        <Route path="case-explorer" element={<CaseExplorerPage />} />
        <Route path="cases/:caseId" element={<CaseDetailPage />} />
        <Route path="similar-cases" element={<SimilarCasesPage />} />
        <Route path="mri-comparison" element={<MRIComparisonPage />} />
        <Route path="analytics" element={<ResearchAnalyticsPage />} />
        <Route path="saved-cases" element={<SavedCasesPage />} />
        <Route path="reports" element={<ResearchReportsPage />} />
        <Route path="profile" element={<ResearchProfilePage />} />
        <Route path="settings" element={<ResearchSettingsPage />} />
        <Route path="role-access-requests" element={<RoleAccessRequestsPage />} />
        <Route path="research-review" element={<ResearchDeidentificationReviewPage />} />
        <Route path="overview" element={<Navigate to="/researcher/dashboard" replace />} />
        <Route path="approved-dataset" element={<Navigate to="/researcher/dataset" replace />} />
        <Route path="research-analytics" element={<Navigate to="/researcher/analytics" replace />} />
        <Route path="*" element={<Navigate to="/researcher/dashboard" replace />} />
      </Route>
    </Routes>
  );
}
