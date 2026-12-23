/**
 * Pure-JS resume text parser.
 *
 * Turns plain text extracted from a PDF into the structured resume JSON
 * shape expected by the frontend and ATS scoring engine:
 *   {
 *     contact:    { name, email, phone },
 *     skills:     string[],
 *     education:  string[],
 *     experience: string[],
 *     projects:   string[],
 *     full_text:  string
 *   }
 */

const EMAIL_RE = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/;
const PHONE_RE =
  /(?:(?:\+|00)\d{1,3}[\s.-]?)?(?:\(\d{1,4}\)[\s.-]?)?\d{2,5}(?:[\s.-]?\d{2,6}){1,4}/g;

const SECTION_KEYWORDS = {
  skills: [
    "skills",
    "technical skills",
    "core competencies",
    "technologies",
    "technical proficiencies",
    "areas of expertise",
    "key skills",
    "skill set",
    "tools and technologies",
    "technical skill",
  ],
  education: [
    "education",
    "academics",
    "academic",
    "qualification",
    "qualifications",
    "educational qualifications",
    "academic background",
    "education details",
  ],
  experience: [
    "experience",
    "work experience",
    "professional experience",
    "employment",
    "work history",
    "professional background",
    "industry experience",
    "internship",
    "internships",
  ],
  projects: [
    "projects",
    "personal projects",
    "academic projects",
    "project work",
    "key projects",
    "notable projects",
    "major projects",
    "project",
  ],
};

const BOUNDARY_HEADINGS = [
  "summary",
  "objective",
  "career objective",
  "profile",
  "about",
  "about me",
  "professional summary",
  "certifications",
  "certification",
  "courses",
  "awards",
  "award",
  "achievements",
  "accomplishments",
  "honors",
  "honours",
  "publications",
  "interests",
  "hobbies",
  "languages",
  "references",
  "reference",
  "activities",
  "extracurricular",
  "volunteer",
  "volunteering",
  "contact",
  "personal details",
  "personal information",
  "declaration",
  "strengths",
  "coursework",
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
  /\b(b\.?\s?sc|m\.?\s?sc|b\.?\s?tech|m\.?\s?tech|b\.?\s?e|m\.?\s?e|b\.?\s?a|m\.?\s?a|b\.?\s?com|m\.?\s?com|bachelor|master|masters|ph\.?\s?d|mba|bba|bca|mca|b\.?\s?ed|diploma|h\.?s\.?c|s\.?s\.?c|higher secondary|senior secondary|secondary|high school|intermediate|matriculation|cbse|icse|state board|undergraduate|postgraduate|b\.?des|m\.?des|b\.?arch|ll\.?b|ll\.?m)\b/i;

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

  const lowTokens = tokens.map((t) => t.toLowerCase().replace(/^[.,]+|[.,]+$/g, ""));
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
  const lines = text
    .split(/\r?\n/)
    .map((ln) => ln.trim())
    .filter(Boolean);
  const header = lines.slice(0, 12);
  for (let i = 0; i < header.length; i += 1) {
    if (looksLikeNameLine(header[i], i === 0)) {
      return header[i].replace(/\s{2,}/g, " ").trim();
    }
  }
  return null;
}

function matchHeading(line) {
  const raw = line.trim();
  if (!raw) return null;
  if (/:\s*\S/.test(raw) || raw.includes(",")) return null;

  const cleaned = raw
    .replace(new RegExp(`^[\\s\\d.)\\-${BULLET_CLASS}]+`), "")
    .trim()
    .replace(/:+$/, "")
    .trim();
  const low = cleaned.toLowerCase().replace(/[^a-z ]/g, " ");
  const words = low.split(/\s+/).filter(Boolean);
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
  for (const kw of BOUNDARY_HEADINGS) {
    consider("_boundary", kw);
  }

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
    if (current !== null && line.trim()) {
      sections[current].push(line.trim());
    }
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
  const lines = iterCleanLines(sections.education);
  const entries = [];
  let current = [];
  let currentHasDegree = false;

  for (const { clean } of lines) {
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
  if (wasBullet) return false;
  if (DATE_LINE_RE.test(clean)) return false;

  const words = clean.split(/\s+/).map((w) => w.toLowerCase().replace(/[:,.-]+$/, ""));
  const isTitle = words.some((w) => TITLE_WORDS.has(w));
  const hasDate = YEAR_RE.test(clean) || PRESENT_RE.test(clean);
  const hasSep = /\s([-\u2013\u2014|]|at)\s/i.test(clean);

  return isTitle || (hasSep && hasDate);
}

function extractExperience(sections) {
  const lines = iterCleanLines(sections.experience);
  const entries = [];
  let current = [];

  for (const { clean, wasBullet } of lines) {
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
  const chunks = text
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  if (chunks.length < 2) return false;
  return chunks.every((c) => {
    const count = c.split(/\s+/).length;
    return count >= 1 && count <= 3;
  });
}

function isProjectHeader(clean, wasBullet, currentIsBulleted) {
  if (!clean) return false;
  if (NUMBERED_HEADER_RE.test(clean)) return true;
  if (ATTR_PREFIX_RE.test(clean)) return false;
  if (DATE_LINE_RE.test(clean)) return false;
  if (DESC_INTRO_RE.test(clean)) return false;

  const words = clean.split(/\s+/);
  const firstWord = words[0]
    ? words[0].toLowerCase().replace(/[:,.-]+$/, "")
    : "";
  if (ACTION_VERBS.has(firstWord)) return false;
  if (looksLikeTechStack(clean)) return false;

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
  const lines = iterCleanLines(sections.projects);
  const entries = [];
  let current = [];
  let currentIsBulleted = false;

  for (const { clean, wasBullet } of lines) {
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
 * Parses plain resume text into the structured resume payload.
 *
 * @param {string} rawText
 * @returns {{
 *   contact: { name: string | null, email: string | null, phone: string | null },
 *   skills: string[],
 *   education: string[],
 *   experience: string[],
 *   projects: string[],
 *   full_text: string
 * }}
 */
function parseResumeText(rawText) {
  const text = String(rawText || "").trim();
  if (!text) {
    throw new Error("No extractable text found in PDF.");
  }

  const sections = splitIntoSections(text);
  return {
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
  };
}

module.exports = {
  parseResumeText,
  splitIntoSections,
  extractProjects,
  extractExperience,
  extractEducation,
  extractSkills,
};
