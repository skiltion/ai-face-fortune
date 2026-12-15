import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const dataUrl = new URL('../public/data/department_dataset.json', import.meta.url);

async function loadDepartments() {
  const data = JSON.parse(await readFile(dataUrl, 'utf8'));
  return data.departments;
}

test('학과 찾기에는 요청된 6개 학과명이 순서대로 표시된다', async () => {
  const departments = await loadDepartments();
  assert.deepEqual(
    departments.map((item) => item.department),
    [
      '스마트 보안솔루션과',
      '모빌리티메이커과',
      '인공지능소프트웨어과',
      '게임 소프트웨어과',
      'AI 미디어테크과',
      'AI 스포트테크',
    ],
  );
});

test('각 학과는 하나의 고유한 대표 이미지 경로를 사용하고 캐릭터 배열이 없다', async () => {
  const departments = await loadDepartments();
  const images = departments.map((item) => item.image);
  assert.equal(departments.length, 6);
  assert.equal(new Set(images).size, 6);
  assert.ok(images.every((image) => /^\/departments\/[a-z-]+\.svg$/.test(image)));
  for (const department of departments) {
    assert.equal(Object.hasOwn(department, 'characters'), false);
    assert.ok(existsSync(resolve(projectRoot, 'public', department.image.slice(1))), `${department.id} 이미지 파일이 존재해야 함`);
    assert.ok(department.description.length > 0);
    assert.ok(department.learning_topics.length > 0);
  }
});

test('기존 학과 식별자는 유지되고 캐릭터 이미지 폴더는 제거된다', async () => {
  const departments = await loadDepartments();
  assert.deepEqual(departments.map((item) => item.id), [
    'security', 'electronics', 'ai', 'game', 'media', 'sports',
  ]);
  assert.equal(existsSync(resolve(projectRoot, 'public/characters')), false);
});

test('학과 둘러보기 화면은 추천 기능 없이 학과 소개와 저장 기능을 제공한다', async () => {
  const main = await readFile(resolve(projectRoot, 'src/main.js'), 'utf8');
  assert.match(main, /<h1>학과 둘러보기<\/h1>/);
  assert.match(main, /학과 소개 카드 저장/);
  assert.match(main, /6개 학과의 대표 이미지/);
  assert.doesNotMatch(main, /나에게 맞는 학과 찾기|관심사로 학과 찾기|recommendFromInterests|selectedInterests|toggle-interest|recommend-interest/);
  assert.doesNotMatch(main, /data-action="open-career"|data-action="random-career"|캐릭터 카드 저장/);
});
