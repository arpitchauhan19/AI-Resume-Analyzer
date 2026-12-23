/**
 * Client-side PDF extraction, resume parsing, and ATS scoring fallback.
 *
 * Used automatically whenever the Render free-tier backend is cold-booting or
 * unreachable so users get real results in ~1 second instead of waiting 45–60s.
 */

import pdfWorkerUrl from "pdfjs-dist/build/pdf.worker.mjs?url";

// ---------------------------------------------------------------------------
// 1. Browser PDF text extraction (line-preserving via Y coordinates)
// ---------------------------------------------------------------------------

/**
 * Extracts readable plain text from a browser File object.
 *
 * @param {File} file
 * @returns {Promise<string>}
 */
export async function extractTextFromPdfFile(file) {
  const pdfjsLib = await import("pdfjs-dist");
  pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

  const buffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: buffer });
  const pdf = await loadingTask.promise;

  const pageTexts = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const content = await page.getTextContent();
    const lines = [];
    let currentLine = [];
    let lastY = null;

    for (const item of content.items) {
      const str = typeof item.str === "string" ? item.str : "";
      if (!str && !item.hasEOL) continue;

      const y = Array.isArray(item.transform) ? item.transform[5] : null;
      if (lastY !== null && y !== null && Math.abs(y - lastY) > 3) {
        if (currentLine.length) {
          lines.push(currentLine.join(" ").replace(/\s{2,}/g, " ").trim());
          currentLine = [];
        }
      }
      if (str.trim()) currentLine.push(str.trim());
      if (item.hasEOL && currentLine.length) {
        lines.push(currentLine.join(" ").replace(/\s{2,}/g, " ").trim());
        currentLine = [];
      }
      if (y !== null) lastY = y;
    }

    if (currentLine.length) {
      lines.push(currentLine.join(" ").replace(/\s{2,}/g, " ").trim());
    }
    pageTexts.push(lines.filter(Boolean).join("\n"));
  }

  return pageTexts.filter(Boolean).join("\n").trim();
}

// ---------------------------------------------------------------------------
// 2. Pure-JS resume structuring (matches backend/src/services/resumeTextParser)
// ---------------------------------------------------------------------------

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_RE =
  /(?:(?:\+|00)\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d{2,5}(?:[\s.-]?\d{2,6}){1,4}/g;

const SECTION_KEYWORDS = {
  skills: [
    "skills", "technical skills", "core competencies", "technologies",
    "technical proficiencies", "areas of expertise", "key skills",
    "skill set", "tools and technologies", "technical skill",
  ],
  education: [
    "education", "academics", "academic", "qualification", "qualifications",
    "educational qualifications", "academic background", "education details",
  ],
  experience: [
    "experience", "work experience", "professional experience",
    "employment", "work history", "professional background",
    "industry experience", "internship", "internships",
  ],
  projects: [
    "projects", "personal projects", "academic projects", "project work",
    "key projects", "notable projects", "major projects", "project",
  ],
};

const BOUNDARY_HEADINGS = [
  "summary", "objective", "career objective", "profile", "about", "about me",
  "professional summary", "certifications", "certification", "courses",
  "awards", "award", "achievements", "accomplishments", "honors", "honours",
  "publications", "interests", "hobbies", "languages", "references",
  "reference", "activities", "extracurricular", "volunteer", "volunteering",
  "contact", "personal details", "personal information", "declaration",
  "strengths", "coursework",
];

const KNOWN_SKILLS = [
  "python", "java", "javascript", "typescript", "c", "c++", "c#", "go", "rust",
  "ruby", "php", "swift", "kotlin", "scala", "r", "matlab", "sql", "nosql",
  "html", "css", "sass", "tailwind", "tailwind css", "react", "redux", "next.js",
  "vue", "angular", "svelte", "node.js", "express", "fastapi", "flask", "django",
  "spring", "spring boot", "tensorflow", "pytorch", "keras", "scikit-learn",
  "pandas", "numpy", "spacy", "nltk", "opencv", "matplotlib", "mongodb",
  "postgresql", "mysql", "sqlite", "redis", "elasticsearch", "kafka", "rabbitmq",
  "docker", "kubernetes", "aws", "azure", "gcp", "git", "github", "gitlab",
  "ci/cd", "jenkins", "terraform", "linux", "bash", "graphql", "rest", "grpc",
  "machine learning", "deep learning", "nlp", "computer vision", "data science",
  "data analysis", "tableau", "power bi",
];

const LOCATION_WORDS = new Set([
  "surat", "ahmedabad", "mumbai", "delhi", "pune", "bangalore", "bengaluru",
  "hyderabad", "chennai", "kolkata", "jaipur", "lucknow", "kanpur", "nagpur",
  "indore", "bhopal", "patna", "vadodara", "rajkot", "gurgaon", "gurugram",
  "noida", "kochi", "coimbatore", "visakhapatnam", "nashik", "gujarat",
  "maharashtra", "karnataka", "kerala", "punjab", "rajasthan", "india",
  "usa", "uk", "city", "state", "district", "road", "street", "nagar",
  "sector", "colony", "near", "town", "village",
]);

const ORG_EDU_WORDS = new Set([
  "university", "college", "institute", "institution", "school", "academy",
  "polytechnic", "vidyalaya", "technologies", "technology", "ltd", "limited",
  "inc", "incorporated", "pvt", "private", "corp", "corporation", "company",
  "systems", "solutions", "labs", "laboratory", "department", "faculty",
  "gmail", "yahoo", "hotmail", "outlook", "linkedin", "github",
]);

const TITLE_WORDS = new Set([
  "engineer", "developer", "manager", "analyst", "consultant", "designer",
  "intern", "student", "administrator", "architect", "scientist", "specialist",
  "officer", "lead", "senior", "junior", "freelancer", "programmer",
  "executive", "associate", "trainee", "professional", "director", "founder",
  "co-founder", "head", "instructor", "assistant",
]);

const NAME_CONNECTORS = new Set([
  "van", "von", "der", "den", "de", "da", "di", "del", "della", "la", "le",
  "bin", "al", "ibn", "e",
]);

const ALL_HEADING_WORDS = new Set();
for (const kws of Object.values(SECTION_KEYWORDS)) {
  for (const kw of kws) {
    for (const w of kw.split(" ")) ALL_HEADING_WORDS.add(w);
  }
}
for (const kw of BOUNDARY_HEADINGS) {
  for (const w of kw.split(" ")) ALL_HEADING_WORDS.add(w);
}

const NAME_BLOCKLIST = new Set([
  ...LOCATION_WORDS,
  ...ORG_EDU_WORDS,
  ...TITLE_WORDS,
  ...ALL_HEADING_WORDS,
]);

const YEAR_RE = /\b(19|20)\d{2}\b/;
const PRESENT_RE = /\b(present|current|till date|ongoing|now)\b/i;
const DEGREE_RE =
  /\b(b\.?\s?sc|m\.?\s?sc|b\.?\s?tech|m\.?\s?tech|b\.?\s?e|m\.?\s?e|b\.?\s?a|m\.?\s?a|b\.?\s?com|m\.?\s?com|bachelor|master|masters|ph\.?\s?d|mba|bba|bca|mca|b\.?\s?ed|diploma|h\.?s\.?c|s\.?s\.?c|higher secondary|senior secondary|secondary|high school|intermediate|matriculation|cbse|icse|state board|undergraduate|postgraduate|b\.?des|m\.?\s?des|b\.?arch|ll\.?b|ll\.?m)\b/i;

const TITLE_SEPARATOR_RE = /\s[-\u2013\u2014|]\s/;
const BULLET_CHARS = "-•*·●▪◦‣►✔✓\u2022\u2023\u2043\u25aa\u25ab\u25e6\u00b7";
const BULLET_CLASS = BULLET_CHARS.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");
const BULLET_RE = new RegExp(`^[\\s${BULLET_CLASS}]+`);

const ACTION_VERBS = new Set([
  "built", "build", "implemented", "implement", "developed", "develop",
  "created", "create", "designed", "design", "deployed", "deploy", "added",
  "integrated", "integrate", "worked", "used", "using", "led", "managed",
  "improved", "improve", "optimized", "optimize", "configured", "configure",
  "wrote", "write", "handled", "handle", "enabled", "enable", "automated",
  "automate", "refactored", "refactor", "engineered", "engineer",
  "architected", "architect", "delivered", "deliver", "launched", "launch",
  "maintained", "maintain", "tested", "test", "fixed", "fix", "resolved",
  "collaborated", "contributed", "contribute", "achieved", "increased",
  "reduced", "migrated", "migrate", "tracked", "parsed", "scored",
  "extracted", "spearheaded", "utilized", "utilize", "leveraged", "leverage",
  "assisted", "assist", "trained", "train", "evaluated", "evaluate",
  "conducted", "conduct", "researched", "research", "formulated",
  "orchestrated", "supervised", "directed", "facilitated", "generated",
  "produced",
]);

const ATTR_PREFIX_RE =
  /^(technologies|tech stack|tools|tools used|environment|stack|role|duration|key features|features|overview|description|github|link|url|frontend|backend|database)\s*:/i;
const NUMBERED_HEADER_RE = /^(project\s*\d+[:.-]?|\(?\d{1,2}[.):-]\s+)/i;
const DATE_LINE_RE =
  /^([A-Za-z]{3,9}\.?\s+)?(19|20)\d{2}\s*[-\u2013\u2014to ]+\s*([A-Za-z]{3,9}\.?\s+)?((19|20)\d{2}|present|current|ongoing)\b/i;
const DESC_INTRO_RE =
  /^(a|an|the|this)\s+(web|mobile|desktop|full-stack|fullstack|cross-platform|ai|ml|nlp|cloud|distributed|microservice|real-time|responsive|platform|application|app|system|website|portal|service|tool|dashboard|solution|project|software|bot|engine|framework|pipeline|model)\b/i;

function extractEmail(text) {
  const match = EMAIL_RE.exec(text);
  return match ? match[0] : null;
}

function extractPhone(text) {
  PHONE_RE.lastIndex = 0;
  let match;
  while ((match = PHONE_RE.exec(text)) !== null) {
    const raw = match[0].trim();
    const digits = raw.replace(/\D/g, "");
    if (digits.length >= 8 && digits.length <= 15) {
      return raw.replace(/\s{2,}/g, " ");
    }
  }
  return null;
}

function looksLikeNameLine(line, allowSingle = false) {
  if (!line || line.includes("@") || /\d/.test(line)) return false;
  if (line.length > 40) return false;
  const tokens = line.split(/\s+/);
  const minTokens = allowSingle ? 1 : 2;
  if (tokens.length < minTokens || tokens.length > 4) return false;
  const lowTokens = tokens.map((t) =>
    t.toLowerCase().replace(/^[.,]+|[.,]+$/g, "")
  );
  for (const lt of lowTokens) {
    if (NAME_BLOCKLIST.has(lt)) return false;
  }
  for (let i = 0; i < tokens.length; i += 1) {
    if (NAME_CONNECTORS.has(lowTokens[i])) continue;
    if (!/^[A-Z][A-Za-z.\-']*$/.test(tokens[i])) return false;
  }
  return true;
}

function extractName(text) {
  const header = text
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean)
    .slice(0, 12);
  for (let i = 0; i < header.length; i += 1) {
    if (looksLikeNameLine(header[i], i === 0)) {
      return header[i].replace(/\s{2,}/g, " ").trim();
    }
  }
  return null;
}

function matchHeading(line) {
  const raw = line.trim();
  if (!raw || /:\s*\S/.test(raw) || raw.includes(",")) return null;
  const cleaned = raw
    .replace(new RegExp(`^[\\s\\d.)\\-${BULLET_CLASS}]+`), "")
    .trim()
    .replace(/:+$/, "")
    .trim();
  const words = cleaned
    .toLowerCase()
    .replace(/[^a-z ]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length || words.length > 5) return null;

  let bestCanonical = null;
  let bestLen = 0;
  function consider(canonical, keyword) {
    const kwWords = keyword.split(" ");
    const n = kwWords.length;
    if (
      words.length >= n &&
      kwWords.every((w, idx) => words[idx] === w) &&
      words.length - n <= 2 &&
      n > bestLen
    ) {
      bestCanonical = canonical;
      bestLen = n;
    }
  }
  for (const [canonical, keywords] of Object.entries(SECTION_KEYWORDS)) {
    for (const kw of keywords) consider(canonical, kw);
  }
  for (const kw of BOUNDARY_HEADINGS) consider("_boundary", kw);
  return bestCanonical;
}

function splitIntoSections(text) {
  const sections = {};
  let current = null;
  for (const line of text.split(/\r?\n/)) {
    const heading = matchHeading(line);
    if (heading !== null) {
      if (heading === "_boundary") {
        current = null;
      } else {
        current = heading;
        if (!sections[current]) sections[current] = [];
      }
      continue;
    }
    if (current !== null && line.trim()) sections[current].push(line.trim());
  }
  const out = {};
  for (const [key, lines] of Object.entries(sections)) {
    out[key] = lines.join("\n").trim();
  }
  return out;
}

function iterCleanLines(block) {
  if (!block) return [];
  const out = [];
  for (const raw of block.split(/\r?\n/)) {
    const stripped = raw.trim();
    if (!stripped) continue;
    const wasBullet =
      BULLET_RE.test(stripped) && BULLET_CHARS.includes(stripped[0]);
    const clean = stripped.replace(BULLET_RE, "").trim();
    if (clean) out.push({ clean, wasBullet });
  }
  return out;
}

function finalizeEntries(entries) {
  return entries
    .map((entry) =>
      entry
        .replace(/\s{2,}/g, " ")
        .replace(/^[ \t\-–—:]+|[ \t\-–—:]+$/g, "")
        .trim()
    )
    .filter(Boolean);
}

function extractEducation(sections) {
  const entries = [];
  let current = [];
  let currentHasDegree = false;
  for (const { clean } of iterCleanLines(sections.education)) {
    const isDegree = DEGREE_RE.test(clean);
    if (current.length && isDegree && currentHasDegree) {
      entries.push(current.join(" "));
      current = [clean];
      currentHasDegree = true;
    } else {
      current.push(clean);
      currentHasDegree = currentHasDegree || isDegree;
    }
  }
  if (current.length) entries.push(current.join(" "));
  return finalizeEntries(entries);
}

function isExperienceHeader(clean, wasBullet) {
  if (wasBullet || DATE_LINE_RE.test(clean)) return false;
  const words = clean.split(/\s+/).map((w) => w.toLowerCase().replace(/[:,.-]+$/, ""));
  const isTitle = words.some((w) => TITLE_WORDS.has(w));
  const hasDate = YEAR_RE.test(clean) || PRESENT_RE.test(clean);
  const hasSep = /\s([-\u2013\u2014|]|at)\s/i.test(clean);
  return isTitle || (hasSep && hasDate);
}

function extractExperience(sections) {
  const entries = [];
  let current = [];
  for (const { clean, wasBullet } of iterCleanLines(sections.experience)) {
    if (current.length >= 1 && isExperienceHeader(clean, wasBullet)) {
      entries.push(current.join(" "));
      current = [clean];
    } else {
      current.push(clean);
    }
  }
  if (current.length) entries.push(current.join(" "));
  return finalizeEntries(entries);
}

function looksLikeTechStack(text) {
  if (TITLE_SEPARATOR_RE.test(text)) return false;
  if (/\[[\w\s,./#+-]+\]|\([\w\s,./#+-]+\)/.test(text)) return false;
  const chunks = text.split(",").map((c) => c.trim()).filter(Boolean);
  if (chunks.length < 2) return false;
  return chunks.every((c) => {
    const count = c.split(/\s+/).length;
    return count >= 1 && count <= 3;
  });
}

function isProjectHeader(clean, wasBullet, currentIsBulleted) {
  if (!clean) return false;
  if (NUMBERED_HEADER_RE.test(clean)) return true;
  if (ATTR_PREFIX_RE.test(clean) || DATE_LINE_RE.test(clean) || DESC_INTRO_RE.test(clean)) {
    return false;
  }
  const words = clean.split(/\s+/);
  const firstWord = words[0] ? words[0].toLowerCase().replace(/[:,.-]+$/, "") : "";
  if (ACTION_VERBS.has(firstWord) || looksLikeTechStack(clean)) return false;

  const hasSeparator = TITLE_SEPARATOR_RE.test(clean);
  const hasBracketStack = /\[[\w\s,./#+-]+\]|\([\w\s,./#+-]+\)/.test(clean);
  const startsUpper = /^[A-Z]/.test(clean);
  const endsSentence = /[.!?]$/.test(clean.trimEnd());

  if (wasBullet && !currentIsBulleted && !(hasSeparator || hasBracketStack)) {
    return false;
  }
  if (wasBullet) {
    const isBulletTitle =
      startsUpper && !endsSentence && words.length >= 1 && words.length <= 8;
    return hasSeparator || hasBracketStack || isBulletTitle;
  }
  const shortTitle =
    startsUpper && !endsSentence && words.length >= 1 && words.length <= 8;
  return hasSeparator || hasBracketStack || shortTitle;
}

function extractProjects(sections) {
  const entries = [];
  let current = [];
  let currentIsBulleted = false;
  for (const { clean, wasBullet } of iterCleanLines(sections.projects)) {
    if (current.length && isProjectHeader(clean, wasBullet, currentIsBulleted)) {
      entries.push(current.join(" "));
      current = [clean];
      currentIsBulleted = wasBullet;
    } else {
      if (!current.length) currentIsBulleted = wasBullet;
      current.push(clean);
    }
  }
  if (current.length) entries.push(current.join(" "));
  return finalizeEntries(entries);
}

function tokenizeSkillsBlock(block) {
  if (!block) return [];
  const tokens = [];
  const stripRegex = new RegExp(`^[${BULLET_CLASS}]+`);
  for (const raw of block.split(/\r?\n/)) {
    let line = raw.trim().replace(stripRegex, "").trim();
    if (!line) continue;
    const labelMatch = /^[A-Za-z/&+ ]{1,30}:\s*(.+)$/.exec(line);
    if (labelMatch) line = labelMatch[1];
    for (const chunk of line.split(/[,;|•·]/)) {
      const token = chunk.replace(/^[ \t\-:·•]+|[ \t\-:·•]+$/g, "").trim();
      if (token) tokens.push(token);
    }
  }
  return tokens;
}

function isValidSkill(token) {
  if (!token || token.length > 40) return false;
  const words = token.split(/\s+/);
  if (words.length > 4) return false;
  if (token.endsWith(".") && words.length > 2) return false;
  return /[A-Za-z]/.test(token);
}

function escapeRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractSkills(text, sections) {
  const found = [];
  if (sections.skills) {
    for (const token of tokenizeSkillsBlock(sections.skills)) {
      if (isValidSkill(token)) found.push(token);
    }
  }
  const lowered = text.toLowerCase();
  for (const skill of KNOWN_SKILLS) {
    const pattern = new RegExp(
      `(?<![a-zA-Z0-9+#.])${escapeRegex(skill)}(?![a-zA-Z0-9+#.])`
    );
    if (pattern.test(lowered)) found.push(skill);
  }
  const seen = new Set();
  const unique = [];
  for (const skill of found) {
    const key = skill.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(skill);
    }
  }
  return unique;
}

/**
 * Parses a browser File PDF into the structured resume payload.
 *
 * @param {File} file
 * @returns {Promise<object>}
 */
export async function parsePdfFileLocally(file) {
  const text = await extractTextFromPdfFile(file);
  if (!text) {
    throw new Error(
      "No extractable text found in PDF. Scanned/image-only PDFs are not supported."
    );
  }
  const sections = splitIntoSections(text);
  return {
    success: true,
    filename: file.name,
    size: file.size,
    mimetype: file.type || "application/pdf",
    mode: "local",
    resume: {
      contact: {
        name: extractName(text),
        email: extractEmail(text),
        phone: extractPhone(text),
      },
      skills: extractSkills(text, sections),
      education: extractEducation(sections),
      experience: extractExperience(sections),
      projects: extractProjects(sections),
      full_text: text,
    },
  };
}

// ---------------------------------------------------------------------------
// 3. Client-side ATS scoring fallback (matches backend/src/services/atsService)
// ---------------------------------------------------------------------------

const SCORE_WEIGHTS = { keywordMatch: 0.45, skillMatch: 0.35, completeness: 0.2 };

const STOPWORDS = new Set([
  "a", "an", "the", "and", "or", "but", "if", "then", "else", "for", "of",
  "to", "in", "on", "at", "by", "with", "from", "as", "is", "are", "was",
  "were", "be", "been", "being", "this", "that", "these", "those", "it",
  "its", "we", "you", "your", "our", "they", "their", "he", "she", "his",
  "her", "i", "me", "my", "us", "will", "shall", "can", "could", "would",
  "should", "may", "might", "must", "do", "does", "did", "have", "has",
  "had", "not", "no", "yes", "so", "than", "too", "very", "just", "into",
  "over", "under", "about", "more", "most", "some", "any", "all", "each",
  "who", "whom", "which", "what", "when", "where", "why", "how", "up",
  "down", "out", "off", "again", "once", "here", "there", "such", "only",
  "own", "same", "other", "while", "during", "per", "via", "across", "within",
  "experience", "work", "role", "responsibility", "requirement", "required",
  "require", "preferred", "prefer", "preference", "ability", "able", "team",
  "company", "candidate", "job", "position", "looking", "look", "join",
  "including", "include", "etc", "year", "strong", "good", "excellent",
  "knowledge", "skill", "plus", "seeking", "seek", "hire", "hiring",
  "understand", "understanding", "expertise", "expert", "proficient",
  "proficiency", "familiar", "familiarity", "passionate", "motivated",
  "self", "hand", "handson", "responsible", "someone", "somebody",
  "something", "anyone", "anybody", "anything", "everyone", "everybody",
  "everything", "nobody", "nothing", "one", "many", "much", "several",
  "use", "using", "build", "building", "built", "develop", "developed",
  "developing", "development", "developer", "design", "designed", "designing",
  "code", "coding", "coded", "data", "backend", "back-end", "frontend",
  "front-end", "fullstack", "full", "stack", "need", "application", "app",
  "software", "solution", "system", "platform", "product", "service",
  "environment", "tool", "technology", "feature", "feature-rich", "based",
  "help", "make", "made", "get", "got", "new", "existing", "various",
  "well", "high", "quality", "scalable", "efficient", "robust", "modern",
  "algorithm", "problem", "responsive", "database", "structure", "integrate",
  "maintainable", "maintain", "maintainability", "performance", "performant",
  "optimize", "optimization", "optimized", "optimizing", "web", "write",
  "writing", "wrote", "written", "clean", "cleaner", "logic", "concept",
  "fundamental", "practice", "pattern", "architecture", "architect",
  "scalability", "reliability", "reliable", "reusable",
  "authentication", "authorization", "authenticate", "collaborate",
  "collaboration", "collaborative", "collaborating", "communicate",
  "communication", "communicating", "solve", "solving", "solved", "implement",
  "implementation", "implementing", "implemented", "schema", "create",
  "creating", "created", "creative", "creativity", "working", "worked",
  "maintenance", "manage", "management", "managing", "deliver", "delivery",
  "deliverable", "responsibilities", "detail", "oriented", "fast", "paced",
  "cross", "functional", "mindset", "passion", "eager", "learn", "learning",
  "great", "leadership", "mentor", "ownership", "deadline", "agile", "scrum",
  "pipeline", "set", "setup", "driven", "end", "user", "engineer", "engineering",
  "cloud", "configure", "configured", "configuring", "configuration", "deploy",
  "interface", "administrator", "admin", "operation", "support", "maintainer",
  "provision", "provisioning", "ci", "cd",
]);

const CANONICAL_RULES = [
  [/\bmern\b/gi, " mongodb express react node "],
  [/\bcontinuous\s+(?:integration|delivery|deployment)\b/gi, " cicd "],
  [/\btravis\s*ci\b/gi, " travisci "],
  [/\bcircle\s*ci\b/gi, " circleci "],
  [/\bgithub\s*actions?\b/gi, " githubactions "],
  [/\bgitlab\s*ci(?:\s*[/-]\s*cd)?\b/gi, " gitlabci "],
  [/\bazure\s*pipelines?\b/gi, " azurepipelines "],
  [/\bci\s*[/-]\s*cd\b/gi, " cicd "],
  [/\brest(?:ful)?\s*api(?:s)?\b/gi, " restapi "],
  [/\bmongo\s*db\b/gi, " mongodb "],
  [/\bmachine\s*learning\b/gi, " ml "],
  [/\bartificial\s*intelligence\b/gi, " ai "],
  [/\bc\s*sharp\b/gi, " csharp "],
  [/\bc\s*\+\+/gi, " cpp "],
  [/\bc#/gi, " csharp "],
  [/\breact(?:\.js|js)\b/gi, " react "],
  [/\bnode(?:\.js|js)\b/gi, " node "],
  [/\bexpress(?:\.js|js)\b/gi, " express "],
  [/(?<![a-z0-9.#+])js(?![a-z0-9.#+])/gi, " javascript "],
  [/(?<![a-z0-9.#+])ts(?![a-z0-9.#+])/gi, " typescript "],
  [/\bhtml\s*\d+\b/gi, " html "],
  [/\bcss\s*\d+\b/gi, " css "],
  [/\bes(?:20)?\d+\+?/gi, " "],
  [/\besnext\b/gi, " "],
];

const PROTECTED_TERMS = new Set([
  "react", "node", "express", "mongodb", "javascript", "typescript", "python",
  "fastapi", "docker", "redis", "aws", "kubernetes", "git", "github", "gitlab",
  "restapi", "graphql", "jwt", "oauth", "sql", "mysql", "postgresql", "sqlite",
  "html", "css", "sass", "scss", "tailwind", "bootstrap", "ml", "ai", "nlp",
  "tensorflow", "pytorch", "keras", "numpy", "pandas", "scikit-learn", "spacy",
  "nltk", "opencv", "cpp", "csharp", "redux", "angular", "vue", "svelte",
  "django", "flask", "spring", "kafka", "rabbitmq", "elasticsearch", "grpc",
  "terraform", "jenkins", "azure", "gcp", "linux", "bash", "matlab", "kotlin",
  "scala", "swift", "php", "ruby", "rust", "golang", "devops", "cicd",
  "travisci", "circleci", "githubactions", "gitlabci", "azurepipelines",
]);

const LEMMA_MAP = new Map([
  ["apis", "api"], ["uris", "uri"], ["integration", "integrate"],
  ["integrations", "integrate"], ["integrated", "integrate"], ["integrating", "integrate"],
  ["deployment", "deploy"], ["deployments", "deploy"], ["deployed", "deploy"],
  ["deploying", "deploy"], ["testing", "test"], ["tested", "test"], ["tests", "test"],
]);

const IMPLIED_TOKENS = new Map([
  ["restapi", ["api"]],
  ["jenkins", ["cicd"]],
  ["travisci", ["cicd"]],
  ["circleci", ["cicd"]],
  ["githubactions", ["cicd"]],
  ["gitlabci", ["cicd"]],
  ["azurepipelines", ["cicd"]],
]);

function normalizeToken(value) {
  return String(value || "")
    .toLowerCase()
    .trim()
    .replace(/^[^a-z0-9.+#-]+|[^a-z0-9.+#-]+$/g, "")
    .replace(/^[.-]+|[.-]+$/g, "");
}

function canonicalize(text) {
  let out = String(text || "").toLowerCase();
  for (const [pattern, replacement] of CANONICAL_RULES) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function stem(token) {
  if (!token || PROTECTED_TERMS.has(token) || /[0-9.+#-]/.test(token)) return token;
  if (LEMMA_MAP.has(token)) return LEMMA_MAP.get(token);
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`;
  if (
    token.endsWith("s") &&
    !token.endsWith("ss") &&
    !token.endsWith("us") &&
    !token.endsWith("is") &&
    !token.endsWith("os")
  ) {
    const singular = token.slice(0, -1);
    if (singular.length >= 3) return singular;
  }
  return token;
}

function tokenize(text) {
  return canonicalize(text)
    .split(/[^a-z0-9.+#-]+/)
    .map(normalizeToken)
    .map(stem)
    .filter((token) => {
      if (token.length < 2 || STOPWORDS.has(token) || /^\d+$/.test(token)) return false;
      if (token.includes("-")) {
        const parts = token.split("-").filter(Boolean);
        if (parts.length > 1 && parts.every((p) => STOPWORDS.has(p) || p.length < 2)) {
          return false;
        }
      }
      return true;
    });
}

function expandImplied(tokens) {
  const out = [...tokens];
  for (const t of tokens) {
    const implied = IMPLIED_TOKENS.get(t);
    if (implied) out.push(...implied);
  }
  return out;
}

function arr(val) {
  if (Array.isArray(val)) return val.map((v) => String(v));
  return val == null ? [] : [String(val)];
}

function containsKeyword(keyword, haystack) {
  const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegex(keyword)}([^a-z0-9]|$)`, "i");
  return pattern.test(haystack);
}

/**
 * Scores a parsed resume against a job description in the browser.
 *
 * @param {object} resume
 * @param {string} jobDescription
 * @returns {object}
 */
export function analyzeResumeLocally(resume, jobDescription) {
  const safe = resume && typeof resume === "object" ? resume : {};
  const counts = new Map();
  for (const token of tokenize(jobDescription)) {
    counts.set(token, (counts.get(token) || 0) + 1);
  }
  const keywords = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 40)
    .map(([token]) => token);

  const { contact = {}, skills = [], education = [], experience = [], projects = [], full_text = "" } = safe;
  const resumeBlob = expandImplied(
    tokenize(
      [full_text, contact.name, contact.email, contact.phone, ...arr(skills), ...arr(education), ...arr(experience), ...arr(projects)]
        .filter(Boolean)
        .join(" ")
    )
  ).join(" ");

  const matchedKeywords = [];
  const missingKeywords = [];
  for (const kw of keywords) {
    if (containsKeyword(kw, resumeBlob)) matchedKeywords.push(kw);
    else missingKeywords.push(kw);
  }
  const keywordMatchPercent = keywords.length
    ? Math.round((matchedKeywords.length / keywords.length) * 100)
    : 0;

  const skillBlob = expandImplied(tokenize(arr(skills).join(" "))).join(" ");
  let skillHits = 0;
  for (const kw of keywords) {
    if (skillBlob && containsKeyword(kw, skillBlob)) skillHits += 1;
  }
  const skillMatch = keywords.length ? Math.round((skillHits / keywords.length) * 100) : 0;

  const sections = {
    name: Boolean(contact.name && String(contact.name).trim()),
    email: Boolean(contact.email && String(contact.email).trim()),
    phone: Boolean(contact.phone && String(contact.phone).trim()),
    skills: arr(skills).length > 0,
    education: arr(education).length > 0,
    experience: arr(experience).length > 0,
    projects: arr(projects).length > 0,
  };
  const keys = Object.keys(sections);
  const present = keys.filter((k) => sections[k]).length;
  const resumeCompleteness = Math.round((present / keys.length) * 100);
  const missingSections = keys.filter((k) => !sections[k]);

  const rawScore =
    keywordMatchPercent * SCORE_WEIGHTS.keywordMatch +
    skillMatch * SCORE_WEIGHTS.skillMatch +
    resumeCompleteness * SCORE_WEIGHTS.completeness;
  const atsScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  const suggestions = [];
  const sectionAdvice = {
    name: "Add your full name to the contact section so the ATS can identify you.",
    email: "Include a professional email address in your contact details.",
    phone: "Add a phone number so recruiters can reach you.",
    skills: "Add a dedicated Skills section listing your core technologies.",
    education: "Include an Education section with your degree(s) and institution(s).",
    experience: "Add a Work Experience section detailing your roles and impact.",
    projects: "Showcase relevant projects to strengthen your profile.",
  };
  for (const sec of missingSections) {
    if (sectionAdvice[sec]) suggestions.push(sectionAdvice[sec]);
  }
  if (missingKeywords.length) {
    suggestions.push(
      `Incorporate these job-description keywords where you genuinely have the experience: ${missingKeywords.slice(0, 8).join(", ")}.`
    );
  }
  if (skillMatch < 50) {
    suggestions.push(
      "Your explicit skills cover less than half of the role's keywords. Align your Skills section with the job description's required technologies."
    );
  }
  if (atsScore >= 80) {
    suggestions.push("Strong match. Tailor the summary to the role for an extra edge.");
  } else if (atsScore >= 60) {
    suggestions.push("Decent match. Closing the keyword gaps above should push your score higher.");
  } else {
    suggestions.push("Significant gaps detected. Prioritize the missing keywords and sections above before applying.");
  }

  return {
    success: true,
    mode: "local",
    atsScore,
    skillMatch,
    matchedKeywords,
    missingKeywords,
    resumeCompleteness,
    suggestions,
  };
}
