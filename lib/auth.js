'use strict';
/**
 * 认证与鉴权模块。
 * - 密码使用 Node crypto scrypt 加盐哈希（不使用明文）。
 * - 会话使用随机 token，服务端内存维护 token -> user 映射。
 * - 双权限：role = 'teacher' | 'student'
 */
const crypto = require('crypto');
const store = require('./store');

// 内存会话表（重启失效，原型足够；生产可放 Redis）
const sessions = new Map();

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, derived] = stored.split(':');
  const check = crypto.scryptSync(password, salt, 64).toString('hex');
  // 定长比较，避免时序攻击
  if (derived.length !== check.length) return false;
  let diff = 0;
  for (let i = 0; i < derived.length; i++) diff |= derived.charCodeAt(i) ^ check.charCodeAt(i);
  return diff === 0;
}

function createSession(user) {
  const token = crypto.randomBytes(24).toString('hex');
  const safe = { id: user.id, username: user.username, role: user.role, name: user.name };
  sessions.set(token, safe);
  return { token, user: safe };
}

function getUserByToken(token) {
  if (!token) return null;
  return sessions.get(token) || null;
}

function destroySession(token) {
  if (token) sessions.delete(token);
}

function findUserByUsername(username) {
  const users = store.read('users');
  return users.find((u) => u.username === username) || null;
}

function register({ username, password, role, name }) {
  if (!['teacher', 'student'].includes(role)) {
    throw new Error('角色必须为 teacher 或 student');
  }
  if (findUserByUsername(username)) {
    throw new Error('用户名已存在');
  }
  const users = store.read('users');
  const user = {
    id: store.newId('u'),
    username,
    password: hashPassword(password),
    role,
    name: name || username,
    createdAt: new Date().toISOString(),
  };
  users.push(user);
  store.write('users', users);
  return user;
}

function login({ username, password }) {
  const user = findUserByUsername(username);
  if (!user || !verifyPassword(password, user.password)) {
    throw new Error('用户名或密码错误');
  }
  return createSession(user);
}

/** Express 中间件：要求登录 */
function requireAuth(req, res, next) {
  const auth = req.headers['authorization'] || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : req.headers['x-token'];
  const user = getUserByToken(token);
  if (!user) return res.status(401).json({ error: '未登录或登录已过期' });
  req.user = user;
  req.token = token;
  next();
}

/** Express 中间件：要求登录且为指定角色（自身包含鉴权逻辑） */
function requireRole(role) {
  return (req, res, next) => {
    const auth = req.headers['authorization'] || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : req.headers['x-token'];
    const user = getUserByToken(token);
    if (!user) return res.status(401).json({ error: '未登录或登录已过期' });
    req.user = user;
    req.token = token;
    if (user.role !== role) return res.status(403).json({ error: '权限不足，需要 ' + role + ' 角色' });
    next();
  };
}

module.exports = {
  register,
  login,
  createSession,
  getUserByToken,
  destroySession,
  findUserByUsername,
  requireAuth,
  requireRole,
};
