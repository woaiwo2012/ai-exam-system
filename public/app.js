/* 客户端应用：通过 window.API 访问数据（后端优先，本地回退），UI 与逻辑与之前一致。 */
(function () {
  'use strict';

  const GRADES = ['小学', '初中', '高中'];
  const SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物', '历史', '地理', '政治'];
  const TYPES = [
    { k: 'single', label: '单选题' }, { k: 'multiple', label: '多选题' },
    { k: 'judge', label: '判断题' }, { k: 'fill', label: '填空题' },
    { k: 'subjective', label: '主观题' },
  ];

  /* ---------- 工具 ---------- */
  const $ = (id) => document.getElementById(id);
  function cu() { return API.getSession(); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function fmtAnswer(a) {
    if (a === undefined || a === null) return '—';
    if (typeof a === 'number') return String.fromCharCode(65 + a);
    if (Array.isArray(a)) return a.map((x) => String.fromCharCode(65 + Number(x))).join('、');
    return String(a);
  }
  function fmtCorrect(d) {
    const co = d.correctOptions;
    if (Array.isArray(co) && co.length) return co.map((x) => String.fromCharCode(65 + Number(x))).join('、');
    return fmtAnswer(d.correctAnswer);
  }
  function choiceBadge(d) {
    return d.autoGraded ? '<span class="tag ai">✓ 自动批改</span>' : '';
  }
  let toastTimer = null;
  function toast(msg, isErr) {
    // 优先写入登录页 error
    const ae = $('auth-error');
    if (ae) {
      ae.textContent = msg || '';
      ae.style.color = isErr ? '#ff6b6b' : '#37d399';
    }
    // 同时显示浮层提示（应用内也可见）
    let el = document.getElementById('float-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'float-toast';
      el.style.cssText = 'position:fixed;top:16px;left:50%;transform:translateX(-50%);z-index:999;padding:10px 24px;border-radius:10px;font-size:14px;font-weight:500;transition:opacity .25s;opacity:0;pointer-events:none;max-width:90%;text-align:center;';
      document.body.appendChild(el);
    }
    el.textContent = msg || '';
    el.style.background = isErr ? '#ffe0e0' : '#e0f7e0';
    el.style.color = isErr ? '#c0392b' : '#27ae60';
    el.style.boxShadow = isErr ? '0 4px 12px rgba(192,57,43,.25)' : '0 4px 12px rgba(39,174,96,.25)';
    el.style.opacity = '1';
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.style.opacity = '0'; }, 2500);
  }

  /* ---------- 视图切换 ---------- */
  function showAuth() { $('auth-view').classList.remove('hidden'); $('app-view').classList.add('hidden'); }
  function showApp() {
    $('auth-view').classList.add('hidden'); $('app-view').classList.remove('hidden');
    const u = cu();
    $('user-info').textContent = `${u.name}（${u.role === 'teacher' ? '老师' : '学生'}）`;
    renderNav(); renderMain();
  }

  function renderNav() {
    const u = cu();
    const nav = $('side-nav');
    const items = u.role === 'teacher'
      ? [['kp', '知识点管理'], ['gen', '智能组卷'], ['exams', '试卷库'], ['classes', '班级管理'], ['grade', '批改管理'], ['chat', '聊天']]
      : [['classes', '我的班级'], ['take', '可考试卷'], ['discussions', '讨论区'], ['chat', '聊天'], ['mine', '我的成绩']];
    nav.innerHTML = items.map(([k, l]) => `<button class="nav-item" data-view="${k}">${l}${k === 'chat' ? '<span id="chat-nav-badge" class="hidden" style="margin-left:4px;background:var(--primary);color:#fff;font-size:10px;border-radius:8px;padding:1px 6px"></span>' : ''}</button>`).join('');
    nav.querySelectorAll('.nav-item').forEach((b) => b.addEventListener('click', () => {
      nav.querySelectorAll('.nav-item').forEach((x) => x.classList.remove('active'));
      b.classList.add('active'); window.__view = b.dataset.view; renderMain();
    }));
    if (!window.__view) window.__view = items[0][0];
    // 激活与当前view匹配的导航项
    nav.querySelectorAll('.nav-item').forEach((b) => {
      if (b.dataset.view === window.__view) b.classList.add('active');
    });
  }

  async function renderMain() {
    const v = window.__view || (cu().role === 'teacher' ? 'kp' : 'classes');
    const map = {
      kp: viewKnowledge, gen: viewGenerate, exams: viewExams, classes: viewClasses, grade: viewGrade,
      take: viewTake, mine: viewMine, discussions: viewDiscussions, chat: viewChat,
    };
    try { await (map[v] || viewKnowledge)(); }
    catch (e) { toast('加载失败：' + (e.message || e), true); }
  }

  /* ================= 老师：知识点管理 ================= */
  async function viewKnowledge() {
    let kps = await API.listKnowledge();
    kps.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    let html = `<div class="card">
      <h3>导入知识点</h3>
      <div class="tabs">
        <button class="tab active" data-m="single">单个导入</button>
        <button class="tab" data-m="batch">批量导入</button>
      </div>
      <div id="kp-single">
        <div class="row">
          <select id="kp-grade"></select>
          <select id="kp-subject"></select>
        </div>
        <input id="kp-name" placeholder="知识点名称，如：一元二次方程" />
        <textarea id="kp-desc" placeholder="知识点说明（用于 AI 生成主观题与评分参考，可选）" rows="2"></textarea>
        <button class="btn primary" id="kp-add">添加知识点</button>
      </div>
      <div id="kp-batch" class="hidden">
        <textarea id="kp-batch-text" rows="6" placeholder="每行一条，格式：年级|学科|名称|说明&#10;例：初中|数学|勾股定理|直角三角形中两直角边平方和等于斜边平方"></textarea>
        <button class="btn primary" id="kp-batch-add">批量导入</button>
      </div>
    </div>
    <div class="card">
      <h3>知识点库（共 ${kps.length} 个）</h3>
      <div class="table-wrap"><table class="tbl"><thead><tr><th>年级</th><th>学科</th><th>名称</th><th>说明</th><th>操作</th></tr></thead>
      <tbody>${kps.map((k) => `<tr><td>${esc(k.grade)}</td><td>${esc(k.subject)}</td><td>${esc(k.name)}</td><td>${esc(k.desc || '')}</td><td><button class="btn small danger" data-kpid="${k.id}">删除</button></td></tr>`).join('')}</tbody></table></div>
    </div>`;
    $('main').innerHTML = html;
    const g = $('kp-grade'), s = $('kp-subject');
    GRADES.forEach((x) => g.insertAdjacentHTML('beforeend', `<option>${x}</option>`));
    SUBJECTS.forEach((x) => s.insertAdjacentHTML('beforeend', `<option>${x}</option>`));
    $('main').querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => {
      $('main').querySelectorAll('.tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      $('kp-single').classList.toggle('hidden', t.dataset.m !== 'single');
      $('kp-batch').classList.toggle('hidden', t.dataset.m !== 'batch');
    }));
    $('kp-add').addEventListener('click', async () => {
      const grade = g.value, subject = s.value, name = $('kp-name').value.trim(), desc = $('kp-desc').value.trim();
      if (!name) return toast('请填写知识点名称', true);
      await API.addKnowledge({ grade, subject, name, desc });
      toast('已添加知识点'); viewKnowledge();
    });
    $('kp-batch-add').addEventListener('click', async () => {
      const lines = $('kp-batch-text').value.split('\n').map((l) => l.trim()).filter(Boolean);
      const items = [];
      lines.forEach((line) => {
        const [grade, subject, name, desc] = line.split('|').map((x) => x.trim());
        if (grade && subject && name) items.push({ grade, subject, name, desc: desc || '' });
      });
      if (!items.length) return toast('没有可导入的有效行', true);
      const r = await API.addKnowledgeBulk(items);
      toast(`成功导入 ${r.added} 个知识点`); viewKnowledge();
    });
    // 删除按钮
    $('main').querySelectorAll('button[data-kpid]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('确认删除知识点「' + esc(b.dataset.kpid) + '」？该操作不可撤销。')) return;
      await API.deleteKnowledge(b.dataset.kpid);
      toast('已删除'); viewKnowledge();
    }));
  }

  /* ================= 老师：智能组卷 ================= */
  async function viewGenerate() {
    const kps = await API.listKnowledge();
    let html = `<div class="card">
      <h3>智能组卷</h3>
      <div class="row">
        <select id="g-grade"></select>
        <select id="g-subject"></select>
      </div>
      <div class="kp-pick" id="g-kps"><p class="hint">选择年级学科后，可勾选具体知识点（留空则按整个学科出题）。</p></div>
      <h4>各题型数量</h4>
      <div class="row counts">${TYPES.map((t) => `<label>${t.label}<input type="number" min="0" value="0" id="cnt-${t.k}" style="width:64px"></label>`).join('')}</div>
      <input id="g-title" placeholder="试卷标题（可选）" />
      <button class="btn primary" id="g-go">AI 生成试卷</button>
    </div>
    <div id="g-result"></div>`;
    $('main').innerHTML = html;
    const g = $('g-grade'), s = $('g-subject');
    GRADES.forEach((x) => g.insertAdjacentHTML('beforeend', `<option>${x}</option>`));
    SUBJECTS.forEach((x) => s.insertAdjacentHTML('beforeend', `<option>${x}</option>`));
    function refreshKps() {
      const list = kps.filter((k) => k.grade === g.value && k.subject === s.value);
      $('g-kps').innerHTML = list.length
        ? list.map((k) => `<label class="chk"><input type="checkbox" value="${k.id}"> ${esc(k.name)}</label>`).join('')
        : '<p class="hint">该年级学科暂无知识点，将按整个学科出题。</p>';
    }
    g.addEventListener('change', refreshKps); s.addEventListener('change', refreshKps); refreshKps();
    $('g-go').addEventListener('click', async () => {
      const grade = g.value, subject = s.value;
      const knowledgeIds = [...$('g-kps').querySelectorAll('input:checked')].map((c) => c.value);
      const counts = {}; TYPES.forEach((t) => { counts[t.k] = Number($('cnt-' + t.k).value) || 0; });
      if (Object.values(counts).every((v) => v === 0)) return toast('请至少设置一种题型数量', true);
      toast('AI 生成中…');
      const { id, exam } = await API.generateExam({ grade, subject, knowledgeIds, counts, title: $('g-title').value.trim() || undefined });
      renderExamPreview(exam, id, true);
    });
  }

  function renderExamPreview(exam, examId, isTeacher) {
    const box = $('g-result') || $('main').appendChild(document.createElement('div'));
    const gaps = exam.coverage.gaps.length ? `<p class="warn">⚠ 缺口提示：${exam.coverage.gaps.join('；')}</p>` : '<p class="ok">✅ 知识点已全覆盖</p>';
    let html = `<div class="card">
      <h3>${esc(exam.title)}</h3>
      <p class="hint">${esc(exam.grade || '')} ${esc(exam.subject || '')} · 共 ${exam.questions.length} 题 · 总分 ${exam.totalScore}</p>
      ${gaps}
      <div class="q-list">${exam.questions.map((q) => questionBlock(q, isTeacher)).join('')}</div>
      ${isTeacher ? `<button class="btn ghost" id="g-back">返回继续组卷</button>` : ''}
    </div>`;
    box.innerHTML = html;
    if (isTeacher) $('g-back').addEventListener('click', viewGenerate);
  }

  function questionBlock(q, showKey) {
    let body = '';
    if (q.options) {
      body = `<ol class="opts" type="A">${q.options.map((o, i) => `<li>${esc(o)}</li>`).join('')}</ol>`;
    }
    let key = '';
    if (showKey) {
      if (q.type === 'subjective') {
        key = `<div class="key"><b>参考答案：</b>${esc(q.answer)}</div>
               <div class="key"><b>评分参考：</b>${esc(q.rubric)}</div>
               <div class="key"><b>关键词：</b>${(q.keywords || []).map(esc).join('、')}</div>`;
      } else {
        key = `<div class="key"><b>答案：</b>${fmtAnswer(q.answer)}　<b>解析：</b>${esc(q.analysis || '')}</div>`;
      }
    }
    return `<div class="q"><div class="q-h">${q.seq}. [${q.typeLabel}]（${q.score}分）${q.generated ? '<span class="tag">AI生成</span>' : ''}</div>
      <div class="q-stem">${esc(q.stem)}</div>${body}${key}</div>`;
  }

  /* ================= 老师：试卷库 ================= */
  async function viewExams() {
    let exams = await API.listExams();
    if (!window.__examsSort) window.__examsSort = 'time';
    if (!window.__examsOrder) window.__examsOrder = 'desc';
    const sortBy = window.__examsSort === 'name' ? 'name' : 'time';
    const order = window.__examsOrder === 'asc' ? 'asc' : 'desc';
    const sorted = [...exams].sort((a, b) => {
      let cmp = 0;
      if (sortBy === 'name') cmp = a.title.localeCompare(b.title, 'zh-CN');
      else cmp = new Date(a.createdAt || 0) - new Date(b.createdAt || 0);
      return order === 'asc' ? cmp : -cmp;
    });
    let html = `<div class="card"><h3>试卷库（共 ${exams.length} 份）</h3>
      <div class="row" style="margin-bottom:12px">
        <label>排序：</label>
        <label><input type="radio" name="exam-sort" value="time" ${sortBy==='time'?'checked':''}> 按时间</label>
        <label><input type="radio" name="exam-sort" value="name" ${sortBy==='name'?'checked':''}> 按名称</label>
        <span style="margin:0 8px">|</span>
        <label><input type="radio" name="exam-order" value="desc" ${order==='desc'?'checked':''}> 倒序</label>
        <label><input type="radio" name="exam-order" value="asc" ${order==='asc'?'checked':''}> 正序</label>
      </div>`;
    if (!exams.length) html += '<p class="hint">还没有试卷，去「智能组卷」生成一份吧。</p>';
    html += `<div class="cards">${sorted.map((e) => {
      const isVisible = e.visibleToStudents !== false;
      return `<div class="mini-card" style="position:relative">
        <div class="mc-title">${esc(e.title)}</div>
        <div class="hint">${esc(e.grade || '')} ${esc(e.subject || '')} · ${e.questions.length}题 · ${e.totalScore}分</div>
        <div class="hint" style="font-size:11px">${e.createdAt ? new Date(e.createdAt).toLocaleDateString('zh-CN') : ''}　
          <span style="color:${isVisible ? 'var(--ok)' : 'var(--bad)'}">${isVisible ? '学生可见 ✓' : '学生隐藏 ✗'}</span>
        </div>
        <div class="row" style="gap:6px;margin-top:8px">
          <button class="btn small" data-id="${e.id}" data-action="view">查看试卷</button>
          <button class="btn small ${isVisible?'ghost':'primary'}" data-id="${e.id}" data-action="toggle-vis">${isVisible ? '隐藏' : '可见'}</button>
          <button class="btn small danger" data-id="${e.id}" data-action="delete">删除</button>
        </div>
      </div>`;
    }).join('')}</div></div>`;
    $('main').innerHTML = html;
    // 排序/顺序单选按钮事件
    $('main').querySelectorAll('input[name="exam-sort"]').forEach((r) => r.addEventListener('change', () => {
      window.__examsSort = r.value; viewExams();
    }));
    $('main').querySelectorAll('input[name="exam-order"]').forEach((r) => r.addEventListener('change', () => {
      window.__examsOrder = r.value; viewExams();
    }));
    $('main').querySelectorAll('button[data-action="view"]').forEach((b) => b.addEventListener('click', () => viewExamDetail(b.dataset.id)));
    $('main').querySelectorAll('button[data-action="toggle-vis"]').forEach((b) => b.addEventListener('click', async () => {
      const e = exams.find((x) => x.id === b.dataset.id);
      const newVis = e.visibleToStudents === false;
      await API.setExamVisibility(b.dataset.id, newVis);
      toast(newVis ? '已设为学生可见' : '已隐藏（学生将看不到）');
      viewExams();
    }));
    $('main').querySelectorAll('button[data-action="delete"]').forEach((b) => b.addEventListener('click', async () => {
      if (!confirm('确认删除此试卷？此操作不可撤销。')) return;
      await API.deleteExam(b.dataset.id);
      toast('已删除');
      viewExams();
    }));
  }

  /* ================= 老师/学生：试卷详情（下一级菜单） ================= */
  async function viewExamDetail(id) {
    const e = await API.getExam(id);
    if (!e) return;
    const u = cu();
    const isTeacher = u.role === 'teacher';
    let assignedClasses = [];
    if (isTeacher) {
      const classes = await API.listClasses();
      assignedClasses = classes.filter((c) => c.examIds.includes(id));
    }
    let actions = '';
    if (isTeacher) {
      actions = `<div class="row">
        <button class="btn primary" id="assign-class">发布到班级</button>
        <button class="btn ghost" id="del-exam">删除试卷</button>
        <button class="btn ghost" id="back-exams">返回试卷库</button>
      </div>`;
    } else {
      actions = `<button class="btn ghost" id="back-exams">返回</button>`;
    }
    const assignedLine = assignedClasses.length
      ? `<p class="hint">已发布到：${assignedClasses.map((c) => esc(c.name)).join('、')}</p>`
      : (isTeacher ? '<p class="hint">尚未发布到任何班级。</p>' : '');
    let html = `<div class="card">
      <h3>${esc(e.title)}</h3>
      <p class="hint">${esc(e.grade || '')} ${esc(e.subject || '')} · 共 ${e.questions.length} 题 · 总分 ${e.totalScore}</p>
      ${assignedLine}
      <div class="q-list">${e.questions.map((q) => questionBlock(q, isTeacher)).join('')}</div>
      ${actions}
    </div>`;
    $('main').innerHTML = html;
    if (isTeacher) {
      $('assign-class').addEventListener('click', () => assignExamToClass(id));
      $('del-exam').addEventListener('click', async () => {
        if (!window.confirm('确定删除该试卷？此操作不可恢复。')) return;
        await API.deleteExam(id);
        toast('已删除试卷'); viewExams();
      });
    }
    $('back-exams').addEventListener('click', viewExams);
  }

  /* ================= 老师：批改管理 ================= */
  async function viewGrade() {
    const subs = await API.listAllSubmissions();
    let html = `<div class="card"><h3>批改管理（共 ${subs.length} 份提交）</h3>`;
    if (!subs.length) html += '<p class="hint">暂无学生提交。</p>';
    html += `<div class="cards">${subs.map((s) => `<div class="mini-card">
      <div class="mc-title">${esc(s.examTitle)}</div>
      <div class="hint">学生：${esc(s.studentName)} · 状态：${s.status === 'reviewed' ? '已复核' : '待复核'}</div>
      <div class="hint">当前得分：${s.finalTotal}/${s.result.totalScore}</div>
      <button class="btn small" data-id="${s.id}">${s.status === 'reviewed' ? '查看/调整' : '去批改'}</button>
    </div>`).join('')}</div></div>`;
    $('main').innerHTML = html;
    $('main').querySelectorAll('button[data-id]').forEach((b) => b.addEventListener('click', () => openGrade(subs.find((x) => x.id === b.dataset.id))));
  }

  async function openGrade(sub) {
    if (!sub) return;
    const exam = await API.getExam(sub.examId); // 老师视角，含答案
    const adj = sub.adjustments || {};
    let html = `<div class="card"><h3>批改：${esc(sub.examTitle)}</h3>
      <p class="hint">学生：${esc(sub.studentName)} · 提交时间：${new Date(sub.submittedAt).toLocaleString('zh-CN')}</p>
      <div class="q-list">${sub.result.details.map((d) => {
        const q = exam.questions.find((x) => x.seq === d.seq);
        let studentAns = d.studentAnswer;
        if (Array.isArray(studentAns)) studentAns = studentAns.map((x) => String.fromCharCode(65 + Number(x))).join('、');
        let controls = '';
        if (d.type === 'subjective') {
          const cur = adj[d.seq] != null ? adj[d.seq] : d.obtained;
          controls = `<div class="key"><b>AI 建议评分：</b>${d.obtained}/${d.fullScore}　命中关键词：${(d.keywordsHit || []).map(esc).join('、') || '无'}</div>
            <div class="key"><b>评分参考：</b>${esc(d.rubric)}</div>
            <div class="row"><label>老师复核得分（满分${d.fullScore}）：</label><input type="number" min="0" max="${d.fullScore}" value="${cur}" data-seq="${d.seq}" class="adj" style="width:80px"></div>`;
        } else {
          controls = `<div class="key"><b>正确答案：</b>${fmtCorrect(d)}（${d.obtained === d.fullScore ? '已自动判对 ✓' : '已自动判错 ✗'}）　<b>解析：</b>${esc(d.analysis || '')}</div>`;
        }
        return `<div class="q"><div class="q-h">${d.seq}. [${d.typeLabel}]（${d.fullScore}分）${d.type === 'subjective' ? '<span class="tag">主观</span>' : (d.obtained === d.fullScore ? '<span class="tag ok">对</span>' : '<span class="tag bad">错</span>')}${choiceBadge(d)}</div>
          <div class="q-stem">${esc(q.stem)}</div>
          ${q.options ? `<ol class="opts" type="A">${q.options.map((o, j) => `<li class="${d.correctOptions && d.correctOptions.indexOf(j) >= 0 ? 'correct' : ''}">${esc(o)}</li>`).join('')}</ol>` : ''}
          <div class="key"><b>学生作答：</b>${esc(studentAns == null ? '（未答）' : studentAns)}</div>
          ${controls}</div>`;
      }).join('')}</div>
      <div class="row"><button class="btn primary" id="g-confirm">确认复核</button><span id="g-final"></span></div>
    </div>`;
    openModal('批改试卷', html);
    window.__gradingSub = sub;
    $('modal-body').querySelectorAll('.adj').forEach((inp) => inp.addEventListener('input', updateFinal));
    updateFinal();
    $('g-confirm').addEventListener('click', async () => {
      const adjustments = [];
      $('modal-body').querySelectorAll('.adj').forEach((inp) => { adjustments.push({ seq: Number(inp.dataset.seq), obtained: Number(inp.value) || 0 }); });
      await API.adjustSubmission(sub.id, adjustments);
      closeModal(); toast('已复核'); viewGrade();
    });
  }
  function updateFinal() {
    if (!window.__openSub) return;
    const subs = API.getSession(); // noop guard
    const sub = window.__gradingSub;
    if (!sub) return;
    const adjustments = {};
    document.querySelectorAll('.adj').forEach((inp) => { adjustments[inp.dataset.seq] = Number(inp.value) || 0; });
    const finalTotal = sub.result.details.reduce((sum, d) => sum + (d.type === 'subjective' ? (adjustments[d.seq] != null ? adjustments[d.seq] : d.obtained) : d.obtained), 0);
    const f = $('g-final'); if (f) f.textContent = `复核总分：${finalTotal}/${sub.result.totalScore}`;
  }

  /* ================= 学生：可考试卷（仅本班发布） ================= */
  async function viewTake() {
    const me = cu().username;
    const exams = await API.listExams();
    const subs = await API.listMySubmissions();
    let html = `<div class="card"><h3>可考试卷（${exams.length} 份）</h3>`;
    if (!exams.length) {
      const myClasses = await API.listClasses();
      html += myClasses.length
        ? '<p class="hint">你所在班级的老师还没有发布试卷，过会儿再来看看。</p>'
        : '<p class="hint">你还没有可考的试卷。请先到「我的班级」输入老师给的邀请码加入班级，老师发布的试卷会显示在这里。</p>';
    }
    html += `<div class="cards">${exams.map((e) => {
      const done = subs.find((x) => x.examId === e.id && x.student === me);
      return `<div class="mini-card">
        <div class="mc-title">${esc(e.title)}</div>
        <div class="hint">${esc(e.grade || '')} ${esc(e.subject || '')} · ${e.questions.length}题 · ${e.totalScore}分</div>
        ${done ? `<div class="hint">已提交（${done.status === 'reviewed' ? '已复核 ' + done.finalTotal + '分' : '待复核'}）</div><button class="btn small ghost" data-view="${e.id}">查看答卷</button>` : `<button class="btn small primary" data-take="${e.id}">开始答题</button>`}
      </div>`;
    }).join('')}</div></div>`;
    $('main').innerHTML = html;
    $('main').querySelectorAll('button[data-take]').forEach((b) => b.addEventListener('click', () => startExam(b.dataset.take)));
    $('main').querySelectorAll('button[data-view]').forEach((b) => b.addEventListener('click', () => viewResult(b.dataset.view, me)));
  }

  async function startExam(examId) {
    const e = await API.getExam(examId);
    if (!e) return;
    const me = cu();
    const questions = e.questions.map((q) => ({
      seq: q.seq, type: q.type, typeLabel: q.typeLabel, stem: q.stem, options: q.options, score: q.score,
    }));
    let html = `<div class="card"><h3>${esc(e.title)}</h3><p class="hint">${esc(e.grade || '')} ${esc(e.subject || '')} · 共 ${questions.length} 题 · 总分 ${e.totalScore}</p>
      <div class="q-list">${questions.map((q) => {
        let input = '';
        if (q.type === 'single' || q.type === 'judge') {
          const opts = q.type === 'judge' ? ['正确', '错误'] : q.options;
          input = `<div class="opts">${opts.map((o, i) => `<label class="rd"><input type="${q.type === 'single' ? 'radio' : 'radio'}" name="a${q.seq}" value="${i}"> ${q.type === 'judge' ? o : String.fromCharCode(65 + i) + '. ' + esc(o)}</label>`).join('')}</div>`;
        } else if (q.type === 'multiple') {
          input = `<div class="opts">${q.options.map((o, i) => `<label class="rd"><input type="checkbox" name="a${q.seq}" value="${i}"> ${String.fromCharCode(65 + i)}. ${esc(o)}</label>`).join('')}</div>`;
        } else if (q.type === 'fill') {
          input = `<input class="fill-in" name="a${q.seq}" placeholder="请填写答案" />`;
        } else {
          input = `<textarea class="sub-in" name="a${q.seq}" rows="4" placeholder="请作答，AI 将根据关键词给出评分参考"></textarea>`;
        }
        return `<div class="q"><div class="q-h">${q.seq}. [${q.typeLabel}]（${q.score}分）</div><div class="q-stem">${esc(q.stem)}</div>${input}</div>`;
      }).join('')}</div>
      <button class="btn primary" id="submit-exam">提交试卷</button></div>`;
    openModal('答题：' + e.title, html);
    $('submit-exam').addEventListener('click', async () => {
      const answers = e.questions.map((q) => {
        if (q.type === 'multiple') {
          const vals = [...document.querySelectorAll(`input[name="a${q.seq}"]:checked`)].map((x) => Number(x.value));
          return { seq: q.seq, answer: vals };
        }
        const el = document.querySelector(`[name="a${q.seq}"]`);
        let v = el ? el.value : '';
        if (q.type === 'single' || q.type === 'judge') {
          const checked = document.querySelector(`input[name="a${q.seq}"]:checked`);
          v = checked ? Number(checked.value) : '';
          if (q.type === 'judge') v = checked ? (checked.value === '0') : '';
        }
        return { seq: q.seq, answer: v };
      });
      const sub = await API.submitExam(e.id, answers);
      closeModal(); viewResult(e.id, me.username);
    });
  }

  async function viewResult(examId, me) {
    const subs = await API.listMySubmissions();
    const s = subs.find((x) => x.examId === examId && x.student === me);
    if (!s) return;
    const snap = s.examSnapshot || { questions: [] };
    let html = `<div class="card"><h3>${esc(s.examTitle)} · 成绩</h3>
      <p class="hint">状态：${s.status === 'reviewed' ? '已复核' : '待老师复核（客观题已自动批改，主观题显示 AI 建议分）'}${s.result.choiceAutoGraded ? ' · <span class="ok-note">选择题已自动批改 ✓</span>' : ''}</p>
      <div class="score-big">${s.finalTotal} <span>/ ${s.result.totalScore}</span>${s.finalTotal === s.result.totalScore ? '<span class="full-mark large">满分 100</span>' : ''}</div>
      <div class="q-list">${s.result.details.map((d) => {
        const q = snap.questions.find((x) => x.seq === d.seq);
        let studentAns = d.studentAnswer;
        if (Array.isArray(studentAns)) studentAns = studentAns.map((x) => String.fromCharCode(65 + Number(x))).join('、');
        let fb = '';
        if (d.type === 'subjective') {
          fb = `<div class="key"><b>AI 建议：</b>${d.obtained}/${d.fullScore}${s.status === 'reviewed' ? '（老师复核 ' + (s.adjustments && s.adjustments[d.seq] != null ? s.adjustments[d.seq] : d.obtained) + '）' : ''}　命中关键词：${(d.keywordsHit || []).map(esc).join('、') || '无'}</div>
            <div class="key"><b>评分参考：</b>${esc(d.rubric)}</div>`;
        } else {
          fb = `<div class="key"><b>正确答案：</b>${fmtCorrect(d)}（${d.obtained === d.fullScore ? '已自动判对 ✓' : '已自动判错 ✗'}）　<b>解析：</b>${esc(d.analysis || '')}</div>`;
        }
        return `<div class="q"><div class="q-h">${d.seq}. [${d.typeLabel}]（${d.fullScore}分）${d.type === 'subjective' ? '<span class="tag">主观</span>' : (d.obtained === d.fullScore ? '<span class="tag ok">对</span>' : '<span class="tag bad">错</span>')}${choiceBadge(d)}</div>
          <div class="q-stem">${esc(q ? q.stem : '')}</div>
          ${q && q.options ? `<ol class="opts" type="A">${q.options.map((o, j) => `<li class="${d.correctOptions && d.correctOptions.indexOf(j) >= 0 ? 'correct' : ''}">${esc(o)}</li>`).join('')}</ol>` : ''}
          <div class="key"><b>你的作答：</b>${esc(studentAns == null ? '（未答）' : studentAns)}</div>${fb}</div>`;
      }).join('')}</div>
      <button class="btn ghost" id="back-take">返回</button></div>`;
    $('main').innerHTML = html;
    $('back-take').addEventListener('click', viewTake);
  }

  /* ================= 学生：我的成绩 ================= */
  async function viewMine() {
    const me = cu().username;
    const subs = await API.listMySubmissions();
    let html = `<div class="card"><h3>我的成绩（共 ${subs.length} 份）</h3>`;
    if (!subs.length) html += '<p class="hint">还没有成绩记录。</p>';
    html += `<div class="cards">${subs.map((s) => `<div class="mini-card">
      <div class="mc-title">${esc(s.examTitle)}</div>
      <div class="hint">${s.finalTotal}/${s.result.totalScore} 分${s.finalTotal === s.result.totalScore ? ' <span class="full-mark">满分</span>' : ''} · ${s.status === 'reviewed' ? '已复核' : '待复核'}</div>
      <button class="btn small" data-id="${s.id}">查看详情</button>
    </div>`).join('')}</div></div>`;
    $('main').innerHTML = html;
    $('main').querySelectorAll('button[data-id]').forEach((b) => b.addEventListener('click', () => {
      const s = subs.find((x) => x.id === b.dataset.id);
      if (s) viewResult(s.examId, me);
    }));
  }

  /* ================= 班级制度 ================= */
  async function viewClasses() {
    if (cu().role === 'teacher') viewTeacherClasses();
    else viewStudentClasses();
  }

  async function viewTeacherClasses() {
    const classes = await API.listClasses();
    let html = `<div class="card">
      <h3>班级管理</h3>
      <div class="row">
        <input id="new-class-name" placeholder="新班级名称，如：初三(2)班数学" />
        <button class="btn primary" id="new-class">创建班级</button>
      </div>
      <p class="hint">创建后获得邀请码，把邀请码发给学生，学生在「我的班级」输入邀请码即可加入；再把试卷「发布到班级」，学生就能在「可考试卷」看到。</p>
    </div>
    <div class="card"><h3>我的班级（${classes.length}）</h3>
      ${classes.length ? `<div class="cards">${classes.map(classCard).join('')}</div>` : '<p class="hint">还没有班级，先创建一个吧。</p>'}
    </div>`;
    $('main').innerHTML = html;
    $('new-class').addEventListener('click', async () => {
      const name = $('new-class-name').value.trim();
      if (!name) return toast('请填写班级名称', true);
      const cls = await API.createClass(name);
      toast('班级已创建，邀请码：' + cls.code);
      viewTeacherClasses();
    });
    $('main').querySelectorAll('button[data-class]').forEach((b) => b.addEventListener('click', () => viewClassDetail(b.dataset.class)));
  }

  function classCard(c) {
    return `<div class="mini-card">
      <div class="mc-title">${esc(c.name)}</div>
      <div class="hint">邀请码：<b class="code">${esc(c.code)}</b> · 学生 ${c.students.length} 人 · 试卷 ${c.examIds.length} 份</div>
      <button class="btn small" data-class="${c.id}">管理班级</button>
    </div>`;
  }

  async function viewClassDetail(id) {
    const { class: c, exams } = await API.getClass(id);
    if (!c) return;
    const assigned = exams || [];
    let html = `<div class="card">
      <h3>${esc(c.name)}</h3>
      <p class="hint">邀请码：<b class="code">${esc(c.code)}</b>（分享给学生加入班级）</p>
      <div class="row">
        <button class="btn primary" id="add-exam">添加试卷</button>
        <button class="btn ghost" id="copy-code">复制邀请码</button>
        <button class="btn ghost" id="back-classes">返回班级列表</button>
      </div>
      <h4>班级学生（${c.students.length}）</h4>
      ${c.students.length ? `<div class="chips">${c.students.map((s) => `<span class="chip">${esc(s)}</span>`).join('')}</div>` : '<p class="hint">暂无学生加入，把邀请码发给学生吧。</p>'}
      <h4>已发布试卷（${assigned.length}）</h4>
      ${assigned.length ? `<div class="cards">${assigned.map((e) => `<div class="mini-card"><div class="mc-title">${esc(e.title)}</div><div class="hint">${e.questionCount}题 · ${e.totalScore}分</div><button class="btn small ghost" data-unassign="${e.id}">取消发布</button></div>`).join('')}</div>` : '<p class="hint">尚未发布试卷，点「添加试卷」。</p>'}
    </div>`;
    $('main').innerHTML = html;
    $('add-exam').addEventListener('click', () => addExamToClass(id));
    $('copy-code').addEventListener('click', () => {
      if (navigator.clipboard) navigator.clipboard.writeText(c.code).catch(() => {});
      toast('邀请码：' + c.code + '（已尝试复制）');
    });
    $('back-classes').addEventListener('click', viewTeacherClasses);
    $('main').querySelectorAll('button[data-unassign]').forEach((b) => b.addEventListener('click', async () => {
      await API.unassignExam(id, b.dataset.unassign);
      toast('已取消发布'); viewClassDetail(id);
    }));
  }

  async function assignExamToClass(examId) {
    const exam = await API.getExam(examId);
    const classes = await API.listClasses();
    if (!classes.length) return toast('你还没有班级，请先在「班级管理」创建班级', true);
    const body = `<p class="hint">选择要发布《${esc(exam.title)}》的班级（勾选即发布，取消即撤回）：</p>
      <div class="chk-list">${classes.map((c) => `<label class="chk"><input type="checkbox" value="${c.id}" ${c.examIds.includes(examId) ? 'checked' : ''}> ${esc(c.name)} <span class="hint">(${esc(c.code)})</span></label>`).join('')}</div>
      <div class="row"><button class="btn primary" id="do-assign">确认发布</button></div>`;
    openModal('发布到班级', body);
    $('do-assign').addEventListener('click', async () => {
      const sel = [...document.querySelectorAll('#modal-body input:checked')].map((x) => x.value);
      // 对每个班级计算最终试卷集合（含/不含本试卷）
      for (const c of classes) {
        let ids = c.examIds.filter((id) => id !== examId);
        if (sel.includes(c.id)) ids.push(examId);
        await API.assignExams(c.id, ids);
      }
      closeModal();
      toast('已发布到 ' + sel.length + ' 个班级');
      viewExamDetail(examId);
    });
  }

  async function addExamToClass(classId) {
    const exams = await API.listExams();
    const { class: c, exams: assigned } = await API.getClass(classId);
    if (!exams.length) return toast('试卷库还没有试卷，请先去组卷', true);
    const assignedIds = new Set((assigned || []).map((e) => e.id));
    const body = `<p class="hint">选择要加入《${esc(c.name)}》的试卷（勾选即加入，取消即移除）：</p>
      <div class="chk-list">${exams.map((e) => `<label class="chk"><input type="checkbox" value="${e.id}" ${assignedIds.has(e.id) ? 'checked' : ''}> ${esc(e.title)} <span class="hint">(${e.questions.length}题)</span></label>`).join('')}</div>
      <div class="row"><button class="btn primary" id="do-add">确认添加</button></div>`;
    openModal('添加试卷', body);
    $('do-add').addEventListener('click', async () => {
      const sel = [...document.querySelectorAll('#modal-body input:checked')].map((x) => x.value);
      await API.assignExams(classId, sel);
      closeModal();
      toast('已添加 ' + sel.length + ' 份试卷');
      viewClassDetail(classId);
    });
  }

  async function viewStudentClasses() {
    const me = cu().username;
    const myClasses = await API.listClasses();
    let html = `<div class="card">
      <h3>我的班级</h3>
      <div class="row">
        <input id="join-code" placeholder="输入老师给的班级邀请码" />
        <button class="btn primary" id="join-btn">加入班级</button>
      </div>
    </div>
    <div class="card"><h3>我已加入的班级（${myClasses.length}）</h3>
      ${myClasses.length ? myClasses.map((c) => {
        const examCount = (c.examIds || []).length;
        return `<div class="mini-card">
          <div class="mc-title">${esc(c.name)}</div>
          <div class="hint">老师：${esc(c.teacherName)} · ${c.students.length}位学生 · ${examCount}份试卷</div>
          <button class="btn small primary" data-go-take="${c.id}">去可考试卷</button>
        </div>`;
      }).join('') : '<p class="hint">还没有加入任何班级，输入老师给的邀请码加入吧。</p>'}
    </div>`;
    $('main').innerHTML = html;
    $('join-btn').addEventListener('click', async () => {
      const code = $('join-code').value.trim();
      if (!code) return toast('请输入邀请码', true);
      try {
        const cls = await API.joinClass(code);
        toast('✅ 已加入班级：' + cls.name);
        viewStudentClasses();
      } catch (e) {
        const msg = e.message || '';
        if (msg.includes('无效')) {
          if (API.mode === 'local') toast('❌ 邀请码无效。老师若通过 http://localhost:3000 创建班级，请使用同一网址访问，或请老师在当前浏览器重新创建班级。', true);
          else toast('❌ 邀请码无效，请检查后重新输入', true);
        }
        else if (msg.includes('已在')) toast('你已在该班级中');
        else toast('❌ 加入失败: ' + msg, true);
      }
    });
    $('main').querySelectorAll('button[data-go-take]').forEach((b) => b.addEventListener('click', () => { window.__view = 'take'; renderNav(); renderMain(); }));
  }

  /* ================= 讨论区 ================= */
  async function viewDiscussions() {
    let list = [];
    try { list = await API.listDiscussions(); } catch (e) { toast('加载讨论失败: ' + e.message, true); }
    let html = `<div class="card"><h3>班级讨论区</h3>
      <button class="btn primary" id="new-disc-btn">+ 发起新讨论</button></div>
      <div class="disc-list">`;
    if (!list.length) html += '<div class="card"><p class="hint">暂无讨论，点击上方按钮发起第一个讨论吧。</p></div>';
    list.forEach((d) => {
      html += `<div class="disc-card" data-disc-id="${d.id}">
        <div class="dc-title">${esc(d.title)}</div>
        <div class="dc-meta">
          <span>${esc(d.createdByName)}</span>
          <span>${new Date(d.createdAt).toLocaleString('zh-CN')}</span>
          <span class="badge">${(d.comments || []).length} 条评论</span>
        </div>
      </div>`;
    });
    html += '</div>';
    $('main').innerHTML = html;
    $('new-disc-btn').addEventListener('click', showCreateDiscussion);
    $('main').querySelectorAll('.disc-card').forEach((c) => c.addEventListener('click', () => viewDiscussionDetail(c.dataset.discId)));
  }

  async function showCreateDiscussion() {
    try {
      const classes = await API.listClasses();
      if (!classes.length) return toast('请先加入一个班级', true);
      let html = `<div class="card"><h3>发起新讨论</h3>
        <div class="form">
          <label>选择班级</label>
          <select id="disc-class">${classes.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('')}</select>
          <input id="disc-title" placeholder="讨论标题" />
          <textarea id="disc-content" placeholder="讨论内容" rows="6"></textarea>
          <div class="row"><button class="btn primary" id="disc-submit">发布</button><button class="btn" id="disc-cancel">取消</button></div>
        </div></div>`;
      $('main').innerHTML = html;
      $('disc-submit').addEventListener('click', async () => {
        const title = $('disc-title').value.trim(), content = $('disc-content').value.trim();
        const classId = $('disc-class').value;
        if (!title) return toast('请输入标题', true);
        if (!content) return toast('请输入内容', true);
        try {
          await API.createDiscussion(title, content, classId);
          toast('讨论已发布');
          viewDiscussions();
        } catch (e) { toast(e.message || '发布失败', true); }
      });
      $('disc-cancel').addEventListener('click', viewDiscussions);
    } catch (e) { toast('加载班级失败: ' + (e.message || '请刷新重试'), true); }
  }

  async function viewDiscussionDetail(id) {
    let list = [];
    try { list = await API.listDiscussions(); } catch (e) { return toast('加载失败: ' + e.message, true); }
    const d = list.find((x) => x.id === id);
    if (!d) return toast('讨论不存在', true);
    let html = `<div class="card"><div class="disc-detail">
      <div class="dd-title">${esc(d.title)}</div>
      <div class="dd-content">${esc(d.content)}</div>
      <div class="dd-meta">
        <span>${esc(d.createdByName)}</span>
        <span>${new Date(d.createdAt).toLocaleString('zh-CN')}</span>
        ${d.createdBy === cu().username ? `<span class="cmt-del" data-del-disc="${d.id}">删除</span>` : ''}
      </div>
      <h4>评论（${(d.comments || []).length}）</h4>
      <div id="comments">${(d.comments || []).map((c) => `<div class="comment">
        <div class="cmt-meta">${esc(c.authorName)} ${new Date(c.createdAt).toLocaleString('zh-CN')}
          ${c.author === cu().username ? `<span class="cmt-del" data-del-cmt="${c.id}">删除</span>` : ''}
        </div>
        <div class="cmt-text">${esc(c.content)}</div>
      </div>`).join('')}</div>
      <div class="row" style="margin-top:12px"><input id="cmt-input" placeholder="写下你的评论..." style="flex:1" /><button class="btn primary" id="cmt-submit">评论</button></div>
    </div></div>
    <button class="btn" id="disc-back" style="margin-top:8px">← 返回讨论区</button>`;
    $('main').innerHTML = html;
    $('disc-back').addEventListener('click', viewDiscussions);
    $('cmt-submit').addEventListener('click', async () => {
      const content = $('cmt-input').value.trim();
      if (!content) return toast('请输入评论内容', true);
      await API.addDiscussionComment(id, content);
      toast('评论成功');
      viewDiscussionDetail(id);
    });
    $('main').querySelectorAll('[data-del-disc]').forEach((el) => el.addEventListener('click', async () => {
      if (confirm('确定删除该讨论吗？')) { await API.deleteDiscussion(el.dataset.delDisc); toast('已删除'); viewDiscussions(); }
    }));
    $('main').querySelectorAll('[data-del-cmt]').forEach((el) => el.addEventListener('click', async () => {
      if (confirm('确定删除该评论吗？')) { await API.deleteComment(id, el.dataset.delCmt); toast('已删除'); viewDiscussionDetail(id); }
    }));
  }

  /* ================= 聊天 ================= */
  let chatPollTimer = null;

  async function viewChat() {
    let friends = [], requests = [], unread = [];
    try { friends = await API.listFriends(); requests = await API.listFriendRequests(); unread = await API.getUnreadMessages(); }
    catch (e) { toast('加载聊天数据失败: ' + e.message, true); }

    let html = `<div class="card"><h3>聊天</h3></div>`;
    // 好友请求
    if (requests.length) {
      html += `<div class="friend-requests"><b>好友请求（${requests.length}）</b>`;
      requests.forEach((r) => {
        html += `<div class="fr-item"><span>${esc(r.fromName)} 想加你为好友</span>
          <div class="row"><button class="btn small primary" data-accept="${r.id}">接受</button>
          <button class="btn small danger" data-reject="${r.id}">拒绝</button></div></div>`;
      });
      html += '</div>';
    }
    html += `<div class="chat-layout">
      <div class="chat-side">
        <div class="cs-head">好友列表</div>
        <div class="cs-list" id="friend-list">`;
    if (!friends.length) html += '<div class="chat-empty">暂无好友</div>';
    friends.forEach((f) => {
      const u = (unread || []).find((x) => x.from === f.username);
      html += `<div class="cs-item" data-chat-with="${f.username}">
        <span>${esc(f.name)}</span>
        ${u ? `<span class="unread-badge">${u.count}</span>` : ''}
      </div>`;
    });
    html += `</div>
        <div style="padding:8px;border-top:1px solid var(--line)">
          <input id="add-friend-input" placeholder="输入用户名添加好友" style="width:100%;margin-bottom:6px;box-sizing:border-box" />
          <button class="btn small primary" id="add-friend-btn" style="width:100%">添加好友</button>
          <div style="font-size:11px;color:var(--muted);margin-top:4px;text-align:center">演示账号: teacher / student（需两人分别登录互加）</div>
        </div>
      </div>
      <div class="chat-main" id="chat-main">
        <div class="chat-empty" id="chat-placeholder">选择一个好友开始聊天</div>
        <div class="cm-head hidden" id="chat-head"></div>
        <div class="cm-msgs hidden" id="chat-msgs"></div>
        <div class="cm-input hidden" id="chat-input-bar"><input id="chat-input" placeholder="输入消息..." /><button class="btn primary" id="chat-send">发送</button></div>
      </div>
    </div>`;
    $('main').innerHTML = html;

    // 好友请求处理
    $('main').querySelectorAll('[data-accept]').forEach((el) => el.addEventListener('click', async () => {
      await API.respondFriendRequest(el.dataset.accept, 'accept');
      toast('已接受好友请求'); viewChat();
    }));
    $('main').querySelectorAll('[data-reject]').forEach((el) => el.addEventListener('click', async () => {
      await API.respondFriendRequest(el.dataset.reject, 'reject');
      toast('已拒绝'); viewChat();
    }));
    // 添加好友
    $('add-friend-btn').addEventListener('click', async () => {
      const name = $('add-friend-input').value.trim();
      if (!name) return toast('请输入用户名', true);
      try {
        await API.sendFriendRequest(name);
        toast('好友请求已发送！等待对方接受');
        $('add-friend-input').value = '';
      } catch (e) { toast(e.message || '添加失败', true); }
    });
    // 选择好友聊天
    $('main').querySelectorAll('.cs-item').forEach((el) => el.addEventListener('click', () => openChat(el.dataset.chatWith)));
    // 启动轮询
    startChatPolling();
  }

  let chatOpenWith = null;

  async function openChat(username) {
    try {
    chatOpenWith = username;
    $('main').querySelectorAll('.cs-item').forEach((el) => el.classList.toggle('active', el.dataset.chatWith === username));
    const msgs = await API.getMessages(username);
    const friends = await API.listFriends();
    const friend = friends.find((f) => f.username === username);
    const friendName = friend ? friend.name : username;
    $('chat-head').textContent = '与 ' + friendName + ' 聊天中';
    $('chat-head').classList.remove('hidden');
    $('chat-msgs').classList.remove('hidden');
    $('chat-input-bar').classList.remove('hidden');
    $('chat-placeholder').classList.add('hidden');
    let html = '';
    msgs.forEach((m) => {
      const isMe = m.from === cu().username;
      html += `<div class="msg ${isMe ? 'me' : 'other'}">
        <div>${esc(m.content)}</div>
        <div class="msg-time">${new Date(m.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}</div>
      </div>`;
    });
    $('chat-msgs').innerHTML = html;
    $('chat-msgs').scrollTop = $('chat-msgs').scrollHeight;
    // 标记已读
    await API.markMessagesRead(username);
    // 发送消息
    const sendBtn = $('chat-send');
    const input = $('chat-input');
    const doSend = async () => {
      const content = input.value.trim();
      if (!content) return;
      try {
        await API.sendMessage(username, content);
        input.value = '';
        openChat(username);
      } catch (e) { toast(e.message, true); }
    };
    sendBtn.onclick = null;
    sendBtn.addEventListener('click', doSend);
    input.onkeydown = null;
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doSend(); });
    } catch (e) { toast('聊天加载失败: ' + e.message, true); }
  }

  function startChatPolling() {
    if (chatPollTimer) clearInterval(chatPollTimer);
    chatPollTimer = setInterval(async () => {
      if (window.__view !== 'chat') { clearInterval(chatPollTimer); chatPollTimer = null; return; }
      try {
        const unread = await API.getUnreadMessages();
        const list = $('friend-list');
        if (list) {
          list.querySelectorAll('.cs-item').forEach((el) => {
            const u = unread.find((x) => x.from === el.dataset.chatWith);
            const badge = el.querySelector('.unread-badge');
            if (u) {
              if (badge) badge.textContent = u.count;
              else el.insertAdjacentHTML('beforeend', '<span class="unread-badge">' + u.count + '</span>');
            } else {
              if (badge) badge.remove();
            }
          });
        }
        // 如果正打开某个聊天且收到新消息，刷新消息列表
        if (chatOpenWith) {
          const msgs = await API.getMessages(chatOpenWith);
          const container = $('chat-msgs');
          if (container && container.classList.contains('hidden') === false) {
            let html = '';
            msgs.forEach((m) => {
              const isMe = m.from === cu().username;
              html += '<div class="msg ' + (isMe ? 'me' : 'other') + '"><div>' + esc(m.content) + '</div><div class="msg-time">' + new Date(m.createdAt).toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' }) + '</div></div>';
            });
            container.innerHTML = html;
            container.scrollTop = container.scrollHeight;
            await API.markMessagesRead(chatOpenWith);
          }
        }
      } catch (e) { /* 忽略轮询错误 */ }
    }, 3000);
  }

  /* ================= 聊天: 另存一份给老师也加聊天 ================= */
  /* 老师端也支持聊天（导航由 renderNav 决定；老师在侧栏默认无聊天入口，但可通过知识点管理/组卷后聊天 */
  /* 给老师也加聊天入口修改 renderNav 已做 */

  /* ---------- 弹窗 ---------- */
  function openModal(title, bodyHtml) { $('modal-title').textContent = title; $('modal-body').innerHTML = bodyHtml; $('modal').classList.remove('hidden'); }
  function closeModal() { $('modal').classList.add('hidden'); }

  /* ---------- 启动 ---------- */
  async function init() {
    await API.init();
    // 本地模式兼容：引擎使用本地自定义题库
    try { window.CUSTOM_QUESTIONS = JSON.parse(localStorage.getItem('aiexam_q') || '[]'); } catch (e) {}
    $('login-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        const r = await API.login(f.username.value.trim(), f.password.value);
        if (r.ok) { toast(''); showApp(); } else toast(r.error || '登录失败', true);
      } catch (err) { toast(err.message || '登录失败', true); }
    });
    $('register-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const f = e.target;
      try {
        const r = await API.register(f.username.value.trim(), f.password.value, f.name.value.trim(), f.role.value);
        if (r.ok) { toast(''); showApp(); } else toast(r.error || '注册失败', true);
      } catch (err) { toast(err.message || '注册失败', true); }
    });
    document.querySelectorAll('#auth-view .tab').forEach((t) => t.addEventListener('click', () => {
      document.querySelectorAll('#auth-view .tab').forEach((x) => x.classList.remove('active'));
      t.classList.add('active');
      $('login-form').classList.toggle('hidden', t.dataset.tab !== 'login');
      $('register-form').classList.toggle('hidden', t.dataset.tab !== 'register');
    }));
    $('logout-btn').addEventListener('click', async () => { await API.logout(); showAuth(); });
    $('modal-close').addEventListener('click', closeModal);
    $('modal').addEventListener('click', (e) => { if (e.target === $('modal')) closeModal(); });
    if (cu()) showApp(); else showAuth();
    // 全局定期检查未读消息
    setInterval(async () => {
      const badge = $('chat-nav-badge');
      if (badge && cu()) {
        try {
          const count = await API.getUnreadCount();
          badge.textContent = count > 0 ? count : '';
          badge.classList.toggle('hidden', count === 0);
        } catch (e) { /* ignore */ }
      }
    }, 5000);
  }

  document.addEventListener('DOMContentLoaded', init);
})();
