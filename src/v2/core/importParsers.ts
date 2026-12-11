import { parseDays } from './days';
import { processPlayers, ProcessPlayersOptions, RawPlayerInput, round4 } from './scoring';
import { Coach, DayOfWeek, DivisionId, Player, Rating, Team } from './types';

// ---------------------------------------------------------------------------
// Pure RFC-4180 CSV parser (zero external dependencies)
// ---------------------------------------------------------------------------

/**
 * Parses CSV text into a 2D string grid (RFC-4180 compliant).
 * Handles UTF-8 BOM, quoted fields, escaped quotes (`""`), embedded commas
 * and newlines inside quotes, and CRLF / LF / CR line endings.
 * Completely blank rows are omitted; interior empty cells are preserved.
 */
export function parseCsvText(csvText: string): string[][] {
  const text = csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText;
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell);
      cell = '';
      if (row.some((c) => c.trim() !== '')) rows.push(row);
      row = [];
    } else {
      cell += ch;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((c) => c.trim() !== '')) rows.push(row);
  }

  return rows;
}

export type SheetInput = string | readonly (readonly unknown[])[];

function toStringGrid(input: SheetInput): string[][] {
  if (typeof input === 'string') return parseCsvText(input);
  return input.map((row) =>
    row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))),
  );
}

/** Normalizes header text and fixes known real-world typos from prior eval sheets. */
function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    // Scale / answer hints like "(1-5)", "(yes/no)", "(Yes, No)", "(high, medium, low)" are
    // instructions for evaluators, not part of the column name. Keep one-letter tags: "Power (H)".
    .replace(/\s*\((?![a-z]\))[^)]*\)/g, '')
    .replace(/\s*\/\s*/g, '/')
    .trim()
    .replace(/\bunavai(?:a|i)ble\b/g, 'unavailable')
    .replace(/\bagg?res+iv(?:e|i)ness\b/g, 'aggressiveness')
    .replace(/\bbase\s+running\b/g, 'baserunning');
}

function defaultGenerateId(): string {
  return crypto.randomUUID();
}

const NAME_SUFFIXES = new Set(['jr', 'jr.', 'sr', 'sr.', 'ii', 'iii', 'iv', 'v']);

function extractLastNameKey(name: string): string {
  const parts = name
    .trim()
    .split(/\s+/)
    .map((p) => p.replace(/[^a-zA-Z0-9'-]/g, ''))
    .filter(Boolean);
  while (parts.length > 1 && NAME_SUFFIXES.has(parts[parts.length - 1].toLowerCase())) {
    parts.pop();
  }
  return (parts[parts.length - 1] ?? '').toLowerCase();
}

function parseRatingCell(
  raw: string,
  rowNumber: number,
  fieldLabel: string,
  warnings: string[],
): Rating {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (/^(n\/a|na|none|tbd|unk|unknown|-|—|–|\?)$/i.test(trimmed)) return null;

  const num = Number(trimmed);
  if (!Number.isFinite(num)) {
    warnings.push(`Row ${rowNumber}: ignoring non-numeric ${fieldLabel} value "${trimmed}".`);
    return null;
  }
  if (num === 0) return null;
  if (num < 0 || num > 5) {
    warnings.push(`Row ${rowNumber}: ${fieldLabel} value ${num} is outside 1–5; leaving unrated.`);
    return null;
  }
  return round4(num);
}

function parseCatcherFlag(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return false;
  if (
    s.includes('cannot') ||
    s.includes("can't") ||
    s.startsWith('no') ||
    s === 'n' ||
    s === 'false' ||
    s === '0'
  ) {
    return false;
  }
  return s === 'yes' || s === 'y' || s === 'true' || s === '1' || s.includes('catch');
}

function parseNewToDivisionFlag(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  if (!s) return false;
  if (s === 'no' || s === 'n' || s === 'false' || s === '0' || s.includes('return')) return false;
  return s === 'yes' || s === 'y' || s === 'true' || s === '1' || s.includes('new');
}

function parseBooleanFlag(raw: string): boolean {
  const s = raw.trim().toLowerCase();
  return s === 'yes' || s === 'y' || s === 'true' || s === '1' || s === 'x';
}

// ---------------------------------------------------------------------------
// 1. Prior-season & collated evaluation sheet parser
// ---------------------------------------------------------------------------

export interface ParsePriorEvalOptions extends ProcessPlayersOptions {
  /** Stored on `Player.scoreSource`, e.g. "prior_eval_sheet". */
  scoreSource?: string;
}

export interface PriorEvalRowMeta {
  playerId: string;
  /** Carried down from blank Col 0/1 team/group cells when present. */
  priorTeam?: string;
  /** 1-based row index in the source spreadsheet. */
  sourceRowIndex: number;
}

export interface PriorEvalImportResult {
  players: Player[];
  rowMeta: PriorEvalRowMeta[];
  /** Detected sibling groups: `siblingGroupId -> playerIds[]`. */
  siblingGroups: Record<string, string[]>;
  warnings: string[];
  skippedRowCount: number;
}

const EVAL_CATEGORIES = [
  'hitting',
  'fielding',
  'throwing',
  'baserunning',
  'pitching',
  'catching',
  'intangibles',
] as const;

function countCategoryHits(row: readonly string[]): number {
  const joined = row.map(normalizeHeader).join(' | ');
  let hits = 0;
  for (const cat of EVAL_CATEGORIES) {
    if (joined.includes(cat)) hits++;
  }
  return hits;
}

const EXACT_SUBHEADER_LABELS = new Set([
  'power',
  'power h',
  'power (h)',
  'power t',
  'power (t)',
  'contact',
  'contact h',
  'infield',
  'infield f',
  'outfield',
  'outfield f',
  'accuracy',
  'accuracy t',
  'arm',
  'arm strength',
  'speed',
  'speed b',
  'speed (b)',
  'speed p',
  'speed (p)',
  'velocity',
  'aggressiveness',
  'aggr',
  'pitcher',
  'pitcher?',
  'pitcher status',
  'pitching status',
  'can pitch',
  'strikes',
  'strikes p',
  'strike',
  'control',
  'catcher',
  'catcher?',
  'catching',
  'awareness',
  'game iq',
  'baseball iq',
  'intangibles',
  'coachability',
  'maturity',
  'rating',
  'ratings',
  'overall',
  'min-max',
  'rank',
  'projected round',
  'position',
  'preferred position',
  'notes',
  'comments',
  'scouting notes',
  'coach notes',
  'new',
  'new?',
  '#',
  'team #',
  'eval date',
  'evaluation date',
]);

function isSubHeaderCell(normalizedCell: string): boolean {
  if (!normalizedCell || normalizedCell.length > 36) return false;
  if (normalizedCell.includes(',')) return false;
  if (/^\d+(\.\d+)?$/.test(normalizedCell)) return false;
  return (
    EXACT_SUBHEADER_LABELS.has(normalizedCell) ||
    // "Awareness/Coachability": any slash-separated part that is a known label.
    (normalizedCell.includes('/') && normalizedCell.split('/').some((part) => EXACT_SUBHEADER_LABELS.has(part.trim()))) ||
    looksLikeColumnHeaderLabel(normalizedCell) ||
    EVAL_CATEGORIES.some((cat) => normalizedCell === cat)
  );
}

function isSubHeaderRow(row: readonly string[]): boolean {
  const nonEmpty = row.map(normalizeHeader).filter(Boolean);
  if (nonEmpty.length < 2) return false;
  return nonEmpty.every(isSubHeaderCell);
}

function isPropagatableCategory(normalizedCell: string): boolean {
  if (!normalizedCell) return false;
  return EVAL_CATEGORIES.some((cat) => normalizedCell.includes(cat));
}

function looksLikeColumnHeaderLabel(normalizedCell: string): boolean {
  if (!normalizedCell || normalizedCell.length > 36) return false;
  if (normalizedCell.includes('evaluation')) return false;
  return (
    normalizedCell === 'team' ||
    normalizedCell === 'team name' ||
    normalizedCell === 'division' ||
    normalizedCell === 'coach' ||
    normalizedCell === 'player' ||
    normalizedCell === 'player name' ||
    normalizedCell === 'name' ||
    normalizedCell === 'first name' ||
    normalizedCell === 'last name' ||
    normalizedCell.includes('unavailable') ||
    normalizedCell.includes('availability') ||
    normalizedCell === 'notes' ||
    normalizedCell.includes('special needs') ||
    normalizedCell.includes('special considerations') ||
    normalizedCell.includes('new to') ||
    normalizedCell.includes('sibling') ||
    normalizedCell.includes('field position') ||
    normalizedCell.includes('draft pick')
  );
}

interface DetectedHeaders {
  headers: string[];
  dataStartIdx: number;
  /** Unrecognized cells in a rejected candidate sub-header row (for warning diagnostics). */
  unrecognizedSubHeaders?: string[];
}

function detectEvalHeaders(grid: readonly (readonly string[])[]): DetectedHeaders | null {
  const scanLimit = Math.min(grid.length, 20);
  const rejectedSubHeadersByRow = new Map<number, string[]>();

  // Pass 1: Look for multi-row category header (2-row or 3-row)
  for (let i = 0; i < scanLimit; i++) {
    if (countCategoryHits(grid[i]) >= 2) {
      const hasSubRow = i + 1 < grid.length && isSubHeaderRow(grid[i + 1]);
      if (hasSubRow) {
        const catRowRaw = grid[i];
        const subRowRaw = grid[i + 1];
        const aboveRowRaw = i > 0 ? grid[i - 1] : null;
        const colCount = Math.max(
          catRowRaw.length,
          subRowRaw.length,
          aboveRowRaw?.length ?? 0,
        );

        // Propagate ONLY known category headers horizontally into blank merged cells
        const catExpanded: string[] = [];
        let activeCat = '';
        for (let c = 0; c < colCount; c++) {
          const cell = normalizeHeader(catRowRaw[c] ?? '');
          if (cell) {
            catExpanded.push(cell);
            activeCat = isPropagatableCategory(cell) ? cell : '';
          } else {
            catExpanded.push(activeCat);
          }
        }

        // In 3-row headers, vertically merged labels like "Team" or "Player Name"
        // can sit in the row above the category row while both lower rows are blank.
        const headers: string[] = [];
        for (let c = 0; c < colCount; c++) {
          const cat = catExpanded[c] ?? '';
          const sub = normalizeHeader(subRowRaw[c] ?? '');
          const above = aboveRowRaw ? normalizeHeader(aboveRowRaw[c] ?? '') : '';

          if (cat && sub) {
            headers.push(sub.includes(cat) ? sub : `${cat} ${sub}`.trim());
          } else if (sub) {
            headers.push(sub);
          } else if (cat) {
            headers.push(cat);
          } else if (above && looksLikeColumnHeaderLabel(above)) {
            headers.push(above);
          } else {
            headers.push('');
          }
        }

        return { headers, dataStartIdx: i + 2 };
      } else if (i + 1 < grid.length) {
        // Record unrecognized labels if the next row looked mostly like a sub-header row.
        const recognizedCount = grid[i + 1]
          .map(normalizeHeader)
          .filter((c) => c && isSubHeaderCell(c)).length;
        if (recognizedCount >= 2) {
          const unrecognized: string[] = [];
          const seen = new Set<string>();
          for (const rawCell of grid[i + 1]) {
            const trimmed = rawCell.trim();
            const norm = normalizeHeader(trimmed);
            if (norm && !isSubHeaderCell(norm) && !seen.has(norm)) {
              seen.add(norm);
              unrecognized.push(trimmed);
            }
          }
          if (unrecognized.length > 0) {
            rejectedSubHeadersByRow.set(i, unrecognized);
          }
        }
      }
    }
  }

  // Pass 2: Single-row header fallback
  for (let i = 0; i < scanLimit; i++) {
    const normalized = grid[i].map(normalizeHeader);
    const nonEmpty = normalized.filter(Boolean);
    if (nonEmpty.length < 2) continue;
    const numericCount = nonEmpty.filter((c) => /^\d+(\.\d+)?$/.test(c)).length;
    if (numericCount >= nonEmpty.length / 2) continue;

    const joined = normalized.join(' | ');
    if (
      joined.includes('player') ||
      joined.includes('name') ||
      countCategoryHits(grid[i]) >= 1 ||
      isSubHeaderRow(grid[i])
    ) {
      const unrecognizedSubHeaders = rejectedSubHeadersByRow.get(i);
      return {
        headers: normalized,
        dataStartIdx: i + 1,
        ...(unrecognizedSubHeaders ? { unrecognizedSubHeaders } : {}),
      };
    }
  }

  return null;
}

function findHeaderCol(
  headers: readonly string[],
  used: Set<number>,
  matchers: ReadonlyArray<string | ((h: string) => boolean)>,
): number {
  for (const matcher of matchers) {
    const idx = headers.findIndex((h, i) => {
      if (used.has(i) || !h) return false;
      return typeof matcher === 'string' ? h.includes(matcher) : matcher(h);
    });
    if (idx !== -1) {
      used.add(idx);
      return idx;
    }
  }
  return -1;
}

/**
 * Parses a prior-season or collated evaluation spreadsheet (CSV string or 2D cell grid)
 * into normalized v2 `Player` documents.
 *
 * Handles:
 * - 1-, 2-, and 3-row headers (including merged category rows and title banners)
 * - Blank Col 0 / Col 1 carry-down (e.g. merged Team or Division columns)
 * - Known typos (`Aggresiveness`, `Unavaiable`) and trailing/leading spaces
 * - Trailing `*` sibling detection (strips `*`, groups same-last-name siblings)
 * - Unrated skills & pitching preserved as `null` (never defaulted to 0 or 1; D18)
 */
export function parsePriorEvalSheet(
  input: SheetInput,
  options: ParsePriorEvalOptions = {},
): PriorEvalImportResult {
  const grid = toStringGrid(input);
  const warnings: string[] = [];

  if (grid.length === 0) {
    return { players: [], rowMeta: [], siblingGroups: {}, warnings, skippedRowCount: 0 };
  }

  const detected = detectEvalHeaders(grid);
  if (!detected) {
    warnings.push('Could not locate a header row in the evaluation sheet.');
    return { players: [], rowMeta: [], siblingGroups: {}, warnings, skippedRowCount: grid.length };
  }

  const { headers, dataStartIdx } = detected;
  const used = new Set<number>();

  // Match more specific columns before broad ones so nothing steals another column.
  const colTeam = findHeaderCol(headers, used, [
    (h) => h === 'team' || h === 'team name' || h === 'prior team' || h === 'team #',
  ]);
  const colName = findHeaderCol(headers, used, [
    'player name',
    'participant name',
    'full name',
    (h) => h === 'player' || h === 'name',
  ]);
  const colFirstName =
    colName === -1
      ? findHeaderCol(headers, used, ['player first', 'first name', (h) => h === 'first'])
      : -1;
  const colLastName =
    colName === -1
      ? findHeaderCol(headers, used, ['player last', 'last name', (h) => h === 'last'])
      : -1;

  if (colName === -1 && (colFirstName === -1 || colLastName === -1)) {
    warnings.push('Could not find a Player Name column in the evaluation sheet.');
    return {
      players: [],
      rowMeta: [],
      siblingGroups: {},
      warnings,
      skippedRowCount: Math.max(0, grid.length - dataStartIdx),
    };
  }

  const colAvail = findHeaderCol(headers, used, [
    'unavailable',
    'availability',
    'cannot practice',
    'practice conflict',
    'avail',
  ]);

  const colPowerH = findHeaderCol(headers, used, [
    'hitting power',
    'hit power',
    'batting power',
    'power h',
    'power (h)',
    (h) => h === 'power',
  ]);
  const colContactH = findHeaderCol(headers, used, [
    'hitting contact',
    'hit contact',
    'batting contact',
    'contact h',
    'contact',
  ]);
  const colInfieldF = findHeaderCol(headers, used, [
    'fielding infield',
    'field infield',
    'infield f',
    'infield',
  ]);
  const colOutfieldF = findHeaderCol(headers, used, [
    'fielding outfield',
    'field outfield',
    'outfield f',
    'outfield',
  ]);
  const colAccuracyT = findHeaderCol(headers, used, [
    'throwing accuracy',
    'throw accuracy',
    'accuracy t',
    'accuracy',
  ]);
  const colPowerT = findHeaderCol(headers, used, [
    'throwing power',
    'throw power',
    'power t',
    'power (t)',
    'arm strength',
    'arm',
    (h) => h === 'power',
  ]);
  const colSpeedB = findHeaderCol(headers, used, [
    'baserunning speed',
    'base speed',
    'running speed',
    'speed b',
    'speed (b)',
    (h) => h === 'speed',
  ]);
  const colAggrB = findHeaderCol(headers, used, [
    'baserunning aggressiveness',
    'base aggr',
    'aggressiveness',
    'aggr',
  ]);
  const colPitcherStatus = findHeaderCol(headers, used, [
    'pitching pitcher',
    'pitcher status',
    'pitching status',
    'can pitch',
    (h) => h === 'pitcher' || h === 'pitcher?' || h === 'pitching',
    'pitcher',
  ]);
  const colSpeedP = findHeaderCol(headers, used, [
    'pitching speed',
    'pitch speed',
    'pitcher speed',
    'speed p',
    'speed (p)',
    'velocity',
    'pitching power',
    (h) => h === 'speed',
  ]);
  const colStrikesP = findHeaderCol(headers, used, [
    'pitching strikes',
    'pitch strikes',
    'pitcher strikes',
    'strikes p',
    'strikes',
    'strike',
    'control',
  ]);
  const colCatcher = findHeaderCol(headers, used, [
    'catching catcher',
    'catcher',
    'catching',
  ]);
  const colAwareness = findHeaderCol(headers, used, [
    'awareness',
    'game iq',
    'baseball iq',
    'intangibles',
    'coachability',
  ]);
  const colMaturity = findHeaderCol(headers, used, ['maturity']);
  const colNewToDiv = findHeaderCol(headers, used, [
    'new to division',
    'new to aaa',
    'new to aa',
    'new to majors',
    'new to pony',
    'new to capitals',
    'new to',
    (h) => h === 'new' || h === 'new?',
  ]);
  const colPosition = findHeaderCol(headers, used, [
    'potential field position',
    'field position',
    'preferred position',
    'position',
  ]);
  const colDraftPick = findHeaderCol(headers, used, [
    'potential draft pick',
    'projected round',
    'draft pick',
  ]);
  const colSiblingGroup = findHeaderCol(headers, used, [
    'sibling group',
    'siblings',
    'sibling',
  ]);
  // Match Special Needs BEFORE Notes so "Special Needs / Notes" doesn't bind to notes.
  const colSpecialNeeds = findHeaderCol(headers, used, [
    'special needs',
    'special considerations',
    'accommodations',
    'medical',
  ]);
  const colNotes = findHeaderCol(headers, used, [
    'scouting notes',
    'coach notes',
    'notes',
    'comments',
  ]);

  // Carry-down state for blank Col 0 / Col 1 grouping columns (e.g., Team / Coach)
  const carryTeamCol =
    colTeam !== -1
      ? colTeam
      : colName >= 2 && (headers[1] === '' || headers[1].includes('team'))
        ? 1
        : colName >= 1 && (headers[0] === '' || headers[0].includes('team'))
          ? 0
          : -1;
  let carriedCol0 = '';
  let carriedCol1 = '';

  interface ParsedRowDraft {
    rawInput: RawPlayerInput;
    hasStarMarker: boolean;
    rawSiblingCell: string;
    explicitSiblingKey: string;
    priorTeam?: string;
    sourceRowIndex: number;
  }

  const drafts: ParsedRowDraft[] = [];
  const seenPlayerRows = new Map<string, number>();
  let skippedRowCount = 0;

  for (let r = dataStartIdx; r < grid.length; r++) {
    const row = grid[r];
    const rowNumber = r + 1;
    const cell = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');

    // Update Col 0 / Col 1 carry-down buffers whenever non-name leading cells appear
    if (colName !== 0 && colFirstName !== 0 && cell(0)) {
      carriedCol0 = cell(0);
    }
    if (colName !== 1 && colFirstName !== 1 && colLastName !== 1 && cell(1)) {
      carriedCol1 = cell(1);
    }

    const rawName =
      colName !== -1
        ? cell(colName)
        : [cell(colFirstName), cell(colLastName)].filter(Boolean).join(' ').trim();

    const lowerName = rawName.toLowerCase();
    if (
      !rawName ||
      lowerName === 'player name' ||
      lowerName === 'name' ||
      lowerName === 'average' ||
      lowerName === 'avg' ||
      lowerName === 'total' ||
      /^[-—=_]+$/.test(rawName)
    ) {
      skippedRowCount++;
      continue;
    }

    // Trailing `*` sibling detection
    const hasStarMarker = /\s*\*+$/.test(rawName);
    const cleanedName = hasStarMarker ? rawName.replace(/\s*\*+$/, '').trim() : rawName;
    if (!cleanedName) {
      skippedRowCount++;
      continue;
    }

    const nameKey = cleanedName.toLowerCase().replace(/\s+/g, ' ');
    const firstSeenRow = seenPlayerRows.get(nameKey);
    if (firstSeenRow !== undefined) {
      warnings.push(
        `Row ${rowNumber}: duplicate player "${cleanedName}" (already seen on row ${firstSeenRow}); skipping duplicate.`,
      );
      skippedRowCount++;
      continue;
    }
    seenPlayerRows.set(nameKey, rowNumber);

    let priorTeam: string | undefined;
    if (carryTeamCol === 0) priorTeam = cell(0) || carriedCol0 || undefined;
    else if (carryTeamCol === 1) priorTeam = cell(1) || carriedCol1 || undefined;
    else if (carryTeamCol > 1) priorTeam = cell(carryTeamCol) || undefined;

    const availabilityRaw = colAvail !== -1 ? cell(colAvail) || 'None' : 'None';

    const rawInput: RawPlayerInput = {
      name: cleanedName,
      availabilityRaw,
      unavailableDays: parseDays(availabilityRaw),
      powerH: colPowerH !== -1 ? parseRatingCell(cell(colPowerH), rowNumber, 'Hitting Power', warnings) : null,
      contactH: colContactH !== -1 ? parseRatingCell(cell(colContactH), rowNumber, 'Hitting Contact', warnings) : null,
      infieldF: colInfieldF !== -1 ? parseRatingCell(cell(colInfieldF), rowNumber, 'Fielding Infield', warnings) : null,
      outfieldF: colOutfieldF !== -1 ? parseRatingCell(cell(colOutfieldF), rowNumber, 'Fielding Outfield', warnings) : null,
      accuracyT: colAccuracyT !== -1 ? parseRatingCell(cell(colAccuracyT), rowNumber, 'Throwing Accuracy', warnings) : null,
      powerT: colPowerT !== -1 ? parseRatingCell(cell(colPowerT), rowNumber, 'Throwing Power', warnings) : null,
      speedB: colSpeedB !== -1 ? parseRatingCell(cell(colSpeedB), rowNumber, 'Baserunning Speed', warnings) : null,
      aggrB: colAggrB !== -1 ? parseRatingCell(cell(colAggrB), rowNumber, 'Baserunning Aggressiveness', warnings) : null,
      pitcherStatus: colPitcherStatus !== -1 ? cell(colPitcherStatus) : '',
      speedP: colSpeedP !== -1 ? parseRatingCell(cell(colSpeedP), rowNumber, 'Pitching Speed', warnings) : null,
      strikesP: colStrikesP !== -1 ? parseRatingCell(cell(colStrikesP), rowNumber, 'Pitching Strikes', warnings) : null,
      isCatcher: colCatcher !== -1 ? parseCatcherFlag(cell(colCatcher)) : false,
      awareness: colAwareness !== -1 ? cell(colAwareness) || undefined : undefined,
      maturity: colMaturity !== -1 ? cell(colMaturity) || undefined : undefined,
      newToDivision: colNewToDiv !== -1 ? parseNewToDivisionFlag(cell(colNewToDiv)) : false,
      potentialFieldPosition: colPosition !== -1 ? cell(colPosition) : '',
      potentialDraftPick: colDraftPick !== -1 ? cell(colDraftPick) : '',
      notes: colNotes !== -1 ? cell(colNotes) : '',
      specialNeeds: colSpecialNeeds !== -1 ? cell(colSpecialNeeds) : '',
      scoreSource: options.scoreSource ?? 'prior_eval_sheet',
    };

    const rawSiblingCell = colSiblingGroup !== -1 ? cell(colSiblingGroup) : '';
    drafts.push({
      rawInput,
      hasStarMarker,
      rawSiblingCell,
      explicitSiblingKey: rawSiblingCell.toLowerCase(),
      priorTeam,
      sourceRowIndex: rowNumber,
    });
  }

  // Resolve sibling groups:
  // - Negative values in a Sibling column ("No", "N", "False", "0", "None", "N/A", "-") mean no sibling.
  // - Boolean-like flags ("Yes", "Y", "True", "x", "*", "✓", or "1" when the sheet does not use numeric
  //   group IDs >= 2) fall back to last-name grouping with a preview confirmation warning, just like `*`.
  // - Explicit family keys group matching rows together and warn if players have different last names.
  const SIBLING_NEGATIVE_RE = /^(?:no|n|false|0|none|n\/a|na|-|—|–)$/;
  const SIBLING_BOOLEAN_FLAG_RE = /^(?:yes|y|true|x|\*|✓|✔|sibling|siblings)$/;
  const hasMultiNumericSiblingKeys = drafts.some(
    (d) => /^\d+$/.test(d.explicitSiblingKey) && Number(d.explicitSiblingKey) >= 2,
  );

  const generateId = options.generateId ?? defaultGenerateId;
  const explicitBuckets = new Map<string, number[]>();
  const flagBuckets = new Map<string, number[]>();
  const columnFlaggedIndices = new Set<number>();

  drafts.forEach((draft, idx) => {
    const key = draft.explicitSiblingKey;
    const isNegative = !key || SIBLING_NEGATIVE_RE.test(key);
    const isBooleanFlag =
      !isNegative && (SIBLING_BOOLEAN_FLAG_RE.test(key) || (key === '1' && !hasMultiNumericSiblingKeys));

    if (!isNegative && !isBooleanFlag) {
      const list = explicitBuckets.get(key) ?? [];
      list.push(idx);
      explicitBuckets.set(key, list);
    } else if (isBooleanFlag || draft.hasStarMarker) {
      if (isBooleanFlag) columnFlaggedIndices.add(idx);
      const lastKey = extractLastNameKey(draft.rawInput.name);
      const list = flagBuckets.get(lastKey) ?? [];
      list.push(idx);
      flagBuckets.set(lastKey, list);
    }
  });

  for (const [key, indices] of explicitBuckets) {
    if (indices.length >= 2) {
      const groupId = generateId();
      for (const idx of indices) drafts[idx].rawInput.siblingGroupId = groupId;
      const lastNames = new Set(
        indices.map((i) => extractLastNameKey(drafts[i].rawInput.name)).filter(Boolean),
      );
      if (lastNames.size > 1) {
        const names = indices.map((i) => drafts[i].rawInput.name).join(', ');
        warnings.push(
          `Sibling group "${key}" grouped ${indices.length} players with different last names (${names}); verify they are one family in preview.`,
        );
      }
    } else if (indices.length === 1) {
      const d = drafts[indices[0]];
      warnings.push(
        `Row ${d.sourceRowIndex}: sibling group "${d.explicitSiblingKey}" for "${d.rawInput.name}" has only 1 player in this sheet.`,
      );
    }
  }

  for (const [lastKey, indices] of flagBuckets) {
    if (lastKey && indices.length >= 2) {
      const groupId = generateId();
      for (const idx of indices) drafts[idx].rawInput.siblingGroupId = groupId;
      const names = indices.map((i) => drafts[i].rawInput.name).join(', ');
      const allStarOnly = indices.every((i) => drafts[i].hasStarMarker && !columnFlaggedIndices.has(i));
      const label = allStarOnly ? "Sibling marker '*'" : 'Sibling flag';
      warnings.push(
        `${label} grouped ${indices.length} players with last name "${lastKey}" (${names}); verify they are one family in preview.`,
      );
    } else {
      for (const idx of indices) {
        const d = drafts[idx];
        if (columnFlaggedIndices.has(idx)) {
          warnings.push(
            `Row ${d.sourceRowIndex}: sibling flag "${d.rawSiblingCell}" on "${d.rawInput.name}" has no matching sibling with the same last name in this sheet.`,
          );
        } else {
          warnings.push(
            `Row ${d.sourceRowIndex}: sibling marker '*' on "${d.rawInput.name}" has no matching sibling with the same last name in this sheet.`,
          );
        }
      }
    }
  }

  const players = processPlayers(
    drafts.map((d) => d.rawInput),
    {
      existingPlayers: options.existingPlayers,
      generateId,
    },
  );

  const mappedSkillColCount = [
    colPowerH,
    colContactH,
    colInfieldF,
    colOutfieldF,
    colAccuracyT,
    colPowerT,
    colSpeedB,
    colAggrB,
    colSpeedP,
    colStrikesP,
  ].filter((c) => c !== -1).length;
  const hasAnySkillRating = players.some(
    (p) =>
      p.powerH !== null ||
      p.contactH !== null ||
      p.infieldF !== null ||
      p.outfieldF !== null ||
      p.accuracyT !== null ||
      p.powerT !== null ||
      p.speedB !== null ||
      p.aggrB !== null ||
      p.speedP !== null ||
      p.strikesP !== null,
  );
  if (players.length > 0 && (mappedSkillColCount === 0 || !hasAnySkillRating)) {
    const detail =
      detected.unrecognizedSubHeaders && detected.unrecognizedSubHeaders.length > 0
        ? ` Unrecognized sub-header cells: ${detected.unrecognizedSubHeaders.map((s) => `"${s}"`).join(', ')}.`
        : '';
    warnings.push(`No skill ratings were found. Check the header rows.${detail}`);
  }

  const rowMeta: PriorEvalRowMeta[] = players.map((player, idx) => ({
    playerId: player.id,
    ...(drafts[idx].priorTeam ? { priorTeam: drafts[idx].priorTeam } : {}),
    sourceRowIndex: drafts[idx].sourceRowIndex,
  }));

  const siblingGroups: Record<string, string[]> = {};
  for (const player of players) {
    if (!player.siblingGroupId) continue;
    (siblingGroups[player.siblingGroupId] ??= []).push(player.id);
  }

  return { players, rowMeta, siblingGroups, warnings, skippedRowCount };
}

// ---------------------------------------------------------------------------
// 2. SportsConnect Enrollment CSV parser (in-browser PII stripping)
// ---------------------------------------------------------------------------

/** One-way key for a parent email (FNV-1a). The email itself is never kept or stored. */
export function familyKeyFromEmail(raw: string): string | null {
  const email = raw.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null;
  let h = 0x811c9dc5;
  for (let i = 0; i < email.length; i++) {
    h ^= email.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `f${h.toString(36)}`;
}

export interface EnrollmentRecord {
  name: string;
  division: DivisionId;
  /** 4-digit birth year only; full date of birth is stripped in-browser (SPEC §1.3). */
  birthYear?: number;
  unavailableDays: DayOfWeek[];
  availabilityRaw: string;
  isPlayUpRequest: boolean;
  evalDate?: string;
  newToDivision: boolean;
  specialNeeds: string;
  /**
   * One-way keys of the row's parent emails (`familyKeyFromEmail`), for the sibling check.
   * In memory only while the enrollment is applied; never written to a player. The email
   * itself is dropped like every other family contact column.
   */
  familyKeys?: string[];
}

export interface ParseEnrollmentOptions {
  /** Optional filter to keep only one division (e.g. `'aaa'`). */
  division?: DivisionId;
}

export interface EnrollmentImportResult {
  records: EnrollmentRecord[];
  byDivision: Record<DivisionId, EnrollmentRecord[]>;
  /** Raw CSV column headers that were stripped (never persisted) for PII safety. */
  strippedColumns: string[];
  skippedInactiveCount: number;
  skippedOtherDivisionCount: number;
  skippedDuplicateCount: number;
  warnings: string[];
}

export function mapDivisionName(raw: string): DivisionId | null {
  const s = raw.trim().toLowerCase();
  if (!s) return null;
  if (/\bpony\b/.test(s)) return 'pony';
  if (/\bmajors?\b/.test(s)) return 'majors';
  // The league's sheet spells AA/AAA out: "Triple A (Ages 9-10 …)", "Double A (Ages 7-8 …)".
  if (/\baaa\b/.test(s) || /\btriple[\s-]*a\b/.test(s)) return 'aaa';
  if (/\baa\b/.test(s) || /\bdouble[\s-]*a\b/.test(s)) return 'aa';
  return null;
}

const INACTIVE_ORDER_STATUS =
  /\b(cancel(?:l)?ed|refunded|dropped|void|withdrawn|waitlist(?:ed)?|declined|incomplete)\b/i;

const NON_PLAYER_NAME_QUALIFIER =
  /\b(parent|guardian|account|billing|emergency|mother|father|mom|dad|coach|volunteer|contact|payer)\b/;

function extractBirthYear(raw: string): number | undefined {
  const match = raw.trim().match(/\b(19\d{2}|20\d{2})\b/);
  if (!match) return undefined;
  const year = Number(match[1]);
  return year >= 1990 && year <= 2099 ? year : undefined;
}

/**
 * Parses a SportsConnect Enrollment CSV (or 2D cell grid) and **strips all family PII
 * in-browser** using an explicit safe-column allow-list (SPEC §1.3).
 *
 * Dropped fields include street address, city/state/zip, phone numbers, parent/guardian
 * names and emails, payment/order amounts and IDs, waivers/signatures, and full DOB
 * (only 4-digit `birthYear` is kept).
 */
export function parseEnrollmentCsv(
  input: SheetInput,
  options: ParseEnrollmentOptions = {},
): EnrollmentImportResult {
  const grid = toStringGrid(input);
  const byDivision: Record<DivisionId, EnrollmentRecord[]> = {
    aa: [],
    aaa: [],
    majors: [],
    pony: [],
  };
  const warnings: string[] = [];

  if (grid.length < 2) {
    return {
      records: [],
      byDivision,
      strippedColumns: [],
      skippedInactiveCount: 0,
      skippedOtherDivisionCount: 0,
      skippedDuplicateCount: 0,
      warnings: grid.length === 0 ? [] : ['Enrollment CSV contains no data rows.'],
    };
  }

  // Locate header row (within first 5 rows)
  let headerIdx = -1;
  for (let i = 0; i < Math.min(grid.length, 5); i++) {
    const joined = grid[i].map(normalizeHeader).join(' | ');
    if (joined.includes('division') || joined.includes('player') || joined.includes('first name')) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) {
    warnings.push('Could not locate a header row in the enrollment CSV.');
    return {
      records: [],
      byDivision,
      strippedColumns: [],
      skippedInactiveCount: 0,
      skippedOtherDivisionCount: 0,
      skippedDuplicateCount: 0,
      warnings,
    };
  }

  const rawHeaders = grid[headerIdx].map((h) => h.trim());
  const headers = rawHeaders.map(normalizeHeader);
  const allowedIndices = new Set<number>();

  const claim = (matchers: ReadonlyArray<string | ((h: string) => boolean)>): number =>
    findHeaderCol(headers, allowedIndices, matchers);

  const isPlayerHeader = (h: string) => !NON_PLAYER_NAME_QUALIFIER.test(h);

  const colFirst = claim([
    (h) => isPlayerHeader(h) && (h === 'player first name' || h === 'participant first name'),
    (h) => isPlayerHeader(h) && (h === 'first name' || h === 'player first'),
  ]);
  const colLast = claim([
    (h) => isPlayerHeader(h) && (h === 'player last name' || h === 'participant last name'),
    (h) => isPlayerHeader(h) && (h === 'last name' || h === 'player last'),
  ]);
  const colFullName =
    colFirst === -1 || colLast === -1
      ? claim([
          (h) => isPlayerHeader(h) && (h === 'player name' || h === 'participant name'),
          (h) => isPlayerHeader(h) && (h === 'full name' || h === 'name'),
        ])
      : -1;

  const colDivision = claim(['division name', 'league division', 'division']);
  const colStatus = claim([
    'order status',
    'registration status',
    'enrollment status',
    (h) => h === 'status',
  ]);
  const colDob = claim([
    (h) => isPlayerHeader(h) && (h.includes('birth date') || h.includes('date of birth') || h === 'dob' || h === 'player dob'),
    (h) => isPlayerHeader(h) && h.includes('birth year'),
  ]);
  const colAvail = claim([
    'unavailable',
    'practice conflict',
    'cannot practice',
    'availability',
  ]);
  const colPlayUp = claim(['play up', 'play-up', 'playing up']);
  const colEvalDate = claim(['eval date', 'evaluation date', 'tryout date', 'tryout session']);
  const colNewToDiv = claim(['new to division', 'new to league', 'new to']);
  const colReturning = colNewToDiv === -1 ? claim(['returning player', 'returning']) : -1;
  // Ordered: a real Special Needs / Special Considerations column always wins, wherever it
  // sits; accommodation, then medical/allergy columns are only fallbacks (D14).
  const notAgreement = (h: string) =>
    !h.includes('waiver') && !h.includes('release') && !h.includes('consent') && !h.includes('signature');
  const colSpecialNeeds = claim([
    (h) => notAgreement(h) && h.includes('special needs'),
    (h) => notAgreement(h) && h.includes('special considerations'),
    (h) => notAgreement(h) && h.includes('accommodation'),
    (h) => notAgreement(h) && h.includes('medical condition'),
    (h) => notAgreement(h) && h.includes('allerg'),
  ]);

  // Parent emails: read in the browser for the sibling check only, turned into one-way keys,
  // and still listed as stripped (never stored).
  const emailCols = headers
    .map((h, idx) => (h.includes('email') && !h.includes('coach') && !h.includes('emergency') ? idx : -1))
    .filter((idx) => idx !== -1 && !allowedIndices.has(idx));

  // Every non-allow-listed column (plus full DOB column, since month/day are stripped)
  // is reported as stripped so callers and tests can audit PII removal.
  const strippedColumns: string[] = [];
  rawHeaders.forEach((rawHeader, idx) => {
    if (!rawHeader) return;
    const isFullDobCol = idx === colDob && !headers[idx].includes('birth year');
    if (!allowedIndices.has(idx) || isFullDobCol) {
      strippedColumns.push(rawHeader);
    }
  });

  if (colDivision === -1) {
    warnings.push('Could not find a Division Name column in the enrollment CSV.');
    return {
      records: [],
      byDivision,
      strippedColumns,
      skippedInactiveCount: 0,
      skippedOtherDivisionCount: 0,
      skippedDuplicateCount: 0,
      warnings,
    };
  }

  interface SeenEnrollment {
    rowNumber: number;
    birthYear?: number;
    newToDivision: boolean;
  }

  const records: EnrollmentRecord[] = [];
  const seenByNameDiv = new Map<string, SeenEnrollment[]>();
  let skippedInactiveCount = 0;
  let skippedOtherDivisionCount = 0;
  let skippedDuplicateCount = 0;

  for (let r = headerIdx + 1; r < grid.length; r++) {
    const row = grid[r];
    const rowNumber = r + 1;
    const cell = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');

    if (colStatus !== -1) {
      const statusVal = cell(colStatus);
      if (statusVal && INACTIVE_ORDER_STATUS.test(statusVal)) {
        skippedInactiveCount++;
        continue;
      }
    }

    const division = mapDivisionName(cell(colDivision));
    if (!division || (options.division && division !== options.division)) {
      skippedOtherDivisionCount++;
      continue;
    }

    const name =
      colFirst !== -1 && colLast !== -1
        ? [cell(colFirst), cell(colLast)].filter(Boolean).join(' ').trim()
        : cell(colFullName);

    if (!name) {
      warnings.push(`Row ${rowNumber}: skipped enrollment row with blank player name.`);
      continue;
    }

    const availabilityRaw = colAvail !== -1 ? cell(colAvail) || 'None' : 'None';
    const dobRaw = colDob !== -1 ? cell(colDob) : '';
    const birthYear = colDob !== -1 ? extractBirthYear(dobRaw) : undefined;
    if (colDob !== -1 && dobRaw && birthYear === undefined) {
      warnings.push(
        `Row ${rowNumber}: could not extract a 4-digit birth year for "${name}" (raw DOB stripped).`,
      );
    }
    const evalDate = colEvalDate !== -1 ? cell(colEvalDate) || undefined : undefined;

    let newToDivision = false;
    if (colNewToDiv !== -1) {
      newToDivision = parseNewToDivisionFlag(cell(colNewToDiv));
    } else if (colReturning !== -1) {
      const returningRaw = cell(colReturning);
      if (!returningRaw) {
        warnings.push(
          `Row ${rowNumber}: blank Returning Player cell for "${name}"; leaving newToDivision as false (review before draft).`,
        );
      } else if (/^(no|n|false|0|new\b)/i.test(returningRaw)) {
        newToDivision = true;
      } else if (parseBooleanFlag(returningRaw) || /return/i.test(returningRaw)) {
        newToDivision = false;
      } else {
        warnings.push(
          `Row ${rowNumber}: unrecognized Returning Player value "${returningRaw}" for "${name}"; leaving newToDivision as false.`,
        );
      }
    }

    // Dedupe active rows by normalized name + division (+ birthYear when both rows provide one)
    const nameDivKey = `${name.toLowerCase().replace(/\s+/g, ' ')}|${division}`;
    const existingList = seenByNameDiv.get(nameDivKey) ?? [];
    const dup = existingList.find(
      (e) => e.birthYear === birthYear || e.birthYear === undefined || birthYear === undefined,
    );
    if (dup) {
      const diffNote =
        dup.newToDivision !== newToDivision ? ' (note: rows disagree on newToDivision)' : '';
      warnings.push(
        `Row ${rowNumber}: duplicate active enrollment for "${name}" in ${division.toUpperCase()} (already seen on row ${dup.rowNumber})${diffNote}; skipping duplicate.`,
      );
      skippedDuplicateCount++;
      continue;
    }
    existingList.push({ rowNumber, birthYear, newToDivision });
    seenByNameDiv.set(nameDivKey, existingList);

    const record: EnrollmentRecord = {
      name,
      division,
      ...(birthYear !== undefined ? { birthYear } : {}),
      unavailableDays: parseDays(availabilityRaw),
      availabilityRaw,
      isPlayUpRequest: colPlayUp !== -1 ? parseBooleanFlag(cell(colPlayUp)) : false,
      ...(evalDate ? { evalDate } : {}),
      newToDivision,
      specialNeeds: colSpecialNeeds !== -1 ? cell(colSpecialNeeds) : '',
    };
    const familyKeys = [...new Set(emailCols.map((idx) => familyKeyFromEmail(cell(idx))).filter((k): k is string => !!k))];
    if (familyKeys.length) record.familyKeys = familyKeys;

    records.push(record);
    byDivision[division].push(record);
  }

  return {
    records,
    byDivision,
    strippedColumns,
    skippedInactiveCount,
    skippedOtherDivisionCount,
    skippedDuplicateCount,
    warnings,
  };
}

/**
 * Converts PII-stripped enrollment records into unscored v2 `Player` docs
 * (all skill ratings `null`, ready for tryout scoring or eval matching).
 */
export function enrollmentRecordsToPlayers(
  records: readonly EnrollmentRecord[],
  options: ProcessPlayersOptions = {},
): Player[] {
  return processPlayers(
    records.map((rec) => ({
      name: rec.name,
      availabilityRaw: rec.availabilityRaw,
      unavailableDays: rec.unavailableDays,
      pitcherStatus: '',
      newToDivision: rec.newToDivision,
      specialNeeds: rec.specialNeeds,
      scoreSource: 'enrollment',
    })),
    options,
  );
}

// ---------------------------------------------------------------------------
// 3. Teams & Coaches spreadsheet parser (D17)
// ---------------------------------------------------------------------------

export interface ParseTeamsCoachesOptions {
  /** Existing teams matched by `slotIndex` so UUIDs remain stable on re-import. */
  existingTeams?: readonly Pick<Team, 'id' | 'slotIndex'>[];
  /** Injectable ID generator for deterministic tests (defaults to `crypto.randomUUID`). */
  generateId?: () => string;
}

export interface TeamsImportResult {
  teams: Team[];
  coachCount: number;
  /** Number of teams that had an explicit valid practice day in the sheet. */
  practiceDayCount: number;
  warnings: string[];
  skippedRowCount: number;
}

const BASIC_EMAIL_RE = /^[^@\s/]+@[^@\s/]+\.[^@\s/]+$/;

function parseTeamSlotNumber(raw: string): number | null {
  const match = raw.trim().match(/^(?:team\s*)?#?\s*(\d+)$/i);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isInteger(n) && n >= 1 ? n : null;
}

/**
 * The league's own sheet: one row per team, in team order (row 1 = Team 1), with each coach
 * as a block of First Name / Last Name / Email columns side by side (Head Coach, Co-Coach…)
 * and a Practice Day column. Any group header row above it (e.g. "Head Coach") is skipped.
 * Phone columns are never read. Returns `null` when the sheet isn't in this layout.
 */
const TEAM_NUMBER_HEADER = (h: string) =>
  h === 'team' || h === '#' || h === 'slot' || /^team\s*(#|number|num|no\.?)$/.test(h);

/** A "First Name … Email" header row (first 10 rows) that has no Team # column. */
function looksLikeTeamPerRowSheet(grid: string[][]): boolean {
  for (let i = 0; i < Math.min(grid.length, 10); i++) {
    const h = grid[i].map(normalizeHeader);
    if (h.some((x) => x === 'first name' || x === 'first') && h.some((x) => x.includes('email'))) {
      return !h.some(TEAM_NUMBER_HEADER);
    }
  }
  return false;
}

function parseTeamPerRowSheet(grid: string[][], options: ParseTeamsCoachesOptions): TeamsImportResult | null {
  let headerIdx = -1;
  for (let i = 0; i < Math.min(grid.length, 10); i++) {
    const h = grid[i].map(normalizeHeader);
    if (h.filter((x) => x === 'first name' || x === 'first').length >= 1 && h.some((x) => x.includes('email'))) {
      headerIdx = i;
      break;
    }
  }
  if (headerIdx === -1) return null;
  const headers = grid[headerIdx].map(normalizeHeader);
  const isDayHeader = (x: string) => x.includes('practice') || x === 'day';
  let colDay = headers.findIndex(isDayHeader);
  // Excel: PRACTICE DAY merged down across both header rows leaves the lower row's cell blank.
  if (colDay === -1 && headerIdx > 0) {
    colDay = grid[headerIdx - 1].map(normalizeHeader).findIndex((x, i) => isDayHeader(x) && !headers[i]);
  }

  // Coach blocks: each First Name column starts one; its Last Name and Email follow before the next.
  interface Block { first: number; last: number; email: number }
  const blocks: Block[] = [];
  headers.forEach((x, i) => {
    if (x === 'first name' || x === 'first') blocks.push({ first: i, last: -1, email: -1 });
    const b = blocks[blocks.length - 1];
    if (!b) return;
    if ((x === 'last name' || x === 'last') && b.last === -1) b.last = i;
    if ((x.includes('email') || x === 'e-mail') && b.email === -1) b.email = i;
  });
  if (blocks.length === 0 || blocks.every((b) => b.email === -1)) return null;

  const warnings: string[] = [];
  const generateId = options.generateId ?? defaultGenerateId;
  const existingBySlot = new Map((options.existingTeams ?? []).map((t) => [t.slotIndex, t.id]));
  const seenEmailToTeam = new Map<string, number>();
  const teams: Team[] = [];
  let coachCount = 0;
  let practiceDayCount = 0;
  let skippedRowCount = 0;

  for (let r = headerIdx + 1; r < grid.length; r++) {
    const row = grid[r];
    const rowNumber = r + 1;
    const cell = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');
    const coachCells = blocks.map((b) => ({ firstName: cell(b.first), lastName: cell(b.last), email: cell(b.email).toLowerCase() }));
    const rawDay = cell(colDay);
    if (!rawDay && coachCells.every((c) => !c.firstName && !c.lastName && !c.email)) {
      skippedRowCount++;
      continue;
    }
    const slotIndex = teams.length + 1;
    const coaches: Coach[] = [];
    for (const c of coachCells) {
      if (!c.firstName && !c.lastName && !c.email) continue; // e.g. no co-coach
      const name = [c.firstName, c.lastName].filter(Boolean).join(' ');
      if (!c.email) {
        warnings.push(`Row ${rowNumber}: coach "${name}" on Team ${slotIndex} is missing an email; skipping coach.`);
      } else if (!BASIC_EMAIL_RE.test(c.email)) {
        warnings.push(`Row ${rowNumber}: invalid coach email "${c.email}" on Team ${slotIndex}; skipping coach.`);
      } else if (seenEmailToTeam.has(c.email)) {
        warnings.push(
          `Row ${rowNumber}: coach email "${c.email}" is already on Team ${seenEmailToTeam.get(c.email)}; keeping it there only.`,
        );
      } else {
        seenEmailToTeam.set(c.email, slotIndex);
        coaches.push({ firstName: c.firstName, lastName: c.lastName, email: c.email });
      }
    }
    let practiceDay: DayOfWeek = 'MON';
    const days = rawDay ? parseDays(rawDay) : [];
    if (days.length > 0) {
      practiceDay = days[0];
      practiceDayCount++;
      if (days.length > 1) warnings.push(`Row ${rowNumber}: Team ${slotIndex} listed multiple practice days ("${rawDay}"); using ${days[0]}.`);
    } else {
      warnings.push(
        rawDay
          ? `Row ${rowNumber}: unrecognized practice day "${rawDay}" for Team ${slotIndex}; defaulting to MON (review before saving).`
          : `Team ${slotIndex} had no practice day in the sheet; defaulting to MON (review before saving).`,
      );
    }
    coachCount += coaches.length;
    teams.push({ id: existingBySlot.get(slotIndex) ?? generateId(), slotIndex, practiceDay, coaches });
  }
  if (teams.length === 0) return null;
  return { teams, coachCount, practiceDayCount, warnings, skippedRowCount };
}

function splitFullName(full: string): { firstName: string; lastName: string } {
  const parts = full.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return { firstName: '', lastName: '' };
  if (parts.length === 1) return { firstName: '', lastName: parts[0] };
  return { firstName: parts.slice(0, -1).join(' '), lastName: parts[parts.length - 1] };
}

/**
 * Parses the one-time Teams & coaches spreadsheet (D17):
 * `Team #, Practice day, Coach first name, Coach last name, Coach email` (one row per coach).
 *
 * Groups rows by `Team #` into `Team[]` with structured `DayOfWeek` practice days,
 * lowercase coach emails, and stable UUIDs. Supports blank `Team #` / `Practice day`
 * carry-down for merged cells and returns summary counts for preview + Undo.
 */
export function parseTeamsCoachesSheet(
  input: SheetInput,
  options: ParseTeamsCoachesOptions = {},
): TeamsImportResult {
  const grid = toStringGrid(input);
  const warnings: string[] = [];

  if (grid.length === 0) {
    return { teams: [], coachCount: 0, practiceDayCount: 0, warnings, skippedRowCount: 0 };
  }

  // One row per team, coaches side by side (Head Coach | Co-Coach | Practice Day), no Team # column.
  // Checked first, so a title row like "AAA Teams & Coaches" can't pass for the Team # header.
  if (looksLikeTeamPerRowSheet(grid)) {
    const paired = parseTeamPerRowSheet(grid, options);
    if (paired) return paired;
  }

  let headerIdx = -1;
  for (let i = 0; i < Math.min(grid.length, 10); i++) {
    const joined = grid[i].map(normalizeHeader).join(' | ');
    if (
      joined.includes('team') &&
      (joined.includes('coach') || joined.includes('email') || joined.includes('practice') || joined.includes('day'))
    ) {
      headerIdx = i;
      break;
    }
  }

  if (headerIdx === -1) {
    // One row per team, coaches side by side (Head Coach | Co-Coach | Practice Day), no Team #.
    const paired = parseTeamPerRowSheet(grid, options);
    if (paired) return paired;
    warnings.push('Could not locate a Teams & coaches header row (expected Team #, Practice day, Coach first name, Coach last name, Coach email).');
    return { teams: [], coachCount: 0, practiceDayCount: 0, warnings, skippedRowCount: grid.length };
  }

  const headers = grid[headerIdx].map(normalizeHeader);
  const used = new Set<number>();

  const colTeam = findHeaderCol(headers, used, [
    'team #',
    'team number',
    'team num',
    'team no',
    'slot',
    (h) => h === 'team' || h === '#',
    'team',
  ]);
  const colDay = findHeaderCol(headers, used, ['practice day', 'practice', 'day']);
  const colFirst = findHeaderCol(headers, used, ['coach first name', 'coach first', 'first name', (h) => h === 'first']);
  const colLast = findHeaderCol(headers, used, ['coach last name', 'coach last', 'last name', (h) => h === 'last']);
  const colFullName =
    colFirst === -1 && colLast === -1
      ? findHeaderCol(headers, used, ['coach name', 'coach', 'manager'])
      : -1;
  const colEmail = findHeaderCol(headers, used, ['coach email', 'email', 'e-mail']);

  if (colTeam === -1) {
    warnings.push('Could not find a Team # column in the Teams & coaches sheet.');
    return {
      teams: [],
      coachCount: 0,
      practiceDayCount: 0,
      warnings,
      skippedRowCount: Math.max(0, grid.length - headerIdx - 1),
    };
  }

  interface TeamBucket {
    slotIndex: number;
    practiceDay: DayOfWeek | null;
    coaches: Coach[];
    seenCoachKeys: Set<string>;
  }

  const buckets = new Map<number, TeamBucket>();
  const seenEmailToTeam = new Map<string, number>();
  let lastSlotIndex: number | null = null;
  let lastPracticeDayRaw = '';
  let skippedRowCount = 0;

  for (let r = headerIdx + 1; r < grid.length; r++) {
    const row = grid[r];
    const rowNumber = r + 1;
    const cell = (idx: number) => (idx >= 0 && idx < row.length ? row[idx].trim() : '');

    const rawTeam = cell(colTeam);
    const rawDay = colDay !== -1 ? cell(colDay) : '';
    const rawEmail = colEmail !== -1 ? cell(colEmail).toLowerCase() : '';
    let firstName = colFirst !== -1 ? cell(colFirst) : '';
    let lastName = colLast !== -1 ? cell(colLast) : '';
    if (!firstName && !lastName && colFullName !== -1 && cell(colFullName)) {
      const split = splitFullName(cell(colFullName));
      firstName = split.firstName;
      lastName = split.lastName;
    }

    const hasCoachData = Boolean(firstName || lastName || rawEmail);
    if (!rawTeam && !hasCoachData) {
      skippedRowCount++;
      continue;
    }

    let slotIndex: number | null;
    if (rawTeam) {
      slotIndex = parseTeamSlotNumber(rawTeam);
      if (slotIndex === null) {
        warnings.push(`Row ${rowNumber}: could not parse Team # "${rawTeam}"; skipping row.`);
        skippedRowCount++;
        continue;
      }
      lastSlotIndex = slotIndex;
      lastPracticeDayRaw = rawDay;
    } else if (lastSlotIndex !== null) {
      slotIndex = lastSlotIndex;
    } else {
      warnings.push(`Row ${rowNumber}: missing Team # with no prior team to carry down; skipping row.`);
      skippedRowCount++;
      continue;
    }

    let bucket = buckets.get(slotIndex);
    if (!bucket) {
      bucket = {
        slotIndex,
        practiceDay: null,
        coaches: [],
        seenCoachKeys: new Set<string>(),
      };
      buckets.set(slotIndex, bucket);
    }

    const effectiveDayRaw = rawDay || (rawTeam ? '' : lastPracticeDayRaw);
    if (effectiveDayRaw) {
      const parsedDays = parseDays(effectiveDayRaw);
      if (parsedDays.length === 0) {
        warnings.push(`Row ${rowNumber}: unrecognized practice day "${effectiveDayRaw}" for Team ${slotIndex}.`);
      } else {
        if (parsedDays.length > 1) {
          warnings.push(
            `Row ${rowNumber}: Team ${slotIndex} listed multiple practice days ("${effectiveDayRaw}"); using ${parsedDays[0]}.`,
          );
        }
        const day = parsedDays[0];
        if (bucket.practiceDay === null) {
          bucket.practiceDay = day;
        } else if (bucket.practiceDay !== day && rawDay) {
          warnings.push(
            `Row ${rowNumber}: Team ${slotIndex} has conflicting practice day ${day} (keeping ${bucket.practiceDay}).`,
          );
        }
      }
    }

    if (hasCoachData) {
      if (!rawEmail) {
        warnings.push(
          `Row ${rowNumber}: coach "${[firstName, lastName].filter(Boolean).join(' ')}" on Team ${slotIndex} is missing an email; skipping coach.`,
        );
      } else if (!BASIC_EMAIL_RE.test(rawEmail)) {
        warnings.push(
          `Row ${rowNumber}: invalid coach email "${rawEmail}" on Team ${slotIndex}; skipping coach.`,
        );
      } else if (bucket.seenCoachKeys.has(rawEmail)) {
        warnings.push(
          `Row ${rowNumber}: duplicate coach "${rawEmail}" on Team ${slotIndex}; skipping duplicate.`,
        );
      } else if (seenEmailToTeam.has(rawEmail) && seenEmailToTeam.get(rawEmail) !== slotIndex) {
        const prevTeam = seenEmailToTeam.get(rawEmail)!;
        warnings.push(
          `Row ${rowNumber}: coach email "${rawEmail}" is listed on both Team ${prevTeam} and Team ${slotIndex}; keeping on Team ${prevTeam} only.`,
        );
      } else {
        seenEmailToTeam.set(rawEmail, slotIndex);
        bucket.seenCoachKeys.add(rawEmail);
        bucket.coaches.push({ firstName, lastName, email: rawEmail });
      }
    }
  }

  const generateId = options.generateId ?? defaultGenerateId;
  const existingBySlot = new Map<number, string>();
  for (const t of options.existingTeams ?? []) {
    existingBySlot.set(t.slotIndex, t.id);
  }

  const sortedBuckets = [...buckets.values()].sort((a, b) => a.slotIndex - b.slotIndex);
  let coachCount = 0;
  let practiceDayCount = 0;

  const teams: Team[] = sortedBuckets.map((bucket) => {
    coachCount += bucket.coaches.length;
    let practiceDay: DayOfWeek;
    if (bucket.practiceDay !== null) {
      practiceDay = bucket.practiceDay;
      practiceDayCount++;
    } else {
      practiceDay = 'MON';
      warnings.push(`Team ${bucket.slotIndex} had no practice day in the sheet; defaulting to MON (review before saving).`);
    }

    return {
      id: existingBySlot.get(bucket.slotIndex) ?? generateId(),
      slotIndex: bucket.slotIndex,
      practiceDay,
      coaches: bucket.coaches,
    };
  });

  return { teams, coachCount, practiceDayCount, warnings, skippedRowCount };
}
