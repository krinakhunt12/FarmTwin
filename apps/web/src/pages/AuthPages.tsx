import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { ArrowRight, KeyRound, ShieldCheck } from 'lucide-react';
import { api, getErrorMessage } from '../services/api';
import { useAuthStore } from '../stores/authStore';
import { BrandMark, InlineBanner } from '../components/UI';

const loginSchema = z.object({
  email: z.string().email('Enter a valid email'),
  password: z.string().min(1, 'Password is required'),
});

const registerSchema = z.object({
  name: z.string().min(2, 'Enter your full name'),
  email: z.string().email('Enter a valid email'),
  password: z
    .string()
    .min(8, 'Minimum 8 characters')
    .regex(/[A-Za-z]/, 'Include a letter')
    .regex(/[0-9]/, 'Include a number'),
  role: z.enum(['farmer', 'expert']),
  region: z.string().optional(),
  language: z.enum(['en', 'hi', 'gu']),
});

function AuthSplitLayout({ title, subtitle, children }: { title: string; subtitle: string; children: React.ReactNode }) {
  return (
    <div className="min-h-screen grid lg:grid-cols-12 bg-sand dark:bg-darkbg">
      <div className="hidden lg:flex lg:col-span-5 bg-forest text-white p-10 flex-col justify-between">
        <Link to="/">
          <BrandMark light />
        </Link>
        <div className="space-y-4">
          <div className="text-xs font-mono uppercase tracking-[0.16em] text-lime">Digital Twin Platform</div>
          <h2 className="text-3xl font-bold leading-tight">Test every season before you plant a single seed.</h2>
          <p className="text-sm text-white/75 leading-relaxed">
            Model Gujarat and Indian farming belts with coupled virtual IoT sensors, water-balance irrigation, What-If drought sandboxes, and transparent INR economics.
          </p>
        </div>
        <div className="text-xs text-white/60 border-t border-white/15 pt-4">
          Demo data and virtual sensor readings are simulated for planning and educational evaluation.
        </div>
      </div>
      <div className="lg:col-span-7 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-md space-y-6">
          <div className="lg:hidden">
            <Link to="/">
              <BrandMark />
            </Link>
          </div>
          <div>
            <h1 className="text-2xl font-bold text-ink dark:text-white">{title}</h1>
            <p className="text-sm text-muted mt-1">{subtitle}</p>
          </div>
          {children}
        </div>
      </div>
    </div>
  );
}

export function LoginPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const [error, setError] = useState('');

  const {
    register,
    handleSubmit,
    setValue,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof loginSchema>>({ resolver: zodResolver(loginSchema) });

  const onSubmit = async (values: z.infer<typeof loginSchema>) => {
    setError('');
    try {
      const res = await api.post('/auth/login', values);
      const { user, accessToken } = res.data.data;
      setSession(user, accessToken);
      if (user.role === 'admin') navigate('/admin');
      else if (user.role === 'expert') navigate('/expert');
      else navigate('/dashboard');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const quickFill = (email: string) => {
    setValue('email', email);
    setValue('password', 'FarmTwin@2026');
  };

  return (
    <AuthSplitLayout title="Sign in to FarmTwin" subtitle="Access your digital twin farms, virtual sensors, and What-If lab.">
      {error && <InlineBanner tone="danger">{error}</InlineBanner>}
      <form onSubmit={handleSubmit(onSubmit)} className="ft-panel p-6 space-y-4">
        <div>
          <label className="ft-label">Email Address</label>
          <input type="email" {...register('email')} className="ft-input" placeholder="farmer@farmtwin.demo" />
          {errors.email && <p className="text-xs text-danger mt-1">{errors.email.message}</p>}
        </div>
        <div>
          <div className="flex items-center justify-between">
            <label className="ft-label">Password</label>
            <Link to="/forgot-password" className="text-xs text-forest dark:text-lime hover:underline">
              Forgot password?
            </Link>
          </div>
          <input type="password" {...register('password')} className="ft-input" placeholder="••••••••" />
          {errors.password && <p className="text-xs text-danger mt-1">{errors.password.message}</p>}
        </div>
        <button type="submit" disabled={isSubmitting} className="ft-btn-primary w-full">
          {isSubmitting ? 'Signing in...' : 'Sign In'}
          <ArrowRight className="w-4 h-4" />
        </button>
      </form>

      <div className="ft-panel p-4 space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-mono uppercase text-muted">
          <ShieldCheck className="w-3.5 h-3.5 text-olive" />
          Fictional Demo Accounts (Click to Autofill)
        </div>
        <div className="grid grid-cols-3 gap-2">
          <button type="button" onClick={() => quickFill('farmer@farmtwin.demo')} className="ft-btn-secondary !py-1.5 !text-xs">
            Farmer
          </button>
          <button type="button" onClick={() => quickFill('expert@farmtwin.demo')} className="ft-btn-secondary !py-1.5 !text-xs">
            Expert
          </button>
          <button type="button" onClick={() => quickFill('admin@farmtwin.demo')} className="ft-btn-secondary !py-1.5 !text-xs">
            Admin
          </button>
        </div>
        <div className="text-[11px] font-mono text-muted">Password: FarmTwin@2026</div>
      </div>

      <p className="text-sm text-muted text-center">
        New to FarmTwin?{' '}
        <Link to="/register" className="font-semibold text-forest dark:text-lime hover:underline">
          Create your account
        </Link>
      </p>
    </AuthSplitLayout>
  );
}

export function RegisterPage() {
  const navigate = useNavigate();
  const setSession = useAuthStore((s) => s.setSession);
  const [error, setError] = useState('');

  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<z.infer<typeof registerSchema>>({
    resolver: zodResolver(registerSchema),
    defaultValues: { role: 'farmer', language: 'en', region: 'Gujarat, India' },
  });

  const onSubmit = async (values: z.infer<typeof registerSchema>) => {
    setError('');
    try {
      const res = await api.post('/auth/register', values);
      setSession(res.data.data.user, res.data.data.accessToken);
      navigate(values.role === 'expert' ? '/expert' : '/dashboard');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <AuthSplitLayout title="Create Your FarmTwin Account" subtitle="Build digital farm twins and simulate real-world scenarios.">
      {error && <InlineBanner tone="danger">{error}</InlineBanner>}
      <form onSubmit={handleSubmit(onSubmit)} className="ft-panel p-6 space-y-4">
        <div>
          <label className="ft-label">Full Name</label>
          <input {...register('name')} className="ft-input" placeholder="e.g., Arjun Mehta" />
          {errors.name && <p className="text-xs text-danger mt-1">{errors.name.message}</p>}
        </div>
        <div>
          <label className="ft-label">Email Address</label>
          <input type="email" {...register('email')} className="ft-input" placeholder="you@example.com" />
          {errors.email && <p className="text-xs text-danger mt-1">{errors.email.message}</p>}
        </div>
        <div>
          <label className="ft-label">Password</label>
          <input type="password" {...register('password')} className="ft-input" placeholder="Min 8 chars, letters & numbers" />
          {errors.password && <p className="text-xs text-danger mt-1">{errors.password.message}</p>}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="ft-label">Role</label>
            <select {...register('role')} className="ft-input">
              <option value="farmer">Farmer</option>
              <option value="expert">Agricultural Expert</option>
            </select>
          </div>
          <div>
            <label className="ft-label">Language</label>
            <select {...register('language')} className="ft-input">
              <option value="en">English</option>
              <option value="hi">Hindi (हिंदी)</option>
              <option value="gu">Gujarati (ગુજરાતી)</option>
            </select>
          </div>
        </div>
        <div>
          <label className="ft-label">Region</label>
          <input {...register('region')} className="ft-input" placeholder="Rajkot, Gujarat" />
        </div>
        <button type="submit" disabled={isSubmitting} className="ft-btn-primary w-full">
          {isSubmitting ? 'Creating Account...' : 'Create Account'}
        </button>
      </form>
      <p className="text-sm text-muted text-center">
        Already have an account?{' '}
        <Link to="/login" className="font-semibold text-forest dark:text-lime hover:underline">
          Sign in
        </Link>
      </p>
    </AuthSplitLayout>
  );
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [previewToken, setPreviewToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [error, setError] = useState('');

  const requestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMessage('');
    try {
      const res = await api.post('/auth/forgot-password', { email });
      setMessage(res.data.data.message);
      if (res.data.data.resetTokenPreview) setPreviewToken(res.data.data.resetTokenPreview);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  const confirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/auth/reset-password', { token: previewToken, newPassword });
      setMessage('Password reset successfully. You can now sign in.');
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <AuthSplitLayout title="Reset Your Password" subtitle="Request a reset token and choose a new password.">
      {error && <InlineBanner tone="danger">{error}</InlineBanner>}
      {message && <InlineBanner tone="success">{message}</InlineBanner>}
      <form onSubmit={requestReset} className="ft-panel p-6 space-y-4">
        <div>
          <label className="ft-label">Account Email</label>
          <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} className="ft-input" placeholder="farmer@farmtwin.demo" />
        </div>
        <button type="submit" className="ft-btn-primary w-full">
          <KeyRound className="w-4 h-4" /> Send Reset Token
        </button>
      </form>

      {previewToken && (
        <form onSubmit={confirmReset} className="ft-panel p-6 space-y-4">
          <div className="text-xs font-mono text-muted">Dev Preview Token Auto-Loaded</div>
          <div>
            <label className="ft-label">Reset Token</label>
            <input value={previewToken} onChange={(e) => setPreviewToken(e.target.value)} className="ft-input font-mono text-xs" />
          </div>
          <div>
            <label className="ft-label">New Password</label>
            <input type="password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="ft-input" placeholder="Min 8 chars, letters & numbers" />
          </div>
          <button type="submit" className="ft-btn-accent w-full">Confirm New Password</button>
        </form>
      )}

      <p className="text-sm text-muted text-center">
        <Link to="/login" className="font-semibold text-forest dark:text-lime hover:underline">
          Back to Sign In
        </Link>
      </p>
    </AuthSplitLayout>
  );
}

export function ResetPasswordPage() {
  const [params] = useSearchParams();
  const [password, setPassword] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState('');
  const token = params.get('token') ?? '';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/auth/reset-password', { token, newPassword: password });
      setDone(true);
    } catch (err) {
      setError(getErrorMessage(err));
    }
  };

  return (
    <AuthSplitLayout title="Choose a new password" subtitle="Reset links expire after one hour.">
      {error && <InlineBanner tone="danger">{error}</InlineBanner>}
      {!token && <InlineBanner tone="warning">This link has no reset token. Request a new one.</InlineBanner>}
      {done ? (
        <InlineBanner tone="success">Password updated. <Link to="/login" className="underline">Sign in</Link></InlineBanner>
      ) : (
        <form onSubmit={submit} className="ft-panel p-6 space-y-4">
          <div>
            <label className="ft-label" htmlFor="new-password">New password</label>
            <input id="new-password" type="password" required minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} className="ft-input" />
          </div>
          <button type="submit" disabled={!token} className="ft-btn-primary w-full">Update password</button>
        </form>
      )}
    </AuthSplitLayout>
  );
}

export function VerifyEmailPage() {
  const [params] = useSearchParams();
  const [state, setState] = useState<'idle' | 'ok' | 'fail'>('idle');
  const token = params.get('token') ?? '';

  const verify = async () => {
    try {
      await api.post('/auth/verify-email', { token });
      setState('ok');
    } catch {
      setState('fail');
    }
  };

  return (
    <AuthSplitLayout title="Verify your email" subtitle="Confirm that this address belongs to you.">
      {state === 'ok' && <InlineBanner tone="success">Email verified. <Link to="/dashboard" className="underline">Continue</Link></InlineBanner>}
      {state === 'fail' && <InlineBanner tone="danger">This verification link is invalid or has already been used.</InlineBanner>}
      {state === 'idle' && (
        <button type="button" onClick={verify} disabled={!token} className="ft-btn-primary w-full">Verify email</button>
      )}
    </AuthSplitLayout>
  );
}
