const percentage = new Intl.NumberFormat('ru-RU', {style: 'percent', maximumFractionDigits: 1});
const plural = new Intl.PluralRules('ru-RU');
const answerTypes = ['Число подходящих контуров', 'Число залитых целевых фигур', 'Ответ «0»', 'Другое число'];

function node(tag, text = '', className = '') {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function sampleSize(total, condition, people) {
  const answers = `${total} ${answerForms[plural.select(total)]}`;
  if (!people) return answers;
  const {samples, includesYou} = people;
  const tasks = condition.taskCount;
  return `${answers} = ${samples} ${attemptForms[plural.select(samples)]} × ${tasks} ${taskForms[plural.select(tasks)]}${includesYou ? ' · включая твоё прохождение' : ''}`;
}

const answerForms = {one: 'ответ', few: 'ответа', many: 'ответов'};
const attemptForms = {one: 'прохождение', few: 'прохождения', many: 'прохождений'};
const taskForms = {one: 'задание', few: 'задания', many: 'заданий'};

function rateRow(label, counts, condition, people) {
  const [count] = counts;
  const total = counts.reduce((sum, value) => sum + value, 0);
  const share = percentage.format(count / total);
  const row = node('div', '', 'chart-row');
  const bar = node('progress');
  bar.value = count;
  bar.max = total;
  const exact = `${count} из ${total} · ${share}`;
  const description = `${label} · ${condition.label}. Из ${total} ответов полному подсчёту соответствуют ${count} (${share}).`;
  row.title = description;
  bar.setAttribute('aria-label', description);
  row.append(node('span', label), node('strong', exact, 'comparison-number'), bar);
  if (people) row.append(node('small', sampleSize(total, condition, people), 'comparison-sample'));
  return row;
}

function answerSwatch(index) {
  const swatch = node('span', '', `answer-swatch answer-type-${index}`);
  swatch.setAttribute('aria-hidden', 'true');
  return swatch;
}

function distributionRow(label, counts, condition, people) {
  const total = counts.reduce((sum, value) => sum + value, 0);
  const row = node('div', '', 'comparison-distribution');
  const heading = node('div', '', 'comparison-row-heading');
  heading.append(node('span', label), node('small', sampleSize(total, condition, people), 'comparison-sample'));
  const bar = node('div', '', 'answer-stack');
  bar.setAttribute('aria-hidden', 'true');
  const breakdown = node('ul', '', 'comparison-counts');
  counts.forEach((count, index) => {
    const description = `${label} · ${condition.label}. ${answerTypes[index]} — ${count} из ${total} (${percentage.format(count / total)}).`;
    if (count > 0) {
      const segment = node('span', '', `answer-type-${index}`);
      segment.style.flexGrow = String(count);
      segment.title = description;
      bar.append(segment);
    }
    const number = node('li');
    number.title = description;
    number.append(answerSwatch(index), node('span', `${answerTypes[index]} — `, 'comparison-sr-only'), node('span', String(count)));
    breakdown.append(number);
  });
  row.append(heading, bar, breakdown);
  return row;
}

function explainQuestions(questions, distribution, imageForTask) {
  const details = node('details', '', 'comparison-questions');
  const count = questions.length;
  const list = node('ul');
  for (const {id, question, mainMatch, contourMatch, pragmatic} of questions) {
    const label = distribution ? `По тексту вопроса — ${contourMatch}. Только залитые целевые фигуры — ${pragmatic}.`
      : `Полный подсчёт — ${mainMatch + contourMatch} (${mainMatch} залитых + ${contourMatch} контурных).`;
    const item = node('li');
    item.append(node('span', question));
    const source = imageForTask(id);
    if (source) {
      const image = new Image(400, 400);
      image.loading = 'lazy';
      image.alt = 'Картинка к заданию';
      image.src = source;
      item.append(image);
    }
    item.append(node('small', label, 'comparison-note'));
    list.append(item);
  }
  details.append(node('summary', `Какие задания здесь считаем (${count})`), list);
  return details;
}

function renderMode(hypothesis, mode, comparison, demo, imageForTask) {
  const {models, minimumParticipants} = comparison;
  const full = mode === 'sequence';
  const section = node('section', '', 'comparison-mode');
  section.append(node('h4', full ? 'Весь тест · участники и модели' : 'Одна картинка на диалог · модели'));
  if (!full && hypothesis.orderEffect) {
    section.append(node('p', 'Эту проверку проводим по полным тестам, где у заданий есть порядок показа.', 'comparison-note'));
    return section;
  }

  const repeats = full ? 'Каждая модель прошла весь тест 8 раз, каждый раз в отдельном диалоге.'
    : 'Каждая модель отвечала на каждую картинку 3 раза, каждый раз в новом диалоге.';
  section.append(node('p', repeats, 'comparison-note'));
  if (hypothesis.distribution) {
    const legend = node('ul', '', 'comparison-legend');
    answerTypes.forEach((label, index) => {
      const item = node('li');
      item.append(answerSwatch(index), node('span', label));
      legend.append(item);
    });
    section.append(legend);
  }

  const renderRow = hypothesis.distribution ? distributionRow : rateRow;
  for (const {label, conditions} of hypothesis.groups) {
    const group = node('div', '', 'comparison-group');
    if (label) group.append(node('h5', label));
    const grid = node('div', '', 'comparison-grid');
    for (const condition of conditions) {
      const block = node('section', '', 'comparison-condition');
      block.append(node(label ? 'h6' : 'h5', condition.label));
      if (full) {
        const peopleLabel = demo ? 'Участники · демо' : 'Участники';
        if (condition.people) {
          block.append(renderRow(peopleLabel, condition.people.counts, condition, condition.people));
        } else {
          const waiting = node('p', '', 'comparison-note');
          waiting.append(node('strong', peopleLabel), ` · данные появятся после ${minimumParticipants} прохождений в этом условии.`);
          block.append(waiting);
        }
      }
      models.forEach((name, index) => block.append(renderRow(name, condition[mode][index], condition)));
      if (condition.questions?.length) block.append(explainQuestions(condition.questions, hypothesis.distribution, imageForTask));
      grid.append(block);
    }
    group.append(grid);
    section.append(group);
  }
  return section;
}

export function showComparison(select, container, comparison, demo, imageForTask) {
  select.replaceChildren(...comparison.hypotheses.map(({title}, index) => {
    const option = node('option', `${index + 1}. ${title}`);
    option.value = String(index);
    return option;
  }));

  function show() {
    const hypothesis = comparison.hypotheses[select.selectedIndex];
    const measure = hypothesis.distribution
      ? 'Под каждой полосой указано, сколько раз выбрали число контуров, число залитых целевых фигур, ноль или другое число. Длина цветного участка показывает долю этих ответов.'
      : 'Первое число показывает, сколько раз выбрали полный подсчёт — все залитые и контурные фигуры, подходящие под вопрос. Второе — сколько ответов дали на задания этого столбца. Процент показывает долю совпадений.';
    container.replaceChildren(
      node('p', measure),
      node('p', hypothesis.note, 'comparison-note'),
      renderMode(hypothesis, 'sequence', comparison, demo, imageForTask),
      renderMode(hypothesis, 'single', comparison, demo, imageForTask),
    );
  }

  select.onchange = show;
  show();
}
