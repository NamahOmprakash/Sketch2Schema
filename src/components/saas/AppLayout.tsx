import {
  Database,
  FolderKanban,
  History,
  LogOut,
  Plus,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { useAuth } from '../../context/AuthContext';
import { useAIProviderInfo } from '../../hooks/useAIProviderInfo';
import { formatAIProviderSummary } from '../../services/saasApi';
import { Link, useRouter } from '../../utils/router';

export function BrandLogo() {
  return (
    <span className="inline-flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-900 text-white"
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg">
          <rect x="1.5" y="2" width="5" height="4" rx="0.75" stroke="currentColor" strokeWidth="1.5" />
          <rect x="9.5" y="10" width="5" height="4" rx="0.75" stroke="currentColor" strokeWidth="1.5" />
          <path
            d="M6.5 4H10.5L12 6.5L10.5 9H9.5"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path d="M4 6V12H9.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
      <span className="font-[var(--font-display)] text-base font-bold tracking-tight text-slate-900">
        Sketch2Schema
      </span>
    </span>
  );
}

export function AppLayout({ children }: { children: ReactNode }) {
  const { user, signOut } = useAuth();
  const { path, navigate } = useRouter();
  const aiInfo = useAIProviderInfo();

  const navItems = [
    { to: '/dashboard', label: 'Dashboard', icon: FolderKanban },
    { to: '/connections', label: 'Connections', icon: Database },
    { to: '/history', label: 'History', icon: History },
    { to: '/settings', label: 'Settings', icon: Settings },
  ];

  const handleLogout = async () => {
    await signOut();
    navigate('/login');
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link to={user ? '/dashboard' : '/'} className="rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">
              <BrandLogo />
            </Link>

            {user && (
              <nav aria-label="Primary navigation" className="hidden md:flex items-center gap-1">
                {navItems.map((item) => {
                  const Icon = item.icon;
                  const active = path === item.to || (item.to !== '/dashboard' && path.startsWith(item.to));
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium transition-colors ${
                        active
                          ? 'bg-slate-900 text-white'
                          : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5" />
                      <span>{item.label}</span>
                    </Link>
                  );
                })}
              </nav>
            )}
          </div>

          <div className="flex items-center gap-3">
            {user ? (
              <>
                <Link
                  to="/projects/new"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>New Project</span>
                </Link>
                <span className="hidden sm:inline-block text-xs text-slate-500 max-w-[160px] truncate">
                  {user.full_name}
                </span>
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Sign out"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  <span className="hidden sm:inline">Sign Out</span>
                </button>
              </>
            ) : (
              <>
                <Link
                  to="/login"
                  className="rounded-lg px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                >
                  Sign In
                </Link>
                <Link
                  to="/signup"
                  className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                >
                  Create Account
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
        {children}
      </main>

      <footer className="border-t border-slate-200 bg-white py-5 text-xs text-slate-500">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-2 px-4 sm:px-6 lg:px-8">
          <span className="inline-flex items-center gap-1.5">
            <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
            Deterministic PostgreSQL DDL Compiler · {formatAIProviderSummary(aiInfo)} · User-Isolated Execution
          </span>
          <span>No database passwords are ever shared with AI models</span>
        </div>
      </footer>
    </div>
  );
}
