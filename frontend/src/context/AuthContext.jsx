import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, getToken, setActiveCompanyId, setToken } from '../api/client.js';
import { setFormatSettings } from '../utils/format.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [company, setCompanyState] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [loading, setLoading] = useState(true);

  const applyCompany = useCallback((next) => {
    setCompanyState((prev) => {
      if (!next) return null;
      // Settings responses omit the role fields; keep the ones we already know.
      const merged = {
        ...next,
        effective_role: next.effective_role ?? prev?.effective_role,
        permissions: next.permissions ?? prev?.permissions,
        company_role: next.company_role ?? prev?.company_role,
      };
      setFormatSettings(merged);
      return merged;
    });
  }, []);

  const applyContext = useCallback((data) => {
    setUser(data.user || null);
    setSubscription(data.subscription || null);
    applyCompany(data.company || null);
    setCompanies(data.companies || []);
    if (data.company?.id) setActiveCompanyId(data.company.id);
  }, [applyCompany]);

  const refreshMe = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest('/auth/me');
      applyContext(data);
    } catch {
      setToken(null);
      setUser(null);
      setSubscription(null);
      setCompanyState(null);
      setCompanies([]);
    } finally {
      setLoading(false);
    }
  }, [applyContext]);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  useEffect(() => {
    const onCreditsRefresh = () => {
      refreshMe();
    };
    window.addEventListener('techx:credits-refresh', onCreditsRefresh);
    return () => window.removeEventListener('techx:credits-refresh', onCreditsRefresh);
  }, [refreshMe]);

  const setSession = useCallback((payload) => {
    if (payload.token) setToken(payload.token);
    applyContext(payload);
    // Login responses may not include the full company list/permissions.
    if (payload.token) refreshMe();
  }, [applyContext, refreshMe]);

  const switchCompany = useCallback(async (companyId) => {
    setActiveCompanyId(companyId);
    const data = await apiRequest('/auth/me');
    applyContext(data);
    return data.company;
  }, [applyContext]);

  const logout = useCallback(() => {
    setToken(null);
    setActiveCompanyId(null);
    setUser(null);
    setSubscription(null);
    setCompanyState(null);
    setCompanies([]);
  }, []);

  /** Whether the signed-in user's role in the active company grants `perm`. */
  const can = useCallback(
    (perm) => {
      if (user?.role === 'SUPER_ADMIN') return true;
      const perms = company?.permissions;
      if (!perms) return true; // older API response: fail open in the UI, the API still enforces
      return perms.includes(perm);
    },
    [user, company]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        subscription,
        company,
        companies,
        loading,
        role: company?.effective_role || null,
        can,
        setCompany: applyCompany,
        setSubscription,
        setSession,
        refreshMe,
        switchCompany,
        logout,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  return useContext(AuthContext);
}
