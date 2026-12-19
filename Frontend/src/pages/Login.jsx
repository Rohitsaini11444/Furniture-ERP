import React, { useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { User, Lock, Eye, EyeOff, AlertCircle } from 'lucide-react';

function Login() {
  const [form, setForm] = useState({ username: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const { login, loading, error, setError } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const from = location.state?.from?.pathname || '/';

  const searchParams = new URLSearchParams(location.search);
  const reason = searchParams.get('reason');
  const reasonMessage = reason === 'session_revoked' || reason === 'revoked'
    ? 'Your session was terminated by an Administrator.'
    : reason === 'account_disabled'
    ? 'Your account has been disabled by an Administrator.'
    : null;

  const handleChange = (e) => {
    setError(null);
    setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const result = await login(form.username, form.password);
    if (result.success) {
      if (result.user?.role === 'dispatcher' && (from === '/' || !from)) {
        navigate('/container-sheets', { replace: true });
      } else {
        navigate(from, { replace: true });
      }
    }
  };

  return (
    <div className="login-page">
      {/* Left Panel — Branding */}
      <div className="login-branding">
        <div className="login-branding-inner">
          <div className="login-logo">
            <span className="login-logo-icon">🪵</span>
          </div>
          <h1 className="login-brand-title">Pinkcity Enterprises</h1>
          <p className="login-brand-subtitle">
            Manufacturing Intelligence Platform
          </p>
          <div className="login-workflow">
            {['Sanding', 'Polish', 'Fitting', 'Packaging', 'Dispatch'].map((step, i) => (
              <div key={step} className="login-workflow-step">
                <div className="login-workflow-dot" style={{ animationDelay: `${i * 0.2}s` }} />
                <span>{step}</span>
                {i < 4 && <div className="login-workflow-line" />}
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Right Panel — Form */}
      <div className="login-form-panel">
        <div className="login-form-card">
          <div className="login-form-header">
            <h2>Welcome back</h2>
            <p>Sign in to your account to continue</p>
          </div>

          {reasonMessage && !error && (
            <div className="login-error" style={{ backgroundColor: '#fff7ed', borderColor: '#fdba74', color: '#c2410c' }}>
              <AlertCircle size={16} />
              <span>{reasonMessage}</span>
            </div>
          )}

          {error && (
            <div className="login-error">
              <AlertCircle size={16} />
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="login-form" autoComplete="off">
            <div className="login-field">
              <label htmlFor="username" className="login-label">Username</label>
              <div className="login-input-wrapper">
                <User size={16} className="login-input-icon" />
                <input
                  id="username"
                  name="username"
                  type="text"
                  value={form.username}
                  onChange={handleChange}
                  className="login-input"
                  placeholder="Enter your username"
                  required
                  autoComplete="off"
                  autoFocus
                />
              </div>
            </div>

            <div className="login-field">
              <label htmlFor="password" className="login-label">Password</label>
              <div className="login-input-wrapper">
                <Lock size={16} className="login-input-icon" />
                <input
                  id="password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  value={form.password}
                  onChange={handleChange}
                  className="login-input"
                  placeholder="Enter your password"
                  required
                  autoComplete="new-password"
                />
                <button
                  type="button"
                  className="login-eye-btn"
                  onClick={() => setShowPassword((s) => !s)}
                  tabIndex={-1}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              className="login-submit-btn"
              disabled={loading || !form.username || !form.password}
            >
              {loading ? (
                <span className="login-spinner" />
              ) : (
                'Sign In'
              )}
            </button>
          </form>

          <div className="login-roles-info">
            <p className="login-roles-title">Role Permissions</p>
            <div className="login-role-badges">
              <span className="login-role-badge admin-badge">Admin — Full Access</span>
              <span className="login-role-badge supervisor-badge">Supervisor — Batch Manage</span>
              <span className="login-role-badge contractor-badge">Contractor — View Only</span>
              <span className="login-role-badge store-manager-badge" style={{ backgroundColor: '#fff7ed', color: '#ea580c', border: '1px solid #ffedd5', padding: '0.2rem 0.6rem', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 600 }}>Store Manager — Store & Inventory</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default Login;
