import fs from 'node:fs';
import path from 'node:path';

export type MembershipTier = 'guest' | 'standard' | 'premium';

export interface FirebaseWebConfig {
  projectId: string;
  appId: string;
  apiKey: string;
  authDomain: string;
  firestoreDatabaseId: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  oAuthClientId?: string;
}

export interface TierPolicy {
  tier: MembershipTier;
  maxFileMb: number;
  maxFiles: number;
  dailyLimit: number | null;
  allowProTools: boolean;
}

export const PRO_TOOL_SLUGS = new Set([
  'pdf-ocr',
  'pdf-to-pdfa',
  'pdf-extract-images',
]);

export const TIER_POLICIES: Record<MembershipTier, TierPolicy> = {
  guest: {
    tier: 'guest',
    maxFileMb: 10,
    maxFiles: 1,
    dailyLimit: 5,
    allowProTools: false,
  },
  standard: {
    tier: 'standard',
    maxFileMb: 25,
    maxFiles: 5,
    dailyLimit: 20,
    allowProTools: false,
  },
  premium: {
    tier: 'premium',
    maxFileMb: 100,
    maxFiles: 30,
    dailyLimit: null,
    allowProTools: true,
  },
};

export function loadFirebaseConfig(rootDir: string = process.cwd()): FirebaseWebConfig | null {
  try {
    const raw = process.env.BUNDLED_FIREBASE_CONFIG;
    if (raw) {
      return JSON.parse(raw) as FirebaseWebConfig;
    }
    const filePath = path.join(rootDir, 'firebase-applet-config.json');
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8')) as FirebaseWebConfig;
    }
  } catch {
    return null;
  }
  return null;
}

export interface VerifiedAuthUser {
  uid: string;
  email: string;
  emailVerified: boolean;
}

export async function verifyFirebaseIdToken(
  idToken: string,
  apiKey: string
): Promise<VerifiedAuthUser> {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    }
  );
  if (!res.ok) {
    throw new Error('Invalid or expired session token');
  }
  const data = (await res.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const user = data.users?.[0];
  if (!user?.localId) {
    throw new Error('Invalid authentication account');
  }
  return {
    uid: user.localId,
    email: user.email || '',
    emailVerified: Boolean(user.emailVerified),
  };
}

interface FirestoreFieldVal {
  stringValue?: string;
  integerValue?: string;
}

export interface UserMembershipState {
  tier: 'standard' | 'premium';
  dailyCount: number;
  dailyDate: string;
}

export async function getUserMembershipState(
  uid: string,
  idToken: string,
  cfg: FirebaseWebConfig
): Promise<UserMembershipState> {
  const today = new Date().toISOString().slice(0, 10);
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(
    cfg.firestoreDatabaseId
  )}/documents/users/${encodeURIComponent(uid)}`;

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${idToken}` },
  });

  if (res.status === 404) {
    return { tier: 'standard', dailyCount: 0, dailyDate: today };
  }
  if (!res.ok) {
    throw new Error('Could not verify membership status');
  }

  const doc = (await res.json()) as {
    fields?: Record<string, FirestoreFieldVal>;
  };
  const fields = doc.fields || {};
  const rawTier = fields.tier?.stringValue === 'premium' ? 'premium' : 'standard';
  const planStatus = fields.planStatus?.stringValue || 'active';
  const tier: 'standard' | 'premium' =
    rawTier === 'premium' && planStatus === 'active' ? 'premium' : 'standard';

  const savedDate = fields.dailyDate?.stringValue || today;
  const savedCount = Number(fields.dailyCount?.integerValue || '0');
  const dailyCount = savedDate === today && Number.isFinite(savedCount) ? savedCount : 0;

  return { tier, dailyCount, dailyDate: today };
}
