/* v0.1.1 (2026-12-03): 관제탑 접속 통계를 «관리자» 화면 머리(칸 고르기 옆)로 옮김(관제탑 주인에게만), 떠 있는 단추 숨김(data-menu) */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import { getAuth, GoogleAuthProvider, signInWithPopup, onAuthStateChanged, signOut } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import { getFirestore, doc, getDoc, setDoc, updateDoc, deleteDoc, onSnapshot, collection, addDoc, query, orderBy, limit, where, serverTimestamp, increment } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig, ADMIN_EMAILS } from './firebase-config.js';
import * as Eng from './engine.js';
import { mountAdmin } from './admin.js';

export const APP_VERSION = '0.1.2';
const BASE = location.origin + location.pathname.replace(/[^/]*$/, '');
const fb = initializeApp(firebaseConfig);
const auth = getAuth(fb);
const db = getFirestore(fb);
Eng.setTokenGetter(async () => (auth.currentUser ? auth.currentUser.getIdToken() : ''));

const $ = (s) => document.querySelector(s);
const $$ = (s) => Array.from(document.querySelectorAll(s));
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const S = { user: null, profile: null, isAdmin: false, engine: null, config: {}, jobs: [], live: [], step: 1, keyProv: 'groq', unsubs: [], adminMounted: false };
const monthKey = (d = new Date()) => d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0');
const fmtDur = (sec) => { sec = Math.round(sec || 0); const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60); return h ? `${h}시간 ${m}분` : `${m}분 ${sec % 60}초`; };
const fmtDate = (ts) => { const d = ts?.toDate ? ts.toDate() : (ts ? new Date(ts) : null); return d ? d.toLocaleString('ko-KR', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : ''; };
export function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.remove('hidden'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.add('hidden'), 2600); }
const prefsKey = () => 'bd:prefs:' + (S.user?.uid || '');
const prefs = () => { try { return JSON.parse(localStorage.getItem(prefsKey()) || '{}'); } catch { return {}; } };
const savePrefs = (p) => { try { localStorage.setItem(prefsKey(), JSON.stringify(Object.assign(prefs(), p))); } catch {} };

$('#app-ver').textContent = 'v' + APP_VERSION;
function show(id) { ['#v-login', '#v-pending', '#v-blocked', '#v-app'].forEach((s) => $(s).classList.toggle('hidden', s !== id)); $('#boot').classList.add('hidden'); }

// ---------- 로그인 ----------
$('#btn-login').onclick = async () => {
  $('#login-msg').textContent = '';
  try { await signInWithPopup(auth, new GoogleAuthProvider()); }
  catch (e) { $('#login-msg').textContent = '로그인 실패: ' + (e.code || e.message); }
};
document.addEventListener('click', (e) => { if (e.target.closest('[data-act="logout"]')) { signOut(auth); } });

onAuthStateChanged(auth, async (u) => {
  S.unsubs.forEach((f) => f()); S.unsubs = []; S.adminMounted = false;
  S.user = u;
  if (!u) { show('#v-login'); return; }
  const email = (u.email || '').toLowerCase();
  const ref = doc(db, 'users', u.uid);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      const adminByEmail = ADMIN_EMAILS.map((x) => x.toLowerCase()).includes(email);
      let invited = false;
      if (!adminByEmail) { try { invited = (await getDoc(doc(db, 'invites', email))).exists(); } catch {} }
      await setDoc(ref, {
        email, name: u.displayName || email, photo: u.photoURL || '',
        status: adminByEmail || invited ? 'approved' : 'pending',
        role: adminByEmail ? 'admin' : 'user',
        createdAt: serverTimestamp(), lastSeen: serverTimestamp()
      });
    } else {
      updateDoc(ref, { lastSeen: serverTimestamp(), name: u.displayName || email, photo: u.photoURL || '' }).catch(() => {});
    }
  } catch (e) { $('#login-msg').textContent = '계정 확인 실패: ' + e.message; show('#v-login'); return; }
  S.unsubs.push(onSnapshot(ref, (s) => {
    S.profile = s.data() || {};
    S.isAdmin = S.profile.role === 'admin';
    if (S.profile.status === 'approved') enterApp();
    else if (S.profile.status === 'blocked') show('#v-blocked');
    else show('#v-pending');
  }));
});

// ---------- 승인 요청 ----------
$('#f-access').onsubmit = async (e) => {
  e.preventDefault();
  const msg = $('#access-msg').value.trim();
  try {
    await updateDoc(doc(db, 'users', S.user.uid), { requestNote: msg.slice(0, 500), agreedAt: serverTimestamp() });
    await addDoc(collection(db, 'requests'), { uid: S.user.uid, email: S.user.email, name: S.user.displayName || '', type: 'access', message: msg.slice(0, 2000), status: 'open', createdAt: serverTimestamp() });
    $('#access-state').textContent = '✓ 요청을 보냈어요. 승인되면 자동으로 열립니다.';
  } catch (err) { $('#access-state').textContent = '보내기 실패: ' + err.message; }
};

// ---------- 앱 진입 ----------
let entered = false;
function enterApp() {
  show('#v-app');
  $$('.admin-only').forEach((el) => el.classList.toggle('hidden', !S.isAdmin));
  $('#me-chip').textContent = (S.user.displayName || S.user.email) + ' · 로그아웃';
  if (entered) return; entered = true;
  const p = prefs();
  if (p.mode) setMode(p.mode);
  if (p.lang) $('#job-lang').value = p.lang;
  if (p.provider) $('#job-provider').value = p.provider;
  S.unsubs.push(onSnapshot(doc(db, 'config', 'app'), (s) => { S.config = s.data() || {}; renderNotice(); }, () => {}));
  S.unsubs.push(onSnapshot(query(collection(db, 'users', S.user.uid, 'jobs'), orderBy('createdAt', 'desc'), limit(300)), (qs) => {
    S.jobs = qs.docs.map((d) => ({ id: d.id, ...d.data() })); renderHistory();
  }));
  S.unsubs.push(onSnapshot(query(collection(db, 'requests'), where('uid', '==', S.user.uid)), (qs) => {
    const rows = qs.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0));
    renderMyReqs(rows);
  }));
  renderWave(); route(); enginePoll();
}
function renderNotice() {
  const n = $('#notice'); const parts = [];
  if (S.config.notice) parts.push(esc(S.config.notice));
  if (S.engine && S.config.engineVersion && S.engine.version !== S.config.engineVersion) parts.push(`엔진 새 버전(${esc(S.config.engineVersion)})이 있어요. <a href="#connect">[연결]</a>의 설치 명령을 한 번 더 실행하면 업데이트됩니다.`);
  n.innerHTML = parts.join('<br>'); n.classList.toggle('hidden', !parts.length);
}

// ---------- 탭 ----------
function route() {
  let t = (location.hash || '#work').slice(1);
  if (t === 'admin' && !S.isAdmin) t = 'work';
  if (!['work', 'history', 'connect', 'help', 'admin'].includes(t)) t = 'work';
  $$('.tab').forEach((el) => el.classList.toggle('hidden', el.id !== 't-' + t));
  $$('#nav a').forEach((a) => a.classList.toggle('on', a.dataset.tab === t));
  if (t === 'connect') renderConnect();
  if (t === 'admin' && !S.adminMounted) { S.adminMounted = true; S.unsubs.push(mountAdmin({ db, user: S.user, toast, esc, fmtDur, fmtDate, monthKey })); }
  window.scrollTo(0, 0);
}
window.addEventListener('hashchange', route);

// ---------- 홈 화면 바로가기 ----------
let installEvt = null;
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvt = e; $('#btn-install').classList.remove('hidden'); });
const isStandalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
if (!isStandalone && isIOS) $('#btn-install').classList.remove('hidden');
$('#btn-install').onclick = async () => {
  if (installEvt) { installEvt.prompt(); await installEvt.userChoice; installEvt = null; $('#btn-install').classList.add('hidden'); }
  else if (isIOS) alert('사파리 아래쪽 공유 버튼(□↑) → "홈 화면에 추가"를 누르세요.');
};
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

// ---------- 엔진 상태 ----------
let lastOnline = null, regDone = false;
async function enginePoll() {
  const st = await Eng.status();
  S.engine = st;
  const chip = $('#engine-chip');
  if (st) {
    const old = S.config.engineVersion && st.version !== S.config.engineVersion;
    chip.textContent = old ? 'ENGINE ● UPDATE' : 'ENGINE ● ON'; chip.className = 'chip on mono';
    if (!regDone && S.user) {
      regDone = true;
      setDoc(doc(db, 'users', S.user.uid, 'devices', st.deviceId), { name: st.deviceName, os: st.os, arch: st.arch, version: st.version, tools: st.tools || {}, lastSeen: serverTimestamp() }, { merge: true }).catch(() => {});
    }
    try { const r = await Eng.jobs(); S.live = r.jobs || []; await syncFinished(); } catch (e) { S.live = []; if (/승인|로그인/.test(e.message)) $('#job-msg').textContent = e.message; }
  } else { chip.textContent = 'ENGINE ○ OFF'; chip.className = 'chip off mono'; S.live = []; }
  $('#engine-warn').classList.toggle('hidden', !!st);
  updateProviderOptions();
  renderLive();
  if (lastOnline !== !!st) { lastOnline = !!st; renderNotice(); if (!location.hash || location.hash === '#connect') renderConnect(); }
  if (st && S.step === 1 && location.hash === '#connect') { S.step = 2; renderConnect(); }
  if (location.hash === '#connect' && S.step === 4 && st) renderKeyState();
  setTimeout(enginePoll, S.live.some((j) => j.state === 'running' || j.state === 'queued') ? 1500 : 3500);
}
function updateProviderOptions() {
  const st = S.engine; const sel = $('#job-provider');
  const lab = { local: '내 컴퓨터', groq: 'Groq', openai: 'OpenAI' };
  [...sel.options].forEach((o) => {
    const ready = st ? (o.value === 'local' ? st.providers?.local : st.providers?.[o.value]) : false;
    o.textContent = lab[o.value] + (st ? (ready ? '' : ' (설정 필요)') : '');
  });
}

// ---------- 작업 ----------
let MODE = 'audio_text';
function setMode(m) { MODE = m; $$('#mode-seg button').forEach((b) => { const on = b.dataset.mode === m; b.classList.toggle('on', on); b.textContent = (on ? '● ' : '○ ') + b.textContent.slice(2); }); }
$$('#mode-seg button').forEach((b) => b.onclick = () => { setMode(b.dataset.mode); savePrefs({ mode: MODE }); });
$('#job-lang').onchange = () => savePrefs({ lang: $('#job-lang').value });
$('#job-provider').onchange = () => savePrefs({ provider: $('#job-provider').value });
function jobOpts() { return { mode: MODE, lang: $('#job-lang').value, provider: $('#job-provider').value }; }
$('#f-job').onsubmit = async (e) => {
  e.preventDefault();
  const url = $('#job-url').value.trim();
  if (!/^https?:\/\//i.test(url)) { $('#job-msg').textContent = '주소는 https:// 로 시작해야 해요.'; return; }
  if (!S.engine) { $('#job-msg').textContent = '이 컴퓨터의 엔진이 꺼져 있어요. [연결] 탭을 확인하세요.'; return; }
  const playlist = $('#job-playlist').checked;
  if (playlist && !/[?&]list=|\/playlist|\/@|\/channel\//i.test(url)) { $('#job-msg').textContent = '재생목록 주소가 아닌 것 같아요. 재생목록 페이지 주소(list=…)를 넣어 주세요.'; return; }
  if (playlist) $('#job-msg').textContent = '◌ 재생목록을 읽는 중…';
  try { const r = await Eng.createJob({ url, playlist, ...jobOpts() }); $('#job-url').value = ''; $('#job-msg').textContent = r.count ? `✓ 재생목록 ${r.count}개 영상을 차례로 처리합니다.` : '✓ 작업을 시작했어요.'; enginePollSoon(); }
  catch (err) { $('#job-msg').textContent = '시작 실패: ' + err.message; }
};
$('#job-file').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  if (!S.engine) { $('#job-msg').textContent = '엔진이 꺼져 있어요.'; return; }
  $('#job-msg').textContent = '파일을 엔진으로 넘기는 중… ' + f.name;
  try { await Eng.upload(f, jobOpts()); $('#job-msg').textContent = '✓ 파일 작업을 시작했어요.'; }
  catch (err) { $('#job-msg').textContent = '실패: ' + err.message; }
  e.target.value = '';
};
let soonT; function enginePollSoon() { clearTimeout(soonT); soonT = setTimeout(async () => { try { const r = await Eng.jobs(); S.live = r.jobs || []; renderLive(); } catch {} }, 600); }
const stateLabel = { queued: '대기', running: '진행', done: '완료 ✓', error: '오류', canceled: '취소됨' };
function bar(p) { const n = Math.round((p || 0) / 100 * 12); return '█'.repeat(n) + '░'.repeat(12 - n); }
function renderLive() {
  const box = $('#live-list');
  const list = S.live.slice(0, 8);
  $('#wave').classList.toggle('run', list.some((j) => j.state === 'running'));
  if (!list.length) { box.innerHTML = '<p class="muted">' + (S.engine ? '진행 중인 작업이 없어요.' : '엔진이 켜지면 여기에 작업이 보여요.') + '</p>'; return; }
  box.innerHTML = list.map((j, i) => `<div class="job ${j.state === 'error' ? 'err' : ''}" data-id="${esc(j.id)}" tabindex="0" role="button">
    <span class="no" style="${j.state === 'done' ? 'color:#8A887E' : ''}">${String(i + 1).padStart(2, '0')}</span>
    <div class="meta"><div class="t">${j.playlist ? '[' + esc(j.playlist) + '] ' : ''}${esc(j.title || j.url || j.name)}</div>
    <div class="p">${j.state === 'running' || j.state === 'error' ? esc(j.stepLabel || '') : ''} ${j.state === 'running' ? bar(j.progress) + ' ' + Math.round(j.progress || 0) + '%' : esc(stateLabel[j.state] || j.state)}${j.state === 'error' ? ' — ' + esc(j.error || '') : ''}</div></div>
    ${j.state === 'running' || j.state === 'queued' ? `<button class="btn sm ghost" data-cancel="${esc(j.id)}">취소</button>` : ''}
    ${j.state === 'done' ? `<button class="btn sm" data-open="${esc(j.id)}">폴더</button>` : ''}
  </div>`).join('');
}
$('#live-list').addEventListener('click', async (e) => {
  const c = e.target.closest('[data-cancel]'); if (c) { e.stopPropagation(); await Eng.cancelJob(c.dataset.cancel).catch(() => {}); return; }
  const o = e.target.closest('[data-open]'); if (o) { e.stopPropagation(); Eng.openFolder(o.dataset.open).catch((er) => toast(er.message)); return; }
  const j = e.target.closest('.job'); if (!j) return;
  try { const d = await Eng.job(j.dataset.id); $('#pv-title').textContent = 'TRANSCRIPT / ' + (d.title || ''); $('#pv-body').innerHTML = tsHtml(d.text || (d.state === 'done' ? '(텍스트 없음 — 음원·영상만 받은 작업)' : '아직 진행 중이에요.')); S.pv = d.text || ''; } catch (er) { toast(er.message); }
});
$('#pv-copy').onclick = (e) => { e.preventDefault(); if (S.pv) navigator.clipboard.writeText(S.pv).then(() => toast('복사했어요')); };
const tsHtml = (t) => esc(t).replace(/^\[(\d{2}:\d{2}(?::\d{2})?)\]/gm, '<span class="ts">$1</span>');

// 엔진에서 끝난 작업을 내 기록(Firestore)으로 저장
function savedSet() { try { return new Set(JSON.parse(localStorage.getItem('bd:saved:' + S.user.uid) || '[]')); } catch { return new Set(); } }
function markSaved(id) { const s = savedSet(); s.add(id); localStorage.setItem('bd:saved:' + S.user.uid, JSON.stringify([...s].slice(-500))); }
async function syncFinished() {
  const saved = savedSet();
  for (const j of S.live) {
    if (!['done', 'error'].includes(j.state) || saved.has(j.id) || j.uid !== S.user.uid) continue;
    markSaved(j.id);
    const docId = (S.engine.deviceId + '_' + j.id).replace(/[^A-Za-z0-9_-]/g, '');
    const statRef = doc(db, 'stats', S.user.uid + '_' + monthKey());
    try {
      if (j.state === 'done') {
        const d = await Eng.job(j.id);
        await setDoc(doc(db, 'users', S.user.uid, 'jobs', docId), {
          title: (d.title || j.name || '제목 없음').slice(0, 300), url: d.url || '', mode: d.mode, lang: d.lang || 'auto', provider: d.provider || '',
          durationSec: d.durationSec || 0, text: (d.text || '').slice(0, 800000), srt: (d.srt || '').slice(0, 150000),
          files: d.files || [], device: S.engine.deviceName, fav: false, note: '', createdAt: serverTimestamp()
        });
        await setDoc(statRef, { uid: S.user.uid, email: S.user.email, month: monthKey(), jobs: increment(1), seconds: increment(d.durationSec || 0),
          ['p_' + (d.provider || 'none')]: increment(d.mode === 'audio' || d.mode === 'video' ? 0 : (d.durationSec || 0)), ['m_' + d.mode]: increment(1), updatedAt: serverTimestamp() }, { merge: true });
        toast('✓ 완료: ' + (d.title || ''));
      } else {
        await setDoc(statRef, { uid: S.user.uid, email: S.user.email, month: monthKey(), errors: increment(1), updatedAt: serverTimestamp() }, { merge: true });
        await addDoc(collection(db, 'events'), { uid: S.user.uid, email: S.user.email, kind: 'job_error', message: String(j.error || '').slice(0, 500), step: j.stepLabel || '', mode: j.mode || '', provider: j.provider || '',
          engineVersion: S.engine.version, os: S.engine.os + '/' + S.engine.arch, appVersion: APP_VERSION, at: serverTimestamp() });
      }
    } catch (e) { console.warn('기록 저장 실패', e); }
  }
}

function renderWave() {
  const hs = [30,55,80,45,95,70,40,100,85,60,35,75,90,50,65,100,80,45,30,70,95,60,40,85,55,75,100,65,35,50,80,45,70,90,40,25];
  $('#wave').innerHTML = hs.map((h, i) => `<i style="height:${h}%;animation-delay:${(i % 7) * 0.12}s" class="${i === 20 ? 'hot' : i > 20 ? 'dim' : ''}"></i>`).join('');
}

// ---------- 기록 ----------
$('#h-search').oninput = renderHistory; $('#h-fav').onchange = renderHistory;
const modeLabel = { audio_text: '음원+텍스트', audio: '음원', video: '영상', subs: '자막', file: '파일' };
function renderHistory() {
  const q = $('#h-search').value.trim().toLowerCase(); const fav = $('#h-fav').checked;
  const rows = S.jobs.filter((j) => (!fav || j.fav) && (!q || (j.title || '').toLowerCase().includes(q) || (j.text || '').toLowerCase().includes(q) || (j.note || '').toLowerCase().includes(q)));
  $('#h-list').innerHTML = rows.length ? rows.map((j) => `<div class="hitem" data-id="${esc(j.id)}">
    <button class="star" data-fav="${esc(j.id)}" aria-label="즐겨찾기">${j.fav ? '★' : '☆'}</button>
    <div class="main" data-view="${esc(j.id)}" role="button" tabindex="0"><div class="t">${esc(j.title)}</div>
      <div class="s">${fmtDate(j.createdAt)} · ${modeLabel[j.mode] || j.mode} · ${j.durationSec ? fmtDur(j.durationSec) : ''} · ${esc(j.provider || '')} · ${esc(j.device || '')}${j.note ? ' · 메모 있음' : ''}</div></div>
    ${j.url ? `<button class="btn sm" data-redo="${esc(j.id)}">다시 받기</button>` : ''}
    <button class="btn sm ghost" data-del="${esc(j.id)}">삭제</button></div>`).join('') : '<p class="muted">아직 기록이 없어요. 작업이 끝나면 자동으로 여기에 저장됩니다.</p>';
}
$('#h-list').addEventListener('click', async (e) => {
  const t = e.target.closest('[data-fav],[data-view],[data-redo],[data-del]'); if (!t) return;
  const id = t.dataset.fav || t.dataset.view || t.dataset.redo || t.dataset.del; const j = S.jobs.find((x) => x.id === id); if (!j) return;
  const ref = doc(db, 'users', S.user.uid, 'jobs', id);
  if (t.dataset.fav) updateDoc(ref, { fav: !j.fav });
  else if (t.dataset.view) openDlg(j);
  else if (t.dataset.redo) { $('#job-url').value = j.url; setMode(j.mode === 'file' ? 'audio_text' : j.mode); location.hash = '#work'; }
  else if (t.dataset.del && confirm('이 기록을 지울까요? (컴퓨터에 받은 파일은 그대로 남아요)')) deleteDoc(ref);
});
let dlgJob = null;
function openDlg(j) {
  dlgJob = j; $('#dlg-title').textContent = j.title; $('#dlg-note').value = j.note || '';
  $('#dlg-body').innerHTML = tsHtml(j.text || '(텍스트 없음)'); $('#dlg').showModal();
}
$('#dlg-note').onchange = () => { if (dlgJob) updateDoc(doc(db, 'users', S.user.uid, 'jobs', dlgJob.id), { note: $('#dlg-note').value.slice(0, 5000) }); };
$('#dlg-copy').onclick = () => navigator.clipboard.writeText(dlgJob?.text || '').then(() => toast('복사했어요'));
$$('[data-dl]').forEach((b) => b.onclick = () => {
  if (!dlgJob) return; const k = b.dataset.dl; const base = (dlgJob.title || 'transcript').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);
  let body = dlgJob.text || '';
  if (k === 'srt') body = dlgJob.srt || '(이 작업에는 SRT가 없어요)';
  if (k === 'md') body = `# ${dlgJob.title}\n\n- 주소: ${dlgJob.url || '-'}\n- 날짜: ${fmtDate(dlgJob.createdAt)}\n\n## 메모\n\n${$('#dlg-note').value || '-'}\n\n## 텍스트\n\n${dlgJob.text || ''}\n`;
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([body], { type: 'text/plain;charset=utf-8' })); a.download = base + '.' + k; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
});

// ---------- 연결 도우미 ----------
const osKind = () => { const ua = navigator.userAgent; return /Windows/i.test(ua) ? 'win' : /Macintosh|Mac OS X/i.test(ua) && !/iPhone|iPad/i.test(ua) ? 'mac' : 'other'; };
function installCmd(os) {
  return os === 'win'
    ? `powershell -ExecutionPolicy Bypass -c "irm ${BASE}engine/install-win.ps1 | iex"`
    : `curl -fsSL ${BASE}engine/install-mac.sh | bash`;
}
function renderConnect() {
  const st = S.engine; const labels = ['엔진 설치', '로그인·기기 연결', '변환 방식', 'API 키'];
  const stState = (n) => n === 1 ? (st ? '✓ 완료' : '▶ 필요') : n === 2 ? (st ? '✓ 자동 완료' : '자동') : n === 3 ? (prefs().provider ? '✓ ' + prefs().provider : '선택') : (st && (st.providers?.groq || st.providers?.openai) ? '✓ 연결됨' : '필요 시');
  $('#rail').innerHTML = labels.map((l, i) => `<button type="button" data-step="${i + 1}" class="${S.step === i + 1 ? 'on' : ''}"><div class="n">0${i + 1}</div><div class="l">${l}</div><div class="s">${stState(i + 1)}</div></button>`).join('');
  $$('#rail button').forEach((b) => b.onclick = () => { S.step = +b.dataset.step; renderConnect(); });
  const P = $('#step-panel'); const os = osKind();
  if (S.step === 1) {
    const other = os === 'win' ? 'mac' : 'win';
    P.innerHTML = `<h2 class="h2">01 · 이 컴퓨터에 엔진 설치</h2><p class="small"><a href="guide.html#s2">그림으로 보는 자세한 안내 →</a></p>
      ${os === 'other' ? '<p>폰·태블릿에서는 엔진을 설치할 수 없어요. 맥이나 윈도우 컴퓨터에서 이 화면을 여세요. 폰에서는 [기록]에서 텍스트를 볼 수 있습니다.</p>' : `
      <p>${os === 'mac' ? '<strong>맥</strong>' : '<strong>윈도우</strong>'}을 쓰고 계시네요. 아래 명령 한 줄을 복사해서 붙여 넣기만 하면 필요한 것들이 모두 설치되고, 컴퓨터를 켤 때마다 엔진이 자동으로 켜집니다.</p>
      <ol class="steps">${os === 'mac'
        ? '<li><strong>Cmd + 스페이스</strong> → "터미널" 입력 → Enter</li><li>아래 <strong>복사</strong>를 누르고 터미널에 <strong>Cmd + V</strong> → Enter</li><li>"완료" 글자가 나오면 이 화면이 자동으로 다음 단계로 넘어갑니다 (5~10분)</li>'
        : '<li><strong>시작 버튼</strong> 오른쪽 클릭 → "터미널" 또는 "Windows PowerShell"</li><li>아래 <strong>복사</strong>를 누르고 창에 <strong>오른쪽 클릭(붙여넣기)</strong> → Enter</li><li>"완료" 글자가 나오면 이 화면이 자동으로 다음 단계로 넘어갑니다 (5~10분)</li>'}</ol>
      <div class="codebox"><code id="cmd">${esc(installCmd(os))}</code><button type="button" id="cmd-copy">복사</button></div>
      <p class="small">다른 컴퓨터용: <a href="#" id="cmd-other">${other === 'mac' ? '맥' : '윈도우'} 명령 보기</a> · 업데이트도 같은 명령을 다시 실행하면 됩니다.</p>
      <p class="small">Chrome이 "로컬 네트워크의 기기에 액세스" 허용을 물으면 <strong>허용</strong>을 눌러 주세요. 이 화면이 내 컴퓨터의 엔진과 대화하기 위해 필요합니다.</p>`}
      <div class="term">${st ? `<span class="ok">✓</span> 엔진 발견 · v${esc(st.version)} · ${esc(st.deviceName)}` : '◌ 엔진을 기다리는 중… 켜지는 순간 자동으로 다음 단계로 넘어갑니다.'}</div>`;
    const cc = $('#cmd-copy'); if (cc) cc.onclick = () => navigator.clipboard.writeText($('#cmd').textContent).then(() => toast('복사했어요. 터미널에 붙여 넣으세요'));
    const co = $('#cmd-other'); if (co) co.onclick = (e) => { e.preventDefault(); $('#cmd').textContent = installCmd(os === 'win' ? 'mac' : 'win'); };
  } else if (S.step === 2) {
    P.innerHTML = `<h2 class="h2">02 · 로그인하면 기기 자동 연결</h2>
      <p>따로 할 일은 없어요. 로그인한 계정으로 이 컴퓨터가 자동 등록됩니다.</p>
      <div class="term"><span class="ok">✓</span> 로그인: ${esc(S.user.email)}<br>${st ? `<span class="ok">✓</span> 엔진 발견 (127.0.0.1)<br><span class="ok">✓</span> 이 컴퓨터: ${esc(st.deviceName)} · ${esc(st.os)} ${esc(st.arch)}<br><span class="ok">✓</span> 도구: yt-dlp ${st.tools?.ytdlp ? '✓' : '✕'} · ffmpeg ${st.tools?.ffmpeg ? '✓' : '✕'} · deno ${st.tools?.deno ? '✓' : '✕'} · 로컬 변환 ${st.providers?.local ? '✓' : '✕'}` : '◌ 엔진이 아직 안 보여요 — 01단계를 먼저 해 주세요'}<br><span class="ok">✓</span> 승인 상태: 사용 가능</div>
      <div class="row wrap" style="margin-top:14px"><button class="btn accent" id="to3">다음 → 변환 방식</button>${st ? '<button class="btn" id="upd">유튜브 도구 지금 업데이트</button>' : ''}</div>`;
    $('#to3').onclick = () => { S.step = 3; renderConnect(); };
    const u = $('#upd'); if (u) u.onclick = async () => { u.disabled = true; u.textContent = '업데이트 중…'; try { const r = await Eng.updateTools(); toast(r.message || '업데이트 완료'); } catch (e) { toast(e.message); } u.disabled = false; u.textContent = '유튜브 도구 지금 업데이트'; };
  } else if (S.step === 3) {
    const rec = st?.providers?.local ? 'local' : 'groq'; const cur = prefs().provider || rec;
    const opt = (v, k, t, d) => `<button type="button" class="opt ${cur === v ? 'on' : ''}" data-p="${v}"><div class="k">${k}${rec === v ? ' · 추천' : ''}</div><div class="t">${t}</div><div class="d">${d}</div></button>`;
    P.innerHTML = `<h2 class="h2">03 · 변환 방식 고르기</h2><p>이 컴퓨터 성능을 보고 추천을 표시했어요. 작업 화면에서 언제든 바꿀 수 있습니다.</p>
      <div class="grid3">${opt('local', '무료 · 키 없음', '내 컴퓨터', `밖으로 안 보냄 · KO ★★★★☆ EN ★★★★★<br>${st?.providers?.local ? '준비됨' : (st?.tools?.whisper ? '모델 받기 필요 (약 1.6GB)' : '이 컴퓨터엔 로컬 변환 도구가 없어요')}`)}
      ${opt('groq', '무료 · 키 필요', 'Groq', '하루 약 8시간 · 매우 빠름<br>KO ★★★★☆ EN ★★★★★ JA ★★★★☆')}
      ${opt('openai', '유료 · 키 필요', 'OpenAI', 'ChatGPT Pro면 매달 API 크레딧<br>KO ★★★★★ EN ★★★★★')}</div>
      <p class="small">★ 완성도는 말소리 위주 녹음 기준 예상 등급입니다.</p>
      ${st?.tools?.whisper && !st?.providers?.local ? '<button class="btn" id="model">내 컴퓨터 변환 모델 받기</button>' : ''}
      <div class="row wrap" style="margin-top:14px"><button class="btn accent" id="to4">다음 →</button></div>`;
    $$('#step-panel .opt').forEach((b) => b.onclick = () => { savePrefs({ provider: b.dataset.p }); $('#job-provider').value = b.dataset.p; Eng.setConfig({ defaultProvider: b.dataset.p }).catch(() => {}); renderConnect(); });
    const m = $('#model'); if (m) m.onclick = async () => { try { await Eng.installModel(); toast('모델을 받기 시작했어요. 작업 목록에서 진행을 볼 수 있어요'); } catch (e) { toast(e.message); } };
    $('#to4').onclick = () => { if ((prefs().provider || rec) === 'local' && st?.providers?.local) { toast('내 컴퓨터 변환은 키가 필요 없어요. 준비 끝!'); location.hash = '#work'; } else { S.step = 4; renderConnect(); } };
  } else {
    const g = S.keyProv === 'groq';
    P.innerHTML = `<h2 class="h2">04 · API 키 연결 (반자동)</h2>
      <div class="seg mono" style="display:inline-flex"><button type="button" data-k="groq" class="${g ? 'on' : ''}">Groq (무료)</button><button type="button" data-k="openai" class="${g ? '' : 'on'}">OpenAI (ChatGPT Pro 등)</button></div>
      ${g ? `<ol class="steps"><li>아래 <strong>키 만들기 페이지 열기</strong>를 누르면 Groq 키 화면이 새 탭으로 열립니다.</li><li>구글로 로그인 → <strong>Create API Key</strong> → 이름 "받아쓰기" → <strong>Copy</strong> (카드 등록 필요 없음)</li><li>복사만 하고 이 탭으로 돌아오세요. 엔진이 키를 찾아 자동으로 넣고 시험해 봅니다.</li></ol>`
        : `<ol class="steps"><li><strong>ChatGPT Pro 사용자</strong>: ChatGPT → 설정 → 결제(Billing)에서 "API 크레딧" 혜택을 먼저 신청하세요. (Plus는 대상 아님)</li><li>아래 <strong>키 만들기 페이지 열기</strong> → 같은 메일로 로그인 → <strong>Create new secret key</strong> → 복사</li><li>같은 사이트의 <strong>Limits</strong>에서 월 사용 한도를 걸어 두면 크레딧을 넘어 결제되는 일이 없어요.</li><li>복사만 하고 이 탭으로 돌아오면 엔진이 자동으로 넣고 시험해 봅니다.</li></ol>`}
      <div class="row wrap"><a class="btn accent" style="display:inline-flex;align-items:center;text-decoration:none" target="_blank" rel="noopener" id="keypage" href="${g ? 'https://console.groq.com/keys' : 'https://platform.openai.com/api-keys'}">키 만들기 페이지 열기 ↗</a></div>
      <div class="row wrap" style="margin-top:12px"><label for="key-in" class="small">직접 붙여 넣기</label><input id="key-in" class="input" type="password" style="flex:1 1 260px;width:auto" placeholder="${g ? 'gsk_' : 'sk-'}로 시작하는 키"><button class="btn dark" id="key-save">연결 확인</button></div>
      <div class="term" id="key-state" style="margin-top:14px">${st ? '◌ 키를 기다리는 중…' : '엔진이 꺼져 있어 키를 저장할 수 없어요. 01단계를 먼저 해 주세요.'}</div>
      <p class="small">키는 이 컴퓨터의 엔진에만 저장되고, 서버·관리자에게 보이지 않습니다. 자동 찾기는 이 화면을 연 뒤 3분 동안만 작동해요.</p>`;
    $$('#step-panel [data-k]').forEach((b) => b.onclick = () => { S.keyProv = b.dataset.k; renderConnect(); });
    $('#keypage').onclick = () => { if (S.engine) Eng.watchClipboard(true).catch(() => {}); };
    $('#key-save').onclick = async () => {
      const key = $('#key-in').value.trim(); if (!key) return;
      $('#key-state').textContent = '◌ 시험하는 중…';
      try { const r = await Eng.setConfig({ provider: S.keyProv, key, defaultProvider: S.keyProv }); $('#key-in').value = ''; savePrefs({ provider: S.keyProv }); $('#job-provider').value = S.keyProv; $('#key-state').innerHTML = `<span class="ok">✓</span> ${esc(r.message || '연결 완료')}`; }
      catch (e) { $('#key-state').textContent = '✕ ' + e.message; }
    };
    if (S.engine) Eng.watchClipboard(true).catch(() => {});
    renderKeyState();
  }
}
function renderKeyState() {
  const box = $('#key-state'); const st = S.engine; if (!box || !st) return;
  const c = st.clipboard || {};
  const lines = [];
  if (st.providers?.groq) lines.push('<span class="ok">✓</span> Groq 연결됨' + (st.keyInfo?.groq ? ' · ' + esc(st.keyInfo.groq) : ''));
  if (st.providers?.openai) lines.push('<span class="ok">✓</span> OpenAI 연결됨');
  if (c.watching) lines.push('◌ 클립보드에서 키를 찾는 중… (남은 ' + Math.max(0, Math.round(c.left || 0)) + '초)');
  if (c.last) lines.push(esc(c.last));
  if (lines.length) box.innerHTML = lines.join('<br>');
  if (c.found && !S._autoSaved) { S._autoSaved = true; savePrefs({ provider: c.found }); $('#job-provider').value = c.found; toast('✓ 키를 자동으로 연결했어요'); }
}

// ---------- 요청 ----------
$('#f-req').onsubmit = async (e) => {
  e.preventDefault();
  const diag = $('#req-diag').checked ? { ua: navigator.userAgent.slice(0, 200), app: APP_VERSION, engine: S.engine ? `${S.engine.version} ${S.engine.os}/${S.engine.arch}` : 'off' } : null;
  try {
    await addDoc(collection(db, 'requests'), { uid: S.user.uid, email: S.user.email, name: S.user.displayName || '', type: $('#req-type').value, message: $('#req-msg').value.trim().slice(0, 2000), diag, status: 'open', createdAt: serverTimestamp() });
    $('#req-msg').value = ''; $('#req-state').textContent = '✓ 보냈어요. 답변은 아래 "내 요청"에 표시됩니다.';
  } catch (err) { $('#req-state').textContent = '실패: ' + err.message; }
};
const reqType = { access: '승인 요청', feature: '기능 제안', bug: '오류 신고', help: '사용 도움', etc: '기타' };
function renderMyReqs(rows) {
  $('#my-reqs').innerHTML = rows.length ? rows.map((r) => `<div class="hitem"><div class="main"><div class="t">${esc(reqType[r.type] || r.type)} <span class="badge ${r.status === 'done' ? 'ok' : ''}">${r.status === 'done' ? '답변 완료' : '접수'}</span></div>
    <div>${esc(r.message)}</div>${r.reply ? `<div class="term" style="margin-top:8px">관리자: ${esc(r.reply)}</div>` : ''}<div class="s">${fmtDate(r.createdAt)}</div></div></div>`).join('') : '<p class="muted">보낸 요청이 없어요.</p>';
}
