/* Names never shown on screen (docs/WORKSPACE.md, "Words"). The desktop app is
   "Spectra for desktop" and what it does is "syncing"; "Bridge" stays in code
   and logs. "in step" is a retired phrase in any sentence. */
export const BANNED_WORDS = [
  { name: "Bridge", pattern: /\bBridge\b/ },
  { name: "in step", pattern: /\bin step\b/i },
  { name: "mount", pattern: /\bmounts?\b|\bmounted\b/i },
  { name: "binding", pattern: /\bbindings?\b/i },
  // "Privacy policy" and "Cookie policy" are plain English; a sync policy is not.
  { name: "policy", pattern: /\b(?<!(?:privacy|cookie|acceptable use)\s+)polic(?:y|ies)\b/i },
  { name: "webhook", pattern: /\bwebhooks?\b/i },
  // How much AI was used is counted in tokens. The other kind, a key, is never said.
  { name: "token", pattern: /\btokens?\b/i, allow: /^\s*Tokens(?:,|\s*$)|\btokens (?:were used|you used|and cost|by)\b/i },
  { name: "scope", pattern: /\bscopes?\b/i },
  { name: "materialize", pattern: /\bmateriali[sz]e[sd]?\b/i },
  { name: "evict", pattern: /\bevict(?:ed|s|ion)?\b/i },
  // "item" as a noun for tasks or emails. Plain English ("menu items", "items in a list") is allowed below.
  { name: "item", pattern: /\bitems?\b/i, allow: /\b(?:menu|list|line|news|agenda|checklist|to-do list) items?\b|\bitems? (?:in|on) (?:this|the|a) (?:list|menu)\b/i },
  { name: "Keep in step", pattern: /\bkeep in step\b/i },
  { name: "Follow the original", pattern: /\bfollow the original\b/i },
  { name: "Bring in a copy", pattern: /\bbring in a copy\b/i },
  { name: "Get Spectra ready", pattern: /\bget spectra ready\b/i },
  { name: "Connect your stuff", pattern: /\bconnect your stuff\b/i },
  { name: "Meet Spectra", pattern: /\bmeet spectra\b/i },
  { name: "Can't reach", pattern: /\bcan[\u2019']t reach\b/i },
  { name: "How it syncs", pattern: /\bhow it syncs\b/i },
  { name: "Shelf", pattern: /\bshel(?:f|ves)\b/i },
  { name: "Coming up", pattern: /\bcoming up\b/i },
  { name: "Done lately", pattern: /\bdone lately\b/i },
  { name: "Here now", pattern: /\bhere now\b/i },
  { name: "Take Spectra with you", pattern: /\btake spectra with you\b/i },
];
