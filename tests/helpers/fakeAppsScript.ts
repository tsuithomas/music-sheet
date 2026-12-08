// In-memory stand-in for Google Apps Script services, used to run the real Code.gs in Node.
import fs from 'fs';
import path from 'path';
import vm from 'vm';

type Cell = string | number | Date;

class FakeRange {
  constructor(
    private sheet: FakeSheet,
    private row: number,
    private col: number,
    private numRows: number,
    private numCols: number
  ) {}
  getValues(): Cell[][] {
    const out: Cell[][] = [];
    for (let r = 0; r < this.numRows; r++) {
      const src = this.sheet.rows[this.row - 1 + r] ?? [];
      const line: Cell[] = [];
      for (let c = 0; c < this.numCols; c++) line.push(src[this.col - 1 + c] ?? '');
      out.push(line);
    }
    return out;
  }
  setValues(values: Cell[][]): FakeRange {
    values.forEach((line, r) => {
      const idx = this.row - 1 + r;
      while (this.sheet.rows.length <= idx) this.sheet.rows.push([]);
      line.forEach((v, c) => {
        this.sheet.rows[idx][this.col - 1 + c] = this.sheet.coerce(v);
      });
    });
    return this;
  }
  setNumberFormat(fmt: string): FakeRange {
    if (fmt === '@') this.sheet.textFormatted = true;
    return this;
  }
}

class FakeSheet {
  rows: Cell[][] = [];
  maxRows = 1000;
  /** When false, mimic Sheets auto-parsing date-like / numeric strings */
  textFormatted = false;
  constructor(public name: string) {}
  coerce(v: Cell): Cell {
    if (this.textFormatted || typeof v !== 'string') return v;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return new Date(`${v}T00:00:00`);
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  }
  getLastRow(): number {
    let last = 0;
    this.rows.forEach((r, i) => {
      if (r.some(c => c !== '' && c !== undefined)) last = i + 1;
    });
    return last;
  }
  getMaxRows(): number {
    return Math.max(this.maxRows, this.rows.length);
  }
  insertRowsAfter(_after: number, count: number): void {
    this.maxRows += count;
  }
  getRange(row: number, col: number, numRows = 1, numCols = 1): FakeRange {
    return new FakeRange(this, row, col, numRows, numCols);
  }
  appendRow(values: Cell[]): void {
    this.rows.splice(this.getLastRow(), 0, values.map(v => this.coerce(v)));
  }
  deleteRow(row: number): void {
    this.rows.splice(row - 1, 1);
  }
  setFrozenRows(): void {}
}

export class FakeSpreadsheet {
  sheets = new Map<string, FakeSheet>();
  getSheetByName(name: string): FakeSheet | null {
    return this.sheets.get(name) ?? null;
  }
  insertSheet(name: string): FakeSheet {
    const s = new FakeSheet(name);
    this.sheets.set(name, s);
    return s;
  }
}

export interface FakeBackend {
  spreadsheet: FakeSpreadsheet;
  doGet: () => { getContent: () => string };
  doPost: (e: unknown) => { getContent: () => string };
  /** fetch() replacement that routes GET/POST to doGet/doPost */
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  requests: Array<{ method: string; contentType?: string; body?: string }>;
  online: boolean;
}

export function createFakeBackend(): FakeBackend {
  const spreadsheet = new FakeSpreadsheet();
  const sandbox: Record<string, unknown> = {
    SpreadsheetApp: { getActiveSpreadsheet: () => spreadsheet },
    ContentService: {
      MimeType: { JSON: 'application/json' },
      createTextOutput: (text: string) => ({
        setMimeType: () => ({ getContent: () => text }),
      }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    Session: { getScriptTimeZone: () => 'Asia/Taipei' },
    Utilities: {
      formatDate: (d: Date) => {
        const p = (n: number) => String(n).padStart(2, '0');
        return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
      },
    },
    JSON,
    String,
    Number,
    Array,
    Date,
  };
  vm.createContext(sandbox);
  const code = fs.readFileSync(path.resolve(process.cwd(), 'google-apps-script/Code.gs'), 'utf-8');
  vm.runInContext(code, sandbox);

  const backend: FakeBackend = {
    spreadsheet,
    doGet: sandbox.doGet as FakeBackend['doGet'],
    doPost: sandbox.doPost as FakeBackend['doPost'],
    requests: [],
    online: true,
    fetch: async (_url, init) => {
      if (!backend.online) throw new TypeError('Failed to fetch');
      const method = (init?.method ?? 'GET').toUpperCase();
      const headers = (init?.headers ?? {}) as Record<string, string>;
      backend.requests.push({
        method,
        contentType: headers['Content-Type'],
        body: init?.body as string | undefined,
      });
      const out =
        method === 'POST'
          ? backend.doPost({ postData: { contents: init?.body } })
          : backend.doGet();
      return new Response(out.getContent(), { status: 200 });
    },
  };
  return backend;
}
