// issues/*.json(하루 한 파일)을 모아 data.js를 만들어요.
// 사용법: node build.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

// 하루 순서도 이 배열 순서예요. (출시 소식은 항상 첫 장)
const CATEGORIES = [
  { key: "launch", prefix: "l", ko: "출시 소식", en: "New releases", color: "#8b5cf6" },
  { key: "graphic", prefix: "g", ko: "그래픽 디자인", en: "Graphic design", color: "#ff5fa2" },
  { key: "marketing", prefix: "m", ko: "마케팅", en: "Marketing", color: "#ff9d3c" },
  { key: "trend", prefix: "t", ko: "일상 트렌드", en: "Everyday trends", color: "#f2b705" },
  { key: "ai", prefix: "ai", ko: "AI", en: "Artificial intelligence", color: "#3d7bff" },
  { key: "product", prefix: "p", ko: "프로덕트 디자인", en: "Product · UX/UI", color: "#22c48a" },
];
const KEYS = new Set(CATEGORIES.map((c) => c.key));

const files = readdirSync(join(root, "issues")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
const ISSUES = [];
const SCHEDULE = {};
const errors = [];

// 중복 방지: 다른 날짜에 이미 쓴 출처·이미지 URL이 다시 나오면 막아요. (CURATION.md "중복 방지")
const norm = (u) => String(u).trim().replace(/#.*$/, "").replace(/\/+$/, "").replace(/^https?:\/\/(www\.)?/, "").toLowerCase();
const seenSource = new Map(); // url → 처음 쓴 날짜
const seenImage = new Map();

// 문체 검사 (CURATION.md "마지막 문구 검사"). 이 날짜부터 쓴 글에만 적용해요.
const STYLE_FROM = "2026-12-18";
const BANNED = [
  [/—|–/, "대시(—)"],
  [/ - /, "대시( - )"],
  [/다\.(\s|$)/, "'~다.'로 끝나는 문장"],
  [/에 따르면/, "'에 따르면'"],
  [/라고 보도/, "'라고 보도'"],
  [/짚어요|짚었어요/, "'짚어요'"],
];
const checkStyle = (a, where) => {
  const texts = [["title", a.title], ["lead", a.lead], ...(a.takeaway || []).map((t) => ["takeaway", t])];
  for (const b of a.body || []) for (const k of ["t", "p", "h", "q"]) if (b[k]) texts.push([`body.${k}`, b[k]]);
  for (const s of a.sources || []) texts.push(["sources.label", s.label]);
  for (const [field, text] of texts)
    for (const [re, name] of BANNED)
      if (re.test(String(text))) errors.push(`${where}: ${field}에 금지 표현 ${name}가 있어요 ("${String(text).slice(0, 40)}…")`);
  if (a.cat === "launch" && a.title !== "오늘의 신규 출시 뉴스") errors.push(`${where}: launch 제목은 "오늘의 신규 출시 뉴스"예요`);
  if (a.cat !== "launch" && !String(a.title).includes("|")) errors.push(`${where}: 제목에 줄바꿈 위치(|)가 없어요`);
  if (String(a.title).replace(/\|/g, "").length > 22) errors.push(`${where}: 제목이 길어요 (15자 안팎)`);
  if (a.cat !== "launch" && !(a.body || []).some((b) => b.q)) errors.push(`${where}: 인용구(q)가 없어요 (출시 소식 말고는 글마다 1~2개)`);
  if (String(a.lead).length > 130) errors.push(`${where}: 리드가 길어요 (${a.lead.length}자, 120자 안팎)`);
};
const checkSeen = (map, url, date, where, what) => {
  const key = norm(url);
  const first = map.get(key);
  if (first && first !== date) errors.push(`${where}: ${what}가 ${first}에 이미 쓰였어요 (${url})`);
  if (!first) map.set(key, date);
};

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
    for (const s of a.sources || []) if (s.url && !s.again) checkSeen(seenSource, s.url, date, where, "출처");
    // 한 매체 기사를 옮기는 게 아니라 여러 곳의 사례를 묶어야 해요. (CURATION.md "글의 구성")
    const domains = new Set((a.sources || []).map((s) => { try { return new URL(s.url).hostname.replace(/^(www|old|m)\./, ""); } catch { return s.url; } }));
    const minDomains = a.cat === "launch" ? 2 : 3; // 출시 소식은 2~3개여도 돼요
    if (domains.size < minDomains) errors.push(`${where}: 출처 매체가 ${domains.size}곳뿐이에요. 서로 다른 매체 ${minDomains}곳 이상에서 사례를 모아요`);
    if (date >= STYLE_FROM) checkStyle(a, where);
    const imgs = [a.image, ...(a.body || []).map((b) => b.img)].filter(Boolean);
    for (const u of imgs) checkSeen(seenImage, u, date, where, "이미지");
    // id: {g|m|t|ai|p|l}-{MMDD}-{영문키워드} (예: g-1216-eastar). 예전 글은 날짜-cat-순번 그대로 둬요.
    const cat = CATEGORIES.find((c) => c.key === a.cat);
    let id = `${date}-${a.cat}-${i + 1}`;
    if (a.id || date >= STYLE_FROM) {
      const want = `${cat?.prefix}-${date.slice(5, 7)}${date.slice(8, 10)}-`;
      if (!a.id) errors.push(`${where}: id가 없어요 (${want}영문키워드)`);
      else if (!a.id.startsWith(want) || !/^[a-z]+-\d{4}-[a-z0-9]+(-[a-z0-9]+)*$/.test(a.id)) errors.push(`${where}: id "${a.id}"는 ${want}영문키워드 형식이어야 해요`);
      else if (ISSUES.some((x) => x.id === a.id)) errors.push(`${where}: id "${a.id}"가 겹쳐요`);
      else id = a.id;
    }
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
