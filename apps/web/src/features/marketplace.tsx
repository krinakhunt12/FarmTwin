import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { InlineBanner, PageHeader, Panel } from '../components/UI';
import { api } from '../services/api';
import { useUIStore } from '../stores/uiStore';
import { toast } from '../stores/toastStore';
import { formatInr, titleCase } from '../utils/format';
import { RecordForm, Tag, useAction, useRecords, type Row } from './Records';
import { Table } from './shared';

const useGet = <T,>(url: string, params: object = {}) => useQuery({ queryKey: ['records', url, params], queryFn: async () => (await api.get(url, { params })).data.data as T });

/** Opens Razorpay's test checkout; only reached when the server has test keys. */
async function razorpayCheckout(order: Row, pay: Row) {
  /* eslint-disable @typescript-eslint/no-explicit-any */
  if (!(window as any).Razorpay) {
    await new Promise<void>((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'https://checkout.razorpay.com/v1/checkout.js';
      s.onload = () => resolve();
      s.onerror = () => reject(new Error('Could not load the payment sandbox'));
      document.body.appendChild(s);
    });
  }
  new (window as any).Razorpay({
    key: pay.keyId, order_id: pay.providerOrderId, amount: pay.amount, currency: 'INR', name: 'FarmTwin (test mode)',
    handler: (response: Row) => void api.post(`/marketplace/orders/${order._id}/verify`, response).then(() => toast('success', 'Test payment verified.')),
  }).open();
}

export function MarketplacePage() {
  const run = useAction();
  const farmId = useUIStore((s) => s.selectedFarmId);
  const [tab, setTab] = useState<'shop' | 'cart' | 'sell'>('shop');
  const [filter, setFilter] = useState({ search: '', category: '', page: 1 });
  const [address, setAddress] = useState('');
  const { data: status } = useGet<Row>('/marketplace/status');
  const { data: products = [] } = useGet<Row[]>('/marketplace/products', filter);
  const { data: cart } = useGet<Row>('/marketplace/cart');
  const { data: orders = [] } = useGet<Row[]>('/marketplace/orders');
  const { data: seller } = useGet<Row>('/marketplace/seller');
  const { data: stock = [] } = useRecords<Row[]>('/inventory', farmId);
  const categories: string[] = status?.categories ?? [];
  const setQty = (id: string, qty: number) => void run(() => api.put(`/marketplace/cart/${id}`, { qty }));
  const inCart = (id: string) => cart?.items.find((i: Row) => i.product._id === id)?.qty ?? 0;

  const pay = (order: Row) => void run(async () => {
    const res = (await api.post(`/marketplace/orders/${order._id}/pay`)).data.data;
    if (res.provider === 'demo') toast('success', res.message);
    else await razorpayCheckout(order, res);
  });
  const review = (productId: string) => {
    const rating = Number(prompt('Rating from 1 to 5'));
    if (rating >= 1 && rating <= 5) void run(() => api.put(`/marketplace/products/${productId}/review`, { rating: Math.round(rating), text: prompt('Comment (optional)') ?? '' }), 'Review saved.');
  };
  const orderRows = (list: Row[], selling: boolean) => (
    <Table head={['Items', selling ? 'Buyer' : 'Seller', 'Total', 'Status', '']} rows={list.map((o) => [
      o.items.map((i: Row) => <div key={i.productId}>{i.qty} × {i.title} {!selling && ['paid', 'shipped', 'delivered'].includes(o.status) && <button type="button" className="text-xs underline" onClick={() => review(i.productId)}>Review</button>}</div>),
      <>{selling ? o.buyerName : o.sellerName}{selling && <div className="text-xs text-muted">{o.address}</div>}</>,
      formatInr(o.totalInr), <Tag tone={o.status === 'delivered' || o.status === 'paid' ? 'good' : o.status === 'cancelled' ? 'bad' : 'warn'}>{titleCase(o.status)}</Tag>,
      <span className="flex gap-2 justify-end">
        {!selling && o.status === 'pending_payment' && <button type="button" className="ft-btn-primary !py-1 !text-xs" onClick={() => pay(o)}>Pay (sandbox)</button>}
        {o.status === 'pending_payment' && <button type="button" className="text-xs underline text-danger" onClick={() => void run(() => api.post(`/marketplace/orders/${o._id}/status`, { status: 'cancelled' }))}>Cancel</button>}
        {selling && o.status === 'paid' && <button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(() => api.post(`/marketplace/orders/${o._id}/status`, { status: 'shipped' }))}>Mark shipped</button>}
        {selling && o.status === 'shipped' && <button type="button" className="ft-btn-secondary !py-1 !text-xs" onClick={() => void run(() => api.post(`/marketplace/orders/${o._id}/status`, { status: 'delivered' }))}>Mark delivered</button>}
      </span>,
    ])} />
  );

  return (
    <div className="space-y-5">
      <PageHeader title="Agricultural Marketplace" description="Buy and sell in a sandbox." />
      <InlineBanner tone="warning">{status?.provider === 'razorpay_test' ? 'Payments use Razorpay test mode.' : 'Demonstration payments only.'} No real money is collected.</InlineBanner>
      <div className="flex gap-2" role="tablist">
        {([['shop', 'Shop'], ['cart', `Cart and orders (${cart?.items.length ?? 0})`], ['sell', 'Seller dashboard']] as const).map(([k, l]) => <button key={k} role="tab" aria-selected={tab === k} type="button" className={tab === k ? 'ft-btn-primary' : 'ft-btn-secondary'} onClick={() => setTab(k)}>{l}</button>)}
      </div>
      {tab === 'shop' && (
        <>
          <div className="flex flex-wrap gap-2">
            <input aria-label="Search products" placeholder="Search products" className="ft-input flex-1 min-w-[10rem]" value={filter.search} onChange={(e) => setFilter({ ...filter, search: e.target.value, page: 1 })} />
            <select aria-label="Category" className="ft-input !w-auto" value={filter.category} onChange={(e) => setFilter({ ...filter, category: e.target.value, page: 1 })}><option value="">All categories</option>{categories.map((c) => <option key={c} value={c}>{titleCase(c)}</option>)}</select>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {products.map((p) => {
              const wished = cart?.wishlist.some((w: Row) => w._id === p._id);
              return (
                <Panel key={p._id} title={p.title} subtitle={`${titleCase(p.category)} · ${p.sellerName}`}>
                  <p className="text-sm">{p.description}</p>
                  <p className="font-mono-num mt-2">{formatInr(p.priceInr)} / {p.unit}</p>
                  <p className="text-xs text-muted">{p.stock} available · {p.rating ? `★ ${p.rating} (${p.reviews})` : 'No reviews'}</p>
                  <div className="flex gap-2 mt-2">
                    <button type="button" className="ft-btn-primary !py-1 !text-xs" disabled={p.stock <= inCart(p._id)} onClick={() => setQty(p._id, inCart(p._id) + 1)}>Add to cart</button>
                    <button type="button" className="text-xs underline" aria-pressed={wished} onClick={() => void run(() => api.put(`/marketplace/wishlist/${p._id}`, { wanted: !wished }))}>{wished ? '★ Wishlisted' : '☆ Wishlist'}</button>
                  </div>
                </Panel>
              );
            })}
          </div>
          {products.length === 0 && <p className="text-sm text-muted">No listings match.</p>}
          <div className="flex gap-2"><button type="button" className="ft-btn-secondary" disabled={filter.page <= 1} onClick={() => setFilter({ ...filter, page: filter.page - 1 })}>Previous</button><button type="button" className="ft-btn-secondary" disabled={products.length < 24} onClick={() => setFilter({ ...filter, page: filter.page + 1 })}>Next</button></div>
        </>
      )}
      {tab === 'cart' && cart && (
        <>
          <Panel title={`Cart · ${formatInr(cart.totalInr)}`}>
            <Table head={['Product', 'Price', 'Quantity']} rows={cart.items.map((i: Row) => [i.product.title, formatInr(i.product.priceInr), <input type="number" aria-label={`Quantity of ${i.product.title}`} min={0} max={i.product.stock} className="ft-input !w-24 !py-1" value={i.qty} onChange={(e) => setQty(i.product._id, Math.max(0, Math.round(Number(e.target.value))))} />])} />
            {cart.items.length > 0 && <div className="flex flex-wrap gap-2 mt-3"><input aria-label="Delivery address" placeholder="Delivery address" className="ft-input flex-1 min-w-[14rem]" value={address} onChange={(e) => setAddress(e.target.value)} /><button type="button" className="ft-btn-primary" disabled={address.trim().length < 5} onClick={() => void run(() => api.post('/marketplace/checkout', { address }), 'Order placed. Pay below.')}>Place order</button></div>}
          </Panel>
          {cart.wishlist.length > 0 && <Panel title="Wishlist"><ul className="text-sm">{cart.wishlist.map((w: Row) => <li key={w._id}>{w.title} — {formatInr(w.priceInr)} <button type="button" className="underline text-xs" onClick={() => setQty(w._id, 1)}>Add to cart</button></li>)}</ul></Panel>}
          <Panel title="My orders">{orderRows(orders, false)}</Panel>
        </>
      )}
      {tab === 'sell' && seller && (
        <>
          <Panel title={seller.profile ? `Shop: ${seller.profile.shopName}` : 'Register as a seller'} subtitle={seller.profile ? `${seller.stats.listings} listing(s) · ${seller.stats.paidOrders} paid order(s) · sandbox revenue ${formatInr(seller.stats.sandboxRevenueInr)}` : undefined}>
            <RecordForm row={seller.profile ?? undefined} submitLabel="Save shop" fields={[{ key: 'shopName', label: 'Shop name', required: true }, { key: 'region', label: 'Region' }]} onSubmit={(v) => run(() => api.put('/marketplace/seller', v), 'Saved.')} />
          </Panel>
          {seller.profile && (
            <Panel title="List a product" subtitle="Pesticides and other regulated goods are not allowed.">
              <RecordForm submitLabel="Publish listing"
                fields={[{ key: 'title', label: 'Title', required: true }, { key: 'category', label: 'Category', type: 'select', required: true, options: categories }, { key: 'priceInr', label: 'Price ₹', type: 'number', min: 1, required: true }, { key: 'unit', label: 'Unit', initial: 'unit' }, { key: 'stock', label: 'Stock', type: 'number', min: 0, required: true }, { key: 'inventoryItemId', label: 'Deduct from inventory item', type: 'select', options: stock.map((s) => ({ value: s._id, label: `${s.name} (${s.quantity} ${s.unit})` })) }, { key: 'description', label: 'Description', type: 'textarea' }]}
                onSubmit={(v) => run(() => api.post('/marketplace/products', { ...v, ...(v.inventoryItemId ? { farmId } : {}) }), 'Listed.')} />
            </Panel>
          )}
          <Panel title="My listings"><Table head={['Product', 'Price', 'Stock', 'Active']} rows={seller.products.map((p: Row) => [p.title, formatInr(p.priceInr), p.stock, <input type="checkbox" aria-label={`${p.title} is active`} className="accent-forest" checked={p.active} onChange={(e) => void run(() => api.patch(`/marketplace/products/${p._id}`, { active: e.target.checked }))} />])} /></Panel>
          <Panel title="Orders received">{orderRows(seller.orders, true)}</Panel>
        </>
      )}
    </div>
  );
}
