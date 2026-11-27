import { languageRegistry } from './languages';

export type SpeechProviderId = 'web-speech' | 'sarvam-adapter' | 'bhashini-adapter' | 'whisper-adapter';

export interface SpeechProviderInfo {
  id: SpeechProviderId;
  name: string;
  mode: 'LIVE_BROWSER' | 'CONFIGURABLE_ADAPTER';
  description: string;
  supportsNoiseMonitor: boolean;
}

export const SPEECH_PROVIDERS: SpeechProviderInfo[] = [
  {
    id: 'web-speech',
    name: 'Browser Web Speech API (Live Prototype)',
    mode: 'LIVE_BROWSER',
    description:
      'Uses your browser’s native SpeechRecognition & SpeechSynthesis engines.',
    supportsNoiseMonitor: false,
  },
  {
    id: 'sarvam-adapter',
    name: 'Sarvam AI (Saaras STT + Bulbul TTS Adapter)',
    mode: 'CONFIGURABLE_ADAPTER',
    description:
      'Architectural adapter slot for Sarvam AI Indian multilingual STT/TTS.',
    supportsNoiseMonitor: true,
  },
  {
    id: 'bhashini-adapter',
    name: 'BHASHINI ULCA (22 Scheduled Languages Adapter)',
    mode: 'CONFIGURABLE_ADAPTER',
    description:
      'Architectural adapter slot for MeitY BHASHINI ASR/TTS endpoints.',
    supportsNoiseMonitor: true,
  },
  {
    id: 'whisper-adapter',
    name: 'OpenAI Whisper + Indic TTS (Adapter)',
    mode: 'CONFIGURABLE_ADAPTER',
    description:
      'Architectural adapter slot for self-hosted Whisper multilingual ASR.',
    supportsNoiseMonitor: true,
  },
];

export interface BrowserSpeechCapabilities {
  sttAvailable: boolean;
  ttsAvailable: boolean;
}

interface WebSpeechRecognitionEvent {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: {
      isFinal: boolean;
      [altIndex: number]: {
        transcript: string;
        confidence: number;
      };
    };
  };
}

interface WebSpeechRecognitionErrorEvent {
  error: string;
}

interface WebSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((ev: WebSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: WebSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRecognitionCtor(): (new () => WebSpeechRecognition) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as
    | (new () => WebSpeechRecognition)
    | null;
}

export function getBrowserSpeechCapabilities(): BrowserSpeechCapabilities {
  const hasWindow = typeof window !== 'undefined';
  return {
    sttAvailable: Boolean(getSpeechRecognitionCtor()),
    ttsAvailable: hasWindow && 'speechSynthesis' in window,
  };
}

export interface RecognitionSessionCallbacks {
  onTranscriptUpdate: (fullTranscript: string) => void;
  onFinalStop: (finalTranscript: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}

export interface ActiveRecognitionSession {
  stop: () => void;
}

/**
 * Press-to-Start, Press-to-Stop continuous voice capture.
 * Keeps listening across pauses until the user explicitly presses Stop.
 * Does NOT open a competing getUserMedia stream so Chrome/Android STT stays stable.
 */
export function startVoiceCapture(
  langCode: string,
  callbacks: RecognitionSessionCallbacks
): ActiveRecognitionSession {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    callbacks.onError(
      'Voice mic is not supported in this browser. Please use Chrome/Edge or type below.'
    );
    callbacks.onEnd();
    return { stop: () => undefined };
  }

  let userStopped = false;
  let ended = false;
  const finalizedChunks: string[] = [];
  let latestInterim = '';

  const langConfig = languageRegistry.getByCode(langCode);
  const targetLang = langConfig?.browserSttSupported ? langCode : 'en-IN';

  let recognition: WebSpeechRecognition | null = null;

  const getCombinedText = () =>
    [...finalizedChunks, latestInterim].filter((s) => s.trim()).join(' ').trim();

  const launchRecognition = () => {
    if (userStopped) return;
    const rec = new Ctor();
    rec.lang = targetLang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;

    rec.onresult = (event) => {
      let currentInterim = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript ?? '';
        if (result.isFinal) {
          if (transcript.trim()) {
            finalizedChunks.push(transcript.trim());
          }
        } else {
          currentInterim += transcript;
        }
      }
      latestInterim = currentInterim.trim();
      callbacks.onTranscriptUpdate(getCombinedText());
    };

    rec.onerror = (event) => {
      if (userStopped) return;
      if (event.error === 'no-speech') {
        // Ignore silence in continuous press-to-stop mode; onend will restart cleanly
        return;
      }
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        userStopped = true;
        callbacks.onError('Microphone permission denied. Please allow mic access or type below.');
        if (!ended) {
          ended = true;
          callbacks.onEnd();
        }
      } else if (event.error !== 'aborted') {
        callbacks.onError(`Mic error (${event.error}). Try again or type below.`);
      }
    };

    rec.onend = () => {
      if (latestInterim) {
        finalizedChunks.push(latestInterim);
        latestInterim = '';
      }
      if (!userStopped) {
        // Browser ended due to long pause; restart automatically until user taps Stop
        try {
          launchRecognition();
          return;
        } catch {
          // Fall through if restart fails
        }
      }
      if (!ended) {
        ended = true;
        const full = getCombinedText();
        if (full) callbacks.onFinalStop(full);
        callbacks.onEnd();
      }
    };

    recognition = rec;
    try {
      rec.start();
    } catch (err) {
      userStopped = true;
      callbacks.onError(err instanceof Error ? err.message : 'Unable to start microphone.');
      if (!ended) {
        ended = true;
        callbacks.onEnd();
      }
    }
  };

  launchRecognition();

  return {
    stop: () => {
      if (userStopped) return;
      userStopped = true;
      try {
        recognition?.stop();
      } catch {
        if (!ended) {
          ended = true;
          const full = getCombinedText();
          if (full) callbacks.onFinalStop(full);
          callbacks.onEnd();
        }
      }
    },
  };
}

let speakTimer: ReturnType<typeof setTimeout> | null = null;

/** Call inside a user click/tap handler so async TTS responses aren't blocked by browser autoplay */
export function unlockTtsOnUserGesture(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    window.speechSynthesis.getVoices();
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }
  } catch {
    // ignore
  }
}

function pickBestVoice(langCode: string): SpeechSynthesisVoice | undefined {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return undefined;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return undefined;

  const normalized = langCode.toLowerCase();
  const baseLang = normalized.split('-')[0];

  // 1. Exact locale match (prefer Google / Microsoft natural voices when multiple exist)
  const exactMatches = voices.filter((v) => v.lang.toLowerCase() === normalized);
  if (exactMatches.length > 0) {
    return exactMatches.find((v) => /google|natural|online/i.test(v.name)) ?? exactMatches[0];
  }

  // 2. Language prefix match (e.g., "ta" matches "ta-IN" or "ta-LK")
  const prefixMatches = voices.filter((v) => v.lang.toLowerCase().startsWith(`${baseLang}-`) || v.lang.toLowerCase() === baseLang);
  if (prefixMatches.length > 0) {
    return prefixMatches.find((v) => /google|natural|online/i.test(v.name)) ?? prefixMatches[0];
  }

  return undefined;
}

export function speakReadback(text: string, langCode: string): { voiceAvailable: boolean } {
  if (typeof window === 'undefined' || !('speechSynthesis' in window) || !text.trim()) {
    return { voiceAvailable: false };
  }
  try {
    if (speakTimer) clearTimeout(speakTimer);
    window.speechSynthesis.cancel();
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
    }

    const config = languageRegistry.getByCode(langCode);
    const targetLang = config?.ttsLangCode ?? langCode ?? 'en-IN';
    const matchedVoice = pickBestVoice(targetLang);

    // Delay slightly after cancel() to avoid Chrome dropping the utterance
    speakTimer = setTimeout(() => {
      try {
        const utterance = new SpeechSynthesisUtterance(text);
        utterance.lang = matchedVoice?.lang ?? targetLang;
        if (matchedVoice) {
          utterance.voice = matchedVoice;
        }
        utterance.rate = 0.96;
        utterance.pitch = 1;
        window.speechSynthesis.speak(utterance);
      } catch {
        // ignore
      }
    }, 80);

    const voices = window.speechSynthesis.getVoices();
    // If voices list hasn't loaded yet (voices.length === 0), assume browser default will try targetLang
    return { voiceAvailable: voices.length === 0 || Boolean(matchedVoice) };
  } catch {
    return { voiceAvailable: false };
  }
}

export function stopSpeaking(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  try {
    if (speakTimer) clearTimeout(speakTimer);
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
}
