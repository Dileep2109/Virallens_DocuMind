export type FusionInput = {
  id: string;
  cosineDistance?: number;
};

export type FusedRank = {
  id: string;
  semanticRank: number | null;
  fullTextRank: number | null;
  cosineDistance: number | null;
  rrfScore: number;
};

function rankScore(rank: number | null, rrfK: number): number {
  return rank === null ? 0 : 1 / (rrfK + rank);
}

export function fuseByReciprocalRank(semantic: FusionInput[], lexicalIds: string[], rrfK: number): FusedRank[] {
  if (rrfK < 1) {
    throw new Error("RRF constant must be positive.");
  }

  const semanticRank = new Map<string, { rank: number; cosineDistance: number | null }>();
  semantic.forEach((item, index) => {
    if (!semanticRank.has(item.id)) {
      const distance = item.cosineDistance;
      semanticRank.set(item.id, {
        rank: index + 1,
        cosineDistance: distance !== undefined && Number.isFinite(distance) ? distance : null,
      });
    }
  });

  const fullTextRank = new Map<string, number>();
  lexicalIds.forEach((id, index) => {
    if (!fullTextRank.has(id)) {
      fullTextRank.set(id, index + 1);
    }
  });

  const ids = new Set<string>([...semanticRank.keys(), ...fullTextRank.keys()]);
  const fused: FusedRank[] = [...ids].map((id) => {
    const semanticMatch = semanticRank.get(id);
    const lexicalMatch = fullTextRank.get(id) ?? null;
    const semanticPosition = semanticMatch?.rank ?? null;
    return {
      id,
      semanticRank: semanticPosition,
      fullTextRank: lexicalMatch,
      cosineDistance: semanticMatch?.cosineDistance ?? null,
      rrfScore: rankScore(semanticPosition, rrfK) + rankScore(lexicalMatch, rrfK),
    };
  });

  fused.sort((left, right) => {
    if (right.rrfScore !== left.rrfScore) {
      return right.rrfScore - left.rrfScore;
    }
    const leftBest = Math.min(left.semanticRank ?? Number.POSITIVE_INFINITY, left.fullTextRank ?? Number.POSITIVE_INFINITY);
    const rightBest = Math.min(right.semanticRank ?? Number.POSITIVE_INFINITY, right.fullTextRank ?? Number.POSITIVE_INFINITY);
    if (leftBest !== rightBest) {
      return leftBest - rightBest;
    }
    return left.id < right.id ? -1 : left.id > right.id ? 1 : 0;
  });

  return fused;
}

const tokenPattern = /[\p{L}\p{N}]{3,}/gu;

export function contentTokens(value: string): Set<string> {
  return new Set(value.toLowerCase().match(tokenPattern) ?? []);
}

export function tokenOverlap(left: string, right: string): number {
  const leftTokens = contentTokens(left);
  const rightTokens = contentTokens(right);
  if (leftTokens.size === 0 || rightTokens.size === 0) {
    return 0;
  }
  let shared = 0;
  for (const token of leftTokens) {
    if (rightTokens.has(token)) {
      shared += 1;
    }
  }
  const union = leftTokens.size + rightTokens.size - shared;
  return union === 0 ? 0 : shared / union;
}
