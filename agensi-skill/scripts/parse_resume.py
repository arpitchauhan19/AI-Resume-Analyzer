#!/usr/bin/env python3
"""Standalone CLI resume parser for the AI-Resume-Analyzer Agensi skill.

Supports PDF resumes (via PyMuPDF/pypdf/pdfplumber/pdftotext) as well as plain
text/markdown resumes, with zero external LLM API calls.

Usage:
    python scripts/parse_resume.py path/to/resume.pdf --out parsed_resume.json
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
from typing import Dict, List, Optional, Tuple

EMAIL_RE = re.compile(r"[a-zA-Z0-9._%+\-]+@[a-zA-Z0-9.\-]+\.[a-zA-Z]{2,}")
PHONE_RE = re.compile(
    r"(?:(?:\+|00)\d{1,3}[\s.\-]?)?"
    r"(?:\(\d{1,4}\)[\s.\-]?)?"
    r"\d{2,5}(?:[\s.\-]?\d{2,6}){1,4}"
)

SECTION_KEYWORDS: Dict[str, List[str]] = {
    "skills": [
        "skills", "technical skills", "core competencies", "technologies",
        "technical proficiencies", "areas of expertise", "key skills",
        "skill set", "tools and technologies", "technical skill",
    ],
    "education": [
        "education", "academics", "academic", "qualification", "qualifications",
        "educational qualifications", "academic background", "education details",
    ],
    "experience": [
        "experience", "work experience", "professional experience",
        "employment", "work history", "professional background",
        "industry experience", "internship", "internships",
    ],
    "projects": [
        "projects", "personal projects", "academic projects", "project work",
        "key projects", "notable projects", "major projects", "project",
    ],
}

BOUNDARY_HEADINGS: List[str] = [
    "summary", "objective", "career objective", "profile", "about", "about me",
    "professional summary", "certifications", "certification", "courses",
    "awards", "award", "achievements", "accomplishments", "honors", "honours",
    "publications", "interests", "hobbies", "languages", "references",
    "reference", "activities", "extracurricular", "volunteer", "volunteering",
    "contact", "personal details", "personal information", "declaration",
    "strengths", "coursework",
]

KNOWN_SKILLS: List[str] = [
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
]

_LOCATION_WORDS = {
    "surat", "ahmedabad", "mumbai", "delhi", "pune", "bangalore", "bengaluru",
    "hyderabad", "chennai", "kolkata", "jaipur", "lucknow", "kanpur", "nagpur",
    "indore", "bhopal", "patna", "vadodara", "rajkot", "gurgaon", "gurugram",
    "noida", "kochi", "coimbatore", "visakhapatnam", "nashik", "gujarat",
    "maharashtra", "karnataka", "kerala", "punjab", "rajasthan", "india",
    "usa", "uk", "city", "state", "district", "road", "street", "nagar",
    "sector", "colony", "near", "town", "village",
}

_ORG_EDU_WORDS = {
    "university", "college", "institute", "institution", "school", "academy",
    "polytechnic", "vidyalaya", "technologies", "technology", "ltd", "limited",
    "inc", "incorporated", "pvt", "private", "corp", "corporation", "company",
    "systems", "solutions", "labs", "laboratory", "department", "faculty",
    "gmail", "yahoo", "hotmail", "outlook", "linkedin", "github",
}

_TITLE_WORDS = {
    "engineer", "developer", "manager", "analyst", "consultant", "designer",
    "intern", "student", "administrator", "architect", "scientist", "specialist",
    "officer", "lead", "senior", "junior", "freelancer", "programmer",
    "executive", "associate", "trainee", "professional", "director", "founder",
    "co-founder", "head", "instructor", "assistant",
}

_NAME_CONNECTORS = {
    "van", "von", "der", "den", "de", "da", "di", "del", "della", "la", "le",
    "bin", "al", "ibn", "e",
}

_ALL_HEADING_WORDS = set()
for _kws in SECTION_KEYWORDS.values():
    for _kw in _kws:
        _ALL_HEADING_WORDS.update(_kw.split())
for _kw in BOUNDARY_HEADINGS:
    _ALL_HEADING_WORDS.update(_kw.split())

_NAME_BLOCKLIST = _LOCATION_WORDS | _ORG_EDU_WORDS | _TITLE_WORDS | _ALL_HEADING_WORDS

_YEAR_RE = re.compile(r"\b(19|20)\d{2}\b")
_PRESENT_RE = re.compile(r"\b(present|current|till date|ongoing|now)\b", re.IGNORECASE)
_DEGREE_RE = re.compile(
    r"\b("
    r"b\.?\s?sc|m\.?\s?sc|b\.?\s?tech|m\.?\s?tech|b\.?\s?e|m\.?\s?e|"
    r"b\.?\s?a|m\.?\s?a|b\.?\s?com|m\.?\s?com|bachelor|master|masters|"
    r"ph\.?\s?d|mba|bba|bca|mca|b\.?\s?ed|diploma|"
    r"h\.?s\.?c|s\.?s\.?c|higher secondary|senior secondary|secondary|"
    r"high school|intermediate|matriculation|cbse|icse|state board|"
    r"undergraduate|postgraduate|b\.?des|m\.?des|b\.?arch|ll\.?b|ll\.?m"
    r")\b",
    re.IGNORECASE,
)
_TITLE_SEPARATOR_RE = re.compile(r"\s[-\u2013\u2014|]\s")
_BULLET_CHARS = "-•*·●▪◦‣►✔✓\u2022\u2023\u2043\u25aa\u25ab\u25e6\u00b7"
_BULLET_RE = re.compile(r"^[\s" + re.escape(_BULLET_CHARS) + r"]+")

_ACTION_VERBS = {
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
    "conducted", "conduct", "researched", "research", "formulated", "orchestrated",
    "supervised", "directed", "facilitated", "generated", "produced",
}

_ATTR_PREFIX_RE = re.compile(
    r"^(technologies|tech stack|tools|tools used|environment|stack|role|duration|key features|features|overview|description|github|link|url|frontend|backend|database)\s*:",
    re.IGNORECASE,
)
_NUMBERED_HEADER_RE = re.compile(
    r"^(project\s*\d+[:.\-]?|\(?\d{1,2}[.):\-]\s+)", re.IGNORECASE
)
_DATE_LINE_RE = re.compile(
    r"^([A-Za-z]{3,9}\.?\s+)?(19|20)\d{2}\s*[-\u2013\u2014to ]+\s*([A-Za-z]{3,9}\.?\s+)?((19|20)\d{2}|present|current|ongoing)\b",
    re.IGNORECASE,
)
_DESC_INTRO_RE = re.compile(
    r"^(a|an|the|this)\s+(web|mobile|desktop|full-stack|fullstack|cross-platform|ai|ml|nlp|cloud|distributed|microservice|real-time|responsive|platform|application|app|system|website|portal|service|tool|dashboard|solution|project|software|bot|engine|framework|pipeline|model)\b",
    re.IGNORECASE,
)


def extract_text_from_file(path: str) -> str:
    ext = os.path.splitext(path)[1].lower()
    if ext in (".txt", ".md"):
        with open(path, "r", encoding="utf-8", errors="ignore") as fh:
            return fh.read().strip()

    with open(path, "rb") as fh:
        pdf_bytes = fh.read()

    if not pdf_bytes:
        raise ValueError("Empty resume file.")

    # 1) PyMuPDF (fitz)
    try:
        import fitz  # type: ignore

        doc = fitz.open(stream=pdf_bytes, filetype="pdf")
        text = "\n".join(page.get_text("text") for page in doc).strip()
        if text:
            return text
    except ImportError:
        pass

    # 2) pypdf
    try:
        from pypdf import PdfReader  # type: ignore

        reader = PdfReader(path)
        text = "\n".join((p.extract_text() or "") for p in reader.pages).strip()
        if text:
            return text
    except ImportError:
        pass

    # 3) pdfplumber
    try:
        import pdfplumber  # type: ignore

        with pdfplumber.open(path) as pdf:
            text = "\n".join((p.extract_text() or "") for p in pdf.pages).strip()
            if text:
                return text
    except ImportError:
        pass

    # 4) pdftotext CLI fallback
    try:
        proc = subprocess.run(
            ["pdftotext", "-layout", path, "-"],
            capture_output=True,
            text=True,
            check=True,
        )
        if proc.stdout.strip():
            return proc.stdout.strip()
    except Exception:
        pass

    raise RuntimeError(
        "Could not extract text from PDF. Install PyMuPDF (`pip install PyMuPDF`) "
        "or pass a plain-text .txt resume file."
    )


def extract_email(text: str) -> Optional[str]:
    match = EMAIL_RE.search(text)
    return match.group(0) if match else None


def extract_phone(text: str) -> Optional[str]:
    for candidate in PHONE_RE.finditer(text):
        raw = candidate.group(0).strip()
        digits = re.sub(r"\D", "", raw)
        if 8 <= len(digits) <= 15:
            return re.sub(r"\s{2,}", " ", raw)
    return None


def _looks_like_name_line(line: str, allow_single: bool = False) -> bool:
    if not line or "@" in line or any(ch.isdigit() for ch in line):
        return False
    if len(line) > 40:
        return False
    tokens = line.split()
    min_tokens = 1 if allow_single else 2
    if not (min_tokens <= len(tokens) <= 4):
        return False
    low_tokens = [t.lower().strip(".,") for t in tokens]
    for lt in low_tokens:
        if lt in _NAME_BLOCKLIST:
            return False
    for token, lt in zip(tokens, low_tokens):
        if lt in _NAME_CONNECTORS:
            continue
        if not re.match(r"^[A-Z][A-Za-z.\-']*$", token):
            return False
    return True


def extract_name(text: str) -> Optional[str]:
    lines = [ln.strip() for ln in text.splitlines() if ln.strip()]
    header = lines[:12]
    for i, line in enumerate(header):
        if _looks_like_name_line(line, allow_single=(i == 0)):
            return re.sub(r"\s{2,}", " ", line).strip()
    return None


def _match_heading(line: str) -> Optional[str]:
    raw = line.strip()
    if not raw or re.search(r":\s*\S", raw) or "," in raw:
        return None
    cleaned = re.sub(r"^[\s\d\.\)\-•*·●▪◦‣]+", "", raw).strip().rstrip(":").strip()
    words = re.sub(r"[^a-z ]", " ", cleaned.lower()).split()
    if not words or len(words) > 5:
        return None

    best_canonical: Optional[str] = None
    best_len = 0

    def consider(canonical: str, keyword: str) -> None:
        nonlocal best_canonical, best_len
        kw_words = keyword.split()
        n = len(kw_words)
        if words[:n] == kw_words and (len(words) - n) <= 2 and n > best_len:
            best_canonical, best_len = canonical, n

    for canonical, keywords in SECTION_KEYWORDS.items():
        for kw in keywords:
            consider(canonical, kw)
    for kw in BOUNDARY_HEADINGS:
        consider("_boundary", kw)
    return best_canonical


def _split_into_sections(text: str) -> Dict[str, str]:
    sections: Dict[str, List[str]] = {}
    current: Optional[str] = None
    for line in text.splitlines():
        heading = _match_heading(line)
        if heading is not None:
            if heading == "_boundary":
                current = None
            else:
                current = heading
                sections.setdefault(current, [])
            continue
        if current is not None and line.strip():
            sections[current].append(line.strip())
    return {k: "\n".join(v).strip() for k, v in sections.items()}


def _iter_clean_lines(block: str) -> List[Tuple[str, bool]]:
    out: List[Tuple[str, bool]] = []
    for raw in block.splitlines():
        stripped = raw.strip()
        if not stripped:
            continue
        was_bullet = bool(_BULLET_RE.match(stripped)) and stripped[0] in _BULLET_CHARS
        clean = _BULLET_RE.sub("", stripped).strip()
        if clean:
            out.append((clean, was_bullet))
    return out


def _finalize(entries: List[str]) -> List[str]:
    result = []
    for entry in entries:
        collapsed = re.sub(r"\s{2,}", " ", entry).strip(" \t-–—:").strip()
        if collapsed:
            result.append(collapsed)
    return result


def extract_education(sections: Dict[str, str]) -> List[str]:
    entries: List[str] = []
    current: List[str] = []
    current_has_degree = False
    for clean, _ in _iter_clean_lines(sections.get("education", "")):
        is_degree = bool(_DEGREE_RE.search(clean))
        if current and is_degree and current_has_degree:
            entries.append(" ".join(current))
            current = [clean]
            current_has_degree = True
        else:
            current.append(clean)
            current_has_degree = current_has_degree or is_degree
    if current:
        entries.append(" ".join(current))
    return _finalize(entries)


def _is_experience_header(clean: str, was_bullet: bool) -> bool:
    if was_bullet or _DATE_LINE_RE.match(clean):
        return False
    words = {w.lower().rstrip(":,.-") for w in clean.split()}
    is_title = bool(words & _TITLE_WORDS)
    has_date = bool(_YEAR_RE.search(clean) or _PRESENT_RE.search(clean))
    has_sep = bool(re.search(r"\s([-\u2013\u2014|]|at)\s", clean, re.IGNORECASE))
    return is_title or (has_sep and has_date)


def extract_experience(sections: Dict[str, str]) -> List[str]:
    entries: List[str] = []
    current: List[str] = []
    for clean, was_bullet in _iter_clean_lines(sections.get("experience", "")):
        if current and _is_experience_header(clean, was_bullet):
            entries.append(" ".join(current))
            current = [clean]
        else:
            current.append(clean)
    if current:
        entries.append(" ".join(current))
    return _finalize(entries)


def _looks_like_tech_stack(text: str) -> bool:
    if _TITLE_SEPARATOR_RE.search(text):
        return False
    if re.search(r"\[[\w\s,./#+-]+\]|\([\w\s,./#+-]+\)", text):
        return False
    chunks = [c.strip() for c in text.split(",") if c.strip()]
    if len(chunks) < 2:
        return False
    return all(1 <= len(chunk.split()) <= 3 for chunk in chunks)


def _is_project_header(clean: str, was_bullet: bool, current_is_bulleted: bool) -> bool:
    if not clean:
        return False
    if _NUMBERED_HEADER_RE.match(clean):
        return True
    if _ATTR_PREFIX_RE.match(clean) or _DATE_LINE_RE.match(clean) or _DESC_INTRO_RE.match(clean):
        return False
    words = clean.split()
    first_word = words[0].lower().rstrip(":,.-") if words else ""
    if first_word in _ACTION_VERBS or _looks_like_tech_stack(clean):
        return False
    has_separator = bool(_TITLE_SEPARATOR_RE.search(clean))
    has_bracket_stack = bool(re.search(r"\[[\w\s,./#+-]+\]|\([\w\s,./#+-]+\)", clean))
    starts_upper = clean[:1].isupper()
    ends_sentence = clean.rstrip().endswith((".", "!", "?"))

    if was_bullet and not current_is_bulleted and not (has_separator or has_bracket_stack):
        return False
    if was_bullet:
        return has_separator or has_bracket_stack or (starts_upper and not ends_sentence and 1 <= len(words) <= 8)
    return has_separator or has_bracket_stack or (starts_upper and not ends_sentence and 1 <= len(words) <= 8)


def extract_projects(sections: Dict[str, str]) -> List[str]:
    entries: List[str] = []
    current: List[str] = []
    current_is_bulleted = False
    for clean, was_bullet in _iter_clean_lines(sections.get("projects", "")):
        if current and _is_project_header(clean, was_bullet, current_is_bulleted):
            entries.append(" ".join(current))
            current = [clean]
            current_is_bulleted = was_bullet
        else:
            if not current:
                current_is_bulleted = was_bullet
            current.append(clean)
    if current:
        entries.append(" ".join(current))
    return _finalize(entries)


def extract_skills(text: str, sections: Dict[str, str]) -> List[str]:
    found: List[str] = []
    skills_block = sections.get("skills", "")
    if skills_block:
        for raw in skills_block.splitlines():
            line = raw.strip().lstrip(_BULLET_CHARS).strip()
            if not line:
                continue
            label = re.match(r"^[A-Za-z/&+ ]{1,30}:\s*(.+)$", line)
            if label:
                line = label.group(1)
            for chunk in re.split(r"[,;|•·]", line):
                token = chunk.strip(" \t-:·•").strip()
                if token and len(token) <= 40 and len(token.split()) <= 4 and re.search(r"[A-Za-z]", token):
                    if not (token.endswith(".") and len(token.split()) > 2):
                        found.append(token)

    lowered = text.lower()
    for skill in KNOWN_SKILLS:
        pattern = r"(?<![a-zA-Z0-9+#.])" + re.escape(skill) + r"(?![a-zA-Z0-9+#.])"
        if re.search(pattern, lowered):
            found.append(skill)

    seen = set()
    unique: List[str] = []
    for skill in found:
        key = skill.lower()
        if key not in seen:
            seen.add(key)
            unique.append(skill)
    return unique


def parse_resume_file(path: str) -> dict:
    text = extract_text_from_file(path)
    sections = _split_into_sections(text)
    return {
        "contact": {
            "name": extract_name(text),
            "email": extract_email(text),
            "phone": extract_phone(text),
        },
        "skills": extract_skills(text, sections),
        "education": extract_education(sections),
        "experience": extract_experience(sections),
        "projects": extract_projects(sections),
        "full_text": text,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Parse a resume PDF/TXT into structured JSON.")
    parser.add_argument("input", help="Path to resume (.pdf, .txt, or .md)")
    parser.add_argument("--out", help="Optional path to write JSON output")
    args = parser.parse_args()

    try:
        result = parse_resume_file(args.input)
    except Exception as exc:
        print(json.dumps({"error": str(exc)}), file=sys.stderr)
        return 1

    payload = json.dumps(result, ensure_ascii=False, indent=2)
    if args.out:
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(payload)
    else:
        print(payload)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
