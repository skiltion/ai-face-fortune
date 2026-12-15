const clamp01 = (value) => Math.max(0, Math.min(1, value));

// 측정값을 서비스 내부의 게임용 0~1 범위로 환산합니다.
// 아래 구간은 인구 평균이나 관상학 기준이 아닌, 화면에 공개하는 오락용 규칙입니다.
function scale(value, min, max) {
  if (!Number.isFinite(value) || max <= min) return null;
  return clamp01((value - min) / (max - min));
}

function nearZero(value, tolerance) {
  if (!Number.isFinite(value) || tolerance <= 0) return null;
  return clamp01(1 - Math.abs(value) / tolerance);
}

function balance(left, right, tolerance) {
  if (!Number.isFinite(left) || !Number.isFinite(right) || tolerance <= 0) return null;
  return clamp01(1 - Math.abs(left - right) / tolerance);
}

function mean(values) {
  const available = values.filter(Number.isFinite);
  return available.length
    ? available.reduce((sum, value) => sum + value, 0) / available.length
    : null;
}

function weightedMean(features) {
  const available = features.filter(({ value }) => Number.isFinite(value));
  const availableWeight = available.reduce((sum, item) => sum + item.weight, 0);
  const totalWeight = features.reduce((sum, item) => sum + item.weight, 0);
  if (!availableWeight || availableWeight / totalWeight < 0.45) return null;
  return available.reduce((sum, item) => sum + item.value * item.weight, 0) / availableWeight;
}

function getSignals(metrics) {
  const faceProportion = scale(metrics.face_ratio, 0.7, 1.4);
  const leftEyeOpen = scale(metrics.left_eye_open, 0.04, 0.32);
  const rightEyeOpen = scale(metrics.right_eye_open, 0.04, 0.32);
  const eyeOpen = mean([leftEyeOpen, rightEyeOpen]);
  const eyeBalance = balance(metrics.left_eye_open, metrics.right_eye_open, 0.14);
  const eyeAngleBalance = balance(metrics.left_eye_angle, metrics.right_eye_angle, 24);
  const noseProportion = scale(metrics.nose_width, 0.08, 0.42);
  const mouthProportion = scale(metrics.mouth_width, 0.12, 0.65);
  return { faceProportion, leftEyeOpen, rightEyeOpen, eyeOpen, eyeBalance, eyeAngleBalance, noseProportion, mouthProportion };
}

const SCORE_RULES = {
  study: { basis: '왼쪽 눈 개방 비율 25% · 오른쪽 눈 개방 비율 25% · 눈 좌우 균형 20% · 얼굴 세로/가로 비율 15% · 눈꼬리 각도 좌우 균형 15%', features: s => [{value:s.leftEyeOpen,weight:.25},{value:s.rightEyeOpen,weight:.25},{value:s.eyeBalance,weight:.20},{value:s.faceProportion,weight:.15},{value:s.eyeAngleBalance,weight:.15}] },
  money: { basis: '얼굴 세로/가로 비율 25% · 코 너비 비율 25% · 입 너비 비율 20% · 눈 좌우 균형 15% · 눈꼬리 각도 좌우 균형 15%', features: s => [{value:s.faceProportion,weight:.25},{value:s.noseProportion,weight:.25},{value:s.mouthProportion,weight:.20},{value:s.eyeBalance,weight:.15},{value:s.eyeAngleBalance,weight:.15}] },
  friendship: { basis: '입 너비 비율 30% · 눈 좌우 균형 25% · 왼쪽 눈 개방 비율 15% · 오른쪽 눈 개방 비율 15% · 얼굴 비율 15%', features: s => [{value:s.mouthProportion,weight:.30},{value:s.eyeBalance,weight:.25},{value:s.leftEyeOpen,weight:.15},{value:s.rightEyeOpen,weight:.15},{value:s.faceProportion,weight:.15}] },
  romance: { basis: '눈꼬리 각도 좌우 균형 30% · 눈 좌우 균형 25% · 눈 개방 비율 20% · 입 너비 비율 15% · 얼굴 비율 10%', features: s => [{value:s.eyeAngleBalance,weight:.30},{value:s.eyeBalance,weight:.25},{value:s.eyeOpen,weight:.20},{value:s.mouthProportion,weight:.15},{value:s.faceProportion,weight:.10}] },
  luck: { basis: '얼굴 비율 25% · 눈 좌우 균형 25% · 코 너비 비율 20% · 입 너비 비율 15% · 눈꼬리 각도 좌우 균형 15%', features: s => [{value:s.faceProportion,weight:.25},{value:s.eyeBalance,weight:.25},{value:s.noseProportion,weight:.20},{value:s.mouthProportion,weight:.15},{value:s.eyeAngleBalance,weight:.15}] }
};

/**
 * 정지 이미지에서 측정한 얼굴 기하학적 비율을 공개된 가중치 규칙으로 60~100점에 환산합니다.
 * 이 점수는 학습·진단·관상학적 예측이 아닌 오락용 계산 결과입니다.
 */
function createResultItem(data, category, score) {
  const rule = SCORE_RULES[category.id];
  if (!rule) throw new Error(`점수 계산 기준이 없습니다: ${category.id}`);
  const band = data.score_bands.find((item) => item.min_score <= score && score <= item.max_score);
  const messages = data.fortunes.filter((item) =>
    item.category === category.id && item.min_score <= score && score <= item.max_score
  );
  if (!band || !messages.length) throw new Error(`${category.name} 결과 문장을 찾을 수 없습니다.`);

  // 동일한 점수는 항상 같은 문장을 반환하므로 QR 복원 후에도 결과가 유지됩니다.
  const chosen = messages[score % messages.length];
  return {
    category: category.name,
    score,
    band: band.label,
    message: chosen.message,
    basis: rule.basis
  };
}

function createFortuneFromScores(data, scores) {
  if (!data?.categories || !data?.fortunes || !data?.score_bands || !Array.isArray(scores) || scores.length !== data.categories.length) {
    throw new Error('저장된 운세 점수 형식이 올바르지 않습니다.');
  }
  if (!scores.every((score) => Number.isInteger(score) && score >= 60 && score <= 100)) {
    throw new Error('저장된 운세 점수 범위가 올바르지 않습니다.');
  }
  return {
    results: data.categories.map((category, index) => createResultItem(data, category, scores[index])),
    notice: '얼굴 측정값을 서비스 내부의 가중치 규칙으로 환산한 오락용 점수입니다. 실제 운명, 성격, 능력 또는 미래를 예측하지 않습니다.'
  };
}

export function createFortune(data, metrics) {
  if (!data?.categories || !data?.fortunes || !data?.score_bands || !metrics) {
    throw new Error('운세 점수를 계산할 얼굴 측정 데이터가 부족합니다.');
  }

  const signals = getSignals(metrics);
  const scores = data.categories.map((category) => {
    const rule = SCORE_RULES[category.id];
    if (!rule) throw new Error(`점수 계산 기준이 없습니다: ${category.id}`);
    const index = weightedMean(rule.features(signals));
    if (index === null) throw new Error(`${category.name} 점수 계산에 필요한 측정값이 부족합니다.`);
    // 중간 구간의 점수 쏠림을 완화하되 최저·최고점(60점·100점)은 유지합니다.
    // index가 0.5일 때 보정 폭이 가장 크고, 0 또는 1에 가까울수록 보정은 작아집니다.
    const calibratedIndex = index - 0.6 * index * (1 - index);
    return Math.max(60, Math.min(100, 60 + Math.round(calibratedIndex * 40)));
  });
  return createFortuneFromScores(data, scores);
}

/** QR에는 점수만 저장하고, 앱의 동일한 데이터셋으로 점수·문장·계산 기준을 재구성합니다. */
export function restoreFortuneFromScores(data, scores) {
  return createFortuneFromScores(data, scores);
}

export const FORTUNE_SCORE_METHOD = '측정값 정규화 → 항목별 가중 평균 → 60~100점 환산';
