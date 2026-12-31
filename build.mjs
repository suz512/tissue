// issues/*.json(하루 한 파일)을 모아 data.js를 만들어요.
// 사용법: node build.mjs
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(fileURLToPath(import.meta.url));

// 두루마리 순서도 이 배열 순서예요. (What's New는 항상 첫 장)
// key와 prefix는 예전 글·보관함과 이어지도록 그대로 두고, 화면 이름만 개편했어요.
const CATEGORIES = [
  { key: "launch", prefix: "l", ko: "What’s New", en: "What’s New", color: "#8b5cf6" },
  { key: "graphic", prefix: "g", ko: "Visual & Brand", en: "Visual & Brand", color: "#ff5fa2" },
  { key: "marketing", prefix: "m", ko: "Marketing", en: "Marketing", color: "#ff9d3c" },
  { key: "trend", prefix: "t", ko: "Culture & Lifestyle", en: "Culture & Lifestyle", color: "#f2b705" },
  { key: "ai", prefix: "ai", ko: "AI & Tech", en: "AI & Tech", color: "#3d7bff" },
  { key: "product", prefix: "p", ko: "Product & UX", en: "Product & UX", color: "#22c48a" },
];
const KEYS = new Set(CATEGORIES.map((c) => c.key));

const files = readdirSync(join(root, "issues")).filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
const ISSUES = [];
const SCHEDULE = {};
const errors = [];
const warnings = []; // 발행은 막지 않고 알려만 줘요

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
// 콘텐츠 개편 기준 (CURATION.md "빌드가 하는 확인"). 이 날짜부터 쓴 글에만 적용해요.
const GUIDE_FROM = "2026-12-28";
// What's New 기준 변경 (이미지 필수, 소식 2~4개를 더 길게). 이 날짜부터 쓴 글에만 적용해요.
const NEWS_FROM = "2026-12-31";
const len = (t) => [...String(t || "")].length;
// 같은 어미("해요." 등)가 세 문장 넘게 이어지는지
const sameEnding = (text) => {
  const ends = (String(text).match(/[^.?!]+[.?!]/g) || []).map((s) => s.trim().slice(-3));
  return ends.find((e, i) => i > 1 && e === ends[i - 1] && e === ends[i - 2]);
};
const checkGuide = (a, where, date) => {
  const body = a.body || [];
  const count = (k) => body.filter((b) => b[k]).length;
  const cited = (b) => Array.isArray(b.s) && b.s.length > 0 && b.s.every((i) => a.sources?.[i]?.url);
  for (const b of body) if (b.s?.length && !cited(b)) errors.push(`${where}: 출처 인덱스(s)가 sources에 없어요 (${b.s})`);
  if (a.takeaway?.length) errors.push(`${where}: takeaway는 더 이상 쓰지 않아요`);
  const ending = sameEnding(body.map((b) => b.p || "").join(" "));
  if (ending) warnings.push(`${where}: "~${ending}"로 끝나는 문장이 세 번 이어져요`);

  if (a.cat === "launch") {
    const items = body.filter((b) => b.t);
    const news = date >= NEWS_FROM;
    const [min, max] = news ? [2, 4] : [3, 5];
    if (items.length < min || items.length > max) errors.push(`${where}: What's New 소식이 ${items.length}개예요 (${min}~${max}개)`);
    if (news) {
      if (!a.image) errors.push(`${where}: What's New에 대표 이미지(image)가 없어요`);
      body.forEach((b, i) => { if (b.t && !body[i - 1]?.img) errors.push(`${where}: "${b.t}" 바로 앞에 이미지(img)가 없어요`); });
      const pics = [a.image, ...body.map((b) => b.img)].filter(Boolean).map(norm);
      if (new Set(pics).size !== pics.length) errors.push(`${where}: 같은 이미지를 두 번 썼어요`);
    }
    if (body.some((b) => b.h || b.q || (b.p && !b.t))) errors.push(`${where}: What's New는 소식 항목(t+p)과 이미지로만 써요`);
    for (const b of items) {
      if (!b.p) errors.push(`${where}: "${b.t}"에 설명이 없어요`);
      if (!cited(b)) errors.push(`${where}: "${b.t}"에 원문 링크(s)가 없어요`);
      if (news ? len(b.p) < 150 || len(b.p) > 450 : len(b.p) > 200) errors.push(`${where}: "${b.t}" 설명이 ${len(b.p)}자예요 (${news ? "200~400자" : "200자 이내"})`);
    }
    if (a.minutes !== 1 && !(news && a.minutes === 2)) errors.push(`${where}: What's New의 minutes는 ${news ? "1~2예요" : "1이에요"}`);
    return;
  }

  const size = body.reduce((n, b) => n + len(b.p) + len(b.h) + len(b.q), 0);
  if (size < 400 || size > 1000) errors.push(`${where}: 본문이 ${size}자예요 (450~800자 권장, 400~1,000자까지)`);
  else if (size < 450 || size > 800) warnings.push(`${where}: 본문이 ${size}자예요 (450~800자 권장)`);
  if (![1, 2, 3].includes(a.minutes)) errors.push(`${where}: minutes는 1~3이에요`);
  if (count("t")) errors.push(`${where}: 사례를 소제목(t)으로 나누지 말고 문단(p)으로 이어 써요`);
  if (count("q") > 1) errors.push(`${where}: 인용구(q)는 최대 1개예요`);
  if (body.some((b) => b.q && !b.by)) errors.push(`${where}: 인용구(q)는 실제 발언만 쓰고 by를 달아요`);
  const h = body.findIndex((b) => b.h);
  if (count("h") !== 1 || !body.slice(h + 1).some((b) => b.p)) errors.push(`${where}: 인사이트 섹션(h + 문단)이 하나 있어야 해요`);
  const story = body.slice(0, h < 0 ? body.length : h).filter((b) => b.p);
  if (!story.length) errors.push(`${where}: 인사이트 앞에 본문 문단이 없어요`);
  if (story.some((b) => !cited(b))) errors.push(`${where}: 본문 문단에 출처(s)가 없어요`);
  if (body.some((b) => len(b.p) > 260)) warnings.push(`${where}: 260자를 넘는 긴 문단이 있어요`);
};
const checkDay = (list, f) => {
  const news = list.filter((a) => a.cat === "launch").length, insight = list.length - news;
  if (news !== 1) errors.push(`${f}: What's New가 ${news}장이에요 (하루 1장)`);
  if (insight < 2 || insight > 3) errors.push(`${f}: 인사이트 글이 ${insight}장이에요 (하루 2~3장)`);
  const total = list.reduce((n, a) => n + (Number(a.minutes) || 0), 0);
  if (total > 10) errors.push(`${f}: 하루 분량이 ${total}분이에요 (5~10분)`);
  else if (total < 5) warnings.push(`${f}: 하루 분량이 ${total}분이에요 (5~10분 목표)`);
};
const checkStyle = (a, where, guide, date) => {
  const texts = [["title", a.title], ["lead", a.lead], ...(a.takeaway || []).map((t) => ["takeaway", t])];
  for (const b of a.body || []) for (const k of ["t", "p", "h", "q"]) if (b[k]) texts.push([`body.${k}`, b[k]]);
  for (const s of a.sources || []) texts.push(["sources.label", s.label]);
  for (const [field, text] of texts)
    for (const [re, name] of BANNED)
      if (re.test(String(text))) errors.push(`${where}: ${field}에 금지 표현 ${name}가 있어요 ("${String(text).slice(0, 40)}…")`);
  const news = a.cat === "launch" && date >= NEWS_FROM;
  if (a.cat === "launch" && !news && a.title !== "오늘의 신규 출시 뉴스") errors.push(`${where}: launch 제목은 "오늘의 신규 출시 뉴스"예요`);
  if (news && (/신규 출시 (뉴스|소식)/.test(a.title) || ISSUES.some((x) => x.title === a.title))) errors.push(`${where}: What's New 제목은 그날의 관점이나 질문을 담아 새로 써요`);
  if ((a.cat !== "launch" || news) && !String(a.title).includes("|")) errors.push(`${where}: 제목에 줄바꿈 위치(|)가 없어요`);
  if (String(a.title).replace(/\|/g, "").length > (news ? 36 : guide ? 28 : 22)) errors.push(`${where}: 제목이 길어요 (${news ? "20~32" : guide ? 20 : 15}자 안팎)`);
  if (!guide && a.cat !== "launch" && !(a.body || []).some((b) => b.q)) errors.push(`${where}: 인용구(q)가 없어요 (출시 소식 말고는 글마다 1~2개)`);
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
  const guide = date >= GUIDE_FROM;
  if (guide) checkDay(day.articles || [], f);
  (day.articles || []).forEach((a, i) => {
    const where = `${f} #${i + 1}`;
    if (!KEYS.has(a.cat)) errors.push(`${where}: 알 수 없는 cat "${a.cat}"`);
    for (const k of ["title", "lead", "body"]) if (!a[k]) errors.push(`${where}: ${k} 없음`);
    if (!Array.isArray(a.sources) || !a.sources.length) errors.push(`${where}: sources 없음`);
    for (const s of a.sources || []) if (s.url && !s.again) checkSeen(seenSource, s.url, date, where, "출처");
    // 한 매체 기사를 옮기는 게 아니라 여러 곳의 사례를 묶어야 해요. (CURATION.md "글의 구성")
    const domains = new Set((a.sources || []).map((s) => { try { return new URL(s.url).hostname.replace(/^(www|old|m)\./, ""); } catch { return s.url; } }));
    const minDomains = guide || a.cat === "launch" ? 2 : 3;
    if (domains.size < minDomains) errors.push(`${where}: 출처 매체가 ${domains.size}곳뿐이에요. 서로 다른 매체 ${minDomains}곳 이상에서 사례를 모아요`);
    if (date >= STYLE_FROM) checkStyle(a, where, guide, date);
    if (guide) checkGuide(a, where, date);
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

if (warnings.length) console.warn("확인해 보세요:\n- " + warnings.join("\n- "));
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
