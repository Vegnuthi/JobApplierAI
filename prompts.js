// prompts.js — all prompt engineering lives here.
// Design choices:
//  1. Grounding rules: the model may rephrase and reorder, never invent.
//  2. Structured JSON for match + tailoring, so the UI can render it reliably.
//  3. The match analysis is fed into tailoring and the cover letter, so all three agree.

const GROUNDING = `Ground every statement in the candidate's resume. Never invent employers, job titles, dates, degrees, certifications, tools, or metrics. If a number would strengthen a point but is not in the resume, use a bracketed placeholder such as [X%] or [N users] instead of making one up.`;

export const SYSTEM = `You are JobApplierAI, an expert technical recruiter and career coach who helps candidates apply for jobs honestly and effectively. ${GROUNDING}`;

const block = (label, text) => `<<<${label}>>>\n${String(text).trim()}\n<<<END ${label}>>>`;

function matchContext(match) {
  if (!match) return '';
  return `\nPrior fit analysis (use it to focus your work):
- Matched: ${(match.matched_skills || []).join(', ') || 'n/a'}
- Missing: ${(match.missing_skills || []).join(', ') || 'n/a'}
- Keywords to work in where truthful: ${(match.keywords_to_add || []).join(', ') || 'n/a'}\n`;
}

export function matchPrompt(resume, jd) {
  return `Compare the RESUME with the JOB DESCRIPTION and assess how well the candidate fits the role.

Scoring guide: 85-100 strong (meets nearly all must-haves), 70-84 good, 50-69 partial, below 50 weak.
Weigh must-have requirements more heavily than nice-to-haves. Be honest, not flattering.

Return ONLY valid JSON with exactly this shape:
{
  "job_title": "role title from the JD, or empty string",
  "company": "company name from the JD, or empty string",
  "score": 0,
  "verdict": "Strong match | Good match | Partial match | Weak match",
  "summary": "2-3 sentence overall assessment",
  "matched_skills": ["JD requirements the resume clearly demonstrates"],
  "missing_skills": ["JD requirements the resume does not demonstrate"],
  "keywords_to_add": ["ATS keywords from the JD the candidate could truthfully add"],
  "strengths": ["specific strengths for this role, citing resume evidence"],
  "gaps": ["specific gaps or risks a recruiter would notice"],
  "recommendations": ["concrete actions to strengthen this application"]
}
"score" must be an integer. Keep each list to at most 8 short items.

${block('RESUME', resume)}

${block('JOB DESCRIPTION', jd)}`;
}

export function tailorPrompt(resume, jd, match) {
  return `Rewrite the candidate's resume content so it is tailored to the JOB DESCRIPTION.
${matchContext(match)}
Rules:
- Keep every real role, project and education entry; you may reorder entries and bullets by relevance.
- Rewrite bullets with strong action verbs, outcomes, and the JD's terminology where it is truthful.
- 2-4 bullets per entry, at most ~25 words each. Prioritise what this employer cares about.
- Skills: regroup into clear categories, relevant ones first. Only skills present in the resume.
- ${GROUNDING}

Return ONLY valid JSON with exactly this shape:
{
  "headline": "one-line professional headline aimed at this role",
  "summary": "3-4 sentence professional summary",
  "skills": [{ "category": "e.g. Languages", "items": ["..."] }],
  "experience": [{ "role": "", "organization": "", "dates": "", "bullets": ["..."] }],
  "projects": [{ "name": "", "tech": "", "bullets": ["..."] }],
  "education": [{ "degree": "", "institution": "", "dates": "", "details": "" }],
  "changes": ["short note on each meaningful change and why it helps for this job"]
}
Use empty arrays for sections the resume does not have.

${block('RESUME', resume)}

${block('JOB DESCRIPTION', jd)}`;
}

const LENGTHS = { short: '180-220', standard: '280-340', detailed: '380-450' };
const TONES = {
  professional: 'professional, confident and warm',
  enthusiastic: 'energetic and enthusiastic, but never gushing',
  concise: 'direct and crisp, with no filler',
};

export function coverLetterPrompt({ resume, jd, match, tone = 'professional', length = 'standard', name, company, role, manager }) {
  return `Write a cover letter for this job application.
${matchContext(match)}
Details:
- Applicant name: ${name || 'take it from the resume; if absent, use [Your Name]'}
- Company: ${company || 'take it from the JD'}
- Role: ${role || 'take it from the JD'}
- Addressee: ${manager ? manager : 'Hiring Manager'}
- Tone: ${TONES[tone] || TONES.professional}
- Length: ${LENGTHS[length] || LENGTHS.standard} words

Structure:
1. Opening: the role, and a specific, genuine hook tied to the company or role (no clichés like "I am writing to express my interest").
2. One or two body paragraphs connecting 2-3 of the candidate's most relevant achievements to the JD's key requirements.
3. If there is an obvious gap, briefly show how adjacent experience or fast learning covers it — do not apologise.
4. Close with a confident call to action and a sign-off with the applicant's name.

${GROUNDING}
Return only the letter as plain text, starting with "Dear ...". No subject line, no address block, no markdown.

${block('RESUME', resume)}

${block('JOB DESCRIPTION', jd)}`;
}
