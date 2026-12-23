const fs = require("fs");
const axios = require("axios");
const FormData = require("form-data");
const env = require("../config/env");
const ApiError = require("../middleware/ApiError");
const { parseResumeInNode } = require("./fallbackParser");

/** Fast probe used during live uploads so sleeping Render instances don't block the user. */
const FAST_HEALTH_PROBE_MS = 2000;

/** Timeout for Python /parse when the parser is already awake. */
const FAST_PARSE_TIMEOUT_MS = 10000;

/** Timeout for background parser liveness probes (long enough for Render to hold a cold-boot connection). */
const PARSER_HEALTH_TIMEOUT_MS = 60000;

/**
 * Total time budget for waking the parser with GET /health in the background.
 */
const PARSER_WAKE_BUDGET_MS = 150000;

/**
 * Delay between background wake (health) attempts when the parser is not ready yet.
 */
const PARSER_WAKE_POLL_INTERVAL_MS = 5000;

/** Timestamp of last verified healthy response from parser (ms since epoch). */
let lastSuccessfulContact = 0;

/** Single-flight promise so concurrent callers share one background wake loop. */
let activeWakePromise = null;

/** Render free-tier spins down after 15m of inactivity; 13m window ensures safe margin. */
const RENDER_INACTIVITY_LIMIT_MS = 13 * 60 * 1000;

function markParserAwake() {
  lastSuccessfulContact = Date.now();
}

function isParserLikelyAwake() {
  return Date.now() - lastSuccessfulContact < RENDER_INACTIVITY_LIMIT_MS;
}

const parserClient = axios.create({
  baseURL: env.parserServiceUrl,
  maxContentLength: Infinity,
  maxBodyLength: Infinity,
});

/**
 * @param {number} ms
 * @returns {Promise<void>}
 */
function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Builds a multipart body for `POST /parse`.
 *
 * @param {Express.Multer.File} file
 * @returns {FormData}
 */
function buildParseForm(file) {
  const form = new FormData();
  form.append("file", fs.createReadStream(file.path), {
    filename: file.originalname,
    contentType: file.mimetype,
  });
  return form;
}

/**
 * Coerces a response body to plain text for inspection.
 *
 * @param {unknown} data
 * @returns {string}
 */
function toHealthBodyText(data) {
  if (data === undefined || data === null) return "";
  if (Buffer.isBuffer(data)) return data.toString("utf8");
  if (typeof data === "string") return data;
  try {
    return JSON.stringify(data);
  } catch {
    return String(data);
  }
}

/**
 * @param {string} bodyText
 * @param {number} [maxLen=100]
 * @returns {string}
 */
function healthBodyPreview(bodyText, maxLen = 100) {
  if (!bodyText) return "(empty)";
  const oneLine = bodyText.replace(/\s+/g, " ").trim();
  return oneLine.length <= maxLen ? oneLine : `${oneLine.slice(0, maxLen)}…`;
}

/**
 * Returns true when Render (or another proxy) serves a temporary HTML boot page.
 *
 * @param {string} contentType
 * @param {string} bodyText
 * @returns {boolean}
 */
function isRenderBootPage(contentType, bodyText) {
  const normalizedType = contentType.toLowerCase();
  if (normalizedType.includes("text/html")) return true;

  const trimmed = bodyText.trimStart().toLowerCase();
  return trimmed.startsWith("<!doctype html") || trimmed.startsWith("<html");
}

/**
 * HTTP statuses that indicate the parser is not ready yet (keep polling).
 *
 * @param {number} httpStatus
 * @returns {boolean}
 */
function isTransientHealthStatus(httpStatus) {
  return httpStatus === 429 || httpStatus === 502 || httpStatus === 503 || httpStatus === 504;
}

/**
 * Parses the parser health JSON body and reports whether JSON decoding succeeded.
 *
 * @param {unknown} data
 * @returns {{ body: { status?: string, message?: string } | null, jsonParseSucceeded: boolean }}
 */
function parseHealthBody(data) {
  if (data && typeof data === "object" && !Buffer.isBuffer(data) && !Array.isArray(data)) {
    return { body: data, jsonParseSucceeded: true };
  }

  if (typeof data === "string") {
    const trimmed = data.trim();
    if (!trimmed) return { body: null, jsonParseSucceeded: false };

    try {
      const parsed = JSON.parse(trimmed);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        return { body: parsed, jsonParseSucceeded: true };
      }
      return { body: null, jsonParseSucceeded: false };
    } catch {
      return { body: null, jsonParseSucceeded: false };
    }
  }

  return { body: null, jsonParseSucceeded: false };
}

/**
 * Pings the parser `GET /health` endpoint. Never throws — callers use this for
 * orchestrator health checks and cold-start warm-up without failing the API.
 *
 * @returns {Promise<{ status: "healthy" | "unavailable", message?: string }>}
 */
async function checkParserHealth(timeoutMs = PARSER_HEALTH_TIMEOUT_MS) {
  const healthUrl = `${env.parserServiceUrl}/health`;
  const method = "GET";

  console.info("[parser][health] Request: method=%s url=%s", method, healthUrl);

  try {
    const response = await axios.request({
      method,
      url: healthUrl,
      timeout: timeoutMs,
      headers: { Accept: "application/json" },
      // Resolve every HTTP status here so status/body are always logged.
      validateStatus: () => true,
    });

    const httpStatus = response.status;
    const rawBody = response.data;
    const contentType = String(
      response.headers["content-type"] || response.headers["Content-Type"] || ""
    );
    const bodyText = toHealthBodyText(rawBody);
    const { body, jsonParseSucceeded } = parseHealthBody(rawBody);
    const bodyStatus = body?.status;
    const renderBootPage = isRenderBootPage(contentType, bodyText);

    console.info(
      "[parser][health] Response: method=%s url=%s httpStatus=%s contentType=%s bodyPreview=%s jsonParseSucceeded=%s parsedStatus=%s",
      method,
      healthUrl,
      httpStatus,
      contentType || "(missing)",
      healthBodyPreview(bodyText),
      jsonParseSucceeded,
      bodyStatus ?? "(missing)"
    );

    if (
      httpStatus >= 200 &&
      httpStatus < 300 &&
      jsonParseSucceeded &&
      bodyStatus === "healthy"
    ) {
      markParserAwake();
      return { status: "healthy" };
    }

    if (renderBootPage) {
      console.info(
        "[parser][health] Booting: Render HTML loading page detected; continuing poll."
      );
      return {
        status: "unavailable",
        message: "Parser service is still booting.",
      };
    }

    if (isTransientHealthStatus(httpStatus)) {
      const label =
        httpStatus === 429
          ? "Rate limited (HTTP 429)"
          : `Upstream unavailable (HTTP ${httpStatus})`;
      console.info("[parser][health] Booting: %s; continuing poll.", label);
      return {
        status: "unavailable",
        message:
          httpStatus === 429
            ? "Parser service is still booting (rate limited)."
            : "Parser service is still waking up.",
      };
    }

    let message;
    if (httpStatus >= 200 && httpStatus < 300) {
      message =
        body?.message ||
        `Unexpected health payload (expected JSON status "healthy", got ${JSON.stringify(bodyStatus)}).`;
    } else {
      message =
        body?.message ||
        body?.error ||
        `Parser health check returned HTTP ${httpStatus}.`;
    }

    console.warn("[parser][health] Unavailable: %s", message);

    return { status: "unavailable", message };
  } catch (err) {
    const httpStatus = err.response?.status ?? "—";
    const rawBody = err.response?.data;
    const contentType = String(
      err.response?.headers?.["content-type"] ||
        err.response?.headers?.["Content-Type"] ||
        ""
    );
    const bodyText = toHealthBodyText(rawBody);
    const { jsonParseSucceeded } = parseHealthBody(rawBody);
    const axiosCode = err.code ?? "—";
    const axiosMessage = err.message ?? "unknown error";

    console.warn(
      "[parser][health] Error: method=%s url=%s httpStatus=%s contentType=%s bodyPreview=%s jsonParseSucceeded=%s axiosCode=%s axiosMessage=%s",
      method,
      healthUrl,
      httpStatus,
      contentType || "(missing)",
      healthBodyPreview(bodyText),
      jsonParseSucceeded,
      axiosCode,
      axiosMessage
    );

    if (isRenderBootPage(contentType, bodyText)) {
      console.info(
        "[parser][health] Booting: Render HTML loading page detected; continuing poll."
      );
      return {
        status: "unavailable",
        message: "Parser service is still booting.",
      };
    }

    if (typeof httpStatus === "number" && isTransientHealthStatus(httpStatus)) {
      const label =
        httpStatus === 429
          ? "Rate limited (HTTP 429)"
          : `Upstream unavailable (HTTP ${httpStatus})`;
      console.info("[parser][health] Booting: %s; continuing poll.", label);
      return {
        status: "unavailable",
        message:
          httpStatus === 429
            ? "Parser service is still booting (rate limited)."
            : "Parser service is still waking up.",
      };
    }

    const message =
      axiosCode === "ECONNABORTED"
        ? "Parser health check timed out (service may still be waking up)."
        : "Parser service is not reachable yet.";

    console.warn("[parser][health] Unavailable: %s", message);

    return { status: "unavailable", message };
  }
}

/**
 * Returns true when a failed parser request is likely due to a Render free-tier
 * cold start rather than a client or permanent upstream error.
 *
 * @param {import('axios').AxiosError} err
 * @returns {boolean}
 */
function isColdStartError(err) {
  if (err.response) {
    const status = err.response.status;
    const contentType = String(
      err.response.headers?.["content-type"] ||
        err.response.headers?.["Content-Type"] ||
        ""
    );
    const bodyText = toHealthBodyText(err.response.data);
    if (isRenderBootPage(contentType, bodyText)) {
      return true;
    }
    return status === 429 || status === 502 || status === 503 || status === 504;
  }

  return err.code === "ECONNABORTED" || err.code === "ECONNRESET";
}

/**
 * Wakes the parser (and waits until it reports healthy) BEFORE the caller sends
 * the large multipart /parse body. This mirrors "opening the parser URL in the
 * browser": a lightweight GET /health triggers Render's cold boot, and Render
 * holds the connection open while the FastAPI process starts.
 *
 * Never throws — on timeout it resolves `false` and the caller still attempts
 * /parse (which has its own long timeout and retry) so a slow-but-alive parser
 * is never blocked from serving the request.
 *
 * @returns {Promise<boolean>} `true` if the parser reported healthy in time.
 */
async function waitForParserAwake() {
  if (isParserLikelyAwake()) {
    return true;
  }
  if (activeWakePromise) {
    return activeWakePromise;
  }

  activeWakePromise = (async () => {
    const deadline = Date.now() + PARSER_WAKE_BUDGET_MS;
    let attempt = 0;

    while (Date.now() < deadline) {
      attempt += 1;
      const health = await checkParserHealth();

      if (health.status === "healthy") {
        if (attempt > 1) {
          console.info("[parser] Parser awake after %d health attempt(s).", attempt);
        }
        return true;
      }

      if (Date.now() >= deadline) break;
      console.info(
        "[parser] Parser still waking (attempt %d); retrying health in %ds…",
        attempt,
        Math.round(PARSER_WAKE_POLL_INTERVAL_MS / 1000)
      );
      await delay(PARSER_WAKE_POLL_INTERVAL_MS);
    }

    console.warn(
      "[parser] Parser did not report healthy within wake budget."
    );
    return false;
  })().finally(() => {
    activeWakePromise = null;
  });

  return activeWakePromise;
}

/**
 * Parses an uploaded resume PDF in 1–2 seconds.
 *
 * Uses the Python FastAPI + spaCy parser whenever it is awake and responsive;
 * if the Python service is cold-booting on Render or unreachable, kicks off a
 * background wake-up and immediately falls back to the built-in Node parser
 * so the user never waits 45–60s for a cold start.
 *
 * @param {Express.Multer.File} file - The file object provided by multer.
 * @returns {Promise<object>} The parser's JSON body, e.g.
 *   `{ success: true, filename, data: { ...structured resume... } }`.
 * @throws {ApiError} Clean status-coded error on invalid/empty PDF.
 */
async function parseResume(file) {
  let parserReady = isParserLikelyAwake();

  if (!parserReady) {
    const quickHealth = await checkParserHealth(FAST_HEALTH_PROBE_MS);
    parserReady = quickHealth.status === "healthy";
  }

  if (parserReady) {
    const form = buildParseForm(file);
    try {
      const { data } = await parserClient.post("/parse", form, {
        headers: form.getHeaders(),
        timeout: FAST_PARSE_TIMEOUT_MS,
      });
      markParserAwake();
      return data;
    } catch (err) {
      // Preserve explicit 4xx validation errors (e.g. non-PDF or empty file)
      if (
        err.response &&
        err.response.status >= 400 &&
        err.response.status < 500 &&
        err.response.status !== 429
      ) {
        throw normalizeParserError(err);
      }
      // Reset cached awake timestamp on upstream failure so next request re-probes
      lastSuccessfulContact = 0;
      console.warn(
        "[parser] Python parser slow/unavailable (%s); switching to instant Node fallback.",
        err.code || err.response?.status || err.message
      );
    }
  } else {
    console.info(
      "[parser] Python parser is cold; waking in background and using instant Node fallback."
    );
  }

  // Wake Python parser in the background for future requests without blocking this upload.
  waitForParserAwake().catch(() => {});

  return parseResumeInNode(file);
}

/**
 * Translates a low-level axios failure into a clean {@link ApiError} so the
 * frontend always receives a meaningful status code and message instead of a
 * raw stack trace or generic 500.
 *
 * @param {import('axios').AxiosError} err
 * @returns {ApiError}
 */
function normalizeParserError(err) {
  // 1. The parser responded, but with an error status (4xx/5xx).
  if (err.response) {
    const status = err.response.status;
    const contentType = String(
      err.response.headers?.["content-type"] ||
        err.response.headers?.["Content-Type"] ||
        ""
    );
    const bodyText = toHealthBodyText(err.response.data);
    if (isRenderBootPage(contentType, bodyText) || isTransientHealthStatus(status)) {
      return new ApiError(
        503,
        "Resume parser is still waking up. Please wait a minute and try again."
      );
    }

    const message =
      err.response.data?.error ||
      err.response.data?.message ||
      "Resume parser returned an error.";

    // Pass client errors (bad/empty/non-PDF) through unchanged; treat the
    // parser's own server errors as an upstream (502) failure.
    if (status === 429) {
      return new ApiError(
        503,
        "Resume parser is waking up and was temporarily rate limited. Please try again in a moment."
      );
    }
    if (status >= 400 && status < 500) {
      return new ApiError(status, message);
    }
    return new ApiError(502, `Resume parser failed: ${message}`);
  }

  // 2. The request was made but no response came back.
  if (err.code === "ECONNABORTED") {
    return new ApiError(
      504,
      "Resume parser timed out. Please try again with a smaller file."
    );
  }
  if (err.code === "ECONNREFUSED" || err.code === "ENOTFOUND") {
    return new ApiError(
      503,
      "Resume parser service is unavailable. Please try again later."
    );
  }

  // 3. Anything else (request setup error, unexpected network failure).
  return new ApiError(
    502,
    `Could not reach resume parser: ${err.message || "unknown error"}`
  );
}

module.exports = {
  parseResume,
  checkParserHealth,
  waitForParserAwake,
  isParserLikelyAwake,
  markParserAwake,
};
