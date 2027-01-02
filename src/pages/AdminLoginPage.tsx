import { useEffect, useState, type FormEvent } from 'react';
import { AlertCircle, Eye, EyeOff, Lock, ShieldCheck } from 'lucide-react';
import { BrandLogo } from '../components/BrandLogo.tsx';
import { SeoHead } from '../components/SeoHead.tsx';
import { AdminAuthProvider, useAdminAuth } from '../components/admin/AdminAuthContext.tsx';
import { Link, useRouter } from '../lib/router.tsx';
import { buildAdminSeo } from '../lib/seo.ts';

export function AdminLoginPage() {
  return (
    <AdminAuthProvider>
      <AdminLoginForm />
    </AdminAuthProvider>
  );
}

function AdminLoginForm() {
  const { navigate } = useRouter();
  const {
    authReady,
    configured,
    isAuthenticated,
    authError,
    signingIn,
    signInWithPassword,
    clearAuthError,
    setAuthError,
  } = useAdminAuth();

  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  useEffect(() => {
    if (authReady && isAuthenticated) {
      navigate('/admin', { replace: true });
    }
  }, [authReady, isAuthenticated, navigate]);

  const handleSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    clearAuthError();

    if (!username.trim() || !password) {
      setAuthError('Please enter both your admin username and password.');
      return;
    }

    const ok = await signInWithPassword(username, password);
    if (ok) {
      setPassword('');
      navigate('/admin', { replace: true });
    }
  };

  if (!authReady) {
    return (
      <div className="apple-admin-theme min-h-screen flex items-center justify-center px-4">
        <div className="text-[15px] text-[#6E6E73]">Checking admin session...</div>
      </div>
    );
  }

  return (
    <div className="apple-admin-theme min-h-screen flex flex-col items-center justify-center px-4 py-10">
      <SeoHead
        seo={buildAdminSeo(
          'Admin Login — Publisher Workspace',
          'Sign in with your administrator username and password to access the Trend Khabar editorial dashboard.',
        )}
      />

      <div className="w-full max-w-[420px] bg-white border border-[#E5E5EA] rounded-2xl p-8 sm:p-10 shadow-[0_2px_12px_rgba(0,0,0,0.04)] space-y-6">
        <div className="text-center space-y-2 pb-4 border-b border-[#E5E5EA]">
          <Link to="/" className="inline-block mb-2" aria-label="Trend Khabar Home">
            <BrandLogo variant="admin-auth" />
          </Link>
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-[#0071E3] bg-[#EFF6FF] border border-[#DBEAFE] rounded-full px-3 py-1">
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Dedicated Admin Access</span>
          </div>
          <h1 className="text-2xl font-semibold text-[#1D1D1F] pt-1">
            Admin Login
          </h1>
          <p className="text-sm text-[#6E6E73]">
            Sign in with your administrator username and password to manage the newsroom.
          </p>
        </div>

        {!configured && !authError && (
          <div
            role="status"
            className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm text-[#DC2626] flex items-start gap-2.5"
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>
              Admin login is unavailable until the required server secrets are configured in Cloudflare Pages.
            </span>
          </div>
        )}

        {authError && (
          <div
            role="alert"
            className="bg-[#FEF2F2] border border-[#FECACA] rounded-xl px-4 py-3 text-sm text-[#DC2626] flex items-start gap-2.5"
          >
            <AlertCircle className="w-5 h-5 shrink-0 mt-0.5" />
            <span>{authError}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4" noValidate>
          <div className="space-y-1.5">
            <label
              htmlFor="admin-username"
              className="block text-sm font-medium text-[#1D1D1F]"
            >
              Username
            </label>
            <input
              id="admin-username"
              name="username"
              type="text"
              autoComplete="username"
              required
              disabled={signingIn || !configured}
              value={username}
              onChange={(e) => {
                setUsername(e.target.value);
                if (authError) clearAuthError();
              }}
              placeholder="Enter admin username"
              className="w-full min-h-[44px] rounded-xl border border-[#D2D2D7] bg-white px-3.5 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20 disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="admin-password"
              className="block text-sm font-medium text-[#1D1D1F]"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="admin-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                disabled={signingIn || !configured}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (authError) clearAuthError();
                }}
                placeholder="Enter admin password"
                className="w-full min-h-[44px] rounded-xl border border-[#D2D2D7] bg-white pl-3.5 pr-11 py-2 text-[15px] text-[#1D1D1F] placeholder:text-[#86868B] focus:outline-none focus:border-[#0071E3] focus:ring-2 focus:ring-[#0071E3]/20 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#6E6E73] hover:text-[#1D1D1F] cursor-pointer"
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={signingIn || !configured}
            className="w-full min-h-[46px] inline-flex items-center justify-center gap-2 rounded-xl text-[15px] font-medium bg-[#0071E3] hover:bg-[#0077ED] text-white shadow-[0_1px_2px_rgba(0,0,0,0.08)] transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
          >
            <Lock className="w-4 h-4 shrink-0" />
            <span>{signingIn ? 'Signing In...' : 'Login'}</span>
          </button>
        </form>

        <p className="text-xs text-center text-[#86868B] leading-relaxed">
          Administrator access is separate from reader and contributor Google sign-in.
        </p>

        <div className="pt-4 text-center border-t border-[#E5E5EA]">
          <Link to="/" className="text-sm font-medium text-[#0071E3] hover:underline">
            Back to Website
          </Link>
        </div>
      </div>
    </div>
  );
}
