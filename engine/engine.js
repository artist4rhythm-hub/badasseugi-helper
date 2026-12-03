#!/usr/bin/env node
// 받아쓰기 도우미 엔진 — 이 컴퓨터에서 다운로드·음원 추출·받아쓰기를 처리합니다.
// Node 18 이상 내장 기능만 사용 (추가 설치 없음)
'use strict';
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawn } = require('child_process');

const VERSION = '0.1.2';
const PORT = 41730;
const IS_WIN = process.platform === 'win32';
const IS_MAC = process.platform === 'darwin';
const HOME = process.env.BD_HOME || (IS_WIN ? path.join(process.env.LOCALAPPDATA || os.homedir(), 'Badasseugi') : path.join(os.homedir(), '.badasseugi'));
const BIN = path.join(HOME, 'bin');
const MODELS = path.join(HOME, 'models');
const WORK = path.join(HOME, 'work');
const OUT = process.env.BD_OUT || path.join(os.homedir(), 'Downloads', '받아쓰기도우미');
const CFG_FILE = path.join(HOME, 'config.json');
const KEY_FILE = path.join(HOME, '.k');
const JOBS_FILE = path.join(HOME, 'jobs.json');
const SITE_FILE = path.join(HOME, 'site.json');
const MODEL_NAME = 'ggml-large-v3-turbo.bin';
const MODEL_URL = 'https://huggingface.co/ggerganov/whisper.cpp/resolve/main/' + MODEL_NAME;
const CHUNK_SEC = 1200;
for (const d of [HOME, BIN, MODELS, WORK, OUT]) fs.mkdirSync(d, { recursive: true });

const log = (...a) => { const line = new Date().toISOString() + ' ' + a.join(' ') + '\n'; process.stdout.write(line); fs.appendFile(path.join(HOME, 'engine.log'), line, () => {}); };
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const SITE = readJSON(SITE_FILE, {});
const ORIGINS = new Set([SITE.origin || 'https://artist4rhythm-hub.github.io']);

// ---------- 키 보관 (이 컴퓨터 전용 암호화) ----------
function secret() {
  if (!fs.existsSync(KEY_FILE)) fs.writeFileSync(KEY_FILE, crypto.randomBytes(32), { mode: 0o600 });
  return fs.readFileSync(KEY_FILE);
}
function enc(text) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', secret(), iv); const b = Buffer.concat([c.update(text, 'utf8'), c.final()]); return [iv, c.getAuthTag(), b].map((x) => x.toString('base64')).join('.'); }
function dec(s) { try { const [iv, tag, b] = s.split('.').map((x) => Buffer.from(x, 'base64')); const d = crypto.createDecipheriv('aes-256-gcm', secret(), iv); d.setAuthTag(tag); return Buffer.concat([d.update(b), d.final()]).toString('utf8'); } catch { return ''; } }
let CFG = readJSON(CFG_FILE, {});
if (!CFG.deviceId) CFG.deviceId = 'd' + crypto.createHash('sha1').update(os.hostname() + os.homedir() + crypto.randomBytes(4).toString('hex')).digest('hex').slice(0, 16);
const saveCfg = () => fs.writeFileSync(CFG_FILE, JSON.stringify(CFG, null, 1), { mode: 0o600 });
saveCfg();
const getKey = (p) => (CFG.keys && CFG.keys[p] ? dec(CFG.keys[p]) : '');
const setKey = (p, k) => { CFG.keys = CFG.keys || {}; CFG.keys[p] = enc(k); saveCfg(); };

// ---------- 도구 찾기 ----------
function which(names) {
  const exts = IS_WIN ? ['.exe', '.cmd', ''] : [''];
  const dirs = [BIN, ...(process.env.PATH || '').split(path.delimiter), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const n of names) for (const d of dirs) for (const e of exts) { const p = path.join(d, n + e); try { if (fs.statSync(p).isFile()) return p; } catch {} }
  return '';
}
const T = {};
function findTools() {
  T.ytdlp = which(IS_MAC ? ['yt-dlp_macos', 'yt-dlp'] : ['yt-dlp']);
  T.ffmpeg = which(['ffmpeg']); T.ffprobe = which(['ffprobe']);
  T.deno = which(['deno']);
  T.whisper = which(['whisper-cli', 'whisper-cpp', 'main']);
  T.model = fs.existsSync(path.join(MODELS, MODEL_NAME)) ? path.join(MODELS, MODEL_NAME) : '';
}
findTools();

function run(cmd, args, { onLine, cwd, job } = {}) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args, { cwd, windowsHide: true });
    if (job) job._proc = p;
    let out = '', err = '', buf = '';
    const feed = (d, isErr) => {
      const s = d.toString(); if (isErr) err = (err + s).slice(-8000); else out = (out + s).slice(-200000);
      buf += s; const parts = buf.split(/\r|\n/); buf = parts.pop(); parts.forEach((l) => l && onLine && onLine(l));
    };
    p.stdout.on('data', (d) => feed(d, false)); p.stderr.on('data', (d) => feed(d, true));
    p.on('error', reject);
    p.on('close', (code) => { if (job) job._proc = null; code === 0 ? resolve({ out, err }) : reject(new Error(lastErr(err || out) || ('종료 코드 ' + code))); });
  });
}
function lastErr(s) { const l = s.split(/\n/).map((x) => x.trim()).filter((x) => /error|오류|ERROR/i.test(x)); return (l.pop() || s.trim().split('\n').pop() || '').slice(0, 300); }

// ---------- 로그인 확인 (Firebase 토큰으로 내 승인 상태 확인) ----------
const authCache = new Map();
function b64json(s) { return JSON.parse(Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); }
async function verify(req) {
  const h = req.headers.authorization || ''; const token = h.startsWith('Bearer ') ? h.slice(7) : '';
  if (!token) throw httpErr(401, '로그인이 필요해요.');
  const c = authCache.get(token); if (c && c.until > Date.now()) return c.user;
  let payload; try { payload = b64json(token.split('.')[1]); } catch { throw httpErr(401, '로그인 정보가 올바르지 않아요.'); }
  if (!SITE.projectId || payload.aud !== SITE.projectId) throw httpErr(401, '다른 프로젝트의 로그인이에요.');
  if ((payload.exp || 0) * 1000 < Date.now()) throw httpErr(401, '로그인이 만료됐어요. 새로고침해 주세요.');
  const r = await fetch(`https://firestore.googleapis.com/v1/projects/${SITE.projectId}/databases/(default)/documents/users/${payload.user_id}`, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) throw httpErr(403, '계정을 확인할 수 없어요 (' + r.status + ').');
  const d = await r.json();
  if (d.fields?.status?.stringValue !== 'approved') throw httpErr(403, '관리자 승인 후 쓸 수 있어요.');
  const user = { uid: payload.user_id, email: payload.email };
  authCache.set(token, { user, until: Date.now() + 5 * 60 * 1000 });
  return user;
}
function httpErr(code, msg) { const e = new Error(msg); e.code = code; return e; }

// ---------- 작업 목록 ----------
const JOBS = new Map(readJSON(JOBS_FILE, []).map((j) => [j.id, Object.assign(j, j.state === 'running' || j.state === 'queued' ? { state: 'error', error: '엔진이 다시 시작되어 중단됐어요' } : {})]));
const pub = (j) => { const o = {}; for (const k of Object.keys(j)) if (!k.startsWith('_') && k !== 'text' && k !== 'srt') o[k] = j[k]; return o; };
let saveT; function saveJobs() { clearTimeout(saveT); saveT = setTimeout(() => { const arr = [...JOBS.values()].sort((a, b) => b.createdAt - a.createdAt).slice(0, 60).map((j) => { const o = {}; for (const k of Object.keys(j)) if (!k.startsWith('_')) o[k] = j[k]; return o; }); fs.writeFile(JOBS_FILE, JSON.stringify(arr), () => {}); }, 400); }
function newJob(o) { const j = Object.assign({ id: Date.now().toString(36) + crypto.randomBytes(2).toString('hex'), state: 'queued', progress: 0, stepLabel: '대기', createdAt: Date.now(), files: [] }, o); JOBS.set(j.id, j); saveJobs(); pump(); return j; }
const upd = (j, o) => { Object.assign(j, o); saveJobs(); };
let busy = false;
async function pump() {
  if (busy) return; const j = [...JOBS.values()].filter((x) => x.state === 'queued').sort((a, b) => a.createdAt - b.createdAt)[0]; if (!j) return;
  busy = true;
  try { upd(j, { state: 'running', startedAt: Date.now() }); await (j.mode === 'model' ? doModel(j) : doJob(j)); if (j.state === 'running') upd(j, { state: 'done', progress: 100, stepLabel: '완료', doneAt: Date.now() }); }
  catch (e) { if (j.state !== 'canceled') upd(j, { state: 'error', error: friendly(e.message) }); log('job error', j.id, e.message); }
  finally { busy = false; fs.rm(path.join(WORK, j.id), { recursive: true, force: true }, () => {}); setImmediate(pump); }
}
function friendly(m) {
  if (/Sign in to confirm|bot/i.test(m)) return '유튜브가 확인을 요구해요. 잠시 뒤 다시 하거나 [연결]에서 유튜브 도구를 업데이트해 주세요. (' + m.slice(0, 80) + ')';
  if (/HTTP Error 403/i.test(m)) return '유튜브가 다운로드를 막았어요(403). [연결] → 유튜브 도구 업데이트 후 다시 해 보세요.';
  if (/Private video|members-only|This video is available to this channel/i.test(m)) return '비공개·멤버십 영상이라 받을 수 없어요.';
  if (/HTTP Error 429|Too Many Requests/i.test(m)) return '유튜브가 잠시 요청을 막았어요(429). 10~30분 뒤 "다시 받기"를 눌러 주세요.';
  if (/변환 서비스 오류 429|rate limit/i.test(m)) return '변환 서비스 무료 한도에 걸렸어요. 잠시 뒤 다시 하거나 다른 변환 방식을 고르세요.';
  return m.slice(0, 300);
}
const safe = (s) => String(s || 'audio').replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'audio';

async function doJob(j) {
  const dir = path.join(WORK, j.id); await fsp.mkdir(dir, { recursive: true });
  let media = j.source || '';
  if (j.url) {
    if (!T.ytdlp) throw new Error('yt-dlp가 설치되어 있지 않아요. [연결]의 설치 명령을 다시 실행해 주세요.');
    const args = ['--no-playlist', '--newline', '--progress', '--no-simulate', '-P', dir, '-o', '%(title).120B [%(id)s].%(ext)s',
      '--print', 'video:@@TITLE=%(title)s', '--print', 'video:@@DUR=%(duration)s', '--no-mtime'];
    if (T.ffmpeg) args.push('--ffmpeg-location', path.dirname(T.ffmpeg));
    if (T.deno) args.push('--js-runtimes', 'deno:' + T.deno);
    const sl = j.lang && j.lang !== 'auto' ? j.lang : 'ko';
    if (j.mode === 'video') args.push('-f', 'bv*[height<=1080]+ba/b[height<=1080]/b', '--merge-output-format', 'mp4');
    else if (j.mode === 'subs') args.push('--skip-download', '--write-subs', '--write-auto-subs', '--sub-langs', `${sl}.*,${sl},en.*`, '--sub-format', 'vtt/best');
    else args.push('-x', '--audio-format', 'mp3', '--audio-quality', '0');
    args.push(j.url);
    const span = j.mode === 'audio_text' ? 55 : 98;
    upd(j, { stepLabel: '다운로드' });
    await run(T.ytdlp, args, { job: j, onLine: (l) => {
      if (l.startsWith('@@TITLE=')) upd(j, { title: l.slice(8) });
      else if (l.startsWith('@@DUR=')) { const n = parseFloat(l.slice(6)); if (n) upd(j, { durationSec: n }); }
      else { const m = l.match(/\[download\]\s+([\d.]+)%/); if (m) upd(j, { progress: Math.min(span, parseFloat(m[1]) * span / 100) }); }
    } });
    const files = (await fsp.readdir(dir)).filter((f) => !f.endsWith('.part') && !f.startsWith('chunk_'));
    if (!files.length) throw new Error(j.mode === 'subs' ? '이 영상에는 받을 수 있는 자막이 없어요. "음원+텍스트"로 해 보세요.' : '받은 파일이 없어요.');
    if (j.mode === 'subs') {
      const vtt = files.find((f) => f.endsWith('.vtt')) || files[0];
      const segs = parseVtt(await fsp.readFile(path.join(dir, vtt), 'utf8'));
      await finishText(j, segs, path.join(dir, vtt), 'youtube');
      await moveOut(j, dir, files);
      return;
    }
    const main = files.find((f) => /\.(mp3|m4a|mp4|webm|mkv|opus)$/i.test(f)) || files[0];
    const moved = await moveOut(j, dir, files);
    media = moved[main];
    if (j.mode !== 'audio_text') return;
  }
  // 받아쓰기
  if (!T.ffmpeg) throw new Error('ffmpeg가 없어요. 설치 명령을 다시 실행해 주세요.');
  if (!j.durationSec) upd(j, { durationSec: await probe(media) });
  if (!j.title) upd(j, { title: path.basename(media).replace(/\.[^.]+$/, '') });
  const prov = j.provider || CFG.defaultProvider || 'groq';
  upd(j, { provider: prov });
  const base = j.url ? 55 : 5;
  let segs;
  if (prov === 'local') segs = await transcribeLocal(j, media, dir, base);
  else segs = await transcribeCloud(j, media, dir, base, prov);
  await finishText(j, segs, media, prov);
}
// 재생목록 → 영상 주소 목록 (최대 200개)
async function listPlaylist(url) {
  const args = ['--flat-playlist', '--yes-playlist', '--playlist-end', '200', '--print', '%(url)s\t%(title)s'];
  if (T.deno) args.push('--js-runtimes', 'deno:' + T.deno);
  const r = await run(T.ytdlp, args.concat([url]));
  return r.out.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [u, ...t] = l.split('\t'); return { url: /^https?:/.test(u) ? u : 'https://www.youtube.com/watch?v=' + u, title: t.join('\t') }; }).filter((e) => e.url);
}
async function moveOut(j, dir, files) {
  const moved = [];
  const map = {};
  for (const f of files) { let dest = path.join(OUT, f); if (fs.existsSync(dest)) dest = path.join(OUT, f.replace(/(\.[^.]+)$/, ` (${j.id.slice(-4)})$1`)); await fsp.rename(path.join(dir, f), dest).catch(async () => { await fsp.copyFile(path.join(dir, f), dest); }); moved.push(dest); map[f] = dest; }
  upd(j, { files: j.files.concat(moved) });
  return map;
}
async function probe(f) { if (!T.ffprobe) return 0; try { const r = await run(T.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', f]); return parseFloat(r.out) || 0; } catch { return 0; } }
async function transcribeCloud(j, media, dir, base, prov) {
  const key = getKey(prov); if (!key) throw new Error(`${prov === 'groq' ? 'Groq' : 'OpenAI'} 키가 연결되지 않았어요. [연결] 04단계를 해 주세요.`);
  upd(j, { stepLabel: '음원 준비' });
  await run(T.ffmpeg, ['-y', '-i', media, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'libmp3lame', '-b:a', '32k', '-f', 'segment', '-segment_time', String(CHUNK_SEC), path.join(dir, 'chunk_%03d.mp3')], { job: j });
  const chunks = (await fsp.readdir(dir)).filter((f) => f.startsWith('chunk_')).sort();
  const url = prov === 'groq' ? 'https://api.groq.com/openai/v1/audio/transcriptions' : 'https://api.openai.com/v1/audio/transcriptions';
  const model = prov === 'groq' ? 'whisper-large-v3' : 'whisper-1';
  const segs = [];
  for (let i = 0; i < chunks.length; i++) {
    if (j.state === 'canceled') throw new Error('취소됨');
    upd(j, { stepLabel: `받아쓰기 ${i + 1}/${chunks.length}`, progress: base + (95 - base) * i / chunks.length });
    const fd = new FormData();
    fd.append('file', new Blob([await fsp.readFile(path.join(dir, chunks[i]))], { type: 'audio/mpeg' }), chunks[i]);
    fd.append('model', model); fd.append('response_format', 'verbose_json'); fd.append('temperature', '0');
    if (j.lang && j.lang !== 'auto') fd.append('language', j.lang);
    let r, tries = 0;
    while (true) {
      r = await fetch(url, { method: 'POST', headers: { Authorization: 'Bearer ' + key }, body: fd });
      if (r.status === 429 && tries++ < 3) { upd(j, { stepLabel: '한도 대기 중…' }); await new Promise((s) => setTimeout(s, 20000 * tries)); continue; }
      break;
    }
    if (!r.ok) { const t = await r.text(); throw new Error(`변환 서비스 오류 ${r.status}: ${t.slice(0, 160)}`); }
    const d = await r.json(); const off = i * CHUNK_SEC;
    (d.segments || [{ start: 0, end: d.duration || 0, text: d.text || '' }]).forEach((s) => segs.push({ start: s.start + off, end: s.end + off, text: (s.text || '').trim() }));
  }
  return segs;
}
async function transcribeLocal(j, media, dir, base) {
  if (!T.whisper) throw new Error('이 컴퓨터에는 로컬 변환 도구가 없어요. 변환 방식을 Groq로 바꿔 주세요.');
  if (!T.model) throw new Error('로컬 변환 모델이 없어요. [연결] 03단계에서 "모델 받기"를 눌러 주세요.');
  upd(j, { stepLabel: '음원 준비' });
  const wav = path.join(dir, 'in.wav');
  await run(T.ffmpeg, ['-y', '-i', media, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav], { job: j });
  upd(j, { stepLabel: '받아쓰기 (내 컴퓨터)' });
  const args = ['-m', T.model, '-f', wav, '-l', j.lang && j.lang !== 'auto' ? j.lang : 'auto', '-osrt', '-of', path.join(dir, 'out'), '-pp', '-t', String(Math.max(2, Math.min(8, os.cpus().length - 1)))];
  await run(T.whisper, args, { job: j, onLine: (l) => { const m = l.match(/progress\s*=\s*(\d+)%/); if (m) upd(j, { progress: base + (95 - base) * parseInt(m[1], 10) / 100 }); } });
  return parseSrt(await fsp.readFile(path.join(dir, 'out.srt'), 'utf8'));
}
async function finishText(j, segs, mediaPath, prov) {
  const clean = segs.filter((s) => s.text && s.text.trim());
  const text = clean.map((s) => `[${stamp(s.start)}] ${s.text.trim()}`).join('\n');
  const srt = clean.map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.text.trim()}\n`).join('\n');
  const name = safe(j.title || path.basename(mediaPath).replace(/\.[^.]+$/, ''));
  const tx = path.join(OUT, name + '.txt'), sr = path.join(OUT, name + '.srt');
  await fsp.writeFile(tx, text, 'utf8'); await fsp.writeFile(sr, srt, 'utf8');
  if (!j.durationSec && clean.length) j.durationSec = clean[clean.length - 1].end;
  upd(j, { text, srt, provider: prov, files: j.files.concat([tx, sr]) });
}
const pad = (n, w = 2) => String(Math.floor(n)).padStart(w, '0');
function stamp(s) { s = Math.max(0, s); const h = s / 3600 | 0, m = (s % 3600) / 60 | 0, x = s % 60 | 0; return h ? `${pad(h)}:${pad(m)}:${pad(x)}` : `${pad(m)}:${pad(x)}`; }
function srtTime(s) { s = Math.max(0, s); return `${pad(s / 3600)}:${pad((s % 3600) / 60)}:${pad(s % 60)},${pad((s % 1) * 1000, 3)}`; }
function toSec(t) { const p = t.replace(',', '.').split(':').map(parseFloat); return p.length === 3 ? p[0] * 3600 + p[1] * 60 + p[2] : p[0] * 60 + p[1]; }
function parseSrt(s) { return s.replace(/\r/g, '').split(/\n\n+/).map((b) => { const l = b.split('\n'); const i = l.findIndex((x) => x.includes('-->')); if (i < 0) return null; const [a, c] = l[i].split('-->').map((x) => toSec(x.trim())); return { start: a, end: c, text: l.slice(i + 1).join(' ') }; }).filter(Boolean); }
function parseVtt(s) {
  const out = []; let lastText = '';
  for (const b of s.replace(/\r/g, '').split(/\n\n+/)) {
    const l = b.split('\n'); const i = l.findIndex((x) => x.includes('-->')); if (i < 0) continue;
    const [a, c] = l[i].split('-->').map((x) => toSec(x.trim().split(' ')[0]));
    const text = l.slice(i + 1).join(' ').replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').trim();
    if (!text || text === lastText) continue;
    const add = lastText && text.startsWith(lastText) ? text.slice(lastText.length).trim() : text; // 자동 자막 중복 줄 제거
    lastText = text; if (add) out.push({ start: a, end: c, text: add });
  }
  return out;
}
async function doModel(j) {
  const dest = path.join(MODELS, MODEL_NAME), tmp = dest + '.part';
  upd(j, { title: '내 컴퓨터 변환 모델 받기 (약 1.6GB)', stepLabel: '모델 다운로드' });
  const r = await fetch(MODEL_URL); if (!r.ok) throw new Error('모델 다운로드 실패 ' + r.status);
  const total = +r.headers.get('content-length') || 1.6e9; let got = 0;
  const ws = fs.createWriteStream(tmp);
  for await (const chunk of r.body) { if (j.state === 'canceled') { ws.destroy(); throw new Error('취소됨'); } got += chunk.length; if (!ws.write(chunk)) await new Promise((s) => ws.once('drain', s)); if (got % (8 << 20) < chunk.length) upd(j, { progress: got / total * 100 }); }
  await new Promise((s) => ws.end(s)); await fsp.rename(tmp, dest); findTools();
}

// ---------- 키 시험 + 클립보드 자동 찾기 ----------
async function testKey(prov, key) {
  const u = prov === 'groq' ? 'https://api.groq.com/openai/v1/models' : 'https://api.openai.com/v1/models';
  const r = await fetch(u, { headers: { Authorization: 'Bearer ' + key } });
  if (r.status === 401) throw new Error('키가 맞지 않아요. 다시 복사해 주세요.');
  if (!r.ok) throw new Error('확인 실패 (' + r.status + ')');
  return true;
}
const CLIP = { watching: false, until: 0, last: '', found: '' };
let clipT = null;
function readClipboard() { return new Promise((res) => { const p = IS_MAC ? spawn('pbpaste') : IS_WIN ? spawn('powershell', ['-NoProfile', '-Command', 'Get-Clipboard'], { windowsHide: true }) : spawn('sh', ['-c', 'xclip -o -selection clipboard 2>/dev/null || true']); let s = ''; p.stdout.on('data', (d) => s += d); p.on('close', () => res(s.trim())); p.on('error', () => res('')); }); }
function startClip() {
  CLIP.watching = true; CLIP.until = Date.now() + 180000; CLIP.found = '';
  if (clipT) return;
  clipT = setInterval(async () => {
    if (Date.now() > CLIP.until) { clearInterval(clipT); clipT = null; CLIP.watching = false; return; }
    const s = await readClipboard(); const m = s.match(/\b(gsk_[A-Za-z0-9]{20,}|sk-[A-Za-z0-9_\-]{20,})\b/); if (!m) return;
    const key = m[1]; const prov = key.startsWith('gsk_') ? 'groq' : 'openai';
    if (getKey(prov) === key) return;
    CLIP.last = '◌ 복사된 키를 찾았어요. 시험하는 중…';
    try { await testKey(prov, key); setKey(prov, key); CFG.defaultProvider = prov; saveCfg(); CLIP.found = prov; CLIP.last = `✓ ${prov === 'groq' ? 'Groq' : 'OpenAI'} 키를 자동으로 연결했어요`; clearInterval(clipT); clipT = null; CLIP.watching = false; }
    catch (e) { CLIP.last = '✕ ' + e.message; }
  }, 1500);
}

// ---------- 유튜브 도구 업데이트 ----------
async function updateYtdlp() {
  if (!T.ytdlp) return '설치된 yt-dlp가 없어요';
  try { const r = await run(T.ytdlp, ['-U']); CFG.lastUpdate = Date.now(); saveCfg(); return (r.out || r.err).trim().split('\n').pop(); } catch (e) { return '업데이트 실패: ' + e.message; }
}
if (!CFG.lastUpdate || Date.now() - CFG.lastUpdate > 86400000) setTimeout(() => updateYtdlp().then((m) => log('yt-dlp', m)), 5000);
setInterval(() => updateYtdlp().then((m) => log('yt-dlp', m)), 86400000);

// ---------- 엔진 자동 업데이트 (웹사이트에 새 버전이 올라오면 스스로 교체) ----------
const SITE_BASE = (SITE.base || 'https://artist4rhythm-hub.github.io/badasseugi-helper').replace(/\/$/, '');
const verNum = (v) => String(v || '0').split('.').map((n) => parseInt(n, 10) || 0).reduce((a, n) => a * 1000 + n, 0);
async function selfUpdate() {
  try {
    if (busy) return;
    const r = await fetch(SITE_BASE + '/engine/engine.js?t=' + Date.now()); if (!r.ok) return;
    const code = await r.text(); const m = code.match(/const VERSION = '([\d.]+)'/);
    if (!m || verNum(m[1]) <= verNum(VERSION) || !code.includes('받아쓰기 도우미 엔진')) return;
    const tmp = __filename + '.new'; await fsp.writeFile(tmp, code, 'utf8'); await fsp.rename(tmp, __filename);
    log(`엔진 업데이트 ${VERSION} → ${m[1]}, 다시 시작합니다`);
    server.close();
    spawn(process.execPath, [__filename], { detached: true, stdio: 'ignore', windowsHide: true, env: process.env }).unref();
    setTimeout(() => process.exit(0), 500);
  } catch (e) { log('자동 업데이트 확인 실패', e.message); }
}
setTimeout(selfUpdate, 15000); setInterval(selfUpdate, 6 * 3600 * 1000);

// ---------- HTTP 서버 ----------
function send(res, code, obj, origin) {
  res.writeHead(code, cors(origin, { 'Content-Type': 'application/json; charset=utf-8' }));
  res.end(JSON.stringify(obj));
}
function cors(origin, h = {}) {
  if (origin && ORIGINS.has(origin)) Object.assign(h, { 'Access-Control-Allow-Origin': origin, 'Vary': 'Origin', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Private-Network': 'true', 'Access-Control-Max-Age': '600' });
  return h;
}
async function body(req, max = 2e6) { let s = ''; for await (const c of req) { s += c; if (s.length > max) throw httpErr(413, '요청이 너무 커요'); } return s ? JSON.parse(s) : {}; }
function statusObj() {
  findTools();
  return { ok: true, version: VERSION, os: IS_MAC ? 'mac' : IS_WIN ? 'win' : process.platform, arch: process.arch, deviceName: os.hostname().replace(/\.local$/, ''), deviceId: CFG.deviceId,
    tools: { ytdlp: !!T.ytdlp, ffmpeg: !!T.ffmpeg, ffprobe: !!T.ffprobe, deno: !!T.deno, whisper: !!T.whisper, model: !!T.model },
    providers: { local: !!(T.whisper && T.model), groq: !!getKey('groq'), openai: !!getKey('openai') }, defaultProvider: CFG.defaultProvider || '',
    clipboard: { watching: CLIP.watching, left: Math.max(0, (CLIP.until - Date.now()) / 1000), last: CLIP.last, found: CLIP.found }, outDir: OUT };
}
const server = http.createServer(async (req, res) => {
  const origin = req.headers.origin || '';
  if (origin && !ORIGINS.has(origin)) { res.writeHead(403); return res.end(); }
  if (req.method === 'OPTIONS') { res.writeHead(204, cors(origin)); return res.end(); }
  const u = new URL(req.url, 'http://127.0.0.1'); const p = u.pathname;
  try {
    if (p === '/status') return send(res, 200, statusObj(), origin);
    const user = await verify(req);
    if (p === '/jobs' && req.method === 'GET') return send(res, 200, { jobs: [...JOBS.values()].filter((j) => j.uid === user.uid).sort((a, b) => b.createdAt - a.createdAt).slice(0, 30).map(pub) }, origin);
    if (p === '/jobs' && req.method === 'POST') {
      const b = await body(req);
      if (!/^https?:\/\//i.test(b.url || '')) throw httpErr(400, '주소가 올바르지 않아요');
      const mode = ['audio_text', 'audio', 'video', 'subs'].includes(b.mode) ? b.mode : 'audio_text';
      const base = { uid: user.uid, mode, lang: String(b.lang || 'auto').slice(0, 5), provider: ['local', 'groq', 'openai'].includes(b.provider) ? b.provider : (CFG.defaultProvider || 'groq') };
      if (b.playlist) {
        if (!T.ytdlp) throw httpErr(400, 'yt-dlp가 설치되어 있지 않아요');
        const entries = await listPlaylist(String(b.url));
        if (!entries.length) throw httpErr(400, '재생목록에서 영상을 찾지 못했어요. 주소를 확인해 주세요.');
        entries.forEach((e, i) => newJob(Object.assign({}, base, { url: e.url, title: e.title, playlist: `${i + 1}/${entries.length}`, createdAt: Date.now() + i })));
        return send(res, 200, { ok: true, count: entries.length }, origin);
      }
      const j = newJob(Object.assign(base, { url: String(b.url).slice(0, 2000) }));
      return send(res, 200, pub(j), origin);
    }
    let m;
    if ((m = p.match(/^\/jobs\/([\w-]+)$/))) { const j = JOBS.get(m[1]); if (!j || j.uid !== user.uid) throw httpErr(404, '작업을 찾을 수 없어요'); return send(res, 200, Object.assign(pub(j), { text: j.text || '', srt: j.srt || '' }), origin); }
    if ((m = p.match(/^\/jobs\/([\w-]+)\/cancel$/))) { const j = JOBS.get(m[1]); if (j && j.uid === user.uid) { upd(j, { state: 'canceled', stepLabel: '취소됨' }); if (j._proc) j._proc.kill(); } return send(res, 200, { ok: true }, origin); }
    if (p === '/upload' && req.method === 'POST') {
      const name = safe(u.searchParams.get('name') || 'upload');
      const j = newJob({ uid: user.uid, name, mode: 'file', state: 'uploading', lang: u.searchParams.get('lang') || 'auto', provider: u.searchParams.get('provider') || CFG.defaultProvider || 'groq', title: name.replace(/\.[^.]+$/, '') });
      const dir = path.join(WORK, j.id); await fsp.mkdir(dir, { recursive: true }); const dest = path.join(dir, 'src_' + name);
      await new Promise((ok, bad) => { const ws = fs.createWriteStream(dest); req.pipe(ws); ws.on('finish', ok); ws.on('error', bad); req.on('error', bad); });
      upd(j, { source: dest, state: 'queued' }); pump();
      return send(res, 200, pub(j), origin);
    }
    if ((m = p.match(/^\/open\/([\w-]*)$/))) {
      const j = JOBS.get(m[1]); const f = j && j.uid === user.uid && j.files[0];
      if (IS_MAC) spawn('open', f ? ['-R', f] : [OUT]); else if (IS_WIN) spawn('explorer', f ? ['/select,', f] : [OUT]); else spawn('xdg-open', [OUT]);
      return send(res, 200, { ok: true }, origin);
    }
    if (p === '/config' && req.method === 'POST') {
      const b = await body(req); let message = '저장했어요';
      if (b.provider && b.key) { const prov = b.provider === 'openai' ? 'openai' : 'groq'; await testKey(prov, String(b.key).trim()); setKey(prov, String(b.key).trim()); message = `${prov === 'groq' ? 'Groq' : 'OpenAI'} 연결 완료 · 시험 통과`; }
      if (['local', 'groq', 'openai'].includes(b.defaultProvider)) CFG.defaultProvider = b.defaultProvider;
      saveCfg(); return send(res, 200, { ok: true, message }, origin);
    }
    if (p === '/clipboard-watch' && req.method === 'POST') { const b = await body(req); if (b.on) startClip(); return send(res, 200, { ok: true }, origin); }
    if (p === '/update' && req.method === 'POST') { const message = await updateYtdlp(); return send(res, 200, { ok: true, message }, origin); }
    if (p === '/install-model' && req.method === 'POST') { if (!T.whisper) throw httpErr(400, '로컬 변환 도구가 없어 모델을 받을 수 없어요'); const j = newJob({ uid: user.uid, mode: 'model', name: MODEL_NAME }); return send(res, 200, pub(j), origin); }
    throw httpErr(404, '없는 기능이에요');
  } catch (e) { send(res, e.code && e.code >= 400 && e.code < 600 ? e.code : 500, { error: e.message }, origin); }
});
server.on('error', (e) => { if (e.code === 'EADDRINUSE') { log('이미 엔진이 실행 중이에요. 종료합니다.'); process.exit(0); } log('server error', e.message); });
server.listen(PORT, '127.0.0.1', () => log(`받아쓰기 엔진 v${VERSION} 시작 · http://127.0.0.1:${PORT} · 저장 폴더 ${OUT}`));
pump();
