import assert from 'node:assert/strict';
import {test} from 'node:test';
import {nextGroupIndex} from './study.mjs';

const groups = ['A', 'B', 'C', 'D'];

function assignSeveral(completed, lastGroup, quantity) {
  let last = groups.indexOf(lastGroup);
  return Array.from({length: quantity}, () => {
    last = nextGroupIndex(last, completed);
    return groups[last];
  });
}

test('при пустой базе выдаём все четыре группы по кругу', () => {
  assert.deepEqual(assignSeveral([0, 0, 0, 0], null, 5), ['A', 'B', 'C', 'D', 'A']);
});

test('при счёте A=1, B=3, C=3, D=1 чередуем A и D', () => {
  assert.deepEqual(assignSeveral([1, 3, 3, 1], 'C', 4), ['D', 'A', 'D', 'A']);
});

test('круг продолжается с последней группы при переходе с порога 3 на 6', () => {
  assert.deepEqual(assignSeveral([3, 3, 3, 2], 'B', 2), ['D', 'D']);
  assert.deepEqual(assignSeveral([3, 3, 3, 3], 'D', 4), ['A', 'B', 'C', 'D']);
});

test('группа с шестью ответами ждёт, пока остальные достигнут шести', () => {
  assert.deepEqual(assignSeveral([6, 4, 5, 6], 'D', 4), ['B', 'C', 'B', 'C']);
  assert.deepEqual(assignSeveral([6, 6, 6, 6], 'C', 4), ['D', 'A', 'B', 'C']);
});

test('поздние завершения могут дать больше ответов, чем текущий порог', () => {
  assert.deepEqual(assignSeveral([8, 3, 4, 5], 'D', 4), ['B', 'C', 'D', 'B']);
});
