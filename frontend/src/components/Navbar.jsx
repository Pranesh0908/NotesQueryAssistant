import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';

export function Navbar() {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const navigate = useNavigate();

  const handleLogout = async () => {
    await logout();
    navigate('/login');
  };

  return (
    <header className="navbar">
      <div className="navbar-inner">
        <Link to="/" className="brand">
          <span className="brand-mark">NQ</span>
          <span className="brand-text">Notes Query Assistant</span>
        </Link>

        {user && (
          <nav className="nav-links" aria-label="Primary Navigation">
            <NavLink
              to="/documents"
              className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
            >
              Documents
            </NavLink>
            <NavLink
              to="/chat"
              className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
            >
              Chat
            </NavLink>
            <NavLink
              to="/stats"
              className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
            >
              Stats
            </NavLink>
          </nav>
        )}

        <div className="nav-actions">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={toggleTheme}
            aria-label={`Switch to ${theme === 'dark' ? 'light' : 'dark'} mode`}
            title="Toggle dark mode"
          >
            <span aria-hidden="true">{theme === 'dark' ? '☀' : '🌙'}</span>
            <span className="theme-label">{theme === 'dark' ? ' Light' : ' Dark'}</span>
          </button>

          {user ? (
            <>
              <div className="user-pill" title={user.email}>
                <span className="user-avatar">{user.name?.charAt(0).toUpperCase() || 'U'}</span>
                <span className="user-name">{user.name}</span>
              </div>
              <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
                Logout
              </button>
            </>
          ) : (
            <div className="auth-nav-buttons">
              <Link to="/login" className="btn btn-secondary btn-sm">
                Log in
              </Link>
              <Link to="/signup" className="btn btn-primary btn-sm">
                Sign up
              </Link>
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
