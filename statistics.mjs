export const orders = {
  A: ['low', 'high', 'conflict'], B: ['high', 'low', 'conflict'],
  C: ['conflict', 'low', 'high'], D: ['conflict', 'high', 'low'],
};

const condition = (id, label, matches) => ({id, label, matches});
const contrastGroup = (variant, label) => ({
  label,
  conditions: ['high', 'low'].map(block => condition(
    `${variant}-${block}`,
    block === 'high' ? 'Более контрастные цвета' : 'Менее контрастные цвета',
    task => task.condition.startsWith(`${variant}-`) && task.block === block,
  )),
});
const hypotheses = [
  {
    title: 'Влияние контраста',
    note: 'Более контрастные цвета сильнее выделяются на шуме. Число и формы фигур в парах совпадают. Раскладки различаются.',
    groups: [contrastGroup(1, 'Вариант 1 · Одна форма и один цвет'), contrastGroup(2, 'Вариант 2 · Одна форма, разные цвета')],
  },
  {
    title: 'Вопрос о форме или о цвете',
    note: 'Вариант 1. Вопросы о форме и о цвете задавались к разным картинкам с разным числом фигур.',
    groups: [{conditions: [
      condition('shape-only', 'Только форма', task => task.condition === '1-shape'),
      condition('color-only', 'Только цвет', task => task.condition === '1-color'),
    ]}],
  },
  {
    title: 'Конфликт формы или цвета',
    note: 'Под вопрос подходят только контуры. В варианте 3 у залитых целевых фигур другая форма, а в варианте 4 — другой цвет.',
    distribution: true,
    groups: [{conditions: [
      condition('shape-conflict', 'Конфликт формы', task => task.condition.startsWith('3-')),
      condition('color-conflict', 'Конфликт цвета', task => task.condition.startsWith('4-')),
    ]}],
  },
  {
    title: 'Порядок заданий с конфликтом',
    note: 'Сравниваем ответы на те же задания с конфликтом, показанные в начале или в конце полного теста.',
    distribution: true,
    orderEffect: true,
    groups: [{conditions: [
      condition('conflict-first', 'В начале теста', (task, cohort) => task.block === 'conflict' && orders[cohort]?.[0] === 'conflict'),
      condition('conflict-last', 'В конце теста', (task, cohort) => task.block === 'conflict' && orders[cohort]?.at(-1) === 'conflict'),
    ]}],
  },
  {
    title: 'Порядок контраста',
    note: 'Сравниваем ответы на четыре менее контрастные картинки, которые показывали до или после более контрастных.',
    orderEffect: true,
    groups: [{conditions: [
      condition('low-before-high', 'До более контрастных', (task, cohort) => task.block === 'low' && lowBeforeHigh(cohort) === true),
      condition('low-after-high', 'После более контрастных', (task, cohort) => task.block === 'low' && lowBeforeHigh(cohort) === false),
    ]}],
  },
];

function lowBeforeHigh(cohort) {
  const order = orders[cohort];
  return order && order.indexOf('low') < order.indexOf('high');
}

const conditions = hypotheses.flatMap(hypothesis => hypothesis.groups.flatMap(group => group.conditions));
const minimumParticipants = 5;

function tally(attempts, taskById) {
  const result = new Map(conditions.map(({id}) => [id, {samples: 0, counts: [0, 0, 0, 0]}]));

  for (const {cohort, answers, own} of attempts) {
    const seen = new Set();
    for (const {id, value} of answers) {
      const task = taskById.get(id);
      if (!task?.options.includes(value)) continue;
      const category = value === task.keys.literal ? 0 : value === task.keys.pragmatic ? 1 : value === 0 ? 2 : 3;
      for (const condition of conditions) {
        if (!condition.matches(task, cohort)) continue;
        const bucket = result.get(condition.id);
        bucket.counts[category]++;
        if (!seen.has(bucket)) {
          bucket.samples++;
          if (own) bucket.includesYou = true;
          seen.add(bucket);
        }
      }
    }
  }
  return result;
}

export function modelStatistics(snapshot, manifest, research) {
  const taskById = new Map(research.map(task => [task.id, task]));
  const {taskIds} = snapshot;
  if (snapshot.study !== manifest.study || taskIds.length !== manifest.tasks.length ||
      taskIds.some((id, index) => id !== manifest.tasks[index].id)) {
    throw new Error('Model results do not match the study tasks.');
  }

  const models = snapshot.models.map(({name, single, sequence}) => ({
    name,
    single: tally(single.flatMap((values, index) =>
      values.map(value => ({answers: [{id: taskIds[index], value}]}))), taskById),
    sequence: tally(sequence.map(({cohort, values}) => ({
      cohort, answers: values.map((value, index) => ({id: taskIds[index], value})),
    })), taskById),
  }));
  return {effort: snapshot.effort, models};
}

export function compareResponses(attempts, research, {effort, models}, {includeQuestions = true} = {}) {
  const people = tally(attempts, new Map(research.map(task => [task.id, task])));
  return {
    minimumParticipants,
    effort,
    models: models.map(model => model.name),
    hypotheses: hypotheses.map(({groups, ...hypothesis}) => ({
      ...hypothesis,
      groups: groups.map(({label, conditions}) => ({label, conditions: conditions.map(({id, label, matches}) => {
        const human = people.get(id);
        const tasks = research.filter(task => Object.keys(orders).some(cohort => matches(task, cohort)));
        return {
          label,
          taskCount: tasks.length,
          questions: includeQuestions ? tasks.map(({id, question, keys: {mainMatch, contourMatch, pragmatic}}) =>
            ({id, question, mainMatch, contourMatch, pragmatic})) : undefined,
          people: human.samples >= minimumParticipants ? human : null,
          sequence: models.map(model => model.sequence.get(id).counts),
          single: hypothesis.orderEffect ? null : models.map(model => model.single.get(id).counts),
        };
      })})),
    })),
  };
}
