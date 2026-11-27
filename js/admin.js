import { doc, setDoc, updateDoc, deleteDoc, onSnapshot, collection, collectionGroup, query, where, orderBy, limit, serverTimestamp, getDocs } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';

export function mountAdmin({ db, user, toast, esc, fmtDur, fmtDate, monthKey }) {
  const $ = (s) => document.querySelector(s);
  const A = { tab: 'pending', users: [], reqs: [], stats: [], events: [], devices: [], invites: [], config: {} };
  const unsubs = [];
  const month = monthKey();
  unsubs.push(onSnapshot(collection(db, 'users'), (qs) => { A.users = qs.docs.map((d) => ({ id: d.id, ...d.data() })); render(); }));
  unsubs.push(onSnapshot(query(collection(db, 'requests'), orderBy('createdAt', 'desc'), limit(150)), (qs) => { A.reqs = qs.docs.map((d) => ({ id: d.id, ...d.data() })); render(); }));
  unsubs.push(onSnapshot(query(collection(db, 'stats'), where('month', '==', month)), (qs) => { A.stats = qs.docs.map((d) => ({ id: d.id, ...d.data() })); render(); }));
  unsubs.push(onSnapshot(query(collection(db, 'events'), orderBy('at', 'desc'), limit(60)), (qs) => { A.events = qs.docs.map((d) => ({ id: d.id, ...d.data() })); render(); }));
  unsubs.push(onSnapshot(collection(db, 'invites'), (qs) => { A.invites = qs.docs.map((d) => ({ id: d.id, ...d.data() })); render(); }));
  unsubs.push(onSnapshot(doc(db, 'config', 'app'), (s) => { A.config = s.data() || {}; render(); }, () => {}));
  const loadDevices = () => getDocs(collectionGroup(db, 'devices')).then((qs) => { A.devices = qs.docs.map((d) => ({ id: d.id, uid: d.ref.parent.parent.id, ...d.data() })); render(); }).catch((e) => console.warn(e));
  loadDevices(); const devT = setInterval(loadDevices, 60000);

  document.querySelectorAll('#admin-seg button').forEach((b) => b.onclick = () => {
    A.tab = b.dataset.a; document.querySelectorAll('#admin-seg button').forEach((x) => x.classList.toggle('on', x === b)); render();
  });

  const statOf = (uid) => A.stats.find((s) => s.uid === uid) || {};
  const devsOf = (uid) => A.devices.filter((d) => d.uid === uid);
  const nameOf = (uid) => { const u = A.users.find((x) => x.id === uid); return u ? (u.name || u.email) : uid; };

  function kpis() {
    const approved = A.users.filter((u) => u.status === 'approved').length;
    const pending = A.users.filter((u) => u.status === 'pending').length;
    const openReq = A.reqs.filter((r) => r.status !== 'done').length;
    const sec = A.stats.reduce((a, s) => a + (s.seconds || 0), 0);
    $('#kpis').innerHTML = `<div class="kpi"><div class="k">승인된 사용자</div><div class="v">${approved}명</div></div>
      <div class="kpi ${pending ? 'hot' : ''}"><div class="k">승인 대기</div><div class="v">${pending}명</div></div>
      <div class="kpi ${openReq ? 'hot' : ''}"><div class="k">답 안 한 요청</div><div class="v">${openReq}건</div></div>
      <div class="kpi"><div class="k">이번 달 처리 시간</div><div class="v">${fmtDur(sec)}</div></div>`;
  }

  function render() {
    kpis();
    const B = $('#admin-body');
    if (A.tab === 'pending') {
      const rows = A.users.filter((u) => u.status === 'pending');
      B.innerHTML = `<h2 class="h2">승인 대기</h2>` + (rows.length ? rows.map((u) => `<div class="hitem"><div class="main"><div class="t">${esc(u.name)} <span class="s">${esc(u.email)}</span></div>
        <div>${esc(u.requestNote || '(남긴 말 없음)')}</div><div class="s">신청 ${fmtDate(u.createdAt)} · 이용 안내 동의 ${u.agreedAt ? '✓' : '✕'}</div></div>
        <button class="btn accent sm" data-approve="${u.id}">승인</button><button class="btn ghost sm" data-block="${u.id}">거절</button></div>`).join('') : '<p class="muted">기다리는 사람이 없어요.</p>');
    } else if (A.tab === 'users') {
      B.innerHTML = `<h2 class="h2">미리 승인할 메일 등록</h2>
        <form id="f-invite" class="row wrap"><label for="inv-mail" class="small">구글 메일</label><input id="inv-mail" type="email" class="input" style="flex:1 1 240px;width:auto" placeholder="family@gmail.com" required>
        <input id="inv-memo" class="input" style="flex:1 1 160px;width:auto" placeholder="메모 (예: 동생)" aria-label="메모"><button class="btn accent">등록</button></form>
        <p class="small">등록한 메일로 처음 로그인하면 승인 대기 없이 바로 쓸 수 있어요.</p>
        <div class="row wrap">${A.invites.map((i) => `<span class="badge">${esc(i.id)}${i.memo ? ' · ' + esc(i.memo) : ''} ${A.users.some((u) => u.email === i.id) ? '(가입함)' : '(미가입)'} <a href="#" data-uninvite="${esc(i.id)}">✕</a></span>`).join(' ') || '<span class="muted small">등록된 메일 없음</span>'}</div>
        <h2 class="h2">사용자 현황</h2><div class="tbl-wrap"><table class="tbl"><thead><tr><th>이름</th><th>메일</th><th>권한</th><th>상태</th><th>컴퓨터</th><th>이번 달</th><th>마지막 접속</th><th>관리</th></tr></thead><tbody>
        ${A.users.sort((a, b) => (b.lastSeen?.seconds || 0) - (a.lastSeen?.seconds || 0)).map((u) => { const s = statOf(u.id); const ds = devsOf(u.id); return `<tr>
          <td><strong>${esc(u.name)}</strong></td><td>${esc(u.email)}</td><td>${u.role === 'admin' ? '<span class="badge dark">관리자</span>' : '사용자'}</td>
          <td><span class="badge ${u.status === 'approved' ? 'ok' : 'warn'}">${{ approved: '사용 중', pending: '대기', blocked: '중지' }[u.status] || u.status}</span></td>
          <td>${ds.map((d) => `${esc(d.name)} <span class="s">${esc(d.os)}/${esc(d.arch)} v${esc(d.version)}${A.config.engineVersion && d.version !== A.config.engineVersion ? ' ⚠업데이트' : ''}</span>`).join('<br>') || '-'}</td>
          <td>${s.jobs || 0}건 · ${fmtDur(s.seconds || 0)}${s.errors ? ` · 오류 ${s.errors}` : ''}</td><td>${fmtDate(u.lastSeen)}</td>
          <td>${u.id === user.uid ? '(나)' : `${u.status === 'approved' ? `<button class="btn sm ghost" data-block="${u.id}">사용 중지</button>` : `<button class="btn sm accent" data-approve="${u.id}">사용 허용</button>`}
            <button class="btn sm" data-role="${u.id}">${u.role === 'admin' ? '관리자 해제' : '관리자 지정'}</button>`}</td></tr>`; }).join('')}
        </tbody></table></div><p class="small">관리자는 사용 시간·기기만 봅니다. 각자의 텍스트 내용과 API 키는 보이지 않습니다.</p>`;
      $('#f-invite').onsubmit = async (e) => { e.preventDefault(); const m = $('#inv-mail').value.trim().toLowerCase(); try { await setDoc(doc(db, 'invites', m), { memo: $('#inv-memo').value.trim().slice(0, 60), by: user.email, at: serverTimestamp() }); toast('등록했어요'); } catch (er) { toast(er.message); } };
    } else if (A.tab === 'reqs') {
      const t = { access: '승인 요청', feature: '기능 제안', bug: '오류 신고', help: '사용 도움', etc: '기타' };
      B.innerHTML = `<h2 class="h2">요청함</h2>` + (A.reqs.length ? A.reqs.map((r) => `<div class="hitem"><div class="main" style="cursor:default">
        <div class="t">${esc(t[r.type] || r.type)} · ${esc(r.name || r.email)} <span class="badge ${r.status === 'done' ? 'ok' : 'warn'}">${r.status === 'done' ? '완료' : '새 요청'}</span></div>
        <div>${esc(r.message)}</div>${r.diag ? `<div class="s">${esc(r.diag.engine)} · 앱 ${esc(r.diag.app)}</div>` : ''}<div class="s">${fmtDate(r.createdAt)}</div>
        ${r.reply ? `<div class="term" style="margin-top:6px">답변: ${esc(r.reply)}</div>` : `<div class="row wrap" style="margin-top:8px"><label class="small" for="rp-${r.id}">답변</label><input id="rp-${r.id}" class="input" style="flex:1 1 260px;width:auto"><button class="btn sm dark" data-reply="${r.id}">답변 보내기</button></div>`}
        </div><button class="btn sm ghost" data-delreq="${r.id}">삭제</button></div>`).join('') : '<p class="muted">요청이 없어요.</p>');
    } else if (A.tab === 'monitor') {
      const tot = (k) => A.stats.reduce((a, s) => a + (s[k] || 0), 0);
      const provs = [['p_local', '내 컴퓨터'], ['p_groq', 'Groq'], ['p_openai', 'OpenAI'], ['p_youtube', '유튜브 자막']];
      const pmax = Math.max(1, ...provs.map(([k]) => tot(k)));
      const modes = [['m_audio_text', '음원+텍스트'], ['m_audio', '음원'], ['m_video', '영상'], ['m_subs', '자막'], ['m_file', '파일']];
      const mmax = Math.max(1, ...modes.map(([k]) => tot(k)));
      const errByMsg = {}; A.events.forEach((e) => { const k = (e.step || '') + ' | ' + (e.message || '').slice(0, 80); errByMsg[k] = (errByMsg[k] || 0) + 1; });
      const outdated = A.devices.filter((d) => A.config.engineVersion && d.version !== A.config.engineVersion);
      B.innerHTML = `<h2 class="h2">${month.slice(0, 4)}년 ${+month.slice(4)}월 사용 현황</h2>
        <div class="cols" style="margin-top:0"><div class="col"><h3>변환 방식별 처리 시간</h3>${provs.map(([k, l]) => `<div class="small">${l} — ${fmtDur(tot(k))}</div><div class="bar"><i style="width:${tot(k) / pmax * 100}%"></i></div>`).join('')}</div>
        <div class="col"><h3>작업 종류별 건수</h3>${modes.map(([k, l]) => `<div class="small">${l} — ${tot(k)}건</div><div class="bar"><i style="width:${tot(k) / mmax * 100}%"></i></div>`).join('')}</div></div>
        <h3>사람별</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>이름</th><th>작업</th><th>처리 시간</th><th>오류</th><th>오류율</th></tr></thead><tbody>
        ${A.stats.sort((a, b) => (b.seconds || 0) - (a.seconds || 0)).map((s) => `<tr><td>${esc(nameOf(s.uid))}</td><td>${s.jobs || 0}</td><td>${fmtDur(s.seconds || 0)}</td><td>${s.errors || 0}</td><td>${(s.jobs || s.errors) ? Math.round((s.errors || 0) / ((s.jobs || 0) + (s.errors || 0)) * 100) : 0}%</td></tr>`).join('') || '<tr><td colspan="5">이번 달 기록 없음</td></tr>'}</tbody></table></div>
        <h3>자주 나는 오류 (시스템 개선용)</h3>${Object.entries(errByMsg).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => `<div class="small mono">${n}회 · ${esc(k)}</div>`).join('') || '<p class="muted">최근 오류 없음 👍</p>'}
        <h3>최근 오류 기록</h3><div class="tbl-wrap"><table class="tbl"><thead><tr><th>때</th><th>사람</th><th>단계</th><th>내용</th><th>환경</th></tr></thead><tbody>
        ${A.events.slice(0, 30).map((e) => `<tr><td>${fmtDate(e.at)}</td><td>${esc(nameOf(e.uid))}</td><td>${esc(e.step)}</td><td>${esc(e.message)}</td><td class="s">${esc(e.os)} 엔진 ${esc(e.engineVersion)}</td></tr>`).join('') || '<tr><td colspan="5">없음</td></tr>'}</tbody></table></div>
        <h3>엔진 업데이트가 필요한 컴퓨터</h3>${outdated.map((d) => `<div class="small">${esc(nameOf(d.uid))} · ${esc(d.name)} v${esc(d.version)}</div>`).join('') || '<p class="muted small">모두 최신이거나 최신 버전이 설정되지 않았어요.</p>'}`;
    } else {
      B.innerHTML = `<h2 class="h2">설정</h2><form id="f-cfg" class="stack">
        <label for="cfg-notice">모든 사용자에게 보일 공지 (비우면 숨김)</label><input id="cfg-notice" class="input" value="${esc(A.config.notice || '')}">
        <label for="cfg-ver">최신 엔진 버전 (이 버전보다 낮으면 "업데이트 필요" 표시)</label><input id="cfg-ver" class="input" value="${esc(A.config.engineVersion || '0.1.0')}">
        <button class="btn accent">저장</button></form>`;
      $('#f-cfg').onsubmit = async (e) => { e.preventDefault(); try { await setDoc(doc(db, 'config', 'app'), { notice: $('#cfg-notice').value.trim().slice(0, 300), engineVersion: $('#cfg-ver').value.trim(), updatedAt: serverTimestamp() }, { merge: true }); toast('저장했어요'); } catch (er) { toast(er.message); } };
    }
  }

  $('#admin-body').addEventListener('click', async (e) => {
    const t = e.target.closest('[data-approve],[data-block],[data-role],[data-reply],[data-delreq],[data-uninvite]'); if (!t) return;
    e.preventDefault();
    try {
      if (t.dataset.approve) await updateDoc(doc(db, 'users', t.dataset.approve), { status: 'approved', approvedAt: serverTimestamp(), approvedBy: user.email });
      else if (t.dataset.block) { if (confirm('이 사람의 사용을 중지할까요?')) await updateDoc(doc(db, 'users', t.dataset.block), { status: 'blocked' }); }
      else if (t.dataset.role) { const u = A.users.find((x) => x.id === t.dataset.role); await updateDoc(doc(db, 'users', u.id), { role: u.role === 'admin' ? 'user' : 'admin' }); }
      else if (t.dataset.reply) { const v = document.getElementById('rp-' + t.dataset.reply).value.trim(); if (!v) return; await updateDoc(doc(db, 'requests', t.dataset.reply), { reply: v.slice(0, 2000), status: 'done', repliedAt: serverTimestamp() }); toast('답변을 보냈어요'); }
      else if (t.dataset.delreq) { if (confirm('이 요청을 지울까요?')) await deleteDoc(doc(db, 'requests', t.dataset.delreq)); }
      else if (t.dataset.uninvite) await deleteDoc(doc(db, 'invites', t.dataset.uninvite));
    } catch (er) { toast('실패: ' + er.message); }
  });

  render();
  return () => { unsubs.forEach((f) => f()); clearInterval(devT); };
}
