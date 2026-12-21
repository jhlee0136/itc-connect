# ITC CONNECT 웹앱 — 처음 설정

데이터베이스(Supabase 프로젝트 `itcConnect`), 푸시 서버 함수, 알림 예약 작업은 이미 설정돼 있습니다.
남은 일은 아래 다섯 가지이고, 모두 웹 콘솔에서 직접 해야 합니다.

## 1. Google 로그인 만들기 (Google Cloud Console)

1. https://console.cloud.google.com → 프로젝트 선택(없으면 새로 만들기)
2. **API 및 서비스 → OAuth 동의 화면**: 사용자 유형 "외부", 앱 이름 `ITC CONNECT`, 지원 이메일 입력 후 저장
   - "게시 상태"를 **프로덕션으로 게시**해야 테스트 사용자 목록에 없는 사람도 로그인할 수 있습니다 (이메일·프로필만 쓰므로 심사가 필요 없습니다)
3. **사용자 인증 정보 → 사용자 인증 정보 만들기 → OAuth 클라이언트 ID**
   - 유형: 웹 애플리케이션
   - 승인된 리디렉션 URI: `https://rnrhvnbygdbxuuhsppdb.supabase.co/auth/v1/callback`
4. 만들어진 **클라이언트 ID**와 **클라이언트 보안 비밀번호**를 복사

## 2. Supabase에 Google 연결

https://supabase.com/dashboard/project/rnrhvnbygdbxuuhsppdb

1. **Authentication → Sign In / Providers → Google** 켜기, 1번의 ID와 비밀번호 붙여넣기 → Save
2. **Authentication → URL Configuration**
   - Site URL: `https://<GitHub아이디>.github.io/<저장소이름>/`
   - Redirect URLs에 둘 다 추가:
     - `http://localhost:5174/**`
     - `https://<GitHub아이디>.github.io/<저장소이름>/**`

## 3. 카카오맵 도메인 등록

https://developers.kakao.com → 내 애플리케이션 → (기존 ITC CONNECT 앱) → **앱 설정 → 플랫폼 → Web** 사이트 도메인에 추가:

- `http://localhost:5174`
- `https://<GitHub아이디>.github.io`

(지도가 안 떠도 점심 모임은 '직접 입력'으로 만들 수 있습니다.)

## 4. GitHub Pages에 올리기

1. GitHub에 새 저장소를 만들고 이 `web` 폴더 내용을 그대로 올립니다 (`web`이 저장소 맨 위).
2. 저장소 **Settings → Pages → Source: GitHub Actions**
3. **Settings → Secrets and variables → Actions → Variables** 탭에 세 개 추가 (`.env`와 같은 값):
   - `VITE_SUPABASE_URL`
   - `VITE_SUPABASE_PUBLISHABLE_KEY`
   - `VITE_KAKAO_JS_KEY`
4. `main`에 푸시하면 자동으로 배포됩니다 (Actions 탭에서 확인).

## 5. 첫 로그인

학교 계정(**@inhatc.ac.kr**)만 가입할 수 있습니다. 다른 메일은 DB에서 계정 자체가 만들어지지 않고,
Google 계정 선택 화면에도 학교 계정만 보이게 해 두었습니다. 허용 도메인은 `allowed_domains` 표에서 바꿉니다.

`admin_emails` 표에 등록된 메일(현재 jhlee1024@inhatc.ac.kr)로 처음 로그인하면 바로 **관리자**가 됩니다.
다른 사람은 로그인하면 '승인 대기' 화면을 보고, 관리자에게 알림이 갑니다. **내 정보 → 사용자 승인·관리**에서 승인하세요.

관리자 메일을 더 등록하려면 Supabase SQL Editor에서:

```sql
insert into public.admin_emails (email) values ('someone@inhatc.ac.kr');
```

## 앱처럼 쓰기·알림

- **PC (Chrome·Edge)**: 주소창 오른쪽 설치 아이콘 → 설치. 그 뒤 내 정보 → **알림 켜기**.
- **안드로이드**: Chrome 메뉴 → 홈 화면에 추가(앱 설치) → 앱에서 알림 켜기.
- **아이폰**: Safari 공유 버튼 → 홈 화면에 추가 → 홈 화면 아이콘으로 연 앱에서 알림 켜기 (iOS 16.4 이상).

알림이 오는 경우: @멘션, 내 메시지에 답장, 방 새 메시지(방별로 끌 수 있음), 공지·투표, 업무 배정·검토 요청·완료·반려·댓글, 마감 24시간 전, 일정 1시간 전, 점심 모임 참여, 가입 승인.

## 로컬에서 실행

```
cd web
npm install
npm run dev     # http://localhost:5174
```

## 구성

| 위치 | 내용 |
|---|---|
| `src/` | 화면 (React + Vite) |
| `public/sw.js` | 푸시 알림·배지만 처리하는 서비스 워커 |
| `supabase/schema.sql` | 표·권한(RLS)·트리거·알림 전체 (DB에 적용된 상태와 같음) |
| `supabase/functions/push` | 푸시 발송 함수 (배포됨). VAPID 비밀 키는 DB `push_config`에만 있고 저장소에는 없습니다 |
