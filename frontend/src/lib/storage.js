/**
 * Lightweight localStorage persistence for the active analysis and recent history
 * so refreshing /dashboard never loses results and users can revisit past runs.
 */

const ACTIVE_KEY = "resumeai_active_analysis_v1";
const HISTORY_KEY = "resumeai_history_v1";
const MAX_HISTORY_ITEMS = 5;

export function saveActiveAnalysis(entry) {
  if (!entry || !entry.resume) return;
  const normalized = {
    ...entry,
    analyzedAt: entry.analyzedAt || Date.now(),
  };
  try {
    localStorage.setItem(ACTIVE_KEY, JSON.stringify(normalized));
    saveToHistory(normalized);
  } catch {
    // Ignore storage quota or private-browsing failures
  }
}

export function loadActiveAnalysis() {
  try {
    const raw = localStorage.getItem(ACTIVE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && parsed.resume ? parsed : null;
  } catch {
    return null;
  }
}

export function saveToHistory(entry) {
  if (!entry || !entry.resume) return;
  try {
    const existing = loadHistory();
    const fileName = entry.fileName || "resume.pdf";
    const filtered = existing.filter((item) => item.fileName !== fileName);
    const updated = [
      {
        fileName,
        resume: entry.resume,
        analyzedAt: entry.analyzedAt || Date.now(),
      },
      ...filtered,
    ].slice(0, MAX_HISTORY_ITEMS);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(updated));
  } catch {
    // Ignore storage failures
  }
}

export function loadHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item) => item && item.resume) : [];
  } catch {
    return [];
  }
}

export function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY);
    localStorage.removeItem(ACTIVE_KEY);
  } catch {
    // Ignore storage failures
  }
}
