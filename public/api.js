/* 统一数据访问层：后端优先，本地回退。
 * - 当页面由 Node 后端（http://localhost:3000）提供时，走远程接口，数据跨浏览器/设备共享。
 * - 当以 file:// 打开独立 HTML 时，自动回退到 localStorage（单浏览器内演示）。
 * 两种模式对外暴露完全一致的异步接口，前端无需关心底层实现。 */
(function () {
  'use strict';

  const LS = {
    users: 'aiexam_users', session: 'aiexam_session',
    kp: 'aiexam_kp', q: 'aiexam_q', exams: 'aiexam_exams', subs: 'aiexam_subs',
    classes: 'aiexam_classes', token: 'aiexam_token',
  };

  function get(k, d) { try { const v = localStorage.getItem(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
  function set(k, v) { localStorage.setItem(k, JSON.stringify(v)); }
  function hashPwd(p) { let h = 5381; for (let i = 0; i < p.length; i++) h = ((h << 5) + h ^ p.charCodeAt(i)) >>> 0; return 'h' + h.toString(16); }
  function uid() { return 's' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4); }
  function genCode() { let c = ''; const s = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; for (let i = 0; i < 6; i++) c += s[Math.floor(Math.random() * s.length)]; return c; }

  let MODE = 'local';
  let TOKEN = get(LS.token, null);
  let SESSION = get(LS.session, null); // {username,name,role}

  async function req(method, url, body) {
    const h = { 'Content-Type': 'application/json' };
    if (TOKEN) h['Authorization'] = 'Bearer ' + TOKEN;
    const r = await fetch(url, { method, headers: h, body: body ? JSON.stringify(body) : undefined });
    let data = null; try { data = await r.json(); } catch (e) { /* ignore */ }
    if (!r.ok) { const err = (data && data.error) || ('请求失败 (' + r.status + ')'); throw new Error(err); }
    return data;
  }

  async function detect() {
    try {
      await fetch('/api/me', { headers: { 'Authorization': 'Bearer _probe' } });
      MODE = 'remote';
    } catch (e) {
      MODE = 'local';
    }
    // 远程模式且已有 token，恢复会话用户信息
    if (MODE === 'remote' && TOKEN) {
      try {
        const r = await req('GET', '/api/me');
        SESSION = r.data;
        set(LS.session, SESSION);
      } catch (e) { /* token 失效，保持 null */ }
    }
    return MODE;
  }

  /* ===================== 本地实现（localStorage） ===================== */
  function seedUsers() {
    if (!get(LS.users, null)) {
      set(LS.users, [
        { username: 'teacher', name: '演示老师', role: 'teacher', pwd: hashPwd('123456') },
        { username: 'student', name: '演示学生', role: 'student', pwd: hashPwd('123456') },
      ]);
    }
  }
  function allClasses() { return get(LS.classes, []); }
  function studentClassExamIds(me) {
    const ids = new Set();
    allClasses().filter((c) => c.students.includes(me)).forEach((c) => c.examIds.forEach((id) => ids.add(id)));
    return ids;
  }
  function stripForStudent(exam) {
    const questions = exam.questions.map((q) => {
      const { answer, analysis, rubric, keywords, maxScore, ...rest } = q;
      return rest;
    });
    return Object.assign({}, exam, { questions });
  }
  function localExamMeta(c) {
    const exams = get(LS.exams, []);
    return c.examIds.map((eid) => {
      const e = exams.find((x) => x.id === eid);
      if (!e) return null;
      return { id: e.id, title: e.title, grade: e.grade, subject: e.subject, questionCount: e.questions.length, totalScore: e.totalScore };
    }).filter(Boolean);
  }

  // LOCAL 模式：如果服务端也在运行，尝试从服务端同步班级数据到 localStorage
  async function trySyncServerClasses() {
    try {
      const r = await fetch('/api/classes', { headers: { 'Authorization': 'Bearer ' + (TOKEN || '') } });
      if (!r.ok) return false;
      const d = await r.json();
      if (d && d.ok && Array.isArray(d.data) && d.data.length) {
        const local = get(LS.classes, []);
        const localIds = new Set(local.map((c) => c.id));
        let changed = false;
        d.data.forEach((sc) => {
          if (!localIds.has(sc.id)) {
            local.push(sc);
            changed = true;
          }
        });
        if (changed) set(LS.classes, local);
        return true;
      }
      return false;
    } catch (e) { return false; }
  }
  const LS_DISC = 'aiexam_discussions';
  const LS_FRIENDS = 'aiexam_friends';
  const LS_MSGS = 'aiexam_messages';
  const LS_CHAT = 'aiexam_chat';

  function allDiscussions() { return get(LS_DISC, []); }
  function allFriends() { return get(LS_FRIENDS, []); }
  function allMessages() { return get(LS_MSGS, []); }

  const Local = {
    async login(username, password) {
      let users = get(LS.users, []);
      if (!users.length) { seedUsers(); users = get(LS.users, []); }
      const u = users.find((x) => x.username === username);
      if (!u || u.pwd !== hashPwd(password)) return { ok: false, error: '用户名或密码错误' };
      SESSION = { username: u.username, name: u.name, role: u.role };
      set(LS.session, SESSION);
      return { ok: true, user: SESSION };
    },
    async register(username, password, name, role) {
      const users = get(LS.users, []);
      if (users.find((x) => x.username === username)) return { ok: false, error: '用户名已存在' };
      if (!password || password.length < 6) return { ok: false, error: '密码至少 6 位' };
      users.push({ username, name: name || username, role, pwd: hashPwd(password) });
      set(LS.users, users);
      SESSION = { username, name: name || username, role };
      set(LS.session, SESSION);
      return { ok: true, user: SESSION };
    },
    async logout() { SESSION = null; localStorage.removeItem(LS.session); localStorage.removeItem(LS.token); },
    async listKnowledge() { return (window.KNOWLEDGE || []).concat(get(LS.kp, [])); },
    async deleteKnowledge(id) { set(LS.kp, get(LS.kp, []).filter((k) => k.id !== id)); },
    async addKnowledge(item) {
      const kp = get(LS.kp, []);
      const rec = Object.assign({ id: 'c_' + uid() }, item);
      kp.push(rec); set(LS.kp, kp); return rec;
    },
    async addKnowledgeBulk(items) {
      const kp = get(LS.kp, []);
      let added = 0; const out = [];
      items.forEach((it) => {
        if (!it.grade || !it.subject || !it.name) return;
        const rec = Object.assign({ id: 'c_' + uid() }, it); kp.push(rec); out.push(rec); added++;
      });
      set(LS.kp, kp); return { added, skipped: items.length - added };
    },
    async generateExam(params) {
      const exam = window.ExamEngine.generate(params);
      const rec = {
        id: uid(), title: exam.title, grade: params.grade, subject: params.subject,
        knowledgeIds: params.knowledgeIds || [], questions: exam.questions,
        totalScore: exam.totalScore, coverage: exam.coverage,
        createdBy: (SESSION || {}).username, createdAt: new Date().toISOString(),
      };
      const exams = get(LS.exams, []); exams.push(rec); set(LS.exams, exams);
      return { id: rec.id, exam, coverage: exam.coverage };
    },
    async listExams() {
      const exams = get(LS.exams, []);
      if (SESSION.role === 'teacher') return exams.filter((e) => e.createdBy === SESSION.username);
      const ids = studentClassExamIds(SESSION.username);
      return exams.filter((e) => ids.has(e.id)).map(stripForStudent);
    },
    async getExam(id) {
      const e = get(LS.exams, []).find((x) => x.id === id);
      if (!e) throw new Error('试卷不存在');
      return SESSION.role === 'teacher' ? e : stripForStudent(e);
    },
    async deleteExam(id) { set(LS.exams, get(LS.exams, []).filter((x) => x.id !== id)); },
    async setExamVisibility(id, visible) {
      const exams = get(LS.exams, []);
      const e = exams.find((x) => x.id === id);
      if (e) { e.visibleToStudents = visible; set(LS.exams, exams); }
    },
    async submitExam(id, answers) {
      const e = get(LS.exams, []).find((x) => x.id === id);
      const result = window.ExamEngine.grade(e.questions, answers);
      const sub = {
        id: uid(), examId: e.id, examTitle: e.title,
        student: SESSION.username, studentName: SESSION.name,
        answers, result, status: result.subjectiveNeedsReview ? 'pending_review' : 'reviewed',
        finalTotal: result.total, examSnapshot: e, submittedAt: new Date().toISOString(),
      };
      const all = get(LS.subs, []); all.push(sub); set(LS.subs, all);
      return sub;
    },
    async listMySubmissions() { return get(LS.subs, []).filter((x) => x.student === SESSION.username); },
    async listAllSubmissions() {
      const exams = get(LS.exams, []).filter((e) => e.createdBy === SESSION.username);
      const ids = new Set(exams.map((e) => e.id));
      return get(LS.subs, []).filter((s) => ids.has(s.examId));
    },
    async listExamSubmissions(examId) {
      const e = get(LS.exams, []).find((x) => x.id === examId);
      const subs = get(LS.subs, []).filter((s) => s.examId === examId);
      return { exam: e, submissions: subs };
    },
    async adjustSubmission(id, adjustments) {
      const all = get(LS.subs, []);
      const i = all.findIndex((x) => x.id === id);
      const map = new Map(adjustments.map((a) => [a.seq, a.obtained]));
      let total = 0;
      for (const d of all[i].result.details) {
        if (map.has(d.seq)) d.obtained = Number(map.get(d.seq));
        total += d.obtained;
      }
      all[i].result.total = total; all[i].finalTotal = total;
      all[i].status = 'reviewed'; all[i].reviewedBy = SESSION.username;
      set(LS.subs, all);
      return all[i];
    },
    async listClasses() {
      let classes = allClasses();
      // 如果 localStorage 是空的，尝试从服务端同步
      if (!classes.length) await trySyncServerClasses();
      classes = allClasses(); // 重新读取（可能已同步）
      const exams = get(LS.exams, []);
      const list = SESSION.role === 'teacher'
        ? classes.filter((c) => c.teacher === SESSION.username)
        : classes.filter((c) => c.students.includes(SESSION.username));
      return list.map((c) => ({
        ...c,
        examMeta: c.examIds.map((eid) => {
          const e = exams.find((x) => x.id === eid);
          if (!e) return null;
          return { id: e.id, title: e.title, grade: e.grade, subject: e.subject, questionCount: e.questions.length, totalScore: e.totalScore };
        }).filter(Boolean),
      }));
    },
    async createClass(name) {
      const cls = { id: uid(), name, teacher: SESSION.username, teacherName: SESSION.name, code: genCode(), createdAt: new Date().toISOString(), students: [], examIds: [] };
      const classes = allClasses(); classes.push(cls); set(LS.classes, classes);
      // 如果有服务端，也同步写入
      try {
        await fetch('/api/classes', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + (TOKEN || '') }, body: JSON.stringify({ name }) });
      } catch (e) { /* 服务端不可用，仅存本地 */ }
      return cls;
    },
    async joinClass(code) {
      let classes = allClasses();
      let c = classes.find((x) => x.code.toUpperCase() === code.trim().toUpperCase());
      if (!c) {
        // 本地没找到，尝试从服务端同步班级数据
        const synced = await trySyncServerClasses();
        if (synced) {
          classes = allClasses();
          c = classes.find((x) => x.code.toUpperCase() === code.trim().toUpperCase());
        }
      }
      if (!c) throw new Error('邀请码无效');
      if (c.students.includes(SESSION.username)) throw new Error('你已在该班级');
      c.students.push(SESSION.username); set(LS.classes, classes);
      return c;
    },
    async getClass(id) {
      const c = allClasses().find((x) => x.id === id);
      if (!c) throw new Error('班级不存在');
      return { class: c, exams: localExamMeta(c) };
    },
    async assignExams(classId, examIds) {
      const classes = allClasses(); const c = classes.find((x) => x.id === classId);
      c.examIds = examIds; set(LS.classes, classes); return c;
    },
    async unassignExam(classId, examId) {
      const classes = allClasses(); const c = classes.find((x) => x.id === classId);
      c.examIds = c.examIds.filter((id) => id !== examId); set(LS.classes, classes); return c;
    },
    // ----- 讨论区 -----
    async listDiscussions(classId) {
      let list = allDiscussions();
      if (SESSION.role === 'student') {
        const myIds = new Set(allClasses().filter((c) => c.students.includes(SESSION.username)).map((c) => c.id));
        list = list.filter((d) => myIds.has(d.classId));
      }
      if (classId) list = list.filter((d) => d.classId === classId);
      list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
      return list;
    },
    async createDiscussion(title, content, classId) {
      const list = allDiscussions();
      const item = { id: uid(), title, content, createdBy: SESSION.username, createdByName: SESSION.name, classId, createdAt: new Date().toISOString(), comments: [] };
      list.push(item); set(LS_DISC, list); return item;
    },
    async addDiscussionComment(discId, content) {
      const list = allDiscussions();
      const d = list.find((x) => x.id === discId);
      if (!d) throw new Error('讨论不存在');
      d.comments.push({ id: uid(), author: SESSION.username, authorName: SESSION.name, content, createdAt: new Date().toISOString() });
      set(LS_DISC, list); return d;
    },
    async deleteDiscussion(id) { set(LS_DISC, allDiscussions().filter((x) => x.id !== id)); },
    async deleteComment(discId, cid) {
      const list = allDiscussions(); const d = list.find((x) => x.id === discId);
      if (d) { d.comments = d.comments.filter((c) => c.id !== cid); set(LS_DISC, list); }
    },
    // ----- 好友系统 -----
    async listFriends() {
      const list = allFriends().filter((f) => (f.from === SESSION.username || f.to === SESSION.username) && f.status === 'accepted');
      const users = get(LS.users, []);
      return list.map((f) => {
        const otherName = f.from === SESSION.username ? f.to : f.from;
        const u = users.find((x) => x.username === otherName);
        return { username: otherName, name: u ? u.name : otherName, role: u ? u.role : '', since: f.respondedAt || f.requestedAt };
      });
    },
    async listFriendRequests() {
      const list = allFriends().filter((f) => f.to === SESSION.username && f.status === 'pending');
      const users = get(LS.users, []);
      return list.map((f) => ({ id: f.id, from: f.from, fromName: (users.find((u) => u.username === f.from) || {}).name || f.from, requestedAt: f.requestedAt }));
    },
    async sendFriendRequest(username) {
      if (username === SESSION.username) throw new Error('不能加自己');
      const list = allFriends();
      const existing = list.find((f) => ((f.from === SESSION.username && f.to === username) || (f.from === username && f.to === SESSION.username)) && f.status === 'accepted');
      if (existing) throw new Error('已经是好友');
      const pending = list.find((f) => f.from === SESSION.username && f.to === username && f.status === 'pending');
      if (pending) throw new Error('已发送过请求');
      const item = { id: uid(), from: SESSION.username, to: username, status: 'pending', requestedAt: new Date().toISOString(), respondedAt: null };
      list.push(item); set(LS_FRIENDS, list); return item;
    },
    async respondFriendRequest(id, action) {
      const list = allFriends(); const f = list.find((x) => x.id === id);
      if (!f) throw new Error('请求不存在');
      f.status = action === 'accept' ? 'accepted' : 'rejected';
      f.respondedAt = new Date().toISOString();
      set(LS_FRIENDS, list); return f;
    },
    // ----- 聊天 -----
    async getMessages(friendUsername) {
      const list = allMessages();
      return list.filter((m) => (m.from === SESSION.username && m.to === friendUsername) || (m.from === friendUsername && m.to === SESSION.username))
        .sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
    },
    async sendMessage(friendUsername, content) {
      const list = allMessages();
      const msg = { id: uid(), from: SESSION.username, to: friendUsername, fromName: SESSION.name, content, createdAt: new Date().toISOString(), read: false };
      list.push(msg); set(LS_MSGS, list); return msg;
    },
    async getUnreadCount() { return allMessages().filter((m) => m.to === SESSION.username && !m.read).length; },
    async getUnreadMessages() {
      const mine = allMessages().filter((m) => m.to === SESSION.username && !m.read);
      const groups = {};
      mine.forEach((m) => { if (!groups[m.from]) groups[m.from] = { from: m.from, fromName: m.fromName, count: 0 }; groups[m.from].count++; });
      return Object.values(groups);
    },
    async markMessagesRead(from) {
      const list = allMessages(); let c = 0;
      list.forEach((m) => { if (m.to === SESSION.username && m.from === from && !m.read) { m.read = true; c++; } });
      set(LS_MSGS, list); return { markedRead: c };
    },
  };

  /* ===================== 远程实现（后端） ===================== */
  const Remote = {
    async login(username, password) {
      const d = await req('POST', '/api/login', { username, password });
      TOKEN = d.data.token; set(LS.token, TOKEN);
      SESSION = d.data.user; set(LS.session, SESSION);
      return { ok: true, user: SESSION };
    },
    async register(username, password, name, role) {
      const d = await req('POST', '/api/register', { username, password, role, name });
      TOKEN = d.data.token; set(LS.token, TOKEN);
      SESSION = d.data.user; set(LS.session, SESSION);
      return { ok: true, user: SESSION };
    },
    async logout() { try { await req('POST', '/api/logout'); } catch (e) {} SESSION = null; localStorage.removeItem(LS.session); localStorage.removeItem(LS.token); TOKEN = null; },
    async listKnowledge() { const d = await req('GET', '/api/knowledge'); return d.data; },
    async deleteKnowledge(id) { const d = await req('DELETE', '/api/knowledge/' + id); return d.data; },
    async addKnowledge(item) { const d = await req('POST', '/api/knowledge', item); return d.data; },
    async addKnowledgeBulk(items) { const d = await req('POST', '/api/knowledge/bulk', { items }); return d.data; },
    async generateExam(params) {
      const d = await req('POST', '/api/exams/generate', params);
      // 后端返回脱敏试卷（老师专用接口也含答案）；用后端完整卷重建本地展示
      const full = await this.getExam(d.data.id);
      return { id: d.data.id, exam: full, coverage: d.data.coverage };
    },
    async listExams() { const d = await req('GET', '/api/exams'); return d.data; },
    async getExam(id) {
      const d = await req('GET', '/api/exams/' + id);
      return d.data;
    },
    async deleteExam(id) { const d = await req('DELETE', '/api/exams/' + id); return d.data; },
    async setExamVisibility(id, visible) { const d = await req('PUT', '/api/exams/' + id + '/visibility', { visible }); return d.data; },
    async submitExam(id, answers) {
      const d = await req('POST', '/api/exams/' + id + '/submit', { answers });
      const exam = await this.getExam(id); // 学生视角（脱敏）
      return {
        id: d.data.id, examId: id, examTitle: exam.title,
        student: SESSION.username, studentName: SESSION.name,
        answers, result: d.data.result, status: d.data.status, finalTotal: d.data.finalTotal,
        examSnapshot: exam, submittedAt: new Date().toISOString(),
      };
    },
    async listMySubmissions() { const d = await req('GET', '/api/submissions/mine'); return d.data; },
    async listAllSubmissions() { const d = await req('GET', '/api/submissions'); return d.data; },
    async listExamSubmissions(examId) { const d = await req('GET', '/api/exams/' + examId + '/submissions'); return d.data; },
    async adjustSubmission(id, adjustments) { const d = await req('PUT', '/api/submissions/' + id, { adjustments }); return d.data; },
    async listClasses() { const d = await req('GET', '/api/classes'); return d.data; },
    async createClass(name) { const d = await req('POST', '/api/classes', { name }); return d.data; },
    async joinClass(code) { const d = await req('POST', '/api/classes/join', { code }); return d.data; },
    async getClass(id) { const d = await req('GET', '/api/classes/' + id); return d.data; },
    async assignExams(classId, examIds) { const d = await req('POST', '/api/classes/' + classId + '/exams', { examIds }); return d.data; },
    async unassignExam(classId, examId) { const d = await req('DELETE', '/api/classes/' + classId + '/exams/' + examId); return d.data; },
    // ----- 讨论区 -----
    async listDiscussions(classId) {
      const q = classId ? '?classId=' + encodeURIComponent(classId) : '';
      const d = await req('GET', '/api/discussions' + q); return d.data;
    },
    async createDiscussion(title, content, classId) {
      const d = await req('POST', '/api/discussions', { title, content, classId }); return d.data;
    },
    async addDiscussionComment(discId, content) {
      const d = await req('POST', '/api/discussions/' + discId + '/comments', { content }); return d.data;
    },
    async deleteDiscussion(id) { const d = await req('DELETE', '/api/discussions/' + id); return d.data; },
    async deleteComment(discId, cid) {
      const d = await req('DELETE', '/api/discussions/' + discId + '/comments/' + cid); return d.data;
    },
    // ----- 好友系统 -----
    async listFriends() { const d = await req('GET', '/api/friends'); return d.data; },
    async listFriendRequests() { const d = await req('GET', '/api/friends/requests'); return d.data; },
    async sendFriendRequest(username) {
      const d = await req('POST', '/api/friends/request', { username }); return d.data;
    },
    async respondFriendRequest(id, action) {
      const d = await req('PUT', '/api/friends/request/' + id, { action }); return d.data;
    },
    // ----- 聊天 -----
    async getMessages(friendUsername) {
      const d = await req('GET', '/api/messages/' + encodeURIComponent(friendUsername)); return d.data;
    },
    async sendMessage(friendUsername, content) {
      const d = await req('POST', '/api/messages/' + encodeURIComponent(friendUsername), { content }); return d.data;
    },
    async getUnreadCount() { const d = await req('GET', '/api/messages/unread/count'); return d.data.count; },
    async getUnreadMessages() { const d = await req('GET', '/api/messages/unread'); return d.data; },
    async markMessagesRead(from) { const d = await req('PUT', '/api/messages/read', { from }); return d.data; },
  };

  const API = {
    async init() { await detect(); return MODE; },
    get mode() { return MODE; },
    getSession() { return SESSION; },
    get isRemote() { return MODE === 'remote'; },
    // 便捷：统一分发到当前模式
    login: (...a) => (MODE === 'remote' ? Remote : Local).login(...a),
    register: (...a) => (MODE === 'remote' ? Remote : Local).register(...a),
    logout: (...a) => (MODE === 'remote' ? Remote : Local).logout(...a),
    listKnowledge: (...a) => (MODE === 'remote' ? Remote : Local).listKnowledge(...a),
    deleteKnowledge: (...a) => (MODE === 'remote' ? Remote : Local).deleteKnowledge(...a),
    addKnowledge: (...a) => (MODE === 'remote' ? Remote : Local).addKnowledge(...a),
    addKnowledgeBulk: (...a) => (MODE === 'remote' ? Remote : Local).addKnowledgeBulk(...a),
    generateExam: (...a) => (MODE === 'remote' ? Remote : Local).generateExam(...a),
    listExams: (...a) => (MODE === 'remote' ? Remote : Local).listExams(...a),
    getExam: (...a) => (MODE === 'remote' ? Remote : Local).getExam(...a),
    deleteExam: (...a) => (MODE === 'remote' ? Remote : Local).deleteExam(...a),
    setExamVisibility: (...a) => (MODE === 'remote' ? Remote : Local).setExamVisibility(...a),
    submitExam: (...a) => (MODE === 'remote' ? Remote : Local).submitExam(...a),
    listMySubmissions: (...a) => (MODE === 'remote' ? Remote : Local).listMySubmissions(...a),
    listAllSubmissions: (...a) => (MODE === 'remote' ? Remote : Local).listAllSubmissions(...a),
    listExamSubmissions: (...a) => (MODE === 'remote' ? Remote : Local).listExamSubmissions(...a),
    adjustSubmission: (...a) => (MODE === 'remote' ? Remote : Local).adjustSubmission(...a),
    listClasses: (...a) => (MODE === 'remote' ? Remote : Local).listClasses(...a),
    createClass: (...a) => (MODE === 'remote' ? Remote : Local).createClass(...a),
    joinClass: (...a) => (MODE === 'remote' ? Remote : Local).joinClass(...a),
    getClass: (...a) => (MODE === 'remote' ? Remote : Local).getClass(...a),
    assignExams: (...a) => (MODE === 'remote' ? Remote : Local).assignExams(...a),
    unassignExam: (...a) => (MODE === 'remote' ? Remote : Local).unassignExam(...a),
    // 讨论区
    listDiscussions: (...a) => (MODE === 'remote' ? Remote : Local).listDiscussions(...a),
    createDiscussion: (...a) => (MODE === 'remote' ? Remote : Local).createDiscussion(...a),
    addDiscussionComment: (...a) => (MODE === 'remote' ? Remote : Local).addDiscussionComment(...a),
    deleteDiscussion: (...a) => (MODE === 'remote' ? Remote : Local).deleteDiscussion(...a),
    deleteComment: (...a) => (MODE === 'remote' ? Remote : Local).deleteComment(...a),
    // 好友
    listFriends: (...a) => (MODE === 'remote' ? Remote : Local).listFriends(...a),
    listFriendRequests: (...a) => (MODE === 'remote' ? Remote : Local).listFriendRequests(...a),
    sendFriendRequest: (...a) => (MODE === 'remote' ? Remote : Local).sendFriendRequest(...a),
    respondFriendRequest: (...a) => (MODE === 'remote' ? Remote : Local).respondFriendRequest(...a),
    // 聊天
    getMessages: (...a) => (MODE === 'remote' ? Remote : Local).getMessages(...a),
    sendMessage: (...a) => (MODE === 'remote' ? Remote : Local).sendMessage(...a),
    getUnreadCount: (...a) => (MODE === 'remote' ? Remote : Local).getUnreadCount(...a),
    getUnreadMessages: (...a) => (MODE === 'remote' ? Remote : Local).getUnreadMessages(...a),
    markMessagesRead: (...a) => (MODE === 'remote' ? Remote : Local).markMessagesRead(...a),
  };

  window.API = API;
})();
