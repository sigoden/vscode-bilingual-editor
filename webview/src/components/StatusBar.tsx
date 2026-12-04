import type { BlockStatus, BilingualDocument } from '../../../src/document/model';
import { countStatuses } from '../../../src/document/status';
import { unitIds } from '../../../src/document/units';

interface StatusBarProps {
  doc: BilingualDocument;
  statuses: Record<string, BlockStatus>;
  queue: { running: number; maxConcurrency: number; pending: number };
  readOnly: boolean;
}

export function StatusBar({ doc, statuses, queue, readOnly }: StatusBarProps) {
  const ids = unitIds(doc.blocks);
  const counts = countStatuses(ids.map((id) => statuses[id]).filter((value): value is BlockStatus => !!value));
  const errors = counts.error;
  return (
    <footer className="status-bar">
      <span title="Translation matches the current source text">
        {counts.synced} synced
      </span>
      <span title="Source text changed after the last translation">{counts.outdated} outdated</span>
      <span title="Target text is empty and still needs a translation">{counts.empty} empty</span>
      <span title="Target was edited manually and is not overwritten automatically">
        {counts.manual} manual
      </span>
      <span title="Units queued or currently being translated">
        {counts.pending + counts.translating} translating
      </span>
      <span
        className={errors > 0 ? 'error-text' : ''}
        title="Units whose last translation failed"
      >
        {errors} errors
      </span>
      <span className="spacer" />
      {readOnly ? (
        <span className="warning-text" title="The document cannot be edited right now">
          read-only
        </span>
      ) : null}
      <span title={`${queue.pending} units waiting; up to ${queue.maxConcurrency} run at once`}>
        queue: {queue.running}/{queue.maxConcurrency}
      </span>
    </footer>
  );
}
