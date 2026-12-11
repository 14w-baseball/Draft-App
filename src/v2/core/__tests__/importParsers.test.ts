import { describe, expect, it } from 'vitest';
import {
  enrollmentRecordsToPlayers,
  mapDivisionName,
  parseCsvText,
  parseEnrollmentCsv,
  parsePriorEvalSheet,
  parseTeamsCoachesSheet,
} from '../importParsers';
import { SCORING_PROFILES, scorePool } from '../scoring';

function makeSequentialIdGen(prefix = 'id'): () => string {
  let n = 0;
  return () => `${prefix}-${++n}`;
}

describe('parseCsvText', () => {
  it('handles UTF-8 BOM, quoted commas, escaped quotes, embedded newlines, and CRLF', () => {
    const csv = [
      '\uFEFFName,Notes,Days',
      '"Mercer, Alex","Throws ""hard""\nand listens well","Mon, Wed"',
      '',
      '   ,  ,  ',
      'Jordan Kim,Solid glove,Tue',
    ].join('\r\n');

    expect(parseCsvText(csv)).toEqual([
      ['Name', 'Notes', 'Days'],
      ['Mercer, Alex', 'Throws "hard"\nand listens well', 'Mon, Wed'],
      ['Jordan Kim', 'Solid glove', 'Tue'],
    ]);
  });

  it('preserves interior empty cells for merged-header rows', () => {
    const csv = ',,Hitting,,Fielding,\nPlayer Name,Unavailable,Power,Contact,Infield,Outfield\n';
    expect(parseCsvText(csv)).toEqual([
      ['', '', 'Hitting', '', 'Fielding', ''],
      ['Player Name', 'Unavailable', 'Power', 'Contact', 'Infield', 'Outfield'],
    ]);
  });
});

describe('parsePriorEvalSheet', () => {
  it('parses 2-row merged headers, typos (Aggresiveness, Unavaiable), trailing spaces, and keeps unrated pitching null', () => {
    const rows = [
      [
        '',
        '',
        'Hitting ',
        '',
        'Fielding',
        '',
        'Throwing',
        '',
        'Baserunning',
        '',
        'Pitching',
        '',
        '',
        'Catching',
        '',
        '',
        '',
        '',
        '',
      ],
      [
        'Player Name ',
        'Unavaiable ',
        'Power',
        'Contact',
        'Infield',
        'Outfield',
        'Accuracy',
        'Power',
        'Speed',
        'Aggresiveness ',
        'Pitcher',
        'Speed',
        'Strikes',
        'Catcher',
        'Awareness',
        'Maturity',
        'New to AAA ',
        'Notes ',
        'Special Needs ',
      ],
      [
        '  Alex Mercer  ',
        ' Mon / Wed ',
        '4',
        '5',
        '4',
        '3',
        '4',
        '4',
        '5',
        '4',
        'Pitched',
        '4',
        '3',
        'Yes',
        'High',
        'High',
        'No',
        ' Strong arm ',
        ' Inhaler in bag ',
      ],
      [
        'Devon Brooks',
        'None',
        '3',
        '3',
        '3',
        '3',
        '3',
        '3',
        '3',
        '3',
        '',
        '',
        '',
        'Cannot Catch',
        'Medium',
        'Medium',
        'New to AAA',
        'Moved up from AA',
        '',
      ],
      [
        'Quinn Alvarez',
        'Tue',
        '4',
        '4',
        '3',
        '4',
        '4',
        '3',
        '4',
        '4',
        'Cannot Pitch',
        'N/A',
        '-',
        'No',
        'High',
        'Medium',
        'No',
        '',
        '',
      ],
      [
        'Morgan Patel',
        'TBD',
        '3.5',
        '4',
        '3',
        '3',
        '3',
        '3',
        '4',
        '3',
        'Can Pitch, But Did Not Pitch',
        '3',
        '4',
        'Catcher',
        '',
        '',
        'No',
        '',
        '',
      ],
    ];

    const result = parsePriorEvalSheet(rows, { generateId: makeSequentialIdGen('p') });
    expect(result.warnings).toEqual([]);
    expect(result.players).toHaveLength(4);

    const [alex, devon, quinn, morgan] = result.players;
    expect(alex.name).toBe('Alex Mercer');
    expect(alex.unavailableDays).toEqual(['MON', 'WED']);
    expect(alex.powerH).toBe(4);
    expect(alex.contactH).toBe(5);
    expect(alex.powerT).toBe(4);
    expect(alex.aggrB).toBe(4);
    expect(alex.pitcherStatus).toBe('Pitched');
    expect(alex.speedP).toBe(4);
    expect(alex.strikesP).toBe(3);
    expect(alex.isCatcher).toBe(true);
    expect(alex.newToDivision).toBe(false);
    expect(alex.notes).toBe('Strong arm');
    expect(alex.specialNeeds).toBe('Inhaler in bag');

    // Unrated pitching stays null and pitcherStatus stays "" (never defaulted to "No" or 1)
    expect(devon.pitcherStatus).toBe('');
    expect(devon.speedP).toBeNull();
    expect(devon.strikesP).toBeNull();
    expect(devon.isCatcher).toBe(false);
    expect(devon.newToDivision).toBe(true);

    // "Cannot Pitch" keeps unrated speed/strikes as null (scoring.ts resolves to 1)
    expect(quinn.pitcherStatus).toBe('Cannot Pitch');
    expect(quinn.speedP).toBeNull();
    expect(quinn.strikesP).toBeNull();

    // "Can Pitch, But Did Not Pitch" retains rated pitching scores
    expect(morgan.pitcherStatus).toBe('Can Pitch, But Did Not Pitch');
    expect(morgan.speedP).toBe(3);
    expect(morgan.strikesP).toBe(4);
    expect(morgan.isCatcher).toBe(true);

    // End-to-end check with scoring engine: Devon flags needsPitchingEval without NaN
    const scored = scorePool(result.players, SCORING_PROFILES.aaa, 4);
    const devonScored = scored.players.find((p) => p.id === devon.id)!;
    const quinnScored = scored.players.find((p) => p.id === quinn.id)!;
    expect(devonScored.needsPitchingEval).toBe(true);
    expect(devonScored.rawOverall).not.toBeNull();
    expect(Number.isFinite(devonScored.normalizedScore)).toBe(true);
    expect(quinnScored.needsPitchingEval).toBe(false);
  });

  it('parses 3-row headers (title banner + category row + sub-headers) and carries down blank Col 0/1 team cells', () => {
    const rows = [
      ['Spring 2026 AAA End-of-Season Evaluations', '', '', '', '', '', '', '', '', '', '', ''],
      ['Team', 'Coach', '', '', 'Hitting', '', 'Fielding', '', 'Throwing', '', 'Baserunning', ''],
      ['', '', 'Player Name', 'Unavailable', 'Power', 'Contact', 'Infield', 'Outfield', 'Accuracy', 'Power', 'Speed', 'Aggresiveness'],
      ['Blue Jays', 'Coach A', 'Sam Parker', 'Fri', '4', '4', '3', '3', '3', '4', '4', '3'],
      ['', '', 'Riley Parker', 'None', '3', '4', '3', '3', '3', '3', '3', '3'],
      ['', '', 'Avery Chen', 'Thu', '5', '4', '4', '4', '4', '4', '5', '4'],
      ['Cardinals', 'Coach B', 'Noah Morales', 'Mon', '4', '3', '4', '4', '4', '3', '4', '4'],
      ['', '', 'Mia Santos', 'None', '3', '3', '3', '3', '3', '3', '3', '3'],
    ];

    const result = parsePriorEvalSheet(rows, { generateId: makeSequentialIdGen('p') });
    expect(result.warnings).toEqual([]);
    expect(result.players.map((p) => p.name)).toEqual([
      'Sam Parker',
      'Riley Parker',
      'Avery Chen',
      'Noah Morales',
      'Mia Santos',
    ]);
    expect(result.rowMeta.map((m) => m.priorTeam)).toEqual([
      'Blue Jays',
      'Blue Jays',
      'Blue Jays',
      'Cardinals',
      'Cardinals',
    ]);
  });

  it('parses 3-row vertically merged headers where Team and Player Name sit on row 0', () => {
    const rows = [
      ['Team', 'Player Name', 'Offense', '', 'Defense', ''],
      ['', '', 'Hitting', '', 'Fielding', ''],
      ['', '', 'Power', 'Contact', 'Infield', 'Outfield'],
      ['Tigers', 'Casey Doyle', '4', '5', '4', '4'],
      ['', 'Jamie Lin', '3', '3', '4', '3'],
    ];

    const result = parsePriorEvalSheet(rows, { generateId: makeSequentialIdGen('p') });
    expect(result.players).toHaveLength(2);
    expect(result.players[0].powerH).toBe(4);
    expect(result.players[0].contactH).toBe(5);
    expect(result.players[0].infieldF).toBe(4);
    expect(result.players[0].outfieldF).toBe(4);
    expect(result.rowMeta.map((m) => m.priorTeam)).toEqual(['Tigers', 'Tigers']);
  });

  it('parses 1-row flat sheets with duplicate bare Power and Speed columns cleanly', () => {
    const csv = [
      'Player Name,Unavailable,Power,Contact,Infield,Outfield,Accuracy,Power,Speed,Aggresiveness,Pitcher,Speed,Strikes,Catcher',
      'Logan Grant,Wed,5,4,4,3,4,2,5,4,Pitched,3,4,No',
    ].join('\n');

    const result = parsePriorEvalSheet(csv, { generateId: makeSequentialIdGen('p') });
    expect(result.warnings).toEqual([]);
    expect(result.players).toHaveLength(1);
    const p = result.players[0];
    expect(p.powerH).toBe(5);
    expect(p.powerT).toBe(2);
    expect(p.speedB).toBe(5);
    expect(p.speedP).toBe(3);
    expect(p.strikesP).toBe(4);
  });

  it('detects trailing `*` siblings, strips `*` from names, groups by last name, and warns on orphan `*`', () => {
    const csv = [
      'Player Name,Power H,Contact H,Pitcher,Speed P,Strikes P',
      'Alex Rivera*,4,4,Pitched,4,4',
      'Sam Rivera *,3,3,Cannot Pitch,,',
      'Jordan Lee Jr.*,5,4,Pitched,5,4',
      'Taylor Lee*,4,3,Cannot Pitch,,',
      'Jamie Lee**,3,3,Cannot Pitch,,',
      'Solo Foster*,4,4,Pitched,3,3',
      'Regular Foster,3,3,Cannot Pitch,,',
    ].join('\n');

    const result = parsePriorEvalSheet(csv, { generateId: makeSequentialIdGen('id') });
    const byName = new Map(result.players.map((p) => [p.name, p]));

    // Asterisks stripped from stored names
    expect(byName.has('Alex Rivera')).toBe(true);
    expect(byName.has('Sam Rivera')).toBe(true);
    expect(byName.has('Jordan Lee Jr.')).toBe(true);
    expect(byName.has('Taylor Lee')).toBe(true);
    expect(byName.has('Jamie Lee')).toBe(true);
    expect(byName.has('Solo Foster')).toBe(true);

    // Twins share one siblingGroupId
    const riveraGroup = byName.get('Alex Rivera')!.siblingGroupId;
    expect(riveraGroup).toBeTruthy();
    expect(byName.get('Sam Rivera')!.siblingGroupId).toBe(riveraGroup);

    // Triplets (including Jr. suffix) share a distinct siblingGroupId
    const leeGroup = byName.get('Jordan Lee Jr.')!.siblingGroupId;
    expect(leeGroup).toBeTruthy();
    expect(leeGroup).not.toBe(riveraGroup);
    expect(byName.get('Taylor Lee')!.siblingGroupId).toBe(leeGroup);
    expect(byName.get('Jamie Lee')!.siblingGroupId).toBe(leeGroup);
    expect(result.siblingGroups[leeGroup!]).toHaveLength(3);

    // Unmatched single `*` emits a warning and does not attach to unmarked same-last-name player
    expect(byName.get('Solo Foster')!.siblingGroupId).toBeUndefined();
    expect(byName.get('Regular Foster')!.siblingGroupId).toBeUndefined();
    expect(result.warnings.some((w) => w.includes('Solo Foster'))).toBe(true);
    // All `*`-inferred sibling groups (both 2-player and 3+-player) are surfaced for preview confirmation
    expect(result.warnings.some((w) => w.includes('2 players with last name "rivera"'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('3 players with last name "lee"'))).toBe(true);
  });

  it('handles explicit Sibling column boolean flags (Yes/Y/No) without merging unrelated families', () => {
    // Repro: unrelated families flagged with Yes / Y must never be merged into one group
    const unrelatedCsv = [
      'Player Name,Sibling,Hitting Power,Fielding Infield',
      'Ann Alpha,Yes,3,3',
      'Bob Beta,Yes,4,4',
      'Dan Delta,Y,5,5',
    ].join('\n');

    const unrelated = parsePriorEvalSheet(unrelatedCsv, { generateId: makeSequentialIdGen('id') });
    expect(unrelated.siblingGroups).toEqual({});
    expect(unrelated.players.every((p) => p.siblingGroupId === undefined)).toBe(true);
    expect(unrelated.warnings).toHaveLength(3);
    expect(unrelated.warnings.some((w) => w.includes('Ann Alpha'))).toBe(true);
    expect(unrelated.warnings.some((w) => w.includes('Bob Beta'))).toBe(true);
    expect(unrelated.warnings.some((w) => w.includes('Dan Delta'))).toBe(true);

    // Yes/Y flags with actual same-last-name siblings group by last name with a verification warning,
    // while negative values ("No", "0") are ignored and never grouped together.
    const mixedCsv = [
      'Player Name,Sibling,Hitting Power,Fielding Infield',
      'Ann Alpha,Yes,3,3',
      'Sam Alpha,Y,4,4',
      'Bob Beta,No,4,4',
      'Cara Gamma,No,3,3',
      'Eve Delta,0,4,3',
    ].join('\n');

    const mixed = parsePriorEvalSheet(mixedCsv, { generateId: makeSequentialIdGen('id') });
    const byName = new Map(mixed.players.map((p) => [p.name, p]));
    const alphaGroup = byName.get('Ann Alpha')!.siblingGroupId;
    expect(alphaGroup).toBeTruthy();
    expect(byName.get('Sam Alpha')!.siblingGroupId).toBe(alphaGroup);
    expect(byName.get('Bob Beta')!.siblingGroupId).toBeUndefined();
    expect(byName.get('Cara Gamma')!.siblingGroupId).toBeUndefined();
    expect(byName.get('Eve Delta')!.siblingGroupId).toBeUndefined();
    expect(Object.keys(mixed.siblingGroups)).toEqual([alphaGroup!]);
    expect(mixed.warnings).toHaveLength(1);
    expect(mixed.warnings[0]).toContain('2 players with last name "alpha"');
    expect(mixed.warnings[0]).toContain('verify they are one family');
  });

  it('groups explicit Sibling Group family keys, warns on mismatched last names and singletons, and supports numeric group IDs', () => {
    const csv = [
      'Player Name,Sibling Group,Hitting Power,Fielding Infield',
      'Alex Rivera,Fam1,4,4',
      'Sam Rivera,Fam1,3,3',
      'Pat Morgan,Fam2,4,3',
      'Casey Diaz,Fam2,3,4',
      'Solo Kid,Fam3,5,4',
    ].join('\n');

    const result = parsePriorEvalSheet(csv, { generateId: makeSequentialIdGen('id') });
    const byName = new Map(result.players.map((p) => [p.name, p]));

    const fam1 = byName.get('Alex Rivera')!.siblingGroupId;
    expect(fam1).toBeTruthy();
    expect(byName.get('Sam Rivera')!.siblingGroupId).toBe(fam1);

    const fam2 = byName.get('Pat Morgan')!.siblingGroupId;
    expect(fam2).toBeTruthy();
    expect(fam2).not.toBe(fam1);
    expect(byName.get('Casey Diaz')!.siblingGroupId).toBe(fam2);

    expect(byName.get('Solo Kid')!.siblingGroupId).toBeUndefined();
    // Same-last-name explicit group needs no mismatch warning; mismatched-last-name group & singleton do
    expect(result.warnings).toHaveLength(2);
    expect(
      result.warnings.some((w) => w.includes('different last names') && w.includes('Pat Morgan') && w.includes('Casey Diaz')),
    ).toBe(true);
    expect(result.warnings.some((w) => w.includes('Solo Kid') && w.includes('only 1 player'))).toBe(true);

    // Numeric group IDs (1 and 2) stay distinct explicit groups rather than boolean flags
    const numericCsv = [
      'Player Name,Sibling Group,Hitting Power',
      'Kid One,1,4',
      'Kid Two,1,3',
      'Kid Three,2,5',
      'Kid Four,2,4',
    ].join('\n');
    const numeric = parsePriorEvalSheet(numericCsv, { generateId: makeSequentialIdGen('n') });
    expect(Object.keys(numeric.siblingGroups)).toHaveLength(2);
    expect(numeric.players[0].siblingGroupId).toBe(numeric.players[1].siblingGroupId);
    expect(numeric.players[2].siblingGroupId).toBe(numeric.players[3].siblingGroupId);
    expect(numeric.players[0].siblingGroupId).not.toBe(numeric.players[2].siblingGroupId);
  });

  it('does not mistake an unrated first data row whose notes/catcher contain header words for a sub-header row', () => {
    const csv = [
      'Team,Player Name,Hitting Power,Hitting Contact,Fielding Infield,Baserunning Speed,Pitcher,Catcher,Notes',
      'Cubs,New Kid,,,,,,Catcher,"good speed, some power"',
      'Cubs,Rated Kid,3,4,3,2,Pitched,No,ok',
    ].join('\n');

    const result = parsePriorEvalSheet(csv, { generateId: makeSequentialIdGen('p') });
    expect(result.warnings).toEqual([]);
    expect(result.players.map((p) => p.name)).toEqual(['New Kid', 'Rated Kid']);
    expect(result.players[0].isCatcher).toBe(true);
    expect(result.players[0].notes).toBe('good speed, some power');
    expect(result.players[0].powerH).toBeNull();
    expect(result.players[1].powerH).toBe(3);
  });

  it('dedupes repeated player names and warns with both row numbers', () => {
    const csv = [
      'Player Name,Power H,Contact H',
      'Ann Lee,4,4',
      'Jordan Kim,3,3',
      '  ann  lee ,5,5',
    ].join('\n');

    const result = parsePriorEvalSheet(csv, { generateId: makeSequentialIdGen('p') });
    expect(result.players.map((p) => p.name)).toEqual(['Ann Lee', 'Jordan Kim']);
    expect(result.skippedRowCount).toBe(1);
    expect(result.warnings.some((w) => w.includes('Row 4') && w.includes('row 2'))).toBe(true);
  });

  it('preserves existing UUIDs on re-import and warns on out-of-range rating cells', () => {
    const csv = [
      'Player Name,Power H,Contact H',
      'Alex Mercer,4,7',
      'New Kid,0,bad',
    ].join('\n');

    const result = parsePriorEvalSheet(csv, {
      existingPlayers: [{ id: 'existing-uuid-alex', name: 'Alex Mercer' }],
      generateId: makeSequentialIdGen('new'),
    });

    expect(result.players[0].id).toBe('existing-uuid-alex');
    expect(result.players[0].powerH).toBe(4);
    expect(result.players[0].contactH).toBeNull();
    expect(result.players[1].powerH).toBeNull();
    expect(result.players[1].contactH).toBeNull();
    expect(result.warnings).toHaveLength(2);
  });

  it('warns loudly and names unrecognized sub-header cells when header fallback leaves no skill ratings mapped', () => {
    const rows = [
      [
        'Player Name',
        'Unavailable',
        'Hitting',
        '',
        'Fielding',
        '',
        'Throwing',
        '',
        'Baserunning',
        '',
        'Pitching',
        '',
        '',
        'Catching',
      ],
      [
        '',
        '',
        'Power',
        'Contact',
        'Infield',
        'Outfield',
        'Accuracy',
        'Power',
        'Speed',
        'Aggressiveness',
        'Pitches?',
        'Speed',
        'Strikes',
        'Catcher',
      ],
      [
        'Sam Test',
        '',
        '3',
        '4',
        '3',
        '2',
        '4',
        '3',
        '3',
        '4',
        'Can Pitch',
        '3',
        '2',
        'Yes',
      ],
    ];

    const result = parsePriorEvalSheet(rows, { generateId: makeSequentialIdGen('p') });
    expect(result.players).toHaveLength(1);
    expect(result.players[0].powerH).toBeNull();
    expect(
      result.warnings.some(
        (w) => w.includes('No skill ratings were found. Check the header rows.') && w.includes('"Pitches?"'),
      ),
    ).toBe(true);

    // Also warns on a single-row sheet where no skill columns were mapped at all
    const unmappedCsv = ['Player Name,Foo,Bar', 'Sam Test,3,4'].join('\n');
    const unmapped = parsePriorEvalSheet(unmappedCsv, { generateId: makeSequentialIdGen('p') });
    expect(unmapped.players).toHaveLength(1);
    expect(
      unmapped.warnings.some((w) => w.includes('No skill ratings were found. Check the header rows.')),
    ).toBe(true);
  });
});

describe('parseEnrollmentCsv (in-browser PII stripping)', () => {
  it('maps all 4 division names accurately and checks AAA before AA', () => {
    expect(mapDivisionName('Spring 2027 - AAA Baseball')).toBe('aaa');
    expect(mapDivisionName('AA Minors')).toBe('aa');
    expect(mapDivisionName('Majors 12U')).toBe('majors');
    expect(mapDivisionName('Pony 14U')).toBe('pony');
    expect(mapDivisionName('T-Ball 6U')).toBeNull();
  });

  it("maps the league's spelled-out division names", () => {
    expect(mapDivisionName('Double A (Ages 7-8 by May 1, 2027)')).toBe('aa');
    expect(mapDivisionName('Double A( Double A (Ages 7-8 by May 1, 2027)')).toBe('aa');
    expect(mapDivisionName('Triple A (Ages 9-10 by May 1, 2027)')).toBe('aaa');
    expect(mapDivisionName('Triple-A')).toBe('aaa');
    expect(mapDivisionName('Majors (Ages 11-12 by May 1, 2027)')).toBe('majors');
    expect(mapDivisionName('Pony (Ages 13-14 by May 1, 2027)')).toBe('pony');
  });

  it('strips all family PII (address, phone, parent email/name, payment, waivers, full DOB) and keeps only safe fields', () => {
    const syntheticEnrollmentCsv = [
      [
        'Order ID',
        'Order Status',
        'Division Name',
        'Player First Name',
        'Player Last Name',
        'Player Birth Date',
        'Street Address',
        'City',
        'State',
        'Postal Code',
        'Home Phone',
        'Cell Phone',
        'Parent 1 First Name',
        'Parent 1 Last Name',
        'Parent 1 Email',
        'Parent 2 Email',
        'Order Total',
        'Amount Paid',
        'Waiver Signed',
        'Medical Release Signature',
        'Unavailable Days',
        'Play Up Request',
        'Eval Date',
        'New to Division',
        'Special Needs',
      ].join(','),
      [
        'ORD-99812',
        'Paid',
        'Spring 2027 - AAA',
        'Alex',
        'Mercer',
        '04/17/2017',
        '"742 Evergreen Terrace"',
        'Springfield',
        'PA',
        '15217',
        '555-0101',
        '555-0199',
        'Pat',
        'Mercer',
        'pat.mercer.private@example.com',
        'sam.mercer.private@example.com',
        '$185.00',
        '$185.00',
        'Signed by Pat Mercer',
        'PAT_MERCER_SIG_2027',
        'Tue/Thu',
        'Yes',
        '2027-03-06',
        'Yes',
        'Peanut allergy',
      ].join(','),
      [
        'ORD-99813',
        'Cancelled',
        'Spring 2027 - AAA',
        'Dropped',
        'Player',
        '08/22/2017',
        '100 Main St',
        'Springfield',
        'PA',
        '15218',
        '555-0102',
        '555-0188',
        'Chris',
        'Dropped',
        'chris.dropped@example.com',
        '',
        '$185.00',
        '$0.00',
        'Yes',
        'SIG',
        'None',
        'No',
        '2027-03-06',
        'No',
        '',
      ].join(','),
      [
        'ORD-99814',
        'Active',
        'T-Ball 6U',
        'Tiny',
        'Slugger',
        '05/01/2021',
        '200 Oak Ave',
        'Springfield',
        'PA',
        '15217',
        '555-0103',
        '555-0177',
        'Lee',
        'Slugger',
        'lee.slugger@example.com',
        '',
        '$95.00',
        '$95.00',
        'Yes',
        'SIG',
        'None',
        'No',
        '',
        'Yes',
        '',
      ].join(','),
      [
        'ORD-99815',
        'Completed',
        'AA Baseball',
        'Jordan',
        'Rivera',
        '2018-11-03',
        '300 Elm Rd',
        'Springfield',
        'PA',
        '15217',
        '555-0104',
        '555-0166',
        'Dana',
        'Rivera',
        'dana.rivera@example.com',
        '',
        '$165.00',
        '$165.00',
        'Yes',
        'DANA_SIG',
        'None',
        'No',
        '2027-03-07',
        'No',
        '',
      ].join(','),
    ].join('\n');

    const result = parseEnrollmentCsv(syntheticEnrollmentCsv);

    expect(result.records).toHaveLength(2);
    expect(result.byDivision.aaa).toHaveLength(1);
    expect(result.byDivision.aa).toHaveLength(1);
    expect(result.skippedInactiveCount).toBe(1);
    expect(result.skippedOtherDivisionCount).toBe(1);

    const alex = result.byDivision.aaa[0];
    expect(alex).toEqual({
      name: 'Alex Mercer',
      division: 'aaa',
      birthYear: 2017,
      unavailableDays: ['TUE', 'THU'],
      availabilityRaw: 'Tue/Thu',
      isPlayUpRequest: true,
      evalDate: '2027-03-06',
      newToDivision: true,
      specialNeeds: 'Peanut allergy',
      // Parent emails survive only as one-way keys, in memory, for Check siblings (M).
      familyKeys: [expect.stringMatching(/^f[0-9a-z]+$/), expect.stringMatching(/^f[0-9a-z]+$/)],
    });

    // Full serialized output must contain ZERO synthetic family PII values!
    const serialized = JSON.stringify(result);
    const forbiddenPiiValues = [
      'ORD-99812',
      '742 Evergreen Terrace',
      'Springfield',
      '15217',
      '555-0101',
      '555-0199',
      'pat.mercer.private@example.com',
      'sam.mercer.private@example.com',
      '$185.00',
      'Signed by Pat Mercer',
      'PAT_MERCER_SIG_2027',
      '04/17/2017',
      '04/17',
      '2018-11-03',
      '11-03',
      'dana.rivera@example.com',
    ];
    for (const secret of forbiddenPiiValues) {
      expect(serialized).not.toContain(secret);
    }

    // Stripped columns audit includes every family PII header plus full DOB
    expect(result.strippedColumns).toEqual(
      expect.arrayContaining([
        'Order ID',
        'Player Birth Date',
        'Street Address',
        'City',
        'Postal Code',
        'Home Phone',
        'Cell Phone',
        'Parent 1 Email',
        'Parent 2 Email',
        'Order Total',
        'Amount Paid',
        'Waiver Signed',
        'Medical Release Signature',
      ]),
    );

    // Converting to v2 Player docs leaves all skills null (unscored)
    const players = enrollmentRecordsToPlayers(result.byDivision.aaa, {
      generateId: makeSequentialIdGen('enr'),
    });
    expect(players).toHaveLength(1);
    expect(players[0].id).toBe('enr-1');
    expect(players[0].powerH).toBeNull();
    expect(players[0].speedP).toBeNull();
    expect(players[0].pitcherStatus).toBe('');
    expect(players[0].specialNeeds).toBe('Peanut allergy');
  });

  it('prefers the real Special Needs column over an earlier Allergies or Medical Conditions column', () => {
    const result = parseEnrollmentCsv(
      'Player First Name,Player Last Name,Division Name,Allergies,Medical Conditions,Special Needs,Order Status\n' +
        'Al,Bee,AAA,Peanuts,Asthma,Needs extra breaks,Active\n',
    );
    expect(result.records[0].specialNeeds).toBe('Needs extra breaks');
    expect(result.strippedColumns).toEqual(expect.arrayContaining(['Allergies', 'Medical Conditions']));
    expect(result.strippedColumns).not.toContain('Special Needs');

    // With no Special Needs column, an allergy column is still used as the fallback.
    const fallback = parseEnrollmentCsv('Player First Name,Player Last Name,Division Name,Allergies,Order Status\nAl,Bee,AAA,Peanuts,Active\n');
    expect(fallback.records[0].specialNeeds).toBe('Peanuts');
  });

  it('supports optional single-division filtering', () => {
    const csv = [
      'Division Name,Player First Name,Player Last Name',
      'AA,One,Player',
      'AAA,Two,Player',
      'Majors,Three,Player',
    ].join('\n');

    const result = parseEnrollmentCsv(csv, { division: 'aaa' });
    expect(result.records.map((r) => r.name)).toEqual(['Two Player']);
    expect(result.skippedOtherDivisionCount).toBe(2);
  });

  it('dedupes duplicate active enrollment rows with both row numbers and never treats blank Returning Player as newToDivision', () => {
    const csv = [
      'Player First Name,Player Last Name,Division Name,Order Status,Returning Player,Player Birth Date',
      'Ann,Lee,AAA,Paid,,05/12/16',
      'Ann,Lee,AAA,Paid,Yes,2016-05-12',
      'Sam,Chen,AAA,Paid,No,2017-03-01',
      'Sam,Chen,AAA,Paid,Yes,2016-09-10',
    ].join('\n');

    const result = parseEnrollmentCsv(csv);
    // Ann Lee duplicate active row is skipped (even though row 2 lacked birthYear and row 3 had 2016)
    // Two distinct Sam Chens with different known birthYears (2017 vs 2016) are both kept
    expect(result.records.map((r) => `${r.name}:${r.birthYear ?? 'none'}`)).toEqual([
      'Ann Lee:none',
      'Sam Chen:2017',
      'Sam Chen:2016',
    ]);
    expect(result.skippedDuplicateCount).toBe(1);

    // Blank Returning Player stays newToDivision: false (with a warning), explicit No -> true, Yes -> false
    expect(result.records[0].newToDivision).toBe(false);
    expect(result.records[1].newToDivision).toBe(true);
    expect(result.records[2].newToDivision).toBe(false);

    expect(result.warnings.some((w) => w.includes('Row 3') && w.includes('row 2') && w.includes('Ann Lee'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('blank Returning Player'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('could not extract a 4-digit birth year'))).toBe(true);
    // Unparseable DOB warning must never leak the raw DOB text
    expect(JSON.stringify(result)).not.toContain('05/12/16');
  });
});

describe('parseTeamsCoachesSheet: one row per team, coaches side by side (league sheet)', () => {
  // Synthetic coaches only; the layout matches the league's sheet (two header rows, phones).
  const grid = [
    ['Head Coach', '', '', '', 'Co-Coach', '', '', '', 'PRACTICE DAY'],
    ['First Name', 'Last Name', 'Email Address', 'Cellphone', 'First Name', 'Last Name', 'Email Address', 'Cellphone', 'Practice Day'],
    ['Avery', 'Testcoach', 'Avery.Testcoach@Example.com', '555-0100', 'Blake ', 'Sample', 'blake.sample@example.com', '555-0101', 'Thursday'],
    ['Casey', 'Example', 'casey@example.com', '555-0102', '', '', '', '', 'Tuesday'],
    ['', '', '', '', '', '', '', '', ''],
    ['Drew', 'Placeholder', 'drew@example.com', '555-0103', 'Emery', 'Nomail', '', '555-0104', 'Funday'],
  ];

  it('numbers teams by row, keeps head and co-coach, and never reads phone numbers', () => {
    const result = parseTeamsCoachesSheet(grid, { generateId: makeSequentialIdGen('team'), existingTeams: [{ id: 'kept-1', slotIndex: 1 }] });
    expect(result.teams.map((t) => [t.id, t.slotIndex, t.practiceDay])).toEqual([
      ['kept-1', 1, 'THU'],
      ['team-1', 2, 'TUE'],
      ['team-2', 3, 'MON'],
    ]);
    expect(result.teams[0].coaches).toEqual([
      { firstName: 'Avery', lastName: 'Testcoach', email: 'avery.testcoach@example.com' },
      { firstName: 'Blake', lastName: 'Sample', email: 'blake.sample@example.com' },
    ]);
    expect(result.teams[1].coaches).toHaveLength(1); // no co-coach is fine
    expect(result.coachCount).toBe(4);
    expect(result.practiceDayCount).toBe(2);
    expect(JSON.stringify(result.teams)).not.toContain('555-');
    expect(result.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('"Emery Nomail" on Team 3 is missing an email'),
        expect.stringContaining('unrecognized practice day "Funday" for Team 3'),
      ]),
    );
  });

  it('is not fooled by a title row that mentions teams and coaches', () => {
    const titled = [['AAA Teams & Coaches', '', '', '', '', '', '', '', 'Team Practice Day'], ...grid];
    const result = parseTeamsCoachesSheet(titled, { generateId: makeSequentialIdGen('team') });
    expect(result.teams.map((t) => [t.slotIndex, t.practiceDay])).toEqual([
      [1, 'THU'],
      [2, 'TUE'],
      [3, 'MON'],
    ]);
    expect(result.warnings.some((w) => /Team #/.test(w))).toBe(false);
  });

  it('reads the practice day when PRACTICE DAY is merged down across both header rows', () => {
    const merged = grid.map((row, i) => (i === 1 ? [...row.slice(0, 8), ''] : row));
    const result = parseTeamsCoachesSheet(merged, { generateId: makeSequentialIdGen('team') });
    expect(result.teams.map((t) => t.practiceDay)).toEqual(['THU', 'TUE', 'MON']);
    expect(result.practiceDayCount).toBe(2);
  });

  it('still uses the Team # layout when a Team # column is present next to First Name / Email', () => {
    const csv = ['Team #,Practice day,First Name,Last Name,Email', '2,Wed,Avery,Testcoach,avery@example.com'].join('\n');
    const result = parseTeamsCoachesSheet(csv, { generateId: makeSequentialIdGen('team') });
    expect(result.teams.map((t) => [t.slotIndex, t.practiceDay])).toEqual([[2, 'WED']]);
  });
});

describe('parseTeamsCoachesSheet (D17)', () => {
  it('groups one-row-per-coach into Team[] with normalized practice days, lowercase emails, and summary counts', () => {
    const csv = [
      'Team #,Practice day,Coach first name,Coach last name,Coach email',
      '1,Fri,Priya,Subramanian,Priya.Subramanian@Example.com',
      '1,Fri,Dan,Jones,dan.jones@example.com',
      '2,Mon,Luis,Rivera,luis.rivera@example.com',
      ',,Mei,Chen,mei.chen@example.com',
      'Team 3,Tuesday,Sam,Lee,sam.lee@example.com',
      '3,,Ada,Okafor,ada.okafor@example.com',
      '4,Wed,Raj,Patel,raj.patel@example.com',
    ].join('\n');

    const result = parseTeamsCoachesSheet(csv, { generateId: makeSequentialIdGen('team') });
    expect(result.warnings).toEqual([]);
    expect(result.teams).toHaveLength(4);
    expect(result.coachCount).toBe(7);
    expect(result.practiceDayCount).toBe(4);

    expect(result.teams[0]).toEqual({
      id: 'team-1',
      slotIndex: 1,
      practiceDay: 'FRI',
      coaches: [
        { firstName: 'Priya', lastName: 'Subramanian', email: 'priya.subramanian@example.com' },
        { firstName: 'Dan', lastName: 'Jones', email: 'dan.jones@example.com' },
      ],
    });
    expect(result.teams[1].practiceDay).toBe('MON');
    expect(result.teams[1].coaches).toHaveLength(2);
    expect(result.teams[2].slotIndex).toBe(3);
    expect(result.teams[2].practiceDay).toBe('TUE');
    expect(result.teams[2].coaches).toHaveLength(2);
  });

  it('warns on conflicting practice days, missing practice day, missing/invalid emails, same-team duplicates, and cross-team coach emails', () => {
    const csv = [
      'Team #,Practice day,Coach first name,Coach last name,Coach email',
      '2,Mon,Luis,Rivera,luis@example.com',
      '2,Wed,Mei,Chen,mei@example.com',
      '2,Mon,Luis,Rivera,LUIS@EXAMPLE.COM',
      '1,,Raj,Patel,not-an-email',
      '3,Thu,Mei,Chen,mei@example.com',
      '4,Tue,Pat,Smith,',
    ].join('\n');

    const result = parseTeamsCoachesSheet(csv, {
      existingTeams: [{ id: 'keep-team-2', slotIndex: 2 }],
      generateId: makeSequentialIdGen('t'),
    });

    // Sorted by slotIndex (1, 2, 3, 4) and preserves existing UUID for slot 2
    expect(result.teams.map((t) => t.slotIndex)).toEqual([1, 2, 3, 4]);
    expect(result.teams[0].coaches).toEqual([]); // invalid email skipped
    expect(result.teams[1].id).toBe('keep-team-2');
    expect(result.teams[1].practiceDay).toBe('MON');
    expect(result.teams[1].coaches).toHaveLength(2); // duplicate skipped
    expect(result.teams[2].coaches).toHaveLength(0); // cross-team duplicate kept on Team 2 only
    expect(result.teams[3].coaches).toEqual([]); // missing email skipped
    expect(result.coachCount).toBe(2);
    expect(result.practiceDayCount).toBe(3); // teams 2, 3, 4 have practice days; team 1 had none
    expect(result.warnings.some((w) => w.includes('conflicting practice day'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('duplicate coach'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('invalid coach email'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('missing an email'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('no practice day'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('both Team 2 and Team 3'))).toBe(true);
  });
});

describe('parsePriorEvalSheet: headers with answer hints (AAA Fall 2026 layout, synthetic rows)', () => {
  const rows = [
    ['', 'Player Name', 'Hitting (1-5)', '', 'Fielding (1-5)', '', 'Throwing (1-5)', '', 'Baserunning (1-5)', '', 'Pitching (1-5)', '', '', 'Catching (yes/no)', 'Game IQ & Intangibles (high, medium, low)', '', 'Potential field position (IF, OF, Both)', 'Potential draft pick (Top 3, Middle 3, Bottom 3)', 'Notes'],
    ['', '', 'Power', 'Contact', 'Infield', 'Outfield', 'Accuracy', 'Power', 'Speed', 'Aggresiveness', 'Pitcher (Yes, No)', 'Speed', 'Strikes ', 'Catcher', 'Awareness/ Coachability', 'Maturity', '', '', ''],
    ['Coach A/Coach B', 'Test Kid', '5', '4', '3', '2', '1', '2', '3', '4', 'Pitched ', '5', '4', 'Yes', 'High', 'Medium', 'Both IF & OF', 'Top 3 rounds', 'Synthetic note.'],
    ['', 'Other Kid', '1', '2', '3', '3', '2', '2', '2', '2', 'Cannot Pitch', '', '', 'No', 'Low', 'High', 'Both IF & OF', 'Bottom 3 rounds', ''],
  ];

  it('reads every rating, ignoring "(1-5)" / "(Yes, No)" hints and "Awareness/ Coachability"', () => {
    const r = parsePriorEvalSheet(rows);
    expect(r.warnings).toEqual([]);
    expect(r.players).toHaveLength(2);
    const [a, b] = r.players;
    expect(a).toMatchObject({
      name: 'Test Kid',
      powerH: 5, contactH: 4, infieldF: 3, outfieldF: 2, accuracyT: 1, powerT: 2, speedB: 3, aggrB: 4,
      pitcherStatus: 'Pitched', speedP: 5, strikesP: 4, isCatcher: true,
      awareness: 'High', maturity: 'Medium',
      potentialFieldPosition: 'Both IF & OF', potentialDraftPick: 'Top 3 rounds', notes: 'Synthetic note.',
    });
    expect(b).toMatchObject({ name: 'Other Kid', powerH: 1, pitcherStatus: 'Cannot Pitch', speedP: null, strikesP: null, isCatcher: false });
  });

  it('keeps one-letter tags like "Power (H)" / "Power (T)" distinct', () => {
    const r = parsePriorEvalSheet([
      ['Player Name', 'Power (H)', 'Contact', 'Power (T)', 'Accuracy'],
      ['Test Kid', '5', '4', '2', '3'],
    ]);
    expect(r.players[0]).toMatchObject({ powerH: 5, contactH: 4, powerT: 2, accuracyT: 3 });
  });
});
