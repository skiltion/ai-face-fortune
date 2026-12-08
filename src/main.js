import {
  FilesetResolver,
  FaceLandmarker,
  DrawingUtils
} from '@mediapipe/tasks-vision';
import QRCode from 'qrcode';
import { createFortune, restoreFortuneFromScores } from './lib/fortune.js';
import { createSharePayload, createShareUrl as buildShareUrl, readSharePayload } from './lib/share.js';
import { getAnimalProfile } from './lib/animal.js';
import './styles.css';

const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';
const WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
const MODEL_VERSION = '1.2.3';
const SCHOOL_URL = 'https://smc.sen.hs.kr';
const ANALYSIS_DURATION = 8200;

const app = document.querySelector('#app');

const state = {
  view: 'home',
  data: null,
  dataError: '',
  notice: '',
  stream: null,
  landmarker: null,
  cameraRequestToken: 0,
  rafId: null,
  analysisRafId: null,
  lastDetectAt: 0,
  lastVideoTime: -1,
  lastSeenAt: 0,
  faceDetected: false,
  metrics: null,
  snapshotDataUrl: '',
  snapshotCanvas: null,
  metricHistory: [],
  faceStats: null,
  fortune: null,
  career: null,
  selectedInterests: new Set(),
  analysisStartedAt: 0,
  analysisProgress: 0,
  qrDataUrl: '',
  qrKind: 'fortune',
  qrGenerationId: 0
};

const METRICS = [
  { id: 'face_ratio', name: '얼굴 세로 / 가로', group: '얼굴 비율', unit: 'ratio', max: 2 },
  { id: 'left_eye_open', name: '왼쪽 눈 개방 비율', group: '눈 측정', unit: 'ratio', max: 0.7 },
  { id: 'right_eye_open', name: '오른쪽 눈 개방 비율', group: '눈 측정', unit: 'ratio', max: 0.7 },
  { id: 'left_eye_angle', name: '왼쪽 눈꼬리 각도', group: '눈 측정', unit: 'degree', max: 35 },
  { id: 'right_eye_angle', name: '오른쪽 눈꼬리 각도', group: '눈 측정', unit: 'degree', max: 35 },
  { id: 'nose_width', name: '코 너비 / 얼굴 너비', group: '얼굴 비율', unit: 'ratio', max: 0.6 },
  { id: 'mouth_width', name: '입 너비 / 얼굴 너비', group: '얼굴 비율', unit: 'ratio', max: 0.8 }
];

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[char]);
}

function randomItem(items) {
  return items[Math.floor(Math.random() * items.length)];
}

function formatMetric(id, value) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '측정 불가';
  const config = METRICS.find((item) => item.id === id);
  if (!config) return value.toFixed(2);
  if (config.unit === 'degree') return `${value.toFixed(1)}°`;
  if (config.unit === 'coefficient') return `${(value * 100).toFixed(1)}%`;
  return value.toFixed(3);
}

function metricBarWidth(id, value) {
  const config = METRICS.find((item) => item.id === id);
  if (!config || value === null || value === undefined || !Number.isFinite(value)) return 0;
  const raw = config.unit === 'degree'
    ? (Math.abs(value) / config.max) * 100
    : (value / config.max) * 100;
  return Math.max(2, Math.min(100, raw));
}

function renderMetricCards(metrics, compact = false) {
  if (!metrics) {
    return `<div class="metric-empty"><span class="metric-empty-icon">◎</span><strong>얼굴이 인식되면 측정값이 표시돼요.</strong><span>측정되지 않은 값은 임의의 숫자로 채우지 않습니다.</span></div>`;
  }
  const visible = compact ? METRICS.slice(0, 7) : METRICS;
  let lastGroup = '';
  return visible.map((item) => {
    const groupLabel = item.group !== lastGroup ? `<div class="metric-group-label">${escapeHtml(item.group)}</div>` : '';
    lastGroup = item.group;
    const value = metrics[item.id];
    const available = Number.isFinite(value);
    return `${groupLabel}
      <article class="metric-card" data-metric-card="${item.id}">
        <div class="metric-card-top"><span>${escapeHtml(item.name)}</span><strong data-metric-value="${item.id}">${formatMetric(item.id, value)}</strong></div>
        <div class="metric-track"><span data-metric-bar="${item.id}" style="width:${metricBarWidth(item.id, value)}%"></span></div>
        <small>${available ? (item.unit === 'coefficient' ? '모델 계수 · 0~1' : item.unit === 'degree' ? '각도 · 도(°)' : '정규화 좌표 기반 비율') : '현재 프레임에서 측정할 수 없음'}</small>
      </article>`;
  }).join('');
}

function renderHeader() {
  return `<header class="site-header">
    <button class="brand" data-action="go-home" aria-label="FACEPLAY 홈으로">
      <span class="brand-mark"><span></span><span></span><span></span></span>
      <span class="brand-name">FACE<span>PLAY</span></span>
    </button>
    <div class="header-right">
      <span class="header-chip"><i></i> AI FACE EXPERIENCE</span>
      <button class="header-link" data-action="go-home">처음으로 <span>↗</span></button>
    </div>
  </header>`;
}

function renderFooter() {
  return `<footer class="site-footer">
    <div class="footer-brand">FACEPLAY <span>·</span> AI LUCK LAB</div>
    <p>얼굴 측정값은 공개된 오락용 계산 규칙에만 반영되며, 운명·성격·능력을 과학적으로 예측하지 않습니다.</p>
    <a href="${SCHOOL_URL}" target="_blank" rel="noopener noreferrer">세명컴퓨터고등학교 홈페이지 ↗</a>
  </footer>`;
}

function renderHome() {
  const notice = state.notice ? `<div class="notice-banner" role="alert"><span>!</span><div>${escapeHtml(state.notice)}</div><button data-action="dismiss-notice" aria-label="알림 닫기">×</button></div>` : '';
  const datasetInfo = state.data ? `${state.data.fortune.fortunes.length}개의 운세 문장 · ${state.data.departments.departments.length}개 학과` : '데이터 불러오는 중';
  const loading = state.data ? '' : `<span class="button-spinner"></span>`;
  return `<main class="home-view page-wrap">
    ${notice}
    <section class="hero-section">
      <div class="hero-copy">
        <div class="eyebrow"><span class="eyebrow-line"></span> 나를 알아보는 즐거운 AI 체험</div>
        <h1>얼굴을 읽고,<br /><em>나만의 점수를 확인해!</em></h1>
        <p class="hero-description">분석 시작을 누른 순간의 얼굴 사진 한 장을 측정해요.<br />측정값을 정해진 계산 기준에 적용해<br class="desktop-only" /> 가상 운세 점수를 만들고 미래 캐릭터도 탐색해요.</p>
        <div class="hero-actions">
          <button class="button button-primary button-large" data-action="start-camera" ${state.data ? '' : 'disabled'}>
            ${loading}<span>${state.data ? '카메라로 시작하기' : '데이터 준비 중'}</span><b>→</b>
          </button>
          <span class="hero-meta"><i class="meta-lock">⌑</i> 사진 저장 없이 브라우저에서 처리</span>
        </div>
        <div class="hero-stats">
          <div><strong>478</strong><span>얼굴 특징점</span></div>
          <div><strong>7</strong><span>정적 측정 지표</span></div>
          <div><strong>6</strong><span>탐색 가능한 학과</span></div>
        </div>
      </div>
      <div class="hero-art-wrap" aria-hidden="true">
        <div class="hero-orbit orbit-one"></div><div class="hero-orbit orbit-two"></div>
        <div class="hero-art-card">
          <div class="art-topline"><span>FACE SCAN / 01</span><span class="art-live"><i></i> READY</span></div>
          <div class="face-art">
            <svg viewBox="0 0 320 360" role="img" aria-label="추상적인 얼굴 특징점 일러스트">
              <defs><linearGradient id="faceGlow" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#b4f4ed"/><stop offset="1" stop-color="#8e8afc"/></linearGradient></defs>
              <path d="M160 35 C84 35 58 92 65 179 C70 261 111 316 160 322 C209 316 250 261 255 179 C262 92 236 35 160 35Z" fill="url(#faceGlow)" opacity=".13" stroke="#9ef1e8" stroke-width="2"/>
              <path d="M91 154 Q118 131 145 153 M175 153 Q202 131 229 154" fill="none" stroke="#b6fff1" stroke-width="5" stroke-linecap="round"/>
              <path d="M160 157 L145 222 Q160 233 175 222" fill="none" stroke="#b6fff1" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"/>
              <path d="M119 263 Q160 289 201 263" fill="none" stroke="#b6fff1" stroke-width="5" stroke-linecap="round"/>
              <path d="M73 83 Q160 -4 247 83" fill="none" stroke="#a69cff" stroke-width="2" stroke-dasharray="5 8"/>
              <g fill="#a7fff0"><circle cx="160" cy="36" r="4"/><circle cx="94" cy="105" r="3"/><circle cx="226" cy="105" r="3"/><circle cx="91" cy="154" r="3"/><circle cx="145" cy="153" r="3"/><circle cx="175" cy="153" r="3"/><circle cx="229" cy="154" r="3"/><circle cx="145" cy="222" r="3"/><circle cx="175" cy="222" r="3"/><circle cx="119" cy="263" r="3"/><circle cx="201" cy="263" r="3"/><circle cx="160" cy="322" r="4"/></g>
              <g stroke="#a7fff0" opacity=".35"><path d="M160 36V322 M65 179H255 M91 154L119 263 M229 154L201 263" stroke-dasharray="3 6"/></g>
            </svg>
            <div class="art-scan-line"></div>
            <span class="art-coordinate coordinate-one">X 0.47 / Y 0.32</span>
            <span class="art-coordinate coordinate-two">LANDMARKS · 478</span>
          </div>
          <div class="art-footer"><span>REAL-TIME LANDMARKS</span><span class="art-signal"><i></i><i></i><i></i><i></i><i></i></span></div>
        </div>
        <div class="floating-chip chip-top"><span>✦</span> 분석 결과 준비 완료!</div>
        <div class="floating-chip chip-bottom"><span class="chip-dot"></span> ON-DEVICE ANALYSIS</div>
      </div>
    </section>

    <section class="how-section">
      <div class="section-heading"><div><span class="section-kicker">HOW TO PLAY</span><h2>체험은 이렇게 진행돼요</h2></div><span class="section-side-note">약 1분이면 충분해요</span></div>
      <div class="step-grid">
        <article class="step-card"><span class="step-number">01</span><div class="step-icon icon-camera">◉</div><h3>얼굴 인식</h3><p>카메라를 켜고 화면 안에 얼굴을 맞춰요. 실시간 특징점이 얼굴 위에 표시돼요.</p></article>
        <article class="step-card"><span class="step-number">02</span><div class="step-icon icon-scan">⌁</div><h3>특징 데이터 분석</h3><p>얼굴 비율과 눈·코·입 위치, 표정 움직임 계수를 실제 모델 출력으로 측정해요.</p></article>
        <article class="step-card"><span class="step-number">03</span><div class="step-icon icon-star">✧</div><h3>가상 운세 점수 계산</h3><p>실제 측정값을 항목별 가중치 기준에 적용해 60~100점으로 환산해요.</p></article>
        <article class="step-card"><span class="step-number">04</span><div class="step-icon icon-rocket">↗</div><h3>미래 캐릭터 탐색</h3><p>관심사를 선택하거나 랜덤으로 캐릭터를 만나고 6개 학과를 둘러봐요.</p></article>
      </div>
      <div class="home-bottom-note"><span>ⓘ</span><p><strong>안심하고 체험하세요.</strong> 얼굴 사진과 특징점은 저장하거나 앱 서버로 전송하지 않아요. 운세와 진로 콘텐츠는 재미를 위한 가상 결과예요.</p><span class="data-mini">${escapeHtml(datasetInfo)}</span></div>
    </section>
  </main>${renderFooter()}`;
}

function renderCameraLoading() {
  return `<main class="page-wrap state-page"><div class="loading-card"><div class="loader-orbit"><span></span><span></span><span></span></div><span class="section-kicker">INITIALIZING FACE LANDMARKER</span><h2>카메라와 AI 모델을 준비하고 있어요</h2><p>브라우저에서 얼굴 특징점을 분석할 수 있도록 필요한 모델을 불러옵니다.</p><div class="loading-list"><span class="loading-row"><i class="loading-check">✓</i> 카메라 연결 및 권한 확인</span><span class="loading-row"><i class="loading-pulse"></i> MediaPipe 모델과 WASM 준비 중</span><span class="loading-row"><i class="loading-pulse muted"></i> 미리보기 얼굴 감지 준비</span></div><button class="button button-ghost" data-action="go-home">취소</button></div></main>${renderFooter()}`;
}

function renderCameraStage() {
  // 분석 화면을 다시 렌더링해도 촬영 원본의 가로·세로 비율을 유지합니다.
  const snapshotAspectRatio = state.snapshotCanvas?.width && state.snapshotCanvas?.height
    ? ` style="aspect-ratio:${state.snapshotCanvas.width} / ${state.snapshotCanvas.height};"`
    : '';
  return `<div class="camera-shell">
    <div class="camera-stage" id="camera-stage"${snapshotAspectRatio}>
      ${state.snapshotDataUrl ? `<img id="camera-snapshot" src="${state.snapshotDataUrl}" alt="특징 분석 시작 시점의 정지 화면" />` : '<video id="camera-video" autoplay muted playsinline></video>'}
      <canvas id="landmark-canvas"></canvas>
      <div class="camera-corner corner-tl"></div><div class="camera-corner corner-tr"></div><div class="camera-corner corner-bl"></div><div class="camera-corner corner-br"></div>
      <div class="camera-hud hud-top"><span>${state.snapshotDataUrl ? 'CAPTURED STILL IMAGE' : 'CAMERA PREVIEW'}</span><span class="hud-count">478 PTS</span></div>
      <div class="camera-hud hud-bottom"><span class="state-dot" id="face-state-dot"></span><span id="face-status">${state.snapshotDataUrl ? '촬영 시점의 화면을 분석하고 있어요' : '얼굴을 찾고 있어요'}</span><span class="hud-rec">${state.snapshotDataUrl ? '● STILL' : '● PREVIEW'}</span></div>
    </div>
    <div class="camera-tip"><span>✦</span> 얼굴 전체가 프레임 안에 들어오도록 정면을 바라봐 주세요.</div>
  </div>`;
}

function renderCameraPage() {
  const startDisabled = !state.faceDetected;
  const message = state.notice ? `<div class="inline-alert">${escapeHtml(state.notice)}</div>` : '';
  return `<main class="page-wrap app-page">
    <div class="page-title-row"><div><span class="section-kicker">STEP 01 — FACE RECOGNITION</span><h1>카메라에 얼굴을 맞춰주세요</h1><p>얼굴이 인식되면 실제 측정값이 오른쪽에 나타나요.</p></div><div class="step-pill"><b>01</b><span>FACE SCAN</span></div></div>
    ${message}
    <div class="camera-layout">
      <section class="panel camera-panel"><div class="panel-heading"><div><span class="panel-index">A / CAMERA</span><h2>카메라 미리보기</h2></div><span class="live-badge"><i></i> PREVIEW</span></div>
        ${renderCameraStage()}
        <div class="camera-controls"><div class="control-hint"><span class="hint-check">✓</span><span>사진과 영상은 이 기기 안에서만 처리돼요.</span></div><div class="control-buttons"><button class="button button-ghost" data-action="cancel-camera">그만하기</button><button class="button button-primary" data-action="start-analysis" ${startDisabled ? 'disabled' : ''}><span>특징 분석 시작</span><b>→</b></button></div></div>
      </section>
      <aside class="panel metrics-panel"><div class="panel-heading"><div><span class="panel-index">B / PREVIEW DATA</span><h2>얼굴 위치 확인</h2></div><span class="data-counter"><b id="landmark-count">—</b><small>LANDMARKS</small></span></div>
        <div class="metrics-intro"><span class="mini-wave">〰</span><p id="metrics-state">얼굴이 인식되면 실제 모델 출력값이 표시됩니다.</p></div>
        <div class="metric-list" id="live-metrics">${renderMetricCards(state.metrics, true)}</div>
        <div class="metrics-footnote">측정값은 자세와 원근에 따라 달라질 수 있는 근사값이며, 성격·감정·능력 판단에 사용하지 않아요.</div>
      </aside>
    </div>
  </main>${renderFooter()}`;
}

function renderAnalysisPage() {
  const steps = [
    ['01', '촬영 프레임 고정', '분석 버튼을 누른 순간의 화면 캡처'],
    ['02', '얼굴 비율 계산', '정지 이미지에서 눈·코·입의 거리와 비율 측정'],
    ['03', '특징점 시각화', '캡처 이미지 위에 얼굴 랜드마크 표시'],
    ['04', '운세 점수 계산', '실제 측정값을 항목별 가중치 기준으로 환산']
  ];
  return `<main class="page-wrap app-page analysis-page">
    <div class="page-title-row"><div><span class="section-kicker">STEP 02 — FEATURE ANALYSIS</span><h1>얼굴 특징을 분석하고 있어요</h1><p>특징 분석 시작을 누른 순간의 한 장면만 분석합니다.</p></div><div class="step-pill active"><b>02</b><span>ANALYZING</span></div></div>
    <section class="analysis-banner"><div class="analysis-banner-copy"><span class="analysis-orbit-icon">✳</span><div><strong>촬영한 한 장면을 분석 중</strong><p>촬영 시점의 정지 이미지에서 얼굴 특징점을 한 번 추출합니다.</p></div></div><div class="progress-number"><strong id="analysis-percent">0</strong><span>%</span></div><div class="progress-track"><span id="analysis-progress-bar"></span></div></section>
    <div class="analysis-layout">
      <section class="panel analysis-visual-panel"><div class="panel-heading"><div><span class="panel-index">CAPTURED / LANDMARK VIEW</span><h2>얼굴 특징점 시각화</h2></div><span class="live-badge"><i></i> STILL IMAGE</span></div>
        ${renderCameraStage()}
        <div class="analysis-live-values"><div><span>감지된 특징점</span><strong id="analysis-landmark-count">478</strong></div><div><span>분석 진행</span><strong id="analysis-stage-label">이미지 측정 중</strong></div><div><span>처리 방식</span><strong>ON-DEVICE</strong></div></div>
      </section>
      <aside class="panel analysis-steps-panel"><div class="panel-heading"><div><span class="panel-index">ANALYSIS FLOW</span><h2>분석 단계</h2></div><span class="step-count">04 STAGES</span></div>
        <div class="analysis-step-list">${steps.map((item, index) => `<div class="analysis-step" data-analysis-step="${index}"><span class="analysis-step-number">${item[0]}</span><div><strong>${item[1]}</strong><small>${item[2]}</small></div><span class="analysis-step-state">대기</span></div>`).join('')}</div>
        <div class="analysis-live-metrics"><div class="mini-section-heading"><span>CAPTURED MEASUREMENTS</span><i></i></div><div class="metric-list compact-metric-list" id="analysis-metrics">${renderMetricCards(state.metrics, true)}</div></div>
        <div class="analysis-disclaimer">※ 분석은 버튼을 누른 순간의 정지 이미지 한 장으로 진행합니다. 눈 깜빡임·움직임·시간에 따른 표정 변화 계수는 사용하지 않습니다. 측정값은 오락용 점수 계산에만 반영됩니다. 이 규칙은 실제 운명·성격·능력을 예측하는 과학적 기준이 아닙니다.</div>
      </aside>
    </div>
    <div class="analysis-cancel-row"><span>분석이 완료되면 측정값에 따른 점수와 계산 기준을 확인할 수 있습니다.</span><button class="text-button" data-action="abort-analysis">분석 취소</button></div>
  </main>${renderFooter()}`;
}

function renderFortuneResult() {
  const fortune = state.fortune;
  if (!fortune) return '<main class="page-wrap state-page"><div class="loading-card"><h2>결과를 불러오는 중입니다.</h2></div></main>';
  const topScore = [...fortune.results].sort((a, b) => b.score - a.score)[0];
  const animalProfile = getAnimalProfile(fortune);
  const restoredNotice = state.notice ? `<div class="notice-banner restored-banner"><span>✓</span><div>${escapeHtml(state.notice)}</div></div>` : '';
  return `<main class="page-wrap app-page result-page">
    ${restoredNotice}
    <div class="result-intro"><div><span class="section-kicker">STEP 03 — DATA-BASED SCORE</span><h1>측정 데이터로 점수를 계산했어요!</h1><p>실제 얼굴 측정값을 사전에 정한 가중치 규칙으로 환산한 오락용 결과예요.</p></div><div class="result-stamp"><span>YOUR</span><strong>SCORE</strong><i>✦</i></div></div>
    <div class="result-layout">
      <section class="result-main">
        <div class="panel fortune-panel" id="fortune-card">
          <div class="fortune-card-top"><div><span class="panel-index">DATA-BASED FORTUNE</span><h2>나의 가상 운세 리포트</h2></div><span class="fortune-sparkle">✳</span></div>
          <div class="fortune-highlight"><div class="highlight-label">측정 데이터 기준 가장 높은 점수</div><div class="highlight-content"><strong>${escapeHtml(topScore.category)}</strong><span>${topScore.score}<small> / 100</small></span></div><p>${escapeHtml(topScore.message)}</p></div>
          <div class="fortune-score-list">${fortune.results.map((item, index) => `<article class="fortune-score-row"><div class="score-row-index">0${index + 1}</div><div class="score-row-copy"><div class="score-row-title"><strong>${escapeHtml(item.category)}</strong><span>${escapeHtml(item.band)}</span></div><p>${escapeHtml(item.message)}</p><div class="score-track"><span style="width:${item.score}%"></span></div></div><div class="score-number">${item.score}<small>점</small></div></article>`).join('')}</div>
          <section class="score-method-panel"><div class="score-method-heading"><span class="panel-index">SCORING RULE</span><strong>점수는 이렇게 계산했어요</strong></div><p>특징 분석 시작을 누른 순간의 정지 이미지에서 얼굴·눈·코·입의 기하학적 비율을 측정합니다. 각 측정값을 0~1로 정규화하고 항목별 가중 평균을 적용해 60~100점으로 환산합니다. 움직임·눈 깜빡임·시간에 따른 표정 변화는 사용하지 않습니다. 측정할 수 없는 값은 해당 항목의 가중 평균에서 제외합니다.</p><div class="score-method-list">${fortune.results.map((item) => `<div class="score-method-row"><strong>${escapeHtml(item.category)}</strong><span>${escapeHtml(item.basis)}</span></div>`).join('')}</div><small>※ 가중치와 환산 범위는 서비스에서 정한 놀이용 규칙이며, 관상학·의학·심리학적 예측 기준이 아닙니다.</small></section>
          <div class="fortune-notice">ⓘ ${escapeHtml(fortune.notice)}</div>
        </div>
        ${animalProfile ? `<section class="panel animal-result-panel">
          <div class="animal-result-copy"><span class="panel-index">YOUR SCORE ANIMAL</span><h2>이번 결과의 동물상은 <strong>${escapeHtml(animalProfile.name)}</strong></h2><p>5개 운세 점수 평균 <strong>${animalProfile.averageScore.toFixed(1)}점</strong> · ${animalProfile.rangeLabel} 구간</p><small>점수 구간에 연결된 오락용 이미지입니다. 얼굴이 실제 동물과 닮았다는 의미는 아닙니다.</small></div>
          <div class="animal-result-art"><img src="${animalProfile.image}" alt="${escapeHtml(animalProfile.name)} 임시 이미지" /></div>
        </section>` : ''}
        <section class="panel measured-result-panel"><div class="panel-heading"><div><span class="panel-index">REAL FACE DATA</span><h2>내 얼굴에서 측정한 특징</h2></div><span class="actual-data-tag">실제 모델 출력</span></div><p class="measured-description">아래 수치는 카메라에서 측정한 실제 특징값입니다. 위 점수는 이 값을 내부 가중치 규칙으로 환산했지만, 성격·능력·실제 운명을 뜻하지 않습니다.</p>${state.faceStats ? `<div class="metric-result-grid">${METRICS.map((item) => `<div class="metric-result-item"><span>${escapeHtml(item.name)}</span><strong>${formatMetric(item.id, state.faceStats[item.id])}</strong></div>`).join('')}</div>` : `<div class="restored-data-note">QR 결과에는 얼굴 측정 데이터가 포함되지 않아 이 기기에서 다시 측정값을 표시할 수 없습니다.</div>`}<div class="measured-footnote">${escapeHtml(state.data?.features?.notice || '')}</div></section>
        <div class="result-actions"><button class="button button-primary button-large" data-action="open-career">나의 미래 캐릭터 알아보기 <b>→</b></button><button class="button button-ghost" data-action="download-fortune">결과 카드 이미지 저장 <span>↓</span></button></div>
      </section>
      <aside class="result-aside"><section class="panel qr-panel"><div class="qr-heading"><span class="panel-index">SAVE YOUR RESULT</span><h3>결과를 QR로 간직해요</h3><p>QR을 스캔하면 측정 데이터로 계산한 점수를 다시 확인할 수 있어요.</p></div><div class="qr-frame"><img id="qr-image" alt="가상 운세 복원 QR 코드" /><span class="qr-loading">QR 생성 중</span></div><span class="qr-caption">얼굴 사진·좌표·개인정보는 QR에 포함되지 않아요.</span><button class="text-button copy-link-button" data-action="copy-fortune-link">결과 링크 복사 ↗</button></section>
        <section class="panel privacy-mini-card"><span class="privacy-icon">⌑</span><strong>데이터는 내 기기에서</strong><p>카메라는 결과 화면으로 이동하면 자동으로 종료돼요. 측정값도 서버에 저장하지 않아요.</p></section>
      </aside>
    </div>
  </main>${renderFooter()}`;
}

function getDepartment(id) {
  return state.data?.departments?.departments.find((item) => item.id === id);
}

function getCareerSelection() {
  if (!state.career) return null;
  const department = getDepartment(state.career.departmentId);
  if (!department) return null;
  const character = department.characters.find((item) => item.id === state.career.characterId) || department.characters[0];
  return { department, character };
}

function renderDepartmentCard(department) {
  const selected = state.career?.departmentId === department.id;
  return `<button class="department-choice ${selected ? 'selected' : ''}" data-action="select-department" data-department="${escapeHtml(department.id)}">
    <span class="department-choice-icon"><img src="/characters/${escapeHtml(department.id)}.svg" alt="" /></span>
    <span class="department-choice-copy"><strong>${escapeHtml(department.department)}</strong><small>${escapeHtml(department.keywords.join(' · '))}</small></span>
    <span class="department-choice-arrow">${selected ? '✓' : '↗'}</span>
  </button>`;
}

function renderCareerPage() {
  const restoredNotice = state.notice ? `<div class="notice-banner restored-banner"><span>✓</span><div>${escapeHtml(state.notice)}</div></div>` : '';
  const selection = getCareerSelection();
  const department = selection?.department;
  const character = selection?.character;
  const allKeywords = [...new Set(state.data.departments.departments.flatMap((item) => item.keywords))];
  return `<main class="page-wrap app-page career-page">
    ${restoredNotice}
    <div class="page-title-row"><div><span class="section-kicker">STEP 04 — FUTURE CHARACTER</span><h1>나의 미래 캐릭터를 만나봐요</h1><p>관심사를 고르거나 학과를 직접 탐색해 보세요. 얼굴 측정값은 추천에 사용하지 않아요.</p></div><div class="step-pill active"><b>04</b><span>EXPLORE</span></div></div>
    <section class="interest-panel panel"><div class="interest-panel-heading"><div><span class="panel-index">FIND YOUR INTEREST</span><h2>요즘 어떤 것에 관심이 있나요?</h2></div><span class="optional-label">선택 사항</span></div><div class="interest-tags">${allKeywords.map((keyword) => `<button class="interest-tag ${state.selectedInterests.has(keyword) ? 'active' : ''}" data-action="toggle-interest" data-interest="${escapeHtml(keyword)}">${state.selectedInterests.has(keyword) ? '✓ ' : '+ '}${escapeHtml(keyword)}</button>`).join('')}</div><div class="interest-actions"><span>${state.selectedInterests.size ? `${state.selectedInterests.size}개 관심사 선택됨` : '선택하지 않아도 랜덤으로 만날 수 있어요.'}</span><div><button class="text-button" data-action="clear-interests">초기화</button><button class="button button-primary button-small" data-action="recommend-interest" ${state.selectedInterests.size ? '' : 'disabled'}>관심사로 캐릭터 찾기 →</button></div></div></section>
    ${department && character ? `<section class="career-feature-card">
      <div class="career-art-panel"><div class="career-art-top"><span>YOUR FUTURE CHARACTER</span><span class="art-live"><i></i> UNLOCKED</span></div><div class="career-avatar"><div class="avatar-glow"></div><img src="/characters/${escapeHtml(department.id)}.svg" alt="${escapeHtml(department.department)} 캐릭터 일러스트" /></div><div class="career-character-id">CHARACTER / ${escapeHtml(character.id.toUpperCase())}</div></div>
      <div class="career-feature-copy"><span class="career-department-label">${escapeHtml(department.department)}</span><h2>${escapeHtml(character.name)}</h2><p class="career-description">${escapeHtml(department.description)}</p><div class="career-keywords">${department.keywords.map((item) => `<span>${escapeHtml(item)}</span>`).join('')}</div><div class="career-info-grid"><div><small>배워볼 내용</small><p>${department.learning_topics.map(escapeHtml).join(' · ')}</p></div><div><small>대표 프로젝트</small><p>${department.projects.map(escapeHtml).join(' · ')}</p></div><div><small>관련 직업 예시</small><p>${department.careers.map(escapeHtml).join(' · ')}</p></div></div><div class="career-feature-actions"><button class="button button-primary" data-action="download-career">캐릭터 카드 저장 <span>↓</span></button><button class="button button-ghost" data-action="random-career">다른 캐릭터 만나기 ↻</button></div></div>
    </section>` : ''}
    <section class="department-explore-section"><div class="section-heading"><div><span class="section-kicker">DEPARTMENT EXPLORER</span><h2>6개 학과를 모두 탐색해 보세요</h2></div><span class="section-side-note">카드를 누르면 해당 학과 캐릭터가 열려요</span></div><div class="department-grid">${state.data.departments.departments.map(renderDepartmentCard).join('')}</div></section>
    <div class="career-bottom-row"><div class="curriculum-note"><span>ⓘ</span><p><strong>${escapeHtml(state.data.departments.notice)}</strong><br />${escapeHtml(state.data.departments.curriculum_note)}</p></div><aside class="panel career-qr-panel"><div><span class="panel-index">SAVE CHARACTER</span><strong>캐릭터를 QR로 저장</strong><small>QR에는 가상 운세와 캐릭터 ID만 포함돼요.</small></div><div class="qr-frame qr-frame-small"><img id="qr-image" alt="미래 캐릭터 복원 QR 코드" /><span class="qr-loading">QR</span></div><button class="text-button" data-action="copy-career-link">링크 복사 ↗</button></aside></div>
    <div class="career-bottom-actions"><button class="button button-ghost" data-action="back-result">← 운세 결과로</button><a class="button button-outline" href="${SCHOOL_URL}" target="_blank" rel="noopener noreferrer">세명컴퓨터고등학교 홈페이지 ↗</a><button class="button button-primary" data-action="restart">다시 체험하기 ↻</button></div>
  </main>${renderFooter()}`;
}

function render() {
  const views = {
    home: renderHome,
    'camera-loading': renderCameraLoading,
    camera: renderCameraPage,
    analysis: renderAnalysisPage,
    result: renderFortuneResult,
    career: renderCareerPage
  };
  const renderer = views[state.view] || renderHome;
  app.innerHTML = `${renderHeader()}${renderer()}<div id="toast" class="toast" role="status" aria-live="polite"></div>`;
  if (state.view === 'camera' || state.view === 'analysis') {
    requestAnimationFrame(() => attachCurrentVideo());
  }
  if (state.view === 'result') generateQr('fortune');
  if (state.view === 'career') generateQr('career');
  window.scrollTo(0, 0);
}

async function loadDatasets() {
  try {
    const [fortuneResponse, featureResponse, departmentResponse] = await Promise.all([
      fetch('/data/fortune_dataset.json'),
      fetch('/data/face_features.json'),
      fetch('/data/department_dataset.json')
    ]);
    if (![fortuneResponse, featureResponse, departmentResponse].every((response) => response.ok)) {
      throw new Error('데이터 파일을 불러오지 못했습니다. 배포 파일의 public/data 폴더를 확인해 주세요.');
    }
    const [fortune, features, departments] = await Promise.all([
      fortuneResponse.json(), featureResponse.json(), departmentResponse.json()
    ]);
    if (!fortune.categories?.length || !fortune.fortunes?.length || !departments.departments?.length) {
      throw new Error('데이터 파일의 형식이 올바르지 않습니다.');
    }
    state.data = { fortune, features, departments };
    restoreFromHash();
    render();
  } catch (error) {
    state.dataError = error.message || '데이터 로딩 중 오류가 발생했습니다.';
    state.notice = state.dataError;
    render();
  }
}

async function createFaceLandmarker() {
  const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
  const options = {
    baseOptions: { modelAssetPath: MODEL_URL, delegate: 'GPU' },
    runningMode: 'VIDEO',
    numFaces: 1,
    outputFaceBlendshapes: false,
    outputFacialTransformationMatrixes: false
  };
  try {
    return await FaceLandmarker.createFromOptions(vision, options);
  } catch (gpuError) {
    return FaceLandmarker.createFromOptions(vision, {
      ...options,
      baseOptions: { modelAssetPath: MODEL_URL, delegate: 'CPU' }
    });
  }
}

async function startCamera() {
  if (!state.data) return;
  if (!navigator.mediaDevices?.getUserMedia) {
    state.notice = '이 브라우저에서는 카메라를 사용할 수 없습니다. HTTPS 또는 localhost에서 접속해 주세요.';
    render();
    return;
  }
  state.notice = '';
  state.snapshotDataUrl = '';
  state.snapshotCanvas = null;
  state.view = 'camera-loading';
  render();
  const requestToken = ++state.cameraRequestToken;
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 24, max: 30 }
      }
    });
    if (requestToken !== state.cameraRequestToken) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }
    state.stream = stream;
    const landmarker = await createFaceLandmarker();
    if (requestToken !== state.cameraRequestToken) {
      stream.getTracks().forEach((track) => track.stop());
      landmarker.close?.();
      return;
    }
    state.landmarker = landmarker;
    state.metrics = null;
    state.faceStats = null;
    state.metricHistory = [];
    state.faceDetected = false;
    state.lastSeenAt = 0;
    state.lastVideoTime = -1;
    state.view = 'camera';
    state.notice = '';
    render();
    await attachCurrentVideo();
    startFaceLoop();
  } catch (error) {
    if (requestToken !== state.cameraRequestToken) return;
    releaseCameraResources();
    const message = error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError'
      ? '카메라 권한이 거부되었어요. 브라우저 주소창의 카메라 권한을 허용한 뒤 다시 시도해 주세요.'
      : error?.name === 'NotFoundError'
        ? '사용할 수 있는 카메라를 찾지 못했어요. 카메라가 연결되어 있는지 확인해 주세요.'
        : `카메라 또는 AI 모델을 시작하지 못했어요. ${error?.message || '브라우저 호환성을 확인해 주세요.'}`;
    state.notice = message;
    state.view = 'home';
    render();
  }
}

async function attachCurrentVideo() {
  if (!state.stream) return;
  const video = $('#camera-video');
  if (!video) return;
  if (video.srcObject !== state.stream) video.srcObject = state.stream;
  video.muted = true;
  video.playsInline = true;
  try {
    await video.play();
  } catch (error) {
    console.warn('Video playback needs user interaction:', error);
  }
  const stage = $('#camera-stage');
  if (stage && video.videoWidth && video.videoHeight) {
    stage.style.aspectRatio = `${video.videoWidth} / ${video.videoHeight}`;
  }
}

function pixelPoint(landmarks, index, video) {
  const point = landmarks[index];
  if (!point) return null;
  return { x: point.x * video.videoWidth, y: point.y * video.videoHeight };
}

function pointDistance(landmarks, first, second, video) {
  const a = pixelPoint(landmarks, first, video);
  const b = pixelPoint(landmarks, second, video);
  if (!a || !b) return null;
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function safeDivide(numerator, denominator) {
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator) || denominator <= 0) return null;
  return numerator / denominator;
}

function measureFace(result, frame) {
  const landmarks = result.faceLandmarks?.[0];
  const sourceWidth = frame.videoWidth || frame.width;
  const sourceHeight = frame.videoHeight || frame.height;
  if (!landmarks || !sourceWidth || !sourceHeight) return null;
  const source = { videoWidth: sourceWidth, videoHeight: sourceHeight };
  const faceWidth = pointDistance(landmarks, 234, 454, source);
  const faceHeight = pointDistance(landmarks, 10, 152, source);
  const leftEyeHeight = pointDistance(landmarks, 385, 380, source);
  const leftEyeHeight2 = pointDistance(landmarks, 387, 373, source);
  const leftEyeWidth = pointDistance(landmarks, 362, 263, source);
  const rightEyeHeight = pointDistance(landmarks, 160, 144, source);
  const rightEyeHeight2 = pointDistance(landmarks, 158, 153, source);
  const rightEyeWidth = pointDistance(landmarks, 33, 133, source);
  const p263 = pixelPoint(landmarks, 263, source);
  const p362 = pixelPoint(landmarks, 362, source);
  const p33 = pixelPoint(landmarks, 33, source);
  const p133 = pixelPoint(landmarks, 133, source);
  const leftAngle = p263 && p362
    ? Math.atan2(-(p263.y - p362.y), Math.abs(p263.x - p362.x)) * 180 / Math.PI
    : null;
  const rightAngle = p33 && p133
    ? Math.atan2(-(p33.y - p133.y), Math.abs(p33.x - p133.x)) * 180 / Math.PI
    : null;
  return {
    face_ratio: safeDivide(faceHeight, faceWidth),
    left_eye_open: safeDivide(((leftEyeHeight || 0) + (leftEyeHeight2 || 0)) / 2, leftEyeWidth),
    right_eye_open: safeDivide(((rightEyeHeight || 0) + (rightEyeHeight2 || 0)) / 2, rightEyeWidth),
    left_eye_angle: leftAngle,
    right_eye_angle: rightAngle,
    nose_width: safeDivide(pointDistance(landmarks, 98, 327, source), faceWidth),
    mouth_width: safeDivide(pointDistance(landmarks, 61, 291, source), faceWidth),
    landmark_count: landmarks.length
  };
}

function smoothMetrics(metrics) {
  state.metricHistory.push(metrics);
  if (state.metricHistory.length > 6) state.metricHistory.shift();
  const averaged = {};
  for (const key of Object.keys(metrics)) {
    if (key === 'landmark_count') {
      averaged[key] = metrics[key];
      continue;
    }
    const values = state.metricHistory.map((entry) => entry[key]).filter(Number.isFinite);
    averaged[key] = values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
  }
  return averaged;
}

function drawLandmarks(video, canvas, landmarks) {
  const ctx = canvas.getContext('2d');
  const width = video.videoWidth || video.width;
  const height = video.videoHeight || video.height;
  if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  if (!landmarks) return;
  try {
    const drawer = new DrawingUtils(ctx);
    const mesh = FaceLandmarker.FACE_LANDMARKS_TESSELATION;
    const oval = FaceLandmarker.FACE_LANDMARKS_FACE_OVAL;
    const leftEye = FaceLandmarker.FACE_LANDMARKS_LEFT_EYE;
    const rightEye = FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE;
    const lips = FaceLandmarker.FACE_LANDMARKS_LIPS;
    if (mesh) drawer.drawConnectors(landmarks, mesh, { color: 'rgba(127, 246, 225, 0.34)', lineWidth: 0.55 });
    if (oval) drawer.drawConnectors(landmarks, oval, { color: '#9bf3e7', lineWidth: 1.7 });
    if (leftEye) drawer.drawConnectors(landmarks, leftEye, { color: '#b3a8ff', lineWidth: 1.2 });
    if (rightEye) drawer.drawConnectors(landmarks, rightEye, { color: '#b3a8ff', lineWidth: 1.2 });
    if (lips) drawer.drawConnectors(landmarks, lips, { color: '#ffb1c2', lineWidth: 1.25 });
  } catch (error) {
    // Landmark dots below remain available if a drawing constant differs by package version.
  }
  ctx.fillStyle = '#a9fff0';
  for (let index = 0; index < landmarks.length; index += 3) {
    const point = landmarks[index];
    ctx.beginPath();
    ctx.arc(point.x * canvas.width, point.y * canvas.height, index % 9 === 0 ? 1.9 : 1.1, 0, Math.PI * 2);
    ctx.fill();
  }
}

function updateLiveUI() {
  if (state.view !== 'camera' && state.view !== 'analysis') return;
  const status = $('#face-status');
  const dot = $('#face-state-dot');
  const count = $('#landmark-count');
  const message = $('#metrics-state');
  const analysisCount = $('#analysis-landmark-count');
  const startButton = $('[data-action="start-analysis"]');
  if (status) status.textContent = state.faceDetected ? '얼굴 인식 완료 · 정면을 유지해 주세요' : '얼굴을 찾고 있어요 · 화면 중앙을 바라봐 주세요';
  if (dot) dot.classList.toggle('detected', state.faceDetected);
  if (count) count.textContent = state.faceDetected ? String(state.metrics?.landmark_count ?? 478) : '—';
  if (analysisCount) analysisCount.textContent = state.faceDetected ? String(state.metrics?.landmark_count ?? 478) : '추적 중';
  if (message) message.textContent = state.faceDetected ? '실제 모델 출력값을 이동 평균으로 부드럽게 표시하고 있어요.' : '얼굴이 인식되면 실제 모델 출력값이 표시됩니다.';
  if (startButton) startButton.disabled = !state.faceDetected;
  updateMetricCardsDom();
}

function updateMetricCardsDom() {
  if (!state.metrics) return;
  for (const item of METRICS) {
    const valueNode = $(`[data-metric-value="${item.id}"]`);
    const barNode = $(`[data-metric-bar="${item.id}"]`);
    if (valueNode) valueNode.textContent = formatMetric(item.id, state.metrics[item.id]);
    if (barNode) barNode.style.width = `${metricBarWidth(item.id, state.metrics[item.id])}%`;
  }
}

function startFaceLoop() {
  if (state.rafId) cancelAnimationFrame(state.rafId);
  const loop = (timestamp) => {
    if (!state.stream || state.view !== 'camera') {
      state.rafId = null;
      return;
    }
    const video = $('#camera-video');
    const canvas = $('#landmark-canvas');
    if (video && canvas && state.landmarker && video.readyState >= 2 && timestamp - state.lastDetectAt >= 55 && video.currentTime !== state.lastVideoTime) {
      state.lastDetectAt = timestamp;
      state.lastVideoTime = video.currentTime;
      try {
        const result = state.landmarker.detectForVideo(video, timestamp);
        const landmarks = result.faceLandmarks?.[0] || null;
        drawLandmarks(video, canvas, landmarks);
        if (landmarks) {
          state.faceDetected = true;
          state.lastSeenAt = performance.now();
          const measured = measureFace(result, video);
          if (measured) state.metrics = smoothMetrics(measured);
        } else {
          state.faceDetected = false;
        }
        updateLiveUI();
      } catch (error) {
        console.error('Face tracking error:', error);
      }
    }
    state.rafId = requestAnimationFrame(loop);
  };
  state.rafId = requestAnimationFrame(loop);
}

function releaseCameraResources() {
  state.cameraRequestToken += 1;
  if (state.rafId) cancelAnimationFrame(state.rafId);
  if (state.analysisRafId) cancelAnimationFrame(state.analysisRafId);
  state.rafId = null;
  state.analysisRafId = null;
  if (state.stream) {
    state.stream.getTracks().forEach((track) => track.stop());
  }
  state.stream = null;
  try {
    state.landmarker?.close?.();
  } catch (error) {
    console.warn('Could not close face landmarker cleanly:', error);
  }
  state.landmarker = null;
  state.faceDetected = false;
}

async function startAnalysis() {
  const video = $('#camera-video');
  if (!state.faceDetected || !state.metrics || !state.stream || !video?.videoWidth || !video?.videoHeight) return;
  // 분석 버튼을 누른 바로 그 순간의 프레임을 한 장의 이미지로 고정합니다.
  const sourceWidth = video.videoWidth;
  const sourceHeight = video.videoHeight;
  const snapshot = document.createElement('canvas');
  // CSS 표시 크기나 미러 효과가 아닌 카메라의 실제 픽셀 크기로 원본 프레임을 복사합니다.
  snapshot.width = sourceWidth;
  snapshot.height = sourceHeight;
  const snapshotContext = snapshot.getContext('2d');
  if (!snapshotContext) throw new Error('촬영 이미지를 준비하지 못했어요. 다시 시도해 주세요.');
  snapshotContext.drawImage(video, 0, 0, sourceWidth, sourceHeight);
  state.snapshotCanvas = snapshot;
  state.snapshotDataUrl = snapshot.toDataURL('image/jpeg', 0.92);
  if (state.rafId) cancelAnimationFrame(state.rafId);
  state.rafId = null;
  state.view = 'analysis';
  state.analysisStartedAt = performance.now();
  state.analysisProgress = 0;
  state.notice = '';
  render();
  try {
    await state.landmarker.setOptions({ runningMode: 'IMAGE' });
    if (state.view !== 'analysis') return;
    const result = state.landmarker.detect(snapshot);
    const landmarks = result.faceLandmarks?.[0] || null;
    if (!landmarks) throw new Error('촬영한 화면에서 얼굴을 찾지 못했어요. 얼굴을 맞춘 뒤 다시 시도해 주세요.');
    const overlay = $('#landmark-canvas');
    if (overlay) drawLandmarks(snapshot, overlay, landmarks);
    const measured = measureFace(result, snapshot);
    if (!measured) throw new Error('촬영한 화면에서 얼굴 특징을 측정하지 못했어요.');
    state.faceDetected = true;
    state.metrics = measured; // 시간 평균 없이 단일 이미지에서 한 번만 측정
    updateMetricCardsDom();
    const tick = (timestamp) => {
      if (state.view !== 'analysis') return;
      state.analysisProgress = Math.min(100, ((timestamp - state.analysisStartedAt) / ANALYSIS_DURATION) * 100);
      updateAnalysisProgress();
      if (state.analysisProgress >= 100) finishAnalysis();
      else state.analysisRafId = requestAnimationFrame(tick);
    };
    state.analysisRafId = requestAnimationFrame(tick);
  } catch (error) {
    console.error('Still image analysis failed:', error);
    state.view = 'camera'; state.snapshotDataUrl = ''; state.snapshotCanvas = null;
    try { await state.landmarker?.setOptions({ runningMode: 'VIDEO' }); } catch {}
    render(); startFaceLoop(); showToast(error.message || '사진 분석에 실패했어요. 다시 시도해 주세요.');
  }
}

function updateAnalysisProgress() {
  const progress = Math.round(state.analysisProgress);
  const percent = $('#analysis-percent');
  const bar = $('#analysis-progress-bar');
  if (percent) percent.textContent = String(progress);
  if (bar) bar.style.width = `${progress}%`;
  const stageIndex = progress < 25 ? 0 : progress < 50 ? 1 : progress < 76 ? 2 : 3;
  const stageLabel = ['촬영 프레임 고정', '얼굴 비율 계산 중', '특징점 시각화 중', '점수 기준 적용 중'][stageIndex];
  const stageLabelNode = $('#analysis-stage-label');
  if (stageLabelNode) stageLabelNode.textContent = stageLabel;
  $$('[data-analysis-step]').forEach((node, index) => {
    node.classList.toggle('current', index === stageIndex);
    node.classList.toggle('complete', index < stageIndex);
    const status = $('.analysis-step-state', node);
    if (status) status.textContent = index < stageIndex ? '완료' : index === stageIndex ? '진행 중' : '대기';
  });
}

function finishAnalysis() {
  if (!state.metrics) {
    state.view = 'camera';
    render();
    startFaceLoop();
    showToast('측정할 수 있는 얼굴 특징이 없어요. 다시 시도해 주세요.');
    return;
  }
  state.faceStats = { ...state.metrics };
  try {
    state.fortune = createFortune(state.data.fortune, state.faceStats);
  } catch (error) {
    console.error('점수 계산 실패:', error);
    state.view = 'camera';
    render();
    startFaceLoop();
    showToast(error.message || '측정 데이터가 부족해 점수를 계산하지 못했어요.');
    return;
  }
  state.career = null;
  releaseCameraResources();
  state.view = 'result';
  render();
}

function cancelAnalysis() {
  if (state.analysisRafId) cancelAnimationFrame(state.analysisRafId);
  state.analysisRafId = null;
  state.view = 'camera';
  state.snapshotDataUrl = ''; state.snapshotCanvas = null;
  releaseCameraResources();
  state.view = 'home';
  render(); showToast('분석을 취소했어요. 다시 체험을 시작해 주세요.');
}

function chooseRandomCareer(department = null) {
  const chosenDepartment = department || randomItem(state.data.departments.departments);
  const character = randomItem(chosenDepartment.characters);
  state.career = { departmentId: chosenDepartment.id, characterId: character.id };
}

function openCareer() {
  if (!state.career) chooseRandomCareer();
  state.view = 'career';
  render();
}

function selectDepartment(id) {
  const department = getDepartment(id);
  if (!department) return;
  chooseRandomCareer(department);
  state.view = 'career';
  render();
}

function recommendFromInterests() {
  const interests = [...state.selectedInterests];
  if (!interests.length) return;
  const scored = state.data.departments.departments.map((department) => ({
    department,
    score: department.keywords.filter((keyword) => interests.includes(keyword)).length
  }));
  const bestScore = Math.max(...scored.map((item) => item.score));
  const bestDepartments = scored.filter((item) => item.score === bestScore).map((item) => item.department);
  chooseRandomCareer(randomItem(bestDepartments));
  state.view = 'career';
  render();
  showToast('선택한 관심사를 기준으로 캐릭터를 골랐어요.');
}

function createShareUrl(kind) {
  const payload = createSharePayload(state.fortune, state.career, kind);
  // 해시가 중복되거나 이전 결과가 덧붙지 않도록 현재 페이지의 주소만 기준으로 만듭니다.
  const baseUrl = `${window.location.origin}${window.location.pathname}${window.location.search}`;
  return buildShareUrl(baseUrl, payload);
}

async function generateQr(kind) {
  if (!state.fortune) return;
  const image = $('#qr-image');
  if (!image) return;

  const generationId = ++state.qrGenerationId;
  const frame = image.closest('.qr-frame');
  state.qrDataUrl = '';
  state.qrKind = kind;
  frame?.classList.add('generating');
  image.removeAttribute('src');
  try {
    const shareUrl = createShareUrl(kind);
    const dataUrl = await QRCode.toDataURL(shareUrl, {
      type: 'image/png',
      width: 512,
      margin: 4,
      errorCorrectionLevel: 'Q',
      color: { dark: '#17213a', light: '#ffffff' }
    });

    // 화면 전환 도중 늦게 완료된 이전 QR 생성 요청이 새 화면을 덮지 않도록 보호합니다.
    if (generationId !== state.qrGenerationId || !image.isConnected) return;
    state.qrDataUrl = dataUrl;
    state.qrKind = kind;
    image.src = dataUrl;
    image.alt = kind === 'career' ? '미래 캐릭터 결과 복원 QR 코드' : '가상 운세 결과 복원 QR 코드';
    frame?.classList.remove('generating');
  } catch (error) {
    if (generationId === state.qrGenerationId) {
      frame?.classList.remove('generating');
      showToast(error.message || 'QR 코드를 만들지 못했어요. 다시 시도해 주세요.');
    }
  }
}

function restoreFromHash() {
  let payload;
  try {
    payload = readSharePayload(window.location.hash);
    if (!payload) return;

    let restored;
    if (payload.v === 3) {
      restored = restoreFortuneFromScores(state.data.fortune, payload.s);
    } else if (payload.v === 2) {
      // 이전 버전 QR도 계속 사용할 수 있도록 기존 형식을 지원합니다.
      const candidate = payload?.fortune;
      const categories = state.data.fortune.categories;
      const validFortune = Array.isArray(candidate?.results)
        && candidate.results.length === categories.length
        && candidate.results.every((item, index) =>
          item.category === categories[index].name
          && Number.isInteger(item.score) && item.score >= 60 && item.score <= 100
          && typeof item.band === 'string'
          && typeof item.message === 'string'
          && typeof item.basis === 'string'
        )
        && typeof candidate.notice === 'string';
      if (!validFortune) throw new Error('이전 버전의 QR 결과 형식이 올바르지 않습니다.');
      restored = candidate;
    } else {
      throw new Error('지원하지 않는 QR 결과 버전입니다.');
    }

    state.fortune = restored;
    const careerData = payload.v === 3 && Array.isArray(payload.c)
      ? { departmentId: payload.c[0], characterId: payload.c[1] }
      : payload.career;
    if (careerData?.departmentId && getDepartment(careerData.departmentId)) {
      const department = getDepartment(careerData.departmentId);
      const exists = department.characters.some((item) => item.id === careerData.characterId);
      state.career = { departmentId: department.id, characterId: exists ? careerData.characterId : department.characters[0].id };
      state.view = 'career';
    } else {
      state.career = null;
      state.view = 'result';
    }
    state.notice = 'QR에서 저장된 가상 결과를 복원했어요. 얼굴 사진과 측정값은 QR에 저장되지 않습니다.';
  } catch (error) {
    state.fortune = null;
    state.career = null;
    state.view = 'home';
    state.notice = 'QR 결과를 복원하지 못했어요. 새로운 체험을 시작해 주세요.';
    window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  }
}

function showToast(message) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('visible');
  window.clearTimeout(showToast.timeoutId);
  showToast.timeoutId = window.setTimeout(() => toast.classList.remove('visible'), 2600);
}

function roundedRect(ctx, x, y, width, height, radius, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, width, height, radius);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
}

function drawWrappedText(ctx, text, x, y, maxWidth, lineHeight, maxLines = 3) {
  const words = String(text).split('');
  let line = '';
  let lineIndex = 0;
  for (const char of words) {
    const test = line + char;
    if (ctx.measureText(test).width > maxWidth && line) {
      ctx.fillText(line, x, y + lineIndex * lineHeight);
      line = char;
      lineIndex += 1;
      if (lineIndex >= maxLines) return y + lineIndex * lineHeight;
    } else {
      line = test;
    }
  }
  if (line && lineIndex < maxLines) ctx.fillText(line, x, y + lineIndex * lineHeight);
  return y + (lineIndex + 1) * lineHeight;
}

function drawBaseCard(ctx, canvas, eyebrow, title, subtitle) {
  const gradient = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  gradient.addColorStop(0, '#101629');
  gradient.addColorStop(1, '#24264b');
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = 'rgba(130, 244, 220, .08)';
  ctx.beginPath(); ctx.arc(1190, 180, 210, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = 'rgba(169, 151, 255, .08)';
  ctx.beginPath(); ctx.arc(140, 1510, 300, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#a8f5e7';
  ctx.font = '700 26px Arial, sans-serif';
  ctx.fillText(eyebrow, 88, 105);
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 66px Arial, sans-serif';
  ctx.fillText(title, 88, 205);
  ctx.fillStyle = 'rgba(232, 239, 249, .72)';
  ctx.font = '28px Arial, sans-serif';
  ctx.fillText(subtitle, 90, 255);
}

function loadImage(src) {
  return new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
}

async function downloadFortuneCard() {
  if (!state.fortune) return;
  if (!state.qrDataUrl || state.qrKind !== 'fortune') await generateQr('fortune');
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 1900;
  const ctx = canvas.getContext('2d');
  drawBaseCard(ctx, canvas, 'FACEPLAY  /  DATA SCORE LAB', '나의 가상 운세 점수', '얼굴 측정값을 가중치 규칙으로 환산한 오락용 결과입니다.');
  const animalProfile = getAnimalProfile(state.fortune);
  if (animalProfile) {
    const animalImage = await loadImage(animalProfile.image);
    roundedRect(ctx, 1110, 48, 210, 210, 28, '#ffffff');
    if (animalImage) ctx.drawImage(animalImage, 1118, 56, 194, 194);
    ctx.fillStyle = '#a8f5e7';
    ctx.font = '700 22px Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`${animalProfile.name}상`, 1215, 286);
    ctx.fillStyle = 'rgba(232, 239, 249, .76)';
    ctx.font = '18px Arial, sans-serif';
    ctx.fillText(`평균 ${animalProfile.averageScore.toFixed(1)}점`, 1215, 312);
    ctx.textAlign = 'left';
  }
  roundedRect(ctx, 68, 330, 1264, 1450, 38, '#ffffff');
  ctx.fillStyle = '#667085'; ctx.font = '700 22px Arial'; ctx.fillText('DATA-BASED SCORE REPORT', 116, 385);
  const sorted = state.fortune.results;
  let y = 465;
  for (const item of sorted) {
    roundedRect(ctx, 110, y - 42, 1180, 165, 22, '#f5f7fb');
    ctx.fillStyle = '#202945'; ctx.font = '700 31px Arial'; ctx.fillText(item.category, 150, y + 4);
    ctx.fillStyle = '#718096'; ctx.font = '22px Arial'; ctx.fillText(item.band, 150, y + 46);
    ctx.fillStyle = '#667085'; ctx.font = '23px Arial';
    drawWrappedText(ctx, item.message, 150, y + 88, 840, 30, 1);
    ctx.fillStyle = '#262d4c'; ctx.font = '800 48px Arial'; ctx.textAlign = 'right'; ctx.fillText(String(item.score), 1220, y + 20); ctx.textAlign = 'left';
    roundedRect(ctx, 150, y + 105, 920, 9, 5, '#e2e8f0');
    roundedRect(ctx, 150, y + 105, 920 * item.score / 100, 9, 5, '#61cdbb');
    y += 184;
  }
  roundedRect(ctx, 110, 1410, 1180, 150, 22, '#f5f7fb');
  ctx.fillStyle = '#667085'; ctx.font = '20px Arial'; ctx.fillText('SCORING METHOD', 145, 1460);
  ctx.fillStyle = '#202945'; ctx.font = '700 25px Arial'; ctx.fillText('측정값 정규화 → 항목별 가중 평균 → 60~100점 환산', 145, 1513);
  if (state.qrDataUrl) {
    const qrImage = await loadImage(state.qrDataUrl);
    if (qrImage) ctx.drawImage(qrImage, 1130, 1590, 125, 125);
  }
  ctx.fillStyle = '#202945'; ctx.font = '700 23px Arial'; ctx.fillText('SCAN TO RESTORE', 145, 1640);
  ctx.fillStyle = '#667085'; ctx.font = '21px Arial'; ctx.fillText('QR에는 얼굴 사진과 특징점 좌표가 포함되지 않습니다.', 145, 1685);
  ctx.fillStyle = '#8791a5'; ctx.font = '18px Arial'; ctx.fillText('오락용 계산 규칙 · 실제 성격, 능력, 관계 또는 미래를 예측하지 않습니다.', 145, 1750);
  saveCanvas(canvas, 'faceplay-fortune-card.png');
}

async function downloadCareerCard() {
  const selection = getCareerSelection();
  if (!selection) return;
  if (!state.qrDataUrl || state.qrKind !== 'career') await generateQr('career');
  const { department, character } = selection;
  const canvas = document.createElement('canvas');
  canvas.width = 1400;
  canvas.height = 1700;
  const ctx = canvas.getContext('2d');
  drawBaseCard(ctx, canvas, 'FACEPLAY  /  FUTURE CHARACTER', character.name, department.department);
  roundedRect(ctx, 68, 310, 1264, 1280, 38, '#ffffff');
  const avatar = await loadImage(`/characters/${department.id}.svg`);
  if (avatar) ctx.drawImage(avatar, 105, 380, 390, 390);
  ctx.fillStyle = '#202945'; ctx.font = '800 38px Arial'; ctx.fillText(department.department, 555, 430);
  ctx.fillStyle = '#59657a'; ctx.font = '27px Arial';
  drawWrappedText(ctx, department.description, 555, 490, 650, 42, 3);
  ctx.fillStyle = '#667085'; ctx.font = '700 21px Arial'; ctx.fillText('KEYWORDS', 555, 645);
  ctx.fillStyle = '#202945'; ctx.font = '700 26px Arial'; ctx.fillText(department.keywords.join('  ·  '), 555, 690);
  const sections = [
    ['LEARNING TOPICS', department.learning_topics],
    ['PROJECTS', department.projects],
    ['CAREER EXAMPLES', department.careers]
  ];
  let y = 850;
  for (const [label, values] of sections) {
    ctx.fillStyle = '#667085'; ctx.font = '700 21px Arial'; ctx.fillText(label, 125, y);
    ctx.fillStyle = '#202945'; ctx.font = '27px Arial';
    ctx.fillText(values.join('  ·  '), 125, y + 48);
    y += 155;
  }
  if (state.qrDataUrl) {
    const qrImage = await loadImage(state.qrDataUrl);
    if (qrImage) ctx.drawImage(qrImage, 1090, 1320, 150, 150);
  }
  ctx.fillStyle = '#667085'; ctx.font = '21px Arial'; ctx.fillText('QR에는 가상 운세와 캐릭터 ID만 포함됩니다.', 125, 1450);
  ctx.fillStyle = '#8791a5'; ctx.font = '19px Arial'; ctx.fillText('진로 탐색을 위한 소개용 콘텐츠이며 실제 적성 판정이 아닙니다.', 125, 1525);
  saveCanvas(canvas, 'faceplay-future-character.png');
}

function saveCanvas(canvas, filename) {
  canvas.toBlob((blob) => {
    if (!blob) { showToast('이미지 파일을 만들지 못했어요.'); return; }
    const link = document.createElement('a');
    const url = URL.createObjectURL(blob);
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1200);
    showToast('카드 이미지를 저장했어요.');
  }, 'image/png');
}

async function copyLink(kind) {
  try {
    const url = createShareUrl(kind);
    await navigator.clipboard.writeText(url);
    showToast('결과 링크를 복사했어요.');
  } catch (error) {
    showToast(error.message || '링크를 복사하지 못했어요. QR 코드를 이용해 주세요.');
  }
}

function restartExperience() {
  releaseCameraResources();
  state.view = 'home';
  state.notice = '';
  state.fortune = null;
  state.career = null;
  state.faceStats = null;
  state.metrics = null;
  state.snapshotDataUrl = ''; state.snapshotCanvas = null;
  state.metricHistory = [];
  state.selectedInterests.clear();
  state.qrDataUrl = '';
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  render();
}

app.addEventListener('click', async (event) => {
  const target = event.target.closest('[data-action]');
  if (!target) return;
  const action = target.dataset.action;
  if (action === 'go-home') {
    if (state.stream) releaseCameraResources();
    state.view = 'home'; state.notice = ''; render();
  } else if (action === 'dismiss-notice') {
    state.notice = ''; render();
  } else if (action === 'start-camera') {
    await startCamera();
  } else if (action === 'cancel-camera') {
    releaseCameraResources(); state.view = 'home'; state.notice = ''; render();
  } else if (action === 'start-analysis') {
    startAnalysis();
  } else if (action === 'abort-analysis') {
    cancelAnalysis();
  } else if (action === 'open-career') {
    openCareer();
  } else if (action === 'download-fortune') {
    await downloadFortuneCard();
  } else if (action === 'download-career') {
    await downloadCareerCard();
  } else if (action === 'copy-fortune-link') {
    await copyLink('fortune');
  } else if (action === 'copy-career-link') {
    await copyLink('career');
  } else if (action === 'toggle-interest') {
    const keyword = target.dataset.interest;
    if (state.selectedInterests.has(keyword)) state.selectedInterests.delete(keyword);
    else state.selectedInterests.add(keyword);
    render();
  } else if (action === 'clear-interests') {
    state.selectedInterests.clear(); render();
  } else if (action === 'recommend-interest') {
    recommendFromInterests();
  } else if (action === 'select-department') {
    selectDepartment(target.dataset.department);
  } else if (action === 'random-career') {
    const current = getDepartment(state.career?.departmentId);
    if (current) chooseRandomCareer(current); else chooseRandomCareer();
    render();
  } else if (action === 'back-result') {
    state.view = 'result'; render();
  } else if (action === 'restart') {
    restartExperience();
  }
});

window.addEventListener('pagehide', () => releaseCameraResources());
window.addEventListener('hashchange', () => {
  if (!state.data) return;
  restoreFromHash();
  render();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.stream) {
    releaseCameraResources();
    state.view = 'home';
    state.notice = '페이지가 비활성화되어 카메라를 종료했어요. 다시 체험을 시작할 수 있습니다.';
    render();
  }
});

render();
loadDatasets();
