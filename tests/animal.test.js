import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { ANIMAL_PROFILES, getAnimalProfile } from '../src/lib/animal.js';

function makeFortune(scores) {
  return { results: scores.map((score) => ({ score })) };
}

test('평균 점수 구간에 따라 지정된 10개 동물 중 하나를 선택한다', () => {
  const cases = [
    [60, 'dog'], [64, 'cat'], [68, 'bear'], [72, 'wolf'], [76, 'shark'],
    [80, 'capybara'], [84, 'koala'], [88, 'rabbit'], [92, 'panda'], [96, 'tiger'], [100, 'tiger']
  ];
  for (const [score, animalId] of cases) {
    assert.equal(getAnimalProfile(makeFortune([score, score, score, score, score])).id, animalId);
  }
});

test('다섯 운세 점수의 평균으로 동물과 평균 점수를 계산한다', () => {
  const result = getAnimalProfile(makeFortune([70, 75, 80, 85, 90]));
  assert.equal(result.averageScore, 80);
  assert.equal(result.id, 'capybara');
  assert.equal(result.rangeLabel, '80~83점');
});

test('같은 점수는 매번 같은 동물 이미지 경로를 반환한다', () => {
  const fortune = makeFortune([82, 82, 82, 82, 82]);
  assert.deepEqual(getAnimalProfile(fortune), getAnimalProfile(fortune));
});

test('10개 동물 이미지 파일명이 영문이고 모두 고유하다', () => {
  const ids = ANIMAL_PROFILES.map((animal) => animal.id);
  const images = ANIMAL_PROFILES.map((animal) => animal.image);
  assert.equal(ids.length, 10);
  assert.equal(new Set(ids).size, 10);
  assert.equal(new Set(images).size, 10);
  assert.ok(images.every((image) => /^\/animals\/[a-z]+\.svg$/.test(image)));
});

test('10개 대체 이미지 파일이 프로젝트에 모두 존재한다', () => {
  const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  for (const animal of ANIMAL_PROFILES) {
    assert.ok(existsSync(resolve(projectRoot, 'public', animal.image.slice(1))), `${animal.id} 이미지 파일을 찾을 수 없음`);
  }
});

test('유효한 점수가 없으면 임의 동물 이미지를 선택하지 않는다', () => {
  assert.equal(getAnimalProfile({ results: [] }), null);
  assert.equal(getAnimalProfile({ results: [{ score: 120 }] }), null);
  assert.equal(getAnimalProfile(null), null);
});
