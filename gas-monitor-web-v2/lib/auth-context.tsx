'use client';

import { createContext, useContext, useEffect, useState, ReactNode, useCallback } from 'react';
import {
  authApi,
  ApiRequestError,
  onSessionExpired,
  ApiUser,
  UserRole,
  RegisterResult,
  OtpSentResult,
  UpdateProfilePayload,
  AcceptInviteResult
} from './api';
import { getAccessToken, getSavedUser, saveSession, getRefreshToken } from './storage';

interface AuthContextValue {
  user: ApiUser | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<ApiUser>;
  /** Google / Apple sign-in; throws ApiRequestError code TERMS_REQUIRED for a new person until `acceptedTerms`. */
  socialSignIn: (...args: Parameters<typeof authApi.socialSignIn>) => Promise<ApiUser>;
  register: (name: string, email: string, password: string, role?: UserRole) => Promise<RegisterResult>;
  verifyOtp: (email: string, otp: string) => Promise<ApiUser>;
  resendOtp: (email: string, purpose: 'SIGNUP_VERIFICATION' | 'PASSWORD_RESET') => Promise<OtpSentResult>;
  /** Accept a branch-manager invitation from its emailed token; signs in a new manager. */
  acceptInvite: (token: string, input: { name: string; password: string }) => Promise<AcceptInviteResult>;
  logout: () => Promise<void>;
  updateProfile: (payload: UpdateProfilePayload) => Promise<ApiUser>;
  /** Re-fetches the user and persists it, so role-status changes (e.g. rider approval) take effect. */
  refreshUser: () => Promise<ApiUser>;
  /** Switch into another role the account holds; resolves with the user as that role. */
  switchRole: (role: UserRole) => Promise<ApiUser>;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<ApiUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getAccessToken();
    const savedUser = getSavedUser();
    if (token && savedUser) {
      setUser(savedUser);
      authApi
        .me()
        .then(setUser)
        .catch((err) => {
          // Only a session the server ended signs the user out. A network blip or a
          // server error keeps them signed in with the saved user.
          if (err instanceof ApiRequestError && err.code === 'SESSION_EXPIRED') setUser(null);
        })
        .finally(() => setLoading(false));
    } else {
      setLoading(false);
    }
  }, []);

  // A session ended mid-use (signed out elsewhere, password changed, 90 days idle):
  // dropping the user sends signed-in pages to /sign-in.
  useEffect(() => onSessionExpired(() => setUser(null)), []);

  const login = useCallback(async (email: string, password: string) => {
    const data = await authApi.login(email, password);
    setUser(data.user);
    return data.user;
  }, []);

  const socialSignIn = useCallback(async (...args: Parameters<typeof authApi.socialSignIn>) => {
    const data = await authApi.socialSignIn(...args);
    setUser(data.user);
    return data.user;
  }, []);

  const register = useCallback(async (name: string, email: string, password: string, role: UserRole = 'CONSUMER') => {
    return authApi.register(name, email, password, role);
  }, []);

  const verifyOtp = useCallback(async (email: string, otp: string) => {
    const data = await authApi.verifyOtp(email, otp);
    setUser(data.user);
    return data.user;
  }, []);

  const resendOtp = useCallback(async (email: string, purpose: 'SIGNUP_VERIFICATION' | 'PASSWORD_RESET') => {
    return authApi.resendOtp(email, purpose);
  }, []);

  const acceptInvite = useCallback(async (token: string, input: { name: string; password: string }) => {
    const result = await authApi.acceptInvite(token, input);
    if (result.status === 'CREATED') setUser(result.user);
    return result;
  }, []);

  const logout = useCallback(async () => {
    await authApi.logout().catch(() => {});
    setUser(null);
  }, []);

  const updateProfile = useCallback(async (payload: UpdateProfilePayload) => {
    const updated = await authApi.updateProfile(payload);
    setUser(updated);
    const refreshToken = getRefreshToken();
    const accessToken = getAccessToken();
    if (refreshToken && accessToken) saveSession(accessToken, refreshToken, updated);
    return updated;
  }, []);

  const refreshUser = useCallback(async () => {
    const fresh = await authApi.me();
    setUser(fresh);
    const refreshToken = getRefreshToken();
    const accessToken = getAccessToken();
    if (refreshToken && accessToken) saveSession(accessToken, refreshToken, fresh);
    return fresh;
  }, []);

  const switchRole = useCallback(async (role: UserRole) => {
    const updated = await authApi.switchRole(role);
    setUser(updated);
    const refreshToken = getRefreshToken();
    const accessToken = getAccessToken();
    if (refreshToken && accessToken) saveSession(accessToken, refreshToken, updated);
    return updated;
  }, []);

  return (
    <AuthContext.Provider
      value={{
        user,
        loading,
        login,
        socialSignIn,
        register,
        verifyOtp,
        resendOtp,
        acceptInvite,
        logout,
        updateProfile,
        refreshUser,
        switchRole
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
