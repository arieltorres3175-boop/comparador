const DAY_MS = 24 * 60 * 60 * 1000;

function validDate(value) {
  const time = value ? Date.parse(value) : NaN;
  return Number.isFinite(time) ? time : null;
}

function categoryKey(category) {
  return String(category?.id ?? '').trim();
}

function collectHistory(recentRuns) {
  const sampledAt = new Map();
  const failedAt = new Map();
  for (const run of Array.isArray(recentRuns) ? recentRuns : []) {
    const runTime = validDate(run.completedAt ?? run.startedAt);
    for (const category of Array.isArray(run.sampledCategories) ? run.sampledCategories : []) {
      const key = categoryKey(category);
      if (!key) continue;
      const previous = sampledAt.get(key);
      if (previous == null || (runTime != null && runTime > previous)) sampledAt.set(key, runTime);
    }
    for (const failure of Array.isArray(run.failureDetails) ? run.failureDetails : []) {
      const key = String(failure?.categoryId ?? failure?.category_id ?? '').trim();
      if (!key) continue;
      const previous = failedAt.get(key);
      if (previous == null || (runTime != null && runTime > previous)) failedAt.set(key, runTime);
    }
  }
  return { sampledAt, failedAt };
}

/**
 * Ranks leaf categories using only observed catalogue evidence and recent
 * harvest history. This is a scheduling heuristic, never a completeness claim.
 */
export function prioritizeCatalogCategories({
  categories = [],
  categoryCoverage = [],
  recentRuns = [],
  now = Date.now(),
} = {}) {
  const coverageById = new Map(
    (Array.isArray(categoryCoverage) ? categoryCoverage : [])
      .filter((item) => categoryKey(item))
      .map((item) => [categoryKey(item), item]),
  );
  const { sampledAt, failedAt } = collectHistory(recentRuns);
  const uniqueCategories = [];
  const seenCategoryIds = new Set();
  for (const category of Array.isArray(categories) ? categories : []) {
    const id = categoryKey(category);
    if (!id || seenCategoryIds.has(id)) continue;
    seenCategoryIds.add(id);
    uniqueCategories.push(category);
  }
  const ranked = uniqueCategories.map((category) => {
    const id = categoryKey(category);
    const coverage = coverageById.get(id);
    const productCount = Math.max(0, Number(coverage?.product_count ?? coverage?.productCount ?? 0) || 0);
    const lastSeen = validDate(coverage?.last_seen_at ?? coverage?.lastSeenAt);
    const lastSampled = sampledAt.get(id) ?? null;
    const lastFailed = failedAt.get(id) ?? null;
    const neverObserved = !coverage || productCount === 0;
    const daysSinceSeen = lastSeen == null ? null : Math.max(0, (now - lastSeen) / DAY_MS);
    const daysSinceSample = lastSampled == null ? null : Math.max(0, (now - lastSampled) / DAY_MS);
    const daysSinceFailure = lastFailed == null ? null : Math.max(0, (now - lastFailed) / DAY_MS);

    let score = 0;
    const reasons = [];
    if (neverObserved) {
      score += 100;
      reasons.push('sin_productos_observados');
    } else if (productCount < 5) {
      score += 65;
      reasons.push('cobertura_muy_baja');
    } else if (productCount < 20) {
      score += 40;
      reasons.push('cobertura_baja');
    } else if (productCount < 100) {
      score += 20;
      reasons.push('cobertura_media');
    } else {
      reasons.push('cobertura_observada');
    }

    if (daysSinceSeen != null) {
      const staleBoost = Math.min(45, daysSinceSeen * 1.5);
      if (staleBoost >= 3) reasons.push('datos_antiguos');
      score += staleBoost;
    } else {
      score += 15;
    }

    if (daysSinceFailure != null && daysSinceFailure < 14) {
      score += Math.max(120, 180 - daysSinceFailure * 3);
      reasons.push('reintentar_fallo_reciente');
    }

    if (daysSinceSample != null && daysSinceSample < 2) {
      score -= 55;
      reasons.push('muestreada_recientemente');
    } else if (daysSinceSample != null && daysSinceSample < 7) {
      score -= 20;
    } else if (daysSinceSample == null) {
      score += 25;
      reasons.push('nunca_muestreada');
    }

    return {
      ...category,
      priorityScore: Math.round(score * 100) / 100,
      priorityReasons: reasons,
      observedProducts: productCount,
      lastSeenAt: coverage?.last_seen_at ?? coverage?.lastSeenAt ?? null,
    };
  });

  return ranked.sort((a, b) =>
    b.priorityScore - a.priorityScore ||
    String(a.name ?? '').localeCompare(String(b.name ?? ''), 'es') ||
    categoryKey(a).localeCompare(categoryKey(b), 'en'));
}
