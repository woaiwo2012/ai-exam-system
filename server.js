'use strict';
const express = require('express');
const path = require('path');
const store = require('./lib/store');
const auth = require('./lib/auth');
const generator = require('./lib/generator');
const grader = require('./lib/grader');
const { loadSeed } = require('./lib/seed');

// 启动时确保种子数据存在
loadSeed(false);

// 确保演示账号存在（首次启动创建，便于直接体验）
function ensureDemoAccounts() {
  const ensure = (username, password, role, name) => {
    if (!auth.findUserByUsername(username)) {
      auth.register({ username, password, role, name });
      console.log(`[demo] 已创建演示账号 ${username} / ${password}（${role === 'teacher' ? '老师' : '学生'}）`);
    }
  };
  ensure('teacher', '123456', 'teacher', '演示老师');
  ensure('student', '123456', 'student', '演示学生');
}
ensureDemoAccounts();

const app = express();
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const PORT = process.env.PORT || 3000;

function ok(res, data) { res.json({ ok: true, data }); }
function fail(res, code, msg) { res.status(code).json({ ok: false, error: msg }); }

/** 去除试卷中的答案/解析/评分参考，供下发给学生 */
function stripAnswers(exam) {
  const questions = exam.questions.map((q) => {
    const { answer, analysis, rubric, keywords, maxScore, ...rest } = q;
    return rest;
  });
  return { ...exam, questions };
}

// ---------- 认证 ----------
app.post('/api/register', (req, res) => {
  try {
    const { username, password, role, name } = req.body || {};
    if (!username || !password) return fail(res, 400, '用户名和密码必填');
    const user = auth.register({ username, password, role: role || 'student', name });
    const { token, user: u } = auth.createSession(user);
    ok(res, { token, user: u });
  } catch (e) { fail(res, 400, e.message); }
});

app.post('/api/login', (req, res) => {
  try {
    const { username, password } = req.body || {};
    const { token, user } = auth.login({ username, password });
    ok(res, { token, user });
  } catch (e) { fail(res, 401, e.message); }
});

app.post('/api/logout', auth.requireAuth, (req, res) => {
  auth.destroySession(req.token);
  ok(res, { message: '已退出' });
});

app.get('/api/me', auth.requireAuth, (req, res) => ok(res, req.user));

// ---------- 知识点（老师导入/管理） ----------
app.get('/api/knowledge', auth.requireAuth, (req, res) => {
  let list = store.read('knowledge');
  const { grade, subject } = req.query;
  if (grade) list = list.filter((k) => k.grade === grade);
  if (subject) list = list.filter((k) => k.subject === subject);
  ok(res, list);
});

app.post('/api/knowledge', auth.requireRole('teacher'), (req, res) => {
  const { grade, subject, name, desc } = req.body || {};
  if (!grade || !subject || !name) return fail(res, 400, '年级、学科、名称必填');
  const list = store.read('knowledge');
  const item = {
    id: store.newId('kp'),
    grade, subject, name,
    desc: desc || '',
    importedBy: req.user.username,
    importedAt: new Date().toISOString(),
  };
  list.push(item);
  store.write('knowledge', list);
  ok(res, item);
});

// 批量导入知识点（数组）
app.post('/api/knowledge/bulk', auth.requireRole('teacher'), (req, res) => {
  const items = req.body && req.body.items;
  if (!Array.isArray(items) || !items.length) return fail(res, 400, 'items 需为非空数组');
  const list = store.read('knowledge');
  let added = 0, skipped = 0;
  for (const it of items) {
    if (!it.grade || !it.subject || !it.name) { skipped++; continue; }
    list.push({
      id: store.newId('kp'),
      grade: it.grade, subject: it.subject, name: it.name,
      desc: it.desc || '',
      importedBy: req.user.username,
      importedAt: new Date().toISOString(),
    });
    added++;
  }
  store.write('knowledge', list);
  ok(res, { added, skipped });
});

app.put('/api/knowledge/:id', auth.requireRole('teacher'), (req, res) => {
  const list = store.read('knowledge');
  const i = list.findIndex((k) => k.id === req.params.id);
  if (i < 0) return fail(res, 404, '知识点不存在');
  const { grade, subject, name, desc } = req.body || {};
  if (grade) list[i].grade = grade;
  if (subject) list[i].subject = subject;
  if (name) list[i].name = name;
  if (desc !== undefined) list[i].desc = desc;
  store.write('knowledge', list);
  ok(res, list[i]);
});

app.delete('/api/knowledge/:id', auth.requireRole('teacher'), (req, res) => {
  let list = store.read('knowledge');
  const before = list.length;
  list = list.filter((k) => k.id !== req.params.id);
  if (list.length === before) return fail(res, 404, '知识点不存在');
  store.write('knowledge', list);
  ok(res, { deleted: 1 });
});

// ---------- 题库（老师可增补） ----------
app.get('/api/questions', auth.requireRole('teacher'), (req, res) => {
  let list = store.read('questions');
  const { grade, subject, knowledgeId, type } = req.query;
  if (grade) list = list.filter((q) => q.grade === grade);
  if (subject) list = list.filter((q) => q.subject === subject);
  if (knowledgeId) list = list.filter((q) => q.knowledgeId === knowledgeId);
  if (type) list = list.filter((q) => q.type === type);
  ok(res, list);
});

app.post('/api/questions', auth.requireRole('teacher'), (req, res) => {
  const q = req.body || {};
  const required = ['grade', 'subject', 'knowledgeId', 'type', 'stem'];
  for (const k of required) if (!q[k]) return fail(res, 400, `${k} 必填`);
  const list = store.read('questions');
  const item = { id: store.newId('q'), ...q, importedBy: req.user.username };
  list.push(item);
  store.write('questions', list);
  ok(res, item);
});

// ---------- 组卷（AI 生成） ----------
app.post('/api/exams/generate', auth.requireRole('teacher'), (req, res) => {
  try {
    const { grade, subject, knowledgeIds, difficulty, counts, title } = req.body || {};
    if (!counts || !Object.values(counts).some((n) => Number(n) > 0)) {
      return fail(res, 400, '请至少指定一种题型的出题数量');
    }
    const exam = generator.generate({ grade, subject, knowledgeIds: knowledgeIds || [], difficulty, counts, title });
    exam.id = store.newId('exam');
    exam.createdBy = req.user.username;
    exam.createdAt = new Date().toISOString();
    exam.status = 'published';
    exam.visibleToStudents = true;
    const exams = store.read('exams');
    exams.push(exam);
    store.write('exams', exams);
    ok(res, { id: exam.id, exam: stripAnswers(exam), coverage: exam.coverage });
  } catch (e) { fail(res, 400, e.message); }
});

// 删除试卷（同时从班级发布列表中移除）
app.delete('/api/exams/:id', auth.requireRole('teacher'), (req, res) => {
  let exams = store.read('exams');
  const exam = exams.find((e) => e.id === req.params.id);
  if (!exam) return fail(res, 404, '试卷不存在');
  if (exam.createdBy !== req.user.username) return fail(res, 403, '只能删除自己的试卷');
  exams = exams.filter((e) => e.id !== req.params.id);
  store.write('exams', exams);
  // 从所有班级中移除该试卷
  const classes = store.read('classes');
  classes.forEach((c) => { c.examIds = c.examIds.filter((eid) => eid !== req.params.id); });
  store.write('classes', classes);
  ok(res, { deleted: true });
});

// 设置试卷学生可见性
app.put('/api/exams/:id/visibility', auth.requireRole('teacher'), (req, res) => {
  const exams = store.read('exams');
  const exam = exams.find((e) => e.id === req.params.id);
  if (!exam) return fail(res, 404, '试卷不存在');
  if (exam.createdBy !== req.user.username) return fail(res, 403, '只能修改自己的试卷');
  const { visible } = req.body;
  if (typeof visible !== 'boolean') return fail(res, 400, 'visible 必须为布尔值');
  exam.visibleToStudents = visible;
  // 如果设为不可见，从所有班级的发布列表中移除
  if (!visible) {
    const classes = store.read('classes');
    classes.forEach((c) => { c.examIds = c.examIds.filter((eid) => eid !== req.params.id); });
    store.write('classes', classes);
  }
  store.write('exams', exams);
  ok(res, { visibleToStudents: visible });
});

// ---------- 试卷列表/详情 ----------
app.get('/api/exams', auth.requireAuth, (req, res) => {
  const exams = store.read('exams');
  if (req.user.role === 'teacher') {
    const mine = exams.filter((e) => e.createdBy === req.user.username);
    ok(res, mine);
  } else {
    // 学生：仅返回已加入班级发布过来且学生可见的试卷
    const classes = store.read('classes');
    const myIds = new Set();
    classes.filter((c) => c.students.includes(req.user.username))
      .forEach((c) => c.examIds.forEach((id) => myIds.add(id)));
    const available = exams.filter((e) => myIds.has(e.id) && e.visibleToStudents !== false).map(stripAnswers);
    ok(res, available);
  }
});

app.get('/api/exams/:id', auth.requireAuth, (req, res) => {
  const exams = store.read('exams');
  const exam = exams.find((e) => e.id === req.params.id);
  if (!exam) return fail(res, 404, '试卷不存在');
  // 老师看完整版（含答案），学生看脱敏版
  if (req.user.role === 'teacher') ok(res, exam);
  else ok(res, stripAnswers(exam));
});

// ---------- 提交与批改 ----------
app.post('/api/exams/:id/submit', auth.requireAuth, (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, '仅学生可提交试卷');
  const exams = store.read('exams');
  const exam = exams.find((e) => e.id === req.params.id);
  if (!exam) return fail(res, 404, '试卷不存在');
  const { answers } = req.body || {};
  if (!Array.isArray(answers)) return fail(res, 400, 'answers 必须为数组');

  const result = grader.grade(exam.questions, answers);
  const submission = {
    id: store.newId('sub'),
    examId: exam.id,
    examTitle: exam.title,
    studentId: req.user.id,
    studentName: req.user.name,
    answers,
    result,
    status: result.subjectiveNeedsReview ? 'pending_review' : 'auto_graded',
    finalTotal: result.total,
    reviewedBy: null,
    reviewedAt: null,
    submittedAt: new Date().toISOString(),
    examSnapshot: {
      id: exam.id, title: exam.title, grade: exam.grade, subject: exam.subject,
      questions: exam.questions.map((q) => ({
        seq: q.seq, type: q.type, typeLabel: q.typeLabel, stem: q.stem,
        options: q.options || null, score: q.score,
      })),
    },
  };
  const subs = store.read('submissions');
  subs.push(submission);
  store.write('submissions', subs);
  ok(res, { id: submission.id, result: submission.result, status: submission.status, finalTotal: submission.finalTotal });
});

// 学生查看自己的提交
app.get('/api/submissions/mine', auth.requireAuth, (req, res) => {
  if (req.user.role !== 'student') return fail(res, 403, '仅学生可查看');
  const subs = store.read('submissions').filter((s) => s.studentId === req.user.id);
  ok(res, subs);
});

// 老师查看某试卷的提交
app.get('/api/exams/:id/submissions', auth.requireRole('teacher'), (req, res) => {
  const exams = store.read('exams');
  const exam = exams.find((e) => e.id === req.params.id);
  if (!exam) return fail(res, 404, '试卷不存在');
  if (exam.createdBy !== req.user.username) return fail(res, 403, '只能查看自己创建的试卷');
  const subs = store.read('submissions').filter((s) => s.examId === req.params.id);
  ok(res, { exam, submissions: subs });
});

// 老师复核/调整主观题分数
app.put('/api/submissions/:id', auth.requireRole('teacher'), (req, res) => {
  const subs = store.read('submissions');
  const i = subs.findIndex((s) => s.id === req.params.id);
  if (i < 0) return fail(res, 404, '提交记录不存在');
  const { adjustments } = req.body || {}; // [{seq, obtained}]
  if (Array.isArray(adjustments)) {
    const map = new Map(adjustments.map((a) => [a.seq, a.obtained]));
    let total = 0;
    for (const d of subs[i].result.details) {
      if (map.has(d.seq)) d.obtained = Number(map.get(d.seq));
      total += d.obtained;
    }
    subs[i].result.total = total;
    subs[i].finalTotal = total;
  }
  subs[i].status = 'reviewed';
  subs[i].reviewedBy = req.user.username;
  subs[i].reviewedAt = new Date().toISOString();
  store.write('submissions', subs);
  ok(res, subs[i]);
});

// ---------- 概览统计（老师） ----------
app.get('/api/stats', auth.requireRole('teacher'), (req, res) => {
  const knowledge = store.read('knowledge');
  const questions = store.read('questions');
  const exams = store.read('exams').filter((e) => e.createdBy === req.user.username);
  const subs = store.read('submissions');
  const myExamIds = new Set(exams.map((e) => e.id));
  const mySubs = subs.filter((s) => myExamIds.has(s.examId));
  ok(res, {
    knowledgeCount: knowledge.length,
    questionCount: questions.length,
    examCount: exams.length,
    submissionCount: mySubs.length,
    pendingReview: mySubs.filter((s) => s.status === 'pending_review').length,
  });
});

// ---------- 班级（共享存储，跨浏览器/设备） ----------
function genClassCode() {
  const s = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 剔除易混淆字符 I O 0 1
  let c = '';
  for (let i = 0; i < 6; i++) c += s[Math.floor(Math.random() * s.length)];
  return c;
}

// 老师创建班级
app.post('/api/classes', auth.requireRole('teacher'), (req, res) => {
  const { name } = req.body || {};
  if (!name || !name.trim()) return fail(res, 400, '请填写班级名称');
  const classes = store.read('classes');
  const cls = {
    id: store.newId('cls'),
    name: name.trim(),
    teacher: req.user.username,
    teacherName: req.user.name,
    code: genClassCode(),
    createdAt: new Date().toISOString(),
    students: [],
    examIds: [],
  };
  classes.push(cls);
  store.write('classes', classes);
  ok(res, cls);
});

// 列表：老师看自己创建的；学生看已加入的（附带试卷元信息）
app.get('/api/classes', auth.requireAuth, (req, res) => {
  const classes = store.read('classes');
  const exams = store.read('exams');
  const list = req.user.role === 'teacher'
    ? classes.filter((c) => c.teacher === req.user.username)
    : classes.filter((c) => c.students.includes(req.user.username));
  // 附带 examMeta 供前端展示
  const withMeta = list.map((c) => ({
    ...c,
    examMeta: c.examIds.map((eid) => {
      const e = exams.find((x) => x.id === eid);
      if (!e) return null;
      return { id: e.id, title: e.title, grade: e.grade, subject: e.subject, questionCount: e.questions.length, totalScore: e.totalScore };
    }).filter(Boolean),
  }));
  ok(res, withMeta);
});

// 班级详情（含已发布试卷元信息）
app.get('/api/classes/:id', auth.requireAuth, (req, res) => {
  const classes = store.read('classes');
  const c = classes.find((x) => x.id === req.params.id);
  if (!c) return fail(res, 404, '班级不存在');
  if (c.teacher !== req.user.username && !c.students.includes(req.user.username)) {
    return fail(res, 403, '无权访问该班级');
  }
  const exams = store.read('exams');
  const examMeta = c.examIds.map((eid) => {
    const e = exams.find((x) => x.id === eid);
    if (!e) return null;
    return { id: e.id, title: e.title, grade: e.grade, subject: e.subject, questionCount: e.questions.length, totalScore: e.totalScore };
  }).filter(Boolean);
  ok(res, { class: c, exams: examMeta });
});

// 学生用邀请码加入
app.post('/api/classes/join', auth.requireRole('student'), (req, res) => {
  const { code } = req.body || {};
  if (!code || !code.trim()) return fail(res, 400, '请输入邀请码');
  const classes = store.read('classes');
  const c = classes.find((x) => x.code.toUpperCase() === code.trim().toUpperCase());
  if (!c) return fail(res, 404, '邀请码无效');
  if (c.students.includes(req.user.username)) return fail(res, 400, '你已在该班级');
  c.students.push(req.user.username);
  store.write('classes', classes);
  ok(res, c);
});

// 老师把试卷加入/移出班级（examIds 为最终集合）
app.post('/api/classes/:id/exams', auth.requireRole('teacher'), (req, res) => {
  const classes = store.read('classes');
  const c = classes.find((x) => x.id === req.params.id);
  if (!c) return fail(res, 404, '班级不存在');
  if (c.teacher !== req.user.username) return fail(res, 403, '只能操作自己创建的班级');
  const { examIds } = req.body || {};
  if (!Array.isArray(examIds)) return fail(res, 400, 'examIds 必须为数组');
  c.examIds = examIds;
  store.write('classes', classes);
  ok(res, c);
});

app.delete('/api/classes/:id/exams/:examId', auth.requireRole('teacher'), (req, res) => {
  const classes = store.read('classes');
  const c = classes.find((x) => x.id === req.params.id);
  if (!c) return fail(res, 404, '班级不存在');
  if (c.teacher !== req.user.username) return fail(res, 403, '只能操作自己创建的班级');
  c.examIds = c.examIds.filter((id) => id !== req.params.examId);
  store.write('classes', classes);
  ok(res, c);
});

// 老师查看自己全部试卷的提交（批改管理列表）
app.get('/api/submissions', auth.requireRole('teacher'), (req, res) => {
  const exams = store.read('exams');
  const myExamIds = new Set(exams.filter((e) => e.createdBy === req.user.username).map((e) => e.id));
  const subs = store.read('submissions').filter((s) => myExamIds.has(s.examId));
  ok(res, subs);
});

// ---------- 讨论区（同班级学生可发帖评论） ----------
app.get('/api/discussions', auth.requireAuth, (req, res) => {
  let list = store.read('discussions');
  const { classId } = req.query;
  // 学生只能看自己班级的讨论
  if (req.user.role === 'student') {
    const myClasses = store.read('classes').filter((c) => c.students.includes(req.user.username));
    const myClassIds = new Set(myClasses.map((c) => c.id));
    list = list.filter((d) => myClassIds.has(d.classId));
  }
  // 老师可以看某个班级的
  if (req.user.role === 'teacher' && classId) {
    const c = store.read('classes').find((x) => x.id === classId);
    if (c && c.teacher !== req.user.username) return fail(res, 403, '无权查看该班级讨论');
    list = list.filter((d) => d.classId === classId);
  }
  // 按时间倒序排列
  list.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
  ok(res, list);
});

app.post('/api/discussions', auth.requireAuth, (req, res) => {
  const { title, content, classId } = req.body || {};
  if (!title || !title.trim()) return fail(res, 400, '标题必填');
  if (!content || !content.trim()) return fail(res, 400, '内容必填');
  if (!classId) return fail(res, 400, 'classId 必填');
  // 验证用户是否有权限在该班级发帖
  const classes = store.read('classes');
  const c = classes.find((x) => x.id === classId);
  if (!c) return fail(res, 404, '班级不存在');
  if (req.user.role === 'student' && !c.students.includes(req.user.username)) {
    return fail(res, 403, '你不在该班级中');
  }
  if (req.user.role === 'teacher' && c.teacher !== req.user.username) {
    return fail(res, 403, '你未创建该班级');
  }
  const list = store.read('discussions');
  const item = {
    id: store.newId('disc'),
    title: title.trim(),
    content: content.trim(),
    createdBy: req.user.username,
    createdByName: req.user.name,
    classId,
    createdAt: new Date().toISOString(),
    comments: [],
  };
  list.push(item);
  store.write('discussions', list);
  ok(res, item);
});

app.post('/api/discussions/:id/comments', auth.requireAuth, (req, res) => {
  const list = store.read('discussions');
  const d = list.find((x) => x.id === req.params.id);
  if (!d) return fail(res, 404, '讨论不存在');
  const { content } = req.body || {};
  if (!content || !content.trim()) return fail(res, 400, '评论内容必填');
  // 验证用户是否有权限：学生必须在讨论所属班级中
  if (req.user.role === 'student') {
    const classes = store.read('classes');
    const c = classes.find((x) => x.id === d.classId);
    if (!c || !c.students.includes(req.user.username)) return fail(res, 403, '你不在该班级中');
  }
  d.comments = d.comments || [];
  d.comments.push({
    id: store.newId('cmt'),
    author: req.user.username,
    authorName: req.user.name,
    content: content.trim(),
    createdAt: new Date().toISOString(),
  });
  store.write('discussions', list);
  ok(res, d);
});

app.delete('/api/discussions/:id', auth.requireAuth, (req, res) => {
  let list = store.read('discussions');
  const d = list.find((x) => x.id === req.params.id);
  if (!d) return fail(res, 404, '讨论不存在');
  if (d.createdBy !== req.user.username) return fail(res, 403, '只能删除自己的讨论');
  list = list.filter((x) => x.id !== req.params.id);
  store.write('discussions', list);
  ok(res, { deleted: true });
});

app.delete('/api/discussions/:id/comments/:cid', auth.requireAuth, (req, res) => {
  const list = store.read('discussions');
  const d = list.find((x) => x.id === req.params.id);
  if (!d) return fail(res, 404, '讨论不存在');
  if (!d.comments) return fail(res, 404, '评论不存在');
  const ci = d.comments.findIndex((c) => c.id === req.params.cid);
  if (ci < 0) return fail(res, 404, '评论不存在');
  if (d.comments[ci].author !== req.user.username) return fail(res, 403, '只能删除自己的评论');
  d.comments.splice(ci, 1);
  store.write('discussions', list);
  ok(res, { deleted: true });
});

// ---------- 好友系统 ----------
app.get('/api/friends', auth.requireAuth, (req, res) => {
  const list = store.read('friends');
  const mine = list.filter((f) =>
    (f.from === req.user.username || f.to === req.user.username) && f.status === 'accepted'
  );
  // 返回好友信息（包括用户信息）
  const users = store.read('users');
  const friends = mine.map((f) => {
    const otherName = f.from === req.user.username ? f.to : f.from;
    const otherUser = users.find((u) => u.username === otherName);
    return {
      friendshipId: f.id,
      username: otherName,
      name: otherUser ? otherUser.name : otherName,
      role: otherUser ? otherUser.role : '',
      since: f.respondedAt || f.requestedAt,
    };
  });
  ok(res, friends);
});

// 获取好友请求（待处理的请求）
app.get('/api/friends/requests', auth.requireAuth, (req, res) => {
  const list = store.read('friends');
  const mine = list.filter((f) => f.to === req.user.username && f.status === 'pending');
  const users = store.read('users');
  const requests = mine.map((f) => {
    const fromUser = users.find((u) => u.username === f.from);
    return {
      id: f.id,
      from: f.from,
      fromName: fromUser ? fromUser.name : f.from,
      requestedAt: f.requestedAt,
    };
  });
  ok(res, requests);
});

app.post('/api/friends/request', auth.requireAuth, (req, res) => {
  const { username } = req.body || {};
  if (!username || !username.trim()) return fail(res, 400, '用户名必填');
  if (username === req.user.username) return fail(res, 400, '不能添加自己为好友');
  const users = store.read('users');
  const target = users.find((u) => u.username === username);
  if (!target) return fail(res, 404, '用户不存在');
  const list = store.read('friends');
  // 检查是否已是好友
  const existing = list.find((f) =>
    ((f.from === req.user.username && f.to === username) || (f.from === username && f.to === req.user.username)) &&
    f.status === 'accepted'
  );
  if (existing) return fail(res, 400, '已经是好友了');
  // 检查是否已有待处理请求
  const pending = list.find((f) =>
    f.from === req.user.username && f.to === username && f.status === 'pending'
  );
  if (pending) return fail(res, 400, '已发送过好友请求，等待对方处理');
  const item = {
    id: store.newId('fr'),
    from: req.user.username,
    to: username,
    status: 'pending',
    requestedAt: new Date().toISOString(),
    respondedAt: null,
  };
  list.push(item);
  store.write('friends', list);
  ok(res, item);
});

app.put('/api/friends/request/:id', auth.requireAuth, (req, res) => {
  const list = store.read('friends');
  const f = list.find((x) => x.id === req.params.id);
  if (!f) return fail(res, 404, '好友请求不存在');
  if (f.to !== req.user.username) return fail(res, 403, '只能处理发给自己的请求');
  const { action } = req.body || {};
  if (action !== 'accept' && action !== 'reject') return fail(res, 400, 'action 必须是 accept 或 reject');
  f.status = action === 'accept' ? 'accepted' : 'rejected';
  f.respondedAt = new Date().toISOString();
  store.write('friends', list);
  ok(res, f);
});

// ---------- 聊天消息 ----------
app.get('/api/messages/:friendUsername', auth.requireAuth, (req, res) => {
  const friend = req.params.friendUsername;
  // 验证确实是好友
  const friends = store.read('friends');
  const isFriend = friends.find((f) =>
    ((f.from === req.user.username && f.to === friend) || (f.from === friend && f.to === req.user.username)) &&
    f.status === 'accepted'
  );
  if (!isFriend) return fail(res, 403, '不是好友');
  const list = store.read('messages');
  const msgs = list.filter((m) =>
    (m.from === req.user.username && m.to === friend) || (m.from === friend && m.to === req.user.username)
  ).sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  ok(res, msgs);
});

app.post('/api/messages/:friendUsername', auth.requireAuth, (req, res) => {
  const friend = req.params.friendUsername;
  // 验证好友关系
  const friends = store.read('friends');
  const isFriend = friends.find((f) =>
    ((f.from === req.user.username && f.to === friend) || (f.from === friend && f.to === req.user.username)) &&
    f.status === 'accepted'
  );
  if (!isFriend) return fail(res, 403, '不是好友');
  const { content } = req.body || {};
  if (!content || !content.trim()) return fail(res, 400, '消息内容不能为空');
  const list = store.read('messages');
  const msg = {
    id: store.newId('msg'),
    from: req.user.username,
    to: friend,
    fromName: req.user.name,
    content: content.trim(),
    createdAt: new Date().toISOString(),
    read: false,
  };
  list.push(msg);
  store.write('messages', list);
  ok(res, msg);
});

// 未读消息数
app.get('/api/messages/unread/count', auth.requireAuth, (req, res) => {
  const list = store.read('messages');
  const count = list.filter((m) => m.to === req.user.username && !m.read).length;
  ok(res, { count });
});

// 最近未读消息详情（分组）
app.get('/api/messages/unread', auth.requireAuth, (req, res) => {
  const list = store.read('messages');
  const mine = list.filter((m) => m.to === req.user.username && !m.read);
  // 按发件人分组
  const groups = {};
  mine.forEach((m) => {
    if (!groups[m.from]) groups[m.from] = { from: m.from, fromName: m.fromName, count: 0 };
    groups[m.from].count++;
  });
  ok(res, Object.values(groups));
});

// 标记为已读
app.put('/api/messages/read', auth.requireAuth, (req, res) => {
  const { from } = req.body || {};
  if (!from) return fail(res, 400, 'from 必填');
  const list = store.read('messages');
  let count = 0;
  list.forEach((m) => {
    if (m.to === req.user.username && m.from === from && !m.read) {
      m.read = true;
      count++;
    }
  });
  store.write('messages', list);
  ok(res, { markedRead: count });
});

// 兜底
app.use((req, res) => fail(res, 404, '接口不存在'));

app.listen(PORT, () => {
  console.log(`AI 在线组卷考试系统已启动: http://localhost:${PORT}`);
});
