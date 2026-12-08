export const ANIMAL_PROFILES = [
  { id: 'dog', name: '강아지', emoji: '🐶', minScore: 60, maxScore: 63, image: '/animals/dog.svg' },
  { id: 'cat', name: '고양이', emoji: '🐱', minScore: 64, maxScore: 67, image: '/animals/cat.svg' },
  { id: 'bear', name: '곰', emoji: '🐻', minScore: 68, maxScore: 71, image: '/animals/bear.svg' },
  { id: 'wolf', name: '늑대', emoji: '🐺', minScore: 72, maxScore: 75, image: '/animals/wolf.svg' },
  { id: 'shark', name: '상어', emoji: '🦈', minScore: 76, maxScore: 79, image: '/animals/shark.svg' },
  { id: 'capybara', name: '카피바라', emoji: '🦫', minScore: 80, maxScore: 83, image: '/animals/capybara.svg' },
  { id: 'koala', name: '코알라', emoji: '🐨', minScore: 84, maxScore: 87, image: '/animals/koala.svg' },
  { id: 'rabbit', name: '토끼', emoji: '🐰', minScore: 88, maxScore: 91, image: '/animals/rabbit.svg' },
  { id: 'panda', name: '판다', emoji: '🐼', minScore: 92, maxScore: 95, image: '/animals/panda.svg' },
  { id: 'tiger', name: '호랑이', emoji: '🐯', minScore: 96, maxScore: 100, image: '/animals/tiger.svg' }
];

/**
 * 5개 운세 항목의 평균 점수를 10개 동물 구간에 연결합니다.
 * 이 분류는 화면 연출을 위한 오락용 규칙이며 얼굴 특징으로 동물상이나 성격을 판단하지 않습니다.
 */
export function getAnimalProfile(fortune) {
  const scores = fortune?.results
    ?.map((result) => result?.score)
    .filter((score) => Number.isFinite(score) && score >= 60 && score <= 100) ?? [];

  if (!scores.length) return null;

  const averageScore = scores.reduce((sum, score) => sum + score, 0) / scores.length;
  const index = Math.min(ANIMAL_PROFILES.length - 1, Math.max(0, Math.floor((averageScore - 60) / 4)));
  const profile = ANIMAL_PROFILES[index];

  return {
    ...profile,
    averageScore: Number(averageScore.toFixed(1)),
    rangeLabel: `${profile.minScore}~${profile.maxScore}점`
  };
}
