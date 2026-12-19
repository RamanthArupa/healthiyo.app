import { createHmac, timingSafeEqual, randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { packById } from '../shared/credits';
import { admin } from './supabaseAdmin';
import { recordEvent } from './observability';
import { creditsBalanceFor } from './scan';

const KEY_ID = process.env.RAZORPAY_KEY_ID;
const KEY_SECRET = process.env.RAZORPAY_KEY_SECRET;
const WEBHOOK_SECRET = process.env.RAZORPAY_WEBHOOK_SECRET;
const CURRENCY = process.env.PAY_CURRENCY ?? 'USD';

function safeEqualHex(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

/** HMAC-SHA256 of order_id|payment_id with the key secret, compared in constant time. */
export function verifyCheckoutSignature(orderId: string, paymentId: string, signature: string): boolean {
  if (!KEY_SECRET) return false;
  const expected = createHmac('sha256', KEY_SECRET).update(`${orderId}|${paymentId}`).digest('hex');
  return safeEqualHex(expected, signature);
}

/** Webhook signature is HMAC-SHA256 of the raw body with the webhook secret. */
export function verifyWebhookSignature(rawBody: Buffer, signature: string): boolean {
  if (!WEBHOOK_SECRET) return false;
  const expected = createHmac('sha256', WEBHOOK_SECRET).update(rawBody).digest('hex');
  return safeEqualHex(expected, signature);
}

/** True when the payment's amount and currency equal the stored order's. */
export function paymentMatchesOrder(
  payment: { amount?: unknown; currency?: unknown },
  order: { amount: unknown; currency: unknown },
): boolean {
  const amountOk = Number(payment.amount) === Number(order.amount);
  const currencyOk =
    typeof payment.currency === 'string' &&
    payment.currency.toUpperCase() === String(order.currency ?? '').toUpperCase();
  return amountOk && currencyOk;
}

/** Adds the order's credits once using ref pay:<payment_id>. When the webhook supplies the payment entity, its amount and currency must match the stored order. */
async function creditPurchase(orderId: string, paymentId: string, payment?: { amount?: unknown; currency?: unknown }): Promise<void> {
  if (!admin) throw new Error('Server database is not configured');
  const { data: order, error: findError } = await admin
    .from('payment_orders')
    .select('order_id, owner_id, credits, status, pack_id, amount, currency')
    .eq('order_id', orderId)
    .maybeSingle();
  if (findError) throw findError;
  if (!order) return;

  if (payment && !paymentMatchesOrder(payment, order)) {
    console.warn('webhook_payment_mismatch');
    return;
  }

  const { error: ledgerError } = await admin.from('credit_ledger').upsert(
    {
      owner_id: order.owner_id,
      delta: order.credits,
      reason: 'purchase',
      ref: `pay:${paymentId}`,
      meta: { order_id: orderId, pack_id: order.pack_id },
    },
    { onConflict: 'owner_id,ref', ignoreDuplicates: true },
  );
  if (ledgerError) throw ledgerError;

  if (order.status !== 'paid') {
    const { error: updateError } = await admin
      .from('payment_orders')
      .update({ status: 'paid' })
      .eq('order_id', orderId);
    if (updateError) throw updateError;
    void recordEvent(order.owner_id, 'purchase');
  }
}

/** POST /api/checkout/order — creates a Razorpay order and records it. */
export const createOrder: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const pack = packById(String(req.body?.packId ?? ''));
  if (!pack) {
    res.status(400).json({ error: 'Unknown pack' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  if (!KEY_ID || !KEY_SECRET) {
    res.status(503).json({ error: 'Payments are not configured' });
    return;
  }

  try {
    // A guest can't buy credits until the account is saved.
    const { data: userData, error: userError } = await admin.auth.admin.getUserById(ownerId);
    if (userError) throw userError;
    if (userData.user?.is_anonymous) {
      res.status(403).json({ error: 'Save your account before buying credits' });
      return;
    }

    const receipt = `healthiyo_${randomUUID().slice(0, 24)}`;
    const rzpRes = await fetch('https://api.razorpay.com/v1/orders', {
      method: 'POST',
      headers: {
        Authorization: `Basic ${Buffer.from(`${KEY_ID}:${KEY_SECRET}`).toString('base64')}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        amount: pack.amount,
        currency: CURRENCY,
        receipt,
        notes: { owner_id: ownerId, pack_id: pack.id },
      }),
    });
    if (!rzpRes.ok) {
      const text = await rzpRes.text();
      console.error('Razorpay order failed', rzpRes.status, text);
      res.status(502).json({ error: 'Could not create payment order' });
      return;
    }
    const order = (await rzpRes.json()) as { id: string; amount: number; currency: string };

    const { error: insertError } = await admin.from('payment_orders').insert({
      order_id: order.id,
      owner_id: ownerId,
      pack_id: pack.id,
      credits: pack.credits,
      amount: pack.amount,
      currency: CURRENCY,
      status: 'created',
    });
    if (insertError) throw insertError;

    res.json({
      orderId: order.id,
      amount: pack.amount,
      currency: CURRENCY,
      keyId: KEY_ID,
      pack,
    });
  } catch (err) {
    console.error('Checkout order failed', err);
    res.status(500).json({ error: 'Could not create payment order' });
  }
};

/** POST /api/checkout/verify — checks the Checkout signature and adds credits once. */
export const verifyPayment: RequestHandler = async (req, res) => {
  const ownerId: string = res.locals.userId;
  const orderId = String(req.body?.razorpay_order_id ?? '');
  const paymentId = String(req.body?.razorpay_payment_id ?? '');
  const signature = String(req.body?.razorpay_signature ?? '');

  if (!orderId || !paymentId || !signature) {
    res.status(400).json({ error: 'Missing payment fields' });
    return;
  }
  if (!admin) {
    res.status(503).json({ error: 'Server database is not configured' });
    return;
  }
  if (!verifyCheckoutSignature(orderId, paymentId, signature)) {
    res.status(400).json({ error: 'Invalid payment signature' });
    return;
  }

  try {
    const { data: order, error } = await admin
      .from('payment_orders')
      .select('order_id, owner_id')
      .eq('order_id', orderId)
      .eq('owner_id', ownerId)
      .maybeSingle();
    if (error) throw error;
    if (!order) {
      res.status(404).json({ error: 'Order not found' });
      return;
    }
    await creditPurchase(orderId, paymentId);
    res.json({ ok: true, balance: await creditsBalanceFor(ownerId) });
  } catch (err) {
    console.error('Payment verification failed', err);
    res.status(500).json({ error: 'Could not verify payment' });
  }
};

/** POST /api/webhooks/razorpay — raw-body HMAC check, same crediting as a backup. */
export const razorpayWebhook: RequestHandler = async (req, res) => {
  const signature = String(req.headers['x-razorpay-signature'] ?? '');
  const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
  if (!WEBHOOK_SECRET) {
    res.status(503).json({ error: 'Webhook is not configured' });
    return;
  }
  if (!verifyWebhookSignature(raw, signature)) {
    res.status(400).json({ error: 'Invalid webhook signature' });
    return;
  }

  try {
    const body = JSON.parse(raw.toString('utf8')) as {
      event?: string;
      payload?: {
        order?: { entity?: { id?: string } };
        payment?: { entity?: { id?: string; order_id?: string; amount?: unknown; currency?: unknown } };
      };
    };
    const event = body.event ?? '';
    if (event !== 'order.paid' && event !== 'payment.captured') {
      res.json({ received: true });
      return;
    }
    const orderId = event === 'order.paid' ? body.payload?.order?.entity?.id : body.payload?.payment?.entity?.order_id;
    const paymentEntity = body.payload?.payment?.entity;
    const paymentId = paymentEntity?.id;
    if (orderId && paymentId && admin) {
      await creditPurchase(orderId, paymentId, { amount: paymentEntity?.amount, currency: paymentEntity?.currency });
    }
    res.json({ received: true });
  } catch (err) {
    console.error('Webhook failed', err);
    res.status(500).json({ error: 'Webhook failed' });
  }
};
