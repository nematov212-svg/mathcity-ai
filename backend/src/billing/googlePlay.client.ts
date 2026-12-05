import { GoogleAuth, OAuth2Client } from 'google-auth-library';
import { config } from '../config/env.js';

const ANDROID_PUBLISHER_SCOPE = 'https://www.googleapis.com/auth/androidpublisher';
const ANDROID_PUBLISHER_BASE_URL = 'https://androidpublisher.googleapis.com/androidpublisher/v3';

export interface GooglePlayLineItem {
  productId?: string;
  expiryTime?: string;
  latestSuccessfulOrderId?: string;
  offerDetails?: {
    basePlanId?: string;
    offerId?: string | null;
  };
  autoRenewingPlan?: {
    recurringPrice?: {
      currencyCode?: string;
      units?: string;
      nanos?: number;
    };
  };
}

export interface GooglePlaySubscriptionV2 {
  subscriptionState?: string;
  acknowledgementState?: string;
  latestOrderId?: string;
  startTime?: string;
  testPurchase?: unknown;
  externalAccountIdentifiers?: {
    obfuscatedExternalAccountId?: string;
  };
  lineItems?: GooglePlayLineItem[];
}

export interface GooglePlayPublisher {
  getSubscription(token: string): Promise<GooglePlaySubscriptionV2>;
  acknowledge(productId: string, token: string, obfuscatedAccountId: string): Promise<void>;
  verifyPubsubToken(idToken: string): Promise<{ email: string; audience: string }>;
}

let googleAuth: GoogleAuth | undefined;
const oidcClient = new OAuth2Client();

function getGoogleAuth(): GoogleAuth {
  if (googleAuth) return googleAuth;
  if (!config.googlePlayServiceAccountJson) {
    throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is not configured');
  }

  let credentials: Record<string, unknown>;
  try {
    const parsed: unknown = JSON.parse(config.googlePlayServiceAccountJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('service-account credentials must be a JSON object');
    }
    credentials = parsed as Record<string, unknown>;
  } catch {
    throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON must contain valid service-account JSON');
  }
  if (typeof credentials.client_email !== 'string' || typeof credentials.private_key !== 'string') {
    throw new Error('GOOGLE_PLAY_SERVICE_ACCOUNT_JSON is missing required service-account fields');
  }

  googleAuth = new GoogleAuth({
    credentials,
    scopes: [ANDROID_PUBLISHER_SCOPE],
  });
  return googleAuth;
}

async function publisherRequest<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const authClient = await getGoogleAuth().getClient();
  const accessTokenResult = await authClient.getAccessToken();
  const accessToken = typeof accessTokenResult === 'string'
    ? accessTokenResult
    : accessTokenResult.token;
  if (!accessToken) throw new Error('Google Play API access token was not issued');

  const response = await fetch(`${ANDROID_PUBLISHER_BASE_URL}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      Accept: 'application/json',
      ...(init?.body ? { 'Content-Type': 'application/json' } : {}),
      ...init?.headers,
    },
  });
  if (!response.ok) {
    throw new Error(`Google Play Developer API returned HTTP ${response.status}`);
  }
  if (response.status === 204) return undefined as T;
  return await response.json() as T;
}

export const googlePlayPublisher: GooglePlayPublisher = {
  async getSubscription(token) {
    const packageName = encodeURIComponent(config.googlePlayPackageName);
    return publisherRequest<GooglePlaySubscriptionV2>(
      `/applications/${packageName}/purchases/subscriptionsv2/tokens/${encodeURIComponent(token)}`
    );
  },

  async acknowledge(productId, token, obfuscatedAccountId) {
    const packageName = encodeURIComponent(config.googlePlayPackageName);
    const subscriptionId = encodeURIComponent(productId);
    await publisherRequest<void>(
      `/applications/${packageName}/purchases/subscriptions/${subscriptionId}/tokens/${encodeURIComponent(token)}:acknowledge`,
      {
        method: 'POST',
        body: JSON.stringify({
          externalAccountIds: { obfuscatedAccountId },
        }),
      }
    );
  },

  async verifyPubsubToken(idToken) {
    if (!config.googlePlayPubsubAudience || !config.googlePlayPubsubServiceAccountEmail) {
      throw new Error('Google Play RTDN authentication is not configured');
    }
    const ticket = await oidcClient.verifyIdToken({
      idToken,
      audience: config.googlePlayPubsubAudience,
    });
    const payload = ticket.getPayload();
    const allowedIssuers = new Set(['accounts.google.com', 'https://accounts.google.com']);
    if (
      !payload ||
      !payload.email_verified ||
      payload.email !== config.googlePlayPubsubServiceAccountEmail ||
      !allowedIssuers.has(payload.iss || '') ||
      payload.aud !== config.googlePlayPubsubAudience
    ) {
      throw new Error('Google Pub/Sub OIDC identity does not match the configured sender');
    }
    return { email: payload.email, audience: config.googlePlayPubsubAudience };
  },
};
