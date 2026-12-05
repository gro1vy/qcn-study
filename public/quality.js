export function assessAnswers(answers) {
  const countsByPosition = new Map();
  let maxSamePositionCount = 0;
  let fastAnswers = 0;
  for (const {position, ms} of answers) {
    const count = (countsByPosition.get(position) ?? 0) + 1;
    countsByPosition.set(position, count);
    maxSamePositionCount = Math.max(maxSamePositionCount, count);
    if (ms < 1500) fastAnswers++;
  }
  return {
    suspicious: maxSamePositionCount > 6 || fastAnswers > 6,
    maxSamePositionCount,
    fastAnswers,
  };
}
