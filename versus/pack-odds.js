export function packOddsText(pack) {
  if (pack.kind === "legend") return "所有传奇球员等概率。";
  if (pack.kind === "private") return pack.id === "private-mixed"
    ? "私有池 98.5%，传奇 1.5%。各池内等概率。"
    : "该位置的私有池球员等概率。";
  if (pack.kind === "china") return "每位候选：B 档 20%，C 档 80%。同档等概率。";
  return "每位候选：A 档 35%，B 档 45%，C 档 20%。同档等概率，缺档时按比例分配。";
}
