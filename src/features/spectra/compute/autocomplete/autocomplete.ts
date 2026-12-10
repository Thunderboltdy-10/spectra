import { wordCompletion } from "../../writing/complete";
export type DeviceComputeProfile = {
  worker: boolean;
  wasm: boolean;
  webAssemblyStreaming: boolean;
  mobile: boolean;
  logicalCores: number;
  deviceMemoryGb?: number;
  memoryPressure: "low" | "moderate" | "high" | "unknown";
  batterySaver: boolean;
  dataSaver: boolean;
};

function isConstrainedDevice(device: DeviceComputeProfile) {
  return device.mobile || device.batterySaver || device.memoryPressure === "high" || (device.deviceMemoryGb !== undefined && device.deviceMemoryGb < 4) || device.logicalCores < 4;
}

function browserComputeProfile(): DeviceComputeProfile {
  if (typeof navigator === "undefined") return { worker: false, wasm: false, webAssemblyStreaming: false, mobile: false, logicalCores: 1, memoryPressure: "unknown", batterySaver: false, dataSaver: false };
  const nav = navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean }; userAgentData?: { mobile?: boolean } };
  return {
    worker: typeof Worker !== "undefined",
    wasm: typeof WebAssembly !== "undefined",
    webAssemblyStreaming: typeof WebAssembly !== "undefined" && "instantiateStreaming" in WebAssembly,
    mobile: nav.userAgentData?.mobile ?? /Android|iPhone|iPad|Mobile/i.test(nav.userAgent),
    logicalCores: Math.max(1, nav.hardwareConcurrency || 1),
    ...(typeof nav.deviceMemory === "number" ? { deviceMemoryGb: nav.deviceMemory } : {}),
    memoryPressure: "unknown",
    batterySaver: false,
    dataSaver: nav.connection?.saveData === true,
  };
}

export type AutocompleteSurface =
  | "quick_chat"
  | "document"
  | "comment"
  | "description"
  | "plan_note"
  | "quiz_card_text"
  | "slide_text"
  | "agent_foundry"
  | "prose";

export type AutocompleteContext = {
  value: string;
  cursor: number;
  surface: AutocompleteSurface;
  /** The whole writing, when `value` is only the part around the caret: its own words are offered first. */
  document?: string;
  recentPhrases?: readonly string[];
  workspaceTerms?: readonly string[];
};

export type AutocompleteSuggestion = {
  text: string;
  tier: "deterministic" | "compact_local";
  localOnly: true;
};

export function deterministicSuggestion(
  context: AutocompleteContext,
): AutocompleteSuggestion | null {
  const before = context.value.slice(0, context.cursor);
  if (before.length < 8 || /(?:https?:\/\/|\b\d{4}-\d{2}-\d{2}|\b\w+@\w+)$/i.test(before)) return null;
  const lower = before.toLowerCase();
  const candidates = [
    ...(context.recentPhrases ?? []),
    ...(context.workspaceTerms ?? []),
  ]
    .map((value) => value.trim())
    .filter((value) => value.length >= 4 && value.length <= 100);
  const lastWords = lower.match(/[\p{L}\p{N}'’-]{2,}(?:\s+[\p{L}\p{N}'’-]{2,}){0,3}$/u)?.[0] ?? "";
  const repeated = candidates.find((candidate) => {
    const candidateLower = candidate.toLowerCase();
    return lastWords.length >= 3 && candidateLower.startsWith(lastWords) && candidateLower !== lastWords;
  });
  // Only the person's own phrases and their workspace's terms are offered: a
  // stock ending ("because the available evidence…") is never what they meant.
  return repeated ? { text: repeated.slice(lastWords.length), tier: "deterministic", localOnly: true } : null;
}

export function nextSuggestionWord(text: string) {
  const match = text.match(/^(\s*\S+\s*)/u);
  return match?.[1] ?? text;
}

export type AutocompleteSessionState = {
  suggestion: AutocompleteSuggestion | null;
  composing: boolean;
  remoteApplying: boolean;
  consecutiveDismissals: number;
};

export function createAutocompleteSession() {
  let state: AutocompleteSessionState = {
    suggestion: null,
    composing: false,
    remoteApplying: false,
    consecutiveDismissals: 0,
  };
  return {
    get state() {
      return state;
    },
    setComposition(composing: boolean) {
      state = { ...state, composing, ...(composing ? { suggestion: null } : {}) };
    },
    setRemoteApplying(remoteApplying: boolean) {
      state = { ...state, remoteApplying, ...(remoteApplying ? { suggestion: null } : {}) };
    },
    offer(suggestion: AutocompleteSuggestion | null) {
      state = {
        ...state,
        suggestion:
          state.composing || state.remoteApplying || state.consecutiveDismissals >= 3
            ? null
            : suggestion,
      };
      return state.suggestion;
    },
    dismiss() {
      state = {
        ...state,
        suggestion: null,
        consecutiveDismissals: state.consecutiveDismissals + 1,
      };
    },
    resetDismissals() {
      state = { ...state, consecutiveDismissals: 0 };
    },
    accept(value: string, mode: "word" | "all") {
      if (!state.suggestion) return value;
      const accepted = mode === "word"
        ? nextSuggestionWord(state.suggestion.text)
        : state.suggestion.text;
      const remaining = state.suggestion.text.slice(accepted.length);
      state = {
        ...state,
        suggestion: remaining
          ? { ...state.suggestion, text: remaining }
          : null,
        consecutiveDismissals: 0,
      };
      return `${value}${accepted}`;
    },
  };
}

export function autocompleteTier(device: DeviceComputeProfile) {
  if (!device.worker || !device.wasm) return 1 as const;
  return isConstrainedDevice(device) ? 1 as const : 2 as const;
}

export type LocalAutocompleteHandle = {
  result: Promise<AutocompleteSuggestion | null>;
  cancel: () => void;
  tier: 1 | 2 | 3;
};

export function requestLocalAutocomplete(
  context: AutocompleteContext,
  device = browserComputeProfile(),
): LocalAutocompleteHandle {
  const tier = autocompleteTier(device);
  // The rest of the word being written: worked out here, it is a lookup in a sorted list.
  const completed = wordCompletion(context.value.slice(0, context.cursor), context.value.slice(context.cursor), context.document);
  const word: AutocompleteSuggestion | null = completed ? { text: completed.rest, tier: "deterministic", localOnly: true } : null;
  const phrases = Boolean(context.recentPhrases?.length || context.workspaceTerms?.length);
  if (!phrases || !device.worker || !device.wasm || new TextEncoder().encode(context.value).byteLength > 96_000) {
    return { result: Promise.resolve(word), cancel: () => {}, tier: word ? 1 : 3 };
  }
  const worker = new Worker(new URL("./autocomplete.worker.ts", import.meta.url), {
    type: "module",
    name: "spectra-local-autocomplete",
  });
  let rejectTask: (reason?: unknown) => void = () => {};
  let settled = false;
  const cleanup = () => {
    if (settled) return;
    settled = true;
    worker.terminate();
  };
  const result = new Promise<AutocompleteSuggestion | null>((resolve, reject) => {
    rejectTask = reject;
    worker.onmessage = (event: MessageEvent<{ suggestion: string | null }>) => {
      // The person's own phrase first; else the word.
      resolve(event.data.suggestion ? { text: event.data.suggestion, tier: "compact_local", localOnly: true } : word);
      cleanup();
    };
    worker.onerror = () => {
      resolve(word);
      cleanup();
    };
    worker.postMessage({ ...context, tier });
  });
  return {
    result,
    tier: 2,
    cancel: () => {
      rejectTask(new DOMException("Autocomplete was cancelled.", "AbortError"));
      cleanup();
    },
  };
}
