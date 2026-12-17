import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import {
  computeAdjustmentBetweenNeighbors,
  computeAdjustmentForTargetRound,
  DIVISION_LABELS,
  draftPool,
  ENROLLMENT_SOURCE,
  enrollmentLoaded,
  formatDays,
  isNewToDivision,
  mergeNameCheck,
  mergeSeasonEvals,
  seasonOrder,
  nameChecks as findNameChecks,
  parseEnrollmentCsv,
  parsePriorEvalSheet,
  planEnrollment,
  planNotSiblings,
  planSiblingLink,
  siblingCandidates,
  evalSheetSlots,
  evalSourceShort,
  seasonId as makeSeasonId,
  profileFor,
  scorePool,
  type BoardEntry,
  type EnrollmentRecord,
  type NameCheck,
  type Player,
  type Rating,
  type RoundSuggestion,
  type ScoredPlayer,
  type UploadRecord,
} from '../../core';
import { useAppHooks } from '../../state';
import { formatDateTime, S5_BRAND } from '../s5Tokens';
import { PlayerEditModal } from './PlayerEditModal';
import { detailsSearchMatcher } from './detailsSearch';
import { MostFlaggedInbox, SuggestRoundModal } from './SuggestionsDrawer';
import { LinkSiblingsDialog, SiblingCheckDialog } from './SiblingsDialogs';

/** Reads an uploaded .csv/.xlsx into rows (the entry point supplies the `data` layer's reader). */
export type ReadSpreadsheet = (file: File) => Promise<string[][]>;

/** A parsed prior-season eval sheet waiting for the commissioner to pick its season and apply it. */
interface EvalImportPreview {
  players: Player[];
  warnings: string[];
  fileName: string;
  /** Which eval sheet this is; '' until the commissioner picks one (no default, so it can't be mislabeled). */
  seasonId: string;
}

/** A parsed enrollment waiting for the commissioner to apply it. */
interface EnrollmentPreview {
  /** This division's rows; the plan is worked out against the live players (never a stale copy). */
  records: EnrollmentRecord[];
  warnings: string[];
  fileName: string;
}


export interface PlayerDetailsScreenProps {
  divisionId: string;
  /** Forces Coach mode even when a dual-role `['commissioner', 'coach']` user chose their Coach role. */
  mode?: 'commissioner' | 'coach';
  /** Turns on Import evals (prior-season eval sheets). */
  readSpreadsheet?: ReadSpreadsheet;
}

type FilterKey = 'all' | 'needs_scores';
type DrawerKind = 'sheets' | 'review';
type ReviewTab = 'flags' | 'names' | 'siblings';

/**
 * Player Details & Drag-to-Rerank screen
 * (`docs/mocks/PlayerDetails.png`, `PlayerDetailsCoach.png`, `PlayerDetailsLocked.png`).
 *
 * Covers D10, D11, D13, D17 (Coach's Kid auto-suggest), D18 (unrated pitching gate), and D20 (coach lock + suggestions).
 */
export function PlayerDetailsScreen({
  divisionId,
  mode,
  readSpreadsheet,
}: PlayerDetailsScreenProps) {
  const { useDraft } = useAppHooks();
  const draft = useDraft(divisionId);

  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [dragPlayerId, setDragPlayerId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const [activeDrawer, setActiveDrawer] = useState<DrawerKind | null>(null);
  const [reviewTab, setReviewTab] = useState<ReviewTab>('flags');
  const [editingPlayerId, setEditingPlayerId] = useState<string | null>(null);
  const [suggestPlayerId, setSuggestPlayerId] = useState<string | null>(null);
  const [importPreview, setImportPreview] = useState<EvalImportPreview | null>(null);
  const [enrollmentPreview, setEnrollmentPreview] = useState<EnrollmentPreview | null>(null);
  // Parent-email keys from the enrollment just applied: in memory only, gone on reload (M).
  const [siblingFamilyKeys, setSiblingFamilyKeys] = useState<ReadonlyMap<string, readonly string[]>>(new Map());
  const [siblingCheckOpen, setSiblingCheckOpen] = useState(false);
  const [linkSiblingsOpen, setLinkSiblingsOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  useEffect(() => {
    if (!activeDrawer) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setActiveDrawer(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [activeDrawer]);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const enrollmentInputRef = useRef<HTMLInputElement | null>(null);
  /** The checklist row whose Upload button opened the file picker: that sheet is pre-picked (M). */
  const uploadSlotRef = useRef<string>('');

  // Each player's rank from their evals alone, for the "Moved ↑3" tag (D13).
  const rawRankById = useMemo(() => {
    const map = new Map<string, number>();
    if (!draft.config || !draft.derived) return map;
    const profile = profileFor(draft.config);
    const unadjusted = draft.derived.pool.map((p) => {
      const { commishAdjustment: _a, ...rest } = p;
      void _a;
      return rest;
    });
    const rawPool = scorePool(unadjusted, profile, draft.config.teams.length).players;
    for (const p of rawPool) map.set(p.id, p.fullPoolRank);
    return map;
  }, [draft.config, draft.derived]);

  const poolById = useMemo(
    () => new Map((draft.derived?.pool ?? []).map((p) => [p.id, p])),
    [draft.derived?.pool],
  );

  const placementByPlayerId = useMemo(() => {
    const map = new Map<string, BoardEntry>();
    if (!draft.derived) return map;
    for (const entry of Object.values(draft.derived.board)) {
      map.set(entry.playerId, entry);
    }
    return map;
  }, [draft.derived]);

  const siblingNamesByPlayerId = useMemo(() => {
    const byGroup = new Map<string, ScoredPlayer[]>();
    for (const p of draft.derived?.pool ?? []) {
      const g = p.siblingGroupId?.trim();
      if (!g) continue;
      const arr = byGroup.get(g) ?? [];
      arr.push(p);
      byGroup.set(g, arr);
    }
    const map = new Map<string, string[]>();
    for (const members of byGroup.values()) {
      if (members.length < 2) continue;
      for (const m of members) {
        map.set(
          m.id,
          members.filter((x) => x.id !== m.id).map((x) => x.name),
        );
      }
    }
    return map;
  }, [draft.derived?.pool]);

  const openSuggestionsByPlayerId = useMemo(() => {
    const map = new Map<string, RoundSuggestion[]>();
    for (const s of draft.roundSuggestions) {
      if (s.status !== 'open') continue;
      const arr = map.get(s.playerId) ?? [];
      arr.push(s);
      map.set(s.playerId, arr);
    }
    return map;
  }, [draft.roundSuggestions]);

  if (draft.loading) {
    return (
      <div style={pageStyle}>
        <p style={{ color: S5_BRAND.inkMuted }}>Loading Player Details…</p>
      </div>
    );
  }

  if (draft.error || !draft.config || !draft.derived || !draft.stage) {
    return (
      <div style={pageStyle}>
        <div role="alert" style={errorCardStyle}>
          <strong style={{ display: 'block', marginBottom: 4 }}>Unable to open Player Details</strong>
          <span>{draft.error ?? 'Division not found.'}</span>
        </div>
      </div>
    );
  }

  const { config, derived, columns, viewer, roundSuggestions, canSuggest, commands, status } = draft;
  const profile = profileFor(config);
  const isCommish = mode !== 'coach' && viewer.canManage;
  const hasLivePicks = (draft.backup?.picks.length ?? 0) > 0 || derived.canUndo;
  const isDrafting = config.phase === 'drafting';
  const canRerank = isCommish && !isDrafting && !hasLivePicks;
  const canEditPlayer = isCommish && !isDrafting;
  const emergencyStopOnly = isCommish && !isDrafting && hasLivePicks;
  const canCoachSuggest = !isCommish && canSuggest;

  const teamNameById = new Map(columns.map((c) => [c.team.id, c.displayName]));

  // Filter counts
  const pool = derived.pool;
  const needsScoresCount = pool.filter((p) => p.rawOverall === null || (profile.hasPitching && p.needsPitchingEval)).length;
  const openFlagsCount = roundSuggestions.filter((s) => s.status === 'open').length;

  const q = search.trim().toLowerCase();
  const matchesSearch = detailsSearchMatcher(q); // not a hook: this runs after the early returns
  const visiblePool = pool.filter((p) => {
    if (filter === 'needs_scores' && !(p.rawOverall === null || (profile.hasPitching && p.needsPitchingEval))) return false;
    if (
      q &&
      !matchesSearch(p, {
        hasSiblings: siblingNamesByPlayerId.has(p.id),
        moved: typeof p.commishAdjustment === 'number' && p.commishAdjustment !== 0,
        needsScores: p.rawOverall === null || (profile.hasPitching && p.needsPitchingEval),
      })
    )
      return false;
    return true;
  });

  // Group visible rows by projected round
  const groupedRounds: Array<{ round: number; players: ScoredPlayer[] }> = [];
  for (const p of visiblePool) {
    const last = groupedRounds[groupedRounds.length - 1];
    if (!last || last.round !== p.fullPoolProjectedRound) {
      groupedRounds.push({ round: p.fullPoolProjectedRound, players: [p] });
    } else {
      last.players.push(p);
    }
  }

  // Re-rank helpers (D13)
  // Everyone with a place in the ranking: scored players, and unscored ones the commissioner dragged up (M).
  const ratedPool = pool.filter((p) => p.effectiveRating !== null);
  const firstUnplacedId = pool.find((p) => p.effectiveRating === null)?.id ?? null;

  async function movePlayerToIndex(playerId: string, targetRatedIndex: number, direction: -1 | 1 = -1) {
    setActionError(null);
    const player = poolById.get(playerId);
    if (!player) return;
    const others = ratedPool.filter((p) => p.id !== playerId);
    const clamped = Math.max(0, Math.min(targetRatedIndex, others.length));
    const prevEff = clamped > 0 ? others[clamped - 1].effectiveRating : null;
    const nextEff = clamped < others.length ? others[clamped].effectiveRating : null;
    // An unscored player takes the rating they're dropped at, on a base of 0 (M).
    let adj = computeAdjustmentBetweenNeighbors(prevEff, nextEff, player.rawOverall ?? 0);
    if (prevEff !== null && nextEff !== null && prevEff === nextEff) {
      adj = Math.round((adj + (direction < 0 ? 0.0001 : -0.0001)) * 10000) / 10000;
    }
    // Unscored players use commishAdjustment !== 0 to mark placement; nudge past exact 0 so they don't snap back unplaced.
    if (player.rawOverall === null && adj === 0 && (prevEff !== null || nextEff !== null)) {
      adj = direction < 0 ? 0.0001 : -0.0001;
    }
    const res = await commands.setPlayerAdjustment(playerId, adj === 0 ? null : adj);
    if (!res.ok) setActionError(res.reason ?? 'Could not adjust player rank.');
  }

  async function movePlayerToRound(playerId: string, targetRound: number, reason?: string) {
    setActionError(null);
    const adj = computeAdjustmentForTargetRound(pool, playerId, targetRound, config.teams.length);
    if (adj === null) {
      setActionError(`Cannot move player to Round ${targetRound}.`);
      return;
    }
    const res = await commands.setPlayerAdjustment(playerId, adj === 0 ? null : adj, reason ?? `Moved to Round ${targetRound}`);
    if (!res.ok) setActionError(res.reason ?? 'Could not move player.');
  }

  async function undoAdjustment(playerId: string) {
    setActionError(null);
    const res = await commands.setPlayerAdjustment(playerId, null);
    if (!res.ok) setActionError(res.reason ?? 'Could not clear adjustment.');
  }

  function handleDropOn(targetId: string) {
    const draggedId = dragPlayerId;
    setDragPlayerId(null);
    setDragOverId(null);
    if (!draggedId || draggedId === targetId || !canRerank) return;
    const others = ratedPool.filter((p) => p.id !== draggedId);
    if (others.length === 0) return;
    const targetIdx = others.findIndex((p) => p.id === targetId);
    if (targetIdx < 0) {
      if (targetId === firstUnplacedId) void movePlayerToIndex(draggedId, others.length, 1);
      return;
    }
    // Dragging down lands below the target (so the last rank is reachable); dragging up lands above it.
    const down = isDraggingDown(draggedId, targetId);
    void movePlayerToIndex(draggedId, down ? targetIdx + 1 : targetIdx, down ? 1 : -1);
  }

  function isDraggingDown(draggedId: string, targetId: string): boolean {
    const from = ratedPool.findIndex((p) => p.id === draggedId);
    const to = ratedPool.findIndex((p) => p.id === targetId);
    return from >= 0 && to >= 0 && from < to;
  }

  const storedPlayers: readonly Player[] = draft.backup?.players ?? [];
  // Three sheets per season (M): this season's pre-season evals, then the two seasons before, post-season.
  const seasonChoices = evalSheetSlots(config.seasonYear, config.seasonType);
  const currentSeasonId = makeSeasonId(config.seasonYear, config.seasonType);
  const importSlot = importPreview ? seasonChoices.find((c) => c.id === importPreview.seasonId) : undefined;
  const importMerge = importPreview && importSlot ? mergeSeasonEvals(storedPlayers, importPreview.players, importSlot) : null;

  async function handlePlayersFileChange(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    const slotId = uploadSlotRef.current;
    uploadSlotRef.current = '';
    if (!file || !readSpreadsheet) return;
    setActionError(null);
    try {
      const rows = await readSpreadsheet(file);
      const parsed = parsePriorEvalSheet(rows, { existingPlayers: storedPlayers });
      if (parsed.players.length === 0) {
        setActionError(parsed.warnings[0] ?? 'No players found in that file.');
        return;
      }
      // Never stamp a season on players without a single rating: that hides scores they had.
      if (!parsed.players.some(hasAnyRating)) {
        setActionError(
          `${file.name}: ${parsed.players.length} players found, but no scores could be read, so nothing was imported. ` +
            (parsed.warnings.find((w) => w.startsWith('No skill ratings')) ?? 'Check the header rows.'),
        );
        return;
      }
      setImportPreview({ players: parsed.players, warnings: parsed.warnings, fileName: file.name, seasonId: slotId });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not read players file.');
    }
  }

  // Enrollment (M, PR C): who's playing this season, plus Can't play and Special needs.
  const hasEnrollment = enrollmentLoaded(storedPlayers);
  const notEnrolledCount = hasEnrollment
    ? storedPlayers.filter((p) => p.enrolled !== true && p.scoreSource !== ENROLLMENT_SOURCE).length
    : 0;
  const openNameChecks: NameCheck[] = isCommish ? findNameChecks(storedPlayers) : [];
  const nameCheckById = new Map(openNameChecks.map((c) => [c.enrolled.id, c]));
  // Check siblings (M): kids who may be siblings, by last name across every sheet, or by parent email
  // right after an enrollment upload. The commissioner confirms each family.
  const siblingCands = isCommish ? siblingCandidates(storedPlayers, siblingFamilyKeys) : [];
  const storedById = new Map(storedPlayers.map((p) => [p.id, p]));

  async function saveSiblings(changed: Player[]) {
    setActionError(null);
    if (changed.length === 0) return true;
    const res = await commands.importPlayers(changed);
    if (!res.ok) setActionError(res.reason ?? 'Could not save siblings.');
    return res.ok;
  }

  async function handleEnrollmentFileChange(ev: ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file || !readSpreadsheet) return;
    setActionError(null);
    try {
      const rows = await readSpreadsheet(file);
      const parsed = parseEnrollmentCsv(rows, { division: config.division });
      if (parsed.records.length === 0) {
        setActionError(
          `${file.name}: no ${DIVISION_LABELS[config.division]} players found, so nothing was imported.` +
            (parsed.warnings[0] ? ` ${parsed.warnings[0]}` : ''),
        );
        return;
      }
      setEnrollmentPreview({ records: parsed.records, warnings: parsed.warnings, fileName: file.name });
    } catch (e) {
      setActionError(e instanceof Error ? e.message : 'Could not read the enrollment file.');
    }
  }

  // Recomputed from the live players every render, so Apply never writes stale players.
  const enrollmentPlan = enrollmentPreview ? planEnrollment(storedPlayers, enrollmentPreview.records, config.division) : null;

  async function confirmEnrollment() {
    if (!enrollmentPlan) return;
    setActionError(null);
    if (enrollmentPlan.players.length > 0) {
      const res = await commands.importPlayers(enrollmentPlan.players);
      if (!res.ok) {
        setActionError(res.reason ?? 'Could not apply the enrollment.');
        return;
      }
    }
    // Only the file name and count are kept, for the Uploaded sheets panel.
    void commands.recordUpload('enrollment', enrollmentPreview!.fileName, enrollmentPlan.enrolled);
    setEnrollmentPreview(null);
    // Then ask about possible siblings (same parent email or last name), if any.
    const written = new Map(enrollmentPlan.players.map((p) => [p.id, p]));
    const after = [...storedPlayers.map((p) => written.get(p.id) ?? p), ...enrollmentPlan.players.filter((p) => !storedById.has(p.id))];
    setSiblingFamilyKeys(enrollmentPlan.familyKeysByPlayerId);
    if (siblingCandidates(after, enrollmentPlan.familyKeysByPlayerId).length > 0) setSiblingCheckOpen(true);
  }

  /** "Same player": the eval player takes the enrollment's name and details; the duplicate goes. */
  async function resolveNameCheckSame(check: NameCheck) {
    setActionError(null);
    if (placementByPlayerId.has(check.enrolled.id)) {
      setActionError(`Take ${check.enrolled.name} off the board first.`);
      return;
    }
    const res = await commands.importPlayers([mergeNameCheck(check)]);
    if (!res.ok) {
      setActionError(res.reason ?? 'Could not link the names.');
      return;
    }
    // The enrolled kid's family keys now belong to the eval player.
    setSiblingFamilyKeys((prev) => {
      const keys = prev.get(check.enrolled.id);
      if (!keys) return prev;
      const next = new Map(prev);
      next.delete(check.enrolled.id);
      next.set(check.evaluated.id, [...new Set([...(prev.get(check.evaluated.id) ?? []), ...keys])]);
      return next;
    });
    const del = await commands.deletePlayer(check.enrolled.id);
    if (!del.ok) setActionError(del.reason ?? `Linked, but could not remove the extra ${check.enrolled.name}.`);
  }

  async function resolveNameCheckDifferent(check: NameCheck) {
    setActionError(null);
    const res = await commands.updatePlayer(check.enrolled.id, {
      notSameAs: [...(check.enrolled.notSameAs ?? []), check.evaluated.id],
    });
    if (!res.ok) setActionError(res.reason ?? 'Could not save.');
  }

  async function confirmPlayersImport() {
    if (!importMerge) return;
    setActionError(null);
    if (importMerge.players.length > 0) {
      const res = await commands.importPlayers(importMerge.players);
      if (!res.ok) {
        setActionError(res.reason ?? 'Could not import players.');
        return;
      }
    }
    if (importPreview) void commands.recordUpload(importPreview.seasonId, importPreview.fileName, importPreview.players.length);
    setImportPreview(null);
  }

  const editingPlayer = editingPlayerId ? poolById.get(editingPlayerId) ?? null : null;
  const suggestPlayer = suggestPlayerId ? poolById.get(suggestPlayerId) ?? null : null;

  const chips: Array<{ key: FilterKey; label: string }> = [
    { key: 'all', label: `All ${pool.length}` },
    { key: 'needs_scores', label: `Needs scores (${needsScoresCount})` },
  ];

  // Enrollment columns appear once enrollment data (practice days, special needs) is in.
  const showCantPlay = pool.some((p) => p.unavailableDays.length > 0);
  const showSpecialNeeds = pool.some((p) => Boolean(p.specialNeeds?.trim()));
  const headerGroups: Array<{ label: string; cols: string[]; sub?: boolean }> = [
    { label: 'HITTING', cols: ['Power', 'Contact'] },
    { label: 'FIELDING', cols: ['Infield', 'Outfield'] },
    { label: 'THROWING', cols: ['Accuracy', 'Power'] },
    { label: 'BASERUNNING', cols: ['Speed', 'Aggr.'] },
    ...(profile.hasPitching ? [{ label: 'PITCHING', cols: ['Pitcher', 'Speed', 'Strikes'] }] : []),
    ...(profile.hasCatching ? [{ label: 'CATCHING', cols: ['Catcher'], sub: true }] : []),
    { label: 'GAME IQ', cols: ['Awareness', 'Maturity'] },
    { label: 'FIELD POSITION', cols: ['Position'] },
    { label: 'NOTES', cols: ['Notes'] },
    ...(showCantPlay || showSpecialNeeds
      ? [{ label: 'ENROLLMENT', cols: [...(showCantPlay ? ['Can’t play'] : []), ...(showSpecialNeeds ? ['Special needs'] : [])], sub: true }]
      : []),
  ];
  const columnCount = headerGroups.reduce((n, g) => n + g.cols.length, 0);
  // Move (commissioner) / Suggest (coach) sits right after the name, pinned with it.
  // Commissioners re-rank by dragging rows (M); coaches get Suggest next to the name.
  const showActionCol = !isCommish;
  const actionLabel = canCoachSuggest ? 'SUGGEST' : '';
  const actionColW = showActionCol ? (canCoachSuggest ? 132 : 72) : 0;
  // Where each player's scores come from (M): "Pre '27 · 18 · Fall '26 · 52 · …", newest first.
  const scoresFrom = new Map<string, number>();
  for (const p of pool) if (p.evalSeasonId) scoresFrom.set(p.evalSeasonId, (scoresFrom.get(p.evalSeasonId) ?? 0) + 1);
  const scoresFromList = [...scoresFrom.entries()].sort((a, b) => seasonOrder(b[0]) - seasonOrder(a[0]));
  // A per-player source tag only helps once players' scores come from more than one sheet.
  const showSourceTag = scoresFromList.length > 1;

  const uploadsMap = config.uploads ?? {};
  const uploadedSheetsCount =
    seasonChoices.filter((s) => Boolean(uploadsMap[s.id]) || (scoresFrom.get(s.id) ?? 0) > 0).length +
    (uploadsMap.enrollment || hasEnrollment ? 1 : 0);
  const totalSheetsCount = seasonChoices.length + 1;
  const allSheetsDone = uploadedSheetsCount === totalSheetsCount;
  const siblingReviewCount = canRerank ? siblingCands.length : 0;
  const showCoachFlags = config.coachesCanView || openFlagsCount > 0;
  const reviewQueueCount = openFlagsCount + openNameChecks.length + siblingReviewCount;
  const showReviewButton = isCommish && (showCoachFlags || reviewQueueCount > 0);
  const firstReviewTab = (): ReviewTab | null => {
    if (openFlagsCount > 0) return 'flags';
    if (openNameChecks.length > 0) return 'names';
    if (siblingReviewCount > 0) return 'siblings';
    if (showCoachFlags) return 'flags';
    return null;
  };
  const effectiveReviewTab: ReviewTab | null =
    (reviewTab === 'flags' && showCoachFlags) ||
    (reviewTab === 'names' && openNameChecks.length > 0) ||
    (reviewTab === 'siblings' && siblingReviewCount > 0)
      ? reviewTab
      : firstReviewTab();
  const openReviewDrawer = () => {
    const next = firstReviewTab();
    if (next) setReviewTab(next);
    setActiveDrawer((cur) => (cur === 'review' ? null : 'review'));
  };

  return (
    <div style={pageStyle}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {/* Compact Header */}
        <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, flexWrap: 'wrap' }}>
            <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, letterSpacing: '-0.015em' }}>Players</h1>
            <span style={{ fontSize: 13, color: S5_BRAND.inkSubtle }}>
              {pool.length} {hasEnrollment ? 'enrolled' : pool.length === 1 ? 'player' : 'players'} · {config.teams.length} teams · {config.rounds} rounds
            </span>
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {canRerank && readSpreadsheet && (
              <>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  aria-label="Import prior-season evals spreadsheet"
                  onChange={(ev) => void handlePlayersFileChange(ev)}
                  style={{ display: 'none' }}
                />
                <input
                  ref={enrollmentInputRef}
                  type="file"
                  accept=".csv,.xlsx,.xls"
                  aria-label="Upload enrollment spreadsheet"
                  onChange={(ev) => void handleEnrollmentFileChange(ev)}
                  style={{ display: 'none' }}
                />
              </>
            )}

            {isCommish && (
              <button
                type="button"
                aria-expanded={activeDrawer === 'sheets'}
                onClick={() => setActiveDrawer((cur) => (cur === 'sheets' ? null : 'sheets'))}
                style={{
                  font: 'inherit',
                  fontSize: 13,
                  fontWeight: 600,
                  height: 36,
                  padding: '0 12px',
                  borderRadius: 8,
                  border: `1px solid ${activeDrawer === 'sheets' ? S5_BRAND.navy : S5_BRAND.borderStrong}`,
                  background: activeDrawer === 'sheets' ? S5_BRAND.navySoft : S5_BRAND.surface,
                  color: S5_BRAND.ink,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                Sheets · {uploadedSheetsCount}/{totalSheetsCount}
                {allSheetsDone && <span style={{ color: S5_BRAND.okGreen, fontWeight: 700 }}>✓</span>}
              </button>
            )}

            {showReviewButton && (
              <button
                type="button"
                aria-expanded={activeDrawer === 'review'}
                onClick={openReviewDrawer}
                style={{
                  font: 'inherit',
                  fontSize: 13,
                  fontWeight: 600,
                  height: 36,
                  padding: '0 12px',
                  borderRadius: 8,
                  border: `1px solid ${activeDrawer === 'review' ? S5_BRAND.navy : S5_BRAND.borderStrong}`,
                  background: activeDrawer === 'review' ? S5_BRAND.navySoft : S5_BRAND.surface,
                  color: S5_BRAND.ink,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                }}
              >
                Review queue
                {reviewQueueCount > 0 && (
                  <span
                    style={{
                      background: S5_BRAND.warnOrangeBg,
                      color: S5_BRAND.warnOrange,
                      border: `1px solid ${S5_BRAND.warnOrangeBorder}`,
                      fontSize: 11,
                      fontWeight: 700,
                      padding: '1px 6px',
                      borderRadius: 999,
                    }}
                  >
                    {reviewQueueCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </header>

        {/* Error banner (shown inside the drawer when one is open) */}
        {actionError && !activeDrawer && (
          <div role="alert" style={errorBannerStyle}>
            <span>{actionError}</span>
            <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss error" style={dismissBtnStyle}>
              ✕
            </button>
          </div>
        )}

        {/* Players import preview */}
        {importPreview && (
          <div
            role="region"
            aria-label="Players import preview"
            style={{
              background: S5_BRAND.navySoft,
              border: `1px solid ${S5_BRAND.navyBorder}`,
              borderRadius: 12,
              padding: '12px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 13,
              color: S5_BRAND.navyDark,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span>
                  <strong>{importPreview.fileName}</strong> · {importPreview.players.length} players found ·{' '}
                  {importPreview.players.filter(hasAnyRating).length} with scores.
                </span>
                <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  This sheet is
                  <select
                    aria-label="Eval season"
                    value={importPreview.seasonId}
                    onChange={(ev) => setImportPreview({ ...importPreview, seasonId: ev.target.value })}
                    style={{ font: 'inherit', fontSize: 13, padding: '4px 8px', borderRadius: 6, border: `1px solid ${S5_BRAND.navyBorder}` }}
                  >
                    <option value="" disabled>
                      Pick which sheet…
                    </option>
                    {seasonChoices.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                {importMerge && (
                  <span aria-label="Import summary">
                    {importMerge.added} new · {importMerge.updated} updated with these ratings
                    {importMerge.keptNewer > 0 && ` · ${importMerge.keptNewer} kept (a newer season is already loaded)`}
                  </span>
                )}
                <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>
                  For each player the newest sheet counts: {seasonChoices.map((c) => c.label).join(', then ')}.
                </span>
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  disabled={status.importPlayers.pending || !importMerge}
                  title={importMerge ? undefined : 'Pick which sheet this is first'}
                  onClick={() => void confirmPlayersImport()}
                  style={{ ...smallPrimaryBtnStyle, opacity: importMerge ? 1 : 0.45, cursor: importMerge ? 'pointer' : 'not-allowed' }}
                >
                  Apply import
                </button>
                <button type="button" onClick={() => setImportPreview(null)} style={smallSecondaryBtnStyle}>
                  Cancel
                </button>
              </div>
            </div>
            {importPreview.warnings.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18, color: S5_BRAND.warnOrangeDark }}>
                {importPreview.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Enrollment preview */}
        {enrollmentPreview && enrollmentPlan && (
          <div
            role="region"
            aria-label="Enrollment preview"
            style={{
              background: S5_BRAND.navySoft,
              border: `1px solid ${S5_BRAND.navyBorder}`,
              borderRadius: 12,
              padding: '12px 16px',
              display: 'flex',
              flexDirection: 'column',
              gap: 8,
              fontSize: 13,
              color: S5_BRAND.navyDark,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <span style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <span aria-label="Enrollment summary">
                  <strong>{enrollmentPreview.fileName}</strong> · {enrollmentPlan.enrolled} enrolled in{' '}
                  {DIVISION_LABELS[config.division]} · {enrollmentPlan.matched} matched by name ·{' '}
                  {enrollmentPlan.added} new (no evals)
                </span>
                {enrollmentPlan.notEnrolled.length > 0 && (
                  <span>
                    {enrollmentPlan.notEnrolled.length} player
                    {enrollmentPlan.notEnrolled.length === 1 ? ' here isn’t' : 's here aren’t'} enrolled: they’ll be
                    hidden from the draft (their evals are kept).
                    {enrollmentPlan.notEnrolled.some((p) => placementByPlayerId.has(p.id)) &&
                      ` On the board now, will come off: ${enrollmentPlan.notEnrolled
                        .filter((p) => placementByPlayerId.has(p.id))
                        .map((p) => p.name)
                        .join(', ')}.`}
                  </span>
                )}
                <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>
                  Enrollment fills Can’t play and Special needs. Names that are close but not the same show up in Check names.
                </span>
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  disabled={status.importPlayers.pending}
                  onClick={() => void confirmEnrollment()}
                  style={smallPrimaryBtnStyle}
                >
                  Apply enrollment
                </button>
                <button type="button" onClick={() => setEnrollmentPreview(null)} style={smallSecondaryBtnStyle}>
                  Cancel
                </button>
              </div>
            </div>
            {enrollmentPreview.warnings.length > 0 && (
              <ul style={{ margin: 0, paddingLeft: 18, color: S5_BRAND.warnOrangeDark }}>
                {enrollmentPreview.warnings.map((w, i) => (
                  <li key={i}>{w}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {/* Clean single toolbar: segmented filters left, search + action right */}
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div
            role="group"
            aria-label="Filter players"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 3,
              background: S5_BRAND.headerRowGrey,
              padding: 3,
              borderRadius: 9,
            }}
          >
            {chips.map((c) => {
              const active = filter === c.key;
              // Needs scores stands out in orange while any player is missing scores (M).
              const warn = c.key === 'needs_scores' && needsScoresCount > 0;
              return (
                <button
                  key={c.key}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setFilter(c.key)}
                  style={{
                    font: 'inherit',
                    fontSize: 13,
                    minHeight: 30,
                    padding: '4px 12px',
                    borderRadius: 6,
                    border: 'none',
                    background: active ? S5_BRAND.surface : 'transparent',
                    color: warn ? S5_BRAND.warnOrange : active ? S5_BRAND.ink : S5_BRAND.inkMuted,
                    fontWeight: active || warn ? 700 : 500,
                    boxShadow: active ? '0 1px 2px rgba(15, 23, 42, 0.08)' : 'none',
                    cursor: 'pointer',
                  }}
                >
                  {c.label}
                </button>
              );
            })}
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            {q && (
              <span aria-live="polite" style={{ fontSize: 13, color: S5_BRAND.inkMuted }}>
                {visiblePool.length} match{visiblePool.length === 1 ? '' : 'es'}
              </span>
            )}
            <input
              type="search"
              aria-label="Search players"
              placeholder="Search players, r2, not tue…"
              value={search}
              onChange={(ev) => setSearch(ev.target.value)}
              style={{
                font: 'inherit',
                fontSize: 13,
                height: 36,
                padding: '0 12px',
                border: `1px solid ${S5_BRAND.borderStrong}`,
                borderRadius: 8,
                background: S5_BRAND.surface,
                minWidth: 260,
                boxSizing: 'border-box',
              }}
            />
            {canRerank && (
              <button
                type="button"
                onClick={() => setLinkSiblingsOpen(true)}
                style={{
                  font: 'inherit',
                  fontSize: 13,
                  fontWeight: 600,
                  height: 36,
                  padding: '0 12px',
                  borderRadius: 8,
                  border: `1px solid ${S5_BRAND.borderStrong}`,
                  background: S5_BRAND.surface,
                  color: S5_BRAND.ink,
                  cursor: 'pointer',
                }}
              >
                + Link siblings
              </button>
            )}
          </div>
        </div>

        {/* Player Details table: the eval sheet's columns in the sheet's order; # and Player pinned. */}
        <div
          style={{
            background: S5_BRAND.surface,
            border: `1px solid ${S5_BRAND.border}`,
            borderRadius: 14,
            // Own scroll area (like a frozen pane): headers stay on top, #/Player/Move on the left.
            overflow: 'auto',
            maxHeight: 'calc(100vh - 140px)',
            minHeight: 320,
          }}
        >
          <table aria-label="Player details" style={{ borderCollapse: 'separate', borderSpacing: 0, fontSize: 13, width: 'max-content', minWidth: '100%' }}>
            <thead>
              <tr>
                <th rowSpan={2} style={{ ...thStyle, ...pinnedStyle(0, RANK_COL_W), ...cornerStyle, textAlign: 'left' }}>#</th>
                <th
                  rowSpan={2}
                  style={{ ...thStyle, ...pinnedStyle(RANK_COL_W, PLAYER_COL_W), ...cornerStyle, textAlign: 'left', ...(showActionCol ? {} : { borderRight: `2px solid ${S5_BRAND.border}` }) }}
                >
                  PLAYER
                </th>
                {showActionCol && (
                  <th
                    rowSpan={2}
                    style={{ ...thStyle, ...pinnedStyle(RANK_COL_W + PLAYER_COL_W, actionColW), ...cornerStyle, textAlign: 'left', borderRight: `2px solid ${S5_BRAND.border}` }}
                  >
                    {actionLabel}
                  </th>
                )}
                {headerGroups.map((g) =>
                  g.cols.length === 1 && !g.sub ? (
                    <th key={g.label} rowSpan={2} style={{ ...thStyle, ...groupEdge }}>
                      {g.label}
                    </th>
                  ) : (
                    <th key={g.label} colSpan={g.cols.length} scope="colgroup" style={{ ...thStyle, ...groupEdge, height: HEAD_ROW_H, boxSizing: 'border-box' }}>
                      {g.label}
                    </th>
                  ),
                )}
              </tr>
              <tr>
                {headerGroups
                  .filter((g) => g.cols.length > 1 || g.sub)
                  .flatMap((g) =>
                    g.cols.map((c, i) => (
                      <th key={`${g.label}-${c}`} scope="col" style={{ ...thStyle, top: HEAD_ROW_H, ...(i === 0 ? groupEdge : {}), fontWeight: 600 }}>
                        {c}
                      </th>
                    )),
                  )}
              </tr>
            </thead>
            <tbody>
              {groupedRounds.length === 0 && (
                <tr>
                  <td colSpan={(showActionCol ? 3 : 2) + columnCount} style={{ padding: '24px 16px', color: S5_BRAND.inkMuted }}>
                    No players match this filter.
                  </td>
                </tr>
              )}

              {groupedRounds.map((group) => {
                const firstRank = group.players[0].fullPoolRank + 1;
                const lastRank = group.players[group.players.length - 1].fullPoolRank + 1;
                return [
                  <tr key={`round-${group.round}`}>
                    <td
                      colSpan={showActionCol ? 3 : 2}
                      style={{
                        ...pinnedStyle(0, RANK_COL_W + PLAYER_COL_W + actionColW),
                        padding: '6px 10px',
                        background: S5_BRAND.navySoft,
                        borderBottom: `1px solid ${S5_BRAND.border}`,
                        fontWeight: 700,
                        color: S5_BRAND.navyDark,
                        whiteSpace: 'nowrap',
                      }}
                    >
                      Round {group.round} · {firstRank === lastRank ? `rank ${firstRank}` : `ranks ${firstRank}–${lastRank}`}
                    </td>
                    <td colSpan={columnCount} style={{ background: S5_BRAND.navySoft, borderBottom: `1px solid ${S5_BRAND.border}` }} />
                  </tr>,
                  ...group.players.map((p) => {
                    const adj = p.commishAdjustment ?? 0;
                    const hasAdj = adj !== 0;
                    const evalRank = rawRankById.get(p.id);
                    const moved = evalRank === undefined ? 0 : evalRank - p.fullPoolRank;
                    const placement = placementByPlayerId.get(p.id);
                    const siblings = siblingNamesByPlayerId.get(p.id);
                    const myOpenSuggestions = openSuggestionsByPlayerId.get(p.id) ?? [];
                    const isDraggable = canRerank && filter === 'all' && !q && ratedPool.length > 0;
                    const isDropTarget = isDraggable && (p.effectiveRating !== null || p.id === firstUnplacedId);
                    const rowBg = dragPlayerId === p.id ? '#F1F5FB' : hasAdj ? '#FFFBF5' : S5_BRAND.surface;
                    const dropLine =
                      isDropTarget && dragOverId === p.id && dragPlayerId && dragPlayerId !== p.id ? `3px solid ${S5_BRAND.navy}` : undefined;
                    const dropEdge = dropLine && dragPlayerId && isDraggingDown(dragPlayerId, p.id) ? 'borderBottom' : 'borderTop';
                    const cell: React.CSSProperties = { ...tdStyle, background: rowBg, ...(dropLine ? { [dropEdge]: dropLine } : {}) };

                    return (
                      <tr
                        key={p.id}
                        data-testid={`player-row-${p.id}`}
                        draggable={isDraggable}
                        onDragStart={
                          isDraggable
                            ? (ev) => {
                                ev.dataTransfer.effectAllowed = 'move';
                                ev.dataTransfer.setData('text/plain', p.id);
                                setDragPlayerId(p.id);
                              }
                            : undefined
                        }
                        onDragOver={
                          isDropTarget
                            ? (ev) => {
                                ev.preventDefault();
                                if (dragOverId !== p.id) setDragOverId(p.id);
                              }
                            : undefined
                        }
                        onDrop={
                          isDropTarget
                            ? (ev) => {
                                ev.preventDefault();
                                handleDropOn(p.id);
                              }
                            : undefined
                        }
                        onDragEnd={
                          isDraggable
                            ? () => {
                                setDragPlayerId(null);
                                setDragOverId(null);
                              }
                            : undefined
                        }
                        style={{ cursor: isDraggable ? 'grab' : 'default' }}
                      >
                        {/* # (with drag handle) */}
                        <td style={{ ...cell, ...pinnedStyle(0, RANK_COL_W), color: S5_BRAND.inkMuted, whiteSpace: 'nowrap' }}>
                          <span aria-hidden="true" title={isDraggable ? 'Drag to move' : undefined} style={{ color: '#9CA3AF', letterSpacing: -2, marginRight: 4 }}>
                            {isDraggable ? '⋮⋮' : ''}
                          </span>
                          {p.fullPoolRank + 1}
                        </td>

                        {/* Player + tags */}
                        <td style={{ ...cell, ...pinnedStyle(RANK_COL_W, PLAYER_COL_W), ...(showActionCol ? {} : { borderRight: `2px solid ${S5_BRAND.border}` }) }}>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {canEditPlayer ? (
                              <button
                                type="button"
                                aria-label={`Edit ${p.name}`}
                                title="Edit player"
                                onClick={() => {
                                  setActionError(null);
                                  setEditingPlayerId(p.id);
                                }}
                                style={nameBtnStyle}
                              >
                                {p.name}
                              </button>
                            ) : (
                              <span style={{ fontSize: 14, fontWeight: 700 }}>{p.name}</span>
                            )}
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                              {placement?.source === 'pre_draft' && (
                                <span style={tagPill('#E0EAFF', '#1E3A8A')}>
                                  Coach’s kid · {teamNameById.get(placement.teamId) ?? placement.teamId} · R{placement.round}
                                </span>
                              )}
                              {siblings && (
                                <span style={tagPill(S5_BRAND.siblingBg, S5_BRAND.siblingFg)}>* Sibling of {siblings.join(', ')}</span>
                              )}
                              {isNewToDivision(p) && <span style={tagPill('#E0EAFF', '#1E3A8A')}>New</span>}
                              {showSourceTag && p.evalSeasonId && (
                                <span style={tagPill('#F3F4F6', '#374151')} title={p.scoreSource ?? 'Evals'}>
                                  {evalSourceShort(p.evalSeasonId, currentSeasonId)}
                                </span>
                              )}
                              {nameCheckById.has(p.id) && (
                                <span
                                  style={tagPill(S5_BRAND.warnOrangeBg, S5_BRAND.warnOrangeDark)}
                                  title={`Could be ${nameCheckById.get(p.id)!.evaluated.name}: see Check names`}
                                >
                                  Name check
                                </span>
                              )}
                              {p.rawOverall === null && (
                                <span style={tagPill(S5_BRAND.warnRedBg, S5_BRAND.warnRed)}>Missing scores</span>
                              )}
                              {p.rawOverall !== null && profile.hasPitching && p.needsPitchingEval && (
                                <span style={tagPill(S5_BRAND.warnOrangeBg, S5_BRAND.warnOrangeDark)}>Needs pitching score</span>
                              )}
                              {hasAdj && (() => {
                                const movedTitle = [
                                  evalRank !== undefined ? `Eval rank ${evalRank + 1} → now ${p.fullPoolRank + 1}` : 'Adjusted',
                                  p.adjustmentBy ? `by ${p.adjustmentBy}` : '',
                                  p.adjustmentReason ?? '',
                                ]
                                  .filter(Boolean)
                                  .join(' · ');
                                // A stored adjustment that nets to no move still shifts the rating: keep it visible and undoable.
                                const label = moved === 0 ? 'Adjusted' : `Moved ${moved > 0 ? '↑' : '↓'}${Math.abs(moved)}`;
                                return canRerank ? (
                                  <button
                                    type="button"
                                    aria-label={`Undo adjustment for ${p.name}`}
                                    title={`${movedTitle} · click to put back where the evals rank them`}
                                    disabled={status.setPlayerAdjustment.pending}
                                    onClick={() => void undoAdjustment(p.id)}
                                    style={{ ...tagPill(S5_BRAND.warnAmberPillBg, S5_BRAND.warnOrangeDark), border: 'none', cursor: 'pointer', font: 'inherit', fontSize: 11, fontWeight: 700 }}
                                  >
                                    {label} ✕
                                  </button>
                                ) : (
                                  <span style={tagPill(S5_BRAND.warnAmberPillBg, S5_BRAND.warnOrangeDark)} title={movedTitle}>
                                    {label}
                                  </span>
                                );
                              })()}
                            </div>
                          </div>
                        </td>

                        {/* Suggest (coaches): pinned next to the name */}
                        {showActionCol && (
                        <td style={{ ...cell, ...pinnedStyle(RANK_COL_W + PLAYER_COL_W, actionColW), borderRight: `2px solid ${S5_BRAND.border}`, padding: '4px 8px' }}>
                          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'nowrap' }}>
                            {canCoachSuggest && (
                              <>
                                <button
                                  type="button"
                                  aria-label={`Suggest change for ${p.name}`}
                                  title="Suggest a different round"
                                  onClick={() => {
                                    setActionError(null);
                                    setSuggestPlayerId(p.id);
                                  }}
                                  style={{
                                    font: 'inherit',
                                    fontSize: 11,
                                    fontWeight: 700,
                                    height: 26,
                                    padding: '0 8px',
                                    borderRadius: 6,
                                    border: `1.5px solid ${S5_BRAND.coachBlueBorder}`,
                                    background: S5_BRAND.coachBlueBg,
                                    color: S5_BRAND.coachBlue,
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                  }}
                                >
                                  Suggest
                                </button>
                                {myOpenSuggestions.map((s) => (
                                  <span
                                    key={s.id}
                                    style={{
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 4,
                                      fontSize: 11,
                                      fontWeight: 700,
                                      padding: '2px 6px',
                                      borderRadius: 6,
                                      background: S5_BRAND.navySoft,
                                      color: S5_BRAND.navyDark,
                                    }}
                                  >
                                    R{s.suggestedRound}
                                    <button
                                      type="button"
                                      aria-label={`Remove suggestion for ${p.name}`}
                                      onClick={() => void commands.deleteRoundSuggestion(s.id)}
                                      style={{ border: 'none', background: 'transparent', color: S5_BRAND.inkMuted, cursor: 'pointer', padding: 0, fontSize: 11 }}
                                    >
                                      ✕
                                    </button>
                                  </span>
                                ))}
                              </>
                            )}

                            {!canRerank && !canCoachSuggest && (
                              <span style={{ fontSize: 11, color: S5_BRAND.inkSubtle, whiteSpace: 'nowrap' }}>{isCommish ? '—' : 'View only'}</span>
                            )}
                          </div>
                        </td>
                        )}

                        {/* Eval sheet columns, in the sheet's order */}
                        <td style={{ ...cell, ...num, ...groupEdge }}>{rating(p.powerH)}</td>
                        <td style={{ ...cell, ...num }}>{rating(p.contactH)}</td>
                        <td style={{ ...cell, ...num, ...groupEdge }}>{rating(p.infieldF)}</td>
                        <td style={{ ...cell, ...num }}>{rating(p.outfieldF)}</td>
                        <td style={{ ...cell, ...num, ...groupEdge }}>{rating(p.accuracyT)}</td>
                        <td style={{ ...cell, ...num }}>{rating(p.powerT)}</td>
                        <td style={{ ...cell, ...num, ...groupEdge }}>{rating(p.speedB)}</td>
                        <td style={{ ...cell, ...num }}>{rating(p.aggrB)}</td>
                        {profile.hasPitching && (
                          <>
                            <td style={{ ...cell, ...groupEdge, color: p.needsPitchingEval ? S5_BRAND.warnOrangeDark : S5_BRAND.ink }}>
                              <div style={{ width: 96, whiteSpace: 'normal', lineHeight: 1.3 }}>{p.pitcherStatus?.trim() || '—'}</div>
                            </td>
                            <td style={{ ...cell, ...num }}>{rating(p.speedP)}</td>
                            <td style={{ ...cell, ...num }}>{rating(p.strikesP)}</td>
                          </>
                        )}
                        {profile.hasCatching && <td style={{ ...cell, ...num, ...groupEdge }}>{p.isCatcher ? 'Yes' : 'No'}</td>}
                        <td style={{ ...cell, ...groupEdge }}>{p.awareness?.trim() || '—'}</td>
                        <td style={{ ...cell }}>{p.maturity?.trim() || '—'}</td>
                        <td style={{ ...cell, ...groupEdge, whiteSpace: 'nowrap' }}>{p.potentialFieldPosition?.trim() || '—'}</td>
                        <td style={{ ...cell, ...groupEdge }}>
                          <ClampedNote text={p.notes?.trim() ?? ''} />
                        </td>

                        {/* Enrollment columns: only once enrollment data is in */}
                        {showCantPlay && (
                          <td style={{ ...cell, ...groupEdge, whiteSpace: 'nowrap' }}>
                            {p.unavailableDays.length > 0 ? formatDays(p.unavailableDays) : '—'}
                          </td>
                        )}
                        {showSpecialNeeds && (
                          <td style={{ ...cell, ...(showCantPlay ? {} : groupEdge), color: p.specialNeeds ? S5_BRAND.warnRed : S5_BRAND.ink }}>
                            <div style={{ width: 200, whiteSpace: 'normal', lineHeight: 1.4 }}>{p.specialNeeds?.trim() || '—'}</div>
                          </td>
                        )}


                      </tr>
                    );
                  }),
                ];
              })}
            </tbody>
          </table>
        </div>

        {/* Scoring formula footnote matching PlayerDetails.dc.html L80 */}
        <p style={{ margin: 0, fontSize: 12, color: S5_BRAND.inkMuted, lineHeight: 1.5 }}>
          {profile.hasPitching
            ? 'Raw Overall = 30% hitting + 20% fielding + 10% throwing + 10% base running + 30% pitching, −1 if new to division — it never changes when you move a player.'
            : 'Raw Overall = 40% hitting + 30% fielding + 20% throwing + 10% base running, −1 if new to division — it never changes when you move a player.'}{' '}
          Moving saves an adjustment (with your name) so the player lands between their new neighbours; the adjusted score sets rank, projected round, Min-Max and draft order. Min-Max uses the raw high and low of the whole pool, so moving one player never shifts anyone else’s score. Adjustments lock when the draft starts.
          {isCommish && notEnrolledCount > 0 && (
            <>
              {' '}
              · {notEnrolledCount} evaluated player{notEnrolledCount === 1 ? ' isn’t' : 's aren’t'} enrolled this season (hidden).
            </>
          )}
        </p>
      </div>

      {/* Slide-over drawer: Sheets or Review queue */}
      {isCommish && activeDrawer && (
        <div
          onClick={() => setActiveDrawer(null)}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(15, 23, 42, 0.35)',
            zIndex: 45,
            display: 'flex',
            justifyContent: 'flex-end',
          }}
        >
          <aside
            role="dialog"
            aria-modal="true"
            aria-label={activeDrawer === 'sheets' ? 'Uploaded sheets' : 'Review queue'}
            onClick={(ev) => ev.stopPropagation()}
            style={{
              width: 'min(520px, 100%)',
              height: '100%',
              background: S5_BRAND.surface,
              borderLeft: `1px solid ${S5_BRAND.border}`,
              boxShadow: '-12px 0 36px rgba(15, 23, 42, 0.16)',
              display: 'flex',
              flexDirection: 'column',
              overflow: 'hidden',
            }}
          >
            <div
              style={{
                padding: '16px 20px',
                borderBottom: `1px solid ${S5_BRAND.border}`,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <strong style={{ fontSize: 16, color: S5_BRAND.ink }}>
                {activeDrawer === 'sheets' ? 'Uploaded sheets' : 'Review queue'}
              </strong>
              <button
                type="button"
                aria-label="Close drawer"
                onClick={() => setActiveDrawer(null)}
                style={{
                  border: 'none',
                  background: 'transparent',
                  fontSize: 18,
                  color: S5_BRAND.inkSubtle,
                  cursor: 'pointer',
                  padding: '2px 6px',
                }}
              >
                ✕
              </button>
            </div>

            {actionError && (
              <div style={{ padding: '10px 16px 0' }}>
                <div role="alert" style={errorBannerStyle}>
                  <span>{actionError}</span>
                  <button type="button" onClick={() => setActionError(null)} aria-label="Dismiss error" style={dismissBtnStyle}>
                    ✕
                  </button>
                </div>
              </div>
            )}

            {activeDrawer === 'sheets' ? (
              <div style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
                <UploadedSheets
                  alwaysExpanded
                  slots={seasonChoices}
                  uploads={uploadsMap}
                  scoresUsed={scoresFrom}
                  olderSeasons={scoresFromList.filter(([id]) => !seasonChoices.some((c) => c.id === id))}
                  currentSeasonId={currentSeasonId}
                  hasEnrollment={hasEnrollment}
                  enrolledCount={pool.length}
                  onUpload={
                    canRerank && readSpreadsheet
                      ? (key) => {
                          setActiveDrawer(null);
                          if (key === 'enrollment') {
                            enrollmentInputRef.current?.click();
                            return;
                          }
                          uploadSlotRef.current = key;
                          fileInputRef.current?.click();
                        }
                      : undefined
                  }
                />
              </div>
            ) : (
              <>
                <div
                  style={{
                    padding: '10px 16px',
                    borderBottom: `1px solid ${S5_BRAND.rowDivider}`,
                    display: 'flex',
                    gap: 6,
                    flexWrap: 'wrap',
                  }}
                >
                  {showCoachFlags && (
                    <button
                      type="button"
                      aria-pressed={effectiveReviewTab === 'flags'}
                      onClick={() => setReviewTab('flags')}
                      style={{
                        font: 'inherit',
                        fontSize: 12,
                        fontWeight: effectiveReviewTab === 'flags' ? 700 : 500,
                        padding: '5px 10px',
                        borderRadius: 7,
                        border: 'none',
                        cursor: 'pointer',
                        background: effectiveReviewTab === 'flags' ? S5_BRAND.navySoft : 'transparent',
                        color: effectiveReviewTab === 'flags' ? S5_BRAND.navy : S5_BRAND.inkMuted,
                      }}
                    >
                      Coach flags ({openFlagsCount} open)
                    </button>
                  )}
                  {openNameChecks.length > 0 && (
                    <button
                      type="button"
                      aria-pressed={effectiveReviewTab === 'names'}
                      onClick={() => setReviewTab('names')}
                      style={{
                        font: 'inherit',
                        fontSize: 12,
                        fontWeight: effectiveReviewTab === 'names' ? 700 : 500,
                        padding: '5px 10px',
                        borderRadius: 7,
                        border: 'none',
                        cursor: 'pointer',
                        background: effectiveReviewTab === 'names' ? S5_BRAND.navySoft : 'transparent',
                        color: effectiveReviewTab === 'names' ? S5_BRAND.navy : S5_BRAND.inkMuted,
                      }}
                    >
                      Check names ({openNameChecks.length})
                    </button>
                  )}
                  {siblingReviewCount > 0 && (
                    <button
                      type="button"
                      aria-pressed={effectiveReviewTab === 'siblings'}
                      onClick={() => {
                        setActiveDrawer(null);
                        setSiblingCheckOpen(true);
                      }}
                      style={{
                        font: 'inherit',
                        fontSize: 12,
                        fontWeight: effectiveReviewTab === 'siblings' ? 700 : 500,
                        padding: '5px 10px',
                        borderRadius: 7,
                        border: 'none',
                        cursor: 'pointer',
                        background: effectiveReviewTab === 'siblings' ? S5_BRAND.navySoft : 'transparent',
                        color: effectiveReviewTab === 'siblings' ? S5_BRAND.navy : S5_BRAND.inkMuted,
                      }}
                    >
                      Check siblings ({siblingReviewCount})
                    </button>
                  )}
                </div>

                <div style={{ padding: 16, overflowY: 'auto', flex: 1 }}>
                  {effectiveReviewTab === 'flags' && showCoachFlags && (
                    <MostFlaggedInbox
                      suggestions={roundSuggestions}
                      poolById={poolById}
                      canEdit={canRerank}
                      pending={status.resolveRoundSuggestion.pending || status.setPlayerAdjustment.pending}
                      onMovePlayerToRound={async (playerId, targetRound, reason) => {
                        await movePlayerToRound(playerId, targetRound, reason);
                      }}
                      onResolve={async (id, nextStatus) => {
                        setActionError(null);
                        const res = await commands.resolveRoundSuggestion(id, nextStatus);
                        if (!res.ok) setActionError(res.reason ?? 'Could not update suggestion.');
                      }}
                    />
                  )}
                  {effectiveReviewTab === 'names' && openNameChecks.length > 0 && (
                    <div
                      role="region"
                      aria-label="Name checks"
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                        fontSize: 13,
                      }}
                    >
                      <span style={{ color: S5_BRAND.inkMuted }}>
                        Enrolled with no evals, but close to the name of an evaluated player who isn’t enrolled. Same kid? Their evals
                        come back and the enrollment name is kept.
                      </span>
                      {openNameChecks.map((c) => (
                        <div
                          key={c.enrolled.id}
                          style={{
                            border: `1px solid ${S5_BRAND.border}`,
                            borderRadius: 10,
                            padding: '10px 12px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                          }}
                        >
                          <span>
                            <strong>{c.enrolled.name}</strong> (enrolled) — could be <strong>{c.evaluated.name}</strong> (
                            {c.evaluated.scoreSource ?? 'evals'})
                          </span>
                          <div style={{ display: 'flex', gap: 8 }}>
                            <button
                              type="button"
                              disabled={!canRerank || status.importPlayers.pending || status.deletePlayer.pending}
                              onClick={() => void resolveNameCheckSame(c)}
                              style={smallPrimaryBtnStyle}
                            >
                              Same player
                            </button>
                            <button
                              type="button"
                              disabled={!canRerank || status.updatePlayer.pending}
                              onClick={() => void resolveNameCheckDifferent(c)}
                              style={smallSecondaryBtnStyle}
                            >
                              Different players
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                  {effectiveReviewTab === 'siblings' && siblingReviewCount > 0 && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                      <span style={{ color: S5_BRAND.inkMuted }}>
                        {siblingReviewCount} possible sibling group{siblingReviewCount === 1 ? '' : 's'} found.
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setActiveDrawer(null);
                          setSiblingCheckOpen(true);
                        }}
                        style={{ ...smallPrimaryBtnStyle, alignSelf: 'flex-start' }}
                      >
                        Check siblings ({siblingReviewCount})
                      </button>
                    </div>
                  )}
                  {reviewQueueCount === 0 && (
                    <span style={{ fontSize: 13, color: S5_BRAND.inkMuted }}>Nothing waiting to review.</span>
                  )}
                </div>
              </>
            )}
          </aside>
        </div>
      )}

      {/* Modals */}
      {siblingCheckOpen && (
        <SiblingCheckDialog
          candidates={siblingCands}
          playerById={storedById}
          pending={status.importPlayers.pending}
          onLink={(linkIds, notIds) => void saveSiblings(planSiblingLink(storedPlayers, linkIds, notIds))}
          onNotRelated={(ids) => void saveSiblings(planNotSiblings(storedPlayers, ids))}
          onClose={() => setSiblingCheckOpen(false)}
        />
      )}
      {linkSiblingsOpen && (
        <LinkSiblingsDialog
          players={draftPool(storedPlayers)}
          pending={status.importPlayers.pending}
          onLink={async (ids) => {
            if (await saveSiblings(planSiblingLink(storedPlayers, ids))) setLinkSiblingsOpen(false);
          }}
          onClose={() => setLinkSiblingsOpen(false)}
        />
      )}
      {editingPlayer && (
        <PlayerEditModal
          player={editingPlayer}
          hasPitching={profile.hasPitching}
          hasCatching={profile.hasCatching}
          emergencyStopOnly={emergencyStopOnly}
          pending={status.updatePlayer.pending || status.deletePlayer.pending}
          error={status.updatePlayer.error ?? status.deletePlayer.error}
          onSave={async (patch) => {
            const res = await commands.updatePlayer(editingPlayer.id, patch);
            return res.ok;
          }}
          onDelete={
            !emergencyStopOnly && !derived.takenPlayerIds.has(editingPlayer.id)
              ? async () => {
                  const res = await commands.deletePlayer(editingPlayer.id);
                  return res.ok;
                }
              : undefined
          }
          onClose={() => setEditingPlayerId(null)}
        />
      )}

      {suggestPlayer && (
        <SuggestRoundModal
          player={suggestPlayer}
          rounds={config.rounds}
          pending={status.submitRoundSuggestion.pending}
          error={status.submitRoundSuggestion.error}
          onSubmit={async (round, note) => {
            const res = await commands.submitRoundSuggestion(suggestPlayer.id, round, note);
            return res.ok;
          }}
          onClose={() => setSuggestPlayerId(null)}
        />
      )}
    </div>
  );
}

/** Notes cut to 3 lines; "more" opens that one note in place, and hovering shows it all. */
function ClampedNote({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return <div style={{ width: 340 }}>—</div>;
  const long = text.length > 150 || text.split('\n').length > 3;
  return (
    <div style={{ width: 340, whiteSpace: 'normal', lineHeight: 1.4 }}>
      <div
        title={long && !open ? text : undefined}
        style={
          long && !open
            ? { display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }
            : undefined
        }
      >
        {text}
      </div>
      {long && (
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          style={{ border: 'none', background: 'none', padding: 0, font: 'inherit', fontSize: 12, fontWeight: 600, color: S5_BRAND.navy, cursor: 'pointer' }}
        >
          {open ? 'less' : 'more'}
        </button>
      )}
    </div>
  );
}

const RANK_COL_W = 64;
const PLAYER_COL_W = 190;

const nameBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 14,
  fontWeight: 700,
  textAlign: 'left',
  padding: 0,
  border: 'none',
  background: 'none',
  color: S5_BRAND.ink,
  cursor: 'pointer',
  textDecoration: 'underline',
  textDecorationColor: S5_BRAND.border,
  textUnderlineOffset: 3,
};



function pinnedStyle(left: number, width: number): React.CSSProperties {
  return { position: 'sticky', left, zIndex: 1, minWidth: width, maxWidth: width, width };
}

/** Height of the first header row; the second header row sticks just below it. */
const HEAD_ROW_H = 28;
/** Header cells pinned both ways (top-left corner) sit above everything else. */
const cornerStyle: React.CSSProperties = { zIndex: 4 };

const thStyle: React.CSSProperties = {
  position: 'sticky',
  top: 0,
  zIndex: 3,
  padding: '6px 8px',
  background: S5_BRAND.surfaceMuted,
  borderBottom: `1px solid ${S5_BRAND.border}`,
  fontSize: 11,
  fontWeight: 700,
  color: S5_BRAND.inkMuted,
  letterSpacing: '0.03em',
  textAlign: 'center',
  whiteSpace: 'nowrap',
};

const tdStyle: React.CSSProperties = {
  padding: '6px 8px',
  borderBottom: `1px solid ${S5_BRAND.rowDivider}`,
  verticalAlign: 'top',
};

const num: React.CSSProperties = { textAlign: 'center', minWidth: 44 };
const groupEdge: React.CSSProperties = { borderLeft: `1px solid ${S5_BRAND.border}` };

/** A 1–5 rating as shown in the eval sheet, or a dash when blank. */
function rating(v: Rating): string {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 ? String(v) : '—';
}

function tagPill(bg: string, fg: string): React.CSSProperties {
  return {
    fontSize: 11,
    fontWeight: 600,
    background: bg,
    color: fg,
    padding: '2px 6px',
    borderRadius: 5,
  };
}

const pageStyle: React.CSSProperties = {
  minHeight: '100vh',
  background: S5_BRAND.pageBg,
  color: S5_BRAND.ink,
  fontFamily: 'Inter, system-ui, sans-serif',
  padding: '28px 32px',
  boxSizing: 'border-box',
};

const errorCardStyle: React.CSSProperties = {
  maxWidth: 480,
  margin: '60px auto',
  background: S5_BRAND.surface,
  border: `1px solid ${S5_BRAND.warnRedBorder}`,
  borderRadius: 14,
  padding: '20px 24px',
  color: S5_BRAND.warnRed,
  fontSize: 14,
};

const errorBannerStyle: React.CSSProperties = {
  background: S5_BRAND.warnRedBg,
  border: `1px solid ${S5_BRAND.warnRedBorder}`,
  color: S5_BRAND.warnRed,
  borderRadius: 10,
  padding: '10px 14px',
  fontSize: 13,
  fontWeight: 600,
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
};



const smallPrimaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 12,
  fontWeight: 700,
  height: 32,
  padding: '0 12px',
  borderRadius: 8,
  border: 'none',
  background: S5_BRAND.navy,
  color: '#FFFFFF',
  cursor: 'pointer',
};

const smallSecondaryBtnStyle: React.CSSProperties = {
  font: 'inherit',
  fontSize: 12,
  fontWeight: 600,
  height: 32,
  padding: '0 10px',
  borderRadius: 8,
  border: `1.5px solid ${S5_BRAND.borderStrong}`,
  background: S5_BRAND.surface,
  color: S5_BRAND.ink,
  cursor: 'pointer',
};


const dismissBtnStyle: React.CSSProperties = {
  border: 'none',
  background: 'transparent',
  color: S5_BRAND.warnRed,
  fontWeight: 700,
  cursor: 'pointer',
};

const RATING_FIELDS = ['powerH', 'contactH', 'infieldF', 'outfieldF', 'accuracyT', 'powerT', 'speedB', 'aggrB', 'speedP', 'strikesP'] as const;

/** True when the sheet gave this player at least one 1–5 skill rating. */
function hasAnyRating(p: Player): boolean {
  return RATING_FIELDS.some((k) => typeof p[k] === 'number' && (p[k] as number) > 0);
}

/** What's been uploaded for this division (M): the three eval sheets and the enrollment. */
function UploadedSheets({
  alwaysExpanded = false,
  slots,
  uploads,
  scoresUsed,
  olderSeasons,
  currentSeasonId,
  hasEnrollment,
  enrolledCount,
  onUpload,
}: {
  alwaysExpanded?: boolean;
  slots: readonly { id: string; label: string }[];
  uploads: Record<string, UploadRecord>;
  scoresUsed: ReadonlyMap<string, number>;
  olderSeasons: ReadonlyArray<readonly [string, number]>;
  currentSeasonId: string;
  hasEnrollment: boolean;
  enrolledCount: number;
  /** Opens the file picker for that row's sheet; absent when this viewer can't upload. */
  onUpload?: (key: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const when = (r: UploadRecord) => (r.at ? ` · ${formatDateTime(r.at)}` : '');
  const rows: Array<{ key: string; label: string; status: string; done: boolean }> = slots.map((s) => {
    const r = uploads[s.id];
    const used = scoresUsed.get(s.id) ?? 0;
    const usedText = `scores used for ${used} player${used === 1 ? '' : 's'}`;
    const label = `${s.label} evals`;
    if (r) return { key: s.id, label, done: true, status: `${r.fileName} · ${r.count} player${r.count === 1 ? '' : 's'}${when(r)} · ${usedText}` };
    if (used > 0) return { key: s.id, label, done: true, status: `Uploaded · ${usedText}` };
    return { key: s.id, label, done: false, status: 'Not uploaded yet' };
  });
  const enr = uploads.enrollment;
  rows.push({
    key: 'enrollment',
    label: 'Enrollment',
    done: !!enr || hasEnrollment,
    status: enr ? `${enr.fileName} · ${enrolledCount} enrolled${when(enr)}` : hasEnrollment ? `Uploaded · ${enrolledCount} enrolled` : 'Not uploaded yet',
  });
  const remaining = rows.filter((r) => !r.done).length;
  // Once every sheet is in, the list folds to one line unless shown inside the drawer.
  const folded = !alwaysExpanded && remaining === 0 && !showAll;
  return (
    <section
      aria-label="Sheets to upload"
      style={{
        background: S5_BRAND.surface,
        border: `1px solid ${S5_BRAND.border}`,
        borderRadius: 12,
        padding: folded ? '6px 14px' : '12px 16px',
        display: 'flex',
        flexDirection: 'column',
        gap: 6,
        fontSize: 14,
      }}
    >
      {remaining === 0 ? (
        <span style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: '#15803D' }}>
          ✓ {rows.length} of {rows.length} sheets uploaded
          {!alwaysExpanded && (
            <button
              type="button"
              aria-expanded={!folded}
              onClick={() => setShowAll(!showAll)}
              style={{ font: 'inherit', fontSize: 13, fontWeight: 600, border: 'none', background: 'transparent', color: S5_BRAND.navy, cursor: 'pointer', padding: 0 }}
            >
              · {folded ? 'Show ▾' : 'Hide ▴'}
            </button>
          )}
        </span>
      ) : (
        <span style={{ fontSize: 15, fontWeight: 700, color: S5_BRAND.ink }}>
          Please upload the below to prepare the player details:
        </span>
      )}
      {/* A plain list: an <ol> adds its own "1." when copied, doubling the "1)" (M). */}
      <div role="list" hidden={folded} style={{ display: folded ? 'none' : 'flex', flexDirection: 'column', gap: 4 }}>
        {rows.map((r, i) => (
          <div
            role="listitem"
            key={r.key}
            data-testid={`upload-${r.key}`}
            style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap', minHeight: 30 }}
          >
            <span
              aria-label={r.done ? 'Uploaded' : 'Not uploaded'}
              style={{
                width: 20,
                height: 20,
                borderRadius: '50%',
                boxSizing: 'border-box',
                border: `2px solid ${r.done ? '#15803D' : S5_BRAND.borderStrong}`,
                background: r.done ? '#15803D' : 'transparent',
                color: '#FFFFFF',
                fontSize: 12,
                fontWeight: 800,
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                flex: '0 0 auto',
              }}
            >
              {r.done ? '✓' : ''}
            </span>
            <strong style={{ minWidth: 280 }}>
              {i + 1}) {r.label}
            </strong>
            {onUpload && (
              <button
                type="button"
                aria-label={`${r.done ? 'Replace' : 'Upload'} ${r.label}`}
                onClick={() => onUpload(r.key)}
                style={{
                  font: 'inherit',
                  fontSize: 12,
                  fontWeight: 700,
                  height: 28,
                  padding: '0 14px',
                  borderRadius: 999,
                  cursor: 'pointer',
                  border: r.done ? `1.5px solid ${S5_BRAND.borderStrong}` : 'none',
                  background: r.done ? S5_BRAND.surface : S5_BRAND.navy,
                  color: r.done ? S5_BRAND.ink : '#FFFFFF',
                }}
              >
                {r.done ? 'Replace' : 'Upload'}
              </button>
            )}
            <span style={{ color: r.done ? S5_BRAND.navyDark : S5_BRAND.inkMuted, fontSize: 13 }}>{r.status}</span>
          </div>
        ))}
      </div>
      {!folded && olderSeasons.length > 0 && (
        <span style={{ fontSize: 12, color: S5_BRAND.inkMuted }}>
          Also in use from older sheets:{' '}
          {olderSeasons
            .map(([id, used]) => `${evalSourceShort(id, currentSeasonId)} (${used} player${used === 1 ? '' : 's'})`)
            .join(', ')}
        </span>
      )}
    </section>
  );
}
