import { readFile } from 'node:fs/promises';
import { Pool } from 'pg';
import { assessAnswers } from './public/quality.js';
import { compareResponses, modelStatistics, orders } from './statistics.mjs';

const output = new URL('./data/', import.meta.url);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const choices = new Set(['all', 'main', 'contours', 'wording', 'visibility', 'estimate', 'question-error', 'other']);
const [manifest, research, modelAnswers] = await Promise.all(['tasks.json', 'research.json', 'model-answers.json']
  .map(async name => JSON.parse(await readFile(new URL(name, output), 'utf8'))));
const models = modelStatistics(modelAnswers, manifest, research);
const cohorts = Object.keys(orders);
const taskById = new Map(manifest.tasks.map(task => [task.id, task]));
const keyById = new Map(research.map(task => [task.id, task.keys]));

function observeAnswers(answers) {
  return answers.map(({id, value, ms}) => ({id, value, ms, position: taskById.get(id)?.options.indexOf(value) ?? -1}));
}

function passesQualityCheck({answers, suspicious}) {
  if (suspicious !== null) return suspicious === false;
  if (!Array.isArray(answers) || answers.length !== taskById.size ||
      answers.some(answer => !answer || !Number.isSafeInteger(answer.ms) || answer.ms < 0)) return false;
  const observed = observeAnswers(answers);
  return observed.every(({position}) => position >= 0) && new Set(observed.map(({id}) => id)).size === taskById.size &&
    !assessAnswers(observed).suspicious;
}

async function countedAttempts(ownId = null) {
  const {rows} = await pool.query(`
    SELECT cohort, answers, suspicious, code = $2 AS own
    FROM attempts WHERE study = $1 AND answers IS NOT NULL AND suspicious IS NOT TRUE`, [manifest.study, ownId]);
  return rows.filter(passesQualityCheck);
}

export async function publicStudyResults(res, send) {
  const counted = await countedAttempts();
  return send(res, 200, {
    participants: counted.length, comparison: compareResponses(counted, research, models, {includeQuestions: false}),
  });
}

export async function initializeDatabase() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS allocation (
      id INTEGER PRIMARY KEY CHECK (id = 1), last_group INTEGER NOT NULL
    );
    INSERT INTO allocation VALUES (1, -1) ON CONFLICT DO NOTHING;
    CREATE TABLE IF NOT EXISTS attempts (
      code UUID PRIMARY KEY, study TEXT NOT NULL, cohort TEXT NOT NULL,
      answers JSONB, reflection JSONB
    );
    ALTER TABLE attempts ADD COLUMN IF NOT EXISTS suspicious BOOLEAN;
    ALTER TABLE attempts ADD COLUMN IF NOT EXISTS quality JSONB;
  `);
}

export function nextGroupIndex(lastGroup, completed) {
  const step = 3;
  const limit = (Math.floor(Math.min(...completed) / step) + 1) * step;
  let next = (lastGroup + 1) % completed.length;
  while (completed[next] >= limit) next = (next + 1) % completed.length;
  return next;
}

async function assign(code, study) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const {rows: [state]} = await client.query('SELECT last_group FROM allocation WHERE id = 1 FOR UPDATE');
    let {rows: [attempt]} = await client.query('SELECT * FROM attempts WHERE code = $1', [code]);
    if (!attempt) {
      const {rows} = await client.query(`
        SELECT cohort, COUNT(*)::integer AS completed
        FROM attempts WHERE study = $1 AND answers IS NOT NULL AND suspicious IS NOT TRUE
        GROUP BY cohort`, [study]);
      const countByCohort = new Map(rows.map(({cohort, completed}) => [cohort, completed]));
      const next = nextGroupIndex(state.last_group, cohorts.map(cohort => countByCohort.get(cohort) ?? 0));
      const cohort = cohorts[next];
      await client.query('UPDATE allocation SET last_group = $1 WHERE id = 1', [next]);
      await client.query('INSERT INTO attempts (code, study, cohort) VALUES ($1, $2, $3)', [code, study, cohort]);
      attempt = {study, cohort};
    }
    await client.query('COMMIT');
    return attempt;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

export async function demoStudyResults(res, send) {
  const rows = Array.from({length: 30}, (_, index) => {
    const cohort = cohorts[index % cohorts.length];
    const answers = research.map((task, position) => {
      const sample = (index * 17 + position * 13 + index * position) % 31;
      const threshold = task.block === 'high' ? 22 : cohort === 'A' || cohort === 'B' ? 17 : 13;
      const value = sample < threshold ? task.keys.literal : sample < 26 ? task.keys.pragmatic
        : task.options.includes(0) && sample < 29 ? 0
        : task.options.find(option => ![0, task.keys.literal, task.keys.pragmatic].includes(option));
      return {id: task.id, value};
    });
    return {cohort, answers};
  });
  const keys = rows[0].answers.map(({value}, index) => {
    const task = research[index];
    return {question: task.question, value, literal: task.keys.literal, main: task.keys.pragmatic};
  });
  return send(res, 200, {participants: rows.length, comparison: compareResponses(rows, research, models), keys});
}

export function demoStudyImage(id) {
  const task = taskById.get(id);
  return task ? readFile(new URL(task.image, output)) : null;
}

export async function handleStudyRequest(path, input, res, send) {
  const fail = (status, error) => send(res, status, {error});
  try {
    const {id} = input ?? {};
    if (typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) {
      return fail(400, 'Некорректный код прохождения.');
    }
    const {study, tasks} = manifest;
    if (path === '/study/start') {
      if (input.consent !== true) return fail(400, 'Подтверди согласие на участие.');
      const items = await Promise.all(tasks.map(async ({id, image, question, options, block}) => ({
        id, question, options, block,
        image: 'data:image/png;base64,' + (await readFile(new URL(image, output))).toString('base64'),
      })));
      const attempt = await assign(id, study);
      if (attempt.study !== study || attempt.answers) return fail(409, 'Это прохождение уже завершено или относится к другой версии.');
      return send(res, 200, {order: orders[attempt.cohort], tasks: items});
    }
    const {rows: [attempt]} = await pool.query('SELECT * FROM attempts WHERE code = $1 AND study = $2', [id, study]);
    if (!attempt) return fail(404, 'Прохождение не найдено.');
    if (path === '/study/submit') {
      const {answers} = input;
      const expected = orders[attempt.cohort].flatMap(block => tasks.filter(task => task.block === block).map(() => block));
      if (!Array.isArray(answers) || answers.length !== tasks.length ||
          new Set(answers.map(answer => answer?.id)).size !== tasks.length ||
          !answers.every((answer, index) => {
            const task = taskById.get(answer?.id);
            return task?.block === expected[index] && task.options.includes(answer.value) &&
              Number.isSafeInteger(answer.ms) && answer.ms >= 0;
          })) return fail(400, 'Ответы не соответствуют выданному тесту.');
      const observed = observeAnswers(answers);
      const quality = assessAnswers(observed);
      const saved = JSON.stringify(observed.map(({id, value, ms}) => ({id, value, ms})));
      const update = await pool.query(
        `UPDATE attempts SET answers = $1::jsonb, suspicious = $3, quality = $4::jsonb
         WHERE code = $2 AND (answers IS NULL OR answers = $1::jsonb)`,
        [saved, id, quality.suspicious, JSON.stringify(quality)]
      );
      if (!update.rowCount) return fail(409, 'Ответы на тест уже сохранены.');
      return send(res, 200, {});
    }
    if (!attempt.answers) return fail(409, 'Сначала заверши задания.');
    if (path === '/study/reflection') {
      const reflection = input.reflection;
      const validText = text => text === undefined || (typeof text === 'string' && text.length <= 500);
      if (!choices.has(reflection?.general) || !validText(reflection.generalText) ||
          !Array.isArray(reflection.items) || reflection.items.length > tasks.length ||
          !reflection.items.every(item => tasks.some(task => task.id === item?.id) && choices.has(item.choice) && validText(item.text)) ||
          new Set(reflection.items.map(item => item.id)).size !== reflection.items.length) {
        return fail(400, 'Пояснения не соответствуют тесту.');
      }
      const withText = (choice, text) => choice === 'other' && text?.trim() ? {text: text.trim()} : {};
      const saved = {
        general: reflection.general,
        ...withText(reflection.general, reflection.generalText),
        items: reflection.items.map(({id, choice, text}) => ({id, choice, ...withText(choice, text)})),
      };
      await pool.query('UPDATE attempts SET reflection = $1::jsonb WHERE code = $2', [JSON.stringify(saved), id]);
      return send(res, 200, {});
    }
    const counted = await countedAttempts(id);
    const keys = attempt.answers.map(({id, value}) => ({
      question: taskById.get(id).question, value, literal: keyById.get(id).literal, main: keyById.get(id).pragmatic,
    }));
    return send(res, 200, {
      participants: counted.length, ownIncluded: counted.some(({own}) => own),
      comparison: compareResponses(counted, research, models), keys,
    });
  } catch {
    return fail(500, 'Сервис теста временно недоступен. Попробуй ещё раз.');
  }
}
