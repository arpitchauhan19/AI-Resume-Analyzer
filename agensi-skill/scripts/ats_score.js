#!/usr/bin/env node
/**
 * Zero-dependency ATS scoring CLI for the AI-Resume-Analyzer Agensi skill.
 *
 * Usage:
 *   node scripts/ats_score.js --resume parsed_resume.json --jd job_description.txt
 *   node scripts/ats_score.js --resume parsed_resume.json --jd-text "React Node.js Docker..."
 */

const fs = require("fs");

const SCORE_WEIGHTS = {
  keywordMatch: 0.45,
  skillMatch: 0.35,
  completeness: 0.2,
};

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

function normalize(value) {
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
    .map(normalize)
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

function arr(value) {
  if (Array.isArray(value)) return value.map((v) => String(v));
  return value == null ? [] : [String(value)];
}

function containsKeyword(keyword, haystack) {
  const escaped = keyword.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(haystack);
}

function analyzeResume(resume, jobDescription) {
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
  const resumeText = expandImplied(
    tokenize(
      [full_text, contact.name, contact.email, contact.phone, ...arr(skills), ...arr(education), ...arr(experience), ...arr(projects)]
        .filter(Boolean)
        .join(" ")
    )
  ).join(" ");

  const matchedKeywords = [];
  const missingKeywords = [];
  for (const kw of keywords) {
    if (containsKeyword(kw, resumeText)) matchedKeywords.push(kw);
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

  const raw =
    keywordMatchPercent * SCORE_WEIGHTS.keywordMatch +
    skillMatch * SCORE_WEIGHTS.skillMatch +
    resumeCompleteness * SCORE_WEIGHTS.completeness;
  const atsScore = Math.max(0, Math.min(100, Math.round(raw)));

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
    atsScore,
    skillMatch,
    matchedKeywords,
    missingKeywords,
    resumeCompleteness,
    suggestions,
  };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--resume" && argv[i + 1]) out.resume = argv[++i];
    else if (arg === "--jd" && argv[i + 1]) out.jd = argv[++i];
    else if (arg === "--jd-text" && argv[i + 1]) out.jdText = argv[++i];
  }
  return out;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.resume || (!args.jd && !args.jdText)) {
    console.error("Usage: node scripts/ats_score.js --resume parsed.json (--jd jd.txt | --jd-text \"...\")");
    process.exit(1);
  }

  const resume = JSON.parse(fs.readFileSync(args.resume, "utf8"));
  const jdText = args.jd ? fs.readFileSync(args.jd, "utf8") : args.jdText;
  const result = analyzeResume(resume, jdText);
  console.log(JSON.stringify(result, null, 2));
}

main();
