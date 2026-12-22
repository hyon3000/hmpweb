> 참고: `index_dev2.html`은 삭제되었다. 현재 기준은 `index_dev.html`과 `workers/`, `modules/`이다. 아래 `index_dev2.html` 언급은 이 묶음으로 읽는다(원문은 이력으로 유지).

# HWPX 문서 배치·조판 외주 작업지시서

## 기준

- 저장소: hyon3000/hmpweb
- 최신 기준: 현재 main의 공식 index.html 및 동일한 index_dev2.html
- 이 묶음에는 최신 HTML과 문서 렌더링 모듈 전체가 포함되어 있다.
- index.html은 공식 진입점이다. 작업자는 index_dev2.html에서만 수정하고, 병합 담당자가 최종 반영한다.
- MIDI·오디오·영상·이미지·CAD 기능은 수정하지 않는다.

## 현재 재현 문제

시험 파일:

완료 보고서 부록 2026.hwpx

현상:

1. 첫 페이지는 열리지만 두 번째 페이지 이후가 안정적으로 이어지지 않는다.
2. page 9 section 2 아래로 스크롤하면 unreachable executed 오류와 함께 문서가 잘린다.
3. 표와 텍스트 배치가 원본과 다르다.
4. 그리기를 시작하는 좌표가 틀려 표·문단·도형이 밀린다.
5. 페이지 단위 또는 12페이지 단위 렌더링 흔적이 남아 있으면 제거한다. 사용자는 버튼 없이 연속 스크롤해야 한다.
6. 현재 보고 있는 페이지 주변만 렌더링하고 앞뒤 페이지는 placeholder/해제 가능한 상태여야 한다.
7. HWPX뿐 아니라 PDF, HWP, DOC/DOCX, PPT/PPTX, XLS/XLSX도 동일한 연속 스크롤 계약을 깨지 않아야 한다.

## 수정 범위

우선 조사할 파일:

- mount-hwpx-window-dev2.mjs
- mount-hwpx-window.mjs
- hwpx-window-worker.mjs
- hwpx-window-package.mjs
- hwpx-region.mjs
- hwpx-manifest.mjs
- rhwp-body-worker.mjs
- hwp-section-package.mjs
- mount-continuous-office-dev2.mjs
- office-region의 zip, XML, layout, text, media 모듈
- index_dev2.html의 문서 라우팅·스크롤 연결부

## 조사 순서

1. section/page/paragraph/table 좌표계의 단위를 확인한다.
2. HWPX 원본 XML의 section 시작점과 renderer의 누적 Y를 비교한다.
3. page 9 section 2에서 unreachable executed가 발생하는 정확한 워커 함수와 입력 레코드를 기록한다.
4. 표의 셀 경계, 문단 시작점, 줄바꿈, 이미지 anchor의 좌표 변환을 각각 검증한다.
5. 페이지 높이를 추정값으로 고정하지 말고 실제 layout 결과의 page/section 높이로 누적한다.
6. 현재 페이지 주변 window만 DOM/Canvas로 유지하되 전체 문서의 논리적 높이와 scrollHeight는 안정적으로 제공한다.
7. 워커가 페이지를 순서대로 반환하지 않아도 page index로 정렬하고, stale generation 결과는 폐기한다.

## 반드시 지킬 메모리·스크롤 규칙

- 전체 HWPX를 한 번에 HTML DOM으로 만들지 않는다.
- ZIP/XML 전체 문자열 복사를 반복하지 않는다.
- 현재 페이지 ±2 정도만 활성 렌더링하고 나머지는 placeholder로 둔다.
- 사용자가 빠르게 스크롤하면 이전 페이지 bitmap을 임시 확대해 즉시 보여 주고 새 페이지를 워커에서 교체한다.
- 페이지 높이 변경으로 scrollTop이 튀지 않도록 anchor page와 상대 offset을 보정한다.
- page count가 확정되기 전에도 이미 렌더된 페이지는 표시한다.
- 워커 오류가 한 페이지를 중단시켜 전체 스크롤을 멈추게 하지 않도록 페이지별 오류 placeholder를 사용한다.

## 좌표·배치 요구사항

- XML 단위, 내부 layout 단위, CSS px, Canvas px를 명시적으로 분리한다.
- section origin은 한 번만 더한다. 중첩 mount에서 origin을 중복 적용하지 않는다.
- 표 셀의 x/y는 표 전체 origin + 행/열 offset + 셀 padding 순서로 계산한다.
- 텍스트 baseline과 line box top을 혼동하지 않는다.
- 회전·anchor·wrap·rowSpan·colSpan을 지원하되, 지원하지 못하는 경우 원래 위치에 경고 표시한다.
- 표와 텍스트의 시작점은 화면 캡처와 원본 XML 좌표를 함께 로그로 남긴다.

## 검증

최소 시험:

- 완료 보고서 부록 2026.hwpx 전체 페이지
- page 9 section 2 이후 끝까지 스크롤
- 표가 있는 페이지
- 긴 문단과 줄바꿈이 있는 페이지
- 이미지/도형 anchor가 있는 페이지
- HWPX를 닫았다 다시 열기
- playlist에서 다른 문서를 더블클릭해 편집 모드 종료 후 다시 열기

회귀:

- PDF, HWP, DOC/DOCX, PPT/PPTX, XLS/XLSX
- 연속 스크롤에서 Previous/Next 버튼이 새로 나타나지 않음
- 콘솔의 unreachable executed 0건
- 페이지 순서·문서 끝까지의 scrollHeight·현재 페이지 번호 검증

## 제출물

1. 변경 diff
2. 변경 파일 목록과 SHA-256
3. 병합 담당자용 설명서
4. page 9 section 2 오류의 원인과 수정 전후 로그
5. 표·텍스트 좌표 비교 결과
6. 브라우저 캡처 또는 브라우저 실행 불가 사유
7. index.html을 수정하지 않았다는 scope 검사 결과

완료 보고는 실제 브라우저에서 시험 파일을 끝까지 스크롤한 뒤에만 한다. Node 정적 검사만 통과한 경우 브라우저 미검증으로 명시한다.
