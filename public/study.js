import {assessAnswers} from './quality.js';
import {showComparison} from './statistics.js';

const el = id => document.getElementById(id);
try {
  sessionStorage.removeItem('qcn-result-code');
} catch {
  // Storage may be unavailable.
}
const reasons = [
  ['all', 'Считал все фигуры, подходящие под вопрос'],
  ['main', 'Считал только крупные или залитые фигуры'],
  ['contours', 'Считал только контуры'],
  ['wording', 'Понял вопрос иначе, чем он был написан'],
  ['question-error', 'Мне показалось, что в вопросе есть ошибка'],
  ['visibility', 'Часть фигур было трудно разглядеть'],
  ['estimate', 'Ответил приблизительно или наугад'],
];

function reasonButtons(container, draft, onChange = () => {}) {
  const buttons = document.createElement('div');
  buttons.className = 'reason-buttons';
  buttons.setAttribute('role', 'group');
  buttons.setAttribute('aria-label', 'Причина ответа');
  const sync = () => {
    for (const button of buttons.children) {
      button.setAttribute('aria-pressed', String(button.dataset.value === draft.choice));
    }
  };
  for (const [value, label] of reasons) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'secondary';
    button.dataset.value = value;
    button.textContent = label;
    button.onclick = () => {
      draft.choice = draft.choice === value ? '' : value;
      sync();
      onChange();
    };
    buttons.append(button);
  }
  container.append(buttons);
  sync();
}

function shuffle(items) {
  for (let index = items.length - 1; index > 0; index--) {
    const swap = Math.floor(Math.random() * (index + 1));
    [items[index], items[swap]] = [items[swap], items[index]];
  }
  return items;
}

async function post(route, data) {
  const response = await fetch('/study/' + route, {
    method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error ?? 'Не удалось сохранить ответы.');
  return result;
}

function chartRow(label, count, total) {
  const row = document.createElement('div');
  row.className = 'chart-row';
  const name = document.createElement('span');
  name.textContent = label;
  const number = document.createElement('strong');
  number.textContent = `${count} из ${total}`;
  const bar = document.createElement('progress');
  bar.max = total;
  bar.value = count;
  bar.setAttribute('aria-label', label);
  row.append(name, number, bar);
  return row;
}

async function showResults(id, tasks = []) {
  el('intro').hidden = true;
  const demo = new URLSearchParams(location.search).get('demo') === '1';
  const data = id && !demo ? await post('results', {id})
    : await fetch(demo ? '/study/demo-results' : '/study/results').then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      return result;
    });
  const keys = data.keys ?? [];
  const showOwnSummary = demo || data.ownIncluded === true;
  el('demo-notice').hidden = !demo;
  el('own-included').hidden = !data.ownIncluded;
  el('own-summary').hidden = !showOwnSummary;
  el('own-answers').hidden = keys.length === 0;
  el('own-answers').open = false;
  el('own-heading').textContent = demo ? 'Пример ответов участника' : 'Как ты отвечал';
  const images = new Map(tasks.map(task => [task.id, task.image]));
  const imageForTask = demo ? taskId => `/study/demo-images/${taskId}.png` : taskId => images.get(taskId);
  showComparison(el('hypothesis'), el('distributions'), data.comparison, demo, imageForTask);
  const ownCounts = [0, 0, 0, 0];
  const ownLabels = [
    'Совпало с числом фигур, подходящих под вопрос, включая контуры',
    'Совпало с числом основных залитых фигур',
    'Выбран ответ «0»',
    'Выбрано другое число: не совпало ни с одним из двух подсчётов и не равно нулю',
  ];
  if (showOwnSummary) {
    for (const {value, literal, main} of keys) {
      ownCounts[value === literal ? 0 : value === main ? 1 : value === 0 ? 2 : 3]++;
    }
    el('own-chart').replaceChildren(...ownCounts.map((count, index) =>
      chartRow(ownLabels[index], count, keys.length)));
  } else {
    el('own-chart').replaceChildren();
  }
  el('answer-keys').replaceChildren(...keys.map(({question, value, literal, main}) => {
    const line = document.createElement('li');
    const title = document.createElement('strong');
    title.textContent = question;
    const numbers = document.createElement('div');
    numbers.className = 'answer-breakdown';
    for (const entry of [
      `Выбранный ответ: ${value}`,
      `По формулировке вопроса, с учётом контуров: ${literal}`,
      `Только основные залитые фигуры: ${main}`,
    ]) {
      const label = document.createElement('span');
      label.textContent = entry;
      numbers.append(label);
    }
    line.append(title, numbers);
    return line;
  }));
  el('reflection').hidden = true;
  el('results').hidden = false;
  el('status').textContent = '';
  el('results').scrollIntoView({block: 'start'});
}

const start = el('start');
const consent = () => el('consent').checked && el('data-consent').checked;
el('consent').onchange = el('data-consent').onchange = () => { start.disabled = !consent(); };
const id = location.pathname === '/study/results/' ? null : crypto.randomUUID();
if (location.pathname === '/study/results/') {
  showResults(id).catch(error => { el('status').textContent = error.message; });
}
start.onclick = async () => {
  if (!consent()) return;
  start.disabled = true;
  el('consent').disabled = el('data-consent').disabled = true;
  el('status').textContent = 'Загружаем все задания…';
  try {
    const {order, tasks} = await post('start', {id, consent: true});
    const queue = order.flatMap(block => shuffle(tasks.filter(task => task.block === block)));
    const answers = [];
    let position = 0;
    let shownAt = null;
    let saving = false;
    const explanations = new Map();
    const general = {choice: ''};
    const updateReflectionButtons = () => {
      el('submit').disabled = el('skip').disabled = !general.choice;
    };
    reasonButtons(el('general-reasons'), general, updateReflectionButtons);
    el('intro').hidden = true;
    el('status').textContent = '';

    function showReflection() {
      el('trial').hidden = true;
      el('study-title').hidden = false;
      el('reflection').hidden = false;
      el('reflection-items').replaceChildren(...queue.map((task, index) => {
        const answer = answers[index];
        const draft = explanations.get(task.id) ?? {choice: ''};
        const item = document.createElement('article');
        item.className = 'reflection-item';
        const heading = document.createElement('h3');
        heading.textContent = `Задание ${index + 1} · ${task.question}`;
        const image = new Image(400, 400);
        image.src = task.image;
        image.alt = 'Изображение задания ' + (index + 1);
        image.loading = 'lazy';
        const chosen = document.createElement('p');
        chosen.textContent = `Твой ответ: ${answer.value}`;
        explanations.set(task.id, draft);
        item.append(heading, image, chosen);
        reasonButtons(item, draft);
        return item;
      }));
      el('reflection').scrollIntoView({block: 'start'});
    }

    async function saveAnswers() {
      if (saving) return;
      saving = true;
      el('options').replaceChildren();
      el('next').disabled = true;
      el('back').disabled = true;
      el('status').textContent = 'Сохраняем ответы…';
      try {
        await post('submit', {
          id, answers: answers.map(({id, value, ms}) => ({id, value, ms})),
          suspicious: assessAnswers(answers).suspicious,
        });
        el('status').textContent = '';
        showReflection();
      } catch (error) {
        el('status').textContent = error.message;
        el('next').textContent = 'Повторить отправку';
        el('next').disabled = false;
      } finally {
        saving = false;
      }
    }

    function showTask() {
      const task = queue[position];
      if (!task) {
        saveAnswers();
        return;
      }
      el('reflection').hidden = true;
      el('study-title').hidden = true;
      el('trial').hidden = false;
      const previous = answers[position];
      shownAt = null;
      el('back').disabled = position === 0;
      el('next').disabled = !previous;
      el('progress').textContent = `Задание ${position + 1} из ${queue.length}`;
      el('question').textContent = task.question;
      const image = el('image');
      image.onload = () => { shownAt ??= performance.now(); };
      image.onerror = () => { el('status').textContent = 'Не удалось загрузить картинку.'; };
      image.src = task.image;
      if (image.complete && image.naturalWidth) shownAt ??= performance.now();
      const options = el('options');
      options.replaceChildren(...task.options.map((value, slot) => {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = previous?.value === value ? '' : 'secondary';
        button.textContent = value;
        button.setAttribute('aria-pressed', String(previous?.value === value));
        button.onclick = () => {
          if (shownAt === null) return;
          if (previous?.value !== value) {
            answers[position] = {id: task.id, value, position: slot, ms: Math.floor(performance.now() - shownAt)};
          }
          position++;
          showTask();
        };
        return button;
      }));
    }

    showTask();
    el('next').onclick = () => {
      if (position === queue.length) return saveAnswers();
      if (!answers[position]) return;
      position++;
      showTask();
    };
    el('back').onclick = () => {
      if (position === 0 || saving) return;
      position--;
      showTask();
      el('trial').scrollIntoView({block: 'start'});
    };
    const finish = async sendReflection => {
      if (!general.choice) return;
      el('submit').disabled = el('skip').disabled = true;
      const reflection = {
        general: general.choice,
        items: (sendReflection ? [...explanations] : []).filter(([, entry]) => entry.choice)
          .map(([id, {choice}]) => ({id, choice})),
      };
      try {
        await post('reflection', {id, reflection});
        await showResults(id, tasks);
        history.replaceState(null, '', '/study/results/');
      } catch (error) {
        el('status').textContent = error.message;
        updateReflectionButtons();
      }
    };
    el('submit').onclick = () => finish(true);
    el('skip').onclick = () => finish(false);
  } catch (error) {
    el('status').textContent = error.message;
    el('consent').disabled = el('data-consent').disabled = false;
    start.disabled = !consent();
  }
};
