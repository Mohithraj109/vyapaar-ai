import React, { useId, useState } from 'react';
import { CheckCircle2, Download, RotateCcw, Upload } from 'lucide-react';
import { formatDateIN, formatDateTimeIN, formatINR } from '../domain/formatters';
import { CommitCustomerPaymentInput, computeFinancialSummary } from '../domain/ledgerEngine';
import { BankTransaction, BusinessState } from '../domain/types';

interface ReconReportsViewProps {
  state: BusinessState;
  onImportBankTxns: (
    entries: Omit<
      BankTransaction,
      'id' | 'matchStatus' | 'matchedSaleId' | 'matchedCustomerId' | 'confidence'
    >[]
  ) => void;
  onReconcileBankTxn: (input: CommitCustomerPaymentInput) => { ok: boolean; message: string };
  onIgnoreBankTxn: (txnId: string) => void;
  onResetDemo: () => void;
}

export function ReconReportsView({
  state,
  onImportBankTxns,
  onReconcileBankTxn,
  onIgnoreBankTxn,
  onResetDemo,
}: ReconReportsViewProps) {
  const [period, setPeriod] = useState<'ALL' | 'TODAY' | '7D'>('ALL');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [showAuditLog, setShowAuditLog] = useState(false);
  const [manualCustomerByTxn, setManualCustomerByTxn] = useState<Record<string, string>>({});

  const bankCaptionId = useId();
  const auditCaptionId = useId();

  const cutoffMs =
    period === 'TODAY'
      ? new Date().setHours(0, 0, 0, 0)
      : period === '7D'
      ? Date.now() - 7 * 86400000
      : 0;

  const filteredState: BusinessState =
    period === 'ALL'
      ? state
      : {
          ...state,
          sales: state.sales.filter((s) => new Date(s.createdAt).getTime() >= cutoffMs),
          purchases: state.purchases.filter((p) => new Date(p.createdAt).getTime() >= cutoffMs),
          expenses: state.expenses.filter((e) => new Date(e.createdAt).getTime() >= cutoffMs),
        };

  const summary = computeFinancialSummary(filteredState);

  const handleCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const rows = String(reader.result ?? '')
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l && !l.toLowerCase().startsWith('date,'));
      const parsed = rows
        .map((row) => {
          const cols = row.split(',').map((c) => c.trim());
          const amount = Number(cols[3] ?? cols[1]);
          if (!Number.isFinite(amount) || amount <= 0) return null;
          return {
            date: cols[0] || new Date().toISOString(),
            description: cols[1] || 'Bank Deposit',
            referenceNo: cols[2] || `CSV-${Math.floor(1000 + Math.random() * 9000)}`,
            amount,
            type: 'CREDIT' as const,
            senderHint: cols[4] || cols[1] || 'Bank Upload',
          };
        })
        .filter((x): x is NonNullable<typeof x> => Boolean(x));

      if (parsed.length > 0) {
        onImportBankTxns(parsed);
        setStatusMsg(`Added ${parsed.length} bank deposits from ${file.name}.`);
      } else {
        setStatusMsg('Could not read file. Use CSV: date,description,reference,amount,sender');
      }
    };
    reader.readAsText(file);
  };

  const handleExportJson = () => {
    const blob = new Blob(
      [JSON.stringify({ generatedAt: new Date().toISOString(), period, summary }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vyapaarai-summary-${period.toLowerCase()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.15rem' }}>
      <div className="page-header">
        <div>
          <h1>Business Summary &amp; Bank Check</h1>
          <p>Simple profit numbers, incoming bank payments, and backup controls.</p>
        </div>
        <div className="toolbar-group">
          <div style={{ display: 'flex', gap: '0.35rem' }} role="group" aria-label="Time range">
            {(
              [
                ['TODAY', 'Today'],
                ['7D', 'Last 7 Days'],
                ['ALL', 'All Time'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={`btn btn-sm ${period === key ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setPeriod(key)}
                aria-pressed={period === key}
              >
                {label}
              </button>
            ))}
          </div>
          <button type="button" className="btn btn-sm btn-secondary" onClick={handleExportJson}>
            <Download size={14} aria-hidden="true" />
            Download Backup
          </button>
          <button type="button" className="btn btn-sm btn-danger-outline" onClick={onResetDemo}>
            <RotateCcw size={14} aria-hidden="true" />
            Reset Sample Data
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="alert-banner alert-info" role="status">
          <span>{statusMsg}</span>
        </div>
      )}

      {/* Plain-English Profit Summary */}
      <div className="kpi-grid">
        <div className="kpi-card">
          <div className="kpi-label">Money From Sales</div>
          <div className="kpi-value">{formatINR(summary.totalRevenue)}</div>
          <div className="kpi-sub">Total bills value</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Cost of Items Sold</div>
          <div className="kpi-value">{formatINR(summary.totalCOGS)}</div>
          <div className="kpi-sub">What those items cost you</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Shop Expenses</div>
          <div className="kpi-value" style={{ color: 'var(--warn-text)' }}>
            {formatINR(summary.totalExpenses)}
          </div>
          <div className="kpi-sub">Rent, freight, electricity, etc.</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-label">Your Final Profit</div>
          <div
            className="kpi-value"
            style={{ color: summary.netProfit >= 0 ? 'var(--success-text)' : 'var(--danger-text)' }}
          >
            {formatINR(summary.netProfit)}
          </div>
          <div className="kpi-sub">Sales − Item Cost − Expenses</div>
        </div>
      </div>

      {/* Simple Bank Deposits Check */}
      <section className="card" aria-labelledby="recon-h">
        <div className="card-header">
          <h2 id="recon-h" className="card-title">
            Check Bank Deposits Against Unpaid Bills
          </h2>
          <label className="btn btn-sm btn-secondary" style={{ cursor: 'pointer' }}>
            <Upload size={14} aria-hidden="true" />
            Upload Bank CSV
            <input type="file" accept=".csv,.txt" className="visually-hidden" onChange={handleCsvUpload} />
          </label>
        </div>

        {/* Native Mobile Bank Deposit Cards */}
        <div className="mobile-card-list" aria-label="Bank Deposits Mobile List">
          {state.bankTransactions.map((txn) => {
            const matchedSale = state.sales.find((s) => s.id === txn.matchedSaleId);
            const selectedCustId =
              manualCustomerByTxn[txn.id] ?? txn.matchedCustomerId ?? state.customers[0]?.id ?? '';
            return (
              <div key={txn.id} className="mobile-item-card">
                <div className="mobile-item-top">
                  <div>
                    <div style={{ fontWeight: 700, fontSize: '0.92rem' }}>
                      {matchedSale ? matchedSale.customerName : txn.senderHint}
                    </div>
                    <div style={{ fontSize: '0.76rem', color: 'var(--ink-muted)' }}>
                      {formatDateIN(txn.date)} · {txn.referenceNo}
                    </div>
                  </div>
                  <div style={{ textAlign: 'end' }}>
                    <div style={{ fontWeight: 800, fontSize: '1rem' }}>{formatINR(txn.amount)}</div>
                    {txn.matchStatus === 'RECONCILED' && <span className="badge badge-success">Matched</span>}
                    {txn.matchStatus === 'PROPOSED' && <span className="badge badge-blue">Ready</span>}
                    {txn.matchStatus === 'UNMATCHED' && <span className="badge badge-warn">Pick Name</span>}
                    {txn.matchStatus === 'IGNORED' && <span className="badge badge-neutral">Skipped</span>}
                  </div>
                </div>
                {txn.matchStatus !== 'RECONCILED' && txn.matchStatus !== 'IGNORED' && (
                  <div className="mobile-item-bottom">
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => {
                        const res = onReconcileBankTxn({
                          customerId: selectedCustId,
                          amount: txn.amount,
                          mode: 'BANK_TRANSFER',
                          referenceNo: txn.referenceNo,
                          targetSaleId: txn.matchedSaleId,
                          source: 'BANK_SYNC',
                          bankTxnId: txn.id,
                          note: `Bank deposit ${txn.referenceNo}`,
                        });
                        setStatusMsg(res.message);
                      }}
                    >
                      Confirm Match
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm btn-secondary"
                      onClick={() => onIgnoreBankTxn(txn.id)}
                    >
                      Skip
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div tabIndex={0} role="region" aria-labelledby={bankCaptionId} className="table-wrapper desktop-table-only">
          <table className="data-table">
            <caption id={bankCaptionId}>Incoming Bank Payments</caption>
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Bank Message</th>
                <th scope="col" className="num">Amount</th>
                <th scope="col">Who Paid?</th>
                <th scope="col">Status</th>
                <th scope="col">Action</th>
              </tr>
            </thead>
            <tbody>
              {state.bankTransactions.map((txn) => {
                const matchedSale = state.sales.find((s) => s.id === txn.matchedSaleId);
                const selectedCustId =
                  manualCustomerByTxn[txn.id] ?? txn.matchedCustomerId ?? state.customers[0]?.id ?? '';
                return (
                  <tr key={txn.id}>
                    <th scope="row">{formatDateIN(txn.date)}</th>
                    <td data-label="Message">{txn.description}</td>
                    <td data-label="Amount" className="num">
                      <strong>{formatINR(txn.amount)}</strong>
                    </td>
                    <td data-label="Who Paid?">
                      {matchedSale ? (
                        <span>
                          <strong>{matchedSale.customerName}</strong> ({matchedSale.invoiceNo})
                        </span>
                      ) : txn.matchStatus === 'UNMATCHED' ? (
                        <select
                          aria-label={`Select customer for ${txn.referenceNo}`}
                          value={selectedCustId}
                          onChange={(e) =>
                            setManualCustomerByTxn((prev) => ({
                              ...prev,
                              [txn.id]: e.target.value,
                            }))
                          }
                        >
                          {state.customers.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.name}
                            </option>
                          ))}
                        </select>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td data-label="Status">
                      {txn.matchStatus === 'RECONCILED' && <span className="badge badge-success">Matched</span>}
                      {txn.matchStatus === 'PROPOSED' && <span className="badge badge-blue">Ready to Confirm</span>}
                      {txn.matchStatus === 'UNMATCHED' && <span className="badge badge-warn">Pick Customer</span>}
                      {txn.matchStatus === 'IGNORED' && <span className="badge badge-neutral">Skipped</span>}
                    </td>
                    <td data-label="Action">
                      {txn.matchStatus === 'RECONCILED' || txn.matchStatus === 'IGNORED' ? (
                        <span style={{ color: 'var(--ink-muted)', fontSize: '0.82rem' }}>Done</span>
                      ) : (
                        <div style={{ display: 'flex', gap: '0.35rem' }}>
                          <button
                            type="button"
                            className="btn btn-sm btn-primary"
                            onClick={() => {
                              const res = onReconcileBankTxn({
                                customerId: selectedCustId,
                                amount: txn.amount,
                                mode: 'BANK_TRANSFER',
                                referenceNo: txn.referenceNo,
                                targetSaleId: txn.matchedSaleId,
                                source: 'BANK_SYNC',
                                bankTxnId: txn.id,
                                note: `Bank deposit ${txn.referenceNo}`,
                              });
                              setStatusMsg(res.message);
                            }}
                          >
                            <CheckCircle2 size={13} aria-hidden="true" />
                            Confirm
                          </button>
                          <button
                            type="button"
                            className="btn btn-sm btn-secondary"
                            onClick={() => onIgnoreBankTxn(txn.id)}
                          >
                            Skip
                          </button>
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* Collapsible Full Activity Log */}
      <div>
        <button
          type="button"
          className="btn btn-sm btn-secondary"
          onClick={() => setShowAuditLog((v) => !v)}
        >
          {showAuditLog ? 'Hide Detailed History Log' : 'Show Detailed History Log'}
        </button>
      </div>

      {showAuditLog && (
        <div tabIndex={0} role="region" aria-labelledby={auditCaptionId} className="table-wrapper">
          <table className="data-table">
            <caption id={auditCaptionId}>All Saved Actions</caption>
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">What Changed</th>
              </tr>
            </thead>
            <tbody>
              {state.auditLogs.map((log) => (
                <tr key={log.id}>
                  <th scope="row">{formatDateTimeIN(log.timestamp)}</th>
                  <td data-label="What Changed">{log.summary}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
