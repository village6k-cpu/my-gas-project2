# AGENTS.md — 카메라렌탈샵 '빌리지' 시스템

## 프로젝트 개요
카메라 렌탈샵 '빌리지'의 렌탈 관리 시스템.
구글시트, 구글 앱스크립트, 앱시트, 웹앱을 조합해서 구축 중.

## 작업 규칙

### 1. 작업 전 — 요구사항 확인
- 요청과 같은 스레드의 자료로 대상과 결과가 정해지면 바로 작업한다. 이미 알려준 내용을 다시 묻지 않는다.
- 애매한 부분이 있으면 추측하지 말고 반드시 질문할 것
- "이 정도면 되겠지"라고 넘기지 말 것

### Slack에서 들어온 직원 요청

- 이 저장소에 연결된 빌리지 Slack 작업의 기본 대상은 현재 프로젝트다. 직원에게 저장소명, 폴더 경로, 명령어를 요구하지 않는다.
- “이거 또 안 돼”, “위에 거 고쳐줘” 같은 답글은 같은 스레드의 직전 오류, 업무 결과, 첨부를 먼저 읽어 해석한다. 대화가 일부만 전달됐으면 원래 스레드를 조회한다. 그 후에도 서로 다른 두 작업이 가능하면 직원이 구분할 수 있는 업무명으로 한 가지만 묻는다.
- 거래의 품목·수량을 바꿔 달라는 요청은 해당 거래의 정정으로 처리한다. 반복되는 프로그램 오류는 빌리지 코드에서 원인을 추적하고 수정과 테스트까지 진행한다. 이미 발행·발송된 건은 기존 증빙으로 확인한다.
- 직원에게는 실제로 반영된 내용, 확인한 결과, 남은 업무를 같은 스레드에서 짧게 알려준다.

### 2. 작업 중 — 한 번에 끝내기
- 작업은 한 번에 완성해서 넘길 것. 단계별로 나눠서 확인받지 않아도 됨
- 관련된 개선사항이 보이면 요청하지 않았더라도 함께 반영해도 좋음 (단, 보고에 명시)
- 기존 코드나 시트 구조를 수정할 때는 변경 전후를 명확히 설명할 것

### 3. 작업 완료 후 — 셀프 리뷰 (필수)
결과를 제출하기 전에 반드시 아래 체크리스트를 점검할 것.
통과 여부와 수정한 항목을 "셀프 리뷰 결과" 섹션으로 보고할 것.

#### 공통 체크리스트
- [ ] 사용자의 원래 요청을 다시 읽고, 빠진 항목이 없는지
- [ ] 오타, 변수명 불일치, 하드코딩된 값이 없는지
- [ ] 한글 용어와 네이밍이 기존 시스템과 일관적인지
- [ ] 이번 변경이 기존 기능을 깨뜨리지 않는지

#### 구글 앱스크립트 체크리스트
- [ ] 시트 이름, 열 번호, 범위가 실제 시트 구조와 일치하는지
- [ ] getRange/setValue 등에서 off-by-one(1칸 밀림) 에러가 없는지
- [ ] SpreadsheetApp, DriveApp 등 권한 필요 서비스가 빠지지 않았는지
- [ ] 트리거 충돌 가능성이 없는지 (onEdit, onSubmit 등)
- [ ] Logger.log나 console.log 디버그 코드가 남아있지 않은지

#### 구글시트 수식 체크리스트
- [ ] 셀 참조가 올바른지 (절대참조 $, 상대참조 구분)
- [ ] VLOOKUP/INDEX-MATCH 등에서 참조 범위가 충분한지
- [ ] 빈 셀, 0, 텍스트 등 예외값 처리가 되어 있는지

#### 앱시트 체크리스트
- [ ] 데이터 소스(시트)와 컬럼 매핑이 정확한지
- [ ] 앱시트 수식 문법(구글시트 수식과 다름)을 정확히 사용했는지
- [ ] 슬라이스, 필터, 보안 필터 조건이 의도와 맞는지

#### 웹앱 체크리스트
- [ ] doGet/doPost 함수가 정상 작동하는지
- [ ] CORS, 인증 관련 설정이 맞는지
- [ ] HTML/CSS/JS에서 깨지는 레이아웃이 없는지
- [ ] 배포 버전(새 배포 vs 기존 배포)을 명시했는지

### 4. 보고 형식
작업 완료 시 아래 형식으로 정리할 것:

```
## 작업 요약
- 요청 사항: (원래 요청을 한 줄로)
- 변경 내용: (무엇을 어떻게 바꿨는지)
- 변경 파일/시트: (어디를 건드렸는지)

## 셀프 리뷰 결과
- ✅ 통과 항목: ...
- 🔧 자체 수정한 항목: ...
- ⚠️ 사용자 확인 필요: ...
```

### 5. 금지 사항
- 기존 시트 구조나 컬럼 순서를 임의로 변경하지 말 것
- "나머지는 비슷하게 하시면 됩니다" 같은 생략 금지. 전체 코드를 다 작성할 것

---

## 입금 확인·미수 대사

- 입금 확인 요청을 받으면 해당 고객의 **실제 카카오 채널 상담방**에서 마지막 청구와 고객의 입금 답변을 읽는다. 예약 변경, 취소, 할인, 회사·대표자 명의, 묶음 정산, 분실·파손 비용을 반납 기록 및 은행 입금·카드 승인과 대조한다. 상담 미러에 검색 결과가 없어도 관리자센터 원문을 확인한다.
- 합산 입금은 안내한 회차와 금액을 거래ID별로 확인한다. 같은 날 여러 대여가 있으면 장비와 시간을 함께 대조한다. 대여료와 별도 비용을 구분하고, 기초 수납이나 카드 완납이 있으면 중복 반영을 점검한다.
- 차액만으로 부분입금·미수를 확정하지 않는다. 고객의 입금 예정 답변은 완료 근거로 사용하지 않는다. 최종 안내 금액, 원본 입금, 귀속 거래, 상담 근거를 기록하고 처리 후 수납 원장 잔액과 거래내역 표시를 다시 읽는다.

## 시스템 정보

### 배포
- `clasp push` → GAS 편집기에서 웹앱 새 버전 배포 (sheetAPI.js의 doGet/doPost)
- 웹앱 URL: `https://script.google.com/macros/s/AKfycbyRff4-lLXmne-iPIEf87x4-CH_5wb-Uv5dCGymELLrpiKluhg2gDdLdVP4Y0MmxnnT/exec`
- GitHub Pages: `https://village6k-cpu.github.io/my-gas-project2/`

### GitHub Pages 웹폼 URL
- 타임라인: `https://village6k-cpu.github.io/my-gas-project2/timeline.html`
- 확인요청 관리: `https://village6k-cpu.github.io/my-gas-project2/manage.html`
- 대시보드 (일정): `https://village6k-cpu.github.io/my-gas-project2/dashboard.html`
- 약관 동의: `https://village6k-cpu.github.io/my-gas-project2/index.html`

### 파일 구조
- **Code.js** — 트리거 (onEdit, onEditInstallable), 실사기록 동기화, 장비사진 열 설정
- **checkAvailability.js** — 핵심 로직 (스케줄 확인/등록/보류/거절, 알림톡, 타임라인/대시보드 데이터, 중복 체크)
- **sheetAPI.js** — 통합 API (doGet/doPost, key인증, Sheet API + Schedule API, 페이지 라우팅)
- **myPage.js** — 고객용 내 예약 페이지 백엔드 (HMAC 토큰 검증, 이름 마스킹·연락처 미포함, 읽기 전용 — 변경/취소는 카톡 안내)
- **generatecontract.js** — 계약서 생성 (Google Sheets 템플릿 복사, 할인율 계산, 전체 시트 유효성 해제)
- **setupSchedule.js** — 초기 세팅 (계약마스터, 세트마스터 구조 생성)
- **sheetProtection.js** — 시트 보호 (수식 열 보호)
- **createManual.js** — 매뉴얼 시트 생성
- **dashboard.html** — 일정 대시보드 (날짜 선택 가능)
- **requestManage.html** — 확인요청 관리 대시보드
- **timeline.html / timelineMobile.html** — 타임라인
- **docs/** — GitHub Pages 프론트엔드 (API_URL 하드코딩, GAS 거치지 않고 직접 서빙)
- **AGENT_GUIDE.md** — 디스패치 에이전트용 API 사용 지침

### 주요 시트
- **확인요청** — 예약 요청 접수 (요청ID: RQ-YYMMDD-NNN, 18열 A~R)
- **스케줄상세** — 장비별 예약 일정 (12열, A:스케줄ID ~ L:단가)
- **계약마스터** — 계약 현황 (거래ID: YYMMDD-NNN)
- **장비마스터** — 장비 목록 (M열: 장비사진)
- **세트마스터** — 세트 구성 + G열 단가
- **실사기록** — 재고 실사 (장비ID 기준 동기화)
- **목록** — 장비명 자동완성용 마스터 목록

### API (sheetAPI.js)
- 공개 권한: `village2026`은 토큰 기반 고객 조회와 `목록`·`세트마스터`의 public read/search에만 사용
- 내부 권한: write/run/scan/등록/보류/거절/발송승인은 인증된 서버 런타임의 internal write credential만 사용하며 브라우저·문서에 노출 금지
- 기존 `?page=timeline|dashboard|manage`는 인증된 Today Dashboard 화면으로 이동
- Sheet API: 공개 카탈로그 조회와 내부 운영 API를 principal 기준으로 분리
- Schedule API: list, scan, 확인, 등록, 보류, 거절, 발송승인 중 운영 기능은 internal principal 전용
- 데이터 API: timeline, dashboard (date 파라미터 지원)
- 고객용 API: myPage(조회 전용) — apps/today-dashboard `/my?t=토큰` 페이지가 서버 라우트 `/api/my` 경유로 호출. 변경/연장/취소는 카톡 채널 안내만. 링크 생성은 run&func=getMyPageLink (1회 설정: setupMyPage, Script Properties MYPAGE_BASE_URL·MYPAGE_NOTICE·MYPAGE_KAKAO_URL)

### 핵심 로직
- 확인요청 H열 "확인" → processByReqID() 자동 가용성 체크
- 확인요청 N열 "등록" → registerByReqID() 스케줄상세 + 계약마스터 등록 + 계약서 자동 생성
- 확인요청 N열 "추가/삭제/날짜변경" → 스케줄 수정 + 계약서 재생성
- 중복 방지: 같은 예약자명 + 반출일 + 장비목록이면 입력/등록 모두 차단
- 장기 할인: 2일 10%, 3~5일 20%, 6~9일 35%, 10~14일 40%, 15~19일 45%, 20일+ 50%
- parseDT(): 시간 한 자리(7:00)→두 자리(07:00) 패딩 필수 (ISO 형식)

### 외부 연동
- 팝빌 알림톡 (예약 확인/등록 결과 발송)
- 개고생2.0 웹앱 (계약서 링크 전달: updateContractLink)
- Google Drive (계약서 파일 생성)
- GitHub Pages (프론트엔드 직접 서빙 — 속도 개선)

### 배포 순서 (반드시 준수, 전부 자동 실행)
1. `clasp pull` → GAS 편집기에서 작업한 내용 로컬로 가져오기 (덮어쓰기 방지)
2. 로컬에서 코드 수정
3. `clasp push` → GAS에 반영
4. `clasp deploy -i AKfycbyRff4-lLXmne-iPIEf87x4-CH_5wb-Uv5dCGymELLrpiKluhg2gDdLdVP4Y0MmxnnT -d "변경 요약"` → 기존 웹앱 URL 유지한 채 새 버전 배포
5. `git add & commit & push` → 백업 + GitHub Pages(docs/) 자동 반영

**절대 clasp pull 없이 clasp push 하지 말 것** — GAS 편집기에서 직접 작업한 코드가 날아감

**재배포 자동화**: 사용자는 매번 수동 배포하는 걸 원하지 않음. 코드 변경 작업은 4번까지 항상 자동 실행하고 "재배포할까요" 묻지 말 것.

### 두 맥 오갈 때 워크플로우 (스크립트 자동화)
두 맥 오가며 작업할 때 sync 빼먹어서 작업분 날리지 않도록 자동화 스크립트 사용.

#### AI 자동 실행 — 사용자는 명령어를 외우지 않는다

사용자는 아래 스크립트 이름이나 사용법을 기억하거나 직접 입력할 필요가 없다. Codex, Claude 등 이 저장소 지침을 읽는 AI가 대신 실행한다.

- 새 AI 세션에서 코드·문서·시트·배포처럼 저장소 상태를 바꾸는 작업을 받으면, AI의 첫 변경 작업 전에 반드시 `./scripts/startwork.sh`를 자동 실행한다.
- 사용자가 `작업 시작해`, `작업 시작하자`, `이어서 작업해`, `지금부터 고쳐`처럼 말하면 같은 시작 절차를 자동 실행한다. 사용자에게 명령어 입력을 요구하지 않는다.
- 검증까지 끝난 변경 작업은 사용자가 별도로 종료 명령을 기억하지 않아도 AI가 마무리한다. `main`에서는 변경 내용을 요약한 커밋 메시지를 스스로 만들어 `./scripts/endwork.sh "<변경 요약>"`를 실행한다. feature 브랜치에서는 `./scripts/finishbranch.sh "<변경 요약>"`를 실행하며 GAS를 배포하지 않는다.
- 사용자가 `작업 끝내줘`, `정리하고 종료해`, `커밋하고 푸시해`라고 말하면 위 종료 절차를 즉시 실행한다.
- 시작 스크립트가 `작업 시작 OK`를 출력하지 않거나 종료 스크립트가 중단되면, AI는 편집·배포를 계속하지 않고 원인을 사용자에게 보고한다.
- 정상적으로 도구 실행이 가능한데 사용자에게 `이 명령어를 직접 치세요`라고 떠넘기지 않는다.

**작업 시작 시:**
```
./scripts/startwork.sh
```
→ git fetch+pull, clasp pull, 동기화 상태 점검까지 자동.
GAS에 git 미반영분이 있으면 멈추고 안내함.

**작업 종료 시 (main 통합/배포 전용):**
```
./scripts/endwork.sh "커밋 메시지"
```
→ clasp push, clasp deploy, git commit+push까지 자동.
메시지 생략하면 프롬프트로 물음.

### 멀티 세션 작업 원칙
여러 Codex/Claude 세션이 동시에 같은 repo를 만질 때는 `main`과 GAS 배포를 공유하지 않는다.

- `main`은 통합/배포 전용이다.
- feature 브랜치에서는 GAS 배포 금지. `clasp push`, `clasp deploy`, `scripts/endwork.sh`를 직접 실행하지 않는다.
- 각 세션은 `codex/<작업명>` 브랜치와 별도 worktree에서 자기 파일만 작업한다.
- feature 브랜치 종료는 `./scripts/finishbranch.sh "커밋 메시지"`로 한다. 이 스크립트는 git commit/push만 하고 GAS는 건드리지 않는다.
- 통합 세션만 `main`에서 `./scripts/integrate.sh codex/<작업명> "통합 메시지"`를 실행한다. 이때만 GAS push/deploy와 main push가 함께 일어난다.
- 같은 파일을 동시에 고치는 작업은 시작 전에 파일 소유자를 정한다. 특히 `checkAvailability.js`, `sheetAPI.js`, `dashboard.html`, `docs/dashboard.html`은 충돌 핫스팟이다.

**새 작업 시작 (멀티 세션 권장):**
```
./scripts/newtask.sh 작업명
cd ../my-gas-project2-worktrees/작업명
./scripts/startwork.sh
```

**feature 브랜치 작업 종료:**
```
./scripts/finishbranch.sh "커밋 메시지"
```

**main 통합/배포:**
```
./scripts/integrate.sh codex/작업명 "통합 메시지"
```

**상태 진단 (읽기 전용):**
```
./scripts/synccheck.sh
```
→ 로컬/원격/GAS 동기화 상태 확인. 변경 없음.

**원칙: 떠나는 맥에서 endwork, 도착하는 맥에서 startwork.** 빼먹으면 다른 맥 작업분이 GAS와 git 사이에서 어긋남.

### 주의사항
- 모든 GAS 설정/운영 상태 접근은 `villageScriptProperties_()`를 사용한다. `PropertiesService.getScriptProperties()`와 `villageRawProperties_()`의 직접 사용은 저장소 어댑터 및 명시적 물리 저장소 진단에서만 허용한다.
- `villagePropertyStore.js`의 설정 허용 목록에는 인증 정보·연결 주소·고정 기능 설정·저장소 포인터만 등록한다. 거래별 상태, 작업 대기열, 발송 기록, 중복 실행 방지 키, 토큰 캐시와 새 종류의 운영 기록은 모두 전용 운영기록 저장소로 자동 분리한다.
- 저장소 이전은 기존 공개 실행이 끝나는 유예 시간 뒤에 수행한다. 매 배치의 비공개 백업과 대상 재조회가 확인되기 전에 원본을 제거하지 않는다. 저장소 장애를 성공으로 처리하거나 작은 설정 저장소로 되돌려 쓰지 않는다.
- doGet/doPost는 sheetAPI.js에만 정의
- onOpen은 checkAvailability.js에만 정의
- .clasp.json의 scriptId로 GAS 프로젝트 식별
- GAS는 같은 프로젝트 내 모든 .js 파일이 전역 스코프 공유
- docs/ 폴더 변경은 git push만 하면 GitHub Pages 자동 반영
- 계약서 생성 시 전체 시트 데이터 유효성 해제 (setAllowInvalid) 필수

## Skill routing

When the user's request matches an available skill, ALWAYS invoke it using the Skill
tool as your FIRST action. Do NOT answer directly, do NOT use other tools first.
The skill has specialized workflows that produce better results than ad-hoc answers.

Key routing rules:
- Product ideas, "is this worth building", brainstorming → invoke office-hours
- Bugs, errors, "why is this broken", 500 errors → invoke investigate
- Ship, deploy, push, create PR → invoke ship
- QA, test the site, find bugs → invoke qa
- Code review, check my diff → invoke review
- Update docs after shipping → invoke document-release
- Weekly retro → invoke retro
- Design system, brand → invoke design-consultation
- Visual audit, design polish → invoke design-review
- Architecture review → invoke plan-eng-review
- Save progress, checkpoint, resume → invoke checkpoint
- Code quality, health check → invoke health

<!-- BEGIN OBSIDIAN CONTROL TOWER -->
## Obsidian Control Tower

이 프로젝트는 Obsidian 컨트롤 타워와 연결된다.

작업 시작 트리거:
- "작업 시작 하자"
- "작업 시작 하자."
- "지금 어디까지 했지?"
- "다음 뭐 할 차례야?"

작업 시작 시:
1. 이 프로젝트의 로컬 지침 파일을 읽는다.
2. `/Users/choijaehyeong/Documents/🧠 My_AI_Brain(Obsidian+RAG)/control-tower/projects.yml`에서 이 repo path에 맞는 프로젝트를 찾는다.
3. 등록된 프로젝트면 해당 `Wiki/Work` 페이지와 최근 session logs를 확인한다.
4. 등록되지 않은 git repo면 fallback 프로젝트로 취급하고, 종료 시 최소 `Wiki/Work/<project-slug>.md` 페이지를 생성할 준비를 한다.
5. git branch/status/latest commit을 확인한다.
6. Obsidian 상태와 git 상태가 다르면 차이를 보고한다.
7. 현재 상태, 다음 액션, 위험 신호를 짧게 말한다.

작업 종료 트리거:
- "작업 정리 하고 종료하자"
- "작업 정리 하고 종료하자."
- "옵시디언에 정리하고 끝내줘"

작업 종료 시:
1. git status와 최근 커밋을 확인한다.
2. 이번 세션의 작업, 검증, 결정, 다음 액션, 블로커를 정리한다.
3. 등록 여부와 무관하게 `Raw/Work/session-logs/<project-slug>/`에 session log를 남긴다.
4. 같은 종료 루틴에서 `Wiki/Work` 현재 상태와 활동 로그를 즉시 갱신한다.
5. 등록되지 않은 repo면 최소 `Wiki/Work/<project-slug>.md` 페이지를 생성한다.
6. 시크릿 값은 절대 기록하지 않고 위치만 남긴다.
<!-- END OBSIDIAN CONTROL TOWER -->
