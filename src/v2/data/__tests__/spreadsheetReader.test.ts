import { describe, expect, it } from 'vitest';
import * as XLSX from 'xlsx';
import { parsePriorEvalSheet, parseTeamsCoachesSheet } from '../../core/importParsers';
import { readSpreadsheetFile, readWorkbookBuffer } from '../spreadsheetReader';

function makeXlsxBuffer(sheets: Record<string, unknown[][]>): ArrayBuffer {
  const wb = XLSX.utils.book_new();
  for (const [name, aoa] of Object.entries(sheets)) {
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    XLSX.utils.book_append_sheet(wb, ws, name);
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer;
}

describe('spreadsheetReader', () => {
  it('reads an in-memory Teams.xlsx workbook and feeds cleanly into parseTeamsCoachesSheet', async () => {
    const buffer = makeXlsxBuffer({
      Teams: [
        ['Team #', 'Practice day', 'Coach first name', 'Coach last name', 'Coach email'],
        [1, 'Fri', 'Priya', 'Subramanian', 'priya.subramanian@example.com'],
        [1, 'Fri', 'Dan', 'Jones', 'dan.jones@example.com'],
        [2, 'Mon', 'Luis', 'Rivera', 'luis.rivera@example.com'],
      ],
    });

    const read = await readSpreadsheetFile({
      name: 'Teams.xlsx',
      arrayBuffer: async () => buffer,
      text: async () => '',
    });

    expect(read.sheetName).toBe('Teams');
    expect(read.availableSheets).toEqual(['Teams']);

    let n = 0;
    const parsed = parseTeamsCoachesSheet(read.rows, { generateId: () => `t-${++n}` });
    expect(parsed.warnings).toEqual([]);
    expect(parsed.teams).toHaveLength(2);
    expect(parsed.coachCount).toBe(3);
    expect(parsed.practiceDayCount).toBe(2);
    expect(parsed.teams[0].practiceDay).toBe('FRI');
    expect(parsed.teams[1].practiceDay).toBe('MON');
  });

  it('supports selecting a specific tab from a multi-sheet .xlsx workbook', () => {
    const buffer = makeXlsxBuffer({
      Summary: [['Ignore me']],
      AAA: [
        ['', '', 'Hitting', '', 'Fielding', ''],
        ['Player Name', 'Unavailable', 'Power', 'Contact', 'Infield', 'Outfield'],
        ['Alex Mercer', 'Mon', 4, 5, 4, 3],
      ],
    });

    const read = readWorkbookBuffer(buffer, 'AAA');
    expect(read.sheetName).toBe('AAA');
    expect(read.availableSheets).toEqual(['Summary', 'AAA']);

    const parsed = parsePriorEvalSheet(read.rows, { generateId: () => 'p-1' });
    expect(parsed.players).toHaveLength(1);
    expect(parsed.players[0].name).toBe('Alex Mercer');
    expect(parsed.players[0].powerH).toBe(4);
    expect(parsed.players[0].contactH).toBe(5);
  });

  it('reads a .csv file via text() and parses cleanly', async () => {
    const csv = 'Team #,Practice day,Coach first name,Coach last name,Coach email\n1,Thu,Ada,Okafor,ada@example.com\n';
    const read = await readSpreadsheetFile({
      name: 'teams.csv',
      arrayBuffer: async () => new ArrayBuffer(0),
      text: async () => csv,
    });

    expect(read.sheetName).toBe('teams.csv');
    const parsed = parseTeamsCoachesSheet(read.rows, { generateId: () => 't-1' });
    expect(parsed.teams).toHaveLength(1);
    expect(parsed.teams[0].practiceDay).toBe('THU');
  });
});
