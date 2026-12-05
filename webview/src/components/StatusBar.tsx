import { useEffect, useRef, useState } from 'react';
import type { BlockStatus, BilingualDocument } from '../../../src/document/model';
import { countStatuses } from '../../../src/document/status';
import { unitHasMissingTarget, unitIds } from '../../../src/document/units';
import { postMessage } from '../bridge/messages';
import type { QueueState } from '../bridge/messages';

/** How long the finished state stays visible before the fill fades out. */
const HOLD_MS = 2000;

type BatchPhase = 'hidden' | 'active' | 'complete' | 'failed';

interface BatchProgress {
  phase: BatchPhase;
  percent: number;
  failed: number;
}

/**
 * Derives the document-wide batch state from the queue counters. Single-unit
 * translations stay hidden, and a finished batch keeps its confirmation for a
 * short hold so "done" is distinguishable from "still translating".
 */
function useBatchProgress(queue: QueueState): BatchProgress {
  const active = queue.total >= 2 && queue.running + queue.pending > 0;
  const [settled, setSettled] = useState<{ failed: number } | null>(null);
  const wasActive = useRef(false);

  useEffect(() => {
    if (active) {
      wasActive.current = true;
      setSettled(null);
      return;
    }
    if (!wasActive.current) {
      return;
    }
    wasActive.current = false;
    if (queue.total >= 2 && queue.completed >= queue.total) {
      setSettled({ failed: queue.failed });
    }
  }, [active, queue.completed, queue.failed, queue.total]);

  useEffect(() => {
    if (!settled) {
      return;
    }
    const timer = setTimeout(() => setSettled(null), HOLD_MS);
    return () => clearTimeout(timer);
  }, [settled]);

  const phase: BatchPhase = active ? 'active' : settled ? (settled.failed > 0 ? 'failed' : 'complete') : 'hidden';
  const percent = active
    ? queue.total > 0
      ? Math.min(100, (queue.completed / queue.total) * 100)
      : 0
    : settled
      ? 100
      : 0;
  return {
    phase,
    percent,
    failed: settled?.failed ?? (active ? queue.failed : 0),
  };
}

interface StatusBarProps {
  doc: BilingualDocument;
  statuses: Record<string, BlockStatus>;
  queue: QueueState;
  readOnly: boolean;
}

export function StatusBar({ doc, statuses, queue, readOnly }: StatusBarProps) {
  const ids = unitIds(doc.blocks);
  const counts = countStatuses(ids.map((id) => statuses[id]).filter((value): value is BlockStatus => !!value));
  const primary = doc.meta.primaryLang;
  const secondary = doc.meta.secondaryLang;
  const actionableEmpty = ids.filter(
    (id) =>
      statuses[id] === 'empty' &&
      unitHasMissingTarget(doc.blocks, id, primary, secondary),
  ).length;
  const errors = counts.error;
  const progress = useBatchProgress(queue);

  const progressText =
    progress.phase === 'active'
      ? `progress: ${queue.completed}/${queue.total}`
      : progress.phase === 'failed'
        ? `progress: ${queue.total}/${queue.total} \u00b7 ${progress.failed} failed`
        : progress.phase === 'complete'
          ? `progress: ${queue.total}/${queue.total}`
          : `queue: ${queue.running}/${queue.maxConcurrency}`;

  const progressTitle =
    progress.phase === 'active'
      ? `${queue.completed} of ${queue.total} units finished; ${queue.pending} waiting; up to ${queue.maxConcurrency} run at once`
      : progress.phase === 'failed'
        ? `${queue.total} units finished; ${progress.failed} failed`
        : progress.phase === 'complete'
          ? `${queue.total} units translated`
          : `${queue.pending} units waiting; up to ${queue.maxConcurrency} run at once`;

  return (
    <footer className="status-bar" data-progress={progress.phase}>
      <span
        className="status-bar-progress"
        style={{ width: `${progress.percent}%` }}
        aria-hidden="true"
      />
      <span title="Translation matches the current source text">
        {counts.synced} synced
      </span>
      <span title="Source text changed after the last translation">{counts.outdated} outdated</span>
      <button
        type="button"
        className="status-bar-action"
        disabled={actionableEmpty === 0}
        title="Source text exists but the target is empty. Click to translate missing blocks."
        onClick={() => postMessage({ type: 'translateMissing' })}
      >
        {actionableEmpty} empty
      </button>
      <span title="Target was edited manually and is not overwritten automatically">
        {counts.manual} manual
      </span>
      <span title="Units queued or currently being translated">
        {counts.pending + counts.translating} translating
      </span>
      <button
        type="button"
        className={`status-bar-action${errors > 0 ? ' error-text' : ''}`}
        disabled={errors === 0}
        title="Units whose last translation failed. Click to retry missing or stale blocks."
        onClick={() => postMessage({ type: 'translateMissing' })}
      >
        {errors} errors
      </button>
      <span className="spacer" />
      {readOnly ? (
        <span className="warning-text" title="The document cannot be edited right now">
          read-only
        </span>
      ) : null}
      <span className="status-bar-progress-text" title={progressTitle} aria-live="polite">
        {progressText}
      </span>
    </footer>
  );
}
