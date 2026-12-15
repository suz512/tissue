# Tissue Issue — 매일 큐레이션 지침

매일 아침 8시(KST)에 새 글 5장이 걸려요. 이 문서는 그 글을 리서치하고 쓰는 에이전트용 지침이에요.

## 하루 작업 순서

1. 오늘 날짜(KST)를 `YYYY-MM-DD`로 정해요. `issues/오늘날짜.json`이 이미 있으면 아무것도 하지 않고 끝내요.
2. 최근 7일 치 `issues/*.json`을 읽어 이미 다룬 소식을 확인해요. **같은 소식은 다시 쓰지 않아요.**
3. 카테고리 5개를 각각 리서치해요 (아래 출처 참고). 최근 24~48시간 안의 소식을 우선해요.
4. `issues/오늘날짜.json`을 아래 형식으로 써요. 카테고리마다 글 1장, 순서는 launch → graphic → uxui → marketing → ai.
5. `node build.mjs`를 실행해 `data.js`를 다시 만들어요. 에러가 나면 JSON을 고치고 다시 실행해요.

## 카테고리와 출처

| cat | 주제 | 우선 살펴볼 곳 |
|---|---|---|
| `launch` | 오늘의 IT 출시·릴리즈·업데이트 | 애플/구글/삼성/MS/메타 공식 뉴스룸, The Verge, TechCrunch, 블로터, 디지털데일리, ZDNet Korea, 앱 릴리즈 노트, Product Hunt |
| `graphic` | 그래픽 디자인 뉴스 & 큐레이션 | designcompass.org, eyesmag.com, It's Nice That, Creative Bloq, Brand New(Under Consideration), Dezeen 그래픽, 타이포·브랜딩 리뉴얼 소식 |
| `uxui` | 프로덕트 UX/UI 이슈 & 아티클 | 토스 피드(toss.tech), 우아한형제들 기술블로그, 카카오/네이버/당근/라인 디자인·테크 블로그, brunch.co.kr 디자인 글, surfit.io, Figma 블로그, NN/g, UX Collective |
| `marketing` | 마케팅 & 마케팅 디자인 이슈 | 오픈애즈, 아이보스, 캐릿, 디지털 인사이트, 브랜드 캠페인·팝업 소식, 인스타그램·X에서 화제가 된 캠페인과 밈 |
| `ai` | AI 이슈 | OpenAI/Anthropic/Google DeepMind/Meta 공식 블로그, AI타임스, The Verge AI, 디자이너·마케터가 쓸 만한 AI 툴 소식 |

인스타그램·X는 로그인 없이 직접 읽기 어려워요. 웹 검색으로 "화제", "바이럴", "트렌드"를 다룬 기사와 커뮤니티 정리 글을 통해 간접적으로 확인하고, 출처는 그 기사로 달아요.

## 글 쓰는 규칙

- **사실만 써요.** 출처 페이지에서 직접 확인한 내용만 쓰고, 날짜·숫자·이름은 출처와 대조해요. 확인 못 한 건 빼요.
- 모든 `body` 문단에는 `s`(출처 인덱스)를 달아요. 출처 URL은 실제로 열어 본 페이지여야 해요.
- 원문을 길게 옮기지 말고 한국어로 요약·재구성해요. 인용은 한 문장 이내.
- 말투는 친근한 해요체. 제목은 30자 안팎, 리드는 2문장.
- 글 하나에 소식 3~5개를 `t`(소제목)+`p`(설명) 항목으로 묶어요. 마지막에 "디자이너/마케터에게 어떤 의미인지" 한 문단을 붙여요.
- `takeaway`는 2~3줄.
- `image`는 출처 기사의 대표 이미지(og:image) URL을 쓸 수 있으면 넣고, 아니면 빼요. `imageCredit`에 출처를 적어요.
- `minutes`는 읽는 시간(분), 보통 3~5.

## JSON 형식

```json
{
  "date": "2026-12-15",
  "articles": [
    {
      "cat": "launch",
      "title": "제목",
      "lead": "리드 2문장.",
      "minutes": 4,
      "image": "https://... (선택)",
      "imageAlt": "이미지 설명 (선택)",
      "imageCredit": "이미지 출처 (선택)",
      "body": [
        { "t": "소식 소제목", "p": "설명 문단", "s": [0] },
        { "h": "섹션 제목 (선택)" },
        { "p": "일반 문단", "s": [1] },
        { "q": "짧은 인용 (선택)" }
      ],
      "takeaway": ["핵심 1", "핵심 2"],
      "sources": [
        { "label": "매체명 — 기사 제목", "url": "https://..." }
      ]
    }
  ]
}
```

`id`는 쓰지 않아요. `build.mjs`가 `날짜-cat-순번`으로 붙여요.
