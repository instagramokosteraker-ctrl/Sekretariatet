import type { CompClass, Competitor } from '../types/sportident';

type SplitAnalysisCompetitor = Pick<
  Competitor,
  'classId' | 'status' | 'runningTimeSec' | 'validation'
>;
type SplitAnalysisClass = Pick<CompClass, 'id' | 'classFormat'>;

export function recomputeSplitRanks(
  competitors: SplitAnalysisCompetitor[],
  classes: SplitAnalysisClass[]
): void {
  for (const cls of classes) {
    if (cls.classFormat === 'ROGAINING') continue;
    const okRunners = competitors.filter(
      (competitor) =>
        competitor.classId === cls.id &&
        competitor.status === 'OK' &&
        competitor.validation
    );
    if (okRunners.length === 0) continue;

    const byCourse = new Map<string, SplitAnalysisCompetitor[]>();
    for (const runner of okRunners) {
      const key = runner.validation!.matchedCourseId ?? '__none__';
      const cohort = byCourse.get(key) ?? [];
      cohort.push(runner);
      byCourse.set(key, cohort);
    }

    for (const cohort of byCourse.values()) {
      const maxOrder = Math.max(
        0,
        ...cohort.flatMap((runner) =>
          runner.validation!.splits.map((split) => split.order)
        )
      );
      if (maxOrder === 0) continue;

      const bestLegByOrder = new Map<number, number>();
      const refLegByOrder = new Map<number, number>();

      for (let order = 1; order <= maxOrder; order += 1) {
        const legSplits = cohort
          .map((runner) =>
            runner.validation!.splits.find((split) => split.order === order)
          )
          .filter(
            (split) =>
              Boolean(split && split.legSec !== null && split.legSec >= 0)
          );

        if (legSplits.length > 0) {
          const sortedLegValues = legSplits
            .map((split) => split!.legSec!)
            .sort((left, right) => left - right);
          const bestLeg = sortedLegValues[0];
          bestLegByOrder.set(order, bestLeg);

          const topCount = Math.min(2, sortedLegValues.length);
          const referenceAverage =
            sortedLegValues.slice(0, topCount).reduce((sum, value) => sum + value, 0) /
            topCount;
          refLegByOrder.set(order, Math.max(8, referenceAverage));

          for (const split of legSplits) {
            split!.bestLegSec = bestLeg;
            split!.legRank = sortedLegValues.indexOf(split!.legSec!) + 1;
            split!.legBehindSec = split!.legSec! - bestLeg;
          }
        }

        const cumulativeSplits = cohort
          .map((runner) =>
            runner.validation!.splits.find((split) => split.order === order)
          )
          .filter(
            (split) =>
              Boolean(
                split &&
                  split.cumulativeSec !== null &&
                  split.cumulativeSec >= 0
              )
          );

        if (cumulativeSplits.length > 0) {
          const sortedCumulativeValues = cumulativeSplits
            .map((split) => split!.cumulativeSec!)
            .sort((left, right) => left - right);
          const bestCumulative = sortedCumulativeValues[0];
          for (const split of cumulativeSplits) {
            split!.cumulativeRank =
              sortedCumulativeValues.indexOf(split!.cumulativeSec!) + 1;
            split!.cumulativeBehindSec =
              split!.cumulativeSec! - bestCumulative;
          }
        }
      }

      let idealSum = 0;
      let hasAllActiveLegs = true;
      for (let order = 1; order <= maxOrder; order += 1) {
        const sample = cohort[0]?.validation?.splits.find(
          (split) => split.order === order
        );
        if (sample?.status === 'BROKEN_CTRL') continue;
        const bestLeg = bestLegByOrder.get(order);
        if (bestLeg === undefined) {
          hasAllActiveLegs = false;
          break;
        }
        idealSum += bestLeg;
      }
      const idealTimeSec = hasAllActiveLegs && idealSum > 0 ? idealSum : null;

      for (const runner of cohort) {
        const validation = runner.validation!;
        validation.idealTimeSec = idealTimeSec;

        if (cohort.length < 2) {
          for (const split of validation.splits) {
            split.timeLossSec = 0;
          }
          validation.totalTimeLossSec = 0;
          validation.mistakeFreeTimeSec = runner.runningTimeSec;
          continue;
        }

        const ratios: number[] = [];
        for (const split of validation.splits) {
          const referenceLeg = refLegByOrder.get(split.order);
          if (split.legSec !== null && split.legSec > 0 && referenceLeg) {
            ratios.push(split.legSec / referenceLeg);
          }
        }

        if (ratios.length === 0) {
          validation.totalTimeLossSec = 0;
          validation.mistakeFreeTimeSec = runner.runningTimeSec;
          continue;
        }

        const sortedRatios = [...ratios].sort((left, right) => left - right);
        const percentileIndex = Math.max(
          0,
          Math.floor((sortedRatios.length - 1) * 0.35)
        );
        const baselineRatio = sortedRatios[percentileIndex];

        let totalBom = 0;
        for (const split of validation.splits) {
          const referenceLeg = refLegByOrder.get(split.order);
          if (split.legSec !== null && referenceLeg) {
            const expectedSec = Math.round(referenceLeg * baselineRatio);
            const rawLoss = split.legSec - expectedSec;
            if ((split.legRank ?? 99) > 1 && rawLoss >= 12) {
              split.timeLossSec = rawLoss;
              totalBom += rawLoss;
            } else {
              split.timeLossSec = 0;
            }
          } else {
            split.timeLossSec = null;
          }
        }

        validation.totalTimeLossSec = totalBom;
        validation.mistakeFreeTimeSec =
          runner.runningTimeSec !== null
            ? Math.max(idealTimeSec ?? 0, runner.runningTimeSec - totalBom)
            : null;
      }
    }
  }
}
