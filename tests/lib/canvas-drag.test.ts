import { describe, expect, it } from 'vitest';
import {
  mergeLivePositions,
  mergeNodeDimensions,
  mergeSettledPositions,
  updateDraggingNodeIds,
  type NodeDimensionsMap,
  type NodePositionMap,
} from '@/lib/graph/canvas-drag';

describe('canvas-drag helpers', () => {
  it('merges node dimensions and preserves object identity when unchanged', () => {
    const empty: NodeDimensionsMap = {};
    const first = mergeNodeDimensions(empty, [
      { id: 'n1', dimensions: { width: 252, height: 140 } },
      { id: 'n2' },
    ]);
    expect(first).toEqual({ n1: { width: 252, height: 140 } });

    const unchanged = mergeNodeDimensions(first, [
      { id: 'n1', dimensions: { width: 252, height: 140 } },
    ]);
    expect(unchanged).toBe(first);

    const resized = mergeNodeDimensions(first, [
      { id: 'n1', dimensions: { width: 252, height: 162 } },
    ]);
    expect(resized).not.toBe(first);
    expect(resized.n1).toEqual({ width: 252, height: 162 });
  });

  it('tracks live drag coordinates while keeping settled positions frozen until drop', () => {
    const initial: NodePositionMap = { n1: { x: 10, y: 20 } };

    // Mid-drag position event updates live positions but leaves settled positions untouched.
    const dragFrame = [{ id: 'n1', position: { x: 80, y: 95 }, dragging: true }];
    const nextLive = mergeLivePositions(initial, dragFrame);
    const nextSettled = mergeSettledPositions(initial, dragFrame);

    expect(nextLive.n1).toEqual({ x: 80, y: 95 });
    expect(nextSettled).toBe(initial);

    // Repeating exact same coordinates keeps live position map reference identical.
    expect(mergeLivePositions(nextLive, dragFrame)).toBe(nextLive);

    // Dropping the node (`dragging: false`) commits settled position.
    const dropFrame = [{ id: 'n1', position: { x: 120, y: 140 }, dragging: false }];
    const settledAfterDrop = mergeSettledPositions(nextSettled, dropFrame);
    expect(settledAfterDrop).toEqual({ n1: { x: 120, y: 140 } });

    // Non-drag position move (`dragging` omitted) commits immediately.
    const keyboardMove = [{ id: 'n2', position: { x: 300, y: 40 } }];
    expect(mergeSettledPositions(settledAfterDrop, keyboardMove)).toEqual({
      n1: { x: 120, y: 140 },
      n2: { x: 300, y: 40 },
    });
  });

  it('tracks active dragging node IDs without unnecessary allocations', () => {
    const empty: Record<string, true> = {};
    const started = updateDraggingNodeIds(empty, [{ id: 'n1', dragging: true }]);
    expect(started).toEqual({ n1: true });
    expect(updateDraggingNodeIds(started, [{ id: 'n1', dragging: true }])).toBe(started);

    const stopped = updateDraggingNodeIds(started, [{ id: 'n1', dragging: false }]);
    expect(stopped).toEqual({});
    expect(updateDraggingNodeIds(stopped, [{ id: 'n1', dragging: false }])).toBe(stopped);
  });
});
