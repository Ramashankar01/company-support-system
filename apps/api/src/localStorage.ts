import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve, sep } from 'node:path';
import type { FileStorage } from '@cs/core';

/** Stores files under a root directory. Keys are server-generated (`<tenant>/<ticket>/<uuid>`), never user input. */
export class LocalDiskStorage implements FileStorage {
  private root: string;
  constructor(root: string) { this.root = resolve(root); }

  private path(key: string): string {
    const p = resolve(join(this.root, key));
    if (!p.startsWith(this.root + sep)) throw new Error('Invalid storage key');
    return p;
  }
  async put(key: string, data: Buffer) {
    const p = this.path(key);
    await mkdir(resolve(p, '..'), { recursive: true });
    await writeFile(p, data);
  }
  async get(key: string) {
    try { return await readFile(this.path(key)); } catch { return null; }
  }
  async delete(key: string) { await rm(this.path(key), { force: true }); }
}
