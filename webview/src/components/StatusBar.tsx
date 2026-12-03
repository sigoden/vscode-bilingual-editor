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
      <span>{counts.synced} synced</span>
      <span>{counts.outdated} outdated</span>
      <span>{counts.empty} empty</span>
      <span>{counts.manual} manual</span>
      <span>{counts.pending + counts.translating} translating</span>
      <span className={errors > 0 ? 'error-text' : ''}>{errors} errors</span>
      <span className="spacer" />
      {readOnly ? <span className="warning-text">read-only</span> : null}
      <span>
        queue: {queue.running}/{queue.maxConcurrency}
      </span>
    </footer>
  );
}
