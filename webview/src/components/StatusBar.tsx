import type { BlockStatus, BilingualDocument } from '../../../src/document/model';
import { countStatuses } from '../../../src/document/status';

interface StatusBarProps {
  doc: BilingualDocument;
  statuses: Record<string, BlockStatus>;
  queue: { running: number; maxConcurrency: number; pending: number };
  readOnly: boolean;
}

function unitIds(doc: BilingualDocument): string[] {
  const ids: string[] = [];
  const visit = (nodes: BilingualDocument['blocks']) => {
    for (const node of nodes) {
      if (node.type === 'table') {
        for (const row of node.children) {
          if (row.type === 'tableRow') {
            ids.push(row.id);
          }
        }
        continue;
      }
      if (node.type === 'image') {
        if (Object.keys(node.alt).length > 0) {
          ids.push(node.id);
        }
        continue;
      }
      if (node.type === 'codeBlock') {
        if (Object.keys(node.langs).length > 0) {
          ids.push(node.id);
        }
        continue;
      }
      if (node.type === 'heading' || node.type === 'paragraph') {
        ids.push(node.id);
        continue;
      }
      if ('children' in node) {
        visit(node.children);
      }
    }
  };
  visit(doc.blocks);
  return ids;
}

export function StatusBar({ doc, statuses, queue, readOnly }: StatusBarProps) {
  const ids = unitIds(doc);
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
