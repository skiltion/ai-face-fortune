const encoder = new TextEncoder();

function encodeBase64Url(value) {
  const bytes = encoder.encode(value);
  let binary = '';
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + chunkSize));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64Url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value) || value.length % 4 === 1) {
    throw new Error('공유 데이터 인코딩이 올바르지 않습니다.');
  }
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

/** QR에는 얼굴 이미지나 얼굴 측정값을 넣지 않고, 결과 재구성에 필요한 점수만 저장합니다. */
export function createSharePayload(fortune, departmentId = null, kind = 'fortune') {
  if (!Array.isArray(fortune?.results) || fortune.results.length !== 5) {
    throw new Error('공유할 운세 결과가 없습니다.');
  }
  const scores = fortune.results.map((item) => item.score);
  if (!scores.every((score) => Number.isInteger(score) && score >= 60 && score <= 100)) {
    throw new Error('공유할 점수 데이터가 올바르지 않습니다.');
  }
  const payload = { v: 4, s: scores };
  if (kind === 'department' && typeof departmentId === 'string' && /^[a-z0-9-]{1,40}$/.test(departmentId)) {
    payload.d = departmentId;
  }
  return payload;
}

export function createShareUrl(baseUrl, payload) {
  const url = new URL(baseUrl);
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new Error('HTTP 또는 HTTPS 주소에서만 결과를 공유할 수 있습니다.');
  }
  const encoded = encodeBase64Url(JSON.stringify(payload));
  url.hash = `data=${encoded}`;
  return url.href;
}

/** URL 또는 hash에서 공유 payload를 UTF-8 안전하게 복원합니다. */
export function readSharePayload(input) {
  let hash = input;
  if (typeof input !== 'string') return null;
  if (input.startsWith('http://') || input.startsWith('https://')) {
    hash = new URL(input).hash;
  }
  if (!hash) return null;
  const hashContent = hash.startsWith('#') ? hash.slice(1) : hash;
  const params = new URLSearchParams(hashContent);
  const encoded = params.get('data');
  if (!encoded) return null;
  return JSON.parse(decodeBase64Url(encoded));
}
