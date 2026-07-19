'use strict';
/**
 * 批改引擎。
 * - 客观题（单选/多选/判断/填空）：精确比对答案，自动判分。
 * - 主观题：基于关键词命中率的启发式算法给出“AI 参考评分”，并附评分参考（rubric），
 *   最终得分由老师复核确认（老师可在后台调整）。
 */

function normalize(s) {
  return String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, '');
}

/**
 * 选择题自动批改（单选 + 多选）：精确比对选项集合，未作答计 0 分。
 * 返回正确选项索引 correctOptions，供前端高亮展示。
 */
function gradeChoice(q, studentAnswer) {
  const correct = q.answer;
  let right = false;
  if (q.type === 'multiple') {
    const a = Array.isArray(studentAnswer)
      ? studentAnswer.map(Number).filter((n) => !Number.isNaN(n)).sort((x, y) => x - y)
      : [];
    const b = Array.isArray(correct) ? correct.map(Number).sort((x, y) => x - y) : [];
    right = a.length === b.length && b.length > 0 && a.every((v, i) => v === b[i]);
  } else {
    // 单选题：空作答视为错误
    if (studentAnswer === '' || studentAnswer === null || studentAnswer === undefined) {
      right = false;
    } else {
      right = Number(studentAnswer) === Number(correct);
    }
  }
  return {
    correct: right,
    obtained: right ? q.score : 0,
    correctOptions: Array.isArray(correct) ? correct : [correct],
  };
}

function gradeObjective(q, studentAnswer) {
  if (q.type === 'single' || q.type === 'multiple') {
    const r = gradeChoice(q, studentAnswer);
    return { correct: r.correct, obtained: r.obtained, correctOptions: r.correctOptions };
  }
  const correct = q.answer;
  let right = false;
  if (q.type === 'judge') {
    right = studentAnswer === correct || studentAnswer === (correct ? 'true' : 'false');
  } else if (q.type === 'fill') {
    right = normalize(studentAnswer) === normalize(correct);
  } else {
    right = Number(studentAnswer) === Number(correct);
  }
  return { correct: right, obtained: right ? q.score : 0 };
}

/**
 * 主观题启发式评分：统计关键词命中比例，映射到得分区间。
 * 命中率越高得分越高；完全命中给满分，零命中给 0 分（需老师复核）。
 */
function gradeSubjective(q, studentAnswer) {
  const text = String(studentAnswer || '').trim();
  const max = q.maxScore || 10;
  const kws = Array.isArray(q.keywords) ? q.keywords : [];
  if (!text) return { obtained: 0, ratio: 0, hit: [], suggested: true };
  if (!kws.length) {
    // 无关键词时按字数给参考分（老师复核为准）
    const ratio = Math.min(1, text.length / 80);
    return { obtained: Math.round(max * ratio), ratio, hit: [], suggested: true };
  }
  const lower = text.toLowerCase();
  const hit = kws.filter((k) => lower.includes(String(k).toLowerCase()));
  const ratio = hit.length / kws.length;
  // 轻微非线性：命中过半给较高比例
  const scaled = ratio < 0.5 ? ratio * 0.8 : 0.5 + (ratio - 0.5) * 1.0;
  const obtained = Math.max(0, Math.min(max, Math.round(max * scaled)));
  return { obtained, ratio, hit, suggested: true };
}

/**
 * 批改一份提交。
 * @param {Array} questions 试卷完整题目（含 answer/rubric/keywords）
 * @param {Array} answers 学生作答 [{seq, answer}]
 */
function grade(questions, answers) {
  const map = new Map(answers.map((a) => [a.seq, a.answer]));
  let total = 0;
  let objectiveTotal = 0;
  let choiceTotal = 0;
  const details = questions.map((q) => {
    const studentAnswer = map.get(q.seq);
    let res;
    if (q.type === 'subjective') {
      res = gradeSubjective(q, studentAnswer);
      total += res.obtained;
    } else {
      res = gradeObjective(q, studentAnswer);
      total += res.obtained;
      objectiveTotal += q.score;
      if (q.type === 'single' || q.type === 'multiple') choiceTotal += q.score;
    }
    return {
      seq: q.seq,
      type: q.type,
      typeLabel: q.typeLabel,
      studentAnswer: studentAnswer === undefined ? null : studentAnswer,
      correctAnswer: q.answer,
      correctOptions: res.correctOptions || null,
      correct: res.correct === undefined ? null : res.correct,
      obtained: res.obtained,
      fullScore: q.score,
      analysis: q.analysis || null,
      rubric: q.rubric || null,
      keywordsHit: res.hit || null,
      ratio: res.ratio || null,
      suggested: res.suggested || false,
      autoGraded: q.type !== 'subjective',
    };
  });
  return {
    details,
    total,
    totalScore: questions.reduce((s, q) => s + q.score, 0),
    objectiveTotal,
    choiceTotal,
    subjectiveNeedsReview: details.some((d) => d.type === 'subjective'),
    choiceAutoGraded: details.some((d) => d.type === 'single' || d.type === 'multiple'),
  };
}

module.exports = { grade, gradeObjective, gradeSubjective, gradeChoice };
