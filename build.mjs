// issues/*.json(하루 한 파일)을 모아 data.js를 만들어요.
// 사용법: node build.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

const CATEGORIES = [
  { key: "launch", ko: "IT 출시·업데이트", en: "Launch & Release", color: "#3b82f6" },
  { key: "graphic", ko: "그래픽 디자인", en: "Graphic Design", color: "#f27bbd" },
  { key: "uxui", ko: "프로덕트 UX/UI", en: "Product UX/UI", color: "#8b5cf6" },
  { key: "marketing", ko: "마케팅", en: "Marketing", color: "#f59e0b" },
  { key: "ai", ko: "AI", en: "AI", color: "#10b981" },
];
const KEYS = new Set(CATEGORIES.map((c) => c.key));

const files = readdirSync(join(root, "issues")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
const ISSUES = [];
const SCHEDULE = {};
const errors = [];

for (const f of files) {
  const date = f.slice(0, 10);
  let day;
  try { day = JSON.parse(readFileSync(join(root, "issues", f), "utf8")); }
  catch (e) { errors.push(`${f}: JSON 파싱 실패 (${e.message})`); continue; }
  const ids = [];
  (day.articles || []).forEach((a, i) => {
    const where = `${f} #${i + 1}`;
    if (!KEYS.has(a.cat)) errors.push(`${where}: 알 수 없는 cat "${a.cat}"`);
    for (const k of ["title", "lead", "body"]) if (!a[k]) errors.push(`${where}: ${k} 없음`);
    if (!Array.isArray(a.sources) || !a.sources.length) errors.push(`${where}: sources 없음`);
    const id = `${date}-${a.cat}-${i + 1}`;
    ISSUES.push({ minutes: 3, ...a, id, date });
    ids.push(id);
  });
  SCHEDULE[date] = ids;
}

if (errors.length) {
  console.error("data.js를 만들지 않았어요:\n- " + errors.join("\n- "));
  process.exit(1);
}

const out = `// 자동 생성 파일이에요. 직접 고치지 말고 issues/*.json을 고친 뒤 \`node build.mjs\`를 실행하세요.
window.CATEGORIES = ${JSON.stringify(CATEGORIES, null, 2)};
window.ISSUES = ${JSON.stringify(ISSUES, null, 2)};
window.SCHEDULE = ${JSON.stringify(SCHEDULE, null, 2)};
`;
writeFileSync(join(root, "data.js"), out);

// 브라우저 캐시 때문에 새 글이 안 보이는 일이 없도록 index.html의 data.js 버전을 바꿔요.
const htmlPath = join(root, "index.html");
const stamp = new Date().toISOString().replace(/\D/g, "").slice(0, 12);
writeFileSync(htmlPath, readFileSync(htmlPath, "utf8").replace(/data\.js\?v=[\w-]*/, `data.js?v=${stamp}`));
console.log(`data.js 생성: ${files.length}일, 글 ${ISSUES.length}개`);
