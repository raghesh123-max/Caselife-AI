import React, { useState } from 'react';
import { BookOpen, ArrowRight, CheckCircle2, AlertCircle } from 'lucide-react';
import { signInWithPopup } from 'firebase/auth';
import { apiRequest, setAuthToken } from '../lib/api';
import { auth, googleProvider, syncUserProfileToFirestore } from '../lib/firebase';
import type { PublicEnvStatus, SafeUser } from '../types';

interface AuthScreenProps {
  envStatus: PublicEnvStatus | null;
  onAuthenticated: (user: SafeUser) => void;
}

type AuthTab = 'login' | 'register' | 'reset';

export function AuthScreen({ envStatus, onAuthenticated }: AuthScreenProps) {
  const [tab, setTab] = useState<AuthTab>('register');
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<'lawyer' | 'student' | 'researcher'>('lawyer');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetStep, setResetStep] = useState<'request' | 'confirm'>('request');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [simulatedCode, setSimulatedCode] = useState('');
  const [imgFailed, setImgFailed] = useState(false);

  const handleGoogleSignIn = async () => {
    setError('');
    setNotice('');
    setLoading(true);
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const idToken = await cred.user.getIdToken();
      setAuthToken(idToken);
      const safeUser: SafeUser = {
        id: cred.user.uid,
        email: cred.user.email || '',
        fullName: cred.user.displayName || cred.user.email?.split('@')[0] || 'Researcher',
        role: 'researcher',
        preferredLanguage: 'English',
        emailConfirmed: cred.user.emailVerified,
        authMode: 'firebase',
        createdAt: new Date().toISOString(),
      };
      void syncUserProfileToFirestore(safeUser).catch(() => {});
      onAuthenticated(safeUser);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Google sign-in was cancelled or failed.');
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setLoading(true);
    try {
      if (tab === 'login') {
        const res = await apiRequest<{ token: string; user: SafeUser }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        setAuthToken(res.token);
        onAuthenticated(res.user);
      } else if (tab === 'register') {
        const res = await apiRequest<{
          token: string | null;
          user: SafeUser | null;
          requiresConfirmation: boolean;
          message: string;
        }>('/api/auth/register', {
          method: 'POST',
          body: JSON.stringify({ email, password, fullName, role }),
        });
        if (res.requiresConfirmation || !res.token || !res.user) {
          setNotice(res.message);
          setTab('login');
        } else {
          setAuthToken(res.token);
          onAuthenticated(res.user);
        }
      } else if (resetStep === 'request') {
        const res = await apiRequest<{ message: string; simulatedResetToken?: string }>(
          '/api/auth/reset-request',
          { method: 'POST', body: JSON.stringify({ email }) }
        );
        setNotice(res.message);
        if (res.simulatedResetToken) {
          setSimulatedCode(res.simulatedResetToken);
          setResetToken(res.simulatedResetToken);
        }
        setResetStep('confirm');
      } else {
        const res = await apiRequest<{ message: string }>('/api/auth/reset-confirm', {
          method: 'POST',
          body: JSON.stringify({ email, resetToken, newPassword }),
        });
        setNotice(res.message);
        setTab('login');
        setResetStep('request');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#F7F8F6] text-[#18241E]">
      {/* Editorial left panel */}
      <div className="hidden lg:flex lg:col-span-6 relative overflow-hidden bg-[#132E24] items-stretch">
        {!imgFailed ? (
          <img
            src="/src/assets/images/auth_legal_library_1798291861247.jpg"
            alt="Quiet Indian law library with forest-green bound volumes and brass desk lamp"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="absolute inset-0 w-full h-full object-cover"
          />
        ) : (
          <div className="absolute inset-0 bg-gradient-to-br from-[#0D2119] via-[#132E24] to-[#1B4332]" />
        )}
        <div className="absolute inset-0 bg-gradient-to-t from-[#0D2119]/92 via-[#0D2119]/50 to-[#0D2119]/25" />

        <div className="relative z-10 flex flex-col justify-between p-12 w-full text-[#F4F6F4]">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 border border-[#C5A252]/70 flex items-center justify-center rounded-sm bg-[#132E24]/70">
              <BookOpen className="w-4 h-4 text-[#C5A252]" />
            </div>
            <span className="font-display text-xl tracking-tight">Caseleaf AI</span>
          </div>

          <div className="max-w-lg space-y-5">
            <h1 className="font-display text-4xl leading-tight font-medium text-white">
              Source-verified legal research for Indian practice and study.
            </h1>
            <p className="text-[15px] leading-relaxed text-[#D8E1DC]">
              Keep every matter isolated. Read noisy scans carefully, separate allegations from findings, and open the exact cited page before you rely on any line.
            </p>
            <div className="pt-4 border-t border-white/15 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-[#C8D4CE]">
              <span>India Contract &amp; Case Research</span>
              <span aria-hidden="true">·</span>
              <span>Page-Level Citations</span>
              <span aria-hidden="true">·</span>
              <span>English, Hindi &amp; Hinglish</span>
            </div>
          </div>
        </div>
      </div>

      {/* Clean white Auth form panel */}
      <div className="lg:col-span-6 flex flex-col justify-center px-6 py-12 sm:px-12 lg:px-16 bg-white">
        <div className="w-full max-w-md mx-auto space-y-8">
          <div className="lg:hidden flex items-center gap-2.5">
            <div className="w-8 h-8 border border-[#B08D3B] flex items-center justify-center rounded-sm bg-[#132E24]">
              <BookOpen className="w-4 h-4 text-[#C5A252]" />
            </div>
            <span className="font-display text-xl text-[#132E24]">Caseleaf AI</span>
          </div>

          <div className="space-y-2">
            <h2 className="font-display text-3xl text-[#132E24] font-medium">
              {tab === 'login' ? 'Sign in to your desk' : tab === 'register' ? 'Create your research account' : 'Reset your password'}
            </h2>
            <p className="text-sm text-[#55625B] leading-relaxed">
              {envStatus?.firebaseConnected
                ? 'Connected to managed Firebase Cloud Auth and Firestore with isolated private cases.'
                : envStatus?.supabaseConnected
                  ? 'Connected to Supabase Auth with isolated private case storage.'
                  : 'Running in local preview mode. New accounts start with an isolated fictional sample case.'}
            </p>
          </div>

          {envStatus?.firebaseConnected !== false && (
            <div className="space-y-3">
              <button
                type="button"
                disabled={loading}
                onClick={() => void handleGoogleSignIn()}
                className="w-full flex items-center justify-center gap-2.5 py-2.5 px-4 text-sm font-medium bg-[#132E24] text-white rounded-md hover:bg-[#1B4332] disabled:opacity-60 transition-colors"
              >
                <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-white text-[#132E24] text-xs font-bold">
                  G
                </span>
                <span>Continue with Google</span>
              </button>
              <div className="flex items-center gap-3 text-[11px] text-[#69756E]">
                <span className="flex-1 h-px bg-[#E3E7E2]" />
                <span>or use local email workspace</span>
                <span className="flex-1 h-px bg-[#E3E7E2]" />
              </div>
            </div>
          )}

          {/* Segmented interactive auth tabs */}
          <div className="flex items-center gap-1 p-1 bg-[#F2F4F1] rounded-md border border-[#E3E7E2]">
            {([
              { id: 'register', label: 'Register' },
              { id: 'login', label: 'Sign In' },
              { id: 'reset', label: 'Reset Password' },
            ] as const).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setTab(item.id);
                  setError('');
                  setNotice('');
                }}
                className={`flex-1 py-2 px-3 text-xs font-medium rounded-sm transition-colors whitespace-nowrap shrink-0 ${
                  tab === item.id
                    ? 'bg-white text-[#132E24] border border-[#DCE1DA]'
                    : 'text-[#55625B] hover:text-[#18241E]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {error && (
            <div role="alert" className="flex items-start gap-2.5 p-3.5 text-sm bg-[#FDF2F2] border border-[#EBC7C7] text-[#8F2424] rounded-md">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          {notice && (
            <div role="status" className="flex items-start gap-2.5 p-3.5 text-sm bg-[#FBF7EC] border border-[#E5D3A3] text-[#6E541A] rounded-md">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-[#A38030]" />
              <div className="space-y-1">
                <p>{notice}</p>
                {simulatedCode && (
                  <p className="font-mono text-xs break-all text-[#18241E]">
                    Reset code: {simulatedCode}
                  </p>
                )}
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {tab === 'register' && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="auth-name" className="block text-xs font-medium text-[#3A4740]">
                    Full name
                  </label>
                  <input
                    id="auth-name"
                    type="text"
                    required
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="e.g., Advocate Ananya Rao"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/15"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="auth-role" className="block text-xs font-medium text-[#3A4740]">
                    I am using Caseleaf AI as a
                  </label>
                  <select
                    id="auth-role"
                    value={role}
                    onChange={(e) => setRole(e.target.value as 'lawyer' | 'student' | 'researcher')}
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/15"
                  >
                    <option value="lawyer">Practising Lawyer / Associate</option>
                    <option value="student">Law Student (LL.B. / LL.M.)</option>
                    <option value="researcher">Legal Researcher / Paralegal</option>
                  </select>
                </div>
              </>
            )}

            <div className="space-y-1.5">
              <label htmlFor="auth-email" className="block text-xs font-medium text-[#3A4740]">
                Email address
              </label>
              <input
                id="auth-email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@chambers.in"
                className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/15"
              />
            </div>

            {tab !== 'reset' && (
              <div className="space-y-1.5">
                <label htmlFor="auth-password" className="block text-xs font-medium text-[#3A4740]">
                  Password
                </label>
                <input
                  id="auth-password"
                  type="password"
                  required
                  minLength={tab === 'register' ? 8 : 1}
                  autoComplete={tab === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={tab === 'register' ? 'Minimum 8 characters' : 'Enter your password'}
                  className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332] focus:ring-2 focus:ring-[#1B4332]/15"
                />
              </div>
            )}

            {tab === 'reset' && resetStep === 'confirm' && (
              <>
                <div className="space-y-1.5">
                  <label htmlFor="auth-reset-code" className="block text-xs font-medium text-[#3A4740]">
                    Reset code
                  </label>
                  <input
                    id="auth-reset-code"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className="w-full px-3.5 py-2.5 text-sm font-mono bg-white border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
                <div className="space-y-1.5">
                  <label htmlFor="auth-new-password" className="block text-xs font-medium text-[#3A4740]">
                    New password
                  </label>
                  <input
                    id="auth-new-password"
                    type="password"
                    required
                    minLength={8}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Minimum 8 characters"
                    className="w-full px-3.5 py-2.5 text-sm bg-white border border-[#D4DAD2] rounded-md focus:outline-none focus:border-[#1B4332]"
                  />
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full flex items-center justify-center gap-2 py-2.5 px-4 text-sm font-medium bg-[#1B4332] text-white rounded-md hover:bg-[#143326] disabled:opacity-60 transition-colors"
            >
              <span>
                {loading
                  ? 'Please wait...'
                  : tab === 'login'
                    ? 'Sign in'
                    : tab === 'register'
                      ? 'Create account & open workspace'
                      : resetStep === 'request'
                        ? 'Request reset link'
                        : 'Save new password'}
              </span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          <p className="text-xs text-[#69756E] leading-relaxed">
            Caseleaf AI keeps your matters private and never logs document contents or secret keys. Outputs are research aids only and do not constitute legal advice.
          </p>
        </div>
      </div>
    </div>
  );
}
