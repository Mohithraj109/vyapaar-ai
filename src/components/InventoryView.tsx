import React, { useId, useState } from 'react';
import { PackagePlus, SlidersHorizontal } from 'lucide-react';
import { formatDateTimeIN, formatINR } from '../domain/formatters';
import { AddProductInput, computeFinancialSummary } from '../domain/ledgerEngine';
import { BusinessState, Product } from '../domain/types';
import { ModalDialog } from './ModalDialog';

interface InventoryViewProps {
  state: BusinessState;
  onAddProduct: (input: AddProductInput) => { ok: boolean; message: string };
  onAdjustStock: (productId: string, deltaQty: number, reason: string) => { ok: boolean; message: string };
}

export function InventoryView({ state, onAddProduct, onAdjustStock }: InventoryViewProps) {
  const [query, setQuery] = useState('');
  const [onlyLow, setOnlyLow] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
  const [adjustDelta, setAdjustDelta] = useState('10');
  const [adjustReason, setAdjustReason] = useState('Counted stock in shop');
  const [formError, setFormError] = useState<string | null>(null);

  const [newProd, setNewProd] = useState<AddProductInput>({
    name: '',
    sku: '',
    category: 'General',
    unit: 'bags',
    currentStock: 20,
    reorderLevel: 10,
    maxStock: 200,
    avgCostPrice: 500,
    defaultSellPrice: 650,
    aliases: [],
  });

  const searchId = useId();
  const invCaptionId = useId();
  const movCaptionId = useId();

  const summary = computeFinancialSummary(state);

  const filtered = summary.productAnalytics.filter((pa) => {
    const q = query.trim().toLowerCase();
    const matchesSearch =
      !q ||
      pa.product.name.toLowerCase().includes(q) ||
      pa.product.aliases.some((a) => a.toLowerCase().includes(q));
    if (!matchesSearch) return false;
    if (onlyLow) {
      return pa.alertStatus === 'LOW_STOCK' || pa.alertStatus === 'OUT_OF_STOCK';
    }
    return true;
  });

  const handleCreateProduct = (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const res = onAddProduct(newProd);
    if (!res.ok) {
      setFormError(res.message);
      return;
    }
    setAddOpen(false);
    setNewProd({
      name: '',
      sku: '',
      category: 'General',
      unit: 'bags',
      currentStock: 20,
      reorderLevel: 10,
      maxStock: 200,
      avgCostPrice: 500,
      defaultSellPrice: 650,
      aliases: [],
    });
  };

  const handleSubmitAdjustment = (e: React.FormEvent) => {
    e.preventDefault();
    if (!adjustProduct) return;
    setFormError(null);
    const res = onAdjustStock(adjustProduct.id, Number(adjustDelta), adjustReason);
    if (!res.ok) {
      setFormError(res.message);
      return;
    }
    setAdjustProduct(null);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.1rem' }}>
      <div className="page-header">
        <div>
          <h1>Items in Your Shop</h1>
          <p>See how much stock is left, add new items, or update counts anytime.</p>
        </div>
        <button type="button" className="btn btn-primary" onClick={() => setAddOpen(true)}>
          <PackagePlus size={16} aria-hidden="true" />
          Add New Item
        </button>
      </div>

      {/* Simple Search & Filter */}
      <search className="card">
        <form onSubmit={(e) => e.preventDefault()} className="toolbar" aria-label="Search items">
          <div className="field" style={{ flex: '1 1 240px' }}>
            <label htmlFor={searchId}>Find an item</label>
            <input
              id={searchId}
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Type rice, sugar, chawal, arisi..."
            />
          </div>
          <div className="toolbar-group" style={{ alignSelf: 'end' }}>
            <button
              type="button"
              className={`btn btn-sm ${!onlyLow ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setOnlyLow(false)}
            >
              All Items ({summary.productAnalytics.length})
            </button>
            <button
              type="button"
              className={`btn btn-sm ${onlyLow ? 'btn-primary' : 'btn-secondary'}`}
              onClick={() => setOnlyLow(true)}
            >
              Running Low ({summary.lowStockCount})
            </button>
          </div>
        </form>
      </search>

      {/* Native Mobile Stock Cards */}
      <div className="mobile-card-list" aria-label="Shop Stock Mobile List">
        {filtered.length === 0 ? (
          <div className="card" style={{ textAlign: 'center', color: 'var(--ink-muted)' }}>
            No items found.
          </div>
        ) : (
          filtered.map(({ product, alertStatus }) => (
            <div key={product.id} className="mobile-item-card">
              <div className="mobile-item-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                  <div className="mobile-avatar" aria-hidden="true">
                    {product.name.slice(0, 1).toUpperCase()}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>{product.name}</div>
                    <div style={{ fontSize: '0.8rem', color: 'var(--ink-muted)' }}>
                      {formatINR(product.defaultSellPrice)} / {product.unit}
                    </div>
                  </div>
                </div>
                <div style={{ textAlign: 'end' }}>
                  <div style={{ fontWeight: 800, fontSize: '1.05rem' }}>
                    {product.currentStock} {product.unit}
                  </div>
                  {alertStatus === 'OUT_OF_STOCK' && <span className="badge badge-danger">Out</span>}
                  {alertStatus === 'LOW_STOCK' && <span className="badge badge-warn">Low</span>}
                  {(alertStatus === 'HEALTHY' || alertStatus === 'OVERSTOCK') && (
                    <span className="badge badge-success">In Stock</span>
                  )}
                </div>
              </div>
              <div className="mobile-item-bottom">
                <span style={{ fontSize: '0.78rem', color: 'var(--ink-muted)' }}>
                  Alert below {product.reorderLevel} {product.unit}
                </span>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => {
                    setAdjustProduct(product);
                    setAdjustDelta('0');
                    setFormError(null);
                  }}
                >
                  <SlidersHorizontal size={13} aria-hidden="true" />
                  Change Count
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Desktop Stock Table */}
      <div tabIndex={0} role="region" aria-labelledby={invCaptionId} className="table-wrapper desktop-table-only">
        <table className="data-table">
          <caption id={invCaptionId}>Shop Stock</caption>
          <thead>
            <tr>
              <th scope="col">Item Name</th>
              <th scope="col" className="num">Left in Stock</th>
              <th scope="col" className="num">Selling Price</th>
              <th scope="col">Status</th>
              <th scope="col">Update</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={5} style={{ textAlign: 'center', padding: '1.5rem', color: 'var(--ink-muted)' }}>
                  No items found.
                </td>
              </tr>
            ) : (
              filtered.map(({ product, alertStatus }) => (
                <tr key={product.id}>
                  <th scope="row">{product.name}</th>
                  <td data-label="Left in Stock" className="num">
                    <strong>{product.currentStock}</strong> {product.unit}
                  </td>
                  <td data-label="Selling Price" className="num">
                    {formatINR(product.defaultSellPrice)} / {product.unit}
                  </td>
                  <td data-label="Status">
                    {alertStatus === 'OUT_OF_STOCK' && <span className="badge badge-danger">Out of Stock</span>}
                    {alertStatus === 'LOW_STOCK' && <span className="badge badge-warn">Running Low</span>}
                    {(alertStatus === 'HEALTHY' || alertStatus === 'OVERSTOCK') && (
                      <span className="badge badge-success">In Stock</span>
                    )}
                  </td>
                  <td data-label="Update">
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => {
                        setAdjustProduct(product);
                        setAdjustDelta('0');
                        setFormError(null);
                      }}
                    >
                      <SlidersHorizontal size={14} aria-hidden="true" />
                      Change Count
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {/* Collapsible Stock History (out of the way unless clicked) */}
      <div>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          onClick={() => setShowHistory((v) => !v)}
        >
          {showHistory ? 'Hide Stock History' : 'Show Stock History'}
        </button>
      </div>

      {showHistory && (
        <div tabIndex={0} role="region" aria-labelledby={movCaptionId} className="table-wrapper">
          <table className="data-table">
            <caption id={movCaptionId}>Stock In &amp; Out History</caption>
            <thead>
              <tr>
                <th scope="col">Item</th>
                <th scope="col">What Happened</th>
                <th scope="col" className="num">Change</th>
                <th scope="col" className="num">Left After</th>
                <th scope="col">When</th>
              </tr>
            </thead>
            <tbody>
              {state.stockMovements.slice(0, 20).map((mov) => (
                <tr key={mov.id}>
                  <th scope="row">{mov.productName}</th>
                  <td data-label="What">{mov.note}</td>
                  <td
                    data-label="Change"
                    className="num"
                    style={{
                      fontWeight: 700,
                      color: mov.deltaQty >= 0 ? 'var(--success-text)' : 'var(--danger-text)',
                    }}
                  >
                    {mov.deltaQty > 0 ? `+${mov.deltaQty}` : mov.deltaQty}
                  </td>
                  <td data-label="Left After" className="num">{mov.balanceAfter}</td>
                  <td data-label="When">{formatDateTimeIN(mov.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Add Item Modal */}
      <ModalDialog open={addOpen} onClose={() => setAddOpen(false)} title="Add a New Item">
        <form onSubmit={handleCreateProduct} className="form-grid">
          {formError && <div className="alert-banner alert-danger">{formError}</div>}
          <div className="form-row-2">
            <div className="field">
              <label htmlFor="np-name">Item Name *</label>
              <input
                id="np-name"
                type="text"
                required
                autoFocus
                value={newProd.name}
                onChange={(e) => setNewProd({ ...newProd, name: e.target.value })}
                placeholder="e.g. Sunflower Oil"
              />
            </div>
            <div className="field">
              <label htmlFor="np-unit">Sold In (Unit) *</label>
              <input
                id="np-unit"
                type="text"
                required
                list="inv-unit-list"
                value={newProd.unit}
                onChange={(e) => setNewProd({ ...newProd, unit: e.target.value })}
              />
              <datalist id="inv-unit-list">
                <option value="bags" />
                <option value="kg" />
                <option value="packets" />
                <option value="boxes" />
                <option value="litres" />
                <option value="pieces" />
              </datalist>
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="np-stock">How Many Do You Have Now?</label>
              <input
                id="np-stock"
                type="number"
                min={0}
                required
                value={newProd.currentStock}
                onChange={(e) => setNewProd({ ...newProd, currentStock: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="np-reorder">Warn Me When Below</label>
              <input
                id="np-reorder"
                type="number"
                min={0}
                required
                value={newProd.reorderLevel}
                onChange={(e) => setNewProd({ ...newProd, reorderLevel: Number(e.target.value) })}
              />
            </div>
          </div>

          <div className="form-row-2">
            <div className="field">
              <label htmlFor="np-cost">Your Buying Price (₹)</label>
              <input
                id="np-cost"
                type="number"
                min={0}
                required
                value={newProd.avgCostPrice}
                onChange={(e) => setNewProd({ ...newProd, avgCostPrice: Number(e.target.value) })}
              />
            </div>
            <div className="field">
              <label htmlFor="np-sell">Your Selling Price (₹)</label>
              <input
                id="np-sell"
                type="number"
                min={0}
                required
                value={newProd.defaultSellPrice}
                onChange={(e) =>
                  setNewProd({ ...newProd, defaultSellPrice: Number(e.target.value) })
                }
              />
            </div>
          </div>

          <div className="dialog-footer" style={{ padding: '0.75rem 0 0', background: 'transparent' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setAddOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">Save Item</button>
          </div>
        </form>
      </ModalDialog>

      {/* Change Count Modal */}
      <ModalDialog
        open={Boolean(adjustProduct)}
        onClose={() => setAdjustProduct(null)}
        title={`Update Count: ${adjustProduct?.name ?? ''}`}
      >
        <form onSubmit={handleSubmitAdjustment} className="form-grid">
          {formError && <div className="alert-banner alert-danger">{formError}</div>}
          <div className="alert-banner alert-info">
            Currently in shop: <strong>{adjustProduct?.currentStock} {adjustProduct?.unit}</strong>.
          </div>
          <div className="field">
            <label htmlFor="adj-delta">Add (+) or Subtract (−) Quantity</label>
            <input
              id="adj-delta"
              type="number"
              required
              autoFocus
              value={adjustDelta}
              onChange={(e) => setAdjustDelta(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="adj-reason">Why?</label>
            <input
              id="adj-reason"
              type="text"
              required
              value={adjustReason}
              onChange={(e) => setAdjustReason(e.target.value)}
            />
          </div>
          <div className="dialog-footer" style={{ padding: '0.75rem 0 0', background: 'transparent' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setAdjustProduct(null)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      </ModalDialog>
    </div>
  );
}
