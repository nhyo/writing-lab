import { createHash } from 'node:crypto';
import type { DatabaseSync, SQLInputValue } from 'node:sqlite';

export class InputError extends Error {}
export function ensure(ok: unknown, message = '输入有误，请检查后重试'): asserts ok {
  if (!ok) throw new InputError(message);
}
export type Fields = Record<string, unknown>;
export function fields(value: unknown): Fields {
  ensure(value && typeof value === 'object' && !Array.isArray(value));
  return value as Fields;
}
export function string(value: unknown, fallback = '', limit = 500) {
  if (value === undefined || value === null) return fallback;
  ensure(typeof value === 'string' && value.length <= limit && !value.includes('\0'));
  return value.trim() || fallback;
}
export function choice<T extends string>(value: unknown, choices: readonly T[]): T {
  ensure(choices.includes(value as T));
  return value as T;
}
export const digest = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
export function rows<T>(db: DatabaseSync, sql: string, ...args: SQLInputValue[]) {
  return db.prepare(sql).all(...args) as T[];
}
export function one<T>(db: DatabaseSync, sql: string, ...args: SQLInputValue[]) {
  const row = db.prepare(sql).get(...args);
  ensure(row, '记录不存在，请刷新文库');
  return row as T;
}
export interface Doc {
  id: string;
  title: string;
  current_id: string;
  genre: string;
  genre_id: string | null;
  genre_basis: string | null;
  language: string;
  origin: string;
  area: string;
  enabled: number;
  metadata: string;
  revision: number;
}
export interface Version {
  id: string;
  document_id: string;
  body: string;
  number: number;
  origin: string;
  style_rev: number;
  material_rev: number;
}
export interface Segment {
  id: string;
  parent_id: string | null;
  kind: string;
  ordinal: number;
  start: number;
  end: number;
  origin: string;
}
// Library articles show the catalogue name. The stored text remains for history and old imports.
export const genreName = `coalesce(g.name,CASE d.area WHEN 'library' THEN '' ELSE d.genre END)`;
export const docColumns = `d.*,${genreName} AS genre`;
export const getDoc = (db: DatabaseSync, id: string) =>
  one<Doc>(
    db,
    `SELECT ${docColumns} FROM documents d LEFT JOIN genres g ON g.id=d.genre_id WHERE d.id=?`,
    id,
  );
export const getVersion = (db: DatabaseSync, id: string) =>
  one<Version>(db, 'SELECT * FROM document_versions WHERE id=?', id);
export const purposes = ['style', 'material'] as const;
export type Purpose = (typeof purposes)[number];
