import { useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  ShieldCheck,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import * as saasApi from '../services/saasApi';
import { ApiClientError } from '../services/saasApi';

type AuthTab = 'login' | 'signup' | 'forgot' | 'reset' | 'account';

type AuthModalProps = {
  open: boolean;
  initialTab?: AuthTab;
  reasonMessage?: string | null;
  onClose: () => void;
  onAuthenticated?: () => void;
};

export function AuthModal({
  open,
  initialTab = 'login',
  reasonMessage,
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const { user, setUser, signOut } = useAuth();
  const [tab, setTab] = useState<AuthTab>(user ? 'account' : initialTab);

  // Login / Signup fields
  const [fullName, setFullName] = useState(user?.full_name ?? '');
  const [email, setEmail] = useState(user?.email ?? '');
  const [password, setPassword] = useState('');
  const [rememberMe, setRememberMe] = useState(true);

  // Forgot / Reset fields
  const [resetToken, setResetToken] = useState('');
  const [devResetToken, setDevResetToken] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [currentPassword, setCurrentPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  if (!open) return null;

  const activeTab: AuthTab = user && tab !== 'account' ? 'account' : tab;

  const clearFeedback = () => {
    setError(null);
    setNotice(null);
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await saasApi.login({
        email: email.trim(),
        password,
        remember_me: rememberMe,
      });
      setUser(res.user);
      setPassword('');
      onAuthenticated?.();
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to sign in.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignup = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await saasApi.signup({
        full_name: fullName.trim(),
        email: email.trim(),
        password,
        remember_me: rememberMe,
      });
      setUser(res.user);
      setPassword('');
      onAuthenticated?.();
      onClose();
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Unable to create account.');
    } finally {
      setBusy(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await saasApi.forgotPassword(email.trim());
      setNotice(res.message);
      if (res.reset_token_dev) {
        setDevResetToken(res.reset_token_dev);
        setResetToken(res.reset_token_dev);
      }
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to request password reset.');
    } finally {
      setBusy(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await saasApi.resetPassword({
        token: resetToken.trim(),
        new_password: newPassword,
      });
      setNotice(res.message);
      setNewPassword('');
      setTab('login');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to reset password.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const updated = await saasApi.updateProfile(fullName.trim());
      setUser(updated);
      setNotice('Profile updated.');
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to update profile.');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    clearFeedback();
    setBusy(true);
    try {
      const res = await saasApi.changePassword({
        current_password: currentPassword,
        new_password: newPassword,
      });
      setCurrentPassword('');
      setNewPassword('');
      setNotice(res.message);
    } catch (err) {
      setError(err instanceof ApiClientError ? err.message : 'Failed to change password.');
    } finally {
      setBusy(false);
    }
  };

  const handleSignOut = async () => {
    setBusy(true);
    await signOut();
    setBusy(false);
    setTab('login');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-labelledby="vacua-auth-title"
    >
      <div className="w-full max-w-md rounded-[2px] border border-white/[0.12] bg-[#0D1115] shadow-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 items-center justify-center rounded-[2px] border border-[#78E3F5]/35 bg-[#78E3F5]/10 text-[#78E3F5]">
              {user ? <User className="h-3.5 w-3.5" /> : <ShieldCheck className="h-3.5 w-3.5" />}
            </span>
            <div>
              <h2 id="vacua-auth-title" className="text-sm font-semibold text-[#E9EEEF]">
                {user ? 'Workspace Account' : 'Sketch2Schema Authentication'}
              </h2>
              <p className="font-mono text-[11px] text-[#8896A0]">
                {user ? user.email : 'Encrypted session & DB credential vault'}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close authentication modal"
            className="rounded-[2px] p-1.5 text-[#8896A0] hover:bg-white/[0.06] hover:text-[#E9EEEF] transition-colors"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="p-5 space-y-5">
          {reasonMessage && (
            <div className="rounded-[2px] border border-[#78E3F5]/30 bg-[#78E3F5]/10 px-3.5 py-2.5 text-xs text-[#C7F2FA]">
              {reasonMessage}
            </div>
          )}

          {!user && (
            <div className="grid grid-cols-2 rounded-[2px] border border-white/[0.1] bg-[#080A0C] p-1">
              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  setTab('login');
                }}
                className={`rounded-[2px] py-1.5 font-mono text-xs font-medium transition-colors ${
                  activeTab === 'login'
                    ? 'bg-[#78E3F5] text-[#080A0C]'
                    : 'text-[#8896A0] hover:text-[#E9EEEF]'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  clearFeedback();
                  setTab('signup');
                }}
                className={`rounded-[2px] py-1.5 font-mono text-xs font-medium transition-colors ${
                  activeTab === 'signup'
                    ? 'bg-[#78E3F5] text-[#080A0C]'
                    : 'text-[#8896A0] hover:text-[#E9EEEF]'
                }`}
              >
                Create Account
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-[2px] border border-red-500/35 bg-red-500/10 px-3.5 py-2.5 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div className="flex items-start gap-2 rounded-[2px] border border-emerald-500/35 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <div className="space-y-1 min-w-0">
                <p>{notice}</p>
                {devResetToken && (
                  <button
                    type="button"
                    onClick={() => setTab('reset')}
                    className="font-mono text-[11px] text-[#78E3F5] underline underline-offset-2"
                  >
                    Apply dev reset token &rarr;
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab === 'login' && (
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="auth-login-email" className="block text-xs font-medium text-[#E9EEEF]">
                  Email Address
                </label>
                <input
                  id="auth-login-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label htmlFor="auth-login-password" className="block text-xs font-medium text-[#E9EEEF]">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      clearFeedback();
                      setTab('forgot');
                    }}
                    className="font-mono text-[11px] text-[#78E3F5] hover:text-[#9BEBF8]"
                  >
                    Forgot password?
                  </button>
                </div>
                <input
                  id="auth-login-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="••••••••••••"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-[#8896A0]">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  className="h-3.5 w-3.5 accent-[#78E3F5]"
                />
                <span>Keep session active for 30 days</span>
              </label>

              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-4 py-2.5 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8] disabled:opacity-60"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Sign In to Workspace</span>
              </button>
            </form>
          )}

          {activeTab === 'signup' && (
            <form onSubmit={handleSignup} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="auth-signup-name" className="block text-xs font-medium text-[#E9EEEF]">
                  Full Name
                </label>
                <input
                  id="auth-signup-name"
                  type="text"
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  placeholder="Ada Lovelace"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="auth-signup-email" className="block text-xs font-medium text-[#E9EEEF]">
                  Email Address
                </label>
                <input
                  id="auth-signup-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <label htmlFor="auth-signup-password" className="block text-xs font-medium text-[#E9EEEF]">
                  Password <span className="font-mono text-[11px] text-[#8896A0]">(min 10 chars, mixed case + number)</span>
                </label>
                <input
                  id="auth-signup-password"
                  type="password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Create strong password"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-4 py-2.5 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8] disabled:opacity-60"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Create Account &amp; Continue</span>
              </button>
            </form>
          )}

          {activeTab === 'forgot' && (
            <form onSubmit={handleForgot} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="auth-forgot-email" className="block text-xs font-medium text-[#E9EEEF]">
                  Account Email
                </label>
                <input
                  id="auth-forgot-email"
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@domain.com"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="submit"
                  disabled={busy}
                  className="flex flex-1 items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-4 py-2 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8]"
                >
                  {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <span>Request Reset Token</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearFeedback();
                    setTab('login');
                  }}
                  className="rounded-[2px] border border-white/[0.12] px-3 py-2 font-mono text-xs text-[#8896A0] hover:text-[#E9EEEF]"
                >
                  Back
                </button>
              </div>
            </form>
          )}

          {activeTab === 'reset' && (
            <form onSubmit={handleReset} className="space-y-4">
              <div className="space-y-1.5">
                <label htmlFor="auth-reset-token" className="block text-xs font-medium text-[#E9EEEF]">
                  Reset Token
                </label>
                <input
                  id="auth-reset-token"
                  type="text"
                  required
                  value={resetToken}
                  onChange={(e) => setResetToken(e.target.value)}
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>
              <div className="space-y-1.5">
                <label htmlFor="auth-reset-pw" className="block text-xs font-medium text-[#E9EEEF]">
                  New Password
                </label>
                <input
                  id="auth-reset-pw"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                />
              </div>
              <button
                type="submit"
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-[2px] bg-[#78E3F5] px-4 py-2 font-mono text-xs font-semibold text-[#080A0C] hover:bg-[#9BEBF8]"
              >
                {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                <span>Set New Password</span>
              </button>
            </form>
          )}

          {activeTab === 'account' && user && (
            <div className="space-y-5">
              <form onSubmit={handleUpdateProfile} className="space-y-3 border-b border-white/[0.08] pb-4">
                <div className="space-y-1.5">
                  <label htmlFor="auth-profile-name" className="block text-xs font-medium text-[#E9EEEF]">
                    Display Name
                  </label>
                  <div className="flex gap-2">
                    <input
                      id="auth-profile-name"
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="flex-1 rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 text-xs text-[#E9EEEF] focus:border-[#78E3F5] focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={busy}
                      className="rounded-[2px] border border-white/[0.14] bg-[#12171D] px-3 py-2 font-mono text-xs text-[#E9EEEF] hover:border-[#78E3F5]/50"
                    >
                      Save
                    </button>
                  </div>
                </div>
              </form>

              <form onSubmit={handleChangePassword} className="space-y-3 border-b border-white/[0.08] pb-4">
                <div className="flex items-center gap-1.5 font-mono text-[11px] text-[#78E3F5]">
                  <KeyRound className="h-3.5 w-3.5" />
                  <span>Change Password</span>
                </div>
                <input
                  type="password"
                  required
                  value={currentPassword}
                  onChange={(e) => setCurrentPassword(e.target.value)}
                  placeholder="Current password"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                />
                <input
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  placeholder="New password"
                  className="w-full rounded-[2px] border border-white/[0.12] bg-[#080A0C] px-3 py-2 font-mono text-xs text-[#E9EEEF] placeholder:text-[#55626B] focus:border-[#78E3F5] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-[2px] border border-white/[0.14] bg-[#12171D] px-3 py-1.5 font-mono text-xs text-[#E9EEEF] hover:border-[#78E3F5]/50"
                >
                  Update Password
                </button>
              </form>

              <button
                type="button"
                onClick={handleSignOut}
                disabled={busy}
                className="flex w-full items-center justify-center gap-2 rounded-[2px] border border-red-500/35 bg-red-500/10 px-4 py-2 font-mono text-xs font-medium text-red-300 hover:bg-red-500/15"
              >
                <LogOut className="h-3.5 w-3.5" />
                <span>Sign Out</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
