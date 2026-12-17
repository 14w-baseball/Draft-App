import { describe, expect, it } from 'vitest';
import { buildAaaFixture } from '../mock/fixtures';
import { deriveDraft, planLivePick, planSiblingPicks } from '../../core/deriveDraft';
import {
  csvField,
  divisionBackupJson,
  draftBoardCsv,
  exportFileName,
  parseDivisionBackup,
  playerDetailsCsv,
  teamRostersCsv,
} from '../../core/export';
import type { LivePick } from '../../core/types';

const NOW = Date.UTC(2027, 2, 1, 17, 0);

/** A drafting AAA division (4 teams × 17 rounds) with a few live picks including the twins. */
function drafted() {
  const f = buildAaaFixture({ phase: 'drafting', teamCount: 4, rounds: 17, now: NOW });
  const picks: LivePick[] = [];
  for (const playerId of ['p-001', 'p-021', 'p-002']) {
    const plan = planLivePick(f.config, deriveDraft(f.config, f.players, f.preDraft, picks), playerId, { by: 'x@example.com', at: NOW });
    expect(plan.ok).toBe(true);
    picks.push(...plan.picks);
    const after = deriveDraft(f.config, f.players, f.preDraft, picks);
    if (after.pendingSiblings) picks.push(...planSiblingPicks(after, { by: 'x@example.com', at: NOW }).picks);
  }
  f.picks = picks;
  f.config.teamNames = { 'team-1': 'Cubs, "North"' };
  return { ...f, derived: deriveDraft(f.config, f.players, f.preDraft, picks) };
}

const parse = (csv: string) => csv.trimEnd().split('\r\n');

describe('csvField', () => {
  it('quotes commas, quotes and newlines, and defuses formulas', () => {
    expect(csvField('a,b')).toBe('"a,b"');
    expect(csvField('say "hi"')).toBe('"say ""hi"""');
    expect(csvField('two\nlines')).toBe('"two\nlines"');
    expect(csvField('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvField('-1')).toBe("'-1");
    expect(csvField(-1)).toBe('-1');
    expect(csvField(null)).toBe('');
    expect(csvField(true)).toBe('Yes');
  });
});

describe('draft exports', () => {
  it('board CSV: team names, coaches, practice, one row per round, then the team totals', () => {
    const f = drafted();
    const lines = parse(draftBoardCsv(f.config, f.derived));
    expect(lines).toHaveLength(3 + 17 + 3);
    expect(lines[0]).toBe(',"Cubs, ""North""",Team 2,Team 3,Team 4');
    expect(lines[1].startsWith('Coaches,Subramanian')).toBe(true);
    expect(lines[2]).toBe(`Practice,${f.config.teams.map((t) => t.practiceDay).join(',')}`);
    const name = (id: string) => f.players.find((p) => p.id === id)!.name;
    expect(lines[3]).toContain(name('p-001'));
    // The twin p-065 was auto-slotted with p-021.
    expect(lines.slice(3, 20).some((l) => l.includes(name('p-065')))).toBe(true);
    expect(lines[20].startsWith('Total Min-Max,')).toBe(true);
    expect(lines[21]).toBe(
      `Player Count,${[...f.config.teams].sort((a, b) => a.slotIndex - b.slotIndex).map((t) => f.derived.teamPlayerCounts[t.id] ?? 0).join(',')}`,
    );
    expect(lines[22].startsWith('Avg Min-Max,')).toBe(true);
  });

  it('roster CSV lists every placed player once, with how they were placed', () => {
    const f = drafted();
    const lines = parse(teamRostersCsv(f.config, f.derived));
    expect(lines).toHaveLength(1 + Object.keys(f.derived.board).length);
    const body = lines.slice(1).join('\n');
    expect(body).toContain('Pre-draft');
    expect(body).toContain('Live pick');
    expect(body).toMatch(/Sibling of pick \d+/);
  });

  it('player details CSV has every player in rank order with placement', () => {
    const f = drafted();
    const lines = parse(playerDetailsCsv(f.config, f.derived));
    expect(lines).toHaveLength(1 + f.players.length);
    expect(lines[1].startsWith('1,')).toBe(true);
    const p001 = lines.find((l) => l.includes(',p-001,'))!;
    expect(p001).toContain('Live pick');
  });

  it('file names carry division, season, kind and date', () => {
    const f = drafted();
    expect(exportFileName(f.config, 'board', NOW)).toBe('AAA_2027_SPRING_board_2027-03-01.csv');
    expect(exportFileName(f.config, 'backup', NOW)).toBe('AAA_2027_SPRING_backup_2027-03-01.json');
  });
});

describe('division JSON backup', () => {
  it('round-trips: the restored data derives the identical board', () => {
    const f = drafted();
    const json = divisionBackupJson(f, 'pat.commissioner@example.com', NOW);
    const parsed = parseDivisionBackup(json);
    if (!parsed.ok) throw new Error(parsed.reason);
    const b = parsed.backup;
    expect(b.exportedAt).toBe(NOW);
    expect(b.config).toEqual(f.config);
    expect(new Set(b.players.map((p) => p.id))).toEqual(new Set(f.players.map((p) => p.id)));
    expect(b.members).toHaveLength(f.members.length);
    expect(b.suggestions).toHaveLength(f.suggestions.length);
    const again = deriveDraft(b.config, b.players, b.preDraft, b.picks);
    expect(again.board).toEqual(f.derived.board);
    expect(again.teamScores).toEqual(f.derived.teamScores);
    expect(again.nextTurn).toEqual(f.derived.nextTurn);
    // Stable output: exporting the restored backup gives the same text.
    expect(divisionBackupJson(b, b.exportedBy, b.exportedAt)).toBe(json);
  });

  it('rejects files that are not a backup, or damaged', () => {
    expect(parseDivisionBackup('not json')).toEqual({ ok: false, reason: 'That file is not valid JSON.' });
    expect(parseDivisionBackup('{"format":"other"}')).toMatchObject({ ok: false, reason: 'That file is not a division backup.' });
    const f = drafted();
    const raw = JSON.parse(divisionBackupJson(f, 'x', NOW));
    expect(parseDivisionBackup(JSON.stringify({ ...raw, version: 2 }))).toMatchObject({ ok: false });
    expect(parseDivisionBackup(JSON.stringify({ ...raw, picks: [{ n: 'one' }] }))).toMatchObject({
      ok: false,
      reason: 'The backup pick log is damaged.',
    });
  });
});
