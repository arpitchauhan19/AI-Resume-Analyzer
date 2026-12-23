/**
 * Built-in sample resume & job descriptions so visitors can test the full
 * analyzer pipeline in 1 click without needing to upload their own PDF.
 */

export const SAMPLE_RESUME_FILENAME = "Alex_Sharma_FullStack_Resume.pdf";

export const SAMPLE_RESUME = {
  contact: {
    name: "Alex Sharma",
    email: "alex.sharma@example.com",
    phone: "+91 98765 43210",
  },
  skills: [
    "React",
    "Node.js",
    "Express",
    "MongoDB",
    "TypeScript",
    "Python",
    "FastAPI",
    "PostgreSQL",
    "Docker",
    "Git",
    "REST API",
    "CI/CD",
  ],
  experience: [
    "Full Stack Developer | CloudScale Labs (Jan 2024 - Present) Built high-throughput REST APIs in Node.js and Express serving 50k+ daily requests. Designed interactive React dashboards and reduced page load latency by 38%.",
    "Software Engineering Intern | DevCraft Systems (Jun 2023 - Dec 2023) Automated resume ingestion pipelines using Python and FastAPI with Docker containers. Collaborated on PostgreSQL schema tuning and Jest integration tests.",
  ],
  projects: [
    "1. AI Resume Analyzer & ATS Scorer Technologies: React, Node.js, FastAPI, Docker — Parses PDF resumes into structured sections and scores candidate fit against job descriptions with missing keyword detection.",
    "2. Real-Time Collaborative Task Board Technologies: MongoDB, Express, React, Socket.io — Multi-workspace Kanban board with JWT authentication and live drag-and-drop sync.",
  ],
  education: [
    "B.Tech in Computer Science & Engineering, National Institute of Technology (2020 - 2024) | CGPA: 8.7/10",
  ],
  full_text:
    "Alex Sharma Full Stack Developer alex.sharma@example.com +91 98765 43210 React Node.js Express MongoDB TypeScript Python FastAPI PostgreSQL Docker Git REST API CI/CD CloudScale Labs DevCraft Systems",
};

export const SAMPLE_JOB_DESCRIPTIONS = [
  {
    label: "Full Stack (MERN)",
    text: `We are hiring a Full Stack Developer (MERN) to build scalable web applications.
Required skills: React, Node.js, Express, MongoDB, TypeScript, REST APIs, Git, and CI/CD.
Experience with Docker, Redis caching, and automated testing (Jest) is a strong plus.`,
  },
  {
    label: "Backend (Python / FastAPI)",
    text: `Looking for a Backend Engineer to build APIs and NLP data pipelines.
Required: Python, FastAPI, PostgreSQL, Docker, Linux, REST APIs, and GitHub Actions CI/CD.
Bonus: Kubernetes, Redis, AWS, and experience with PyMuPDF or spaCy.`,
  },
  {
    label: "Frontend (React)",
    text: `Seeking a Frontend Engineer proficient in React, TypeScript, JavaScript (ES6+), HTML5, CSS3, and Redux.
Experience integrating REST APIs, optimizing web performance, and writing unit tests with Vitest/Jest is preferred.`,
  },
];
