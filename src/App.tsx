import { useEffect, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Home,
  Mic,
  Package,
  Receipt,
} from 'lucide-react';
import { InventoryView } from './components/InventoryView';
import { KhataView } from './components/KhataView';
import { ModalDialog } from './components/ModalDialog';
import { OverviewView } from './components/OverviewView';
import { ReconReportsView } from './components/ReconReportsView';
import { TransactionsView } from './components/TransactionsView';
import { WhisperFlowAgent } from './components/WhisperFlowAgent';
import {
  addCustomer,
  AddCustomerInput,
  addProduct,
  AddProductInput,
  addSupplier,
  AddSupplierInput,
  commitCustomerPayment,
  CommitCustomerPaymentInput,
  commitExpense,
  CommitExpenseInput,
  commitPurchase,
  CommitPurchaseInput,
  commitSale,
  CommitSaleInput,
  commitSaleReturn,
  commitStockAdjustment,
  commitSupplierPayment,
  computeFinancialSummary,
  EngineResult,
  importBankTransactions,
  updateBusinessProfile,
} from './domain/ledgerEngine';
import { BankTransaction, BusinessState, PaymentMode, Product, ProposalDraft } from './domain/types';
import { loadBusinessState, resetBusinessState, saveBusinessState } from './persistence/storage';

type TabId = 'overview' | 'inventory' | 'transactions' | 'khata' | 'audit';

const NAV_ITEMS: { id: TabId; label: string; icon: typeof Home }[] = [
  { id: 'overview', label: 'Home', icon: Home },
  { id: 'inventory', label: 'Stock', icon: Package },
  { id: 'transactions', label: 'Bills', icon: Receipt },
  { id: 'khata', label: 'Khata', icon: BookOpen },
  { id: 'audit', label: 'Summary', icon: BarChart3 },
];

export function App() {
  const [state, setState] = useState<BusinessState>(() => loadBusinessState());
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [txSubTab, setTxSubTab] = useState<'sales' | 'purchases' | 'expenses'>('sales');
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [prefillRestock, setPrefillRestock] = useState<{
    productId: string;
    quantity: number;
  } | null>(null);
  const [profileOpen, setProfileOpen] = useState(false);
  const [profileDraft, setProfileDraft] = useState(state.profile);

  useEffect(() => {
    saveBusinessState(state);
  }, [state]);

  useEffect(() => {
    const activeItem = NAV_ITEMS.find((i) => i.id === activeTab);
    document.title = `${activeItem?.label ?? 'Home'} | VyapaarAI`;
  }, [activeTab]);

  const summary = computeFinancialSummary(state);

  const applyEngineResult = (res: EngineResult): { ok: boolean; message: string } => {
    if (!res.ok) {
      setLiveAnnouncement(res.error);
      return { ok: false, message: res.error };
    }
    setState(res.state);
    setLiveAnnouncement(res.message);
    return { ok: true, message: res.message };
  };

  const handleConfirmProposal = (proposal: ProposalDraft): { ok: boolean; message: string } => {
    if (proposal.intent === 'RECORD_SALE') {
      const hasMulti = Boolean(proposal.extraItems && proposal.extraItems.length > 0);
      if (!hasMulti && ((!proposal.productId && !proposal.productName) || !proposal.quantity || !proposal.unitPrice)) {
        return { ok: false, message: 'Missing item, quantity, or price.' };
      }
      return applyEngineResult(
        commitSale(state, {
          customerId: proposal.partyId,
          customerName: proposal.partyName,
          productId: proposal.productId,
          productName: proposal.productName,
          unit: proposal.unit,
          quantity: proposal.quantity,
          unitPrice: proposal.unitPrice,
          items: proposal.extraItems,
          amountPaid: proposal.amountPaid ?? 0,
          paymentMode: proposal.paymentMode ?? 'CASH',
          source: proposal.source,
          languageCode: proposal.detectedLanguage,
          originalTranscript: proposal.originalTranscript,
          idempotencyKey: proposal.proposalId,
        })
      );
    }

    if (proposal.intent === 'RECORD_PURCHASE') {
      const hasMulti = Boolean(proposal.extraItems && proposal.extraItems.length > 0);
      if (!hasMulti && ((!proposal.productId && !proposal.productName) || !proposal.quantity || !proposal.unitPrice)) {
        return { ok: false, message: 'Missing item, quantity, or cost.' };
      }
      return applyEngineResult(
        commitPurchase(state, {
          supplierId: proposal.partyId,
          supplierName: proposal.partyName,
          productId: proposal.productId,
          productName: proposal.productName,
          unit: proposal.unit,
          quantity: proposal.quantity,
          unitCost: proposal.unitPrice,
          items: proposal.extraItems?.map((it) => ({
            productId: it.productId,
            productName: it.productName,
            unit: it.unit,
            quantity: it.quantity,
            unitCost: it.unitPrice,
          })),
          amountPaid: proposal.amountPaid ?? 0,
          paymentMode: proposal.paymentMode ?? 'BANK_TRANSFER',
          source: proposal.source,
          languageCode: proposal.detectedLanguage,
          originalTranscript: proposal.originalTranscript,
          idempotencyKey: proposal.proposalId,
        })
      );
    }

    if (proposal.intent === 'RECORD_CUSTOMER_PAYMENT') {
      if (!proposal.partyId || !proposal.totalAmount) {
        return { ok: false, message: 'Missing customer or amount.' };
      }
      return applyEngineResult(
        commitCustomerPayment(state, {
          customerId: proposal.partyId,
          amount: proposal.totalAmount,
          mode: proposal.paymentMode ?? 'CASH',
          source: proposal.source,
          note: `Voice payment: ${proposal.originalTranscript}`,
          idempotencyKey: proposal.proposalId,
        })
      );
    }

    if (proposal.intent === 'RECORD_EXPENSE') {
      if (!proposal.totalAmount) {
        return { ok: false, message: 'Missing amount.' };
      }
      return applyEngineResult(
        commitExpense(state, {
          category: proposal.expenseCategory ?? 'Other',
          description: proposal.expenseDescription ?? proposal.originalTranscript,
          amount: proposal.totalAmount,
          paymentMode: proposal.paymentMode ?? 'CASH',
          source: proposal.source,
          languageCode: proposal.detectedLanguage,
          originalTranscript: proposal.originalTranscript,
          idempotencyKey: proposal.proposalId,
        })
      );
    }

    return { ok: false, message: 'Could not save this entry.' };
  };

  const handleQuickRestock = (product: Product, qty: number) => {
    setPrefillRestock({ productId: product.id, quantity: qty });
    setTxSubTab('purchases');
    setActiveTab('transactions');
  };

  const handleNavigate = (target: string) => {
    if (target.startsWith('transactions:')) {
      const sub = target.split(':')[1] as 'sales' | 'purchases' | 'expenses';
      setTxSubTab(sub);
      setActiveTab('transactions');
    } else {
      setActiveTab(target as TabId);
    }
  };

  return (
    <>
      <a href="#main-content" className="skip-link visually-hidden">
        Skip to main content
      </a>

      <div className="visually-hidden" aria-live="polite" aria-atomic="true">
        {liveAnnouncement}
      </div>

      <div className="simple-shell">
        <header className="simple-header">
          <div className="simple-header-inner">
            <div className="brand-block">
              <div className="brand-mark" aria-hidden="true">
                <Mic size={20} />
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => {
                    setProfileDraft(state.profile);
                    setProfileOpen(true);
                  }}
                  style={{
                    background: 'none',
                    border: 0,
                    padding: 0,
                    font: 'inherit',
                    textAlign: 'start',
                    cursor: 'pointer',
                  }}
                  title="Tap to edit shop name"
                >
                  <p className="brand-title">{state.profile.name}</p>
                  <p className="brand-subtitle">{state.profile.location}</p>
                </button>
              </div>
            </div>

            <nav className="desktop-nav" aria-label="Primary">
              <ul className="top-nav-list">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="top-nav-btn"
                        aria-current={activeTab === item.id ? 'page' : undefined}
                        onClick={() => handleNavigate(item.id)}
                      >
                        <Icon size={17} aria-hidden="true" />
                        <span>{item.label}</span>
                        {item.id === 'inventory' && summary.lowStockCount > 0 && (
                          <span className="nav-badge">{summary.lowStockCount}</span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </nav>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                setProfileDraft(state.profile);
                setProfileOpen(true);
              }}
            >
              Shop Info
            </button>
          </div>
        </header>

        <main id="main-content" tabIndex={-1} className="main-content">
          {/* Always-Available Simple Voice Assistant */}
          <WhisperFlowAgent
            state={state}
            ttsEnabled={ttsEnabled}
            onToggleTts={() => setTtsEnabled((v) => !v)}
            onChangeLanguage={(langCode) =>
              setState((prev) => ({
                ...prev,
                profile: { ...prev.profile, preferredLanguage: langCode },
              }))
            }
            onConfirmProposal={handleConfirmProposal}
          />

          {activeTab === 'overview' && (
            <OverviewView
              state={state}
              onNavigate={handleNavigate}
              onQuickRestock={handleQuickRestock}
            />
          )}

          {activeTab === 'inventory' && (
            <InventoryView
              state={state}
              onAddProduct={(input: AddProductInput) => applyEngineResult(addProduct(state, input))}
              onAdjustStock={(productId, delta, reason) =>
                applyEngineResult(commitStockAdjustment(state, productId, delta, reason))
              }
            />
          )}

          {activeTab === 'transactions' && (
            <TransactionsView
              state={state}
              initialSubTab={txSubTab}
              prefillRestock={prefillRestock}
              onClearPrefill={() => setPrefillRestock(null)}
              onCommitSale={(input: CommitSaleInput) => applyEngineResult(commitSale(state, input))}
              onReturnSale={(saleId, productId, qty, reason) =>
                applyEngineResult(commitSaleReturn(state, saleId, productId, qty, reason))
              }
              onCommitPurchase={(input: CommitPurchaseInput) =>
                applyEngineResult(commitPurchase(state, input))
              }
              onCommitExpense={(input: CommitExpenseInput) =>
                applyEngineResult(commitExpense(state, input))
              }
            />
          )}

          {activeTab === 'khata' && (
            <KhataView
              state={state}
              onAddCustomer={(input: AddCustomerInput) =>
                applyEngineResult(addCustomer(state, input))
              }
              onAddSupplier={(input: AddSupplierInput) =>
                applyEngineResult(addSupplier(state, input))
              }
              onRecordPayment={(input: CommitCustomerPaymentInput) =>
                applyEngineResult(commitCustomerPayment(state, input))
              }
              onPaySupplier={(supId: string, amt: number, mode: PaymentMode, ref?: string) =>
                applyEngineResult(commitSupplierPayment(state, supId, amt, mode, ref))
              }
            />
          )}

          {activeTab === 'audit' && (
            <ReconReportsView
              state={state}
              onImportBankTxns={(
                entries: Omit<
                  BankTransaction,
                  'id' | 'matchStatus' | 'matchedSaleId' | 'matchedCustomerId' | 'confidence'
                >[]
              ) => setState((prev) => importBankTransactions(prev, entries))}
              onReconcileBankTxn={(input: CommitCustomerPaymentInput) =>
                applyEngineResult(commitCustomerPayment(state, input))
              }
              onIgnoreBankTxn={(txnId: string) =>
                setState((prev) => ({
                  ...prev,
                  bankTransactions: prev.bankTransactions.map((t) =>
                    t.id === txnId ? { ...t, matchStatus: 'IGNORED' } : t
                  ),
                }))
              }
              onResetDemo={() => {
                const fresh = resetBusinessState();
                setState(fresh);
                setLiveAnnouncement('Sample data restored.');
              }}
            />
          )}
        </main>

        {/* Native Mobile App Bottom Navigation */}
        <nav className="mobile-bottom-nav" aria-label="Mobile Navigation">
          <ul className="mobile-bottom-list">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    className="mobile-bottom-btn"
                    aria-current={activeTab === item.id ? 'page' : undefined}
                    onClick={() => handleNavigate(item.id)}
                  >
                    <Icon size={20} aria-hidden="true" />
                    <span>{item.label}</span>
                    {item.id === 'inventory' && summary.lowStockCount > 0 && (
                      <span className="mobile-nav-dot">{summary.lowStockCount}</span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        </nav>
      </div>

      <ModalDialog open={profileOpen} onClose={() => setProfileOpen(false)} title="Your Shop Details">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setState((prev) => updateBusinessProfile(prev, profileDraft));
            setProfileOpen(false);
            setLiveAnnouncement('Shop details saved.');
          }}
          className="form-grid"
        >
          <div className="field">
            <label htmlFor="bp-name">Shop Name</label>
            <input
              id="bp-name"
              type="text"
              required
              autoFocus
              value={profileDraft.name}
              onChange={(e) => setProfileDraft({ ...profileDraft, name: e.target.value })}
            />
          </div>
          <div className="form-row-2">
            <div className="field">
              <label htmlFor="bp-owner">Your Name</label>
              <input
                id="bp-owner"
                type="text"
                value={profileDraft.ownerName}
                onChange={(e) => setProfileDraft({ ...profileDraft, ownerName: e.target.value })}
              />
            </div>
            <div className="field">
              <label htmlFor="bp-loc">City / Area</label>
              <input
                id="bp-loc"
                type="text"
                value={profileDraft.location}
                onChange={(e) => setProfileDraft({ ...profileDraft, location: e.target.value })}
              />
            </div>
          </div>
          <div className="dialog-footer" style={{ padding: '0.75rem 0 0', background: 'transparent' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setProfileOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      </ModalDialog>
    </>
  );
}

export default App;
