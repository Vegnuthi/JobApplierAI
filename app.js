// app.js — UI wiring, state, rendering and persistence.
import { PROVIDERS, callLLM, parseJSON, setRetryListener } from './llm.js';
import { SYSTEM, matchPrompt, tailorPrompt, coverLetterPrompt } from './prompts.js';
import { SAMPLE_RESUME, SAMPLE_JD } from './sample.js';
import * as cloud from './cloud.js';

const $ = (sel) => document.querySelector(sel);
const $$ = (sel) => [...document.querySelectorAll(sel)];

// ---------- storage (safe if localStorage is unavailable) ----------
const store = {
  get(k, d) { try { const v = localStorage.getItem('jaa.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('jaa.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
  del(k) { try { localStorage.removeItem('jaa.' + k); } catch { /* ignore */ } },
};

let settings = store.get('settings', { provider: 'gemini', models: {}, keys: {} });
const state = { match: null, tailored: null, tailoredText: '' };

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const withPlaceholders = (s) => esc(s).replace(/\[[^\]]{1,40}\]/g, (m) => `<span class="placeholder" title="Fill in a real number">${m}</span>`);
const words = (s) => (String(s).trim().match(/\S+/g) || []).length;
const arr = (v) => (Array.isArray(v) ? v.filter(Boolean) : []);

function hash(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) h = (h * 31 + str.charCodeAt(i)) | 0;
  return 'a' + (h >>> 0).toString(36);
}

function setStatus(msg, kind = '') {
  const el = $('#status');
  el.className = 'status ' + kind;
  el.innerHTML = kind === 'busy' ? `<span class="spinner"></span>${esc(msg)}` : esc(msg);
}

function getInputs() {
  const resume = $('#resume').value.trim();
  const jd = $('#jd').value.trim();
  if (words(resume) < 30) throw new Error('Add your resume first (at least a few lines).');
  if (words(jd) < 20) throw new Error('Paste the job description first.');
  return { resume, jd };
}

function config() {
  const p = settings.provider;
  const apiKey = settings.keys?.[p];
  if (!apiKey) { openSettings(); throw new Error(`Add your ${PROVIDERS[p].label} API key to get started.`); }
  return { provider: p, apiKey, model: settings.models?.[p] || '' };
}

const ask = (prompt, json) => callLLM({ ...config(), system: SYSTEM, prompt, json });

let busy = false;
async function run(label, fn) {
  if (busy) return;
  busy = true;
  $$('.actions .btn').forEach((b) => (b.disabled = true));
  setStatus(label, 'busy');
  const t0 = performance.now();
  try {
    await fn();
    setStatus(`Done in ${((performance.now() - t0) / 1000).toFixed(1)}s.`);
  } catch (err) {
    console.error(err);
    setStatus(err.message || String(err), 'error');
  } finally {
    busy = false;
    $$('.actions .btn').forEach((b) => (b.disabled = false));
  }
}

// ---------- features ----------
async function doMatch(inputs) {
  const data = parseJSON(await ask(matchPrompt(inputs.resume, inputs.jd), true));
  data.score = Math.max(0, Math.min(100, Math.round(Number(data.score) || 0)));
  state.match = data;
  if (data.company && !$('#lCompany').value) $('#lCompany').value = data.company;
  if (data.job_title && !$('#lRole').value) $('#lRole').value = data.job_title;
  renderMatch();
}

async function doTailor(inputs) {
  const data = parseJSON(await ask(tailorPrompt(inputs.resume, inputs.jd, state.match), true));
  state.tailored = data;
  renderTailored();
}

async function doLetter(inputs) {
  const text = await ask(coverLetterPrompt({
    ...inputs,
    match: state.match,
    tone: $('#lTone').value,
    length: $('#lLength').value,
    name: $('#lName').value.trim(),
    company: $('#lCompany').value.trim(),
    role: $('#lRole').value.trim(),
    manager: $('#lManager').value.trim(),
  }), false);
  $('#letterOut').value = text.replace(/```/g, '').trim();
  updateLetterCount();
  markTab('letter');
}

function action(label, tab, fn) {
  return () => run(label, async () => {
    const inputs = getInputs();
    showTab(tab);
    await fn(inputs);
    saveHistory(inputs.jd);
  });
}

// ---------- rendering ----------
function chips(items, cls) {
  const list = arr(items);
  return list.length ? `<div class="chips">${list.map((i) => `<span class="chip ${cls}">${esc(i)}</span>`).join('')}</div>` : '<span class="muted">None</span>';
}
const list = (items) => (arr(items).length ? `<ul>${arr(items).map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` : '<span class="muted">None</span>');

function renderMatch() {
  const m = state.match;
  const out = $('#matchOut');
  if (!m) { out.className = 'empty'; out.innerHTML = 'Run <b>Analyze match</b> to see your fit score.'; return; }
  const color = m.score >= 85 ? 'var(--good)' : m.score >= 70 ? 'var(--accent)' : m.score >= 50 ? 'var(--warn)' : 'var(--bad)';
  const job = [m.job_title, m.company].filter(Boolean).join(' · ');
  out.className = '';
  out.innerHTML = `
    <div class="score-wrap">
      <div class="ring" style="--p:${m.score};--c:${color}"><span>${m.score}</span></div>
      <div>
        <div class="verdict" style="color:${color}">${esc(m.verdict || '')}</div>
        ${job ? `<div class="job-line">${esc(job)}</div>` : ''}
        <p>${esc(m.summary || '')}</p>
      </div>
    </div>
    <div class="section"><h3>Matched requirements</h3>${chips(m.matched_skills, 'good')}</div>
    <div class="section"><h3>Missing requirements</h3>${chips(m.missing_skills, 'bad')}</div>
    <div class="section"><h3>ATS keywords to add (where true)</h3>${chips(m.keywords_to_add, 'info')}</div>
    <div class="grid-2">
      <div class="section"><h3>Strengths</h3>${list(m.strengths)}</div>
      <div class="section"><h3>Gaps</h3>${list(m.gaps)}</div>
    </div>
    <div class="section"><h3>Recommendations</h3>${list(m.recommendations)}</div>`;
  markTab('match');
}

function tailoredToText(t) {
  const lines = [];
  if (t.headline) lines.push(t.headline.toUpperCase(), '');
  if (t.summary) lines.push('SUMMARY', t.summary, '');
  if (arr(t.skills).length) {
    lines.push('SKILLS');
    arr(t.skills).forEach((s) => lines.push(`${s.category}: ${arr(s.items).join(', ')}`));
    lines.push('');
  }
  if (arr(t.experience).length) {
    lines.push('EXPERIENCE');
    arr(t.experience).forEach((e) => {
      lines.push([e.role, e.organization].filter(Boolean).join(' — ') + (e.dates ? ` (${e.dates})` : ''));
      arr(e.bullets).forEach((b) => lines.push(`• ${b}`));
      lines.push('');
    });
  }
  if (arr(t.projects).length) {
    lines.push('PROJECTS');
    arr(t.projects).forEach((p) => {
      lines.push(p.name + (p.tech ? ` | ${p.tech}` : ''));
      arr(p.bullets).forEach((b) => lines.push(`• ${b}`));
      lines.push('');
    });
  }
  if (arr(t.education).length) {
    lines.push('EDUCATION');
    arr(t.education).forEach((e) => {
      lines.push([e.degree, e.institution].filter(Boolean).join(' — ') + (e.dates ? ` (${e.dates})` : ''));
      if (e.details) lines.push(e.details);
    });
  }
  return lines.join('\n').trim();
}

function renderTailored() {
  const t = state.tailored;
  const out = $('#resumeOut');
  if (!t) return;
  state.tailoredText = tailoredToText(t);
  const bullets = (b) => (arr(b).length ? `<ul>${arr(b).map((x) => `<li>${withPlaceholders(x)}</li>`).join('')}</ul>` : '');
  out.className = 'resume-doc';
  out.innerHTML = `
    ${t.headline ? `<div class="headline">${esc(t.headline)}</div>` : ''}
    ${t.summary ? `<p>${withPlaceholders(t.summary)}</p>` : ''}
    ${arr(t.skills).length ? `<div class="section"><h3>Skills</h3>${arr(t.skills).map((s) => `<div><b>${esc(s.category)}:</b> ${esc(arr(s.items).join(', '))}</div>`).join('')}</div>` : ''}
    ${arr(t.experience).length ? `<div class="section"><h3>Experience</h3>${arr(t.experience).map((e) => `
      <div class="entry"><div class="entry-head">${esc([e.role, e.organization].filter(Boolean).join(' — '))}<span>${esc(e.dates || '')}</span></div>${bullets(e.bullets)}</div>`).join('')}</div>` : ''}
    ${arr(t.projects).length ? `<div class="section"><h3>Projects</h3>${arr(t.projects).map((p) => `
      <div class="entry"><div class="entry-head">${esc(p.name)}</div>${p.tech ? `<div class="sub">${esc(p.tech)}</div>` : ''}${bullets(p.bullets)}</div>`).join('')}</div>` : ''}
    ${arr(t.education).length ? `<div class="section"><h3>Education</h3>${arr(t.education).map((e) => `
      <div class="entry"><div class="entry-head">${esc([e.degree, e.institution].filter(Boolean).join(' — '))}<span>${esc(e.dates || '')}</span></div>${e.details ? `<div class="sub">${esc(e.details)}</div>` : ''}</div>`).join('')}</div>` : ''}
    ${arr(t.changes).length ? `<div class="changes"><h3 style="font-size:13px;margin-bottom:6px">What changed & why</h3>${list(t.changes)}</div>` : ''}
    ${/\[[^\]]{1,40}\]/.test(state.tailoredText) ? '<p class="muted" style="font-size:13px">Highlighted <span class="placeholder">[placeholders]</span> mark spots where a real number would help — fill them in or delete them.</p>' : ''}`;
  markTab('resume');
}

function updateLetterCount() {
  const n = words($('#letterOut').value);
  $('#letterCount').textContent = n ? `${n} words` : '';
}

// ---------- tabs ----------
function showTab(name) {
  $$('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
  $$('.panel').forEach((p) => p.classList.toggle('active', p.id === 'panel-' + name));
}
function markTab(name) {
  const tab = $(`.tab[data-tab="${name}"]`);
  if (tab && !tab.querySelector('.dot')) tab.insertAdjacentHTML('beforeend', '<span class="dot"></span>');
}
function clearResults() {
  state.match = null; state.tailored = null; state.tailoredText = '';
  $('#matchOut').className = 'empty';
  $('#matchOut').innerHTML = 'Run <b>Analyze match</b> to see your fit score, matched and missing skills, and what to improve.';
  $('#resumeOut').className = 'empty';
  $('#resumeOut').innerHTML = 'Run <b>Tailor resume</b> to rewrite your summary, skills and bullets for this job.';
  $('#letterOut').value = '';
  ['lCompany', 'lRole', 'lManager'].forEach((id) => ($('#' + id).value = ''));
  $$('.tab .dot').forEach((d) => d.remove());
  updateLetterCount();
}

// ---------- copy / download ----------
function outputText(kind) {
  return kind === 'resume' ? state.tailoredText : $('#letterOut').value.trim();
}
async function copy(kind, btn) {
  const text = outputText(kind);
  if (!text) return setStatus('Nothing to copy yet.', 'error');
  try { await navigator.clipboard.writeText(text); }
  catch {
    const ta = Object.assign(document.createElement('textarea'), { value: text });
    document.body.append(ta); ta.select(); document.execCommand('copy'); ta.remove();
  }
  const old = btn.textContent; btn.textContent = 'Copied ✓'; setTimeout(() => (btn.textContent = old), 1400);
}
function download(kind) {
  const text = outputText(kind);
  if (!text) return setStatus('Nothing to download yet.', 'error');
  const slug = ($('#lCompany').value || 'job').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const a = Object.assign(document.createElement('a'), {
    href: URL.createObjectURL(new Blob([text], { type: 'text/plain' })),
    download: `${kind === 'resume' ? 'tailored-resume' : 'cover-letter'}-${slug}.txt`,
  });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------- resume file upload ----------
const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.0.379/build/';
async function readResumeFile(file) {
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) {
    const pdfjs = await import(PDFJS + 'pdf.min.mjs');
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.mjs';
    const doc = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(content.items.map((it) => it.str + (it.hasEOL ? '\n' : ' ')).join(''));
    }
    const text = pages.join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    if (!text) throw new Error('No text found in that PDF (it may be a scanned image). Paste the text instead.');
    return text;
  }
  return (await file.text()).trim();
}

// ---------- cloud sync (optional login) ----------
let user = null;

function setSync(kind, text) {
  const el = $('#syncState');
  el.className = 'sync ' + kind;
  el.textContent = text;
}
async function sync(promiseFn) {
  if (!user) return;
  setSync('busy', '⟳ Saving…');
  try { await promiseFn(); setSync('', '☁ Synced'); }
  catch (err) { console.error(err); setSync('err', '⚠ Sync failed'); }
}
let resumeTimer;
function syncResumeSoon() {
  if (!user) return;
  clearTimeout(resumeTimer);
  setSync('busy', '⟳ Saving…');
  resumeTimer = setTimeout(() => sync(() => cloud.saveProfile({ resume: $('#resume').value })), 1200);
}

async function onUserChange(u) {
  user = u;
  $('#authBtn').hidden = !!u;
  $('#userBox').hidden = !u;
  if (!u) return;
  $('#userEmail').textContent = u.email;
  $('#userAvatar').textContent = (u.email || '?')[0].toUpperCase();
  await sync(async () => {
    // Resume: the cloud copy fills an empty box; otherwise this device's text is pushed up.
    const profile = await cloud.loadProfile();
    if (!$('#resume').value.trim() && profile.resume) {
      $('#resume').value = profile.resume; updateCounts(); persistResume();
    } else if ($('#resume').value.trim() && $('#resume').value !== profile.resume) {
      await cloud.saveProfile({ resume: $('#resume').value });
    }
    // History: merge both sides, upload anything the cloud doesn't have yet.
    const remote = await cloud.loadApplications();
    const remoteIds = new Set(remote.map((r) => r.id));
    const localOnly = store.get('history', []).filter((h) => !remoteIds.has(h.id));
    await Promise.all(localOnly.map((h) => cloud.saveApplication(h)));
    const merged = [...remote, ...localOnly].sort((a, b) => b.date - a.date);
    store.set('history', merged.slice(0, 15));
    renderHistory();
  });
}

function openAuth(mode = 'signin') {
  const dlg = $('#authDialog');
  dlg.dataset.mode = mode;
  const signup = mode === 'signup';
  const recovery = mode === 'recovery';
  $('#authTitle').textContent = recovery ? 'Set a new password' : signup ? 'Create your account' : 'Sign in';
  $('#authSubmit').textContent = recovery ? 'Save new password' : signup ? 'Create account' : 'Sign in';
  $('#authToggle').textContent = signup ? 'Have an account? Sign in' : 'New here? Create an account';
  $('#authPassword').autocomplete = signup || recovery ? 'new-password' : 'current-password';
  $('#authPassword').placeholder = recovery ? 'New password (at least 6 characters)' : 'At least 6 characters';
  $('#authEmailRow').hidden = recovery;
  $('#authEmail').required = !recovery;
  $('#authLinks').hidden = recovery;
  $('#authForgot').hidden = signup;
  $('#authMsg').textContent = '';
  if (!dlg.open) dlg.showModal();
  (recovery ? $('#authPassword') : $('#authEmail')).focus();
}

function openAuthKeepMsg(mode) {
  const keep = { cls: $('#authMsg').className, text: $('#authMsg').textContent };
  openAuth(mode);
  $('#authMsg').className = keep.cls; $('#authMsg').textContent = keep.text;
}

function initAuthUI() {
  $('#authBtn').addEventListener('click', () => openAuth('signin'));
  $('#authCancel').addEventListener('click', () => $('#authDialog').close());
  $('#authToggle').addEventListener('click', (e) => {
    e.preventDefault();
    openAuth($('#authDialog').dataset.mode === 'signup' ? 'signin' : 'signup');
  });
  $('#authForgot').addEventListener('click', async (e) => {
    e.preventDefault();
    const email = $('#authEmail').value.trim();
    const msg = $('#authMsg');
    if (!email) { msg.className = 'small-text err'; msg.textContent = 'Type your email above first.'; return; }
    try {
      await cloud.resetPassword(email);
      msg.className = 'small-text ok'; msg.textContent = 'If that account exists, a reset link is on its way — check your inbox and spam.';
    } catch (err) { msg.className = 'small-text err'; msg.textContent = cloud.authErrorMessage(err); }
  });
  $('#authForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const mode = $('#authDialog').dataset.mode;
    const signup = mode === 'signup';
    const email = $('#authEmail').value.trim();
    const pw = $('#authPassword').value;
    const msg = $('#authMsg');
    const btn = $('#authSubmit');
    btn.disabled = true; msg.className = 'small-text muted';
    msg.textContent = mode === 'recovery' ? 'Saving…' : signup ? 'Creating account…' : 'Signing in…';
    try {
      if (mode === 'recovery') {
        await cloud.updatePassword(pw);
        $('#authPassword').value = '';
        $('#authDialog').close();
        window.history.replaceState(null, '', location.pathname); // drop the reset token from the URL
        setStatus('Password updated — you are signed in.');
        return;
      }
      const result = await (signup ? cloud.signUp(email, pw) : cloud.signIn(email, pw));
      $('#authPassword').value = '';
      if (result.needsConfirmation) {
        msg.className = 'small-text ok';
        msg.textContent = `Almost done! We sent a confirmation link to ${email}. Click it, then sign in.`;
        openAuthKeepMsg('signin');
        return;
      }
      $('#authDialog').close();
      setStatus(signup ? 'Account created — your resume and applications now sync.' : 'Signed in — your data is synced.');
    } catch (err) {
      msg.className = 'small-text err'; msg.textContent = cloud.authErrorMessage(err);
    } finally { btn.disabled = false; }
  });
  $('#signOutBtn').addEventListener('click', async () => {
    await cloud.signOut();
    // Don't leave the account's data behind on a shared computer.
    store.del('history'); store.del('resume'); store.set('rememberResume', false);
    $('#rememberResume').checked = false; $('#resume').value = '';
    clearResults(); updateCounts(); renderHistory();
    setStatus('Signed out. Your data is safe in your account.');
  });
}

// ---------- history ----------
function saveHistory(jd) {
  const id = hash(jd);
  const history = store.get('history', []).filter((h) => h.id !== id);
  const entry = {
    id, date: Date.now(), jd,
    company: $('#lCompany').value || state.match?.company || '',
    role: $('#lRole').value || state.match?.job_title || '',
    match: state.match, tailored: state.tailored, letter: $('#letterOut').value,
  };
  history.unshift(entry);
  store.set('history', history.slice(0, 15));
  renderHistory();
  sync(() => Promise.all([cloud.saveApplication(entry), cloud.saveProfile({ resume: $('#resume').value })]));
}
function renderHistory() {
  const history = store.get('history', []);
  const ul = $('#historyList');
  if (!history.length) { ul.innerHTML = '<li class="muted" style="cursor:default">Your analysed jobs will appear here.</li>'; return; }
  ul.innerHTML = history.map((h) => `
    <li data-id="${h.id}">
      <span class="h-score">${h.match ? h.match.score : '–'}</span>
      <div class="h-main">
        <div class="h-title">${esc(h.role || 'Untitled role')}${h.company ? ' · ' + esc(h.company) : ''}</div>
        <div class="h-date">${new Date(h.date).toLocaleString()}</div>
      </div>
      <button class="h-del" data-del="${h.id}" title="Remove">×</button>
    </li>`).join('');
}
function loadHistory(id) {
  const h = store.get('history', []).find((x) => x.id === id);
  if (!h) return;
  clearResults();
  $('#jd').value = h.jd; updateCounts();
  $('#lCompany').value = h.company || ''; $('#lRole').value = h.role || '';
  state.match = h.match; state.tailored = h.tailored;
  if (h.match) renderMatch();
  if (h.tailored) renderTailored();
  if (h.letter) { $('#letterOut').value = h.letter; updateLetterCount(); markTab('letter'); }
  showTab(h.match ? 'match' : h.tailored ? 'resume' : 'letter');
  setStatus('Loaded a saved application.');
}

// ---------- settings ----------
function updateBadge() {
  const p = settings.provider;
  const badge = $('#providerBadge');
  const hasKey = !!settings.keys?.[p];
  badge.textContent = hasKey ? `${PROVIDERS[p].label.split(' (')[0]} · ${settings.models?.[p] || PROVIDERS[p].defaultModel}` : 'No API key set';
  badge.classList.toggle('warn', !hasKey);
  $('#keyBanner').hidden = hasKey;
}
function fillSettingsForm(p) {
  $('#provider').value = p;
  $('#apiKey').value = settings.keys?.[p] || '';
  $('#model').value = settings.models?.[p] || '';
  $('#model').placeholder = `Default: ${PROVIDERS[p].defaultModel}`;
  $('#keyLink').href = PROVIDERS[p].keyUrl;
  $('#testResult').textContent = '';
}
function readSettingsForm() {
  const p = $('#provider').value;
  return {
    provider: p,
    keys: { ...settings.keys, [p]: $('#apiKey').value.trim() },
    models: { ...settings.models, [p]: $('#model').value.trim() },
  };
}
function openSettings() { fillSettingsForm(settings.provider); $('#settings').showModal(); }

// ---------- counts & persistence ----------
function updateCounts() {
  $('#resumeCount').textContent = `${words($('#resume').value)} words`;
  $('#jdCount').textContent = `${words($('#jd').value)} words`;
}
function persistResume() {
  if ($('#rememberResume').checked) store.set('resume', $('#resume').value);
}

// ---------- init ----------
function init() {
  setRetryListener((n, max) => setStatus(`AI provider is busy — retrying automatically (${n}/${max})…`, 'busy'));
  $('#provider').innerHTML = Object.entries(PROVIDERS).map(([k, v]) => `<option value="${k}">${v.label}</option>`).join('');

  if (store.get('rememberResume', false)) {
    $('#rememberResume').checked = true;
    $('#resume').value = store.get('resume', '');
  }
  $('#jd').value = store.get('jdDraft', '');
  updateCounts(); updateBadge(); renderHistory();

  $('#resume').addEventListener('input', () => { updateCounts(); persistResume(); syncResumeSoon(); });
  let lastJd = $('#jd').value;
  $('#jd').addEventListener('input', () => {
    updateCounts(); store.set('jdDraft', $('#jd').value);
    // A substantially different JD means old results no longer apply.
    if (state.match && Math.abs(words($('#jd').value) - words(lastJd)) > 40) clearResults();
    lastJd = $('#jd').value;
  });
  $('#rememberResume').addEventListener('change', (e) => {
    store.set('rememberResume', e.target.checked);
    e.target.checked ? persistResume() : store.del('resume');
  });

  $('#resumeFile').addEventListener('change', async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    setStatus(`Reading ${file.name}…`, 'busy');
    try {
      $('#resume').value = await readResumeFile(file);
      updateCounts(); persistResume(); syncResumeSoon();
      setStatus(`Loaded ${file.name}. Check the text looks right.`);
    } catch (err) { setStatus(err.message, 'error'); }
    e.target.value = '';
  });

  $('#sampleBtn').addEventListener('click', () => {
    $('#resume').value = SAMPLE_RESUME; $('#jd').value = SAMPLE_JD;
    clearResults(); updateCounts(); store.set('jdDraft', SAMPLE_JD); persistResume(); syncResumeSoon();
    setStatus('Sample resume and job loaded — click "Run everything".');
  });
  $('#clearJdBtn').addEventListener('click', () => { $('#jd').value = ''; store.del('jdDraft'); clearResults(); updateCounts(); });

  $('#matchBtn').addEventListener('click', action('Analyzing your fit…', 'match', doMatch));
  $('#tailorBtn').addEventListener('click', action('Tailoring your resume…', 'resume', doTailor));
  $('#letterBtn').addEventListener('click', action('Writing your cover letter…', 'letter', doLetter));
  $('#runAllBtn').addEventListener('click', action('Analyzing fit, then tailoring resume and cover letter…', 'match', async (inputs) => {
    await doMatch(inputs);
    setStatus('Fit analysed — tailoring resume and writing cover letter…', 'busy');
    await Promise.all([doTailor(inputs), doLetter(inputs)]);
  }));

  $$('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  $$('[data-copy]').forEach((b) => b.addEventListener('click', () => copy(b.dataset.copy, b)));
  $$('[data-download]').forEach((b) => b.addEventListener('click', () => download(b.dataset.download)));
  $('#letterOut').addEventListener('input', updateLetterCount);

  $('#historyList').addEventListener('click', (e) => {
    const del = e.target.closest('[data-del]');
    if (del) {
      const id = del.dataset.del;
      store.set('history', store.get('history', []).filter((h) => h.id !== id));
      sync(() => cloud.deleteApplication(id));
      return renderHistory();
    }
    const li = e.target.closest('li[data-id]');
    if (li) loadHistory(li.dataset.id);
  });
  $('#clearHistoryBtn').addEventListener('click', () => {
    if (user && !confirm('Delete all saved applications from your account too?')) return;
    store.del('history'); renderHistory();
    sync(() => cloud.deleteAllApplications());
  });

  $('#settingsBtn').addEventListener('click', openSettings);
  $('#bannerSetup').addEventListener('click', openSettings);
  $('#provider').addEventListener('change', (e) => fillSettingsForm(e.target.value));
  $('#saveSettings').addEventListener('click', () => {
    settings = readSettingsForm();
    store.set('settings', settings); updateBadge();
    setStatus('Settings saved.');
  });
  $('#testBtn').addEventListener('click', async () => {
    const s = readSettingsForm();
    const out = $('#testResult');
    out.className = 'small-text muted'; out.textContent = 'Testing…';
    try {
      const reply = await callLLM({
        provider: s.provider, apiKey: s.keys[s.provider], model: s.models[s.provider],
        system: 'You are a connection test.', prompt: 'Reply with exactly: OK',
      });
      out.className = 'small-text ok'; out.textContent = `✓ Connected. Model replied: "${reply.trim().slice(0, 40)}"`;
    } catch (err) {
      out.className = 'small-text err'; out.textContent = '✗ ' + err.message;
    }
  });

  if (cloud.cloudEnabled()) {
    initAuthUI();
    $('#authBtn').hidden = false;
    cloud.initCloud(onUserChange, () => openAuth('recovery')).catch((err) => {
      console.error(err);
      $('#authBtn').hidden = true;
      setStatus('Login is unavailable right now — everything else still works.', 'error');
    });
  }

  if (!settings.keys?.[settings.provider]) setStatus('Start by adding an API key in ⚙ Settings (Gemini has a free tier), then click "Load sample".');
}

init();
