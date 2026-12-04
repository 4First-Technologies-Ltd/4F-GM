import { Platform } from 'react-native';
import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { API_BASE_URL, type ApiUser, type ReauthProof } from './api';

/**
 * Getting an ID token from Google or Apple on the phone. The backend verifies it
 * (gas-monitor-backend/src/lib/socialAuth.ts); nothing here is trusted on its own.
 *
 * Both native modules are loaded lazily: Expo Go and builds made before they were
 * added do not contain them, and the buttons must then just not appear.
 */

export class SignInCancelled extends Error {
  constructor() {
    super('cancelled');
    this.name = 'SignInCancelled';
  }
}

const GOOGLE_WEB_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID;
const GOOGLE_IOS_CLIENT_ID = process.env.EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID;

type GoogleModule = typeof import('@react-native-google-signin/google-signin');
type AppleModule = typeof import('expo-apple-authentication');

function loadGoogle(): GoogleModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('@react-native-google-signin/google-signin') as GoogleModule;
  } catch {
    return null;
  }
}

function loadApple(): AppleModule | null {
  if (Platform.OS !== 'ios') return null;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-apple-authentication') as AppleModule;
  } catch {
    return null;
  }
}

/**
 * Sends the real Google/Apple error to the admin "Sign-in errors" page. The person
 * still sees a short message. Fire and forget: reporting never blocks or throws,
 * and never sends a token.
 */
function reportSignInError(provider: 'google' | 'apple', err: unknown) {
  const e = (err ?? {}) as { code?: unknown; message?: unknown; userInfo?: unknown };
  const code = e.code != null ? String(e.code) : null;
  const message = typeof e.message === 'string' && e.message ? e.message : String(err);
  const detail = e.userInfo ? JSON.stringify(e.userInfo).slice(0, 2000) : null;
  fetch(`${API_BASE_URL}/api/auth/social/error`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      provider,
      platform: Platform.OS === 'ios' ? 'ios' : 'android',
      code: code?.slice(0, 80) ?? null,
      message: message.slice(0, 500),
      detail,
      appVersion: Constants.expoConfig?.version ?? null,
      osVersion: Device.osVersion ? `${Platform.OS} ${Device.osVersion}`.slice(0, 40) : null,
      deviceModel: Device.modelName?.slice(0, 80) ?? null,
    }),
  }).catch(() => {});
}

let googleConfigured = false;

/** Google is usable on this build: the module is present and a client id was built in. */
export function googleAvailable(): boolean {
  if (!GOOGLE_WEB_CLIENT_ID) return false;
  if (Platform.OS === 'ios' && !GOOGLE_IOS_CLIENT_ID) return false;
  return !!loadGoogle();
}

export async function appleAvailable(): Promise<boolean> {
  const apple = loadApple();
  if (!apple) return false;
  try {
    return await apple.isAvailableAsync();
  } catch {
    return false;
  }
}

/** Opens Google's account picker and returns an ID token for our backend. */
export async function getGoogleIdToken(): Promise<string> {
  const mod = loadGoogle();
  if (!mod || !GOOGLE_WEB_CLIENT_ID) throw new Error('Google sign-in is not available in this version of the app.');
  const { GoogleSignin, isErrorWithCode, statusCodes } = mod;
  if (!googleConfigured) {
    GoogleSignin.configure({ webClientId: GOOGLE_WEB_CLIENT_ID, iosClientId: GOOGLE_IOS_CLIENT_ID, scopes: ['email', 'profile'] });
    googleConfigured = true;
  }
  try {
    if (Platform.OS === 'android') await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
    // Always show the picker, so someone with several Google accounts can choose.
    await GoogleSignin.signOut().catch(() => {});
    const res = await GoogleSignin.signIn();
    if (res.type !== 'success') throw new SignInCancelled();
    const token = res.data.idToken ?? (await GoogleSignin.getTokens()).idToken;
    if (!token) throw new Error('Google did not return a sign-in token. Please try again.');
    return token;
  } catch (err) {
    if (err instanceof SignInCancelled) throw err;
    if (isErrorWithCode(err)) {
      if (err.code === statusCodes.SIGN_IN_CANCELLED || err.code === statusCodes.IN_PROGRESS) throw new SignInCancelled();
      reportSignInError('google', err);
      if (err.code === statusCodes.PLAY_SERVICES_NOT_AVAILABLE) {
        throw new Error('Google Play services is not available on this phone.');
      }
    } else {
      reportSignInError('google', err);
    }
    throw new Error('Google sign-in failed. Please try again.');
  }
}

export interface AppleCredential {
  identityToken: string;
  authorizationCode: string | null;
  /** Apple shares the name only the first time someone signs in to the app. */
  fullName: string | null;
}

export async function getAppleCredential(): Promise<AppleCredential> {
  const apple = loadApple();
  if (!apple) throw new Error('Sign in with Apple is only available on iPhone.');
  try {
    const cred = await apple.signInAsync({
      requestedScopes: [apple.AppleAuthenticationScope.FULL_NAME, apple.AppleAuthenticationScope.EMAIL],
    });
    if (!cred.identityToken) throw new Error('Apple did not return a sign-in token. Please try again.');
    const fullName = [cred.fullName?.givenName, cred.fullName?.familyName].filter(Boolean).join(' ').trim();
    return { identityToken: cred.identityToken, authorizationCode: cred.authorizationCode, fullName: fullName || null };
  } catch (err: any) {
    if (err?.code === 'ERR_REQUEST_CANCELED' || err?.code === 'ERR_CANCELED') throw new SignInCancelled();
    reportSignInError('apple', err);
    throw err instanceof Error && err.message.includes('Apple') ? err : new Error('Sign in with Apple failed. Please try again.');
  }
}

/** The account has no password: it must confirm sensitive actions with Google or Apple instead. */
export const needsProviderReauth = (user: Pick<ApiUser, 'signInMethods'> | null | undefined) =>
  user?.signInMethods?.password === false && (user.signInMethods.google || user.signInMethods.apple);

/**
 * Asks Google or Apple again, for an account without a password. Apple is used on
 * iPhone when linked; otherwise Google.
 */
export async function providerReauth(user: Pick<ApiUser, 'signInMethods'>): Promise<ReauthProof> {
  const m = user.signInMethods;
  if (m?.apple && (await appleAvailable())) return { appleIdentityToken: (await getAppleCredential()).identityToken };
  if (m?.google && googleAvailable()) return { googleIdToken: await getGoogleIdToken() };
  throw new Error(
    m?.apple
      ? 'This account uses Sign in with Apple. Confirm on an iPhone, or set a password with "Forgot password".'
      : 'Set a password with "Forgot password" on the sign-in screen, then try again.',
  );
}
