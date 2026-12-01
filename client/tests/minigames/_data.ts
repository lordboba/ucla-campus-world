import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
export function world<T>(name: string): T { return JSON.parse(readFileSync(fileURLToPath(new URL(`../../public/world/${name}`, import.meta.url)), 'utf8')) as T; }
export class MemoryStore { private m = new Map<string, string>(); getItem(k: string): string | null { return this.m.get(k) ?? null; } setItem(k: string, v: string): void { this.m.set(k, v); } removeItem(k: string): void { this.m.delete(k); } }
export const mean = (a: number[]): number => a.reduce((x, y) => x + y, 0) / a.length;
