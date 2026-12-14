import type { Db } from './db.js';

export type MembershipTier = 'guest' | 'standard' | 'premium';

export interface TierPolicy {
  tier: MembershipTier;
  maxFileMb: number;
  maxFiles: number;
  dailyLimit: number | null;
  allowProTools: boolean;
}

export const PRO_TOOL_SLUGS = new Set(['pdf-ocr', 'pdf-to-pdfa', 'pdf-extract-images']);

export const TIER_POLICIES: Record<MembershipTier, TierPolicy> = {
  guest: { tier: 'guest', maxFileMb: 10, maxFiles: 1, dailyLimit: 5, allowProTools: false },
  standard: { tier: 'standard', maxFileMb: 25, maxFiles: 5, dailyLimit: 20, allowProTools: false },
  premium: { tier: 'premium', maxFileMb: 100, maxFiles: 30, dailyLimit: null, allowProTools: true },
};

export const GRACE_MS = 3 * 24 * 60 * 60 * 1000; // keep access 3 days after a failed renewal

export interface SubscriptionRow {
  id: string;
  user_id: string;
  provider: string;
  provider_customer_id: string | null;
  provider_sub_id: string | null;
  cycle: string;
  status: string;
  current_period_end: number | null;
  cancel_at_period_end: number;
}

/** A subscription grants Premium while it is in good standing and its paid period (+ grace) has not run out. */
export function subscriptionIsActive(sub: SubscriptionRow | undefined, now = Date.now()): boolean {
  if (!sub) return false;
  if (!['active', 'trialing', 'past_due'].includes(sub.status)) return false;
  if (sub.current_period_end == null) return false;
  return sub.current_period_end + GRACE_MS > now;
}

export async function getSubscription(db: Db, userId: string) {
  return db.get<SubscriptionRow>('SELECT * FROM subscriptions WHERE user_id = ?', [userId]);
}

export async function resolveTier(
  db: Db,
  user: { id: string; role: string } | null
): Promise<{ tier: MembershipTier; subscription?: SubscriptionRow }> {
  if (!user) return { tier: 'guest' };
  if (user.role === 'admin') return { tier: 'premium' };
  const subscription = await getSubscription(db, user.id);
  return { tier: subscriptionIsActive(subscription) ? 'premium' : 'standard', subscription };
}

/** Plans offered for purchase. Amounts are in the minor unit of each currency (cents / centimes). */
export interface Plan {
  cycle: 'monthly' | 'yearly';
  days: number;
}
export const PLANS: Plan[] = [
  { cycle: 'monthly', days: 30 },
  { cycle: 'yearly', days: 365 },
];
