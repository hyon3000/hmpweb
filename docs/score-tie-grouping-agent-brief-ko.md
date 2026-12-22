> 참고: `index_dev2.html`은 삭제되었다. 현재 기준은 `index_dev.html`과 `workers/`, `modules/`이다. 아래 `index_dev2.html` 언급은 이 묶음으로 읽는다(원문은 이력으로 유지).

# 악보 렌더러 붙임줄 묶기 외주 작업지시서

## 기준과 금지사항

- 저장소: hyon3000/hmpweb
- 기준 커밋: 620d646
- 수정 대상: index_dev2.html 및 악보 렌더러에 직접 필요한 파일
- 외주 전달 묶음에는 MIDI 전사·MEV·악보 준비·악보 렌더링이 포함된 기준 index_dev2.html 전체를 포함한다. MIDI 관련 코드를 생략하거나 요약하지 않는다.
- index.html은 절대 수정·생성·교체하지 않는다.
- MIDI 전사, 양자화, MEV/WAV, SF2 해석은 수정하지 않는다.
- 목표는 이미 생성된 MIDI의 악보 표기만 개선하는 것이다.
- 작업자는 전체 MIDI 코드를 읽고 음표 공격·지속·재공격 정보를 확인할 수 있어야 한다. 전사 코드는 참조만 하며 변경하지 않는다.
- 전사 모델 파일도 전달 묶음에 포함한다. 모델은 수정하지 말고 입력·출력 형식만 확인한다.

## 문제

같은 음정의 짧은 내부 분할 조각이 붙임줄로 과도하게 연결된다. 특히 다음 MIDI의 measures 9–12와 곡 후반부에서 64분음표·붙임줄이 난립한다.

C:/Users/1jd92/Downloads/같이 한번 춤춰볼까요 신나는 EDM 음악 Shall We Dance by Plum(1).mid

드럼 스테프는 타격 사이의 쉼표가 지나치게 잘게 분할되고, 드럼 타격 사이에 붙임줄처럼 보이는 표기가 생긴다.

## 반드시 확인할 코드 경로

현재 악보 코드는 두 군데에 중복되어 있다.

1. index_dev2.html에 번들된 score-pages 코드
2. workerSources["sheet-worker.js"]에 들어 있는 워커 문자열 소스

한쪽만 고치면 실제 화면에는 이전 코드가 실행된다. 두 경로가 같은 정책을 사용하는지 확인한다.

핵심 함수·지점:

- scoreDurations
- segs
- refineRhythm
- prepareScore
- renderPage
- pageWorkerSource를 전달하는 SheetView 준비·내보내기 경로
- HMP_SCORE_RENDER_VERSION 및 악보 캐시

## 붙임줄 판정 규칙

붙임줄은 아래를 모두 만족할 때만 허용한다.

- 같은 스테프·같은 MIDI pitch
- 앞 구간 종료와 다음 구간 시작이 정확히 이어짐
- 중간에 새 note-on 공격이 없음
- 실제 held 상태가 이어짐
- 단순한 scoreDurations 내부 분할만으로 생긴 조각이 아님
- 같은 pitch 재공격이 아님

다음은 붙임줄로 묶지 않는다.

- note-on이 새로 발생한 재공격
- 드럼 채널 반복 타격
- 스타카토·메조스타카토로 추정된 음
- 양자화 오차로만 이어지는 구간
- 지나치게 짧은 내부 조각

붙임줄을 제거해도 음표의 시작 tick, 종료 tick, MIDI 재생 시간은 절대 바꾸지 않는다.

## 구현 방향

표기용 분할 전 실제 연속 구간을 만들고, 박자·마디 표기에 필요한 경우에만 최소 분할한다. 분할 후에는 최종 필터를 둔다.

최소 구현 예:

    function tieBoundary(at, beat, length) {
      return at % beat === 0 || at === length;
    }

    function allowTie(left, right, beat, length) {
      return left.k >= 0 &&
        right.k === left.k &&
        left.at + left.len === right.at &&
        left.tieOut && right.tieIn &&
        !left.attackAfterStart &&
        !right.reattack &&
        (left.len >= Math.max(8, beat / 2) ||
         tieBoundary(left.at + left.len, beat, length));
    }

    // 새 note-on이 있으면 tie 후보를 만들지 않는다.
    // 드럼은 항상 false를 반환한다.

위 코드는 설계 예시이며, 현재 데이터 구조에 맞춰 구현한다. 짧은 음표를 무조건 합치거나 MIDI note를 삭제하면 안 된다.

## 드럼 규칙

- 드럼 pitch를 선율 음정처럼 tie 그룹화하지 않는다.
- 동일 시각 타격은 그룹으로 배치한다.
- 빈 구간만 쉼표로 채운다.
- 빈 마디는 한 개의 마디쉼표로 표시한다.
- 타격 사이 붙임줄은 금지한다.
- 합법적인 박자 단위에서만 짧은 쉼표를 합친다.

## 워커 동기화 코드 골격

번들 코드와 워커 문자열이 다를 수 있으므로, 둘 중 하나를 수정한 뒤 다음처럼 워커 전달 직전에 동일 정책을 적용하거나 두 소스를 함께 수정한다.

    function scoreWorkerSource() {
      const src = workerSources["sheet-worker.js"];
      return src
        .replace(OLD_SEGS_HEADER, PATCHED_SEGS_HEADER)
        .replace(OLD_TIE_EXPRESSION, PATCHED_TIE_EXPRESSION);
    }

    client.request("prepare", {
      ...options,
      pageWorkerSource: scoreWorkerSource()
    });

화면 준비와 PDF/내보내기 준비 양쪽의 pageWorkerSource를 확인한다. 문자열 치환만 사용할 경우 치환 성공 여부를 검사하고 실패하면 조용히 원본을 사용하지 말고 오류 또는 경고를 낸다.

## 캐시

붙임줄 정책이 바뀌면 HMP_SCORE_RENDER_VERSION을 올려 기존 IndexedDB 악보 결과를 재사용하지 않게 한다. 새 결과의 음표 tick/time은 이전 결과와 비교해 동일해야 한다.

## 검증 대상

- 같이 한번 춤춰볼까요 신나는 EDM 음악 Shall We Dance by Plum(1).mid
- 같이 한번 춤춰볼까요 신나는 EDM 음악 Shall We Dance by Plum.mid
- 기존 MIDI 4종
- 드럼 채널 포함 MIDI
- 긴 지속음과 짧은 재공격을 함께 포함한 합성 MIDI

## 제출 수치

수정 전·후를 모두 기록한다.

- 전체 음표 수
- 붙임줄 시작·종료 수
- 붙임줄 연결 구간 수
- 32분음표 미만 조각 수
- 64분음표 수
- 드럼 쉼표 수
- note 시작·종료 tick 변경 수

마지막 값은 0이어야 한다.

## 브라우저 확인

index_dev2.html에서 위 MIDI를 열고 다음을 캡처한다.

1. measures 6–12
2. 곡 후반부
3. 드럼 스테프
4. 캐시 삭제 후 재실행
5. PDF/악보 내보내기

콘솔 오류가 없어야 하며, 브라우저를 실행하지 못했으면 미실행으로 명시한다.

## 외주 제출물

1. 실제 코드 diff
2. 변경 파일 목록 및 SHA-256
3. 병합 담당자용 설명서
4. 전·후 수치 결과
5. 브라우저 캡처 또는 미실행 사유

완료 조건은 index.html 무변경, MIDI 재생·tick/time 무변경, 과도한 붙임줄과 드럼 쉼표 난립의 실측 감소다.
