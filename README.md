# JobApplierAI — LLM-Powered Job Application Assistant

A web tool that uses an LLM API to **score how well your resume matches a job description**, **tailor your resume to that job**, and **write a cover letter**, all from one screen.

Built with **vanilla JavaScript (ES modules), HTML and CSS**. There is no framework and no build step. It works with **Google Gemini** (free tier), **OpenAI** or **Anthropic Claude**.

![screenshot](docs/screenshot.png)

## Features

| Feature | What it does |
|---|---|
| **Match analysis** | Gives a 0–100 fit score with a verdict, lists matched and missing requirements, suggests ATS keywords to add, and covers strengths, gaps and recommendations |
| **Resume tailoring** | Rewrites your headline, summary, skills and bullets in the job's language and orders them by relevance. It **never invents experience**. Where a number would help, it adds a highlighted `[X%]` placeholder instead of making one up |
| **Cover letter** | Writes a letter in your choice of tone (professional, enthusiastic or concise) and length. Company and role are filled in from the job description, and you can edit the letter in place |
| **Run everything** | Runs the match first, then tailors the resume and writes the letter **in parallel**, using the match results to guide both |
| **Resume upload** | Reads a PDF in the browser (pdf.js) or a .txt file |
| **Application history** | Saves your last 15 jobs with their results in localStorage. Click one to reload it |
| **Multi-provider** | One adapter layer covers 3 LLM APIs. You can change the model per provider and test the connection from Settings |
| **Export** | Copy to clipboard or download as `.txt` |

## How it works

```
index.html ── UI layout
app.js     ── state, event handling, rendering, history (localStorage)
prompts.js ── prompt engineering: grounding rules + JSON schemas
llm.js     ── provider adapter: Gemini / OpenAI / Claude → plain text; JSON parsing
sample.js  ── fictional resume + JD for a one-click demo
styles.css ── responsive styling
```

1. **Prompt layer (`prompts.js`)**: every prompt shares a *grounding rule*: the model can rephrase and reorder, but it must not invent employers, dates, tools or metrics. Match analysis and tailoring ask for **strict JSON schemas**, so the UI can render them reliably.
2. **Chained context**: the output of the match analysis (matched and missing skills, keywords) goes into the tailoring and cover-letter prompts, so all three outputs agree.
3. **Provider adapter (`llm.js`)**: `callLLM({ provider, apiKey, model, system, prompt, json })` hides the differences between the APIs. It turns on Gemini's `responseMimeType` and OpenAI's `json_object` mode, and gives readable messages for 401/404/429 errors.
4. **Robust parsing**: `parseJSON()` strips ```` ``` ```` fences and pulls the JSON object out of any extra text around it.

## Run locally

ES modules need an HTTP server, so opening the file directly with `file://` won't work:

```bash
cd JobApplierAI
python -m http.server 8000      # or: npx serve .
# open http://localhost:8000
```

Then click **⚙ Settings**, pick a provider, paste your API key, click **Test connection**, then **Load sample → Run everything**.

| Provider | Get a key | Default model |
|---|---|---|
| Google Gemini (free tier) | https://aistudio.google.com/apikey | `gemini-flash-latest` |
| OpenAI | https://platform.openai.com/api-keys | `gpt-4o-mini` |
| Anthropic | https://console.anthropic.com/settings/keys | `claude-sonnet-5-5` |

Model names change over time. If you get a 404, type a current model name into the Model field in Settings.

## Deploy (free)

It's a static site, so any static host works:

- **GitHub Pages**: push to a repo → Settings → Pages → Deploy from branch `main` / root.
- **Netlify / Vercel**: import the repo. Leave the build command empty and set the output directory to `/`.

## Security note

This is a **bring-your-own-key** app. Your API key and resume are stored only in your browser's localStorage and are sent only to the provider you pick. A public multi-user version should send requests through a small backend (for example a serverless function) that holds the key server-side and adds rate limiting. That's the first item on the roadmap.

## Roadmap

- [ ] Serverless proxy (Vercel/Netlify function) so the key is never exposed in the browser
- [ ] Export the tailored resume as PDF/DOCX
- [ ] Streaming responses
- [ ] Interview-prep questions generated from the JD and the identified gaps
- [ ] Chrome extension: capture a JD from LinkedIn/Naukri in one click
