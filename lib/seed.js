'use strict';
/**
 * 种子数据加载器：将 seed/ 下的知识点与题库写入 data/（仅当对应集合为空时）。
 * 运行：node lib/seed.js   （加 --force 可强制覆盖）
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');

function loadSeed(force = false) {
  const seedDir = path.join(__dirname, '..', 'seed');
  const kp = JSON.parse(fs.readFileSync(path.join(seedDir, 'knowledge.json'), 'utf8'));
  const qs = JSON.parse(fs.readFileSync(path.join(seedDir, 'questions.json'), 'utf8'));

  const existingKp = store.read('knowledge');
  const existingQs = store.read('questions');
  if (force || existingKp.length === 0) {
    store.write('knowledge', kp);
    console.log(`[seed] 写入知识点 ${kp.length} 条`);
  } else {
    console.log(`[seed] 知识点已存在（${existingKp.length} 条），跳过`);
  }
  if (force || existingQs.length === 0) {
    store.write('questions', qs);
    console.log(`[seed] 写入题库 ${qs.length} 道`);
  } else {
    console.log(`[seed] 题库已存在（${existingQs.length} 道），跳过`);
  }
  return { kp: kp.length, qs: qs.length };
}

// 作为脚本直接运行时执行
if (require.main === module) {
  const force = process.argv.includes('--force');
  loadSeed(force);
}

module.exports = { loadSeed };
