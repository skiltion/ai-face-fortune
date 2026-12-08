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
  const eyeOpenLeft = scale(metrics.left_eye_open, 0.04, 0.32);
  const eyeOpenRight = scale(metrics.right_eye_open, 0.04, 0.32);
  const eyeOpen = mean([eyeOpenLeft, eyeOpenRight]);
  const eyeBalance = balance(metrics.left_eye_open, metrics.right_eye_open, 0.14);
  const eyeAngleBalance = balance(metrics.left_eye_angle, metrics.right_eye_angle, 24);
  const posture = mean([
    nearZero(metrics.head_yaw, 30),
    nearZero(metrics.head_pitch, 25),
    nearZero(metrics.head_roll, 20)
  ]);
  const blinkMean = mean([metrics.blink_left, metrics.blink_right]);
  const blinkStillness = blinkMean === null ? null : nearZero(blinkMean, 0.6);
  const smile = scale(metrics.smile, 0, 0.8);
  const brow = scale(metrics.brow_up, 0, 0.6);
  const jaw = scale(metrics.jaw_open, 0, 0.65);
  const faceProportion = scale(metrics.face_ratio, 0.7, 1.4);
  const noseProportion = scale(metrics.nose_width, 0.08, 0.42);
  const mouthProportion = scale(metrics.mouth_width, 0.12, 0.65);
  const proportions = mean([faceProportion, noseProportion, mouthProportion]);
  const overallBalance = mean([eyeBalance, eyeAngleBalance, faceProportion]);

  return {
    eyeOpen,
    eyeBalance,
    eyeAngleBalance,
    posture,
    blinkStillness,
    smile,
    brow,
    jaw,
    faceProportion,
    noseProportion,
    mouthProportion,
    proportions,
    overallBalance
  };
}

const SCORE_RULES = {
  study: {
    basis: '눈 개방 비율 40% · 눈썹 움직임 20% · 고개 정면도 25% · 눈 깜빡임 계수 15%',
    features: (s) => [
      { value: s.eyeOpen, weight: 0.40 },
      { value: s.brow, weight: 0.20 },
      { value: s.posture, weight: 0.25 },
      { value: s.blinkStillness, weight: 0.15 }
    ]
  },
  money: {
    basis: '얼굴 비율 25% · 코 너비 비율 25% · 입 너비 비율 15% · 눈 좌우 균형 20% · 고개 정면도 15%',
    features: (s) => [
      { value: s.faceProportion, weight: 0.25 },
      { value: s.noseProportion, weight: 0.25 },
      { value: s.mouthProportion, weight: 0.15 },
      { value: s.eyeBalance, weight: 0.20 },
      { value: s.posture, weight: 0.15 }
    ]
  },
  friendship: {
    basis: '미소 움직임 40% · 입 너비 비율 15% · 눈 좌우 균형 20% · 눈썹 움직임 10% · 입 벌림 계수 10% · 눈 깜빡임 계수 5%',
    features: (s) => [
      { value: s.smile, weight: 0.40 },
      { value: s.mouthProportion, weight: 0.15 },
      { value: s.eyeBalance, weight: 0.20 },
      { value: s.brow, weight: 0.10 },
      { value: s.jaw, weight: 0.10 },
      { value: s.blinkStillness, weight: 0.05 }
    ]
  },
  romance: {
    basis: '미소 움직임 35% · 눈꼬리 각도 좌우 균형 25% · 눈 좌우 균형 15% · 눈 개방 비율 15% · 입 벌림 계수 10%',
    features: (s) => [
      { value: s.smile, weight: 0.35 },
      { value: s.eyeAngleBalance, weight: 0.25 },
      { value: s.eyeBalance, weight: 0.15 },
      { value: s.eyeOpen, weight: 0.15 },
      { value: s.jaw, weight: 0.10 }
    ]
  },
  luck: {
    basis: '고개 정면도 25% · 전체 균형 지표 20% · 미소 움직임 15% · 눈 개방 비율 15% · 얼굴 비율 지표 15% · 눈 깜빡임 계수 10%',
    features: (s) => [
      { value: s.posture, weight: 0.25 },
      { value: s.overallBalance, weight: 0.20 },
      { value: s.smile, weight: 0.15 },
      { value: s.eyeOpen, weight: 0.15 },
      { value: s.proportions, weight: 0.15 },
      { value: s.blinkStillness, weight: 0.10 }
    ]
  }
};

/**
 * 실제 MediaPipe 측정값을 공개된 가중치 규칙으로 60~100점에 환산합니다.
 * 이 점수는 학습·진단·관상학적 예측이 아닌 오락용 계산 결과입니다.
 */
export function createFortune(data, metrics) {
  if (!data?.categories || !data?.fortunes || !data?.score_bands || !metrics) {
    throw new Error('운세 점수를 계산할 얼굴 측정 데이터가 부족합니다.');
  }

  const signals = getSignals(metrics);
  const results = data.categories.map((category) => {
    const rule = SCORE_RULES[category.id];
    if (!rule) throw new Error(`점수 계산 기준이 없습니다: ${category.id}`);

    const index = weightedMean(rule.features(signals));
    if (index === null) throw new Error(`${category.name} 점수 계산에 필요한 측정값이 부족합니다.`);

    const score = Math.max(60, Math.min(100, 60 + Math.round(index * 40)));
    const band = data.score_bands.find((item) => item.min_score <= score && score <= item.max_score);
    const messages = data.fortunes.filter((item) =>
      item.category === category.id && item.min_score <= score && score <= item.max_score
    );
    if (!band || !messages.length) throw new Error(`${category.name} 결과 문장을 찾을 수 없습니다.`);

    // 동일한 측정값과 점수는 항상 같은 문장을 선택합니다.
    const chosen = messages[score % messages.length];
    return {
      category: category.name,
      score,
      band: band.label,
      message: chosen.message,
      basis: rule.basis
    };
  });

  return {
    results,
    notice: '얼굴 측정값을 서비스 내부의 가중치 규칙으로 환산한 오락용 점수입니다. 실제 운명, 성격, 능력 또는 미래를 예측하지 않습니다.'
  };
}

export const FORTUNE_SCORE_METHOD = '측정값 정규화 → 항목별 가중 평균 → 60~100점 환산';
