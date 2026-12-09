export interface NodeMeasuredDimensions {
  width?: number;
  height?: number;
}

export type NodePositionMap = Record<string, { x: number; y: number }>;
export type NodeDimensionsMap = Record<string, NodeMeasuredDimensions>;

/**
 * Merges incoming React Flow dimension updates into a per-node map, returning
 * `prev` unchanged when every reported width and height already matches.
 */
export function mergeNodeDimensions(
  prev: NodeDimensionsMap,
  changes: ReadonlyArray<{ id: string; dimensions?: NodeMeasuredDimensions }>,
): NodeDimensionsMap {
  let next: NodeDimensionsMap | null = null;

  for (const change of changes) {
    if (!change.dimensions) continue;
    const { width, height } = change.dimensions;
    if (width === undefined && height === undefined) continue;

    const current = (next ?? prev)[change.id];
    if (current && current.width === width && current.height === height) {
      continue;
    }

    if (!next) next = { ...prev };
    next[change.id] = { width, height };
  }

  return next ?? prev;
}

/**
 * Merges live node coordinates from React Flow position changes, returning
 * `prev` unchanged when coordinates match existing entries.
 */
export function mergeLivePositions(
  prev: NodePositionMap,
  changes: ReadonlyArray<{ id: string; position?: { x: number; y: number } }>,
): NodePositionMap {
  let next: NodePositionMap | null = null;

  for (const change of changes) {
    if (!change.position) continue;
    const { x, y } = change.position;
    const current = (next ?? prev)[change.id];
    if (current && current.x === x && current.y === y) {
      continue;
    }

    if (!next) next = { ...prev };
    next[change.id] = { x, y };
  }

  return next ?? prev;
}

/**
 * Commits node positions only when a move has settled (`dragging !== true`),
 * keeping edge routing stable across active drag frames.
 */
export function mergeSettledPositions(
  prev: NodePositionMap,
  changes: ReadonlyArray<{ id: string; position?: { x: number; y: number }; dragging?: boolean }>,
): NodePositionMap {
  let next: NodePositionMap | null = null;

  for (const change of changes) {
    if (change.dragging === true || !change.position) continue;
    const { x, y } = change.position;
    const current = (next ?? prev)[change.id];
    if (current && current.x === x && current.y === y) {
      continue;
    }

    if (!next) next = { ...prev };
    next[change.id] = { x, y };
  }

  return next ?? prev;
}

/**
 * Tracks which nodes are currently mid-drag so React Flow keeps `dragging: true`
 * cleanly without forcing extra state churn when drag state is unchanged.
 */
export function updateDraggingNodeIds(
  prev: Record<string, true>,
  changes: ReadonlyArray<{ id: string; dragging?: boolean }>,
): Record<string, true> {
  let next: Record<string, true> | null = null;

  for (const change of changes) {
    if (typeof change.dragging !== 'boolean') continue;
    const current = next ?? prev;
    if (change.dragging) {
      if (current[change.id]) continue;
      if (!next) next = { ...prev };
      next[change.id] = true;
    } else {
      if (!current[change.id]) continue;
      if (!next) next = { ...prev };
      delete next[change.id];
    }
  }

  return next ?? prev;
}
