import { Download } from 'lucide-react';
import {
  divisionBackupJson,
  draftBoardCsv,
  exportFileName,
  playerDetailsCsv,
  teamRostersCsv,
  type DerivedDraftState,
  type DivisionConfig,
  type DivisionMember,
  type LivePick,
  type PreDraftPick,
  type RoundSuggestion,
} from '../../core';
import { downloadTextFile } from '../shared/downloadFile';
import { BRAND } from '../shared/theme';

export interface ExportMenuModalProps {
  config: DivisionConfig;
  derived: DerivedDraftState;
  members: readonly DivisionMember[];
  roundSuggestions: readonly RoundSuggestion[];
  exportedBy: string;
  onClose: () => void;
}

/**
 * Pure client-side CSV / JSON export modal wired to `core/export.ts` (works even offline).
 */
export function ExportMenuModal({
  config,
  derived,
  members,
  roundSuggestions,
  exportedBy,
  onClose,
}: ExportMenuModalProps) {
  const now = Date.now();

  // Reconstruct preDraft & live picks from derived.board for the backup JSON
  const preDraft: PreDraftPick[] = [];
  const picks: LivePick[] = [];
  for (const entry of Object.values(derived.board)) {
    if (entry.source === 'pre_draft') {
      preDraft.push({
        slotKey: entry.slotKey,
        round: entry.round,
        teamId: entry.teamId,
        playerId: entry.playerId,
        by: exportedBy,
        at: now,
      });
    } else if (typeof entry.pickNumber === 'number') {
      picks.push({
        n: entry.pickNumber,
        round: entry.round,
        teamId: entry.teamId,
        playerId: entry.playerId,
        ...(entry.linkedToPick !== undefined ? { linkedToPick: entry.linkedToPick } : {}),
        ...(entry.conflictOverride ? { conflictOverride: true } : {}),
        by: exportedBy,
        at: now,
      });
    }
  }

  const options = [
    {
      label: 'Draft Board CSV',
      desc: 'Teams × rounds grid plus Total Min-Max, Player Count, and Avg Min-Max.',
      run: () =>
        downloadTextFile(
          exportFileName(config, 'board', now),
          draftBoardCsv(config, derived),
          'text/csv;charset=utf-8',
        ),
    },
    {
      label: 'Team Rosters CSV',
      desc: 'One row per drafted player by team and round, showing how each player was placed.',
      run: () =>
        downloadTextFile(
          exportFileName(config, 'rosters', now),
          teamRostersCsv(config, derived),
          'text/csv;charset=utf-8',
        ),
    },
    {
      label: 'Collated Player Details CSV',
      desc: 'Full ranked pool with raw ratings, adjustments, Min-Max, notes, and team placement.',
      run: () =>
        downloadTextFile(
          exportFileName(config, 'players', now),
          playerDetailsCsv(config, derived),
          'text/csv;charset=utf-8',
        ),
    },
    {
      label: 'Full Division Backup (JSON)',
      desc: 'Complete snapshot of division config, players, picks, members, and suggestions.',
      run: () => {
        const storedPlayers = derived.pool.map(
          ({
            rawOverall: _ro,
            effectiveRating: _er,
            normalizedScore: _ns,
            fullPoolRank: _r,
            fullPoolProjectedRound: _pr,
            needsPitchingEval: _np,
            ...player
          }) => player,
        );
        downloadTextFile(
          exportFileName(config, 'backup', now),
          divisionBackupJson(
            {
              config,
              players: storedPlayers,
              preDraft,
              picks,
              members,
              suggestions: roundSuggestions,
            },
            exportedBy,
            now,
          ),
          'application/json;charset=utf-8',
        );
      },
    },
  ];

  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        background: 'rgba(18, 22, 28, 0.45)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export draft data"
        onClick={(ev) => ev.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: 460,
          background: BRAND.surface,
          borderRadius: 16,
          padding: 24,
          display: 'flex',
          flexDirection: 'column',
          gap: 12,
          boxShadow: '0 20px 50px rgba(15, 23, 42, 0.25)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>Export draft data</h2>
          <button
            type="button"
            onClick={onClose}
            style={{
              font: 'inherit',
              fontSize: 13,
              fontWeight: 600,
              border: 'none',
              background: 'transparent',
              color: BRAND.inkMuted,
              cursor: 'pointer',
            }}
          >
            Close
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {options.map((opt) => (
            <button
              key={opt.label}
              type="button"
              onClick={() => {
                opt.run();
                onClose();
              }}
              style={{
                font: 'inherit',
                textAlign: 'left',
                padding: '12px 14px',
                borderRadius: 10,
                border: `1px solid ${BRAND.border}`,
                background: BRAND.surface,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <span style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                <span style={{ fontSize: 14, fontWeight: 700, color: BRAND.ink }}>{opt.label}</span>
                <span style={{ fontSize: 12, color: BRAND.inkMuted }}>{opt.desc}</span>
              </span>
              <Download size={16} style={{ color: BRAND.navy, flexShrink: 0 }} aria-hidden="true" />
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
