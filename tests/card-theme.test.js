import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const mainUrl = resolve(dirname(fileURLToPath(import.meta.url)), '../src/main.js');

test('저장 카드의 공통 캔버스 배경은 밝은 파스텔 계열이다', async () => {
  const source = await readFile(mainUrl, 'utf8');
  const start = source.indexOf('function drawBaseCard(');
  const end = source.indexOf('\nfunction loadImage(', start);
  assert.ok(start >= 0 && end > start);
  const baseCard = source.slice(start, end);
  assert.match(baseCard, /#fff7e9/);
  assert.match(baseCard, /#f7f4ff/);
  assert.match(baseCard, /#eaf9f5/);
  assert.doesNotMatch(baseCard, /#101629|#24264b/);
});

test('운세 저장 카드와 학과 저장 카드는 공통 밝은 템플릿을 사용한다', async () => {
  const source = await readFile(mainUrl, 'utf8');
  assert.match(source, /drawBaseCard\(ctx, canvas, 'FACEPLAY\s+\/\s+DATA SCORE LAB'/);
  assert.match(source, /drawBaseCard\(ctx, canvas, 'FACEPLAY\s+\/\s+DEPARTMENT GUIDE'/);
  assert.match(source, /saveCanvas\(canvas, 'faceplay-fortune-card\.png'\)/);
  assert.match(source, /saveCanvas\(canvas, 'faceplay-department-card\.png'\)/);
});
