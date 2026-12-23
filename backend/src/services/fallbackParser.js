const fs = require("fs");
const pdfParse = require("pdf-parse");
const ApiError = require("../middleware/ApiError");
const { parseResumeText } = require("./resumeTextParser");

/**
 * Parses a PDF resume directly inside Node.js when the Python FastAPI service
 * is cold-booting or unavailable, keeping upload latency around 1–2 seconds.
 *
 * @param {Express.Multer.File} file
 * @returns {Promise<{ success: true, filename: string, parserSource: string, data: object }>}
 */
async function parseResumeInNode(file) {
  if (!file || !file.path) {
    throw new ApiError(400, "Uploaded file could not be read.");
  }

  let buffer;
  try {
    buffer = await fs.promises.readFile(file.path);
  } catch (err) {
    throw new ApiError(400, `Could not read uploaded PDF: ${err.message}`);
  }

  if (!buffer || buffer.length === 0) {
    throw new ApiError(400, "Uploaded file is empty.");
  }

  let extractedText = "";
  try {
    const result = await pdfParse(buffer);
    extractedText = (result && result.text) || "";
  } catch {
    throw new ApiError(400, "Could not read PDF. Ensure the file is a valid PDF.");
  }

  if (!extractedText.trim()) {
    throw new ApiError(
      400,
      "No extractable text found in PDF. Scanned/image-only PDFs are not supported."
    );
  }

  const data = parseResumeText(extractedText);
  return {
    success: true,
    filename: file.originalname || file.filename || "resume.pdf",
    parserSource: "node-fallback",
    data,
  };
}

module.exports = { parseResumeInNode };
