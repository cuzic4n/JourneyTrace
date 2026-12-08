import type { JourneyFlowNode } from './builder';

const STATIC_NODE_WIDTH = 140;
const STATIC_NODE_HEIGHT = 46;
const CARD_NODE_WIDTH = 252;
const CARD_BASE_HEIGHT = 96;
const CARD_PAGE_HEADER_HEIGHT = 26;
const CARD_PAGE_CHILD_ROW_HEIGHT = 26;
const CARD_INNER_TREE_HEIGHT = 58;
const CARD_EXCEPTION_CALLOUT_HEIGHT = 44;
const CARD_OUTCOMES_HEADER_HEIGHT = 16;
const CARD_OUTCOME_ROW_HEIGHT = 22;

const LAYOUT_SCALE_X = 1.5;
const LAYOUT_SCALE_Y = 1.45;
const MIN_NODE_GAP_X = 64;
const MIN_NODE_GAP_Y = 36;
const MAX_SEPARATION_PASSES = 12;

const EDGE_CLEARANCE_X = 20;
const EDGE_CLEARANCE_Y = 26;
const CURVE_NODE_CLEARANCE_Y = 34;
const MAX_AVOIDANCE_OFFSET = 360;

export interface NodeBox {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Estimates rendered dimensions for a React Flow journey node card or static pill.
 */
export function estimateNodeDimensions(node: JourneyFlowNode): { width: number; height: number } {
  const { data } = node;
  if (data.isStatic) {
    return { width: STATIC_NODE_WIDTH, height: STATIC_NODE_HEIGHT };
  }

  let height = CARD_BASE_HEIGHT;
  if (
    !data.isInferredCrash &&
    ((data.logExceptionCount ?? 0) > 0 || (data.nestedExceptionCount ?? 0) > 0) &&
    data.exceptionSummary
  ) {
    height += CARD_EXCEPTION_CALLOUT_HEIGHT;
  }
  if (data.pageChildren.length > 0) {
    height += CARD_PAGE_HEADER_HEIGHT + data.pageChildren.length * CARD_PAGE_CHILD_ROW_HEIGHT;
  }
  if (data.innerTreeName) {
    height += CARD_INNER_TREE_HEIGHT;
  }
  if (data.outcomes.length > 0) {
    height += CARD_OUTCOMES_HEADER_HEIGHT + data.outcomes.length * CARD_OUTCOME_ROW_HEIGHT;
  }

  return { width: CARD_NODE_WIDTH, height };
}

/**
 * Expands tight PingOne AIC canvas coordinates into readable spacing and
 * resolves any remaining card bounding-box overlaps while preserving topology.
 */
export function computeReadableNodePositions(
  nodes: JourneyFlowNode[],
): Map<string, { x: number; y: number }> {
  const result = new Map<string, { x: number; y: number }>();
  if (nodes.length === 0) {
    return result;
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  for (const node of nodes) {
    if (node.position.x < minX) minX = node.position.x;
    if (node.position.y < minY) minY = node.position.y;
  }

  interface PositionedBox extends NodeBox {
    rawX: number;
    rawY: number;
  }

  const boxes: PositionedBox[] = nodes.map((node) => {
    const dim = estimateNodeDimensions(node);
    return {
      id: node.id,
      rawX: node.position.x,
      rawY: node.position.y,
      x: minX + (node.position.x - minX) * LAYOUT_SCALE_X,
      y: minY + (node.position.y - minY) * LAYOUT_SCALE_Y,
      width: dim.width,
      height: dim.height,
    };
  });

  boxes.sort((a, b) => a.rawX - b.rawX || a.rawY - b.rawY || a.id.localeCompare(b.id));

  for (let pass = 0; pass < MAX_SEPARATION_PASSES; pass++) {
    let moved = false;

    for (let i = 0; i < boxes.length; i++) {
      const a = boxes[i];
      for (let j = i + 1; j < boxes.length; j++) {
        const b = boxes[j];

        const aCenterX = a.x + a.width / 2;
        const bCenterX = b.x + b.width / 2;
        const aCenterY = a.y + a.height / 2;
        const bCenterY = b.y + b.height / 2;

        const dx = bCenterX - aCenterX;
        const dy = bCenterY - aCenterY;

        const minSepX = (a.width + b.width) / 2 + MIN_NODE_GAP_X;
        const minSepY = (a.height + b.height) / 2 + MIN_NODE_GAP_Y;

        const overlapX = minSepX - Math.abs(dx);
        const overlapY = minSepY - Math.abs(dy);

        if (overlapX > 0 && overlapY > 0) {
          const stackedInColumn = Math.abs(b.rawX - a.rawX) < 60;
          if (stackedInColumn || overlapY < overlapX) {
            const dirY = dy === 0 ? (b.rawY >= a.rawY ? 1 : -1) : dy > 0 ? 1 : -1;
            b.y += dirY * overlapY;
          } else {
            const dirX = dx >= 0 ? 1 : -1;
            b.x += dirX * overlapX;
          }
          moved = true;
        }
      }
    }

    if (!moved) {
      break;
    }
  }

  for (const box of boxes) {
    result.set(box.id, {
      x: Math.round(box.x),
      y: Math.round(box.y),
    });
  }

  return result;
}

/**
 * Computes a vertical midpoint offset (in px) for a quadratic Bezier edge
 * (`M sx sy Q midX (midY + 2 * offset) tx ty`) when its straight chord passes
 * through one or more intermediate node cards. Returns 0 when unobstructed.
 */
export function computeEdgeAvoidanceOffset(
  sourceId: string,
  targetId: string,
  nodes: JourneyFlowNode[],
): number {
  if (!sourceId || !targetId || sourceId === targetId) {
    return 0;
  }

  const sourceNode = nodes.find((n) => n.id === sourceId);
  const targetNode = nodes.find((n) => n.id === targetId);
  if (!sourceNode || !targetNode) {
    return 0;
  }

  const srcDim = estimateNodeDimensions(sourceNode);
  const tgtDim = estimateNodeDimensions(targetNode);

  const sx = sourceNode.position.x + srcDim.width;
  const sy = sourceNode.position.y + srcDim.height / 2;
  const tx = targetNode.position.x;
  const ty = targetNode.position.y + tgtDim.height / 2;

  const spanX = tx - sx;
  if (Math.abs(spanX) < 20) {
    return 0;
  }

  const minEdgeX = Math.min(sx, tx);
  const maxEdgeX = Math.max(sx, tx);

  const obstructing: NodeBox[] = [];

  for (const other of nodes) {
    if (other.id === sourceId || other.id === targetId) {
      continue;
    }

    const dim = estimateNodeDimensions(other);
    const boxLeft = other.position.x - EDGE_CLEARANCE_X;
    const boxRight = other.position.x + dim.width + EDGE_CLEARANCE_X;

    if (boxRight < minEdgeX || boxLeft > maxEdgeX) {
      continue;
    }

    const boxTop = other.position.y - EDGE_CLEARANCE_Y;
    const boxBottom = other.position.y + dim.height + EDGE_CLEARANCE_Y;

    let intersects = false;
    const sampleCount = 15;
    for (let k = 0; k < sampleCount; k++) {
      const t = 0.12 + (k / (sampleCount - 1)) * 0.76;
      const px = sx + spanX * t;
      const py = sy + (ty - sy) * t;
      if (px >= boxLeft && px <= boxRight && py >= boxTop && py <= boxBottom) {
        intersects = true;
        break;
      }
    }

    if (intersects) {
      obstructing.push({
        id: other.id,
        x: other.position.x,
        y: other.position.y,
        width: dim.width,
        height: dim.height,
      });
    }
  }

  if (obstructing.length === 0) {
    return 0;
  }

  let requiredDownOffset = 0;
  let requiredUpOffset = 0;

  for (const obs of obstructing) {
    const startT = Math.max(0.15, Math.min(0.85, (obs.x - EDGE_CLEARANCE_X - sx) / spanX));
    const endT = Math.max(
      0.15,
      Math.min(0.85, (obs.x + obs.width + EDGE_CLEARANCE_X - sx) / spanX),
    );
    const tLow = Math.min(startT, endT);
    const tHigh = Math.max(startT, endT);

    for (let k = 0; k <= 4; k++) {
      const t = tLow + (tHigh - tLow) * (k / 4);
      const factor = 4 * t * (1 - t);
      if (factor <= 0.1) continue;

      const straightY = sy + (ty - sy) * t;
      const targetDownY = obs.y + obs.height + CURVE_NODE_CLEARANCE_Y;
      const targetUpY = obs.y - CURVE_NODE_CLEARANCE_Y;

      const downOffset = (targetDownY - straightY) / factor;
      const upOffset = (targetUpY - straightY) / factor;

      if (downOffset > requiredDownOffset) {
        requiredDownOffset = downOffset;
      }
      if (upOffset < requiredUpOffset) {
        requiredUpOffset = upOffset;
      }
    }
  }

  const absDown = Math.abs(requiredDownOffset);
  const absUp = Math.abs(requiredUpOffset);

  let chosen: number;
  if (absDown < absUp) {
    chosen = requiredDownOffset;
  } else if (absUp < absDown) {
    chosen = requiredUpOffset;
  } else {
    chosen = ty >= sy ? requiredDownOffset : requiredUpOffset;
  }

  const clamped = Math.max(-MAX_AVOIDANCE_OFFSET, Math.min(MAX_AVOIDANCE_OFFSET, chosen));
  return Math.round(clamped);
}

const UUID_OUTCOME_PREFIX_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}[-:]/i;

/**
 * Strips PingOne AIC's `PageNode` child UUID prefix (e.g.
 * `9ba5ab98-b1dc-4152-b3a9-cbf90ebe0140-outcome` -> `outcome`) for clean UI labels.
 */
export function formatOutcomeLabel(raw: string): string {
  const cleaned = raw.replace(UUID_OUTCOME_PREFIX_RE, '').trim();
  return cleaned || raw;
}

