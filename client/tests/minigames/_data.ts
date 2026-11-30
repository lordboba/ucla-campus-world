import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export function world<T>(name: string): T { return JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/world/${name}`, import.meta.url)), 'utf8')) as T; }
export class MemoryStore { private m = new Map<string, string>(); getItem(k: string): string | null { return this.m.get(k) ?? null; } setItem(k: string, v: string): void { this.m.set(k, v); } removeItem(k: string): void { this.m.delete(k); } }
export const stats = (a: number[]): string => { const s = a.slice().sort((x, y) => x - y); return `mean ${(a.reduce((x, y) => x + y, 0) / a.length).toFixed(0)} p10 ${s[Math.floor(a.length * 0.1)]} p50 ${s[Math.floor(a.length / 2)]} p90 ${s[Math.floor(a.length * 0.9)]}`; };
export const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
