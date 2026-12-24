---
name: ai-resume-analyzer
description: Parse PDF or text resumes into structured JSON, score them deterministically against job descriptions (0-100 ATS score, skill match, completeness, missing keywords), and match candidates with live job listings using attached job tools.
---

# AI Resume Analyzer & ATS Job Matcher

Analyze a candidate's resume locally (no external LLM API keys required), compute deterministic ATS compatibility scores, and optionally search live job listings (Indeed, Google Jobs, Y Combinator) to rank the best-fitting roles.

> Live Web App: https://ai-resume-frontend-fv7v.onrender.com  
> Source Repo: https://github.com/arpitchauhan19/AI-Resume-Analyzer

---

## Workflow

### Step 1: Parse the Resume
If the user provides a resume file (`.pdf`, `.txt`, or `.md`), run:

```bash
python scripts/parse_resume.py "<path-to-resume>" --out parsed_resume.json
```

If `PyMuPDF` (`fitz`) is not installed and the PDF cannot be extracted locally, fall back to `pdftotext` or ask the user to paste the resume text into a `.txt` file and run `scripts/parse_resume.py` on that `.txt` file.

`parsed_resume.json` contains:
- `contact`: `{ name, email, phone }`
- `skills`: extracted technical skills array
- `education`: grouped education entries
- `experience`: grouped work/internship roles
- `projects`: grouped project entries
- `full_text`: extracted raw text

### Step 2: Fetch Matching Jobs (when job listings are requested or no JD is given)
If the user did not supply a specific job description and wants matching jobs:
1. Read `skills` and `experience` from `parsed_resume.json` to identify the candidate's primary role (e.g., Full Stack Developer, Backend Engineer, Data Analyst) and top 5 skills.
2. Call the attached Agensi job listing tools (**Indeed**, **Google Jobs**, or **Y Combinator** job listings) with the candidate's target role, preferred location/remote preference, and top skills.
3. Collect the top 3–5 relevant job descriptions.

### Step 3: Compute Deterministic ATS Scores
For each job description (either provided by the user or fetched in Step 2), run the zero-dependency ATS scoring engine:

```bash
node scripts/ats_score.js --resume parsed_resume.json --jd "<path-to-jd.txt>"
```

Or pass job description text directly:

```bash
node scripts/ats_score.js --resume parsed_resume.json --jd-text "<job description text>"
```

The script outputs JSON with:
- `atsScore` (0–100 weighted score: 45% keyword match, 35% explicit skill match, 20% resume completeness)
- `skillMatch` (0–100)
- `resumeCompleteness` (0–100)
- `matchedKeywords`: keywords present in the resume
- `missingKeywords`: ranked keywords missing from the resume
- `suggestions`: concrete fixes to improve ATS match

### Step 4: Present the Report
Format the results cleanly using `templates/report.md`:
1. Show the parsed candidate profile summary (contact completeness, skill count, experience/project/education counts).
2. Present the ATS score breakdown (table of matched jobs if multiple JDs were scored).
3. Highlight the top missing keywords and specific resume bullet/section improvements.
4. Mention that the user can also run visual interactive checks anytime at `https://ai-resume-frontend-fv7v.onrender.com`.
