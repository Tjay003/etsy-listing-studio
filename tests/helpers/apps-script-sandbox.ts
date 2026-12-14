import vm from "node:vm";

/**
 * Runs an Apps Script template in `node:vm` with in-memory fakes of the Google
 * services it uses. Only what the template calls is faked; anything else
 * throws, which is what we want from a test.
 */

type CellValue = string | number | boolean;

export class FakeSheet {
  /** rows[r][c], zero-based. A string starting with "=" is a formula. */
  rows: CellValue[][] = [];
  widths: Record<number, number> = {};
  wrapped = new Set<number>();
  maxColumns = 26;

  constructor(public name: string, rows: CellValue[][] = []) {
    this.rows = rows.map((r) => [...r]);
  }

  getName = () => this.name;
  setName = (name: string) => void (this.name = name);
  getLastRow = () => this.rows.reduce((last, r, i) => (r.some((v) => v !== "" && v !== undefined) ? i + 1 : last), 0);
  getLastColumn = () =>
    this.rows.reduce((max, r) => r.reduce<number>((m, v, i) => (v !== "" && v !== undefined ? Math.max(m, i + 1) : m), max), 0);
  getMaxColumns = () => this.maxColumns;
  insertColumnsAfter = (_after: number, count: number) => void (this.maxColumns += count);
  setFrozenRows = () => undefined;
  setColumnWidth = (col: number, width: number) => void (this.widths[col] = width);
  insertRowBefore = (row: number) => void this.rows.splice(row - 1, 0, []);

  getRange = (row: number, col: number, numRows = 1, numCols = 1) => {
    if (row < 1 || col < 1 || numRows < 1 || numCols < 1 || col + numCols - 1 > this.maxColumns) {
      throw new Error("The coordinates of the range are outside the dimensions of the sheet.");
    }
    const rows = this.rows;
    const read = (r: number, c: number): CellValue => rows[r - 1]?.[c - 1] ?? "";
    const write = (r: number, c: number, v: CellValue) => {
      while (rows.length < r) rows.push([]);
      const target = rows[r - 1];
      while (target.length < c) target.push("");
      target[c - 1] = v;
    };
    const range: Record<string, (...args: any[]) => unknown> = {
      getValues: () =>
        Array.from({ length: numRows }, (_, r) =>
          Array.from({ length: numCols }, (_, c) => {
            const v = read(row + r, col + c);
            // As in Google Sheets, a formula reads back as its label.
            return typeof v === "string" && v.startsWith("=") ? "Open photos" : v;
          })
        ),
      setValues: (values: CellValue[][]) => {
        if (values.length !== numRows || values.some((r) => r.length !== numCols)) {
          throw new Error("The number of columns in the data does not match the range.");
        }
        values.forEach((r, i) => r.forEach((v, j) => write(row + i, col + j, v)));
        return range;
      },
      setValue: (v: CellValue) => (write(row, col, v), range),
      setFormula: (v: string) => (write(row, col, v), range),
      setWrap: () => (this.wrapped.add(col), range),
      sort: ({ column, ascending }: { column: number; ascending: boolean }) => {
        const block = Array.from({ length: numRows }, (_, r) => rows[row - 1 + r] ?? []);
        block.sort((a, b) => String(a[column - 1]).localeCompare(String(b[column - 1])) * (ascending ? 1 : -1));
        rows.splice(row - 1, numRows, ...block);
        return range;
      },
    };
    for (const name of [
      "setFontWeight",
      "setBackground",
      "setFontColor",
      "setHorizontalAlignment",
      "insertCheckboxes",
      "setDataValidation",
    ]) {
      range[name] = () => range;
    }
    return range;
  };
}

function iterator<T>(items: T[]) {
  let i = 0;
  return { hasNext: () => i < items.length, next: () => items[i++] };
}

let nextId = 1;

export class FakeFile {
  description = "";
  trashed = false;
  constructor(public name: string) {}
  getName = () => this.name;
  setName = (name: string) => ((this.name = name), this);
  getDescription = () => this.description || null;
  setDescription = (d: string) => ((this.description = d), this);
  isTrashed = () => this.trashed;
  setTrashed = (t: boolean) => ((this.trashed = t), this);
}

export class FakeFolder {
  id = `folder-${nextId++}`;
  trashed = false;
  folders: FakeFolder[] = [];
  files: FakeFile[] = [];
  constructor(public name: string) {}
  getId = () => this.id;
  getName = () => this.name;
  getUrl = () => `https://drive.google.com/drive/folders/${this.id}`;
  isTrashed = () => this.trashed;
  // Drive iterators also return trashed items.
  getFiles = () => iterator([...this.files]);
  getFoldersByName = (name: string) => iterator(this.folders.filter((f) => f.name === name));
  createFolder = (name: string) => {
    const folder = new FakeFolder(name);
    this.folders.push(folder);
    return folder;
  };
  createFile = (blob: { getName(): string }) => {
    const file = new FakeFile(blob.getName());
    this.files.push(file);
    return file;
  };
  /** Test helper: the live child folder with this name. */
  child(name: string): FakeFolder {
    const found = this.folders.find((f) => f.name === name && !f.trashed);
    if (!found) throw new Error(`No Drive folder "${name}" in "${this.name}"`);
    return found;
  }
  /** Test helper: names of files that are not trashed, sorted. */
  liveNames = () => this.files.filter((f) => !f.trashed).map((f) => f.name).sort();
}

export interface FakeFetchReply {
  code: number;
  contentType?: string;
}

export function createAppsScriptSandbox(
  template: string,
  options: {
    sheets?: FakeSheet[];
    /** Reply per photo URL; defaults to a 200 JPEG. May throw. */
    reply?: (url: string) => FakeFetchReply;
  } = {}
) {
  const sheets = options.sheets ?? [new FakeSheet("Sheet1")];
  const driveRoot = new FakeFolder("My Drive");
  const properties: Record<string, string> = {};
  const fetched: string[] = [];
  const calls = { drive: 0, urlFetch: 0 };
  const state = { driveDenied: false, reply: options.reply ?? (() => ({ code: 200 }) as FakeFetchReply) };

  const allFolders = (f: FakeFolder): FakeFolder[] => [f, ...f.folders.flatMap(allFolders)];
  const drive = <T>(fn: () => T): T => {
    calls.drive++;
    if (state.driveDenied) throw new Error("You do not have permission to call DriveApp");
    return fn();
  };
  const fakeBlob = (contentType: string) => {
    let name = "blob";
    const blob = {
      getName: () => name,
      setName: (n: string) => ((name = n), blob),
      getContentType: () => contentType,
    };
    return blob;
  };
  const validation: any = {
    requireValueInList: () => validation,
    setAllowInvalid: () => validation,
    build: () => ({}),
  };

  const context = vm.createContext({
    SpreadsheetApp: {
      getActiveSpreadsheet: () => ({
        getSheetByName: (name: string) => sheets.find((s) => s.name === name) ?? null,
        getSheets: () => sheets,
        getActiveSheet: () => sheets[0],
        insertSheet: (name: string) => {
          const sheet = new FakeSheet(name);
          sheets.push(sheet);
          return sheet;
        },
      }),
      newDataValidation: () => validation,
    },
    DriveApp: {
      getRootFolder: () => drive(() => driveRoot),
      getFolderById: (id: string) =>
        drive(() => {
          const found = allFolders(driveRoot).find((f) => f.id === id);
          if (!found) throw new Error("No item with the given ID could be found.");
          return found;
        }),
    },
    UrlFetchApp: {
      getRequest: (url: string) => (calls.urlFetch++, { url }),
      fetchAll: (requests: Array<{ url: string; muteHttpExceptions?: boolean }>) => {
        calls.urlFetch++;
        return requests.map((r) => {
          if (!r.muteHttpExceptions) throw new Error("expected muteHttpExceptions");
          fetched.push(r.url);
          const { code, contentType = "image/jpeg" } = state.reply(r.url);
          return { getResponseCode: () => code, getBlob: () => fakeBlob(contentType) };
        });
      },
    },
    ContentService: {
      MimeType: { JSON: "application/json" },
      createTextOutput: (text: string) => ({ text, setMimeType: () => ({ text }) }),
    },
    LockService: { getScriptLock: () => ({ waitLock: () => undefined, releaseLock: () => undefined }) },
    PropertiesService: {
      getScriptProperties: () => ({
        getProperty: (k: string) => properties[k] ?? null,
        setProperty: (k: string, v: string) => void (properties[k] = v),
      }),
    },
  });
  vm.runInContext(template, context);

  const run = (expr: string) => vm.runInContext(expr, context);
  return {
    sheets,
    driveRoot,
    fetched,
    calls,
    state,
    sheet: (name: string) => {
      const found = sheets.find((s) => s.name === name);
      if (!found) throw new Error(`No sheet "${name}"`);
      return found;
    },
    post: (payload: unknown) => {
      const e = JSON.stringify({ postData: { contents: JSON.stringify(payload) } });
      return JSON.parse(run(`doPost(${e})`).text);
    },
    get: () => JSON.parse(run("doGet({})").text),
    run,
  };
}
