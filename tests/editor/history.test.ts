import { describe, expect, it } from 'vitest';
import { DocumentHistory } from '../../src/editor/history';

describe('document history', () => {
  it('restores recorded states in order', () => {
    const history = new DocumentHistory();
    history.record('one');
    history.record('two');

    expect(history.canUndo).toBe(true);
    expect(history.undo('three')).toBe('two');
    expect(history.undo('two')).toBe('one');
    expect(history.undo('one')).toBeUndefined();
    expect(history.canUndo).toBe(false);
  });

  it('redoes states after undo and clears redo on a new edit', () => {
    const history = new DocumentHistory();
    history.record('one');
    expect(history.undo('two')).toBe('one');
    expect(history.redo('one')).toBe('two');
    expect(history.redo('two')).toBeUndefined();

    expect(history.undo('two')).toBe('one');
    expect(history.canRedo).toBe(true);
    history.record('one');
    expect(history.canRedo).toBe(false);
  });

  it('ignores empty and consecutive duplicate states', () => {
    const history = new DocumentHistory();
    history.record('');
    history.record('one');
    history.record('one');
    expect(history.undo('two')).toBe('one');
    expect(history.canUndo).toBe(false);
  });

  it('drops the oldest states when the limit is reached', () => {
    const history = new DocumentHistory(2);
    history.record('one');
    history.record('two');
    history.record('three');
    expect(history.undo('four')).toBe('three');
    expect(history.undo('three')).toBe('two');
    expect(history.undo('two')).toBeUndefined();
  });

  it('forgets everything on reset', () => {
    const history = new DocumentHistory();
    history.record('one');
    history.reset();
    expect(history.canUndo).toBe(false);
    expect(history.undo('two')).toBeUndefined();
  });
});
