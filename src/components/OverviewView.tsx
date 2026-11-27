import {
  AlertTriangle,
  ArrowDownLeft,
  IndianRupee,
  Package,
  PlusCircle,
  Receipt,
  ShoppingBag,
  TrendingUp,
} from 'lucide-react';
import { formatDateTimeIN, formatINR } from '../domain/formatters';
import { computeFinancialSummary } from '../domain/ledgerEngine';
import { BusinessState, Product } from '../domain/types';
import { PaymentStatusBadge } from './StatusBadges';

interface OverviewViewProps {
  state: BusinessState;
  onNavigate: (tab: string) => void;
  onQuickRestock: (product: Product, qty: number) => void;
}

export function OverviewView({ state, onNavigate, onQuickRestock }: OverviewViewProps) {
  const summary = computeFinancialSummary(state);

  const lowStockItems = summary.productAnalytics.filter(
    (p) => p.alertStatus === 'LOW_STOCK' || p.alertStatus === 'OUT_OF_STOCK'
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      {/* 3 Big Friendly Action Buttons */}
      <div className="action-grid-3" role="group" aria-label="Quick Actions">
        <button
          type="button"
          className="big-action-card"
          onClick={() => onNavigate('transactions:sales')}
        >
          <div className="action-icon-circle" style={{ background: 'var(--success-bg)', color: 'var(--success-text)' }}>
            <ShoppingBag size={22} aria-hidden="true" />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>Sold Item</div>
            <div className="action-sub" style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>Make a new bill</div>
          </div>
        </button>

        <button
          type="button"
          className="big-action-card"
          onClick={() => onNavigate('transactions:purchases')}
        >
          <div className="action-icon-circle" style={{ background: 'var(--bg-blue-tint)', color: 'var(--brand-primary)' }}>
            <PlusCircle size={22} aria-hidden="true" />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>Bought Stock</div>
            <div className="action-sub" style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>Add new items</div>
          </div>
        </button>

        <button
          type="button"
          className="big-action-card"
          onClick={() => onNavigate('transactions:expenses')}
        >
          <div className="action-icon-circle" style={{ background: 'var(--warn-bg)', color: 'var(--warn-text)' }}>
            <Receipt size={22} aria-hidden="true" />
          </div>
          <div>
            <div style={{ fontWeight: 700, fontSize: '0.96rem' }}>Expense</div>
            <div className="action-sub" style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>Rent, tea, transport</div>
          </div>
        </button>
      </div>

      {/* 4 Simple Numbers */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">
            <span>Total Sales</span>
            <TrendingUp size={16} color="var(--brand-primary)" aria-hidden="true" />
          </div>
          <div className="kpi-value">{formatINR(summary.totalRevenue)}</div>
          <div className="kpi-sub">{state.sales.length} bills saved</div>
        </div>

        <button
          type="button"
          className="kpi-card"
          onClick={() => onNavigate('khata')}
          style={{ textAlign: 'start', cursor: 'pointer', font: 'inherit' }}
        >
          <div className="kpi-label">
            <span>People Owe You</span>
            <ArrowDownLeft size={16} color="var(--warn-text)" aria-hidden="true" />
          </div>
          <div className="kpi-value" style={{ color: 'var(--warn-text)' }}>
            {formatINR(summary.totalReceivables)}
          </div>
          <div className="kpi-sub" style={{ color: 'var(--brand-primary)', fontWeight: 600 }}>
            Tap to collect →
          </div>
        </button>

        <button
          type="button"
          className="kpi-card"
          onClick={() => onNavigate('inventory')}
          style={{ textAlign: 'start', cursor: 'pointer', font: 'inherit' }}
        >
          <div className="kpi-label">
            <span>Items Running Low</span>
            <Package size={16} color={summary.lowStockCount > 0 ? 'var(--danger-text)' : 'var(--success-text)'} aria-hidden="true" />
          </div>
          <div
            className="kpi-value"
            style={{ color: summary.lowStockCount > 0 ? 'var(--danger-text)' : 'var(--success-text)' }}
          >
            {summary.lowStockCount} {summary.lowStockCount === 1 ? 'item' : 'items'}
          </div>
          <div className="kpi-sub">Tap to check stock →</div>
        </button>

        <div className="kpi-card">
          <div className="kpi-label">
            <span>Your Profit</span>
            <IndianRupee size={16} color="var(--success-text)" aria-hidden="true" />
          </div>
          <div
            className="kpi-value"
            style={{ color: summary.netProfit >= 0 ? 'var(--success-text)' : 'var(--danger-text)' }}
          >
            {formatINR(summary.netProfit)}
          </div>
          <div className="kpi-sub">After item cost &amp; expenses</div>
        </div>
      </div>

      {/* Low Stock Warning (only shown when items are low) */}
      {lowStockItems.length > 0 && (
        <section className="card" aria-labelledby="alerts-heading">
          <div className="card-header">
            <h2 id="alerts-heading" className="card-title">
              Items Running Low — Order Soon
            </h2>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            {lowStockItems.map((item) => (
              <div
                key={item.product.id}
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '0.75rem',
                  padding: '0.7rem 0.9rem',
                  border: '1px solid var(--warn-border)',
                  background: 'var(--warn-bg)',
                  borderRadius: 'var(--radius-sm)',
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                  <AlertTriangle size={17} color="var(--warn-text)" aria-hidden="true" />
                  <div>
                    <strong>{item.product.name}</strong> — only{' '}
                    <strong>{item.product.currentStock} {item.product.unit}</strong> left
                  </div>
                </div>
                <button
                  type="button"
                  className="btn btn-sm btn-primary"
                  onClick={() => onQuickRestock(item.product, item.suggestedRestockQty)}
                >
                  Order +{item.suggestedRestockQty} {item.product.unit}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Simple Passbook / Recent Activity */}
      <section className="card" aria-labelledby="activity-heading">
        <div className="card-header">
          <h2 id="activity-heading" className="card-title">
            Recent Entries
          </h2>
          <button
            type="button"
            className="btn btn-sm btn-secondary"
            onClick={() => onNavigate('transactions:sales')}
          >
            See All
          </button>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
          {state.sales.slice(0, 5).map((sale) => (
            <div
              key={sale.id}
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '0.75rem',
                paddingBottom: '0.6rem',
                borderBottom: '1px solid var(--border-subtle)',
              }}
            >
              <div>
                <div style={{ fontWeight: 700, fontSize: '0.94rem' }}>{sale.customerName}</div>
                <div style={{ fontSize: '0.82rem', color: 'var(--ink-muted)' }}>
                  {sale.items.map((i) => `${i.quantity} ${i.unit} ${i.productName}`).join(', ')} ·{' '}
                  {formatDateTimeIN(sale.createdAt)}
                </div>
              </div>
              <div style={{ textAlign: 'end' }}>
                <div style={{ fontWeight: 800, fontSize: '0.96rem' }}>{formatINR(sale.netTotal)}</div>
                <PaymentStatusBadge status={sale.status} />
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
