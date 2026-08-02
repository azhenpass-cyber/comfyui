import fs from 'node:fs';
import path from 'node:path';

export class ImageProxy {
  constructor(private readonly dir = path.join(process.cwd(), 'data', 'images')) {}

  ensureDir() {
    fs.mkdirSync(this.dir, { recursive: true });
  }

  save(id: string, buffer: Buffer, ext = 'png'): string {
    this.ensureDir();
    const filename = `${id}.${ext}`;
    const filePath = path.join(this.dir, filename);
    fs.writeFileSync(filePath, buffer);
    return filename;
  }

  exists(filename: string): boolean {
    return fs.existsSync(path.join(this.dir, filename));
  }

  path(filename: string): string {
    return path.join(this.dir, filename);
  }
}