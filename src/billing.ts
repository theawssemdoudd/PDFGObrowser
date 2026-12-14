import crypto from 'node:crypto';
import express, { type Request, type Response } from 'express';
import rateLimit from 'express-rate-limit';
import Stripe from 'stripe';
import { getDb, type Db } from './db.js';
import { requireUser, sameOriginOnly } from './auth.js';
import { PLANS, subscriptionIsActive, type SubscriptionRow } from './membership.js';

type Cycle = 'monthly' | 'yearly';
type ProviderId = 'stripe' | 'chargily' | 'mock';

const DAY = 24 * 60 * 60 * 1000;
const isProd = () => process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
const newId = () => crypto.randomUUID();
const asCycle = (v: unknown): Cycle | null => (v === 'monthly' || v === 'yearly' ? v : null);

// ---------- configuration ----------
const stripeKey = () => process.env.STRIPE_SECRET_KEY || '';
const stripePrice = (c: Cycle) => (c === 'monthly' ? process.env.STRIPE_PRICE_MONTHLY : process.env.STRIPE_PRICE_YEARLY) || '';
const chargilyKey = () => process.env.CHARGILY_SECRET_KEY || '';
const chargilyAmount = (c: Cycle) =>
  Number((c === 'monthly' ? process.env.CHARGILY_MONTHLY_DZD : process.env.CHARGILY_YEARLY_DZD) || 0);
const chargilyBase = () =>
  /test/i.test(process.env.CHARGILY_MODE || (chargilyKey().startsWith('test_') ? 'test' : 'live'))
    ? 'https://pay.chargily.net/test/api/v2'
    : 'https://pay.chargily.net/api/v2';

const stripeEnabled = () => Boolean(stripeKey() && stripePrice('monthly') && stripePrice('yearly'));
const chargilyEnabled = () => Boolean(chargilyKey() && chargilyAmount('monthly') > 0 && chargilyAmount('yearly') > 0);
const mockEnabled = () => process.env.BILLING_MOCK === '1' && !isProd();

let stripeClient: Stripe | null = null;
function stripe(): Stripe {
  if (!stripeClient) stripeClient = new Stripe(stripeKey());
  return stripeClient;
}

function appBase(req: Request): string {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
  return `${req.protocol}://${req.get('host')}`;
}

// ---------- subscription persistence ----------
interface SubUpsert {
  userId: string;
  provider: ProviderId;
  customerId?: string | null;
  subId?: string | null;
  cycle: Cycle;
  status: string;
  periodEnd: number | null;
  cancelAtPeriodEnd: boolean;
}

async function upsertSubscription(db: Db, s: SubUpsert) {
  const now = Date.now();
  await db.run(
    `INSERT INTO subscriptions
       (id, user_id, provider, provider_customer_id, provider_sub_id, cycle, status, current_period_end, cancel_at_period_end, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (user_id) DO UPDATE SET
       provider = excluded.provider,
       provider_customer_id = excluded.provider_customer_id,
       provider_sub_id = excluded.provider_sub_id,
       cycle = excluded.cycle,
       status = excluded.status,
       current_period_end = excluded.current_period_end,
       cancel_at_period_end = excluded.cancel_at_period_end,
       updated_at = excluded.updated_at`,
    [newId(), s.userId, s.provider, s.customerId ?? null, s.subId ?? null, s.cycle, s.status, s.periodEnd, s.cancelAtPeriodEnd ? 1 : 0, now, now]
  );
}

async function recordPayment(
  db: Db,
  p: { userId: string; provider: ProviderId; ref: string; amount: number; currency: string; status: string; cycle?: Cycle | null }
) {
  await db.run(
    `INSERT INTO payments (id, user_id, provider, provider_ref, amount, currency, status, cycle, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (provider, provider_ref) DO UPDATE SET status = excluded.status, amount = excluded.amount`,
    [newId(), p.userId, p.provider, p.ref, p.amount, p.currency.toUpperCase(), p.status, p.cycle ?? null, Date.now()]
  );
}

/** Prepaid (non-recurring) purchase: extends access by the plan length. */
async function activatePrepaid(db: Db, userId: string, provider: ProviderId, cycle: Cycle) {
  const days = PLANS.find((p) => p.cycle === cycle)!.days;
  const existing = await db.get<SubscriptionRow>('SELECT * FROM subscriptions WHERE user_id = ?', [userId]);
  const now = Date.now();
  const base =
    existing && existing.provider === provider && existing.current_period_end && existing.current_period_end > now
      ? existing.current_period_end
      : now;
  await upsertSubscription(db, {
    userId,
    provider,
    cycle,
    status: 'active',
    periodEnd: base + days * DAY,
    cancelAtPeriodEnd: true, // prepaid: does not auto-renew
  });
}

// ---------- Stripe ----------
async function syncStripeSubscription(db: Db, subId: string, hintUserId?: string | null) {
  const sub = (await stripe().subscriptions.retrieve(subId)) as any;
  const item = sub.items?.data?.[0];
  const interval = item?.price?.recurring?.interval;
  const cycle: Cycle = asCycle(sub.metadata?.cycle) ?? (interval === 'year' ? 'yearly' : 'monthly');
  const customerId = typeof sub.customer === 'string' ? sub.customer : sub.customer?.id;
  let userId: string | undefined = hintUserId || sub.metadata?.user_id;
  if (!userId) {
    const row = await db.get<{ user_id: string }>(
      'SELECT user_id FROM subscriptions WHERE provider = ? AND (provider_sub_id = ? OR provider_customer_id = ?)',
      ['stripe', subId, customerId ?? '']
    );
    userId = row?.user_id;
  }
  if (!userId) {
    console.warn('[billing] Stripe subscription without a known user:', subId);
    return;
  }
  const periodEndSec: number | undefined = sub.current_period_end ?? item?.current_period_end;
  await upsertSubscription(db, {
    userId,
    provider: 'stripe',
    customerId,
    subId,
    cycle,
    status: String(sub.status),
    periodEnd: periodEndSec ? periodEndSec * 1000 : null,
    cancelAtPeriodEnd: Boolean(sub.cancel_at_period_end),
  });
}

export async function stripeWebhook(req: Request, res: Response) {
  if (!stripeEnabled() || !process.env.STRIPE_WEBHOOK_SECRET) {
    res.status(503).json({ detail: 'Stripe webhook is not configured.' });
    return;
  }
  let event: Stripe.Event;
  try {
    event = stripe().webhooks.constructEvent(req.body as Buffer, String(req.get('stripe-signature') || ''), process.env.STRIPE_WEBHOOK_SECRET);
  } catch {
    res.status(400).json({ detail: 'Invalid signature.' });
    return;
  }

  try {
    const db = await getDb();
    const seen = await db.get('SELECT 1 AS x FROM webhook_events WHERE provider = ? AND event_id = ?', ['stripe', event.id]);
    if (seen) {
      res.json({ received: true, duplicate: true });
      return;
    }

    const obj = event.data.object as any;
    switch (event.type) {
      case 'checkout.session.completed': {
        if (obj.mode === 'subscription' && obj.subscription) {
          const subId = typeof obj.subscription === 'string' ? obj.subscription : obj.subscription.id;
          await syncStripeSubscription(db, subId, obj.client_reference_id || obj.metadata?.user_id);
        }
        break;
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await syncStripeSubscription(db, obj.id);
        break;
      case 'invoice.paid':
      case 'invoice.payment_succeeded': {
        const customerId = typeof obj.customer === 'string' ? obj.customer : obj.customer?.id;
        const subRef = obj.subscription ?? obj.parent?.subscription_details?.subscription;
        const subId = typeof subRef === 'string' ? subRef : subRef?.id;
        const row = await db.get<{ user_id: string; cycle: string }>(
          'SELECT user_id, cycle FROM subscriptions WHERE provider = ? AND provider_customer_id = ?',
          ['stripe', customerId ?? '']
        );
        const userId = row?.user_id || obj.parent?.subscription_details?.metadata?.user_id || obj.subscription_details?.metadata?.user_id;
        if (userId && obj.amount_paid > 0) {
          await recordPayment(db, {
            userId,
            provider: 'stripe',
            ref: obj.id,
            amount: obj.amount_paid,
            currency: obj.currency,
            status: 'paid',
            cycle: asCycle(row?.cycle),
          });
        }
        if (subId) await syncStripeSubscription(db, subId, userId);
        break;
      }
      default:
        break;
    }
    // Mark as processed only after success, so a failure makes Stripe retry.
    await db.run('INSERT INTO webhook_events (provider, event_id, received_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING', ['stripe', event.id, Date.now()]);
    res.json({ received: true });
  } catch (err) {
    console.error('[billing] stripe webhook failed', err);
    res.status(500).json({ detail: 'Webhook processing failed.' });
  }
}

// ---------- Chargily Pay (Algerian cards: CIB / Edahabia) ----------
export async function chargilyWebhook(req: Request, res: Response) {
  const secret = chargilyKey();
  if (!chargilyEnabled()) {
    res.status(503).json({ detail: 'Chargily webhook is not configured.' });
    return;
  }
  const raw = req.body as Buffer;
  const got = String(req.get('signature') || '');
  const expected = crypto.createHmac('sha256', secret).update(raw).digest('hex');
  const a = Buffer.from(got, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(403).json({ detail: 'Invalid signature.' });
    return;
  }

  try {
    const evt = JSON.parse(raw.toString('utf8')) as { id?: string; type?: string; data?: { id?: string; amount?: number; currency?: string } };
    const checkoutId = evt.data?.id;
    if (!checkoutId) {
      res.json({ received: true });
      return;
    }
    const db = await getDb();
    await db.tx(async (tx) => {
      const pay = await tx.get<{ id: string; user_id: string; status: string; cycle: string | null; amount: number }>(
        'SELECT id, user_id, status, cycle, amount FROM payments WHERE provider = ? AND provider_ref = ?',
        ['chargily', checkoutId]
      );
      if (!pay) return; // not one of ours
      if (evt.type === 'checkout.paid') {
        if (pay.status === 'paid') return; // idempotent
        if (typeof evt.data?.amount === 'number' && evt.data.amount < pay.amount) {
          console.warn('[billing] Chargily amount mismatch for', checkoutId);
          return;
        }
        await tx.run('UPDATE payments SET status = ? WHERE id = ?', ['paid', pay.id]);
        const cycle = asCycle(pay.cycle) ?? 'monthly';
        await activatePrepaid(tx, pay.user_id, 'chargily', cycle);
      } else if (evt.type === 'checkout.failed' || evt.type === 'checkout.canceled' || evt.type === 'checkout.expired') {
        if (pay.status === 'pending') await tx.run('UPDATE payments SET status = ? WHERE id = ?', ['failed', pay.id]);
      }
    });
    res.json({ received: true });
  } catch (err) {
    console.error('[billing] chargily webhook failed', err);
    res.status(500).json({ detail: 'Webhook processing failed.' });
  }
}

// ---------- routes ----------
const priceCache: { at: number; data: Record<string, { amount: number; currency: string } | null> } = { at: 0, data: {} };

async function stripePrices() {
  if (Date.now() - priceCache.at < 10 * 60 * 1000 && Object.keys(priceCache.data).length) return priceCache.data;
  const out: Record<string, { amount: number; currency: string } | null> = {};
  for (const c of ['monthly', 'yearly'] as Cycle[]) {
    try {
      const p = await stripe().prices.retrieve(stripePrice(c));
      out[c] = p.unit_amount != null ? { amount: p.unit_amount, currency: p.currency.toUpperCase() } : null;
    } catch (err) {
      console.error('[billing] could not load Stripe price', c, err);
      out[c] = null;
    }
  }
  priceCache.at = Date.now();
  priceCache.data = out;
  return out;
}

const checkoutLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { detail: 'Too many requests. Please wait a few minutes.', code: 'rate_limited' },
});

export function createBillingRouter(): express.Router {
  const r = express.Router();
  r.use(sameOriginOnly);

  r.get('/config', async (_req, res, next) => {
    try {
      const providers: Array<Record<string, unknown>> = [];
      if (stripeEnabled()) {
        const prices = await stripePrices();
        providers.push({ id: 'stripe', label: 'Card (Visa / Mastercard)', recurring: true, prices });
      }
      if (chargilyEnabled()) {
        providers.push({
          id: 'chargily',
          label: 'CIB / Edahabia (Algeria)',
          recurring: false,
          prices: {
            monthly: { amount: chargilyAmount('monthly') * 100, currency: 'DZD' },
            yearly: { amount: chargilyAmount('yearly') * 100, currency: 'DZD' },
          },
        });
      }
      if (mockEnabled()) {
        providers.push({
          id: 'mock',
          label: 'Test payment (development only)',
          recurring: false,
          prices: { monthly: { amount: 900, currency: 'USD' }, yearly: { amount: 7900, currency: 'USD' } },
        });
      }
      res.setHeader('Cache-Control', 'no-store');
      res.json({ providers });
    } catch (e) {
      next(e);
    }
  });

  r.post('/checkout', checkoutLimiter, requireUser, async (req, res, next) => {
    try {
      const user = req.pdfgo!.user!;
      const provider = String(req.body?.provider || '') as ProviderId;
      const cycle = asCycle(req.body?.cycle);
      if (!cycle) {
        res.status(400).json({ detail: 'Unknown billing cycle.', code: 'bad_cycle' });
        return;
      }
      const db = await getDb();
      const existing = await db.get<SubscriptionRow>('SELECT * FROM subscriptions WHERE user_id = ?', [user.id]);
      if (
        existing &&
        existing.provider === 'stripe' &&
        subscriptionIsActive(existing) &&
        !existing.cancel_at_period_end &&
        provider === 'stripe'
      ) {
        res.status(409).json({ detail: 'You already have an active subscription. Manage it from your account.', code: 'already_subscribed' });
        return;
      }
      const base = appBase(req);

      if (provider === 'stripe' && stripeEnabled()) {
        const session = await stripe().checkout.sessions.create({
          mode: 'subscription',
          line_items: [{ price: stripePrice(cycle), quantity: 1 }],
          success_url: `${base}/settings?checkout=success`,
          cancel_url: `${base}/settings?checkout=cancel`,
          client_reference_id: user.id,
          ...(existing?.provider === 'stripe' && existing.provider_customer_id
            ? { customer: existing.provider_customer_id }
            : { customer_email: user.email }),
          metadata: { user_id: user.id, cycle },
          subscription_data: { metadata: { user_id: user.id, cycle } },
          allow_promotion_codes: true,
        });
        res.json({ url: session.url });
        return;
      }

      if (provider === 'chargily' && chargilyEnabled()) {
        const amount = chargilyAmount(cycle);
        const resp = await fetch(`${chargilyBase()}/checkouts`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${chargilyKey()}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            amount,
            currency: 'dzd',
            description: `PDFGO Premium (${cycle})`,
            success_url: `${base}/settings?checkout=success`,
            failure_url: `${base}/settings?checkout=cancel`,
            webhook_endpoint: `${base}/api/billing/webhook/chargily`,
            locale: req.body?.lang === 'ar' ? 'ar' : req.body?.lang === 'fr' ? 'fr' : 'en',
          }),
        });
        const data = (await resp.json().catch(() => ({}))) as { id?: string; checkout_url?: string; message?: string };
        if (!resp.ok || !data.id || !data.checkout_url) {
          console.error('[billing] Chargily checkout failed', resp.status, data);
          res.status(502).json({ detail: 'Payment provider error. Please try again.', code: 'provider_error' });
          return;
        }
        await recordPayment(db, { userId: user.id, provider: 'chargily', ref: data.id, amount, currency: 'DZD', status: 'pending', cycle });
        res.json({ url: data.checkout_url });
        return;
      }

      if (provider === 'mock' && mockEnabled()) {
        const amount = cycle === 'yearly' ? 7900 : 900;
        await recordPayment(db, { userId: user.id, provider: 'mock', ref: `mock_${newId()}`, amount, currency: 'USD', status: 'paid', cycle });
        await activatePrepaid(db, user.id, 'mock', cycle);
        res.json({ url: `${base}/settings?checkout=success` });
        return;
      }

      res.status(400).json({ detail: 'This payment method is not available.', code: 'bad_provider' });
    } catch (e) {
      next(e);
    }
  });

  // Stripe: change card / invoices / cancel in Stripe's hosted portal.
  r.post('/portal', checkoutLimiter, requireUser, async (req, res, next) => {
    try {
      const sub = req.pdfgo!.subscription;
      if (!stripeEnabled() || sub?.provider !== 'stripe' || !sub.provider_customer_id) {
        res.status(400).json({ detail: 'No card subscription to manage.', code: 'no_portal' });
        return;
      }
      const portal = await stripe().billingPortal.sessions.create({
        customer: sub.provider_customer_id,
        return_url: `${appBase(req)}/settings`,
      });
      res.json({ url: portal.url });
    } catch (e) {
      next(e);
    }
  });

  // Cancel at period end / resume (Stripe subscriptions).
  r.post('/cancel', checkoutLimiter, requireUser, async (req, res, next) => {
    try {
      const sub = req.pdfgo!.subscription;
      if (!stripeEnabled() || sub?.provider !== 'stripe' || !sub.provider_sub_id) {
        res.status(400).json({ detail: 'This plan does not renew automatically.', code: 'not_recurring' });
        return;
      }
      const cancel = req.body?.cancel !== false;
      await stripe().subscriptions.update(sub.provider_sub_id, { cancel_at_period_end: cancel });
      const db = await getDb();
      await db.run('UPDATE subscriptions SET cancel_at_period_end = ?, updated_at = ? WHERE user_id = ?', [cancel ? 1 : 0, Date.now(), sub.user_id]);
      res.json({ ok: true, cancelAtPeriodEnd: cancel });
    } catch (e) {
      next(e);
    }
  });

  return r;
}
