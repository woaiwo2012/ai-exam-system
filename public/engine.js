/* 浏览器版 AI 组卷 / 批改引擎（无后端依赖） */
(function (global) {
  'use strict';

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
    return Object.assign({}, q, { options: newOptions, answer: newAnswer });
  }

  function questionSig(q) {
    const stem = String(q.stem || '').trim().replace(/\s+/g, '');
    const type = q.type || '';
    let correctText = '';
    if (Array.isArray(q.options) && q.answer !== undefined) {
      if (typeof q.answer === 'number' && q.answer >= 0 && q.answer < q.options.length) {
        correctText = String(q.options[q.answer]);
      } else if (Array.isArray(q.answer)) {
        correctText = q.answer.map(function (i) { return String(q.options[i] || ''); }).join('|');
      } else {
        correctText = JSON.stringify(q.answer);
      }
    } else if (q.answer !== undefined) {
      correctText = JSON.stringify(q.answer);
    }
    return type + '##' + stem + '##' + correctText;
  }

  function uid() {
    return 'g' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  }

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
    if (item && item.type !== type) return null;
    return item;
  }

  function firstFact(kp) {
    const parts = (kp.desc || '').split(/[，。、；]/).map((s) => s.trim()).filter(Boolean);
    return parts[0] || `${kp.subject}学科的重要内容`;
  }

  function genericSingle(kp, siblings, variant) {
    const parts = (kp.desc || '').split(/[，。、；]/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) return null;
    const t = variant % 3;
    const fact = parts[t % parts.length];
    let stem;
    if (t === 0) stem = '下列属于「' + kp.name + '」范畴的是（ ）。';
    else if (t === 1) stem = '「' + kp.name + '」重点研究的是（ ）。';
    else stem = '与「' + kp.name + '」密切相关的内容是（ ）。';
    const correct = fact;
    const wrongs = [];
    if (siblings && siblings.length) {
      for (var i = 0; i < 4 && wrongs.length < 3; i++) {
        var si = (variant + i) % siblings.length;
        var sibParts = (siblings[si].desc || '').split(/[，。、；]/).map(function (s) { return s.trim(); }).filter(Boolean);
        var sw = sibParts[i % sibParts.length] || siblings[si].name;
        if (sw !== correct && wrongs.indexOf(sw) < 0) wrongs.push(sw);
      }
    }
    while (wrongs.length < 3) wrongs.push(kp.subject + '学科中与「' + kp.name + '」无关的其他领域');
    var pool = shuffle(wrongs).slice(0, 3);
    var options = shuffle([correct].concat(pool));
    return { type: 'single', difficulty: 2, stem: stem,
      options: options, answer: options.indexOf(correct),
      analysis: '「' + kp.name + '」的研究涉及' + parts.join('、') + '。"' + correct + '"是其核心内容之一。' };
  }

  function genericJudge(kp, siblings, variant) {
    var parts = (kp.desc || '').split(/[，。、；]/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) return null;
    var t = variant % 3;
    var fact = parts[t % parts.length];
    if (t === 0) {
      var stem0 = '「' + kp.name + '」的研究内容包含「' + fact + '」。';
      return { type: 'judge', difficulty: 2, stem: stem0, answer: true, analysis: '正确。「' + kp.name + '」确实涉及' + fact + '。' };
    }
    if (t === 1) {
      var stem1 = '"' + fact + '"是「' + kp.name + '」的重要研究内容之一。';
      return { type: 'judge', difficulty: 2, stem: stem1, answer: true, analysis: '正确。"' + fact + '"属于「' + kp.name + '」的内容范畴。' };
    }
    var wrong = '';
    if (siblings && siblings.length) {
      var si = variant % siblings.length;
      var sibParts = (siblings[si].desc || '').split(/[，。、；]/).map(function (s) { return s.trim(); }).filter(Boolean);
      var sibFact = sibParts[0] || siblings[si].name;
      wrong = '「' + kp.name + '」的研究内容包含「' + sibFact + '」。';
    } else {
      wrong = '"' + fact + '"不属于「' + kp.name + '」的研究范畴。';
      return { type: 'judge', difficulty: 2, stem: wrong, answer: false, analysis: wrong + ' 表述错误，它属于该知识点。' };
    }
    return { type: 'judge', difficulty: 2, stem: wrong, answer: false, analysis: wrong + ' 表述错误。该内容属于相邻知识点。' };
  }

  function genericFill(kp, siblings, variant) {
    const parts = (kp.desc || '').split(/[，。、；]/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (!parts.length) {
      return { type: 'fill', difficulty: 2, stem: `「${kp.name}」属于______学科。`,
        answer: kp.subject, analysis: `「${kp.name}」是${kp.subject}学科的内容。` };
    }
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
    var parts = (kp.desc || '').split(/[，。、；]/).map(function (s) { return s.trim(); }).filter(Boolean);
    if (parts.length < 1) return null;
    var t = variant % 3;
    var stem;
    if (t === 0) stem = '下列属于「' + kp.name + '」研究范畴的有（ ）。';
    else if (t === 1) stem = '「' + kp.name + '」的核心内容包括（ ）。';
    else stem = '与「' + kp.name + '」相关的内容包括（ ）。';
    var c1 = parts[0];
    var c2 = parts.length > 1 ? parts[1] : '与' + kp.name + '密切相关的知识';
    var opts = [c1, c2];
    if (siblings && siblings.length) {
      for (var i = 0; i < 3 && opts.length < 4; i++) {
        var si = (variant + i) % siblings.length;
        var sibParts = (siblings[si].desc || '').split(/[，。、；]/).map(function (s) { return s.trim(); }).filter(Boolean);
        var sw = sibParts[i % sibParts.length] || siblings[si].name;
        if (opts.indexOf(sw) < 0) opts.push(sw);
      }
    }
    while (opts.length < 4) opts.push(kp.subject + '学科中其他相关内容');
    var options = shuffle(opts);
    var correct = [c1, c2].map(function (c) { return options.indexOf(c); }).filter(function (i) { return i >= 0; }).sort(function (a, b) { return a - b; });
    return { type: 'multiple', difficulty: 3, stem: stem, options: options, answer: correct,
      analysis: '正确项：' + c1 + (c2 !== c1 ? '、' + c2 : '') + '。均为「' + kp.name + '」的研究内容。' };
  }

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

  function generateSubjective(knowledgeId, variant) {
    variant = variant || 0;
    const kps = global.KNOWLEDGE || [];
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
      keywords: baseKeywords.concat(['地位', '作用']),
    };
  }

  function generate(opts) {
    opts = opts || {};
    const grade = opts.grade, subject = opts.subject;
    const knowledgeIds = opts.knowledgeIds || [];
    const difficulty = opts.difficulty;
    const counts = opts.counts || {};
    const title = opts.title;
    const pool = (global.QUESTIONS || []).concat(global.CUSTOM_QUESTIONS || []);
    // 题库级去重：同一签名(题干+选项+答案)只保留第一条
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

    const allKp = global.KNOWLEDGE || [];
    const kpMap = new Map(allKp.map((k) => [k.id, k]));
    const kpAll = allKp.filter((k) =>
      (!grade || k.grade === grade) && (!subject || k.subject === subject));
    const kpList = knowledgeIds.length
      ? knowledgeIds.map((id) => kpMap.get(id)).filter(Boolean)
      : (kpAll.length
          ? kpAll
          : [...new Set(candidates.map((q) => q.knowledgeId).filter(Boolean))]
              .map((id) => kpMap.get(id)).filter(Boolean));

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
        const item = Object.assign({}, v, { id: uid(),
          grade: grade || '通用', subject: subject || '通用', knowledgeId: kpObj.id, generated: true });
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

    const questions = result.map((q, i) => {
      let qq = q;
      if (OBJECTIVE.includes(q.type) && Array.isArray(q.options)) qq = shuffleChoices(q);
      const score = q.type === 'subjective' ? (q.maxScore || 10) : 5;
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
      coverage: { requestedKp: knowledgeIds, coveredKp: [...coveredKp], gaps },
    };
  }

  /* ---------------- 批改 ---------------- */
  function normalize(s) {
    return String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, '');
  }

  function gradeChoice(q, studentAnswer) {
    const correct = q.answer;
    let right = false;
    if (q.type === 'multiple') {
      const a = Array.isArray(studentAnswer)
        ? studentAnswer.map(Number).filter((n) => !isNaN(n)).sort(function (x, y) { return x - y; })
        : [];
      const b = Array.isArray(correct) ? correct.map(Number).sort(function (x, y) { return x - y; }) : [];
      right = a.length === b.length && b.length > 0 && a.every(function (v, i) { return v === b[i]; });
    } else {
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

  function gradeSubjective(q, studentAnswer) {
    const text = String(studentAnswer || '').trim();
    const max = q.maxScore || 10;
    const kws = Array.isArray(q.keywords) ? q.keywords : [];
    if (!text) return { obtained: 0, ratio: 0, hit: [], suggested: true };
    if (!kws.length) {
      const ratio = Math.min(1, text.length / 80);
      return { obtained: Math.round(max * ratio), ratio, hit: [], suggested: true };
    }
    const lower = text.toLowerCase();
    const hit = kws.filter((k) => lower.includes(String(k).toLowerCase()));
    const ratio = hit.length / kws.length;
    const scaled = ratio < 0.5 ? ratio * 0.8 : 0.5 + (ratio - 0.5) * 1.0;
    const obtained = Math.max(0, Math.min(max, Math.round(max * scaled)));
    return { obtained, ratio, hit, suggested: true };
  }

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
        seq: q.seq, type: q.type, typeLabel: q.typeLabel,
        studentAnswer: studentAnswer === undefined ? null : studentAnswer,
        correctAnswer: q.answer,
        correctOptions: res.correctOptions || null,
        correct: res.correct === undefined ? null : res.correct,
        obtained: res.obtained, fullScore: q.score,
        analysis: q.analysis || null, rubric: q.rubric || null,
        keywordsHit: res.hit || null, ratio: res.ratio || null, suggested: res.suggested || false,
        autoGraded: q.type !== 'subjective',
      };
    });
    return {
      details, total, totalScore: questions.reduce((s, q) => s + q.score, 0),
      objectiveTotal, choiceTotal,
      subjectiveNeedsReview: details.some((d) => d.type === 'subjective'),
      choiceAutoGraded: details.some((d) => d.type === 'single' || d.type === 'multiple'),
    };
  }

  global.ExamEngine = { generate, grade, TYPE_LABEL, OBJECTIVE };
})(window);
