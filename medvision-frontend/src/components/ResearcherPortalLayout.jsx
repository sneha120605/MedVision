import {
  Activity,
  BarChart3,
  Bookmark,
  ChevronRight,
  CircleHelp,
  FileText,
  FolderSearch,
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
import './ResearcherPortal.css';

const navigation = [
  { id: 'dashboard', label: 'Research Dashboard', icon: LayoutDashboard },
  { id: 'dataset', label: 'Research Dataset', icon: ShieldCheck },
  { id: 'case-explorer', label: 'MRI Case Explorer', icon: FolderSearch },
  { id: 'similar-cases', label: 'Similar Case Analysis', icon: Search },
  { id: 'mri-comparison', label: 'MRI Comparison', icon: ScanLine },
  { id: 'analytics', label: 'Research Analytics', icon: BarChart3 },
  { id: 'saved-cases', label: 'Saved Cases', icon: Bookmark },
  { id: 'reports', label: 'Research Reports', icon: FileText },
];

const accountNavigation = [
  { id: 'profile', label: 'Research Profile', icon: UserRound },
  { id: 'settings', label: 'Settings', icon: Settings },
];

const pageTitles = {
  dashboard: 'Research Dashboard',
  dataset: 'Research Dataset',
  'case-explorer': 'MRI Case Explorer',
  'similar-cases': 'Similar Case Analysis',
  'mri-comparison': 'MRI Comparison',
  analytics: 'Research Analytics',
  'saved-cases': 'Saved Cases',
  reports: 'Research Reports',
  profile: 'Research Profile',
  settings: 'Settings',
  'role-access-requests': 'Portal access requests',
  'research-review': 'Research de-identification review',
};

function NavigationGroup({ items, basePath, closeSidebar }) {
  return items.map(({ id, label, icon: Icon }) => (
    <NavLink
      key={id}
      to={`${basePath}/${id}`}
      end
      className={({ isActive }) => `researcher-nav-link ${isActive ? 'active' : ''}`}
      onClick={closeSidebar}
    >
      <Icon size={17} strokeWidth={1.8} />
      <span>{label}</span>
    </NavLink>
  ));
}

export default function ResearcherPortalLayout({ isAdmin = false }) {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState('');
  const [profileRequestId, setProfileRequestId] = useState(0);
  const [logoutLoading, setLogoutLoading] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const basePath = '/researcher';
  const currentPage = location.pathname.split('/').filter(Boolean).at(-1) || 'dashboard';
  const pageTitle = pageTitles[currentPage] || 'Research Case';

  useEffect(() => {
    let active = true;
    apiRequest('/researcher/profile')
      .then((result) => {
        if (active) {
          setProfile(result);
          setProfileError('');
        }
      })
      .catch((error) => {
        if (active) setProfileError(error.message);
      });
    return () => { active = false; };
  }, [profileRequestId]);

  const loadProfile = useCallback(() => {
    setProfileRequestId((current) => current + 1);
  }, []);

  async function logout() {
    setLogoutLoading(true);
    let errorMessage = '';
    try {
      await apiRequest('/researcher/logout', { method: 'POST' });
    } catch (error) {
      errorMessage = error.message;
    } finally {
      clearAuthSession();
      navigate('/login?role=researcher', { replace: true, state: { logoutError: errorMessage } });
    }
  }

  function closeSidebar() {
    setSidebarOpen(false);
  }

  return (
    <div className="researcher-portal-shell">
      {sidebarOpen && <button className="researcher-sidebar-scrim" type="button" aria-label="Close navigation" onClick={closeSidebar} />}
      <aside className={`researcher-sidebar ${sidebarOpen ? 'open' : ''}`}>
        <div className="researcher-brand-row">
          <Link className="researcher-brand" to="/researcher/dashboard">
            <span className="researcher-brand-mark"><Activity size={21} strokeWidth={2.5} /></span>
            <span><strong>MedVision</strong><small>RESEARCH WORKSPACE</small></span>
          </Link>
          <button className="researcher-close-menu" type="button" aria-label="Close navigation" onClick={closeSidebar}><X size={19} /></button>
        </div>

        <div className="researcher-role-label"><Microscope size={15} /> Researcher Portal</div>

        <div className="researcher-sidebar-profile">
          <span className="researcher-avatar">
            {profile?.avatar_url
              ? <AuthenticatedImage src={profile.avatar_url} alt="" className="researcher-avatar-image" />
              : profile?.name?.trim()?.charAt(0)?.toUpperCase() || <UserRound size={17} />}
          </span>
          <span className="researcher-sidebar-identity">
            <strong>{profile?.name || 'Researcher account'}</strong>
            <small title={profileError || undefined}>{profileError ? 'Profile unavailable' : profile?.institution || 'Research workspace'}</small>
          </span>
        </div>

        <nav className="researcher-nav" aria-label="Researcher navigation">
          <div className="researcher-nav-label">RESEARCH</div>
          <NavigationGroup items={navigation} basePath={basePath} closeSidebar={closeSidebar} />
          <div className="researcher-nav-label account">ACCOUNT</div>
          <NavigationGroup items={accountNavigation} basePath={basePath} closeSidebar={closeSidebar} />
          {isAdmin && (
            <>
              <div className="researcher-nav-label account">ADMINISTRATION</div>
              <NavigationGroup
                items={[
                  { id: 'role-access-requests', label: 'Portal access requests', icon: ShieldCheck },
                  { id: 'research-review', label: 'Research de-identification review', icon: ShieldCheck },
                ]}
                basePath={basePath}
                closeSidebar={closeSidebar}
              />
            </>
          )}
        </nav>

        <div className="researcher-sidebar-bottom">
          <Link className="researcher-back-link" to="/"><CircleHelp size={15} /> MedVision project site</Link>
          <button className="researcher-signout" type="button" onClick={logout} disabled={logoutLoading}>
            <LogOut size={16} /><span>{logoutLoading ? 'Signing out…' : 'Sign out'}</span><ChevronRight size={14} />
          </button>
        </div>
      </aside>

      <div className="researcher-main">
        <header className="researcher-topbar">
          <button className="researcher-menu-trigger" type="button" aria-label="Open navigation" onClick={() => setSidebarOpen(true)}><Menu size={21} /></button>
          <div className="researcher-breadcrumb"><span>Researcher workspace</span><span>/</span><strong>{pageTitle}</strong></div>
          <div className="researcher-topbar-account">
            <span className="researcher-secure-indicator"><span /> Authorized research</span>
            <span className="researcher-topbar-name">{profile?.name || 'Researcher'}</span>
            <span className="researcher-avatar small">
              {profile?.avatar_url
                ? <AuthenticatedImage src={profile.avatar_url} alt="" className="researcher-avatar-image" />
                : profile?.name?.trim()?.charAt(0)?.toUpperCase() || <Microscope size={15} />}
            </span>
          </div>
        </header>
        <main className="researcher-content">
          <Outlet context={{ profile, profileError, reloadProfile: loadProfile }} />
        </main>
      </div>
    </div>
  );
}
