import {
  Activity,
  BarChart3,
  Bookmark,
  Brain,
  ChartNoAxesCombined,
  ChevronDown,
  CircleHelp,
  FileClock,
  FileImage,
  FileText,
  FolderSearch,
  HeartHandshake,
  LayoutDashboard,
  LogOut,
  Menu,
  Microscope,
  ScanLine,
  Search,
  Settings,
  ShieldCheck,
  UserRound,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { apiRequest, clearAuthSession } from '../lib/api';
import AuthenticatedImage from './AuthenticatedImage';
import './Portal.css';

const portalNavigation = {
  patient: [
    { group: 'WORKSPACE', items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'upload-mri', label: 'Upload MRI', icon: FileImage },
      { id: 'image-analysis', label: 'Image analysis', icon: ScanLine },
      { id: 'analysis-results', label: 'Analysis results', icon: Brain },
      { id: 'analysis-history', label: 'Analysis history', icon: FileClock },
      { id: 'previous-reports', label: 'Previous reports', icon: FileText },
    ] },
    { group: 'YOUR ACCOUNT', items: [
      { id: 'research-consent', label: 'Research & consent', icon: HeartHandshake },
      { id: 'profile', label: 'Profile', icon: UserRound },
      { id: 'settings', label: 'Settings', icon: Settings },
    ] },
  ],
  researcher: [
    { group: 'RESEARCH', items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'overview', label: 'Research overview', icon: BarChart3 },
      { id: 'approved-dataset', label: 'Approved dataset', icon: ShieldCheck },
      { id: 'case-explorer', label: 'Case explorer', icon: FolderSearch },
      { id: 'similar-cases', label: 'Similar cases', icon: Search },
      { id: 'mri-comparison', label: 'MRI comparison', icon: ScanLine },
      { id: 'research-analytics', label: 'Research analytics', icon: ChartNoAxesCombined },
      { id: 'saved-cases', label: 'Saved cases', icon: Bookmark },
    ] },
    { group: 'YOUR ACCOUNT', items: [
      { id: 'profile', label: 'Profile', icon: UserRound },
      { id: 'settings', label: 'Settings', icon: Settings },
    ] },
  ],
};

const pageTitles = {
  dashboard: 'Dashboard',
  'upload-mri': 'Upload MRI',
  'image-analysis': 'Image analysis',
  'analysis-results': 'Analysis results',
  'analysis-history': 'Analysis history',
  'previous-reports': 'Previous reports',
  'research-consent': 'Research participation & consent',
  overview: 'Research overview',
  'approved-dataset': 'Approved research dataset',
  'case-explorer': 'Research case explorer',
  'similar-cases': 'Similar case explorer',
  'mri-comparison': 'MRI image comparison',
  'research-analytics': 'Research analytics',
  'saved-cases': 'Saved cases',
  profile: 'Profile',
  settings: 'Settings',
  'role-access-requests': 'Portal access requests',
  'research-review': 'Research de-identification review',
};

export default function PortalLayout({ role, isAdmin = false }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [patientProfile, setPatientProfile] = useState(null);
  const [profileLoaded, setProfileLoaded] = useState(false);
  const [profileError, setProfileError] = useState('');
  const [logoutLoading, setLogoutLoading] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const roleName = role === 'patient' ? 'Patient portal' : 'Researcher portal';
  const basePath = `/${role}`;
  const currentPage = location.pathname.split('/').filter(Boolean).at(-1) || 'dashboard';
  const pageTitle = pageTitles[currentPage] || 'Dashboard';

  useEffect(() => {
    if (role !== 'patient') return undefined;

    let active = true;
    apiRequest('/patient/profile')
      .then((profile) => {
        if (active) {
          setPatientProfile(profile);
          setProfileError('');
        }
      })
      .catch((error) => {
        if (active) setProfileError(error.message);
      })
      .finally(() => {
        if (active) setProfileLoaded(true);
      });

    return () => { active = false; };
  }, [role]);

  const updatePatientProfile = useCallback((profile) => {
    setPatientProfile(profile);
    setProfileError('');
  }, []);

  async function logout() {
    setLogoutLoading(true);
    let logoutError = '';
    try {
      await apiRequest(`/${role}/logout`, { method: 'POST' });
    } catch (requestError) {
      logoutError = requestError.message;
    } finally {
      clearAuthSession();
      navigate(`/login?role=${role}`, { replace: true, state: { logoutError } });
    }
  }

  const profileLoading = role === 'patient' && !profileLoaded;
  const outletContext = {
    patientProfile: role === 'patient' ? patientProfile : null,
    profileError,
    profileLoading,
    setPatientProfile: updatePatientProfile,
    logout,
  };

  return (
    <div className={`portal-shell portal-${role}`}>
      {sidebarOpen && <button className="portal-sidebar-scrim" type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)} />}
      <aside className={`portal-sidebar ${sidebarOpen ? 'portal-sidebar-open' : ''}`}>
        <div className="portal-brand-row">
          <Link className="portal-brand" to="/">
            <span className="portal-brand-mark"><Activity size={21} strokeWidth={2.5} /></span>
            <span><strong>MedVision</strong><small>IMAGING & RESEARCH</small></span>
          </Link>
          <button className="portal-close-menu" type="button" aria-label="Close navigation" onClick={() => setSidebarOpen(false)}><X size={19} /></button>
        </div>

        <div className={`portal-role-tag ${role}`}><span />{roleName}</div>
        {role === 'patient' && (
          <div className="portal-sidebar-user">
            <span className="portal-sidebar-user-avatar" aria-hidden="true">
              {patientProfile?.avatar_url
                ? <AuthenticatedImage src={patientProfile.avatar_url} alt="" className="portal-avatar-image" />
                : patientProfile?.name?.trim()?.charAt(0)?.toUpperCase() || <UserRound size={15} />}
            </span>
            <span className="portal-sidebar-user-details">
              <strong>{patientProfile?.name || (profileLoading ? 'Loading profile…' : 'Name unavailable')}</strong>
              <small title={profileError || undefined}>Patient account</small>
            </span>
          </div>
        )}
        <nav className="portal-nav" aria-label={`${roleName} navigation`}>
          {portalNavigation[role].map(({ group, items }) => (
            <div className="portal-nav-group" key={group}>
              <div className="portal-nav-label">{group}</div>
              {items.map(({ id, label, icon: Icon }) => {
                const to = id === 'dashboard' ? basePath : `${basePath}/${id}`;
                return (
                  <NavLink
                    key={id}
                    to={to}
                    end={id === 'dashboard'}
                    className={({ isActive }) => `portal-nav-link ${isActive ? 'active' : ''}`}
                    onClick={() => setSidebarOpen(false)}
                  >
                    <Icon size={17} strokeWidth={1.8} /><span>{label}</span>
                  </NavLink>
                );
              })}
            </div>
          ))}
          {isAdmin && (
            <div className="portal-nav-group">
              <div className="portal-nav-label">ADMINISTRATION</div>
              <NavLink
                to={`${basePath}/role-access-requests`}
                className={({ isActive }) => `portal-nav-link ${isActive ? 'active' : ''}`}
                onClick={() => setSidebarOpen(false)}
              >
                <ShieldCheck size={17} strokeWidth={1.8} /><span>Portal access requests</span>
              </NavLink>
              <NavLink
                to={`${basePath}/research-review`}
                className={({ isActive }) => `portal-nav-link ${isActive ? 'active' : ''}`}
                onClick={() => setSidebarOpen(false)}
              >
                <ShieldCheck size={17} strokeWidth={1.8} /><span>Research de-identification review</span>
              </NavLink>
            </div>
          )}
        </nav>

        <div className="portal-sidebar-bottom">
          <div className="portal-sidebar-help"><CircleHelp size={17} /><span><strong>Need a hand?</strong><small>Explore the project guide</small></span></div>
          <button className="portal-logout-button" type="button" onClick={logout} disabled={logoutLoading}>
            <LogOut size={16} /><span>{logoutLoading ? 'Signing out…' : 'Sign out'}</span>
          </button>
          <Link className="portal-switch-link" to="/">Back to MedVision website</Link>
        </div>
      </aside>

      <div className="portal-main">
        <header className="portal-topbar">
          <button className="portal-menu-trigger" type="button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={21} /></button>
          <div className="portal-breadcrumb"><span>{roleName}</span><span className="portal-breadcrumb-separator">/</span><strong>{pageTitle}</strong></div>
          <div className="portal-topbar-actions">
            <span className="portal-demo-indicator"><span /> Demo workspace</span>
            <Link className="portal-help-button" to="/contact" aria-label="Contact MedVision project team"><CircleHelp size={18} /></Link>
            <div className={`portal-avatar ${role}`} aria-hidden="true">
              {role === 'patient'
                ? patientProfile?.avatar_url
                  ? <AuthenticatedImage key={patientProfile.avatar_url} src={patientProfile.avatar_url} alt="" className="portal-avatar-image" />
                  : patientProfile?.name?.trim()?.charAt(0)?.toUpperCase() || 'P'
                : <Microscope size={17} />}
            </div>
            <span className="portal-account-label">{role === 'patient' ? patientProfile?.name || 'Patient account' : 'Research account'}</span>
            <ChevronDown size={15} className="portal-account-chevron" />
          </div>
        </header>

        <main className="portal-content">
          <Outlet context={outletContext} />
        </main>
      </div>
    </div>
  );
}
