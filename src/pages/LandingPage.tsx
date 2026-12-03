import { ArrowRight, Database, Lock, ShieldCheck, Sparkles, Terminal } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useAIProviderInfo } from '../hooks/useAIProviderInfo';
import { formatAIProviderSummary } from '../services/saasApi';
import { Link } from '../utils/router';

export function LandingPage() {
  const { user } = useAuth();
  const aiInfo = useAIProviderInfo();

  return (
    <div className="space-y-16 py-6">
      <section className="mx-auto max-w-4xl text-center space-y-6">
        <div className="inline-flex items-center gap-2 rounded-full border border-blue-200 bg-blue-50 px-3.5 py-1 text-xs font-medium text-blue-700">
          <Sparkles className="h-3.5 w-3.5" />
          <span>Multi-Tenant PostgreSQL SaaS · Powered by {formatAIProviderSummary(aiInfo)}</span>
        </div>

        <h1 className="font-[var(--font-display)] text-4xl font-bold tracking-tight text-slate-900 sm:text-5xl">
          Turn hand-drawn ER sketches into verified PostgreSQL schemas
        </h1>

        <p className="mx-auto max-w-2xl text-base leading-relaxed text-slate-600 sm:text-lg">
          Upload whiteboard diagrams or notebook sketches, clarify ambiguous cardinalities interactively,
          inspect editable ER graphs, preview deterministic DDL, and execute safely against your own
          encrypted PostgreSQL database connection.
        </p>

        <div className="flex flex-wrap items-center justify-center gap-4 pt-2">
          {user ? (
            <Link
              to="/dashboard"
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-6 py-3 text-sm font-semibold text-white hover:bg-slate-800 transition-colors"
            >
              <span>Open Workspace Dashboard</span>
              <ArrowRight className="h-4 w-4" />
            </Link>
          ) : (
            <>
              <Link
                to="/signup"
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-6 py-3 text-sm font-semibold text-white hover:bg-blue-700 transition-colors"
              >
                <span>Create Free Account</span>
                <ArrowRight className="h-4 w-4" />
              </Link>
              <Link
                to="/login"
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-6 py-3 text-sm font-semibold text-slate-700 hover:bg-slate-50 transition-colors"
              >
                <span>Sign In</span>
              </Link>
            </>
          )}
        </div>
      </section>

      <section className="grid grid-cols-1 gap-6 md:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-50 text-blue-600">
            <Database className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-slate-900">Your Own PostgreSQL Target</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Connect any Neon, Supabase, RDS, or self-hosted PostgreSQL database. Credentials are
            encrypted at rest with AES-256-GCM and isolated per user.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600">
            <Terminal className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-slate-900">Deterministic DDL + Approval Gate</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            AI never runs raw SQL against your database. Every schema compiles deterministically,
            requires explicit SQL hash approval, and runs inside an atomic transaction.
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-slate-100 text-slate-800">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <h2 className="text-base font-bold text-slate-900">Defense-in-Depth Isolation</h2>
          <p className="text-sm text-slate-600 leading-relaxed">
            Protected by HttpOnly cookie sessions, CSRF validation, DNS-rebinding SSRF blocking,
            and cryptographic preview-to-connection execution binding.
          </p>
        </div>
      </section>

      <section className="rounded-xl border border-slate-200 bg-white p-6 sm:p-8 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <Lock className="h-5 w-5 text-slate-700 shrink-0" />
          <div>
            <p className="text-sm font-semibold text-slate-900">
              Live database constraint verification after creation
            </p>
            <p className="text-xs text-slate-600">
              Automatically inserts sample records and probes PK, FK, NOT NULL, and M:N junction constraints.
            </p>
          </div>
        </div>
        <Link
          to={user ? '/projects/new' : '/signup'}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
        >
          <span>{user ? 'Start a New Schema Project' : 'Get Started'}</span>
          <ArrowRight className="h-3.5 w-3.5" />
        </Link>
      </section>
    </div>
  );
}
