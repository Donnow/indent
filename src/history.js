// History owns its frames. A change array may still be queued for IndexedDB.
export function createHistory(now = Date.now) {
  const undo = [],
    redo = [];
  let lastEdit = null;

  function endGroup() {
    lastEdit = null;
  }
  function record(frame) {
    const { group, changes } = frame;
    const last = undo.at(-1),
      time = now();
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
      last.changes = [[id, before, changes[0][2]]];
    } else {
      undo.push({ ...frame });
      if (undo.length > 100) undo.shift();
    }
    lastEdit = time;
    redo.length = 0;
  }

  function restore(model, forward = false) {
    const stack = forward ? redo : undo;
    const item = stack.at(-1);
    if (!item) return;
    const changes = model.apply(item.changes, forward ? 2 : 1);
    endGroup();
    stack.pop();
    (forward ? undo : redo).push(item);
    return { item, changes };
  }

  function clear() {
    endGroup();
    undo.length = redo.length = 0;
  }
  return { record, restore, clear, endGroup };
}
