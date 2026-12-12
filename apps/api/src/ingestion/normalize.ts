export function normalizePageText(value: string): string {
  const withoutNulls = value.split("\u0000").join("");
  const unified = withoutNulls.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const dehyphenated = unified.replace(/([A-Za-z])-\n([A-Za-z])/g, "$1$2");
  const lines = dehyphenated.split("\n").map((line) => line.replace(/[ \t]+$/g, ""));
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}
