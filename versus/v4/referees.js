export const VERSUS_REFEREES = Object.freeze({
  lenient: { name: "宽松", description: "允许更多身体对抗，防守和伐木战术更容易发挥。", foul: 0.86, yellow: 0.82, red: 0.84, penalty: 0.88 },
  standard: { name: "标准", description: "判罚尺度均衡，不明显偏向任何比赛方式。", foul: 1, yellow: 1, red: 1, penalty: 1 },
  strict: { name: "严格", description: "严控身体接触，控球与短传体系更容易掌握节奏。", foul: 1.14, yellow: 1.17, red: 1.15, penalty: 1.14 },
});
