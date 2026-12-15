import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createFortune } from '../src/lib/fortune.js';

const data = JSON.parse(readFileSync(new URL('../public/data/fortune_dataset.json', import.meta.url), 'utf8'));
const sampleMetrics = {
  face_ratio: 1.12,
  left_eye_open: 0.18,
  right_eye_open: 0.20,
  left_eye_angle: 4.2,
  right_eye_angle: 3.1,
  nose_width: 0.22,
  mouth_width: 0.41,
  smile: 0.32,
  blink_left: 0.08,
  blink_right: 0.06,
  jaw_open: 0.12,
  brow_up: 0.14,
  head_yaw: 4,
  head_pitch: -2,
  head_roll: 1
};

test('동일한 얼굴 측정값은 항상 같은 점수와 문장을 만든다', () => {
  assert.deepEqual(createFortune(data, sampleMetrics), createFortune(data, sampleMetrics));
});

test('5개 운세 항목은 모두 60~100점 범위 안이며 계산 기준을 포함한다', () => {
  const result = createFortune(data, sampleMetrics);
  assert.equal(result.results.length, 5);
  for (const item of result.results) {
    assert.ok(item.score >= 60 && item.score <= 100);
    assert.ok(item.basis.length > 0);
    assert.ok(item.message.length > 0);
  }
});

test('측정값을 바꾸면 가중치 공식에 따라 점수가 달라진다', () => {
  const changed = {
    ...sampleMetrics,
    smile: 0.78,
    head_yaw: 28,
    left_eye_open: 0.07,
    right_eye_open: 0.29
  };
  const originalScores = createFortune(data, sampleMetrics).results.map((item) => item.score);
  const changedScores = createFortune(data, changed).results.map((item) => item.score);
  assert.notDeepEqual(originalScores, changedScores);
});

test('색상·숫자·아이템·불필요한 행운 요소는 결과에 포함하지 않는다', () => {
  const result = createFortune(data, sampleMetrics);
  for (const key of ['color', 'number', 'item', 'character']) {
    assert.equal(Object.hasOwn(result, key), false);
  }
});

test('점수 계산에 필요한 측정 데이터가 부족하면 임의 점수를 만들지 않는다', () => {
  assert.throws(() => createFortune(data, {}), /점수 계산에 필요한 측정값이 부족/);
});

test('QR 복원 점수로 재구성한 문장과 계산 기준은 원래 결과와 동일하다', async () => {
  const { restoreFortuneFromScores } = await import('../src/lib/fortune.js');
  const original = createFortune(data, sampleMetrics);
  const restored = restoreFortuneFromScores(data, original.results.map((item) => item.score));
  assert.deepEqual(restored, original);
});

test('일반적인 측정값의 평균 점수가 과도하게 높지 않도록 보정한다', () => {
  const result = createFortune(data, sampleMetrics);
  const average = result.results.reduce((sum, item) => sum + item.score, 0) / result.results.length;
  assert.ok(average <= 80, `평균 점수가 너무 높습니다: ${average}`);
  assert.ok(result.results.every((item) => item.score >= 60 && item.score <= 100));
});


test('환산 범위는 60~100점이며 중간 측정값은 선형 환산보다 낮게 보정한다', async () => {
  const source = await import('../src/lib/fortune.js');
  assert.equal(source.FORTUNE_SCORE_METHOD, '측정값 정규화 → 항목별 가중 평균 → 60~100점 환산');
  const result = createFortune(data, sampleMetrics);
  assert.ok(result.results.every((item) => item.score >= 60 && item.score <= 100));
  assert.ok(result.results.reduce((sum, item) => sum + item.score, 0) / result.results.length <= 80);
});
