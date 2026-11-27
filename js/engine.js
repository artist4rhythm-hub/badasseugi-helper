// 이 컴퓨터에서 돌아가는 받아쓰기 엔진과 대화하는 부분
export const ENGINE_URL = 'http://127.0.0.1:41730';
let tokenGetter = async () => '';
export function setTokenGetter(fn) { tokenGetter = fn; }

async function call(path, opts = {}) {
  const token = await tokenGetter();
  const headers = Object.assign({ Authorization: 'Bearer ' + token }, opts.headers || {});
  if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(opts.json); }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeout || 8000);
  try {
    const res = await fetch(ENGINE_URL + path, { method: opts.method || 'GET', headers, body: opts.body, signal: ctrl.signal });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('엔진 오류 ' + res.status));
    return data;
  } finally { clearTimeout(timer); }
}

export async function status() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2500);
    const res = await fetch(ENGINE_URL + '/status', { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) return null;
    return await res.json();
  } catch { return null; }
}
export const jobs = () => call('/jobs');
export const job = (id) => call('/jobs/' + encodeURIComponent(id));
export const createJob = (body) => call('/jobs', { method: 'POST', json: body });
export const cancelJob = (id) => call('/jobs/' + encodeURIComponent(id) + '/cancel', { method: 'POST', json: {} });
export const openFolder = (id) => call('/open/' + encodeURIComponent(id || ''), { method: 'POST', json: {} });
export const setConfig = (body) => call('/config', { method: 'POST', json: body, timeout: 20000 });
export const watchClipboard = (on) => call('/clipboard-watch', { method: 'POST', json: { on } });
export const updateTools = () => call('/update', { method: 'POST', json: {}, timeout: 120000 });
export const installModel = () => call('/install-model', { method: 'POST', json: {} });
export async function upload(file, opts) {
  const q = new URLSearchParams({ name: file.name, mode: opts.mode, lang: opts.lang, provider: opts.provider });
  return call('/upload?' + q.toString(), { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' }, timeout: 600000 });
}
