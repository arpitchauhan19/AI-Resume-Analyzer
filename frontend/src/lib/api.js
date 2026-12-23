import axios from "axios";
import { parsePdfFileLocally, analyzeResumeLocally } from "./localAnalyzer";

/*
 * Base URL for the Node/Express backend.
 *
 * Resolution rules (Vite inlines env vars at BUILD time):
 *   - Configured explicitly via `VITE_API_URL` — recommended for every real
 *     deployment (dev, staging, production).
 *   - Local development (`vite dev`) falls back to the backend the project
 *     ships with on :5000 so `npm run dev` works with zero configuration.
 *   - In a PRODUCTION build the localhost fallback is intentionally removed:
 *     if `VITE_API_URL` was not provided at build time we fail loudly instead
 *     of silently shipping a bundle that points at the end-user's own machine.
 */
const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();

if (!configuredApiUrl && import.meta.env.PROD) {
  throw new Error(
    "[config] VITE_API_URL is not set. Define it at build time " +
      "(e.g. VITE_API_URL=https://api.example.com npm run build) so the " +
      "production build targets your deployed backend instead of localhost."
  );
}

const configuredParserUrl = import.meta.env.VITE_PARSER_URL?.trim();
const DEFAULT_PARSER_URL = import.meta.env.PROD
  ? "https://ai-resume-parser-fhdr.onrender.com"
  : "http://localhost:8000";

let resolvedParserUrl = (configuredParserUrl || DEFAULT_PARSER_URL).replace(
  /\/+$/,
  ""
);

function syncParserUrl(candidate) {
  if (configuredParserUrl || typeof candidate !== "string") return;
  const trimmed = candidate.trim().replace(/\/+$/, "");
  if (trimmed) {
    resolvedParserUrl = trimmed;
  }
}

/**
 * Public URL for waking the parser service in a browser tab.
 *
 * @returns {string}
 */
export function getParserWakeUrl() {
  return `${resolvedParserUrl}/health`;
}

const api = axios.create({
  baseURL: configuredApiUrl || "http://localhost:5000",
});

/** Allow enough time for a cold Render backend to wake on the first background probe. */
const WARMUP_TIMEOUT_MS = 90000;
const WARM_BACKEND_TIMEOUT_MS = 8000;
const COLD_FAST_TIMEOUT_MS = 2500;

let lastBackendAliveAt = 0;
let lastWarmupAt = 0;

function isBackendLikelyWarm() {
  return Date.now() - lastBackendAliveAt < 13 * 60 * 1000;
}

function isColdStartOrNetworkError(err) {
  if (!axios.isAxiosError(err)) return false;
  if (!err.response) {
    return (
      err.code === "ERR_NETWORK" ||
      err.code === "ECONNABORTED" ||
      Boolean(err.message?.includes("Network Error"))
    );
  }
  const status = err.response.status;
  return status === 429 || status === 502 || status === 503 || status === 504;
}

function pingParserDirect(url) {
  if (!url) return;
  try {
    fetch(url, { mode: "no-cors" }).catch(() => {});
  } catch {
    // Ignore network errors on background probe
  }
}

/**
 * Silently warm up the backend and parser on app load.
 * Fire-and-forget — never blocks the UI and errors are ignored.
 *
 * 1. Pings the backend's /api/warmup (which triggers background parser wake).
 * 2. Also fires a direct browser request to the parser's /health endpoint so
 *    Render starts booting the container immediately from the client.
 */
export function warmUpBackend() {
  const now = Date.now();
  if (now - lastWarmupAt < 15000) return;
  lastWarmupAt = now;

  const initialWakeUrl = getParserWakeUrl();
  pingParserDirect(initialWakeUrl);

  api
    .get("/api/warmup", { timeout: WARMUP_TIMEOUT_MS })
    .then((res) => {
      if (res.data?.status === "ok") {
        lastBackendAliveAt = Date.now();
      }
      const previousUrl = resolvedParserUrl;
      syncParserUrl(res.data?.parserUrl);
      if (resolvedParserUrl !== previousUrl && !res.data?.parserReady) {
        pingParserDirect(getParserWakeUrl());
      }
    })
    .catch(() => {});
}

/**
 * Quick, non-blocking check to determine if the parser is known to be ready.
 *
 * @returns {Promise<{ ok: boolean, ready: boolean, warmingUp: boolean, parserUrl: string }>}
 */
export async function checkParserReadiness() {
  try {
    const res = await api.get("/api/warmup", { timeout: 6000 });
    if (res.data?.status === "ok") {
      lastBackendAliveAt = Date.now();
    }
    syncParserUrl(res.data?.parserUrl);
    return {
      ok: res.data?.status === "ok",
      ready: Boolean(res.data?.parserReady),
      warmingUp: Boolean(res.data?.warmingUp),
      parserUrl: getParserWakeUrl(),
    };
  } catch {
    return {
      ok: false,
      ready: false,
      warmingUp: false,
      parserUrl: getParserWakeUrl(),
    };
  }
}

/**
 * Upload and parse a resume PDF in 1–2 seconds.
 *
 * Sends the file to the Express backend when responsive; if the Render
 * free-tier backend is cold-booting or unreachable, immediately parses the
 * PDF locally in the browser so there is zero cold-start wait.
 *
 * @param {File} file
 * @param {(percent:number)=>void} [onProgress]
 * @returns {Promise<object>}
 */
export async function uploadResume(file, onProgress) {
  const formData = new FormData();
  formData.append("resume", file);

  const timeout = isBackendLikelyWarm()
    ? WARM_BACKEND_TIMEOUT_MS
    : COLD_FAST_TIMEOUT_MS;

  try {
    const { data } = await api.post("/api/upload", formData, {
      timeout,
      onUploadProgress: (event) => {
        if (!onProgress || !event.total) return;
        onProgress(Math.round((event.loaded * 100) / event.total));
      },
    });
    lastBackendAliveAt = Date.now();
    return data;
  } catch (err) {
    if (!isColdStartOrNetworkError(err)) {
      throw err;
    }

    warmUpBackend();
    if (onProgress) onProgress(85);
    const localResult = await parsePdfFileLocally(file);
    if (onProgress) onProgress(100);
    return localResult;
  }
}

/**
 * Kept for backwards compatibility — delegates to fast {@link uploadResume}.
 */
export async function uploadResumeWithRetry(file, onProgress) {
  return uploadResume(file, onProgress);
}

/**
 * Run the ATS analysis for a parsed resume against a job description.
 *
 * Calls Express (`POST /api/ats/analyze`), falling back instantly to the
 * identical client-side scoring engine if the backend is sleeping.
 *
 * @param {object} resume
 * @param {string} jobDescription
 * @returns {Promise<object>}
 */
export async function analyzeAts(resume, jobDescription) {
  const timeout = isBackendLikelyWarm()
    ? WARM_BACKEND_TIMEOUT_MS
    : COLD_FAST_TIMEOUT_MS;

  try {
    const { data } = await api.post(
      "/api/ats/analyze",
      { resume, jobDescription },
      { timeout }
    );
    lastBackendAliveAt = Date.now();
    return data;
  } catch (err) {
    if (!isColdStartOrNetworkError(err)) {
      throw err;
    }
    warmUpBackend();
    return analyzeResumeLocally(resume, jobDescription);
  }
}

/**
 * Turn any axios/backend error into a single human-readable message.
 * The backend's error handler responds with `{ message }` (or `{ error }`),
 * so we surface that when available and fall back to network-level hints.
 *
 * @param {unknown} err
 * @returns {string}
 */
export function getErrorMessage(err) {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data;
    if (data && (data.message || data.error)) {
      return data.message || data.error;
    }
    if (err.code === "ERR_NETWORK") {
      return "Could not reach the server. The free-tier backend is currently waking up on Render (~45s). Please wait a few seconds and try again!";
    }
    return err.message || "Something went wrong while uploading your resume.";
  }
  return "Something went wrong while uploading your resume.";
}

export default api;
