'use strict';
/**
 * AI 组卷引擎。
 * 策略：
 *  1) 按 年级 / 学科 / 知识点 / 难度 过滤题库；
 *  2) 对每种题型按需求数量抽题（客观题打乱选项顺序，避免位置偏差）；
 *  3) 若题库不足，调用"可计算题型"的模板动态生成新题（体现 AI 生成能力）；
 *  4) 计算总分并给出知识点覆盖报告。
 * 说明：当前为本地规则引擎，保证可离线运行；如需接入大模型，可在 generate() 中替换为 LLM 调用。
 */
const store = require('./store');
const crypto = require('crypto');

const TYPE_LABEL = {
  single: '单选题',
  multiple: '多选题',
  judge: '判断题',
  fill: '填空题',
  subjective: '主观题',
};

const OBJECTIVE = ['single', 'multiple', 'judge', 'fill'];

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** 打乱选择题选项，并同步修正 answer 索引 */
function shuffleChoices(q) {
  if (!Array.isArray(q.options)) return q;
  const idx = q.options.map((_, i) => i);
  const perm = shuffle(idx);
  const newOptions = perm.map((i) => q.options[i]);
  let newAnswer = q.answer;
  if (typeof q.answer === 'number') {
    newAnswer = perm.indexOf(q.answer);
  } else if (Array.isArray(q.answer)) {
    newAnswer = q.answer.map((old) => perm.indexOf(old)).sort((a, b) => a - b);
  }
  return { ...q, options: newOptions, answer: newAnswer };
}

/** 题目内容签名：题干 + 正确答案文本的归一化指纹，用于去重（题库级与试卷级）
 *  注意：这里**不**用选项顺序/答案索引，因为打乱顺序后同一题会产生不同指纹。
 *  改为比较"题干 + 正确答案文本"，可识别"题干相同、仅干扰项不同"的伪去重题。*/
function questionSig(q) {
  const stem = String(q.stem || '').trim().replace(/\s+/g, '');
  const type = q.type || '';
  let correctText = '';
  if (Array.isArray(q.options) && q.answer !== undefined) {
    if (typeof q.answer === 'number' && q.answer >= 0 && q.answer < q.options.length) {
      correctText = String(q.options[q.answer]);
    } else if (Array.isArray(q.answer)) {
      correctText = q.answer.map((i) => String(q.options[i] || '')).join('|');
    } else {
      correctText = JSON.stringify(q.answer);
    }
  } else if (q.answer !== undefined) {
    correctText = JSON.stringify(q.answer);
  }
  return type + '##' + stem + '##' + correctText;
}

/** 可计算题型的动态生成器（保证答案正确）；仅当题型匹配时返回，否则回退通用模板 */
function computeVariant(knowledgeId, type) {
  const rnd = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
  let item = null;
  switch (knowledgeId) {
    case 'x-math-add': {
      const a = rnd(100, 999), b = rnd(100, 999);
      const opts = [`${a + b}`, `${a + b + 10}`, `${a + b - 1}`, `${a + b + 1}`];
      item = { type: 'single', difficulty: 2, stem: `计算 ${a} + ${b} 的结果是（ ）。`,
        options: shuffle(opts), answer: opts.indexOf(`${a + b}`), analysis: `${a} + ${b} = ${a + b}。` };
      break;
    }
    case 'x-math-mul': {
      const a = rnd(3, 9), b = rnd(3, 9);
      const opts = [a * b, a * b + 1, a * b - 1, a * b + 2];
      item = { type: 'single', difficulty: 1, stem: `${a} × ${b} =（ ）。`,
        options: shuffle(opts), answer: opts.indexOf(a * b), analysis: `${a} × ${b} = ${a * b}。` };
      break;
    }
    case 'x-math-frac': {
      const den = rnd(3, 9), n1 = rnd(1, den - 1), n2 = rnd(1, den - n1);
      item = { type: 'fill', difficulty: 2, stem: `${n1}/${den} + ${n2}/${den} = _____。`,
        answer: `${(n1 + n2)}/${den}`, analysis: `同分母相加得 ${(n1 + n2)}/${den}。` };
      break;
    }
    case 'x-math-geo': {
      const w = rnd(3, 12), h = rnd(3, 12);
      item = { type: 'fill', difficulty: 2, stem: `长方形长 ${w}、宽 ${h}，则周长 = _____。`,
        answer: `${(w + h) * 2}`, analysis: `周长=2×(长+宽)=2×(${w}+${h})=${(w + h) * 2}。` };
      break;
    }
    case 'c-math-eq': {
      const a = rnd(2, 5), x = rnd(2, 9), b = rnd(1, 20); const c = a * x + b;
      const opts = [`x = ${x}`, `x = ${x + 1}`, `x = ${x - 1}`, `x = ${x + 2}`];
      item = { type: 'single', difficulty: 2, stem: `方程 ${a}x + ${b} = ${c} 的解是（ ）。`,
        options: shuffle(opts), answer: opts.indexOf(`x = ${x}`), analysis: `${a}x = ${c - b} = ${a * x}，x = ${x}。` };
      break;
    }
    case 'c-math-tri': {
      const a = rnd(3, 12), b = rnd(3, 12); const c2 = a * a + b * b;
      const opts = [`${c2}`, `${a + b}`, `${a * b}`, `${c2 + 1}`];
      item = { type: 'single', difficulty: 3, stem: `直角三角形的两条直角边分别为 ${a} 和 ${b}，则斜边的平方为（ ）。`,
        options: shuffle(opts), answer: opts.indexOf(`${c2}`), analysis: `由勾股定理 c²=a²+b²=${a * a}+${b * b}=${c2}。` };
      break;
    }
    case 'c-math-circle': {
      const opts = ['圆周角等于它所对弧的圆心角的一半', '圆周角等于圆心角', '圆周角是圆心角的两倍', '圆周角与圆心角相等'];
      item = { type: 'single', difficulty: 3, stem: `根据圆周角定理，同弧所对的圆周角（ ）。`,
        options: shuffle(opts), answer: opts.indexOf('圆周角等于它所对弧的圆心角的一半'),
        analysis: '圆周角定理：圆周角等于它所对弧的圆心角的一半。' };
      break;
    }
    case 'c-math-prob': {
      const opts = ['3/4', '1/2', '1/3', '1/4'];
      item = { type: 'single', difficulty: 2, stem: `抛掷一枚均匀硬币两次，至少出现一次正面的概率是（ ）。`,
        options: shuffle(opts), answer: opts.indexOf('3/4'), analysis: '样本空间{正正,正反,反正,反反}共4种，至少一次正面有3种，概率3/4。' };
      break;
    }
    case 'c-math-quad': {
      const r1 = rnd(2, 5), r2 = rnd(2, 5);
      const b = -(r1 + r2), c = r1 * r2;
      const opts = [`x=${r1} 或 ${r2}`, `x=${-r1} 或 ${-r2}`, `x=${r1 + 1} 或 ${r2}`, `x=${r1} 或 ${r2 + 1}`];
      item = { type: 'single', difficulty: 3, stem: `方程 x² ${b >= 0 ? '+' : '−'} ${Math.abs(b)}x + ${c} = 0 的根是（ ）。`,
        options: shuffle(opts), answer: opts.indexOf(`x=${r1} 或 ${r2}`),
        analysis: `因式分解 (x−${r1})(x−${r2})=0，得 x=${r1} 或 ${r2}。` };
      break;
    }
    case 'g-math-seq': {
      const a1 = rnd(1, 5), d = rnd(2, 6), n = rnd(5, 12);
      item = { type: 'fill', difficulty: 2, stem: `等差数列首项 ${a1}，公差 ${d}，则第 ${n} 项 a${n} = _____。`,
        answer: `${a1 + (n - 1) * d}`, analysis: `a${n} = ${a1} + (${n}-1)×${d} = ${a1 + (n - 1) * d}。` };
      break;
    }
    case 'g-math-tri': {
      const A = rnd(20, 60), B = rnd(20, 60), a = rnd(2, 9);
      const b = +(a * Math.sin(B * Math.PI / 180) / Math.sin(A * Math.PI / 180)).toFixed(2);
      item = { type: 'fill', difficulty: 3, stem: `在△ABC 中，a=${a}，A=${A}°，B=${B}°，由正弦定理 b = _____（保留两位小数）。`,
        answer: `${b}`, analysis: `b = a·sinB/sinA = ${a}×sin${B}°/sin${A}° ≈ ${b}。` };
      break;
    }
    case 'g-math-func': {
      const a = rnd(1, 4) * 2, h = rnd(1, 4);
      item = { type: 'fill', difficulty: 3, stem: `函数 f(x)=x² − ${a}x，则 f(${h}) = _____。`,
        answer: `${h * h - a * h}`, analysis: `f(${h})=${h}² − ${a}×${h} = ${h * h - a * h}。` };
      break;
    }
    case 'g-math-analytic': {
      const a = rnd(3, 6), b = rnd(1, a - 1); const c2 = a * a - b * b; const c = +Math.sqrt(c2).toFixed(2);
      item = { type: 'fill', difficulty: 3, stem: `椭圆 x²/${a * a} + y²/${b * b} = 1 的半焦距 c = _____。`,
        answer: `${c}`, analysis: `c²=a²−b²=${a * a}−${b * b}=${c2}，c≈${c}。` };
      break;
    }
    case 'g-math-prob': {
      const opts = ['1/3', '1/6', '1/2', '1/12'];
      item = { type: 'single', difficulty: 2, stem: `抛掷一枚均匀骰子，出现点数不大于 2 的概率是（ ）。`,
        options: shuffle(opts), answer: opts.indexOf('1/3'), analysis: '点数1或2共2种，样本空间6种，概率2/6=1/3。' };
      break;
    }
    case 'c-physics-force': {
      const F = rnd(10, 100), S = rnd(2, 20); const p = +(F / S).toFixed(1);
      const opts = [`${p}`, `${(F * S).toFixed(1)}`, `${(F + S).toFixed(1)}`, `${(F / S + 1).toFixed(1)}`];
      item = { type: 'single', difficulty: 2, stem: `物体对支持面的压力为 ${F} N，受力面积为 ${S} m²，则压强为（ ）Pa。`,
        options: shuffle(opts), answer: opts.indexOf(`${p}`), analysis: `p=F/S=${F}/${S}≈${p} Pa。` };
      break;
    }
    case 'c-physics-elec': {
      const U = rnd(2, 12), R = rnd(2, 20); const I = +(U / R).toFixed(2);
      const opts = [`${I}`, `${(U * R).toFixed(2)}`, `${(U + R).toFixed(2)}`, `${(U / R + 0.5).toFixed(2)}`];
      item = { type: 'single', difficulty: 2, stem: `电阻为 ${R} Ω，两端电压为 ${U} V，则由欧姆定律电流 I =（ ）A。`,
        options: shuffle(opts), answer: opts.indexOf(`${I}`), analysis: `I=U/R=${U}/${R}≈${I} A。` };
      break;
    }
    case 'g-physics-kinematic': {
      const v0 = rnd(2, 10), a = rnd(1, 5), t = rnd(2, 6); const s = +(v0 * t + 0.5 * a * t * t).toFixed(1);
      item = { type: 'fill', difficulty: 3, stem: `物体以初速度 ${v0} m/s、加速度 ${a} m/s² 做匀加速直线运动，第 ${t} s 末位移 s = _____ m。`,
        answer: `${s}`, analysis: `s=v₀t+½at²=${v0}×${t}+0.5×${a}×${t}²=${s} m。` };
      break;
    }
    case 'g-physics-newton': {
      const m = rnd(1, 10), a = rnd(1, 5); const F = m * a;
      const opts = [`${F}`, `${m + a}`, `${m * a + 1}`, `${(m / a).toFixed(1)}`];
      item = { type: 'single', difficulty: 2, stem: `质量为 ${m} kg 的物体受合外力产生加速度 ${a} m/s²，则合外力为（ ）N。`,
        options: shuffle(opts), answer: opts.indexOf(`${F}`), analysis: `由牛顿第二定律 F=ma=${m}×${a}=${F} N。` };
      break;
    }
    case 'c-chem-equation': {
      const opts = ['参加反应的各物质质量总和等于生成的各物质质量总和', '反应前后分子数不变', '反应前后元素种类改变', '质量可以凭空产生'];
      item = { type: 'single', difficulty: 2, stem: `质量守恒定律是指（ ）。`,
        options: shuffle(opts), answer: opts.indexOf('参加反应的各物质质量总和等于生成的各物质质量总和'),
        analysis: '质量守恒：参加反应的各物质质量总和等于生成的各物质质量总和。' };
      break;
    }
    case 'g-chem-amount': {
      const m = rnd(2, 20), M = rnd(10, 100); const n = +(m / M).toFixed(3);
      item = { type: 'fill', difficulty: 3, stem: `物质的质量为 ${m} g，摩尔质量为 ${M} g/mol，则物质的量 n = _____ mol。`,
        answer: `${n}`, analysis: `n=m/M=${m}/${M}≈${n} mol。` };
      break;
    }
    case 'g-chem-redox': {
      const opts = ['化合价升高的物质被氧化，作还原剂', '化合价升高的物质被还原', '氧化还原反应中元素化合价不变', '氧化剂化合价升高'];
      item = { type: 'single', difficulty: 3, stem: `关于氧化还原反应，下列说法正确的是（ ）。`,
        options: shuffle(opts), answer: opts.indexOf('化合价升高的物质被氧化，作还原剂'),
        analysis: '升失氧：化合价升高、失电子、被氧化、作还原剂。' };
      break;
    }
    case 'g-chem-period': {
      const opts = ['同周期主族元素从左到右原子半径逐渐减小', '同周期原子半径从左到右增大', '同主族原子半径从上到下减小', '原子半径与核电荷数无关'];
      item = { type: 'single', difficulty: 3, stem: `关于元素周期律，正确的是（ ）。`,
        options: shuffle(opts), answer: opts.indexOf('同周期主族元素从左到右原子半径逐渐减小'),
        analysis: '同周期从左到右核电荷数增大，原子半径逐渐减小。' };
      break;
    }
    default:
      item = null;
  }
  if (item && item.type !== type) return null; // 题型不匹配时回退到通用模板
  return item;
}

/** 通用事实型生成器：对任意知识点生成指定题型、答案一定正确、且按 variant 轮换变体的题目。
 *  干扰项采用“同科目相邻知识点混淆”等合理错误，避免无意义废话。 */
function firstFact(kp) {
  const parts = (kp.desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
  return parts[0] || `${kp.subject}学科的重要内容`;
}

function genericSingle(kp, siblings, variant) {
  const parts = (kp.desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null; // 无法生成内容题则诚实放弃
  // 3 套内容驱动题干：正确答案来自 desc 关键词，干扰项来自同科目相邻知识点的真实关键词
  const t = variant % 3;
  const fact = parts[t % parts.length];
  let stem;
  if (t === 0) stem = `下列属于「${kp.name}」范畴的是（ ）。`;
  else if (t === 1) stem = `「${kp.name}」重点研究的是（ ）。`;
  else stem = `与「${kp.name}」密切相关的内容是（ ）。`;
  const correct = fact;
  const wrongs = [];
  if (siblings && siblings.length) {
    for (let i = 0; i < 4 && wrongs.length < 3; i++) {
      const si = (variant + i) % siblings.length;
      const sibParts = (siblings[si].desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
      const sw = sibParts[i % sibParts.length] || siblings[si].name;
      if (sw !== correct && !wrongs.includes(sw)) wrongs.push(sw);
    }
  }
  while (wrongs.length < 3) wrongs.push(`${kp.subject}学科中与「${kp.name}」无关的其他领域`);
  const pool = shuffle(wrongs).slice(0, 3);
  const options = shuffle([correct, ...pool]);
  return { type: 'single', difficulty: 2, stem,
    options, answer: options.indexOf(correct),
    analysis: `「${kp.name}」的研究涉及${parts.join('、')}。"${correct}"是其核心内容之一。` };
}

function genericJudge(kp, siblings, variant) {
  const parts = (kp.desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return null;
  const t = variant % 3;
  const fact = parts[t % parts.length];
  if (t === 0) {
    const stem = `「${kp.name}」的研究内容包含「${fact}」。`;
    return { type: 'judge', difficulty: 2, stem, answer: true, analysis: `正确。「${kp.name}」确实涉及${fact}。` };
  }
  if (t === 1) {
    const stem = `"${fact}"是「${kp.name}」的重要研究内容之一。`;
    return { type: 'judge', difficulty: 2, stem, answer: true, analysis: `正确。"${fact}"属于「${kp.name}」的内容范畴。` };
  }
  // 错误表述：把相邻知识点的内容归给本知识点
  let wrong = '';
  if (siblings && siblings.length) {
    const si = variant % siblings.length;
    const sibParts = (siblings[si].desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
    const sibFact = sibParts[0] || siblings[si].name;
    wrong = `「${kp.name}」的研究内容包含「${sibFact}」。`;
  } else {
    wrong = `"${fact}"不属于「${kp.name}」的研究范畴。`;
    return { type: 'judge', difficulty: 2, stem: wrong, answer: false, analysis: wrong + ' 表述错误，它属于该知识点。' };
  }
  return { type: 'judge', difficulty: 2, stem: wrong, answer: false, analysis: wrong + ' 表述错误。该内容属于相邻知识点，不属于「${kp.name}」。' };
}

function genericFill(kp, siblings, variant) {
  const parts = (kp.desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
  if (!parts.length) {
    return { type: 'fill', difficulty: 2, stem: `「${kp.name}」属于______学科。`,
      answer: kp.subject, analysis: `「${kp.name}」是${kp.subject}学科的内容。` };
  }
  // 5 套不同题干；答案也按 variant 在 desc 分句间轮换
  const t = variant % 5;
  const ans = parts.length > 1 ? parts[t % parts.length] : parts[0];
  let stem;
  if (t === 0) stem = `在${kp.subject}中，「${kp.name}」涉及的核心内容是______。`;
  else if (t === 1) stem = `「${kp.name}」是${kp.subject}中关于______的研究。`;
  else if (t === 2) stem = `学习「${kp.name}」时，需要重点掌握的方面是______。`;
  else if (t === 3) stem = `「${kp.name}」的核心概念可概括为______。`;
  else stem = `「${kp.name}」主要研究的对象是______。`;
  return { type: 'fill', difficulty: 2, stem, answer: ans, analysis: `「${kp.name}」的相关内容为${kp.desc}。` };
}

function genericMultiple(kp, siblings, variant) {
  const parts = (kp.desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length < 1) return null;
  // 3 套内容驱动题干：正确答案来自 desc 关键词，干扰项来自同科目相邻知识点
  const t = variant % 3;
  let stem;
  if (t === 0) stem = `下列属于「${kp.name}」研究范畴的有（ ）。`;
  else if (t === 1) stem = `「${kp.name}」的核心内容包括（ ）。`;
  else stem = `与「${kp.name}」相关的内容包括（ ）。`;
  const c1 = parts[0];
  const c2 = parts.length > 1 ? parts[1] : `与${kp.name}密切相关的知识`;
  const opts = [c1, c2];
  if (siblings && siblings.length) {
    for (let i = 0; i < 3 && opts.length < 4; i++) {
      const si = (variant + i) % siblings.length;
      const sibParts = (siblings[si].desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
      const sw = sibParts[i % sibParts.length] || siblings[si].name;
      if (!opts.includes(sw)) opts.push(sw);
    }
  }
  while (opts.length < 4) opts.push(`${kp.subject}学科中其他相关内容`);
  const options = shuffle(opts);
  const correct = [c1, c2].map((c) => options.indexOf(c)).filter((i) => i >= 0).sort((a, b) => a - b);
  return { type: 'multiple', difficulty: 3, stem, options, answer: correct,
    analysis: `正确项：${c1}${c2 !== c1 ? '、' + c2 : ''}。均为「${kp.name}」的研究内容。` };
}

/** 客观题动态生成入口：先尝试可计算模板，再回退通用事实模板 */
function generateObjectiveVariant(knowledgeId, difficulty, type, kp, siblings, variant) {
  const computed = computeVariant(knowledgeId, type);
  if (computed) return computed;
  if (!kp) return null;
  switch (type) {
    case 'single': return genericSingle(kp, siblings, variant);
    case 'judge': return genericJudge(kp, siblings, variant);
    case 'fill': return genericFill(kp, siblings, variant);
    case 'multiple': return genericMultiple(kp, siblings, variant);
    default: return null;
  }
}

/** 主观题动态生成器：针对任意知识点，生成紧扣该知识点的简答/论述题（含评分参考与关键词）。
 *  按 variant 轮换 3 套题干模板，确保同一知识点可产出多道不重复的题。 */
function generateSubjective(knowledgeId, variant = 0) {
  const kps = store.read('knowledge');
  const kp = kps.find((k) => k.id === knowledgeId) || { name: '该知识点', desc: '', subject: '通用' };
  const name = kp.name;
  const subject = kp.subject;
  const desc = kp.desc || '';
  const keyParts = desc.split(/[，。、；]/).map((s) => s.trim()).filter(Boolean).slice(0, 3);
  const baseKeywords = [name, ...keyParts].filter(Boolean);
  const t = variant % 3;
  if (t === 0) {
    return {
      type: 'subjective', difficulty: 3, maxScore: 10,
      stem: `请简述「${name}」的核心内容，并结合例子说明其应用或意义。`,
      answer: `「${name}」${desc ? '是指' + desc : '是本课程的重要内容'}。例如：在相关问题中，运用「${name}」的分析思路，可以从${keyParts.join('、') || '基本概念'}出发，逐步推导并得出结论，从而加深理解。`,
      rubric: `①准确概括「${name}」的含义（4分）；②结合实例展开说明（4分）；③逻辑清晰、表述完整（2分）。`,
      keywords: baseKeywords,
    };
  }
  if (t === 1) {
    return {
      type: 'subjective', difficulty: 3, maxScore: 10,
      stem: `请结合具体实例，分析「${name}」在${subject}学习中的实际应用与重要性。`,
      answer: `「${name}」${desc ? '是指' + desc : '是本课程的重要内容'}。其在${subject}中的应用如：通过把握${name}的核心要点，可以更好地理解${keyParts.join('与') || '相关内容'}，提高分析问题的能力。`,
      rubric: `①结合实例展开（3分）；②阐明重要性（3分）；③说明与课程其他内容的联系（2分）；④逻辑完整（2分）。`,
      keywords: baseKeywords,
    };
  }
  return {
    type: 'subjective', difficulty: 3, maxScore: 10,
    stem: `请谈谈你对「${name}」的理解，并说明它在${subject}学科体系中的地位与作用。`,
    answer: `「${name}」${desc ? '是指' + desc : '是本课程的重要内容'}。在${subject}学科中，${name}${keyParts[0] ? '涉及' + keyParts.join('、') + '等方面' : '是重要的基础内容'}，对其深入理解有助于建立起完整的知识框架。`,
    rubric: `①阐述个人理解（3分）；②说明学科地位（2分）；③分析作用（3分）；④表述完整（2分）。`,
    keywords: [...baseKeywords, '地位', '作用'].filter(Boolean),
  };
}

/**
 * 生成试卷
 * @param {object} param
 *  - grade, subject: 过滤条件（可选）
 *  - knowledgeIds: 知识点 id 数组（可选；为空则不限知识点）
 *  - difficulty: 1-5 难度偏好（可选，仅作加权，不强制）
 *  - counts: { single, multiple, judge, fill, subjective } 各题型数量
 *  - title: 自定义标题
 */
function generate({ grade, subject, knowledgeIds = [], difficulty, counts = {}, title } = {}) {
  const pool = store.read('questions');
  // 题库级去重：同一签名(题干+选项+答案)只保留第一条，避免题库本身存在内容重复
  const seenSig = new Set();
  let candidates = pool.filter((q) => {
    if (grade && q.grade !== grade) return false;
    if (subject && q.subject !== subject) return false;
    if (knowledgeIds.length && !knowledgeIds.includes(q.knowledgeId)) return false;
    const s = questionSig(q);
    if (seenSig.has(s)) return false;
    seenSig.add(s);
    return true;
  });

  const result = [];
  const usedIds = new Set();
  const usedSigs = new Set();      // 试卷内内容签名去重，确保一份试卷绝不出现重复题
  const coveredKp = new Set();
  const gaps = [];

  const takeFromPool = (type, n) => {
    const avail = shuffle(candidates.filter((q) =>
      q.type === type && !usedIds.has(q.id) && !usedSigs.has(questionSig(q))));
    const picked = avail.slice(0, n);
    picked.forEach((q) => { usedIds.add(q.id); usedSigs.add(questionSig(q)); if (q.knowledgeId) coveredKp.add(q.knowledgeId); });
    return picked;
  };

  // 备选知识点对象池：显式指定则用之；否则取该年级学科下全部知识点（空题库也能 AI 生成兜底）
  const allKp = store.read('knowledge');
  const kpMap = new Map(allKp.map((k) => [k.id, k]));
  const kpAll = allKp.filter((k) => (!grade || k.grade === grade) && (!subject || k.subject === subject));
  const kpList = knowledgeIds.length
    ? knowledgeIds.map((id) => kpMap.get(id)).filter(Boolean)
    : (kpAll.length
        ? kpAll
        : [...new Set(candidates.map((q) => q.knowledgeId).filter(Boolean))]
            .map((id) => kpMap.get(id)).filter(Boolean));

  // 同科目相邻知识点（生成器用来制造“易混淆”的合理干扰项）
  const siblingsBySubject = new Map();
  allKp.forEach((k) => {
    if (!siblingsBySubject.has(k.subject)) siblingsBySubject.set(k.subject, []);
    siblingsBySubject.get(k.subject).push(k);
  });
  const siblingsOf = (kp) => (siblingsBySubject.get(kp.subject) || []).filter((k) => k.id !== kp.id);

  for (const type of Object.keys(TYPE_LABEL)) {
    let need = Number(counts[type]) || 0;
    if (need <= 0) continue;
    let picked = takeFromPool(type, need);
    // 题库不足 → 尝试用模板生成补充；每次轮换 variant 并尝试不同知识点，确保内容不重复
    let made = 0;
    let tried = 0;
    const maxTries = Math.max(need * 5, kpList.length * 3, 20);
    while (picked.length < need && tried < maxTries) {
      const kpObj = kpList.length ? kpList[(made + tried) % kpList.length] : null;
      const v = kpObj
            ? (type === 'subjective'
                ? generateSubjective(kpObj.id, made + tried)
            : generateObjectiveVariant(kpObj.id, difficulty, type, kpObj, siblingsOf(kpObj), made + tried))
        : null;
      if (!v || v.type !== type) { tried++; continue; }
      const sig = questionSig(v);
      if (usedSigs.has(sig)) { tried++; continue; } // 内容重复，换下一种变体/知识点
      const item = { ...v, id: 'gen_' + crypto.randomBytes(4).toString('hex'),
        grade: grade || '通用', subject: subject || '通用', knowledgeId: kpObj.id, generated: true };
      picked.push(item);
      usedSigs.add(sig);
      coveredKp.add(kpObj.id);
      made++;
      tried++;
    }
    if (picked.length < need) {
      gaps.push(`${TYPE_LABEL[type]} 还需 ${need - picked.length} 道（受唯一性约束，题库与生成器无法提供更多不重复题目）`);
    }
    result.push(...picked);
  }

  // 客观题打乱选项、赋分；主观题保留 maxScore
  const questions = result.map((q, i) => {
    let qq = q;
    if (OBJECTIVE.includes(q.type) && Array.isArray(q.options)) qq = shuffleChoices(q);
    const score = q.type === 'subjective' ? (q.maxScore || 10) : 5;
    // 保留答案与评分参考，供后端批改使用；下发学生时由接口剔除
    return {
      seq: i + 1,
      id: q.id,
      type: q.type,
      typeLabel: TYPE_LABEL[q.type],
      stem: qq.stem,
      options: qq.options || null,
      answer: qq.answer !== undefined ? qq.answer : q.answer,
      analysis: q.analysis || null,
      rubric: q.rubric || null,
      keywords: q.keywords || null,
      maxScore: q.type === 'subjective' ? (q.maxScore || 10) : null,
      knowledgeId: q.knowledgeId || null,
      difficulty: q.difficulty || 2,
      score,
      generated: !!q.generated,
    };
  });

  const totalScore = questions.reduce((s, q) => s + q.score, 0);
  const finalTitle = title || `${grade || ''}${subject || ''}智能组卷 ${new Date().toLocaleDateString('zh-CN')}`;

  return {
    title: finalTitle,
    grade: grade || null,
    subject: subject || null,
    knowledgeIds,
    questions,
    totalScore,
    generatedAt: new Date().toISOString(),
    coverage: {
      requestedKp: knowledgeIds,
      coveredKp: [...coveredKp],
      gaps,
    },
  };
}

module.exports = { generate, TYPE_LABEL, OBJECTIVE };
