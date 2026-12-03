import type { HostMessage, WebviewMessage } from '../../../src/editor/protocol';
import type { ScrollAnchor } from '../editor/applyRemote';

interface VsCodeApi {
  postMessage(message: unknown): void;
  getState(): unknown;
  setState(state: unknown): void;
}

declare global {
  function acquireVsCodeApi(): VsCodeApi;
}

const api = acquireVsCodeApi();

export function postMessage(message: WebviewMessage): void {
  api.postMessage(message);
}

export function onHostMessage(handler: (message: HostMessage) => void): () => void {
  const listener = (event: MessageEvent) => {
    handler(event.data as HostMessage);
  };
  window.addEventListener('message', listener);
  return () => window.removeEventListener('message', listener);
}

export interface SavedViewState {
  // Older sessions stored only the block id; treat that as a zero offset.
  scroll?: Record<string, ScrollAnchor | string>;
  dismissedBanners?: Record<string, boolean>;
}

export function getSavedState<T>(): T | undefined {
  return api.getState() as T | undefined;
}

export function saveState(state: unknown): void {
  api.setState(state);
}
