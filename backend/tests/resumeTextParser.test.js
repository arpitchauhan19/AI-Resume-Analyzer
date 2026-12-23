const {
  parseResumeText,
  extractProjects,
  extractExperience,
  extractEducation,
  splitIntoSections,
} = require("../src/services/resumeTextParser");

describe("resumeTextParser", () => {
  it("extracts contact, skills, experience, projects, and education from a full resume", () => {
    const sample = `
Arpit Chauhan
Email: arpit@example.com
Phone: +91 98765 43210

TECHNICAL SKILLS
Languages: Python, JavaScript, TypeScript
Frameworks: React, Node.js, FastAPI, Docker

WORK EXPERIENCE
Full Stack Developer | Tech Innovations Pvt Ltd
Jan 2023 - Present
- Built high-performance microservices using FastAPI and Docker
- Reduced API latency by 40% through Redis caching
Software Engineering Intern | SoftSys
Jun 2022 - Dec 2022
- Developed REST APIs in Node.js and Express

PROJECTS
1. AI Resume Analyzer
Technologies: React, Node.js, Python, FastAPI
- Extracts structured data from PDF resumes
- Computes ATS match score against job descriptions
2. Smart E-Commerce Platform
Technologies: MongoDB, Express, React, Node.js
- Implemented JWT auth and payment gateway

EDUCATION
B.Tech in Computer Science and Engineering
ABC Institute of Technology, 2019 - 2023 | CGPA: 8.6
Senior Secondary (Class XII)
XYZ Public School, 2019 | Percentage: 91%
`;

    const parsed = parseResumeText(sample);
    expect(parsed.contact).toEqual({
      name: "Arpit Chauhan",
      email: "arpit@example.com",
      phone: "+91 98765 43210",
    });
    expect(parsed.skills).toEqual(
      expect.arrayContaining(["Python", "JavaScript", "React", "Node.js", "FastAPI", "Docker"])
    );
    expect(parsed.experience).toHaveLength(2);
    expect(parsed.projects).toHaveLength(2);
    expect(parsed.education).toHaveLength(2);
  });

  it("handles bulleted projects without merging or splitting into fake items", () => {
    const sections = splitIntoSections(`
PROJECTS
• Voice Assistant | Python, SpeechRecognition
  - Built voice recognition pipeline with 95% accuracy
  - Automated desktop tasks
• Attendance System (OpenCV, Flask)
  - Trained CNN model on student facial dataset
• Crypto Tracker
  - Integrated CoinGecko REST APIs
`);
    const projects = extractProjects(sections);
    expect(projects).toHaveLength(3);
  });

  it("does not mistake Technologies: lines inside projects for a Skills section", () => {
    const sections = splitIntoSections(`
PROJECTS
Smart Attendance System
Technologies: Python, OpenCV
• Face recognition attendance logging
Online Exam Portal
Technologies: PHP, MySQL
• Automated grading
EDUCATION
B.Tech CSE
`);
    expect(extractProjects(sections)).toHaveLength(2);
    expect(extractEducation(sections)).toHaveLength(1);
  });

  it("attaches date lines to their experience header", () => {
    const sections = splitIntoSections(`
EXPERIENCE
Software Engineer | Google
Jan 2022 - Present
- Built search APIs
Software Engineering Intern | Microsoft
Jun 2021 - Aug 2021
- Worked on Azure cloud deployment
`);
    const exp = extractExperience(sections);
    expect(exp).toHaveLength(2);
    expect(exp[0]).toContain("Google");
    expect(exp[0]).toContain("Jan 2022 - Present");
    expect(exp[1]).toContain("Microsoft");
  });

  it("throws on empty input", () => {
    expect(() => parseResumeText("   ")).toThrow();
  });
});
