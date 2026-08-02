import fs from 'node:fs';
import path from 'node:path';

export class Logger {
  private filePath: string;

  constructor(filePath = path.join(process.cwd(), 'data', 'logs.txt')) {
    this.filePath = filePath;
    fs.mkdirSync(path.dirname(this.filePath), { recursive: true });
  }

  private write(level: string, message: string) {
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    fs.appendFileSync(this.filePath, line, 'utf-8');
  }

  info(message: string) {
    this.write('INFO', message);
  }

  warn(message: string) {
    this.write('WARN', message);
  }

  error(message: string) {
    this.write('ERROR', message);
  }
}