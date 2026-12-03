import { useEffect, type ReactNode } from 'react';
import { Loader2 } from 'lucide-react';
import { AppLayout } from './components/saas/AppLayout';
import { AuthProvider, useAuth } from './context/AuthContext';
import {
  ForgotPasswordPage,
  LoginPage,
  ResetPasswordPage,
  SignupPage,
} from './pages/AuthPages';
import { ConnectionFormPage, ConnectionsPage } from './pages/ConnectionsPages';
import { DashboardPage } from './pages/DashboardPage';
import {
  GlobalHistoryPage,
  ProjectHistoryPage,
  SettingsPage,
} from './pages/HistoryAndSettingsPages';
import { LandingPage } from './pages/LandingPage';
import {
  NewProjectPage,
  ProjectUploadPage,
} from './pages/NewProjectAndUploadPages';
import {
  ProjectClarifyPage,
  ProjectERReviewPage,
} from './pages/ProjectClarifyAndERReviewPages';
import {
  ProjectPreviewPage,
  ProjectResultsPage,
} from './pages/ProjectPreviewAndResultsPages';
import { RouterProvider, useRouter } from './utils/router';

function ProtectedRoute({ children }: { children: ReactNode }) {
  const { user, loading } = useAuth();
  const { navigate } = useRouter();

  useEffect(() => {
    if (!loading && !user) {
      navigate('/login', true);
    }
  }, [loading, user, navigate]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20 text-sm text-slate-500 gap-2">
        <Loader2 className="h-5 w-5 animate-spin" />
        <span>Verifying session...</span>
      </div>
    );
  }

  if (!user) return null;
  return <>{children}</>;
}

function AppRoutes() {
  const { path, navigate } = useRouter();
  const { user } = useAuth();
  const normalized = path === '/' ? '/' : path.replace(/\/+$/, '');

  // Redirect already authenticated visitors away from auth forms cleanly
  useEffect(() => {
    if (user && ['/login', '/signup', '/forgot-password'].includes(normalized)) {
      navigate('/dashboard', true);
    }
  }, [user, normalized, navigate]);

  if (normalized === '/') return <LandingPage />;
  if (normalized === '/signup') return <SignupPage />;
  if (normalized === '/login') return <LoginPage />;
  if (normalized === '/forgot-password') return <ForgotPasswordPage />;
  if (normalized === '/reset-password') return <ResetPasswordPage />;

  if (normalized === '/dashboard') {
    return (
      <ProtectedRoute>
        <DashboardPage />
      </ProtectedRoute>
    );
  }
  if (normalized === '/connections') {
    return (
      <ProtectedRoute>
        <ConnectionsPage />
      </ProtectedRoute>
    );
  }
  if (normalized === '/connections/new') {
    return (
      <ProtectedRoute>
        <ConnectionFormPage />
      </ProtectedRoute>
    );
  }
  const connEditMatch = normalized.match(/^\/connections\/([^/]+)\/edit$/);
  if (connEditMatch) {
    return (
      <ProtectedRoute>
        <ConnectionFormPage connectionId={decodeURIComponent(connEditMatch[1])} />
      </ProtectedRoute>
    );
  }

  if (normalized === '/projects/new') {
    return (
      <ProtectedRoute>
        <NewProjectPage />
      </ProtectedRoute>
    );
  }

  const projMatch = normalized.match(
    /^\/projects\/([^/]+)(?:\/(upload|clarify|er-review|preview|results|history))?$/,
  );
  if (projMatch) {
    const pid = decodeURIComponent(projMatch[1]);
    const sub = projMatch[2] || 'upload';
    return (
      <ProtectedRoute>
        {sub === 'upload' && <ProjectUploadPage projectId={pid} />}
        {sub === 'clarify' && <ProjectClarifyPage projectId={pid} />}
        {sub === 'er-review' && <ProjectERReviewPage projectId={pid} />}
        {sub === 'preview' && <ProjectPreviewPage projectId={pid} />}
        {sub === 'results' && <ProjectResultsPage projectId={pid} />}
        {sub === 'history' && <ProjectHistoryPage projectId={pid} />}
      </ProtectedRoute>
    );
  }

  if (normalized === '/history') {
    return (
      <ProtectedRoute>
        <GlobalHistoryPage />
      </ProtectedRoute>
    );
  }

  if (normalized === '/settings') {
    return (
      <ProtectedRoute>
        <SettingsPage />
      </ProtectedRoute>
    );
  }

  return <LandingPage />;
}

export default function App() {
  return (
    <RouterProvider>
      <AuthProvider>
        <AppLayout>
          <AppRoutes />
        </AppLayout>
      </AuthProvider>
    </RouterProvider>
  );
}
