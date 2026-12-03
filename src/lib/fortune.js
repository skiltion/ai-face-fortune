export function createFortune(data) {
  const pick = arr => arr[Math.floor(Math.random() * arr.length)];
  const results = data.categories.map(category => {
    const score = 60 + Math.floor(Math.random() * 41);
    const matches = data.fortunes.filter(item =>
      item.category === category.id && item.min_score <= score && score <= item.max_score);
    const chosen = pick(matches);
    return { category: category.name, score, band: chosen.band, message: chosen.message };
  });
  return { results, color: pick(data.lucky_colors), number: pick(data.lucky_numbers),
    item: pick(data.lucky_items), character: pick(data.characters), notice: data.notice };
}
