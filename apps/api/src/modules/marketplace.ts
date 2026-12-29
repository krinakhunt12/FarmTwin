/** Sandbox marketplace. No real money is ever collected: payments are a demo or Razorpay test mode. */
import crypto from 'node:crypto';
import { Router } from 'express';
import mongoose, { Schema } from 'mongoose';
import { z } from 'zod';
import { integrations } from '../config/env';
import { authenticate, writeAuditLog } from '../middleware';
import { ApiError, asyncHandler, sendSuccess } from '../utils/http';
import { pageParams, searchRegex } from '../utils/query';
import { farmContext, id, optionalId, withTransaction, type Doc } from './core';
import { InventoryItem, moveStock } from './operations';

const oid = Schema.Types.ObjectId;
const model = (name: string, def: object, indexes: Array<[Record<string, 1 | -1>, object?]> = []) => {
  const schema = new Schema(def as never, { timestamps: true });
  indexes.forEach(([f, o]) => schema.index(f, o as never));
  return mongoose.model(name, schema) as unknown as mongoose.Model<any>; // eslint-disable-line @typescript-eslint/no-explicit-any
};
export const CATEGORIES = ['seeds', 'equipment', 'irrigation', 'produce', 'gardening', 'rentals'] as const;
export const SellerProfile = model('SellerProfile', { userId: { type: oid, unique: true }, shopName: String, region: String });
export const MarketplaceProduct = model('MarketplaceProduct', {
  sellerId: oid, sellerName: String, title: String, description: String, category: String, priceInr: Number, unit: String,
  stock: { type: Number, min: 0 }, active: { type: Boolean, default: true }, farmId: { type: oid, default: null }, inventoryItemId: { type: oid, default: null },
}, [[{ category: 1, createdAt: -1 }], [{ sellerId: 1 }]]);
export const Cart = model('Cart', { userId: { type: oid, unique: true }, items: [{ _id: false, productId: oid, qty: Number }], wishlist: [oid] });
export const Order = model('Order', {
  buyerId: oid, sellerId: oid, buyerName: String, sellerName: String, address: String,
  items: [{ _id: false, productId: oid, title: String, priceInr: Number, qty: Number }], totalInr: Number,
  status: { type: String, enum: ['pending_payment', 'paid', 'shipped', 'delivered', 'cancelled'], default: 'pending_payment' },
}, [[{ buyerId: 1, createdAt: -1 }], [{ sellerId: 1, createdAt: -1 }]]);
export const Payment = model('Payment', { orderId: oid, provider: String, providerOrderId: String, providerPaymentId: String, amountInr: Number, status: String }, [[{ providerOrderId: 1 }], [{ orderId: 1 }]]);
export const WebhookEvent = model('WebhookEvent', { eventId: { type: String, unique: true }, type: String });
export const ProductReview = model('ProductReview', { productId: oid, userId: oid, userName: String, rating: Number, text: String }, [[{ productId: 1, userId: 1 }, { unique: true }]]);

const RESTRICTED = /\b(pesticide|insecticide|herbicide|weedicide|fungicide|rodenticide|paraquat|endosulfan|monocrotophos|firearm|ammunition|explosive|tobacco|narcotic|opium|cannabis|antibiotic|live animal|wildlife)s?\b|कीटनाशक|જંતુનાશક/i;

/** Only Razorpay test keys are accepted, so a live key can never charge anyone. */
const razorpayReady = () => integrations.razorpayKeyId.startsWith('rzp_test_') && Boolean(integrations.razorpayKeySecret);
const hmac = (secret: string, data: string | Buffer) => crypto.createHmac('sha256', secret).update(data).digest('hex');
const sameDigest = (a: string, b: string) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** Marks an order paid once, however many times the provider or client reports it. */
async function markPaid(orderId: unknown, providerPaymentId: string) {
  const order: Doc = await Order.findOneAndUpdate({ _id: orderId, status: 'pending_payment' }, { $set: { status: 'paid' } }, { new: true });
  if (!order) return false;
  await Payment.updateOne({ orderId: order._id }, { $set: { status: 'paid', providerPaymentId } });
  for (const line of order.items) {
    const product: Doc = await MarketplaceProduct.findById(line.productId);
    if (!product?.inventoryItemId) continue;
    const ctx = { farm: { _id: product.farmId }, user: { sub: String(order.sellerId) }, canEdit: true } as never;
    // The sale stands even if stock was used up elsewhere; the seller sees the mismatch in inventory.
    await moveStock(ctx, String(product.inventoryItemId), { type: 'out', quantity: line.qty, reason: 'Marketplace sale', sourceType: 'order', sourceId: order.id }).catch(() => undefined);
  }
  return true;
}

export const marketplaceRouter = Router();

/** Unauthenticated: trusted only through the signature over the raw body. */
marketplaceRouter.post('/webhook', asyncHandler(async (req, res) => {
  const signature = String(req.headers['x-razorpay-signature'] ?? '');
  const raw = (req as unknown as { rawBody?: Buffer }).rawBody;
  if (!integrations.razorpayWebhookSecret || !raw || !sameDigest(signature, hmac(integrations.razorpayWebhookSecret, raw))) throw ApiError.unauthorized('Invalid webhook signature');
  const eventId = String(req.headers['x-razorpay-event-id'] ?? hmac('event', raw));
  if (await WebhookEvent.exists({ eventId })) return sendSuccess(res, { duplicate: true });
  const payment = req.body?.payload?.payment?.entity;
  if (req.body?.event === 'payment.captured' && payment?.order_id) {
    const record: Doc = await Payment.findOne({ providerOrderId: String(payment.order_id) });
    if (record && Number(payment.amount) === Math.round(record.amountInr * 100)) await markPaid(record.orderId, String(payment.id));
  }
  // Recorded after processing, so a failed delivery is retried; markPaid is itself idempotent.
  await WebhookEvent.create({ eventId, type: String(req.body?.event) }).catch(() => undefined);
  sendSuccess(res, { received: true });
}));

marketplaceRouter.use(authenticate);

marketplaceRouter.get('/status', (_req, res) => { sendSuccess(res, { provider: razorpayReady() ? 'razorpay_test' : 'demo', keyId: razorpayReady() ? integrations.razorpayKeyId : null, categories: CATEGORIES }); });
marketplaceRouter.put('/seller', asyncHandler(async (req, res) => {
  const body = z.object({ shopName: z.string().trim().min(2).max(80), region: z.string().trim().max(80).default('') }).parse(req.body);
  sendSuccess(res, await SellerProfile.findOneAndUpdate({ userId: req.user!.sub }, { $set: body }, { new: true, upsert: true }));
}));
marketplaceRouter.get('/seller', asyncHandler(async (req, res) => {
  const me = req.user!.sub;
  const [profile, products, orders] = await Promise.all([SellerProfile.findOne({ userId: me }), MarketplaceProduct.find({ sellerId: me }).sort({ createdAt: -1 }), Order.find({ sellerId: me }).sort({ createdAt: -1 }).limit(100)]);
  const sold = orders.filter((o) => ['paid', 'shipped', 'delivered'].includes(o.status));
  sendSuccess(res, { profile, products, orders, stats: { listings: products.length, paidOrders: sold.length, sandboxRevenueInr: sold.reduce((s, o) => s + o.totalInr, 0) } });
}));

const productSchema = z.object({
  title: z.string().trim().min(3).max(120), description: z.string().trim().max(2000).default(''), category: z.enum(CATEGORIES),
  priceInr: z.coerce.number().min(1).max(10_000_000), unit: z.string().trim().max(20).default('unit'), stock: z.coerce.number().int().min(0).max(1_000_000),
  active: z.boolean().default(true), farmId: optionalId, inventoryItemId: optionalId,
});
async function checkListing(body: Partial<z.infer<typeof productSchema>>, user: Express.Request['user']) {
  if (RESTRICTED.test(`${body.title ?? ''} ${body.description ?? ''}`)) throw ApiError.badRequest('This looks like a restricted or regulated item, which cannot be listed');
  if (body.inventoryItemId) {
    const ctx = await farmContext(body.farmId, user!, true);
    if (!(await InventoryItem.exists({ _id: body.inventoryItemId, farmId: ctx.farm._id }))) throw ApiError.badRequest('That inventory item is not on this farm');
  }
}
marketplaceRouter.get('/products', asyncHandler(async (req, res) => {
  const filter: Record<string, unknown> = { active: true };
  if (typeof req.query.category === 'string' && req.query.category) filter.category = req.query.category;
  const term = searchRegex(req.query.search);
  if (term) filter.$or = [{ title: term }, { description: term }];
  const page = pageParams(req, 24);
  const [products, total] = await Promise.all([MarketplaceProduct.find(filter).sort({ createdAt: -1 }).skip(page.skip).limit(page.limit), MarketplaceProduct.countDocuments(filter)]);
  const ratings = await ProductReview.aggregate([{ $match: { productId: { $in: products.map((p) => p._id) } } }, { $group: { _id: '$productId', rating: { $avg: '$rating' }, count: { $sum: 1 } } }]);
  sendSuccess(res, products.map((p) => { const r = ratings.find((x) => String(x._id) === p.id); return { ...p.toObject(), rating: r ? Math.round(r.rating * 10) / 10 : null, reviews: r?.count ?? 0 }; }), 200, { meta: page.meta(total) });
}));
marketplaceRouter.post('/products', asyncHandler(async (req, res) => {
  if (!(await SellerProfile.exists({ userId: req.user!.sub }))) throw ApiError.badRequest('Register as a seller first');
  const body = productSchema.parse(req.body);
  await checkListing(body, req.user);
  sendSuccess(res, await MarketplaceProduct.create({ ...body, sellerId: req.user!.sub, sellerName: req.user!.name }), 201);
}));
marketplaceRouter.patch('/products/:id', asyncHandler(async (req, res) => {
  const product: Doc = await MarketplaceProduct.findOne({ _id: id.parse(req.params.id), sellerId: req.user!.sub });
  if (!product) throw ApiError.notFound('Listing not found');
  const parsed = productSchema.partial().parse(req.body) as Record<string, unknown>;
  const data = Object.fromEntries(Object.entries(parsed).filter(([k]) => k in req.body));
  await checkListing({ title: product.title, description: product.description, farmId: product.farmId ? String(product.farmId) : null, ...data } as never, req.user);
  product.set(data);
  await product.save();
  sendSuccess(res, product);
}));

/* Cart, wishlist, reviews */
const cartOf = async (userId: string) => (await Cart.findOneAndUpdate({ userId }, {}, { new: true, upsert: true, setDefaultsOnInsert: true })) as Doc;
async function presentCart(cart: Doc) {
  const products = await MarketplaceProduct.find({ _id: { $in: [...cart.items.map((i: Doc) => i.productId), ...cart.wishlist] } });
  const find = (pid: unknown) => products.find((p) => p.id === String(pid));
  const items = cart.items.map((i: Doc) => ({ product: find(i.productId), qty: i.qty })).filter((i: Doc) => i.product);
  return { items, totalInr: items.reduce((s: number, i: Doc) => s + i.qty * i.product.priceInr, 0), wishlist: cart.wishlist.map(find).filter(Boolean) };
}
marketplaceRouter.get('/cart', asyncHandler(async (req, res) => { sendSuccess(res, await presentCart(await cartOf(req.user!.sub))); }));
marketplaceRouter.put('/cart/:productId', asyncHandler(async (req, res) => {
  const productId = id.parse(req.params.productId);
  const qty = z.number().int().min(0).max(10_000).parse(req.body.qty);
  if (qty > 0 && !(await MarketplaceProduct.exists({ _id: productId, active: true }))) throw ApiError.notFound('Product not available');
  const cart = await cartOf(req.user!.sub);
  cart.items = [...cart.items.filter((i: Doc) => String(i.productId) !== productId), ...(qty ? [{ productId, qty }] : [])];
  await cart.save();
  sendSuccess(res, await presentCart(cart));
}));
marketplaceRouter.put('/wishlist/:productId', asyncHandler(async (req, res) => {
  const productId = id.parse(req.params.productId);
  const wanted = z.boolean().parse(req.body.wanted);
  await cartOf(req.user!.sub);
  await Cart.updateOne({ userId: req.user!.sub }, wanted ? { $addToSet: { wishlist: productId } } : { $pull: { wishlist: productId } });
  sendSuccess(res, await presentCart(await cartOf(req.user!.sub)));
}));
marketplaceRouter.get('/products/:id/reviews', asyncHandler(async (req, res) => { sendSuccess(res, await ProductReview.find({ productId: id.parse(req.params.id) }).sort({ createdAt: -1 }).limit(100)); }));
marketplaceRouter.put('/products/:id/review', asyncHandler(async (req, res) => {
  const productId = id.parse(req.params.id);
  const body = z.object({ rating: z.number().int().min(1).max(5), text: z.string().trim().max(1000).default('') }).parse(req.body);
  if (!(await Order.exists({ buyerId: req.user!.sub, 'items.productId': productId, status: { $in: ['paid', 'shipped', 'delivered'] } }))) throw ApiError.forbidden('Only buyers of this product can review it');
  sendSuccess(res, await ProductReview.findOneAndUpdate({ productId, userId: req.user!.sub }, { $set: { ...body, userName: req.user!.name } }, { new: true, upsert: true }));
}));

/* Orders */
marketplaceRouter.post('/checkout', asyncHandler(async (req, res) => {
  const address = z.string().trim().min(5).max(300).parse(req.body.address);
  const cart = await cartOf(req.user!.sub);
  if (!cart.items.length) throw ApiError.badRequest('Your cart is empty');
  const orders = await withTransaction(async (session) => {
    const lines: Doc[] = [];
    const reserved: Doc[] = [];
    try {
      for (const item of cart.items) {
        // Conditional decrement: stock can never go below zero, even under concurrent checkouts.
        const product: Doc = await MarketplaceProduct.findOneAndUpdate({ _id: item.productId, active: true, stock: { $gte: item.qty }, sellerId: { $ne: req.user!.sub } }, { $inc: { stock: -item.qty } }, { session, new: true });
        if (!product) throw ApiError.conflict('An item is out of stock, unavailable, or your own listing');
        reserved.push(item);
        lines.push({ sellerId: String(product.sellerId), sellerName: product.sellerName, productId: product._id, title: product.title, priceInr: product.priceInr, qty: item.qty });
      }
    } catch (err) {
      // Without transaction support, put reserved stock back by hand.
      if (!session) for (const r of reserved) await MarketplaceProduct.updateOne({ _id: r.productId }, { $inc: { stock: r.qty } });
      throw err;
    }
    const sellers = [...new Set(lines.map((l) => l.sellerId))];
    const created = await Order.create(sellers.map((sellerId) => {
      const items = lines.filter((l) => l.sellerId === sellerId);
      return { buyerId: req.user!.sub, buyerName: req.user!.name, sellerId, sellerName: items[0].sellerName, address, items, totalInr: items.reduce((s, l) => s + l.priceInr * l.qty, 0) };
    }), { session: session ?? undefined, ordered: true });
    await Cart.updateOne({ userId: req.user!.sub }, { $set: { items: [] } }, { session: session ?? undefined });
    return created;
  });
  sendSuccess(res, orders, 201);
}));
marketplaceRouter.get('/orders', asyncHandler(async (req, res) => { sendSuccess(res, await Order.find({ buyerId: req.user!.sub }).sort({ createdAt: -1 }).limit(100)); }));

const myPending = async (orderId: string, userId: string) => {
  const order: Doc = await Order.findOne({ _id: id.parse(orderId), buyerId: userId, status: 'pending_payment' });
  if (!order) throw ApiError.notFound('No unpaid order with that id');
  return order;
};
marketplaceRouter.post('/orders/:id/pay', asyncHandler(async (req, res) => {
  const order = await myPending(req.params.id, req.user!.sub);
  if (!razorpayReady()) {
    await Payment.updateOne({ orderId: order._id }, { $set: { provider: 'demo', amountInr: order.totalInr, status: 'created' } }, { upsert: true });
    await markPaid(order._id, `demo_${order.id}`);
    return sendSuccess(res, { provider: 'demo', message: 'Demonstration payment recorded. No money moved.' });
  }
  const response = await fetch('https://api.razorpay.com/v1/orders', {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { 'Content-Type': 'application/json', Authorization: `Basic ${Buffer.from(`${integrations.razorpayKeyId}:${integrations.razorpayKeySecret}`).toString('base64')}` },
    body: JSON.stringify({ amount: Math.round(order.totalInr * 100), currency: 'INR', receipt: order.id }),
  }).catch(() => null);
  if (!response?.ok) throw new ApiError(502, 'PAYMENT_UNAVAILABLE', 'The payment sandbox did not respond');
  const data = (await response.json()) as { id: string; amount: number };
  await Payment.updateOne({ orderId: order._id }, { $set: { provider: 'razorpay_test', providerOrderId: data.id, amountInr: order.totalInr, status: 'created' } }, { upsert: true });
  sendSuccess(res, { provider: 'razorpay_test', keyId: integrations.razorpayKeyId, providerOrderId: data.id, amount: data.amount });
}));
marketplaceRouter.post('/orders/:id/verify', asyncHandler(async (req, res) => {
  const order = await myPending(req.params.id, req.user!.sub);
  const body = z.object({ razorpay_order_id: z.string().max(80), razorpay_payment_id: z.string().max(80), razorpay_signature: z.string().max(128) }).parse(req.body);
  const record: Doc = await Payment.findOne({ orderId: order._id, providerOrderId: body.razorpay_order_id });
  if (!razorpayReady() || !record || !sameDigest(body.razorpay_signature, hmac(integrations.razorpayKeySecret, `${body.razorpay_order_id}|${body.razorpay_payment_id}`))) throw ApiError.badRequest('Payment verification failed');
  await markPaid(order._id, body.razorpay_payment_id);
  sendSuccess(res, { paid: true });
}));
marketplaceRouter.post('/orders/:id/status', asyncHandler(async (req, res) => {
  const status = z.enum(['shipped', 'delivered', 'cancelled']).parse(req.body.status);
  const order: Doc = await Order.findOne({ _id: id.parse(req.params.id), $or: [{ buyerId: req.user!.sub }, { sellerId: req.user!.sub }] });
  if (!order) throw ApiError.notFound('Order not found');
  const seller = String(order.sellerId) === req.user!.sub;
  const from = status === 'shipped' ? ['paid'] : status === 'delivered' ? ['shipped'] : ['pending_payment'];
  if (status !== 'cancelled' && !seller) throw ApiError.forbidden('Only the seller can update delivery');
  const updated: Doc = await Order.findOneAndUpdate({ _id: order._id, status: { $in: from } }, { $set: { status } }, { new: true });
  if (!updated) throw ApiError.conflict(`A ${order.status} order cannot be marked ${status}`);
  if (status === 'cancelled') for (const l of updated.items) await MarketplaceProduct.updateOne({ _id: l.productId }, { $inc: { stock: l.qty } });
  await writeAuditLog(req, 'ORDER_STATUS', 'Order', updated.id, { status });
  sendSuccess(res, updated);
}));
