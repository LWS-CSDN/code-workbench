# Swttch Desktop 디자인 시스템

> 2026-10-09. 사용자가 제공한 현재 Codex 세션 화면을 시각 기준으로 삼는다.

## 시각 기준

레퍼런스와 가까운 데스크탑 작업 공간을 만든다. 상단과 맨 왼쪽 아이콘 레일은 하나의 크롬으로 이어지고, 프로젝트·세션 목록은 그 안쪽의 별도 사이드바다. 채팅은 나머지 공간을 사용한다.
브랜드·상품 사실·기능명은 Swttch의 것을 사용한다. 레퍼런스의 미구현 기능을 장식 메뉴로 복제하지 않는다.

## 토큰

Tailwind v4 `@theme`의 단일 소스는 `renderer/src/shell.css`다.

| 토큰 | 값 | 용도 |
|---|---|---|
| chrome | `#2b2b2b` | 상단바와 맨 왼쪽 레일 |
| navigation | `#202020` | 프로젝트·세션 사이드바 |
| canvas | `#1a1a1a` | 작업 영역, 기존 채팅과 연결 |
| foreground | `#ededed` | 주요 텍스트 |
| muted | `#a1a1a1` | 보조 텍스트·아이콘 |
| selected | `#353535` | 선택된 세션·메뉴 |
| text-selection | `#365578` | 텍스트 범위 선택 배경, 인풋·텍스트 영역 포함. 선택 텍스트는 흰색 |
| divider | `#393939` | 미세한 영역 구분 |
| dev-line | `#c4ff46` | 상단의 개발 모드 2px 라인 |

첫 시각 기준은 첨부된 다크 테마다. The shell shares the original GUI theme preference. App subscribes on every route and applies the resolved theme to html data-theme and color-scheme; system follows OS changes. The light palette overrides the same semantic tokens in shell.css. Use those tokens for settings and menus instead of fixed dark shades. 폰트는 시스템 UI 글꼴을 사용한다. html/body 기본 크기는 사용자 지정 **14px**다. rem 기반 Tailwind 크기는 이 값을 기준으로 계산한다. 별도 마케팅용 디스플레이 글꼴을 도입하지 않는다.

## 구조

- 상단 3.25rem(45.5px), 맨 왼쪽 레일 3.5rem(49px), 중간 사이드바 16rem(224px). 800px 이하에서는 14rem(196px).
- macOS Electron은 `titleBarOverlay`로 창 버튼의 안전 영역을 노출하고, 상단바 왼쪽 여백에 `env(titlebar-area-x, 0px)`를 더한다. 브라우저에서는 기본 여백을 사용한다. 안전 영역을 components CSS에서 고정값으로 덮어쓰지 않는다.
- 사이드바 토글은 **중간 프로젝트·세션 목록만** 접는다. 레일은 유지된다.
- 레일 툴팁은 Tippy로 오른쪽에 지연 없이 표시한다. 호버 배경은 selected 토큰을 사용한다. 홈 활성 아이콘은 흰색 solid다.
- 시계 메뉴는 예약, 구분선 아래 폴더 메뉴는 프로젝트다. 프로젝트 메뉴는 검색·폴더 열기를 제공하는 실제 최근 프로젝트 목록 페이지로 이동한다.
- 단축키는 레퍼런스의 `⇧⌘S`, Windows·Linux는 `Ctrl+Shift+S`다. 채팅 iframe에 포커스가 있어도 동작한다.
- 기본 화면에는 외부 탭바를 표시하지 않는다. 현재 한 작업 뷰를 직접 표시한다. 여러 탭을 여는 기능은 아직 없다.
- 상단에는 프로젝트·현재 대화 제목과 실제 동작하는 새 채팅·프로젝트 열기를 둔다.
- 아이콘은 같은 1.6px 선 두께를 사용한다. 아이콘 버튼은 접근 가능한 이름·툴팁·focus-visible 상태를 갖는다.
- 선택된 세션은 둥근 면으로 표시한다. 활성 탭을 가장하는 장식 선·영구 채팅 탭은 사용하지 않는다.

## 구현 규칙

레이아웃·간격·글자·색·상태는 Tailwind 유틸리티로 작성한다. 반복되는 컨트롤만 `@layer components`로 묶는다. 호스트 의존 CSS(창 드래그)와 3열 grid 규칙만 최소한으로 남긴다.
툴팁은 공통 `Tooltip.tsx`의 Tippy를 기본으로 사용한다. 모든 드롭다운도 Tippy로 구현하며 신규 드롭다운은 공통 `Dropdown.tsx`를 사용한다. 드롭다운은 바깥 클릭·Esc로 닫고 동시에 하나만 연다. 브라우저 `title`과 임의 CSS 툴팁을 새로 만들지 않는다. 토스트는 react-hot-toast와 앱 루트의 단일 Toaster를 사용한다. 폼 오류는 입력 위치에도 남긴다.
원본 채팅 앱 내부는 수정하지 않는다. 셸 레퍼런스 변경은 데스크탑 패키지 안에서만 진행한다.
일반 UI 확인은 Codex 브라우저에서 한다. [플레이북](docs/design-playbook.md)을 따른다.

## Account entry

Account entry uses a split composition: Swttch mark and wordmark at the top of the left form column; a dark review carousel at right. Leave 72px above the brand on desktop and 56px on narrow screens. The review pane hides below 720px so form controls retain their usable width. The same shell surrounds sign-in, signup, email verification, recovery, and social-wait states.

Google and GitHub are separate, equally prominent actions using original provider marks and explicit action labels. Google uses the documented light button colors, spacing, and Google Sans for supported glyphs; GitHub uses a high-contrast dark button and the official white Invertocat. Provider selection is preserved through the browser device flow.

The macOS normal and development launch paths use the same separately branded Swttch.app bundle. Do not launch the raw Electron executable on macOS for user review.

The splash mark moves from its viewport center to the measured position and size of the form header mark. Hide the destination mark during the shared-element flight; reveal it on completion. Keep the form in place and fade its content in. Reduced motion uses a short fade.


### Account entry greeting and review panel

The sign-in heading follows local morning/day/evening/night and account-add context. Signup, verification and password recovery retain action-specific titles. The right column uses large quotes, portrait avatars, names and roles, separated from the form by a thin rule. The current profiles and text are fictional mock content; the visible “Example review” label is omitted by product direction. Three slides rotate every seven seconds; hover, keyboard focus, hidden documents, narrow screens and reduced motion suspend autoplay. The review region is keyboard-focusable. Navigation, playback controls and dot indicators are omitted. All supported locales include review text, roles and accessible region labels. The shared splash-to-brand logo transition is unchanged.

Account forms place recovery beside the password label, password visibility controls inside each field, a localized signup sentence below sign-in, and subdued legal consent copy at the bottom of the form column. Review dot indicators are omitted; slide content and fictional reviewer roles/names are localized.

Email verification uses a button in the email rather than a code field. The app shows the server-issued link deadline as a countdown, an explicit expired state and a resend action. Resending replaces the displayed deadline. A separate opaque status ticket can report completion but cannot verify an address or authorize a session. After verification, the pending password sign-in resumes. Countdown updates use the timer role; completion and expiry are announced as status changes.
