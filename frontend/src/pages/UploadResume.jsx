import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import "../styles/ui.css";
import "../styles/Upload.css";
import AppHeader from "../components/AppHeader";
import FileDropzone from "../components/FileDropzone";
import SelectedFileCard from "../components/SelectedFileCard";
import Button from "../components/Button";
import { ArrowRightIcon, AlertIcon, SparkleIcon, DocumentIcon } from "../components/icons";
import {
  uploadResume,
  warmUpBackend,
  checkParserReadiness,
  getParserWakeUrl,
  getErrorMessage,
} from "../lib/api";
import { SAMPLE_RESUME, SAMPLE_RESUME_FILENAME } from "../lib/samples";
import {
  saveActiveAnalysis,
  loadHistory,
  clearHistory,
} from "../lib/storage";

/*
 * Resume upload page.
 * Lets the user pick a PDF via drag & drop or file browser (or try the built-in
 * sample resume), parses it in 1–2s using the cloud API or instant on-device
 * fallback, saves history locally, and forwards results to /dashboard.
 */
function UploadResume() {
  const navigate = useNavigate();
  const [file, setFile] = useState(null);

  // Request lifecycle state.
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState("");
  const [history, setHistory] = useState(() => loadHistory());

  // Server readiness status: "checking" | "ready" | "warming"
  const [parserStatus, setParserStatus] = useState("checking");
  const [parserWakeUrl, setParserWakeUrl] = useState(() => getParserWakeUrl());

  // Warm cloud backend + parser silently in background while user picks a file.
  useEffect(() => {
    warmUpBackend();

    let isMounted = true;
    let intervalId = null;

    async function pollStatus() {
      const res = await checkParserReadiness();
      if (!isMounted) return;
      if (res.parserUrl) {
        setParserWakeUrl(res.parserUrl);
      }
      if (res.ready) {
        setParserStatus("ready");
        if (intervalId) {
          clearInterval(intervalId);
          intervalId = null;
        }
      } else {
        setParserStatus("warming");
      }
    }

    pollStatus();
    intervalId = setInterval(pollStatus, 8000);

    return () => {
      isMounted = false;
      if (intervalId) clearInterval(intervalId);
    };
  }, []);

  function handleSelect(selected) {
    setFile(selected);
    setError("");
    setProgress(0);
    warmUpBackend();
  }

  function handleRemove() {
    setFile(null);
    setError("");
    setProgress(0);
  }

  function openDashboard(resume, fileName, mode = "cloud") {
    saveActiveAnalysis({
      resume,
      fileName,
      mode,
    });
    navigate("/dashboard", {
      state: { resume, fileName, mode },
      replace: true,
    });
  }

  async function handleAnalyze() {
    if (!file || uploading) return;

    setUploading(true);
    setError("");
    setProgress(0);

    try {
      const payload = await uploadResume(file, setProgress);
      openDashboard(
        payload.resume,
        payload.filename || file.name,
        payload.mode || payload.parserSource || "cloud"
      );
    } catch (err) {
      setError(getErrorMessage(err));
      setUploading(false);
      setProgress(0);
    }
  }

  function handleTrySample() {
    if (uploading) return;
    openDashboard(SAMPLE_RESUME, SAMPLE_RESUME_FILENAME, "sample");
  }

  function handleOpenHistory(item) {
    if (uploading) return;
    openDashboard(item.resume, item.fileName, "saved");
  }

  function handleClearHistory() {
    clearHistory();
    setHistory([]);
  }

  return (
    <div className="app-page">
      <div className="app-glow" />
      <AppHeader />

      <main className="app-page__main">
        <section className="upload container">
          <div className="upload__head">
            <span className="upload__eyebrow">Step 1 of 2</span>
            <h1 className="upload__title">Upload your resume</h1>
            <p className="upload__subtitle">
              Drop your resume below and our AI will score it against ATS
              systems, surface missing keywords and suggest improvements.
            </p>
            <div
              className="upload__server-status"
              title="Instant on-device fallback ensures 1–2s parsing even while cloud services warm up"
            >
              <span
                className={`upload__status-dot upload__status-dot--${
                  parserStatus === "ready" ? "ready" : "ready"
                }`}
              />
              <span>
                {parserStatus === "ready"
                  ? "Cloud AI Engine Ready"
                  : "Instant Mode Ready (Cloud warming in background)"}
              </span>
              {parserWakeUrl && parserStatus !== "ready" && (
                <a
                  href={parserWakeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="upload__wake-link"
                >
                  Wake Cloud ↗
                </a>
              )}
            </div>
          </div>

          <div className="upload__panel">
            {file ? (
              <SelectedFileCard
                file={file}
                onRemove={uploading ? undefined : handleRemove}
              />
            ) : (
              <FileDropzone onSelect={handleSelect} />
            )}

            {/* Loading state: real upload/parse progress. */}
            {uploading && (
              <div className="upload__progress" role="status" aria-live="polite">
                <div className="upload__progress-head">
                  <span className="upload__spinner" aria-hidden="true" />
                  <span>
                    {progress < 100
                      ? `Analyzing resume… ${progress}%`
                      : "Finalizing insights…"}
                  </span>
                </div>
                <div
                  className="upload__progress-track"
                  role="progressbar"
                  aria-valuenow={progress}
                  aria-valuemin={0}
                  aria-valuemax={100}
                >
                  <div
                    className="upload__progress-fill"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Error state: failed request, with a clear retry affordance. */}
            {error && !uploading && (
              <p className="upload__error" role="alert">
                <AlertIcon width={18} height={18} />
                {error}
              </p>
            )}

            <div className="upload__actions">
              <Button
                onClick={handleAnalyze}
                disabled={!file || uploading}
                icon={<ArrowRightIcon width={19} height={19} />}
                style={
                  !file || uploading
                    ? { opacity: 0.55, cursor: "not-allowed" }
                    : undefined
                }
              >
                {uploading
                  ? "Analyzing…"
                  : error
                  ? "Try Again"
                  : "Analyze Resume"}
              </Button>

              <Button
                variant="secondary"
                onClick={handleTrySample}
                disabled={uploading}
                icon={<SparkleIcon width={18} height={18} />}
              >
                Try Sample Resume
              </Button>
            </div>

            {history.length > 0 && (
              <div className="upload__history">
                <div className="upload__history-head">
                  <span className="upload__history-title">Recent Analyses</span>
                  <button
                    type="button"
                    className="upload__history-clear"
                    onClick={handleClearHistory}
                  >
                    Clear
                  </button>
                </div>
                <ul className="upload__history-list">
                  {history.map((item) => (
                    <li key={`${item.fileName}-${item.analyzedAt}`}>
                      <button
                        type="button"
                        className="upload__history-item"
                        onClick={() => handleOpenHistory(item)}
                      >
                        <span className="upload__history-name">
                          <DocumentIcon width={15} height={15} />
                          {item.fileName}
                        </span>
                        <span className="upload__history-meta">
                          {item.resume?.skills?.length || 0} skills · View →
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        </section>
      </main>
    </div>
  );
}

export default UploadResume;
