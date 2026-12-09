import * as XLSX from 'xlsx';
import { parseCsvText } from '../core/importParsers';

/** Minimal browser `File` / uploaded blob shape so tests run without DOM `File`. */
export interface SpreadsheetFileLike {
  name: string;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export interface SpreadsheetReadResult {
  rows: string[][];
  sheetName: string;
  availableSheets: string[];
}

function isCsvFileName(name: string): boolean {
  const lower = name.trim().toLowerCase();
  return lower.endsWith('.csv') || lower.endsWith('.txt');
}

/**
 * Reads an `.xlsx` / `.xls` workbook buffer into a 2D string grid (preserving empty
 * interior cells for merged-header and blank-column carry-down parsing).
 */
export function readWorkbookBuffer(
  buffer: ArrayBuffer | Uint8Array,
  requestedSheetName?: string,
): SpreadsheetReadResult {
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: true });
  const availableSheets = workbook.SheetNames;
  if (availableSheets.length === 0) {
    return { rows: [], sheetName: '', availableSheets: [] };
  }

  const sheetName =
    requestedSheetName && availableSheets.includes(requestedSheetName)
      ? requestedSheetName
      : availableSheets[0];

  const sheet = workbook.Sheets[sheetName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
    raw: true,
  });

  const rows = rawRows.map((row) =>
    row.map((cell) => {
      if (cell === null || cell === undefined) return '';
      if (cell instanceof Date && !Number.isNaN(cell.getTime())) {
        return cell.toISOString().slice(0, 10);
      }
      return String(cell);
    }),
  );

  return { rows, sheetName, availableSheets };
}

/**
 * Reads an uploaded `.csv`, `.xlsx`, or `.xls` spreadsheet in-browser into a 2D
 * string grid ready for `parsePriorEvalSheet`, `parseEnrollmentCsv`, or
 * `parseTeamsCoachesSheet` in `src/v2/core/importParsers.ts`.
 */
export async function readSpreadsheetFile(
  file: SpreadsheetFileLike,
  requestedSheetName?: string,
): Promise<SpreadsheetReadResult> {
  if (isCsvFileName(file.name)) {
    const text = await file.text();
    return {
      rows: parseCsvText(text),
      sheetName: file.name,
      availableSheets: [file.name],
    };
  }

  const buffer = await file.arrayBuffer();
  return readWorkbookBuffer(buffer, requestedSheetName);
}
