import React, { createContext, useContext, useEffect, useState, useCallback } from 'react';
import { apiRequest, getToken, setToken } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [subscription, setSubscription] = useState(null);
  const [company, setCompany] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      return;
    }
    try {
      const data = await apiRequest('/auth/me');
      setUser(data.user);
      setSubscription(data.subscription);
      setCompany(data.company);
    } catch {
      setToken(null);
      setUser(null);
      setSubscription(null);
      setCompany(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const setSession = useCallback((payload) => {
    if (payload.token) setToken(payload.token);
    setUser(payload.user || null);
    setSubscription(payload.subscription || null);
    setCompany(payload.company || null);
  }, []);

  const logout = useCallback(() => {
    setToken(null);
    setUser(null);
    setSubscription(null);
    setCompany(null);
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        subscription,
        company,
        loading,
        setCompany,
        setSubscription,
        setSession,
        refreshMe,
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
