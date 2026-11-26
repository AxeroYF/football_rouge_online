import fs from 'node:fs';
import path from 'node:path';
import {createHash, randomUUID} from 'node:crypto';
import {gzipSync, gunzipSync} from 'node:zlib';

export const hash = value => createHash('sha256').update(value).digest('hex');
export const digest = value => hash(JSON.stringify(value));
export function read(file) {
  const data = fs.readFileSync(file);
  return JSON.parse(file.endsWith('.gz') ? gunzipSync(data) : data);
}
export function write(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true});
  const tmp = file + '.' + randomUUID() + '.tmp';
  const json = JSON.stringify(value);
  fs.writeFileSync(tmp, file.endsWith('.gz') ? gzipSync(json) : json, {flag:'wx'});
  fs.renameSync(tmp, file);
}
export function child(root, name) {
  const target = path.resolve(root, name);
  const rel = path.relative(root, target);
  if (!rel || rel === '..' || rel.startsWith('..' + path.sep) || path.isAbsolute(rel)) throw Error('路径越界 ' + name);
  return target;
}
export function integer(value, name, min = 1) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min) throw Error('无效参数 ' + name);
  return n;
}
export function requireArg(args, key) {
  if (!args[key]) throw Error('缺少 --' + key);
  return path.resolve(args[key]);
}
