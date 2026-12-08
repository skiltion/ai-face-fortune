import test from 'node:test';
import assert from 'node:assert/strict';
import { createSharePayload, createShareUrl, readSharePayload } from '../src/lib/share.js';

const fortune = {
  results: [
    { score: 71 }, { score: 82 }, { score: 77 }, { score: 91 }, { score: 86 }
  ]
};

test('QR 공유 payload에는 얼굴 측정값 없이 점수만 저장한다', () => {
  const payload = createSharePayload(fortune);
  assert.deepEqual(payload, { v: 4, s: [71, 82, 77, 91, 86] });
  assert.equal(Object.hasOwn(payload, 'metrics'), false);
  assert.equal(Object.hasOwn(payload, 'faceStats'), false);
});

test('학과 QR은 운세 점수와 선택한 학과 ID만 포함한다', () => {
  const payload = createSharePayload(fortune, 'ai', 'department');
  assert.deepEqual(payload, { v: 4, s: [71, 82, 77, 91, 86], d: 'ai' });
  assert.equal(Object.hasOwn(payload, 'c'), false);
});

test('잘못된 학과 ID 형식은 QR payload에 포함하지 않는다', () => {
  const payload = createSharePayload(fortune, '../characters/ai', 'department');
  assert.deepEqual(payload, { v: 4, s: [71, 82, 77, 91, 86] });
});

test('공유 URL 생성 시 기존 hash를 제거하고 path와 query를 보존한다', () => {
  const url = createShareUrl('https://example.vercel.app/result?campaign=school#old=hash', { v: 4, s: [60, 61, 62, 63, 64] });
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://example.vercel.app');
  assert.equal(parsed.pathname, '/result');
  assert.equal(parsed.search, '?campaign=school');
  assert.ok(parsed.hash.startsWith('#data='));
  assert.deepEqual(readSharePayload(url), { v: 4, s: [60, 61, 62, 63, 64] });
});

test('한글이 포함된 구버전 payload도 UTF-8로 안전하게 복원한다', () => {
  const payload = { v: 2, fortune: { notice: '얼굴 사진은 공유하지 않아요.', results: [{ category: '학업운' }] } };
  const url = createShareUrl('https://example.vercel.app/', payload);
  assert.deepEqual(readSharePayload(new URL(url).hash), payload);
});

test('손상된 QR 문자열과 비 HTTP 공유 주소를 거부한다', () => {
  assert.throws(() => readSharePayload('#data=not*base64'), /인코딩/);
  assert.throws(() => createShareUrl('javascript:alert(1)', { v: 4 }), /HTTP 또는 HTTPS/);
});
