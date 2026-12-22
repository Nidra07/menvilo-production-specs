import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { api, setCsrf } from './api.js';
import { Loading } from './components.jsx';
import { Landing, Login, ResetPassword, InviteAccept, NotFound, DemoEntry } from './pages/Marketing.jsx';
import { GuestMenu, GuestHome, ReceiptPage, SandboxAuthorize } from './pages/Guest.jsx';
import { StaffLayout } from './pages/Staff.jsx';
import { KdsPage } from './pages/StaffMore.jsx';
import { PlatformLayout } from './pages/Platform.jsx';

const AuthContext = createContext({ me: null, loading: true, refresh: async () => {}, logout: async () => {} });
export function useAuth() { return useContext(AuthContext); }

export default function App() {
  const [state, setState] = useState({ me: null, loading: true });

  const refresh = useCallback(async () => {
    try {
      const data = await api.get('/api/auth/me');
      setCsrf(data.csrf_token);
      setState({ me: data, loading: false });
      return data;
    } catch {
      setCsrf(null);
      setState({ me: null, loading: false });
      return null;
    }
  }, []);

  const logout = useCallback(async () => {
    try { await api.post('/api/auth/logout', {}); } catch { /* ignore */ }
    setCsrf(null);
    setState({ me: null, loading: false });
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return (
    <AuthContext.Provider value={{ ...state, refresh, logout, setMe: (me) => setState({ me, loading: false }) }}>
      <Routes>
        <Route path="/" element={<Landing />} />
        <Route path="/login" element={<Login />} />
        <Route path="/platform/login" element={<Login platform />} />
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/invite/:code" element={<InviteAccept />} />
        <Route path="/demo" element={<DemoEntry />} />
        <Route path="/r/:slug" element={<GuestHome />} />
        <Route path="/r/:slug/t/:token" element={<GuestMenu />} />
        <Route path="/receipt/:token" element={<ReceiptPage />} />
        <Route path="/autopay/sandbox/authorize" element={<SandboxAuthorize />} />
        <Route path="/kds" element={<RequireStaff><KdsPage /></RequireStaff>} />
        <Route path="/app/*" element={<RequireStaff><StaffLayout /></RequireStaff>} />
        <Route path="/platform/*" element={<RequirePlatform><PlatformLayout /></RequirePlatform>} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </AuthContext.Provider>
  );
}

function RequireStaff({ children }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!me || !me.user || me.user.role === 'platform_owner' || !me.user.restaurant_id) {
    return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  }
  return children;
}

function RequirePlatform({ children }) {
  const { me, loading } = useAuth();
  const loc = useLocation();
  if (loading) return <Loading />;
  if (!me || me.user?.role !== 'platform_owner') {
    return <Navigate to={`/platform/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;
  }
  return children;
}
