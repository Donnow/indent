import type {
  NodeChange,
  Op,
  StoredNode,
} from "@indent/shared/domain/outline.d.ts";
import type { Outline } from "@indent/shared/domain/model.ts";
import {
  applyOpToMap,
  compileChangesToOps,
  toStoredNode,
} from "@indent/shared/domain/ops.ts";
import { rebaseHistoryStack } from "@indent/shared/domain/rebase.ts";

export interface Frame {
  changes: NodeChange[];
  ops?: Op[];
  inverseOps?: Op[];
  label: string;
  group: string;
  current: string;
  focus?: string;
  field?: string;
  pos?: number;
}

interface StoredFrame extends Frame {
  ops: Op[];
  inverseOps: Op[];
}

function compilePair(changes: NodeChange[]): { ops: Op[]; inverseOps: Op[] } {
  const storedChanges: [
    string,
    StoredNode | undefined,
    StoredNode | undefined,
  ][] = changes.map(([id, b, a]) => [
    id,
    b ? toStoredNode(b) : undefined,
    a ? toStoredNode(a) : undefined,
  ]);
  const ops = compileChangesToOps(storedChanges);
  const scratch = new Map<string, StoredNode>();
  for (const [id, b] of storedChanges) {
    if (b) scratch.set(id, b);
  }
  const inverseOps: Op[] = [];
  for (const op of ops) {
    inverseOps.push(applyOpToMap(scratch, op).inverse);
  }
  inverseOps.reverse();
  return { ops, inverseOps };
}

// History owns its frames. Each frame tracks semantic ops/inverseOps so
// external changes from other tabs/devices only invalidate truly conflicting
// frames instead of wiping unrelated undo history.
export function createHistory(now = Date.now) {
  let undo: StoredFrame[] = [];
  let redo: StoredFrame[] = [];
  let lastEdit: number | null = null;

  function endGroup() {
    lastEdit = null;
  }

  function record(frame: Frame) {
    const { group, changes } = frame;
    const last = undo.at(-1);
    const time = now();
    if (
      group &&
      last?.group === group &&
      lastEdit !== null &&
      time - lastEdit < 800 &&
      last.changes.length === 1 &&
      changes.length === 1 &&
      last.changes[0][0] === changes[0][0]
    ) {
      const [id, before] = last.changes[0];
      const mergedChanges: NodeChange[] = [[id, before, changes[0][2]]];
      const compiled = compilePair(mergedChanges);
      last.changes = mergedChanges;
      last.ops = compiled.ops;
      last.inverseOps = compiled.inverseOps;
    } else {
      const compiled =
        frame.ops && frame.inverseOps
          ? { ops: frame.ops, inverseOps: frame.inverseOps }
          : compilePair(changes);
      undo.push({
        ...frame,
        ops: compiled.ops,
        inverseOps: compiled.inverseOps,
      });
      if (undo.length > 100) undo.shift();
    }
    lastEdit = time;
    redo.length = 0;
  }

  function restore(model: Outline, forward = false) {
    const stack = forward ? redo : undo;
    const item = stack.at(-1);
    if (!item) return;
    const targetOps = forward ? item.ops : item.inverseOps;
    const { changes, inverseOps } = model.applyOps(targetOps);
    endGroup();
    stack.pop();
    const updated: StoredFrame = {
      ...item,
      ops: forward ? targetOps : inverseOps,
      inverseOps: forward ? inverseOps : targetOps,
    };
    (forward ? undo : redo).push(updated);
    return { item: updated, changes, ops: targetOps, inverseOps };
  }

  function rebase(remoteOps: Op[]) {
    if (!remoteOps.length) return;
    endGroup();
    undo = rebaseHistoryStack(undo, remoteOps);
    redo = rebaseHistoryStack(redo, remoteOps);
  }

  function clear() {
    endGroup();
    undo.length = redo.length = 0;
  }

  return {
    record,
    restore,
    rebase,
    clear,
    endGroup,
    canUndo: () => undo.length > 0,
    canRedo: () => redo.length > 0,
  };
}
