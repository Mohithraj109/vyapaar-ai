import { useEffect, useId, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Edit3,
  Loader2,
  Mic,
  MicOff,
  Send,
  Settings,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AiApiConfig,
  AiBrainMode,
  checkLocalGeminiProxyStatus,
  loadAiApiConfig,
  LlmStructuredTurn,
  runExternalAiTurn,
  saveAiApiConfig,
} from '../agents/llmProvider';
import {
  buildLocalizedCancelConfirmation,
  buildLocalizedCommitConfirmation,
  buildLocalizedReadback,
  buildLocalizedStillNeedMessage,
  detectVoiceConfirmationDecision,
  processVoiceOrTextCommand,
} from '../agents/voiceAgent';
import { formatINR } from '../domain/formatters';
import {
  BusinessState,
  ConversationTurn,
  ExpenseCategory,
  PaymentMode,
  ProposalDraft,
} from '../domain/types';
import { languageRegistry } from '../speech/languages';
import {
  ActiveRecognitionSession,
  getBrowserSpeechCapabilities,
  speakReadback,
  startVoiceCapture,
  stopSpeaking,
  unlockTtsOnUserGesture,
} from '../speech/speechProvider';
import { ModalDialog } from './ModalDialog';

interface WhisperFlowAgentProps {
  state: BusinessState;
  ttsEnabled: boolean;
  onToggleTts: () => void;
  onChangeLanguage: (langCode: string) => void;
  onConfirmProposal: (proposal: ProposalDraft) => { ok: boolean; message: string };
}

const SIMPLE_EXAMPLES = [
  {
    label: 'Try: "5 bags of rice"',
    lang: 'en-IN',
    text: '5 bags of rice',
  },
  {
    label: 'Try: Sale to Kumar Traders',
    lang: 'en-IN',
    text: 'Sold 20 bags of Basmati rice to Kumar Traders at ₹1,200 per bag, paid ₹15,000 UPI',
  },
  {
    label: 'Try: "Who owes me money?"',
    lang: 'en-IN',
    text: 'Who owes me money?',
  },
];

function turnId(): string {
  return `turn-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
}

export function WhisperFlowAgent({
  state,
  ttsEnabled,
  onToggleTts,
  onChangeLanguage,
  onConfirmProposal,
}: WhisperFlowAgentProps) {
  const [listening, setListening] = useState(false);
  const [thinking, setThinking] = useState(false);
  const [inputText, setInputText] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [voiceNotice, setVoiceNotice] = useState<string | null>(null);
  const [proposal, setProposal] = useState<ProposalDraft | null>(null);
  const [showEditFields, setShowEditFields] = useState(false);
  const [history, setHistory] = useState<ConversationTurn[]>([]);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  const [aiConfig, setAiConfig] = useState<AiApiConfig>(() => loadAiApiConfig());
  const [aiModalOpen, setAiModalOpen] = useState(false);
  const [draftAiConfig, setDraftAiConfig] = useState<AiApiConfig>(aiConfig);

  const sessionRef = useRef<ActiveRecognitionSession | null>(null);
  const studioRef = useRef<HTMLElement | null>(null);
  const langSelectId = useId();
  const cmdInputId = useId();

  const capabilities = getBrowserSpeechCapabilities();
  const languages = languageRegistry.list();

  useEffect(() => {
    let active = true;
    checkLocalGeminiProxyStatus().then((status) => {
      if (!active || !status.configured) return;
      setAiConfig((prev) => {
        if (prev.mode !== 'builtin' || prev.apiKey.trim()) return prev;
        const next: AiApiConfig = {
          ...prev,
          mode: 'gemini',
          model: status.defaultModel || 'gemini-3.1-flash-lite',
          useLocalProxy: true,
        };
        saveAiApiConfig(next);
        return next;
      });
    });
    return () => {
      active = false;
      sessionRef.current?.stop();
      stopSpeaking();
    };
  }, []);

  const appendTurn = (role: 'user' | 'assistant', text: string) => {
    setHistory((prev) => [
      ...prev.slice(-9),
      { id: turnId(), role, text, timestamp: new Date().toISOString() },
    ]);
  };

  const speakInLanguage = (text: string, langCode: string) => {
    const resolved = languageRegistry.getByCode(langCode);
    if (resolved && resolved.code !== state.profile.preferredLanguage) {
      onChangeLanguage(resolved.code);
    }
    if (!ttsEnabled) return;
    const { voiceAvailable } = speakReadback(text, langCode);
    if (!voiceAvailable && capabilities.ttsAvailable) {
      const langLabel = resolved?.name.split('/')[0].trim() ?? langCode;
      setVoiceNotice(
        `Your browser/OS does not have a native ${langLabel} TTS voice installed, so spoken audio may fall back to the default voice.`
      );
    } else {
      setVoiceNotice(null);
    }
  };

  const commitActiveProposal = (target: ProposalDraft) => {
    unlockTtsOnUserGesture();
    const res = onConfirmProposal(target);
    if (res.ok) {
      const confirmMsg = buildLocalizedCommitConfirmation(
        target.detectedLanguage,
        target,
        res.message
      );
      setFeedbackBanner({ type: 'success', text: confirmMsg });
      appendTurn('assistant', confirmMsg);
      speakInLanguage(confirmMsg, target.detectedLanguage);
      setProposal(null);
      setShowEditFields(false);
      setInputText('');
    } else {
      setFeedbackBanner({ type: 'error', text: res.message });
    }
  };

  const rejectActiveProposal = () => {
    unlockTtsOnUserGesture();
    stopSpeaking();
    const lang = proposal?.detectedLanguage ?? state.profile.preferredLanguage;
    const cancelMsg = buildLocalizedCancelConfirmation(lang);
    setProposal(null);
    setShowEditFields(false);
    setFeedbackBanner(null);
    appendTurn('assistant', cancelMsg);
    speakInLanguage(cancelMsg, lang);
  };

  const convertLlmTurnToProposal = (
    llm: LlmStructuredTurn,
    userText: string
  ): ProposalDraft | null => {
    const langCode = llm.detectedLanguageCode || state.profile.preferredLanguage;
    const langName = languageRegistry.getByCode(langCode)?.name ?? langCode;
    const propId = `prop-${Date.now().toString(36)}`;

    if (llm.intent === 'QUERY' || llm.intent === 'CLARIFY') {
      return {
        proposalId: propId,
        intent: llm.intent === 'QUERY' ? 'QUERY_PROFIT_REPORT' : 'CLARIFICATION_NEEDED',
        routedAgents: ['AI Conversation Agent', 'Voice Response Agent'],
        confidence: 0.92,
        detectedLanguage: langCode,
        languageName: langName,
        codeSwitched: false,
        originalTranscript: userText,
        source: 'VOICE',
        missingFields: llm.missingFields ?? [],
        warnings: [],
        readbackText: llm.replyInUserLanguage,
        answerText: llm.replyInUserLanguage,
        status: 'ANSWERED',
        createdAt: new Date().toISOString(),
      };
    }

    const matchedProd = llm.productId
      ? state.products.find((p) => p.id === llm.productId)
      : llm.productName
      ? state.products.find(
          (p) => p.name.toLowerCase() === llm.productName!.trim().toLowerCase()
        )
      : undefined;

    const firstExtra = llm.items && llm.items.length > 0 ? llm.items[0] : undefined;
    const resolvedProdName =
      matchedProd?.name ?? llm.productName ?? firstExtra?.productName ?? proposal?.productName;
    const resolvedUnit =
      matchedProd?.unit ?? llm.unit ?? firstExtra?.unit ?? proposal?.unit ?? 'units';
    const qty = llm.quantity ?? firstExtra?.quantity ?? proposal?.quantity;
    const unitPrice = llm.unitPrice ?? firstExtra?.unitPrice ?? proposal?.unitPrice;
    const extraItems =
      llm.items && llm.items.length > 1
        ? llm.items.map((it) => ({
            productId: it.productId ?? undefined,
            productName: it.productName,
            unit: it.unit ?? 'units',
            quantity: it.quantity,
            unitPrice: it.unitPrice,
          }))
        : undefined;

    const totalAmount = extraItems
      ? extraItems.reduce((sum, it) => sum + Math.round(it.quantity * it.unitPrice), 0)
      : qty && unitPrice
      ? Math.round(qty * unitPrice)
      : undefined;
    const amountPaid =
      llm.amountPaid !== undefined && llm.amountPaid !== null
        ? llm.amountPaid
        : proposal?.amountPaid ?? totalAmount;
    const pendingAmount =
      totalAmount !== undefined && amountPaid !== undefined
        ? Math.max(0, totalAmount - amountPaid)
        : undefined;

    const missingFields: string[] = [];
    if (llm.intent === 'RECORD_SALE' || llm.intent === 'RECORD_PURCHASE') {
      if (!resolvedProdName) missingFields.push('Item Name');
      if (!qty || qty <= 0) missingFields.push('How Many');
      if (!unitPrice || unitPrice <= 0) missingFields.push('Price');
    } else if (llm.intent === 'RECORD_EXPENSE' || llm.intent === 'RECORD_CUSTOMER_PAYMENT') {
      if (!llm.amountPaid && !llm.unitPrice) missingFields.push('Amount');
    }

    const warnings: string[] = [];
    if (llm.intent === 'RECORD_SALE' && matchedProd && qty && qty > matchedProd.currentStock) {
      warnings.push(
        `Only ${matchedProd.currentStock} ${matchedProd.unit} left in stock (you asked for ${qty}).`
      );
    }

    const party = llm.partyId
      ? llm.intent === 'RECORD_PURCHASE'
        ? state.suppliers.find((s) => s.id === llm.partyId)
        : state.customers.find((c) => c.id === llm.partyId)
      : undefined;

    return {
      proposalId: propId,
      intent: llm.intent as ProposalDraft['intent'],
      routedAgents: ['AI Conversation Agent', 'Voice Response Agent'],
      confidence: 0.94,
      detectedLanguage: langCode,
      languageName: langName,
      codeSwitched: false,
      originalTranscript: userText,
      source: 'VOICE',
      partyId: party?.id,
      partyName:
        party?.name ??
        llm.partyName ??
        (llm.intent === 'RECORD_PURCHASE'
          ? state.suppliers[0]?.name ?? 'General Supplier'
          : 'Walk-in Cash Customer'),
      productId: matchedProd?.id,
      productName: resolvedProdName,
      unit: resolvedUnit,
      quantity: qty ?? undefined,
      unitPrice: unitPrice ?? undefined,
      extraItems,
      totalAmount:
        totalAmount ??
        (llm.intent === 'RECORD_EXPENSE' || llm.intent === 'RECORD_CUSTOMER_PAYMENT'
          ? llm.amountPaid ?? undefined
          : undefined),
      amountPaid: amountPaid ?? undefined,
      pendingAmount,
      paymentMode: llm.paymentMode ?? proposal?.paymentMode ?? 'CASH',
      expenseCategory: llm.expenseCategory ?? undefined,
      expenseDescription: llm.expenseDescription ?? userText,
      missingFields,
      warnings,
      readbackText: llm.replyInUserLanguage,
      status: 'PENDING_CONFIRMATION',
      createdAt: new Date().toISOString(),
    };
  };

  const runCommand = async (text: string, overrideLang?: string) => {
    const clean = text.trim();
    if (!clean) return;
    const activeLang = overrideLang ?? state.profile.preferredLanguage;
    setVoiceError(null);
    setVoiceNotice(null);
    setFeedbackBanner(null);
    appendTurn('user', clean);
    setInputText('');

    if (proposal && proposal.status === 'PENDING_CONFIRMATION') {
      const decision = detectVoiceConfirmationDecision(clean);
      if (decision === 'CONFIRM') {
        if (proposal.missingFields.length === 0 && proposal.warnings.length === 0) {
          commitActiveProposal(proposal);
        } else {
          const msg = buildLocalizedStillNeedMessage(
            proposal.detectedLanguage,
            proposal.missingFields
          );
          appendTurn('assistant', msg);
          speakInLanguage(msg, proposal.detectedLanguage);
        }
        return;
      }
      if (decision === 'REJECT') {
        rejectActiveProposal();
        return;
      }
    }

    if (aiConfig.mode !== 'builtin' && (aiConfig.useLocalProxy || aiConfig.apiKey.trim())) {
      setThinking(true);
      try {
        const llmTurn = await runExternalAiTurn(
          aiConfig,
          clean,
          history,
          proposal,
          overrideLang ? { ...state, profile: { ...state.profile, preferredLanguage: activeLang } } : state
        );
        const replyLang = llmTurn.detectedLanguageCode || activeLang;
        if (llmTurn.intent === 'CONFIRM' && proposal?.status === 'PENDING_CONFIRMATION') {
          setThinking(false);
          if (proposal.missingFields.length === 0 && proposal.warnings.length === 0) {
            commitActiveProposal(proposal);
          } else {
            appendTurn('assistant', llmTurn.replyInUserLanguage);
            speakInLanguage(llmTurn.replyInUserLanguage, replyLang);
          }
          return;
        }
        if (llmTurn.intent === 'REJECT' && proposal?.status === 'PENDING_CONFIRMATION') {
          setThinking(false);
          rejectActiveProposal();
          return;
        }
        const nextProp = convertLlmTurnToProposal(llmTurn, clean);
        setProposal(nextProp);
        if (nextProp) {
          appendTurn('assistant', nextProp.readbackText);
          speakInLanguage(nextProp.readbackText, nextProp.detectedLanguage);
        }
        setThinking(false);
        return;
      } catch {
        setThinking(false);
      }
    }

    const nextProposal = processVoiceOrTextCommand(clean, state, {
      preferredLangCode: activeLang,
      activeProposal: proposal,
    });
    setProposal(nextProposal);
    appendTurn('assistant', nextProposal.readbackText);
    speakInLanguage(nextProposal.readbackText, nextProposal.detectedLanguage);
  };

  const toggleMicrophone = () => {
    unlockTtsOnUserGesture();
    if (listening) {
      const activeSession = sessionRef.current;
      sessionRef.current = null;
      setListening(false);
      activeSession?.stop();
      return;
    }

    stopSpeaking();
    setVoiceError(null);
    setVoiceNotice(null);
    setInputText('');
    setListening(true);

    sessionRef.current = startVoiceCapture(state.profile.preferredLanguage, {
      onTranscriptUpdate: (text) => setInputText(text),
      onFinalStop: (text) => {
        setListening(false);
        sessionRef.current = null;
        if (text.trim()) {
          void runCommand(text);
        } else {
          setVoiceError('No speech captured. Tap the mic, speak clearly, then tap Stop.');
        }
      },
      onError: (msg) => setVoiceError(msg),
      onEnd: () => {
        setListening(false);
        sessionRef.current = null;
      },
    });
  };

  const updateProposalField = (patch: Partial<ProposalDraft>) => {
    if (!proposal) return;
    const updated: ProposalDraft = { ...proposal, ...patch };

    if (updated.intent === 'RECORD_SALE' || updated.intent === 'RECORD_PURCHASE') {
      const qty = updated.quantity ?? 0;
      const price = updated.unitPrice ?? 0;
      if (qty > 0 && price > 0) {
        updated.totalAmount = Math.round(qty * price);
        const paid = Math.min(updated.totalAmount, Math.max(0, updated.amountPaid ?? 0));
        updated.amountPaid = paid;
        updated.pendingAmount = Math.max(0, updated.totalAmount - paid);
      }
      updated.missingFields = [];
      if (!updated.productId && !(updated.productName ?? '').trim()) {
        updated.missingFields.push('Item');
      }
      if (!updated.quantity || updated.quantity <= 0) updated.missingFields.push('How Many');
      if (!updated.unitPrice || updated.unitPrice <= 0) updated.missingFields.push('Price');

      updated.warnings = [];
      if (updated.intent === 'RECORD_SALE' && updated.productId && updated.quantity) {
        const prod = state.products.find((p) => p.id === updated.productId);
        if (prod && updated.quantity > prod.currentStock) {
          updated.warnings.push(
            `Only ${prod.currentStock} ${prod.unit} left in stock (asked for ${updated.quantity}).`
          );
        }
      }
    }

    if (updated.intent === 'RECORD_EXPENSE' || updated.intent === 'RECORD_CUSTOMER_PAYMENT') {
      updated.missingFields = [];
      if (!updated.totalAmount || updated.totalAmount <= 0) {
        updated.missingFields.push('Amount');
      }
    }

    updated.readbackText = buildLocalizedReadback(updated);
    setProposal(updated);
  };

  const waveHeights = [10, 18, 24, 15, 22, 13, 17];

  return (
    <>
      <section ref={studioRef} className="voice-hero" aria-label="Talk to VyapaarAI">
        {/* Top Row: Big Friendly Mic + Language + Sound + Gear */}
        <div className="voice-hero-top">
          <div className="toolbar-group">
            <button
              type="button"
              className={`mic-hero-btn ${listening ? 'is-listening' : ''}`}
              onClick={toggleMicrophone}
            >
              {listening ? <MicOff size={22} aria-hidden="true" /> : <Mic size={22} aria-hidden="true" />}
              <span>{listening ? 'Listening… Tap to Stop & Send' : 'Tap to Start Speaking'}</span>
            </button>

            {listening && (
              <div className="whisper-wave" aria-hidden="true">
                {waveHeights.map((h, i) => (
                  <span key={i} style={{ height: `${h}px` }} />
                ))}
              </div>
            )}

            <span className="voice-hero-hint" style={{ fontSize: '0.88rem', color: 'var(--ink-muted)' }}>
              {listening
                ? 'Speak freely — tap the red button when finished.'
                : 'Tap to start, speak in your language, then tap Stop to send.'}
            </span>
          </div>

          <div className="toolbar-group">
            <label htmlFor={langSelectId} className="visually-hidden">
              Language
            </label>
            <select
              id={langSelectId}
              value={state.profile.preferredLanguage}
              onChange={(e) => onChangeLanguage(e.target.value)}
              style={{ width: 'auto', minWidth: '150px', minBlockSize: '40px' }}
            >
              {languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.nativeName} ({l.name.split('/')[0].trim()})
                </option>
              ))}
            </select>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={onToggleTts}
              aria-pressed={ttsEnabled}
              aria-label={ttsEnabled ? 'Turn voice off' : 'Turn voice on'}
              title={ttsEnabled ? 'Speaker ON' : 'Speaker OFF'}
            >
              {ttsEnabled ? <Volume2 size={16} aria-hidden="true" /> : <VolumeX size={16} aria-hidden="true" />}
            </button>

            <button
              type="button"
              className="btn btn-sm btn-secondary"
              onClick={() => {
                setDraftAiConfig(aiConfig);
                setAiModalOpen(true);
              }}
              aria-label="AI Settings"
              title="AI Brain Settings"
            >
              <Settings size={16} aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Simple Chat History (only visible once you start talking) */}
        {history.length > 0 && (
          <div className="wf-chat-log" aria-label="Conversation">
            {history.map((turn) => (
              <div
                key={turn.id}
                className={`wf-bubble ${turn.role === 'user' ? 'is-user' : 'is-assistant'}`}
              >
                {turn.text}
              </div>
            ))}
            {thinking && (
              <div className="wf-bubble is-assistant" style={{ display: 'inline-flex', alignItems: 'center', gap: '0.4rem' }}>
                <Loader2 size={14} aria-hidden="true" />
                <span>Thinking…</span>
              </div>
            )}
          </div>
        )}

        {/* Type Box */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            unlockTtsOnUserGesture();
            void runCommand(inputText);
          }}
          style={{ display: 'flex', gap: '0.55rem', flexWrap: 'wrap', alignItems: 'center' }}
        >
          <label htmlFor={cmdInputId} className="visually-hidden">
            Type what happened
          </label>
          <input
            id={cmdInputId}
            type="text"
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && e.nativeEvent.isComposing) e.preventDefault();
            }}
            placeholder={
              listening
                ? 'Listening… your words appear here live'
                : proposal?.status === 'PENDING_CONFIRMATION' && proposal.missingFields.length > 0
                  ? `Answer here: ${proposal.missingFields.join(' or ')}...`
                  : 'Or type here... e.g. "Sold 5 bags rice" or "Who owes me money?"'
            }
            style={{ flex: '1 1 260px' }}
          />
          <button type="submit" disabled={thinking} className="btn btn-primary">
            <Send size={16} aria-hidden="true" />
            Send
          </button>
          {history.length > 0 && (
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => {
                stopSpeaking();
                setHistory([]);
                setProposal(null);
                setFeedbackBanner(null);
                setVoiceNotice(null);
                setShowEditFields(false);
              }}
            >
              New Chat
            </button>
          )}
        </form>

        {/* 3 Friendly Quick Examples (hidden once conversation starts) */}
        {history.length === 0 && (
          <div className="chip-row" aria-label="Quick examples">
            {SIMPLE_EXAMPLES.map((preset) => (
              <button
                key={preset.label}
                type="button"
                className="chip-btn"
                onClick={() => {
                  unlockTtsOnUserGesture();
                  onChangeLanguage(preset.lang);
                  setProposal(null);
                  void runCommand(preset.text, preset.lang);
                }}
              >
                {preset.label}
              </button>
            ))}
          </div>
        )}

        {voiceError && (
          <div className="alert-banner alert-warn" role="alert">
            <AlertCircle size={16} aria-hidden="true" />
            <span>{voiceError}</span>
          </div>
        )}

        {voiceNotice && !voiceError && (
          <div className="alert-banner alert-warn" role="status">
            <Volume2 size={16} aria-hidden="true" />
            <span>{voiceNotice}</span>
          </div>
        )}

        {feedbackBanner && (
          <div
            className={`alert-banner ${
              feedbackBanner.type === 'success' ? 'alert-success' : 'alert-danger'
            }`}
            role="status"
          >
            <span>{feedbackBanner.text}</span>
          </div>
        )}

        {/* Friendly Confirmation Card */}
        {proposal && proposal.status === 'PENDING_CONFIRMATION' && (
          <div className="confirm-card" aria-live="polite">
            <div style={{ fontSize: '1rem', fontWeight: 600, color: 'var(--ink-primary)' }}>
              {proposal.readbackText}
            </div>

            {/* 1-Tap Brand Choice Chips if ambiguous */}
            {proposal.ambiguousProducts && proposal.ambiguousProducts.length > 1 && !proposal.productId && (
              <div className="chip-row">
                {proposal.ambiguousProducts.map((cand) => (
                  <button
                    key={cand.id}
                    type="button"
                    className="btn btn-sm btn-soft-blue"
                    onClick={() => {
                      appendTurn('user', cand.name);
                      const next: ProposalDraft = {
                        ...proposal,
                        productId: cand.id,
                        productName: cand.name,
                        unit: cand.unit,
                        ambiguousProducts: undefined,
                        missingFields: proposal.missingFields.filter((f) => !f.includes('Item') && !f.includes('Product')),
                      };
                      next.readbackText = buildLocalizedReadback(next);
                      setProposal(next);
                      appendTurn('assistant', next.readbackText);
                      unlockTtsOnUserGesture();
                      speakInLanguage(next.readbackText, next.detectedLanguage);
                    }}
                  >
                    {cand.name} (₹{cand.defaultSellPrice})
                  </button>
                ))}
              </div>
            )}

            {proposal.warnings.length > 0 && (
              <div className="alert-banner alert-danger">
                <AlertCircle size={16} aria-hidden="true" />
                <span>{proposal.warnings.join(' ')}</span>
              </div>
            )}

            {/* Big Obvious Buttons */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.6rem', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', gap: '0.45rem', flexWrap: 'wrap' }}>
                <button
                  type="button"
                  className="btn btn-sm btn-secondary"
                  onClick={() => setShowEditFields((v) => !v)}
                >
                  <Edit3 size={14} aria-hidden="true" />
                  {showEditFields ? 'Hide Details' : 'Edit Details'}
                </button>
                {capabilities.ttsAvailable && (
                  <button
                    type="button"
                    className="btn btn-sm btn-secondary"
                    onClick={() => {
                      unlockTtsOnUserGesture();
                      speakInLanguage(proposal.readbackText, proposal.detectedLanguage);
                    }}
                  >
                    <Volume2 size={14} aria-hidden="true" />
                    Listen Again
                  </button>
                )}
              </div>

              <div style={{ display: 'flex', gap: '0.55rem' }}>
                <button type="button" className="btn btn-secondary" onClick={rejectActiveProposal}>
                  <X size={16} aria-hidden="true" />
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn btn-success"
                  disabled={proposal.missingFields.length > 0 || proposal.warnings.length > 0}
                  onClick={() => commitActiveProposal(proposal)}
                >
                  <Check size={16} aria-hidden="true" />
                  Yes, Save It
                </button>
              </div>
            </div>

            {/* Optional Inline Edit Fields (only shown if user clicks "Edit Details") */}
            {showEditFields && (proposal.intent === 'RECORD_SALE' || proposal.intent === 'RECORD_PURCHASE') && (
              <div className="form-grid" style={{ paddingTop: '0.6rem', borderTop: '1px solid #bfdbfe' }}>
                <div className="three-col-grid">
                  <div className="field">
                    <label htmlFor="wf-product">Item Name</label>
                    <input
                      id="wf-product"
                      type="text"
                      list="wf-product-list"
                      value={proposal.productName ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const prod = state.products.find(
                          (p) => p.name.toLowerCase() === val.trim().toLowerCase()
                        );
                        updateProposalField({
                          productId: prod?.id,
                          productName: prod?.name ?? val,
                          unit: prod?.unit ?? proposal.unit ?? 'units',
                          ambiguousProducts: undefined,
                        });
                      }}
                    />
                    <datalist id="wf-product-list">
                      {state.products.map((p) => (
                        <option key={p.id} value={p.name} />
                      ))}
                    </datalist>
                  </div>

                  <div className="field">
                    <label htmlFor="wf-party">
                      {proposal.intent === 'RECORD_SALE' ? 'Customer' : 'Supplier'}
                    </label>
                    <input
                      id="wf-party"
                      type="text"
                      list="wf-party-list"
                      value={proposal.partyName ?? ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        const list =
                          proposal.intent === 'RECORD_SALE' ? state.customers : state.suppliers;
                        const found = list.find(
                          (x) => x.name.toLowerCase() === val.trim().toLowerCase()
                        );
                        updateProposalField({ partyId: found?.id, partyName: found?.name ?? val });
                      }}
                    />
                    <datalist id="wf-party-list">
                      {(proposal.intent === 'RECORD_SALE' ? state.customers : state.suppliers).map(
                        (party) => (
                          <option key={party.id} value={party.name} />
                        )
                      )}
                    </datalist>
                  </div>

                  <div className="field">
                    <label htmlFor="wf-mode">Paid By</label>
                    <input
                      id="wf-mode"
                      type="text"
                      list="wf-mode-list"
                      value={proposal.paymentMode ?? 'CASH'}
                      onChange={(e) =>
                        updateProposalField({ paymentMode: e.target.value as PaymentMode })
                      }
                    />
                    <datalist id="wf-mode-list">
                      <option value="CASH" />
                      <option value="UPI" />
                      <option value="BANK_TRANSFER" />
                      <option value="CREDIT" />
                    </datalist>
                  </div>
                </div>

                <div className="three-col-grid">
                  <div className="field">
                    <label htmlFor="wf-qty">How Many ({proposal.unit ?? 'units'})</label>
                    <input
                      id="wf-qty"
                      type="number"
                      min={1}
                      value={proposal.quantity ?? ''}
                      onChange={(e) =>
                        updateProposalField({ quantity: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="wf-price">Price Each (₹)</label>
                    <input
                      id="wf-price"
                      type="number"
                      min={0}
                      value={proposal.unitPrice ?? ''}
                      onChange={(e) =>
                        updateProposalField({ unitPrice: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                  <div className="field">
                    <label htmlFor="wf-paid">Paid Now (₹)</label>
                    <input
                      id="wf-paid"
                      type="number"
                      min={0}
                      max={proposal.totalAmount ?? undefined}
                      value={proposal.amountPaid ?? 0}
                      onChange={(e) =>
                        updateProposalField({ amountPaid: Number(e.target.value) || 0 })
                      }
                    />
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.88rem', fontWeight: 700 }}>
                  <span>Total: {formatINR(proposal.totalAmount ?? 0)}</span>
                  <span style={{ color: 'var(--warn-text)' }}>
                    Pending: {formatINR(proposal.pendingAmount ?? 0)}
                  </span>
                </div>
              </div>
            )}

            {showEditFields && proposal.intent === 'RECORD_EXPENSE' && (
              <div className="form-row-2" style={{ paddingTop: '0.6rem', borderTop: '1px solid #bfdbfe' }}>
                <div className="field">
                  <label htmlFor="wf-exp-cat">What For</label>
                  <input
                    id="wf-exp-cat"
                    type="text"
                    value={proposal.expenseCategory ?? 'Other'}
                    onChange={(e) =>
                      updateProposalField({ expenseCategory: e.target.value as ExpenseCategory })
                    }
                  />
                </div>
                <div className="field">
                  <label htmlFor="wf-exp-amt">Amount (₹)</label>
                  <input
                    id="wf-exp-amt"
                    type="number"
                    min={1}
                    value={proposal.totalAmount ?? ''}
                    onChange={(e) =>
                      updateProposalField({ totalAmount: Number(e.target.value) || 0 })
                    }
                  />
                </div>
              </div>
            )}
          </div>
        )}
      </section>

      {/* Hidden-until-tapped AI Brain Settings Modal */}
      <ModalDialog open={aiModalOpen} onClose={() => setAiModalOpen(false)} title="Voice & AI Settings">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setAiConfig(draftAiConfig);
            saveAiApiConfig(draftAiConfig);
            setAiModalOpen(false);
          }}
          className="form-grid"
        >
          <div className="field">
            <label htmlFor="ai-mode">AI Reasoning Mode</label>
            <select
              id="ai-mode"
              autoFocus
              value={draftAiConfig.mode}
              onChange={(e) => {
                const mode = e.target.value as AiBrainMode;
                setDraftAiConfig({
                  ...draftAiConfig,
                  mode,
                  model:
                    mode === 'gemini'
                      ? 'gemini-3.1-flash-lite'
                      : mode === 'openai-compatible'
                      ? 'gpt-4o-mini'
                      : draftAiConfig.model,
                });
              }}
            >
              <option value="builtin">Built-in Offline Mode</option>
              <option value="gemini">Google Gemini AI</option>
              <option value="openai-compatible">OpenAI / Groq Compatible</option>
            </select>
          </div>

          {draftAiConfig.mode !== 'builtin' && (
            <>
              <div className="field">
                <label htmlFor="ai-key">
                  API Key {draftAiConfig.useLocalProxy && draftAiConfig.mode === 'gemini' ? '(Using local .env.local)' : ''}
                </label>
                <input
                  id="ai-key"
                  type="text"
                  required={!(draftAiConfig.useLocalProxy && draftAiConfig.mode === 'gemini')}
                  autoComplete="off"
                  value={draftAiConfig.apiKey}
                  onChange={(e) => setDraftAiConfig({ ...draftAiConfig, apiKey: e.target.value })}
                  placeholder={
                    draftAiConfig.useLocalProxy && draftAiConfig.mode === 'gemini'
                      ? 'Configured locally via .env.local'
                      : 'Paste your API key...'
                  }
                />
              </div>

              <div className="field">
                <label htmlFor="ai-model">Model</label>
                <input
                  id="ai-model"
                  type="text"
                  required
                  value={draftAiConfig.model}
                  onChange={(e) => setDraftAiConfig({ ...draftAiConfig, model: e.target.value })}
                />
              </div>
            </>
          )}

          <div className="dialog-footer" style={{ padding: '0.75rem 0 0', background: 'transparent' }}>
            <button type="button" className="btn btn-secondary" onClick={() => setAiModalOpen(false)}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary">Save</button>
          </div>
        </form>
      </ModalDialog>

      {/* Floating Quick Mic */}
      <div className="voice-fab-wrap">
        <button
          type="button"
          className={`voice-fab ${listening ? 'is-listening' : ''}`}
          onClick={() => {
            studioRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
            toggleMicrophone();
          }}
          aria-label={listening ? 'Stop microphone' : 'Tap to speak'}
        >
          {listening ? <MicOff size={20} aria-hidden="true" /> : <Mic size={20} aria-hidden="true" />}
          <span>{listening ? 'Stop' : 'Speak'}</span>
        </button>
      </div>
    </>
  );
}
