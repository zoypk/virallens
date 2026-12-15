'use client';

import { ArrowRight, Eye, EyeOff, FileCheck2, LockKeyhole, Search } from 'lucide-react';
import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { auth } from './api-client';
import { Brand } from './brand';

type Fields = 'name' | 'email' | 'password';
type FieldErrors = Partial<Record<Fields, string>>;

export function AuthForm({ signup }: { signup: boolean }) {
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const name = String(fields.get('name') ?? '').trim();
    const emailInput = form.elements.namedItem('email');
    const email = String(fields.get('email') ?? '').trim();
    const password = String(fields.get('password') ?? '');
    const errors: FieldErrors = {};
    if (signup && !name) errors.name = 'Enter your name.';
    if (!email || (emailInput instanceof HTMLInputElement && emailInput.validity.typeMismatch)) errors.email = 'Enter a valid email address.';
    if (!password) errors.password = 'Enter your password.';
    else if (signup && password.length < 8) errors.password = 'Use at least 8 characters.';
    setFieldErrors(errors);
    setError('');
    const first = Object.keys(errors)[0];
    if (first) {
      const element = form.elements.namedItem(first);
      if (element instanceof HTMLInputElement) element.focus();
      return;
    }

    setBusy(true);
    try {
      const result = signup ? await auth.signUp.email({ name, email, password }) : await auth.signIn.email({ email, password });
      if (!result.error) {
        window.location.replace('/app/');
        return;
      }
      if (result.error.status === 429) setError('Too many attempts. Please wait before trying again.');
      else if (result.error.code === 'PASSWORD_TOO_SHORT') setFieldErrors({ password: 'Use at least 8 characters.' });
      else if (result.error.code === 'PASSWORD_TOO_LONG') setFieldErrors({ password: 'Use 128 characters or fewer.' });
      else if (result.error.status >= 500) setError('The service is unavailable right now. Please try again.');
      else if (signup) setError('Could not create this account. Check your details or try logging in.');
      else setError('The email or password is incorrect.');
    } catch {
      setError('Could not reach ViralLens. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="site-shell">
      <header className="site-header page-width"><Brand /><Link href="/privacy" className="site-nav-link">Privacy</Link></header>
      <main id="main-content" tabIndex={-1} className="auth-layout page-width">
        <section className="auth-aside" aria-label="Your PDF workspace">
          <span className="auth-decoration" aria-hidden="true"><FileCheck2 /></span>
          <h2 className="display">From question<br />to <em>source page.</em></h2>
          <p>Upload a PDF, ask in plain language, and check the original document behind the answer.</p>
          <ul className="auth-points">
            <li><LockKeyhole size={17} aria-hidden="true" /> Private library</li>
            <li><Search size={17} aria-hidden="true" /> Search across your documents</li>
          </ul>
        </section>
        <section className="auth-card" aria-labelledby="auth-title">
          <h1 id="auth-title">{signup ? 'Create your account' : 'Log in to ViralLens'}</h1>
          <p className="muted">{signup ? 'Get started with your own PDFs.' : 'Open your document library and conversations.'}</p>
          <form onSubmit={submit} noValidate className="auth-fields">
            {signup && (
              <div className="field">
                <label htmlFor="auth-name">Name</label>
                <input id="auth-name" name="name" autoComplete="name" placeholder="Your name" required maxLength={80}
                  aria-invalid={!!fieldErrors.name} aria-describedby={fieldErrors.name ? 'error-name' : undefined} />
                {fieldErrors.name && <p id="error-name" className="field-error" role="alert">{fieldErrors.name}</p>}
              </div>
            )}
            <div className="field">
              <label htmlFor="auth-email">Email</label>
              <input id="auth-email" name="email" type="email" autoComplete="username" placeholder="you@example.com" required maxLength={254}
                aria-invalid={!!fieldErrors.email} aria-describedby={fieldErrors.email ? 'error-email' : undefined} />
              {fieldErrors.email && <p id="error-email" className="field-error" role="alert">{fieldErrors.email}</p>}
            </div>
            <div className="field">
              <label htmlFor="auth-password">Password</label>
              <div className="password-field">
                <input id="auth-password" name="password" type={showPassword ? 'text' : 'password'} required maxLength={128}
                  autoComplete={signup ? 'new-password' : 'current-password'} aria-invalid={!!fieldErrors.password}
                  aria-describedby={fieldErrors.password ? 'error-password' : signup ? 'password-hint' : undefined} />
                <button className="icon-button" type="button" aria-label={showPassword ? 'Hide password' : 'Show password'}
                  onClick={() => setShowPassword(!showPassword)}>
                  {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
                </button>
              </div>
              {fieldErrors.password ? <p id="error-password" className="field-error" role="alert">{fieldErrors.password}</p>
                : signup && <p id="password-hint" className="field-hint">At least 8 characters.</p>}
            </div>
            {error && <p role="alert" className="notice danger">{error}</p>}
            <button className="button primary auth-submit" type="submit" disabled={busy}>
              {busy ? 'Please wait…' : signup ? 'Create account' : 'Log in'} <ArrowRight size={17} aria-hidden="true" />
            </button>
          </form>
          <p className="auth-switch">{signup ? 'Already have an account?' : 'New to ViralLens?'}{' '}
            <Link className="text-link" href={signup ? '/login' : '/signup'}>{signup ? 'Log in' : 'Create an account'}</Link>
          </p>
          <p className="auth-disclosure">This demo uses email for sign-in and omits email verification and password recovery.</p>
        </section>
      </main>
    </div>
  );
}
