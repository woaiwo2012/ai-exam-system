'use strict';
/**
 * 简单的 JSON 文件存储层。
 * 每个集合对应 data/ 下一个 JSON 文件，整体读写，适合原型/中小规模部署。
 * 生产环境可替换为 SQLite / 数据库，接口保持一致即可。
 */
const fs = require('fs');
const path = require('path');

const DATA_DIR = path.join(__dirname, '..', 'data');

const COLLECTIONS = {
  users: 'users.json',
  knowledge: 'knowledge.json',
  questions: 'questions.json',
  exams: 'exams.json',
  submissions: 'submissions.json',
  classes: 'classes.json',
  discussions: 'discussions.json',
  friends: 'friends.json',
  messages: 'messages.json',
};

function ensureDir() {
  if (!fs.existsSync(DATA_DIR)) fs.mkdirSync(DATA_DIR, { recursive: true });
}

function filePath(collection) {
  return path.join(DATA_DIR, COLLECTIONS[collection]);
}

function read(collection) {
  ensureDir();
  const p = filePath(collection);
  if (!fs.existsSync(p)) return [];
  try {
    const raw = fs.readFileSync(p, 'utf8');
    return raw.trim() ? JSON.parse(raw) : [];
  } catch (e) {
    console.error(`[store] 读取 ${collection} 失败:`, e.message);
    return [];
  }
}

function write(collection, data) {
  ensureDir();
  const p = filePath(collection);
  fs.writeFileSync(p, JSON.stringify(data, null, 2), 'utf8');
}

/** 线程简单地生成 id */
function newId(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

module.exports = { read, write, newId, DATA_DIR, COLLECTIONS };
