/**
 * ====================================================================
 * checkAvailability_v3.gs — 빌리지 스케줄 관리 (구글 시트 우선 설계)
 * ====================================================================
 *
 * v3 변경사항:
 * - 메뉴 클릭 불필요: 드롭다운 선택만으로 자동 실행
 * - 같은 요청ID 일괄 처리: 확인 1번 = 전체 장비 확인, 등록 1번 = 전체 등록
 * - 날짜 상속: 같은 요청ID면 첫 행 날짜 자동 적용
 * - 세트 자동 펼침: 세트명 입력 + 확인 → 구성품 행 자동 추가
 * - 확인결과 시트 없음: 결과가 확인요청 행에 직접 표시
 * - 웹앱 지원 유지: AppSheet Bot 웹훅 호환
 *
 * 확인요청 시트 구조 (18열):
 * A: 요청ID | B: 반출일 | C: 반출시간 | D: 반납일 | E: 반납시간
 * F: 장비or세트명 | G: 수량 | H: 확인(드롭다운) | I: 결과 | J: 상세
 * K: 예약자명 | L: 연락처 | M: 업체명 | N: 등록(드롭다운)
 * O: 등록상태 | P: 거래ID | Q: 비고 | R: 추가요청(악세사리 등 자유입력)
 *
 * ★ 이 파일을 Apps Script에 붙여넣으세요 ★
 * ★ Code.gs의 onEdit()에 트리거 코드도 추가 필요 ★
 */


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 커스텀 메뉴 (타임라인 등 부가 기능용)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function onOpen() {
  const ui = SpreadsheetApp.getUi();
  ui.createMenu("📋 빌리지 스케줄")
    .addItem("🔍 가용 확인 (수동 전체)", "manualProcessAll")
    .addItem("✅ 예약 등록 (수동)", "manualRegister")
    .addItem("반출일 나누기", "splitPickupFromMenu")
    .addItem("📄 계약서 생성/재생성", "createContractFromMenu")
    .addItem("🐞 가용확인 디버그 (선택행)", "debugCheckAvailForSelected")
    .addItem("⚡ 가용확인 강제 재실행 (선택행 reqID)", "forceRerunCheckAvailForSelected")
    .addSeparator()
    .addItem("🔍 선택 행 할인유형 재조회", "lookupDiscountForSelectedRow")
    .addSeparator()
    .addItem("🔐 출입 안내 안전 점검", "showGuideDeliverySafety")
    .addItem("✅ 실제 반출자·비밀번호 수신 확인", "confirmGuidePickupContactFromMenu")
    .addItem("⚙️ 출입 안내 수동 점검 설정", "setupGuideDeliverySafety")
    .addSeparator()
    .addItem("🔄 장비 목록 갱신", "refreshEquipmentList")
    .addItem("📸 실사기록 동기화", "syncAuditFromMaster")
    .addSeparator()
    .addItem("🗑️ 확인요청 초기화 (수동)", "clearAllRequests")
    .addSeparator()
    .addItem("⚙️ 계약서 설정", "setupContractSettings")
    .addItem("🔄 계약서 템플릿 가격 동기화", "syncTemplateMasterFromSetMaster")
    .addSeparator()
    .addItem("📖 업무 매뉴얼", "showManual")
    .addToUi();

  // 시트 열 때마다 장비 목록 자동 갱신 — 세트마스터가 안 바뀌었으면 스킵 (매 오픈 2~5초 절약)
  try { refreshEquipmentList(true); } catch (e) { /* 첫 실행 시 무시 */ }
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 타임라인
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function showManual() {
  const html = HtmlService.createHtmlOutputFromFile('Manual')
    .setTitle('📖 업무 매뉴얼');
  SpreadsheetApp.getUi().showSidebar(html);
}

function showTimeline() {
  var url = villageScriptProperties_().getProperty('WEB_APP_URL');
  if (!url) url = ScriptApp.getService().getUrl();
  url += '?page=timeline';
  const html = HtmlService.createHtmlOutput(
    '<script>window.open("' + url + '", "_blank");google.script.host.close();</script>'
  ).setWidth(200).setHeight(50);
  SpreadsheetApp.getUi().showModalDialog(html, '스케줄 열기');
}

function openDashboard() {
  var url = villageScriptProperties_().getProperty('WEB_APP_URL');
  if (!url) url = ScriptApp.getService().getUrl();
  url += '?page=dashboard';
  const html = HtmlService.createHtmlOutput(
    '<script>window.open("' + url + '", "_blank");google.script.host.close();</script>'
  ).setWidth(200).setHeight(50);
  SpreadsheetApp.getUi().showModalDialog(html, '오늘 일정 열기');
}

var TIMELINE_CACHE_VERSION_PROP_ = 'timelineCacheVersion_v1';
var TIMELINE_CACHE_PREFIX_ = 'timeline_v4_';
var TIMELINE_CACHE_CHUNK_SIZE_ = 85000;
var TIMELINE_CACHE_MAX_CHUNKS_ = 30;
var TIMELINE_DEFAULT_LOOKBACK_DAYS_ = 1;
var TIMELINE_DEFAULT_LOOKAHEAD_DAYS_ = 14;
var DASHBOARD_SEARCH_CACHE_VERSION_PROP_ = 'dashboardSearchCacheVersion_v1';
var DASHBOARD_CACHE_CHUNK_SIZE_ = 85000;
var DASHBOARD_CACHE_MAX_CHUNKS_ = 30;
var CARD_CAUTIONS_API_BASE_URL_ = 'https://village-ai-six.vercel.app';
var CARD_CAUTIONS_API_PATH_ = '/api/cautions';
var CARD_CAUTIONS_API_LIMIT_ = 5;
var CARD_CAUTIONS_COMPONENT_DUPLICATE_RE_ = /배터리|충전기|NP-?FZ|FZ100/i;

/**
 * 타임라인 HTML/API에서 호출.
 * vis.js 형식으로 groups / items 반환. from/to(yyyy-MM-dd)가 있으면 해당 기간과 겹치는 예약만 반환한다.
 */
function getTimelineData(options) {
  options = options || {};
  var profile = options.profile === true || options.profile === 1 ||
    options.profile === '1' || options.profile === 'true';
  var profileStart = Date.now();
  var profileMarks = [];
  function markTimelineStep_(step, details) {
    if (!profile) return;
    var item = { step: step, ms: Date.now() - profileStart };
    if (details) {
      Object.keys(details).forEach(function(key) { item[key] = details[key]; });
    }
    profileMarks.push(item);
  }

  var fromKey = normalizeTimelineDateKey_(options.from || options.start || '');
  var toKey = normalizeTimelineDateKey_(options.to || options.end || '');
  var allowAllRange = isTimelineOptionEnabled_(options.all) || isTimelineOptionEnabled_(options.fullRange);
  if (!fromKey && !toKey && !allowAllRange) {
    var defaultRange = getDefaultTimelineRange_();
    fromKey = defaultRange.from;
    toKey = defaultRange.to;
  }
  if (fromKey && toKey && fromKey > toKey) {
    var tmpKey = fromKey;
    fromKey = toKey;
    toKey = tmpKey;
  }

  var skipCache = options.skipCache === true || options.skipCache === 1 ||
    options.skipCache === '1' || options.skipCache === 'true';
  var compactValue = (options.compact !== undefined && options.compact !== null && options.compact !== '')
    ? options.compact
    : options.slim;
  var compactLevel = Number(compactValue);
  if (isNaN(compactLevel)) compactLevel = isTimelineOptionEnabled_(compactValue) ? 1 : 0;
  var compact = compactLevel > 0;
  if (compact) compactLevel = Math.max(1, Math.floor(compactLevel || 1));
  var includeContractUrl = options.includeContractUrl === true || options.includeContractUrl === 1 ||
    options.includeContractUrl === '1' || options.includeContractUrl === 'true';
  if (options.includeContractUrl === undefined || options.includeContractUrl === null || options.includeContractUrl === '') {
    includeContractUrl = !compact;
  }
  var cacheKey = TIMELINE_CACHE_PREFIX_ + getTimelineCacheVersion_() + '_' +
    (fromKey || 'all') + '_' + (toKey || 'all') + '_' +
    (compact ? 'compact' + compactLevel : 'full') + '_' + (includeContractUrl ? 'contract' : 'nocontract');
  markTimelineStep_('prepared', { from: fromKey || '', to: toKey || '', compactLevel: compactLevel });

  if (!skipCache) {
    var cached = getTimelineCacheText_(cacheKey);
    markTimelineStep_('cache_read', { hit: !!cached });
    if (cached) {
      try {
        var cachedResult = JSON.parse(cached);
        if (profile && cachedResult) {
          cachedResult.cacheHit = true;
          cachedResult.profile = profileMarks;
        }
        return cachedResult;
      } catch (e) {}
    }
  }

  var result = buildTimelineData_(fromKey, toKey, {
    compact: compact,
    compactLevel: compactLevel,
    includeContractUrl: includeContractUrl,
    profile: profile
  });
  markTimelineStep_('build_complete');
  if (profile && result) {
    result.cacheHit = false;
    result.profile = profileMarks.concat(result.profile || []);
  }
  if (!profile) {
    try { putTimelineCacheText_(cacheKey, JSON.stringify(result), 300); } catch (e2) {}
  }
  return result;
}

function isTimelineOptionEnabled_(value) {
  return value === true || value === 1 || value === '1' || value === 'true' || value === 'yes';
}

function getDefaultTimelineRange_() {
  var now = new Date();
  return {
    from: Utilities.formatDate(
      new Date(now.getTime() - TIMELINE_DEFAULT_LOOKBACK_DAYS_ * 86400000),
      'Asia/Seoul',
      'yyyy-MM-dd'
    ),
    to: Utilities.formatDate(
      new Date(now.getTime() + TIMELINE_DEFAULT_LOOKAHEAD_DAYS_ * 86400000),
      'Asia/Seoul',
      'yyyy-MM-dd'
    )
  };
}

function getInitialTimelineMobileRange_() {
  var now = new Date();
  return {
    from: Utilities.formatDate(
      new Date(now.getTime() - 2 * 86400000),
      'Asia/Seoul',
      'yyyy-MM-dd'
    ),
    to: Utilities.formatDate(
      new Date(now.getTime() + 10 * 86400000),
      'Asia/Seoul',
      'yyyy-MM-dd'
    )
  };
}

function buildTimelineData_(fromKey, toKey, options) {
  options = options || {};
  var profile = options.profile === true || options.profile === 1 ||
    options.profile === '1' || options.profile === 'true';
  var profileStart = Date.now();
  var profileMarks = [];
  function markTimelineBuildStep_(step, details) {
    if (!profile) return;
    var item = { step: step, ms: Date.now() - profileStart };
    if (details) {
      Object.keys(details).forEach(function(key) { item[key] = details[key]; });
    }
    profileMarks.push(item);
  }
  function finishTimelineBuild_(result) {
    if (profile && result) result.profile = profileMarks;
    return result;
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schedSheet   = ss.getSheetByName('스케줄상세');
  const contractSheet = ss.getSheetByName('계약마스터');
  markTimelineBuildStep_('sheets_opened');

  // 장비마스터: 장비명 → 재고수량
  var includeStock = options.includeStock === true || options.includeStock === 1 ||
    options.includeStock === '1' || options.includeStock === 'true';
  if (options.includeStock === undefined || options.includeStock === null || options.includeStock === '') {
    includeStock = !options.compact;
  }
  var stockMap = includeStock ? getTimelineStockMap_(ss) : {};
  markTimelineBuildStep_('stock_map', {
    enabled: includeStock,
    stockCount: Object.keys(stockMap || {}).length
  });

  if (!schedSheet || schedSheet.getLastRow() < 2) {
    return finishTimelineBuild_({ groups: [], items: [] });
  }

  var rangeStart = parseTimelineDateBoundary_(fromKey, false);
  var rangeEnd = parseTimelineDateBoundary_(toKey, true);
  var scheduleRows = readTimelineScheduleRows_(schedSheet, fromKey, toKey);
  markTimelineBuildStep_('schedule_rows', {
    rowCount: scheduleRows.length,
    totalRowCount: scheduleRows._totalRowCount || scheduleRows.length,
    cacheHit: scheduleRows._cacheHit === true
  });
  var rowIndicesBySet = {};
  scheduleRows.forEach(function(entry) {
    var row = entry.values;
    var tid = String(row[1] || '').trim();
    var setName = String(row[2] || '').trim();
    if (!tid || !setName) return;
    var key = tid + '|' + setName;
    if (!rowIndicesBySet[key]) rowIndicesBySet[key] = [];
    rowIndicesBySet[key].push(entry.rowNum);
  });
  markTimelineBuildStep_('row_indexed', { setCount: Object.keys(rowIndicesBySet).length });

  const seen = {};   // "거래ID|그룹명" → true
  const entries = [];

  // 행 처리 함수
  function processRow(entry, isSetPhase) {
    var row = entry.values;
    var rowNum = entry.rowNum;
    const 거래ID   = row[1];  // B
    const 세트명   = String(row[2] || '').trim();  // C
    const 장비명   = String(row[3] || '').trim();  // D
    const 수량     = Number(row[4]) || 1;  // E
    const 반출일   = row[5];  // F
    const 반출시간 = row[6];  // G
    const 반납일   = row[7];  // H
    const 반납시간 = row[8];  // I
    const 상태     = row[9] || '대기';  // J
    const 단가     = Number(row[11]) || 0;  // L

    if (!반출일 || !반납일) return;

    var groupName, isSingleItem;

    if (isSetPhase) {
      if (!세트명) return;  // Phase 1: 세트명 있는 행만
      groupName = 세트명;
      isSingleItem = false;
    } else {
      if (세트명) return;   // Phase 2: 세트명 없는 행만 (=사용자가 단독 추가한 장비)
      if (!장비명) return;
      groupName = 장비명;
      isSingleItem = true;
    }

    const key = 거래ID + '|' + groupName;
    if (seen[key]) return;  // 중복 방지
    seen[key] = true;

    var checkoutKey = normalizeTimelineDateKey_(반출일);
    var checkinKey = normalizeTimelineDateKey_(반납일);
    if (fromKey && checkinKey && checkinKey < fromKey) return;
    if (toKey && checkoutKey && checkoutKey > toKey) return;

    const startDT = parseDT(반출일, 반출시간);
    const endDT   = parseDT(반납일, 반납시간);
    if (!startDT || !endDT) return;

    if (rangeStart && endDT < rangeStart) return;
    if (rangeEnd && startDT > rangeEnd) return;

    // 같은 거래ID+세트명의 모든 행 인덱스 수집
    var rowIndices = [];
    if (!isSingleItem) {
      rowIndices = rowIndicesBySet[key] || [rowNum];
    } else {
      rowIndices = [rowNum];
    }

    var 반출시간Str = 반출시간 ? String(반출시간).trim() : '';
    var 반납시간Str = 반납시간 ? String(반납시간).trim() : '';
    if (반출시간Str && 반출시간Str.indexOf(':') < 0) 반출시간Str = '';
    if (반납시간Str && 반납시간Str.indexOf(':') < 0) 반납시간Str = '';

    entries.push({
      거래ID:    거래ID,
      groupName: groupName,
      custName:  거래ID || '',
      tel:       '',
      startDT:   startDT,
      endDT:     endDT,
      상태:      상태,
      수량:      수량,
      단가:      단가,
      rowIndices: rowIndices,
      반출:      fmtDT(반출일, 반출시간),
      반납:      fmtDT(반납일, 반납시간),
      isSingleItem: isSingleItem,
      반출시간:  반출시간Str,
      반납시간:  반납시간Str,
      장비명:    장비명,
      세트명원본: 세트명
    });
  }

  // Phase 1: 세트 행 먼저 (세트명 있는 행)
  scheduleRows.forEach(function(entry) { processRow(entry, true); });
  // Phase 2: 개별 장비 행 (세트명 없고 구성품 아닌 것만)
  scheduleRows.forEach(function(entry) { processRow(entry, false); });
  markTimelineBuildStep_('entries_built', { entryCount: entries.length });

  var timelineTradeIds = {};
  entries.forEach(function(e) {
    var tid = String(e.거래ID || '').trim();
    if (tid) timelineTradeIds[tid] = true;
  });
  var timelineTradeIdList = Object.keys(timelineTradeIds);
  var contractMap = getTimelineContractMapForIds_(contractSheet, timelineTradeIdList);
  markTimelineBuildStep_('contract_map', {
    tradeCount: timelineTradeIdList.length,
    totalContractRows: contractMap._totalContractRows || 0,
    cacheHit: contractMap._cacheHit === true
  });
  entries.forEach(function(e) {
    var tid = String(e.거래ID || '').trim();
    var cust = contractMap[tid] || {};
    e.custName = cust.name || e.거래ID || '';
    e.tel = cust.tel || '';
  });

  // 회차 계산: 현재 표시 범위 안에서 같은 예약자+그룹의 몇 번째 예약인지
  var 회차Map = {};
  entries.forEach(function(e) {
    var hkey = (e.custName || '') + '|' + e.groupName;
    if (!회차Map[hkey]) 회차Map[hkey] = 0;
    회차Map[hkey]++;
    e.회차 = 회차Map[hkey];
  });
  markTimelineBuildStep_('sequence_marked');

  // 그룹 및 아이템 생성
  const groupMap  = {};
  const groupList = [];
  const itemList  = [];
  var itemIdx = 0;
  var tradeExtras = {};
  if (options.includeContractUrl !== false) {
    try {
      tradeExtras = getTradeExtrasForIds_(timelineTradeIdList);
    } catch (e) {
      tradeExtras = {};
    }
  }
  markTimelineBuildStep_('trade_extras', { enabled: options.includeContractUrl !== false });

  entries.forEach(function(e) {
    // 그룹 등록
    if (!groupMap[e.groupName]) {
      groupMap[e.groupName] = 'g_' + groupList.length;
      groupList.push({ id: groupMap[e.groupName], content: e.groupName });
    }

    var statusClass = ['대기','반출중','반납완료','취소'].indexOf(e.상태) >= 0
      ? 'status-' + e.상태 : 'status-기타';
    var extra = options.includeContractUrl === false ? {} : (tradeExtras[String(e.거래ID || '').trim()] || {});

    // 수량 N은 표시 바 N개로 노출한다. 동기화 파서는 rowIndex로 다시 1행으로 접는다.
    var barCount = Math.max(1, Math.floor(Number(e.수량) || 1));

    for (var s = 0; s < barCount; s++) {
      itemList.push({
        id:        'item_' + itemIdx++,
        rowIndex:  e.rowIndices[0],
        rowIndices: e.rowIndices,
        group:     groupMap[e.groupName],
        content:   e.custName,
        start:     e.startDT.toISOString(),
        end:       e.endDT.toISOString(),
        className: statusClass,
        status:    e.상태,
        editable:  { updateTime: true, remove: false },
        custName:  e.custName,
        tel:       e.tel,
        거래ID:    e.거래ID,
        세트명:    e.groupName,
        장비명:    e.isSingleItem ? e.groupName : e.장비명,
        수량:      e.isSingleItem ? e.수량 : barCount + '세트',
        반출:      e.반출,
        반납:      e.반납,
        단가:      e.단가,
        반출시간:  e.반출시간 || '',
        반납시간:  e.반납시간 || '',
        회차:      e.회차 || 1,
        재고:      includeStock ? (stockMap[e.isSingleItem ? e.groupName : e.장비명] || 1) : 0,
        세트명원본: e.세트명원본 || e.groupName,
        contractUrl: extra.contractUrl || ''
      });
    }
  });
  markTimelineBuildStep_('items_built', { groupCount: groupList.length, itemCount: itemList.length });

  if (options.compact) {
    var compactOptions = { compactLevel: Number(options.compactLevel) || 1 };
    return finishTimelineBuild_({
      compact: true,
      compactLevel: compactOptions.compactLevel,
      groups: groupList.map(compactTimelineGroup_),
      items: itemList.map(function(item) { return compactTimelineItem_(item, compactOptions); })
    });
  }

  return finishTimelineBuild_({ groups: groupList, items: itemList });
}

function compactTimelineGroup_(group) {
  return {
    i: group.id,
    c: group.content
  };
}

function compactTimelineItem_(item, options) {
  options = options || {};
  var compactLevel = Number(options.compactLevel) || 1;
  var compact = {
    r: item.rowIndex,
    g: item.group,
    s: Date.parse(item.start),
    e: Date.parse(item.end),
    st: item.status,
    cn: item.custName,
    tid: item.거래ID,
    q: item.수량
  };

  if (compactLevel < 2) {
    compact.i = item.id;
    compact.set = item.세트명;
    compact.eq = item.장비명;
    compact.out = item.반출;
    compact.ret = item.반납;
  } else if (item.장비명 && item.장비명 !== item.세트명) {
    compact.eq = item.장비명;
  }

  if (item.rowIndices && item.rowIndices.length > 1) compact.rs = item.rowIndices;
  if (!compact.s) compact.s = item.start;
  if (!compact.e) compact.e = item.end;
  if (item.tel) compact.t = item.tel;
  if (item.단가) compact.p = item.단가;
  if (item.반출시간) compact.ot = item.반출시간;
  if (item.반납시간) compact.rt = item.반납시간;
  if (item.회차 && item.회차 !== 1) compact.n = item.회차;
  if (item.재고 && item.재고 !== 1) compact.stock = item.재고;
  if (item.세트명원본 && item.세트명원본 !== item.세트명) compact.orig = item.세트명원본;
  if (item.contractUrl) compact.u = item.contractUrl;

  return compact;
}

function getTimelineContractLink(tid) {
  tid = String(tid || '').trim();
  if (!tid) return { success: false, error: '거래ID 필수' };
  var extras = getTradeExtrasForIds_([tid]);
  var extra = extras[tid] || {};
  return {
    success: true,
    tradeId: tid,
    contractUrl: extra.contractUrl || ''
  };
}

function getTimelineStockMap_(ss) {
  return getDashboardCachedJson_("timeline_stock_map_v1", 300, function() {
    var stockMap = {};
    var equipSheet = ss.getSheetByName('장비마스터');
    if (!equipSheet || equipSheet.getLastRow() < 2) return stockMap;

    var lastCol = equipSheet.getLastColumn();
    var headers = equipSheet.getRange(1, 1, 1, lastCol).getValues()[0];
    var nameCol = headers.indexOf('장비명') + 1;
    var stockCol = headers.indexOf('재고수량') + 1;
    if (!nameCol || !stockCol) return stockMap;

    var readCols = Math.max(nameCol, stockCol);
    var rows = equipSheet.getRange(2, 1, equipSheet.getLastRow() - 1, readCols).getValues();
    rows.forEach(function(row) {
      var name = String(row[nameCol - 1] || '').trim();
      if (name) stockMap[name] = Number(row[stockCol - 1]) || 1;
    });
    return stockMap;
  });
}

function getTimelineContractMapForIds_(contractSheet, tradeIds) {
  var result = {};

  var wanted = {};
  (tradeIds || []).forEach(function(tid) {
    tid = String(tid || '').trim();
    if (tid) wanted[tid] = true;
  });
  if (!contractSheet || !tradeIds || tradeIds.length === 0 || Object.keys(wanted).length === 0) return result;

  var contacts = getTimelineContractContactsForCache_(contractSheet);
  var contactMap = contacts.map || {};
  Object.keys(wanted).forEach(function(tid) {
    var row = contactMap[tid];
    if (!row) return;
    result[tid] = {
      name: row.name || '',
      tel: row.tel || ''
    };
  });

  result._cacheHit = contacts._cacheHit === true;
  result._totalContractRows = contacts.totalRows || 0;
  return result;
}

function getTimelineContractContactsForCache_(contractSheet) {
  var empty = { map: {}, totalRows: 0, _cacheHit: false };
  if (!contractSheet || contractSheet.getLastRow() < 2) return empty;

  var rowCount = contractSheet.getLastRow() - 1;
  var cacheKey = TIMELINE_CACHE_PREFIX_ + 'contractContacts_v1_' +
    getTimelineCacheVersion_() + '_' + rowCount;
  var cached = getTimelineCacheText_(cacheKey);
  if (cached) {
    try {
      var cachedContacts = JSON.parse(cached);
      if (cachedContacts && cachedContacts.map) {
        cachedContacts._cacheHit = true;
        return cachedContacts;
      }
    } catch (e) {}
  }

  var rows = contractSheet.getRange(2, 1, rowCount, 3).getDisplayValues();
  var map = {};
  rows.forEach(function(row) {
    var tid = String(row[0] || '').trim();
    if (!tid) return;
    map[tid] = {
      name: String(row[1] || '').trim(),
      tel: String(row[2] || '').trim()
    };
  });

  var payload = { map: map, totalRows: rowCount };
  try { putTimelineCacheText_(cacheKey, JSON.stringify(payload), 300); } catch (e2) {}
  payload._cacheHit = false;
  return payload;
}

function readTimelineScheduleRows_(schedSheet, fromKey, toKey) {
  var lastRow = schedSheet.getLastRow();
  if (lastRow < 2) return [];

  var rows = getTimelineScheduleRowsForCache_(schedSheet, lastRow);
  var filtered = rows.filter(function(entry) {
    if (!fromKey && !toKey) return true;
    var row = entry.values;
    var checkoutKey = row[5] || normalizeTimelineDateKey_(row[5]);
    var checkinKey = row[7] || normalizeTimelineDateKey_(row[7]);
    if (fromKey && checkinKey && checkinKey < fromKey) return;
    if (toKey && checkoutKey && checkoutKey > toKey) return;
    return true;
  });
  filtered._cacheHit = rows._cacheHit === true;
  filtered._totalRowCount = rows.length;
  return filtered;
}

function getTimelineScheduleRowsForCache_(schedSheet, lastRow) {
  var cacheKey = TIMELINE_CACHE_PREFIX_ + 'scheduleRows_v2_' +
    getTimelineCacheVersion_() + '_' + lastRow;
  var cached = getTimelineCacheText_(cacheKey);
  if (cached) {
    try {
      var cachedRows = JSON.parse(cached);
      if (Array.isArray(cachedRows)) {
        cachedRows._cacheHit = true;
        return cachedRows;
      }
    } catch (e) {}
  }

  var values = schedSheet.getRange(2, 1, lastRow - 1, 12).getValues();
  var normalized = values.map(function(row, idx) {
    return {
      rowNum: 2 + idx,
      values: normalizeTimelineScheduleRow_(row)
    };
  });
  normalized._cacheHit = false;
  try { putTimelineCacheText_(cacheKey, JSON.stringify(normalized), 300); } catch (e2) {}
  return normalized;
}

function normalizeTimelineScheduleRow_(row) {
  var out = new Array(12);
  for (var i = 0; i < 12; i++) out[i] = row[i];
  out[0] = String(row[0] || '').trim();
  out[1] = String(row[1] || '').trim();
  out[2] = String(row[2] || '').trim();
  out[3] = String(row[3] || '').trim();
  out[4] = Number(row[4]) || 1;
  out[5] = normalizeTimelineDateKey_(row[5]);
  out[6] = normalizeTimelineTimeValue_(row[6]);
  out[7] = normalizeTimelineDateKey_(row[7]);
  out[8] = normalizeTimelineTimeValue_(row[8]);
  out[9] = String(row[9] || '대기').trim();
  out[10] = row[10] || '';
  out[11] = Number(row[11]) || 0;
  return out;
}

function normalizeTimelineTimeValue_(value) {
  if (!value) return '';
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, 'Asia/Seoul', 'HH:mm');
  }
  return String(value || '').trim();
}

function normalizeTimelineDateKey_(value) {
  if (!value) return '';
  if (Object.prototype.toString.call(value) === '[object Date]' && !isNaN(value.getTime())) {
    return value.getFullYear() + '-' + ('0' + (value.getMonth() + 1)).slice(-2) + '-' + ('0' + value.getDate()).slice(-2);
  }
  var s = String(value).trim();
  var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (!m) return '';
  return m[1] + '-' + ('0' + Number(m[2])).slice(-2) + '-' + ('0' + Number(m[3])).slice(-2);
}

function parseTimelineDateBoundary_(dateKey, isEnd) {
  if (!dateKey) return null;
  var m = String(dateKey).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return new Date(
    Number(m[1]),
    Number(m[2]) - 1,
    Number(m[3]),
    isEnd ? 23 : 0,
    isEnd ? 59 : 0,
    isEnd ? 59 : 0,
    isEnd ? 999 : 0
  );
}

function getTimelineCacheVersion_() {
  try {
    return villageScriptProperties_().getProperty(TIMELINE_CACHE_VERSION_PROP_) || '0';
  } catch (e) {
    return '0';
  }
}

function getTimelineCacheText_(cacheKey) {
  try {
    var cache = CacheService.getScriptCache();
    var metaKey = cacheKey + '__count';
    var count = Number(cache.get(metaKey));
    if (!count || count < 1 || count > TIMELINE_CACHE_MAX_CHUNKS_) return null;
    var keys = [];
    for (var i = 0; i < count; i++) keys.push(cacheKey + '__' + i);
    var chunks = cache.getAll(keys);
    var parts = [];
    for (var j = 0; j < keys.length; j++) {
      var part = chunks[keys[j]];
      if (part === undefined || part === null) return null;
      parts.push(part);
    }
    return parts.join('');
  } catch (e) {
    return null;
  }
}

function putTimelineCacheText_(cacheKey, text, seconds) {
  if (!text) return;
  var count = Math.ceil(text.length / TIMELINE_CACHE_CHUNK_SIZE_);
  if (count < 1 || count > TIMELINE_CACHE_MAX_CHUNKS_) return;
  try {
    var cache = CacheService.getScriptCache();
    var payload = {};
    payload[cacheKey + '__count'] = String(count);
    for (var i = 0; i < count; i++) {
      payload[cacheKey + '__' + i] = text.slice(
        i * TIMELINE_CACHE_CHUNK_SIZE_,
        (i + 1) * TIMELINE_CACHE_CHUNK_SIZE_
      );
    }
    cache.putAll(payload, seconds || 300);
  } catch (e) {}
}

function invalidateTimelineCache() {
  try {
    villageScriptProperties_().setProperty(TIMELINE_CACHE_VERSION_PROP_, String(Date.now()));
  } catch (e) {}
  if (typeof requestInventoryRiskScan_ === 'function') requestInventoryRiskScan_();
}

/**
 * 타임라인 드래그로 일정 변경 시 스케줄상세 시트 업데이트
 * rowIndex: 대표 행 번호, rowIndices: 같은 세트의 전체 행 (JSON string 가능)
 */
function updateScheduleTime(rowIndex, newStart, newEnd, rowIndices, expectedTradeId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('스케줄상세');
  if (!sheet) return { success: false, message: '스케줄상세 시트 없음' };

  var startDate = new Date(newStart);
  var endDate = new Date(newEnd);
  var startTime = ('0' + startDate.getHours()).slice(-2) + ':' + ('0' + startDate.getMinutes()).slice(-2);
  var endTime   = ('0' + endDate.getHours()).slice(-2) + ':' + ('0' + endDate.getMinutes()).slice(-2);

  // 같은 세트의 모든 행 업데이트
  var rows = [];
  if (rowIndices) {
    try { rows = JSON.parse(rowIndices); } catch(e) { rows = [rowIndex]; }
  } else {
    rows = [rowIndex];
  }
  rows = rows.map(Number).filter(function(r) { return r >= 2; });
  if (!rows.length) return { success: false, message: '변경할 스케줄 행 없음' };

  // 등록/합침/삭제가 중간에 행을 밀어넣거나 지우면 화면이 캡처한 행 번호는
  // 다른 거래를 가리킨다. 락 안에서 각 행의 거래ID(B열)를 재검증해
  // 남의 거래 날짜를 덮어쓰는 사고를 막는다.
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    try { lockAcquired = lock.tryLock(5000); } catch (lockErr) {}
    if (!lockAcquired) {
      return { success: false, error: '다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true };
    }

    expectedTradeId = String(expectedTradeId || '').trim();
    if (expectedTradeId) {
      for (var vi = 0; vi < rows.length; vi++) {
        var actualTid = String(sheet.getRange(rows[vi], 2).getDisplayValue() || '').trim();
        if (actualTid !== expectedTradeId) {
          return {
            success: false,
            error: '화면 정보가 오래되어 행이 어긋났습니다 (' + rows[vi] + '행: ' + (actualTid || '빈 행') + '). 새로고침 후 다시 시도하세요.',
            code: 'STALE_ROWS'
          };
        }
      }
    }

    // 등록부(F~I 텍스트 포맷 "yyyy-MM-dd" 문자열)와 동일하게 기록 —
    // Date 객체를 쓰면 표시 포맷이 달라져 displayValue 완전일치 기반 대시보드/검색 매칭에서 누락됨
    var startDateStr = Utilities.formatDate(startDate, 'Asia/Seoul', 'yyyy-MM-dd');
    var endDateStr = Utilities.formatDate(endDate, 'Asia/Seoul', 'yyyy-MM-dd');
    var billingMaster = ss.getSheetByName('계약마스터');
    if (billingMaster && billingMaster.getLastRow() >= 2) {
      var billingTargets = {};
      rows.forEach(function(r) { billingTargets[String(sheet.getRange(r, 2).getDisplayValue() || '').trim()] = true; });
      var billingRange = billingMaster.getRange(2, 1, billingMaster.getLastRow() - 1, 12);
      var billingDisplayRows = billingRange.getDisplayValues();
      billingRange.getValues().forEach(function(contractRow, index) {
        if (billingTargets[String(contractRow[0] || '').trim()] && String(contractRow[11] || '').indexOf('[승인회차') !== -1) {
          assertApprovedBillingDateChange_(contractRow, { startDate: startDateStr, startTime: startTime, endDate: endDateStr, endTime: endTime }, billingDisplayRows[index]);
        }
      });
    }
    rows.forEach(function(r) {
      sheet.getRange(r, 6).setNumberFormat("@").setValue(startDateStr); // F: 반출일
      sheet.getRange(r, 7).setNumberFormat("@").setValue(startTime);    // G: 반출시간
      sheet.getRange(r, 8).setNumberFormat("@").setValue(endDateStr);   // H: 반납일
      sheet.getRange(r, 9).setNumberFormat("@").setValue(endTime);      // I: 반납시간
    });

    var queuedContractRegens = [];
    try {
      queuedContractRegens = queueScheduleDetailContractRegensForRows_(sheet, rows);
    } catch (eRegen) {
      Logger.log("타임라인 일정 변경 → 계약서 재생성 예약 실패: " + eRegen.message);
    }
    supaMarkScheduleRowsDirty_(sheet, rows); // 스크립트 쓰기 — Supabase 동기화 표시
    // dashboard 캐시 즉시 무효화 → 다음 진입 시 fresh (드래그된 날짜 포함)
    try { invalidateDashboardCache([newStart, newEnd]); } catch (e) {}
    try { invalidateTimelineCache(); } catch (e2) {}

    return { success: true, contractRegenPending: true, contractRegenTradeIds: queuedContractRegens };
  } finally {
    if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 오늘 반출/반납 대시보드 데이터
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function getDashboardData(targetDate, skipCache, options) {
  var today = targetDate || Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
  options = options || {};
  // DB 투영은 품목 체크를 쓰지 않는다. 부분 결과는 일반 대시보드와 별도 캐시에 저장한다.
  var includeCheckoutState = options.includeCheckoutState !== false;
  // 성능 진단용 단계별 마크 (profile=1일 때만; 캐시에 저장되지 않음)
  var dashProfile = options.profile === true || options.profile === 1 ||
    options.profile === '1' || options.profile === 'true';
  var dashProfileStart = Date.now();
  var dashProfileMarks = [];
  function markDash_(step, details) {
    if (!dashProfile) return;
    var item = { step: step, ms: Date.now() - dashProfileStart };
    if (details) Object.keys(details).forEach(function(k) { item[k] = details[k]; });
    dashProfileMarks.push(item);
  }

  // 캐시 5분으로 확장. 등록/취소/일정변경 시 invalidateDashboardCache() 호출로 무효화.
  var cache = CacheService.getScriptCache();
  var cacheKey = 'dashboard_v7_' + today;
  var projectionCacheKey = 'dashboard_projection_v1_' + today;
  if (!skipCache) {
    var cachedResult = getDashboardCacheJson_(cache, cacheKey);
    if (!cachedResult && !includeCheckoutState) cachedResult = getDashboardCacheJson_(cache, projectionCacheKey);
    if (cachedResult) {
      if (!cachedResult.date) cachedResult.date = today;
      return finishDashboardCautions_(cachedResult, options);
    }
  }

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schedSheet   = ss.getSheetByName('스케줄상세');
  const contractSheet = ss.getSheetByName('계약마스터');

  // 장비명 → 카테고리 (장비마스터 C열=카테고리, D열=장비명) — 반납 분류용.
  // 장비마스터는 거의 안 바뀌는데 매 재구축마다 전체 스캔(~0.9s)이라 10분 캐시한다.
  var equipCat = {};
  var equipCatCache = CacheService.getScriptCache();
  var equipCatHit = null;
  try { equipCatHit = equipCatCache.get('dashEquipCat_v1'); } catch (ecReadErr) {}
  if (equipCatHit) {
    try { equipCat = JSON.parse(equipCatHit) || {}; } catch (ecParseErr) { equipCat = {}; }
  }
  if (!equipCatHit) {
    try {
      var masterSheet_ = ss.getSheetByName('장비마스터');
      if (masterSheet_ && masterSheet_.getLastRow() > 1) {
        var mRows_ = masterSheet_.getRange(2, 3, masterSheet_.getLastRow() - 1, 2).getValues(); // C, D
        for (var mci = 0; mci < mRows_.length; mci++) {
          var mcName = String(mRows_[mci][1] || '').trim();
          if (mcName) equipCat[mcName] = String(mRows_[mci][0] || '').trim();
        }
      }
      try { equipCatCache.put('dashEquipCat_v1', JSON.stringify(equipCat), 600); } catch (ecPutErr) {}
    } catch (mcErr) {}
  }

  if (!schedSheet || schedSheet.getLastRow() < 2) {
    return {
      date: today,
      checkout: [],
      checkin: [],
      activeCount: 0,
      paymentOptions: getTradePaymentOptions_(),
      proofTypeOptions: getTradeProofTypeOptions_(),
      issueStatusOptions: getTradeIssueStatusOptions_(),
      depositStatusOptions: getTradeDepositStatusOptions_(),
      billingCompanyOptions: getTradeBillingCompanyOptions_()
    };
  }

  markDash_('equip_categories');
  var schedLastRow = schedSheet.getLastRow();
  var todayRowSet = {};
  findDashboardRowsByValue_(schedSheet, 6, schedLastRow, today).forEach(function(row) { todayRowSet[row] = true; });
  findDashboardRowsByValue_(schedSheet, 8, schedLastRow, today).forEach(function(row) { todayRowSet[row] = true; });
  var todayRows = Object.keys(todayRowSet).map(function(row) { return Number(row); });
  todayRows.sort(function(a, b) { return a - b; });
  markDash_('today_rows', { rows: todayRows.length });

  var data = readDashboardScheduleRowsDisplay_(schedSheet, todayRows, 12);
  markDash_('rows_read');

  // 거래ID별 그룹핑
  var tradeGroups = {};

  data.forEach(function(row) {
    var 거래ID   = String(row[1] || '').trim();  // B
    var 세트명   = row[2];  // C
    var 장비명   = row[3];  // D
    var 수량     = row[4] || 1;  // E
    var 반출일str   = String(row[5] || '').trim();  // F (display value)
    var 반출시간str = String(row[6] || '').trim();  // G
    var 반납일str   = String(row[7] || '').trim();  // H
    var 반납시간str = String(row[8] || '').trim();  // I
    var 상태     = row[9] || '대기';  // J

    if (!장비명 || !반출일str || !반납일str || !거래ID) return;
    if (상태 === '취소') return;

    // 빠른 사전 필터: 오늘 반출/반납 행만 읽었으므로 여기서는 안전망으로만 한 번 더 확인
    var isCheckoutToday = (반출일str === today);
    var isCheckinToday = (반납일str === today);
    if (!isCheckoutToday && !isCheckinToday) return;

    if (!tradeGroups[거래ID]) {
      tradeGroups[거래ID] = {
        거래ID: 거래ID,
        반출일: 반출일str,
        반출시간: 반출시간str,
        반납일: 반납일str,
        반납시간: 반납시간str,
        상태: 상태,
        equipments: []
      };
    }

    var 스케줄ID = String(row[0] || '').trim();
    var setNameStr = String(세트명 || '').trim();
    var equipNameStr = String(장비명 || '').trim();
    var isHeader = setNameStr === '' || setNameStr === equipNameStr;  // 단품 또는 세트 대표행
    tradeGroups[거래ID].equipments.push({
      scheduleId: 스케줄ID,
      name: equipNameStr,
      qty: 수량,
      setName: setNameStr,
      isHeader: isHeader
    });
  });

  var checkoutList = [];
  var checkinList = [];
  var activeCount = 0;

  // 반출세팅 완료 플래그 일괄 조회 (ScriptProperties 1회 호출)
  var props = villageScriptProperties_().getProperties();
  markDash_('props');
  var dashboardTradeIds = Object.keys(tradeGroups);
  var contractMap = getDashboardContractMapForIds_(contractSheet, dashboardTradeIds);
  markDash_('contract_map', { trades: dashboardTradeIds.length });
  var tradeExtras = getTradeExtrasForIds_(dashboardTradeIds, props);
  markDash_('trade_extras');
  var equipmentChecks = getEquipmentCheckMapForIds_(dashboardTradeIds);
  markDash_('equipment_checks');
  // 품목 체크 정본: Supabase checkout_state (Script Properties 는 용량/정리로 자주 비어 있음)
  var checkoutStateMap = {};
  try {
    if (includeCheckoutState && typeof supaGetScheduleItemCheckoutStateMap_ === 'function') {
      var checkoutMapRes = supaGetScheduleItemCheckoutStateMap_(dashboardTradeIds);
      checkoutStateMap = (checkoutMapRes && checkoutMapRes.byScheduleId) || {};
    }
  } catch (checkoutMapErr) {
    checkoutStateMap = {};
  }
  markDash_('equipment_checkout_states', { keys: Object.keys(checkoutStateMap).length });

  dashboardTradeIds.forEach(function(tid) {
    var g = tradeGroups[tid];
    var cust = contractMap[tid] || {};
    var extra = tradeExtras[tid] || {};

    // 세트(구성품 있는 것) 식별 — 대표행 표시에 'SET' 라벨 붙이기 위함
    var setsWithComponents = {};
    g.equipments.forEach(function(eq) {
      if (!eq.isHeader && eq.setName) setsWithComponents[eq.setName] = true;
    });

    var checkInfo = getEquipmentCheckForTrade_(equipmentChecks, tid);

    // 모든 행 표시 (세트 대표 + 구성품 + 단품). 각 행에 체크 상태 + isSet 라벨 부여.
    var contractStatusForTrade = String(cust.contractStatus || '').trim();
    var setupDoneForTrade = props['setupDone_' + tid] === '1' ||
      contractStatusForTrade === '반출' || contractStatusForTrade === '반출중' ||
      contractStatusForTrade === '반납완료';
    var displayEquip = g.equipments.map(function(eq) {
      var checkoutChecked = String(checkoutStateMap[eq.scheduleId] || '') === 'taken'
        || props['itemCheck_' + eq.scheduleId + '_checkout'] === '1';
      return {
        scheduleId: eq.scheduleId,
        name: eq.name,
        qty: eq.qty,
        setName: eq.setName,
        isHeader: eq.isHeader,                                       // 단품 또는 세트 대표행
        isSet: eq.isHeader && !!setsWithComponents[eq.name],          // 세트 대표(구성품 있음)
        isComponent: !!eq.setName && !eq.isHeader,                    // 세트 구성품
        category: equipCat[eq.name] || '',                           // 장비마스터 카테고리(반납 분류용)
        checkedCheckout: checkoutChecked,
        checkedCheckin: getDashboardCheckinItemDefault_(
          props, eq.scheduleId, checkoutChecked, setupDoneForTrade,
          tid, eq.qty, eq.name, eq.setName, eq.isHeader
        )
      };
    });

    var isContractReturned = contractStatusForTrade === '반납완료';
    var setupDone = setupDoneForTrade;
    var returnDone = props['returnDone_' + tid] === '1' || isContractReturned;
    var setupDoneAt = props['setupDoneAt_' + tid] || '';
    var returnDoneAt = props['returnDoneAt_' + tid] || '';

    var item = {
      tradeId: tid,
      name: cust.name || tid,
      tel: cust.tel || '',
      company: cust.company || '',
      discountType: cust.discountType || '',
      status: g.상태,
      contractStatus: cust.contractStatus || '',
      setupDone: setupDone,
      returnDone: returnDone,
      setupDoneAt: setupDoneAt,
      returnDoneAt: returnDoneAt,
      contractUrl: extra.contractUrl || '',
      contractRegenPending: !!extra.contractRegenPending,
      paymentMethod: extra.paymentMethod || '',
      paymentSource: extra.paymentSource || '',
      paymentWarning: extra.paymentWarning || '',
      depositStatus: extra.depositStatus || '',
      proofType: extra.proofType || '',
      issueStatus: extra.issueStatus || '',
      billingCompany: extra.billingCompany || '',
      actualAmount: typeof extra.actualAmount === 'number' ? extra.actualAmount : null,
      issueNote: extra.issueNote || '',
      returnStatus: checkInfo.returnStatus || '',
      returnMemo: checkInfo.returnMemo || '',
      equipmentCheckRow: checkInfo.row || 0,
      cardCautions: [],
      cardCautionsHiddenCount: 0,
      cardCautionsTotalMatched: 0,
      riskWarnings: [],
      equipments: displayEquip
    };

    // 오늘 반출
    if (g.반출일 === today) {
      item.time = g.반출시간 || '시간 미정';
      item.sortTime = normalizeDashboardTimeKey_(g.반출시간);
      item.returnDate = g.반납일 + (g.반납시간 ? ' ' + g.반납시간 : '');
      item._type = 'checkout';
      checkoutList.push(item);
    }

    // 오늘 반납
    if (g.반납일 === today) {
      var checkinItem = JSON.parse(JSON.stringify(item));
      checkinItem.time = g.반납시간 || '시간 미정';
      checkinItem.sortTime = normalizeDashboardTimeKey_(g.반납시간);
      checkinItem.checkoutDate = g.반출일 + (g.반출시간 ? ' ' + g.반출시간 : '');
      checkinItem._type = 'checkin';
      checkinList.push(checkinItem);
    }

    // 현재 대여중 (반출일 <= 오늘 <= 반납일, 취소 아님)
    if (g.반출일 <= today && g.반납일 >= today && g.상태 !== '반납완료' && !isContractReturned) {
      activeCount++;
    }
  });

  markDash_('groups_built');
  // 시간순 정렬
  checkoutList.sort(compareDashboardItemsByTime_);
  checkinList.sort(compareDashboardItemsByTime_);
  // Core cache is also consumed by warming and durable DB projection.
  // Display-only HTTP belongs to the requested staff response, not the core build.

  var result = {
    date: today,
    checkout: checkoutList,
    checkin: checkinList,
    activeCount: activeCount,
    paymentOptions: getTradePaymentOptions_(),
    proofTypeOptions: getTradeProofTypeOptions_(),
    issueStatusOptions: getTradeIssueStatusOptions_(),
    depositStatusOptions: getTradeDepositStatusOptions_(),
    billingCompanyOptions: getTradeBillingCompanyOptions_()
  };
  markDash_('options_built');
  if (dashProfile) {
    // 프로파일 응답은 캐시에 저장하지 않는다(진단용 필드 오염 방지)
    finishDashboardCautions_(result, options);
    markDash_('cautions');
    result.profile = dashProfileMarks;
    return result;
  }
  // 등록/취소/일정변경 시 invalidateDashboardCache로 무효화되므로, 날짜 이동 체감을 위해 15분 유지.
  putDashboardCacheJson_(cache, includeCheckoutState ? cacheKey : projectionCacheKey, result, 900);
  return finishDashboardCautions_(result, options);
}

function finishDashboardCautions_(result, options) {
  if (!options || options.includeCautions !== false) {
    attachDashboardCardCautions_(result.checkout || [], result.checkin || []);
  }
  return result;
}

function getDashboardCacheJson_(cache, cacheKey) {
  try {
    var metaKey = cacheKey + '__count';
    var count = Number(cache.get(metaKey));
    if (count && count > 0 && count <= DASHBOARD_CACHE_MAX_CHUNKS_) {
      var keys = [];
      for (var i = 0; i < count; i++) keys.push(cacheKey + '__' + i);
      var chunks = cache.getAll(keys);
      var parts = [];
      for (var j = 0; j < keys.length; j++) {
        var part = chunks[keys[j]];
        if (part === undefined || part === null) return null;
        parts.push(part);
      }
      return JSON.parse(parts.join(''));
    }

    var cached = cache.get(cacheKey);
    return cached ? JSON.parse(cached) : null;
  } catch (e) {
    return null;
  }
}

function putDashboardCacheJson_(cache, cacheKey, value, seconds) {
  try {
    var text = JSON.stringify(value);
    if (text.length < DASHBOARD_CACHE_CHUNK_SIZE_) {
      cache.put(cacheKey, text, seconds || 900);
      // 새 단일 값을 저장한 뒤 옛 청크 형식을 제거한다. 실패한 쓰기는 기존 값을 보존한다.
      var obsoleteChunks = [cacheKey + '__count'];
      for (var oldChunk = 0; oldChunk < DASHBOARD_CACHE_MAX_CHUNKS_; oldChunk++) obsoleteChunks.push(cacheKey + '__' + oldChunk);
      cache.removeAll(obsoleteChunks);
      return;
    }

    var count = Math.ceil(text.length / DASHBOARD_CACHE_CHUNK_SIZE_);
    if (count < 1 || count > DASHBOARD_CACHE_MAX_CHUNKS_) return;
    var payload = {};
    payload[cacheKey + '__count'] = String(count);
    for (var i = 0; i < count; i++) {
      payload[cacheKey + '__' + i] = text.slice(
        i * DASHBOARD_CACHE_CHUNK_SIZE_,
        (i + 1) * DASHBOARD_CACHE_CHUNK_SIZE_
      );
    }
    cache.putAll(payload, seconds || 900);
    // 청크 저장 후 옛 단일 값을 제거해 manifest 퇴거 시 오래된 값으로 돌아가지 않게 한다.
    cache.remove(cacheKey);
  } catch (e) {}
}

function removeDashboardCacheJson_(cache, cacheKey) {
  try {
    var keys = [cacheKey, cacheKey + '__count'];
    for (var i = 0; i < DASHBOARD_CACHE_MAX_CHUNKS_; i++) keys.push(cacheKey + '__' + i);
    cache.removeAll(keys);
  } catch (e) {
    try { cache.remove(cacheKey); } catch (e2) {}
  }
}

function getDashboardSearchData(query, options) {
  query = String(query || '').trim();
  options = options || {};
  var limit = Number(options.limit) || 80;
  if (limit < 1) limit = 80;
  if (limit > 150) limit = 150;
  var profile = options.profile === true || options.profile === 1 || options.profile === '1' || options.profile === 'true';
  var summaryOnly = options.summary === true || options.summary === 1 || options.summary === '1' || options.summary === 'true';
  var detailGroup = String(options.detailGroup || '').trim();
  var profileStart = Date.now();
  var profileMarks = [];
  function markProfile_(step) {
    if (profile) profileMarks.push({ step: step, ms: Date.now() - profileStart });
  }
  function attachProfile_(result) {
    if (profile) {
      markProfile_('return');
      result.profile = profileMarks;
    }
    return result;
  }

  var terms = normalizeDashboardSearchText_(query).split(' ').filter(Boolean);
  if (!terms.length) {
    return attachProfile_({
      query: query,
      checkout: [],
      checkin: [],
      total: 0,
      limit: limit,
      paymentOptions: getTradePaymentOptions_(),
      proofTypeOptions: getTradeProofTypeOptions_(),
      issueStatusOptions: getTradeIssueStatusOptions_(),
      depositStatusOptions: getTradeDepositStatusOptions_(),
      billingCompanyOptions: getTradeBillingCompanyOptions_()
    });
  }
  markProfile_('terms');

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedSheet = ss.getSheetByName('스케줄상세');
  var contractSheet = ss.getSheetByName('계약마스터');
  if (!schedSheet || schedSheet.getLastRow() < 2) {
    return attachProfile_({ query: query, checkout: [], checkin: [], total: 0, limit: limit });
  }
  markProfile_('sheets');

  var searchIndex = getDashboardSearchIndex_(ss, schedSheet, contractSheet);
  var entries = (searchIndex && searchIndex.entries) || [];
  markProfile_('search_index');

  var candidates = [];
  entries.forEach(function(entry) {
    var haystack = String(entry.x || entry.searchText || '');
    if (!terms.every(function(term) { return haystack.indexOf(term) >= 0; })) return;
    var searchScore = getDashboardSearchCandidateScore_(entry, terms);
    candidates.push({
      type: 'checkout',
      entry: entry,
      sortDate: normalizeDashboardSearchDateKey_(entry.od),
      sortTime: normalizeDashboardTimeKey_(entry.ot),
      searchScore: searchScore
    });
    candidates.push({
      type: 'checkin',
      entry: entry,
      sortDate: normalizeDashboardSearchDateKey_(entry.rd),
      sortTime: normalizeDashboardTimeKey_(entry.rt),
      searchScore: searchScore
    });
  });
  candidates.sort(function(a, b) {
    var scoreCmp = (a.searchScore || 0) - (b.searchScore || 0);
    if (scoreCmp) return scoreCmp;
    return compareDashboardSearchCandidates_(a, b);
  });
  markProfile_('match');

  var visible = candidates.length > limit ? candidates.slice(0, limit) : candidates;
  var detailVisible = visible;
  if (!summaryOnly && detailGroup) {
    detailVisible = visible.filter(function(candidate) {
      return getDashboardSearchCandidateGroupLabel_(candidate) === detailGroup;
    });
    markProfile_('detail_group_filter');
  }
  if (summaryOnly) {
    var summaryCheckout = [];
    var summaryCheckin = [];
    visible.forEach(function(candidate) {
      var summaryItem = buildDashboardSearchSummaryItem_(candidate);
      if (candidate.type === 'checkout') summaryCheckout.push(summaryItem);
      else summaryCheckin.push(summaryItem);
    });
    var summaryResult = {
      query: query,
      checkout: summaryCheckout,
      checkin: summaryCheckin,
      total: candidates.length,
      returned: visible.length,
      limit: limit,
      summaryMode: true
    };
    return attachProfile_(summaryResult);
  }

  var props = villageScriptProperties_().getProperties();
  var includeSearchCautions = options.includeCautions === true ||
    options.includeCautions === 1 ||
    options.includeCautions === '1' ||
    options.includeCautions === 'true';
  markProfile_('options');

  var visibleTradeIds = [];
  var visibleSeen = {};
  detailVisible.forEach(function(candidate) {
    var tid = String((candidate.entry && candidate.entry.tid) || '').trim();
    if (tid && !visibleSeen[tid]) {
      visibleSeen[tid] = true;
      visibleTradeIds.push(tid);
    }
  });
  var visibleRowsByTid = {};
  detailVisible.forEach(function(candidate) {
    var entry = candidate.entry || {};
    var tid = String(entry.tid || '').trim();
    var rows = Array.isArray(entry.rs) ? entry.rs : [];
    if (tid && rows.length) {
      if (!visibleRowsByTid[tid]) visibleRowsByTid[tid] = [];
      visibleRowsByTid[tid] = visibleRowsByTid[tid].concat(rows);
    }
  });
  var visibleGroups = getDashboardSearchGroupsForIds_(schedSheet, visibleTradeIds, visibleRowsByTid);
  markProfile_('visible_groups');
  var visibleContracts = getDashboardContractMapForIds_(contractSheet, visibleTradeIds);
  markProfile_('visible_contracts');
  var visibleExtras = getTradeExtrasForIds_(visibleTradeIds, props);
  markProfile_('visible_extras');
  var visibleEquipmentChecks = getEquipmentCheckMapForIds_(visibleTradeIds);
  markProfile_('visible_details');
  var visibleCheckoutStateMap = {};
  try {
    if (typeof supaGetScheduleItemCheckoutStateMap_ === 'function') {
      var visibleCheckoutMapRes = supaGetScheduleItemCheckoutStateMap_(visibleTradeIds);
      visibleCheckoutStateMap = (visibleCheckoutMapRes && visibleCheckoutMapRes.byScheduleId) || {};
    }
  } catch (visibleCheckoutMapErr) {
    visibleCheckoutStateMap = {};
  }
  markProfile_('visible_checkout_states');

  var builtByTid = {};
  var checkoutList = [];
  var checkinList = [];

  detailVisible.forEach(function(candidate) {
    var entry = candidate.entry || {};
    var tid = entry.tid || '';
    var g = visibleGroups[tid] || {
      거래ID: tid,
      반출일: entry.od || '',
      반출시간: entry.ot || '',
      반납일: entry.rd || '',
      반납시간: entry.rt || '',
      상태: '',
      equipments: []
    };
    if (!builtByTid[tid]) {
      builtByTid[tid] = buildDashboardSearchItem_(
        tid,
        g,
        visibleContracts[tid] || {},
        visibleExtras[tid] || {},
        getEquipmentCheckForTrade_(visibleEquipmentChecks, tid),
        props,
        { checkoutStateMap: visibleCheckoutStateMap }
      );
    }

    var item = cloneDashboardItem_(builtByTid[tid]);
    if (candidate.type === 'checkout') {
      item.time = g.반출시간 || '시간 미정';
      item.sortTime = normalizeDashboardTimeKey_(g.반출시간);
      item.sortDate = normalizeDashboardSearchDateKey_(g.반출일);
      item.returnDate = g.반납일 + (g.반납시간 ? ' ' + g.반납시간 : '');
      item.searchDate = g.반출일;
      item.searchPhaseLabel = '반출';
      item.searchGroupLabel = formatDashboardSearchGroupLabel_(g.반출일, '반출');
      item._type = 'checkout';
      checkoutList.push(item);
    } else {
      item.time = g.반납시간 || '시간 미정';
      item.sortTime = normalizeDashboardTimeKey_(g.반납시간);
      item.sortDate = normalizeDashboardSearchDateKey_(g.반납일);
      item.checkoutDate = g.반출일 + (g.반출시간 ? ' ' + g.반출시간 : '');
      item.searchDate = g.반납일;
      item.searchPhaseLabel = '반납';
      item.searchGroupLabel = formatDashboardSearchGroupLabel_(g.반납일, '반납');
      item._type = 'checkin';
      checkinList.push(item);
    }
  });
  markProfile_('build_items');

  checkoutList.sort(compareDashboardSearchItems_);
  checkinList.sort(compareDashboardSearchItems_);
  var all = checkoutList.concat(checkinList).sort(compareDashboardSearchItems_);

  var result = {
    query: query,
    checkout: all.filter(function(item) { return item._type === 'checkout'; }),
    checkin: all.filter(function(item) { return item._type === 'checkin'; }),
    total: candidates.length,
    returned: detailGroup ? visible.length : all.length,
    limit: limit,
    detailGroup: detailGroup,
    partialDetailMode: !!detailGroup,
    paymentOptions: getTradePaymentOptions_(),
    proofTypeOptions: getTradeProofTypeOptions_(),
    issueStatusOptions: getTradeIssueStatusOptions_(),
    depositStatusOptions: getTradeDepositStatusOptions_(),
    billingCompanyOptions: getTradeBillingCompanyOptions_()
  };
  if (includeSearchCautions) attachDashboardCardCautions_(result.checkout, result.checkin);
  return attachProfile_(result);
}

function getDashboardSearchCandidateGroupLabel_(candidate) {
  candidate = candidate || {};
  var entry = candidate.entry || {};
  var isCheckout = candidate.type === 'checkout';
  return formatDashboardSearchGroupLabel_(
    isCheckout ? entry.od : entry.rd,
    isCheckout ? '반출' : '반납'
  );
}

function buildDashboardSearchSummaryItem_(candidate) {
  candidate = candidate || {};
  var entry = candidate.entry || {};
  var isCheckout = candidate.type === 'checkout';
  var dateValue = isCheckout ? entry.od : entry.rd;
  var timeValue = isCheckout ? entry.ot : entry.rt;
  var otherDate = isCheckout ? entry.rd : entry.od;
  var otherTime = isCheckout ? entry.rt : entry.ot;
  var item = {
    tradeId: entry.tid || '',
    name: entry.n || entry.tid || '',
    tel: entry.tel || '',
    company: entry.co || '',
    status: entry.st || '',
    contractStatus: entry.cs || '',
    time: timeValue || '시간 미정',
    sortTime: normalizeDashboardTimeKey_(timeValue),
    sortDate: normalizeDashboardSearchDateKey_(dateValue),
    searchDate: dateValue || '',
    searchPhaseLabel: isCheckout ? '반출' : '반납',
    searchGroupLabel: formatDashboardSearchGroupLabel_(dateValue, isCheckout ? '반출' : '반납'),
    _type: isCheckout ? 'checkout' : 'checkin',
    equipments: expandDashboardSearchSummaryEquipments_(entry.eq)
  };
  if (isCheckout) item.returnDate = otherDate + (otherTime ? ' ' + otherTime : '');
  else item.checkoutDate = otherDate + (otherTime ? ' ' + otherTime : '');
  return item;
}

function buildDashboardSearchSummaryEquipments_(equipments) {
  var setsWithComponents = {};
  (equipments || []).forEach(function(eq) {
    if (eq && !eq.isHeader && eq.setName) setsWithComponents[eq.setName] = true;
  });
  return (equipments || []).filter(function(eq) {
    return eq && eq.isHeader;
  }).slice(0, 30).map(function(eq) {
    return [
      eq.scheduleId || '',
      eq.name || '',
      eq.qty || 1,
      eq.setName || '',
      setsWithComponents[eq.name] ? 1 : 0
    ];
  });
}

function getDashboardSearchEntryEquipmentText_(entry) {
  var parts = [];
  (entry && entry.eq || []).forEach(function(item) {
    if (Array.isArray(item)) {
      parts.push(item[1], item[3]);
    } else if (item) {
      parts.push(item.name, item.setName);
    }
  });
  return compactDashboardSearchTextParts_(parts);
}

function expandDashboardSearchSummaryEquipments_(items) {
  return (items || []).map(function(item) {
    if (Array.isArray(item)) {
      return {
        scheduleId: item[0] || '',
        name: item[1] || '',
        qty: item[2] || 1,
        setName: item[3] || '',
        isHeader: true,
        isSet: item[4] === 1 || item[4] === true,
        isComponent: false
      };
    }
    return item || {};
  });
}

var DASHBOARD_SEARCH_CLIENT_INDEX_COLUMNS_ = ['tid', 'n', 'tel', 'co', 'cs', 'st', 'od', 'ot', 'rd', 'rt', 'eq', 'x'];
var DASHBOARD_SEARCH_CLIENT_INDEX_TEXT_COLUMN_ = 'x';

function getDashboardSearchClientIndexTextColumnIndex_() {
  for (var i = 0; i < DASHBOARD_SEARCH_CLIENT_INDEX_COLUMNS_.length; i++) {
    if (DASHBOARD_SEARCH_CLIENT_INDEX_COLUMNS_[i] === DASHBOARD_SEARCH_CLIENT_INDEX_TEXT_COLUMN_) return i;
  }
  return -1;
}

function packDashboardSearchClientEntry_(entry, tokenState) {
  entry = entry || {};
  var textIndex = getDashboardSearchClientIndexTextColumnIndex_();
  var row = DASHBOARD_SEARCH_CLIENT_INDEX_COLUMNS_.map(function(key) {
    return entry[key] || '';
  });
  if (tokenState && textIndex >= 0) {
    row[textIndex] = packDashboardSearchClientText_(row[textIndex], tokenState);
  }
  return row;
}

function packDashboardSearchClientText_(text, tokenState) {
  tokenState = tokenState || {};
  tokenState.lookup = tokenState.lookup || {};
  tokenState.tokens = tokenState.tokens || [];
  return String(text || '').split(' ').filter(Boolean).map(function(token) {
    if (!Object.prototype.hasOwnProperty.call(tokenState.lookup, token)) {
      tokenState.lookup[token] = tokenState.tokens.length;
      tokenState.tokens.push(token);
    }
    return tokenState.lookup[token];
  });
}

function getDashboardSearchClientIndex_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedSheet = ss.getSheetByName('스케줄상세');
  var contractSheet = ss.getSheetByName('계약마스터');
  if (!schedSheet || schedSheet.getLastRow() < 2) {
    return { success: true, builtAt: '', packed: true, columns: DASHBOARD_SEARCH_CLIENT_INDEX_COLUMNS_, entries: [] };
  }
  var index = getDashboardSearchIndex_(ss, schedSheet, contractSheet);
  var tokenState = { lookup: {}, tokens: [] };
  return {
    success: true,
    builtAt: index.builtAt || '',
    cacheVersion: getDashboardSearchCacheVersion_(),
    lastRow: schedSheet.getLastRow(),
    packed: true,
    tokenized: true,
    columns: DASHBOARD_SEARCH_CLIENT_INDEX_COLUMNS_,
    textColumn: DASHBOARD_SEARCH_CLIENT_INDEX_TEXT_COLUMN_,
    tokens: tokenState.tokens,
    entries: (index.entries || []).map(function(entry) {
      return packDashboardSearchClientEntry_(entry, tokenState);
    })
  };
}

function getDashboardSearchIndex_(ss, schedSheet, contractSheet) {
  var cache = CacheService.getScriptCache();
  var cacheKey = 'dashboard_search_index_v10_' + getTimelineCacheVersion_() + '_' +
    getDashboardSearchCacheVersion_() + '_' + schedSheet.getLastRow();
  var cached = getDashboardCacheJson_(cache, cacheKey);
  if (cached && Array.isArray(cached.entries)) return cached;

  var data = schedSheet.getRange(2, 1, schedSheet.getLastRow() - 1, 12).getDisplayValues();
  var tradeGroups = {};
  data.forEach(function(row, idx) {
    var tradeId = String(row[1] || '').trim();
    var setName = String(row[2] || '').trim();
    var equipName = String(row[3] || '').trim();
    var status = String(row[9] || '대기').trim();
    if (!tradeId || !equipName || status === '취소') return;

    if (!tradeGroups[tradeId]) {
      tradeGroups[tradeId] = {
        거래ID: tradeId,
        반출일: String(row[5] || '').trim(),
        반출시간: String(row[6] || '').trim(),
        반납일: String(row[7] || '').trim(),
        반납시간: String(row[8] || '').trim(),
        상태: status,
        rowNums: [],
        equipments: []
      };
    }

    tradeGroups[tradeId].rowNums.push(idx + 2);
    var isHeader = setName === '' || setName === equipName;
    tradeGroups[tradeId].equipments.push({
      scheduleId: String(row[0] || '').trim(),
      name: equipName,
      qty: row[4] || 1,
      setName: setName,
      isHeader: isHeader
    });
  });

  var tradeIds = Object.keys(tradeGroups);
  var contractMap = getDashboardContractMapForIds_(contractSheet, tradeIds);
  var props = villageScriptProperties_().getProperties();
  var tradeExtras = getTradeExtrasForIds_(tradeIds, props);
  var equipmentChecks = getEquipmentCheckMapForIds_(tradeIds);
  var entries = tradeIds.map(function(tid) {
    var group = tradeGroups[tid];
    var cust = contractMap[tid] || {};
    var extra = tradeExtras[tid] || {};
    var checkInfo = getEquipmentCheckForTrade_(equipmentChecks, tid);
    return {
      tid: tid,
      n: cust.name || '',
      tel: cust.tel || '',
      co: cust.company || '',
      cs: cust.contractStatus || '',
      st: group.상태 || '',
      od: group.반출일 || '',
      ot: group.반출시간 || '',
      rd: group.반납일 || '',
      rt: group.반납시간 || '',
      eq: buildDashboardSearchSummaryEquipments_(group.equipments),
      rs: group.rowNums || [],
      x: buildDashboardSearchText_(group, cust, extra, checkInfo)
    };
  });

  var index = {
    builtAt: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss'),
    entries: entries
  };
  putDashboardCacheJson_(cache, cacheKey, index, 300);
  return index;
}

function getDashboardSearchGroupsForIds_(schedSheet, tradeIds, rowsByTid) {
  var groups = {};
  var wanted = {};
  (tradeIds || []).forEach(function(tid) {
    tid = String(tid || '').trim();
    if (tid) wanted[tid] = true;
  });
  if (!schedSheet || schedSheet.getLastRow() < 2 || Object.keys(wanted).length === 0) return groups;

  var rowNums = [];
  var seenRows = {};
  var hasRowsForAll = !!rowsByTid;
  Object.keys(wanted).forEach(function(tid) {
    var rows = rowsByTid && rowsByTid[tid];
    if (!rows || !rows.length) {
      hasRowsForAll = false;
      return;
    }
    rows.forEach(function(rowNum) {
      rowNum = Number(rowNum);
      if (rowNum >= 2 && !seenRows[rowNum]) {
        seenRows[rowNum] = true;
        rowNums.push(rowNum);
      }
    });
  });
  rowNums.sort(function(a, b) { return a - b; });

  var data = hasRowsForAll && rowNums.length
    ? readDashboardScheduleRowsDisplay_(schedSheet, rowNums, 12)
    : schedSheet.getRange(2, 1, schedSheet.getLastRow() - 1, 12).getDisplayValues();
  data.forEach(function(row) {
    var tradeId = String(row[1] || '').trim();
    if (!wanted[tradeId]) return;
    var setName = String(row[2] || '').trim();
    var equipName = String(row[3] || '').trim();
    var status = String(row[9] || '대기').trim();
    if (!tradeId || !equipName || status === '취소') return;

    if (!groups[tradeId]) {
      groups[tradeId] = {
        거래ID: tradeId,
        반출일: String(row[5] || '').trim(),
        반출시간: String(row[6] || '').trim(),
        반납일: String(row[7] || '').trim(),
        반납시간: String(row[8] || '').trim(),
        상태: status,
        equipments: []
      };
    }

    var isHeader = setName === '' || setName === equipName;
    groups[tradeId].equipments.push({
      scheduleId: String(row[0] || '').trim(),
      name: equipName,
      qty: row[4] || 1,
      setName: setName,
      isHeader: isHeader
    });
  });
  return groups;
}

/** 반출완료 단건 처리에서 스케줄상세 전체 A:L을 읽지 않도록 거래ID(B열) 행만 찾는다. */
function getDashboardRowsByTradeId_(schedSheet, tid) {
  tid = String(tid || '').trim();
  var rowsByTid = {};
  rowsByTid[tid] = [];
  if (!schedSheet || !tid || schedSheet.getLastRow() < 2) return rowsByTid;
  var matches = schedSheet
    .getRange(2, 2, schedSheet.getLastRow() - 1, 1)
    .createTextFinder(tid)
    .matchEntireCell(true)
    .findAll();
  rowsByTid[tid] = matches.map(function(range) { return range.getRow(); });
  return rowsByTid;
}

function compareDashboardSearchCandidates_(a, b) {
  var dateCmp = String(a.sortDate || '').localeCompare(String(b.sortDate || ''));
  if (dateCmp) return dateCmp;
  var timeCmp = String(a.sortTime || '').localeCompare(String(b.sortTime || ''));
  if (timeCmp) return timeCmp;
  var at = String((a.entry && a.entry.tid) || '');
  var bt = String((b.entry && b.entry.tid) || '');
  var nameCmp = at.localeCompare(bt);
  if (nameCmp) return nameCmp;
  return String(a.type || '').localeCompare(String(b.type || ''));
}

function getDashboardSearchCandidateScore_(entry, terms) {
  entry = entry || {};
  terms = terms || [];
  var name = normalizeDashboardSearchText_(entry.n || '');
  var tradeId = normalizeDashboardSearchText_(entry.tid || '');
  var tel = normalizeDashboardSearchText_(entry.tel || '');
  var company = normalizeDashboardSearchText_(entry.co || '');
  var equipmentText = getDashboardSearchEntryEquipmentText_(entry);
  var haystack = String(entry.x || entry.searchText || '');
  var score = 0;
  terms.forEach(function(term) {
    if (!term) return;
    if (name === term) score += 0;
    else if (name.indexOf(term) === 0) score += 1;
    else if (name.indexOf(term) >= 0) score += 2;
    else if (tradeId.indexOf(term) >= 0 || tel.indexOf(term) >= 0 || company.indexOf(term) >= 0) score += 3;
    else if (equipmentText.indexOf(term) >= 0) score += 5;
    else if (haystack.indexOf(term) >= 0) score += 8;
    else score += 20;
  });
  return score;
}

function getDashboardSearchCacheVersion_() {
  try {
    return villageScriptProperties_().getProperty(DASHBOARD_SEARCH_CACHE_VERSION_PROP_) || '0';
  } catch (e) {
    return '0';
  }
}

function touchDashboardSearchCacheVersion_() {
  try {
    villageScriptProperties_().setProperty(DASHBOARD_SEARCH_CACHE_VERSION_PROP_, String(Date.now()));
  } catch (e) {}
}

function buildDashboardSearchItem_(tid, g, cust, extra, checkInfo, props, options) {
  options = options || {};
  var setsWithComponents = {};
  g.equipments.forEach(function(eq) {
    if (!eq.isHeader && eq.setName) setsWithComponents[eq.setName] = true;
  });

  var setupDoneForTrade = props['setupDone_' + tid] === '1';
  var checkoutStateMap = (options && options.checkoutStateMap) || {};
  var displayEquip = g.equipments.map(function(eq) {
    var checkoutChecked = String(checkoutStateMap[eq.scheduleId] || '') === 'taken'
      || props['itemCheck_' + eq.scheduleId + '_checkout'] === '1';
    return {
      scheduleId: eq.scheduleId,
      name: eq.name,
      qty: eq.qty,
      setName: eq.setName,
      isHeader: eq.isHeader,
      isSet: eq.isHeader && !!setsWithComponents[eq.name],
      isComponent: !!eq.setName && !eq.isHeader,
      checkedCheckout: checkoutChecked,
      checkedCheckin: getDashboardCheckinItemDefault_(
        props, eq.scheduleId, checkoutChecked, setupDoneForTrade,
        tid, eq.qty, eq.name, eq.setName, eq.isHeader
      )
    };
  });

  var isContractReturned = String(cust.contractStatus || '').trim() === '반납완료';
  return {
    tradeId: tid,
    name: cust.name || tid,
    tel: cust.tel || '',
    company: cust.company || '',
    status: g.상태,
    contractStatus: cust.contractStatus || '',
    setupDone: props['setupDone_' + tid] === '1',
    returnDone: props['returnDone_' + tid] === '1' || isContractReturned,
    setupDoneAt: props['setupDoneAt_' + tid] || '',
    returnDoneAt: props['returnDoneAt_' + tid] || '',
    contractUrl: extra.contractUrl || '',
    contractRegenPending: !!extra.contractRegenPending,
    paymentMethod: extra.paymentMethod || '',
    paymentSource: extra.paymentSource || '',
    paymentWarning: extra.paymentWarning || '',
    depositStatus: extra.depositStatus || '',
    proofType: extra.proofType || '',
    issueStatus: extra.issueStatus || '',
    billingCompany: extra.billingCompany || '',
    actualAmount: typeof extra.actualAmount === 'number' ? extra.actualAmount : null,
    issueNote: extra.issueNote || '',
    returnStatus: checkInfo.returnStatus || '',
    returnMemo: checkInfo.returnMemo || '',
    equipmentCheckRow: checkInfo.row || 0,
    cardCautions: [],
    cardCautionsHiddenCount: 0,
    cardCautionsTotalMatched: 0,
    riskWarnings: [],
    equipments: displayEquip
  };
}

function dashboardReturnQtyToken_(value) {
  var n = Number(String(value == null ? '' : value).replace(/[^0-9.]/g, ''));
  return String(n > 0 ? n : 1);
}

function dashboardReturnInspectionHash_(value) {
  var text = String(value || '');
  var h1 = 2166136261;
  var h2 = 2246822519;
  for (var i = 0; i < text.length; i++) {
    var c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 16777619);
    h2 = Math.imul(h2 ^ c, 3266489917);
  }
  return (h1 >>> 0).toString(36) + (h2 >>> 0).toString(36);
}

/** 반납 체크 당시 행의 정체성 전체를 짧게 묶는다. 기존 itemCheck 키 값에 저장해 quota를 아낀다. */
function dashboardReturnInspectionToken_(tradeId, qty, equipName, setName, isHeader) {
  var tid = String(tradeId || '').trim();
  var identity = [
    String(equipName || '').trim(),
    String(setName || '').trim(),
    isHeader === true ? 'H' : 'R'
  ].join('\u001f');
  return 'v2|' + tid + '|' + dashboardReturnQtyToken_(qty) + '|' + dashboardReturnInspectionHash_(identity);
}

function dashboardReturnInspectionTradeId_(token) {
  var parts = String(token || '').split('|');
  return parts.length === 4 && parts[0] === 'v2' ? String(parts[1] || '').trim() : '';
}

function getDashboardPropertyValue_(props, key) {
  if (props && typeof props.getProperty === 'function') return props.getProperty(key);
  return props ? props[key] : null;
}

function getDashboardCheckinItemDefault_(
  props, scheduleId, checkoutChecked, setupDoneForTrade,
  tradeId, currentQty, equipName, setName, isHeader
) {
  props = props || {};
  var checkinKey = 'itemCheck_' + String(scheduleId || '').trim() + '_checkin';
  var checkinValue = getDashboardPropertyValue_(props, checkinKey);
  if (String(checkinValue || '').indexOf('v2|') === 0) {
    var checkinProof = checkinValue;
    var currentProof = dashboardReturnInspectionToken_(tradeId, currentQty, equipName, setName, isHeader);
    return !!checkinProof && checkinProof === currentProof;
  }

  // 추정으로 반납을 완료 처리하지 않는다. 명시적으로 반납 체크된 행만 완료다.
  // 반출 제외 품목은 원장에서 제거되므로, 남아 있는 행은 직원이 직접 확인해야 한다.
  return false;
}

function dashboardSearchTradeMatches_(terms, group, cust, extra, checkInfo) {
  var haystack = buildDashboardSearchText_(group, cust, extra, checkInfo);
  return terms.every(function(term) { return haystack.indexOf(term) >= 0; });
}

function buildDashboardSearchText_(group, cust, extra, checkInfo) {
  group = group || {};
  cust = cust || {};
  extra = extra || {};
  checkInfo = checkInfo || {};
  var parts = [
    group.거래ID,
    cust.name,
    cust.tel,
    cust.company,
    cust.contractStatus,
    group.상태,
    group.반출일,
    group.반출시간,
    group.반납일,
    group.반납시간,
    extra.paymentMethod,
    extra.depositStatus,
    extra.proofType,
    extra.issueStatus,
    extra.billingCompany,
    extra.actualAmount,
    checkInfo.returnStatus,
    checkInfo.returnMemo
  ];
  (group.equipments || []).forEach(function(eq) {
    parts.push(eq.name, eq.setName);
  });

  return compactDashboardSearchTextParts_(parts);
}

function compactDashboardSearchTextParts_(parts) {
  var seen = {};
  var out = [];
  (parts || []).forEach(function(part) {
    normalizeDashboardSearchText_(part).split(' ').forEach(function(token) {
      if (!token || seen[token]) return;
      seen[token] = true;
      out.push(token);
    });
  });
  return out.join(' ');
}

function getCardCautionsApiUrl_() {
  return CARD_CAUTIONS_API_BASE_URL_.replace(/\/+$/, '') + CARD_CAUTIONS_API_PATH_;
}

function normalizeCardCautionsPhase_(phase) {
  return String(phase || '') === 'return' || String(phase || '') === 'checkin'
    ? 'return'
    : 'checkout';
}

function emptyCardCautionsResponse_(phase) {
  return {
    phase: normalizeCardCautionsPhase_(phase),
    cautions: [],
    hidden_count: 0,
    total_matched: 0
  };
}

function normalizeCardCautionItemNames_(itemNames) {
  var seen = {};
  var names = [];
  (itemNames || []).forEach(function(name) {
    var clean = String(name || '').trim();
    var key = clean.toLowerCase();
    if (!clean || seen[key]) return;
    seen[key] = true;
    names.push(clean);
  });
  return names;
}

function normalizeCardCautionsResponse_(phase, data) {
  if (!data || data.error) return emptyCardCautionsResponse_(phase);

  var rawCautions = Array.isArray(data.cautions) ? data.cautions : [];
  var hiddenCount = Number(data.hidden_count || 0);

  return {
    phase: normalizeCardCautionsPhase_(data.phase || phase),
    cautions: rawCautions.map(function(caution) {
      caution = caution || {};
      var severity = Number(caution.severity || 1);
      if (severity !== 3 && severity !== 2) severity = 1;
      return {
        id: String(caution.id || '').trim(),
        text: String(caution.text || '').trim(),
        equipment: String(caution.equipment || '').trim(),
        severity: severity,
        scope: String(caution.scope || '').trim(),
        matched_item: String(caution.matched_item || '').trim()
      };
    }).filter(function(caution) {
      return caution.text;
    }),
    hidden_count: hiddenCount > 0 ? hiddenCount : 0,
    total_matched: Number(data.total_matched || 0) || 0
  };
}

function fetchCardCautions(phase, itemNames) {
  phase = normalizeCardCautionsPhase_(phase);
  itemNames = normalizeCardCautionItemNames_(itemNames);
  if (!itemNames.length) return emptyCardCautionsResponse_(phase);

  try {
    var res = UrlFetchApp.fetch(getCardCautionsApiUrl_(), {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ phase: phase, items: itemNames, limit: CARD_CAUTIONS_API_LIMIT_ }),
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) return emptyCardCautionsResponse_(phase);
    return normalizeCardCautionsResponse_(phase, JSON.parse(res.getContentText() || '{}'));
  } catch (e) {
    return emptyCardCautionsResponse_(phase);
  }
}

function fetchCardCautionsBatch_(requests) {
  requests = (requests || []).map(function(request) {
    var phase = normalizeCardCautionsPhase_(request && request.phase);
    return {
      phase: phase,
      itemNames: normalizeCardCautionItemNames_((request && request.itemNames) || []),
      item: request && request.item
    };
  }).filter(function(request) {
    return request.item && request.itemNames.length;
  });

  if (!requests.length) return [];

  // 주의사항 매칭은 외부 API 왕복이라 대시보드 재구축의 큰 축(~1.3s)이었다.
  // 같은 (phase, 품목 목록) 요청은 5분 캐시 — 주의사항 편집이 최대 5분 늦게 반영되는 것은 허용.
  var cautionsCache = null;
  var cacheKeys = [];
  var results = new Array(requests.length);
  var missIdx = [];
  try {
    cautionsCache = CacheService.getScriptCache();
    cacheKeys = requests.map(function(request) {
      var digest = Utilities.base64Encode(
        Utilities.computeDigest(
          Utilities.DigestAlgorithm.MD5,
          request.phase + '|' + request.itemNames.join('|'),
          Utilities.Charset.UTF_8
        )
      );
      return 'cardCaut_v1_' + digest;
    });
    var cachedMap = cautionsCache.getAll(cacheKeys) || {};
    requests.forEach(function(request, idx) {
      var hit = cachedMap[cacheKeys[idx]];
      if (hit) {
        try {
          results[idx] = JSON.parse(hit);
          return;
        } catch (parseErr) {}
      }
      missIdx.push(idx);
    });
  } catch (cacheErr) {
    missIdx = requests.map(function(request, idx) { return idx; });
  }
  if (!missIdx.length) return results;

  // fetchAll still charges one UrlFetch per entry. Share identical card misses.
  var uniqueMissIdx = [], representative = {}, seenMiss = {};
  missIdx.forEach(function(idx) {
    var signature = JSON.stringify([requests[idx].phase, requests[idx].itemNames]);
    if (Object.prototype.hasOwnProperty.call(seenMiss, signature)) representative[idx] = seenMiss[signature];
    else { seenMiss[signature] = idx; representative[idx] = idx; uniqueMissIdx.push(idx); }
  });
  var fetchRequests = uniqueMissIdx.map(function(idx) {
    var request = requests[idx];
    return {
      url: getCardCautionsApiUrl_(),
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({ phase: request.phase, items: request.itemNames, limit: CARD_CAUTIONS_API_LIMIT_ }),
      muteHttpExceptions: true
    };
  });

  try {
    var responses = UrlFetchApp.fetchAll(fetchRequests);
    var toCache = {};
    responses.forEach(function(response, i) {
      var idx = uniqueMissIdx[i];
      var phase = requests[idx].phase;
      var normalized = emptyCardCautionsResponse_(phase);
      if (response && response.getResponseCode() === 200) {
        try {
          normalized = normalizeCardCautionsResponse_(phase, JSON.parse(response.getContentText() || '{}'));
          if (cautionsCache && cacheKeys[idx]) toCache[cacheKeys[idx]] = JSON.stringify(normalized);
        } catch (parseErr) {}
      }
      results[idx] = normalized;
    });
    missIdx.forEach(function(idx) {
      if (representative[idx] !== idx) results[idx] = results[representative[idx]];
    });
    if (cautionsCache) {
      try { cautionsCache.putAll(toCache, 300); } catch (cachePutErr) {}
    }
    return results;
  } catch (err) {
    missIdx.forEach(function(idx) {
      results[idx] = emptyCardCautionsResponse_(requests[idx].phase);
    });
    return results;
  }
}

function getDashboardCardCautionItemNames_(item) {
  var names = normalizeCardCautionItemNames_(((item && item.equipments) || []).map(function(eq) {
    return eq && eq.name;
  }));
  var primary = names.filter(function(name) {
    return !CARD_CAUTIONS_COMPONENT_DUPLICATE_RE_.test(name);
  });
  return primary.length ? primary : names;
}

function attachDashboardCardCautions_(checkoutList, checkinList) {
  var requests = [];

  function enqueue(item, phase) {
    if (!item) return;
    item.cardCautions = [];
    item.cardCautionsHiddenCount = 0;
    item.cardCautionsTotalMatched = 0;
    var itemNames = getDashboardCardCautionItemNames_(item);
    if (!itemNames.length) return;
    requests.push({ item: item, phase: phase, itemNames: itemNames });
  }

  (checkoutList || []).forEach(function(item) { enqueue(item, 'checkout'); });
  (checkinList || []).forEach(function(item) { enqueue(item, 'return'); });

  var results = fetchCardCautionsBatch_(requests);
  requests.forEach(function(request, idx) {
    var result = results[idx] || emptyCardCautionsResponse_(request.phase);
    request.item.cardCautions = result.cautions || [];
    request.item.cardCautionsHiddenCount = Number(result.hidden_count || 0) || 0;
    request.item.cardCautionsTotalMatched = Number(result.total_matched || 0) || 0;
    request.item.cardCautionsPhase = result.phase || request.phase;
  });
}

function getEquipmentRiskBackendConfig_() {
  var props = villageScriptProperties_();
  var baseUrl = String(props.getProperty('VILLAGE_KAKAO_AI_ADMIN_URL') || '').replace(/\/+$/, '').trim();
  var token = String(props.getProperty('VILLAGE_KAKAO_AI_ADMIN_TOKEN') || '').trim();
  if (!baseUrl || !token) {
    return { error: 'backend_config_missing', baseUrl: baseUrl, hasToken: !!token };
  }
  return { baseUrl: baseUrl, token: token };
}

function diagEquipmentRiskBackendConfig() {
  var props = villageScriptProperties_();
  var baseUrl = String(props.getProperty('VILLAGE_KAKAO_AI_ADMIN_URL') || '').replace(/\/+$/, '').trim();
  var token = String(props.getProperty('VILLAGE_KAKAO_AI_ADMIN_TOKEN') || '').trim();
  return {
    ok: !!baseUrl && !!token,
    baseUrl: baseUrl,
    hasToken: !!token,
    tokenLength: token.length
  };
}

function setupEquipmentRiskBackendConfig(adminUrl, adminToken) {
  var baseUrl = String(adminUrl || '').replace(/\/+$/, '').trim();
  var token = String(adminToken || '').trim();
  if (!baseUrl || !token) {
    throw new Error('adminUrl and adminToken are required');
  }
  var verify = verifyEquipmentRiskBackendConfig_(baseUrl, token);
  if (!verify.ok) {
    throw new Error('equipment risk backend verification failed: ' + verify.status);
  }
  villageScriptProperties_().setProperties({
    VILLAGE_KAKAO_AI_ADMIN_URL: baseUrl,
    VILLAGE_KAKAO_AI_ADMIN_TOKEN: token
  }, false);
  var result = diagEquipmentRiskBackendConfig();
  result.verified = true;
  result.verifyStatus = verify.status;
  return result;
}

function verifyEquipmentRiskBackendConfig_(baseUrl, token) {
  try {
    var response = UrlFetchApp.fetch(baseUrl + '/admin/equipment-risk/evaluate', {
      method: 'post',
      contentType: 'application/json',
      headers: { 'x-admin-token': token },
      payload: JSON.stringify({ reservations: [] }),
      muteHttpExceptions: true
    });
    var status = response.getResponseCode();
    return { ok: status >= 200 && status < 300, status: status };
  } catch (err) {
    return { ok: false, status: err && err.message ? err.message : 'request_failed' };
  }
}

function postEquipmentRiskBackend_(path, payload) {
  var config = getEquipmentRiskBackendConfig_();
  if (config.error) {
    return { success: false, reason: config.error, error: config.error };
  }

  try {
    var response = UrlFetchApp.fetch(config.baseUrl + path, {
      method: 'post',
      contentType: 'application/json',
      headers: {
        Authorization: 'Bearer ' + config.token,
        'X-Admin-Token': config.token
      },
      payload: JSON.stringify(payload || {}),
      muteHttpExceptions: true
    });
    var text = response.getContentText();
    var data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch (parseErr) {
        return { success: false, reason: 'backend_evaluation_failed', error: '백엔드 응답 파싱 실패: ' + text.slice(0, 200) };
      }
    }
    if (response.getResponseCode() < 200 || response.getResponseCode() >= 300) {
      return {
        success: false,
        reason: 'backend_evaluation_failed',
        error: data.error || ('HTTP ' + response.getResponseCode())
      };
    }
    if (data && data.error) {
      return { success: false, reason: 'backend_evaluation_failed', error: data.error, data: data };
    }
    return { success: true, data: data };
  } catch (err) {
    return { success: false, reason: 'backend_evaluation_failed', error: err.message };
  }
}

function sendEquipmentRiskGuidance_(payload) {
  payload = payload || {};
  if (payload.riskAction === 'approval' || payload.sendMode === 'approval_request') payload.action = 'approval';
  var response = postEquipmentRiskBackend_('/admin/equipment-risk/customer-guidance', payload || {});
  if (response.success) {
    try { invalidateDashboardCache(); } catch (e) {}
    return response.data || { success: true };
  }
  return { success: false, error: response.error || response.reason, reason: response.reason };
}

function recordEquipmentRiskEvent_(payload) {
  var response = postEquipmentRiskBackend_('/admin/equipment-risk/events', payload || {});
  if (response.success) {
    try { invalidateDashboardCache(); } catch (e) {}
    return response.data || { success: true };
  }
  return { success: false, error: response.error || response.reason, reason: response.reason };
}

function recordOnsiteAddonBackend_(payload) {
  var response = postEquipmentRiskBackend_('/admin/onsite-addons', payload || {});
  if (response.success) {
    try { invalidateDashboardCache(); } catch (e) {}
    return response.data || { success: true };
  }
  return { success: false, error: response.error || response.reason, reason: response.reason };
}

function normalizeDashboardSearchText_(value) {
  return String(value || '').toLowerCase().replace(/[-.\s]+/g, ' ').trim();
}

function normalizeDashboardSearchDateKey_(value) {
  var raw = String(value || '').trim();
  var m = raw.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (!m) return raw;
  return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
}

function formatDashboardSearchGroupLabel_(dateValue, phaseLabel) {
  var key = normalizeDashboardSearchDateKey_(dateValue);
  var m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  var label = m ? (Number(m[2]) + '/' + Number(m[3])) : String(dateValue || '');
  return label + ' ' + phaseLabel;
}

function cloneDashboardItem_(item) {
  return JSON.parse(JSON.stringify(item || {}));
}

function compareDashboardSearchItems_(a, b) {
  var ad = String((a && a.sortDate) || '');
  var bd = String((b && b.sortDate) || '');
  var dateCmp = ad.localeCompare(bd);
  if (dateCmp) return dateCmp;
  return compareDashboardItemsByTime_(a, b);
}

function normalizeDashboardTimeKey_(timeValue) {
  var raw = String(timeValue || '').trim();
  if (!raw || raw === '시간 미정') return '99:99';

  var isPm = raw.indexOf('오후') >= 0 || /\bPM\b/i.test(raw);
  var isAm = raw.indexOf('오전') >= 0 || /\bAM\b/i.test(raw);
  var match = raw.match(/(\d{1,2})\s*(?::|시)\s*(\d{1,2})?/);
  if (!match) return '99:99';

  var hour = Number(match[1]);
  var minute = match[2] !== undefined ? Number(match[2]) : 0;
  if (isNaN(hour) || isNaN(minute) || hour < 0 || hour > 24 || minute < 0 || minute > 59) {
    return '99:99';
  }
  if (isPm && hour < 12) hour += 12;
  if (isAm && hour === 12) hour = 0;
  if (hour === 24 && minute > 0) return '99:99';

  return ('0' + hour).slice(-2) + ':' + ('0' + minute).slice(-2);
}

function compareDashboardItemsByTime_(a, b) {
  var at = normalizeDashboardTimeKey_(a && (a.sortTime || a.time));
  var bt = normalizeDashboardTimeKey_(b && (b.sortTime || b.time));
  var timeCmp = at.localeCompare(bt);
  if (timeCmp) return timeCmp;

  var an = String((a && (a.name || a.tradeId)) || '');
  var bn = String((b && (b.name || b.tradeId)) || '');
  return an.localeCompare(bn);
}

function getDashboardContractMapForIds_(contractSheet, tradeIds) {
  var result = {};
  var wanted = {};
  (tradeIds || []).forEach(function(tid) {
    tid = String(tid || '').trim();
    if (tid) wanted[tid] = true;
  });
  if (!contractSheet || contractSheet.getLastRow() < 2 || Object.keys(wanted).length === 0) return result;

  try {
    var rowCount = contractSheet.getLastRow() - 1;
    var ids = contractSheet.getRange(2, 1, rowCount, 1).getDisplayValues();
    var rowsToRead = [];
    ids.forEach(function(row, idx) {
      var tid = String(row[0] || '').trim();
      if (wanted[tid]) rowsToRead.push(idx + 2);
    });
    var rows = readDashboardScheduleRowsDisplay_(contractSheet, rowsToRead, 11);
    rows.forEach(function(row) {
      var tid = String(row[0] || '').trim();
      if (!wanted[tid]) return;
      result[tid] = {
        name: row[1] || '',
        tel: row[2] || '',
        company: row[3] || '',
        contractStatus: row[9] || '',
        discountType: row[10] || ''
      };
    });
  } catch (err) {}
  return result;
}

var DASHBOARD_NOTES_PROP_KEY = 'dashboardPostItNotes_v1';
var DASHBOARD_DEFAULT_NOTES = [
  '세부 구성품 및 추가 요청 사항은 카톡 대화 내용을 한번 더 확인 후 세팅',
  '매직암, 라인, 배터리 등 기타 악세사리류 갯수 철저하게 체크'
];

function getDashboardNotes_() {
  var props = villageScriptProperties_();
  var raw = props.getProperty(DASHBOARD_NOTES_PROP_KEY);
  if (!raw) return { notes: DASHBOARD_DEFAULT_NOTES.slice(), isDefault: true };

  try {
    var parsed = JSON.parse(raw);
    return { notes: sanitizeDashboardNotes_(parsed), isDefault: false };
  } catch (e) {
    return { notes: DASHBOARD_DEFAULT_NOTES.slice(), isDefault: true, warning: '저장된 메모 형식 오류' };
  }
}

function saveDashboardNotes_(notesInput) {
  var notes = notesInput;
  if (typeof notesInput === 'string') {
    try {
      notes = JSON.parse(notesInput || '[]');
    } catch (e) {
      return { error: '메모 데이터 형식 오류' };
    }
  }

  notes = sanitizeDashboardNotes_(notes);
  villageScriptProperties_().setProperty(DASHBOARD_NOTES_PROP_KEY, JSON.stringify(notes));
  return {
    success: true,
    notes: notes,
    savedAt: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss')
  };
}

function sanitizeDashboardNotes_(notes) {
  if (!Array.isArray(notes)) return [];
  return notes.map(function(note) {
    return String(note || '').replace(/\r\n/g, '\n').trim().slice(0, 180);
  }).filter(function(note) {
    return note !== '';
  }).slice(0, 8);
}

/**
 * 향후 N시간 내 재고 충돌(동시 사용량 > 보유) 진단.
 * 매일 아침 슬랙 보고서에 첨부하는 핵심 알림.
 *
 * @param {number} hoursAhead — 점검 윈도우 (기본 48 = 오늘+내일)
 * @returns {Object} { windowStart, windowEnd, conflictCount, conflicts: [...] }
 */
function getInventoryConflicts(hoursAhead) {
  var report=getInventoryRiskReport();
  var end=Number(hoursAhead)>0 ? Date.parse(report.coverage.start)+Number(hoursAhead)*3600000 : Infinity;
  var alerts=report.alerts.filter(function(a){return !a.start || Date.parse(a.start)<end;});
  function when(value){return Utilities.formatDate(new Date(value),'Asia/Seoul','M/d HH:mm');}
  var conflicts=alerts.filter(function(a){return a.kind==='shortage';}).map(function(a){return {
    장비명:a.equipment,총보유:a.totalStock,가용재고:a.stock,최대동시사용:a.booked,부족수량:a.shortage,충돌시점:when(a.start),
    예약들:a.bookings.map(function(b){return {거래ID:b.tradeId,예약자명:b.customer,반출:when(b.start),반납:when(b.end),수량:b.quantity};})};});
  return {windowStart:report.coverage.start,windowEnd:Number.isFinite(end)?new Date(end).toISOString():report.coverage.end,
    coverage:report.coverage,conflictCount:conflicts.length,conflicts:conflicts,riskCount:alerts.filter(function(a){return a.kind!=='shortage';}).length,
    alerts:alerts};
}

/** Same all-future, time-aware report as the monitor and the staff operations view. */
function getInventoryConflictsSlackMessage() {
  var report=getInventoryRiskReport();
  return inventoryRiskSlackText_(report,{changed:report.alerts,resolved:0},inventoryRiskDetailUrl_());
}

/**
 * 백그라운드 캐시 워머 — 5분마다 트리거에서 호출.
 * 오늘/어제/내일 데이터를 미리 계산해 캐시에 적재 → 사용자는 항상 warm cache 히트.
 */
function warmDashboardCache() {
  try {
    var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
    var yest = Utilities.formatDate(new Date(Date.now() - 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
    var tom = Utilities.formatDate(new Date(Date.now() + 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
    [today, yest, tom].forEach(function(d) {
      try { getDashboardData(d, true, { includeCautions: false }); } catch (e) { /* 개별 실패 무시 */ }
    });
    try { warmTimelineCache_(); } catch (eTimeline) { /* 개별 실패 무시 */ }
    try { warmDashboardMutationCaches_(); } catch (eMutation) { /* 개별 실패 무시 */ }
    try { warmDashboardSearchIndex_(); } catch (eSearch) { /* 개별 실패 무시 */ }
    try { warmDashboardAvailabilityRowIndex_(); } catch (e2) { /* 개별 실패 무시 */ }
  } catch (e) { /* ignore */ }
}

function warmTimelineCache_() {
  var range = getDefaultTimelineRange_();
  getTimelineData({ from: range.from, to: range.to, compact: 2 });
  var mobileRange = getInitialTimelineMobileRange_();
  if (mobileRange.from !== range.from || mobileRange.to !== range.to) {
    getTimelineData({ from: mobileRange.from, to: mobileRange.to, compact: 2 });
  }
}

function warmDashboardMutationCaches_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  getDashboardEquipNameList_(ss);
  buildDashboardSetLookup_(ss.getSheetByName("세트마스터"));
  var equipSheet = ss.getSheetByName("장비마스터");
  if (equipSheet) buildDashboardEquipmentMeta_(equipSheet);
}

function warmDashboardSearchIndex_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sched = ss.getSheetByName("스케줄상세");
  if (!sched || sched.getLastRow() < 2) return;
  getDashboardSearchIndex_(ss, sched, ss.getSheetByName("계약마스터"));
}

function warmDashboardAvailabilityRowIndex_() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sched = ss.getSheetByName("스케줄상세");
  if (!sched || sched.getLastRow() < 2) return;
  var lastRow = sched.getLastRow();
  getDashboardAvailabilityRowIndex_(sched, lastRow);
  getDashboardAvailabilityScheduleMap_(sched, lastRow);
}

/**
 * 캐시 워머 트리거 1회 셋업.
 */
function setupDashboardWarmerTrigger() {
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function(t) {
    if (t.getHandlerFunction() === 'warmDashboardCache') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('warmDashboardCache')
    .timeBased()
    .everyMinutes(5)
    .create();
  // 즉시 1회 실행해 캐시 적재
  warmDashboardCache();
  return "✅ warmDashboardCache 5분 트리거 등록 + 즉시 실행 완료";
}

/**
 * Dashboard 캐시 무효화. 등록/취소/일정변경 후 호출.
 */
function dashboardDateKey_(v) {
  if (!v) return '';
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Seoul', 'yyyy-MM-dd');
  var str = String(v).trim();
  var m = str.match(/(\d{4})\D(\d{1,2})\D(\d{1,2})/);
  if (m) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
  var d = new Date(str);
  return isNaN(d.getTime()) ? '' : Utilities.formatDate(d, 'Asia/Seoul', 'yyyy-MM-dd');
}

/** 계약마스터에서 거래의 반출/반납 날짜를 찾아 해당 날짜 캐시까지 무효화 */
function invalidateDashboardCacheForTrade_(tid) {
  var dates = [];
  try {
    var cSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('계약마스터');
    if (cSheet && cSheet.getLastRow() >= 2) {
      var ids = cSheet.getRange(2, 1, cSheet.getLastRow() - 1, 1).getValues();
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0]).trim() === String(tid).trim()) {
          var disp = cSheet.getRange(i + 2, 5, 1, 3).getDisplayValues()[0]; // E:반출일 ~ G:반납일
          dates = [disp[0], disp[2]];
          break;
        }
      }
    }
  } catch (e) {}
  invalidateDashboardCache(dates);
}

function invalidateDashboardCache(extraDates) {
  try {
    touchDashboardSearchCacheVersion_();
    var cache = CacheService.getScriptCache();
    var today = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd');
    var yesterday = Utilities.formatDate(new Date(Date.now() - 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
    var tomorrow = Utilities.formatDate(new Date(Date.now() + 86400000), 'Asia/Seoul', 'yyyy-MM-dd');
    var dateKeys = { };
    [today, yesterday, tomorrow].forEach(function(d) { dateKeys[d] = true; });
    // 모레 이후 일정 변경이 최대 15분 옛 데이터로 보이던 문제 — 영향 날짜를 함께 무효화
    (extraDates || []).forEach(function(v) {
      var k = dashboardDateKey_(v);
      if (k) dateKeys[k] = true;
    });
    Object.keys(dateKeys).forEach(function(d) {
      removeDashboardCacheJson_(cache, 'dashboard_v7_' + d);
      removeDashboardCacheJson_(cache, 'dashboard_projection_v1_' + d);
      removeDashboardCacheJson_(cache, 'dashboard_v6_' + d);
      removeDashboardCacheJson_(cache, 'dashboard_v5_' + d);
      removeDashboardCacheJson_(cache, 'dashboard_v4_' + d);
      removeDashboardCacheJson_(cache, 'dashboard_v4_' + d + '_risk');
      cache.remove('dashboard_v3_' + d);
      cache.remove('dashboard_v2_' + d);
    });
  } catch (e) { /* ignore */ }
}

/**
 * 거래ID 반출세팅 완료 토글 (Dashboard 카드 체크박스에서 호출).
 * @param {string} tid 거래ID
 * @param {boolean} done true=완료, false=미완료
 * @returns {Object} { tid, setupDone }
 */
var DASHBOARD_SETUP_CLOSING_LEASE_MS_ = 7 * 60 * 1000;
// 브라우저의 최악 GAS timeout + 결과미확정 재시도(최대 약 10분)보다 길어야 한다.
// 너무 짧으면 옛 mutationId가 만료된 뒤 새 변경으로 재등록되어 최신 상태를 되돌린다.
var DASHBOARD_MUTATION_LOG_TTL_MS_ = 30 * 60 * 1000;
var DASHBOARD_MUTATION_LOG_PREFIX_ = 'dashboardMutationLog_v2_';
// Apps Script 1회 실행 상한(최대 약 6분)보다 길게 유지해 HTTP가 느려도 다른 변이가 끼지 않는다.
var DASHBOARD_MUTATION_LEASE_MS_ = 7 * 60 * 1000;
// 2026-07-31 배포가 만든 사진 전체 인덱스. 사진 수에 따라 커지며 반출 상태와
// mutation log가 함께 쓰는 500KB Script Properties를 소진하므로 정리 전용으로만 남긴다.
var DASHBOARD_RETIRED_PHOTO_PROPERTY_MANIFEST_KEY_ = 'dashboard_photo_file_index_v2_property_manifest';
var DASHBOARD_RETIRED_PHOTO_PROPERTY_CHUNK_PREFIX_ = 'dashboard_photo_file_index_v2_property_';

function cleanupRetiredDashboardPhotoIndexProperties_(props) {
  props = props || villageScriptProperties_();
  // Quota cleanup belongs only to the old physical settings store. Routed
  // records are durable history; scanning all of them blocks unrelated trades.
  if (props.__villageRoutedStorage) return 0;
  try {
    var cache = CacheService.getScriptCache();
    if (cache.get('dashboardRetiredPhotoPropertyCleanup_v1')) return 0;
    var removed = 0;
    props.getKeys().forEach(function(key) {
      if (
        key === DASHBOARD_RETIRED_PHOTO_PROPERTY_MANIFEST_KEY_ ||
        key.indexOf(DASHBOARD_RETIRED_PHOTO_PROPERTY_CHUNK_PREFIX_) === 0
      ) {
        props.deleteProperty(key);
        removed++;
      }
    });
    cache.put('dashboardRetiredPhotoPropertyCleanup_v1', '1', 21600);
    return removed;
  } catch (err) {
    return 0;
  }
}

function readDashboardMutationLease_(props, key) {
  var raw = String(props.getProperty(key) || '');
  if (!raw) return null;
  try {
    var lease = JSON.parse(raw);
    if (!lease || typeof lease !== 'object') return null;
    lease.at = Number(lease.at || 0);
    return lease;
  } catch (err) {
    return null;
  }
}

function activeDashboardMutationLease_(props, key) {
  var lease = readDashboardMutationLease_(props, key);
  if (!lease) {
    if (props.getProperty(key)) props.deleteProperty(key);
    return null;
  }
  if (!lease.at || Date.now() - lease.at >= DASHBOARD_MUTATION_LEASE_MS_) {
    props.deleteProperty(key);
    return null;
  }
  return lease;
}

function clearDashboardMutationLease_(props, key, token) {
  var lease = readDashboardMutationLease_(props, key);
  if (!lease || !token || String(lease.token || '') === String(token)) props.deleteProperty(key);
}

/** 같은 거래에서 권한 상태 HTTP 전이가 진행 중이면 충돌 변이를 짧게 재시도시킨다. */
function dashboardTradeMutationLeaseError_(props, tid, ownKind, ownToken) {
  props = props || villageScriptProperties_();
  tid = String(tid || '').trim();
  if (!tid) return null;
  var setupClosing = String(props.getProperty('setupClosing_' + tid) || '');
  var setupClosingAt = Number(setupClosing.split('|')[0]) || 0;
  if (setupClosing && Date.now() - setupClosingAt >= DASHBOARD_SETUP_CLOSING_LEASE_MS_) {
    props.deleteProperty('setupClosing_' + tid);
    setupClosing = '';
  }
  if (setupClosing && ownKind !== 'setup') {
    return { error: '같은 거래의 반출 상태를 처리 중입니다.', code: 'BUSY', retryable: true };
  }
  var priceLease = activeDashboardMutationLease_(props, 'registeredTradePriceMutation_' + tid);
  if (priceLease && !(ownKind === 'registeredTradePrice' && String(priceLease.token || '') === String(ownToken || ''))) {
    return { error: '같은 거래의 단가와 계약서를 정정 중입니다.', code: 'BUSY', retryable: true };
  }
  var roundsLease = activeDashboardMutationLease_(props, 'registeredTradeRoundsMutation_' + tid);
  if (roundsLease && !(ownKind === 'registeredTradeRounds' && String(roundsLease.token || '') === String(ownToken || ''))) {
    return { error: '같은 거래의 회차와 계약서를 정정 중입니다.', code: 'BUSY', retryable: true };
  }
  var itemLease = activeDashboardMutationLease_(props, 'checkoutItemMutation_' + tid);
  if (itemLease && !(ownKind === 'checkoutItem' && String(itemLease.token || '') === String(ownToken || ''))) {
    return { error: '같은 거래의 품목 반출 체크를 저장 중입니다.', code: 'BUSY', retryable: true };
  }
  var returnLease = activeDashboardMutationLease_(props, 'returnMutation_' + tid);
  if (returnLease && !(ownKind === 'return' && String(returnLease.token || '') === String(ownToken || ''))) {
    return { error: '같은 거래의 반납 상태를 처리 중입니다.', code: 'BUSY', retryable: true };
  }
  var auxiliaryLease = activeDashboardMutationLease_(props, 'dashboardAuxMutation_' + tid);
  if (auxiliaryLease && !(ownKind === 'aux' && String(auxiliaryLease.token || '') === String(ownToken || ''))) {
    return { error: '같은 거래의 결제·증빙 변경을 처리 중입니다.', code: 'BUSY', retryable: true };
  }
  // 큐 대기 자체가 아니라 정확한 제외 HTTP 직전부터 완료까지의 거래별 claim이다.
  // 전역 잠금 없이도 삭제 ID의 재사용/반출 체크가 마지막 검증과 경합하지 않게 한다.
  var removalProjectionLease = activeDashboardMutationLease_(props, 'dashboardRemovalProjectionInFlight_' + tid);
  if (removalProjectionLease) {
    return { error: '같은 거래의 장비 제외를 저장 중입니다.', code: 'BUSY', retryable: true };
  }
  // 구조 투영은 Sheet 변경을 막는 권한 전이가 아니라 revision 큐로 합쳐지는 비동기 복제다.
  // Supabase 장애/backoff 동안 이 lease로 카드 전체를 막으면 최대 수분짜리 새 병목이 된다.
  // worker가 실제 반납 권한 HTTP를 수행하는 짧은 구간에만 직접 충돌하는 명령을 제한한다.
  // backoff/대기 큐 자체는 blocker가 아니므로 Supabase 장애가 카드 전체 병목으로 번지지 않는다.
  var returnProjectionLease = activeDashboardReturnProjectionLease_(props, tid);
  if (returnProjectionLease &&
      (ownKind === 'return' || ownKind === 'checkinItem' || ownKind === 'contractStatus')) {
    return { error: '같은 거래의 반납 상태를 저장 중입니다.', code: 'BUSY', retryable: true };
  }
  return null;
}

var DASHBOARD_STRUCTURE_QUEUE_PREFIX_ = 'dashboardStructureQueue_v1_';
var DASHBOARD_STRUCTURE_TRIGGER_PROP_ = 'dashboardStructureQueueTrigger_v1';
var DASHBOARD_STRUCTURE_MAX_ATTEMPTS_ = 8;
var DASHBOARD_RETURN_PROJECTION_LEASE_PREFIX_ = 'dashboardReturnProjectionInFlight_';
var DASHBOARD_RETURN_PROJECTION_LEASE_MS_ = 3 * 60 * 1000;

function activeDashboardReturnProjectionLease_(props, tid) {
  var key = DASHBOARD_RETURN_PROJECTION_LEASE_PREFIX_ + String(tid || '').trim();
  var lease = readDashboardMutationLease_(props, key);
  if (!lease) return null;
  if (!lease.at || Date.now() - lease.at >= DASHBOARD_RETURN_PROJECTION_LEASE_MS_) {
    props.deleteProperty(key);
    return null;
  }
  return lease;
}

function clearDashboardReturnProjectionLease_(props, tid, token, revision) {
  var key = DASHBOARD_RETURN_PROJECTION_LEASE_PREFIX_ + String(tid || '').trim();
  var lease = readDashboardMutationLease_(props, key);
  if (!lease) return;
  if (String(lease.token || '') === String(token || '') &&
      Number(lease.revision || 0) === Number(revision || 0)) props.deleteProperty(key);
}

function mergeDashboardStructureItems_(current, incoming) {
  var byId = {};
  (current || []).concat(incoming || []).forEach(function(item) {
    var id = String(item && (item.scheduleId || item.schedule_id) || '').trim();
    if (!id) return;
    byId[id] = {
      scheduleId: id,
      name: String(item.name || '').trim(),
      qty: Number(item.qty || 0) || 1,
      setName: String(item.setName || item.set_name || '').trim(),
      isHeader: !!(item.isHeader || item.is_header),
      isComponent: !!(item.isComponent || item.is_component),
      onsite: !!item.onsite
    };
  });
  return Object.keys(byId).map(function(id) { return byId[id]; });
}

/** 느린 Supabase 구조 투영을 거래별 내구 큐에 합친다. 호출부는 ScriptLock 안이어도 HTTP를 하지 않는다. */
function scheduleDashboardStructureProjection_(tid, patch) {
  var queueLock = LockService.getScriptLock();
  var acquiredQueueLock = false;
  var token = '';
  try {
    acquiredQueueLock = queueLock.tryLock(3000);
    if (!acquiredQueueLock) throw new Error('장비 상태 동기화 큐가 잠겨 있습니다. 잠시 후 다시 시도해주세요.');
    token = scheduleDashboardStructureProjectionUnderLock_(tid, patch);
  } finally {
    if (acquiredQueueLock) try { queueLock.releaseLock(); } catch (queueReleaseErr) {}
  }
  ensureDashboardStructureProjectionTrigger_();
  return token;
}

/** 호출자가 이미 ScriptLock을 가진 경우의 원자적 queue merge. */
function scheduleDashboardStructureProjectionUnderLock_(tid, patch) {
  tid = String(tid || '').trim();
  if (!tid) return '';
  patch = patch || {};
  var props = villageScriptProperties_();
  var leaseKey = 'dashboardStructureMutation_' + tid;
  var queueKey = DASHBOARD_STRUCTURE_QUEUE_PREFIX_ + tid;
  var lease = activeDashboardMutationLease_(props, leaseKey);
  var task = {};
  try { task = JSON.parse(props.getProperty(queueKey) || '{}'); } catch (parseErr) { task = {}; }
  // lease TTL이 지나도 내구 큐 자체의 token/작업은 버리지 않는다. 새 사용자 변경은
  // 기존 실패 작업에 revision으로 합쳐져 삭제/추가 투영이 영구 유실되지 않는다.
  var token = String(task && task.token || '') ||
    (lease && String(lease.token || '')) || (String(Date.now()) + ':' + String(Math.random()).slice(2));
  if (!task || !task.token) task = { token: token, tradeId: tid, attempts: 0 };
  if (patch.returnState) task.returnState = patch.returnState;
  if (patch.syncStructure) task.syncStructure = true;
  if (patch.addedScheduleIds) {
    var addedIds = (task.addedScheduleIds || []).concat(patch.addedScheduleIds).map(function(id) {
      return String(id || '').trim();
    }).filter(Boolean);
    task.addedScheduleIds = addedIds.filter(function(id, idx) { return addedIds.indexOf(id) === idx; });
    // 삭제된 마지막 suffix를 새 추가가 재사용할 수 있다. 최신 추가 권한이 이전
    // 삭제 권한보다 우선하며, 오래된 tombstone을 새 행에 적용하지 않는다.
    task.removeScheduleIds = (task.removeScheduleIds || []).filter(function(id) {
      return patch.addedScheduleIds.indexOf(id) < 0;
    });
  }
  if (patch.clearReturnCountIds) {
    var countIds = (task.clearReturnCountIds || []).concat(patch.clearReturnCountIds || []).map(function(id) {
      return String(id || '').trim();
    }).filter(Boolean);
    task.clearReturnCountIds = countIds.filter(function(id, idx) { return countIds.indexOf(id) === idx; });
  }
  if (patch.removeScheduleIds) {
    var ids = (task.removeScheduleIds || []).concat(patch.removeScheduleIds || []).map(function(id) {
      return String(id || '').trim();
    }).filter(Boolean);
    task.removeScheduleIds = ids.filter(function(id, idx) { return ids.indexOf(id) === idx; });
  }
  if (patch.baselineItems) task.baselineItems = mergeDashboardStructureItems_(task.baselineItems, patch.baselineItems);
  if (patch.baselineExact === true) task.baselineExact = true;
  if (patch.baselineAllowEmptyRecovery === true) task.baselineAllowEmptyRecovery = true;
  task.revision = Number(task.revision || 0) + 1;
  task.at = Date.now();
  task.nextAt = task.at;
  task.attempts = 0;
  task.failed = false;
  delete task.lastError;
  props.setProperty(leaseKey, JSON.stringify({ token: token, at: task.at }));
  props.setProperty(queueKey, JSON.stringify(task));
  try { supaMarkTradeDirty_(tid); } catch (dirtyErr) {}
  return token;
}

/** 직접 반납 CAS가 성공하면 더 오래된 비동기 returnState를 같은 잠금 안에서 폐기한다. */
function acknowledgeDashboardReturnProjection_(props, tid) {
  tid = String(tid || '').trim();
  if (!tid) return false;
  var queueKey = DASHBOARD_STRUCTURE_QUEUE_PREFIX_ + tid;
  var task = null;
  try { task = JSON.parse(props.getProperty(queueKey) || '{}'); } catch (parseErr) {}
  if (!task || !task.returnState) return false;
  delete task.returnState;
  delete task.clearReturnCountIds;
  delete task.lastError;
  task.failed = false;
  task.attempts = 0;
  task.revision = Number(task.revision || 0) + 1;
  task.at = Date.now();
  task.nextAt = task.at;
  var hasWork = !!task.syncStructure ||
    !!(task.baselineItems && task.baselineItems.length) ||
    !!(task.removeScheduleIds && task.removeScheduleIds.length);
  if (!hasWork) {
    props.deleteProperty(queueKey);
    clearDashboardMutationLease_(props, 'dashboardStructureMutation_' + tid, String(task.token || ''));
    return false;
  }
  props.setProperty(queueKey, JSON.stringify(task));
  props.setProperty('dashboardStructureMutation_' + tid, JSON.stringify({ token: task.token, at: task.at }));
  return true;
}

function ensureDashboardStructureProjectionTrigger_(delayMs) {
  var props = villageScriptProperties_();
  var now = Date.now();
  var delay = Math.max(1000, Number(delayMs || 1000));
  var targetAt = now + delay;
  var scheduledAt = Number(props.getProperty(DASHBOARD_STRUCTURE_TRIGGER_PROP_) || 0);
  var existingTriggers = [];
  try {
    existingTriggers = ScriptApp.getProjectTriggers().filter(function(trigger) {
      return trigger.getHandlerFunction() === 'flushDashboardStructureProjectionQueue_';
    });
  } catch (triggerListErr) {}
  // after()의 예약 시각은 실행 보장이 아니다. 매분 rescue가 조금 늦은 기존 트리거를
  // 계속 교체하면 실제 실행 전에 삭제되어 큐가 영구 대기한다. 짧은 지연은 그대로
  // 실행 기회를 주고, 5분 이상 지난 고아 트리거만 제한적으로 교체한다.
  var recentDueTrigger = scheduledAt > 0 && scheduledAt <= now && now - scheduledAt < 5 * 60 * 1000;
  var timelyFutureTrigger = scheduledAt > now && scheduledAt <= targetAt + 1000;
  if (existingTriggers.length && (recentDueTrigger || timelyFutureTrigger)) return;
  try {
    // 항상 1개로 수렴시킨다(Code.js replaceOneShotTrigger_). 중복이 쌓이면 프로젝트
    // 트리거 20개 상한을 먹어 모든 one-shot 큐가 동시에 죽는다.
    replaceOneShotTrigger_('flushDashboardStructureProjectionQueue_', delay);
    props.setProperty(DASHBOARD_STRUCTURE_TRIGGER_PROP_, String(targetAt));
  } catch (triggerErr) {
    if (!existingTriggers.length) props.deleteProperty(DASHBOARD_STRUCTURE_TRIGGER_PROP_);
    Logger.log('장비 상태 투영 트리거 예약 실패: ' + triggerErr.message);
  }
}

/** 대기 중인 앞 20개가 실행 가능한 뒤 작업을 굶기지 않도록 먼저 due를 고른다.
 * 오래된 due부터 처리해 짧은 backoff가 트리거 실행 간격 사이에 만료돼도 재시도가
 * 더 오래 기다린 작업을 계속 앞지를 수 없게 한다. snapshot만 읽는 순수 planner다. */
function planDashboardStructureProjectionBatch_(all, now) {
  var allKeys = Object.keys(all || {}).filter(function(key) {
    return key.indexOf(DASHBOARD_STRUCTURE_QUEUE_PREFIX_) === 0;
  });
  var due = [];
  var futureCount = 0;
  var nextDelay = 5 * 60 * 1000;
  allKeys.forEach(function(key, index) {
    var task = null;
    try { task = JSON.parse(all[key] || '{}'); } catch (parseErr) {}
    var tid = String(task && task.tradeId || key.substring(DASHBOARD_STRUCTURE_QUEUE_PREFIX_.length)).trim();
    var valid = !!(task && tid && task.token);
    var dueAt = Number(task && task.nextAt || 0);
    var waitMs = dueAt - now;
    if (valid && waitMs > 0) {
      futureCount++;
      nextDelay = Math.min(nextDelay, waitMs);
    } else {
      due.push({ key: key, at: valid && isFinite(dueAt) ? dueAt : 0, index: index });
    }
  });
  due.sort(function(a, b) { return a.at - b.at || a.index - b.index; });
  var dueKeys = due.map(function(entry) { return entry.key; });
  var overflow = dueKeys.length > 20;
  return { allKeys: allKeys, dueKeys: dueKeys, keys: dueKeys.slice(0, 20),
    total: allKeys.length, futureCount: futureCount,
    pending: overflow || futureCount > 0, nextDelay: overflow ? 1000 : nextDelay };
}

/** 거래별 큐의 외부 HTTP는 전역 ScriptLock 밖에서 실행하고 성공 확인 뒤에만 lease를 지운다. */
function flushDashboardStructureProjectionQueue_(targetTradeId) {
  var scoped = typeof targetTradeId === 'string';
  if (scoped && !/^\d{6}-\d{3,}$/.test(targetTradeId)) throw new Error('정확한 거래ID 필수');
  var props = villageScriptProperties_();
  if (!scoped) try {
    ScriptApp.getProjectTriggers().forEach(function(trigger) {
      if (trigger.getHandlerFunction() === 'flushDashboardStructureProjectionQueue_') ScriptApp.deleteTrigger(trigger);
    });
  } catch (triggerCleanupErr) {}
  if (!scoped) props.deleteProperty(DASHBOARD_STRUCTURE_TRIGGER_PROP_);
  var all = props.getProperties();
  if (scoped) {
    var scopedKey = DASHBOARD_STRUCTURE_QUEUE_PREFIX_ + targetTradeId;
    var scopedSnapshot = {};
    if (all[scopedKey]) {
      var scopedTask = null;
      try { scopedTask = JSON.parse(all[scopedKey]); } catch (scopedParseErr) {}
      if (scopedTask && scopedTask.tradeId && String(scopedTask.tradeId).trim() !== targetTradeId) {
        throw new Error('투영 큐 거래ID 불일치: 원본 큐 보존');
      }
      scopedSnapshot[scopedKey] = all[scopedKey];
    }
    all = scopedSnapshot;
  }
  var batch = planDashboardStructureProjectionBatch_(all, Date.now());
  var keys = batch.keys;
  var pending = batch.pending;
  var nextDelay = batch.nextDelay;
  // 외부 호출 중 GAS hard-timeout이 나도 큐가 고아가 되지 않도록 먼저 watchdog을 건다.
  if (keys.length) ensureDashboardStructureProjectionTrigger_(60 * 1000);
  keys.forEach(function(queueKey) {
    var task = null;
    try { task = JSON.parse(all[queueKey] || '{}'); } catch (parseErr) {}
    var tid = String(task && task.tradeId || queueKey.substring(DASHBOARD_STRUCTURE_QUEUE_PREFIX_.length)).trim();
    var token = String(task && task.token || '');
    var revision = Number(task && task.revision || 0);
    if (!task || !tid || !token) { props.deleteProperty(queueKey); return; }
    var waitMs = Number(task.nextAt || 0) - Date.now();
    if (waitMs > 0) {
      pending = true;
      nextDelay = Math.min(nextDelay, waitMs);
      return;
    }
    // 반복 실패도 장기 backoff로 계속 수렴한다. failed는 이전 버전이 남긴 진단값일 수 있다.
    // 큐는 시트 쓰기 임계구역 안에서 등록될 수 있다. barrier 안에서 snapshot revision을
    // 다시 확인한 뒤, 느린 시트 빌드/HTTP 자체는 전역 잠금 밖에서 수행한다.
    var barrier = LockService.getScriptLock();
    var barrierLocked = false;
    var returnProjectionClaimed = false;
    try { barrierLocked = barrier.tryLock(1000); } catch (barrierErr) {}
    if (!barrierLocked) {
      pending = true;
      nextDelay = Math.min(nextDelay, 1000);
      return;
    }
    try {
      var latestTask = null;
      try { latestTask = JSON.parse(props.getProperty(queueKey) || '{}'); } catch (latestTaskErr) {}
      if (!latestTask || String(latestTask.token || '') !== token || Number(latestTask.revision || 0) !== revision) {
        pending = true;
        nextDelay = Math.min(nextDelay, 1000);
        return;
      }
    } finally {
      try { barrier.releaseLock(); } catch (barrierReleaseErr) {}
    }
    var ok = true;
    var projectionStage = 'source_read';
    var projectionFailure = '';
    try {
      // 기준선 기능은 운영 경로에서 제거했다. 예전 큐에 남은 baselineItems는 소비만 하고
      // 외부 조회/생성을 하지 않는다. 구조 동기화와 반납 상태 작업만 계속 처리한다.
      var ssForProjection = SpreadsheetApp.getActiveSpreadsheet();
      var localCheckoutStarted = isDashboardTradeCheckoutStarted_(ssForProjection, tid);
      var checkoutStarted = localCheckoutStarted;
      if (ok && task.syncStructure) {
        var cfg = SUPA_CFG_();
        var built = buildSupabaseTrades_([tid]);
        if ((built.deferredTradeIds || []).indexOf(tid) >= 0) {
          projectionStage = 'financial_source';
          throw new Error('계약 원장 조회 보류: 기존 투영 작업 보존');
        }
        if (built.trades && built.trades.length) {
          projectionStage = 'trade_upsert';
          // 복구 큐도 매분 dirty worker와 동일하게 앱에서 입력한 메모를 보존한다.
          supaDropOverwritingNotes_(cfg, built.trades);
          if (!supaUpsertGrouped_(cfg, 'trades', built.trades, 'trade_id')) ok = false;
        }
        if (ok) {
          // 시트 추가 작업이 발급한 정확한 ID만 신규 생성한다. 기존 반출/반납 상태는
          // ignore-duplicates로 보존하고, 이후 전체 PATCH에서 행 존재까지 검증한다.
          var authorizedAddedIds = (task.addedScheduleIds || []).filter(function(id) {
            return (task.removeScheduleIds || []).indexOf(id) < 0;
          });
          projectionStage = 'authorized_additions';
          if (!supaInsertAuthorizedScheduleItems_(cfg, tid, built.items, authorizedAddedIds)) ok = false;
          if (!ok) throw new Error('추가 스케줄 행 투영 실패');
        }
        if (ok && built.items && built.items.length) {
          projectionStage = 'structure_upsert';
          var structureOk = checkoutStarted
            ? supaPatchExistingScheduleItems_(cfg, built.items)
            : supaUpsertGrouped_(cfg, 'schedule_items', built.items, 'schedule_id');
          if (!structureOk) ok = false;
        }
      }
      if (task.returnState) {
        projectionStage = 'return_state';
        var rs = task.returnState;
        var returnCounts = rs.returnCounts || null;
        if (!rs.done && task.clearReturnCountIds && task.clearReturnCountIds.length) {
          var countsState = supaGetTradeReturnCounts_(tid);
          if (!countsState || !countsState.ok) ok = false;
          else {
            returnCounts = {};
            var currentCounts = countsState.returnCounts || {};
            Object.keys(currentCounts).forEach(function(id) { returnCounts[id] = currentCounts[id]; });
            task.clearReturnCountIds.forEach(function(id) { delete returnCounts[id]; });
          }
        }
        // 구조/기준선 HTTP가 길어진 뒤에도 직전 revision을 다시 확인한다. 실제 반납
        // PATCH 구간만 claim해 대기/backoff가 사용자의 다른 카드 입력을 막지 않게 한다.
        if (ok) {
          var returnClaimLock = LockService.getScriptLock();
          var returnClaimLocked = false;
          try { returnClaimLocked = returnClaimLock.tryLock(1000); } catch (returnClaimErr) {}
          if (!returnClaimLocked) {
            pending = true;
            nextDelay = Math.min(nextDelay, 1000);
            return;
          }
          try {
            var claimTask = null;
            try { claimTask = JSON.parse(props.getProperty(queueKey) || '{}'); } catch (claimTaskErr) {}
            if (!claimTask || String(claimTask.token || '') !== token || Number(claimTask.revision || 0) !== revision ||
                activeDashboardMutationLease_(props, 'returnMutation_' + tid) ||
                activeDashboardReturnProjectionLease_(props, tid)) {
              pending = true;
              nextDelay = Math.min(nextDelay, 1000);
              return;
            }
            props.setProperty(DASHBOARD_RETURN_PROJECTION_LEASE_PREFIX_ + tid, JSON.stringify({
              token: token,
              revision: revision,
              at: Date.now()
            }));
            returnProjectionClaimed = true;
          } finally {
            try { returnClaimLock.releaseLock(); } catch (returnClaimReleaseErr) {}
          }
        }
        var returnSaved = typeof supaSetTradeReturnDone_ === 'function'
          ? (ok ? supaSetTradeReturnDone_(tid, !!rs.done, rs.doneAt || null, rs.status || '반출', returnCounts, false) : { ok: false })
          : { ok: false, error: 'Supabase 반납 상태 저장 함수 없음' };
        if (returnProjectionClaimed) {
          clearDashboardReturnProjectionLease_(props, tid, token, revision);
          returnProjectionClaimed = false;
        }
        if (!returnSaved || !returnSaved.ok) ok = false;
      }
      if (ok && task.removeScheduleIds && task.removeScheduleIds.length) {
        projectionStage = 'exact_removals';
        var removalLock = LockService.getScriptLock();
        var removalLocked = false;
        var removalClaimed = false;
        var absentRemovalIds = [];
        var removalLeaseKey = 'dashboardRemovalProjectionInFlight_' + tid;
        try {
          removalLocked = removalLock.tryLock(1000);
          if (!removalLocked) { pending = true; nextDelay = Math.min(nextDelay, 1000); return; }
          var removalTask = null;
          try { removalTask = JSON.parse(props.getProperty(queueKey) || '{}'); } catch (removalTaskErr) {}
          if (!removalTask || String(removalTask.token || '') !== token ||
              Number(removalTask.revision || 0) !== revision ||
              dashboardTradeMutationLeaseError_(props, tid, 'projectionRemoval', '')) {
            pending = true; nextDelay = Math.min(nextDelay, 1000); return;
          }
          var removalSheet = ssForProjection.getSheetByName('스케줄상세');
          if (!removalSheet) throw new Error('제외 투영 검증용 스케줄상세 시트 없음');
          var liveRemovalRows = removalSheet.getLastRow() > 1
            ? removalSheet.getRange(2, 1, removalSheet.getLastRow() - 1, 2).getDisplayValues() : [];
          var presentRemovalIds = {};
          liveRemovalRows.forEach(function(row) {
            if (String(row[1] || '').trim() === tid) presentRemovalIds[String(row[0] || '').trim()] = true;
          });
          absentRemovalIds = task.removeScheduleIds.filter(function(id) { return !presentRemovalIds[id]; });
          if (absentRemovalIds.length) {
            props.setProperty(removalLeaseKey, JSON.stringify({ token: token + ':' + revision, at: Date.now() }));
            removalClaimed = true;
          }
        } finally {
          if (removalLocked) try { removalLock.releaseLock(); } catch (removalReleaseErr) {}
        }
        try {
          if (absentRemovalIds.length) {
            var removed = typeof supaMarkScheduleItemsRemoved_ === 'function'
              ? supaMarkScheduleItemsRemoved_(tid, absentRemovalIds)
              : { ok: false, error: 'Supabase 품목 제외 함수 없음' };
            if (!removed || !removed.ok) ok = false;
          }
        } finally {
          if (removalClaimed) clearDashboardMutationLease_(props, removalLeaseKey, token + ':' + revision);
        }
      }
    } catch (projectionErr) {
      ok = false;
      projectionFailure = String(projectionErr.message || projectionErr).replace(/https?:\/\/\S+/g, '[url]').slice(0, 500);
      Logger.log('장비 상태 투영 실패(' + tid + '): ' + projectionErr.message);
    }

    var commitLock = LockService.getScriptLock();
    var commitLocked = false;
    try {
      commitLocked = commitLock.tryLock(1000);
      if (!commitLocked) {
        if (returnProjectionClaimed) clearDashboardReturnProjectionLease_(props, tid, token, revision);
        pending = true;
        return;
      }
      var currentRaw = String(props.getProperty(queueKey) || '');
      var current = null;
      try { current = JSON.parse(currentRaw || '{}'); } catch (currentErr) {}
      if (!current || String(current.token || '') !== token || Number(current.revision || 0) !== revision) {
        clearDashboardReturnProjectionLease_(props, tid, token, revision);
        pending = true;
        nextDelay = Math.min(nextDelay, 1000);
        return;
      }
      if (ok) {
        props.deleteProperty(queueKey);
        clearDashboardMutationLease_(props, 'dashboardStructureMutation_' + tid, token);
      } else {
        current.lastAttemptStage = projectionStage;
        current.lastError = projectionStage + ': ' + (projectionFailure || '외부 저장 실패');
        current.attempts = Number(current.attempts || 0) + 1;
        current.at = Date.now();
        if (current.attempts >= DASHBOARD_STRUCTURE_MAX_ATTEMPTS_) {
          current.failed = false;
          current.degraded = true;
          current.lastError = '외부 저장 반복 실패 — 30분 뒤 자동 재시도';
          current.nextAt = current.at + 30 * 60 * 1000;
          nextDelay = Math.min(nextDelay, 30 * 60 * 1000);
          pending = true;
          // 일반 장비 편집은 이 큐에 막히지 않는다. lease는 진단용으로만 지우고
          // queue token과 작업 payload는 다음 자동/사용자 재시도까지 그대로 보존한다.
          clearDashboardMutationLease_(props, 'dashboardStructureMutation_' + tid, token);
          Logger.log('장비 상태 투영 반복 실패(자동 재시도): ' + tid + ' / ' + current.lastError);
        } else {
          var backoff = Math.min(5 * 60 * 1000, 5000 * Math.pow(2, Math.min(current.attempts - 1, 6)));
          current.nextAt = current.at + backoff;
          nextDelay = Math.min(nextDelay, backoff);
          pending = true;
        }
        props.setProperty(queueKey, JSON.stringify(current));
        if (!current.degraded) {
          props.setProperty('dashboardStructureMutation_' + tid, JSON.stringify({ token: token, at: current.at }));
        }
      }
    } finally {
      if (commitLocked) {
        if (returnProjectionClaimed) clearDashboardReturnProjectionLease_(props, tid, token, revision);
        try { commitLock.releaseLock(); } catch (releaseErr) {}
      }
    }
  });
  // 수동/HTTP 복구는 정확한 기존 작업만 소비하고 전역 트리거를 지우지 않는다.
  if (scoped) {
    if (pending) ensureDashboardStructureProjectionTrigger_(nextDelay);
    return;
  }
  if (pending) ensureDashboardStructureProjectionTrigger_(nextDelay);
  else {
    props.deleteProperty(DASHBOARD_STRUCTURE_TRIGGER_PROP_);
    try {
      ScriptApp.getProjectTriggers().forEach(function(trigger) {
        if (trigger.getHandlerFunction() === 'flushDashboardStructureProjectionQueue_') ScriptApp.deleteTrigger(trigger);
      });
    } catch (cleanupErr) {}
  }
}

/** 앱 자동 복구용. 반출 후에는 현재 시트 품목을 기존 불변 기준선과 정확히
 * 교차 검증한 뒤만 누락 행을 복구한다. 외부 HTTP는 내구 큐 worker가 잠금 밖에서 수행한다. */
function repairDashboardTradeProjection_(tid, removedScheduleIds, statusOnly, options) {
  tid = String(tid || '').trim();
  if (!tid) return { error: '거래ID 필수' };
  if (statusOnly === true) return readDashboardTradeProjectionState_(tid);
  options = options || {};
  if (options.drainPending === true) {
    if (!/^\d{6}-\d{3,}$/.test(tid)) return { error: '정확한 거래ID 필수' };
    if (removedScheduleIds !== undefined) return { error: '기존 작업 실행에는 새 제외 ID를 함께 전달할 수 없습니다.' };
    flushDashboardStructureProjectionQueue_(tid);
    var drainState = readDashboardTradeProjectionState_(tid);
    drainState.statusOnly = false;
    drainState.drainPerformed = true;
    drainState.projectionPending = !!drainState.queue;
    return drainState;
  }
  var explicitRemovals = removedScheduleIds === undefined ? [] : removedScheduleIds;
  if (!Array.isArray(explicitRemovals) || explicitRemovals.length > 100) {
    return { error: '복구할 제외 스케줄ID는 100개 이하 배열이어야 합니다.' };
  }
  var removalSeen = {};
  for (var eri = 0; eri < explicitRemovals.length; eri++) {
    var removalId = explicitRemovals[eri];
    if (typeof removalId !== 'string' || !/^\d{6}-\d{3}-\d+$/.test(removalId) ||
        removalId.indexOf(tid + '-') !== 0 || removalSeen[removalId]) {
      return { error: '같은 거래의 중복 없는 정확한 스케줄ID가 필요합니다.' };
    }
    removalSeen[removalId] = true;
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sched = ss.getSheetByName('스케줄상세');
  if (!sched) return { error: '스케줄상세 시트 없음' };
  var rowsByTid = getDashboardRowsByTradeId_(sched, tid);
  if (!rowsByTid[tid] || !rowsByTid[tid].length) return { error: '복구할 스케줄 행 없음: ' + tid };
  var groups = getDashboardSearchGroupsForIds_(sched, [tid], rowsByTid);
  var group = groups[tid];
  var props = villageScriptProperties_();
  var localCheckoutStarted = isDashboardTradeCheckoutStarted_(ss, tid);
  var durableCheckout = typeof supaGetCheckoutBaselineState_ === 'function'
    ? supaGetCheckoutBaselineState_(tid)
    : { ok: false, error: 'Supabase 반출 상태 조회 함수 없음', started: false, items: [] };
  if (!durableCheckout || !durableCheckout.ok) {
    return { error: '장비 복구 안전 상태를 확인하지 못했습니다: ' + String(durableCheckout && durableCheckout.error || '조회 실패') };
  }
  var checkoutStarted = localCheckoutStarted || !!durableCheckout.started;
  if (explicitRemovals.length && (checkoutStarted || durableCheckout.tradeFound !== true ||
      durableCheckout.returnDone === true || durableCheckout.contractStatus === '반납완료')) {
    return { error: '반출 전 거래의 권위 상태가 확인된 경우에만 제외 투영을 복구할 수 있습니다.' };
  }
  var baselineItems = checkoutStarted
    ? getDashboardReturnCheckableItems_(group && group.equipments || [])
    : [];
  if (checkoutStarted && !baselineItems.length) {
    return { error: '반출 기준선을 검증할 품목이 없습니다: ' + tid };
  }
  var existingBaselineItems = durableCheckout.items || [];
  // 이미 반납완료된 거래(레거시 흐름으로 닫힘)는 오늘 시트값으로 기준선을 새로 만들면
  // 닫힌 카드가 '확인필요'로 되살아난다. 복구하지 않고 그대로 둔다.
  var tradeAlreadyCompleted = durableCheckout.returnDone === true ||
    String(durableCheckout.contractStatus || '').trim() === '반납완료';
  var allowEmptyRecovery = checkoutStarted && !existingBaselineItems.length &&
    !tradeAlreadyCompleted &&
    canDashboardRecoverMissingCheckoutBaseline_(tid, props, baselineItems);
  if (checkoutStarted && !existingBaselineItems.length && !allowEmptyRecovery) {
    if (tradeAlreadyCompleted) {
      return { success: true, tradeId: tid, skipped: true, reason: '이미 반납완료된 거래 — 기준선 재생성 생략' };
    }
    return { error: '반출 기준선이 없어 자동 복구를 중단했습니다: ' + tid };
  }
  if (checkoutStarted && existingBaselineItems.length) {
    var currentIds = baselineItems.map(function(item) { return String(item.scheduleId || '').trim(); }).filter(Boolean).sort();
    var baselineIds = existingBaselineItems.map(function(item) { return String(item.schedule_id || '').trim(); }).filter(Boolean).sort();
    if (currentIds.join('|') !== baselineIds.join('|')) {
      return { error: '현재 품목과 반출 기준선이 달라 자동 복구를 중단했습니다: ' + tid };
    }
  }

  var lock = LockService.getScriptLock();
  var locked = false;
  var projectionQueued = false;
  try {
    locked = lock.tryLock(1000);
    if (!locked) return { error: '다른 거래 변경 처리 중입니다.', code: 'BUSY', retryable: true };
    var blocked = dashboardTradeMutationLeaseError_(props, tid, 'structure', '');
    if (blocked) return blocked;
    // 시트 삭제를 재실행하지 않는다. 명시된 제외 ID가 현재 시트에 없는지 같은
    // 구조 변경 잠금 안에서 재검증하고, 그 정확한 ID의 앱 tombstone만 복구한다.
    if (explicitRemovals.length) {
      var currentRows = sched.getRange(2, 1, sched.getLastRow() - 1, 2).getDisplayValues();
      if (currentRows.some(function(row) {
        return String(row[1] || '').trim() === tid && removalSeen[String(row[0] || '').trim()];
      })) return { error: '시트에 현재 존재하는 스케줄 행은 제외 투영으로 복구할 수 없습니다.' };
    }
    var projection = {
      syncStructure: true,
      baselineItems: baselineItems,
      baselineExact: checkoutStarted,
      baselineAllowEmptyRecovery: allowEmptyRecovery
    };
    if (explicitRemovals.length) projection.removeScheduleIds = explicitRemovals.slice();
    var token = scheduleDashboardStructureProjectionUnderLock_(tid, projection);
    projectionQueued = true;
    return { success: true, tradeId: tid, projectionPending: true, token: token };
  } finally {
    if (locked) try { lock.releaseLock(); } catch (releaseErr) {}
    if (projectionQueued) ensureDashboardStructureProjectionTrigger_();
  }
}

/** 내부 운영용 읽기 전용 진단. 큐/claim을 수정하거나 외부 쓰기를 실행하지 않는다. */
function readDashboardTradeProjectionState_(tid) {
  if (!/^\d{6}-\d{3,}$/.test(tid)) return { error: '정확한 거래ID 필수' };
  var props = villageScriptProperties_();
  var raw = props.getProperty(DASHBOARD_STRUCTURE_QUEUE_PREFIX_ + tid);
  var queue = null;
  if (raw) {
    try {
      var task = JSON.parse(raw);
      var exactIds = function(ids) {
        return Array.isArray(ids) ? ids.filter(function(id) {
          return typeof id === 'string' && id.indexOf(tid + '-') === 0 && /^\d{6}-\d{3,}-\d+$/.test(id);
        }).slice(0, 200) : [];
      };
      queue = { revision: Number(task.revision || 0), attempts: Number(task.attempts || 0),
        at: Number(task.at || 0), nextAt: Number(task.nextAt || 0), degraded: !!task.degraded,
        lastAttemptStage: String(task.lastAttemptStage || ''),
        lastError: String(task.lastError || '').replace(/https?:\/\/\S+/g, '[url]').slice(0, 500),
        addedScheduleIds: exactIds(task.addedScheduleIds), removeScheduleIds: exactIds(task.removeScheduleIds),
        hasReturnState: !!task.returnState, syncStructure: !!task.syncStructure };
    } catch (parseErr) { queue = { parseError: true }; }
  }
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('스케줄상세');
  var rows = sheet && sheet.getLastRow() > 1
    ? sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getDisplayValues() : [];
  var sourceScheduleIds = rows.filter(function(row) { return String(row[1] || '').trim() === tid; })
    .map(function(row) { return String(row[0] || '').trim(); });
  var now = Date.now();
  var batch = planDashboardStructureProjectionBatch_(props.getProperties(), now);
  var targetQueueKey = DASHBOARD_STRUCTURE_QUEUE_PREFIX_ + tid;
  var claims = [];
  var setupClosing = String(props.getProperty('setupClosing_' + tid) || '');
  if (setupClosing) {
    var setupAt = Number(setupClosing.split('|')[0]) || 0;
    claims.push({ kind: 'setupClosing_', ageMs: now - setupAt, expired: now - setupAt >= DASHBOARD_SETUP_CLOSING_LEASE_MS_ });
  }
  ['registeredTradePriceMutation_', 'checkoutItemMutation_', 'returnMutation_', 'dashboardAuxMutation_',
    'dashboardRemovalProjectionInFlight_', DASHBOARD_RETURN_PROJECTION_LEASE_PREFIX_].forEach(function(prefix) {
    var lease = readDashboardMutationLease_(props, prefix + tid);
    var ttl = prefix === DASHBOARD_RETURN_PROJECTION_LEASE_PREFIX_
      ? DASHBOARD_RETURN_PROJECTION_LEASE_MS_ : DASHBOARD_MUTATION_LEASE_MS_;
    if (lease) claims.push({ kind: prefix, ageMs: now - lease.at, expired: now - lease.at >= ttl });
  });
  var triggerCount = ScriptApp.getProjectTriggers().filter(function(trigger) {
    return trigger.getHandlerFunction() === 'flushDashboardStructureProjectionQueue_';
  }).length;
  return { success: true, statusOnly: true, tradeId: tid, measuredAt: now,
    queue: queue, sourceScheduleIds: sourceScheduleIds, claims: claims, triggerCount: triggerCount,
    triggerScheduledAt: Number(props.getProperty(DASHBOARD_STRUCTURE_TRIGGER_PROP_) || 0),
    queueStats: { total: batch.total, due: batch.dueKeys.length, future: batch.futureCount,
      targetPosition: batch.allKeys.indexOf(targetQueueKey), targetDuePosition: batch.dueKeys.indexOf(targetQueueKey),
      targetInNextBatch: batch.keys.indexOf(targetQueueKey) >= 0 } };
}

function normalizeDashboardMutationId_(value) {
  var id = String(value || '').trim();
  if (!id) return '';
  if (id.length > 120 || !/^[A-Za-z0-9_.:-]+$/.test(id)) return '';
  return id;
}

function dashboardMutationLogKey_(tid, scope) {
  var input = String(scope || '');
  var hash = 2166136261;
  for (var i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return DASHBOARD_MUTATION_LOG_PREFIX_ + String(tid || '').trim() + '_' + (hash >>> 0).toString(36);
}

function readDashboardMutationLog_(props, tid, scope) {
  var raw = props.getProperty(dashboardMutationLogKey_(tid, scope));
  if (!raw) return [];
  try {
    var parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    return [];
  }
}

/** 거래/품목별로 나눈 idempotency log의 빈 키를 주기적으로 제거해 Properties quota를 지킨다. */
function cleanupExpiredDashboardMutationLogs_(props) {
  // beginDashboardMutation_ filters the current scope by TTL. There is no
  // settings quota to reclaim after cutover, so retain other scopes for audit.
  if (props.__villageRoutedStorage) return;
  try {
    var cache = CacheService.getScriptCache();
    if (cache.get('dashboardMutationCleanup_v2')) return;
    cache.put('dashboardMutationCleanup_v2', '1', 300);
    var all = props.getProperties();
    var now = Date.now();
    Object.keys(all).forEach(function(key) {
      if (key.indexOf(DASHBOARD_MUTATION_LOG_PREFIX_) !== 0) return;
      var log = [];
      try { log = JSON.parse(all[key] || '[]'); } catch (err) {}
      if (!Array.isArray(log)) log = [];
      var fresh = log.filter(function(entry) {
        return entry && now - Number(entry.at || 0) < DASHBOARD_MUTATION_LOG_TTL_MS_;
      });
      if (!fresh.length) props.deleteProperty(key);
      else if (fresh.length !== log.length) props.setProperty(key, JSON.stringify(fresh));
    });
  } catch (cleanupErr) {}
}

/** 반드시 ScriptLock 안에서 호출. committed 중복과 더 최신 mutation 뒤의 stale retry는 skip한다. */
function beginDashboardMutation_(props, tid, mutationId, scope, target, clientCreatedAt, clientInstanceId, clientSequence) {
  mutationId = normalizeDashboardMutationId_(mutationId);
  if (!mutationId) return { legacy: true, skip: false };
  clientCreatedAt = Math.max(0, Number(clientCreatedAt) || 0);
  clientInstanceId = String(clientInstanceId || '').trim().slice(0, 120);
  clientSequence = Math.max(0, Number(clientSequence) || 0);
  cleanupExpiredDashboardMutationLogs_(props);
  var now = Date.now();
  var log = readDashboardMutationLog_(props, tid, scope).filter(function(entry) {
    return entry && now - Number(entry.at || 0) < DASHBOARD_MUTATION_LOG_TTL_MS_;
  });
  var found = -1;
  for (var i = 0; i < log.length; i++) {
    if (String(log[i].id || '') === mutationId) { found = i; break; }
  }
  if (found >= 0) {
    var entry = log[found];
    if (String(entry.target || '') !== String(target || '')) {
      return { error: '같은 mutationId가 다른 변경에 사용되었습니다.' };
    }
    var laterSameScope = log.length > found + 1 ? log[log.length - 1] : null;
    var hasLater = !!laterSameScope;
    return {
      duplicate: true,
      skip: entry.state === 'committed' || hasLater,
      pendingLater: hasLater && laterSameScope.state !== 'committed'
    };
  }
  var previousEntry = log.length ? log[log.length - 1] : null;
  log.push({
    id: mutationId,
    target: String(target || ''),
    state: 'pending',
    at: now,
    clientAt: clientCreatedAt,
    clientId: clientInstanceId,
    clientSeq: clientSequence
  });
  var serialized = JSON.stringify(log);
  if (serialized.length > 8000) return { error: '같은 항목을 너무 빠르게 반복 변경했습니다. 잠시 후 다시 시도해주세요.' };
  props.setProperty(dashboardMutationLogKey_(tid, scope), serialized);
  return {
    duplicate: false,
    skip: false,
    previousTarget: previousEntry ? String(previousEntry.target || '') : '',
    previousClientAt: previousEntry ? Math.max(0, Number(previousEntry.clientAt) || 0) : 0,
    previousClientId: previousEntry ? String(previousEntry.clientId || '') : '',
    previousClientSeq: previousEntry ? Math.max(0, Number(previousEntry.clientSeq) || 0) : 0
  };
}

/** 반드시 ScriptLock 안에서 호출. */
function commitDashboardMutation_(props, tid, mutationId, scope) {
  mutationId = normalizeDashboardMutationId_(mutationId);
  if (!mutationId) return;
  var log = readDashboardMutationLog_(props, tid, scope);
  for (var i = 0; i < log.length; i++) {
    if (String(log[i].id || '') === mutationId) {
      log[i].state = 'committed';
      log[i].at = Date.now();
      props.setProperty(dashboardMutationLogKey_(tid, scope), JSON.stringify(log));
      return;
    }
  }
}

function dashboardCompletionRevisionKey_(tid, scope) {
  return 'dashboardCompletionRevision_' + String(scope || '').trim() + '_' + String(tid || '').trim();
}


/** Script Properties 용량 초과 여부 */
function isScriptPropertiesQuotaError_(err) {
  var msg = String(err && err.message ? err.message : err || '');
  return /속성 저장용량|storage quota|Argument too large|Exceeded maximum|LIMIT_EXCEEDED/i.test(msg);
}

/**
 * Supabase 정본이 있는 반출 체크 mirror와 폐기된 인덱스만 회수한다.
 * 잠금 밖에서도 호출되므로 lease/operation receipt의 수명은 여기서 판단하지 않는다.
 * 완료 응답·반납 검수 증거·복원 상태는 직접 참조되는 내구 데이터이므로 보존한다.
 */
function reclaimDashboardScriptProperties_(props, options) {
  options = options || {};
  props = props || villageScriptProperties_();
  var dryRun = options.dryRun === true;
  var keepDays = Math.max(0, Number(options.keepDays) || 14);
  var now = new Date();
  var cutoff = new Date(now.getTime() - keepDays * 24 * 60 * 60 * 1000);
  var yy = String(cutoff.getFullYear()).slice(-2);
  var mm = ('0' + (cutoff.getMonth() + 1)).slice(-2);
  var dd = ('0' + cutoff.getDate()).slice(-2);
  var cutoffYYMMDD = options.cutoffYYMMDD || (yy + mm + dd);

  var all;
  try { all = props.getProperties() || {}; } catch (readErr) { return { ok: false, error: String(readErr), deleted: 0 }; }
  var keys = Object.keys(all);
  // Projection payloads and their coordination records are never reclamation candidates.
  // Also retain checkout mirrors while accepted structural work remains pending.
  var queuedTrades = Object.create(null);
  keys.forEach(function(key) {
    if (!/^dashboardStructureQueue_/.test(key)) return;
    var match = key.match(/(\d{6}-\d{3,})$/);
    if (match) queuedTrades[match[1]] = true;
  });
  function preservePendingProjection(key) {
    var match = key.match(/^(?:itemCheck|itemCheckQty)_(\d{6}-\d{3,})-.+_(?:checkout|checkin)$/);
    if (!match) return false;
    if (queuedTrades[match[1]]) return true;
    // A queue may arrive after the initial property snapshot.
    try { return props.getProperty(DASHBOARD_STRUCTURE_QUEUE_PREFIX_ + match[1]) != null; }
    catch (readPendingError) { return true; }
  }
  var toDelete = [];
  keys.forEach(function(k) {
    var retiredIndex =
      k.indexOf(DASHBOARD_RETIRED_PHOTO_PROPERTY_CHUNK_PREFIX_ || 'dashboardRetiredPhotoChunk_') === 0 ||
      k === (DASHBOARD_RETIRED_PHOTO_PROPERTY_MANIFEST_KEY_ || 'dashboardRetiredPhotoManifest');
    // itemCheck_*_checkin contains identity-bound inspection evidence, not a mirror.
    // itemCheckQty_*_checkin has no remaining readers/writers; only legacy cleanup uses it.
    var disposableMirror = /^itemCheck_\d{6}-\d{3,}-.+_checkout$/.test(k) ||
      /^itemCheckQty_\d{6}-\d{3,}-.+_checkin$/.test(k);
    if ((!retiredIndex && !disposableMirror) || preservePendingProjection(k)) return;
    if (retiredIndex) {
      toDelete.push(k);
      return;
    }

    var yymmdd = '';
    var m = k.match(/(\d{6})-\d{3}/);
    if (m) yymmdd = m[1];
    if (!yymmdd) {
      var m2 = k.match(/_(\d{6})(?:_|$)/);
      if (m2) yymmdd = m2[1];
    }
    if (yymmdd && yymmdd < cutoffYYMMDD) {
      toDelete.push(k);
      return;
    }
    if (options.aggressive === true && disposableMirror) {
      toDelete.push(k);
    }
  });

  // 중복 제거
  var seen = {};
  toDelete = toDelete.filter(function(k) {
    if (seen[k]) return false;
    seen[k] = true;
    return true;
  });

  var deletedCount = 0;
  if (!dryRun) {
    toDelete.forEach(function(k) {
      if (preservePendingProjection(k)) return;
      try {
        if (props.getProperty(k) !== all[k]) return;
        props.deleteProperty(k);
        deletedCount++;
      } catch (delErr) {}
    });
  }
  var remaining = 0;
  try { remaining = Object.keys(props.getProperties() || {}).length; } catch (e) {}
  return {
    ok: true,
    dryRun: dryRun,
    cutoffYYMMDD: cutoffYYMMDD,
    deleted: deletedCount,
    wouldDelete: toDelete.length,
    remaining: remaining,
    sample: toDelete.slice(0, 20)
  };
}

/** setProperty 실패 시 1회 회수 후 재시도. 그래도 실패하면 throw 없이 false */
function trySetScriptProperty_(props, key, value) {
  try {
    props.setProperty(key, value);
    return true;
  } catch (err) {
    if (props.__villageRoutedStorage) throw err;
    if (!isScriptPropertiesQuotaError_(err)) throw err;
    try { reclaimDashboardScriptProperties_(props, { keepDays: 7, aggressive: true }); } catch (reclaimErr) {}
    try {
      props.setProperty(key, value);
      return true;
    } catch (err2) {
      Logger.log('ScriptProperties set 포기: ' + key + ' / ' + (err2 && err2.message ? err2.message : err2));
      return false;
    }
  }
}

function trySetScriptProperties_(props, values) {
  try {
    props.setProperties(values, false);
    return true;
  } catch (err) {
    if (props.__villageRoutedStorage) throw err;
    if (!isScriptPropertiesQuotaError_(err)) throw err;
    try { reclaimDashboardScriptProperties_(props, { keepDays: 7, aggressive: true }); } catch (reclaimErr) {}
    try {
      props.setProperties(values, false);
      return true;
    } catch (err2) {
      // 개별 키로 한 번 더
      var ok = true;
      Object.keys(values || {}).forEach(function(k) {
        if (!trySetScriptProperty_(props, k, values[k])) ok = false;
      });
      return ok;
    }
  }
}

function tryDeleteScriptProperty_(props, key) {
  try { props.deleteProperty(key); return true; } catch (err) {
    if (!isScriptPropertiesQuotaError_(err)) return false;
    try { reclaimDashboardScriptProperties_(props, { keepDays: 7, aggressive: true }); } catch (e) {}
    try { props.deleteProperty(key); return true; } catch (err2) { return false; }
  }
}


function nextDashboardCompletionRevision_(props, tid, scope) {
  var key = dashboardCompletionRevisionKey_(tid, scope);
  var previous = 0;
  try { previous = Number(props.getProperty(key) || 0); } catch (readErr) {
    if (props.__villageRoutedStorage) throw readErr;
    previous = 0;
  }
  var next = Math.max(Date.now(), isFinite(previous) ? previous + 1 : 1);
  // 속성 용량이 가득 차도 completionRevision 자체는 반환해야 앱 서버 CAS가 진행된다.
  trySetScriptProperty_(props, key, String(next));
  return next;
}

function ensureDashboardCompletionRevision_(props, tid, scope) {
  var current = Number(props.getProperty(dashboardCompletionRevisionKey_(tid, scope)) || 0);
  return isFinite(current) && current > 0
    ? current
    : nextDashboardCompletionRevision_(props, tid, scope);
}

function dashboardSetupCanonicalResult_(tid, props) {
  var done = props.getProperty('setupDone_' + tid) === '1';
  var doneAt = done ? String(props.getProperty('setupDoneAt_' + tid) || '') : '';
  return {
    tid: tid,
    setupDone: done,
    setupDoneAt: doneAt,
    doneAt: doneAt,
    completionRevision: ensureDashboardCompletionRevision_(props, tid, 'setup'),
    deduped: true
  };
}

function dashboardReturnCanonicalResult_(tid, props) {
  var done = props.getProperty('returnDone_' + tid) === '1';
  var doneAt = done ? String(props.getProperty('returnDoneAt_' + tid) || '') : '';
  var status = done ? '반납완료' : '반출';
  try {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('계약마스터');
    var contract = getDashboardContractMapForIds_(sheet, [tid])[tid];
    if (contract && contract.contractStatus) status = String(contract.contractStatus);
  } catch (err) {}
  return {
    tid: tid,
    returnDone: done,
    returnDoneAt: doneAt,
    doneAt: doneAt,
    contractStatus: status,
    completionRevision: ensureDashboardCompletionRevision_(props, tid, 'return'),
    deduped: true
  };
}

/** Vercel이 Supabase에 확정한 반출 기준선과 현재 스케줄상세 목록의 동일성 증명. */
function dashboardCheckoutBaselineFingerprint_(tid, equipments) {
  tid = String(tid || '').trim();
  if (!tid || !Array.isArray(equipments) || !equipments.length) return '';
  var seen = {};
  var canonical = [];
  for (var i = 0; i < equipments.length; i++) {
    var eq = equipments[i] || {};
    var scheduleId = String(eq.scheduleId || eq.schedule_id || '').trim();
    var name = String(eq.name || '').trim();
    var qty = Number(eq.qty);
    var setName = String(eq.setName || eq.set_name || '').trim();
    if (!scheduleId || !name || !isFinite(qty) || Math.floor(qty) !== qty || qty <= 0 || seen[scheduleId]) return '';
    seen[scheduleId] = true;
    canonical.push({
      scheduleId: scheduleId,
      name: name,
      qty: qty,
      setName: setName,
      isHeader: !!(eq.isHeader || eq.is_set_header),
      // 스케줄상세 검색 행에는 isComponent 필드가 없으므로 C(세트명)와 D(장비명)
      // 구조로 동일하게 추론한다. 앱 mappers.ts의 stale flag 복구 규칙과 맞춘다.
      isComponent: !!(
        eq.isComponent || eq.is_component ||
        (setName && normalizeDashboardReturnSetKey_(setName) !== normalizeDashboardReturnSetKey_(name))
      ),
      onsite: !!eq.onsite
    });
  }
  canonical.sort(function(left, right) {
    return left.scheduleId < right.scheduleId ? -1 : (left.scheduleId > right.scheduleId ? 1 : 0);
  });
  var bytes = Utilities.computeDigest(
    Utilities.DigestAlgorithm.SHA_256,
    tid + '\n' + JSON.stringify(canonical),
    Utilities.Charset.UTF_8
  );
  return bytes.map(function(value) {
    var unsigned = value < 0 ? value + 256 : value;
    return ('0' + unsigned.toString(16)).slice(-2);
  }).join('');
}

function toggleSetupDone(tid, done, options) {
  if (!tid) return { error: "tid 필요" };
  tid = String(tid).trim();
  var key = 'setupDone_' + tid;
  var atKey = 'setupDoneAt_' + tid;
  var props = villageScriptProperties_();
  try {
    // 용량이 빡빡하면 완료 전에 휘발 속성을 비운다 (설정값 보존)
    var propCount = props.__villageRoutedStorage ? 0 : props.getKeys().length;
    if (propCount > 400) reclaimDashboardScriptProperties_(props, { keepDays: 10, aggressive: propCount > 450 });
  } catch (reclaimStartErr) {}
  var isDone = done === true || done === "true" || done === "1" || done === 1;
  var mutationId = normalizeDashboardMutationId_(options && options.mutationId);
  var remoteDoneAt = String(options && options.remoteDoneAt || '').trim();
  var closingKey = 'setupClosing_' + tid;
  var setupLeaseKey = 'setupMutation_' + tid;
  var closingMarked = false;
  var closingToken = '';
  var preserveClosingLease = false;
  try {
    // 완료/재오픈 모두 같은 거래 lease를 사용한다. 오래 걸리는 기준선 HTTP는 전역 잠금 밖에서
    // 실행하되 다른 기기의 품목 체크와 반대 전환은 lease에서 즉시 BUSY로 물러난다.
    var transitionLock = LockService.getScriptLock();
    var transitionLocked = false;
    try {
      transitionLocked = transitionLock.tryLock(1000);
      if (!transitionLocked) {
        return { error: '다른 반출 변경 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
      }
      var existingClosing = String(props.getProperty(closingKey) || '');
      var existingClosingAt = Number(existingClosing.split('|')[0]) || 0;
      var existingSetupLease = activeDashboardMutationLease_(props, setupLeaseKey);
      var sameSetupLease = !!(
        existingSetupLease && mutationId &&
        String(existingSetupLease.mutationId || '') === mutationId &&
        String(existingSetupLease.target || '') === (isDone ? '1' : '0')
      );
      if (existingClosing && Date.now() - existingClosingAt < DASHBOARD_SETUP_CLOSING_LEASE_MS_ && !sameSetupLease) {
        return { error: '같은 거래의 반출 상태를 처리 중입니다.', code: 'BUSY', retryable: true };
      }
      if (existingClosing && !sameSetupLease) props.deleteProperty(closingKey);
      var pendingItemCheckout = activeDashboardMutationLease_(props, 'checkoutItemMutation_' + tid);
      if (pendingItemCheckout) {
        return { error: '같은 거래의 품목 반출 체크를 저장 중입니다.', code: 'BUSY', retryable: true };
      }
      var pendingReturn = activeDashboardMutationLease_(props, 'returnMutation_' + tid);
      if (pendingReturn) {
        return { error: '같은 거래의 반납 상태를 처리 중입니다.', code: 'BUSY', retryable: true };
      }
      var mutation = beginDashboardMutation_(props, tid, mutationId, 'setup', isDone ? '1' : '0');
      if (mutation.error) return { error: mutation.error };
      if (mutation.skip) {
        if (mutation.pendingLater) {
          return { error: '더 최신 반출 변경을 처리 중입니다.', code: 'BUSY', retryable: true };
        }
        return dashboardSetupCanonicalResult_(tid, props);
      }
      if (sameSetupLease) {
        closingToken = String(existingSetupLease.token || existingClosing || '');
        trySetScriptProperty_(props, closingKey, closingToken);
      } else {
        closingToken = String(Date.now()) + '|' + (mutationId || String(Math.random()).slice(2));
        var setupLeaseWrites = {};
        setupLeaseWrites[setupLeaseKey] = JSON.stringify({
          token: closingToken,
          mutationId: mutationId,
          target: isDone ? '1' : '0',
          at: Date.now()
        });
        setupLeaseWrites[closingKey] = closingToken;
        trySetScriptProperties_(props, setupLeaseWrites);
      }
      closingMarked = true;
    } finally {
      if (transitionLocked) try { transitionLock.releaseLock(); } catch (transitionReleaseErr) {}
    }
    // 완료 버튼의 정본은 앱 서버가 Supabase에 한 번만 저장한다. GAS는 로컬 표시 상태만
    // 기록하며 기준선 생성/조회나 추가 UrlFetch를 하지 않는다. 구버전 호출은 다음 주기
    // 동기화가 수렴시키도록 dirty 표식만 남긴다.
    var doneAt = "";
    var completionRevision = nextDashboardCompletionRevision_(props, tid, 'setup');
    if (isDone) {
      doneAt = remoteDoneAt || formatDashboardDoneAt_(new Date());
      var completed = {};
      completed[key] = '1';
      completed[atKey] = doneAt;
      // 표시 캐시 — 실패해도 Supabase 정본 경로(앱 서버)는 계속 진행
      trySetScriptProperties_(props, completed);
    } else {
      tryDeleteScriptProperty_(props, key);
      tryDeleteScriptProperty_(props, atKey);
    }
    try { supaMarkTradeDirty_(tid); } catch (dirtyErr) {}
    var setupCommitLock = LockService.getScriptLock();
    var setupCommitLocked = false;
    try {
      setupCommitLocked = setupCommitLock.tryLock(1000);
      if (setupCommitLocked) {
        commitDashboardMutation_(props, tid, mutationId, 'setup');
        clearDashboardMutationLease_(props, setupLeaseKey, closingToken);
      }
    } catch (setupMutationCommitErr) {
      Logger.log('반출 mutation 완료표시 실패(정본 유지): ' + setupMutationCommitErr.message);
    } finally {
      if (setupCommitLocked) try { setupCommitLock.releaseLock(); } catch (setupCommitReleaseErr) {}
    }
    if (!setupCommitLocked) {
      preserveClosingLease = true;
      return { error: '반출완료 최종 반영 대기 중입니다.', code: 'BUSY', retryable: true };
    }
    invalidateDashboardCache();
    return {
      tid: tid,
      setupDone: isDone,
      setupDoneAt: doneAt,
      doneAt: doneAt,
      completionRevision: completionRevision
    };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  } finally {
    if (closingMarked && !preserveClosingLease) {
      try {
        if (props.getProperty(closingKey) === closingToken) props.deleteProperty(closingKey);
        clearDashboardMutationLease_(props, setupLeaseKey, closingToken);
      } catch (closingClearErr) {}
    }
  }
}

function normalizeDashboardReturnSetKey_(value) {
  return String(value || '').trim().replace(/\s+/g, '').toLowerCase();
}

function isDashboardRealReturnHeader_(header, rows) {
  if (!header) return false;
  var headerName = String(header.name || '').replace(/\s+/g, '');
  if (!headerName) return false;
  if (/세트|셋트|셋업|패키지|풀구성/.test(headerName)) return false;
  var headerKey = normalizeDashboardReturnSetKey_(header.name);
  for (var i = 0; i < rows.length; i++) {
    var rowKey = normalizeDashboardReturnSetKey_(rows[i].name);
    if (rowKey && (headerKey.indexOf(rowKey) >= 0 || rowKey.indexOf(headerKey) >= 0)) return false;
  }
  return true;
}

/** 대시보드와 같은 규칙으로 실제 반납 확인이 필요한 행만 뽑는다. */
function getDashboardReturnCheckableItems_(equipments) {
  var out = [];
  var groups = {};
  var order = [];
  (equipments || []).forEach(function(eq) {
    var setName = String(eq.setName || '').trim();
    if (!setName) {
      out.push(eq);
      return;
    }
    var key = normalizeDashboardReturnSetKey_(setName);
    if (!groups[key]) {
      groups[key] = { headers: [], rows: [] };
      order.push(key);
    }
    if (eq.isHeader) groups[key].headers.push(eq);
    else groups[key].rows.push(eq);
  });

  order.forEach(function(key) {
    var group = groups[key];
    if (group.rows.length === 0) {
      group.headers.forEach(function(header) { out.push(header); });
      return;
    }
    group.headers.forEach(function(header) {
      if (isDashboardRealReturnHeader_(header, group.rows)) out.push(header);
    });
    group.rows.forEach(function(row) { out.push(row); });
  });
  return out;
}

/** taken_qty 도입일 이전 거래만 반납 시점의 1회 기준선 복구를 허용한다. */
function isDashboardLegacyCheckoutBaselineTrade_(tid) {
  tid = String(tid || '').trim();
  return /^\d{6}-\d{3}$/.test(tid) && tid.substring(0, 6) <= '260714';
}

/**
 * taken_qty 배포 뒤 신규 누락 복구가 배포되기 전까지 생긴 전환기 거래.
 * 이 구간은 앱의 반출완료/품목체크 속성이 함께 유실된 건이 있어 날짜를 닫아 한정한다.
 */
function isDashboardCheckoutBaselineMigrationGapTrade_(tid) {
  tid = String(tid || '').trim();
  if (!/^\d{6}-\d{3}$/.test(tid)) return false;
  var tradeDate = tid.substring(0, 6);
  return tradeDate > '260714' && tradeDate <= '260726';
}

/**
 * 기준선이 통째로 누락된 거래의 안전한 1회 복구 조건.
 * 구형 거래는 기존 정책을 유지하고, 신규 거래는 반출완료 시각과 모든 현재 실제 품목의
 * 명시적 반출 체크가 함께 남아 있을 때만 복구한다. 일부 기준선이 남은 거래에는 호출하지 않는다.
 */
function canDashboardRecoverMissingCheckoutBaseline_(tid, props, currentCheckable) {
  if (isDashboardLegacyCheckoutBaselineTrade_(tid) ||
      isDashboardCheckoutBaselineMigrationGapTrade_(tid)) return true;
  if (getDashboardPropertyValue_(props, 'setupDone_' + tid) !== '1') return false;
  if (!String(getDashboardPropertyValue_(props, 'setupDoneAt_' + tid) || '').trim()) return false;
  if (!currentCheckable || !currentCheckable.length) return false;
  return currentCheckable.every(function(eq) {
    var scheduleId = String(eq.scheduleId || '').trim();
    return !!scheduleId && getDashboardPropertyValue_(props, 'itemCheck_' + scheduleId + '_checkout') === '1';
  });
}

function dashboardReturnIncompleteItems_(items, returnCounts) {
  return (items || []).filter(function(eq) {
    var expected = Number(String(eq.qty || 1).replace(/[^0-9.]/g, '')) || 1;
    var count = returnCounts && returnCounts[eq.scheduleId] || {};
    var accounted = Number(count.good || 0) + Number(count.damaged || 0) + Number(count.lost || 0);
    return accounted !== expected;
  }).map(function(eq) {
    var count = returnCounts && returnCounts[eq.scheduleId] || {};
    var accounted = Number(count.good || 0) + Number(count.damaged || 0) + Number(count.lost || 0);
    return {
      scheduleId: eq.scheduleId,
      name: eq.name,
      expected: Number(String(eq.qty || 1).replace(/[^0-9.]/g, '')) || 1,
      accounted: accounted
    };
  });
}

/**
 * 서버 최종 방어선: 모든 실제 품목에 명시적 반납 체크가 있어야 계약을 닫는다.
 * 클라이언트 화면을 우회한 호출과 레거시 화면에도 동일하게 적용된다.
 */
function assertDashboardReturnComplete_(tid, props) {
  props = props || villageScriptProperties_();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedSheet = ss.getSheetByName('스케줄상세');
  if (!schedSheet) return { error: '반납완료 차단: 스케줄상세 시트를 찾을 수 없습니다: ' + tid };

  // dashboard 검색 그룹은 취소 행을 화면에서 제외한다. 서버 완료 검증까지 그 필터를
  // 그대로 쓰면 품목을 취소로 바꿔 숨긴 뒤 계약을 닫을 수 있으므로 원본 행을 먼저 본다.
  // 전체 시트를 읽지 않고 TextFinder로 이 거래의 행 구간만 읽는다(반납완료 응답 속도).
  if (schedSheet.getLastRow() >= 2) {
    var tidRowNums = findDashboardRowsByValue_(schedSheet, 2, schedSheet.getLastRow(), tid);
    var rawRows = tidRowNums.length
      ? schedSheet.getRange(tidRowNums[0], 1, tidRowNums[tidRowNums.length - 1] - tidRowNums[0] + 1, 10).getDisplayValues()
      : [];
    var cancelledItems = rawRows.filter(function(row) {
      return String(row[1] || '').trim() === tid && String(row[9] || '').trim() === '취소';
    }).map(function(row) {
      return { scheduleId: String(row[0] || '').trim(), name: String(row[3] || '').trim() || '(장비명 없음)' };
    });
    if (cancelledItems.length) {
      return {
        error: '반납완료 차단: 취소 표시 품목 ' + cancelledItems.length + '건 — ' + cancelledItems.slice(0, 5).map(function(eq) { return eq.name; }).join(', '),
        cancelled: cancelledItems
      };
    }
  }

  var groups = getDashboardSearchGroupsForIds_(schedSheet, [tid]);
  var group = groups[tid];
  if (!group || !group.equipments || !group.equipments.length) {
    return { error: '반납완료 차단: 확인할 품목 기록이 없습니다: ' + tid };
  }

  var currentCheckable = getDashboardReturnCheckableItems_(group.equipments);
  var durable = typeof supaGetTradeReturnCounts_ === 'function'
    ? supaGetTradeReturnCounts_(tid)
    : { ok: false, error: '상세 수량 저장소 연결 함수 없음', returnCounts: {}, scheduleItems: [] };
  if (!durable || !durable.ok) {
    return {
      error: '반납완료 차단: 정상/파손/분실 상세 수량을 확인하지 못했습니다 — ' + String(durable && durable.error || '조회 실패')
    };
  }
  // 반출 순간 taken_qty가 고정된 Supabase 행이 불변 기준선이다. 현재 시트 qty/name을
  // 기준으로 삼으면 6→5 수정이나 행 삭제 뒤 5/5로 닫는 사고가 재발한다.
  var currentScheduleIds = {};
  currentCheckable.forEach(function(eq) {
    currentScheduleIds[String(eq.scheduleId || '').trim()] = true;
  });
  var allRecordedBaselineItems = (durable.scheduleItems || []).filter(function(item) {
    return Number(item.taken_qty || 0) > 0;
  });
  // taken_qty 기준선은 시트 행 삭제/checkout_state=excluded보다 우선한다. 예전
  // 클라이언트가 품목을 제외했어도 실제 반출된 물건의 반납 의무는 사라지지 않는다.
  var recordedBaselineItems = allRecordedBaselineItems.slice();

  // 기준선이 완전히 0건인 경우에만 복구한다. 구형 거래이거나, 신규 거래라도 반출완료 시각과
  // 모든 실제 품목의 명시적 반출 체크가 남아 있고 반납 수량까지 정확히 맞아야 한다.
  // 일부 기준선만 깨진 거래는 이 분기에 들어오지 않아 계속 실패-폐쇄한다.
  if (!allRecordedBaselineItems.length &&
      canDashboardRecoverMissingCheckoutBaseline_(tid, props, currentCheckable)) {
    var recoveryIncomplete = dashboardReturnIncompleteItems_(currentCheckable, durable.returnCounts);
    if (recoveryIncomplete.length) {
      return {
        error: '반납완료 차단: 미확인 품목 ' + recoveryIncomplete.length + '건 — ' +
          recoveryIncomplete.slice(0, 5).map(function(eq) { return eq.name; }).join(', '),
        incomplete: recoveryIncomplete
      };
    }
    var recoveredBaseline = typeof supaCaptureCheckoutBaseline_ === 'function'
      ? supaCaptureCheckoutBaseline_(tid, currentCheckable, true)
      : { ok: false, error: 'Supabase 반출 기준선 함수 없음' };
    if (!recoveredBaseline || !recoveredBaseline.ok) {
      return {
        error: '반납완료 차단: 반출 기준선 복구 실패 — ' +
          String(recoveredBaseline && recoveredBaseline.error || '저장 실패')
      };
    }
    durable = supaGetTradeReturnCounts_(tid);
    if (!durable || !durable.ok) {
      return {
        error: '반납완료 차단: 복구한 반출 기준선을 다시 확인하지 못했습니다 — ' +
          String(durable && durable.error || '조회 실패')
      };
    }
    allRecordedBaselineItems = (durable.scheduleItems || []).filter(function(item) {
      return Number(item.taken_qty || 0) > 0;
    });
    recordedBaselineItems = allRecordedBaselineItems.slice();
  }

  recordedBaselineItems = recordedBaselineItems.filter(function(item) {
    return Number(item.taken_qty || 0) > 0;
  });
  var checkable = recordedBaselineItems.filter(function(item) {
    return supaActualTakenQty_(item) > 0;
  }).map(function(item) {
    return {
      scheduleId: String(item.schedule_id || '').trim(),
      name: supaActualItemName_(item),
      qty: supaActualTakenQty_(item),
      recordedName: String(item.name || '').trim(),
      recordedQty: Number(item.taken_qty || 0),
      setName: String(item.set_name || '').trim(),
      isHeader: !!item.is_set_header,
      isComponent: !!item.is_component
    };
  });
  if (!checkable.length) {
    if (recordedBaselineItems.length) {
      // 기준선은 있으나 모든 품목이 actual_taken_qty=0으로 정정된 거래 — 실제 반출이
      // 없었다는 명시적 증거이므로 반납 의무가 없다. 하드 차단하면 영영 닫을 수 없다.
      return {
        success: true,
        checkedCount: 0,
        returnCountsSnapshot: durable.returnCounts || {},
        completedProofs: {},
        scheduleIds: (group.equipments || []).map(function(eq) { return String(eq.scheduleId || '').trim(); }).filter(Boolean)
      };
    }
    return { error: '반납완료 차단: 반출 순간의 불변 수량 기준선(taken_qty)이 없습니다: ' + tid };
  }

  var baselineById = {};
  recordedBaselineItems.forEach(function(item) {
    baselineById[String(item.schedule_id || '').trim()] = item;
  });
  // 예약 장비명·수량은 반출 후에도 수정할 수 있다. 반납 검수는 현재 예약값이 아니라
  // 반출 순간 Supabase에 고정한 실제 품목명·taken_qty를 계속 기준으로 삼는다.
  // 현재 시트에 새로 생긴 기준선 없는 행은 차단하되, 사라진 기준선 행은 위에서 계속
  // 반납 대상으로 유지한다.
  var baselineStructureChanged = currentCheckable.filter(function(current) {
    return !baselineById[String(current.scheduleId || '').trim()];
  });
  if (baselineStructureChanged.length) {
    return {
      error: '반납완료 차단: 반출 기준선 없는 품목 ' + baselineStructureChanged.length + '건 — ' +
        baselineStructureChanged.slice(0, 5).map(function(eq) { return eq.name || eq.scheduleId; }).join(', '),
      identityChanged: baselineStructureChanged
    };
  }
  var incomplete = dashboardReturnIncompleteItems_(checkable, durable.returnCounts);

  if (incomplete.length) {
    return {
      error: '반납완료 차단: 미확인 품목 ' + incomplete.length + '건 — ' + incomplete.slice(0, 5).map(function(eq) { return eq.name; }).join(', '),
      incomplete: incomplete
    };
  }
  // 오늘앱의 정상/파손/분실 상세가 유일한 내구 증거다. 최종 완료 시에만 레거시
  // 대시보드용 품목 체크 토큰을 한 번에 기록해 품목마다 GAS를 호출하지 않는다.
  var completedProofs = {};
  checkable.forEach(function(eq) {
    completedProofs['itemCheck_' + eq.scheduleId + '_checkin'] = dashboardReturnInspectionToken_(
      tid, eq.qty, eq.name, eq.setName, eq.isHeader
    );
  });
  return {
    success: true,
    checkedCount: checkable.length,
    returnCountsSnapshot: durable.returnCounts || {},
    completedProofs: completedProofs,
    // toggleReturnDone이 반출 체크 키 정리에 재사용 — 같은 그룹 스캔을 두 번 하지 않는다
    scheduleIds: (group.equipments || []).map(function(eq) { return String(eq.scheduleId || '').trim(); }).filter(Boolean)
  };
}

/** 수량 정정 시 과거 이진 체크와 거래 완료를 무효화해 새 수량으로 재검수하게 한다. */
function invalidateDashboardReturnInspectionForTrade_(tid, scheduleIds, reason) {
  try {
    tid = String(tid || '').trim();
    if (!tid) return { error: '반납 검수 무효화 실패: 거래ID 없음' };
    var props = villageScriptProperties_();
    (scheduleIds || []).forEach(function(scheduleId) {
      var sid = String(scheduleId || '').trim();
      if (!sid) return;
      props.deleteProperty('itemCheck_' + sid + '_checkin');
      props.deleteProperty('itemCheckQty_' + sid + '_checkin');
      props.deleteProperty('itemCheckProof_' + sid + '_checkin');
    });

    var shouldReopen = props.getProperty('returnDone_' + tid) === '1';
    var currentContractStatus = '';
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var contractSheet = ss.getSheetByName('계약마스터');
    if (contractSheet && contractSheet.getLastRow() >= 2) {
      var rows = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 10).getDisplayValues();
      for (var i = 0; i < rows.length; i++) {
        if (String(rows[i][0] || '').trim() !== tid) continue;
        currentContractStatus = String(rows[i][9] || '').trim();
        if (currentContractStatus === '반납완료') shouldReopen = true;
        break;
      }
    }

    var reopenedStatus = '';
    var reopenedResult = null;
    if (shouldReopen) {
      reopenedResult = setDashboardReturnContractStatus_(tid, false, props);
      if (reopenedResult && reopenedResult.error) return reopenedResult;
      reopenedStatus = String(reopenedResult && reopenedResult.status || '').trim();
    }
    props.deleteProperty('returnDone_' + tid);
    props.deleteProperty('returnDoneAt_' + tid);
    // Supabase HTTP는 호출자의 전역 ScriptLock 밖에 있는 거래별 내구 큐가 맡는다.
    // 응답이 끊겨도 큐/revision이 남아 재시도되고, 다른 장비 편집은 같은 큐에 합쳐진다.
    scheduleDashboardStructureProjectionUnderLock_(tid, {
      syncStructure: true,
      clearReturnCountIds: scheduleIds || [],
      returnState: {
        done: false,
        doneAt: null,
        status: reopenedStatus || currentContractStatus || '예약',
        returnCounts: null
      }
    });
    invalidateDashboardCache();
    return {
      success: true,
      tradeId: tid,
      reopened: shouldReopen,
      contractStatus: reopenedStatus,
      projectionPending: true,
      reason: String(reason || '')
    };
  } catch (err) {
    return { error: '반납 검수 무효화 실패: ' + (err && err.message ? err.message : String(err)) };
  }
}

/**
 * 거래ID 반납검수 완료 토글 (Dashboard 반납 카드 체크박스).
 */
function toggleReturnDone(tid, done, options) {
  if (!tid) return { error: "tid 필요" };
  tid = String(tid).trim();
  var key = 'returnDone_' + tid;
  var atKey = 'returnDoneAt_' + tid;
  var props = villageScriptProperties_();
  try {
    var propCount = props.__villageRoutedStorage ? 0 : props.getKeys().length;
    if (propCount > 400) reclaimDashboardScriptProperties_(props, { keepDays: 10, aggressive: propCount > 450 });
  } catch (reclaimStartErr) {}
  var isDone = done === true || done === "true" || done === "1" || done === 1;
  var mutationId = normalizeDashboardMutationId_(options && options.mutationId);
  var remoteDoneAt = String(options && options.remoteDoneAt || '').trim();
  var enforceExpectedReturnDoneAt = !isDone && !!(options && (
    options.enforceExpectedReturnDoneAt === true ||
    options.enforceExpectedReturnDoneAt === 1 ||
    options.enforceExpectedReturnDoneAt === '1' ||
    options.enforceExpectedReturnDoneAt === 'true'
  ));
  var expectedReturnDoneAt = String(options && options.expectedReturnDoneAt || '').trim();
  // force: 완료 검증을 건너뛰고 작업자 판단으로 종결한다(확인 다이얼로그 뒤에만 전달됨).
  // 카드는 반납완료 전까지 계속 살아있고 미확인 내역은 returnCounts에 그대로 남으므로,
  // 강제 차단 대신 사람이 결정하는 소프트 가드가 운영 정책이다.
  var force = !!(options && (options.force === true || options.force === 1 || options.force === '1' || options.force === 'true'));

  // 완료 버튼은 기준선/상세수량 HTTP 검증과 분리한다. 현장에서는 확인 순서가 바뀔 수
  // 있으므로 버튼 상태를 즉시 저장하고 상세 체크는 독립적인 보조 정보로 유지한다.
  var cleanupSids = [];
  if (isDone && force) {
    Logger.log('반납완료 강제 처리(작업자 확인): ' + tid);
    // 강제 종결은 나중에 감사할 수 있게 내구 마커를 남긴다 (성공/실패와 무관하게 시도 기록).
    try {
      props.setProperty('returnForced_v1_' + tid, JSON.stringify({
        at: Date.now(), mutationId: mutationId || ''
      }));
    } catch (forcedMarkErr) {}
  }
  if (isDone && !cleanupSids.length) {
    try { cleanupSids = listDashboardCheckoutItemCheckSids_(tid); } catch (sidErr) { cleanupSids = []; }
  }

  var returnLeaseKey = 'returnMutation_' + tid;
  var returnLeaseToken = '';
  var returnLease = null;
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    lockAcquired = lock.tryLock(1000);
    if (!lockAcquired) {
      return {
        error: '다른 반납 변경 처리 중입니다. 잠시 후 다시 시도해주세요.',
        code: 'BUSY',
        retryable: true
      };
    }
  } catch (lockErr) {
    return {
      error: '다른 반납 변경 처리 중입니다. 잠시 후 다시 시도해주세요.',
      code: 'BUSY',
      retryable: true
    };
  }

  try {
    var existingReturnLease = activeDashboardMutationLease_(props, returnLeaseKey);
    if (existingReturnLease) {
      var sameReturnLease = mutationId &&
        String(existingReturnLease.mutationId || '') === mutationId &&
        String(existingReturnLease.target || '') === (isDone ? '1' : '0');
      if (!sameReturnLease) {
        return { error: '같은 거래의 반납 상태를 처리 중입니다.', code: 'BUSY', retryable: true };
      }
      returnLeaseToken = String(existingReturnLease.token || '');
      returnLease = existingReturnLease;
    }
    var returnLeaseBlock = dashboardTradeMutationLeaseError_(props, tid, 'return', returnLeaseToken);
    if (returnLeaseBlock) return returnLeaseBlock;

    var mutation = beginDashboardMutation_(props, tid, mutationId, 'return', isDone ? '1' : '0');
    if (mutation.error) return { error: mutation.error };
    if (mutation.skip) {
      if (mutation.pendingLater) {
        return { error: '더 최신 반납 변경을 처리 중입니다.', code: 'BUSY', retryable: true };
      }
      return dashboardReturnCanonicalResult_(tid, props);
    }

    // 완료 화면에서 시작한 수량 정정만 재오픈할 수 있다. A의 재오픈 응답이 유실된 뒤
    // B가 새로 반납완료한 경우, A의 outbox 재시도가 B의 더 최신 완료를 되돌리지 못하도록
    // 관찰한 완료시각을 같은 ScriptLock 안에서 CAS한다. 같은 mutation lease의 응답 재확인은
    // 이미 이 CAS를 통과한 자기 작업이므로 그대로 이어간다.
    if (!returnLease && enforceExpectedReturnDoneAt) {
      var currentReturnDone = props.getProperty(key) === '1';
      var currentReturnDoneAt = String(props.getProperty(atKey) || '').trim();
      if (!currentReturnDone || !dashboardDoneAtMatches_(currentReturnDoneAt, expectedReturnDoneAt)) {
        var changedCanonical = dashboardReturnCanonicalResult_(tid, props);
        var canonicalStillDone = changedCanonical.returnDone === true ||
          String(changedCanonical.contractStatus || '') === '반납완료';
        // 이 요청은 CAS 거절로 아무 상태도 바꾸지 않았지만 pending log를 그대로 두면,
        // 앞선 직원의 완료 mutation 재확인이 이 항목을 pendingLater로 보고 TTL 동안 막힌다.
        // no-op committed로 마감해 양쪽 요청이 최신 canonical로 즉시 수렴하게 한다.
        try {
          commitDashboardMutation_(props, tid, mutationId, 'return');
        } catch (rejectCommitErr) {
          return {
            error: '오래된 반납 재오픈 요청 정리 중입니다. 잠시 후 다시 시도해주세요.',
            code: 'BUSY',
            retryable: true
          };
        }
        changedCanonical.returnDone = canonicalStillDone;
        changedCanonical.expectedReturnDoneAtMismatch = true;
        changedCanonical.expectedReturnDoneAt = expectedReturnDoneAt;
        changedCanonical.code = 'RETURN_COMPLETION_CHANGED';
        changedCanonical.conflict = canonicalStillDone;
        changedCanonical.rejectedMutationCommitted = true;
        return changedCanonical;
      }
    }

    if (!returnLease) {
      var previousDone = props.getProperty(key);
      var previousDoneAt = props.getProperty(atKey);
      var contractResult = setDashboardReturnContractStatus_(tid, isDone, props, { skipCompletionCheck: isDone });
      if (contractResult && contractResult.error) return contractResult;
      var doneAt = isDone ? (remoteDoneAt || formatDashboardDoneAt_(new Date())) : "";
      if (isDone) {
        trySetScriptProperty_(props, key, '1');
        trySetScriptProperty_(props, atKey, doneAt);
      } else {
        props.deleteProperty(key);
        props.deleteProperty(atKey);
      }
      returnLeaseToken = (mutationId || String(Math.random()).slice(2)) + ':return:' + Date.now();
      returnLease = {
        token: returnLeaseToken,
        mutationId: mutationId,
        target: isDone ? '1' : '0',
        at: Date.now(),
        completionRevision: nextDashboardCompletionRevision_(props, tid, 'return'),
        doneAt: doneAt,
        previousDone: previousDone,
        previousDoneAt: previousDoneAt,
        contractResult: {
          success: !!contractResult.success,
          tradeId: contractResult.tradeId,
          row: contractResult.row,
          previousStatus: contractResult.previousStatus || '',
          previousPrevStatus: contractResult.previousPrevStatus == null ? null : contractResult.previousPrevStatus,
          status: contractResult.status
        }
      };
      props.setProperty(returnLeaseKey, JSON.stringify(returnLease));
    }
  } finally {
    if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }

  // 앱 서버가 이 GAS 응답의 canonical 상태를 Supabase에 저장한다. GAS에서는 같은
  // 상태를 UrlFetch로 중복 저장하지 않는다. 구버전 호출은 dirty 동기화가 수렴시킨다.
  try { supaMarkTradeDirty_(tid); } catch (dirtyErr) {}

  var commitLock = LockService.getScriptLock();
  var commitLocked = false;
  var projectionNeedsTrigger = false;
  try {
    commitLocked = commitLock.tryLock(2000);
    if (!commitLocked) {
      return { error: '반납 상태 최종 반영 대기 중입니다.', code: 'BUSY', retryable: true };
    }
    var commitLease = activeDashboardMutationLease_(props, returnLeaseKey);
    if (!commitLease || String(commitLease.token || '') !== returnLeaseToken) {
      return { error: '반납 상태 최종 반영 순서가 바뀌었습니다.', code: 'BUSY', retryable: true };
    }
      // 레거시 이진 체크 증거는 CAS 완료가 성공한 뒤에만 남긴다.
      // quota 정리는 완료 CAS 뒤의 보조 정리다. CAS가 실패하면 반출 체크 증거를 보존한다.
      if (isDone) {
        try {
          cleanupSids.forEach(function(sid) { props.deleteProperty('itemCheck_' + sid + '_checkout'); });
        } catch (cleanupErr) {
          Logger.log('반출 체크 정리 실패(완료 유지): ' + cleanupErr.message);
        }
      }
      try { commitDashboardMutation_(props, tid, mutationId, 'return'); } catch (mutationCommitErr) {
        // 정본은 이미 Sheet+Supabase에 확정됐다. pending 로그를 남기면 같은 ID 재시도가
        // 최신 mutation 유무를 보고 안전하게 재적용/skip하므로 완료 자체는 되돌리지 않는다.
        Logger.log('반납 mutation 완료표시 실패(정본 유지): ' + mutationCommitErr.message);
      }
      // 이 직접 CAS가 현재 정본이다. 이전 구조 큐에 남은 returnState가 뒤늦게
      // 완료/재오픈을 되돌리지 못하도록 동일 ScriptLock 안에서 제거한다.
      projectionNeedsTrigger = acknowledgeDashboardReturnProjection_(props, tid);
      clearDashboardMutationLease_(props, returnLeaseKey, returnLeaseToken);
      // GAS가 Sheet와 Supabase를 함께 확정했고, dirty 동기화는 추가 수렴 안전망으로만 남긴다.
      try { supaMarkTradeDirty_(tid); } catch (dirtyErr) {}
      invalidateDashboardCache();
      return {
        tid: tid,
        returnDone: isDone,
        returnDoneAt: String(returnLease.doneAt || ''),
        doneAt: String(returnLease.doneAt || ''),
        contractStatus: returnLease.contractResult.status,
        completionRevision: Number(returnLease.completionRevision || ensureDashboardCompletionRevision_(props, tid, 'return')),
        previousContractStatus: returnLease.contractResult.previousStatus || '',
        row: returnLease.contractResult.row
      };
  } finally {
    if (commitLocked) try { commitLock.releaseLock(); } catch (commitReleaseErr) {}
    if (projectionNeedsTrigger) ensureDashboardStructureProjectionTrigger_();
  }
}

/** 거래의 반출 체크 속성키 대상 스케줄ID 목록 — 읽기 전용이라 잠금 밖에서 호출한다. */
function listDashboardCheckoutItemCheckSids_(tid) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sched = ss.getSheetByName('스케줄상세');
  if (!sched) return [];
  var groups = getDashboardSearchGroupsForIds_(sched, [tid]);
  var group = groups[tid];
  return (group && group.equipments || [])
    .map(function(eq) { return String(eq.scheduleId || '').trim(); })
    .filter(function(sid) { return !!sid; });
}

/** 반납이 확정된 거래의 반출 체크 키는 더 이상 필요 없으므로 누적 quota에서 제거한다. */
function clearDashboardCheckoutItemChecks_(tid, props) {
  props = props || villageScriptProperties_();
  listDashboardCheckoutItemCheckSids_(tid).forEach(function(sid) {
    props.deleteProperty('itemCheck_' + sid + '_checkout');
  });
}

function formatDashboardDoneAt_(date) {
  return (date || new Date()).toISOString();
}

function dashboardDoneAtEpoch_(value) {
  var text = String(value || '').trim();
  if (!text) return 0;
  var legacy = text.match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,3}))?$/);
  if (legacy) {
    return Date.UTC(
      Number(legacy[1]), Number(legacy[2]) - 1, Number(legacy[3]),
      Number(legacy[4]) - 9, Number(legacy[5]), Number(legacy[6]),
      Number((legacy[7] || '0').padEnd(3, '0'))
    );
  }
  var parsed = new Date(text).getTime();
  return isNaN(parsed) ? 0 : parsed;
}

function dashboardDoneAtMatches_(currentValue, expectedValue) {
  var current = String(currentValue || '').trim();
  var expected = String(expectedValue || '').trim();
  if (current === expected) return true;
  var currentMs = dashboardDoneAtEpoch_(current);
  var expectedMs = dashboardDoneAtEpoch_(expected);
  return currentMs > 0 && expectedMs > 0 && currentMs === expectedMs;
}

function setDashboardReturnContractStatus_(tid, isDone, props, options) {
  props = props || villageScriptProperties_();
  // 계약상태 전이는 '반출 시작' 판정을 바꾸므로 판정 캐시를 먼저 비운다
  try { CacheService.getScriptCache().remove('dashStarted_' + tid); } catch (cacheErr) {}
  // skipCompletionCheck: toggleReturnDone이 잠금 밖에서 이미 완료 검증을 마친 경우
  // (전체 시트 스캔 + Supabase HTTP를 잠금 안에서 반복하지 않기 위함)
  if (isDone && !(options && options.skipCompletionCheck)) {
    var completionCheck = assertDashboardReturnComplete_(tid, props);
    if (completionCheck && completionCheck.error) return completionCheck;
  }
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('계약마스터');
  if (!sheet || sheet.getLastRow() < 2) return { error: "계약마스터 시트 없음" };

  var ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() !== tid) continue;

    var row = i + 2;
    var prevKey = 'returnPrevContractStatus_' + tid;
    var currentStatus = String(sheet.getRange(row, 10).getDisplayValue() || '').trim();
    var previousPrevStatus = props.getProperty(prevKey);
    var nextStatus;
    try {
      if (isDone) {
        if (currentStatus === '취소') {
          return { error: '취소 처리된 계약은 반납완료로 바꿀 수 없습니다: ' + tid };
        }
        // 중복 완료 요청이 실제 이전 상태를 '반납완료'로 덮지 않게 한다.
        if (currentStatus && currentStatus !== '반납완료') {
          props.setProperty(prevKey, currentStatus);
        }
        nextStatus = '반납완료';
      } else {
        nextStatus = props.getProperty(prevKey) || '반출';
        props.deleteProperty(prevKey);
      }

      sheet.getRange(row, 10).setValue(nextStatus); // J열: 계약상태
      applyContractMasterStatusRowStyle_(sheet, row, nextStatus);
      return {
        success: true,
        tradeId: tid,
        row: row,
        previousStatus: currentStatus,
        previousPrevStatus: previousPrevStatus,
        status: nextStatus,
        completionCheck: typeof completionCheck !== 'undefined' ? completionCheck : null
      };
    } catch (statusErr) {
      // J열만 닫힌 채 API가 실패로 끝나는 부분 커밋을 되돌린다.
      try { sheet.getRange(row, 10).setValue(currentStatus); } catch (rollbackValueErr) {}
      try { applyContractMasterStatusRowStyle_(sheet, row, currentStatus); } catch (rollbackStyleErr) {}
      try {
        if (previousPrevStatus === null) props.deleteProperty(prevKey);
        else props.setProperty(prevKey, previousPrevStatus);
      } catch (rollbackPropErr) {}
      return { error: '계약상태 변경 실패(원상복구): ' + (statusErr && statusErr.message ? statusErr.message : String(statusErr)) };
    }
  }

  return { error: "계약마스터에서 거래ID를 찾지 못했습니다: " + tid };
}

/** 완료 후속 저장 실패 시 계약마스터 상태와 이전상태 포인터를 보상 복구한다. */
function rollbackDashboardReturnContractStatus_(result, props) {
  if (!result || !result.success || !result.tradeId || !result.row) return;
  props = props || villageScriptProperties_();
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('계약마스터');
  if (!sheet) throw new Error('계약마스터 시트 없음');
  var previousStatus = String(result.previousStatus || '').trim() || '반출';
  sheet.getRange(result.row, 10).setValue(previousStatus);
  applyContractMasterStatusRowStyle_(sheet, result.row, previousStatus);
  var prevKey = 'returnPrevContractStatus_' + result.tradeId;
  if (result.previousPrevStatus === null || result.previousPrevStatus === undefined) props.deleteProperty(prevKey);
  else props.setProperty(prevKey, result.previousPrevStatus);
}

function applyContractMasterStatusRowStyle_(sheet, row, status) {
  if (!sheet || row < 2) return;

  var lastCol = Math.max(11, Math.min(sheet.getLastColumn(), 11));
  var rowRange = sheet.getRange(row, 1, 1, lastCol);
  status = String(status || '').trim();

  if (status === '반납완료' || status === '완료') {
    rowRange
      .setBackground("#E7E6E6")
      .setFontColor("#7F7F7F")
      .setFontLine("line-through");
    return;
  }

  rowRange
    .setBackground(null)
    .setFontColor(null)
    .setFontLine("none")
    .setFontWeight(null)
    .setFontStyle(null);

  sheet.getRange(row, 5, 1, 2).setBackground("#DAE8FC");      // E,F 반출
  sheet.getRange(row, 7, 1, 2).setBackground("#D5E8D4");      // G,H 반납
  sheet.getRange(row, 9, 1, 1).setBackground("#FFF2CC");      // I 회차
  sheet.getRange(row, 10, 1, 1).setBackground("#BDD7EE");     // J 계약상태
  sheet.getRange(row, 5, 1, 6).setFontWeight("bold");
}

function hasScheduleRowsForTrade_(ss, tradeId) {
  tradeId = String(tradeId || '').trim();
  if (!tradeId) return false;

  var schedSheet = ss.getSheetByName('스케줄상세');
  if (!schedSheet || schedSheet.getLastRow() < 2) return false;

  var ids = schedSheet.getRange(2, 2, schedSheet.getLastRow() - 1, 1).getDisplayValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() === tradeId) return true;
  }
  return false;
}

function buildScheduleCountByTradeId_(ss) {
  var counts = {};
  var schedSheet = ss.getSheetByName('스케줄상세');
  if (!schedSheet || schedSheet.getLastRow() < 2) return counts;

  var ids = schedSheet.getRange(2, 2, schedSheet.getLastRow() - 1, 1).getDisplayValues();
  ids.forEach(function(row) {
    var tradeId = String(row[0] || '').trim();
    if (!tradeId) return;
    counts[tradeId] = (counts[tradeId] || 0) + 1;
  });
  return counts;
}

function isContractMasterCancelStyle_(sheet, row) {
  if (!sheet || row < 2) return false;

  var range = sheet.getRange(row, 1, 1, Math.min(sheet.getLastColumn(), 11));
  return isCancelStyleFromFormats_(range.getBackgrounds()[0], range.getFontColors()[0]);
}

function isCancelStyleFromFormats_(backgrounds, fontColors) {
  var redBg = 0;
  var redFont = 0;

  for (var i = 0; i < backgrounds.length; i++) {
    if (String(backgrounds[i] || '').toLowerCase() === '#ffc7ce') redBg++;
    if (String(fontColors[i] || '').toLowerCase() === '#9c0006') redFont++;
  }
  return redBg >= 6 || redFont >= 6;
}

/**
 * 계약마스터에서 반납일이 기준일보다 지난 미마감 건을 점검 목록으로 반환한다.
 * 날짜 경과는 검수 완료 증거가 아니므로 이 함수는 계약상태를 절대 변경하지 않는다.
 */
function markOverdueReturnContracts(asOfDate, dryRun) {
  var asOfSerial = parseContractDateSerial_(asOfDate || Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'), '');
  if (!asOfSerial) return { error: "기준일 파싱 실패: " + asOfDate };

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('계약마스터');
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: true, asOfDate: formatContractDateSerial_(asOfSerial), updated: 0, targets: [] };
  }

  var rowCount = sheet.getLastRow() - 1;
  var values = sheet.getRange(2, 1, rowCount, 10).getValues();
  var display = sheet.getRange(2, 1, rowCount, 10).getDisplayValues();
  var targets = [];
  var skipped = {
    alreadyReturned: 0,
    cancelled: 0,
    notPast: 0,
    missingReturnDate: 0
  };

  for (var i = 0; i < values.length; i++) {
    var row = i + 2;
    var tradeId = String(display[i][0] || values[i][0] || '').trim();
    var status = String(display[i][9] || values[i][9] || '').trim();
    var returnSerial = parseContractDateSerial_(values[i][6], display[i][6]); // G열: 반납일자

    if (!tradeId) continue;
    if (!returnSerial) {
      skipped.missingReturnDate++;
      continue;
    }
    if (returnSerial >= asOfSerial) {
      skipped.notPast++;
      continue;
    }
    if (status === '취소') {
      skipped.cancelled++;
      continue;
    }
    if (status === '반납완료') {
      skipped.alreadyReturned++;
      continue;
    }

    targets.push({
      row: row,
      tradeId: tradeId,
      name: String(display[i][1] || '').trim(),
      returnDate: formatContractDateSerial_(returnSerial),
      previousStatus: status
    });
  }

  return {
    success: true,
    dryRun: true,
    reportOnly: true,
    note: '반납일이 지난 미마감 거래 점검 목록입니다. 품목 검수 없이 반납완료 처리하지 않습니다.',
    asOfDate: formatContractDateSerial_(asOfSerial),
    cutoffExclusive: formatContractDateSerial_(asOfSerial),
    targetCount: targets.length,
    updated: 0,
    skipped: skipped,
    targetsPreview: targets.slice(0, 50)
  };
}

function inspectContractCancelRecovery(asOfDate) {
  var asOfSerial = parseContractDateSerial_(asOfDate || Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd'), '');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('계약마스터');
  if (!sheet || sheet.getLastRow() < 2) {
    return { success: true, candidateCount: 0, candidates: [] };
  }

  var rowCount = sheet.getLastRow() - 1;
  var values = sheet.getRange(2, 1, rowCount, 12).getValues();
  var display = sheet.getRange(2, 1, rowCount, 12).getDisplayValues();
  var formatsRange = sheet.getRange(2, 1, rowCount, Math.min(sheet.getLastColumn(), 11));
  var backgrounds = formatsRange.getBackgrounds();
  var fontColors = formatsRange.getFontColors();
  var scheduleCounts = buildScheduleCountByTradeId_(ss);
  var props = villageScriptProperties_().getProperties();
  var candidates = [];
  var summary = {
    returned: 0,
    cancelled: 0,
    returnedWithCancelStyle: 0,
    returnedWithNoScheduleRows: 0,
    returnedWithPreviousCancelProperty: 0,
    currentCancelledPastCutoff: 0
  };
  var currentCancelledPastCutoff = [];

  for (var i = 0; i < values.length; i++) {
    var row = i + 2;
    var tradeId = String(display[i][0] || values[i][0] || '').trim();
    if (!tradeId) continue;

    var status = String(display[i][9] || values[i][9] || '').trim();
    var returnSerial = parseContractDateSerial_(values[i][6], display[i][6]);
    var scheduleRowCount = scheduleCounts[tradeId] || 0;
    var hasCancelStyle = isCancelStyleFromFormats_(backgrounds[i], fontColors[i]);
    var prevStatusProp = String(props['returnPrevContractStatus_' + tradeId] || '').trim();

    if (status === '반납완료') summary.returned++;
    if (status === '취소') {
      summary.cancelled++;
      if (asOfSerial && returnSerial && returnSerial < asOfSerial) {
        summary.currentCancelledPastCutoff++;
        currentCancelledPastCutoff.push({
          row: row,
          tradeId: tradeId,
          name: String(display[i][1] || '').trim(),
          returnDate: formatContractDateSerial_(returnSerial)
        });
      }
      continue;
    }

    if (status !== '반납완료') continue;

    var reasons = [];
    if (hasCancelStyle) {
      summary.returnedWithCancelStyle++;
      reasons.push('취소 행 서식');
    }
    if (scheduleRowCount === 0) {
      summary.returnedWithNoScheduleRows++;
      reasons.push('스케줄상세 행 없음');
    }
    if (prevStatusProp === '취소') {
      summary.returnedWithPreviousCancelProperty++;
      reasons.push('이전 상태 기록=취소');
    }

    if (reasons.length > 0) {
      candidates.push({
        row: row,
        tradeId: tradeId,
        name: String(display[i][1] || '').trim(),
        returnDate: formatContractDateSerial_(returnSerial),
        status: status,
        scheduleRowCount: scheduleRowCount,
        previousStatusProperty: prevStatusProp,
        reasons: reasons
      });
    }
  }

  return {
    success: true,
    asOfDate: asOfSerial ? formatContractDateSerial_(asOfSerial) : '',
    candidateCount: candidates.length,
    summary: summary,
    candidates: candidates,
    currentCancelledPastCutoff: currentCancelledPastCutoff
  };
}

function restoreCancelledContractsByIds(ids, dryRun) {
  if (typeof ids === 'string') {
    ids = ids.split(',').map(function(id) { return id.trim(); }).filter(Boolean);
  }
  if (!Array.isArray(ids) || ids.length === 0) {
    return { error: '복구할 거래ID 목록이 필요합니다' };
  }

  var idSet = {};
  ids.forEach(function(id) {
    var tradeId = String(id || '').trim();
    if (tradeId) idSet[tradeId] = true;
  });
  var targetIds = Object.keys(idSet);
  if (targetIds.length === 0) return { error: '복구할 거래ID 목록이 비어 있습니다' };

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('계약마스터');
  if (!sheet || sheet.getLastRow() < 2) return { error: '계약마스터 시트 없음' };

  var rowCount = sheet.getLastRow() - 1;
  var display = sheet.getRange(2, 1, rowCount, 12).getDisplayValues();
  var scheduleCounts = buildScheduleCountByTradeId_(ss);
  var targets = [];
  var missing = targetIds.slice();

  for (var i = 0; i < display.length; i++) {
    var row = i + 2;
    var tradeId = String(display[i][0] || '').trim();
    if (!idSet[tradeId]) continue;

    missing = missing.filter(function(id) { return id !== tradeId; });
    targets.push({
      row: row,
      tradeId: tradeId,
      name: String(display[i][1] || '').trim(),
      currentStatus: String(display[i][9] || '').trim(),
      scheduleRowCount: scheduleCounts[tradeId] || 0
    });
  }

  var isDryRun = !(dryRun === false || dryRun === 'false' || dryRun === 0 || dryRun === '0');
  if (isDryRun) {
    return { success: true, dryRun: true, targetCount: targets.length, targets: targets, missing: missing };
  }

  var props = villageScriptProperties_();
  targets.forEach(function(target) {
    props.deleteProperty('returnDone_' + target.tradeId);
    props.deleteProperty('returnPrevContractStatus_' + target.tradeId);
    sheet.getRange(target.row, 10).setValue('취소');
    cancelContract(ss, target.tradeId, target.row);
  });
  if (targets.length) ensureCancelledTradeCleanupTrigger_(1000);
  invalidateDashboardCache();
  try { invalidateTimelineCache(); } catch (e) {}

  return {
    success: true,
    dryRun: false,
    restored: targets.length,
    targets: targets,
    missing: missing
  };
}

function parseContractDateSerial_(raw, display) {
  if (raw instanceof Date) {
    return Number(Utilities.formatDate(raw, 'Asia/Seoul', 'yyyyMMdd'));
  }

  var text = String(display || raw || '').trim();
  if (!text) return 0;

  var nums = text.match(/\d+/g);
  if (!nums || nums.length < 3) return 0;

  var y = Number(nums[0]);
  var m = Number(nums[1]);
  var d = Number(nums[2]);
  if (y < 100) y += 2000;
  if (!y || !m || !d || m < 1 || m > 12 || d < 1 || d > 31) return 0;

  return y * 10000 + m * 100 + d;
}

function formatContractDateSerial_(serial) {
  serial = Number(serial) || 0;
  if (!serial) return '';
  var y = Math.floor(serial / 10000);
  var m = Math.floor((serial % 10000) / 100);
  var d = serial % 100;
  return y + '-' + ('0' + m).slice(-2) + '-' + ('0' + d).slice(-2);
}

function getDashboardScheduleInspectionContext_(scheduleId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('스케줄상세');
  if (!sheet || sheet.getLastRow() < 2) return null;
  var finder = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1)
    .createTextFinder(String(scheduleId || '').trim())
    .matchEntireCell(true);
  var cell = finder.findNext();
  if (!cell) return null;
  var row = sheet.getRange(cell.getRow(), 1, 1, 5).getDisplayValues()[0];
  var tradeId = String(row[1] || '').trim();
  var setName = String(row[2] || '').trim();
  var equipName = String(row[3] || '').trim();
  var isHeader = !setName || setName === equipName;
  return {
    tradeId: tradeId,
    qty: Number(String(row[4] || 1).replace(/[^0-9.]/g, '')) || 1,
    name: equipName,
    setName: setName,
    isHeader: isHeader,
    isComponent: !!setName && setName !== equipName,
    token: dashboardReturnInspectionToken_(tradeId, row[4], equipName, setName, isHeader)
  };
}

function getDashboardScheduleInspectionToken_(scheduleId) {
  var context = getDashboardScheduleInspectionContext_(scheduleId);
  return context ? context.token : '';
}

/**
 * 여러 반출 품목 체크를 거래 단위 한 요청으로 확정한다.
 * 각 품목 mutationId는 그대로 유지해 응답 유실 재시도와 마지막 클릭 우선 규칙을 보존한다.
 */
function toggleItemChecksBatch(tid, entries) {
  tid = String(tid || '').trim();
  if (!tid) return { error: 'tid 필수' };
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries); } catch (parseErr) { return { error: 'items JSON 파싱 실패' }; }
  }
  if (!Array.isArray(entries) || !entries.length) return { error: 'items 필수' };
  if (entries.length > 100) return { error: '한 번에 최대 100개 품목만 변경할 수 있습니다.' };

  // 같은 150ms 묶음 안에서 같은 품목을 두 번 눌렀으면 마지막 목표만 서버로 보낸다.
  var bySchedule = {};
  var order = [];
  for (var i = 0; i < entries.length; i++) {
    var raw = entries[i] || {};
    var scheduleId = String(raw.scheduleId || raw.schedule_id || '').trim();
    if (!scheduleId) return { error: 'scheduleId 필수' };
    var prefix = scheduleId.match(/^(\d{6}-\d{3})-/);
    if (!prefix || prefix[1] !== tid) {
      return { error: '다른 거래의 품목이 섞였습니다: ' + scheduleId };
    }
    if (!validCheckoutVersion_(raw.expectedUpdatedAt)) return checkoutVersionRequired_();
    if (!Object.prototype.hasOwnProperty.call(bySchedule, scheduleId)) order.push(scheduleId);
    bySchedule[scheduleId] = {
      scheduleId: scheduleId,
      done: raw.done === true || raw.done === 'true' || raw.done === '1' || raw.done === 1,
      expectedUpdatedAt: raw.expectedUpdatedAt,
      mutationId: normalizeDashboardMutationId_(raw.mutationId || raw.mutation_id || '')
    };
  }
  var items = order.map(function(id) { return bySchedule[id]; });
  var props = villageScriptProperties_();
  // 사진 인덱스가 Script Properties 총량을 소진해도 실제 품목 mutation log를 쓰기 전에
  // 폐기된 대용량 조각을 제거하므로, 현장 반출 체크가 즉시 자가 복구된다.
  cleanupRetiredDashboardPhotoIndexProperties_(props);

  var fingerprint = items.map(function(item) {
    return item.scheduleId + ':' + (item.done ? '1' : '0') + ':' + item.expectedUpdatedAt + ':' + item.mutationId;
  }).join('|');
  var leaseKey = 'checkoutItemMutation_' + tid;
  var leaseToken = '';
  var pending = [];
  var resultsById = {};
  var checkoutReplayIds = {};
  var pendingReplayTargets = {};
  var lock = LockService.getScriptLock();
  var locked = false;
  try {
    locked = lock.tryLock(1000);
    if (!locked) return { error: '다른 반출 변경 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
    var existing = activeDashboardMutationLease_(props, leaseKey);
    if (existing) {
      if (String(existing.fingerprint || '') !== fingerprint) {
        return { error: '같은 거래의 다른 품목 체크를 저장 중입니다.', code: 'BUSY', retryable: true };
      }
      leaseToken = String(existing.token || '');
    }
    var blocked = dashboardTradeMutationLeaseError_(props, tid, 'checkoutItem', leaseToken);
    if (blocked) return blocked;

    items.forEach(function(item) {
      if (resultsById.__error) return;
      var scope = 'item:checkout:' + item.scheduleId;
      var mutation = beginDashboardMutation_(props, tid, item.mutationId, scope, (item.done ? '1' : '0') + ':' + item.expectedUpdatedAt);
      if (mutation.error) {
        resultsById.__error = mutation.error;
        return;
      }
      if (mutation.skip || mutation.duplicate) {
        checkoutReplayIds[item.scheduleId] = true;
        if (!mutation.skip) pendingReplayTargets[item.scheduleId] = item.done;
        resultsById[item.scheduleId] = {
          scheduleId: item.scheduleId,
          expectedUpdatedAt: item.expectedUpdatedAt,
          ok: true,
          deduped: true,
          superseded: !!mutation.pendingLater
        };
      } else {
        pending.push(item);
      }
    });
    if (resultsById.__error) return { error: resultsById.__error };
    if (!pending.length) {
      lock.releaseLock();locked = false;
      var replayResults = readDashboardCheckoutReplayResults_(tid, items.map(function(item) { return resultsById[item.scheduleId]; }), pendingReplayTargets);
      return { success: replayResults.every(function(result) { return result.ok; }), tradeId: tid,
        results: replayResults, deduped: true, retryable: replayResults.some(function(result) { return result.outcomeUnknown; }) };
    }
    if (!leaseToken) leaseToken = 'batch:' + Date.now() + ':' + String(Math.random()).slice(2);
    props.setProperty(leaseKey, JSON.stringify({
      token: leaseToken,
      mutationId: items[0].mutationId || '',
      fingerprint: fingerprint,
      kind: 'batch',
      at: Date.now()
    }));
  } finally {
    if (locked) try { lock.releaseLock(); } catch (releaseErr) {}
  }

  var saved = typeof supaSetScheduleItemCheckoutStatesBatch_ === 'function'
    ? supaSetScheduleItemCheckoutStatesBatch_(tid, pending)
    : { ok: false, results: pending.map(function(item) {
        return { scheduleId: item.scheduleId, checked: item.done, ok: false, outcomeUnknown: true, error: 'Supabase 품목 체크 배치 저장 함수 없음' };
      }) };
  var savedById = {};
  (saved.results || []).forEach(function(result) { savedById[String(result.scheduleId || '')] = result; });

  var commitLock = LockService.getScriptLock();
  var commitLocked = false;
  try {
    commitLocked = commitLock.tryLock(2000);
    if (!commitLocked) {
      return { error: '품목 체크 최종 반영 대기 중입니다.', code: 'BUSY', retryable: true, outcomeUnknown: true };
    }
    var currentLease = activeDashboardMutationLease_(props, leaseKey);
    if (currentLease && String(currentLease.token || '') !== leaseToken) {
      return { error: '더 최신 품목 체크를 처리 중입니다.', code: 'BUSY', retryable: true };
    }
    pending.forEach(function(item) {
      var result = savedById[item.scheduleId] || {
        scheduleId: item.scheduleId,
        checked: item.done,
        ok: false,
        outcomeUnknown: true,
        error: 'Supabase 배치 결과 누락'
      };
      if (result.ok) {
        // 동일 요청이 겹쳐 끝났거나 그 사이 더 최신 클릭이 들어온 경우, 최신 log가 있으면
        // 이 오래된 응답은 캐시를 되돌리지 않고 잠금 밖에서 정본을 다시 읽는다.
        var finalMutation = beginDashboardMutation_(
          props, tid, item.mutationId, 'item:checkout:' + item.scheduleId, (item.done ? '1' : '0') + ':' + item.expectedUpdatedAt
        );
        if (finalMutation.pendingLater) {
          checkoutReplayIds[item.scheduleId] = true;
          result.superseded = true;
        } else {
          var propertyKey = 'itemCheck_' + item.scheduleId + '_checkout';
          result.cachePending = !cacheDashboardCheckoutState_(props, propertyKey, item.done);
          try { commitDashboardMutation_(props, tid, item.mutationId, 'item:checkout:' + item.scheduleId); } catch (commitErr) {}
          result.checked = item.done;
        }
      }
      resultsById[item.scheduleId] = result;
    });
    clearDashboardMutationLease_(props, leaseKey, leaseToken);
  } finally {
    if (commitLocked) try { commitLock.releaseLock(); } catch (commitReleaseErr) {}
  }

  var finalResults = items.map(function(item) { return resultsById[item.scheduleId]; });
  var replays = readDashboardCheckoutReplayResults_(tid, finalResults.filter(function(result) { return checkoutReplayIds[result.scheduleId]; }), pendingReplayTargets);
  replays.forEach(function(result) { resultsById[result.scheduleId] = result; });
  finalResults = items.map(function(item) { return resultsById[item.scheduleId]; });
  return {
    success: finalResults.every(function(result) { return result && result.ok; }),
    tradeId: tid,
    results: finalResults,
    retryable: finalResults.some(function(result) { return result && result.outcomeUnknown; })
  };
}

/**
 * 개별 장비 행 체크 토글 (Dashboard 체크리스트).
 * @param {string} scheduleId — 스케줄상세 A열 ID (e.g., "260423-001-01")
 * @param {string} phase — "checkout" or "checkin"
 * @param {boolean} done
 */
function toggleItemCheck(scheduleId, phase, done, options) {
  if (!scheduleId || !phase) return { error: "scheduleId/phase 필수" };
  if (phase !== 'checkout' && phase !== 'checkin') return { error: "phase는 checkout/checkin" };
  scheduleId = String(scheduleId).trim();
  var expectedUpdatedAt = options && options.expectedUpdatedAt;
  if (phase === 'checkout' && !validCheckoutVersion_(expectedUpdatedAt)) return checkoutVersionRequired_();

  var key = 'itemCheck_' + scheduleId + '_' + phase;
  var checkinQtyKey = 'itemCheckQty_' + scheduleId + '_checkin'; // 레거시 정리용
  var props = villageScriptProperties_();
  var isDone = done === true || done === "true" || done === "1" || done === 1;
  var mutationId = normalizeDashboardMutationId_(options && options.mutationId);
  if (phase === 'checkout') cleanupRetiredDashboardPhotoIndexProperties_(props);

  // ── 검증 단계: 전부 읽기 전용이라 전역 잠금 밖에서 수행한다 ──
  // 예전엔 행 조회 + Supabase HTTP 왕복까지 잠금 안에서 돌아 체크 1번의 잠금 점유가
  // 길어졌고, 제외/현장추가(계약서 재생성 포함)의 긴 잠금과 겹친 체크가
  // waitLock(5초) 초과로 전부 실패해 시트와 앱이 조용히 어긋났다.
  // 반출 체크는 행 전체 조회가 필요 없다 — 스케줄ID 접두어(YYMMDD-NNN)가 곧 거래ID라
  // TextFinder 시트 검색을 생략한다(반납 검증은 행 정보가 필요해 조회 유지).
  var context = null;
  var checkoutTid = '';
  if (phase === 'checkout') {
    var prefixMatch = scheduleId.match(/^(\d{6}-\d{3})-/);
    checkoutTid = prefixMatch ? prefixMatch[1] : '';
    if (!checkoutTid) {
      context = getDashboardScheduleInspectionContext_(scheduleId);
      checkoutTid = context && context.tradeId || '';
    }
    if (!checkoutTid) return { error: '반출 체크 실패: 현재 스케줄 행을 찾을 수 없습니다: ' + scheduleId };
  } else {
    context = getDashboardScheduleInspectionContext_(scheduleId);
  }
  var preflightTid = phase === 'checkout' ? checkoutTid : (context && context.tradeId || '');
  // checkout은 아래 lease 획득과 mutation 등록을 같은 짧은 임계구역에서 처리한다.
  // 먼저 log만 append하면 lease 소유자와 후속 요청이 서로 pendingLater/BUSY로 막힌다.
  if (mutationId && preflightTid && phase !== 'checkout') {
    var itemPreflightLock = LockService.getScriptLock();
    var itemPreflightLocked = false;
    try {
      itemPreflightLocked = itemPreflightLock.tryLock(1000);
      if (!itemPreflightLocked) {
        return { error: '다른 품목 변경 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
      }
      var itemScope = 'item:' + phase + ':' + scheduleId;
      var itemPreflight = beginDashboardMutation_(props, preflightTid, mutationId, itemScope, isDone ? '1' : '0');
      if (itemPreflight.error) return { error: itemPreflight.error };
      if (itemPreflight.skip) {
        if (itemPreflight.pendingLater) {
          return { error: '더 최신 품목 체크를 처리 중입니다.', code: 'BUSY', retryable: true };
        }
        return {
          scheduleId: scheduleId,
          phase: phase,
          checked: phase === 'checkout' ? props.getProperty(key) === '1' : !!props.getProperty(key),
          tradeId: preflightTid,
          deduped: true
        };
      }
    } finally {
      if (itemPreflightLocked) try { itemPreflightLock.releaseLock(); } catch (itemPreflightReleaseErr) {}
    }
  }
  if (isDone) {
    if (phase === 'checkin') {
      if (!context || !context.token || !context.tradeId) {
        return { error: '반납 체크 실패: 현재 스케줄 행을 찾을 수 없습니다: ' + scheduleId };
      }
      var durable = typeof supaGetTradeReturnCounts_ === 'function'
        ? supaGetTradeReturnCounts_(context.tradeId)
        : { ok: false, error: '상세 수량 저장소 연결 함수 없음', returnCounts: {} };
      if (!durable || !durable.ok) {
        return { error: '반납 체크 실패: 정상/파손/분실 상세 수량 조회 실패 — ' + String(durable && durable.error || '조회 실패') };
      }
      var baselineItem = (durable.scheduleItems || []).filter(function(item) {
        return String(item.schedule_id || '').trim() === scheduleId && Number(item.taken_qty || 0) > 0;
      })[0];
      if (!baselineItem) {
        return { error: '반납 체크 실패: 반출 순간의 불변 수량 기준선이 없습니다: ' + scheduleId };
      }
      var baselineQty = supaActualTakenQty_(baselineItem);
      var recordedBaselineQty = Number(baselineItem.taken_qty || 0);
      if (
        recordedBaselineQty !== context.qty ||
        String(baselineItem.name || '').trim() !== String(context.name || '').trim() ||
        String(baselineItem.set_name || '').trim() !== String(context.setName || '').trim()
      ) {
        return { error: '반납 체크 실패: 현재 품목이 반출 기준선과 달라졌습니다: ' + scheduleId };
      }
      var durableCount = durable.returnCounts && durable.returnCounts[scheduleId] || {};
      var accounted = Number(durableCount.good || 0) + Number(durableCount.damaged || 0) + Number(durableCount.lost || 0);
      if (accounted !== baselineQty) {
        return {
          error: '반납 체크 실패: 상세 수량 불일치 — 반출 ' + baselineQty + ' / 확인 ' + accounted,
          expected: baselineQty,
          accounted: accounted
        };
      }
    } else {
      if (!checkoutTid) {
        return { error: '반출 체크 실패: 현재 스케줄 행을 찾을 수 없습니다: ' + scheduleId };
      }
    }
  }

  // checkout은 scheduleId별 고유 속성키 한 칸만 바꾸며, 같은 거래 요청 순서는 클라이언트
  // 명령열이 보장한다. 전역 잠금에는 lease 등록/최종 커밋만 두고 Supabase HTTP는 밖에서 실행한다.
  if (phase === 'checkout') {
    var checkoutLeaseKey = 'checkoutItemMutation_' + checkoutTid;
    var checkoutLeaseToken = '';
    var checkoutMutationLock = LockService.getScriptLock();
    var checkoutMutationLocked = false;
    try {
      checkoutMutationLocked = checkoutMutationLock.tryLock(1000);
      if (!checkoutMutationLocked) {
        return { error: '다른 반출 변경 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
      }
      var existingCheckoutLease = activeDashboardMutationLease_(props, checkoutLeaseKey);
      if (existingCheckoutLease) {
        var sameCheckoutLease = mutationId &&
          String(existingCheckoutLease.mutationId || '') === mutationId &&
          String(existingCheckoutLease.scheduleId || '') === scheduleId &&
          existingCheckoutLease.expectedUpdatedAt === expectedUpdatedAt &&
          String(existingCheckoutLease.target || '') === (isDone ? '1' : '0');
        if (!sameCheckoutLease) {
          return { error: '같은 거래의 다른 품목 체크를 저장 중입니다.', code: 'BUSY', retryable: true };
        }
        checkoutLeaseToken = String(existingCheckoutLease.token || '');
      }
      var checkoutLeaseBlock = dashboardTradeMutationLeaseError_(
        props, checkoutTid, 'checkoutItem', checkoutLeaseToken
      );
      if (checkoutLeaseBlock) return checkoutLeaseBlock;
      var checkoutMutation = beginDashboardMutation_(
        props, checkoutTid, mutationId, 'item:checkout:' + scheduleId, (isDone ? '1' : '0') + ':' + expectedUpdatedAt
      );
      if (checkoutMutation.error) return { error: checkoutMutation.error };
      if (checkoutMutation.skip || checkoutMutation.duplicate) {
        if (checkoutMutation.pendingLater) {
          return { error: '더 최신 품목 체크를 처리 중입니다.', code: 'BUSY', retryable: true };
        }
        checkoutMutationLock.releaseLock();checkoutMutationLocked = false;
        var pendingCheckoutTarget = {};
        if (!checkoutMutation.skip) pendingCheckoutTarget[scheduleId] = isDone;
        return readDashboardCheckoutReplayResults_(checkoutTid, [{
          scheduleId: scheduleId,
          phase: phase,
          tradeId: checkoutTid,
          deduped: true
        }], pendingCheckoutTarget)[0];
      }
      if (!checkoutLeaseToken) {
        checkoutLeaseToken = (mutationId || String(Math.random()).slice(2)) + ':' + scheduleId + ':' + Date.now();
      }
      props.setProperty(checkoutLeaseKey, JSON.stringify({
        token: checkoutLeaseToken,
        mutationId: mutationId,
        scheduleId: scheduleId,
        expectedUpdatedAt: expectedUpdatedAt,
        target: isDone ? '1' : '0',
        at: Date.now()
      }));
    } finally {
      if (checkoutMutationLocked) try { checkoutMutationLock.releaseLock(); } catch (checkoutReleaseErr) {}
    }

    var checkoutSaved = typeof supaSetScheduleItemCheckoutState_ === 'function'
      ? supaSetScheduleItemCheckoutState_(checkoutTid, scheduleId, isDone, expectedUpdatedAt)
      : { ok: false, error: 'Supabase 품목 체크 저장 함수 없음' };
    if (!checkoutSaved || !checkoutSaved.ok) {
      if (!(checkoutSaved && checkoutSaved.outcomeUnknown)) {
        var checkoutCleanupLock = LockService.getScriptLock();
        var checkoutCleanupLocked = false;
        try {
          checkoutCleanupLocked = checkoutCleanupLock.tryLock(1000);
          if (checkoutCleanupLocked) clearDashboardMutationLease_(props, checkoutLeaseKey, checkoutLeaseToken);
        } finally {
          if (checkoutCleanupLocked) try { checkoutCleanupLock.releaseLock(); } catch (checkoutCleanupReleaseErr) {}
        }
      }
      return {
        error: '반출 체크 저장 실패: ' + String(checkoutSaved && checkoutSaved.error || '저장 실패'),
        code: checkoutSaved && checkoutSaved.code || (checkoutSaved && checkoutSaved.outcomeUnknown ? 'OUTCOME_UNKNOWN' : 'MUTATION_FAILED'),
        applied: false, updatedAt: checkoutSaved && checkoutSaved.updatedAt, canonicalState: checkoutSaved && checkoutSaved.canonicalState,
        retryable: !!(checkoutSaved && checkoutSaved.outcomeUnknown),
        outcomeUnknown: !!(checkoutSaved && checkoutSaved.outcomeUnknown)
      };
    }

    var checkoutCommitLock = LockService.getScriptLock();
    var checkoutCommitLocked = false;
    try {
      checkoutCommitLocked = checkoutCommitLock.tryLock(2000);
      if (!checkoutCommitLocked) {
        return { error: '품목 체크 최종 반영 대기 중입니다.', code: 'BUSY', retryable: true };
      }
      var finalCheckoutLease = activeDashboardMutationLease_(props, checkoutLeaseKey);
      if (!finalCheckoutLease || String(finalCheckoutLease.token || '') !== checkoutLeaseToken) {
        return { error: '품목 체크 최종 반영 순서가 바뀌었습니다.', code: 'BUSY', retryable: true };
      }
      var checkoutCachePending = !cacheDashboardCheckoutState_(props, key, isDone);
      try { commitDashboardMutation_(props, checkoutTid, mutationId, 'item:checkout:' + scheduleId); } catch (mutationCommitErr) {
        Logger.log('품목 체크 mutation 완료표시 실패(정본 유지): ' + mutationCommitErr.message);
      }
      clearDashboardMutationLease_(props, checkoutLeaseKey, checkoutLeaseToken);
      return { scheduleId: scheduleId, phase: phase, checked: isDone, tradeId: checkoutTid || '', cachePending: checkoutCachePending,
        applied: checkoutSaved.applied === true, updatedAt: checkoutSaved.updatedAt, canonicalState: checkoutSaved.canonicalState };
    } finally {
      if (checkoutCommitLocked) try { checkoutCommitLock.releaseLock(); } catch (checkoutCommitReleaseErr) {}
    }
  }

  // ── checkin 증거 무효화는 계약 재오픈과 묶여야 하므로 짧은 busy 잠금만 사용 ──
  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  var checkinProjectionQueued = false;
  try {
    lockAcquired = lock.tryLock(1000);
    if (!lockAcquired) {
      return {
        error: '다른 반납 변경 처리 중입니다. 잠시 후 다시 시도해주세요.',
        code: 'BUSY',
        retryable: true
      };
    }

    var mutationTid = context && context.tradeId || '';
    if (!mutationTid) return { error: '반납 체크 실패: 거래ID를 확인할 수 없습니다: ' + scheduleId };
    var checkinLeaseBlock = dashboardTradeMutationLeaseError_(props, mutationTid, 'checkinItem', '');
    if (checkinLeaseBlock) return checkinLeaseBlock;
    var checkinMutation = beginDashboardMutation_(
      props, mutationTid, mutationId, 'item:checkin:' + scheduleId, isDone ? '1' : '0'
    );
    if (checkinMutation.error) return { error: checkinMutation.error };
    if (checkinMutation.skip) {
      if (checkinMutation.pendingLater) {
        return { error: '더 최신 반납 체크를 처리 중입니다.', code: 'BUSY', retryable: true };
      }
      return {
        scheduleId: scheduleId,
        phase: phase,
        checked: !!props.getProperty(key),
        tradeId: mutationTid,
        deduped: true
      };
    }
    var invalidated = null;
    if (isDone) {
      props.setProperty(key, context.token);
      props.deleteProperty(checkinQtyKey);
      props.deleteProperty('itemCheckProof_' + scheduleId + '_checkin');
    } else {
      var proofTradeId = context && context.tradeId
        ? context.tradeId
        : dashboardReturnInspectionTradeId_(props.getProperty(key));
      if (!proofTradeId) {
        return { error: '반납 체크 해제 실패: 거래ID를 확인할 수 없습니다: ' + scheduleId };
      }
      // 같은 ScriptLock 안에서 증거 제거와 계약 재오픈을 함께 처리한다.
      invalidated = invalidateDashboardReturnInspectionForTrade_(
        proofTradeId, [scheduleId], '반납 수량 미완료 전환'
      );
      if (invalidated && invalidated.error) return invalidated;
      checkinProjectionQueued = !!(invalidated && invalidated.projectionPending);
    }
    try { commitDashboardMutation_(props, mutationTid, mutationId, 'item:checkin:' + scheduleId); } catch (mutationCommitErr2) {
      Logger.log('반납 체크 mutation 완료표시 실패(정본 유지): ' + mutationCommitErr2.message);
    }
    invalidateDashboardCache();
    return {
      scheduleId: scheduleId,
      phase: phase,
      checked: isDone,
      tradeId: checkoutTid || (context && context.tradeId) || '',
      reopened: !!(invalidated && invalidated.reopened)
    };
  } catch (err) {
    return {
      error: err && err.message ? err.message : String(err),
      code: /lock/i.test(String(err && err.message || err)) ? 'BUSY' : 'MUTATION_FAILED',
      retryable: /lock/i.test(String(err && err.message || err))
    };
  } finally {
    if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
    if (checkinProjectionQueued) ensureDashboardStructureProjectionTrigger_();
  }
}

function cacheDashboardCheckoutState_(props, key, checked) {
  try {
    if (checked) props.setProperty(key, '1');
    else props.deleteProperty(key);
    return true;
  } catch (error) {
    // Supabase already acknowledged the state. A disposable mirror cannot undo it.
    if (!isScriptPropertiesQuotaError_(error)) throw error;
    return false;
  }
}

/** Call only outside ScriptLock; retries read the current canonical state without another PATCH. */
function readDashboardCheckoutReplayResults_(tid, results, pendingTargets) {
  if (!results.length) return results;
  pendingTargets = pendingTargets || {};
  var canonical;
  try {
    canonical = typeof supaGetScheduleItemCheckoutStateMap_ === 'function'
      ? supaGetScheduleItemCheckoutStateMap_([tid]) : null;
  } catch (error) { canonical = null; }
  return results.map(function(result) {
    var next = Object.assign({}, result);
    next.applied = false;
    next.updatedAt = canonical && canonical.ok && canonical.byUpdatedAt && canonical.byUpdatedAt[result.scheduleId];
    var state = canonical && canonical.ok && canonical.byScheduleId && canonical.byScheduleId[result.scheduleId];
    if (state === 'taken' || state === 'pending' || state === 'excluded') {
      next.ok = true;next.checked = state === 'taken';
      if (Object.prototype.hasOwnProperty.call(pendingTargets, result.scheduleId)) {
        // A pending marker cannot prove whether an earlier PATCH ran. Read only:
        // never replay it over a different, potentially newer canonical state.
        if (state === (pendingTargets[result.scheduleId] ? 'taken' : 'pending')) next.reconciled = true;
        else {
          next.canonicalChecked = next.checked;delete next.checked;next.ok = false;
          next.error = '이전 반출 체크 결과가 현재 정본과 다릅니다. 상태 확인이 필요합니다.';
          next.code = 'MUTATION_RECONCILIATION_REQUIRED';next.retryable = true;next.outcomeUnknown = true;
        }
      }
    } else {
      delete next.checked;next.ok = false;
      next.error = '반출 체크 정본 조회가 필요합니다. 잠시 후 다시 확인해주세요.';
      next.code = 'AUTHORITATIVE_READBACK_REQUIRED';next.retryable = true;next.outcomeUnknown = true;
    }
    return next;
  });
}

/**
 * 오늘 일정 거래건별 반납 상태/특이사항.
 * 빌리지2.0(개고생2_URL) > 장비체크 시트 C/D열을 읽고 쓴다.
 * A/B열은 신규 생성 시 거래ID/예약자명으로 만든다.
 */
function getEquipmentCheckMap_() {
  var result = {
    byTradeId: {}
  };

  try {
    var sheet = getEquipmentCheckSheet_(false);
    if (!sheet || sheet.getLastRow() < 2) return result;

    var schema = getEquipmentCheckSchema_(sheet, false);
    var lastCol = Math.max(sheet.getLastColumn(), 4, schema.statusCol, schema.memoCol, schema.keyCol || 0, schema.labelCol || 0);
    var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getDisplayValues();

    values.forEach(function(row, idx) {
      var rawKey = schema.keyCol ? String(row[schema.keyCol - 1] || '').trim() : '';
      var tradeId = normalizeEquipmentCheckTradeId_(rawKey);
      var label = schema.labelCol ? String(row[schema.labelCol - 1] || '').trim() : '';
      var info = {
        row: idx + 2,
        tradeId: tradeId,
        label: label,
        returnStatus: String(row[schema.statusCol - 1] || '').trim(),
        returnMemo: String(row[schema.memoCol - 1] || '').trim(),
        exactTradeId: /^\d{6}-\d{3}$/.test(rawKey)
      };

      if (tradeId && (!result.byTradeId[tradeId] || info.exactTradeId)) result.byTradeId[tradeId] = info;
    });
  } catch (err) {
    result.error = err.message;
  }

  return result;
}

function getEquipmentCheckMapForIds_(tradeIds) {
  var result = { byTradeId: {} };
  var wanted = {};
  (tradeIds || []).forEach(function(tid) {
    tid = String(tid || '').trim();
    if (tid) wanted[tid] = true;
  });
  if (Object.keys(wanted).length === 0) return result;

  // 외부(빌리지2.0) 스프레드시트 열기+읽기가 재구축마다 ~0.9s — 같은 거래 집합은 2분 캐시.
  // 반납 상태/특이사항이 최대 2분 늦게 보이는 것은 대시보드 용도에서 허용.
  var checkMapCache = null;
  var checkMapCacheKey = '';
  try {
    checkMapCache = CacheService.getScriptCache();
    var sortedTids = Object.keys(wanted).sort().join('|');
    checkMapCacheKey = 'equipChkMap_v1_' + Utilities.base64Encode(
      Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, sortedTids, Utilities.Charset.UTF_8)
    );
    var checkMapHit = checkMapCache.get(checkMapCacheKey);
    if (checkMapHit) {
      try { return JSON.parse(checkMapHit); } catch (chkParseErr) {}
    }
  } catch (chkCacheErr) {
    checkMapCache = null;
  }

  try {
    var sheet = getEquipmentCheckSheet_(false);
    if (!sheet || sheet.getLastRow() < 2) return result;

    var schema = getEquipmentCheckSchema_(sheet, false);
    var lastCol = Math.max(sheet.getLastColumn(), 4, schema.statusCol, schema.memoCol, schema.keyCol || 0, schema.labelCol || 0);
    var rowCount = sheet.getLastRow() - 1;
    var keyCol = schema.keyCol || 1;
    var rowIndex = getEquipmentCheckRowIndexForTradeIds_(sheet, schema, rowCount, keyCol);
    var rowsToRead = [];
    Object.keys(wanted).forEach(function(tradeId) {
      (rowIndex[tradeId] || []).forEach(function(rowNum) {
        rowsToRead.push(rowNum);
      });
    });
    rowsToRead.sort(function(a, b) { return a - b; });
    var values = readDashboardScheduleRowsDisplay_(sheet, rowsToRead, lastCol);

    values.forEach(function(row, idx) {
      var rawKey = schema.keyCol ? String(row[schema.keyCol - 1] || '').trim() : '';
      var tradeId = normalizeEquipmentCheckTradeId_(rawKey);
      if (!wanted[tradeId]) return;

      var info = {
        row: rowsToRead[idx],
        tradeId: tradeId,
        label: schema.labelCol ? String(row[schema.labelCol - 1] || '').trim() : '',
        returnStatus: String(row[schema.statusCol - 1] || '').trim(),
        returnMemo: String(row[schema.memoCol - 1] || '').trim(),
        exactTradeId: /^\d{6}-\d{3}$/.test(rawKey)
      };

      if (tradeId && (!result.byTradeId[tradeId] || info.exactTradeId)) result.byTradeId[tradeId] = info;
    });
  } catch (err) {
    result.error = err.message;
  }

  // 정상 결과만 캐시 (에러 응답을 2분간 재배포하지 않도록)
  if (checkMapCache && checkMapCacheKey && !result.error) {
    try { checkMapCache.put(checkMapCacheKey, JSON.stringify(result), 120); } catch (chkPutErr) {}
  }
  return result;
}

function getEquipmentCheckRowIndexForTradeIds_(sheet, schema, rowCount, keyCol) {
  var cache = null;
  var cacheKey = 'equipmentCheckRowIndex_v1_' + rowCount + '_' + keyCol + '_' +
    (schema.statusCol || 0) + '_' + (schema.memoCol || 0);
  try {
    cache = CacheService.getScriptCache();
    var cached = getDashboardCacheJson_(cache, cacheKey);
    if (cached) return cached;
  } catch (e) {}

  var index = {};
  var ids = sheet.getRange(2, keyCol, rowCount, 1).getDisplayValues();
  ids.forEach(function(row, idx) {
    var tradeId = normalizeEquipmentCheckTradeId_(String(row[0] || '').trim());
    if (!tradeId) return;
    if (!index[tradeId]) index[tradeId] = [];
    index[tradeId].push(idx + 2);
  });
  if (cache) putDashboardCacheJson_(cache, cacheKey, index, 300);
  return index;
}

function getEquipmentCheckForTrade_(map, tradeId) {
  map = map || {};
  var tid = String(tradeId || '').trim();
  if (tid && map.byTradeId && map.byTradeId[tid]) return map.byTradeId[tid];
  return {};
}

function updateEquipmentCheck(scheduleId, tradeId, label, field, value) {
  scheduleId = String(scheduleId || '').trim();
  tradeId = String(tradeId || '').trim();
  label = String(label || '').trim();
  field = String(field || '').trim();
  value = String(value || '').trim();

  if (!tradeId && scheduleId) tradeId = normalizeEquipmentCheckTradeId_(scheduleId);
  if (!tradeId) return { error: "거래ID 필수" };
  if (field !== 'returnStatus' && field !== 'memo') return { error: "field는 returnStatus/memo만 허용" };
  if (value.length > 500) value = value.slice(0, 500);

  // 전역 ScriptLock을 외부 스프레드시트 openByUrl(1~3초) 동안 쥐면 다른 카드의
  // 반출/반납/체크 저장까지 전부 BUSY로 튕긴다. 짧은 락으로 거래별 lease만 claim하고
  // (claimDashboardAuxMutation_ 내부), 느린 open/스캔/쓰기는 락 밖에서 수행한다.
  // 같은 거래의 중복 find-or-append는 lease가 막고, 서로 다른 거래의 동시 신규 행은
  // 원자적 appendRow로 충돌하지 않는다.
  var claim = claimDashboardAuxMutation_(tradeId, 'equipmentCheck');
  if (claim.error) return claim;

  try {
    var sheet = getEquipmentCheckSheet_(true);
    var schema = getEquipmentCheckSchema_(sheet, true);
    var rowNum = findEquipmentCheckRow_(sheet, schema, tradeId);

    if (!rowNum) {
      var seed = [];
      var width = Math.max(sheet.getLastColumn(), 4, schema.statusCol, schema.memoCol, schema.keyCol || 0, schema.labelCol || 0);
      for (var i = 0; i < width; i++) seed.push('');
      if (schema.keyCol) seed[schema.keyCol - 1] = tradeId;
      if (schema.labelCol) seed[schema.labelCol - 1] = label;
      sheet.appendRow(seed);
      rowNum = findEquipmentCheckRow_(sheet, schema, tradeId) || sheet.getLastRow();
    } else {
      if (schema.keyCol) sheet.getRange(rowNum, schema.keyCol).setValue(tradeId);
      if (schema.labelCol && label) sheet.getRange(rowNum, schema.labelCol).setValue(label);
    }

    var targetCol = field === 'returnStatus' ? schema.statusCol : schema.memoCol;
    sheet.getRange(rowNum, targetCol).setValue(value);
    invalidateDashboardCache();

    return {
      success: true,
      row: rowNum,
      tradeId: tradeId,
      label: label,
      field: field,
      value: value
    };
  } catch (err) {
    return { error: err.message };
  } finally {
    releaseDashboardAuxMutation_(claim);
  }
}

/** 등록된 예약의 고객정보와 반출·반납 일시를 원장 기준으로 한 번에 수정한다. */
function dashboardUpdateTradeDetails(tradeId, input) {
  tradeId = String(tradeId || '').trim();
  input = input || {};
  var customerName = String(input.customerName || '').trim();
  var customerPhone = String(input.customerPhone || '').trim();
  var company = String(input.company || '').trim();
  var checkoutDate = String(input.checkoutDate || '').trim();
  var checkoutTime = String(input.checkoutTime || '').trim();
  var returnDate = String(input.returnDate || '').trim();
  var returnTime = String(input.returnTime || '').trim();

  if (!tradeId) return { error: '거래ID 필수' };
  if (!customerName) return { error: '예약자명 필수' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(checkoutDate) || !/^\d{4}-\d{2}-\d{2}$/.test(returnDate)) {
    return { error: '반출일/반납일은 yyyy-MM-dd 형식이어야 합니다' };
  }
  if (!/^\d{2}:\d{2}$/.test(checkoutTime) || !/^\d{2}:\d{2}$/.test(returnTime)) {
    return { error: '반출시간/반납시간은 HH:mm 형식이어야 합니다' };
  }
  var checkoutAt = new Date(checkoutDate + 'T' + checkoutTime + ':00+09:00');
  var returnAt = new Date(returnDate + 'T' + returnTime + ':00+09:00');
  if (isNaN(checkoutAt.getTime()) || isNaN(returnAt.getTime()) || checkoutAt.getTime() >= returnAt.getTime()) {
    return { error: '반납 일시는 반출 일시보다 뒤여야 합니다' };
  }

  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    lockAcquired = lock.tryLock(1000);
    if (!lockAcquired) {
      return { error: '다른 예약 변경 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
    }
  } catch (lockErr) {
    return { error: '다른 예약 변경 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
  }

  try {
    var editLeaseBlock = dashboardTradeMutationLeaseError_(villageScriptProperties_(), tradeId, 'tradeEdit', '');
    if (editLeaseBlock) return editLeaseBlock;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var contractSheet = ss.getSheetByName('계약마스터');
    if (!contractSheet || contractSheet.getLastRow() < 2) return { error: '계약마스터 시트 없음' };
    var ids = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 1).getDisplayValues();
    var row = 0;
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === tradeId) { row = i + 2; break; }
    }
    if (!row) return { error: '계약마스터에서 거래ID를 찾지 못했습니다' };
    var currentStatus = String(contractSheet.getRange(row, 10).getDisplayValue() || '').trim();
    if (currentStatus === '취소') return { error: '취소된 예약은 편집할 수 없습니다' };

    // CAS: 클라이언트가 편집을 시작할 때 본 값(expected)과 현재 원장이 다르면
    // 다른 직원이 먼저 수정한 것이다. 통째 덮어쓰기(B:H)가 그 수정을 조용히
    // 되돌리므로 CONFLICT로 거부하고 새로고침을 안내한다. expected 미전달(구 클라이언트)은
    // 기존 동작 유지.
    var expected = null;
    try { expected = input.expected ? JSON.parse(String(input.expected)) : null; } catch (expParseErr) { expected = null; }
    if (expected && typeof expected === 'object') {
      var currentRow = contractSheet.getRange(row, 2, 1, 7).getDisplayValues()[0];
      var digitsOnly = function(v) { return String(v || '').replace(/\D/g, '').slice(-10); };
      var trimmed = function(v) { return String(v || '').trim(); };
      // 날짜/시간은 표시형식이 행마다 다를 수 있다(앱 기록: "2026-07-02"/"16:00",
      // 수동 편집: "2026-07-02 16:00:00", 레거시: "2026. 7. 2"). 문자열 그대로 비교하면
      // 값이 같아도 CONFLICT 오탐이 나므로 형식 무관 키로 정규화해 비교한다.
      var dateKeyOf = function(v) {
        var s = String(v || '').trim();
        var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
        return m ? m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2) : s;
      };
      var timeKeyOf = function(v) {
        var s = String(v || '').trim();
        var isPm = /오후|\bPM\b/i.test(s);
        var m = s.match(/(\d{1,2}):(\d{2})/);
        if (!m) return s;
        var hour = parseInt(m[1], 10);
        if (isPm && hour < 12) hour += 12;
        return ('0' + hour).slice(-2) + ':' + m[2];
      };
      var conflictChecks = [
        ['예약자명', expected.customerName, currentRow[0], trimmed],
        ['연락처', expected.customerPhone, currentRow[1], digitsOnly],
        ['업체명', expected.company, currentRow[2], trimmed],
        ['반출일', expected.checkoutDate, currentRow[3], dateKeyOf],
        ['반출시간', expected.checkoutTime, currentRow[4], timeKeyOf],
        ['반납일', expected.returnDate, currentRow[5], dateKeyOf],
        ['반납시간', expected.returnTime, currentRow[6], timeKeyOf]
      ];
      for (var ci = 0; ci < conflictChecks.length; ci++) {
        var check = conflictChecks[ci];
        if (check[1] === undefined || check[1] === null) continue;
        // 현재 셀이 비어 있으면(레거시 행의 시간 공란 등) 동시 수정의 증거가 아니라
        // 원래 비어 있던 값이다 — 클라이언트 기본값(parseDT 09:00 등)과 비교하면
        // 항상 오탐 CONFLICT가 나므로 비교를 건너뛴다 (예약자명은 필수라 예외).
        if (check[0] !== '예약자명' && check[3](check[2]) === '') continue;
        if (check[3](check[1]) !== check[3](check[2])) {
          return {
            error: '다른 기기에서 먼저 수정된 예약입니다 (' + check[0] + ' 변경됨). 새로고침 후 다시 편집하세요.',
            code: 'CONFLICT'
          };
        }
      }
    }

    var billingContractRow = contractSheet.getRange(row, 1, 1, 12).getValues()[0];
    if (String(billingContractRow[11] || '').indexOf('[승인회차') !== -1) {
      assertApprovedBillingDateChange_(billingContractRow, { startDate: checkoutDate, startTime: checkoutTime, endDate: returnDate, endTime: returnTime }, contractSheet.getRange(row, 1, 1, 12).getDisplayValues()[0]);
    }
    // B:H = 예약자명, 연락처, 업체명, 반출일, 반출시간, 반납일, 반납시간.
    contractSheet.getRange(row, 2, 1, 7).setValues([[
      customerName, customerPhone, company, checkoutDate, checkoutTime, returnDate, returnTime
    ]]);
    contractSheet.getRange(row, 2, 1, 7).setNumberFormats([['@', '@', '@', 'yyyy-MM-dd', '@', 'yyyy-MM-dd', '@']]);

    // 스케줄상세의 일정(F:I)과 예약자명(M)을 함께 맞춘다.
    propagateContractDates(ss, contractSheet, row, tradeId);
    var scheduleSheet = ss.getSheetByName('스케줄상세');
    var scheduleRows = 0;
    if (scheduleSheet && scheduleSheet.getLastRow() >= 2) {
      var scheduleIds = scheduleSheet.getRange(2, 2, scheduleSheet.getLastRow() - 1, 1).getDisplayValues();
      for (var s = 0; s < scheduleIds.length; s++) {
        if (String(scheduleIds[s][0] || '').trim() !== tradeId) continue;
        scheduleSheet.getRange(s + 2, 13).setValue(customerName);
        scheduleRows++;
      }
    }

    // 원장 시트의 원자 커밋은 여기까지다. 외부 Spreadsheet/계약서/캐시 작업은
    // 다른 거래의 카드 클릭을 막지 않도록 전역 잠금을 먼저 놓고 수행한다.
    if (lockAcquired) {
      try { lock.releaseLock(); } catch (earlyReleaseErr) {}
      lockAcquired = false;
    }

    // 개고생2.0 거래내역의 알려진 고정 열(B 예약자명, F 연락처)도 같은 거래ID(E) 기준으로 갱신.
    try {
      var ledgerUrl = villageScriptProperties_().getProperty('개고생2_URL');
      if (ledgerUrl) {
        var ledgerSheet = SpreadsheetApp.openByUrl(ledgerUrl).getSheetByName('거래내역');
        if (ledgerSheet && ledgerSheet.getLastRow() >= 2) {
          var ledgerIds = ledgerSheet.getRange(2, 5, ledgerSheet.getLastRow() - 1, 1).getDisplayValues();
          for (var l = 0; l < ledgerIds.length; l++) {
            if (String(ledgerIds[l][0] || '').trim() !== tradeId) continue;
            ledgerSheet.getRange(l + 2, 2).setValue(customerName);
            ledgerSheet.getRange(l + 2, 6).setNumberFormat('@').setValue(customerPhone);
          }
        }
      }
    } catch (ledgerErr) {
      Logger.log('거래 편집 → 개고생2.0 고객정보 전파 실패(계속): ' + ledgerErr.message);
    }

    var contractRegenPending = true;
    try {
      scheduleContractRegen(tradeId);
    } catch (contractErr) {
      Logger.log('거래 편집 → 계약서 재생성 예약 실패: ' + contractErr.message);
    }

    supaMarkTradeDirty_(tradeId);
    invalidateDashboardCache();
    invalidateTimelineCache();
    return {
      success: true,
      tradeId: tradeId,
      customerName: customerName,
      customerPhone: customerPhone,
      company: company,
      checkoutAt: checkoutDate + 'T' + checkoutTime + ':00+09:00',
      returnAt: returnDate + 'T' + returnTime + ':00+09:00',
      scheduleRows: scheduleRows,
      contractUrl: '',
      contractRegenPending: contractRegenPending
    };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  } finally {
    if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }
}

// 확인요청 M열 드롭다운과 동일한 허용값 — 등록된 거래의 계약마스터 K열(할인유형) 변경용
var DASHBOARD_DISCOUNT_TYPES_ = { "일반": true, "학생": true, "개인사업자/프리랜서": true, "단골": true, "제휴": true };
var DASHBOARD_DISCOUNT_REVISION_PREFIX_ = 'dashboardDiscountRevision_v1_';

function dashboardDiscountRevisionKey_(tid) {
  return DASHBOARD_DISCOUNT_REVISION_PREFIX_ + String(tid || '').trim();
}

function getDashboardDiscountRevision_(props, tid) {
  return Math.max(0, Number((props || villageScriptProperties_()).getProperty(
    dashboardDiscountRevisionKey_(tid)
  )) || 0);
}

/** 반드시 ScriptLock 안에서 호출. 기기 시계가 아니라 GAS 서버가 발급한 단조 revision이다. */
function nextDashboardDiscountRevision_(props, tid) {
  var previous = getDashboardDiscountRevision_(props, tid);
  var next = Math.max(Date.now(), previous + 1);
  props.setProperty(dashboardDiscountRevisionKey_(tid), String(next));
  return next;
}

/** 반드시 ScriptLock 안에서 호출. K열을 쓰기 전에 후속 작업의 내구 표식과 mutation
 * commit을 먼저 확정해, Properties quota 오류 뒤 K열만 바뀌는 부분 커밋을 막는다. */
function prepareDashboardDiscountWrite_(props, tid, mutationId) {
  var now = Date.now();
  var serverRevision = Math.max(now, getDashboardDiscountRevision_(props, tid) + 1);
  var dirtyKey = typeof supaDirtyPropertyKey_ === 'function'
    ? supaDirtyPropertyKey_(tid)
    : 'SUPA_DIRTY_v2_' + tid;
  var durableMarkers = {};
  durableMarkers[dashboardDiscountRevisionKey_(tid)] = String(serverRevision);
  durableMarkers['contractEditTS_' + tid] = String(now);
  durableMarkers[dirtyKey] = String(now) + ':' + String(Math.random()).slice(2);
  props.setProperties(durableMarkers, false);
  commitDashboardMutation_(props, tid, mutationId, 'discount');
  return serverRevision;
}

/** projection 영수증 확인용 읽기 전용 정본. dirty 표식이 사라지고 Supabase 값까지
 * 계약마스터 K열과 같을 때만 projectionReady=true를 돌려준다. */
function getTradeDiscountState(tid) {
  tid = String(tid || '').trim();
  if (!tid) return { error: '거래ID 필수' };
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('계약마스터');
    var props = villageScriptProperties_();
    var projection = typeof supaReadAuthorityRow_ === 'function'
      ? supaReadAuthorityRow_(null, null, 'trades', { trade_id: tid }, 'trade_id,discount_type,contract_regen_pending')
      : { ok: false };
    var projectedDiscountType = projection.ok
      ? String((projection.row || {}).discount_type || '').trim()
      : '';
    var lock = LockService.getScriptLock();
    var lockAcquired = false;
    try {
      lockAcquired = lock.tryLock(1000);
      if (!lockAcquired) {
        return { error: '할인유형 정본 확인이 지연되고 있습니다.', code: 'BUSY', retryable: true };
      }
      if (!sheet || sheet.getLastRow() < 2) return { error: '계약마스터 시트 없음' };
      var ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
      var row = -1;
      for (var i = 0; i < ids.length; i++) {
        if (String(ids[i][0] || '').trim() === tid) { row = i + 2; break; }
      }
      if (row < 0) return { error: '거래를 찾을 수 없음: ' + tid };

      // K열·revision·dirty를 같은 짧은 잠금 안에서 읽어 서로 다른 변경 시점이
      // 한 응답에 섞이지 않게 한다. Supabase HTTP는 잠금 전에 끝냈다.
      var discountType = String(sheet.getRange(row, 11).getDisplayValue() || '').trim();
      var serverRevision = getDashboardDiscountRevision_(props, tid);
      var dirtyKey = typeof supaDirtyPropertyKey_ === 'function'
        ? supaDirtyPropertyKey_(tid)
        : 'SUPA_DIRTY_v2_' + tid;
      var dirty = !!props.getProperty(dirtyKey);
      return {
        success: true,
        tradeId: tid,
        discountType: discountType,
        serverRevision: serverRevision,
        projectionReady: !dirty && !!projection.ok && projectedDiscountType === discountType,
        projectedDiscountType: projectedDiscountType,
        projectedContractRegenPending: projection.ok ? !!(projection.row || {}).contract_regen_pending : true,
        projectionPending: dirty || !projection.ok || projectedDiscountType !== discountType
      };
    } finally {
      if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
    }
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  }
}

/** 등록된 거래의 할인유형(계약마스터 K열) 변경 — 금액·계약서는 재생성 워커가 반영한다.
 *  이 거래 1건에만 적용되며 고객DB(빌리지2.0 I열) 기본값은 바꾸지 않는다. */
function updateTradeDiscountType(tid, discountType, options) {
  tid = String(tid || '').trim();
  discountType = String(discountType || '').trim();
  options = options && typeof options === 'object' ? options : {};
  var mutationId = normalizeDashboardMutationId_(options.mutationId || options.mutation_id || '');
  var mutationCreatedAt = Math.max(0, Number(options.mutationCreatedAt || options.mutation_created_at) || 0);
  var clientInstanceId = String(options.clientInstanceId || options.client_instance_id || '').trim().slice(0, 120);
  var clientSequence = Math.max(0, Number(options.clientSequence || options.client_sequence) || 0);
  var previousDiscountTypes = [];
  var rawPreviousDiscountTypes = options.previousDiscountTypes;
  if (typeof rawPreviousDiscountTypes === 'string') {
    try { rawPreviousDiscountTypes = JSON.parse(rawPreviousDiscountTypes || '[]'); } catch (parsePreviousErr) {
      rawPreviousDiscountTypes = [rawPreviousDiscountTypes];
    }
  }
  if (Array.isArray(rawPreviousDiscountTypes)) {
    rawPreviousDiscountTypes.forEach(function(value) {
      var clean = String(value == null ? '' : value).trim();
      if (previousDiscountTypes.indexOf(clean) === -1) previousDiscountTypes.push(clean);
    });
  }
  if (options.previousDiscountType !== undefined && options.previousDiscountType !== null) {
    var singlePrevious = String(options.previousDiscountType == null ? '' : options.previousDiscountType).trim();
    if (previousDiscountTypes.indexOf(singlePrevious) === -1) previousDiscountTypes.push(singlePrevious);
  }
  if (!tid) return { error: "거래ID 필수" };
  if (!DASHBOARD_DISCOUNT_TYPES_[discountType]) {
    return { error: "할인유형은 일반/학생/개인사업자·프리랜서/단골/제휴만 허용" };
  }

  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  try {
    lockAcquired = lock.tryLock(1000);
    if (!lockAcquired) {
      return { error: '다른 변경 작업 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
    }
  } catch (lockErr) {
    return { error: '다른 변경 작업 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
  }

  var changed = false;
  try {
    var props = villageScriptProperties_();
    var discountLeaseBlock = dashboardTradeMutationLeaseError_(props, tid, 'discount', '');
    if (discountLeaseBlock) return discountLeaseBlock;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('계약마스터');
    if (!sheet || sheet.getLastRow() < 2) return { error: "계약마스터 시트 없음" };

    var ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
    var row = -1;
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === tid) { row = i + 2; break; }
    }
    if (row < 0) return { error: "거래를 찾을 수 없음: " + tid };

    var current = String(sheet.getRange(row, 11).getDisplayValue() || '').trim(); // K열
    var serverRevision = getDashboardDiscountRevision_(props, tid);
    var mutation = beginDashboardMutation_(
      props, tid, mutationId, 'discount', discountType, mutationCreatedAt, clientInstanceId, clientSequence
    );
    if (mutation.error) return { error: mutation.error };
    if (mutation.skip) {
      return {
        success: true,
        tradeId: tid,
        discountType: current,
        duplicate: true,
        stale: current !== discountType,
        superseded: !!mutation.pendingLater,
        unchanged: current === discountType,
        contractRegenPending: !!mutation.pendingLater,
        serverRevision: serverRevision
      };
    }

    // wall-clock은 기기마다 다르므로 순서 판정에 쓰지 않는다. 같은 앱 인스턴스에서만
    // 단조 sequence를 비교하고, 다른 기기/재시작은 사용자가 본 previous 값으로 CAS한다.
    var previousLogMatchesCurrent = !!mutationId && !!mutation.previousTarget && mutation.previousTarget === current;
    var hasComparableClientOrder = previousLogMatchesCurrent && !!clientInstanceId &&
      clientInstanceId === mutation.previousClientId && clientSequence > 0 && mutation.previousClientSeq > 0;
    var staleByClientOrder = hasComparableClientOrder && clientSequence < mutation.previousClientSeq;
    var newerByClientOrder = hasComparableClientOrder && clientSequence >= mutation.previousClientSeq;
    var matchesExpectedPrevious = previousDiscountTypes.indexOf(current) !== -1;
    if (mutationId && current !== discountType && (staleByClientOrder || (!newerByClientOrder && previousDiscountTypes.length && !matchesExpectedPrevious))) {
      commitDashboardMutation_(props, tid, mutationId, 'discount');
      return {
        success: true,
        tradeId: tid,
        discountType: current,
        stale: true,
        unchanged: true,
        contractRegenPending: false,
        serverRevision: serverRevision
      };
    }
    if (current === discountType) {
      commitDashboardMutation_(props, tid, mutationId, 'discount');
      return {
        success: true,
        tradeId: tid,
        discountType: discountType,
        unchanged: true,
        contractRegenPending: false,
        serverRevision: serverRevision
      };
    }
    // quota/Properties 오류는 원장을 건드리기 전에 끝낸다. 이 표식들이 모두 확정된
    // 뒤에만 K열을 써서 계약서·Supabase 투영 없는 부분 커밋을 만들지 않는다.
    serverRevision = prepareDashboardDiscountWrite_(props, tid, mutationId);
    sheet.getRange(row, 11).setValue(discountType);
    changed = true;
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  } finally {
    if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }

  // 잠금 밖: 재생성 예약(디바운스 워커)과 캐시/동기화 갱신 — 잠금 점유를 늘리지 않는다
  try { scheduleContractRegen(tid); } catch (regenErr) {}
  try { supaMarkTradeDirty_(tid); } catch (dirtyErr) {}
  try { invalidateDashboardCacheForTrade_(tid); } catch (cacheErr) {}
  return {
    success: true,
    tradeId: tid,
    discountType: discountType,
    contractRegenPending: changed,
    serverRevision: serverRevision
  };
}

/** 과거 계약서에 이미 적용된 할인유형만 복원한다. 금액/문서/입금/고객DB는 쓰지 않는다.
 * inspect(dryRun) → snapshot CAS → K열 1셀 → readback. 일반 할인변경/재생성과 분리한다. */
function historicalDiscountSnapshot_(tid, masterSheet, ledgerSheet, contractSheet, contractTitle, documentTimeZone) {
  function uniqueRow(sheet, col) {
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, sheet.getLastColumn()).getValues();
    var found = [];
    rows.forEach(function(row, index) { if (String(row[col] || '').trim() === tid) found.push({ row: index + 2, cells: row }); });
    if (found.length !== 1) throw new Error('과거 할인 복원: 거래ID 행이 유일하지 않습니다');
    if (col === 4) {
      var file = String(found[0].cells[2] || '').match(/\/d\/([\w-]+)/);
      var sharing = file ? rows.filter(function(row) {
        var other = String(row[2] || '').match(/\/d\/([\w-]+)/);
        return other && other[1] === file[1];
      }).length : 0;
      if (sharing !== 1) throw new Error('과거 할인 복원: 다른 거래와 계약서 공유');
    }
    return found[0];
  }
  var master = uniqueRow(masterSheet, 0), ledger = uniqueRow(ledgerSheet, 4);
  if (String(master.cells[1] || '').trim() !== String(ledger.cells[1] || '').trim()) throw new Error('과거 할인 복원: 고객명 불일치');
  var range = contractSheet.getDataRange(), cells = range.getValues(), formulas = range.getFormulas();
  if (!cells.length || cells.length > 250) throw new Error('과거 할인 복원: 계약서 범위 확인 필요');
  var flat = [].concat.apply([], cells).map(function(v) { return String(v == null ? '' : v).trim(); });
  function phone(value) {
    var digits = String(value || '').replace(/\D/g, '');
    if (digits.indexOf('82') === 0) digits = '0' + digits.slice(2);
    if (digits.length === 10 && digits.indexOf('10') === 0) digits = '0' + digits;
    return digits;
  }
  var mentionedIds = flat.join(' ').match(/\b\d{6}-\d{3}\b/g) || [];
  if (mentionedIds.some(function(id) { return id !== tid; })) throw new Error('과거 할인 복원: 다른 거래ID의 계약서');
  function field(label, fallbackCol) {
    for (var r = 0; r < cells.length; r++) {
      for (var c = 0; c < cells[r].length; c++) {
        var cellLabel = String(cells[r][c] || '').replace(/\s/g, '');
        if (cellLabel !== label && !(label === '총결제금액' && cellLabel === '총결제금액(VAT10%포함)') &&
            !(label === '반납일자' && cellLabel === '반납일자(예정)')) continue;
        for (var next = c + 1; next < cells[r].length; next++) {
          var candidate = cells[r][next];
          if (candidate === '' || candidate == null) continue;
          // 구형 양식의 빈 값 뒤에 있는 다음 라벨을 고객정보/할인값으로 읽지 않는다.
          if (/^(연락처|반출직원|반납직원|추가할인|장기할인|쿠폰할인)$/.test(String(candidate).replace(/\s/g, ''))) return '';
          return candidate;
        }
        // 라벨 오른쪽이 비었으면 빈 필드다. 구형 연락처 라벨이 I열에 있을 때
        // 고정 I열 fallback은 라벨 자신/왼쪽 다른 필드를 연락처로 오독한다.
        return '';
      }
    }
    return null;
  }
  var masterTimeZone = masterSheet.getParent().getSpreadsheetTimeZone();
  var ledgerTimeZone = ledgerSheet.getParent().getSpreadsheetTimeZone();
  function rentalDate(value, timeZone, yearHint, notBefore) {
    if (value instanceof Date) return Utilities.formatDate(value, timeZone, 'yyyy-MM-dd');
    var text = String(value || '').trim();
    // 24시는 다음날 자정인지 원장 날짜의 자정인지 원문 확인이 필요하다.
    if (/24\s*(?::|시)/.test(text)) return '';
    var match = text.match(/^(\d{4}|\d{2})[-/.](\d{1,2})[-/.](\d{1,2})(?:\D|$)/);
    var omittedYear = false;
    if (!match) {
      match = text.match(/^(?:(\d{4}|\d{2})\s*년\s*)?(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
      omittedYear = !!match && !match[1];
    }
    // 구형 숫자 YYMMDD는 정확한 거래별 파일명으로 결속된 문서에서만 허용한다.
    if (!match && yearHint) match = text.match(/^(\d{2})(\d{2})(\d{2})$/);
    if (!match || (omittedYear && !yearHint)) return '';
    var year = omittedYear ? yearHint : Number(match[1]);
    if (!omittedYear && match[1].length === 2) year += 2000;
    var month = Number(match[2]), day = Number(match[3]);
    function key(y) { return String(y) + '-' + ('0' + month).slice(-2) + '-' + ('0' + day).slice(-2); }
    // 연도 없는 반납일은 문서에 명시된 반출일부터 딱 한 해만 넘어갈 수 있다.
    if (omittedYear && notBefore && key(year) < notBefore) year++;
    var date = new Date(Date.UTC(year, month - 1, day));
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return '';
    return key(year);
  }
  var borrower = field('예약자(상호)', 2), contact = field('연락처', 8);
  var start = field('대여일자', 2), end = field('반납일자', 2);
  var expectedPhone = phone(master.cells[2]), expectedName = String(master.cells[1] || '').trim();
  var masterStart = rentalDate(master.cells[4], masterTimeZone), masterEnd = rentalDate(master.cells[6], masterTimeZone);
  var titleBound = String(contractTitle || '').trim() === '계약서_' + tid + '_' + expectedName;
  var documentYear = titleBound && /^\d{6}-\d{3}$/.test(tid) ? 2000 + Number(tid.slice(0, 2)) : 0;
  var documentStart = rentalDate(start, documentTimeZone, documentYear);
  var documentEnd = rentalDate(end, documentTimeZone, documentYear, documentStart);
  var missingIdentity = borrower === '' || contact === '' || start === '' || end === '';
  var legacyBound = missingIdentity && borrower !== null && contact !== null && start !== null && end !== null &&
    titleBound &&
    phone(ledger.cells[5]) === expectedPhone && rentalDate(ledger.cells[0], ledgerTimeZone) === masterStart;
  if (!expectedPhone || (String(borrower || '').trim() !== expectedName && !(legacyBound && borrower === '')) ||
      (phone(contact) !== expectedPhone && !(legacyBound && contact === ''))) {
    throw new Error('과거 할인 복원: 계약서 고객 식별정보 불일치');
  }
  if (!masterStart || (documentStart !== masterStart && !(legacyBound && start === '')) ||
      !masterEnd || (documentEnd !== masterEnd && !(legacyBound && end === ''))) {
    throw new Error('과거 할인 복원: 계약서 대여기간 불일치');
  }
  var pre = field('사전할인', 2), add = field('추가할인', 8);
  // 최근 템플릿은 추가할인 라벨이 비어 있어도 사전할인과 같은 행 I셀을 사용한다.
  if (add === null && pre !== null) {
    for (var ri = 0; ri < cells.length; ri++) {
      if (cells[ri].some(function(v) { return String(v || '').replace(/\s/g, '') === '사전할인'; })) add = String(cells[ri][8] || '').trim();
    }
  }
  var cleanPre = String(pre || '').replace(/\s/g, ''), cleanAdd = add === '' ? '해당없음' : String(add || '').replace(/\s/g, '');
  var category = null;
  if (/^학생(?:20|30)%$/.test(cleanPre)) category = '학생';
  if (cleanPre === '개인사업자/프리랜서20%') category = '개인사업자/프리랜서';
  if ((category || cleanPre === '해당없음') && cleanAdd === '단골10%') category = '단골';
  if ((category || cleanPre === '해당없음') && cleanAdd === '제휴업체20%') category = '제휴';
  if (cleanPre === '해당없음' && cleanAdd === '해당없음') category = '일반';
  if (cleanAdd !== '해당없음' && cleanAdd !== '단골10%' && cleanAdd !== '제휴업체20%') category = null;
  var total = Number(String(field('총결제금액', 7) || '').replace(/[^0-9.-]/g, ''));
  if (!Number.isSafeInteger(total) || total <= 0 || !Number.isSafeInteger(ledger.cells[8]) || total !== ledger.cells[8]) {
    throw new Error('과거 할인 복원: 기존 계약서와 거래내역 금액 대조 필요');
  }
  return { master: master, ledger: ledger, document: { cells: cells, formulas: formulas, title: String(contractTitle || '') }, category: category, amount: total };
}

function historicalDiscountSnapshotDigest_(snapshot) {
  // 행 정렬은 식별자가 아니다. 거래ID로 다시 찾은 셀/수식 전체를 CAS한다.
  var value = JSON.stringify({ master: snapshot.master.cells, ledger: snapshot.ledger.cells, document: snapshot.document });
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8).map(function(b) {
    return ('0' + ((b + 256) % 256).toString(16)).slice(-2);
  }).join('');
}

function restoreTradeDiscountMetadata(args) {
  args = args || {};
  var tid = String(args.tid || '').trim(), desired = String(args.discountType || '').trim();
  var mutationId = normalizeDashboardMutationId_(args.mutationId), dryRun = args.dryRun === true;
  if (!/^\d{6}-\d{3}$/.test(tid) || !DASHBOARD_DISCOUNT_TYPES_[desired] || !mutationId || args.previousDiscountType === undefined) {
    return { success: false, error: '과거 할인 복원: 거래ID/유형/mutationId/이전값 필수', noMutationPerformed: true };
  }
  var props = operationalPropertyStore_('receipts'), lock = LockService.getScriptLock(), held = false, wrote = false;
  var receiptKey = 'historicalDiscountRestore_v1_' + tid;
  try {
    var master = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('계약마스터');
    var ledger = openTradeLedgerContext_().sheet;
    var ledgerRows = ledger.getRange(2, 1, ledger.getLastRow() - 1, ledger.getLastColumn()).getValues();
    var matches = ledgerRows.filter(function(row) { return String(row[4] || '').trim() === tid; });
    if (matches.length !== 1) throw new Error('과거 할인 복원: 거래내역 식별 불일치');
    var url = String(matches[0][2] || '').trim(), id = url.match(/^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:\/|$)/);
    if (!id) throw new Error('과거 할인 복원: 원본 계약서 링크 없음');
    if (ledgerRows.filter(function(row) { return String(row[2] || '').match(/\/d\/([\w-]+)/) && String(row[2]).match(/\/d\/([\w-]+)/)[1] === id[1]; }).length !== 1) {
      throw new Error('과거 할인 복원: 다른 거래와 계약서 공유');
    }
    // Drive 열기는 전역 잠금 밖에서 한다. 읽기만 하며 재생성을 절대 예약하지 않는다.
    var documentBook = SpreadsheetApp.openById(id[1]), contractTitle = documentBook.getName();
    var document = documentBook.getSheets()[0];
    // dryRun의 스냅샷은 이후 쓰기 시 잠금 안에서 다시 CAS한다. 순수 검사까지
    // 전역 쓰기 잠금을 잡아 대량 과거 점검이 현재 예약 등록을 밀어내면 안 된다.
    if (!dryRun) {
      if (!lock.tryLock(10000)) return { success: false, code: 'BUSY', noMutationPerformed: true };
      held = true;
    }
    var lease = dryRun ? null : dashboardTradeMutationLeaseError_(props, tid, 'discountMetadata', '');
    if (lease) throw new Error(lease.error || '과거 할인 복원: 다른 변경 진행 중');
    if (props.getProperty('contractEditTS_' + tid) || props.getProperty('contractRegenClaim_v1_' + tid) || props.getProperty('contractDirectRegen_v1_' + tid)) throw new Error('과거 할인 복원: 계약서 재생성 진행 중');
    var snapshot = historicalDiscountSnapshot_(tid, master, ledger, document, contractTitle, documentBook.getSpreadsheetTimeZone());
    if (String(snapshot.ledger.cells[2] || '').trim() !== url) throw new Error('과거 할인 복원: 계약서 링크 변경됨');
    if (snapshot.category !== desired) throw new Error('과거 할인 복원: 원본 계약서 할인유형과 다름');
    var digest = historicalDiscountSnapshotDigest_(snapshot), previous = String(snapshot.master.cells[10] || '').trim();
    var rawReceipt = props.getProperty(receiptKey), receipt = rawReceipt ? JSON.parse(rawReceipt) : null;
    if (!dryRun && receipt) {
      if (receipt.phase !== 'completed' || receipt.mutationId !== mutationId || receipt.desired !== desired || receipt.beforeDigest !== args.expectedSnapshotDigest || receipt.afterDigest !== digest) {
        throw new Error('과거 할인 복원: 기존 영수증 확인 필요; 재실행 금지');
      }
      return { success: true, duplicate: true, tradeId: tid, discountType: previous, amount: snapshot.amount, contractUrl: url, contractRegenPending: false, serverRevision: receipt.serverRevision };
    }
    if (previous !== String(args.previousDiscountType).trim()) throw new Error('과거 할인 복원: 할인유형 동시 변경');
    if (dryRun) return { success: true, dryRun: true, tradeId: tid, discountType: previous, recoveredDiscountType: snapshot.category, amount: snapshot.amount, contractUrl: url, snapshotDigest: digest };
    if (!args.expectedSnapshotDigest || digest !== args.expectedSnapshotDigest) throw new Error('과거 할인 복원: 기준선 변경 또는 증거 없음');
    if (previous === desired) return { success: true, unchanged: true, tradeId: tid, discountType: desired, amount: snapshot.amount, contractUrl: url, contractRegenPending: false };
    var revision = Math.max(Date.now(), getDashboardDiscountRevision_(props, tid) + 1), markers = {};
    receipt = { phase: 'pending', mutationId: mutationId, desired: desired, beforeDigest: digest, serverRevision: revision };
    markers[receiptKey] = JSON.stringify(receipt);
    markers[dashboardDiscountRevisionKey_(tid)] = String(revision);
    var dirtyKey = typeof supaDirtyPropertyKey_ === 'function' ? supaDirtyPropertyKey_(tid) : 'SUPA_DIRTY_v2_' + tid;
    markers[dirtyKey] = String(revision) + ':historicalDiscountMetadata';
    props.setProperties(markers, false);
    wrote = true;
    master.getRange(snapshot.master.row, 11).setValue(desired);
    snapshot.master.cells[10] = desired;
    var expectedAfter = historicalDiscountSnapshotDigest_(snapshot);
    var after = historicalDiscountSnapshot_(tid, master, ledger, document, documentBook.getName(), documentBook.getSpreadsheetTimeZone());
    if (historicalDiscountSnapshotDigest_(after) !== expectedAfter) throw new Error('과거 할인 복원: 저장 후 대조 불일치; 재실행 금지');
    receipt.phase = 'completed'; receipt.afterDigest = expectedAfter;
    props.setProperty(receiptKey, JSON.stringify(receipt));
    lock.releaseLock(); held = false;
    // 위 durable dirty 표식만 사용한다. 과거 메타데이터 정정으로 재고 알림을 예약하지 않는다.
    try { invalidateDashboardCacheForTrade_(tid); } catch (cacheErr) {}
    return { success: true, tradeId: tid, discountType: desired, previousDiscountType: previous, amount: after.amount, contractUrl: url,
      metadataOnly: true, financialCellsPreserved: true, contractRegenPending: false, serverRevision: revision, snapshotDigest: expectedAfter };
  } catch (err) {
    return { success: false, error: err && err.message ? err.message : String(err), noMutationPerformed: !wrote, readbackRequired: wrote, customerNotificationSent: false };
  } finally { if (held) try { lock.releaseLock(); } catch (releaseErr) {} }
}

// 현재 대화에서 AI가 선택한 취소 대상과 실시간 원장을 대조한다. 의도는 키워드로 재판단하지 않는다.
function validateRegisteredCancellationBaseline_(tradeId, expected, state) {
  if (!expected || !expected.operationId || !expected.expectedPeriod || !Array.isArray(expected.expectedRows) || !expected.expectedRows.length) throw new Error('취소 기준선이 필요합니다');
  var approval=expected.staffApproval;
  if (!approval || approval.source !== 'kakao_staff_confirmed' || !approval.customerRequest || !approval.staffConfirmation || !(approval.conversationRevision > 0)) throw new Error('취소 합의 근거가 필요합니다');
  if (state.contract.status !== '예약') throw new Error('예약 상태의 거래만 자동 취소할 수 있습니다');
  ['startDate','startTime','endDate','endTime'].forEach(function(key) { if (!expected.expectedPeriod[key] || state.contract[key] !== expected.expectedPeriod[key]) throw new Error('취소 대상 예약 기간이 변경되었습니다'); });
  var rows=state.schedule.rows, seen={};
  if (rows.length !== expected.expectedRows.length) throw new Error('취소 대상 스케줄이 변경되었습니다');
  expected.expectedRows.forEach(function(row) {
    if (String(row.scheduleId).indexOf(tradeId+'-') !== 0 || seen[row.scheduleId]) throw new Error('취소 대상 스케줄ID가 올바르지 않습니다');
    seen[row.scheduleId]=true;
    var matches=rows.filter(function(current){return current.scheduleId===row.scheduleId;});
    if(matches.length!==1 || matches[0].name!==row.expectedName || matches[0].qty!==row.expectedQty) throw new Error('취소 대상 장비 또는 수량이 변경되었습니다');
  });
}

function cancellationBusyBeforeWrite_(result, tradeId, status, expected) {
  if (status !== '취소' || !expected || !expected.operationId || result.code !== 'BUSY' || result.retryable !== true) return result;
  return Object.assign({}, result, {
    success: false, tradeId: tradeId, operationId: expected.operationId,
    noMutationPerformed: true, outcomeUnknown: false, attemptedStage: 'preflight',
    attemptedStageState: 'not_started', appliedStages: []
  });
}

function updateDashboardContractStatus(tradeId, status, expectedCancellation) {
  tradeId = String(tradeId || '').trim();
  status = String(status || '').trim();
  var allowed = { "예약": true, "반출": true, "취소": true, "반납완료": true };

  if (!tradeId) return { error: "거래ID 필수" };
  if (!allowed[status]) return { error: "계약상태는 예약/반출/취소/반납완료만 허용" };

  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  var structureProjectionQueued = false;
  var cancelCleanupQueued = false;
  var cancellationWriteAttempted = false;
  try {
    lockAcquired = lock.tryLock(status === '취소' && expectedCancellation ? 20000 : 1000);
  } catch (lockErr) {
    lockAcquired = false;
  }
  if (!lockAcquired) {
    return cancellationBusyBeforeWrite_({error: '다른 예약 변경 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true}, tradeId, status, expectedCancellation);
  }

  try {
    var statusLeaseBlock = dashboardTradeMutationLeaseError_(villageScriptProperties_(), tradeId, 'contractStatus', '');
    if (statusLeaseBlock) return cancellationBusyBeforeWrite_(statusLeaseBlock, tradeId, status, expectedCancellation);
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('계약마스터');
    if (!sheet || sheet.getLastRow() < 2) return { error: "계약마스터 시트 없음" };

    var ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || '').trim() === tradeId) {
        var row = i + 2;
        var currentStatus = String(sheet.getRange(row, 10).getDisplayValue() || '').trim();

        if (status === "반납완료" && currentStatus === "취소") {
          return { error: "취소 처리된 계약은 반납완료로 바꿀 수 없습니다: " + tradeId };
        }
        if (status === "취소" && isDashboardTradeCheckoutStarted_(ss, tradeId)) {
          return { error: "이미 반출된 거래는 취소할 수 없습니다. 반납 절차로 마감해주세요: " + tradeId };
        }
        if (status === "반납완료") {
          var closeProps = villageScriptProperties_();
          var previousDone = closeProps.getProperty('returnDone_' + tradeId);
          var previousDoneAt = closeProps.getProperty('returnDoneAt_' + tradeId);
          var contractResult = setDashboardReturnContractStatus_(tradeId, true, closeProps);
          if (contractResult && contractResult.error) return contractResult;
          try {
            var doneAt = formatDashboardDoneAt_(new Date());
            closeProps.setProperty('returnDone_' + tradeId, '1');
            closeProps.setProperty('returnDoneAt_' + tradeId, doneAt);
            scheduleDashboardStructureProjectionUnderLock_(tradeId, {
              returnState: {
                done: true,
                doneAt: doneAt,
                status: status,
                returnCounts: contractResult.completionCheck && contractResult.completionCheck.returnCountsSnapshot
              }
            });
            structureProjectionQueued = true;
            try { clearDashboardCheckoutItemChecks_(tradeId, closeProps); } catch (cleanupErr) {
              Logger.log('반출 체크 정리 실패(완료 유지): ' + cleanupErr.message);
            }
            invalidateDashboardCache();
            return { success: true, tradeId: tradeId, status: status, row: contractResult.row, returnDoneAt: doneAt };
          } catch (closeErr) {
            try {
              if (previousDone === null) closeProps.deleteProperty('returnDone_' + tradeId);
              else closeProps.setProperty('returnDone_' + tradeId, previousDone);
              if (previousDoneAt === null) closeProps.deleteProperty('returnDoneAt_' + tradeId);
              else closeProps.setProperty('returnDoneAt_' + tradeId, previousDoneAt);
            } catch (restorePropErr) {}
            try { rollbackDashboardReturnContractStatus_(contractResult, closeProps); } catch (rollbackErr) {
              return { error: '반납완료 저장 및 원상복구 실패: ' + rollbackErr.message };
            }
            invalidateDashboardCache();
            return { error: '반납완료 저장 실패(원상복구): ' + closeErr.message };
          }
        }

        if (status === "취소") {
          var cancellationBefore = null;
          if (expectedCancellation) {
            cancellationBefore = readRegisteredTradeCorrectionState_(tradeId, false);
            validateRegisteredCancellationBaseline_(tradeId, expectedCancellation, cancellationBefore);
          }
          cancellationWriteAttempted = true;
          sheet.getRange(row, 10).setValue(status); // J열: 계약상태
          var cancelProps = villageScriptProperties_();
          cancelProps.deleteProperty('returnDone_' + tradeId);
          cancelProps.deleteProperty('returnDoneAt_' + tradeId);
          cancelProps.deleteProperty('returnPrevContractStatus_' + tradeId);
          cancelContract(ss, tradeId, row);
          cancelCleanupQueued = true;
          invalidateDashboardCache();
          if (expectedCancellation) {
            var cancellationAfter = readRegisteredTradeCorrectionState_(tradeId, false, true);
            if (cancellationAfter.contract.status !== '취소' || cancellationAfter.schedule.rows.length) throw new Error('취소 후 원장 검증 실패');
            return { success:true, tradeId:tradeId, operationId:expectedCancellation.operationId, status:status, row:row, cancelled:true,
              customerNotificationSent:false, readback:cancellationAfter, authoritativeReadback:{before:cancellationBefore,after:cancellationAfter} };
          }
          return { success: true, tradeId: tradeId, status: status, row: row, cancelled: true };
        }

        var props = villageScriptProperties_();
        var oldDone = props.getProperty('returnDone_' + tradeId);
        var oldDoneAt = props.getProperty('returnDoneAt_' + tradeId);
        var oldPrev = props.getProperty('returnPrevContractStatus_' + tradeId);
        try {
          props.deleteProperty('returnDone_' + tradeId);
          props.deleteProperty('returnDoneAt_' + tradeId);
          props.deleteProperty('returnPrevContractStatus_' + tradeId);
          sheet.getRange(row, 10).setValue(status); // J열: 계약상태
          applyContractMasterStatusRowStyle_(sheet, row, status);
          scheduleDashboardStructureProjectionUnderLock_(tradeId, {
            returnState: { done: false, doneAt: null, status: status, returnCounts: null }
          });
          structureProjectionQueued = true;
          invalidateDashboardCache();
          return { success: true, tradeId: tradeId, status: status, row: row };
        } catch (statusErr) {
          try { sheet.getRange(row, 10).setValue(currentStatus); } catch (rollbackValueErr) {}
          try { applyContractMasterStatusRowStyle_(sheet, row, currentStatus); } catch (rollbackStyleErr) {}
          try {
            if (oldDone === null) props.deleteProperty('returnDone_' + tradeId); else props.setProperty('returnDone_' + tradeId, oldDone);
            if (oldDoneAt === null) props.deleteProperty('returnDoneAt_' + tradeId); else props.setProperty('returnDoneAt_' + tradeId, oldDoneAt);
            if (oldPrev === null) props.deleteProperty('returnPrevContractStatus_' + tradeId); else props.setProperty('returnPrevContractStatus_' + tradeId, oldPrev);
          } catch (rollbackPropErr) {}
          return { error: '계약상태 변경 실패(원상복구): ' + statusErr.message };
        }
      }
    }
    return { error: "계약마스터에서 거래ID를 찾지 못했습니다" };
  } catch (err) {
    return { success:false, error:err.message, ...(expectedCancellation ? {outcomeUnknown:cancellationWriteAttempted, noMutationPerformed:!cancellationWriteAttempted} : {}) };
  } finally {
    if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
    if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
    if (cancelCleanupQueued) ensureCancelledTradeCleanupTrigger_(1000);
  }
}

function getEquipmentCheckSpreadsheet_() {
  var props = villageScriptProperties_();
  var url = props.getProperty("개고생2_URL");
  if (url) {
    try {
      return SpreadsheetApp.openByUrl(url);
    } catch (err) {
      // 빌리지2.0 접근 실패 시 현재 통합 재고 시트로 폴백해 오늘 일정 자체는 멈추지 않게 한다.
    }
  }
  return SpreadsheetApp.getActiveSpreadsheet();
}

function getEquipmentCheckSheet_(createIfMissing) {
  var ss = getEquipmentCheckSpreadsheet_();
  var sheet = ss.getSheetByName('장비체크') || ss.getSheetByName('장비 체크');
  if (!sheet && createIfMissing) {
    sheet = ss.insertSheet('장비체크');
    sheet.getRange(1, 1, 1, 4).setValues([['거래ID', '예약자명', '반납 상태', '특이사항']]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function getEquipmentCheckSchema_(sheet, ensureHeaders) {
  var lastCol = Math.max(sheet.getLastColumn(), 4);
  if (sheet.getLastRow() < 1 && ensureHeaders) {
    sheet.getRange(1, 1, 1, 4).setValues([['거래ID', '예약자명', '반납 상태', '특이사항']]);
  }

  var headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var hasHeader = headers.some(function(h) { return String(h || '').trim() !== ''; });
  if (!hasHeader && ensureHeaders) {
    headers = ['거래ID', '예약자명', '반납 상태', '특이사항'];
    sheet.getRange(1, 1, 1, 4).setValues([headers]);
  }
  if (ensureHeaders) {
    var firstHeader = String(headers[0] || '').replace(/\s+/g, '');
    var secondHeader = String(headers[1] || '').replace(/\s+/g, '');
    if (!firstHeader || firstHeader === '스케줄ID' || firstHeader === 'ScheduleID') {
      sheet.getRange(1, 1).setValue('거래ID');
      headers[0] = '거래ID';
    }
    if (!secondHeader || secondHeader === '장비명' || secondHeader === '품목명') {
      sheet.getRange(1, 2).setValue('예약자명');
      headers[1] = '예약자명';
    }
    if (!String(headers[2] || '').trim()) {
      sheet.getRange(1, 3).setValue('반납 상태');
      headers[2] = '반납 상태';
    }
    if (!String(headers[3] || '').trim()) {
      sheet.getRange(1, 4).setValue('특이사항');
      headers[3] = '특이사항';
    }
  }

  var keyCol = _findHeaderCol_(headers, ['거래ID', '거래 Id', '거래id', '스케줄ID', '스케줄 Id', 'Schedule ID', 'ScheduleId']) || 1;
  var labelCol = _findHeaderCol_(headers, ['예약자명', '예약자', '고객명', '장비명', '장비 이름', '품목명', '품목', '장비']) || 2;

  return {
    keyCol: keyCol,
    labelCol: labelCol,
    statusCol: 3,
    memoCol: 4
  };
}

function findEquipmentCheckRow_(sheet, schema, tradeId) {
  if (!sheet || sheet.getLastRow() < 2) return 0;

  var lastCol = Math.max(sheet.getLastColumn(), 4, schema.keyCol || 0);
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, lastCol).getDisplayValues();
  var fallbackRow = 0;

  for (var i = 0; i < values.length; i++) {
    var row = values[i];
    var rawKey = schema.keyCol ? String(row[schema.keyCol - 1] || '').trim() : '';
    if (rawKey === tradeId) return i + 2;
    if (!fallbackRow && normalizeEquipmentCheckTradeId_(rawKey) === tradeId) fallbackRow = i + 2;
  }

  return fallbackRow;
}

function normalizeEquipmentCheckTradeId_(value) {
  var raw = String(value || '').trim();
  var exact = raw.match(/^(\d{6}-\d{3})$/);
  if (exact) return exact[1];
  var fromSchedule = raw.match(/^(\d{6}-\d{3})-\d+$/);
  if (fromSchedule) return fromSchedule[1];
  return raw;
}

/**
 * 개고생2.0/빌리지2.0 거래내역에서 계약서 링크, G열 발행처 상호, J열 결제수단을 읽어 대시보드에 붙인다.
 */
var DASHBOARD_TRADE_EXTRA_CACHE_PREFIX_ = 'dashboard_trade_extra_v3_';
var DASHBOARD_TRADE_EXTRA_CACHE_SECONDS_ = 300;

function emptyDashboardTradeExtra_() {
  return {
    tradeRowFound: false,
    contractUrl: '',
    contractRegenPending: false,
    paymentMethod: '',
    paymentSource: '',
    paymentWarning: '',
    depositStatus: '',
    proofType: '',
    issueStatus: '',
    billingCompany: '',
    issueNote: '',
    actualAmount: null
  };
}

function getDashboardTradeExtraCacheKey_(tid) {
  return DASHBOARD_TRADE_EXTRA_CACHE_PREFIX_ +
    String(tid || '').trim().replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 120);
}

function buildDashboardTradeExtraFromRow_(row, columns) {
  var extra = emptyDashboardTradeExtra_();
  extra.tradeRowFound = true;
  extra.contractUrl = String(row[columns.contractCol - 1] || '').trim();
  extra.billingCompany = String(row[columns.billingCompanyCol - 1] || '').trim();
  extra.paymentMethod = String(row[columns.paymentCol - 1] || '').trim();
  extra.paymentSource = extra.paymentMethod ? 'sheet:J' : '';
  extra.proofType = String(row[columns.proofCol - 1] || '').trim();
  extra.issueStatus = String(row[columns.issueCol - 1] || '').trim();
  extra.depositStatus = String(row[columns.depositCol - 1] || '').trim();
  extra.issueNote = String(row[columns.noteCol - 1] || '').trim();
  var amtRaw = String(row[columns.actualAmountCol - 1] || '').replace(/[^0-9.-]/g, '');
  extra.actualAmount = amtRaw && !isNaN(Number(amtRaw)) ? Number(amtRaw) : null; // I열: 실 결제금액
  return extra;
}

function invalidateDashboardTradeExtraCache_(tradeIds) {
  if (!tradeIds || tradeIds.length === 0) return;
  try {
    var cache = CacheService.getScriptCache();
    var keys = [];
    var seen = {};
    tradeIds.forEach(function(tid) {
      tid = String(tid || '').trim();
      if (!tid || seen[tid]) return;
      seen[tid] = true;
      keys.push(getDashboardTradeExtraCacheKey_(tid));
    });
    if (keys.length > 0) cache.removeAll(keys);
  } catch (err) {}
}

function getTradeExtrasForIds_(tradeIds, props, options) {
  var result = {};
  options = options || {};
  var skipCache = options.skipCache === true || options.forceFresh === true;
  props = props || villageScriptProperties_().getProperties();
  var ids = [];
  var seenIds = {};
  var pendingRegenIds = {};
  (tradeIds || []).forEach(function(tid) {
    tid = String(tid || '').trim();
    if (!tid || seenIds[tid]) return;
    seenIds[tid] = true;
    ids.push(tid);
    result[tid] = emptyDashboardTradeExtra_();
    if (props['contractEditTS_' + tid]) {
      pendingRegenIds[tid] = true;
      result[tid].contractRegenPending = true;
    }
  });
  if (ids.length === 0) return result;

  var cache = null;
  var missingIds = ids.slice();
  try {
    if (skipCache) throw new Error('skip cache');
    cache = CacheService.getScriptCache();
    var keys = ids.map(function(tid) {
      return getDashboardTradeExtraCacheKey_(tid);
    });
    var cached = cache.getAll(keys);
    missingIds = [];
    ids.forEach(function(tid) {
      var key = getDashboardTradeExtraCacheKey_(tid);
      if (pendingRegenIds[tid]) {
        missingIds.push(tid);
        return;
      }
      if (cached[key]) {
        try {
          result[tid] = Object.assign(emptyDashboardTradeExtra_(), JSON.parse(cached[key]));
          return;
        } catch (parseErr) {}
      }
      missingIds.push(tid);
    });
  } catch (cacheErr) {
    cache = null;
    if (skipCache) missingIds = ids.slice();
  }
  if (missingIds.length === 0) return result;

  try {
    var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
    if (!개고생URL) return result;
    var 거래시트 = SpreadsheetApp.openByUrl(개고생URL).getSheetByName("거래내역");
    if (!거래시트 || 거래시트.getLastRow() < 2) return result;

    var lastCol = Math.max(거래시트.getLastColumn(), 14);
    var headers = 거래시트.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    var idCol = _findHeaderCol_(headers, ["거래ID", "거래 Id", "거래id"]) || 5;
    var contractCol = _findHeaderCol_(headers, ["계약서링크", "계약서 링크", "계약서", "계약서URL", "계약서 URL"]) || 3;
    var billingCompanyCol = 7; // G열: 발행처 상호
    var actualAmountCol = 9; // I열: 실 결제금액 (정산 표시용 — 단가합이 아닌 이 값이 기준)
    var paymentCol = 10; // J열: 결제수단
    var proofCol = 11;   // K열: 증빙유형
    var issueCol = 12;   // L열: 발행상태
    var depositCol = 13; // M열: 입금 상태
    var noteCol = 14;    // N열: 비고
    var wanted = {};
    missingIds.forEach(function(tid) { wanted[String(tid)] = true; });
    var readCols = Math.max(idCol, contractCol, billingCompanyCol, actualAmountCol, paymentCol, proofCol, issueCol, depositCol, noteCol);
    var idValues = 거래시트.getRange(2, idCol, 거래시트.getLastRow() - 1, 1).getDisplayValues();
    var rowsToRead = [];
    idValues.forEach(function(row, idx) {
      var tid = String(row[0] || '').trim();
      if (wanted[tid]) rowsToRead.push(idx + 2);
    });
    var rows = readDashboardScheduleRowsDisplay_(거래시트, rowsToRead, readCols);
    var cachePayload = {};
    var columns = {
      contractCol: contractCol,
      billingCompanyCol: billingCompanyCol,
      actualAmountCol: actualAmountCol,
      paymentCol: paymentCol,
      proofCol: proofCol,
      issueCol: issueCol,
      depositCol: depositCol,
      noteCol: noteCol
    };

    rows.forEach(function(row) {
      var tid = String(row[idCol - 1] || '').trim();
      if (!wanted[tid]) return;
      result[tid] = buildDashboardTradeExtraFromRow_(row, columns);
      if (pendingRegenIds[tid]) {
        result[tid].contractRegenPending = true;
      } else if (cache && !skipCache) {
        cachePayload[getDashboardTradeExtraCacheKey_(tid)] = JSON.stringify(result[tid]);
      }
    });
    if (cache && !skipCache && Object.keys(cachePayload).length > 0) {
      cache.putAll(cachePayload, DASHBOARD_TRADE_EXTRA_CACHE_SECONDS_);
    }
  } catch (err) {
    missingIds.forEach(function(tid) {
      result[tid].paymentWarning = "거래내역 조회 실패: " + err.message;
    });
  }
  return result;
}

function getDashboardContractExtrasByIds_(ids) {
  var rawIds = ids;
  if (typeof rawIds === 'string') {
    try {
      rawIds = JSON.parse(rawIds);
    } catch (e) {
      rawIds = rawIds.split(',');
    }
  }
  if (!Array.isArray(rawIds)) rawIds = [rawIds];

  var seen = {};
  var tradeIds = [];
  rawIds.forEach(function(id) {
    id = String(id || '').trim();
    if (!id || seen[id]) return;
    seen[id] = true;
    tradeIds.push(id);
  });
  if (!tradeIds.length) return { success: true, items: {}, tradeIds: [] };

  var props = villageScriptProperties_().getProperties();
  return {
    success: true,
    tradeIds: tradeIds,
    items: getTradeExtrasForIds_(tradeIds, props)
  };
}

var DASHBOARD_PHOTO_SHEET_NAME_ = "반출반납 사진";
var DASHBOARD_PHOTO_FOLDER_NAME_ = "빌리지_반출반납_사진";
var DASHBOARD_PHOTO_APPSHEET_FOLDER_NAME_ = "반출반납 사진_Images";
var DASHBOARD_PHOTO_FILE_INDEX_LEGACY_CACHE_KEY_ = "dashboard_photo_file_index_v1";
var DASHBOARD_PHOTO_FILE_INDEX_CACHE_MANIFEST_KEY_ = "dashboard_photo_file_index_v2_manifest";
var DASHBOARD_PHOTO_FILE_INDEX_CACHE_CHUNK_PREFIX_ = "dashboard_photo_file_index_v2_cache_";
// CacheService는 키당 100KB 제한이라 사진 인덱스를 여러 캐시 항목으로 나눈다.
var DASHBOARD_PHOTO_FILE_INDEX_CACHE_CHUNK_ENTRIES_ = 250;

function emptyDashboardPhotos_() {
  return { checkout: [], checkin: [], other: [] };
}

function getDashboardPhotosForTrade(tid) {
  tid = String(tid || '').trim();
  if (!tid) return { error: "tid 필요" };
  var map = getDashboardPhotoMap_([tid]);
  return {
    success: true,
    tid: tid,
    photos: map[tid] || emptyDashboardPhotos_()
  };
}

function getDashboardPhotosForTrades(tids) {
  if (typeof tids === 'string') {
    try {
      tids = JSON.parse(tids);
    } catch (parseErr) {
      tids = tids.split(',');
    }
  }
  tids = Array.isArray(tids) ? tids.map(function(tid) {
    return String(tid || '').trim();
  }).filter(Boolean) : [];

  var seen = {};
  tids = tids.filter(function(tid) {
    if (seen[tid]) return false;
    seen[tid] = true;
    return true;
  }).slice(0, 80);

  var map = getDashboardPhotoMap_(tids);
  return {
    success: true,
    photosByTrade: map
  };
}

function getDashboardPhotoMap_(tradeIds) {
  var wanted = {};
  var result = {};
  (tradeIds || []).forEach(function(tid) {
    tid = String(tid || '').trim();
    if (!tid) return;
    wanted[tid] = true;
    result[tid] = emptyDashboardPhotos_();
  });
  if (!tradeIds || tradeIds.length === 0) return result;

  try {
    var sheet = getDashboardPhotoSheet_(false);
    if (!sheet || sheet.getLastRow() < 2) return result;

    var schema = getDashboardPhotoSchema_(sheet);
    if (!schema.tradeIdCol) return result;

    var lastCol = Math.max(sheet.getLastColumn(), schema.maxCol || 1);
    var rowCount = sheet.getLastRow() - 1;
    var ids = sheet.getRange(2, schema.tradeIdCol, rowCount, 1).getDisplayValues();
    var rowsToRead = [];
    ids.forEach(function(row, idx) {
      var tid = normalizeEquipmentCheckTradeId_(String(row[0] || '').trim());
      if (wanted[tid]) rowsToRead.push(idx + 2);
    });
    var display = readDashboardScheduleRowsDisplay_(sheet, rowsToRead, lastCol);
    var fileIndex = getDashboardPhotoFileIndex_();

    display.forEach(function(row, i) {
      var tid = String(row[schema.tradeIdCol - 1] || '').trim();
      tid = normalizeEquipmentCheckTradeId_(tid);
      if (!wanted[tid]) return;

      var phase = schema.phaseCol ? normalizeDashboardPhotoPhase_(row[schema.phaseCol - 1]) : '';
      var uploadedAt = schema.uploadedAtCol ? String(row[schema.uploadedAtCol - 1] || '').trim() : '';
      var memo = schema.memoCol ? String(row[schema.memoCol - 1] || '').trim() : '';
      var fileId = schema.fileIdCol ? String(row[schema.fileIdCol - 1] || '').trim() : '';
      var thumb = schema.thumbCol ? String(row[schema.thumbCol - 1] || '').trim() : '';

      if (schema.checkoutPhotoCol) {
        addDashboardPhotoCell_(result[tid], 'checkout', String(row[schema.checkoutPhotoCol - 1] || '').trim(), {
          tid: tid,
          row: rowsToRead[i],
          fileId: fileId,
          thumbnailUrl: thumb,
          uploadedAt: uploadedAt,
          memo: memo,
          fileIndex: fileIndex
        });
      }
      if (schema.checkinPhotoCol) {
        addDashboardPhotoCell_(result[tid], 'checkin', String(row[schema.checkinPhotoCol - 1] || '').trim(), {
          tid: tid,
          row: rowsToRead[i],
          fileId: fileId,
          thumbnailUrl: thumb,
          uploadedAt: uploadedAt,
          memo: memo,
          fileIndex: fileIndex
        });
      }
      if (schema.photoCol) {
        addDashboardPhotoCell_(result[tid], phase || 'other', String(row[schema.photoCol - 1] || '').trim(), {
          tid: tid,
          row: rowsToRead[i],
          fileId: fileId,
          thumbnailUrl: thumb,
          uploadedAt: uploadedAt,
          memo: memo,
          fileIndex: fileIndex
        });
      }
    });
  } catch (err) {
    Object.keys(result).forEach(function(tid) {
      result[tid].warning = "반출반납 사진 조회 실패: " + err.message;
    });
  }

  return result;
}

function addDashboardPhotoCell_(bucket, phase, value, context) {
  var values = splitDashboardPhotoValues_(value);
  if (values.length === 0 && context.fileId) values = [context.fileId];
  if (values.length === 0) return;

  phase = normalizeDashboardPhotoPhase_(phase) || 'other';
  if (!bucket[phase]) bucket[phase] = [];

  values.forEach(function(raw) {
    var photo = buildDashboardPhotoEntry_(raw, phase, context);
    if (!photo.url && !photo.thumbnailUrl) return;
    if (dashboardPhotoExists_(bucket[phase], photo)) return;
    bucket[phase].push(photo);
  });
}

function dashboardPhotoExists_(list, photo) {
  var key = photo.fileId || photo.url || photo.thumbnailUrl;
  if (!key) return false;
  for (var i = 0; i < list.length; i++) {
    if ((list[i].fileId || list[i].url || list[i].thumbnailUrl) === key) return true;
  }
  return false;
}

function splitDashboardPhotoValues_(value) {
  var raw = String(value || '').trim();
  if (!raw) return [];
  return raw.split(/\n|,\s*(?=https?:\/\/|[-_A-Za-z0-9]{20,}|[가-힣A-Za-z0-9_.-]+\/)/)
    .map(function(v) { return String(v || '').trim(); })
    .filter(Boolean);
}

function buildDashboardPhotoEntry_(raw, phase, context) {
  var fileId = context.fileId || extractDriveFileId_(raw);
  if (!fileId) fileId = resolveDashboardPhotoFileId_(raw, context.fileIndex);
  var url = normalizeDashboardPhotoUrl_(raw, fileId);
  var thumbnailUrl = context.thumbnailUrl || (fileId ? "https://drive.google.com/thumbnail?id=" + encodeURIComponent(fileId) + "&sz=w640" : url);
  return {
    phase: phase,
    url: url,
    thumbnailUrl: thumbnailUrl,
    fileId: fileId,
    // 셀 원문 — fileId 해석이 실패한 사진도 삭제 API가 sheetValue 완전일치로 찾을 수 있게 한다
    sheetValue: String(raw || '').trim(),
    uploadedAt: context.uploadedAt || '',
    memo: context.memo || '',
    row: context.row || 0
  };
}

function normalizeDashboardPhotoUrl_(raw, fileId) {
  raw = String(raw || '').trim();
  if (/^https?:\/\//i.test(raw)) return raw;
  if (fileId) return "https://drive.google.com/file/d/" + encodeURIComponent(fileId) + "/view";
  return raw;
}

function extractDriveFileId_(value) {
  var raw = String(value || '').trim();
  if (!raw) return '';
  var m = raw.match(/\/d\/([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  m = raw.match(/[?&]id=([A-Za-z0-9_-]{20,})/);
  if (m) return m[1];
  m = raw.match(/\b([A-Za-z0-9_-]{25,})\b/);
  return m ? m[1] : '';
}

function resolveDashboardPhotoFileId_(value, fileIndex) {
  var raw = String(value || '').trim();
  if (!raw || /^https?:\/\//i.test(raw)) return '';
  var fileName = raw.split('/').pop();
  if (!/\.(jpe?g|png|webp|gif|heic)$/i.test(fileName)) return '';
  if (fileIndex && fileIndex[fileName]) return fileIndex[fileName];

  var cacheKey = 'dashboard_photo_file_' + Utilities.base64EncodeWebSafe(fileName).slice(0, 80);
  try {
    var cache = CacheService.getScriptCache();
    var cached = cache.get(cacheKey);
    if (cached) return cached === '-' ? '' : cached;
  } catch (cacheErr) {}

  var fileId = '';
  try {
    var files = DriveApp.getFilesByName(fileName);
    if (files.hasNext()) fileId = files.next().getId();
  } catch (driveErr) {}

  if (fileId) {
    if (fileIndex) fileIndex[fileName] = fileId;
    // AppSheet가 파일을 추가한 경우도 첫 단건 해석 후 현재 6시간 캐시에 합쳐,
    // 같은 캐시 수명 안의 다른 기기가 Drive 단건 조회를 반복하지 않게 한다.
    rememberDashboardPhotoFileIndexEntry_(fileName, fileId);
  }

  try {
    // 해석 실패 음성 캐시는 짧게(10분) — 일시적 Drive 오류가 6시간 동안 삭제 불능으로 굳지 않게
    CacheService.getScriptCache().put(cacheKey, fileId || '-', fileId ? 21600 : 600);
  } catch (cachePutErr) {}
  return fileId;
}

function getDashboardPhotoFileIndex_() {
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
  } catch (cacheErr) {}

  var cached = readDashboardPhotoFileIndexCache_(cache);
  if (cached) return cached;

  var index = {};
  var indexComplete = true;
  try {
    var folder = getDashboardPhotoStorageFolder_();
    var files = folder.getFiles();
    while (files.hasNext()) {
      var file = files.next();
      index[file.getName()] = file.getId();
    }
  } catch (err) {
    // 순회 중 오류 — 부분/빈 인덱스를 6시간 캐시하면 그동안 사진 fileId 해석과
    // 삭제가 전부 막힌다. 이번 요청에만 쓰고 캐시하지 않는다.
    indexComplete = false;
  }

  if (indexComplete) {
    writeDashboardPhotoFileIndexCache_(cache, index);
  }
  return index;
}

function readDashboardPhotoFileIndexCache_(cache) {
  if (!cache) return null;
  try {
    var manifestRaw = cache.get(DASHBOARD_PHOTO_FILE_INDEX_CACHE_MANIFEST_KEY_);
    if (!manifestRaw) return null;
    var manifest = JSON.parse(manifestRaw);
    var chunkCount = Math.max(0, Number(manifest.chunks || 0));
    if (!chunkCount) return null;
    var keys = [];
    for (var i = 0; i < chunkCount; i++) {
      keys.push(DASHBOARD_PHOTO_FILE_INDEX_CACHE_CHUNK_PREFIX_ + i);
    }
    var chunks = cache.getAll(keys);
    var index = {};
    for (var j = 0; j < keys.length; j++) {
      if (!chunks[keys[j]]) return null;
      var part = JSON.parse(chunks[keys[j]]);
      Object.keys(part).forEach(function(fileName) { index[fileName] = part[fileName]; });
    }
    return index;
  } catch (err) {
    return null;
  }
}

function writeDashboardPhotoFileIndexCache_(cache, index) {
  if (!cache || !index) return;
  try {
    var names = Object.keys(index);
    var payload = {};
    var chunkCount = 0;
    for (var offset = 0; offset < names.length; offset += DASHBOARD_PHOTO_FILE_INDEX_CACHE_CHUNK_ENTRIES_) {
      var part = {};
      names.slice(offset, offset + DASHBOARD_PHOTO_FILE_INDEX_CACHE_CHUNK_ENTRIES_).forEach(function(fileName) {
        part[fileName] = index[fileName];
      });
      payload[DASHBOARD_PHOTO_FILE_INDEX_CACHE_CHUNK_PREFIX_ + chunkCount] = JSON.stringify(part);
      chunkCount++;
    }
    if (!chunkCount) return;
    cache.putAll(payload, 21600);
    cache.put(DASHBOARD_PHOTO_FILE_INDEX_CACHE_MANIFEST_KEY_, JSON.stringify({ v: 2, chunks: chunkCount }), 21600);
    cache.remove(DASHBOARD_PHOTO_FILE_INDEX_LEGACY_CACHE_KEY_);
  } catch (err) {}
}

function rememberDashboardPhotoFileIndexEntry_(fileName, fileId) {
  fileName = String(fileName || '').trim();
  fileId = String(fileId || '').trim();
  if (!fileName || !fileId) return;
  try {
    var cache = CacheService.getScriptCache();
    // 기존 완전 인덱스가 있을 때만 추가한다. 없는 상태에서 새 파일 1개만
    // 저장하면 그 부분 인덱스가 전체 인덱스로 오인될 수 있다.
    var index = readDashboardPhotoFileIndexCache_(cache);
    if (!index) return;
    index[fileName] = fileId;
    writeDashboardPhotoFileIndexCache_(cache, index);
  } catch (err) {}
}

function normalizeDashboardPhotoPhase_(value) {
  var raw = String(value || '').replace(/\s+/g, '').toLowerCase();
  if (!raw) return '';
  if (raw.indexOf('반납') >= 0 || raw.indexOf('입고') >= 0 || raw.indexOf('회수') >= 0 ||
      raw.indexOf('checkin') >= 0 || raw.indexOf('return') >= 0 || raw === 'in') {
    return 'checkin';
  }
  if (raw.indexOf('반출') >= 0 || raw.indexOf('출고') >= 0 || raw.indexOf('대여') >= 0 ||
      raw.indexOf('checkout') >= 0 || raw.indexOf('out') >= 0) {
    return 'checkout';
  }
  return '';
}

function getDashboardPhotoSchema_(sheet) {
  var lastCol = Math.max(sheet.getLastColumn(), 1);
  var headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var schema = {
    headers: headers,
    maxCol: lastCol,
    keyCol: _findHeaderCol_(headers, ["사진ID", "사진 ID", "ID", "PhotoID", "photoId"]),
    tradeIdCol: _findHeaderCol_(headers, ["거래ID", "거래 ID", "거래Id", "거래id", "계약ID", "예약ID", "예약번호", "tradeId"]),
    phaseCol: _findHeaderCol_(headers, ["구분", "사진구분", "사진 구분", "반출반납", "반출/반납", "단계", "타입", "유형", "업무", "phase", "type"]),
    photoCol: _findHeaderCol_(headers, ["사진", "사진URL", "사진 URL", "사진링크", "사진 링크", "이미지", "이미지URL", "이미지 URL", "파일", "파일URL", "파일 URL", "링크", "드라이브링크", "photo", "image", "url"]),
    checkoutPhotoCol: _findHeaderCol_(headers, ["반출사진", "반출 사진", "출고사진", "출고 사진", "대여사진", "대여 사진", "반출이미지", "checkoutPhoto"]),
    checkinPhotoCol: _findHeaderCol_(headers, ["반납사진", "반납 사진", "입고사진", "입고 사진", "회수사진", "회수 사진", "반납이미지", "checkinPhoto"]),
    fileIdCol: _findHeaderCol_(headers, ["파일ID", "파일 ID", "드라이브ID", "드라이브 ID", "DriveFileId", "fileId"]),
    thumbCol: _findHeaderCol_(headers, ["썸네일", "썸네일URL", "썸네일 URL", "thumbnail", "thumbnailUrl"]),
    uploadedAtCol: _findHeaderCol_(headers, ["업로드일시", "업로드 일시", "촬영일시", "촬영 일시", "등록일시", "등록 일시", "일시", "타임스탬프", "Timestamp"]),
    memoCol: _findHeaderCol_(headers, ["메모", "비고", "특이사항", "특이 사항", "memo", "note"])
  };
  if (!schema.tradeIdCol) schema.tradeIdCol = detectTradeIdColumn_(sheet, lastCol);
  return schema;
}

function detectTradeIdColumn_(sheet, lastCol) {
  if (!sheet || sheet.getLastRow() < 2) return 0;
  var scanRows = Math.min(sheet.getLastRow() - 1, 30);
  var values = sheet.getRange(2, 1, scanRows, lastCol).getDisplayValues();
  var scores = [];
  for (var c = 0; c < lastCol; c++) scores[c] = 0;
  values.forEach(function(row) {
    row.forEach(function(cell, c) {
      if (/^\d{6}-\d{3}(?:-\d+)?$/.test(String(cell || '').trim())) scores[c]++;
    });
  });
  var bestCol = 0;
  var bestScore = 0;
  scores.forEach(function(score, c) {
    if (score > bestScore) {
      bestScore = score;
      bestCol = c + 1;
    }
  });
  return bestScore > 0 ? bestCol : 0;
}

function getDashboardPhotoSheet_(required) {
  var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
  if (!개고생URL) {
    if (required) throw new Error("개고생2_URL 미설정");
    return null;
  }
  var sheet = SpreadsheetApp.openByUrl(개고생URL).getSheetByName(DASHBOARD_PHOTO_SHEET_NAME_);
  if (!sheet && required) throw new Error("빌리지2.0 '" + DASHBOARD_PHOTO_SHEET_NAME_ + "' 시트 없음");
  return sheet;
}

var DASHBOARD_PHOTO_UPLOAD_CLAIM_PREFIX_ = 'dashboardPhotoUpload_v2_';
var DASHBOARD_PHOTO_UPLOAD_CLAIM_MS_ = 7 * 60 * 1000;

function dashboardPhotoUploadClaimKey_(clientKey) {
  var clean = String(clientKey || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80);
  return clean ? DASHBOARD_PHOTO_UPLOAD_CLAIM_PREFIX_ + clean : '';
}

function cleanupDashboardPhotoUploadClaims_(props) {
  try {
    var cache = CacheService.getScriptCache();
    if (cache.get('dashboardPhotoUploadCleanup_v2')) return;
    cache.put('dashboardPhotoUploadCleanup_v2', '1', 3600);
    var all = props.getProperties();
    var now = Date.now();
    Object.keys(all).forEach(function(key) {
      if (key.indexOf(DASHBOARD_PHOTO_UPLOAD_CLAIM_PREFIX_) !== 0) return;
      var claim = null;
      try { claim = JSON.parse(all[key] || ''); } catch (err) {}
      if (!claim || !claim.at || now - Number(claim.at) > 24 * 60 * 60 * 1000) props.deleteProperty(key);
    });
  } catch (cleanupErr) {}
}

function findDashboardPhotoUploadRow_(sheet, schema, state, targetPhotoCol) {
  if (!sheet || !state || sheet.getLastRow() < 2) return 0;
  var width = Math.max(sheet.getLastColumn(), schema.maxCol || 1);
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, width).getDisplayValues();
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    if (normalizeEquipmentCheckTradeId_(String(row[schema.tradeIdCol - 1] || '').trim()) !== state.tid) continue;
    if (schema.keyCol && state.photoId && String(row[schema.keyCol - 1] || '').trim() === state.photoId) return i + 2;
    if (schema.fileIdCol && state.fileId && String(row[schema.fileIdCol - 1] || '').trim() === state.fileId) return i + 2;
    if (state.relativePath && String(row[targetPhotoCol - 1] || '').trim() === state.relativePath) return i + 2;
  }
  return 0;
}

function dashboardPhotoUploadResult_(state, row) {
  var fileId = String(state.fileId || '').trim();
  return {
    success: true,
    tid: state.tid,
    phase: state.phase,
    deduped: !!state.recovered,
    photo: {
      phase: state.phase,
      url: state.url || ('https://drive.google.com/file/d/' + fileId + '/view?usp=drivesdk'),
      thumbnailUrl: state.thumb || ('https://drive.google.com/thumbnail?id=' + encodeURIComponent(fileId) + '&sz=w640'),
      fileId: fileId,
      sheetValue: state.relativePath || '',
      uploadedAt: state.uploadedAt || '',
      memo: String(state.memo || ''),
      row: Number(row || state.row || 0)
    }
  };
}

function uploadDashboardPhoto(tid, phase, fileName, mimeType, data, memo, clientKey) {
  tid = normalizeEquipmentCheckTradeId_(String(tid || '').trim());
  phase = normalizeDashboardPhotoPhase_(phase);
  if (!tid) return { error: "tid 필요" };
  if (phase !== 'checkout' && phase !== 'checkin') return { error: "phase는 checkout/checkin만 허용" };
  if (!data) return { error: "사진 데이터 필요" };

  // CacheService 조회만으로는 동시에 시작한 재시도 2개가 모두 miss가 되어 Drive 파일과
  // 시트 행을 중복 생성한다. 내구 저장소에 pending/file/done 단계를 기록한다.
  var dedupKey = clientKey ? 'dashboard_photo_upload_' + String(clientKey).replace(/[^A-Za-z0-9_-]/g, '').slice(0, 80) : '';
  var claimKey = dashboardPhotoUploadClaimKey_(clientKey);
  var claimScope = tid + '|' + phase;
  var legacyProps = villageScriptProperties_();
  var props = operationalPropertyStore_('photos', legacyProps);
  var claimState = null;
  if (claimKey) {
    var claimLock = LockService.getScriptLock();
    var claimLocked = false;
    try {
      claimLocked = claimLock.tryLock(1500);
      if (!claimLocked) return { error: '사진 업로드 접수 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
      cleanupDashboardPhotoUploadClaims_(legacyProps);
      var rawClaim = props.getProperty(claimKey);
      try { claimState = JSON.parse(rawClaim || 'null'); } catch (claimParseErr) { claimState = null; }
      if (claimState && String(claimState.scope || '') !== claimScope) {
        return { error: '같은 사진 요청키가 다른 거래에 사용되었습니다.' };
      }
      if (claimState && claimState.state === 'done' && claimState.result) return claimState.result;
      if (
        claimState && claimState.state === 'pending' && !claimState.retryReady &&
        Date.now() - Number(claimState.at || 0) < DASHBOARD_PHOTO_UPLOAD_CLAIM_MS_
      ) {
        return { error: '같은 사진을 업로드 중입니다.', code: 'BUSY', retryable: true };
      }
      claimState = claimState || {};
      claimState.scope = claimScope;
      claimState.tid = tid;
      claimState.phase = phase;
      claimState.state = claimState.fileId ? 'file' : 'pending';
      claimState.at = Date.now();
      claimState.retryReady = false;
      props.setProperty(claimKey, JSON.stringify(claimState));
    } finally {
      if (claimLocked) try { claimLock.releaseLock(); } catch (claimReleaseErr) {}
    }
  }

  try {
    var sheet = getDashboardPhotoSheet_(true);
    var schema = getDashboardPhotoSchema_(sheet);
    var targetPhotoCol = getDashboardPhotoWriteCol_(schema, phase);
    if (!schema.tradeIdCol) throw new Error("반출반납 사진 시트에서 거래ID 열을 찾지 못했습니다");
    if (!targetPhotoCol) throw new Error("반출반납 사진 시트에서 사진 URL 열을 찾지 못했습니다");
    if (!schema.phaseCol && targetPhotoCol === schema.photoCol) {
      throw new Error("공통 사진 열을 쓰려면 구분/사진구분 열이 필요합니다");
    }

    var photoId = String(claimState && claimState.photoId || '') || makeDashboardPhotoId_();
    var fileId = String(claimState && claimState.fileId || '');
    var recoveredExistingFile = !!fileId;
    var relativePath = String(claimState && claimState.relativePath || '');
    var thumb = String(claimState && claimState.thumb || '');
    var now = String(claimState && claimState.uploadedAt || '');
    if (!fileId) {
      var upload = normalizeDashboardUploadData_(data, mimeType);
      var safeName = makeDashboardPhotoFileName_(photoId, fileName, upload.mimeType);
      relativePath = DASHBOARD_PHOTO_APPSHEET_FOLDER_NAME_ + "/" + safeName;
      var blob = Utilities.newBlob(Utilities.base64Decode(upload.base64), upload.mimeType, safeName);
      var folder = getDashboardPhotoStorageFolder_();
      var file = folder.createFile(blob);
      try { file.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (shareErr) {}
      fileId = file.getId();
      thumb = "https://drive.google.com/thumbnail?id=" + encodeURIComponent(fileId) + "&sz=w640";
      now = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
      if (claimKey) {
        claimState.photoId = photoId;
        claimState.fileId = fileId;
        claimState.relativePath = relativePath;
        claimState.thumb = thumb;
        claimState.uploadedAt = now;
        claimState.memo = String(memo || '').trim();
        claimState.state = 'file';
        try {
          props.setProperty(claimKey, JSON.stringify(claimState));
        } catch (claimFileErr) {
          try { file.setTrashed(true); } catch (trashErr) {}
          throw claimFileErr;
        }
      }
    }
    // Drive 추가 왕복(getUrl) 대신 fileId로 URL을 직접 구성해 업로드 응답을 빠르게 한다
    var url = "https://drive.google.com/file/d/" + fileId + "/view?usp=drivesdk";
    if (!thumb) thumb = "https://drive.google.com/thumbnail?id=" + encodeURIComponent(fileId) + "&sz=w640";
    if (!now) now = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss');
    var width = Math.max(sheet.getLastColumn(), schema.maxCol || 1);
    var row = [];
    for (var i = 0; i < width; i++) row.push('');

    if (schema.keyCol) row[schema.keyCol - 1] = photoId;
    row[schema.tradeIdCol - 1] = tid;
    if (schema.phaseCol) row[schema.phaseCol - 1] = phase === 'checkout' ? '반출' : '반납';
    row[targetPhotoCol - 1] = relativePath;
    if (schema.fileIdCol) row[schema.fileIdCol - 1] = fileId;
    if (schema.thumbCol) row[schema.thumbCol - 1] = thumb;
    if (schema.uploadedAtCol) row[schema.uploadedAtCol - 1] = now;
    if (schema.memoCol) row[schema.memoCol - 1] = String(memo || '').trim();

    var appendedRow = 0;
    var appendLock = LockService.getScriptLock();
    var appendLocked = false;
    try {
      appendLocked = appendLock.tryLock(2000);
      if (!appendLocked) throw new Error('사진 기록 저장 중입니다. 잠시 후 다시 시도해주세요.');
      appendedRow = findDashboardPhotoUploadRow_(sheet, schema, {
        tid: tid, photoId: photoId, fileId: fileId, relativePath: relativePath
      }, targetPhotoCol);
      if (!appendedRow) {
        appendedRow = sheet.getLastRow() + 1;
        sheet.getRange(appendedRow, 1, 1, row.length).setValues([row]);
      }
    } finally {
      if (appendLocked) try { appendLock.releaseLock(); } catch (appendReleaseErr) {}
    }
    rememberDashboardPhotoFileIndexEntry_(String(relativePath || '').split('/').pop(), fileId);
    invalidateDashboardPhotoCache_();
    invalidateDashboardCache();

    claimState = claimState || {};
    claimState.tid = tid;
    claimState.phase = phase;
    claimState.photoId = photoId;
    claimState.fileId = fileId;
    claimState.relativePath = relativePath;
    claimState.thumb = thumb;
    claimState.url = url;
    claimState.uploadedAt = now;
    claimState.memo = String(memo || '').trim();
    claimState.row = appendedRow;
    claimState.recovered = recoveredExistingFile;
    var result = dashboardPhotoUploadResult_(claimState, appendedRow);
    if (dedupKey) {
      try { CacheService.getScriptCache().put(dedupKey, JSON.stringify(result), 21600); } catch (dedupPutErr) {}
    }
    if (claimKey) {
      claimState.state = 'done';
      claimState.at = Date.now();
      claimState.retryReady = false;
      claimState.result = result;
      claimState = compactNewDashboardPhotoUploadClaim_(claimState);
      try { props.setProperty(claimKey, JSON.stringify(claimState)); } catch (claimDoneErr) {}
    }
    return result;
  } catch (err) {
    if (claimKey) {
      try {
        claimState = claimState || {};
        claimState.scope = claimScope;
        claimState.tid = tid;
        claimState.phase = phase;
        claimState.state = claimState.fileId ? 'file' : 'pending';
        claimState.retryReady = true;
        claimState.at = Date.now();
        claimState.lastError = err && err.message ? err.message : String(err);
        props.setProperty(claimKey, JSON.stringify(claimState));
      } catch (claimErrorPersistErr) {}
    }
    return { error: err && err.message ? err.message : String(err), retryable: true };
  }
}

/** 반출/반납 사진 1장 삭제. 시트 기록을 먼저 제거하고 Drive 파일은 복구 가능한 휴지통으로 보낸다. */
function deleteDashboardPhoto(tid, phase, fileId, rowHint, sheetValue) {
  tid = normalizeEquipmentCheckTradeId_(String(tid || '').trim());
  phase = normalizeDashboardPhotoPhase_(phase);
  fileId = String(fileId || '').trim();
  sheetValue = String(sheetValue || '').trim();
  rowHint = Number(rowHint || 0);
  if (!tid) return { error: 'tid 필요' };
  if (phase !== 'checkout' && phase !== 'checkin') return { error: 'phase는 checkout/checkin만 허용' };
  if (!fileId && !sheetValue) return { error: 'fileId 또는 sheetValue 필요' };

  var lock = LockService.getScriptLock();
  var locked = false;
  var deleteResult = null;
  try {
    locked = lock.tryLock(1500);
    if (!locked) {
      return { error: '다른 저장 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
    }
    var sheet = getDashboardPhotoSheet_(true);
    var schema = getDashboardPhotoSchema_(sheet);
    var targetPhotoCol = getDashboardPhotoWriteCol_(schema, phase);
    if (!schema.tradeIdCol || !targetPhotoCol) return { error: '반출반납 사진 시트 열 구성을 확인할 수 없습니다' };

    var candidateRows = [];
    if (rowHint >= 2 && rowHint <= sheet.getLastRow()) candidateRows.push(rowHint);
    if (sheet.getLastRow() >= 2) {
      var ids = sheet.getRange(2, schema.tradeIdCol, sheet.getLastRow() - 1, 1).getDisplayValues();
      ids.forEach(function(row, index) {
        var rowNum = index + 2;
        if (candidateRows.indexOf(rowNum) >= 0) return;
        if (normalizeEquipmentCheckTradeId_(String(row[0] || '').trim()) === tid) candidateRows.push(rowNum);
      });
    }

    var matched = null;
    for (var i = 0; i < candidateRows.length; i++) {
      var rowNum = candidateRows[i];
      var row = sheet.getRange(rowNum, 1, 1, Math.max(sheet.getLastColumn(), schema.maxCol || 1)).getDisplayValues()[0];
      if (normalizeEquipmentCheckTradeId_(String(row[schema.tradeIdCol - 1] || '').trim()) !== tid) continue;
      if (schema.phaseCol && targetPhotoCol === schema.photoCol &&
          normalizeDashboardPhotoPhase_(row[schema.phaseCol - 1]) !== phase) continue;

      var values = splitDashboardPhotoValues_(row[targetPhotoCol - 1]);
      var rowFileId = schema.fileIdCol ? String(row[schema.fileIdCol - 1] || '').trim() : '';
      var matchIndex = -1;
      for (var v = 0; v < values.length; v++) {
        var valueFileId = extractDriveFileId_(values[v]);
        if (!valueFileId && rowFileId && values.length === 1) valueFileId = rowFileId;
        if ((fileId && valueFileId === fileId) || (sheetValue && values[v] === sheetValue)) {
          matchIndex = v;
          break;
        }
      }
      if (matchIndex < 0) continue;
      if (matched) return { error: '삭제할 사진이 여러 행에서 발견되어 중단했습니다' };
      matched = { row: rowNum, values: values, index: matchIndex, rowFileId: rowFileId };
    }
    if (!matched) {
      // 응답 유실 뒤 같은 삭제를 재시도하는 것은 이미 목표 상태다. 오류로 돌리면
      // 다른 탭에 ghost 사진이 영구 잔류하므로 멱등 성공으로 확인한다.
      deleteResult = {
        success: true,
        deduped: true,
        tid: tid,
        phase: phase,
        fileId: fileId,
        deletedRow: false,
        trashed: false,
        warning: ''
      };
    } else {
      var remaining = matched.values.slice();
      if (remaining.length) remaining.splice(matched.index, 1);
      sheet.getRange(matched.row, targetPhotoCol).setValue(remaining.join('\n'));

      var photoCols = [schema.photoCol, schema.checkoutPhotoCol, schema.checkinPhotoCol]
        .filter(function(col, index, all) { return !!col && all.indexOf(col) === index; });
      var hasOtherPhoto = photoCols.some(function(col) {
        return String(sheet.getRange(matched.row, col).getDisplayValue() || '').trim() !== '';
      });
      if (!hasOtherPhoto) sheet.deleteRow(matched.row);

      deleteResult = {
        success: true,
        tid: tid,
        phase: phase,
        fileId: fileId,
        deletedRow: !hasOtherPhoto,
        trashed: false,
        warning: ''
      };
    }
  } catch (err) {
    return { error: err && err.message ? err.message : String(err) };
  } finally {
    if (locked) try { lock.releaseLock(); } catch (releaseErr) {}
  }

  // Drive API는 수초 걸릴 수 있다. 시트 원자적 삭제만 짧은 잠금에서 끝내고,
  // 복구 가능한 휴지통 이동은 잠금 밖에서 해 다른 거래 버튼을 막지 않는다.
  if (deleteResult && fileId) {
    try {
      DriveApp.getFileById(fileId).setTrashed(true);
      deleteResult.trashed = true;
    } catch (trashErr) {
      deleteResult.warning = '시트 기록은 삭제됐지만 Drive 휴지통 이동 실패: ' + trashErr.message;
    }
  }
  invalidateDashboardPhotoCache_();
  invalidateDashboardCache();
  return deleteResult || { error: '삭제 결과를 확인하지 못했습니다' };
}

function invalidateDashboardPhotoCache_() {
  try {
    // v2 인덱스는 업로드 시 증분 반영하므로 전체 무효화하지 않는다.
    // 예전 단일-키 캐시만 정리한다.
    CacheService.getScriptCache().remove(DASHBOARD_PHOTO_FILE_INDEX_LEGACY_CACHE_KEY_);
  } catch (err) {}
}

function getDashboardPhotoWriteCol_(schema, phase) {
  if (phase === 'checkout' && schema.checkoutPhotoCol) return schema.checkoutPhotoCol;
  if (phase === 'checkin' && schema.checkinPhotoCol) return schema.checkinPhotoCol;
  return schema.photoCol || 0;
}

function normalizeDashboardUploadData_(data, mimeType) {
  var raw = String(data || '').trim();
  var match = raw.match(/^data:([^;]+);base64,(.*)$/);
  if (match) {
    return {
      mimeType: String(match[1] || mimeType || 'image/jpeg').trim(),
      base64: String(match[2] || '').replace(/\s+/g, '')
    };
  }
  return {
    mimeType: String(mimeType || 'image/jpeg').trim(),
    base64: raw.replace(/\s+/g, '')
  };
}

function makeDashboardPhotoId_() {
  return Utilities.getUuid().replace(/-/g, '').slice(0, 8);
}

function makeDashboardPhotoFileName_(photoId, fileName, mimeType) {
  var ext = '.jpg';
  var original = String(fileName || '').trim();
  var m = original.match(/(\.[A-Za-z0-9]{2,5})$/);
  if (m) ext = m[1].toLowerCase();
  else if (String(mimeType || '').indexOf('png') >= 0) ext = '.png';
  else if (String(mimeType || '').indexOf('webp') >= 0) ext = '.webp';
  var stamp = Utilities.formatDate(new Date(), 'Asia/Seoul', 'HHmmss');
  return photoId + ".사진." + stamp + ext;
}

function getDashboardPhotoStorageFolder_() {
  var props = villageScriptProperties_();
  var folderId = props.getProperty("DASHBOARD_PHOTO_APPSHEET_FOLDER_ID") ||
    props.getProperty("반출반납사진_이미지_FOLDER_ID");
  if (folderId) {
    try { return DriveApp.getFolderById(folderId); } catch (err) {}
  }
  var folders = DriveApp.getFoldersByName(DASHBOARD_PHOTO_APPSHEET_FOLDER_NAME_);
  return folders.hasNext() ? folders.next() : getDashboardPhotoRootFolder_().createFolder(DASHBOARD_PHOTO_APPSHEET_FOLDER_NAME_);
}

function getDashboardPhotoRootFolder_() {
  var props = villageScriptProperties_();
  var folderId = props.getProperty("DASHBOARD_PHOTO_FOLDER_ID") ||
    props.getProperty("반출반납사진_FOLDER_ID") ||
    props.getProperty("PHOTO_FOLDER_ID");
  if (folderId) {
    try { return DriveApp.getFolderById(folderId); } catch (err) {}
  }
  var folders = DriveApp.getFoldersByName(DASHBOARD_PHOTO_FOLDER_NAME_);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(DASHBOARD_PHOTO_FOLDER_NAME_);
}

function inspectDashboardPhotoSheet() {
  var info = {
    sheet: DASHBOARD_PHOTO_SHEET_NAME_,
    exists: false,
    hidden: false,
    headers: [],
    schema: {},
    lastRow: 0,
    lastColumn: 0,
    writable: false,
    sampleRows: []
  };
  try {
    var sheet = getDashboardPhotoSheet_(false);
    if (!sheet) return info;
    var schema = getDashboardPhotoSchema_(sheet);
    info.exists = true;
    info.hidden = sheet.isSheetHidden();
    info.headers = schema.headers;
    info.schema = {
      tradeIdCol: schema.tradeIdCol ? columnToLetter_(schema.tradeIdCol) : "",
      phaseCol: schema.phaseCol ? columnToLetter_(schema.phaseCol) : "",
      photoCol: schema.photoCol ? columnToLetter_(schema.photoCol) : "",
      checkoutPhotoCol: schema.checkoutPhotoCol ? columnToLetter_(schema.checkoutPhotoCol) : "",
      checkinPhotoCol: schema.checkinPhotoCol ? columnToLetter_(schema.checkinPhotoCol) : "",
      fileIdCol: schema.fileIdCol ? columnToLetter_(schema.fileIdCol) : "",
      thumbCol: schema.thumbCol ? columnToLetter_(schema.thumbCol) : "",
      uploadedAtCol: schema.uploadedAtCol ? columnToLetter_(schema.uploadedAtCol) : "",
      memoCol: schema.memoCol ? columnToLetter_(schema.memoCol) : ""
    };
    info.lastRow = sheet.getLastRow();
    info.lastColumn = sheet.getLastColumn();
    info.writable = !!(schema.tradeIdCol && (schema.checkoutPhotoCol || schema.checkinPhotoCol || (schema.photoCol && schema.phaseCol)));
    if (sheet.getLastRow() >= 2) {
      var rows = Math.min(sheet.getLastRow() - 1, 5);
      info.sampleRows = sheet.getRange(2, 1, rows, Math.min(sheet.getLastColumn(), 12)).getDisplayValues();
    }
  } catch (err) {
    info.error = err.message;
  }
  return info;
}

function getTradePaymentOptions_() {
  return getCachedDashboardTradeOptions_('dashboard_trade_payment_options_v1', function() {
    return getTradePaymentOptionsFromSheet_();
  }, defaultPaymentOptions_());
}

function getTradePaymentOptionsFromSheet_() {
  try {
    var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
    if (!개고생URL) return defaultPaymentOptions_();
    var 거래시트 = SpreadsheetApp.openByUrl(개고생URL).getSheetByName("거래내역");
    if (!거래시트) return defaultPaymentOptions_();

    var maxRows = Math.max(거래시트.getMaxRows(), 2);
    var scanRows = Math.min(Math.max(maxRows - 1, 1), 50);
    // 셀별 getDataValidation() 50회 왕복 → 범위 1회 배치 조회
    var rules = 거래시트.getRange(2, 10, scanRows, 1).getDataValidations(); // J열
    for (var r = 0; r < rules.length; r++) {
      var opts = paymentOptionsFromRule_(rules[r][0]);
      if (opts.length > 0) return opts;
    }
  } catch (err) {}
  return defaultPaymentOptions_();
}

function getTradeProofTypeOptions_() {
  return getTradeColumnOptions_(11, ["미발행", "세금계산서", "현금영수증(전화번호)", "현금영수증(사업자번호)"]);
}

function getTradeIssueStatusOptions_() {
  return getTradeColumnOptions_(12, ["미발행", "발행요청", "발행완료", "전송실패"]);
}

function getTradeDepositStatusOptions_() {
  return getTradeColumnOptions_(13, ["미입금", "입금완료", "부분입금", "환불"]);
}

function getTradeBillingCompanyOptions_() {
  return getCachedDashboardTradeOptions_('dashboard_trade_billing_company_options_v3', function() {
    // 발행처DB가 마스터 — 거래내역 G열 과거 입력값(오타 포함)은 DB가 비었을 때만 fallback
    var options = getTradeBillingCompanyOptionsFromIssuerDb_();
    if (options.length > 0) return options;
    return getTradeColumnOptionsFromSheet_(7, []);
  }, []);
}

function getTradeBillingCompanyHeaderCandidates_() {
  return [
    "발행처상호",
    "발행처 상호",
    "상호명",
    "상호",
    "업체명",
    "회사명"
  ];
}

function getTradeBillingCompanyMasterInfo_() {
  try {
    var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
    if (!개고생URL) return null;
    var 개고생SS = SpreadsheetApp.openByUrl(개고생URL);
    var 발행처시트 = 개고생SS.getSheetByName("발행처DB");
    if (!발행처시트) return null;

    var lastCol = Math.max(발행처시트.getLastColumn(), 1);
    var headers = 발행처시트.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    var companyCol = _findHeaderCol_(headers, getTradeBillingCompanyHeaderCandidates_()) || (lastCol >= 2 ? 2 : 1);
    return {
      sheet: 발행처시트,
      companyCol: companyCol,
      header: String(headers[companyCol - 1] || "")
    };
  } catch (err) {}
  return null;
}

function getTradeBillingCompanyOptionsFromIssuerDb_() {
  try {
    var info = getTradeBillingCompanyMasterInfo_();
    if (!info) return [];
    var 발행처시트 = info.sheet;
    if (!발행처시트 || 발행처시트.getLastRow() < 2) return [];

    var values = 발행처시트.getRange(2, info.companyCol, 발행처시트.getLastRow() - 1, 1)
      .getDisplayValues()
      .map(function(row) { return row[0]; });
    return uniqueDashboardStringOptions_(values);
  } catch (err) {}
  return [];
}

function ensureTradeBillingCompanyValidation_() {
  var 거래시트 = getVillageTradeSheet_();
  var info = getTradeBillingCompanyMasterInfo_();
  if (!info || !info.sheet) {
    return { success: false, error: "발행처DB 시트 없음" };
  }

  var sourceRows = Math.max(info.sheet.getMaxRows() - 1, 1);
  var sourceRange = info.sheet.getRange(2, info.companyCol, sourceRows, 1);
  var targetRows = Math.max(거래시트.getMaxRows() - 1, 1);
  var targetRange = 거래시트.getRange(2, 7, targetRows, 1); // G: 발행처 상호
  var rule = SpreadsheetApp.newDataValidation()
    .requireValueInRange(sourceRange, true)
    .setAllowInvalid(true)
    .build();

  targetRange.setDataValidation(rule);
  try { CacheService.getScriptCache().remove('dashboard_trade_billing_company_options_v3'); } catch (cacheErr) {}

  return {
    success: true,
    targetSheet: 거래시트.getName(),
    targetRange: targetRange.getA1Notation(),
    sourceSheet: info.sheet.getName(),
    sourceHeader: info.header,
    sourceColumn: columnToLetter_(info.companyCol),
    sourceRange: sourceRange.getA1Notation(),
    allowInvalid: true
  };
}

function repairTradeBillingCompanyDropdown() {
  return ensureTradeBillingCompanyValidation_();
}

function inspectTradeBillingCompanyDropdown() {
  var result = {
    targetSheet: "거래내역",
    targetColumn: "G",
    optionsCount: 0,
    optionsSample: [],
    validationType: "",
    validationOptionsSample: []
  };
  try {
    var info = getTradeBillingCompanyMasterInfo_();
    if (info) {
      result.sourceSheet = info.sheet.getName();
      result.sourceHeader = info.header;
      result.sourceColumn = columnToLetter_(info.companyCol);
    }
    var options = getTradeBillingCompanyOptions_();
    result.optionsCount = options.length;
    result.optionsSample = options.slice(0, 20);

    var 거래시트 = getVillageTradeSheet_();
    var rule = 거래시트.getRange(2, 7).getDataValidation();
    if (rule) {
      result.validationType = String(rule.getCriteriaType());
      try { result.allowInvalid = rule.getAllowInvalid(); } catch (allowErr) {}
      result.validationOptionsSample = paymentOptionsFromRule_(rule).slice(0, 20);
    }
  } catch (err) {
    result.error = err.message;
  }
  return result;
}

function getTradeColumnOptions_(column, fallbackOptions) {
  return getCachedDashboardTradeOptions_('dashboard_trade_col_options_v1_' + column, function() {
    return getTradeColumnOptionsFromSheet_(column, fallbackOptions);
  }, fallbackOptions);
}

function getTradeColumnOptionsFromSheet_(column, fallbackOptions) {
  try {
    var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
    if (!개고생URL) return fallbackOptions.slice();
    var 거래시트 = SpreadsheetApp.openByUrl(개고생URL).getSheetByName("거래내역");
    if (!거래시트) return fallbackOptions.slice();

    var maxRows = Math.max(거래시트.getMaxRows(), 2);
    var scanRows = Math.min(Math.max(maxRows - 1, 1), 80);
    // 셀별 getDataValidation() 80회 왕복 → 범위 1회 배치 조회 (캐시 만료 시 2~8초 스파이크 제거)
    var colRules = 거래시트.getRange(2, column, scanRows, 1).getDataValidations();
    for (var r = 0; r < colRules.length; r++) {
      var opts = paymentOptionsFromRule_(colRules[r][0]);
      if (opts.length > 0) return opts;
    }
  } catch (err) {}
  return fallbackOptions.slice();
}

function uniqueDashboardStringOptions_(values) {
  var seen = {};
  var result = [];
  (values || []).forEach(function(value) {
    var text = String(value || '').trim();
    if (!text || seen[text]) return;
    seen[text] = true;
    result.push(text);
  });
  return result;
}

function getCachedDashboardTradeOptions_(key, loader, fallbackOptions) {
  var cache = CacheService.getScriptCache();
  try {
    var cached = cache.get(key);
    if (cached) {
      var parsed = JSON.parse(cached);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (err) {}

  var options = [];
  try {
    options = loader() || [];
  } catch (loadErr) {
    options = [];
  }
  if (!Array.isArray(options) || options.length === 0) options = (fallbackOptions || []).slice();

  try { cache.put(key, JSON.stringify(options), 21600); } catch (putErr) {}
  return options;
}

function defaultPaymentOptions_() {
  return ["미정", "계좌", "카드", "현금", "기타"];
}

function paymentOptionsFromRule_(rule) {
  if (!rule) return [];
  try {
    var type = rule.getCriteriaType();
    var vals = rule.getCriteriaValues();
    if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) {
      return (vals[0] || []).map(String).map(function(v) { return v.trim(); }).filter(Boolean);
    }
    if (type === SpreadsheetApp.DataValidationCriteria.VALUE_IN_RANGE && vals[0]) {
      return vals[0].getDisplayValues().map(function(r) { return String(r[0] || '').trim(); }).filter(Boolean);
    }
  } catch (err) {}
  return [];
}

function inspectTradePaymentColumn() {
  var info = {
    sheet: "거래내역",
    paymentColumn: "J",
    header: "",
    options: [],
    columns: [],
    sampleRowsByPayment: [],
    note: "스크립트 setValue/API 변경은 일반적으로 대상 스프레드시트의 onEdit 트리거를 실행하지 않습니다."
  };
  try {
    var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
    if (!개고생URL) {
      info.error = "개고생2_URL 미설정";
      return info;
    }
    var 거래시트 = SpreadsheetApp.openByUrl(개고생URL).getSheetByName("거래내역");
    if (!거래시트) {
      info.error = "거래내역 시트 없음";
      return info;
    }
    var lastCol = Math.min(Math.max(거래시트.getLastColumn(), 18), 30);
    var lastRow = 거래시트.getLastRow();
    var headers = 거래시트.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
    var idCol = _findHeaderCol_(headers, ["거래ID", "거래 Id", "거래id"]) || 5;
    info.header = String(headers[9] || "");
    info.lastColumn = columnToLetter_(lastCol);
    info.idColumn = columnToLetter_(idCol);
    info.options = getTradePaymentOptions_();
    info.sampleValidationA1 = "";

    var validationRows = Math.min(Math.max(거래시트.getMaxRows() - 1, 1), 50);
    var validationGrid = 거래시트.getRange(2, 10, validationRows, lastCol - 9).getDataValidations();
    for (var c = 10; c <= lastCol; c++) {
      var sampleRule = null;
      var sampleA1 = "";
      for (var r = 0; r < validationGrid.length; r++) {
        sampleRule = validationGrid[r][c - 10];
        if (sampleRule) {
          sampleA1 = columnToLetter_(c) + (r + 2);
          break;
        }
      }
      if (c === 10 && sampleA1) info.sampleValidationA1 = sampleA1;
      info.columns.push({
        column: columnToLetter_(c),
        header: String(headers[c - 1] || ""),
        sampleValidationA1: sampleA1,
        validationOptions: paymentOptionsFromRule_(sampleRule),
        validationType: sampleRule ? String(sampleRule.getCriteriaType()) : ""
      });
    }

    if (lastRow >= 2) {
      var scanRows = Math.min(lastRow - 1, 500);
      var display = 거래시트.getRange(2, 1, scanRows, lastCol).getDisplayValues();
      var formulas = 거래시트.getRange(2, 1, scanRows, lastCol).getFormulas();
      var seen = {};
      var samples = [];
      for (var i = 0; i < display.length; i++) {
        var payment = String(display[i][9] || "").trim();
        if (!payment || seen[payment]) continue;
        seen[payment] = true;
        samples.push(compactPaymentInspectRow_(i + 2, idCol, headers, display[i], formulas[i], lastCol));
        if (samples.length >= 10) break;
      }
      info.sampleRowsByPayment = samples;
    }
  } catch (err) {
    info.error = err.message;
  }
  return info;
}

function columnToLetter_(col) {
  var s = "";
  while (col > 0) {
    var mod = (col - 1) % 26;
    s = String.fromCharCode(65 + mod) + s;
    col = Math.floor((col - mod) / 26);
  }
  return s;
}

function compactPaymentInspectRow_(rowNumber, idCol, headers, displayRow, formulaRow, lastCol) {
  var after = {};
  var formulas = {};
  for (var c = 11; c <= lastCol; c++) {
    var header = String(headers[c - 1] || "").trim();
    var label = columnToLetter_(c) + (header ? ":" + header : "");
    var val = String(displayRow[c - 1] || "").trim();
    var formula = String(formulaRow[c - 1] || "").trim();
    if (val || formula || header) {
      after[label] = val;
      if (formula) formulas[label] = formula;
    }
  }
  return {
    row: rowNumber,
    tradeId: String(displayRow[idCol - 1] || "").trim(),
    payment: String(displayRow[9] || "").trim(),
    afterPaymentColumns: after,
    formulasAfterPayment: formulas
  };
}

function _findHeaderCol_(headers, candidates) {
  var normalized = headers.map(function(h) {
    return String(h || '').replace(/\s+/g, '').toLowerCase();
  });
  for (var i = 0; i < candidates.length; i++) {
    var needle = String(candidates[i]).replace(/\s+/g, '').toLowerCase();
    var idx = normalized.indexOf(needle);
    if (idx >= 0) return idx + 1;
  }
  return 0;
}

/**
 * 오늘일정 웹앱에서 결제수단을 빌리지2.0 거래내역 J열에 저장한다.
 */
function claimDashboardAuxMutation_(tid, kind) {
  tid = String(tid || '').trim();
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(1000);
    if (!acquired) return { error: '다른 원장 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true };
    var props = villageScriptProperties_();
    var blocked = dashboardTradeMutationLeaseError_(props, tid, 'aux', '');
    if (blocked) return blocked;
    var key = 'dashboardAuxMutation_' + tid;
    var token = String(kind || 'aux') + ':' + Utilities.getUuid();
    props.setProperty(key, JSON.stringify({ token: token, kind: String(kind || 'aux'), at: Date.now() }));
    return { success: true, tid: tid, key: key, token: token };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err), code: 'BUSY', retryable: true };
  } finally {
    if (acquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }
}

function releaseDashboardAuxMutation_(claim) {
  if (!claim || !claim.key || !claim.token) return;
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(1000);
    var props = villageScriptProperties_();
    if (!acquired) {
      // 이 token이 살아 있는 동안 새 claim은 들어올 수 없으므로, 전역 락 경합 시에도
      // 자기 키만 비교 삭제해 같은 거래가 TTL 7분 동안 잠기는 일을 막는다.
      clearDashboardMutationLease_(props, claim.key, claim.token);
      return;
    }
    clearDashboardMutationLease_(props, claim.key, claim.token);
  } catch (err) {
    // hard-timeout/잠금 경합이면 7분 lease TTL 뒤 자동 해제된다. 다른 거래는 영향 없음.
  } finally {
    if (acquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }
}

var DASHBOARD_EXTERNAL_ACTION_RECENT_MS_ = 60 * 1000;

function dashboardExternalActionKey_(prefix, action, tid) {
  return String(prefix || '') + String(action || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) + '_' +
    String(tid || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
}

/** 외부 문자/발행은 set이 아니라 실제 부작용이다. 같은 거래·액션을 짧은 거래별 lease와
 * 최근 성공 tombstone으로 막고, 느린 UrlFetch 동안 전역 ScriptLock은 놓는다. */
function claimDashboardExternalAction_(action, tid, mutationId) {
  tid = String(tid || '').trim();
  action = String(action || '').trim();
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(1000);
    if (!acquired) return { error: '다른 원장 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true };
    var props = villageScriptProperties_();
    var recentKey = dashboardExternalActionKey_('dashboardExternalRecent_', action, tid);
    var recent = null;
    try { recent = JSON.parse(props.getProperty(recentKey) || 'null'); } catch (recentErr) {}
    if (recent && Date.now() - Number(recent.at || 0) < DASHBOARD_EXTERNAL_ACTION_RECENT_MS_) {
      return {
        error: '같은 발송 요청이 최근 이미 완료됐습니다. 고객 수신/거래내역을 먼저 확인하세요.',
        code: 'DUPLICATE_RECENT',
        duplicate: true,
        recentAt: Number(recent.at || 0)
      };
    }
    var blocked = dashboardTradeMutationLeaseError_(props, tid, 'aux', '');
    if (blocked) return blocked;
    var key = 'dashboardAuxMutation_' + tid;
    var token = normalizeDashboardMutationId_(mutationId) || (action + ':' + Utilities.getUuid());
    props.setProperty(key, JSON.stringify({ token: token, kind: 'external:' + action, at: Date.now() }));
    return { success: true, action: action, tid: tid, key: key, recentKey: recentKey, token: token };
  } catch (err) {
    return { error: err && err.message ? err.message : String(err), code: 'BUSY', retryable: true };
  } finally {
    if (acquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }
}

function finishDashboardExternalAction_(claim, success) {
  if (!claim || !claim.key || !claim.token) return;
  var lock = LockService.getScriptLock();
  var acquired = false;
  try {
    acquired = lock.tryLock(1000);
    var props = villageScriptProperties_();
    if (!acquired) {
      if (success && claim.recentKey) {
        props.setProperty(claim.recentKey, JSON.stringify({ at: Date.now(), mutationId: claim.token }));
      }
      clearDashboardMutationLease_(props, claim.key, claim.token);
      return;
    }
    if (success && claim.recentKey) {
      props.setProperty(claim.recentKey, JSON.stringify({ at: Date.now(), mutationId: claim.token }));
    }
    clearDashboardMutationLease_(props, claim.key, claim.token);
  } catch (err) {
    // 성공 tombstone/lease는 보조 안전장치다. upstream idempotencyKey도 함께 전달한다.
  } finally {
    if (acquired) try { lock.releaseLock(); } catch (releaseErr) {}
  }
}

function updateTradePaymentMethod(tid, method) {
  if (!tid) return { error: "tid 필요" };
  tid = String(tid).trim();
  method = String(method || '').trim();
  var allowed = [""].concat(getTradePaymentOptions_());
  if (allowed.indexOf(method) < 0) return { error: "허용되지 않은 결제수단: " + method };

  // 외부 거래내역 openByUrl/전체 ID 스캔은 느리다. 전역 ScriptLock은 claim 순간에만
  // 잡고, I/O 동안에는 거래별 lease만 유지해 다른 카드의 반출·반납을 막지 않는다.
  var paymentClaim = claimDashboardAuxMutation_(tid, 'payment');
  if (paymentClaim && paymentClaim.error) return paymentClaim;

  try {
  var props = villageScriptProperties_();

  var wroteSheet = false;
  var warning = "";
  var sideEffects = null;
  try {
    var 개고생URL = props.getProperty("개고생2_URL");
    if (개고생URL) {
      var 거래시트 = SpreadsheetApp.openByUrl(개고생URL).getSheetByName("거래내역");
      if (거래시트 && 거래시트.getLastRow() >= 2) {
        var lastCol = Math.max(거래시트.getLastColumn(), 6);
        var headers = 거래시트.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
        var idCol = _findHeaderCol_(headers, ["거래ID", "거래 Id", "거래id"]) || 5;
        var paymentCol = 10; // J열: 결제수단
        var ids = 거래시트.getRange(2, idCol, 거래시트.getLastRow() - 1, 1).getDisplayValues();
        for (var i = 0; i < ids.length; i++) {
          if (String(ids[i][0] || '').trim() === tid) {
            거래시트.getRange(i + 2, paymentCol).setValue(method);
            sideEffects = applyTradePaymentSideEffects_(거래시트, i + 2, method);
            wroteSheet = true;
            break;
          }
        }
        if (!wroteSheet) warning = "거래내역에서 거래ID를 찾지 못했습니다";
      }
    }
  } catch (err) {
    warning = "거래내역 결제수단 반영 실패: " + err.message;
  }
  invalidateDashboardTradeExtraCache_([tid]);
  touchDashboardSearchCacheVersion_();
  invalidateDashboardCache();
  // API setValue는 onEdit을 발생시키지 않는다. 토스 예약목록/직원 화면에도 반영한다.
  if (wroteSheet) supaMarkTradeDirty_(tid);
  var ledgerManaged = !!(sideEffects && sideEffects.managedByPaymentLedger);
  var paymentComplete = wroteSheet && (ledgerManaged || method !== '카드결제' || !!(sideEffects && sideEffects.applied));
  if (wroteSheet && !paymentComplete) warning = (sideEffects && sideEffects.warning) || '카드결제 입금완료 반영 실패';
  return {
    success: paymentComplete,
    tid: tid,
    method: method,
    wroteSheet: wroteSheet,
    sideEffects: sideEffects || { applied: false },
    warning: warning,
    onEditTriggered: false,
    note: ledgerManaged
      ? "결제수단만 변경했습니다. 실제 수납과 입금상태는 수납 관리에서 원본 입금·결제를 연결해 반영해주세요."
      : "스크립트 setValue/API 변경은 대상 거래내역 시트의 onEdit 트리거를 실행하지 않으므로, 확인된 카드결제 후속값은 API에서 직접 반영합니다."
  };
  } finally {
    releaseDashboardAuxMutation_(paymentClaim);
  }
}

function applyTradePaymentSideEffects_(sheet, row, method) {
  // 결제수단 선택은 수납 증거가 아니다. 원장 활성화 후 K/L/M은 여기서 변경하지 않는다.
  if (typeof paymentLedgerEnabled_ === 'function' && paymentLedgerEnabled_()) {
    return { applied: false, managedByPaymentLedger: true };
  }
  var preset = null;
  if (method === "카드결제") {
    preset = {
      proofType: "미발행",      // K: 증빙 유형
      issueStatus: "발행완료", // L: 발행요청
      depositStatus: "입금완료" // M: 입금 상태
    };
  }
  if (!preset) return { applied: false };

  var values = [preset.proofType, preset.issueStatus, preset.depositStatus];
  var columns = [11, 12, 13]; // K, L, M
  var labels = ["K", "L", "M"];
  var skipped = [];
  for (var i = 0; i < columns.length; i++) {
    var opts = paymentOptionsFromRule_(sheet.getRange(row, columns[i]).getDataValidation());
    if (opts.length > 0 && opts.indexOf(values[i]) < 0) {
      skipped.push(labels[i] + ":" + values[i]);
    }
  }
  if (skipped.length > 0) {
    return {
      applied: false,
      warning: "거래내역 드롭다운에 없는 후속값: " + skipped.join(", ")
    };
  }

  sheet.getRange(row, 11, 1, 3).setValues([values]);
  return {
    applied: true,
    columns: {
      K: preset.proofType,
      L: preset.issueStatus,
      M: preset.depositStatus
    }
  };
}

/**
 * 오늘일정 웹앱에서 발행처 상호를 빌리지2.0 거래내역 G열에 저장한다.
 */
function updateTradeBillingCompany(tid, billingCompany) {
  tid = String(tid || '').trim();
  billingCompany = String(billingCompany || '').trim();

  if (!tid) return { error: "tid 필요" };

  var billingClaim = claimDashboardAuxMutation_(tid, 'billingCompany');
  if (billingClaim && billingClaim.error) return billingClaim;

  try {
    var 거래시트 = getVillageTradeSheet_();
    var row = findVillageTradeRow_(거래시트, tid);
    if (!row) return { error: "거래내역에서 거래ID를 찾지 못했습니다: " + tid };

    var billingCompanyCol = 7; // G: 발행처 상호
    try { ensureTradeBillingCompanyValidation_(); } catch (validationErr) {}
    // 검증 기준 = 발행처DB 마스터 (옵션 목록과 동일 출처) + G열 룰은 보조 — 둘 중 하나에 있으면 허용
    var ruleOpts = paymentOptionsFromRule_(거래시트.getRange(row, billingCompanyCol).getDataValidation());
    var masterOpts = [];
    try { masterOpts = getTradeBillingCompanyOptions_() || []; } catch (optErr) {}
    var allOpts = masterOpts.concat(ruleOpts);
    var knownBillingCompany = !billingCompany || allOpts.length === 0 || allOpts.indexOf(billingCompany) >= 0;

    거래시트.getRange(row, billingCompanyCol).setValue(billingCompany);
    invalidateDashboardTradeExtraCache_([tid]);
    invalidateDashboardCache();
    return {
      success: true,
      tid: tid,
      billingCompany: billingCompany,
      knownBillingCompany: knownBillingCompany,
      row: row,
      column: "G"
    };
  } catch (err) {
    return { error: err.message };
  } finally {
    releaseDashboardAuxMutation_(billingClaim);
  }
}

function updateTradeProofField(tid, field, value, options) {
  tid = String(tid || '').trim();
  field = String(field || '').trim();
  value = String(value || '').trim();

  if (!tid) return { error: "tid 필요" };
  if (field !== "proofType" && field !== "issueStatus" && field !== "depositStatus") {
    return { error: "field는 proofType/issueStatus/depositStatus만 허용" };
  }

  if (field === "depositStatus" && typeof paymentLedgerEnabled_ === 'function' && paymentLedgerEnabled_()) {
    return { success: false, error: "입금상태는 직접 변경할 수 없습니다. 수납 관리에서 원본 입금·결제를 연결하거나 기존 수납 기준을 확인해주세요." };
  }

  if (field === "issueStatus" && value === "발행요청") {
    return requestTradeProofIssue(tid, options || {});
  }

  var proofClaim = claimDashboardAuxMutation_(tid, 'proof:' + field);
  if (proofClaim && proofClaim.error) return proofClaim;

  try {
    var 거래시트 = getVillageTradeSheet_();
    var row = findVillageTradeRow_(거래시트, tid);
    if (!row) return { error: "거래내역에서 거래ID를 찾지 못했습니다: " + tid };

    var fieldMeta = {
      proofType: { column: 11, label: "증빙유형" },
      issueStatus: { column: 12, label: "발행상태" },
      depositStatus: { column: 13, label: "입금상태" }
    };
    var column = fieldMeta[field].column; // K/L/M
    var label = fieldMeta[field].label;
    var opts = paymentOptionsFromRule_(거래시트.getRange(row, column).getDataValidation());
    if (value && opts.length > 0 && opts.indexOf(value) < 0) {
      return { error: label + " 드롭다운에 없는 값입니다: " + value };
    }

    거래시트.getRange(row, column).setValue(value);
    invalidateDashboardTradeExtraCache_([tid]);
    invalidateDashboardCache();
    return {
      success: true,
      tid: tid,
      field: field,
      value: value,
      row: row
    };
  } catch (err) {
    return { error: err.message };
  } finally {
    releaseDashboardAuxMutation_(proofClaim);
  }
}

function requestTradeEstimate(tid, options) {
  return callVillageOpsApi_("sendEstimate", tid, options || {});
}

function requestTradeStatement(tid, options) {
  return callVillageOpsApi_("sendStatement", tid, options || {});
}

function requestPayAppPaymentLink(tid, options) {
  tid = String(tid || '').trim();
  if (!tid) return { error: 'tid 필요' };

  var request = buildPayAppPaymentRequest_(tid);
  if (request.error) return request;

  var payClaim = claimDashboardExternalAction_(
    'sendPayAppPaymentLink',
    tid,
    options && (options.mutationId || options.mutation_id || options.idempotencyKey)
  );
  if (payClaim && payClaim.error) return payClaim;
  var payConfirmed = false;

  try {
    var result = sendPayAppPaymentRequest_(request);
    if (result.error) return result;

    rememberPayAppPaymentRequest_(tid, {
      tid: tid,
      mulNo: result.mulNo,
      payurl: result.payurl,
      amount: request.amount,
      phone: request.phone,
      customerName: request.customerName,
      requestedAt: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss')
    });

    payConfirmed = true;
    return {
      success: true,
      tid: tid,
      mulNo: result.mulNo,
      payurl: result.payurl,
      amount: request.amount,
      phoneMasked: result.phoneMasked,
      message: '결제링크 발송 완료: ' + request.customerName + ' / ' + formatWon_(request.amount) + ' / ' + maskPhoneForDisplay_(request.phone)
    };
  } finally {
    finishDashboardExternalAction_(payClaim, payConfirmed);
  }
}

function requestPayAppTestPaymentLink(args) {
  var request = buildPayAppTestPaymentRequest_(args || {});
  if (request.error) return request;

  var result = sendPayAppPaymentRequest_(request);
  if (result.error) return result;

  rememberPayAppTestPaymentRequest_(request.testId, {
    test: true,
    testId: request.testId,
    mulNo: result.mulNo,
    payurl: result.payurl,
    amount: request.amount,
    phone: request.phone,
    customerName: request.customerName,
    requestedAt: Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm:ss')
  });

  return {
    success: true,
    test: true,
    testId: request.testId,
    mulNo: result.mulNo,
    payurl: result.payurl,
    amount: request.amount,
    phoneMasked: result.phoneMasked,
    message: '테스트 결제링크 발송 완료: ' + formatWon_(request.amount) + ' / ' + maskPhoneForDisplay_(request.phone)
  };
}

function setupPayAppUserId(userid) {
  userid = String(userid || '').trim();
  if (!userid) throw new Error('userid 필요');
  villageScriptProperties_().setProperty('PAYAPP_USERID', userid);
  return diagPayAppConfig();
}

function setupPayAppPaymentTypes(openpaytype) {
  var value = normalizePayAppOpenpaytype_(openpaytype || getDefaultPayAppOpenpaytype_());
  villageScriptProperties_().setProperty('PAYAPP_OPENPAYTYPE', value);
  return diagPayAppConfig();
}

function diagPayAppConfig() {
  var props = villageScriptProperties_();
  var userid = String(props.getProperty('PAYAPP_USERID') || '').trim();
  var openpaytype = normalizePayAppOpenpaytype_(props.getProperty('PAYAPP_OPENPAYTYPE'));
  var smsuse = String(props.getProperty('PAYAPP_SMS_USE') || 'y').trim() || 'y';
  return {
    ok: !!userid,
    hasUserId: !!userid,
    userid: userid,
    openpaytype: openpaytype,
    smsuse: smsuse,
    hasFeedbackUrl: !!String(props.getProperty('PAYAPP_FEEDBACK_URL') || '').trim(),
    hasReturnUrl: !!String(props.getProperty('PAYAPP_RETURN_URL') || '').trim()
  };
}

function buildPayAppPaymentRequest_(tid) {
  var props = villageScriptProperties_();
  var userid = String(props.getProperty('PAYAPP_USERID') || '').trim();
  if (!userid) return { error: 'PAYAPP_USERID 미설정: 페이앱 판매자 아이디를 Script Properties에 넣어주세요.' };

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var contractSheet = ss.getSheetByName('계약마스터');
  var cust = getDashboardContractMapForIds_(contractSheet, [tid])[tid] || {};
  var customerName = String(cust.name || tid).trim();
  var phone = normalizePayAppPhone_(cust.tel || '');
  if (!phone) return { error: '계약마스터 연락처가 없어 결제링크를 보낼 수 없습니다: ' + tid };

  var extra = getTradeExtrasForIds_([tid], null, { forceFresh: true })[tid] || {};
  if (!extra.tradeRowFound) return { error: '거래내역에서 거래ID를 찾지 못했습니다: ' + tid };
  var amount = Number(extra.actualAmount || 0);
  if (!amount || isNaN(amount)) return { error: '거래내역 I열 실 결제금액이 없어 결제링크를 만들 수 없습니다: ' + tid };
  amount = Math.round(amount);
  if (amount < 1000) return { error: 'PayApp 결제요청 최소금액은 1,000원입니다: ' + formatWon_(amount) };

  var goodname = String(props.getProperty('PAYAPP_GOODNAME_PREFIX') || 'VILLAGE 렌탈 결제').trim();
  var memo = customerName + ' / ' + tid;
  var openpaytype = normalizePayAppOpenpaytype_(props.getProperty('PAYAPP_OPENPAYTYPE'));
  var feedbackurl = String(props.getProperty('PAYAPP_FEEDBACK_URL') || '').trim();
  var returnurl = String(props.getProperty('PAYAPP_RETURN_URL') || '').trim();

  var payload = {
    cmd: 'payrequest',
    userid: userid,
    goodname: goodname + ' (' + tid + ')',
    price: String(amount),
    recvphone: phone,
    memo: memo,
    reqaddr: '0',
    smsuse: String(props.getProperty('PAYAPP_SMS_USE') || 'y').trim() || 'y',
    openpaytype: openpaytype,
    checkretry: feedbackurl ? 'y' : 'n',
    var1: tid,
    var2: customerName
  };
  if (feedbackurl) payload.feedbackurl = feedbackurl;
  if (returnurl) payload.returnurl = returnurl;

  return {
    payload: payload,
    amount: amount,
    phone: phone,
    customerName: customerName
  };
}

function buildPayAppTestPaymentRequest_(args) {
  args = args || {};
  var props = villageScriptProperties_();
  var userid = String(props.getProperty('PAYAPP_USERID') || '').trim();
  if (!userid) return { error: 'PAYAPP_USERID 미설정: 페이앱 판매자 아이디를 Script Properties에 넣어주세요.' };

  var phone = normalizePayAppPhone_(args.phone || args.recvphone || args.tel || '');
  if (!phone) return { error: '테스트 발송 전화번호가 필요합니다.' };

  var amount = Number(String(args.amount || args.price || 1000).replace(/[^0-9.-]/g, ''));
  if (!amount || isNaN(amount)) amount = 1000;
  amount = Math.round(amount);
  if (amount < 1000) return { error: 'PayApp 결제요청 최소금액은 1,000원입니다: ' + formatWon_(amount) };

  var now = new Date();
  var testId = 'PAYAPP-TEST-' + Utilities.formatDate(now, 'Asia/Seoul', 'yyyyMMdd-HHmmss');
  var customerName = String(args.customerName || args.name || '테스트').trim();
  var goodname = String(args.goodname || props.getProperty('PAYAPP_TEST_GOODNAME') || 'VILLAGE 테스트 결제').trim();
  var memo = String(args.memo || customerName + ' / ' + testId).trim();
  var openpaytype = normalizePayAppOpenpaytype_(props.getProperty('PAYAPP_OPENPAYTYPE'));
  var feedbackurl = String(props.getProperty('PAYAPP_FEEDBACK_URL') || '').trim();
  var returnurl = String(props.getProperty('PAYAPP_RETURN_URL') || '').trim();

  var payload = {
    cmd: 'payrequest',
    userid: userid,
    goodname: goodname,
    price: String(amount),
    recvphone: phone,
    memo: memo,
    reqaddr: '0',
    smsuse: String(props.getProperty('PAYAPP_SMS_USE') || 'y').trim() || 'y',
    openpaytype: openpaytype,
    checkretry: feedbackurl ? 'y' : 'n',
    var1: testId,
    var2: customerName
  };
  if (feedbackurl) payload.feedbackurl = feedbackurl;
  if (returnurl) payload.returnurl = returnurl;

  return {
    payload: payload,
    testId: testId,
    amount: amount,
    phone: phone,
    customerName: customerName
  };
}

function sendPayAppPaymentRequest_(request) {
  var response;
  try {
    response = UrlFetchApp.fetch('https://api.payapp.kr/oapi/apiLoad.html', {
      method: 'post',
      payload: request.payload,
      muteHttpExceptions: true
    });
  } catch (err) {
    return { error: 'PayApp 결제요청 실패: ' + err.message };
  }

  var status = response.getResponseCode();
  var body = response.getContentText();
  var parsed = parsePayAppQueryResponse_(body);
  if (status < 200 || status >= 300) {
    return { error: 'PayApp 응답 오류 (' + status + '): ' + body };
  }
  if (String(parsed.state || '') !== '1') {
    return { error: 'PayApp 결제요청 실패: ' + (parsed.errorMessage || body || 'unknown') };
  }

  return {
    success: true,
    mulNo: String(parsed.mul_no || '').trim(),
    payurl: String(parsed.payurl || '').trim(),
    amount: request.amount,
    phoneMasked: maskPhoneForDisplay_(request.phone)
  };
}

function getDefaultPayAppOpenpaytype_() {
  return 'kakaopay,naverpay,tosspay,card';
}

function normalizePayAppOpenpaytype_(value) {
  var raw = String(value || getDefaultPayAppOpenpaytype_());
  var allowed = {
    card: true,
    phone: true,
    kakaopay: true,
    naverpay: true,
    tosspay: true,
    smilepay: true,
    payco: true,
    applepay: true,
    rbank: true,
    vbank: true,
    myaccount: true,
    wechat: true
  };
  var seen = {};
  var list = [];
  raw.split(',').forEach(function(part) {
    var item = String(part || '').trim().toLowerCase();
    if (!item || !allowed[item] || seen[item]) return;
    seen[item] = true;
    list.push(item);
  });
  return list.length ? list.join(',') : getDefaultPayAppOpenpaytype_();
}

function parsePayAppQueryResponse_(body) {
  var out = {};
  String(body || '').split('&').forEach(function(part) {
    if (!part) return;
    var eq = part.indexOf('=');
    var key = eq >= 0 ? part.slice(0, eq) : part;
    var value = eq >= 0 ? part.slice(eq + 1) : '';
    key = decodeURIComponent(String(key || '').replace(/\+/g, ' '));
    value = decodeURIComponent(String(value || '').replace(/\+/g, ' '));
    out[key] = value;
  });
  return out;
}

function normalizePayAppPhone_(value) {
  var digits = String(value || '').replace(/[^0-9]/g, '');
  if (digits.indexOf('82') === 0 && digits.length >= 11) digits = '0' + digits.slice(2);
  return digits;
}

function maskPhoneForDisplay_(phone) {
  var digits = String(phone || '').replace(/[^0-9]/g, '');
  if (digits.length < 7) return digits;
  return digits.slice(0, 3) + '-****-' + digits.slice(-4);
}

function formatWon_(amount) {
  amount = Number(amount || 0);
  return Utilities.formatString('%s원', amount.toLocaleString ? amount.toLocaleString('ko-KR') : String(amount));
}

function rememberPayAppPaymentRequest_(tid, info) {
  try {
    var key = 'PAYAPP_REQ_' + String(tid || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
    villageScriptProperties_().setProperty(key, JSON.stringify(info || {}));
  } catch (err) {}
}

function rememberPayAppTestPaymentRequest_(testId, info) {
  try {
    var key = 'PAYAPP_TEST_REQ_' + String(testId || '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 80);
    villageScriptProperties_().setProperty(key, JSON.stringify(info || {}));
  } catch (err) {}
}

function requestTradeProofIssue(tid, options) {
  var invoiceGuard = typeof invoiceWorkspaceIssueGuard_ === 'function' ? invoiceWorkspaceIssueGuard_(tid, '') : null;
  if (invoiceGuard) return invoiceGuard;
  var ready = validateTradeProofIssueReady_(tid);
  if (ready && ready.error) return ready;
  var result = callVillageOpsApi_("issueProof", tid, options || {});
  if (result && typeof result === "object" && !result.error) {
    result.billingCompany = ready.billingCompany;
    result.proofType = ready.proofType;
  }
  return result;
}

/** Windows/Hermes 운영 화면에서 입력한 세금계산서 필드를 빌리지2.0에 그대로 전달한다. */
function requestDirectTaxInvoice(tid, postBody, params) {
  tid = String(tid || '').trim();
  if (!tid) return { error: "tid 필요" };

  var input = {};
  [postBody || {}, params || {}].forEach(function(source) {
    Object.keys(source).forEach(function(key) {
      if (source[key] !== undefined) input[key] = source[key];
    });
  });

  // 인증/action/거래ID는 callVillageOpsApi_가 넣고, 재무 앱이 허용한 typed field만 전달한다.
  var invoiceGuard = typeof invoiceWorkspaceIssueGuard_ === 'function' ? invoiceWorkspaceIssueGuard_(tid, input.invoiceWorkspaceToken) : null;
  if (invoiceGuard) return invoiceGuard;
  var payload = {};
  payload.amount = input.amount;
  payload.invoiceeCorpNum = input.invoiceeCorpNum;
  payload.invoiceeCorpName = input.invoiceeCorpName;
  payload.invoiceeCEOName = input.invoiceeCEOName;
  payload.invoiceeEmail = input.invoiceeEmail;
  payload.invoiceeAddr = input.invoiceeAddr;
  payload.invoiceeBizType = input.invoiceeBizType;
  payload.invoiceeBizClass = input.invoiceeBizClass;
  payload.paymentMethod = input.paymentMethod;
  payload.depositStatus = input.depositStatus;
  payload.mutationId = input.mutationId || input.mutation_id || input.idempotencyKey;
  return callVillageOpsApi_("issueTaxInvoice", tid, payload);
}

function validateTradeProofIssueReady_(tid) {
  tid = String(tid || '').trim();
  if (!tid) return { error: "tid 필요" };

  var 거래시트 = getVillageTradeSheet_();
  var row = findVillageTradeRow_(거래시트, tid);
  if (!row) return { error: "거래내역에서 거래ID를 찾지 못했습니다: " + tid };

  var values = 거래시트.getRange(row, 7, 1, 6).getDisplayValues()[0]; // G:L
  var billingCompany = String(values[0] || '').trim(); // G: 발행처 상호
  var proofType = String(values[4] || '').trim();      // K: 증빙유형
  if (proofType === "세금계산서" && !billingCompany) {
    return {
      error: "세금계산서 발행 전 발행처 상호를 선택하세요.",
      tid: tid,
      proofType: proofType,
      billingCompany: billingCompany
    };
  }
  return {
    success: true,
    tid: tid,
    proofType: proofType,
    billingCompany: billingCompany,
    row: row
  };
}

function callVillageOpsApi_(action, tid) {
  tid = String(tid || '').trim();
  if (!tid) return { error: "tid 필요" };

  var extraPayload = arguments.length > 2 ? arguments[2] : null;
  var externalClaim = claimDashboardExternalAction_(
    action,
    tid,
    extraPayload && (extraPayload.mutationId || extraPayload.mutation_id || extraPayload.idempotencyKey)
  );
  if (externalClaim && externalClaim.error) return externalClaim;
  var externalConfirmed = false;

  try {
    var props = villageScriptProperties_();
    var url = getVillageOpsApiUrl_(props);
    var payload = {
      action: action,
      id: tid,
      key: getVillageOpsApiKey_(props),
      idempotencyKey: String(
        extraPayload && (extraPayload.idempotencyKey || extraPayload.mutationId || extraPayload.mutation_id) ||
        externalClaim.token
      )
    };
    if (extraPayload && typeof extraPayload === "object") {
      Object.keys(extraPayload).forEach(function(key) {
        if (extraPayload[key] !== undefined) payload[key] = extraPayload[key];
      });
    }
    var res = UrlFetchApp.fetch(url, {
      method: "post",
      contentType: "application/json",
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });
    var text = res.getContentText();
    var data;
    try {
      data = JSON.parse(text);
    } catch (parseErr) {
      return { error: "빌리지2.0 응답 파싱 실패: " + text.slice(0, 200) };
    }
    if (res.getResponseCode() < 200 || res.getResponseCode() >= 300) {
      return { error: "빌리지2.0 HTTP " + res.getResponseCode() + ": " + (data.error || text) };
    }
    if (data.error) return data;
    if (!(data.success === true || String(data.status || '').trim().toUpperCase() === 'OK')) {
      return { error: '빌리지2.0이 발송 성공을 명시적으로 확인하지 않았습니다.' };
    }
    externalConfirmed = true;
    invalidateDashboardTradeExtraCache_([tid]);
    invalidateDashboardCache();
    return data;
  } catch (err) {
    return { error: err.message };
  } finally {
    finishDashboardExternalAction_(externalClaim, externalConfirmed);
  }
}

function getVillageOpsApiUrl_(props) {
  var url = props.getProperty("개고생2_API_URL") ||
    props.getProperty("VILLAGE2_API_URL") ||
    props.getProperty("VILLAGE_OPS_API_URL") ||
    "https://script.google.com/macros/s/AKfycbwX2V0SqRf23DCwaVojlc5YFXKTfMNLBt68edpGmCx8j0i9hkYdP_bXHKEGIcde2iS5EA/exec";
  return String(url || "").trim();
}

function getVillageOpsApiKey_(props) {
  return String(
    props.getProperty("개고생2_API_KEY") ||
    props.getProperty("VILLAGE_OPS_KEY") ||
    "village2026"
  ).trim();
}

function getVillageTradeSheet_() {
  var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
  if (!개고생URL) throw new Error("개고생2_URL 미설정");
  var 거래시트 = SpreadsheetApp.openByUrl(개고생URL).getSheetByName("거래내역");
  if (!거래시트) throw new Error("거래내역 시트 없음");
  return 거래시트;
}

function findVillageTradeRow_(sheet, tid) {
  if (!sheet || sheet.getLastRow() < 2) return 0;
  var lastCol = Math.max(sheet.getLastColumn(), 5);
  var headers = sheet.getRange(1, 1, 1, lastCol).getDisplayValues()[0];
  var idCol = _findHeaderCol_(headers, ["거래ID", "거래 Id", "거래id"]) || 5;
  var ids = sheet.getRange(2, idCol, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() === tid) return i + 2;
  }
  return 0;
}

/**
 * 스케줄 웹앱 장비 추가용 거래 후보 검색.
 * 이름은 예약자명/업체명/거래ID 부분검색, 날짜는 계약마스터 반출일 기준.
 */
function findTradeCandidatesForSchedule(name, date) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("계약마스터");
  if (!sheet || sheet.getLastRow() < 2) return { candidates: [] };

  var q = String(name || '').trim().toLowerCase();
  var dateStr = String(date || '').trim();
  var data = sheet.getRange(2, 1, sheet.getLastRow() - 1, 10).getValues();
  var display = sheet.getRange(2, 1, sheet.getLastRow() - 1, 10).getDisplayValues();
  var out = [];

  for (var i = 0; i < data.length; i++) {
    var tid = String(data[i][0] || '').trim();
    if (!tid) continue;
    var 예약자명 = String(data[i][1] || '').trim();
    var 업체명 = String(data[i][3] || '').trim();
    var 상태 = String(data[i][9] || '').trim();
    if (상태 === "취소") continue;

    var 반출일 = _fmtDateForApi_(data[i][4], display[i][4]);
    if (dateStr && 반출일 !== dateStr) continue;
    if (q) {
      var hay = (tid + " " + 예약자명 + " " + 업체명).toLowerCase();
      if (hay.indexOf(q) < 0) continue;
    }

    out.push({
      tradeId: tid,
      name: 예약자명,
      company: 업체명,
      checkout: 반출일 + (display[i][5] ? " " + display[i][5] : ""),
      checkin: _fmtDateForApi_(data[i][6], display[i][6]) + (display[i][7] ? " " + display[i][7] : ""),
      status: 상태 || "대기"
    });
    if (out.length >= 20) break;
  }
  return { candidates: out };
}

function _fmtDateForApi_(raw, display) {
  if (raw instanceof Date) return Utilities.formatDate(raw, "Asia/Seoul", "yyyy-MM-dd");
  return String(display || raw || '').trim();
}

function resolveEquipmentName_(input, ss) {
  var raw = String(input || '').trim();
  if (!raw) return raw;
  var names = getDashboardEquipNameList_(ss);
  return names.length ? fuzzyMatchEquipName(raw, names) : raw;
}

function isUnsafeFuzzyEquipInput_(inputLower) {
  var key = String(inputLower || '').trim();
  if (!key) return true;
  var broadTerms = {
    sdi: true,
    hdmi: true,
    bnc: true,
    xlr: true,
    usb: true,
    dc: true,
    ac: true,
    cable: true,
    line: true,
    cableline: true,
    cable라인: true,
    케이블: true,
    라인: true,
    모니터: true,
    배터리: true,
    충전기: true,
    렌즈: true,
    바디: true,
    조명: true,
    스탠드: true,
    삼각대: true,
    마이크: true,
    카드: true,
    메모리: true
  };
  if (broadTerms[key]) return true;
  if (!/[0-9]/.test(key) && key.length <= 4) return true;
  if (/^(sdi|hdmi|bnc|xlr|usb|dc|ac)/.test(key) && !/[0-9]/.test(key)) return true;
  return false;
}

function buildAvailabilityItems_(equipName, qty, components) {
  var map = {};
  qty = Number(qty) || 1;
  if (components && components.length > 0) {
    components.forEach(function(c) {
      var n = String(c.name || '').trim();
      if (!n) return;
      map[n] = (map[n] || 0) + ((Number(c.qty) || 1) * qty);
    });
    if (typeof inventoryIdentityCatalog_ === 'function') {
      var identity = inventoryIdentityCatalog_(), main = identity.resolve(equipName).item;
      if (main && !components.some(function(c) { return identity.resolve(c.name).item?.id === main.id; }))
        map[String(equipName).trim()] = qty;
    }
  } else {
    map[String(equipName || '').trim()] = qty;
  }
  return Object.keys(map).map(function(name) { return { name: name, qty: map[name] }; });
}

function checkAvailabilityForAdd_(itemsToAdd, startDT, endDT, equipSheet, schedSheet) {
  if (typeof inventorySupplyPlan_ === "function") return inventorySupplyPlan_(itemsToAdd, startDT, endDT, buildDashboardEquipmentMeta_(equipSheet), getScheduleData(schedSheet));
  var conflicts = [];
  var warnings = [];
  if (!equipSheet) return { ok: false, conflicts: [{ message: "장비마스터 없음" }] };
  var schedData = getScheduleData(schedSheet);

  (itemsToAdd || []).forEach(function(item) {
    var equipName = String(item.name || '').trim();
    var reqQty = Number(item.qty) || 1;
    var equipInfo = findEquipment(equipName, equipSheet);
    if (!equipInfo) {
      var categoryItems = findEquipmentByCategory(equipName, equipSheet);
      if (categoryItems.length > 0) {
        conflicts.push({ equipment: equipName, message: equipName + " 모델 선택 필요" });
      } else {
        warnings.push({ equipment: equipName, message: equipName + " 미등록, 가용확인 제외" });
      }
      return;
    }

    var overlaps = schedData.filter(function(s) {
      return (typeof inventoryIdentitySame_==='function'?inventoryIdentitySame_(s.equipment,equipName):s.equipment === equipName) &&
        s.status !== "반납완료" &&
        s.status !== "취소" &&
        s.startDT < endDT &&
        s.endDT > startDT;
    });
    var points = [startDT.getTime()];
    overlaps.forEach(function(s) {
      if (s.startDT >= startDT && s.startDT < endDT) points.push(s.startDT.getTime());
      if (s.endDT > startDT && s.endDT < endDT) points.push(s.endDT.getTime());
    });
    var seen = {};
    points = points.filter(function(p) {
      if (seen[p]) return false;
      seen[p] = true;
      return true;
    });

    var maxConcurrent = 0;
    points.forEach(function(tp) {
      var concurrent = 0;
      overlaps.forEach(function(s) {
        if (s.startDT.getTime() <= tp && s.endDT.getTime() > tp) concurrent += Number(s.qty) || 1;
      });
      if (concurrent > maxConcurrent) maxConcurrent = concurrent;
    });

    var available = (Number(equipInfo.total) || 0) - maxConcurrent;
    if (available < reqQty) {
      conflicts.push({
        equipment: equipName,
        total: Number(equipInfo.total) || 0,
        available: available,
        requested: reqQty,
        message: equipName + " 가용 " + available + "/" + reqQty
      });
    }
  });
  return { ok: conflicts.length === 0, conflicts: conflicts, warnings: warnings };
}

function normalizeDashboardAddEntries_(entries, fallbackName, fallbackQty) {
  if (typeof entries === "string") {
    try {
      entries = JSON.parse(entries);
    } catch (e) {
      entries = entries.split(/\n|,/).map(function(name) { return { name: name, qty: 1 }; });
    }
  }
  if (!Array.isArray(entries)) {
    if (entries && typeof entries === "object") {
      entries = entries.entries || entries.items || [entries];
    } else {
      entries = [];
    }
  }
  if (entries.length === 0 && fallbackName) {
    entries = [{ name: fallbackName, equipName: fallbackName, qty: fallbackQty || 1 }];
  }

  var merged = {};
  var order = [];
  entries.forEach(function(entry) {
    var name = String((entry && (entry.name || entry.equipName || entry.equipment)) || "").trim();
    if (!name) return;
    var qty = parseInt(entry.qty, 10);
    if (!qty || qty < 1) qty = 1;
    if (!merged[name]) {
      merged[name] = { name: name, qty: qty };
      order.push(name);
    } else {
      merged[name].qty += qty;
    }
  });
  return order.map(function(name) { return merged[name]; });
}

function getDashboardCachedJson_(key, seconds, builder) {
  var cache = null;
  try {
    cache = CacheService.getScriptCache();
    var cached = cache.get(key);
    if (cached) return JSON.parse(cached);
  } catch (e) {}

  var value = builder();
  try {
    if (cache) {
      var text = JSON.stringify(value);
      if (text.length < 90000) cache.put(key, text, seconds);
    }
  } catch (e2) {}
  return value;
}

function getDashboardEquipNameList_(ss) {
  return Object.keys(buildDashboardSetLookup_(ss.getSheetByName("세트마스터")).items).sort();
}

function getDashboardEquipmentCatalog_(ss) {
  var names = getDashboardEquipNameList_(ss);
  var setLookup = buildDashboardSetLookup_(ss.getSheetByName("세트마스터"));
  var salesAliases = getSetMasterProductAliases_();
  var stocks = {};
  try { stocks = getTimelineStockMap_(ss) || {}; } catch (stockErr) {} // 장비마스터 실재고 — 앱 재고충돌 표시용
  return {
    names: names,
    components: setLookup.components || {},
    prices: setLookup.prices || {},
    items: setLookup.items || {},
    stocks: stocks,
    // 검색·선택·등록이 같은 검증된 판매상품 별칭을 공유한다.
    aliases: salesAliases.filter(function(entry) {
      return resolveSetMasterProduct_(entry.alias, setLookup, salesAliases).canonicalName === entry.canonicalName;
    })
  };
}

function buildDashboardSetLookup_(setSheet, rows) {
    // 실행 간 가격 캐시를 사용하지 않는다. 등록 시 항상 현재 정본 A/G열을 읽는다.
    var lookup = { components: {}, prices: {}, items: {}, priceErrors: {} };
    var data = rows || getSetMasterRows_(setSheet);
    data.forEach(function(row) {
      var setName = String(row[0] || "").trim();
      if (!setName) return;
      lookup.items[setName] = true;
      if (row[6] !== "" && row[6] !== null && row[6] !== undefined) {
        var price = parseSetMasterPrice_(row[6]);
        if (price === null) lookup.priceErrors[setName] = '단가 형식 오류';
        else if (lookup.prices[setName] !== undefined && lookup.prices[setName] !== price) lookup.priceErrors[setName] = '동일 상품의 단가 충돌';
        else lookup.prices[setName] = price;
      }

      var componentName = String(row[1] || "").trim();
      var flag = row.length > 5 ? String(row[5] || "").trim() : "";
      if (!componentName || (flag !== "Y" && flag !== "")) return;
      if (!lookup.components[setName]) lookup.components[setName] = [];
      lookup.components[setName].push({
        name: componentName,
        qty: row[2] || 1,
        alt: row[4] || ""
      });
    });
    return lookup;
}

function parseSetMasterPrice_(value) {
  if (typeof value === 'string') {
    var text = value.trim();
    if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text)) return null;
    value = Number(text.replace(/,/g, ''));
  }
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function requireSetMasterPrice_(name, lookup, rentalContext) {
  var policyPrice = resolveRentalAccessoryPrice_(name, lookup, rentalContext);
  if (policyPrice !== null) return policyPrice;
  var resolution = resolveSetMasterProduct_(name, lookup);
  if (!resolution.canonicalName) throw new Error('세트마스터 정식 상품 확인 필요: ' + String(name || '').trim() +
    (resolution.candidates.length ? ' (후보: ' + resolution.candidates.join(', ') + ')' : ''));
  name = resolution.canonicalName;
  if ((lookup.priceErrors && lookup.priceErrors[name]) || lookup.prices[name] === undefined) {
    throw new Error('세트마스터 G열 단가를 확인하세요: ' + name);
  }
  return lookup.prices[name];
}

// 판매상품 식별과 실물 재고 식별은 별개다. 모델/마운트/구성/농도를 삭제하거나
// 유사도만으로 상품을 선택하지 않는다. 동일 정규화 키의 복수 상품도 자동 선택 금지.
function setMasterProductKey_(name) {
  return String(name || '').normalize('NFC').trim().toLowerCase().replace(/\s+/g, '');
}

// Scoped to a single GAS execution. A new request sees newly reviewed names.
var reviewedSalesAliasRows_;
function getReviewedSalesAliases_() {
  if (reviewedSalesAliasRows_) return reviewedSalesAliasRows_;
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('판매상품별칭');
  if (!sheet) return [];
  var rows = sheet.getRange(1, 1, sheet.getLastRow(), 4).getDisplayValues();
  if (JSON.stringify(rows.shift()) !== JSON.stringify(['현장표기', '정식상품', '확인근거', '상태'])) {
    throw new Error('판매상품별칭 A:D 열 제목 확인 필요');
  }
  reviewedSalesAliasRows_ = rows.filter(function(row) {
    return row[3].trim() === '확정' && row.slice(0, 3).every(function(value) { return value.trim(); });
  }).map(function(row) { return { alias: row[0].trim(), canonicalName: row[1].trim() }; });
  return reviewedSalesAliasRows_;
}

function getSetMasterProductAliases_() {
  var aliases = [
    { alias: 'DZO CATTA ACE 렌즈세트', canonicalName: 'DZOFILM 3 Lens 세트' },
    { alias: 'DZOFILM CATTA ACE 3Lens Set', canonicalName: 'DZOFILM 3 Lens 세트' },
    { alias: 'DZO CATTA ACE', canonicalName: 'DZOFILM 3 Lens 세트' },
    { alias: '디조 줌렌즈', canonicalName: 'DZOFILM 3 Lens 세트' },
    { alias: '헤이저', canonicalName: '헤이져 머신' },
    { alias: '헤이저 머신', canonicalName: '헤이져 머신' },
    { alias: '릴선 - 1ea', canonicalName: '릴선' },
    { alias: '85mm GM', canonicalName: '소니 단렌즈(1구)' },
    { alias: '24 mm gm2 단렌즈', canonicalName: '소니 단렌즈(1구)' },
    { alias: '35 mm gm2 단렌즈', canonicalName: '소니 단렌즈(1구)' },
    { alias: '씨붐', canonicalName: 'C Boom AVENGER D600' },
    { alias: '어퓨쳐 spotlight', canonicalName: '어퓨처 스팟마운트' },
    { alias: '오토폴 3500', canonicalName: '오토폴' },
    { alias: '메슬리니 대', canonicalName: '매슬리니' },
    { alias: '넉자 디퓨저', canonicalName: '넉자 그리드' },
    { alias: '석자 디퓨저', canonicalName: '석자 그리드' },
    { alias: '로데 비디오 마이크 프로 +', canonicalName: '로데 비디오마이크 프로' },
    { alias: 'NiSi True Color ND-Vario 가변 ND 필터 (82mm, 1-5 Stop)', canonicalName: 'NiSi True Color ND-Vario 가변 ND 필터' },
    { alias: '사진 속 핸들그립', canonicalName: '핸들그립' },
    { alias: 'FX3 핸들그립', canonicalName: '핸들그립' }
  ];
  if (typeof homepageSetMasterAliases_ === 'function') aliases = aliases.concat(homepageSetMasterAliases_());
  if (typeof getReviewedSalesAliases_ === 'function' && typeof SpreadsheetApp !== 'undefined') {
    aliases = aliases.concat(getReviewedSalesAliases_());
  }
  // 운영자가 확인한 판매상품 별칭만 저장. 시트 구조와 실물 재고 별칭을 변경하지 않는다.
  // [{alias, canonicalName}] 형식이며 가격은 저장하지 않고 매번 세트마스터 G열을 읽는다.
  var raw = typeof PropertiesService === 'undefined' ? '' :
    villageScriptProperties_().getProperty('SALES_CATALOG_ALIASES_V1');
  if (!raw) return aliases;
  var configured;
  try { configured = JSON.parse(raw); } catch (error) { throw new Error('세트마스터 판매상품 별칭 설정 형식 오류'); }
  if (!Array.isArray(configured) || configured.some(function(entry) {
    return !entry || typeof entry.alias !== 'string' || !entry.alias.trim() ||
      typeof entry.canonicalName !== 'string' || !entry.canonicalName.trim() ||
      /[\r\n]/.test(entry.alias + entry.canonicalName);
  })) throw new Error('세트마스터 판매상품 별칭 설정 형식 오류');
  // Version 831 consumes a snapshot of these rows from the legacy property.
  // Once the review sheet is readable, its edits and retirements take priority.
  if (typeof reviewedSalesAliasRows_ !== 'undefined' && Array.isArray(reviewedSalesAliasRows_)) {
    configured = configured.filter(function(entry) { return entry.source !== 'reviewed_sales_sheet'; });
  }
  return aliases.concat(configured);
}

function resolveSetMasterProduct_(name, lookup, salesAliases) {
  name = String(name || '').trim();
  var items = lookup.items || {};
  if (Object.prototype.hasOwnProperty.call(items, name)) return { canonicalName: name, candidates: [name], match: 'exact' };
  var key = setMasterProductKey_(name);
  if (!key) return { canonicalName: '', candidates: [], match: 'unknown' };
  var candidates = Object.keys(items).filter(function(item) { return setMasterProductKey_(item) === key; });
  var staleAlias = false;
  (salesAliases || getSetMasterProductAliases_()).forEach(function(entry) {
    if (setMasterProductKey_(entry.alias) !== key) return;
    // 대상 상품이 사라지면 다른 유사 이름으로 재연결하지 않는다.
    if (!Object.prototype.hasOwnProperty.call(items, entry.canonicalName)) { staleAlias = true; return; }
    if (candidates.indexOf(entry.canonicalName) < 0) candidates.push(entry.canonicalName);
  });
  // A requested mount qualifies a camera package. Keep the full source name
  // on the reservation and use the verified package only to expand its parts.
  if (!candidates.length && !staleAlias) {
    var option = /(?:\(\s*(?:(?:ND\s*없는\s*)?일반\s+)?(?:PL|LPL|EF|RF|E)(?:\s*마운트)?\s*\)|(?:^|\s)(?:LPL|PL|EF|RF|E)(?:\s*마운트)?(?=\s|$))/ig;
    var qualifiers = name.match(option) || [];
    if (qualifiers.length === 1) {
      var baseKey = setMasterProductKey_(name.replace(option, ' '));
      if (/(?:풀세트|바디세트|베이직세트)$/.test(baseKey)) {
        var names = Object.keys(items);
        var baseNames = names.filter(function(item) { return setMasterProductKey_(item) === baseKey; });
        var hasMountVariants = names.some(function(item) {
          return setMasterProductKey_(item) !== baseKey && setMasterProductKey_(item.replace(option, ' ')) === baseKey;
        });
        if (baseNames.length === 1 && !hasMountVariants && (lookup.components || {})[baseNames[0]] &&
            lookup.components[baseNames[0]].some(function(row) { return /바디|카메라|\bbody\b/i.test(row.name); })) {
          return {canonicalName: baseNames[0], candidates: baseNames, match: 'qualified_camera_set',
            requestedOption: qualifiers[0].replace(/[()]/g, '').trim()};
        }
      }
    }
  }
  return { canonicalName: !staleAlias && candidates.length === 1 ? candidates[0] : '',
    candidates: candidates, match: staleAlias ? 'stale_alias' : candidates.length === 1 ? 'alias' : candidates.length ? 'ambiguous' : 'unknown' };
}

function resolveSetMasterComponents_(name, lookup) {
  var product = resolveSetMasterProduct_(name, lookup);
  var components = ((lookup.components || {})[product.canonicalName] || []).slice();
  // 판매 별칭이 실물 별칭이라는 보장은 없다. 정식 상품 자체가 실물 본체이면
  // 원문 헤더 아래 본체를 명시해 가용검사와 이후 재고 점유에서 빠지지 않게 한다.
  if (components.length && product.canonicalName !== String(name || '').trim() &&
      typeof inventoryIdentityCatalog_ === 'function') {
    var identity = inventoryIdentityCatalog_(), main = identity.resolve(product.canonicalName).item;
    if (main && !components.some(function(c) { return identity.resolve(c.name).item?.id === main.id; }))
      components.push({ name: main.name, qty: 1, alt: '' });
  }
  return components;
}

// 2026-10-19 운영자 확인: 조명 카테고리에는 스탠드/그리드도 있으므로
// 실제 발광 조명기의 정식 판매상품만 동반 무료의 근거로 사용한다.
function rentalLightingFixtureNames_() {
  return ['어퓨쳐 600X', '아마란 300C', '시네로이드 CFL-800', '아마란 F22C',
    '어퓨쳐 600C', '어퓨쳐 MC4 KIT', '파보튜브 6C', '아마란 F21C',
    '어퓨쳐 B7C 8KIT', '어퓨쳐 600D', '난룩스 이보크 1200B', '아마란 PT4C 2KIT',
    '어퓨쳐 노바 P300C', '아마란 PT4C 4KIT', '어퓨쳐 300X', '어퓨쳐 스톰 80C',
    '어퓨쳐 LS 60X', 'NANLUX Evoke 1200B', '어퓨쳐 B7C 1구', '어퓨쳐 MC4 트래블 KIT',
    '파보튜브 II 30X', '파보튜브 II 30XR', '아마란 PT4C', '파보튜브 II 6C', '스톰 700X'];
}

function rentalAccessoryKind_(name, lookup) {
  var resolved = resolveSetMasterProduct_(name, lookup).canonicalName;
  var key = setMasterProductKey_(resolved || name);
  if (key === '릴선' || key === '릴선-1ea') return 'extension';
  if (key === '샌드백') return 'sandbag';
  if (key === '웨건') return 'wagon';
  if (/^(?:sd카드128gb|bp배터리세트|970배터리\(전체\))$/.test(key)) return 'restricted';
  // 충전기/어댑터/더미는 배터리 자체와 구분한다. 세트 구성품은 이 가격함수를 호출하지 않는다.
  if (!/충전|charger|더미|dummy|어댑터|adapter|리더|reader/.test(key) &&
      (/배터리$|battery$/.test(key) || /^(?:np-f(?:z)?|bp-u)\d+/.test(key) ||
       /^(?:소니|sony|avpro)?(?:cf-?[ab]?|cfast|cfexpress|sdxc|sdhc)\d/.test(key) || /메모리(?:카드)?$/.test(key))) return 'restricted';
  return '';
}

function resolveRentalAccessoryPrice_(name, lookup, context) {
  var kind = rentalAccessoryKind_(name, lookup);
  if (!kind) return null;
  if (!context || !Array.isArray(context.names)) throw new Error('대여 정책 확인 필요: ' + name + ' — 동반 장비와 수량을 확인하세요');
  var fixtureNames = rentalLightingFixtureNames_();
  var canonicalNames = context.names.map(function(item) { return resolveSetMasterProduct_(item, lookup).canonicalName; }).filter(Boolean);
  if (kind === 'restricted') {
    var hasOtherRental = context.names.some(function(item) {
      return !!resolveSetMasterProduct_(item, lookup).canonicalName && !rentalAccessoryKind_(item, lookup);
    });
    if (!hasOtherRental) {
      var restricted = new Error('개별 대여 불가: ' + name + ' — 배터리·메모리는 단독 대여하지 않습니다');
      restricted.code = 'RENTAL_POLICY_RESTRICTED';
      throw restricted;
    }
  }
  // 현장 직원이 이미 선택한 정산 방식을 자동 무료 정책으로 덮어쓰거나 재확인하지 않는다.
  // 유상은 정본 G열 검증을 계속 거치며, 배터리·메모리 단독 대여 금지는 위에서 확인한다.
  var settlement = String(context.settlementStatus || '').trim().toLowerCase();
  if (settlement === '무상' || settlement === 'free') return 0;
  if (settlement === '유상' || settlement === 'paid' || kind === 'restricted') return null;
  if (kind === 'wagon' && lookup.prices['웨건'] === 0 && !(lookup.priceErrors && lookup.priceErrors['웨건'])) return 0;
  if (kind === 'wagon') throw new Error('대여 정책 확인 필요: 웨건 — 유상 장비 대여 5만원 기준의 기간·할인 적용을 확인하세요');
  var canonical = resolveSetMasterProduct_(name, lookup).canonicalName;
  if (!canonical) throw new Error('세트마스터 정식 상품 확인 필요: ' + name);
  if (canonicalNames.some(function(item) { return fixtureNames.indexOf(item) >= 0; })) return 0;
  if (kind === 'sandbag') throw new Error('대여 정책 확인 필요: 샌드백 단독 대여는 2개 묶음이며 수량별 청구 확인이 필요합니다');
  // 별도 릴선의 가격은 이 함수 아래의 정본 G열 검증에서 읽는다.
  return null;
}

// 직원 확정은 예약 수요 승인이다. 가격 미확정을 예약 거절이나 무료로 바꾸지 않는다.
function resolveStaffApprovedRegistrationPrice_(name, lookup, staffApproved, rentalContext) {
  try {
    return { unitPrice: requireSetMasterPrice_(name, lookup, rentalContext), pricingPending: false,
      canonicalName: resolveSetMasterProduct_(name, lookup).canonicalName };
  } catch (error) {
    if (staffApproved !== true || error.code === 'RENTAL_POLICY_RESTRICTED') throw error;
    return { unitPrice: '', pricingPending: true, warning: {
      kind: 'pricing_pending', equipment: String(name || '').trim(),
      message: '[단가확인필요] ' + error.message
    } };
  }
}

function hasPendingSchedulePrice_(row) {
  return /^\[단가확인필요\]/m.test(String(row && row[10] || '')) &&
    (row[11] === '' || row[11] === null || row[11] === undefined);
}

function buildDashboardEquipmentMeta_(equipSheet) {
  var result = getDashboardCachedJson_("dashboardEquipmentMeta_v3", 120, function() {
    var meta = { equipment: {}, categories: {} };
    if (!equipSheet || equipSheet.getLastRow() < 2) return meta;

    var data = equipSheet.getRange(2, 1, equipSheet.getLastRow() - 1, 12).getValues();
    data.forEach(function(row) {
      var category = String(row[2] || "").trim();
      var name = String(row[3] || "").trim();
      if (category) meta.categories[category] = true;
      if (name) meta.equipment[name] = { total: Number(row[4]) || 0, maintenance: Number(row[7]) || 0, category: category, 단가: row[11] || 0 };
    });
    return meta;
  });
  return typeof inventoryIdentityMeta_ === 'function' ? inventoryIdentityMeta_(result, equipSheet) : result;
}

function findDashboardRowsByValue_(sheet, column, lastRow, value) {
  value = String(value || "").trim();
  if (!sheet || lastRow < 2 || !value) return [];
  var matches = sheet.getRange(2, column, lastRow - 1, 1)
    .createTextFinder(value)
    .matchEntireCell(true)
    .findAll();
  var rows = matches.map(function(range) { return range.getRow(); });
  rows.sort(function(a, b) { return a - b; });
  return rows;
}

function readDashboardScheduleRows_(sheet, rowNums, colCount) {
  if (!rowNums || rowNums.length === 0) return [];
  colCount = colCount || 10;
  var rows = [];
  var start = rowNums[0];
  var prev = rowNums[0];

  function flushRange_(from, to) {
    var values = sheet.getRange(from, 1, to - from + 1, colCount).getValues();
    values.forEach(function(row) { rows.push(row); });
  }

  for (var i = 1; i < rowNums.length; i++) {
    if (rowNums[i] === prev + 1) {
      prev = rowNums[i];
      continue;
    }
    flushRange_(start, prev);
    start = rowNums[i];
    prev = rowNums[i];
  }
  flushRange_(start, prev);
  return rows;
}

function readDashboardScheduleRowsDisplay_(sheet, rowNums, colCount) {
  if (!rowNums || rowNums.length === 0) return [];
  colCount = colCount || 12;
  var rows = [];
  var start = rowNums[0];
  var prev = rowNums[0];

  function flushRange_(from, to) {
    var values = sheet.getRange(from, 1, to - from + 1, colCount).getDisplayValues();
    values.forEach(function(row) { rows.push(row); });
  }

  for (var i = 1; i < rowNums.length; i++) {
    if (rowNums[i] === prev + 1) {
      prev = rowNums[i];
      continue;
    }
    flushRange_(start, prev);
    start = rowNums[i];
    prev = rowNums[i];
  }
  flushRange_(start, prev);
  return rows;
}

function getDashboardAvailabilityScheduleData_(sheet, lastRow, equipmentNames) {
  if (!sheet || lastRow < 2 || !equipmentNames || equipmentNames.length === 0) return [];
  var target = {};
  (equipmentNames || []).forEach(function(name) {
    var key = String(name || "").trim();
    if (key) target[key] = true;
  });
  var names = typeof inventorySupplyRelatedNames_ === "function" ? inventorySupplyRelatedNames_(Object.keys(target)) : Object.keys(target);
  if(typeof inventoryIdentityName_==='function')names=Array.from(new Set(names.map(function(name){return inventoryIdentityName_(name);})));
  if (names.length === 0) return [];

  var scheduleMap = getDashboardAvailabilityScheduleMap_(sheet, lastRow);
  var data = [];
  var mapNames=typeof inventoryIdentityMatchesAny_==='function'?Object.keys(scheduleMap).filter(function(name){return inventoryIdentityMatchesAny_(name,names);}):names;
  mapNames.forEach(function(name) {
    (scheduleMap[name] || []).forEach(function(row) {
      var entry={
        equipment: name,
        qty: row[0] || 1,
        startDT: new Date(row[1]),
        endDT: new Date(row[2]),
        status: row[3] || '',
        supplyError: row[4] || ''
      };
      if(row[5])entry.identityCandidates=row[5];
      data.push(entry);
    });
  });
  return data;
}

function getDashboardAvailabilityScheduleMap_(sheet, lastRow) {
  var cache = CacheService.getScriptCache();
  var cacheKey = "dashboard_availability_schedule_map_v3_" + getTimelineCacheVersion_() + "_" + lastRow+
    (typeof inventoryIdentityVersion_==='function'?'_'+inventoryIdentityVersion_():'');
  var cached = getDashboardCacheJson_(cache, cacheKey);
  if (cached) return cached;

  var map = {};
  var rows = sheet.getRange(2, 1, lastRow - 1, 11).getValues();
  buildDashboardScheduleData_(rows).forEach(function(row) {
    if (!map[row.equipment]) map[row.equipment] = [];
    var packed=[row.qty,row.startDT.getTime(),row.endDT.getTime(),row.status,row.supplyError || ''];
    if(row.identityCandidates)packed.push(row.identityCandidates);
    map[row.equipment].push(packed);
  });
  putDashboardCacheJson_(cache, cacheKey, map, 300);
  return map;
}

function findDashboardScheduleRowsForEquipments_(sheet, lastRow, equipmentNames) {
  if (!sheet || lastRow < 2 || !equipmentNames || equipmentNames.length === 0) return [];
  var target = {};
  var targetNames = [];
  (equipmentNames || []).forEach(function(name) {
    var key = String(name || "").trim();
    if (key && !target[key]) {
      target[key] = true;
      targetNames.push(key);
    }
  });
  if (targetNames.length === 0) return [];

  if (typeof inventorySupplyRelatedNames_ === "function") {
    targetNames = inventorySupplyRelatedNames_(targetNames);
    targetNames.forEach(function(name) { target[name] = true; });
  }
  if (typeof inventoryIdentityRelatedNames_ === 'function') {
    targetNames = inventoryIdentityRelatedNames_(targetNames);
    targetNames.forEach(function(name) { target[name] = true; });
  }
  targetNames.sort();
  var cache = CacheService.getScriptCache();
  var rowsCacheKey = getDashboardAvailabilityRowsCacheKey_(lastRow, targetNames);
  var rowsToRead = getDashboardCacheJson_(cache, rowsCacheKey);
  if (!rowsToRead) {
    rowsToRead = [];
    var rowIndex = getDashboardAvailabilityRowIndex_(sheet, lastRow);
    var indexNames=typeof inventoryIdentityMatchesAny_==='function'?Object.keys(rowIndex).filter(function(key){return inventoryIdentityMatchesAny_(key,targetNames);}):targetNames;
    indexNames.forEach(function(key) {
      rowsToRead = rowsToRead.concat(rowIndex[key] || []);
    });
    putDashboardCacheJson_(cache, rowsCacheKey, rowsToRead, 300);
  }
  if (rowsToRead.length === 0) return [];
  rowsToRead.sort(function(a, b) { return a - b; });
  var seenRows = {};
  rowsToRead = rowsToRead.filter(function(rowNum) {
    if (seenRows[rowNum]) return false;
    seenRows[rowNum] = true;
    return true;
  });
  return readDashboardScheduleRows_(sheet, rowsToRead, 11).filter(function(row) {
    return typeof inventoryIdentityMatchesAny_==='function'?inventoryIdentityMatchesAny_(row[3],targetNames):!!target[String(row[3] || "").trim()];
  });
}

function getDashboardAvailabilityRowsCacheKey_(lastRow, targetNames) {
  var raw = getTimelineCacheVersion_() + "|" + lastRow + "|" + (targetNames || []).join("|");
  var digest = Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, raw))
    .replace(/=+$/g, "");
  return "dashboard_availability_rows_v1_" + digest;
}

function getDashboardAvailabilityRowIndex_(sheet, lastRow) {
  var cache = CacheService.getScriptCache();
  var cacheKey = "dashboard_availability_row_index_v1_" + getTimelineCacheVersion_() + "_" + lastRow;
  var cached = getDashboardCacheJson_(cache, cacheKey);
  if (cached) return cached;

  var index = {};
  var names = sheet.getRange(2, 4, lastRow - 1, 1).getValues();
  names.forEach(function(row, idx) {
    var name = String(row[0] || "").trim();
    if (!name) return;
    if (!index[name]) index[name] = [];
    index[name].push(idx + 2);
  });
  putDashboardCacheJson_(cache, cacheKey, index, 300);
  return index;
}

function buildDashboardScheduleData_(scheduleRows, equipmentNames) {
  var names = typeof inventorySupplyRelatedNames_ === 'function' ? inventorySupplyRelatedNames_(equipmentNames) : equipmentNames;
  var physical=[], sources=[];
  (scheduleRows || []).forEach(function(row) {
    var entry={equipment:String(row[3] || '').trim(),qty:Number(row[4]) || 1,
      schedID:row[0],contractID:row[1],setName:row[2] || '',
      startDT:parseDT(row[5],row[6]),endDT:parseDT(row[7],row[8]),status:row[9],note:row[10] || ''};
    if(!entry.equipment || !entry.startDT || !entry.endDT)return;
    sources.push(entry);
    var parts=typeof inventorySupplyAvailabilityRows_==='function'?inventorySupplyAvailabilityRows_(entry):[entry];
    physical=physical.concat(parts);
  });
  if(typeof inventoryIdentityRows_==='function') {
    var identity=inventoryIdentityCatalog_();
    physical=inventoryIdentityRows_(physical,identity,sources);
    if(names)names=names.map(function(name){return inventoryIdentityName_(name,identity);});
  }
  return physical.filter(function(part){return ['반납완료','취소','제외'].indexOf(part.status)<0 && (!names || !names.length || names.indexOf(part.equipment)>=0 || (part.identityCandidates || []).some(function(name){return names.indexOf(name)>=0;}));});
}

function mergeAvailabilityItems_(items) {
  var merged = {};
  var order = [];
  (items || []).forEach(function(item) {
    var name = String(item.name || "").trim();
    if (!name) return;
    var qty = Number(item.qty) || 1;
    if (!merged[name]) {
      merged[name] = { name: name, qty: qty };
      order.push(name);
    } else {
      merged[name].qty += qty;
    }
  });
  return order.map(function(name) { return merged[name]; });
}

function checkAvailabilityForAddCached_(itemsToAdd, startDT, endDT, equipMeta, scheduleData) {
  if (typeof inventorySupplyPlan_ === "function") return inventorySupplyPlan_(itemsToAdd, startDT, endDT, equipMeta, scheduleData);
  var conflicts = [];
  var warnings = [];
  var equipMap = (equipMeta && equipMeta.equipment) || {};
  var categoryMap = (equipMeta && equipMeta.categories) || {};
  (itemsToAdd || []).forEach(function(item) {
    var equipName = String(item.name || "").trim();
    var reqQty = Number(item.qty) || 1;
    var equipInfo = equipMap[equipName];
    if (!equipInfo) {
      if (categoryMap[equipName]) {
        conflicts.push({ equipment: equipName, message: equipName + " 모델 선택 필요" });
      } else {
        warnings.push({ equipment: equipName, message: equipName + " 미등록, 가용확인 제외" });
      }
      return;
    }

    var overlaps = scheduleData.filter(function(s) {
      return (typeof inventoryIdentitySame_==='function'?inventoryIdentitySame_(s.equipment,equipName):s.equipment === equipName) &&
        s.status !== "반납완료" &&
        s.status !== "취소" &&
        s.startDT < endDT &&
        s.endDT > startDT;
    });
    var points = [startDT.getTime()];
    overlaps.forEach(function(s) {
      if (s.startDT >= startDT && s.startDT < endDT) points.push(s.startDT.getTime());
      if (s.endDT > startDT && s.endDT < endDT) points.push(s.endDT.getTime());
    });

    var seen = {};
    points = points.filter(function(point) {
      if (seen[point]) return false;
      seen[point] = true;
      return true;
    });

    var maxConcurrent = 0;
    points.forEach(function(point) {
      var concurrent = 0;
      overlaps.forEach(function(s) {
        if (s.startDT.getTime() <= point && s.endDT.getTime() > point) {
          concurrent += Number(s.qty) || 1;
        }
      });
      if (concurrent > maxConcurrent) maxConcurrent = concurrent;
    });

    var available = (Number(equipInfo.total) || 0) - maxConcurrent;
    if (available < reqQty) {
      conflicts.push({
        equipment: equipName,
        total: Number(equipInfo.total) || 0,
        available: available,
        requested: reqQty,
        message: equipName + " 가용 " + available + "/" + reqQty
      });
    }
  });
  return { ok: conflicts.length === 0, conflicts: conflicts, warnings: warnings };
}

function applyDashboardAddRowFormats_(sched, tid, insertRow, rowCount, sourceRow, hadFollowingRow) {
  sched.getRange(insertRow, 6, rowCount, 1).setNumberFormat("yyyy-MM-dd");
  sched.getRange(insertRow, 7, rowCount, 1).setNumberFormat("@");
  sched.getRange(insertRow, 8, rowCount, 1).setNumberFormat("yyyy-MM-dd");
  sched.getRange(insertRow, 9, rowCount, 1).setNumberFormat("@");

  var lastCol = sched.getLastColumn() || 13;
  if (sourceRow) {
    try {
      var sourceBgs = sched.getRange(sourceRow, 1, 1, lastCol).getBackgrounds()[0];
      var bgs = [];
      for (var i = 0; i < rowCount; i++) bgs.push(sourceBgs.slice());
      sched.getRange(insertRow, 1, rowCount, lastCol).setBackgrounds(bgs);
    } catch (e) {}
  } else if (typeof _inheritGroupBackground !== "undefined") {
    try {
      var inheritRows = [];
      for (var ri = 0; ri < rowCount; ri++) inheritRows.push(insertRow + ri);
      _inheritGroupBackground(sched, tid, inheritRows);
    } catch (e2) {}
  }

  if (hadFollowingRow) {
    try {
      sched.getRange(insertRow, 1, rowCount, lastCol)
        .setBorder(null, null, false, null, null, false);
      sched.getRange(insertRow - 1, 1, 1, lastCol)
        .setBorder(null, null, false, null, null, null);
      sched.getRange(insertRow + rowCount - 1, 1, 1, lastCol)
        .setBorder(null, null, true, null, null, null, "#999999", SpreadsheetApp.BorderStyle.SOLID);
    } catch (e3) {}
  }
}

function dashboardAddedItemsFromRows_(rows) {
  rows = rows || [];
  var setNamesWithComponents = {};
  rows.forEach(function(row) {
    var setName = String((row && row[2]) || "").trim();
    var name = String((row && row[3]) || "").trim();
    if (setName && name && setName !== name) setNamesWithComponents[setName] = true;
  });

  return rows.map(function(row) {
    var setName = String((row && row[2]) || "").trim();
    var name = String((row && row[3]) || "").trim();
    var isHeader = !setName || setName === name;
    var qty = Number((row && row[4]) || 1) || 1;
    return {
      scheduleId: String((row && row[0]) || "").trim(),
      name: name,
      qty: qty,
      quantity: qty,
      unitPrice: Number((row && row[11]) || 0) || 0,
      setName: setName,
      isHeader: isHeader,
      isSet: isHeader && !!setNamesWithComponents[name || setName],
      isComponent: !!setName && !isHeader,
      supplyNote: String((row && row[10]) || ''),
      checkedCheckout: false,
      checkedCheckin: false
    };
  });
}

function deleteDashboardRowsDescending_(sheet, rows) {
  if (!sheet || !rows || rows.length === 0) return;
  rows = rows.slice().sort(function(a, b) { return b - a; });
  var top = rows[0];
  var bottom = rows[0];

  function flush_() {
    sheet.deleteRows(bottom, top - bottom + 1);
  }

  for (var i = 1; i < rows.length; i++) {
    var row = rows[i];
    if (row === bottom - 1) {
      bottom = row;
      continue;
    }
    flush_();
    top = row;
    bottom = row;
  }
  flush_();
}

/**
 * 완료된 거래의 레거시 중복 행을 안전하게 정리하기 위한 검증 계획.
 * keep/remove 두 행의 B:M 값이 모두 같고, 더 늦은 suffix/행만 remove일 때만 허용한다.
 * 일반 품목 삭제와 달리 반출·반납 완료 증거는 다시 열지 않는다.
 */
function buildDashboardDuplicateRepairPlan_(tid, pairs, scheduleRows) {
  tid = String(tid || '').trim();
  if (!/^\d{6}-\d{3}$/.test(tid)) return { ok: false, error: '올바른 거래ID 필요' };
  if (typeof pairs === 'string') {
    try { pairs = JSON.parse(pairs); } catch (parseErr) { return { ok: false, error: 'pairs JSON 형식 오류' }; }
  }
  if (!Array.isArray(pairs) || !pairs.length || pairs.length > 30) {
    return { ok: false, error: 'keepId/removeId 쌍 1~30개 필요' };
  }

  var rowsById = {};
  (scheduleRows || []).forEach(function(row, index) {
    var scheduleId = String((row && row[0]) || '').trim();
    if (!scheduleId || String((row && row[1]) || '').trim() !== tid) return;
    rowsById[scheduleId] = { row: row, sheetRow: index + 2 };
  });

  var used = {};
  var planned = [];
  for (var i = 0; i < pairs.length; i++) {
    var keepId = String((pairs[i] && pairs[i].keepId) || '').trim();
    var removeId = String((pairs[i] && pairs[i].removeId) || '').trim();
    var idPattern = new RegExp('^' + tid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d+)$');
    var keepMatch = keepId.match(idPattern);
    var removeMatch = removeId.match(idPattern);
    if (!keepMatch || !removeMatch || keepId === removeId) {
      return { ok: false, error: '거래ID에 속한 서로 다른 keepId/removeId가 필요합니다' };
    }
    if (used[keepId] || used[removeId]) return { ok: false, error: '중복 지정된 스케줄ID가 있습니다' };
    used[keepId] = true;
    used[removeId] = true;
    if (Number(removeMatch[1]) <= Number(keepMatch[1])) {
      return { ok: false, error: 'removeId는 keepId보다 나중 suffix여야 합니다: ' + removeId };
    }

    var keep = rowsById[keepId];
    var remove = rowsById[removeId];
    if (!keep || !remove) return { ok: false, error: '원본 시트에서 keep/remove 행을 모두 찾지 못했습니다' };
    if (remove.sheetRow <= keep.sheetRow) return { ok: false, error: 'remove 행은 keep 행보다 뒤에 있어야 합니다' };

    var keepFingerprint = JSON.stringify((keep.row || []).slice(1, 13).map(function(v) { return String(v == null ? '' : v).trim(); }));
    var removeFingerprint = JSON.stringify((remove.row || []).slice(1, 13).map(function(v) { return String(v == null ? '' : v).trim(); }));
    if (keepFingerprint !== removeFingerprint) {
      return { ok: false, error: '행 내용이 완전히 같지 않아 삭제를 차단했습니다: ' + removeId };
    }
    planned.push({
      keepId: keepId,
      removeId: removeId,
      keepRow: keep.sheetRow,
      removeRow: remove.sheetRow,
      name: String(remove.row[3] || '').trim(),
      setName: String(remove.row[2] || '').trim(),
      qty: Number(remove.row[4]) || 1
    });
  }

  return {
    ok: true,
    tradeId: tid,
    pairs: planned,
    removeIds: planned.map(function(row) { return row.removeId; }),
    removeRows: planned.map(function(row) { return row.removeRow; })
  };
}

/**
 * 정확히 검증된 레거시 중복 행만 원본 스케줄상세에서 제거한다.
 * 기본값은 dry-run. 반출/반납 완료와 계약 상태는 보존하고 제거 ID의 낡은 체크 속성만 지운다.
 */
function repairDashboardDuplicateScheduleRows(tid, pairs, options) {
  options = options || {};
  var execute = options.dryRun === false || options.dryRun === 0 || options.dryRun === '0' || options.dryRun === 'false';
  var lock = null;
  if (execute) {
    lock = LockService.getScriptLock();
    try {
      if (!lock.tryLock(1000)) return { error: '다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true };
    } catch (lockErr) {
      return { error: '다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true };
    }
  }
  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName('스케줄상세');
    if (!sheet || sheet.getLastRow() < 2) return { error: '스케줄상세 비어있음' };
    var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 13).getDisplayValues();
    var plan = buildDashboardDuplicateRepairPlan_(tid, pairs, rows);
    if (!plan.ok) return { error: plan.error, dryRun: !execute };
    if (!execute) {
      return {
        success: true,
        dryRun: true,
        tradeId: plan.tradeId,
        removeIds: plan.removeIds,
        pairs: plan.pairs,
        preservedCompletion: true
      };
    }

    deleteDashboardRowsDescending_(sheet, plan.removeRows);
    var props = villageScriptProperties_();
    plan.removeIds.forEach(function(scheduleId) {
      props.deleteProperty('itemCheck_' + scheduleId + '_checkout');
      props.deleteProperty('itemCheck_' + scheduleId + '_checkin');
      props.deleteProperty('itemCheckQty_' + scheduleId + '_checkin');
      props.deleteProperty('itemCheckProof_' + scheduleId + '_checkin');
    });
    try { supaMarkTradeDirty_(tid); } catch (dirtyErr) {}
    try { invalidateDashboardCacheForTrade_(tid); } catch (cacheErr) {}
    try { invalidateTimelineCache(); } catch (timelineErr) {}
    try { scheduleContractRegen(tid); } catch (regenErr) {}
    return {
      success: true,
      dryRun: false,
      tradeId: plan.tradeId,
      removedRows: plan.removeRows.length,
      removedScheduleIds: plan.removeIds,
      preservedCompletion: true
    };
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseErr) {}
  }
}

function markDashboardCheckoutBaselineStarted_(tid) {
  tid = String(tid || '').trim();
  if (!tid) return { error: '거래ID 없음' };
  villageScriptProperties_().setProperty('checkoutBaselineStarted_' + tid, '1');
  try { CacheService.getScriptCache().remove('dashStarted_' + tid); } catch (cacheErr) {}
  return { success: true, tradeId: tid };
}

function clearDashboardCheckoutBaselineStarted_(tid) {
  tid = String(tid || '').trim();
  if (!tid) return;
  villageScriptProperties_().deleteProperty('checkoutBaselineStarted_' + tid);
  try { CacheService.getScriptCache().remove('dashStarted_' + tid); } catch (cacheErr) {}
}

/** 기존 taken_qty 기준선 거래를 한 번 백필한다. 허용된 거래ID 표식 외에는 쓰지 않는다. */
function backfillDashboardCheckoutBaselineMarkers(tradeIds) {
  if (typeof tradeIds === 'string') {
    try { tradeIds = JSON.parse(tradeIds); } catch (e) { tradeIds = [tradeIds]; }
  }
  if (!Array.isArray(tradeIds)) return { error: 'tradeIds 배열 필수' };
  var values = {};
  var accepted = [];
  var seen = {};
  for (var i = 0; i < tradeIds.length; i++) {
    var tid = String(tradeIds[i] || '').trim();
    if (!/^\d{6}-\d{3}$/.test(tid) || seen[tid]) continue;
    seen[tid] = true;
    accepted.push(tid);
    values['checkoutBaselineStarted_' + tid] = '1';
  }
  if (!accepted.length) return { success: true, count: 0, tradeIds: [] };
  villageScriptProperties_().setProperties(values, false);
  return { success: true, count: accepted.length, tradeIds: accepted };
}

/** 완전히 반납된 거래만 구조 변경을 잠근다. 반출 중 수정은 현장 운영상 허용한다. */
function isDashboardTradeCheckoutStarted_(ss, tid) {
  tid = String(tid || '').trim();
  if (!tid) return false;
  var props = villageScriptProperties_();
  if (props.getProperty('returnDone_' + tid) === '1') return true;

  // 과거 거래는 Script Property가 없을 수 있어 계약마스터의 최종 반납 상태만 폴백한다.
  var startedCache = CacheService.getScriptCache();
  var startedCacheKey = 'dashStarted_' + tid;
  var cachedStarted = startedCache.get(startedCacheKey);
  if (cachedStarted === '1') return true;
  if (cachedStarted === '0') return false;
  var startedResult = false;

  var master = ss.getSheetByName('계약마스터');
  if (master && master.getLastRow() >= 2) {
    var masterRowNums = findDashboardRowsByValue_(master, 1, master.getLastRow(), tid);
    if (masterRowNums.length) {
      var masterRow = master.getRange(masterRowNums[0], 1, 1, 10).getDisplayValues()[0];
      var contractStatus = String(masterRow[9] || '').trim();
      if (contractStatus === '반납완료') startedResult = true;
    }
  }
  try { startedCache.put(startedCacheKey, startedResult ? '1' : '0', 300); } catch (cachePutErr) {}
  return startedResult;
}

function dashboardAddEquipments(tid, entries, options) {
  tid = String(tid || "").trim();
  var rawAddEntries = Array.isArray(entries) ? entries.slice() : [];
  var addEntries = normalizeDashboardAddEntries_(entries);
  if (!tid || addEntries.length === 0) return { error: "tid와 장비명 필수" };

  options = options || {};
  var externalSupplyQty = Number(options.externalSupplyQty == null ? 0 : options.externalSupplyQty);
  if (typeof options.externalSupplyQty === 'boolean' || !Number.isInteger(externalSupplyQty) || externalSupplyQty < 0 ||
      (externalSupplyQty > 0 && (addEntries.length !== 1 || externalSupplyQty > addEntries[0].qty))) {
    return { error: '외부 지원 수량은 추가할 한 품목의 총 수량 이내 정수여야 합니다' };
  }
  var dryRun = options.dryRun === true || options.dryRun === 1 || options.dryRun === "1" || options.dryRun === "true";
  var profile = options.profile === true || options.profile === 1 || options.profile === "1" || options.profile === "true";
  var directRegenerate =
    options.directRegenerate === true ||
    options.directRegenerate === 1 ||
    options.directRegenerate === "1" ||
    options.directRegenerate === "true" ||
    options.regenerateNow === true ||
    options.regenerateNow === 1 ||
    options.regenerateNow === "1" ||
    options.regenerateNow === "true";
  // 기본값은 입력명 보존. 자동 치환은 rawNames=false를 명시한 내부 경로에서만 허용한다.
  // 세트 전개·단가는 정식 판매상품 resolver가 확인한 상품에만 적용된다.
  var rawNames = options.rawNames;
  rawNames = !(rawNames === false || rawNames === 0 || rawNames === "0" || rawNames === "false");
  var forceZeroPrice = options.forceZeroPrice === true || options.forceZeroPrice === 1 ||
    options.forceZeroPrice === "1" || options.forceZeroPrice === "true";
  var lockAlreadyHeld = options.lockAlreadyHeld === true;
  var deferContractRegeneration = options.deferContractRegeneration === true;
  var historicalCorrection = !!options.historicalCorrectionToken &&
    typeof REGISTERED_HISTORICAL_CORRECTION_TOKEN_ !== 'undefined' &&
    options.historicalCorrectionToken === REGISTERED_HISTORICAL_CORRECTION_TOKEN_ &&
    lockAlreadyHeld && deferContractRegeneration;
  if (options.historicalCorrectionToken && !historicalCorrection) {
    return { error: '반납완료 과거 정정은 등록변경 원자 작업에서만 허용됩니다.', code: 'FORBIDDEN' };
  }
  var staffApprovedDemand = !!options.staffApprovalToken &&
    typeof REGISTERED_STAFF_DEMAND_TOKEN_ !== 'undefined' &&
    options.staffApprovalToken === REGISTERED_STAFF_DEMAND_TOKEN_ &&
    lockAlreadyHeld && deferContractRegeneration;
  if (options.staffApprovalToken && !staffApprovedDemand) {
    return { error: '직원 승인 수요 반영은 검증된 등록변경 작업에서만 허용됩니다.', code: 'FORBIDDEN' };
  }
  var customSetEntries = {};
  var customSetInputError = '';
  rawAddEntries.forEach(function(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
    var customFields = ['expectedCatalogUnitPrice', 'unitPrice', 'pricingBasis', 'selectedComponents'];
    var hasCustomField = customFields.some(function(field) {
      return Object.prototype.hasOwnProperty.call(entry, field);
    });
    if (!hasCustomField) return;
    var name = String(entry.name || '').trim();
    if (!staffApprovedDemand) {
      customSetInputError = '맞춤 세트 구성·단가는 검증된 직원 승인 등록변경 작업에서만 허용됩니다.';
      return;
    }
    if (!name || customSetEntries[name] || entry.pricingBasis !== 'daily_unit_price' ||
        !Number.isSafeInteger(entry.expectedCatalogUnitPrice) || entry.expectedCatalogUnitPrice < 0 ||
        !Number.isSafeInteger(entry.unitPrice) || entry.unitPrice < 0 ||
        !Array.isArray(entry.selectedComponents) || !entry.selectedComponents.length) {
      customSetInputError = '맞춤 세트 구성·단가 입력이 올바르지 않습니다.';
      return;
    }
    customSetEntries[name] = entry;
  });
  if (customSetInputError) return { error: customSetInputError, code: 'INVALID_CUSTOM_SET' };
  var requireExactCatalog = options.requireExactCatalog === true;
  var availabilityPreflighted = options.availabilityPreflighted === true && lockAlreadyHeld &&
    (typeof inventorySupplyPlan_ !== "function" || !!options.supplyPlan);
  var excludeScheduleIds = Array.isArray(options.excludeScheduleIds)
    ? options.excludeScheduleIds.map(function(id) { return String(id || '').trim(); }).filter(Boolean)
    : [];
  var excludeScheduleIdMap = {};
  excludeScheduleIds.forEach(function(id) { excludeScheduleIdMap[id] = true; });
  var periodOverride = options.periodOverride && typeof options.periodOverride === 'object'
    ? options.periodOverride
    : null;
  var structureProjectionQueued = false;
  var contractRegenQueued = false;
  var profileStart = Date.now();
  var profileMarks = [];
  function markProfile_(step) {
    if (profile) profileMarks.push({ step: step, ms: Date.now() - profileStart });
  }
  function attachProfile_(result) {
    if (profile) {
      markProfile_('return');
      result.profile = profileMarks;
    }
    return result;
  }

  var lock = null;
  if (!dryRun && !lockAlreadyHeld) {
    lock = LockService.getScriptLock();
    try {
      if (!lock.tryLock(1000)) return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
    } catch (e) {
      return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
    }
  }

  var addProps = null;
  var addMutationId = '';
  var addFingerprint = '';
  try {
    if (!dryRun) {
      addProps = villageScriptProperties_();
      var addLeaseBlock = dashboardTradeMutationLeaseError_(addProps, tid, 'equipmentAdd', '');
      if (addLeaseBlock) return addLeaseBlock;

      // 멱등 가드: 응답 유실 뒤 같은 mutationId 재시도가 같은 장비 행을 두 번 append하지
      // 않게 한다. 지문(fingerprint) 기반 30초 dedupe는 멱등 수단이 전혀 없는 레거시
      // 호출(구버전 캐시 페이지)에만 적용한다 — mutationId가 있는 요청과 onsiteAddon
      // (자체 예약 멱등 보유)까지 지문으로 막으면, 의도한 동일 내용 재추가(같은 장비
      // 하나 더)가 품목 없는 hollow duplicate 성공으로 삼켜져 시트 행이 누락된다.
      addFingerprint = dashboardOnsiteRequestFingerprint_(tid, addEntries, {});
      addMutationId = normalizeDashboardMutationId_(options.mutationId);
      var legacyAddDedupe = !addMutationId && !options.idempotencyReservation && !lockAlreadyHeld;
      if (addMutationId) {
        var addMutation = beginDashboardMutation_(addProps, tid, addMutationId, 'addEquip', addFingerprint);
        if (addMutation.error) return attachProfile_({ error: addMutation.error });
        if (addMutation.skip) {
          return attachProfile_({ success: true, duplicate: true, tid: tid, message: '같은 추가 요청이 이미 반영되었습니다 (중복 방지)' });
        }
        if (addMutation.duplicate) {
          // 같은 mutationId가 아직 pending — 첫 실행이 어디까지 갔는지 판별할 수 없다.
          // 중복 행을 만드는 것보다 재시도 대기가 안전하다 (fail-closed).
          return attachProfile_({ error: '같은 추가 요청을 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true });
        }
      }
      if (legacyAddDedupe) {
        try {
          if (CacheService.getScriptCache().get('dashboardAddRecent_' + addFingerprint)) {
            return attachProfile_({
              success: true,
              duplicate: true,
              tid: tid,
              message: '방금 동일한 추가가 완료되었습니다 (중복 방지). 의도한 반복 추가라면 잠시 후 다시 시도하세요.'
            });
          }
        } catch (recentReadErr) {}
      }
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sched = ss.getSheetByName("스케줄상세");
    var equipSheet = ss.getSheetByName("장비마스터");
    if (!sched || sched.getLastRow() < 2) return { error: "스케줄상세 비어있음" };
    if (!equipSheet) return { error: "장비마스터 없음" };
    markProfile_('sheets');

    var nameList = rawNames ? [] : getDashboardEquipNameList_(ss);
    markProfile_('equipment_name_list');
    var resolvedMap = {};
    var resolvedOrder = [];
    addEntries.forEach(function(entry) {
      // rawNames면 nameList가 비어 있어 입력명을 그대로 사용(자유입력 보존). 세트 전개·단가는 세트마스터에서.
      var resolved = nameList.length ? fuzzyMatchEquipName(entry.name, nameList) : entry.name;
      resolved = String(resolved || "").trim();
      if (!resolved) return;
      if (!resolvedMap[resolved]) {
        resolvedMap[resolved] = { name: resolved, qty: entry.qty, inputNames: [entry.name] };
        resolvedOrder.push(resolved);
      } else {
        resolvedMap[resolved].qty += entry.qty;
        resolvedMap[resolved].inputNames.push(entry.name);
      }
    });
    addEntries = resolvedOrder.map(function(name) { return resolvedMap[name]; });
    if (addEntries.length === 0) return { error: "추가할 장비명이 없습니다" };
    markProfile_('resolve_names');

    var lastRow = sched.getLastRow();
    var tidRows = findDashboardRowsByValue_(sched, 2, lastRow, tid);
    if (tidRows.length === 0) return { error: "거래ID '" + tid + "' 못 찾음" };
    markProfile_('find_trade_rows');
    var sourceRow = tidRows[0];
    var lastTidRow = tidRows[tidRows.length - 1];
    var maxN = 0;
    var idRe = new RegExp("^" + tid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "-(\\d+)$");
    var tidIdRows = readDashboardScheduleRows_(sched, tidRows, 1);
    for (var i = 0; i < tidIdRows.length; i++) {
      var match = String(tidIdRows[i][0]).match(idRe);
      if (match) {
        var n = parseInt(match[1], 10);
        if (n > maxN) maxN = n;
      }
    }
    markProfile_('read_trade_ids');

    var sourceDisplay = sched.getRange(sourceRow, 6, 1, 8).getDisplayValues()[0];
    var 반출일 = sourceDisplay[0];
    var 반출시간 = sourceDisplay[1];
    var 반납일 = sourceDisplay[2];
    var 반납시간 = sourceDisplay[3];
    var 예약자명 = sourceDisplay[7];
    if (periodOverride) {
      var overrideStartDate = String(periodOverride.startDate || '').trim();
      var overrideStartTime = String(periodOverride.startTime || '').trim();
      var overrideEndDate = String(periodOverride.endDate || '').trim();
      var overrideEndTime = String(periodOverride.endTime || '').trim();
      if (!/^\d{4}-\d{2}-\d{2}$/.test(overrideStartDate) ||
          !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(overrideStartTime) ||
          !/^\d{4}-\d{2}-\d{2}$/.test(overrideEndDate) ||
          !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(overrideEndTime) ||
          !parseDT(overrideStartDate, overrideStartTime) || !parseDT(overrideEndDate, overrideEndTime) ||
          parseDT(overrideEndDate, overrideEndTime).getTime() <= parseDT(overrideStartDate, overrideStartTime).getTime()) {
        return { error: 'periodOverride 일시 형식이 올바르지 않습니다' };
      }
      반출일 = overrideStartDate;
      반출시간 = overrideStartTime;
      반납일 = overrideEndDate;
      반납시간 = overrideEndTime;
    }
    var startDT = parseDT(반출일, 반출시간);
    var endDT = parseDT(반납일, 반납시간);
    if (!startDT || !endDT) return { error: "거래ID의 반출/반납 일시를 읽지 못했습니다" };
    markProfile_('read_trade_dates');

    var setLookup = buildDashboardSetLookup_(ss.getSheetByName("세트마스터"));
    markProfile_('set_lookup');
    var rentalPriceContext = { names: addEntries.map(function(entry) { return entry.name; }),
      settlementStatus: options.settlementStatus || (forceZeroPrice ? '무상' : '') };
    if (addEntries.some(function(entry) { return !!rentalAccessoryKind_(entry.name, setLookup); })) {
      tidRows.forEach(function(rowNum) {
        var existing = sched.getRange(rowNum, 1, 1, 13).getDisplayValues()[0];
        if (excludeScheduleIdMap[String(existing[0] || '')] || /취소|거절|삭제/.test(String(existing[9] || '')) || !(Number(existing[4]) > 0)) return;
        var existingStart = parseDT(existing[5], existing[6]), existingEnd = parseDT(existing[7], existing[8]);
        if (existingStart && existingEnd && existingStart <= startDT && existingEnd >= endDT) rentalPriceContext.names.push(String(existing[3] || '').trim());
      });
    }
    var rowSpecs = [];
    var pricingWarnings = [];
    var availabilityItems = [];
    var externalSupplyItems = [];
    try {
    addEntries.forEach(function(entry) {
      var product = resolveSetMasterProduct_(entry.name, setLookup);
      var catalogComponents = resolveSetMasterComponents_(entry.name, setLookup).filter(function(c) {
        var name = String(c.name || "").trim();
        return name !== "" && name !== entry.name;
      });
      var components = catalogComponents;
      var priceResolution = forceZeroPrice && rentalAccessoryKind_(entry.name, setLookup) !== 'restricted' ? { unitPrice: 0, pricingPending: false }
        : resolveStaffApprovedRegistrationPrice_(entry.name, setLookup, staffApprovedDemand, rentalPriceContext);
      var price = priceResolution.unitPrice;
      if (priceResolution.pricingPending) pricingWarnings.push(priceResolution.warning);
      var customSet = customSetEntries[entry.name];
      if (customSet) {
        if (!product.canonicalName || !catalogComponents.length) {
          throw new Error('세트마스터에 없는 맞춤 세트입니다: ' + entry.name);
        }
        var catalogPrice = requireSetMasterPrice_(entry.name, setLookup);
        if (catalogPrice !== customSet.expectedCatalogUnitPrice) {
          throw new Error('세트마스터 단가가 승인 기준과 달라졌습니다: ' + entry.name);
        }
        var catalogByName = {};
        catalogComponents.forEach(function(component) {
          catalogByName[String(component.name || '').trim()] = Number(component.qty || 1) || 1;
        });
        var selectedSeen = {};
        components = customSet.selectedComponents.map(function(component) {
          var selectedName = String(component && component.name || '').trim();
          var selectedQty = Number(component && component.qty);
          if (!selectedName || selectedSeen[selectedName] || !Number.isSafeInteger(selectedQty) || selectedQty < 1 ||
              catalogByName[selectedName] !== selectedQty) {
            throw new Error('세트마스터 구성품과 일치하지 않습니다: ' + selectedName);
          }
          selectedSeen[selectedName] = true;
          return { name: selectedName, qty: selectedQty };
        });
        price = customSet.unitPrice;
      }
      rowSpecs.push({
        name: entry.name,
        qty: entry.qty,
        components: components,
        price: price,
        pricingPending: priceResolution.pricingPending,
        canonicalName: product.canonicalName,
        isSetMasterItem: !!product.canonicalName
      });
      if (entry.qty > externalSupplyQty) {
        availabilityItems = availabilityItems.concat(buildAvailabilityItems_(entry.name, entry.qty - externalSupplyQty, components));
      }
      if (externalSupplyQty > 0) {
        externalSupplyItems = externalSupplyItems.concat(buildAvailabilityItems_(entry.name, externalSupplyQty, components));
      }
    });
    } catch (priceError) {
      return attachProfile_({ error: priceError.message, code: 'INVALID_CATALOG_PRICE', noMutationPerformed: true });
    }

    var equipMeta = buildDashboardEquipmentMeta_(equipSheet);
    markProfile_('equipment_meta');
    if (requireExactCatalog && !staffApprovedDemand) {
      var unknownExactNames = addEntries.map(function(entry) { return entry.name; }).filter(function(name) {
        return !resolveSetMasterProduct_(name, setLookup).canonicalName && !(equipMeta.equipment && equipMeta.equipment[name]);
      });
      if (unknownExactNames.length) {
        return attachProfile_({
          error: '장비마스터/세트마스터에 없는 정확 장비명입니다: ' + unknownExactNames.join(', '),
          code: 'UNKNOWN_EQUIPMENT'
        });
      }
    }
    var mergedAvailabilityItems = mergeAvailabilityItems_(availabilityItems);
    var targetEquipmentNames = mergedAvailabilityItems.map(function(item) { return item.name; });
    var scheduleData = [];
    if (!availabilityPreflighted) {
      // A correction projection must not warm/read the ordinary full schedule map first.
      // On a cache miss that defeats the point of the targeted path and recreates the
      // multi-minute scan that this composite operation is intended to remove.
      if (periodOverride || excludeScheduleIds.length) {
        var projectedRows = findDashboardScheduleRowsForEquipments_(
          sched, lastRow, targetEquipmentNames
        );
        projectedRows = projectedRows.filter(function(row) {
          return !excludeScheduleIdMap[String(row[0] || '').trim()];
        });
        projectedRows.forEach(function(row) {
          if (!periodOverride || String(row[1] || '').trim() !== tid) return;
          row[5] = 반출일;
          row[6] = 반출시간;
          row[7] = 반납일;
          row[8] = 반납시간;
        });
        scheduleData = buildDashboardScheduleData_(projectedRows, targetEquipmentNames);
      } else {
        scheduleData = getDashboardAvailabilityScheduleData_(sched, lastRow, targetEquipmentNames);
      }
    }
    markProfile_('availability_schedule_rows');
    markProfile_('availability_schedule_data');
    var availability = availabilityPreflighted
      ? (options.supplyPlan || { ok: true, conflicts: [], warnings: [] })
      : checkAvailabilityForAddCached_(
          mergedAvailabilityItems,
          startDT,
          endDT,
          equipMeta,
          scheduleData
        );
    markProfile_('availability_check');
    if (externalSupplyItems.length) {
      availability.allocations = (availability.allocations || []).concat(externalSupplyItems.map(function(item) {
        return { requestedName: item.name, name: item.name, qty: item.qty, source: 'external', supplier: '직원 확인 외부 지원' };
      }));
    }
    // Staff approval accepts customer demand; it does not repair invalid supply
    // records or manufacture stock. Preserve the calculated plan and warnings.
    var invalidSupply = (availability.conflicts || []).some(function(conflict) {
      return conflict.code === 'INVALID_SUPPLY_ALLOCATION';
    });
    if (!availability.ok && (!staffApprovedDemand || invalidSupply)) {
      return attachProfile_({
        error: "가용 불가: " + availability.conflicts.map(function(c) { return c.message; }).join(", "),
        conflicts: availability.conflicts
      });
    }

    var supplyWarnings = (availability.warnings || []).slice().concat(pricingWarnings);
    if (staffApprovedDemand) {
      supplyWarnings = supplyWarnings.concat((availability.conflicts || []).map(function(conflict) {
        return Object.assign({}, conflict, { kind: 'staff_approved_supply_issue' });
      }));
    }
    var newRows = [];
    rowSpecs.forEach(function(spec) {
      var priceNote = spec.pricingPending ? "[단가확인필요]" : (spec.canonicalName && spec.canonicalName !== spec.name ? "[정식상품]" + spec.canonicalName : "");
      if (!spec.pricingPending && spec.price === 0) priceNote = "[단가확정:무상]" + (priceNote ? "\n" + priceNote : "");
      if (spec.components.length > 0) {
        maxN++;
        newRows.push([
          tid + "-" + String(maxN).padStart(2, "0"),
          tid, spec.name, spec.name, spec.qty, 반출일, 반출시간, 반납일, 반납시간,
          "대기", priceNote, spec.price, 예약자명
        ]);
        spec.components.forEach(function(component) {
          maxN++;
          newRows.push([
            tid + "-" + String(maxN).padStart(2, "0"),
            tid, spec.name, component.name, (component.qty || 1) * spec.qty, 반출일, 반출시간, 반납일, 반납시간,
            "대기", "", 0, 예약자명
          ]);
        });
      } else {
        maxN++;
        var setMasterName = spec.isSetMasterItem ? spec.name : "";
        newRows.push([
          tid + "-" + String(maxN).padStart(2, "0"),
          tid, setMasterName, spec.name, spec.qty, 반출일, 반출시간, 반납일, 반납시간,
          "대기", priceNote, spec.price, 예약자명
        ]);
      }
    });
    if (typeof inventorySupplyApplyRows_ === 'function') inventorySupplyApplyRows_(newRows, availability);
    markProfile_('build_new_rows');

    if (dryRun) {
      return attachProfile_({
        success: true,
        dryRun: true,
        availabilityChecked: true,
        supplyPlan: availability,
        addedEquipments: addEntries.length,
        addedRows: newRows.length,
        plannedItems: dashboardAddedItemsFromRows_(newRows),
        addedItems: addEntries.map(function(entry) { return { name: entry.name, qty: entry.qty, quantity: entry.qty }; }),
        requestedItems: addEntries.map(function(entry) { return { name: entry.name, qty: entry.qty, quantity: entry.qty }; }),
        equipmentNames: addEntries.map(function(entry) { return entry.name; }),
        customerName: 예약자명,
        warnings: supplyWarnings,
        conflicts: availability.conflicts || [],
        message: staffApprovedDemand ? "직원 승인 수요 확인 완료" : "가용 확인 완료"
      });
    }

    if (typeof inventorySupplyApplyRows_ === 'function') inventorySupplyApplyRows_(newRows, availability);
    var addedScheduleIds = newRows.map(function(newRow) { return String(newRow[0] || '').trim(); }).filter(Boolean);
    var addInvalidated = null;
    if (!historicalCorrection) {
      addInvalidated = invalidateDashboardReturnInspectionForTrade_(
        tid, addedScheduleIds, '스케줄 품목 추가'
      );
      if (addInvalidated && addInvalidated.error) return attachProfile_(addInvalidated);
      structureProjectionQueued = !!(addInvalidated && addInvalidated.projectionPending);
    }

    // 현장추가 멱등 요청은 실제 append 직전에 발급 ID와 행 지문을 먼저 기록한다.
    // 실행이 setValues 뒤 hard-timeout되어도 재시도가 시트 정본으로 성공을 확정할 수 있다.
    if (options.idempotencyReservation && options.idempotencyReservation.hash) {
      reserveDashboardOnsiteRowsUnderLock_(
        String(options.idempotencyReservation.hash || ''),
        tid,
        String(options.idempotencyReservation.fingerprint || ''),
        newRows
      );
    }

    var insertRow = lastTidRow + 1;
    var hadFollowingRow = insertRow <= lastRow;
    if (insertRow <= lastRow) {
      sched.insertRowsAfter(insertRow - 1, newRows.length);
    }
    sched.getRange(insertRow, 1, newRows.length, 13).setValues(newRows);
    if (!historicalCorrection) {
      scheduleDashboardStructureProjectionUnderLock_(tid, { syncStructure: true, addedScheduleIds: addedScheduleIds });
      structureProjectionQueued = true;
    }
    // append 확정 직후 멱등 마커 커밋 — 이후 재시도는 중복 성공으로 dedupe된다.
    if (addMutationId) commitDashboardMutation_(addProps, tid, addMutationId, 'addEquip');
    // 지문 tombstone은 레거시(멱등 수단 없는) 호출에만 남긴다 — onsite/mutationId 경로의
    // 의도적 동일 내용 재추가를 30초간 삼키면 안 된다.
    if (legacyAddDedupe) {
      try { CacheService.getScriptCache().put('dashboardAddRecent_' + addFingerprint, '1', 30); } catch (recentWriteErr) {}
    }
    markProfile_('write_new_rows');
    applyDashboardAddRowFormats_(sched, tid, insertRow, newRows.length, lastTidRow, hadFollowingRow);
    markProfile_('format_new_rows');
    var contractResult = null;
    var contractRegenPending = !deferContractRegeneration;
    var contractRegenError = "";
    // 계약서/Drive 작업은 항상 디바운스 워커에서 처리한다. directRegenerate 레거시 입력도
    // 카드 요청의 전역 잠금을 오래 점유하지 않도록 비동기화한다.
    if (!deferContractRegeneration) {
      scheduleContractRegenUnderLock_(tid);
      contractRegenQueued = true;
    }
    try { invalidateDashboardCache(); } catch (eCache) {}
    try { invalidateTimelineCache(); } catch (eTimeline) {}
    markProfile_('schedule_contract_regen');

    return attachProfile_({
      success: true,
      availabilityChecked: true,
      contractRegenPending: contractRegenPending,
      contractRegenerationDeferred: deferContractRegeneration,
      contractRegenError: contractRegenError,
      url: contractResult && contractResult.url ? contractResult.url : "",
      contractUrl: contractResult && contractResult.url ? contractResult.url : "",
      fileId: contractResult && contractResult.fileId ? contractResult.fileId : "",
      finalAmount: contractResult && contractResult.finalAmount ? contractResult.finalAmount : null,
      amount: contractResult && contractResult.finalAmount ? contractResult.finalAmount : null,
      addedEquipments: addEntries.length,
      addedRows: newRows.length,
      addedItems: dashboardAddedItemsFromRows_(newRows),
      requestedItems: addEntries.map(function(entry) { return { name: entry.name, qty: entry.qty, quantity: entry.qty }; }),
      equipmentNames: addEntries.map(function(entry) { return entry.name; }),
      customerName: 예약자명,
      warnings: supplyWarnings,
      conflicts: availability.conflicts || [],
      message: staffApprovedDemand ? "직원 승인 수요 추가 완료" : "가용 확인 완료 후 추가"
    });
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
    // lockAlreadyHeld 경로(현장추가)는 바깥 함수가 자기 잠금을 푼 뒤 worker를 깨운다.
    if (!lockAlreadyHeld) {
      if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
      if (contractRegenQueued) ensureContractRegenTrigger_();
    }
  }
}

var DASHBOARD_ONSITE_IDEM_PROP_ = 'slackOpsOnsiteIdempotency_v1';
var DASHBOARD_ONSITE_PENDING_TTL_MS_ = 2 * 60 * 1000;

function dashboardOnsiteRequestFingerprint_(tid, entries, options) {
  var normalized = normalizeDashboardAddEntries_(entries).map(function(entry) {
    return { name: String(entry.name || '').trim(), qty: Number(entry.qty || 0) || 1 };
  });
  var request = {
    tid: String(tid || '').trim(),
    entries: normalized,
    settlementStatus: String(options && options.settlementStatus || 'pending').trim(),
    rawNames: !(options && (options.rawNames === false || options.rawNames === 0 || options.rawNames === '0'))
  };
  // Keep legacy fingerprints unchanged when no external supply was selected.
  if (options && options.externalSupplyQty) request.externalSupplyQty = Number(options.externalSupplyQty);
  var payload = JSON.stringify(request);
  return Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, payload)
  ).replace(/=+$/g, '').slice(0, 24);
}

/** 호출자는 ScriptLock을 보유해야 한다. append 직전 확정된 ID/내용을 복구 증거로 남긴다. */
function reserveDashboardOnsiteRowsUnderLock_(idempotencyHash, tid, fingerprint, newRows) {
  if (!idempotencyHash) return;
  var props = villageScriptProperties_();
  var rows = [];
  try { rows = JSON.parse(props.getProperty(DASHBOARD_ONSITE_IDEM_PROP_) || '[]'); } catch (parseErr) {}
  if (!Array.isArray(rows)) rows = [];
  var claim = rows.filter(function(row) { return row && row.k === idempotencyHash; })[0];
  if (!claim || claim.state !== 'pending' || claim.tid !== tid || claim.f !== fingerprint) {
    throw new Error('현장추가 중복방지 예약 상태가 바뀌었습니다');
  }
  claim.scheduleIds = (newRows || []).map(function(row) { return String(row[0] || '').trim(); }).filter(Boolean);
  claim.reservedRows = (newRows || []).map(function(row) {
    var setName = String(row[2] || '').trim();
    var name = String(row[3] || '').trim();
    return {
      scheduleId: String(row[0] || '').trim(),
      setName: setName,
      name: name,
      qty: Number(row[4] || 0) || 1,
      isHeader: !setName || setName === name,
      isComponent: !!setName && setName !== name,
      supplyNote: String(row[10] || '')
    };
  });
  claim.at = Date.now();
  props.setProperty(DASHBOARD_ONSITE_IDEM_PROP_, JSON.stringify(rows.slice(-60)));
}

/** stale pending의 예약 행을 정본 시트와 대조한다. */
function inspectDashboardOnsiteReservation_(tid, reservedRows) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('스케줄상세');
  var result = { all: false, none: true, matchingRows: [], mismatch: false, items: [] };
  if (!sheet || !reservedRows || !reservedRows.length || sheet.getLastRow() < 2) return result;
  var wanted = {};
  reservedRows.forEach(function(row) { wanted[String(row.scheduleId || '').trim()] = row; });
  var values = sheet.getRange(2, 1, sheet.getLastRow() - 1, 11).getValues();
  values.forEach(function(row, index) {
    var sid = String(row[0] || '').trim();
    var expected = wanted[sid];
    if (!expected) return;
    result.none = false;
    var matches = String(row[1] || '').trim() === tid &&
      String(row[2] || '').trim() === String(expected.setName || '').trim() &&
      String(row[3] || '').trim() === String(expected.name || '').trim() &&
      (Number(row[4] || 0) || 1) === (Number(expected.qty || 0) || 1) &&
      (expected.supplyNote === undefined || String(row[10] || '') === expected.supplyNote);
    if (!matches) result.mismatch = true;
    else {
      result.matchingRows.push(index + 2);
      result.items.push(expected);
    }
  });
  result.all = !result.mismatch && result.matchingRows.length === reservedRows.length;
  return result;
}

function dashboardRecordOnsiteAddon(tid, entries, options) {
  options = options || {};
  var dryRun = options.dryRun === true || options.dryRun === 1 || options.dryRun === "1" || options.dryRun === "true";
  var idempotencyKey = String(options.idempotencyKey || '').trim();
  var idemProp = DASHBOARD_ONSITE_IDEM_PROP_;
  var idemHash = '';
  var idemRows = [];
  var idemLock = null;
  var idemClaimed = false;
  var addResult = null;
  var onsiteFingerprint = dashboardOnsiteRequestFingerprint_(tid, entries, options);
  var onsiteStructureQueued = false;
  var onsiteContractQueued = false;
  var onsiteLogAlreadyDone = false;
  var onsiteLogEvent = null;
  try {
    onsiteMutationWork: {
    if (!dryRun && idempotencyKey) {
      idemLock = LockService.getScriptLock();
      try {
        if (!idemLock.tryLock(1000)) {
          return { error: '다른 현장추가를 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
        }
      } catch (idemLockErr) {
        return { error: '다른 현장추가를 처리 중입니다. 잠시 후 다시 시도해주세요.', code: 'BUSY', retryable: true };
      }
      idemHash = Utilities.base64EncodeWebSafe(
        Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, idempotencyKey)
      ).replace(/=+$/g, '').slice(0, 24);
      idemRows = JSON.parse(villageScriptProperties_().getProperty(idemProp) || '[]');
      if (!Array.isArray(idemRows)) idemRows = [];
      var existingIdem = idemRows.filter(function(row) { return row && row.k === idemHash; })[0];
      if (existingIdem) {
        if ((existingIdem.tid && existingIdem.tid !== String(tid || '').trim()) ||
            (existingIdem.f && existingIdem.f !== onsiteFingerprint)) {
          return { error: '같은 현장추가 중복방지 키에 다른 요청 내용이 들어왔습니다.' };
        }
        if (existingIdem.state !== 'done') {
          var pendingAge = Date.now() - Number(existingIdem.at || 0);
          var reservedRows = Array.isArray(existingIdem.reservedRows) ? existingIdem.reservedRows : [];
          if (reservedRows.length) {
            var reservation = inspectDashboardOnsiteReservation_(String(tid || '').trim(), reservedRows);
            if (reservation.mismatch) {
              return { error: '현장추가 예약 ID가 다른 장비 행과 충돌했습니다. 자동 재실행을 중단합니다.' };
            }
            if (reservation.all) {
              existingIdem.scheduleIds = reservedRows.map(function(row) { return String(row.scheduleId || '').trim(); }).filter(Boolean);
              scheduleDashboardStructureProjectionUnderLock_(String(tid || '').trim(),
                { syncStructure: true, addedScheduleIds: existingIdem.scheduleIds }
              );
              scheduleContractRegenUnderLock_(String(tid || '').trim());
              onsiteStructureQueued = true;
              onsiteContractQueued = true;
              existingIdem.state = 'done';
              existingIdem.at = Date.now();
              villageScriptProperties_().setProperty(idemProp, JSON.stringify(idemRows.slice(-60)));
              addResult = {
                success: true,
                duplicate: true,
                recovered: true,
                idempotencyKey: idemHash,
                addedScheduleIds: existingIdem.scheduleIds,
                addedItems: reservation.items,
                message: '이미 반영된 현장추가를 시트에서 복구 확인함'
              };
              onsiteLogAlreadyDone = existingIdem.logged === true;
              onsiteLogEvent = existingIdem.logEvent || null;
              break onsiteMutationWork;
            }
            if (!reservation.none && pendingAge >= DASHBOARD_ONSITE_PENDING_TTL_MS_) {
              // range setValues는 원자적이지만, 비정상 부분행이 남았을 경우에도 우리가
              // 예약한 ID+내용과 정확히 일치하는 행만 되돌리고 안전하게 다시 실행한다.
              deleteDashboardRowsDescending_(
                SpreadsheetApp.getActiveSpreadsheet().getSheetByName('스케줄상세'),
                reservation.matchingRows.sort(function(a, b) { return b - a; })
              );
            } else if (!reservation.none || pendingAge < DASHBOARD_ONSITE_PENDING_TTL_MS_) {
              return {
                error: '현장추가 이전 요청의 결과를 확인 중입니다. 잠시 후 다시 시도해주세요.',
                code: 'OUTCOME_UNKNOWN',
                retryable: true,
                outcomeUnknown: true
              };
            }
          } else if (pendingAge < DASHBOARD_ONSITE_PENDING_TTL_MS_) {
            return {
              error: '현장추가 이전 요청의 결과를 확인 중입니다. 잠시 후 다시 시도해주세요.',
              code: 'OUTCOME_UNKNOWN',
              retryable: true,
              outcomeUnknown: true
            };
          }
          // 오래된 pending이고 예약행이 하나도 없으면 append 전 종료된 실행이다.
          // 정확한 partial 행을 위에서 정리한 경우도 같은 키로 새 예약을 시작한다.
          idemRows = idemRows.filter(function(row) { return !(row && row.k === idemHash); });
          existingIdem = null;
        }
        if (existingIdem) {
          addResult = {
            success: true,
            duplicate: true,
            idempotencyKey: idemHash,
            addedScheduleIds: existingIdem.scheduleIds || [],
            addedItems: existingIdem.reservedRows || existingIdem.items || [],
            message: '이미 반영된 현장추가'
          };
          onsiteLogAlreadyDone = existingIdem.logged === true;
          onsiteLogEvent = existingIdem.logEvent || null;
          break onsiteMutationWork;
        }
      }
      // append와 같은 ScriptLock 임계구역에서 먼저 claim한다. GAS 응답 유실 뒤 같은
      // 요청이 겹쳐도 두 실행이 모두 '키 없음'을 보고 순차 append할 수 없다.
      idemRows.push({
        k: idemHash,
        state: 'pending',
        at: Date.now(),
        tid: String(tid || '').trim(),
        f: onsiteFingerprint
      });
      villageScriptProperties_().setProperty(idemProp, JSON.stringify(idemRows.slice(-60)));
      idemClaimed = true;
    }
    var settlementStatus = String(options.settlementStatus || 'pending').trim();
    var isFree = settlementStatus === '무상' || settlementStatus.toLowerCase() === 'free';
    addResult = dashboardAddEquipments(tid, entries, {
      dryRun: options.dryRun,
      rawNames: options.rawNames,
      directRegenerate: options.directRegenerate || options.regenerateNow,
      forceZeroPrice: isFree,
      settlementStatus: settlementStatus,
      externalSupplyQty: options.externalSupplyQty,
      lockAlreadyHeld: !!idemLock,
      idempotencyReservation: idemHash ? { hash: idemHash, fingerprint: onsiteFingerprint } : null
    });
    if (!addResult || addResult.error) {
      if (idemClaimed) {
        idemRows = idemRows.filter(function(row) { return !(row && row.k === idemHash); });
        villageScriptProperties_().setProperty(idemProp, JSON.stringify(idemRows.slice(-60)));
      }
      return addResult;
    }
    if (addResult.dryRun) return addResult;
    onsiteStructureQueued = !!idemLock;
    onsiteContractQueued = !!idemLock;
    if (idemClaimed) {
      var completedScheduleIds = (addResult.addedItems || []).map(function(item) {
        return String(item && item.scheduleId || '').trim();
      }).filter(Boolean);
      idemRows.forEach(function(row) {
        if (row && row.k === idemHash) {
          row.state = 'done';
          row.at = Date.now();
          row.scheduleIds = completedScheduleIds;
          row.items = addResult.addedItems || [];
          if (row.logged !== true) row.logged = false;
        }
      });
      villageScriptProperties_().setProperty(idemProp, JSON.stringify(idemRows.slice(-60)));
      addResult.idempotencyKey = idemHash;
    }
    }
  } catch (idemReadErr) {
    if (addResult && addResult.success) {
      addResult.idempotencyWarning = '중복방지 완료표시 확인 필요: ' +
        String(idemReadErr && idemReadErr.message || idemReadErr);
      return addResult;
    }
    return { error: '현장추가 중복방지 처리 실패: ' + String(idemReadErr && idemReadErr.message || idemReadErr) };
  } finally {
    if (idemLock) try { idemLock.releaseLock(); } catch (idemReleaseErr) {}
    if (onsiteStructureQueued) ensureDashboardStructureProjectionTrigger_();
    if (onsiteContractQueued) ensureContractRegenTrigger_();
  }

  var settlementStatus = String(options.settlementStatus || 'pending').trim();

  if (onsiteLogAlreadyDone) {
    addResult.onsiteAddonLogged = true;
    addResult.onsiteAddonEvent = onsiteLogEvent;
    addResult.message = addResult.duplicate ? '이미 반영된 현장 추가 기록 확인됨' : '현장 추가 반출 기록 완료';
    return addResult;
  }

  var payload = {
    transactionId: String(tid || '').trim(),
    customerName: addResult.customerName || '',
    items: addResult.requestedItems || addResult.addedItems || [],
    settlementStatus: settlementStatus,
    source: 'schedule_button',
    actorName: options.actorName || '오늘 일정 웹앱',
    // 외부 백엔드도 같은 키로 upsert/dedupe할 수 있게 전달한다. GAS가 응답을 잃어
    // rows_done 상태에서 재시도해도 동일 현장추가 이벤트가 두 번 생기지 않는다.
    idempotencyKey: idemHash || idempotencyKey,
    requestHash: onsiteFingerprint
  };
  var logResult = recordOnsiteAddonBackend_(payload);
  addResult.onsiteAddonLogged = !!(logResult && (logResult.ok || logResult.success));
  addResult.onsiteAddonEvent = logResult && (logResult.event || logResult.data || null);
  if (addResult.onsiteAddonLogged && idemHash) {
    var loggedLock = LockService.getScriptLock();
    var loggedLocked = false;
    try {
      loggedLocked = loggedLock.tryLock(1500);
      if (loggedLocked) {
        var loggedProps = villageScriptProperties_();
        var loggedRows = [];
        try { loggedRows = JSON.parse(loggedProps.getProperty(idemProp) || '[]'); } catch (loggedParseErr) {}
        if (!Array.isArray(loggedRows)) loggedRows = [];
        loggedRows.forEach(function(row) {
          if (row && row.k === idemHash) {
            row.logged = true;
            row.loggedAt = Date.now();
          }
        });
        loggedProps.setProperty(idemProp, JSON.stringify(loggedRows.slice(-60)));
      }
    } finally {
      if (loggedLocked) try { loggedLock.releaseLock(); } catch (loggedReleaseErr) {}
    }
  }
  if (!addResult.onsiteAddonLogged) {
    addResult.onsiteAddonWarning = (logResult && (logResult.error || logResult.reason)) || 'onsite_addon_log_failed';
    return {
      error: '장비는 추가됐고 현장 추가 기록을 자동 재확인 중입니다: ' + addResult.onsiteAddonWarning,
      code: 'OUTCOME_UNKNOWN',
      retryable: true,
      outcomeUnknown: true,
      duplicate: !!addResult.duplicate,
      addedScheduleIds: addResult.addedScheduleIds || (addResult.addedItems || []).map(function(item) {
        return String(item && item.scheduleId || '').trim();
      }).filter(Boolean)
    };
  }
  addResult.message = '현장 추가 반출 기록 완료';
  return addResult;
}

function dashboardUpdateEquipmentQty(tid, scheduleId, qty, options) {
  tid = String(tid || "").trim();
  scheduleId = String(scheduleId || "").trim();
  var newQty = parseInt(qty, 10);
  if (!tid || !scheduleId) return { error: "tid와 scheduleId 필수" };
  if (!newQty || newQty < 1) return { error: "수량은 1 이상이어야 합니다" };

  options = options || {};
  var dryRun = options.dryRun === true || options.dryRun === 1 || options.dryRun === "1" || options.dryRun === "true";
  var structureProjectionQueued = false;
  var contractRegenQueued = false;

  var lock = null;
  if (!dryRun) {
    lock = LockService.getScriptLock();
    try {
      if (!lock.tryLock(1000)) return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
    } catch (e) {
      return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
    }
  }

  try {
    if (!dryRun) {
      var qtyLeaseBlock = dashboardTradeMutationLeaseError_(villageScriptProperties_(), tid, 'equipmentQty', '');
      if (qtyLeaseBlock) return qtyLeaseBlock;
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sched = ss.getSheetByName("스케줄상세");
    var equipSheet = ss.getSheetByName("장비마스터");
    var setSheet = ss.getSheetByName("세트마스터");
    if (!sched || sched.getLastRow() < 2) return { error: "스케줄상세 비어있음" };
    if (!equipSheet) return { error: "장비마스터 없음" };
    var lastRow = sched.getLastRow();
    var targetRows = findDashboardRowsByValue_(sched, 1, lastRow, scheduleId);
    if (targetRows.length === 0) return { error: "스케줄ID '" + scheduleId + "' 못 찾음" };

    var targetRow = targetRows[0];
    var row = sched.getRange(targetRow, 1, 1, 13).getValues()[0];
    if (String(row[1] || "").trim() !== tid) return { error: "거래ID와 스케줄ID가 일치하지 않습니다" };

    var display = sched.getRange(targetRow, 1, 1, 13).getDisplayValues()[0];
    var setName = String(row[2] || "").trim();
    var equipName = String(row[3] || "").trim();
    var oldQty = Number(row[4]) || 1;
    if (!equipName) return { error: "장비명이 비어있습니다" };
    if (oldQty === newQty) return { success: true, unchanged: true, qty: newQty, message: "변경 없음" };

    var startDT = parseDT(display[5], display[6]);
    var endDT = parseDT(display[7], display[8]);
    if (!startDT || !endDT) return { error: "반출/반납 일시를 읽지 못했습니다" };

    var setLookup = buildDashboardSetLookup_(setSheet);
    var product = resolveSetMasterProduct_(equipName, setLookup);
    var components = resolveSetMasterComponents_(equipName, setLookup).filter(function(c) {
      var name = String(c.name || "").trim();
      return name !== "" && name !== equipName;
    });
    var isSetHeader = !!setName && setName === equipName && components.length > 0;
    var updates = [{
      row: targetRow,
      scheduleId: String(row[0] || "").trim(),
      equipment: equipName,
      oldQty: oldQty,
      newQty: newQty
    }];
    var availabilityItems = [];

    if (isSetHeader) {
      var componentBaseQty = {};
      components.forEach(function(component) {
        componentBaseQty[String(component.name || "").trim()] = Number(component.qty) || 1;
      });

      var tidRows = findDashboardRowsByValue_(sched, 2, lastRow, tid);
      tidRows.forEach(function(rowNum) {
        if (rowNum === targetRow) return;
        var r = sched.getRange(rowNum, 1, 1, 5).getValues()[0];
        var rowSetName = String(r[2] || "").trim();
        var rowEquipName = String(r[3] || "").trim();
        if (rowSetName !== equipName || rowEquipName === equipName || !rowEquipName) return;

        var currentQty = Number(r[4]) || 1;
        var baseQty = componentBaseQty[rowEquipName];
        var targetQty = baseQty ? baseQty * newQty : Math.max(1, Math.round(currentQty * newQty / oldQty));
        updates.push({
          row: rowNum,
          scheduleId: String(r[0] || "").trim(),
          equipment: rowEquipName,
          oldQty: currentQty,
          newQty: targetQty
        });
        if (targetQty > currentQty) {
          availabilityItems.push({ name: rowEquipName, qty: targetQty - currentQty });
        }
      });
      if (updates.length === 1) return { error: '정식 상품의 구성품과 기존 예약을 확인한 뒤 수량을 변경하세요',
        code: 'CATALOG_COMPONENTS_REVIEW_REQUIRED', noMutationPerformed: true };
    } else if (newQty > oldQty) {
      availabilityItems.push({ name: equipName, qty: newQty - oldQty });
    }

    var availability = { ok: true, conflicts: [], warnings: [] };
    var mergedAvailabilityItems = mergeAvailabilityItems_(availabilityItems);
    if (mergedAvailabilityItems.length > 0) {
      var targetEquipmentNames = mergedAvailabilityItems.map(function(item) { return item.name; });
      availability = checkAvailabilityForAddCached_(
        mergedAvailabilityItems,
        startDT,
        endDT,
        buildDashboardEquipmentMeta_(equipSheet),
        getDashboardAvailabilityScheduleData_(sched, lastRow, targetEquipmentNames)
      );
      if (!availability.ok) {
        return {
          error: "가용 불가: " + availability.conflicts.map(function(c) { return c.message; }).join(", "),
          conflicts: availability.conflicts
        };
      }
    }

    if(typeof inventorySupplyApplyRows_==='function') {
      var supplyDeltas=updates.map(function(u){var r=sched.getRange(u.row,1,1,13).getDisplayValues()[0];r[4]=Math.max(0,u.newQty-u.oldQty);r[10]='';return r;});
      inventorySupplyApplyRows_(supplyDeltas,availability);
      updates.forEach(function(u,i){
        var r=sched.getRange(u.row,1,1,13).getDisplayValues()[0];
        var original={equipment:r[3],qty:u.oldQty,startDT:parseDT(r[5],r[6]),endDT:parseDT(r[7],r[8]),note:r[10]};
        var existing=inventorySupplyAllocations_(original),delta=inventorySupplyAllocations_(Object.assign({},original,{qty:Math.max(0,u.newQty-u.oldQty),note:supplyDeltas[i][10]}));
        u.supplyNote=inventorySupplyNote_(r[10],Object.assign({},original,{qty:u.newQty}),existing.concat(delta));
      });
    }
    if (!dryRun) {
      var invalidated = invalidateDashboardReturnInspectionForTrade_(
        tid,
        updates.map(function(update) { return update.scheduleId; }),
        '장비 수량 변경'
      );
      if (invalidated && invalidated.error) return invalidated;
      structureProjectionQueued = !!(invalidated && invalidated.projectionPending);
      updates.forEach(function(update) {
        sched.getRange(update.row, 5).setValue(update.newQty).setNumberFormat("#,##0");
        if(update.supplyNote!==undefined)sched.getRange(update.row,11).setValue(update.supplyNote);
      });
      scheduleContractRegenUnderLock_(tid);
      contractRegenQueued = true;
      try { invalidateDashboardCache(); } catch (eCache) {}
      try { invalidateTimelineCache(); } catch (eTimeline) {}
    }

    return {
      success: true,
      dryRun: dryRun,
      contractRegenPending: !dryRun,
      scheduleId: scheduleId,
      qty: newQty,
      updatedRows: updates.length,
      updatedItems: updates.map(function(update) {
        return {
          equipment: update.equipment,
          scheduleId: update.scheduleId,
          oldQty: update.oldQty,
          newQty: update.newQty
        };
      }),
      warnings: availability.warnings || [],
      returnReopened: !dryRun && !!(invalidated && invalidated.reopened),
      contractStatus: !dryRun && invalidated ? invalidated.contractStatus || '' : '',
      message: dryRun ? "수량 수정 가능" : "수량 수정 완료"
    };
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
    if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
    if (contractRegenQueued) ensureContractRegenTrigger_();
  }
}

function dashboardUpdateEquipmentName(tid, scheduleId, equipName, options) {
  tid = String(tid || "").trim();
  scheduleId = String(scheduleId || "").trim();
  var requestedName = String(equipName || "").trim();
  if (!tid || !scheduleId) return { error: "tid와 scheduleId 필수" };
  if (!requestedName) return { error: "장비명 필수" };

  options = options || {};
  var dryRun = options.dryRun === true || options.dryRun === 1 || options.dryRun === "1" || options.dryRun === "true";
  var exactName = options.exactName === true || options.exactName === 1 || options.exactName === "1" || options.exactName === "true";
  var skipAvailability = options.skipAvailability === true || options.skipAvailability === 1 || options.skipAvailability === "1" || options.skipAvailability === "true";
  var mutationId = String(options.mutationId || options.mutation_id || '').trim();
  var previousNamesInput = options.previousNames;
  if (typeof previousNamesInput === 'string') {
    try { previousNamesInput = JSON.parse(previousNamesInput); } catch (previousNamesParseErr) {
      previousNamesInput = [previousNamesInput];
    }
  }
  if (!Array.isArray(previousNamesInput)) previousNamesInput = [];
  var previousNames = previousNamesInput.map(function(name) {
    return String(name || '').trim();
  }).filter(function(name, index, list) {
    return !!name && list.indexOf(name) === index;
  }).slice(-12);
  var structureProjectionQueued = false;
  var contractRegenQueued = false;
  var nameMutationProps = null;
  var nameMutationScope = 'equipmentName:' + scheduleId;

  var lock = null;
  if (!dryRun) {
    lock = LockService.getScriptLock();
    try {
      if (!lock.tryLock(1000)) return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
    } catch (e) {
      return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
    }
  }

  try {
    if (!dryRun) {
      var nameLeaseBlock = dashboardTradeMutationLeaseError_(villageScriptProperties_(), tid, 'equipmentName', '');
      if (nameLeaseBlock) return nameLeaseBlock;
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sched = ss.getSheetByName("스케줄상세");
    var equipSheet = ss.getSheetByName("장비마스터");
    if (!sched || sched.getLastRow() < 2) return { error: "스케줄상세 비어있음" };
    if (!equipSheet) return { error: "장비마스터 없음" };
    // 사람이 확정한 Slack 동급 대체명은 마스터에 없어도 원문 그대로 저장한다.
    var newName = exactName ? requestedName : resolveEquipmentName_(requestedName, ss);
    var lastRow = sched.getLastRow();
    var targetRows = findDashboardRowsByValue_(sched, 1, lastRow, scheduleId);
    if (targetRows.length === 0) return { error: "스케줄ID '" + scheduleId + "' 못 찾음" };

    var targetRow = targetRows[0];
    var row = sched.getRange(targetRow, 1, 1, 13).getValues()[0];
    if (String(row[1] || "").trim() !== tid) return { error: "거래ID와 스케줄ID가 일치하지 않습니다" };

    var display = sched.getRange(targetRow, 1, 1, 13).getDisplayValues()[0];
    var setName = String(row[2] || "").trim();
    var oldName = String(row[3] || "").trim();
    var qty = Number(row[4]) || 1;
    if (!oldName) return { error: "기존 장비명이 비어있습니다" };
    if (!dryRun && mutationId) {
      nameMutationProps = villageScriptProperties_();
      var nameMutation = beginDashboardMutation_(
        nameMutationProps,
        tid,
        mutationId,
        nameMutationScope,
        scheduleId + '|' + newName
      );
      if (nameMutation.error) return { error: nameMutation.error };
      if (nameMutation.skip) {
        return {
          success: true,
          duplicate: true,
          stale: nameMutation.stale === true,
          unchanged: true,
          scheduleId: scheduleId,
          equipName: oldName,
          updatedItems: [{ scheduleId: scheduleId, field: 'equipment', newName: oldName }],
          message: "이미 처리되었거나 더 최신 장비명 변경이 있습니다"
        };
      }
    }
    if (!dryRun && mutationId && previousNames.length && oldName !== newName && previousNames.indexOf(oldName) === -1) {
      if (nameMutationProps) {
        commitDashboardMutation_(nameMutationProps, tid, mutationId, nameMutationScope);
      }
      return {
        success: true,
        stale: true,
        unchanged: true,
        scheduleId: scheduleId,
        equipName: oldName,
        updatedItems: [{ scheduleId: scheduleId, field: 'equipment', newName: oldName }],
        message: "더 최신 장비명이 있어 오프라인 변경을 적용하지 않았습니다"
      };
    }
    if (oldName === newName) {
      if (!dryRun && mutationId && nameMutationProps) {
        commitDashboardMutation_(nameMutationProps, tid, mutationId, nameMutationScope);
      }
      return { success: true, unchanged: true, equipName: newName, message: "변경 없음" };
    }

    var replacementPrice = (!setName || setName === oldName)
      ? findSetPrice(newName, ss.getSheetByName('세트마스터')) : 0;

    var startDT = parseDT(display[5], display[6]);
    var endDT = parseDT(display[7], display[8]);
    if (!startDT || !endDT) return { error: "반출/반납 일시를 읽지 못했습니다" };

    var availability = skipAvailability ? { ok: true, warnings: [] } : checkAvailabilityForAddCached_(
      [{ name: newName, qty: qty }],
      startDT,
      endDT,
      buildDashboardEquipmentMeta_(equipSheet),
      buildDashboardScheduleData_(findDashboardScheduleRowsForEquipments_(sched,lastRow,[newName]).filter(function(r){return String(r[0])!==scheduleId;}),[newName])
    );
    if (!availability.ok) {
      return {
        error: "가용 불가: " + availability.conflicts.map(function(c) { return c.message; }).join(", "),
        conflicts: availability.conflicts
      };
    }

    var replacementSupplyNote;
    if(typeof inventorySupplyNote_==='function') {
      var originalNote=String(sched.getRange(targetRow,11).getValue() || '');
      if(/^\[외부조달\]/m.test(originalNote))return {error:'외부 조달 품목 변경은 공급처 배정을 함께 확인해야 합니다'};
      replacementSupplyNote=inventorySupplyNote_(originalNote,{equipment:newName,qty:qty,startDT:startDT,endDT:endDT},availability.allocations || []);
    }
    var updatedItems = [{
      row: targetRow,
      scheduleId: String(row[0] || "").trim(),
      oldName: oldName,
      newName: newName,
      field: "equipment"
    }];
    if (setName === oldName) {
      var tidRows = findDashboardRowsByValue_(sched, 2, lastRow, tid);
      tidRows.forEach(function(rowNum) {
        if (rowNum === targetRow) return;
        var rowSetName = String(sched.getRange(rowNum, 3).getValue() || "").trim();
        if (rowSetName !== oldName) return;
        updatedItems.push({
          row: rowNum,
          scheduleId: String(sched.getRange(rowNum, 1).getValue() || "").trim(),
          oldName: oldName,
          newName: newName,
          field: "setName"
        });
      });
    }

    if (!dryRun) {
      var invalidated = invalidateDashboardReturnInspectionForTrade_(
        tid,
        updatedItems.map(function(item) { return item.scheduleId; }),
        '장비명 또는 세트 구성 변경'
      );
      if (invalidated && invalidated.error) return invalidated;
      structureProjectionQueued = !!(invalidated && invalidated.projectionPending);
      sched.getRange(targetRow, 4).setValue(newName);
      sched.getRange(targetRow, 12).setValue(replacementPrice);
      if(replacementSupplyNote!==undefined)sched.getRange(targetRow,11).setValue(replacementSupplyNote);
      if (setName === oldName) sched.getRange(targetRow, 3).setValue(newName);
      updatedItems.forEach(function(item) {
        if (item.field === 'setName') sched.getRange(item.row, 3).setValue(newName);
      });

      scheduleContractRegenUnderLock_(tid);
      contractRegenQueued = true;
      try { invalidateDashboardCache(); } catch (eCache) {}
      try { invalidateTimelineCache(); } catch (eTimeline) {}
      if (mutationId && nameMutationProps) {
        commitDashboardMutation_(nameMutationProps, tid, mutationId, nameMutationScope);
      }
    }

    return {
      success: true,
      dryRun: dryRun,
      contractRegenPending: !dryRun,
      scheduleId: scheduleId,
      equipName: newName,
      updatedRows: updatedItems.length,
      updatedItems: updatedItems,
      warnings: availability.warnings || [],
      returnReopened: !dryRun && !!(invalidated && invalidated.reopened),
      contractStatus: !dryRun && invalidated ? invalidated.contractStatus || '' : '',
      message: dryRun ? "장비명 수정 가능" : "장비명 수정 완료"
    };
  } finally {
    if (lock) {
      try { lock.releaseLock(); } catch (e) {}
    }
    if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
    if (contractRegenQueued) ensureContractRegenTrigger_();
  }
}

/**
 * Dashboard에서 장비 추가 — 같은 거래ID의 기존 행에서 일자/시간/예약자명 가져와 새 행 생성.
 * 세트인 경우 구성품도 자동 펼침. scheduleContractRegen으로 계약서 재생성 예약.
 */
function dashboardAddEquipment(tid, equipName, qty) {
  if (!tid || !equipName) return { error: "tid와 장비명 필수" };
  qty = parseInt(qty, 10) || 1;
  tid = String(tid).trim();
  equipName = String(equipName).trim();

  var lock = LockService.getScriptLock();
  var structureProjectionQueued = false;
  var contractRegenQueued = false;
  try {
    if (!lock.tryLock(1000)) return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
  } catch (e) {
    return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
  }

  try {
    var legacyAddLeaseBlock = dashboardTradeMutationLeaseError_(villageScriptProperties_(), tid, 'equipmentAdd', '');
    if (legacyAddLeaseBlock) return legacyAddLeaseBlock;
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sched = ss.getSheetByName("스케줄상세");
    var equipSheet = ss.getSheetByName("장비마스터");
    if (!sched || sched.getLastRow() < 2) return { error: "스케줄상세 비어있음" };

    var setSheet = ss.getSheetByName("세트마스터");
    equipName = resolveEquipmentName_(equipName, ss);

    var lastRow = sched.getLastRow();
    var data = sched.getRange(2, 1, lastRow - 1, 13).getValues();
    var displayData = sched.getRange(2, 1, lastRow - 1, 13).getDisplayValues();
    var srcIdx = -1;
    for (var i = 0; i < data.length; i++) {
      if (String(data[i][1]).trim() === tid) { srcIdx = i; break; }
    }
    if (srcIdx === -1) return { error: "거래ID '" + tid + "' 못 찾음" };

    var 반출일   = displayData[srcIdx][5];
    var 반출시간 = displayData[srcIdx][6];
    var 반납일   = displayData[srcIdx][7];
    var 반납시간 = displayData[srcIdx][8];
    var 예약자명 = displayData[srcIdx][12];
    var startDT = parseDT(반출일, 반출시간);
    var endDT = parseDT(반납일, 반납시간);
    if (!startDT || !endDT) return { error: "거래ID의 반출/반납 일시를 읽지 못했습니다" };

    var components = getSetComponents(equipName, setSheet).filter(function(c) {
      var n = String(c.name || "").trim();
      return n !== "" && n !== equipName;
    });
    var checkItems = buildAvailabilityItems_(equipName, qty, components);
    var availability = checkAvailabilityForAdd_(checkItems, startDT, endDT, equipSheet, sched);
    if (!availability.ok) {
      return {
        error: "가용 불가: " + availability.conflicts.map(function(c) { return c.message; }).join(", "),
        conflicts: availability.conflicts
      };
    }

    var price = findSetPrice(equipName, setSheet);
    var maxN = 0;
    var re = new RegExp("^" + tid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + "-(\\d+)$");
    for (var k = 0; k < data.length; k++) {
      var m = String(data[k][0]).match(re);
      if (m) { var n = parseInt(m[1], 10); if (n > maxN) maxN = n; }
    }

    var newRows = [];
    if (components.length > 0) {
      maxN++;
      newRows.push([
        tid + "-" + String(maxN).padStart(2, "0"),
        tid, equipName, equipName, qty, 반출일, 반출시간, 반납일, 반납시간,
        "대기", "", price, 예약자명
      ]);
      components.forEach(function(c) {
        maxN++;
        newRows.push([
          tid + "-" + String(maxN).padStart(2, "0"),
          tid, equipName, c.name, (c.qty || 1) * qty, 반출일, 반출시간, 반납일, 반납시간,
          "대기", "", 0, 예약자명
        ]);
      });
    } else {
      maxN++;
      newRows.push([
        tid + "-" + String(maxN).padStart(2, "0"),
        tid, equipName, equipName, qty, 반출일, 반출시간, 반납일, 반납시간,
        "대기", "", 0, 예약자명
      ]);
      newRows[0][11] = price;
    }

    var addedScheduleIds = newRows.map(function(newRow) { return String(newRow[0] || '').trim(); }).filter(Boolean);
    var addInvalidated = invalidateDashboardReturnInspectionForTrade_(
      tid, addedScheduleIds, '스케줄 품목 추가'
    );
    if (addInvalidated && addInvalidated.error) return addInvalidated;
    structureProjectionQueued = !!(addInvalidated && addInvalidated.projectionPending);

    // 같은 거래ID의 마지막 행 찾기 → 바로 아래에 삽입
    var lastTidRow = -1;
    for (var j = 0; j < data.length; j++) {
      if (String(data[j][1]).trim() === tid) lastTidRow = j;
    }
    var insertRow = (lastTidRow >= 0) ? (lastTidRow + 2 + 1) : (lastRow + 1);
    // lastTidRow는 0-based data index, +2 = 시트행(헤더1행+1), +1 = 그 다음 행

    // 행 삽입 (시트 중간에 끼워넣기)
    if (insertRow <= lastRow) {
      sched.insertRowsAfter(insertRow - 1, newRows.length);
    }
    sched.getRange(insertRow, 1, newRows.length, 13).setValues(newRows);
    scheduleDashboardStructureProjectionUnderLock_(tid, { syncStructure: true, addedScheduleIds: addedScheduleIds });
    structureProjectionQueued = true;
    sched.getRange(insertRow, 6, newRows.length, 1).setNumberFormat("yyyy-MM-dd");
    sched.getRange(insertRow, 7, newRows.length, 1).setNumberFormat("@");
    sched.getRange(insertRow, 8, newRows.length, 1).setNumberFormat("yyyy-MM-dd");
    sched.getRange(insertRow, 9, newRows.length, 1).setNumberFormat("@");

    var inheritRows = [];
    for (var ri = 0; ri < newRows.length; ri++) inheritRows.push(insertRow + ri);
    if (typeof _inheritGroupBackground !== "undefined") {
      try { _inheritGroupBackground(sched, tid, inheritRows); } catch (e) {}
    }


    try { formatScheduleSheet(sched); } catch (e) {}
    scheduleContractRegenUnderLock_(tid);
    contractRegenQueued = true;
    return {
	      success: true,
	      availabilityChecked: true,
	      contractRegenPending: true,
	      addedRows: newRows.length,
	      addedItems: dashboardAddedItemsFromRows_(newRows),
	      isSet: components.length > 0,
	      equipName: equipName,
	      message: "가용 확인 완료 후 추가"
    };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
    if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
    if (contractRegenQueued) ensureContractRegenTrigger_();
  }
}

/**
 * Dashboard에서 장비 삭제.
 * - scheduleId가 있으면 클릭한 행 기준으로 삭제한다.
 * - 세트 대표행이면 같은 세트 구성품을 함께 삭제한다.
 * - 세트 구성품이면 해당 구성품 행만 삭제한다.
 * - scheduleId가 없으면 기존 호환 경로로 장비명/세트명 일치 행을 삭제한다.
 */
/**
 * 스케줄상세 스냅샷에서 삭제 대상 행 번호를 고른다. 시트를 건드리지 않는 순수 함수라
 * 단일 제외와 배치 제외가 같은 규칙을 공유한다(둘이 갈라지면 세트 구성품 처리가 어긋난다).
 * 세트 헤더를 지목하면 그 세트의 구성품 행까지 함께 고른다.
 */
function resolveDashboardRemovalRows_(data, tid, scheduleId, equipName) {
  var rows = [];
  tid = String(tid || '').trim();
  scheduleId = String(scheduleId || '').trim();
  equipName = String(equipName || '').trim();

  if (scheduleId) {
    var targetIdx = -1;
    for (var t = 0; t < data.length; t++) {
      if (String(data[t][0] || "").trim() === scheduleId && String(data[t][1] || "").trim() === tid) {
        targetIdx = t;
        break;
      }
    }
    if (targetIdx < 0) return rows;
    var targetRow = targetIdx + 2;
    var targetSetName = String(data[targetIdx][2] || "").trim();
    var targetEquipName = String(data[targetIdx][3] || "").trim();
    var isComponent = !!targetSetName && targetSetName !== targetEquipName;

    if (isComponent) {
      rows.push(targetRow);
      return rows;
    }
    var setKey = targetSetName || targetEquipName;
    rows.push(targetRow);
    // A set instance is stored as one header followed by its component rows. Stop at
    // the next top-level row so two independently added copies of the same set do not
    // get collapsed into one destructive removal.
    for (var i = targetIdx + 1; i < data.length; i++) {
      if (String(data[i][1] || "").trim() !== tid) break;
      var rowSetName = String(data[i][2] || "").trim();
      var rowEquipName = String(data[i][3] || "").trim();
      var rowIsComponent = !!rowSetName && rowSetName !== rowEquipName;
      if (!rowIsComponent || rowSetName !== setKey) break;
      rows.push(i + 2);
    }
    return rows;
  }

  for (var j = data.length - 1; j >= 0; j--) {
    if (String(data[j][1]).trim() !== tid) continue;
    var c = String(data[j][2] || "").trim();
    var d = String(data[j][3] || "").trim();
    if (c === equipName || d === equipName) rows.push(j + 2);
  }
  return rows;
}

function dashboardRemoveEquipment(tid, equipName, scheduleId, options) {
  if (!tid || (!equipName && !scheduleId)) return { error: "tid와 장비명 또는 스케줄ID 필수" };
  tid = String(tid).trim();
  equipName = String(equipName || "").trim();
  scheduleId = String(scheduleId || "").trim();
  options = options || {};
  var mutationId = normalizeDashboardMutationId_(options.mutationId);
  var removeRequestKey = scheduleId ? 'schedule:' + scheduleId : 'name:' + equipName;
  var removeMutationScope = 'equipmentRemove:' + removeRequestKey;
  var directRegenerate =
    options.directRegenerate === true ||
    options.directRegenerate === 1 ||
    options.directRegenerate === "1" ||
    options.directRegenerate === "true" ||
    options.regenerateNow === true ||
    options.regenerateNow === 1 ||
    options.regenerateNow === "1" ||
    options.regenerateNow === "true";

  var lock = LockService.getScriptLock();
  var structureProjectionQueued = false;
  var contractRegenQueued = false;
  try {
    if (!lock.tryLock(1000)) return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
  } catch (e) {
    return { error: "다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.", code: "BUSY", retryable: true };
  }

  try {
    var removeProps = villageScriptProperties_();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sched = ss.getSheetByName("스케줄상세");
    if (!sched) return { error: "스케줄상세 비어있음" };
    var lastRow = sched.getLastRow();
    var data = lastRow >= 2 ? sched.getRange(2, 1, lastRow - 1, 4).getValues() : [];
    var rowsToDelete = [];

    rowsToDelete = resolveDashboardRemovalRows_(data, tid, scheduleId, equipName);

    // 시트 삭제가 끝난 직후 GAS 응답만 유실되면 재시도 시 대상 행은 이미 없다.
    // mutation log에 먼저 남긴 삭제 대상 snapshot이 있는 동일 요청만 성공으로 복구한다.
    // mutationId가 없거나 처음부터 대상이 없던 요청은 기존처럼 terminal error다.
    if (rowsToDelete.length === 0) {
      var absentError = lastRow < 2 ? "스케줄상세 비어있음" : (scheduleId ? "해당 스케줄 행 없음" : "해당 장비 행 없음");
      if (!mutationId) return { error: absentError };
      cleanupExpiredDashboardMutationLogs_(removeProps);
      var removeLog = readDashboardMutationLog_(removeProps, tid, removeMutationScope);
      var removeEntry = null;
      for (var li = 0; li < removeLog.length; li++) {
        if (String(removeLog[li] && removeLog[li].id || '') === mutationId) {
          removeEntry = removeLog[li];
          break;
        }
      }
      // 두 직원이 같은 품목을 거의 동시에 다른 mutationId로 제외할 수 있다. 먼저 끝난
      // 요청의 tombstone이 같은 scope/대상을 증명하면 두 번째 요청도 already-removed 성공이다.
      // 여기서 '행 없음'을 반환하면 두 번째 브라우저가 이미 삭제된 품목을 되살린다.
      if (!removeEntry) {
        for (var tombIdx = removeLog.length - 1; tombIdx >= 0; tombIdx--) {
          var candidate = removeLog[tombIdx];
          var candidateTarget = null;
          try { candidateTarget = JSON.parse(String(candidate && candidate.target || '') || 'null'); } catch (candidateErr) {}
          if (candidateTarget && String(candidateTarget.requestKey || '') === removeRequestKey &&
              (candidateTarget.removedScheduleIds || []).length) {
            removeEntry = candidate;
            break;
          }
        }
      }
      if (!removeEntry) return { error: absentError };

      var storedRemoveTarget = String(removeEntry.target || '');
      var removeCheckpoint = null;
      try { removeCheckpoint = JSON.parse(storedRemoveTarget || 'null'); } catch (checkpointErr) {}
      if (!removeCheckpoint || String(removeCheckpoint.requestKey || '') !== removeRequestKey) {
        return { error: '같은 mutationId가 다른 삭제 대상에 사용되었습니다.' };
      }
      var recoveredMutation = beginDashboardMutation_(
        removeProps, tid, mutationId, removeMutationScope, storedRemoveTarget
      );
      if (recoveredMutation.error) return { error: recoveredMutation.error };
      if (recoveredMutation.pendingLater) {
        return { error: '더 최신 장비 삭제를 처리 중입니다.', code: 'BUSY', retryable: true };
      }

      var recoveredScheduleIds = (removeCheckpoint.removedScheduleIds || []).map(function(id) {
        return String(id || '').trim();
      }).filter(Boolean);
      if (!recoveredScheduleIds.length) return { error: absentError };
      scheduleDashboardStructureProjectionUnderLock_(tid, {
        syncStructure: true,
        removeScheduleIds: recoveredScheduleIds
      });
      structureProjectionQueued = true;
      scheduleContractRegenUnderLock_(tid);
      contractRegenQueued = true;
      try { invalidateDashboardCache(); } catch (eRecoveredCache) {}
      try { invalidateTimelineCache(); } catch (eRecoveredTimeline) {}
      commitDashboardMutation_(removeProps, tid, mutationId, removeMutationScope);
      return {
        success: true,
        deduped: true,
        recovered: true,
        alreadyRemoved: String(removeEntry.id || '') !== mutationId,
        contractRegenPending: true,
        contractRegenError: "",
        url: "",
        contractUrl: "",
        fileId: "",
        finalAmount: null,
        amount: null,
        removedRows: recoveredScheduleIds.length,
        removedScheduleIds: recoveredScheduleIds,
        removedEquipments: removeCheckpoint.removedEquipments || [],
        equipName: equipName,
        scheduleId: scheduleId
      };
    }

    var removeLeaseBlock = dashboardTradeMutationLeaseError_(removeProps, tid, 'equipmentRemove', '');
    if (removeLeaseBlock) return removeLeaseBlock;
    if (isDashboardTradeCheckoutStarted_(ss, tid)) {
      return { error: "이미 반출된 품목은 삭제할 수 없습니다. 반납 의무와 기준선을 보존해야 합니다." };
    }

    var seenRows = {};
    rowsToDelete = rowsToDelete.filter(function(r) {
      if (seenRows[r]) return false;
      seenRows[r] = true;
      return true;
    }).sort(function(a, b) { return b - a; });

    var removedScheduleIds = rowsToDelete.map(function(r) {
      return String((data[r - 2] && data[r - 2][0]) || "").trim();
    }).filter(Boolean);
    var removedEquipments = rowsToDelete.map(function(r) {
      var source = data[r - 2] || [];
      return {
        scheduleId: String(source[0] || "").trim(),
        setName: String(source[2] || "").trim(),
        name: String(source[3] || "").trim()
      };
    });
    var removeMutationTarget = JSON.stringify({
      requestKey: removeRequestKey,
      removedScheduleIds: removedScheduleIds,
      removedEquipments: removedEquipments
    });
    var removeMutation = beginDashboardMutation_(
      removeProps, tid, mutationId, removeMutationScope, removeMutationTarget
    );
    if (removeMutation.error) return { error: removeMutation.error };
    if (removeMutation.skip) {
      if (removeMutation.pendingLater) {
        return { error: '더 최신 장비 삭제를 처리 중입니다.', code: 'BUSY', retryable: true };
      }
      return { error: '완료된 삭제 요청의 대상 행이 다시 존재합니다.', code: 'STATE_CONFLICT' };
    }

    var removeInvalidated = invalidateDashboardReturnInspectionForTrade_(
      tid, removedScheduleIds, '스케줄 품목 삭제'
    );
    if (removeInvalidated && removeInvalidated.error) return removeInvalidated;
    structureProjectionQueued = !!(removeInvalidated && removeInvalidated.projectionPending);

    deleteDashboardRowsDescending_(sched, rowsToDelete);
    scheduleDashboardStructureProjectionUnderLock_(tid, { removeScheduleIds: removedScheduleIds });
    structureProjectionQueued = true;
    var contractResult = null;
    var contractRegenPending = true;
    var contractRegenError = "";
    scheduleContractRegenUnderLock_(tid);
    contractRegenQueued = true;
    try { invalidateDashboardCache(); } catch (eCache) {}
    try { invalidateTimelineCache(); } catch (eTimeline) {}
    commitDashboardMutation_(removeProps, tid, mutationId, removeMutationScope);
    return {
      success: true,
      contractRegenPending: contractRegenPending,
      contractRegenError: contractRegenError,
      url: contractResult && contractResult.url ? contractResult.url : "",
      contractUrl: contractResult && contractResult.url ? contractResult.url : "",
      fileId: contractResult && contractResult.fileId ? contractResult.fileId : "",
      finalAmount: contractResult && contractResult.finalAmount ? contractResult.finalAmount : null,
      amount: contractResult && contractResult.finalAmount ? contractResult.finalAmount : null,
      removedRows: rowsToDelete.length,
      removedScheduleIds: removedScheduleIds,
      removedEquipments: removedEquipments,
      equipName: equipName,
      scheduleId: scheduleId
    };
  } finally {
    try { lock.releaseLock(); } catch (e) {}
    if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
    if (contractRegenQueued) ensureContractRegenTrigger_();
  }
}


/**
 * 여러 품목을 한 번의 왕복·한 번의 잠금으로 제외한다.
 *
 * 단건 removeEquip은 GAS 웹앱 왕복(실측 2.5~3.5초)이 그대로 비용이라, 5개를 빼려면
 * 15초 넘게 걸리고 그 동안 앱이 같은 거래의 다른 변경을 전부 막았다. 행 선택 규칙은
 * resolveDashboardRemovalRows_로 단건과 공유하고, 시트 삭제·구조 투영·계약서 재생성
 * 예약은 배치 전체에 대해 딱 한 번씩만 수행한다.
 */
function dashboardRemoveEquipmentBatch(tid, entries, options) {
  tid = String(tid || '').trim();
  if (!tid) return { error: 'tid 필수' };
  if (typeof entries === 'string') {
    try { entries = JSON.parse(entries); } catch (parseErr) { return { error: 'items JSON 파싱 실패' }; }
  }
  if (!Array.isArray(entries) || !entries.length) return { error: 'items 필수' };
  if (entries.length > 100) return { error: '한 번에 최대 100개 품목만 제외할 수 있습니다.' };
  options = options || {};
  var lockAlreadyHeld = options.lockAlreadyHeld === true;
  var deferContractRegeneration = options.deferContractRegeneration === true;
  var historicalCorrection = !!options.historicalCorrectionToken &&
    typeof REGISTERED_HISTORICAL_CORRECTION_TOKEN_ !== 'undefined' &&
    options.historicalCorrectionToken === REGISTERED_HISTORICAL_CORRECTION_TOKEN_ &&
    lockAlreadyHeld && deferContractRegeneration;
  if (options.historicalCorrectionToken && !historicalCorrection) {
    return { error: '반납완료 과거 정정은 등록변경 원자 작업에서만 허용됩니다.', code: 'FORBIDDEN' };
  }

  // 같은 묶음에 같은 품목이 두 번 들어와도 한 번만 처리한다.
  var bySchedule = {};
  var order = [];
  for (var i = 0; i < entries.length; i++) {
    var raw = entries[i] || {};
    var sid = String(raw.scheduleId || raw.schedule_id || '').trim();
    var ename = String(raw.equipName || raw.equip_name || '').trim();
    if (!sid && !ename) return { error: 'scheduleId 또는 장비명 필수' };
    if (sid) {
      var prefix = sid.match(/^(\d{6}-\d{3})-/);
      if (!prefix || prefix[1] !== tid) return { error: '다른 거래의 품목이 섞였습니다: ' + sid };
    }
    var key = sid ? 'schedule:' + sid : 'name:' + ename;
    if (!Object.prototype.hasOwnProperty.call(bySchedule, key)) order.push(key);
    bySchedule[key] = { requestKey: key, scheduleId: sid, equipName: ename };
  }
  var items = order.map(function(k) { return bySchedule[k]; });

  var mutationId = normalizeDashboardMutationId_(options.mutationId);
  var batchScope = 'equipmentRemoveBatch:' + order.join(',');

  var lock = null;
  var structureProjectionQueued = false;
  var contractRegenQueued = false;
  if (!lockAlreadyHeld) {
    lock = LockService.getScriptLock();
    try {
      if (!lock.tryLock(1000)) return { error: '다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true };
    } catch (lockErr) {
      return { error: '다른 변경 작업 처리 중입니다. 잠시 후 다시 시도하세요.', code: 'BUSY', retryable: true };
    }
  }

  try {
    var props = villageScriptProperties_();
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sched = ss.getSheetByName('스케줄상세');
    if (!sched) return { error: '스케줄상세 비어있음' };
    var lastRow = sched.getLastRow();
    var data = lastRow >= 2 ? sched.getRange(2, 1, lastRow - 1, 4).getValues() : [];

    // 스냅샷 하나에서 전 품목의 대상 행을 먼저 고른다. 중간에 지우면 행 번호가 밀린다.
    var rowSet = {};
    var perItem = [];
    for (var k = 0; k < items.length; k++) {
      var rows = resolveDashboardRemovalRows_(data, tid, items[k].scheduleId, items[k].equipName);
      for (var r = 0; r < rows.length; r++) rowSet[rows[r]] = true;
      perItem.push({
        requestKey: items[k].requestKey,
        scheduleId: items[k].scheduleId,
        equipName: items[k].equipName,
        // 대상이 없으면 이미 빠진 품목이다. 배치 전체를 실패시키지 않고 개별로 알린다.
        alreadyRemoved: rows.length === 0,
        rows: rows
      });
    }

    var rowsToDelete = Object.keys(rowSet).map(Number).sort(function(a, b) { return b - a; });
    var removedScheduleIds = rowsToDelete.map(function(row) {
      return String((data[row - 2] && data[row - 2][0]) || '').trim();
    }).filter(Boolean);
    var removedEquipments = rowsToDelete.map(function(row) {
      var source = data[row - 2] || [];
      return {
        scheduleId: String(source[0] || '').trim(),
        setName: String(source[2] || '').trim(),
        name: String(source[3] || '').trim()
      };
    });

    // 실제로 지울 게 없으면 시트를 건드리지 않고 개별 결과만 돌려준다(재시도 수렴).
    if (!rowsToDelete.length) {
      return {
        success: true,
        allAlreadyRemoved: true,
        contractRegenPending: false,
        removedRows: 0,
        removedScheduleIds: [],
        removedEquipments: [],
        results: perItem.map(function(item) {
          return {
            requestKey: item.requestKey,
            scheduleId: item.scheduleId,
            equipName: item.equipName,
            success: true,
            alreadyRemoved: true,
            removedScheduleIds: []
          };
        })
      };
    }

    var leaseBlock = dashboardTradeMutationLeaseError_(props, tid, 'equipmentRemove', '');
    if (leaseBlock) return leaseBlock;
    if (!historicalCorrection && isDashboardTradeCheckoutStarted_(ss, tid)) {
      return { error: '이미 반출된 품목은 삭제할 수 없습니다. 반납 의무와 기준선을 보존해야 합니다.' };
    }

    // 응답만 유실된 재시도를 같은 mutationId로 수렴시킨다(단건 경로와 같은 계약).
    var mutationTarget = JSON.stringify({
      requestKey: batchScope,
      removedScheduleIds: removedScheduleIds,
      removedEquipments: removedEquipments
    });
    var mutation = beginDashboardMutation_(props, tid, mutationId, batchScope, mutationTarget);
    if (mutation.error) return { error: mutation.error };
    if (mutation.skip) {
      if (mutation.pendingLater) return { error: '더 최신 장비 삭제를 처리 중입니다.', code: 'BUSY', retryable: true };
      return { error: '완료된 삭제 요청의 대상 행이 다시 존재합니다.', code: 'STATE_CONFLICT' };
    }

    var invalidated = null;
    if (!historicalCorrection) {
      invalidated = invalidateDashboardReturnInspectionForTrade_(tid, removedScheduleIds, '스케줄 품목 일괄 삭제');
      if (invalidated && invalidated.error) return invalidated;
      structureProjectionQueued = !!(invalidated && invalidated.projectionPending);
    }

    deleteDashboardRowsDescending_(sched, rowsToDelete);
    if (!historicalCorrection) {
      scheduleDashboardStructureProjectionUnderLock_(tid, { removeScheduleIds: removedScheduleIds });
      structureProjectionQueued = true;
    }
    if (!deferContractRegeneration) {
      scheduleContractRegenUnderLock_(tid);
      contractRegenQueued = true;
    }
    try { invalidateDashboardCache(); } catch (eCache) {}
    try { invalidateTimelineCache(); } catch (eTimeline) {}
    commitDashboardMutation_(props, tid, mutationId, batchScope);

    return {
      success: true,
      contractRegenPending: !deferContractRegeneration,
      contractRegenerationDeferred: deferContractRegeneration,
      contractRegenError: '',
      removedRows: rowsToDelete.length,
      removedScheduleIds: removedScheduleIds,
      removedEquipments: removedEquipments,
      results: perItem.map(function(item) {
        return {
          requestKey: item.requestKey,
          scheduleId: item.scheduleId,
          equipName: item.equipName,
          success: true,
          alreadyRemoved: item.alreadyRemoved,
          removedScheduleIds: item.rows.map(function(row) {
            return String((data[row - 2] && data[row - 2][0]) || '').trim();
          }).filter(Boolean)
        };
      })
    };
  } finally {
    if (lock) try { lock.releaseLock(); } catch (releaseErr) {}
    if (!lockAlreadyHeld) {
      if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
      if (contractRegenQueued) ensureContractRegenTrigger_();
    }
  }
}

/** "yyyy-MM-dd" + "HH:mm" → Date */
function parseDT(dateVal, timeVal) {
  try {
    let dateStr;
    if (dateVal instanceof Date) {
      dateStr = Utilities.formatDate(dateVal, 'Asia/Seoul', 'yyyy-MM-dd');
    } else {
      dateStr = normalizeTimelineDateKey_(dateVal) || String(dateVal).trim();
    }
    if (!dateStr || dateStr === '') return null;

    let timeStr = '09:00';
    if (timeVal instanceof Date) {
      timeStr = Utilities.formatDate(timeVal, 'Asia/Seoul', 'HH:mm');
    } else if (timeVal && String(timeVal).trim() !== '') {
      timeStr = String(timeVal).trim();
    }

    // 한 자리 시간(예: "7:00")을 두 자리로 패딩 (ISO 형식 필수)
    var timeParts = timeStr.split(':');
    if (timeParts.length >= 2) {
      timeStr = ('0' + timeParts[0]).slice(-2) + ':' + ('0' + timeParts[1]).slice(-2);
    }

    var dt = new Date(dateStr + 'T' + timeStr + ':00+09:00');
    if (isNaN(dt.getTime())) return null;
    return dt;
  } catch (e) { return null; }
}

/** 표시용 날짜+시간 문자열 */
function fmtDT(dateVal, timeVal) {
  try {
    let d, t;
    if (dateVal instanceof Date) {
      d = Utilities.formatDate(dateVal, 'Asia/Seoul', 'yyyy-MM-dd');
    } else { d = normalizeTimelineDateKey_(dateVal) || String(dateVal || '').trim(); }
    if (timeVal instanceof Date) {
      t = Utilities.formatDate(timeVal, 'Asia/Seoul', 'HH:mm');
    } else { t = String(timeVal || '').trim(); }
    return d + (t ? ' ' + t : '');
  } catch (e) { return String(dateVal || ''); }
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// onEdit 핸들러 (Code.gs에서 호출)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * Code.gs의 onEdit()에서 호출하는 함수
 * 확인요청 시트:
 *   B열(2): 반출일 입력 → 요청ID 자동생성/상속
 *   H열(8): "확인" 드롭다운 → 가용 확인
 *   N열(14): "등록" 드롭다운 → 예약 등록
 *
 * ※ F열(장비/세트명)은 "목록" 시트 참조 드롭다운 → 구글시트 자체 검색 사용
 */
function handleScheduleEdit(e) {
  const sheet = e.source.getActiveSheet();
  if (sheet.getName() !== "확인요청") return;

  const col = e.range.getColumn();
  const row = e.range.getRow();
  if (row < 2) return;

  const val = e.range.getValue();

  // B열(2): 반출일 입력 시 → 요청ID 자동생성
  if (col === 2 && val) {
    autoGenerateReqID(sheet, row);
  }

  // H열(8): 확인 / 발송 드롭다운
  if (col === 8) {
    if (val === "확인") {
      const aVal = sheet.getRange(row, 1).getValue().toString().trim();
      if (isTradeID(aVal)) {
        checkModificationItem(sheet, row);  // 수정 행: 계약마스터에서 날짜 조회
      } else {
        // 기존 처리된 reqID에서는 H열 확인을 비워둔 행만 다시 가용확인 대상으로 만든다.
        // 이미 처리된 다른 행의 I/J 결과는 보존해서 장비 추가/수정 작업에 맞춘다.
        if (aVal) {
          preparePendingConfirmRows_(sheet, row, aVal);
        }
        processByReqID(sheet, row);  // 같은 reqID 묶음 안에서 결과가 빈 행만 처리
      }
    } else if (val === "발송승인") {
      sendAvailAlimtalk(sheet, row);  // 결재 후 가용확인 알림톡 발송
    }
  }

  // N열(14): 등록/추가/삭제/날짜변경/거절/보류 드롭다운
  if (col === 14) {
    if (val === "등록") {
      // API에서 이미 등록 처리한 경우 onEdit 이중 호출 방지
      var oVal = sheet.getRange(row, 15).getValue();
      if (String(oVal).indexOf("등록완료") >= 0) return;
      // 다중 시트 쓰기 도중 하드킬돼도 복구 스윕이 집을 수 있게, 실행 전에
      // 내구 마커(등록대기)와 백업 트리거를 먼저 남긴다 (scheduleRegister와 동일 원칙).
      var manualQueueLock = LockService.getScriptLock();
      var manualReqID = String(sheet.getRange(row, 1).getValue() || '').trim();
      if (!manualQueueLock.tryLock(1000)) {
        deferRegistrationIntent_(manualReqID, false);
        return;
      }
      try {
        var manualRows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 16).getValues();
        if (!manualRows[row - 2] || manualRows[row - 2][0] !== manualReqID ||
            registrationQueueBinding_(manualRows, manualReqID) || !markRegisterQueued_(sheet, row)) return;
      } finally { manualQueueLock.releaseLock(); }
      try { enqueuePendingRegister_(String(sheet.getRange(row, 1).getValue() || "").trim(), 30000); } catch (queueErr) {}
      registerByReqID(sheet, row, { fromQueue: false, expectedReqID: manualReqID });
    } else if (val === "추가") {
      addEquipmentToContract(sheet, row);
    } else if (val === "삭제") {
      removeEquipmentFromContract(sheet, row);
    } else if (val === "날짜변경") {
      changeDatesForContract(sheet, row);
    } else if (val === "거절") {
      sheet.getRange(row, 15).setValue('거절');
      sheet.getRange(row, 15).setBackground('#FFC7CE');
    } else if (val === "보류") {
      sheet.getRange(row, 15).setValue('보류');
      sheet.getRange(row, 15).setBackground('#FFEB9C');
    }
    if ((val === "거절" || val === "보류") && typeof cancelPreRegistrationStockResume_ === 'function') {
      SpreadsheetApp.flush();
      cancelPreRegistrationStockResume_(String(sheet.getRange(row, 1).getValue() || '').trim());
    }
  }

  // 시트 직접 편집도 확인요청 목록/카드 상태를 바꾼다 — API 경로처럼 60초 목록 캐시를
  // 즉시 비워 헤이빌리 확인요청 화면이 낡은 O열 상태를 최대 1분 더 보여주지 않게 한다.
  if (col === 8 || col === 14) {
    if (typeof invalidateConfirmListCache_ === "function") invalidateConfirmListCache_();
  }
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// "목록" 시트 자동 생성 + F열 드롭다운 설정
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * "목록" 시트를 생성/갱신하여 대여 상품 정본인 세트마스터 A열 이름만
 * 중복 제거 후 정렬하여 A열에 나열합니다.
 * 그리고 확인요청 F열의 데이터 유효성을 목록!A:A 참조로 설정합니다.
 *
 * ★ 장비를 추가/삭제했을 때 메뉴에서 "목록 갱신"을 실행하세요.
 * ★ 또는 onOpen()에서 자동 실행되도록 설정되어 있습니다.
 */
function refreshEquipmentList(skipIfUnchanged) {
  const listLock = LockService.getScriptLock();
  const ownsListLock = !listLock.hasLock();
  if (ownsListLock && !listLock.tryLock(20000)) throw new Error("장비 목록 갱신 중입니다. 잠시 후 재시도하세요.");
  try {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  const setSheet = ss.getSheetByName("세트마스터");
  // 재고 실물명은 판매 상품이 아니다. 선택 목록과 가격(G열)의 정본을 일치시킨다.
  // ── 목록 생성: 세트마스터 A열 (중복 제거 + 정렬) ──
  const names = new Set();
  if (setSheet && setSheet.getLastRow() >= 2) {
    setSheet.getRange(2, 1, setSheet.getLastRow() - 1, 1)
      .getValues().flat().forEach(n => { if (n) names.add(n.toString().trim()); });
  }
  const sorted = Array.from(names).sort();

  // ── 변경 없으면 스킵 (onOpen 자동 갱신용) ──
  // 목록 재구축+열 전체 유효성 재설정이 2~5초라, 세트마스터·확인요청 행수가 그대로면 생략.
  // 메뉴/셋업/API 호출(인자 없음)은 항상 전체 갱신.
  var refreshProps = villageScriptProperties_();
  var refreshReqSheet = ss.getSheetByName("확인요청");
  var refreshHash = "";
  var refreshSchedSheet = ss.getSheetByName("스케줄상세");
  try {
    refreshHash = Utilities.base64Encode(Utilities.computeDigest(
      Utilities.DigestAlgorithm.MD5,
      sorted.join("\n") + "|" + (refreshReqSheet ? refreshReqSheet.getMaxRows() : 0) +
        "|" + (refreshSchedSheet ? refreshSchedSheet.getMaxRows() : 0)
    ));
  } catch (hashErr) {}
  if (skipIfUnchanged && refreshHash && ss.getSheetByName("목록") &&
      refreshProps.getProperty("EQUIP_LIST_REFRESH_HASH_V1") === refreshHash) {
    return;
  }

  // ── "목록" 시트 생성 또는 초기화 ──
  let listSheet = ss.getSheetByName("목록");
  if (!listSheet) {
    listSheet = ss.insertSheet("목록");
    ss.moveActiveSheet(ss.getNumSheets());
  }
  // Generated A column only. Preserve other columns, notes, formatting and formulas.
  // One range write avoids an observable clear-then-fill gap; pad stale trailing names.
  const oldListRows = listSheet.getLastRow();
  const writeRows = Math.max(oldListRows, sorted.length + 1, 1);
  const listValues = Array.from({length: writeRows}, (_, i) =>
    [i === 0 ? "장비/세트명" : (sorted[i - 1] || "")]);
  listSheet.getRange(1, 1, writeRows, 1).setValues(listValues);
  listSheet.getRange(1, 1).setFontWeight("bold");

  listSheet.hideSheet();

  // ── 확인요청 F열에 드롭다운 설정 ──
  const reqSheet = ss.getSheetByName("확인요청");
  if (reqSheet) {
    const lastDataRow = reqSheet.getMaxRows();
    const range = reqSheet.getRange(2, 6, lastDataRow - 1, 1);

    const rule = SpreadsheetApp.newDataValidation()
      .requireValueInRange(listSheet.getRange("A2:A" + (Math.max(sorted.length + 1, 2))), true)
      .setAllowInvalid(true)
      .setHelpText("장비명 또는 세트명을 검색하세요")
      .build();
    range.setDataValidation(rule);

    // ── 확인요청 C열(반출시간), E열(반납시간) 시간 드롭다운 설정 ──
    var timeList = [];
    for (var h = 0; h <= 23; h++) {
      timeList.push(("0" + h).slice(-2) + ":00");
    }
    var timeRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(timeList, true)
      .setAllowInvalid(true)
      .setHelpText("시간을 선택하세요")
      .build();
    reqSheet.getRange(2, 3, lastDataRow - 1, 1).setDataValidation(timeRule); // C열: 반출시간
    reqSheet.getRange(2, 5, lastDataRow - 1, 1).setDataValidation(timeRule); // E열: 반납시간

    // ── 확인요청 H열(확인) 드롭다운 설정 ──
    var hRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(["확인", "발송승인"], true)
      .setAllowInvalid(true)
      .build();
    reqSheet.getRange(2, 8, lastDataRow - 1, 1).setDataValidation(hRule);

    // ── 확인요청 N열(등록) 드롭다운 설정 ──
    var nRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(["등록", "추가", "삭제", "날짜변경", "거절", "보류"], true)
      .setAllowInvalid(true)
      .build();
    reqSheet.getRange(2, 14, lastDataRow - 1, 1).setDataValidation(nRule);

    // ── 확인요청 M열(할인유형) 드롭다운 설정 ──
    var mRule = SpreadsheetApp.newDataValidation()
      .requireValueInList(["일반", "학생", "개인사업자/프리랜서", "단골", "제휴"], true)
      .setAllowInvalid(true)
      .setHelpText("일반=없음 / 학생=30% / 개인사업자/프리랜서=20% / 단골=개사프+10% / 제휴=개사프+20%")
      .build();
    reqSheet.getRange(2, 13, lastDataRow - 1, 1).setDataValidation(mRule);
  }

  // ── 스케줄상세 C열(세트명), D열(장비명)에 드롭다운 설정 ──
  const schedSheet = ss.getSheetByName("스케줄상세");
  if (schedSheet) {
    const schedLastRow = schedSheet.getMaxRows();
    const schedRule = SpreadsheetApp.newDataValidation()
      .requireValueInRange(listSheet.getRange("A2:A" + (Math.max(sorted.length + 1, 2))), true)
      .setAllowInvalid(true)
      .setHelpText("장비명 또는 세트명을 검색하세요")
      .build();
    schedSheet.getRange(2, 3, schedLastRow - 1, 1).setDataValidation(schedRule); // C열
    schedSheet.getRange(2, 4, schedLastRow - 1, 1).setDataValidation(schedRule); // D열
  }

  // 전체 갱신 완료 — 다음 onOpen이 스킵 판단할 수 있게 해시 저장
  try { CacheService.getScriptCache().remove("dashboardEquipNameList_v1"); } catch (cacheErr) {}
  if (refreshHash) {
    try { refreshProps.setProperty("EQUIP_LIST_REFRESH_HASH_V1", refreshHash); } catch (propErr) {}
  }

  return sorted.length;
  } finally {
    if (ownsListLock) {
      try { SpreadsheetApp.flush(); } finally { listLock.releaseLock(); }
    }
  }
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 장비명 퍼지 매칭
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 입력된 장비명을 목록에서 가장 유사한 이름과 매칭
 * 정확히 매칭되면 그걸 사용, 아니면 부분 매칭 시도, 실패하면 원본 그대로 반환
 */
function normalizeEquipAliasForMatch_(value) {
  return String(value || "")
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/solidcom|solid/g, "솔리드컴")
    .replace(/알파세븐|alphaseven|alpha7/g, "a7s3")
    .replace(/sigma/g, "시그마")
    .replace(/sony/g, "소니")
    .replace(/body/g, "바디")
    .replace(/set/g, "세트")
    .replace(/art/g, "아트");
}

function fuzzyMatchEquipName(input, nameList) {
  if (!input || nameList.length === 0) return input;

  var inputLower = normalizeEquipAliasForMatch_(input);

  // 1. 정확히 일치
  for (var i = 0; i < nameList.length; i++) {
    if (nameList[i] === input) return nameList[i];
  }

  // 2. 대소문자/공백 무시 일치
  for (var i = 0; i < nameList.length; i++) {
    if (normalizeEquipAliasForMatch_(nameList[i]) === inputLower) return nameList[i];
  }

  // SDI/HDMI/렌즈/모니터처럼 넓은 카테고리 단어는 특정 장비로 자동 치환하면 데이터가 오염된다.
  // 정확 일치까지만 허용하고, 부분/키워드/유사도 매칭은 사용자가 명시적으로 고른 경우에만 프론트에서 처리한다.
  if (isUnsafeFuzzyEquipInput_(inputLower)) return input;

  // 3. 한쪽이 다른 쪽을 포함 (입력값이 목록 항목 포함 또는 반대)
  var containMatches = [];
  for (var i = 0; i < nameList.length; i++) {
    var nameLower = normalizeEquipAliasForMatch_(nameList[i]);
    if (nameLower.indexOf(inputLower) >= 0 || inputLower.indexOf(nameLower) >= 0) {
      containMatches.push({ name: nameList[i], lenDiff: Math.abs(nameLower.length - inputLower.length) });
    }
  }
  if (containMatches.length > 0) {
    containMatches.sort(function(a, b) { return a.lenDiff - b.lenDiff; });
    return containMatches[0].name;
  }

  // 4. 핵심 키워드 매칭 (숫자+영문 조합: a7s3, fx3, gm2 등)
  // GM/FE/II 같은 범용 영문 토큰 하나만 공유한 다른 렌즈로 이동시키지 않는다.
  // 제품을 식별하는 숫자가 포함된 토큰만 키워드 근거로 인정한다.
  var inputKeywords = (inputLower.match(/[a-z]+\d+[a-z]*\d*|[a-z]{2,}/gi) || [])
    .filter(function(keyword) { return /\d/.test(keyword); });
  if (inputKeywords.length > 0) {
    var bestMatch = null;
    var bestScore = 0;
    for (var i = 0; i < nameList.length; i++) {
      var nameLower = normalizeEquipAliasForMatch_(nameList[i]);
      var score = 0;
      for (var k = 0; k < inputKeywords.length; k++) {
        if (nameLower.indexOf(inputKeywords[k].toLowerCase()) >= 0) score++;
      }
      if (score > bestScore) {
        bestScore = score;
        bestMatch = nameList[i];
      }
    }
    if (bestMatch && bestScore >= 1) return bestMatch;
  }

  // 5. 레벤슈타인 거리 기반 유사도 매칭
  var bestLev = null;
  var bestDist = Infinity;
  for (var i = 0; i < nameList.length; i++) {
    var nameLower = normalizeEquipAliasForMatch_(nameList[i]);
    var dist = levenshtein(inputLower, nameLower);
    var maxLen = Math.max(inputLower.length, nameLower.length);
    // 유사도 60% 이상이면 매칭
    if (dist < bestDist && (1 - dist / maxLen) >= 0.6) {
      bestDist = dist;
      bestLev = nameList[i];
    }
  }
  if (bestLev) return bestLev;

  // 6. 매칭 실패 → 원본 그대로 반환
  return input;
}

// AI/typed-runner callers already chose the equipment identity.  Keep the
// legacy fuzzy helper for human/manual entry, but never let GAS silently
// replace an explicit AI plan with a different catalog item.
function _resolveConfirmRequestPlannedEquipmentName_(input, nameList, preservePlannedName) {
  var cleanInput = String(input || "").trim();
  if (preservePlannedName === true) return cleanInput;
  return fuzzyMatchEquipName(cleanInput, nameList);
}

/**
 * 레벤슈타인 거리 계산
 */
function levenshtein(a, b) {
  var m = a.length, n = b.length;
  var dp = [];
  for (var i = 0; i <= m; i++) {
    dp[i] = [i];
    for (var j = 1; j <= n; j++) {
      if (i === 0) { dp[i][j] = j; continue; }
      dp[i][j] = Math.min(
        dp[i-1][j] + 1,
        dp[i][j-1] + 1,
        dp[i-1][j-1] + (a[i-1] === b[j-1] ? 0 : 1)
      );
    }
  }
  return dp[m][n];
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 요청ID 자동생성
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * B열(반출일) 입력 시 요청ID 자동생성
 * - 이미 요청ID가 있으면 스킵
 * - 바로 위 행에 요청ID가 있고 반출일이 같으면 상속
 * - 그 외에는 새 요청ID 생성 (RQ-YYMMDD-NNN)
 */
function autoGenerateReqID(sheet, row) {
  const currentReqID = sheet.getRange(row, 1).getValue();
  if (currentReqID) return; // 이미 있으면 스킵

  const 반출일 = sheet.getRange(row, 2).getValue();
  if (!반출일) return;

  // 바로 위 행 확인 → 같은 반출일이면 요청ID 상속
  if (row > 2) {
    const prevReqID = sheet.getRange(row - 1, 1).getValue();
    const prev반출일 = sheet.getRange(row - 1, 2).getValue();
    if (prevReqID && prev반출일) {
      const d1 = new Date(반출일);
      const d2 = new Date(prev반출일);
      if (d1.getFullYear() === d2.getFullYear() &&
          d1.getMonth() === d2.getMonth() &&
          d1.getDate() === d2.getDate()) {
        sheet.getRange(row, 1).setValue(prevReqID);
        // 반출시간, 반납일, 반납시간도 상속
        const prevC = sheet.getRange(row - 1, 3).getValue();
        const prevD = sheet.getRange(row - 1, 4).getValue();
        const prevE = sheet.getRange(row - 1, 5).getValue();
        if (prevC && !sheet.getRange(row, 3).getValue()) sheet.getRange(row, 3).setValue(prevC);
        if (prevD && !sheet.getRange(row, 4).getValue()) sheet.getRange(row, 4).setValue(prevD);
        if (prevE && !sheet.getRange(row, 5).getValue()) sheet.getRange(row, 5).setValue(prevE);
        return;
      }
    }
  }

  // 새 요청ID 생성: RQ-YYMMDD-NNN
  const now = new Date();
  const dateStr = Utilities.formatDate(now, "Asia/Seoul", "yyMMdd");
  const prefix = `RQ-${dateStr}`;

  // 기존 요청ID에서 최대 번호 찾기
  const lastRow = sheet.getLastRow();
  let maxNum = 0;
  if (lastRow >= 2) {
    const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues().flat();
    ids.forEach(id => {
      if (id && id.toString().startsWith(prefix)) {
        const parts = id.toString().split("-");
        const num = parseInt(parts[2]);
        if (num > maxNum) maxNum = num;
      }
    });
  }

  const newReqID = `${prefix}-${String(maxNum + 1).padStart(3, "0")}`;
  sheet.getRange(row, 1).setValue(newReqID);
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 확인요청 일괄 입력 + 가용확인 (스크립트 호출용)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 파서가 보낸 할인유형 값을 확인요청 M열 드롭다운 값(일반/학생/개인사업자/프리랜서/단골/제휴)으로 정규화.
 * - 빈값/미매칭 → 빈 문자열 (고객DB 폴백 여부를 구분하기 위함)
 * - "학생" 포함 → "학생"
 * - "사업자" / "프리랜서" / "프리" / "개사프" → "개인사업자/프리랜서"
 */
function _normalizeDiscountTypeOrBlank_(v) {
  var s = String(v || "").trim();
  if (!s) return "";
  s = s.replace(/\s+/g, "");

  // 정식값/고객DB 값 그대로 또는 할인율 접미어 포함값 처리
  if (s === "일반") return "일반";
  if (/단골/.test(s)) return "단골";
  if (/제휴/.test(s)) return "제휴";
  if (/학생|재학|학번|학사|대학|고등|중학/.test(s)) return "학생";
  if (/사업자|프리랜서|개인사업자|프리|개사프|프리라이더|자영|1인|소상공/.test(s)) return "개인사업자/프리랜서";
  return "";
}

function _normalizeDiscountType(v) {
  return _normalizeDiscountTypeOrBlank_(v) || "일반";
}

/** 카톡에 할인 근거가 있으면 최우선, 없을 때만 고객DB, 둘 다 없으면 일반. */
/** 카톡 우선 → 고객DB 폴백. 둘 다 없으면 공란을 유지한다(일반을 물질화하지 않음).
 * 공란 M열은 등록 시점에 고객DB를 다시 조회해 확정하므로, 확인요청이 며칠 묵는 동안
 * 고객DB가 단골/학생으로 바뀌어도 '일반'이 그 값을 덮어쓰는 사고가 생기지 않는다. */
function _resolveConfirmRequestDiscountOrBlank_(chatDiscount, customerDbDiscount) {
  return _normalizeDiscountTypeOrBlank_(chatDiscount)
    || _normalizeDiscountTypeOrBlank_(customerDbDiscount)
    || "";
}

function _resolveConfirmRequestDiscount_(chatDiscount, customerDbDiscount) {
  return _resolveConfirmRequestDiscountOrBlank_(chatDiscount, customerDbDiscount) || "일반";
}

function _confirmRequestCustomerDbSheets_(ss) {
  var sheets = [];
  var seen = {};
  function addSheet(sheet, source) {
    if (!sheet || sheet.getLastRow() < 2) return;
    var key;
    try { key = sheet.getParent().getId() + ":" + sheet.getSheetId(); }
    catch (e) { key = source + ":" + sheet.getName(); }
    if (seen[key]) return;
    seen[key] = true;
    sheets.push({ sheet: sheet, source: source });
  }

  // 개고생2.0 / 빌리지 2.0 고객DB가 할인유형(I열)의 기준이다.
  // Properties가 비어 있는 환경도 있어, 운영 매뉴얼의 고정 sheetId를 fallback으로 둔다.
  try {
    var props = villageScriptProperties_();
    ["개고생2_URL", "VILLAGE2_SHEET_URL", "VILLAGE2_URL"].forEach(function(key) {
      var url = props.getProperty(key);
      if (!url) return;
      try { addSheet(SpreadsheetApp.openByUrl(url).getSheetByName("고객DB"), key); } catch (e) {}
    });
  } catch (e) {}
  try {
    addSheet(SpreadsheetApp.openById("1ssb6EyuRRCU04Zf4UAtdbpYYkWcseGqnhWVONdrqol8").getSheetByName("고객DB"), "VILLAGE2_SHEET_ID");
  } catch (e) {}
  try { addSheet(ss.getSheetByName("고객DB"), "active_spreadsheet"); } catch (e) {}
  return sheets;
}

function _findConfirmRequestCustomerDbMatches_(ss, customerName, phone) {
  var nameKey = String(customerName || "").trim();
  var phoneKey = _confirmRequestPhoneKey_(phone);
  if (!nameKey && !phoneKey) return [];

  var phoneMatches = [];
  var nameMatches = [];
  _confirmRequestCustomerDbSheets_(ss).forEach(function(ref) {
    var sheet = ref.sheet;
    var lastRow = sheet.getLastRow();
    if (lastRow < 2) return;
    var width = Math.min(Math.max(9, sheet.getLastColumn()), sheet.getMaxColumns());
    var data = sheet.getRange(2, 1, lastRow - 1, width).getValues();
    data.forEach(function(row) {
      var dbPhoneRaw = row[0];
      var dbName = String(row[1] || "").trim();
      var dbPhoneKey = _confirmRequestPhoneKey_(dbPhoneRaw);
      var match = {
        source: ref.source,
        name: dbName,
        phone: String(dbPhoneRaw || "").trim(),
        phoneKey: dbPhoneKey,
        discount: row.length >= 9 ? String(row[8] || "").trim() : ""
      };
      if (phoneKey && dbPhoneKey && dbPhoneKey === phoneKey) phoneMatches.push(match);
      if (nameKey && dbName === nameKey) nameMatches.push(match);
    });
  });
  return phoneMatches.length > 0 ? phoneMatches : nameMatches;
}

function _bestConfirmRequestCustomerDbDiscount_(matches) {
  var rank = { "일반": 1, "개인사업자/프리랜서": 2, "학생": 3, "제휴": 4, "단골": 5 };
  var best = "";
  var bestRank = 0;
  (matches || []).forEach(function(match) {
    var discount = _normalizeDiscountTypeOrBlank_(match.discount);
    if (!discount) return;
    var score = rank[discount] || 0;
    if (score > bestRank) {
      best = discount;
      bestRank = score;
    }
  });
  return best;
}

/** 확인요청 등록 전, 고객DB에서 이름/전화 기준으로 연락처 후보를 안전하게 조회한다. */
function lookupConfirmRequestCustomer(args) {
  args = args || {};
  var name = String(args.name || args.예약자명 || '').trim();
  var phone = String(args.phone || args.연락처 || '').trim();
  if (!name && !phone) return { error: 'name 또는 phone 필수' };
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var matches = _findConfirmRequestCustomerDbMatches_(ss, name, phone);
  // 정확한 이름이 없을 때만 부분 일치 후보를 보조로 제시한다. 자동 입력은 후보가 하나일 때만 허용한다.
  if ((!matches || matches.length === 0) && name) {
    var nameKey = name.replace(/\s+/g, '');
    matches = [];
    _confirmRequestCustomerDbSheets_(ss).forEach(function(ref) {
      var sheet = ref.sheet;
      var lastRow = sheet.getLastRow();
      if (lastRow < 2) return;
      var width = Math.min(Math.max(9, sheet.getLastColumn()), sheet.getMaxColumns());
      sheet.getRange(2, 1, lastRow - 1, width).getValues().forEach(function(row) {
        var dbName = String(row[1] || '').trim();
        var dbKey = dbName.replace(/\s+/g, '');
        if (!dbKey || !nameKey || (dbKey.indexOf(nameKey) < 0 && nameKey.indexOf(dbKey) < 0)) return;
        matches.push({ source: ref.source, name: dbName, phone: String(row[0] || '').trim(), discount: row.length >= 9 ? String(row[8] || '').trim() : '' });
      });
    });
  }
  var seen = {};
  var candidates = [];
  (matches || []).forEach(function(match) {
    var key = _confirmRequestPhoneKey_(match.phone) || (match.source + '|' + match.name);
    if (seen[key]) return;
    seen[key] = true;
    candidates.push({ name: match.name, phone: match.phone, discount: _normalizeDiscountTypeOrBlank_(match.discount), source: match.source });
  });
  return { success: true, name: name, candidates: candidates, unique: candidates.length === 1 };
}

function _sanitizeConfirmRequestFreeText_(value, maxLength) {
  var raw = String(value || "").replace(/\r/g, "\n");
  if (!raw.trim()) return "";
  maxLength = maxLength || 180;
  var internalPattern = /(카카오|원문|고객\s*메시지|메시지에서|예약형식|가용\s*확인|가용확인|확인요청|계약마스터|스케줄상세|고객DB|중복|정규화|세트마스터|장비마스터|모델\s*선택|미등록|AI|자동화|worker|reason|evidence|follow[_\s-]*up|후속|검토\s*필요|안내\s*필요|고객에게|답변|시트|등록\s*대상|작성\s*필요)/i;
  var seen = {};
  var lines = [];
  raw.split(/\n+/).forEach(function(line) {
    line = String(line || "").trim().replace(/^[-•*]\s*/, "");
    if (!line) return;
    if (internalPattern.test(line)) return;
    if (line.length > 80) return;
    var key = line.replace(/\s+/g, " ");
    if (seen[key]) return;
    seen[key] = true;
    lines.push(line);
  });
  return lines.join("\n").substring(0, maxLength);
}

function _confirmRequestDateKey_(v, displayValue) {
  var display = String(displayValue || "").trim();
  if (!display && v instanceof Date) {
    return isNaN(v.getTime()) ? "" : Utilities.formatDate(v, "Asia/Seoul", "yyyy-MM-dd");
  }
  var s = display || String(v || "").trim();
  if (!s) return "";
  var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
  if (m) return m[1] + "-" + String(m[2]).padStart(2, "0") + "-" + String(m[3]).padStart(2, "0");
  return s;
}

function _confirmRequestTimeKey_(v, displayValue) {
  var display = String(displayValue || "").trim();
  if (!display && v instanceof Date) {
    return isNaN(v.getTime()) ? "" : Utilities.formatDate(v, "Asia/Seoul", "HH:mm");
  }
  var s = display || String(v || "").trim();
  if (!s) return "";
  var isPm = /오후|\bPM\b/i.test(s);
  var isAm = /오전|\bAM\b/i.test(s);
  var m = s.match(/(\d{1,2})(?::(\d{2}))?/);
  if (m) {
    var hour = parseInt(m[1], 10);
    var minute = parseInt(m[2] || "0", 10);
    if (isPm && hour < 12) hour += 12;
    if (isAm && hour === 12) hour = 0;
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return String(hour).padStart(2, "0") + ":" + String(minute).padStart(2, "0");
    }
  }
  return s;
}

function _confirmRequestPhoneKey_(v) {
  var digits = String(v || "").replace(/\D/g, "");
  if (digits.indexOf("82") === 0 && digits.length >= 11) digits = "0" + digits.slice(2);
  return digits.length > 10 ? digits.slice(-10) : digits;
}

/**
 * 예약 등록 시 개고생2.0 고객DB에 적용할 최소 변경을 결정한다.
 * A=연락처, B=성함, I=할인유형. 연락처가 있으면 이름이 같아도 연락처로만 식별한다.
 * 확인요청에서 확정된 값이 고객DB와 다르면 I열을 갱신한다.
 * 확인요청 값은 카톡 판정이 고객DB보다 우선하므로, 새 대화 근거가 다음 예약의 기본값이 된다.
 */
function _planCustomerDbRegistrationWrite_(customerRows, customerName, phone, discountType) {
  var rows = customerRows || [];
  var nameKey = String(customerName || "").trim();
  var phoneKey = _confirmRequestPhoneKey_(phone);
  var confirmedDiscount = _normalizeDiscountTypeOrBlank_(discountType);
  var matchedIndex = -1;

  if (phoneKey) {
    for (var i = 0; i < rows.length; i++) {
      var rowPhoneKey = _confirmRequestPhoneKey_(rows[i] && rows[i][0]);
      if (rowPhoneKey && rowPhoneKey === phoneKey) {
        matchedIndex = i;
        break;
      }
    }
  } else if (nameKey) {
    var nameMatches = [];
    for (var ni = 0; ni < rows.length; ni++) {
      if (String((rows[ni] && rows[ni][1]) || "").trim() === nameKey) nameMatches.push(ni);
    }
    if (nameMatches.length === 1) matchedIndex = nameMatches[0];
  }

  if (matchedIndex >= 0) {
    var existingDiscount = String((rows[matchedIndex] && rows[matchedIndex][8]) || "").trim();
    var existingNormalized = _normalizeDiscountTypeOrBlank_(existingDiscount);
    // '일반'은 과거 자동 폴백으로 물질화됐을 수 있어, 단골/제휴/학생 같은 강한 값을
    // 조용히 '일반'으로 강등하지 않는다 (진짜 강등은 고객DB에서 수동으로).
    if (confirmedDiscount === "일반" && existingNormalized && existingNormalized !== "일반") {
      return { action: "keep-existing", sheetRow: matchedIndex + 2, discount: existingDiscount };
    }
    if (confirmedDiscount && existingNormalized !== confirmedDiscount) {
      return { action: "update-discount", sheetRow: matchedIndex + 2, discount: confirmedDiscount };
    }
    if (existingDiscount) {
      return { action: "keep-existing", sheetRow: matchedIndex + 2, discount: existingDiscount };
    }
    if (confirmedDiscount) {
      return { action: "update-discount", sheetRow: matchedIndex + 2, discount: confirmedDiscount };
    }
    return { action: "keep-blank", sheetRow: matchedIndex + 2, discount: "" };
  }

  return { action: "append", discount: confirmedDiscount };
}

/** 합침/재시도 등록에서 확정 할인유형을 기존 계약마스터 K열에 반영한다.
 * '일반'으로의 강등은 과거 자동 폴백으로 물질화된 값일 수 있어 건너뛴다
 * (진짜 강등은 대시보드 updateTradeDiscount로 수동 변경). */
function _updateContractDiscountIfDiffers_(contractSheet, tradeId, discountType) {
  var normalized = _normalizeDiscountTypeOrBlank_(discountType);
  if (!normalized || !contractSheet) return false;
  var lastRow = contractSheet.getLastRow();
  if (lastRow < 2) return false;
  var ids = contractSheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || "").trim() !== String(tradeId || "").trim()) continue;
    var row = i + 2;
    var current = _normalizeDiscountTypeOrBlank_(contractSheet.getRange(row, 11).getValue());
    if (current === normalized) return false;
    if (normalized === "일반" && current && current !== "일반") return false;
    contractSheet.getRange(row, 11).setValue(normalized);
    return true;
  }
  return false;
}

/** 고객DB(A=연락처, B=성함, I=할인유형)에 등록 확정값을 반영한다. 신규·합침·재시도 공용. */
function _applyCustomerDbRegistrationWrite_(고객DB시트, 예약자명, 연락처, 할인유형) {
  if (!고객DB시트 || !연락처 || !예약자명) return { action: "skip" };
  var 고객lastRow = 고객DB시트.getLastRow();
  var 고객data = [];
  if (고객lastRow >= 2) {
    고객data = 고객DB시트.getRange(2, 1, 고객lastRow - 1, 9).getValues();
  }
  var 고객쓰기계획 = _planCustomerDbRegistrationWrite_(고객data, 예약자명, 연락처, 할인유형);
  if (고객쓰기계획.action === "update-discount") {
    고객DB시트.getRange(고객쓰기계획.sheetRow, 9).setValue(고객쓰기계획.discount);
  } else if (고객쓰기계획.action === "append") {
    var 고객newRow = 고객lastRow + 1;
    고객DB시트.getRange(고객newRow, 1).setNumberFormat("@").setValue(String(연락처));
    고객DB시트.getRange(고객newRow, 2).setValue(예약자명);
    if (고객쓰기계획.discount) {
      고객DB시트.getRange(고객newRow, 9).setValue(고객쓰기계획.discount);
    }
  }
  if (고객쓰기계획.action === "update-discount" || 고객쓰기계획.action === "append") {
    try { CacheService.getScriptCache().remove("customerDiscountMap_v1"); } catch (cacheErr) {}
  }
  return 고객쓰기계획;
}

// 고객DB 쓰기 실패는 조용히 버리지 않고 pending 속성으로 남겨 rescue 주기에 재시도한다.
var CUSTOMER_DB_PENDING_PREFIX_ = 'customerDbPending_v1_';

function _queueCustomerDbPendingWrite_(tradeId, 예약자명, 연락처, 할인유형, reason) {
  try {
    villageScriptProperties_().setProperty(
      CUSTOMER_DB_PENDING_PREFIX_ + String(tradeId || 연락처 || ''),
      JSON.stringify({
        name: String(예약자명 || ''), phone: String(연락처 || ''),
        discount: String(할인유형 || ''), at: Date.now(), reason: String(reason || '')
      })
    );
  } catch (e) {}
}

function drainPendingCustomerDbWrites_() {
  var props;
  try { props = villageScriptProperties_(); } catch (e) { return 0; }
  var keys;
  try { keys = props.getKeys(); } catch (e) { return 0; }
  var drained = 0;
  for (var i = 0; i < keys.length && drained < 5; i++) {
    if (keys[i].indexOf(CUSTOMER_DB_PENDING_PREFIX_) !== 0) continue;
    var payload = null;
    try { payload = JSON.parse(props.getProperty(keys[i]) || 'null'); } catch (e) {}
    if (!payload || !payload.phone || !payload.name) { props.deleteProperty(keys[i]); continue; }
    // 7일 넘게 실패한 항목은 폐기 (운영자가 고객DB에서 직접 처리)
    if (Number(payload.at || 0) && Date.now() - Number(payload.at) > 7 * 24 * 60 * 60 * 1000) {
      props.deleteProperty(keys[i]);
      continue;
    }
    try {
      var ledgerContext = openTradeLedgerContext_();
      _applyCustomerDbRegistrationWrite_(
        ledgerContext.spreadsheet.getSheetByName("고객DB"),
        payload.name, payload.phone, _normalizeDiscountTypeOrBlank_(payload.discount)
      );
      props.deleteProperty(keys[i]);
      drained++;
    } catch (e) {
      break; // 외부 시트가 계속 실패하면 다음 rescue 주기에 재시도
    }
  }
  return drained;
}

/** 재시도 완료·합침 경로에서 확인요청 M열 확정 할인을 계약마스터 K·고객DB I에 반영. */
function _reconcileRegisteredDiscount_(allData, reqID, tradeID) {
  var 예약자명 = "", 연락처 = "", 할인유형 = "";
  for (var i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    if (!예약자명 && allData[i][10]) 예약자명 = String(allData[i][10]).trim();
    if (!연락처 && allData[i][11]) 연락처 = String(allData[i][11]).trim();
    if (!할인유형 && allData[i][12]) 할인유형 = String(allData[i][12]).trim();
  }
  var normalized = _normalizeDiscountTypeOrBlank_(할인유형);
  if (normalized) {
    try {
      var contractSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("계약마스터");
      _updateContractDiscountIfDiffers_(contractSheet, tradeID, normalized);
    } catch (contractErr) {}
  }
  if (예약자명 && 연락처) {
    try {
      var ledgerContext = openTradeLedgerContext_();
      _applyCustomerDbRegistrationWrite_(
        ledgerContext.spreadsheet.getSheetByName("고객DB"), 예약자명, 연락처, normalized
      );
    } catch (dbErr) {
      _queueCustomerDbPendingWrite_(tradeID, 예약자명, 연락처, normalized, dbErr && dbErr.message);
    }
  }
}

function _confirmRequestEquipKey_(v) {
  return String(v || "")
    .trim()
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[(){}\[\]_\-./·,]/g, "");
}

function _confirmRequestContainsAllEquip_(existingEquips, requestedEquips) {
  if (!requestedEquips || requestedEquips.length === 0) return false;
  var existingKeys = existingEquips.map(_confirmRequestEquipKey_).filter(Boolean);
  return requestedEquips.every(function(reqName) {
    var reqKey = _confirmRequestEquipKey_(reqName);
    if (!reqKey) return false;
    return existingKeys.some(function(exKey) {
      return exKey === reqKey || exKey.indexOf(reqKey) >= 0 || reqKey.indexOf(exKey) >= 0;
    });
  });
}

function _confirmRequestEquipQty_(item) {
  var qty = 1;
  if (item && typeof item === "object") qty = Number(item.qty || item.quantity || item.수량 || 1);
  if (!isFinite(qty) || qty <= 0) qty = 1;
  return qty;
}

function _confirmRequestEquipNameFromItem_(item) {
  if (item && typeof item === "object") return item.name || item.이름 || item.item || "";
  return item;
}

function _confirmRequestEquipListSignature_(items) {
  var counts = {};
  (items || []).forEach(function(item) {
    var key = _confirmRequestEquipKey_(_confirmRequestEquipNameFromItem_(item));
    if (!key) return;
    var qty = _confirmRequestEquipQty_(item);
    var countKey = key + "::" + qty;
    counts[countKey] = (counts[countKey] || 0) + 1;
  });
  return Object.keys(counts).sort().map(function(key) { return key + "x" + counts[key]; }).join("|");
}

function _confirmRequestEquipListEquivalent_(existingItems, requestedItems) {
  var existingSig = _confirmRequestEquipListSignature_(existingItems);
  var requestedSig = _confirmRequestEquipListSignature_(requestedItems);
  return !!existingSig && existingSig === requestedSig;
}

function _buildConfirmRequestGroups_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];

  var dataRange = sheet.getRange(2, 1, lastRow - 1, 18);
  var allData = dataRange.getValues();
  var allDisplayData = dataRange.getDisplayValues();
  var reqGroups = {};
  var order = [];
  for (var di = 0; di < allData.length; di++) {
    var rowData = allData[di];
    var rowDisplay = allDisplayData[di] || [];
    var rid = rowDisplay[0] || rowData[0];
    if (!rid) continue;
    rid = String(rid).trim();
    if (!reqGroups[rid]) {
      reqGroups[rid] = {
        reqID: rid,
        rows: [],
        name: "",
        phone: "",
        discount: "",
        memo: "",
        extraRequest: "",
        startDate: "",
        startTime: "",
        endDate: "",
        endTime: "",
        equips: [],
        topLevelEquipItems: [],
        setComponentItems: [],
        registerActions: [],
        statuses: [],
        tradeIds: []
      };
      order.push(rid);
    }
    var g = reqGroups[rid];
    g.rows.push(di + 2);
    if ((rowData[10] || rowDisplay[10]) && !g.name) g.name = String(rowDisplay[10] || rowData[10]).trim();      // K: 예약자명
    if ((rowData[11] || rowDisplay[11]) && !g.phone) g.phone = _confirmRequestPhoneKey_(rowDisplay[11] || rowData[11]); // L: 연락처
    if (g.rows.length === 1) {
      g.discount = String(rowDisplay[12] || rowData[12] || "").trim();
      g.memo = String(rowDisplay[16] || rowData[16] || "").trim();
      g.extraRequest = String(rowDisplay[17] || rowData[17] || "").trim();
    }
    if ((rowData[1] || rowDisplay[1]) && !g.startDate) g.startDate = _confirmRequestDateKey_(rowData[1], rowDisplay[1]); // B: 반출일
    if ((rowData[2] || rowDisplay[2]) && !g.startTime) g.startTime = _confirmRequestTimeKey_(rowData[2], rowDisplay[2]); // C: 반출시간
    if ((rowData[3] || rowDisplay[3]) && !g.endDate) g.endDate = _confirmRequestDateKey_(rowData[3], rowDisplay[3]);     // D: 반납일
    if ((rowData[4] || rowDisplay[4]) && !g.endTime) g.endTime = _confirmRequestTimeKey_(rowData[4], rowDisplay[4]);     // E: 반납시간
    var equipName = String(rowDisplay[5] || rowData[5] || "").trim();
    if (equipName) {
      g.equips.push(equipName); // F: 장비명
      var memo = String(rowDisplay[16] || rowData[16] || "").trim(); // Q: 비고, 세트 구성품은 [세트]로 시작
      if (memo.indexOf("[세트]") !== 0) {
        g.topLevelEquipItems.push({ name: equipName, qty: rowDisplay[6] || rowData[6] || 1 });
      } else {
        g.setComponentItems.push({
          set_item: memo.substring(4).trim(),
          component_item: equipName,
          quantity: Number(rowDisplay[6] || rowData[6]) || 1
        });
      }
    }
    var registerAction = String(rowDisplay[13] || rowData[13] || "").trim(); // N: 등록
    var status = String(rowDisplay[14] || rowData[14] || "").trim();         // O: 등록상태
    var tradeId = String(rowDisplay[15] || rowData[15] || "").trim();        // P: 거래ID
    if (registerAction) g.registerActions.push(registerAction);
    if (status) g.statuses.push(status);
    if (tradeId) g.tradeIds.push(tradeId);
  }
  return order.map(function(rid) { return reqGroups[rid]; });
}

function _confirmRequestSameIdentity_(group, reqName, reqPhone) {
  var sameName = group.name === reqName;
  var samePhone = !!(reqPhone && group.phone && reqPhone === group.phone);
  if (!sameName && !samePhone) return false;
  // 동명이인 보호: 이름만 같고 서로 다른 연락처가 명확하면 다른 고객으로 본다.
  // 반대로 연락처가 같으면 카카오 닉네임/예약자명 표기가 달라도 같은 실제 고객으로 보아 중복 차단한다(또는 교체 대상으로 본다).
  if (sameName && !samePhone && reqPhone && group.phone && reqPhone !== group.phone) return false;
  return true;
}

function _confirmRequestSamePeriod_(group, reqDate, reqStartTime, reqEndDate, reqEndTime) {
  return group.startDate === reqDate
    && group.startTime === reqStartTime
    && group.endDate === reqEndDate
    && group.endTime === reqEndTime;
}

function _isMutableConfirmRequestGroup_(group) {
  if (!group) return false;
  if ((group.tradeIds || []).filter(Boolean).length > 0) return false;
  var statusText = (group.registerActions || []).concat(group.statuses || []).join(" ");
  // 이미 등록/등록대기/보류/거절된 건은 사람이 건드린 상태일 수 있으므로 자동 교체하지 않는다.
  return !/(등록완료|등록대기|등록\s*처리|개고생2\.0|거절|보류|취소)/.test(statusText) &&
    !(group.registerActions || []).some(function(action) { return String(action).trim() === "등록"; });
}

function _canReuseConfirmedRegistrationBootstrap_(group, expected) {
  return _isMutableConfirmRequestGroup_(group) &&
    !!expected.phone && group.phone === expected.phone &&
    !!expected.name && group.name === expected.name &&
    group.discount === expected.discount &&
    group.memo === expected.memo &&
    group.extraRequest === expected.extraRequest &&
    Array.isArray(expected.setComponents) &&
    (!Array.isArray(expected.setSelections) || expected.setSelections.length === 0) &&
    _staffConfirmedSetComponentsEquivalent_(group.setComponentItems || [], expected.setComponents);
}

function _normalizeStaffConfirmedPendingPlan_(rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new Error("직원확정 확인요청의 기대 장비 baseline plan이 필요합니다.");
  }
  return rows.map(function(row, index) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("직원확정 기대 장비 형식 오류: " + index);
    }
    var name = String(row.name || "").trim();
    var quantity = Number(row.quantity);
    if (!name || !Number.isInteger(quantity) || quantity <= 0) {
      throw new Error("직원확정 기대 장비 형식 오류: " + index);
    }
    return { name: name, quantity: quantity };
  });
}

function _normalizeStaffConfirmedSetComponents_(rows) {
  if (!Array.isArray(rows) || rows.length > 120) {
    throw new Error("직원확정 세트 구성품 baseline은 0-120개 배열이어야 합니다.");
  }
  var seen = {};
  return rows.map(function(row, index) {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw new Error("직원확정 세트 구성품 형식 오류: " + index);
    }
    var allowed = { set_item: true, component_item: true, quantity: true };
    Object.keys(row).forEach(function(key) {
      if (!allowed[key]) throw new Error("직원확정 세트 구성품 미지원 필드: " + key);
    });
    var setItem = String(row.set_item || "").normalize("NFKC").trim();
    var componentItem = String(row.component_item || "").normalize("NFKC").trim();
    var quantity = Number(row.quantity);
    if (!setItem || !componentItem || setItem.length > 120 || componentItem.length > 120 ||
        !Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
      throw new Error("직원확정 세트 구성품 형식 오류: " + index);
    }
    var key = setItem + "\u0000" + componentItem;
    if (seen[key]) throw new Error("직원확정 세트 구성품 target 중복: " + index);
    seen[key] = true;
    return { set_item: setItem, component_item: componentItem, quantity: quantity };
  });
}

function _staffConfirmedSetComponentsEquivalent_(left, right) {
  function signature(rows) {
    return _normalizeStaffConfirmedSetComponents_(rows).map(function(row) {
      return [row.set_item, row.component_item, row.quantity].join("\u0001");
    }).sort().join("\u0002");
  }
  return signature(left) === signature(right);
}

function _projectStaffConfirmedSetComponents_(baseline, selections) {
  var projected = _normalizeStaffConfirmedSetComponents_(baseline).map(function(row) {
    return { set_item: row.set_item, component_item: row.component_item, quantity: row.quantity };
  });
  (selections || []).forEach(function(selection) {
    var matches = [];
    projected.forEach(function(row, index) {
      if (row.set_item === selection.set_item && row.component_item === selection.component_item) {
        matches.push(index);
      }
    });
    if (matches.length !== 1) {
      throw new Error("set component projection target must match exactly one row: " +
        selection.set_item + " / " + selection.component_item);
    }
    projected[matches[0]].component_item = selection.selected_item;
  });
  return _normalizeStaffConfirmedSetComponents_(projected);
}

function _confirmedRegistrationBootstrapSetComponents_(requestedEquipItems, setSheet) {
  var components = [];
  (requestedEquipItems || []).forEach(function(item) {
    var setItem = String(item && item.name || "").normalize("NFKC").trim();
    var setQuantity = Number(item && item.qty) || 1;
    if (!setItem) return;
    getSetComponents(setItem, setSheet).forEach(function(component) {
      components.push({
        set_item: setItem,
        component_item: String(component && component.name || "").normalize("NFKC").trim(),
        quantity: (Number(component && component.qty) || 1) * setQuantity
      });
    });
  });
  return _normalizeStaffConfirmedSetComponents_(components);
}

/**
 * 직원확정 후의 최종 세트 구성품을 계산한다.
 * - 같은 세트는 확인요청에서 사람이 골라 둔 실제 구성품을 보존한다.
 * - 수량만 바뀌면 그 실제 구성품 수량을 정확한 비율로 조정한다.
 * - 새로 추가된 세트만 현재 세트마스터 기본 구성으로 전개한다.
 * - AI가 명시한 모델 선택은 이 완성된 투영에 마지막으로 적용한다.
 */
function _projectStaffConfirmedDesiredSetComponents_(
  expectedPlan, expectedComponents, desiredPlan, setSheet, selections
) {
  var expectedQuantities = {};
  var normalizedExpectedPlan = Array.isArray(expectedPlan) && expectedPlan.length > 0
    ? _normalizeStaffConfirmedPendingPlan_(expectedPlan) : [];
  normalizedExpectedPlan.forEach(function(item) {
    expectedQuantities[item.name] = (expectedQuantities[item.name] || 0) + item.quantity;
  });
  var baseline = _normalizeStaffConfirmedSetComponents_(expectedComponents || []);
  var projected = [];
  _normalizeStaffConfirmedPendingPlan_(desiredPlan || []).forEach(function(item) {
    var priorQuantity = expectedQuantities[item.name] || 0;
    var priorRows = baseline.filter(function(row) { return row.set_item === item.name; });
    if (priorQuantity > 0 && priorRows.length > 0) {
      priorRows.forEach(function(row) {
        var scaledQuantity = row.quantity * item.quantity / priorQuantity;
        if (!Number.isInteger(scaledQuantity) || scaledQuantity < 1 || scaledQuantity > 999) {
          throw new Error("기존 세트 구성품 수량을 새 세트 수량에 정확히 투영할 수 없습니다: " + item.name);
        }
        projected.push({
          set_item: item.name,
          component_item: row.component_item,
          quantity: scaledQuantity
        });
      });
      return;
    }
    getSetComponents(item.name, setSheet).forEach(function(component) {
      projected.push({
        set_item: item.name,
        component_item: String(component && component.name || "").normalize("NFKC").trim(),
        quantity: (Number(component && component.qty) || 1) * item.quantity
      });
    });
  });
  return _projectStaffConfirmedSetComponents_(projected, selections || []);
}

function _normalizeStaffConfirmedPendingPeriod_(period) {
  if (!period || typeof period !== "object" || Array.isArray(period)) {
    throw new Error("직원확정 확인요청의 기대 기간 baseline period가 필요합니다.");
  }
  function exactDate(value) {
    var raw = String(value || "").trim();
    var match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return "";
    var candidate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return candidate.getUTCFullYear() === Number(match[1]) &&
      candidate.getUTCMonth() === Number(match[2]) - 1 &&
      candidate.getUTCDate() === Number(match[3]) ? raw : "";
  }
  function exactTime(value) {
    var match = String(value || "").trim().match(/^([01]\d|2[0-3]):(00)$/);
    return match ? { hour: Number(match[1]), minute: Number(match[2]) } : null;
  }
  var startDate = exactDate(period.start_date);
  var endDate = exactDate(period.end_date);
  var startTime = exactTime(period.start_time);
  var endTime = exactTime(period.end_time);
  if (!startDate || !endDate || !startTime || !endTime) {
    throw new Error("직원확정 기대 기간 baseline period는 YYYY-MM-DD HH:00 형식이어야 합니다.");
  }
  return {
    start_date: startDate,
    start_time: String(startTime.hour).padStart(2, "0") + ":" + String(startTime.minute).padStart(2, "0"),
    end_date: endDate,
    end_time: String(endTime.hour).padStart(2, "0") + ":" + String(endTime.minute).padStart(2, "0")
  };
}

/**
 * typed pending mutation의 exact RQ와 baseline을 실제 쓰기 lock 안에서 다시 검증한다.
 * 실패하면 행 삭제나 새 RQ ID 예약 전에 예외를 발생시킨다.
 */
function _resolveStaffConfirmedPendingRequestFence_(sheet, fence, options) {
  if (fence === undefined || fence === null) return null;
  if (!fence || typeof fence !== "object" || Array.isArray(fence) || fence.target_scope !== "pending_request") {
    throw new Error("직원확정 확인요청 fence 형식 오류");
  }
  var requestId = String(fence.request_id || "").trim().toUpperCase();
  if (!/^RQ-\d{6}-\d{3}$/.test(requestId)) {
    throw new Error("직원확정 대상 요청ID 형식 오류");
  }
  var expectedBefore = _normalizeStaffConfirmedPendingPlan_(fence.expected_before);
  var expectedSetComponents = Object.prototype.hasOwnProperty.call(fence, "expected_set_components")
    ? _normalizeStaffConfirmedSetComponents_(fence.expected_set_components)
    : null;
  var allowIncompleteExpectedPeriod = !(options && options.allowIncompleteExpectedPeriod === false);
  var expectedPeriod = allowIncompleteExpectedPeriod
    ? _normalizeCustomerRequestedPendingBaselinePeriod_(fence.expected_period)
    : _normalizeStaffConfirmedPendingPeriod_(fence.expected_period);
  var groups = _buildConfirmRequestGroups_(sheet).filter(function(group) {
    return String(group.reqID || "").trim().toUpperCase() === requestId;
  });
  if (groups.length !== 1) {
    throw new Error("직원확정 대상 확인요청을 정확히 찾을 수 없습니다: " + requestId);
  }
  var group = groups[0];
  if (!_isMutableConfirmRequestGroup_(group)) {
    throw new Error("직원확정 대상 확인요청은 수정할 수 없습니다: " + requestId);
  }
  var expectedItems = expectedBefore.map(function(row) { return { name: row.name, qty: row.quantity }; });
  if (!_confirmRequestEquipListEquivalent_(group.topLevelEquipItems, expectedItems)) {
    throw new Error("직원확정 기대 장비 baseline plan이 현재 확인요청과 다릅니다: " + requestId);
  }
  if (expectedSetComponents &&
      !_staffConfirmedSetComponentsEquivalent_(group.setComponentItems || [], expectedSetComponents)) {
    throw new Error("직원확정 기대 세트 구성품 baseline이 현재 확인요청과 다릅니다: " + requestId);
  }
  var currentPeriod = {
    start_date: String(group.startDate || "").trim(),
    start_time: String(group.startTime || "").trim(),
    end_date: String(group.endDate || "").trim(),
    end_time: String(group.endTime || "").trim()
  };
  if ((!allowIncompleteExpectedPeriod && (!currentPeriod.start_date || !currentPeriod.start_time || !currentPeriod.end_date || !currentPeriod.end_time)) ||
      currentPeriod.start_date !== expectedPeriod.start_date ||
      currentPeriod.start_time !== expectedPeriod.start_time ||
      currentPeriod.end_date !== expectedPeriod.end_date ||
      currentPeriod.end_time !== expectedPeriod.end_time) {
    throw new Error("직원확정 기대 기간 baseline period가 현재 확인요청과 다릅니다: " + requestId);
  }
  return {
    group: group,
    expectedBefore: expectedBefore,
    expectedSetComponents: expectedSetComponents,
    expectedPeriod: expectedPeriod
  };
}

function _findDuplicateConfirmRequest_(sheet, req, requestedEquipItems) {
  var reqName = String(req.예약자명 || "").trim();
  var reqDate = _confirmRequestDateKey_(req.반출일);
  var reqStartTime = _confirmRequestTimeKey_(req.반출시간);
  var reqEndDate = _confirmRequestDateKey_(req.반납일);
  var reqEndTime = _confirmRequestTimeKey_(req.반납시간);
  var reqPhone = _confirmRequestPhoneKey_(req.연락처);
  if ((!reqName && !reqPhone) || !requestedEquipItems || requestedEquipItems.length === 0) return null;

  var groups = _buildConfirmRequestGroups_(sheet);
  for (var gi = 0; gi < groups.length; gi++) {
    var group = groups[gi];
    if (!_confirmRequestSameIdentity_(group, reqName, reqPhone)) continue;
    if (!_confirmRequestSamePeriod_(group, reqDate, reqStartTime, reqEndDate, reqEndTime)) continue;
    if (!_confirmRequestEquipListEquivalent_(group.topLevelEquipItems, requestedEquipItems)) continue;
    return group;
  }
  return null;
}

// Source evidence is bound to the immutable conversation by the trusted caller.
// GAS validates its shape and rechecks the actual customer/RQ baseline under lock.
function _assertInquirySourceEvidence_(evidence) {
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence) ||
      typeof evidence.customer_request !== "string" || !evidence.customer_request.trim() ||
      !String(evidence.conversation_revision || "").trim() ||
      !/^[a-f0-9]{64}$/i.test(String(evidence.conversation_evidence_hash || "")) ||
      !Array.isArray(evidence.customer_message_ids) || !evidence.customer_message_ids.length ||
      evidence.customer_message_ids.some(function(id) { return typeof id !== "string" || !id.trim(); })) {
    throw new Error("고객 문의 변경의 대화 revision/hash/message 근거가 필요합니다.");
  }
  _confirmRequestRoomMemoEvidence_(evidence.room_memo);
}

function _confirmRequestRoomMemoEvidence_(value) {
  if (value === undefined) return "";
  if (typeof value !== "string" || !value.trim() || value.length > 1000) {
    throw new Error("고객 메모 근거는 같은 대화방에서 확인한 1000자 이내 원문이어야 합니다.");
  }
  return value.normalize("NFKC").trim();
}

function _normalizeCustomerRequestedPendingBaselinePeriod_(period) {
  var fields = ["start_date", "start_time", "end_date", "end_time"];
  if (!period || typeof period !== "object" || Array.isArray(period) || Object.keys(period).length !== fields.length) {
    throw new Error("고객 문의 수정 baseline period는 공란을 포함한 네 필드를 명시해야 합니다.");
  }
  var normalized = {};
  fields.forEach(function(field) {
    if (!Object.prototype.hasOwnProperty.call(period, field) || typeof period[field] !== "string") {
      throw new Error("고객 문의 수정 baseline period의 누락 필드는 추측하지 않습니다: " + field);
    }
    var value = period[field].trim();
    if (value && (field.indexOf("date") >= 0 ? !_confirmRequestStrictDate_(value) : !/^([01]\d|2[0-3]):00$/.test(value))) {
      throw new Error("고객 문의 수정 baseline period 형식 오류: " + field);
    }
    normalized[field] = value;
  });
  return normalized;
}

function _resolveCustomerRequestedPendingRevision_(sheet, req) {
  var fence = req.customer_requested_pending_revision;
  if (fence === undefined || fence === null) return null;
  if (req.staff_confirmed_pending_mutation || req.staff_confirmed_registration_bootstrap ||
      req.inquiry_disposition === "independent_rental") {
    throw new Error("고객 문의 수정과 다른 실행 권한을 함께 지정할 수 없습니다.");
  }
  _assertInquirySourceEvidence_(fence.source_evidence);
  if (!Array.isArray(fence.expected_set_components)) throw new Error("고객 문의 수정의 세트 구성 baseline이 필요합니다.");
  var resolved = _resolveStaffConfirmedPendingRequestFence_(sheet, fence, {allowIncompleteExpectedPeriod: true});
  var desiredPeriod = _normalizeCustomerRequestedPendingBaselinePeriod_({start_date: req.반출일, start_time: req.반출시간,
    end_date: req.반납일, end_time: req.반납시간});
  ["start_date", "start_time", "end_date", "end_time"].forEach(function(key) {
    if (resolved.expectedPeriod[key] && !desiredPeriod[key]) {
      throw new Error("고객 문의 수정은 이미 알려진 일정을 빈칸으로 지울 수 없습니다.");
    }
  });
  var identityUpdate = fence.customer_identity_update;
  if (identityUpdate !== undefined && identityUpdate !== null) {
    _assertPendingCustomerIdentityUpdate_(resolved.group, identityUpdate, req, fence.source_evidence);
    resolved.customerIdentityUpdate = identityUpdate;
  } else if (!_confirmRequestSameIdentity_(resolved.group, String(req.예약자명 || "").trim(), _confirmRequestPhoneKey_(req.연락처))) {
    throw new Error("고객 문의 수정 대상의 고객 정보가 일치하지 않습니다.");
  }
  resolved.authority = "customer_requested_pending_revision";
  return resolved;
}

function _assertPendingCustomerIdentityUpdate_(group, update, req, evidence) {
  // Hermes determines that the final form belongs to this exact inquiry. Check
  // its immutable evidence and current identity, without fuzzy name matching.
  if (!update || typeof update !== "object" || Array.isArray(update) ||
      Object.keys(update).some(function(key) { return ["expected_name", "expected_phone", "name", "phone", "discount_type"].indexOf(key) < 0; }) ||
      ["expected_name", "expected_phone", "name", "phone"].some(function(key) { return typeof update[key] !== "string"; })) {
    throw new Error("고객 정보 보완의 exact identity 형식 오류");
  }
  if (update.discount_type !== undefined && ["일반", "학생", "개인사업자/프리랜서", "단골", "제휴"].indexOf(update.discount_type) < 0) {
    throw new Error("고객 정보 보완의 할인유형 오류");
  }
  var phone = _confirmRequestPhoneKey_(update.phone);
  var currentPhone = _confirmRequestPhoneKey_(group.phone);
  var source = String(evidence && evidence.customer_request || "").normalize("NFKC");
  var contactSource = source + "\n" + _confirmRequestRoomMemoEvidence_(evidence && evidence.room_memo);
  if (update.expected_name.trim() !== group.name || _confirmRequestPhoneKey_(update.expected_phone) !== currentPhone ||
      !update.name.trim() || update.name.trim().length > 120 || phone.length < 8 || phone.length > 15 ||
      !/^[\d\s()+.\-]+$/.test(update.phone) || update.name.trim() !== String(req.예약자명 || "").trim() ||
      phone !== _confirmRequestPhoneKey_(req.연락처) || (currentPhone && currentPhone !== phone && source.replace(/[\s()+.\-]/g, "").indexOf(phone) < 0) ||
      (update.name.trim() !== group.name && source.indexOf(update.name.trim()) < 0) || contactSource.replace(/[\s()+.\-]/g, "").indexOf(phone) < 0) {
    throw new Error("고객 정보 보완의 baseline 또는 대화 근거가 일치하지 않습니다.");
  }
}

function _assertNoUnfencedPendingRevision_(sheet, req, requestedEquipItems) {
  var startDate = _confirmRequestDateKey_(req.반출일);
  if (!startDate || !requestedEquipItems.length) return;
  var incoming = [startDate, _confirmRequestTimeKey_(req.반출시간),
    _confirmRequestDateKey_(req.반납일), _confirmRequestTimeKey_(req.반납시간)];
  var matches = _buildConfirmRequestGroups_(sheet).filter(function(group) {
    if (!_isMutableConfirmRequestGroup_(group) ||
        !_confirmRequestSameIdentity_(group, String(req.예약자명 || "").trim(), _confirmRequestPhoneKey_(req.연락처)) ||
        group.startDate !== startDate ||
        _confirmRequestEquipListEquivalent_(group.topLevelEquipItems, requestedEquipItems)) return false;
    var existing = [group.startDate, group.startTime, group.endDate, group.endTime];
    return incoming.every(function(value, index) { return !value || !existing[index] || value === existing[index]; });
  });
  if (!matches.length) return;
  var error = new Error("같은 고객·기간의 대기 문의가 있어 exact 고객 요청 수정 계약이 필요합니다.");
  error.code = "pending_revision_required";
  error.existingRequestIds = matches.map(function(group) { return group.reqID; });
  if (matches.length === 1) error.existingRequestId = matches[0].reqID;
  throw error;
}

function _findCompletableConfirmRequestGroups_(sheet, req, requestedEquipItems) {
  var reqName = String(req.예약자명 || "").trim();
  var reqPhone = _confirmRequestPhoneKey_(req.연락처);
  var requestedPeriod = {
    startDate: _confirmRequestDateKey_(req.반출일),
    startTime: _confirmRequestTimeKey_(req.반출시간),
    endDate: _confirmRequestDateKey_(req.반납일),
    endTime: _confirmRequestTimeKey_(req.반납시간)
  };
  if ((!reqName && !reqPhone) || !requestedEquipItems || requestedEquipItems.length === 0) return [];
  if (!requestedPeriod.startDate || !requestedPeriod.startTime || !requestedPeriod.endDate || !requestedPeriod.endTime) return [];

  return _buildConfirmRequestGroups_(sheet).filter(function(group) {
    if (!_isMutableConfirmRequestGroup_(group)) return false;
    if (!_confirmRequestSameIdentity_(group, reqName, reqPhone)) return false;
    if (!_confirmRequestEquipListEquivalent_(group.topLevelEquipItems, requestedEquipItems)) return false;
    var groupPeriod = [group.startDate, group.startTime, group.endDate, group.endTime];
    if (groupPeriod.every(Boolean)) return false;
    return (!group.startDate || group.startDate === requestedPeriod.startDate)
      && (!group.startTime || group.startTime === requestedPeriod.startTime)
      && (!group.endDate || group.endDate === requestedPeriod.endDate)
      && (!group.endTime || group.endTime === requestedPeriod.endTime);
  });
}

function _findCompletableConfirmRequestGroupsForInsert_(sheet, req, requestedEquipItems, staffConfirmedPendingFence) {
  // An exact staff-confirmed mutation owns one specific RQ.  Falling through to
  // the legacy "complete a compatible partial request" path could mutate a
  // sibling RQ before the exact target is replaced, so that path is forbidden.
  if (staffConfirmedPendingFence) return [];
  if (req.일정미완성 === true) return [];
  return _findCompletableConfirmRequestGroups_(sheet, req, requestedEquipItems);
}

function _findReplaceableConfirmRequestGroups_(sheet, req, requestedEquipItems) {
  var reqName = String(req.예약자명 || "").trim();
  var reqDate = _confirmRequestDateKey_(req.반출일);
  var reqStartTime = _confirmRequestTimeKey_(req.반출시간);
  var reqEndDate = _confirmRequestDateKey_(req.반납일);
  var reqEndTime = _confirmRequestTimeKey_(req.반납시간);
  var reqPhone = _confirmRequestPhoneKey_(req.연락처);
  if (!reqName || !reqDate || !requestedEquipItems || requestedEquipItems.length === 0) return [];

  return _buildConfirmRequestGroups_(sheet).filter(function(group) {
    if (!_isMutableConfirmRequestGroup_(group)) return false;
    if (!_confirmRequestSameIdentity_(group, reqName, reqPhone)) return false;
    if (!_confirmRequestSamePeriod_(group, reqDate, reqStartTime, reqEndDate, reqEndTime)) return false;
    // 같은 고객/같은 반출·반납창인데 장비/수량이 달라졌으면 이전 후보는 stale이다.
    // 김재우 건처럼 장비를 계속 바꾼 경우, 최신 확인요청 1개만 남긴다.
    return !_confirmRequestEquipListEquivalent_(group.topLevelEquipItems, requestedEquipItems);
  });
}

/**
 * 기존 RQ를 지우는 권한은 AI가 추측한 고객/기간 유사성이 아니라, 직원 확정
 * 변경 계약이 exact request_id와 baseline을 검증해 만든 fence에서만 나온다.
 * 레거시 stale 후보 탐색은 진단용으로 남기되 일반 full_plan 쓰기에는 사용하지 않는다.
 */
function _selectAuthorizedConfirmRequestReplacementGroups_(staffConfirmedPendingFence) {
  if (!staffConfirmedPendingFence || !staffConfirmedPendingFence.group) return [];
  return [staffConfirmedPendingFence.group];
}

function _deleteConfirmRequestGroups_(sheet, groups) {
  var reqSet = {};
  (groups || []).forEach(function(group) {
    var reqID = String(group && group.reqID || "").trim().toUpperCase();
    if (reqID) reqSet[reqID] = true;
  });
  var lastRow = sheet.getLastRow();
  if (lastRow < 2 || Object.keys(reqSet).length === 0) return 0;
  var values = sheet.getRange(2, 1, lastRow - 1, 1).getDisplayValues();
  var rows = [];
  values.forEach(function(row, index) {
    if (reqSet[String(row[0] || "").trim().toUpperCase()]) rows.push(index + 2);
  });
  rows.sort(function(a, b) { return a - b; });
  for (var ri = 1; ri < rows.length; ri++) {
    if (rows[ri] !== rows[ri - 1] + 1) {
      throw new Error("확인요청 행이 연속되지 않아 안전하게 교체할 수 없습니다.");
    }
  }
  // 한 번의 Sheets mutation으로 지워 중간 행까지만 삭제되는 부분 실패를 막는다.
  if (rows.length > 0) sheet.deleteRows(rows[0], rows.length);
  return rows.length;
}

function _collectConfirmRequestResultsByReqID_(sheet, reqID) {
  var results = [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return results;
  var rows = sheet.getRange(2, 1, lastRow - 1, 17).getDisplayValues();
  for (var i = 0; i < rows.length; i++) {
    if (rows[i][0] !== reqID) continue;
    if (!rows[i][5]) continue;
    results.push({
      장비명: rows[i][5],
      수량: rows[i][6],
      결과: rows[i][8],
      상세: rows[i][9]
    });
  }
  return results;
}

function _confirmRequestStrictDate_(value) {
  var raw = String(value || "").trim();
  var match = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  var year = Number(match[1]);
  var month = Number(match[2]);
  var day = Number(match[3]);
  var candidate = new Date(Date.UTC(year, month - 1, day));
  if (candidate.getUTCFullYear() !== year || candidate.getUTCMonth() !== month - 1 || candidate.getUTCDate() !== day) return "";
  return raw;
}

function _confirmRequestAddDays_(dateText, days) {
  var match = String(dateText || "").match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return "";
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days))
    .toISOString().slice(0, 10);
}

/**
 * 당일 확인요청 번호를 영구 예약한다.
 * 시트 행은 autoClearRequests로 지워지므로 현재 행의 최대값만 보면 이미 사용한
 * RQ 번호가 재발급된다. Script Properties의 날짜별 상한과 현재 시트 상한 중 큰
 * 값을 기준으로 다음 번호를 저장한 뒤 반환한다. 호출부의 UserLock 안에서만 쓴다.
 */
function _reserveNextConfirmRequestId_(sheet, dateStr) {
  var dayKey = String(dateStr || "").trim();
  if (!/^\d{6}$/.test(dayKey)) throw new Error("확인요청 ID 날짜 형식 오류");

  var prefix = "RQ-" + dayKey;
  var propertyKey = "CONFIRM_REQUEST_SEQUENCE_V1_" + dayKey;
  var properties = villageScriptProperties_();
  var storedMax = parseInt(properties.getProperty(propertyKey), 10);
  if (!Number.isFinite(storedMax) || storedMax < 0) storedMax = 0;

  var sheetMax = 0;
  var idScanLastRow = sheet.getLastRow();
  if (idScanLastRow >= 2) {
    sheet.getRange(2, 1, idScanLastRow - 1, 1).getValues().flat().forEach(function(id) {
      var match = String(id || "").trim().match(/^RQ-(\d{6})-(\d+)$/);
      if (!match || match[1] !== dayKey) return;
      var number = parseInt(match[2], 10);
      if (Number.isFinite(number) && number > sheetMax) sheetMax = number;
    });
  }

  var next = Math.max(storedMax, sheetMax) + 1;
  properties.setProperty(propertyKey, String(next));
  return prefix + "-" + String(next).padStart(3, "0");
}

function _confirmRequestTimeParts_(value) {
  var match = String(value || "").trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  var hour = Number(match[1]);
  var minute = Number(match[2]);
  if (!Number.isInteger(hour) || hour < 0 || hour > 24) return null;
  if (!Number.isInteger(minute) || minute < 0 || minute > 59) return null;
  if (hour === 24 && minute !== 0) return null;
  return { hour: hour, minute: minute };
}

/**
 * 확인요청의 공통 시간 경계.
 * 반출 분은 내리고, 반납 분은 올리며, 날짜+24:00은 다음 날 00:00으로 넘긴다.
 */
function _normalizeConfirmRequestSchedule_(request) {
  var req = Object.assign({}, request || {});
  if (String(req.입력모드 || "").trim() === "additions_only") {
    throw new Error("추가 장비는 기존 확인요청의 전체 목록과 병합한 뒤 입력해야 합니다.");
  }
  var startDate = _confirmRequestStrictDate_(req.반출일);
  var endDate = _confirmRequestStrictDate_(req.반납일);
  var pickup = _confirmRequestTimeParts_(req.반출시간);
  var returned = _confirmRequestTimeParts_(req.반납시간);
  var hasCompleteSchedule = !!(startDate && endDate && pickup && returned && pickup.hour !== 24);
  if (!hasCompleteSchedule && req.일정미완성 === true) {
    if ((req.반출일 && !startDate) || (req.반납일 && !endDate) ||
        (req.반출시간 && (!pickup || pickup.hour === 24)) || (req.반납시간 && !returned)) {
      throw new Error("확인요청에 제공된 반출·반납 일시는 YYYY-MM-DD HH:MM 형식이어야 합니다.");
    }
    req.반출일 = startDate || "";
    req.반출시간 = pickup ? String(pickup.hour).padStart(2, "0") + ":00" : "";
    req.반납일 = endDate || "";
    req.반납시간 = "";
    if (returned) {
      if (returned.hour === 24) {
        if (!endDate) throw new Error("반납일 없이 24:00을 확인요청에 입력할 수 없습니다.");
        req.반납일 = _confirmRequestAddDays_(endDate, 1);
        req.반납시간 = "00:00";
      } else if (returned.minute > 0 && returned.hour < 23) {
        req.반납시간 = String(returned.hour + 1).padStart(2, "0") + ":00";
      } else if (returned.minute > 0 && endDate) {
        req.반납일 = _confirmRequestAddDays_(endDate, 1);
        req.반납시간 = "00:00";
      } else {
        req.반납시간 = String(returned.hour).padStart(2, "0") + ":" + String(returned.minute).padStart(2, "0");
      }
    }
    req.입력모드 = "full_plan";
    req.일정미완성 = true;
    return req;
  }
  if (!hasCompleteSchedule) {
    throw new Error("확인요청 반출·반납 일시는 YYYY-MM-DD HH:MM 형식이어야 합니다.");
  }

  var returnHour = returned.hour;
  if (returnHour === 24) {
    returnHour = 0;
    endDate = _confirmRequestAddDays_(endDate, 1);
  } else if (returned.minute > 0) {
    returnHour += 1;
    if (returnHour === 24) {
      returnHour = 0;
      endDate = _confirmRequestAddDays_(endDate, 1);
    }
  }
  req.반출일 = startDate;
  req.반출시간 = String(pickup.hour).padStart(2, "0") + ":00";
  req.반납일 = endDate;
  req.반납시간 = String(returnHour).padStart(2, "0") + ":00";
  req.입력모드 = "full_plan";
  delete req.일정미완성;

  var startMs = Date.parse(req.반출일 + "T" + req.반출시간 + ":00Z");
  var endMs = Date.parse(req.반납일 + "T" + req.반납시간 + ":00Z");
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    throw new Error("반납 일시는 반출 일시 이후여야 합니다.");
  }
  return req;
}

/** 시트 셀 값(Date 객체 또는 문자열)을 YYYY-MM-DD 문자열로 강제한다. */
function _coerceConfirmRequestDateText_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, 'Asia/Seoul', 'yyyy-MM-dd');
  }
  return String(value == null ? "" : value).trim();
}

/** 시트 셀 값(Date 객체 또는 "H:mm" 문자열)을 HH:mm 문자열로 강제한다. */
function _coerceConfirmRequestTimeText_(value) {
  if (value instanceof Date && !isNaN(value.getTime())) {
    return Utilities.formatDate(value, 'Asia/Seoul', 'HH:mm');
  }
  return String(value == null ? "" : value).trim();
}

/**
 * 시트에서 읽어온 반출·반납 일시를 입력 경로와 같은 경계로 정규화한다.
 * 등록·재확인·수정 경로가 이걸 거치지 않으면 수동 편집으로 들어온 24:00이나
 * 분 단위 시각이 계약마스터·계약서까지 원문 그대로 흘러간다.
 */
function _normalizeConfirmRequestWindowFields_(반출일, 반출시간, 반납일, 반납시간) {
  var normalized = _normalizeConfirmRequestSchedule_({
    반출일: _coerceConfirmRequestDateText_(반출일),
    반출시간: _coerceConfirmRequestTimeText_(반출시간),
    반납일: _coerceConfirmRequestDateText_(반납일),
    반납시간: _coerceConfirmRequestTimeText_(반납시간)
  });
  return {
    반출일: normalized.반출일,
    반출시간: normalized.반출시간,
    반납일: normalized.반납일,
    반납시간: normalized.반납시간
  };
}

/**
 * 확인요청 시트에 데이터 입력 후 가용확인까지 자동 실행
 * @param {Object} req - {
 *   반출일, 반출시간, 반납일, 반납시간,
 *   장비: [{이름, 수량}],
 *   예약자명?, 연락처?,
 *   할인유형? (일반|학생|개인사업자/프리랜서|단골|제휴; 카톡에 값이 있으면 고객DB보다 우선),
 *   추가요청?
 * }
 * 구버전 호환: req.업체명 이 오면 req.할인유형으로 간주 (코워크 파서 마이그레이션 전 임시 fallback)
 */
function insertAndCheckRequest(req) {
  // 확인요청 행 삽입/세트 전개는 길지만 대시보드 카드 원장과 쓰기 대상이 다르다.
  // 전역 ScriptLock을 30초씩 잡으면 한 확인요청 때문에 전 직원의 반출/반납 카드가
  // BUSY로 실패하므로, 동일 실행 사용자(웹앱/설치형 트리거 소유자) 전용 락으로 분리한다.
  var insertLock = LockService.getUserLock();
  try {
    insertLock.waitLock(30000);
  } catch (e) {
    throw new Error("다른 예약 입력을 처리 중입니다. 잠시 후 다시 시도하세요.");
  }

  try {
    return _insertAndCheckRequest(req);
  } finally {
    insertLock.releaseLock();
    if(typeof flushPreRegistrationStockAlerts==='function')flushPreRegistrationStockAlerts();
  }
}

function _insertAndCheckRequest(req) {
  req = _normalizeConfirmRequestSchedule_(req);
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("확인요청");
  if (!sheet) throw new Error("확인요청 시트 없음");
  var confirmedRegistrationBootstrap = req.staff_confirmed_registration_bootstrap === true;

  // 장비명 매칭: 목록에서 가장 유사한 이름 찾기
  var equipNames = getDashboardEquipNameList_(ss);

  var preservePlannedNames = req.장비명원문보존 === true;
  var aiModelCandidates = req.장비모델후보
    ? _normalizeAiModelCandidates_(req.장비모델후보, req.장비 || [], _aiModelCandidateCatalogNames_(ss)) : [];
  var requestedEquipItems = (req.장비 || []).map(function(e) {
    var matchedName = _resolveConfirmRequestPlannedEquipmentName_(
      e.이름, equipNames, preservePlannedNames
    );
    if (!matchedName) return null;
    return { name: matchedName, qty: e.수량 || 1 };
  }).filter(function(item) { return item && item.name; });
  var staffConfirmedPendingFence = _resolveStaffConfirmedPendingRequestFence_(
    sheet,
    req.staff_confirmed_pending_mutation
  );
  var customerPendingFence = req.customer_requested_pending_revision
    ? _resolveCustomerRequestedPendingRevision_(sheet, req) : null;
  if (customerPendingFence) {
    staffConfirmedPendingFence = customerPendingFence;
    // Keep existing customer/commercial fields unless this exact plan supplies them.
    // The caller's phone was checked against identity above; an equipment revision
    // preserves the stored contact instead of rewriting it from the model's copy.
    if (!customerPendingFence.customerIdentityUpdate) {
      req.연락처 = sheet.getRange(customerPendingFence.group.rows[0], 12).getDisplayValue();
    } else if (customerPendingFence.customerIdentityUpdate.discount_type !== undefined) {
      req.할인유형 = customerPendingFence.customerIdentityUpdate.discount_type;
    }
    [["할인유형", "discount"], ["비고", "memo"], ["추가요청", "extraRequest"]].forEach(function(pair) {
      if (!Object.prototype.hasOwnProperty.call(req, pair[0])) req[pair[0]] = customerPendingFence.group[pair[1]] || "";
    });
    req.staff_confirmed_exact_set_components = _projectStaffConfirmedDesiredSetComponents_(
      customerPendingFence.expectedBefore, customerPendingFence.expectedSetComponents,
      requestedEquipItems.map(function(item) { return { name: item.name, quantity: Number(item.qty) }; }),
      ss.getSheetByName("세트마스터"), []
    );
  }
  var independentRental = req.inquiry_disposition === "independent_rental";
  if (independentRental) _assertInquirySourceEvidence_(req.inquiry_source_evidence);

  // 연락처는 고객DB로 보강하고, 할인유형은 카톡 판정을 최우선으로 적용한다.
  // - 연락처 미입력: 고객DB 이름 매칭이 정확히 1개일 때만 보강
  // - 그래도 연락처가 없으면 L열 공란으로 확인요청은 생성한다. 등록 단계에서만 연락처가 필요하다.
  // - 할인유형: 카톡에 명시/판정값이 있으면 우선, 없을 때만 고객DB I열, 둘 다 없으면 일반
  var resolvedPhone = req.연락처 || "";
  var reqPhoneKey = _confirmRequestPhoneKey_(resolvedPhone);
  // 직원확정 자동등록은 AI가 확정한 고객/상업 조건을 그대로 쓴다.
  // 일반 문의용 CustomerDB 보강을 이 단일 실행 capability에 적용하면
  // 동명인 전화번호/할인을 승인 내용과 다르게 등록할 수 있다.
  var customerDbMatches = confirmedRegistrationBootstrap || customerPendingFence
    ? []
    : _findConfirmRequestCustomerDbMatches_(ss, req.예약자명, resolvedPhone);
  // 동명이인 방어: 요청에 연락처가 있는데 그 연락처가 고객DB의 어떤 행과도 일치하지
  // 않으면, 이름만 같은 매칭은 "다른 사람"이다. 이 경우 그 사람의 할인유형(단골 등)이나
  // 전화번호를 신규 고객에게 붙이면 안 된다 — 타인 단골할인 오적용(마진 누수)과
  // 타인 번호로 등록완료 알림톡·마이페이지 링크 오발송(개인정보 노출)을 막는다.
  var phoneContradicts = false;
  if (reqPhoneKey) {
    var anyPhoneMatch = customerDbMatches.some(function(m) { return m.phoneKey && m.phoneKey === reqPhoneKey; });
    phoneContradicts = !anyPhoneMatch;
  }
  var trustedMatches = phoneContradicts ? [] : customerDbMatches;
  var phoneLookupMatches = [];
  if (!resolvedPhone && req.예약자명 && trustedMatches.length > 0) {
    var seenPhones = {};
    trustedMatches.forEach(function(match) {
      var candidatePhone = String(match.phone || "").trim();
      var phoneKey = _confirmRequestPhoneKey_(candidatePhone);
      if (candidatePhone && phoneKey && !seenPhones[phoneKey]) {
        seenPhones[phoneKey] = true;
        phoneLookupMatches.push(candidatePhone);
      }
    });
    if (phoneLookupMatches.length === 1) resolvedPhone = phoneLookupMatches[0];
  }
  var dbDiscount = (!resolvedPhone && phoneLookupMatches.length > 1)
    ? ""
    : _bestConfirmRequestCustomerDbDiscount_(trustedMatches);
  var resolvedDiscount = confirmedRegistrationBootstrap || customerPendingFence
    ? String(req.할인유형 || "").normalize("NFKC").trim()
    : _resolveConfirmRequestDiscountOrBlank_(req.할인유형 || req.업체명, dbDiscount);
  var reqForDedupe = Object.assign({}, req, { 연락처: resolvedPhone, 할인유형: resolvedDiscount });

  // Current registered inventory is authoritative for repeated whole/subset plans.
  // A real new item/quantity still creates an inquiry for the staff mutation path.
  if (!staffConfirmedPendingFence && !independentRental && !confirmedRegistrationBootstrap) {
    var registeredReceipt = _reconcileRegisteredConfirmRequest_(ss, reqForDedupe, requestedEquipItems);
    if (registeredReceipt) return registeredReceipt;
  }
  if (!staffConfirmedPendingFence && !confirmedRegistrationBootstrap) {
    _assertNoUnfencedPendingRevision_(sheet, reqForDedupe, requestedEquipItems);
  }
  var registeredTradeId = independentRental ? null : _findRegisteredTradeForConfirmRequest_(ss, reqForDedupe);

  // ── 중복 체크: 같은 예약자명/연락처 + 반출·반납창 + 같은 최상위 장비/수량 ──
  var duplicateRequest = staffConfirmedPendingFence
    ? null
    : _findDuplicateConfirmRequest_(sheet, reqForDedupe, requestedEquipItems);
  if (duplicateRequest && req.staff_confirmed_registration_bootstrap === true) {
    var bootstrapSetSheet = ss.getSheetByName("세트마스터");
    var bootstrapSetComponents = _confirmedRegistrationBootstrapSetComponents_(
      requestedEquipItems,
      bootstrapSetSheet
    );
    var bootstrapIdentity = {
      phone: _confirmRequestPhoneKey_(reqForDedupe.연락처),
      name: String(reqForDedupe.예약자명 || "").trim(),
      discount: String(reqForDedupe.할인유형 || "").trim(),
      memo: String(reqForDedupe.비고 || "").normalize("NFKC").trim(),
      extraRequest: String(reqForDedupe.추가요청 || "").normalize("NFKC").trim(),
      setComponents: bootstrapSetComponents,
      setSelections: Array.isArray(req.staff_confirmed_set_component_selections)
        ? req.staff_confirmed_set_component_selections : []
    };
    if (!_canReuseConfirmedRegistrationBootstrap_(duplicateRequest, bootstrapIdentity)) duplicateRequest = null;
  }
  if (duplicateRequest) {
    if (aiModelCandidates.length) _applyAiModelCandidatePrompts_(sheet, duplicateRequest.reqID, aiModelCandidates);
    var duplicateResponse = {
      reqID: duplicateRequest.reqID,
      duplicate: true,
      message: "중복 요청: 동일한 예약자/반출일시/장비 조합이 이미 존재합니다 (" + duplicateRequest.reqID + ")",
      results: _collectConfirmRequestResultsByReqID_(sheet, duplicateRequest.reqID),
      finalSetComponents: (duplicateRequest.setComponentItems || []).map(function(row) {
        return { set_item: row.set_item, component_item: row.component_item, quantity: row.quantity };
      })
    };
    if (registeredTradeId) duplicateResponse.matchedRegisteredTradeId = registeredTradeId;
    return duplicateResponse;
  }

  var completableRequests = _findCompletableConfirmRequestGroupsForInsert_(
    sheet,
    reqForDedupe,
    requestedEquipItems,
    staffConfirmedPendingFence
  );
  if (completableRequests.length > 1) {
    throw new Error("일정을 보강할 수 있는 미완성 확인요청이 여러 건이라 자동 수정을 중단했습니다.");
  }
  if (completableRequests.length === 1) {
    var completable = completableRequests[0];
    var firstExistingRow = completable.rows[0];
    sheet.getRange(firstExistingRow, 2, 1, 4).setNumberFormat("@").setValues([[
      req.반출일, req.반출시간, req.반납일, req.반납시간
    ]]);
    if (!completable.phone && resolvedPhone) sheet.getRange(firstExistingRow, 12).setValue(resolvedPhone);
    if (resolvedDiscount) sheet.getRange(firstExistingRow, 13).setValue(resolvedDiscount);
    completable.rows.forEach(function(existingRow) {
      sheet.getRange(existingRow, 8, 1, 3).clearContent();
    });
    sheet.getRange(firstExistingRow, 8).setValue("확인");
    SpreadsheetApp.flush();
    _processByReqID(sheet, firstExistingRow);
    if (aiModelCandidates.length) _applyAiModelCandidatePrompts_(sheet, completable.reqID, aiModelCandidates);
    SpreadsheetApp.flush();
    var completedResponse = {
      reqID: completable.reqID,
      completedExisting: true,
      scheduleComplete: true,
      results: _collectConfirmRequestResultsByReqID_(sheet, completable.reqID)
    };
    if (registeredTradeId) completedResponse.matchedRegisteredTradeId = registeredTradeId;
    return completedResponse;
  }

  // 요청ID는 stale/등록완료 행이 삭제된 뒤에도 Script Properties의 날짜별 상한을
  // 유지하여 이미 사용한 번호를 다시 발급하지 않는다.
  const now = new Date();
  const dateStr = Utilities.formatDate(now, "Asia/Seoul", "yyMMdd");
  var reqID = _reserveNextConfirmRequestId_(sheet, dateStr);

  var replacedGroups = _selectAuthorizedConfirmRequestReplacementGroups_(staffConfirmedPendingFence);
  var replacedReqIDs = replacedGroups.map(function(group) { return group.reqID; });
  var replacedRows = 0;
  var replacementCutoverAttempted = false;

  var lastRow = sheet.getLastRow();

  var confirmRequestFRule = null;
  try {
    if (listSheet && equipNames.length > 0) {
      confirmRequestFRule = SpreadsheetApp.newDataValidation()
        .requireValueInRange(listSheet.getRange("A2:A" + (equipNames.length + 1)), true)
        .setAllowInvalid(true)
        .setHelpText("장비명 또는 세트명을 검색하세요")
        .build();
    }
  } catch (validationRuleErr) {
    confirmRequestFRule = null;
  }

  var items = req.장비 || [];

  // 삽입 시작 행 찾기 — items.length개의 "연속" 빈 행(A열 기준)이 필요하다.
  // autoClearRequests가 등록완료 건을 clearContent로 지우면 시트 중간에 빈 행 갭이
  // 생기는데, 갭 크기 < 품목 수이면 첫 빈 행부터 연속 setValues 할 때 갭 아래의
  // 활성 요청을 덮어써 대기 예약이 파괴된다(무경고 데이터 유실). 그래서 품목 수만큼
  // 연속으로 비어 있는 구간에만 삽입하고, 그런 구간이 없으면 데이터 끝(lastRow+1)에 append.
  var need = items.length || 1;
  var startRow;
  if (lastRow >= 2) {
    var aCol = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
    var runStart = -1, runLen = 0, foundStart = -1;
    for (var r = 0; r < aCol.length; r++) {
      var cellEmpty = (!aCol[r][0] || String(aCol[r][0]).trim() === "");
      if (cellEmpty) {
        if (runStart < 0) { runStart = r; runLen = 1; } else { runLen++; }
        if (runLen >= need) { foundStart = runStart; break; }
      } else {
        runStart = -1; runLen = 0;
      }
    }
    startRow = (foundStart >= 0) ? foundStart + 2 : lastRow + 1;
  } else {
    startRow = 2;
  }

  for (var i = 0; i < items.length; i++) {
    // 장비명 퍼지 매칭
    var inputName = String(items[i].이름 || "").trim();
    var matchedName = _resolveConfirmRequestPlannedEquipmentName_(
      inputName, equipNames, preservePlannedNames
    );

    var row = startRow + i;
    var rowData = [
      reqID,                              // A: 요청ID
      i === 0 ? req.반출일 : "",          // B: 반출일 (첫 행만)
      i === 0 ? (req.반출시간 || "") : "",// C: 반출시간 (첫 행만)
      i === 0 ? req.반납일 : "",          // D: 반납일 (첫 행만)
      i === 0 ? (req.반납시간 || "") : "",// E: 반납시간 (첫 행만)
      matchedName,              // F: 장비/세트명 (매칭된 이름 또는 원본)
      items[i].수량 || 1,       // G: 수량
      "",                       // H: 확인 (아래에서 채움)
      "",                       // I: 결과
      "",                       // J: 상세
      i === 0 ? (req.예약자명 || "") : "",// K: 예약자명 (첫 행만)
      i === 0 ? resolvedPhone : "",       // L: 연락처 (첫 행만, 고객DB 자동조회)
      i === 0 ? resolvedDiscount : "",  // M: 할인유형 (첫 행만, 카톡 우선 → 고객DB 폴백)
      "",                       // N: 등록
      "",                       // O: 등록상태
      "",                       // P: 거래ID
      i === 0 ? (confirmedRegistrationBootstrap
        ? String(req.비고 || "").normalize("NFKC").trim()
        : _sanitizeConfirmRequestFreeText_(req.비고 || "", 180)) : "",       // Q: 비고
      i === 0 ? (confirmedRegistrationBootstrap
        ? String(req.추가요청 || "").normalize("NFKC").trim()
        : _sanitizeConfirmRequestFreeText_(req.추가요청 || "", 180)) : ""  // R: 추가요청
    ];
    // 날짜/시간(B~E)은 텍스트로 고정 — 시트 타임존이 Asia/Seoul과 다르면
    // 자동 변환된 직렬값이 읽기 시 16:00/1899-LMT 쓰레기가 되므로 원천 차단
    // 빈 행이 예전 세트 구성품/모델선택 행이면 F열에 strict row-level validation이
    // 남아 있어 자유입력/미등록 품목 append가 실패한다. 확인요청 기본 rule(allow invalid)로 되돌린다.
    sheet.getRange(row, 2, 1, 4).setNumberFormat("@");
    var fCellForInsert = sheet.getRange(row, 6);
    if (confirmRequestFRule) fCellForInsert.setDataValidation(confirmRequestFRule);
    else fCellForInsert.clearDataValidations();
    sheet.getRange(row, 1, 1, 18).setValues([rowData]);

    // 첫 행: 굵은 글씨 + 배경색으로 예약 건 구분
    if (i === 0) {
      sheet.getRange(row, 1, 1, 18).setFontWeight("bold").setBackground("#E8F0FE");
    } else {
      sheet.getRange(row, 1, 1, 18).setFontWeight("normal").setBackground(null);
    }
  }
  SpreadsheetApp.flush();

  try {

  var missingScheduleFields = [];
  if (!req.반출일) missingScheduleFields.push("반출일");
  if (!req.반출시간) missingScheduleFields.push("반출시간");
  if (!req.반납일) missingScheduleFields.push("반납일");
  if (!req.반납시간) missingScheduleFields.push("반납시간");
  // 일정 유무와 관계없이 같은 세트 전개·서식 경로를 사용한다.
  // 개별 가용성 계산만 날짜가 필요하며, 미정 일정은 그대로 남긴다.
  sheet.getRange(startRow, 8).setValue("확인");
  SpreadsheetApp.flush();
  _processByReqID(sheet, startRow);
  if (Object.prototype.hasOwnProperty.call(req, "staff_confirmed_exact_set_components")) {
    _applyConfirmedReservationExactSetComponents_(
      sheet,
      reqID,
      req.staff_confirmed_exact_set_components
    );
  }

  // 가용확인 결과 읽기 — 세트 전개로 행이 늘어날 수 있으므로 reqID 기준으로 전체 읽기
  if (aiModelCandidates.length) _applyAiModelCandidatePrompts_(sheet, reqID, aiModelCandidates);
  SpreadsheetApp.flush();
  var results = [];
  var finalTopLevelPlan = [];
  var finalSetComponents = [];
  var finalPeriod = null;
  var sheetLastRow = sheet.getLastRow();
  for (var r = startRow; r <= sheetLastRow; r++) {
    var rowData = sheet.getRange(r, 1, 1, 17).getDisplayValues()[0];
    if (rowData[0] !== reqID) break;  // 다른 reqID가 나오면 종료
    if (!finalPeriod && r === startRow) {
      finalPeriod = {
        start_date: String(rowData[1] || "").trim(),
        start_time: String(rowData[2] || "").trim(),
        end_date: String(rowData[3] || "").trim(),
        end_time: String(rowData[4] || "").trim()
      };
    }
    var equipName = rowData[5];  // F
    if (!equipName) continue;    // 빈 행 스킵
    var finalSetTag = String(rowData[16] || "").trim();
    if (finalSetTag.indexOf("[세트]") !== 0) {
      finalTopLevelPlan.push({ name: String(equipName).trim(), quantity: Number(rowData[6]) || 1 });
    } else {
      finalSetComponents.push({
        set_item: finalSetTag.substring(4).trim(),
        component_item: String(equipName).trim(),
        quantity: Number(rowData[6]) || 1
      });
    }
    results.push({
      장비명: equipName,
      수량: rowData[6],     // G
      결과: rowData[8],     // I
      상세: rowData[9]      // J
    });
  }

  if (customerPendingFence) {
    var stagedPlanMatches = _confirmRequestEquipListEquivalent_(requestedEquipItems,
      finalTopLevelPlan.map(function(item) { return {name: item.name, qty: item.quantity}; }));
    var stagedPeriodMatches = finalPeriod && finalPeriod.start_date === req.반출일 &&
      finalPeriod.start_time === req.반출시간 && finalPeriod.end_date === req.반납일 && finalPeriod.end_time === req.반납시간;
    if (!stagedPlanMatches || !stagedPeriodMatches ||
        !_staffConfirmedSetComponentsEquivalent_(finalSetComponents, req.staff_confirmed_exact_set_components)) {
      var stagedMismatch = new Error("고객 문의 수정의 새 장비·기간·세트 readback이 계획과 다릅니다.");
      stagedMismatch.code = "pending_revision_readback_mismatch";
      throw stagedMismatch;
    }
  }
  var response = {
    reqID: reqID,
    results: results,
    finalSetComponents: finalSetComponents,
    scheduleComplete: req.일정미완성 !== true,
    missingScheduleFields: missingScheduleFields
  };
  if (registeredTradeId) response.matchedRegisteredTradeId = registeredTradeId;
  if (replacedReqIDs.length > 0) {
    // Write-first replacement: the old exact RQ remains authoritative until the
    // staged RQ has been expanded, checked, and read back successfully.
    var cutoverFence = customerPendingFence
      ? _resolveCustomerRequestedPendingRevision_(sheet, req)
      : _resolveStaffConfirmedPendingRequestFence_(sheet, req.staff_confirmed_pending_mutation);
    _assertStaffConfirmedReplacementSourceUnchanged_(
      staffConfirmedPendingFence.group,
      cutoverFence.group
    );
    var expectedReplacedRows = cutoverFence.group.rows.length;
    // Persist notification ancestry before the destructive cutover. If storage
    // fails, the catch below removes only staged rows and keeps the original RQ.
    // An uncertain later cutover keeps this link with the surviving staged RQ.
    if (typeof linkPreRegistrationStockReplacement_ === 'function')
      linkPreRegistrationStockReplacement_(cutoverFence.group.reqID, reqID);
    replacementCutoverAttempted = true;
    replacedRows = _deleteConfirmRequestGroups_(sheet, [cutoverFence.group]);
    if (replacedRows !== expectedReplacedRows) {
      var cutoverCountError = new Error("직원확정 교체 대상 행 수가 cutover 직전에 달라졌습니다.");
      cutoverCountError.code = "pending_request_cutover_uncertain";
      throw cutoverCountError;
    }
    SpreadsheetApp.flush();
    response.replacedReqIDs = replacedReqIDs;
    response.replacedRows = replacedRows;
  }
  if (staffConfirmedPendingFence) {
    response.staff_confirmed_pending_mutation = {
      target_scope: "pending_request",
      target_request_id: staffConfirmedPendingFence.group.reqID,
      expected_before: staffConfirmedPendingFence.expectedBefore,
      expected_period: staffConfirmedPendingFence.expectedPeriod,
      replacement_request_id: reqID,
      final_plan: finalTopLevelPlan,
      final_period: finalPeriod
    };
    if (customerPendingFence) {
      response.customer_requested_pending_revision = response.staff_confirmed_pending_mutation;
      delete response.staff_confirmed_pending_mutation;
    }
  }
  return response;
  } catch (replacementError) {
    if (replacedReqIDs.length > 0 && reqID && !replacementCutoverAttempted) {
      try {
        _deleteConfirmRequestGroups_(sheet, [{ reqID: reqID }]);
        SpreadsheetApp.flush();
      } catch (stagedCleanupError) {}
    }
    if (replacedReqIDs.length > 0 && reqID && replacementCutoverAttempted) {
      replacementError.effectiveRequestId = reqID;
      replacementError.replacedReqIDs = replacedReqIDs.slice();
      replacementError.appliedStages = ["pending_request_replacement"];
      if (!replacementError.code) replacementError.code = "pending_request_cutover_uncertain";
    }
    throw replacementError;
  }
}

function _assertStaffConfirmedReplacementSourceUnchanged_(beforeGroup, currentGroup) {
  if (!beforeGroup || !currentGroup) throw new Error("직원확정 교체 대상 확인요청이 없습니다.");
  var before = {
    name: String(beforeGroup.name || "").normalize("NFKC").trim(),
    phone: _confirmRequestPhoneKey_(beforeGroup.phone),
    discount: String(beforeGroup.discount || "").normalize("NFKC").trim(),
    memo: String(beforeGroup.memo || "").normalize("NFKC").trim(),
    extraRequest: String(beforeGroup.extraRequest || "").normalize("NFKC").trim()
  };
  var current = {
    name: String(currentGroup.name || "").normalize("NFKC").trim(),
    phone: _confirmRequestPhoneKey_(currentGroup.phone),
    discount: String(currentGroup.discount || "").normalize("NFKC").trim(),
    memo: String(currentGroup.memo || "").normalize("NFKC").trim(),
    extraRequest: String(currentGroup.extraRequest || "").normalize("NFKC").trim()
  };
  if (JSON.stringify(before) !== JSON.stringify(current)) {
    throw new Error("직원확정 교체 중 고객/상업 조건이 시트에서 변경되었습니다.");
  }
}


/**
 * 확인요청 수정 — reqID 기준으로 데이터 업데이트 후 가용확인 재실행
 * req: { reqID: "RQ-...", 반출일?, 반출시간?, 반납일?, 반납시간?, 예약자명?, 연락처?, 장비?: [{이름, 수량}] }
 */
/**
 * 확인요청에서 특정 장비 행을 보류 처리 (등록 전 제외용)
 */
function _assertConfirmRequestEditableRows_(targetRows, data) {
  for (var i = 0; i < targetRows.length; i++) {
    var row = data[targetRows[i] - 2] || [];
    var command = String(row[13] || "").trim(); // N: 등록 명령/승인
    var status = String(row[14] || "").trim();  // O: 등록 상태
    var tradeId = String(row[15] || "").trim(); // P: 생성된 거래ID
    if (/^(?:등록|바로등록)$/.test(command) ||
        /등록\s*(?:대기|처리|완료)|개고생2\.0|계약서/.test(status) ||
        tradeId) {
      throw new Error("등록 처리 중이거나 완료된 확인요청은 수정할 수 없습니다.");
    }
  }
}

function excludeEquipFromRequest(req) {
  if (!req.reqID || !req.제외장비 || req.제외장비.length === 0) return { status: "OK", excluded: 0 };

  var mutationLock = LockService.getUserLock();
  var mutationLocked = false;
  try {
  mutationLock.waitLock(10000);
  mutationLocked = true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return { status: "OK", excluded: 0 };

  var data = sheet.getRange(2, 1, lastRow - 1, 17).getValues();
  var excluded = 0;
  var targetRows = [];

  for (var rowIndex = 0; rowIndex < data.length; rowIndex++) {
    if (String(data[rowIndex][0]).trim() === req.reqID) targetRows.push(rowIndex + 2);
  }
  _assertConfirmRequestEditableRows_(targetRows, data);

  for (var i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() !== req.reqID) continue;
    var 장비명 = String(data[i][5] || "").trim();
    if (req.제외장비.indexOf(장비명) >= 0) {
      var row = i + 2;
      // "제외"는 행 단위 전용 마커 — "보류"를 쓰면 registerByReqID의 재등록 리셋이
      // 지워버려서 제외 품목까지 등록됐다 (등록 루프는 거절/보류/제외 모두 스킵)
      sheet.getRange(row, 15).setValue("제외");     // O열
      excluded++;
    }
  }
  SpreadsheetApp.flush();
  return { status: "OK", excluded: excluded };
  } finally {
    if (mutationLocked) mutationLock.releaseLock();
  }
}

/**
 * 확인요청 B~E(날짜/시간) 정상화 — Date 직렬값으로 오염된 셀을
 * "시트에 입력된 그대로"(시트 타임존 기준)의 텍스트로 되돌린다. 1회 실행용.
 * 시트 타임존≠Asia/Seoul 환경에서 생긴 16:00/1899-LMT 오염 복구.
 */
function normalizeConfirmRequestDates() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  if (!sheet || sheet.getLastRow() < 2) return { status: "OK", fixed: 0 };
  var tz = ss.getSpreadsheetTimeZone();
  var n = sheet.getLastRow() - 1;
  var rng = sheet.getRange(2, 2, n, 4); // B~E
  var vals = rng.getValues();
  var fixed = 0;
  for (var i = 0; i < vals.length; i++) {
    for (var c = 0; c < 4; c++) {
      var v = vals[i][c];
      if (!(v instanceof Date)) { vals[i][c] = String(v || ""); continue; }
      var isDateCol = c === 0 || c === 2; // B/D 날짜, C/E 시간
      vals[i][c] = Utilities.formatDate(v, tz, isDateCol ? "yyyy-MM-dd" : "HH:mm");
      fixed++;
    }
  }
  rng.setNumberFormat("@");
  rng.setValues(vals);
  SpreadsheetApp.flush();
  return { status: "OK", fixed: fixed, timezone: tz };
}

/**
 * 확인요청 품목 한 행만 수정 — 이름/수량 변경 시 그 행만 가용성 재확인, 제외 토글 지원.
 * 오늘 대시보드의 품목 단위 편집과 같은 UX를 확인요청 단계에 제공한다.
 * req: { reqID, 장비명, 비고?, 순번?, 새이름?, 수량?, 제외?: true|false, skipCheck?: true }
 *  - 비고/순번: 같은 장비명이 여러 행일 때 정확한 행 지정 (비고=Q열 세트마커, 순번=동명 n번째)
 *  - 제외 마커는 "보류"가 아닌 "제외" — registerByReqID 재등록 리셋이 보류는 지우기 때문
 * 세트 구성품(Q열 "[세트]..." 행)도 동일하게 동작한다.
 */
function updateRequestItem(req) {
  if (!req || !req.reqID || !req.장비명) throw new Error("reqID와 장비명 필수");

  var mutationLock = LockService.getUserLock();
  var mutationLocked = false;
  var sheet = null;
  var needsRecheck = false;
  var result = null;
  try {
  mutationLock.waitLock(10000);
  mutationLocked = true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  sheet = ss.getSheetByName("확인요청");
  if (!sheet) throw new Error("확인요청 시트 없음");
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error("데이터 없음");

  var data = sheet.getRange(2, 1, lastRow - 1, 17).getValues();
  var wantTag = req.비고 !== undefined && req.비고 !== null ? String(req.비고).trim() : null;
  var ordinal = Number(req.순번) || 0;
  var seen = 0;
  var target = -1;
  for (var i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() !== String(req.reqID).trim()) continue;
    // 같은 요청의 등록 상태까지 확인해야 품목 저장이 등록대기/거래ID를 되돌리지 않는다.
    if (String(data[i][5] || "").trim() !== String(req.장비명).trim()) continue;
    if (wantTag !== null && String(data[i][16] || "").trim() !== wantTag) continue;
    if (seen === ordinal) { target = i + 2; break; }
    seen++;
  }
  if (target < 0) throw new Error("품목을 찾을 수 없음: " + req.장비명);
  var requestRows = [];
  for (var requestIndex = 0; requestIndex < data.length; requestIndex++) {
    if (String(data[requestIndex][0] || "").trim() === String(req.reqID).trim()) requestRows.push(requestIndex + 2);
  }
  _assertConfirmRequestEditableRows_(requestRows, data);

  var changed = false;
  var 새이름 = req.새이름 !== undefined && req.새이름 !== null ? String(req.새이름).trim() : "";
  if (새이름 && 새이름 !== String(req.장비명).trim()) {
    sheet.getRange(target, 6).setValue(새이름); // F: 장비/세트명
    changed = true;
  }
  if (req.수량 !== undefined && req.수량 !== null && String(req.수량) !== "") {
    var q = Number(req.수량);
    if (isNaN(q) || q < 1) throw new Error("수량이 올바르지 않음: " + req.수량);
    if (q !== Number(data[target - 2][6])) {
      sheet.getRange(target, 7).setValue(q); // G: 수량
      changed = true;
    }
  }
  if (req.제외 === true) {
    sheet.getRange(target, 15).setValue("제외"); // O열 — 등록 시 이 행만 스킵 (재등록 리셋에도 보존)
  } else if (req.제외 === false) {
    sheet.getRange(target, 15).clearContent();
  }

  if (changed) {
    // 이름/수량이 바뀌었는데 이전 가용 결과를 남기면 거짓 정보가 되므로 I/J는 항상 초기화한다.
    sheet.getRange(target, 9, 1, 2).clearContent(); // I:결과, J:상세
    if (req.skipCheck === true) {
      // 작업자가 재고를 이미 아는 경우 저장만 한다. I열은 비워 두어 이후 확인/등록 경로가
      // 필요할 때 새 값으로 판정할 수 있게 하고, J열에 현재 상태만 설명한다.
      sheet.getRange(target, 10).setValue("가용확인 생략");
      SpreadsheetApp.flush();
    } else {
      SpreadsheetApp.flush();
      // 느린 가용확인은 짧은 시트 쓰기 잠금 밖에서 reqID를 다시 찾아 실행한다.
      needsRecheck = true;
    }
  } else {
    SpreadsheetApp.flush();
  }
  result = { status: "OK", row: target, reChecked: needsRecheck, skippedCheck: changed && req.skipCheck === true };
  } finally {
    if (mutationLocked) mutationLock.releaseLock();
  }
  if (needsRecheck) processByReqID(sheet, req.reqID);
  return result;
}


/**
 * 행 수가 같은 확인요청 수정은 제자리에서 한 번에 쓴다.
 * 예전 구현은 30개 품목이면 deleteRow 30회 + setValues 30회 뒤 전체 재확인을 돌려
 * 저장 한 번이 수십 초까지 늘어났다. 기존 결과는 그대로 두고 이름/수량/세트소속 또는
 * 대여기간이 바뀐 행만 I/J를 비워 processByReqID가 그 행만 다시 계산하게 한다.
 */
function _normalizeConfirmRequestEquipmentForUpdate_(items, targetRows, data, req) {
  req = req || {};
  var existingSetNames = {};
  for (var i = 0; i < targetRows.length; i++) {
    var oldRow = data[targetRows[i] - 2] || [];
    if (String(oldRow[8] || "").trim() === "세트") {
      existingSetNames[String(oldRow[5] || "").trim()] = true;
    }
  }
  var alignedRows = (items || []).length === targetRows.length;
  var inPlaceRows = alignedRows && targetRows.every(function(row, index) { return row === targetRows[0] + index; });
  return (items || []).map(function(item, index) {
    var normalized = {};
    Object.keys(item || {}).forEach(function(key) { normalized[key] = item[key]; });
    var itemName = String(normalized.이름 || "").trim();
    // 감소 검사와 실제 저장이 동일한 세트 소속을 보도록, 생략된 비고를 먼저 확정한다.
    if (normalized.비고 === undefined) {
      var noteRow = data[targetRows[index] - 2] || [];
      var firstNote = (data[targetRows[0] - 2] || [])[16];
      normalized.비고 = String(index === 0
        ? (req.비고 !== undefined ? req.비고 || '' : firstNote || '')
        : (inPlaceRows ? noteRow[16] || '' : ''));
    }
    // 이전 세트 대표명과 이름이 달라졌는데 클라이언트가 오래된 "세트" 플래그를
    // 보내면 단품 가용확인을 건너뛴다. 같은 이름의 기존 헤더만 보존한다.
    if (String(normalized.결과 || "").trim() === "세트") {
      var alignedOldRow = alignedRows ? (data[targetRows[index] - 2] || []) : [];
      var sameAlignedSetHeader = alignedRows &&
        String(alignedOldRow[8] || "").trim() === "세트" &&
        String(alignedOldRow[5] || "").trim() === itemName;
      if (!(sameAlignedSetHeader || (!alignedRows && existingSetNames[itemName]))) {
        normalized.결과 = "";
      }
    }
    return normalized;
  });
}

// F열의 목록은 입력 보조이며 원문 수요의 승인/거절 기준이 아니다.
// 기존 드롭다운 기준은 유지하고, 수정 대상 F셀의 거부만 경고로 바꾼다.
// 가용성/정본 검토는 저장 후 기존 확인 경로에서 수행한다.
function _allowConfirmRequestEquipmentDemand_(sheet, startRow, count) {
  var range = sheet.getRange(startRow, 6, count, 1);
  var hasRule = false;
  var rules = range.getDataValidations().map(function(row) {
    return row.map(function(rule) {
      if (!rule) return null;
      hasRule = true;
      return rule.copy().setAllowInvalid(true).build();
    });
  });
  if (hasRule) range.setDataValidations(rules);
}

function _updateConfirmRequestRowsInPlace_(sheet, targetRows, data, req, items) {
  if (!items || items.length === 0 || targetRows.length !== items.length) return null;
  for (var ci = 1; ci < targetRows.length; ci++) {
    if (targetRows[ci] !== targetRows[0] + ci) return null;
  }

  var firstExisting = data[targetRows[0] - 2];
  var outDate = req.반출일 !== undefined ? req.반출일 : firstExisting[1];
  var outTime = req.반출시간 !== undefined ? req.반출시간 : firstExisting[2];
  var returnDate = req.반납일 !== undefined ? req.반납일 : firstExisting[3];
  var returnTime = req.반납시간 !== undefined ? req.반납시간 : firstExisting[4];
  var customerName = req.예약자명 !== undefined ? req.예약자명 : firstExisting[10];
  var phone = req.연락처 !== undefined ? req.연락처 : firstExisting[11];
  var discount = req.할인유형 !== undefined ? req.할인유형 : firstExisting[12];
  var note = req.비고 !== undefined ? req.비고 : firstExisting[16];
  var extraRequest = req.추가요청 !== undefined ? _sanitizeConfirmRequestFreeText_(req.추가요청, 180) : firstExisting[17];

  var scheduleChanged =
    _confirmRequestDateKey_(firstExisting[1]) !== _confirmRequestDateKey_(outDate) ||
    _confirmRequestTimeKey_(firstExisting[2]) !== _confirmRequestTimeKey_(outTime) ||
    _confirmRequestDateKey_(firstExisting[3]) !== _confirmRequestDateKey_(returnDate) ||
    _confirmRequestTimeKey_(firstExisting[4]) !== _confirmRequestTimeKey_(returnTime);
  var metadataChanged =
    String(firstExisting[10] || "") !== String(customerName || "") ||
    String(firstExisting[11] || "") !== String(phone || "") ||
    String(firstExisting[12] || "") !== String(discount || "") ||
    String(firstExisting[17] || "") !== String(extraRequest || "");

  var writeRows = [];
  var exclusionWrites = [];
  var availabilityChangedCount = 0;
  var anyItemChanged = false;
  for (var i = 0; i < items.length; i++) {
    var oldRow = data[targetRows[i] - 2];
    var itemName = String(items[i].이름 || "").trim();
    var itemQty = Number(items[i].수량) || 1;
    var itemResult = String(items[i].결과 || "").trim() === "세트" ? "세트" : "";
    var itemNote = items[i].비고 !== undefined
      ? String(items[i].비고 || "")
      : (i === 0 ? String(note || "") : String(oldRow[16] || ""));
    var itemExcluded = items[i].제외 === true;
    var oldResult = String(oldRow[8] || "");
    var oldStatus = String(oldRow[14] || "");
    var oldIsSet = oldResult.trim() === "세트";
    var availabilityChanged = scheduleChanged ||
      String(oldRow[5] || "").trim() !== itemName ||
      Number(oldRow[6] || 1) !== itemQty ||
      String(oldRow[16] || "") !== itemNote ||
      oldIsSet !== (itemResult === "세트");
    var exclusionChanged = (oldStatus.trim() === "제외") !== itemExcluded;
    if (availabilityChanged) availabilityChangedCount++;
    if (availabilityChanged || exclusionChanged) anyItemChanged = true;
    if (exclusionChanged) exclusionWrites.push({ row: targetRows[i], value: itemExcluded ? "제외" : "" });

    var preservedResult = availabilityChanged ? itemResult : oldResult;
    var preservedDetail = availabilityChanged
      ? (req.skipCheck === true ? "가용확인 생략" : "")
      : oldRow[9];
    var nextStatus = itemExcluded ? "제외" : (oldStatus.trim() === "제외" ? "" : oldStatus);
    writeRows.push([
      req.reqID,
      i === 0 ? outDate : "", i === 0 ? outTime : "",
      i === 0 ? returnDate : "", i === 0 ? returnTime : "",
      itemName, itemQty,
      oldRow[7], preservedResult, preservedDetail,
      i === 0 ? customerName : "", i === 0 ? phone : "",
      i === 0 ? discount : "", oldRow[13], nextStatus, oldRow[15],
      itemNote,
      i === 0 ? extraRequest : ""
    ]);
  }

  if (scheduleChanged || metadataChanged || anyItemChanged) {
    _allowConfirmRequestEquipmentDemand_(sheet, targetRows[0], items.length);
    sheet.getRange(targetRows[0], 2, items.length, 4).setNumberFormat("@");
    // 등록 워커가 소유하는 N/O/P는 절대 스냅샷으로 덮지 않는다. 편집 데이터 A:M과
    // 비고/추가요청 Q:R만 일괄 기록하고, O열은 제외 토글이 실제로 바뀐 행만 쓴다.
    sheet.getRange(targetRows[0], 1, items.length, 13).setValues(writeRows.map(function(row) { return row.slice(0, 13); }));
    sheet.getRange(targetRows[0], 17, items.length, 2).setValues(writeRows.map(function(row) { return row.slice(16, 18); }));
    exclusionWrites.forEach(function(entry) { sheet.getRange(entry.row, 15).setValue(entry.value); });
    sheet.getRange(targetRows[0], 1, 1, 18).setFontWeight("bold").setBackground("#E8F0FE");
    if (items.length > 1) {
      sheet.getRange(targetRows[0] + 1, 1, items.length - 1, 18).setFontWeight("normal").setBackground(null);
    }
  }

  return {
    firstRow: targetRows[0],
    recheck: availabilityChangedCount > 0 && req.skipCheck !== true,
    scheduleChanged: scheduleChanged,
    availabilityChanged: availabilityChangedCount,
    changed: scheduleChanged || metadataChanged || anyItemChanged
  };
}

/** 전체 목록 재작성 중 빠진 품목을 삭제 의사로 추측하지 않는다.
 * 현재 잠금 안의 원본 수량과 정확히 맞는 감소 내역/근거가 있어야만 축소한다.
 * 세트 구성품은 대표 품목 수량으로 검증하며 재전개 시 중복 합산하지 않는다. */
function _assertConfirmRequestEquipmentReductions_(req, items, targetRows, data) {
  var before = Object.create(null);
  var after = Object.create(null);
  function add_(map, name, qty, note, excluded) {
    name = String(name || '').trim();
    if (!name || excluded || /^\s*\[세트\]/.test(String(note || ''))) return;
    var count = Number(qty);
    if (!isFinite(count) || count <= 0 || Math.floor(count) !== count) {
      throw new Error('확인요청 장비 수량이 올바르지 않습니다: ' + name);
    }
    map[name] = (map[name] || 0) + count;
  }
  targetRows.forEach(function(rowNum) {
    var row = data[rowNum - 2] || [];
    add_(before, row[5], row[6], row[16], String(row[14] || '').trim() === '제외');
  });
  items.forEach(function(item) { add_(after, item.이름, item.수량, item.비고, item.제외 === true); });
  var reductions = req.equipmentReductions === undefined ? [] : req.equipmentReductions;
  if (!Array.isArray(reductions)) throw new Error('equipmentReductions는 정확한 감소 내역 배열이어야 합니다');
  var acknowledged = Object.create(null);
  reductions.forEach(function(entry) {
    var name = String(entry && entry.name || '').trim();
    if (!entry || !name || acknowledged[name] || typeof entry.reason !== 'string' || !entry.reason.trim() ||
        entry.reason.length > 500 || typeof entry.beforeQty !== 'number' || typeof entry.afterQty !== 'number' ||
        entry.beforeQty !== before[name] || entry.afterQty !== (after[name] || 0) ||
        !(entry.beforeQty > entry.afterQty) || entry.afterQty < 0) {
      throw new Error('equipmentReductions 감소 내역/근거가 현재 요청과 다릅니다: ' + name);
    }
    acknowledged[name] = true;
  });
  var missing = Object.keys(before).filter(function(name) {
    return (after[name] || 0) < before[name] && !acknowledged[name];
  });
  if (missing.length) {
    throw new Error('기존 요청 장비 감소를 확인해야 합니다: ' + missing.map(function(name) {
      return name + ' ' + before[name] + '→' + (after[name] || 0);
    }).join(', ') + '. 누락이면 전체 목록을 복원하세요. 명시적 변경이면 equipmentReductions에 name/beforeQty/afterQty/reason을 전달하세요.');
  }
}

function _updateRequestUnderLock_(req) {
  if (!req.reqID) throw new Error("reqID 필수");

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("확인요청");
  if (!sheet) throw new Error("확인요청 시트 없음");

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error("데이터 없음");

  var data = sheet.getRange(2, 1, lastRow - 1, 18).getValues();
  var targetRows = [];
  for (var i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() === req.reqID) {
      targetRows.push(i + 2);
    }
  }
  if (targetRows.length === 0) throw new Error("요청ID를 찾을 수 없음: " + req.reqID);
  _assertConfirmRequestEditableRows_(targetRows, data);

  var firstRow = targetRows[0];

  // 장비 목록 변경: 수정본 저장/검증 후에만 기존 요청 행을 교체한다.
  if (req.장비 && req.장비.length > 0) {
    var items = _normalizeConfirmRequestEquipmentForUpdate_(req.장비, targetRows, data, req);
    _assertConfirmRequestEquipmentReductions_(req, items, targetRows, data);
    var inPlace = _updateConfirmRequestRowsInPlace_(sheet, targetRows, data, req, items);
    if (inPlace) {
      return {
        reqID: req.reqID,
        action: "수정",
        items: items.length,
        recheck: inPlace.recheck,
        skippedCheck: inPlace.availabilityChanged > 0 && req.skipCheck === true,
        inPlace: true,
        changed: inPlace.changed,
        changedAvailabilityRows: inPlace.availabilityChanged
      };
    }

    // 기존 데이터에서 날짜/시간/예약자명/연락처 가져오기 (req에 없으면)
    var origFirst = data[targetRows[0] - 2];
    var 반출일 = req.반출일 || origFirst[1];
    var 반출시간 = req.반출시간 !== undefined ? req.반출시간 : origFirst[2];
    var 반납일 = req.반납일 || origFirst[3];
    var 반납시간 = req.반납시간 !== undefined ? req.반납시간 : origFirst[4];
    // updateRequest는 입력 경로의 정규화를 우회해 24:00·분 단위 시각을 시트에
    // 심을 수 있었다. 병합된 최종 일시를 같은 경계로 정규화한 뒤에만 쓴다.
    var 수정시간창 = _normalizeConfirmRequestWindowFields_(반출일, 반출시간, 반납일, 반납시간);
    반출일 = 수정시간창.반출일;
    반출시간 = 수정시간창.반출시간;
    반납일 = 수정시간창.반납일;
    반납시간 = 수정시간창.반납시간;
    var 예약자명 = req.예약자명 !== undefined ? req.예약자명 : origFirst[10];
    var 연락처 = req.연락처 !== undefined ? req.연락처 : origFirst[11];
    // 할인유형(M, idx12)·비고(Q, idx16)는 장비 목록 변경 시에도 보존해야 한다.
    // 예전엔 빈값으로 덮어써서 등록 시 계약마스터 할인유형이 "일반"으로 초기화 →
    // 학생/단골 고객이 정가 계약서를 받는 과청구 버그가 있었다.
    var 할인유형 = req.할인유형 !== undefined ? req.할인유형 : origFirst[12];
    var 비고 = req.비고 !== undefined ? req.비고 : origFirst[16];
    var 추가요청 = req.추가요청 !== undefined ? req.추가요청 : origFirst[17];

    // 원본은 남겨 둔 채 items.length개의 연속 빈 행에 수정본을 먼저 저장한다.
    // (_insertAndCheckRequest와 동일한 이유: 중간 갭에 연속 삽입하면 아래 활성 요청을 덮어씀)
    var newLastRow = sheet.getLastRow();
    var need = items.length || 1;
    var startRow;
    if (newLastRow >= 2) {
      var emptyCandidates = sheet.getRange(2, 1, newLastRow - 1, 18).getValues();
      var runStart = -1, runLen = 0, foundStart = -1;
      for (var r = 0; r < emptyCandidates.length; r++) {
        var cellEmpty = emptyCandidates[r].every(function(value) { return value === "" || value === null; });
        if (cellEmpty) {
          if (runStart < 0) { runStart = r; runLen = 1; } else { runLen++; }
          if (runLen >= need) { foundStart = runStart; break; }
        } else {
          runStart = -1; runLen = 0;
        }
      }
      startRow = (foundStart >= 0) ? foundStart + 2 : newLastRow + 1;
    } else {
      startRow = 2;
    }

    var replacementRows = [];
    for (var j = 0; j < items.length; j++) {
      // 수정창은 현재 선택된 세트 구성품을 모두 보낸다. I열의 세트 헤더와 Q열의
      // "[세트]..." 소속 마커를 같이 복원해야 재확인·등록 때 구성품이 단품으로
      // 풀리거나 세트마스터 기본 구성으로 되돌아가지 않는다.
      var itemResult = String(items[j].결과 || "").trim() === "세트" ? "세트" : "";
      var itemNote = items[j].비고 !== undefined
        ? String(items[j].비고 || "")
        : (j === 0 ? 비고 : "");
      var itemStatus = items[j].제외 === true ? "제외" : "";
      replacementRows.push([
        req.reqID,
        j === 0 ? 반출일 : "", j === 0 ? 반출시간 : "",
        j === 0 ? 반납일 : "", j === 0 ? 반납시간 : "",
        items[j].이름, items[j].수량 || 1,
        "", itemResult, "",
        j === 0 ? 예약자명 : "", j === 0 ? 연락처 : "",
        j === 0 ? 할인유형 : "", "", itemStatus, "",
        itemNote,
        j === 0 ? 추가요청 : ""
      ]);
    }
    var replacementWriteAttempted = false;
    var replacementCutoverAttempted = false;
    try {
    _allowConfirmRequestEquipmentDemand_(sheet, startRow, items.length);
    // 날짜/시간(B~E)은 텍스트로 고정하고 전체 요청을 한 번에 쓴다.
    sheet.getRange(startRow, 2, items.length, 4).setNumberFormat("@");
    replacementWriteAttempted = true;
    sheet.getRange(startRow, 1, items.length, 18).setValues(replacementRows);
    sheet.getRange(startRow, 1, 1, 18).setFontWeight("bold").setBackground("#E8F0FE");
    if (items.length > 1) {
      sheet.getRange(startRow + 1, 1, items.length - 1, 18).setFontWeight("normal").setBackground(null);
    }
    SpreadsheetApp.flush();

    if (JSON.stringify(sheet.getRange(startRow, 1, items.length, 18).getValues()) !== JSON.stringify(replacementRows)) {
      throw new Error('확인요청 수정본 저장 readback 불일치');
    }
    // 잠금 밖의 수동/등록 변경도 삭제 직전 전체 원본 행으로 재검증한다.
    var currentData = sheet.getRange(2, 1, sheet.getLastRow() - 1, 18).getValues();
    _assertConfirmRequestEditableRows_(targetRows, currentData);
    targetRows.forEach(function(rowNum) {
      if (JSON.stringify(currentData[rowNum - 2]) !== JSON.stringify(data[rowNum - 2])) {
        throw new Error('확인요청 원본이 수정본 저장 중 변경되었습니다');
      }
    });
    replacementCutoverAttempted = true;
    // 행 수가 달라진 경우에도 연속 요청 묶음은 한 번에 삭제한다. 30행을 deleteRow
    // 30회 호출하면 시트 전체 행 이동도 30번 발생한다.
    var contiguousTargetRows = true;
    for (var d = 1; d < targetRows.length; d++) {
      if (targetRows[d] !== targetRows[0] + d) { contiguousTargetRows = false; break; }
    }
    if (contiguousTargetRows) {
      sheet.deleteRows(targetRows[0], targetRows.length);
    } else {
      for (var deleteIndex = targetRows.length - 1; deleteIndex >= 0; deleteIndex--) {
        sheet.deleteRow(targetRows[deleteIndex]);
      }
    }
    SpreadsheetApp.flush();

    startRow -= targetRows.filter(function(rowNum) { return rowNum < startRow; }).length;
    } catch (replacementError) {
      if (!replacementCutoverAttempted && replacementWriteAttempted) {
        // setValues도 부분 적용될 수 있다. 원본은 그대로 두고, 이 호출이 예약한
        // 빈 범위의 자기 요청 행만 치운다. 삭제 시도 후에는 유일한 수정본을 보존한다.
        try {
          var stagedIds = sheet.getRange(startRow, 1, items.length, 1).getValues();
          if (!stagedIds.every(function(row) { return !row[0] || String(row[0]).trim() === req.reqID; })) {
            throw new Error('수정본 정리 범위가 다른 요청으로 변경되었습니다');
          }
          sheet.getRange(startRow, 1, items.length, 18).clearContent();
          SpreadsheetApp.flush();
        } catch (cleanupError) {
          replacementError.stagedCleanupError = cleanupError.message;
          replacementError.outcomeUnknown = true;
        }
      }
      if (replacementCutoverAttempted) {
        replacementError.outcomeUnknown = true;
        replacementError.effectiveRequestId = req.reqID;
        replacementError.appliedStages = ['pending_request_update'];
      }
      throw replacementError;
    }

    // skipCheck: 사장이 "이 장비는 재고 있는 거 안다"는 경우 가용확인을 건너뛴다.
    // 세트 전개·가용판정은 이후 '바로 등록' 시 registerByReqID가 한 번에 처리하므로 안전하다.
    if (req.skipCheck) {
      return { reqID: req.reqID, action: "수정", items: items.length, recheck: false, skippedCheck: true };
    }

    // 가용확인 재실행
    sheet.getRange(startRow, 8).setValue("확인");
    SpreadsheetApp.flush();

    return { reqID: req.reqID, action: "수정", items: items.length, recheck: true };
  }

  // 장비 변경 없이 날짜/시간/예약자명/연락처만 수정. 전달됐다는 이유만으로 변경으로
  // 취급하면 수정창이 항상 날짜 재확인을 돌린다. 실제 값이 달라진 셀만 한 번에 저장한다.
  var changed = [];
  var firstValues = data[firstRow - 2].slice(0, 18);
  function updateFieldIfChanged_(index, label, incoming, keyFn) {
    if (incoming === undefined) return;
    var current = firstValues[index];
    var normalize = keyFn || function(v) { return String(v === null || v === undefined ? "" : v); };
    if (normalize(current) === normalize(incoming)) return;
    firstValues[index] = incoming;
    changed.push(label);
  }
  updateFieldIfChanged_(1, "반출일", req.반출일, _confirmRequestDateKey_);
  updateFieldIfChanged_(2, "반출시간", req.반출시간, _confirmRequestTimeKey_);
  updateFieldIfChanged_(3, "반납일", req.반납일, _confirmRequestDateKey_);
  updateFieldIfChanged_(4, "반납시간", req.반납시간, _confirmRequestTimeKey_);
  updateFieldIfChanged_(10, "예약자명", req.예약자명);
  updateFieldIfChanged_(11, "연락처", req.연락처);
  updateFieldIfChanged_(12, "할인유형", req.할인유형); // M열
  if (req.추가요청 !== undefined) {
    updateFieldIfChanged_(17, "추가요청", _sanitizeConfirmRequestFreeText_(req.추가요청, 180));
  }

  if (changed.length > 0) {
    var dateChanged = changed.some(function(c) { return ["반출일","반출시간","반납일","반납시간"].includes(c); });
    if (dateChanged) {
      sheet.getRange(firstRow, 2, 1, 4).setNumberFormat("@");
      sheet.getRange(firstRow, 2, 1, 4).setValues([[firstValues[1], firstValues[2], firstValues[3], firstValues[4]]]);
    }
    if (changed.some(function(c) { return ["예약자명","연락처","할인유형"].includes(c); })) {
      sheet.getRange(firstRow, 11, 1, 3).setValues([[firstValues[10], firstValues[11], firstValues[12]]]);
    }
    if (changed.indexOf("추가요청") >= 0) sheet.getRange(firstRow, 18).setValue(firstValues[17]);
  }

  // 날짜/시간이 실제로 변경된 경우에만 가용확인 재실행
  var needRecheck = changed.some(function(c) { return ["반출일","반출시간","반납일","반납시간"].includes(c); });
  if (needRecheck) {
    // 결과 초기화 — 요청 행을 한 줄씩 지우지 않고 RangeList 한 번으로 처리한다.
    var resultRanges = [];
    for (var t = 0; t < targetRows.length; t++) {
      resultRanges.push("I" + targetRows[t] + ":J" + targetRows[t]);
    }
    if (resultRanges.length) sheet.getRangeList(resultRanges).clearContent();
    sheet.getRange(firstRow, 8).setValue("확인");
  }

  return { reqID: req.reqID, action: "수정", changed: changed, recheck: needRecheck };
}

function updateRequest(req) {
  if (!req || !req.reqID) throw new Error("reqID 필수");

  // 확인요청 입력/세트전개가 사용하는 전용 UserLock과 같은 락을 써서 행 번호가
  // 서로 밀리지 않게 한다. 반출·반납 카드의 ScriptLock과는 분리한다.
  var mutationLock = LockService.getUserLock();
  var mutationLocked = false;
  var result;
  try {
    mutationLock.waitLock(10000);
    mutationLocked = true;
    result = _updateRequestUnderLock_(req);
  } finally {
    if (mutationLocked) mutationLock.releaseLock();
  }

  if (result && result.recheck) {
    var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("확인요청");
    processByReqID(sheet, req.reqID);
  }
  return result;
}


/**
 * 확인요청 삭제 — reqID의 모든 행 삭제
 */
function deleteRequest(reqID) {
  if (!reqID) throw new Error("reqID 필수");

  var mutationLock = LockService.getUserLock();
  var mutationLocked = false;
  try {
  mutationLock.waitLock(10000);
  mutationLocked = true;
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("확인요청");
  if (!sheet) throw new Error("확인요청 시트 없음");

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error("데이터 없음");

  var data = sheet.getRange(2, 1, lastRow - 1, 16).getValues();
  var targetRows = [];
  for (var i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() === reqID) {
      targetRows.push(i + 2);
    }
  }
  if (targetRows.length === 0) throw new Error("요청ID를 찾을 수 없음: " + reqID);
  _assertConfirmRequestEditableRows_(targetRows, data);

  // 아래부터 삭제
  for (var d = targetRows.length - 1; d >= 0; d--) {
    sheet.deleteRow(targetRows[d]);
  }

  return { reqID: reqID, action: "삭제", deletedRows: targetRows.length };
  } finally {
    if (mutationLocked) mutationLock.releaseLock();
  }
}

/**
 * 거래(예약) 완전 삭제 — 계약마스터 + 스케줄상세 시트 행과 Supabase(trades/schedule_items) 행을
 * 모두 제거한다. 취소(cancelContract: 취소상태로 남김)와 달리 되돌릴 수 없다. 예시/테스트 데이터 정리용.
 * 확인요청 행은 건드리지 않는다(그건 deleteRequest 담당).
 */
function deleteTrade(tradeId) {
  var tid = String(tradeId || "").trim();
  if (!tid) throw new Error("tradeId 필수");
  var deleteLock = LockService.getScriptLock();
  var deleteLocked = false;
  try {
  deleteLock.waitLock(10000);
  deleteLocked = true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (isDashboardTradeCheckoutStarted_(ss, tid)) {
    throw new Error("이미 반출된 거래는 완전삭제할 수 없습니다. 반납 기준선과 감사 기록을 보존해야 합니다: " + tid);
  }

  // 1) 스케줄상세 행 삭제 (B열 = 거래ID) — 아래부터
  var deletedSched = 0;
  var schedSheet = ss.getSheetByName("스케줄상세");
  if (schedSheet && schedSheet.getLastRow() >= 2) {
    var sd = schedSheet.getRange(2, 1, schedSheet.getLastRow() - 1, 2).getValues();
    for (var i = sd.length - 1; i >= 0; i--) {
      if (String(sd[i][1]).trim() === tid) { schedSheet.deleteRow(i + 2); deletedSched++; }
    }
  }

  // 2) 계약마스터 행 삭제 (A열 = 거래ID) — 아래부터
  var deletedContract = 0;
  var contractSheet = ss.getSheetByName("계약마스터");
  if (contractSheet && contractSheet.getLastRow() >= 2) {
    var cd = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 1).getValues();
    for (var j = cd.length - 1; j >= 0; j--) {
      if (String(cd[j][0]).trim() === tid) { contractSheet.deleteRow(j + 2); deletedContract++; }
    }
  }

  if (deletedSched === 0 && deletedContract === 0) {
    throw new Error("거래ID를 찾을 수 없음: " + tid);
  }

  // 3) 개고생2.0 거래내역 행도 있으면 삭제 (취소 로직과 동일 — best-effort)
  try {
    var 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
    if (개고생URL) {
      var 거래시트 = SpreadsheetApp.openByUrl(개고생URL).getSheetByName("거래내역");
      if (거래시트 && 거래시트.getLastRow() >= 2) {
        var ids = 거래시트.getRange(2, 5, 거래시트.getLastRow() - 1, 1).getValues(); // E열 거래ID
        for (var k = ids.length - 1; k >= 0; k--) {
          if (String(ids[k][0]).trim() === tid) 거래시트.deleteRow(k + 2);
        }
      }
    }
  } catch (kErr) { Logger.log("개고생 거래내역 삭제 실패(계속): " + kErr.message); }

  // 4) 계약서 파일 휴지통 (있으면)
  var trashed = 0;
  try { trashed = trashContractFilesForTrade_(tid) || 0; } catch (fErr) {}

  // 5) Supabase 행 삭제 — 앱은 Supabase를 읽으므로 여기서 지워야 화면에서 사라진다.
  var supa = null;
  try { supa = supaDeleteTrade_(tid); } catch (sErr) { supa = { ok: false, error: String(sErr && sErr.message || sErr) }; }

  // 6) 캐시 무효화
  try { invalidateDashboardCacheForTrade_(tid); } catch (c1) {}
  try { invalidateTimelineCache(); } catch (c2) {}

  return { status: "OK", tradeId: tid, deletedContract: deletedContract, deletedSchedule: deletedSched, trashedFiles: trashed, supabase: supa };
  } finally {
    if (deleteLocked) try { deleteLock.releaseLock(); } catch (deleteReleaseErr) {}
  }
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 가용 확인 — 같은 요청ID 일괄 처리
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 특정 행의 요청ID를 기준으로 같은 ID의 모든 행을 일괄 확인
 */
function processByReqID(sheet, triggerRowOrReqID) {
  // 확인요청 전개끼리만 직렬화한다. 대시보드 카드의 짧은 ScriptLock 임계구역과
  // 분리해 가용확인 전체 시트 스캔/행 삽입이 현장 반출·반납을 막지 않게 한다.
  var lock = LockService.getUserLock();
  try {
    lock.waitLock(30000);
  } catch (e) {
    if (typeof triggerRowOrReqID === "number") {
      sheet.getRange(triggerRowOrReqID, 9).setValue("⏳ 확인대기");
    }
    throw new Error("가용확인 대기시간을 초과했습니다. 저장 내용은 유지되며 다시 시도해야 합니다.");
  }

  try {
  var triggerRow = triggerRowOrReqID;
  if (typeof triggerRowOrReqID === "string") {
    var targetReqID = String(triggerRowOrReqID).trim();
    var lastRow = sheet.getLastRow();
    var ids = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, 1).getValues() : [];
    triggerRow = -1;
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || "").trim() === targetReqID) {
        triggerRow = i + 2;
        break;
      }
    }
    if (triggerRow < 2) throw new Error("가용확인 요청ID를 찾을 수 없음: " + targetReqID);
  }
  return _processByReqID(sheet, triggerRow);
  } finally {
    lock.releaseLock();
    if(typeof flushPreRegistrationStockAlerts==='function')flushPreRegistrationStockAlerts();
  }
}

function _processByReqID(sheet, triggerRow) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schedSheet = ss.getSheetByName("스케줄상세");
  const equipSheet = ss.getSheetByName("장비마스터");
  const setSheet = ss.getSheetByName("세트마스터");

  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return;

  const allData = sheet.getRange(2, 1, lastRow - 1, 17).getValues();
  // 시간 컬럼은 displayValue로 대체 (1899 timezone 이슈 방지)
  var allDisplayData = sheet.getRange(2, 1, lastRow - 1, 17).getDisplayValues();
  for (var di = 0; di < allData.length; di++) { allData[di][2] = allDisplayData[di][2]; allData[di][4] = allDisplayData[di][4]; }
  const triggerReqID = allData[triggerRow - 2][0]; // A열: 요청ID

  if (!triggerReqID) {
    // 요청ID 없으면 해당 행만 처리
    checkSingleRow(sheet, triggerRow, allData, triggerRow - 2, schedSheet, equipSheet, setSheet);
    return;
  }

  // ── 같은 요청ID의 첫 행에서 날짜 정보 가져오기 ──
  let 반출일, 반출시간, 반납일, 반납시간;
  var partialScheduleRow = null;
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] !== triggerReqID) continue;
    if (!partialScheduleRow) partialScheduleRow = allData[i];
    if (allData[i][1]) {
      반출일 = allData[i][1];
      반출시간 = allData[i][2];
      반납일 = allData[i][3];
      반납시간 = allData[i][4];
      break;
    }
  }
  if (!반출일 && partialScheduleRow) {
    반출일 = partialScheduleRow[1];
    반출시간 = partialScheduleRow[2];
    반납일 = partialScheduleRow[3];
    반납시간 = partialScheduleRow[4];
  }

  // 수동 편집으로 들어온 24:00·분 단위 시각을 입력 경로와 같은 경계로 맞춘다.
  // 재확인은 가용성 계산이 목적이므로 형식이 깨진 값이면 기존 동작(원본 그대로)을 보존한다.
  if (반출일 && 반납일) {
    try {
      const 확인시간창 = _normalizeConfirmRequestWindowFields_(반출일, 반출시간, 반납일, 반납시간);
      반출일 = 확인시간창.반출일;
      반출시간 = 확인시간창.반출시간;
      반납일 = 확인시간창.반납일;
      반납시간 = 확인시간창.반납시간;
    } catch (normErr) {
      Logger.log("재확인 시간 정규화 생략(" + triggerReqID + "): " + normErr.message);
    }
  }

  // ── 같은 요청ID의 모든 행 수집 ──
  let expandedRows = false;
  var reqRows = [];
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] !== triggerReqID) continue;
    reqRows.push({ idx: i, row: i + 2, 장비명: allData[i][5], 수량: allData[i][6] || 1, result: allData[i][8] });
  }

  // ── 재확인 시 과거 "❌ 등록 불가" 배너는 무효 → 지운다 ──
  // 가용 재확인을 돌리면 결과가 새로 계산되므로, 예전 등록 실패로 남은 O열 배너가 그대로
  // 붙어 있으면 사장님이 "자꾸 등록 불가로 뜬다"고 오해한다. 제외/등록완료/등록대기/보류/거절
  // 같은 실제 상태는 건드리지 않고, 전이성 실패 배너("❌ 등록 불가…")만 정리한다.
  for (let ci = 0; ci < allData.length; ci++) {
    if (allData[ci][0] !== triggerReqID) continue;
    if (/^❌\s*등록\s*불가/.test(String(allData[ci][14] || ""))) {
      sheet.getRange(ci + 2, 15).clearContent().setBackground(null);
    }
  }

  // 세트마스터 A열 이름 목록 (한번만 읽기)
  var setMasterNames = new Set();
  if (setSheet.getLastRow() >= 2) {
    setSheet.getRange(2, 1, setSheet.getLastRow() - 1, 1).getValues().flat()
      .forEach(function(n) { if (n) setMasterNames.add(n.toString().trim()); });
  }

  function isMainSetRowForFormatting_(result, equipName, qTag) {
    var cleanEquip = String(equipName || "").trim();
    var cleanQ = String(qTag || "").trim();
    if (!cleanEquip || cleanQ.indexOf("[세트]") === 0) return false;
    if (String(result || "").trim() === "세트") return true;
    if (setMasterNames.has(cleanEquip)) return true;
    return getSetComponents(cleanEquip, setSheet).length > 0;
  }

  // 첫 행 서식 (예약 건 구분). 기존 세트 초록 서식은 여기서 지우지 않는다.
  if (reqRows.length > 0) {
    sheet.getRange(reqRows[0].row, 1, 1, 18).setFontWeight("bold").setBackground("#E8F0FE");
  }

  // ── 변경된 세트의 구성품만 삭제 (다른 세트/장비는 보존) ──
  // 1) 현재 reqID의 세트 헤더 이름 수집 (Q열이 비어있는 행 = 세트 헤더 또는 개별 장비)
  var currentSetNames = new Set();
  for (let r = 0; r < reqRows.length; r++) {
    var rName = reqRows[r].장비명;
    if (rName && getSetComponents(rName, setSheet).length > 0) {
      currentSetNames.add(rName);
    }
  }

  // 2) 고아 구성품 삭제: Q열 "[세트]XXX"에서 XXX가 현재 세트 헤더에 없는 것만 삭제
  var lastRowBeforeClean = sheet.getLastRow();
  var deletedAny = false;
  if (lastRowBeforeClean >= 2) {
    var qCol = sheet.getRange(2, 17, lastRowBeforeClean - 1, 1).getValues();
    var aCol = sheet.getRange(2, 1, lastRowBeforeClean - 1, 1).getValues();
    var fCol = sheet.getRange(2, 6, lastRowBeforeClean - 1, 1).getValues();
    for (let ci = qCol.length - 1; ci >= 0; ci--) {
      var qVal = String(qCol[ci][0]);
      if (String(aCol[ci][0]).trim() !== triggerReqID) continue;
      if (qVal.indexOf("[세트]") !== 0) continue;
      var belongsTo = qVal.substring(4); // "[세트]" 이후 = 소속 세트명
      var componentName = String(fCol[ci][0] || "").trim();
      if (!componentName || !currentSetNames.has(belongsTo)) {
        // 빈 구성품이거나 이 구성품의 소속 세트가 현재 없음 → 삭제 대상
        sheet.deleteRow(ci + 2);
        deletedAny = true;
      }
    }
  }
  if (deletedAny) SpreadsheetApp.flush();

  // 3) 삭제 발생 시 reqRows 재구성
  if (deletedAny) {
    var refreshLastRow = sheet.getLastRow();
    var refreshData = sheet.getRange(2, 1, refreshLastRow - 1, 18).getValues();
    reqRows = [];
    for (let i = 0; i < refreshData.length; i++) {
      if (String(refreshData[i][0]).trim() === triggerReqID) {
        reqRows.push({
          row: i + 2,
          장비명: String(refreshData[i][5]).trim(),
          수량: refreshData[i][6] || 1,
          result: String(refreshData[i][8]).trim()
        });
      }
    }
  }

  // 4) I/J 결과: 이미 결과가 있는 행은 보존, 새 행만 확인 대상
  //    (고아 구성품 삭제로 인해 새로 펼쳐질 세트의 결과만 비어있음)

  // 5) reqRows 최종 재구성
  var finalLastRow = sheet.getLastRow();
  var finalData = sheet.getRange(2, 1, finalLastRow - 1, 18).getValues();
  reqRows = [];
  for (let i = 0; i < finalData.length; i++) {
    if (String(finalData[i][0]).trim() === triggerReqID) {
      reqRows.push({
        row: i + 2,
        장비명: String(finalData[i][5]).trim(),
        수량: finalData[i][6] || 1,
        result: String(finalData[i][8]).trim(),
        qTag: String(finalData[i][16]).trim()
      });
    }
  }

  // 세트 펼침: 아래에서 위로 처리 (행 삽입으로 인한 번호 밀림 방지)
  // + 단일 품목도 세트마스터에 있으면 F열 초록 표시
  var firstRowNum = reqRows.length > 0 ? reqRows[0].row : null;
  for (let r = reqRows.length - 1; r >= 0; r--) {
    var ri = reqRows[r];
    if (!ri.장비명) continue;
    if (ri.qTag.indexOf("[세트]") === 0) continue; // 기존 구성품 행은 스킵 (펼침 불필요)

    // 확인 자동 채우기
    if (sheet.getRange(ri.row, 8).getValue() !== "확인") {
      sheet.getRange(ri.row, 8).setValue("확인");
    }

    // 세트인지 확인 → 이 헤더의 구성품이 아직 없는 경우만 펼침.
    // 판정은 위치 기반: 전개된 구성품은 항상 헤더 바로 아래에 삽입되므로,
    // 헤더 바로 아래 행이 이 세트의 구성품이면 이미 전개된 헤더다.
    // (전역 존재 여부로 판정하면 같은 세트를 두 번째 헤더로 추가했을 때
    //  두 번째 세트의 구성품이 영영 전개되지 않아 재고 점유가 누락된다.)
    const setComponents = getSetComponents(ri.장비명, setSheet);
    if (setComponents.length > 0) {
      var nextReqRow = reqRows[r + 1];
      var alreadyExpanded = !!(
        nextReqRow &&
        nextReqRow.row === ri.row + 1 &&
        nextReqRow.qTag === "[세트]" + ri.장비명
      );
      if (!alreadyExpanded) {
        expandSetRows(sheet, ri.row, triggerReqID, setComponents, ri.수량);
        expandedRows = true;
      } else {
        // 기존 구성품 유지, 헤더만 세트 표시
        sheet.getRange(ri.row, 9).setValue("세트");
      }
    } else if (setMasterNames.has(ri.장비명.toString().trim())) {
      // 단일 품목: 세트마스터에 존재 → F열 초록 표시
      sheet.getRange(ri.row, 6).setBackground("#D9EAD3").setFontWeight("bold");
    }
  }

  // 스케줄상세 데이터 미리 읽기 (한 번만)
  const schedData = getScheduleData(schedSheet);

  // 세트 펼침이 있었으면 데이터 다시 읽고 가용확인
  if (expandedRows) {
    SpreadsheetApp.flush();
    const newLastRow = sheet.getLastRow();
    const newAllData = sheet.getRange(2, 1, newLastRow - 1, 18).getValues();

    // 세트명 셀(F열)에 색상 표시 — 단, 첫 행은 요청ID 구분 서식(파란배경) 우선
    var firstRowOfReq = null;
    for (let i = 0; i < newAllData.length; i++) {
      if (newAllData[i][0] !== triggerReqID) continue;
      if (firstRowOfReq === null) firstRowOfReq = i + 2;
      if (newAllData[i][8] === "세트") {
        if (i + 2 === firstRowOfReq) {
          // 첫 행도 세트명 셀(F열)은 초록으로 표시
          sheet.getRange(i + 2, 1, 1, 18).setFontWeight("bold").setBackground("#E8F0FE");
          sheet.getRange(i + 2, 6).setBackground("#D9EAD3").setFontWeight("bold");
        } else {
          sheet.getRange(i + 2, 6).setBackground("#D9EAD3").setFontWeight("bold");
        }
      }
    }

    for (let i = 0; i < newAllData.length; i++) {
      if (newAllData[i][0] !== triggerReqID) continue;
      const row = i + 2;
      const 장비명 = newAllData[i][5];
      if (!장비명) continue;

      if (newAllData[i][8] === "세트") {
        // 세트 헤더: 장비마스터에 존재하면 J열에 가용 정보 표시
        checkSetHeaderAvail(sheet, row, 장비명, newAllData[i][6] || 1,
          반출일, 반출시간, 반납일, 반납시간, schedData, equipSheet);
        continue;
      }
      var existResult = String(newAllData[i][8]).trim();
      // F열에서 모델을 새로 선택했는데 I/J가 예전 "모델 선택 필요"로 남아 있으면
      // 등록 직전 재확인에서 반드시 다시 계산해야 한다.
      if (existResult && !/모델 선택 필요|일정 확인 필요|날짜\/시간 필요/.test(existResult)) continue; // 확정 결과는 보존

      checkSingleRowWithData(sheet, row, triggerReqID, 반출일, 반출시간, 반납일, 반납시간,
        장비명, newAllData[i][6] || 1, schedData, equipSheet);
    }
  } else {
    // 펼침 없는 경우: 최신 데이터 다시 읽기 (고아 삭제 반영)
    var latestLastRow = sheet.getLastRow();
    var latestData = sheet.getRange(2, 1, latestLastRow - 1, 18).getValues();
    for (let i = 0; i < latestData.length; i++) {
      if (latestData[i][0] !== triggerReqID) continue;
      const row = i + 2;
      const 장비명 = latestData[i][5];
      if (!장비명) continue;

      if (latestData[i][8] === "세트") {
        checkSetHeaderAvail(sheet, row, 장비명, latestData[i][6] || 1,
          반출일, 반출시간, 반납일, 반납시간, schedData, equipSheet);
        continue;
      }
      var existResult2 = String(latestData[i][8]).trim();
      // F열에서 모델을 새로 선택했는데 I/J가 예전 "모델 선택 필요"로 남아 있으면
      // 등록 직전 재확인에서 반드시 다시 계산해야 한다.
      if (existResult2 && !/모델 선택 필요|일정 확인 필요|날짜\/시간 필요/.test(existResult2)) continue;

      checkSingleRowWithData(sheet, row, triggerReqID, 반출일, 반출시간, 반납일, 반납시간,
        장비명, latestData[i][6] || 1, schedData, equipSheet);
    }
  }

  // ━━ 최종 서식 재적용 — 재확인해도 첫행 볼드+파란배경, 세트 F열 초록 유지 ━━
  SpreadsheetApp.flush();
  var finalLastRow2 = sheet.getLastRow();
  if (finalLastRow2 >= 2) {
    var finalData2 = sheet.getRange(2, 1, finalLastRow2 - 1, 18).getValues();
    var isFirstRow = true;
    for (let i = 0; i < finalData2.length; i++) {
      if (String(finalData2[i][0]).trim() !== triggerReqID) continue;
      var fRow = i + 2;
      var fResult = String(finalData2[i][8] || "").trim();
      var fEquip = String(finalData2[i][5] || "").trim();
      var fQTag = String(finalData2[i][16] || "").trim();

      var isMainSetRow = isMainSetRowForFormatting_(fResult, fEquip, fQTag);

      if (isFirstRow) {
        // 첫 행: 볼드 + 파란배경
        sheet.getRange(fRow, 1, 1, 18).setFontWeight("bold").setBackground("#E8F0FE");
        if (isMainSetRow) {
          sheet.getRange(fRow, 6).setBackground("#D9EAD3").setFontWeight("bold");
        }
        isFirstRow = false;
      } else {
        // 나머지 행: 일반 텍스트 + 배경 제거
        sheet.getRange(fRow, 1, 1, 18).setFontWeight("normal").setBackground(null);
        // 세트 헤더 또는 세트마스터 존재 품목이면 F열만 초록
        if (isMainSetRow) {
          sheet.getRange(fRow, 6).setBackground("#D9EAD3").setFontWeight("bold");
        }
      }
      // I/J열 결과 배경색은 보존
      if (fResult) {
        var color = fResult.indexOf("✅") >= 0 ? "#C6EFCE" :
                    fResult.indexOf("⚠") >= 0 || fResult.indexOf("⚠️") >= 0 ? "#FFEB9C" :
                    fResult.indexOf("❌") >= 0 ? "#FFC7CE" : null;
        if (color) sheet.getRange(fRow, 9, 1, 2).setBackground(color);
        if (fResult.indexOf("모델 선택 필요") >= 0) sheet.getRange(fRow, 6).setBackground("#FFEB9C");
      }
    }
  }

  // 전개·서식까지 저장한 완성된 요청만 검사 대상으로 게시한다.
  SpreadsheetApp.flush();
  if(typeof queuePreRegistrationStockCheck_==='function')queuePreRegistrationStockCheck_(triggerReqID);

  // ※ 가용확인 알림톡은 여기서 자동발송하지 않음
  // → H열 "발송" 선택 시 sendAvailAlimtalk()에서 별도 발송 (결재 후)

}


/**
 * 같은 reqID의 다른 행에 이미 결과(I열)가 있는지 확인
 */
function hasProcessedRows_(sheet, triggerRow, reqID) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return false;
  var data = sheet.getRange(2, 1, lastRow - 1, 9).getValues();
  for (var i = 0; i < data.length; i++) {
    var r = i + 2;
    if (r === triggerRow) continue;
    if (String(data[i][0]).trim() === reqID && String(data[i][8]).trim() !== "") {
      return true;
    }
  }
  return false;
}

function preparePendingConfirmRows_(sheet, triggerRow, reqID) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2 || !reqID) return;

  var targetReqID = String(reqID).trim();
  var data = sheet.getRange(2, 1, lastRow - 1, 10).getValues();
  var resultRanges = [];
  var confirmRows = [];
  for (var i = 0; i < data.length; i++) {
    var row = i + 2;
    if (String(data[i][0]).trim() !== targetReqID) continue;

    var confirmVal = String(data[i][7] || "").trim();
    if (row !== triggerRow && confirmVal) continue;

    resultRanges.push("I" + row + ":J" + row);
    if (confirmVal !== "확인") confirmRows.push(row);
  }
  if (resultRanges.length) {
    sheet.getRangeList(resultRanges).clearContent();
    confirmRows.forEach(function(row) {
      sheet.getRange(row, 8).setValue("확인");
    });
    SpreadsheetApp.flush();
  }
}

/**
 * 기존에 이미 처리된 reqID 그룹에 새 행을 추가할 때
 * 기존 행의 서식/결과를 건드리지 않고 새 행만 처리
 */
function processAdditionalRow_(sheet, triggerRow, reqID) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedSheet = ss.getSheetByName("스케줄상세");
  var equipSheet = ss.getSheetByName("장비마스터");
  var setSheet = ss.getSheetByName("세트마스터");

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return;
  var allData = sheet.getRange(2, 1, lastRow - 1, 17).getValues();
  var allDisplayData = sheet.getRange(2, 1, lastRow - 1, 17).getDisplayValues();
  for (var di = 0; di < allData.length; di++) {
    allData[di][2] = allDisplayData[di][2];
    allData[di][4] = allDisplayData[di][4];
  }

  // 같은 reqID의 첫 행에서 날짜 정보 가져오기
  var 반출일, 반출시간, 반납일, 반납시간;
  for (var i = 0; i < allData.length; i++) {
    if (String(allData[i][0]).trim() === reqID && allData[i][1]) {
      반출일 = allData[i][1];
      반출시간 = allData[i][2];
      반납일 = allData[i][3];
      반납시간 = allData[i][4];
      break;
    }
  }

  if (!반출일) return;

  var idx = triggerRow - 2;
  var 장비명 = String(allData[idx][5]).trim();
  var 수량 = allData[idx][6] || 1;

  if (!장비명) return;

  if (!String(allData[idx][0]).trim()) {
    sheet.getRange(triggerRow, 1).setValue(reqID);
  }

  if (!allData[idx][1]) {
    sheet.getRange(triggerRow, 2).setValue(반출일);
    sheet.getRange(triggerRow, 3).setValue(반출시간);
    sheet.getRange(triggerRow, 4).setValue(반납일);
    sheet.getRange(triggerRow, 5).setValue(반납시간);
  }

  var setComponents = getSetComponents(장비명, setSheet);
  var schedData = getScheduleData(schedSheet);

  if (setComponents.length > 0) {
    // 세트 펼침
    expandSetRows(sheet, triggerRow, reqID, setComponents, 수량);
    SpreadsheetApp.flush();

    // 세트 헤더 서식
    sheet.getRange(triggerRow, 9).setValue("세트");
    sheet.getRange(triggerRow, 6).setBackground("#D9EAD3").setFontWeight("bold");

    // 세트 헤더 가용 정보
    checkSetHeaderAvail(sheet, triggerRow, 장비명, 수량,
      반출일, 반출시간, 반납일, 반납시간, schedData, equipSheet);

    // 펼쳐진 구성품 각각 확인
    var newLastRow = sheet.getLastRow();
    var newData = sheet.getRange(2, 1, newLastRow - 1, 17).getValues();
    var newDisplayData = sheet.getRange(2, 1, newLastRow - 1, 17).getDisplayValues();
    for (var di2 = 0; di2 < newData.length; di2++) {
      newData[di2][2] = newDisplayData[di2][2];
      newData[di2][4] = newDisplayData[di2][4];
    }

    for (var ci = idx + 1; ci < newData.length; ci++) {
      if (String(newData[ci][0]).trim() !== reqID) continue;
      var compRow = ci + 2;
      var qTag = String(newData[ci][16]).trim();
      if (qTag.indexOf("[세트]") !== 0) continue;
      var belongsTo = qTag.substring(4);
      if (belongsTo !== 장비명) continue;

      var comp장비 = String(newData[ci][5]).trim();
      if (!comp장비) continue;

      if (sheet.getRange(compRow, 8).getValue() !== "확인") {
        sheet.getRange(compRow, 8).setValue("확인");
      }

      checkSingleRowWithData(sheet, compRow, reqID, 반출일, 반출시간, 반납일, 반납시간,
        comp장비, newData[ci][6] || 1, schedData, equipSheet);

      SpreadsheetApp.flush();
      var compResult = String(sheet.getRange(compRow, 9).getValue()).trim();
      if (compResult) {
      var compColor = compResult.indexOf("✅") >= 0 ? "#C6EFCE" :
                      compResult.indexOf("⚠") >= 0 ? "#FFE89C" :
                      compResult.indexOf("❌") >= 0 ? "#FFC7CE" : null;
        if (compColor) sheet.getRange(compRow, 9, 1, 2).setBackground(compColor);
      }
    }
  } else {
    // 단일 장비
    var setMasterNames = new Set();
    if (setSheet.getLastRow() >= 2) {
      setSheet.getRange(2, 1, setSheet.getLastRow() - 1, 1).getValues().flat()
        .forEach(function(n) { if (n) setMasterNames.add(n.toString().trim()); });
    }
    if (setMasterNames.has(장비명)) {
      sheet.getRange(triggerRow, 6).setBackground("#D9EAD3").setFontWeight("bold");
    }

    checkSingleRowWithData(sheet, triggerRow, reqID, 반출일, 반출시간, 반납일, 반납시간,
      장비명, 수량, schedData, equipSheet);
  }

  // 트리거 행 결과 색상 적용
  SpreadsheetApp.flush();
  var result = String(sheet.getRange(triggerRow, 9).getValue()).trim();
  if (result && result !== "세트") {
    var color = result.indexOf("✅") >= 0 ? "#C6EFCE" :
                result.indexOf("⚠") >= 0 ? "#FFE89C" :
                result.indexOf("❌") >= 0 ? "#FFC7CE" : null;
    if (color) sheet.getRange(triggerRow, 9, 1, 2).setBackground(color);
  }
}


/**
 * H열 "발송승인" → 가용확인 결과 (코워크 에이전트가 카톡으로 직접 발송)
 * 팝빌 알림톡 자동발송 제거됨
 */
function sendAvailAlimtalk(sheet, row) {
  // 코워크 에이전트가 직접 카카오톡 채널에서 발송하므로 자동발송 비활성화
  Logger.log("가용확인 발송승인 — 코워크 에이전트가 카톡으로 직접 발송");
}


/**
 * 단일 행 가용 확인 (요청ID 없을 때)
 */
function checkSingleRow(sheet, row, allData, idx, schedSheet, equipSheet, setSheet) {
  const 반출일 = allData[idx][1];
  const 반출시간 = allData[idx][2];
  const 반납일 = allData[idx][3];
  const 반납시간 = allData[idx][4];
  const 장비명 = allData[idx][5];
  const 수량 = allData[idx][6] || 1;

  const schedData = getScheduleData(schedSheet);

  // 세트 체크 → 기존 구성품 삭제 후 펼침
  const setComponents = getSetComponents(장비명, setSheet);
  if (setComponents.length > 0) {
    const reqID = allData[idx][0] || "REQ-" + new Date().getTime();
    if (!allData[idx][0]) sheet.getRange(row, 1).setValue(reqID);

    // 기존 구성품 행 삭제 (Q열 "[세트]" 태그)
    var sLastRow = sheet.getLastRow();
    if (sLastRow >= 2) {
      var sQcol = sheet.getRange(2, 17, sLastRow - 1, 1).getValues();
      var sAcol = sheet.getRange(2, 1, sLastRow - 1, 1).getValues();
      for (let si = sQcol.length - 1; si >= 0; si--) {
        if (String(sAcol[si][0]).trim() === reqID && String(sQcol[si][0]).indexOf("[세트]") === 0) {
          sheet.deleteRow(si + 2);
        }
      }
    }
    // I열 "세트" 초기화
    sheet.getRange(row, 9).clearContent();
    sheet.getRange(row, 10).clearContent();

    expandSetRows(sheet, row, reqID, setComponents, 수량);
    SpreadsheetApp.flush();

    // 데이터 다시 읽기
    const newLastRow = sheet.getLastRow();
    const newData = sheet.getRange(2, 1, newLastRow - 1, 17).getValues();
    for (let i = 0; i < newData.length; i++) {
      if (newData[i][0] !== reqID) continue;
      checkSingleRowWithData(sheet, i + 2, reqID, 반출일, 반출시간, 반납일, 반납시간,
        newData[i][5], newData[i][6] || 1, schedData, equipSheet);
    }
    return;
  }

  checkSingleRowWithData(sheet, row, allData[idx][0], 반출일, 반출시간, 반납일, 반납시간,
    장비명, 수량, schedData, equipSheet);
}

/**
 * 세트 헤더 행의 가용 확인 — 세트명이 장비마스터에 있으면 J열에 가용 표시
 */
function _availabilityEquipNameKey_(value) {
  var normalized = String(value || "").trim().toLowerCase();
  try { normalized = normalized.normalize("NFKC"); } catch (e) {}
  return normalized.replace(/[^0-9a-z가-힣]/gi, "");
}

/**
 * 세트마스터의 고객용 이름과 장비마스터 이름이 제조사 접두어만 다른 경우
 * (예: 아마란 F21C ↔ 어퓨쳐 아마란 F21C) 유일한 본체를 찾는다.
 * 모호한 부분 일치는 사용하지 않는다.
 */
function findEquipmentForSetHeader_(name, equipSheet) {
  var exact = findEquipment(name, equipSheet);
  if (exact) return { name: exact.canonicalName || String(name || "").trim(), total: exact.total, 단가: exact.단가 };
  if (!equipSheet) return null;

  var targetKey = _availabilityEquipNameKey_(name);
  if (targetKey.length < 4) return null;
  var lastRow = equipSheet.getLastRow();
  if (lastRow < 2) return null;
  var data = equipSheet.getRange(2, 1, lastRow - 1, 12).getValues();
  var candidates = [];
  for (var i = 0; i < data.length; i++) {
    var candidateName = String(data[i][3] || "").trim();
    var candidateKey = _availabilityEquipNameKey_(candidateName);
    if (!candidateKey) continue;
    if (candidateKey.indexOf(targetKey) >= 0 || targetKey.indexOf(candidateKey) >= 0) {
      candidates.push({ name: candidateName, total: data[i][4] || 0, 단가: data[i][11] || 0 });
    }
  }
  return candidates.length === 1 ? candidates[0] : null;
}

function checkSetHeaderAvail(sheet, row, 장비명, 수량, 반출일, 반출시간, 반납일, 반납시간, schedData, equipSheet) {
  var missingSchedule = _confirmRequestMissingScheduleFields_(반출일, 반출시간, 반납일, 반납시간);
  if (missingSchedule.length) {
    sheet.getRange(row, 10).setValue(missingSchedule.join("·") + " 확인 필요");
    return;
  }
  var equipInfo = findEquipmentForSetHeader_(장비명, equipSheet);
  if (!equipInfo) return; // 장비마스터에 없으면 패스 (순수 세트)

  var reqStartDT = parseDT(반출일, 반출시간);
  var reqEndDT = parseDT(반납일, 반납시간);
  if (!reqStartDT || !reqEndDT) return;

  var overlaps = [];
  var setNameKey = _availabilityEquipNameKey_(장비명);
  var inventoryNameKey = _availabilityEquipNameKey_(equipInfo.name);
  schedData.forEach(function(sched) {
    if (sched.status === "반납완료" || sched.status === "취소" || sched.status === "제외") return;
    if (!sched.startDT || !sched.endDT) return;
    if (!(sched.startDT < reqEndDT && sched.endDT > reqStartDT)) return;
    if(typeof inventoryIdentitySame_==='function') {
      if(!inventoryIdentitySame_(sched.equipment,equipInfo.name))return;
    } else {
      var schedNameKey = _availabilityEquipNameKey_(sched.equipment);
      if(schedNameKey !== setNameKey && schedNameKey !== inventoryNameKey)return;
    }
    if (sched.startDT < reqEndDT && sched.endDT > reqStartDT) {
      overlaps.push(sched);
    }
  });

  var 총보유 = equipInfo.total;
  if (overlaps.length === 0) {
    sheet.getRange(row, 10).setValue("✅ 본체 가용" + 총보유 + " (보유" + 총보유 + ")");
  } else {
    // sweep-line 동시사용량 계산
    var tpSet = {};
    tpSet[reqStartDT.getTime()] = true;
    overlaps.forEach(function(s) {
      var st = s.startDT.getTime(), et = s.endDT.getTime();
      if (st > reqStartDT.getTime() && st < reqEndDT.getTime()) tpSet[st] = true;
      if (et > reqStartDT.getTime() && et < reqEndDT.getTime()) tpSet[et] = true;
    });
    var timePoints = Object.keys(tpSet).map(Number).sort(function(a,b){ return a-b; });
    var maxConcurrent = 0;
    for (var ti = 0; ti < timePoints.length; ti++) {
      var concurrent = 0;
      for (var oi = 0; oi < overlaps.length; oi++) {
        if (overlaps[oi].startDT.getTime() <= timePoints[ti] && overlaps[oi].endDT.getTime() > timePoints[ti]) {
          concurrent += overlaps[oi].qty;
        }
      }
      if (concurrent > maxConcurrent) maxConcurrent = concurrent;
    }
    var 가용수량 = 총보유 - maxConcurrent;
    if (가용수량 >= 수량) {
      sheet.getRange(row, 10).setValue("✅ 본체 가용" + 가용수량 + " (보유" + 총보유 + ")");
    } else {
      sheet.getRange(row, 10).setValue("❌ 본체 가용" + Math.max(0, 가용수량) + " (보유" + 총보유 + ", 사용중" + maxConcurrent + ")");
      sheet.getRange(row, 10).setBackground("#FFC7CE");
    }
  }
}


/**
 * 단일 행 가용 확인 — 핵심 로직
 */
function _aiModelCandidateCatalogNames_(ss) {
  var names = [];
  [["장비마스터", 4], ["세트마스터", 1]].forEach(function(entry) {
    var master = ss.getSheetByName(entry[0]);
    if (!master || master.getLastRow() < 2) throw new Error("모델 후보 카탈로그 조회 실패: " + entry[0]);
    master.getRange(2, entry[1], master.getLastRow() - 1, 1).getDisplayValues().forEach(function(row) {
      var name = String(row[0] || "").normalize("NFKC").trim();
      if (name && names.indexOf(name) < 0) names.push(name);
    });
  });
  return names;
}

function _normalizeAiModelCandidates_(groups, items, catalogNames) {
  if (!Array.isArray(groups) || groups.length > 40) throw new Error("장비모델후보 형식 오류");
  var seen = {};
  return groups.map(function(group) {
    var name = String(group && group.name || "").trim();
    var candidates = group && group.candidates;
    if (!name || seen[name] || !items.some(function(item) { return String(item.이름 || "").trim() === name; })
      || catalogNames.indexOf(name) >= 0 || !Array.isArray(candidates) || candidates.length < 2 || candidates.length > 8) {
      throw new Error("미선택 장비와 2~8개 모델 후보가 필요합니다: " + name);
    }
    seen[name] = true;
    var unique = [];
    candidates.forEach(function(candidate) {
      if (typeof candidate !== "string" || catalogNames.indexOf(candidate) < 0 || unique.indexOf(candidate) >= 0) {
        throw new Error("모델 후보가 실제 카탈로그 정확명과 일치하지 않습니다: " + candidate);
      }
      unique.push(candidate);
    });
    return { name: name, candidates: unique };
  });
}

function _applyAiModelCandidatePrompts_(sheet, reqID, groups) {
  if (!groups.length || sheet.getLastRow() < 2) return;
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 18).getDisplayValues();
  rows.forEach(function(row, index) {
    if (String(row[0]).trim() !== reqID || isRegisterCompletedStatus_(row[14]) || row[15]) return;
    var group = groups.filter(function(item) { return item.name === String(row[5]).trim(); })[0];
    if (group) _setModelSelectionPrompt_(sheet, index + 2, group.name, group.candidates, "");
  });
}

function _modelCandidatesFromPromptNote_(note, name, catalogNames) {
  var lines = String(note || "").split(/\r?\n/);
  if (lines.indexOf("현재값: " + name) < 0 || lines[0] !== "⚠️ 구체적인 모델을 선택하세요") return [];
  var names = lines.filter(function(line) { return line.indexOf("• ") === 0; }).map(function(line) { return line.substring(2); });
  if (names.length < 2 || names.length > 8 || names.some(function(value) { return catalogNames.indexOf(value) < 0; })) return [];
  return names;
}

function _modelSelectionCandidateNames_(categoryItems, maxCount) {
  var names = [];
  var seen = {};
  maxCount = maxCount || 8;
  for (var ci = 0; ci < (categoryItems || []).length && names.length < maxCount; ci++) {
    var name = String(categoryItems[ci].name || categoryItems[ci].장비명 || categoryItems[ci] || "").trim();
    if (!name || seen[name]) continue;
    seen[name] = true;
    names.push(name);
  }
  return names;
}

function _setModelSelectionPrompt_(sheet, row, equipName, categoryItems, ownerSet) {
  var names = _modelSelectionCandidateNames_(categoryItems, 8);
  var detail = "F열에서 구체 모델 선택 필요";
  if (ownerSet) detail += " (세트: " + ownerSet + ")";
  if (names.length > 0) detail += " — 후보: " + names.join(" / ");
  if ((categoryItems || []).length > names.length) detail += " 외 " + ((categoryItems || []).length - names.length) + "개";
  sheet.getRange(row, 9).setValue("⚠️ 모델 선택 필요");
  sheet.getRange(row, 10).setValue(detail);
  sheet.getRange(row, 6).setBackground('#FFEB9C');
  try {
    sheet.getRange(row, 6).setNote(
      '⚠️ 구체적인 모델을 선택하세요\n' +
      (ownerSet ? '세트: ' + ownerSet + '\n' : '') +
      '현재값: ' + String(equipName || '') + '\n' +
      '─────────────\n' +
      (names.length ? names.map(function(n) { return '• ' + n; }).join('\n') : '장비마스터 D열 정확명으로 입력')
    );
  } catch (e) {}
  return detail;
}

function refreshModelSelectionPrompts() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  var equipSheet = ss.getSheetByName("장비마스터");
  if (!sheet || !equipSheet) return { success: false, error: "확인요청/장비마스터 시트 없음" };
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return { success: true, updated: 0, rows: [] };
  var data = sheet.getRange(2, 1, lastRow - 1, 18).getValues();
  var updated = [];
  for (var i = 0; i < data.length; i++) {
    var result = String(data[i][8] || "").trim();
    var detail = String(data[i][9] || "").trim();
    if (result.indexOf("모델 선택 필요") < 0 && detail.indexOf("F열 드롭다운에서 구체 모델") < 0) continue;
    var equipName = String(data[i][5] || "").trim();
    if (!equipName) continue;
    if (findEquipment(equipName, equipSheet)) continue;
    var catItems = findEquipmentByCategory(equipName, equipSheet);
    if (!catItems.length) continue;
    var ownerSet = "";
    var qTag = String(data[i][16] || "").trim();
    if (qTag.indexOf("[세트]") === 0) ownerSet = qTag.substring(4);
    var row = i + 2;
    var newDetail = _setModelSelectionPrompt_(sheet, row, equipName, catItems, ownerSet);
    updated.push({ row: row, equipment: equipName, detail: newDetail });
  }
  return { success: true, updated: updated.length, rows: updated };
}

function _confirmRequestMissingScheduleFields_(반출일, 반출시간, 반납일, 반납시간) {
  return [["반출일", 반출일], ["반출시간", 반출시간], ["반납일", 반납일], ["반납시간", 반납시간]]
    .filter(function(pair) { return pair[1] === null || pair[1] === undefined || pair[1] === ""; })
    .map(function(pair) { return pair[0]; });
}

function checkSingleRowWithData(sheet, row, reqID, 반출일, 반출시간, 반납일, 반납시간,
  장비명, 수량, schedData, equipSheet) {

  // ── 장비마스터에서 정보 찾기 ──
  const equipInfo = findEquipment(장비명, equipSheet);
  if (!equipInfo) {
    // The AI supplies exact candidate models; prose/brand/category interpretation
    // stays with the AI. Rechecks preserve that unresolved choice until F changes.
    var modelNote = sheet.getRange(row, 6).getNote();
    if (String(modelNote || "").indexOf("현재값: " + 장비명) >= 0) {
      var aiCandidates = _modelCandidatesFromPromptNote_(modelNote, 장비명,
        _aiModelCandidateCatalogNames_(SpreadsheetApp.getActiveSpreadsheet()));
      if (aiCandidates.length) { _setModelSelectionPrompt_(sheet, row, 장비명, aiCandidates, ""); return; }
    }
    // 카테고리명인지 확인
    const catItems = findEquipmentByCategory(장비명, equipSheet);
    if (catItems.length > 0) {
      var ownerSet = "";
      try {
        var qTag = String(sheet.getRange(row, 17).getValue() || "").trim();
        if (qTag.indexOf("[세트]") === 0) ownerSet = qTag.substring(4);
      } catch (e) {}
      _setModelSelectionPrompt_(sheet, row, 장비명, catItems, ownerSet);
      return;
    }
    if (_isSetAccessoryManifestRow_(sheet, row, 장비명)) {
      sheet.getRange(row, 9).setValue("ℹ️ 기본구성");
      sheet.getRange(row, 10).setValue("세트 동봉품(개별 재고 미관리)");
      sheet.getRange(row, 9, 1, 2).setBackground("#D9EAF7");
      return;
    }
    sheet.getRange(row, 9).setValue("❓ 미등록 장비");
    sheet.getRange(row, 10).setValue("장비마스터/세트마스터에 없음");
    return;
  }

  // 세트 동봉품·카탈로그 분류는 일정이 없어도 확인할 수 있다.
  // 재고 점유 계산만 완전하고 유효한 기간을 요구한다.
  var missingSchedule = _confirmRequestMissingScheduleFields_(반출일, 반출시간, 반납일, 반납시간);
  if (missingSchedule.length) {
    sheet.getRange(row, 9, 1, 2).setValues([["❓ 일정 확인 필요", missingSchedule.join("·") + " 확인 필요"]]);
    return;
  }
  const reqStartDT = parseDT(반출일, 반출시간);
  const reqEndDT = parseDT(반납일, 반납시간);
  if (!reqStartDT || !reqEndDT || reqStartDT >= reqEndDT) {
    sheet.getRange(row, 9).setValue("❌ 날짜범위 오류");
    return;
  }
  if (typeof inventorySupplyExcluded_ === 'function' && inventorySupplyExcluded_(장비명, equipInfo.category)) {
    sheet.getRange(row,9,1,2).setValues([['ℹ️ 재고 점검 제외','메모리·배터리 (예약 수량 유지)']]);
    sheet.getRange(row,9,1,2).setBackground('#D9EAF7'); return;
  }
  if (typeof inventorySupplyUpgrade_ === 'function' && getInventorySupplyPolicy().upgrades.some(function(r){return r.requestedName===장비명;})) {
    var supply = checkAvailabilityForAddCached_([{name:장비명,qty:수량}],reqStartDT,reqEndDT,buildDashboardEquipmentMeta_(equipSheet),schedData);
    if(supply.ok) {
      var upgraded=supply.allocations.filter(function(a){return a.name!==장비명;});
      sheet.getRange(row,9,1,2).setValues([['✅ 가용 (상위 대체 포함)',upgraded.length?upgraded.map(function(a){return a.name+' '+a.qty+'대 대체 가능';}).join(', '):'요청 기종 제공 가능']]);
      sheet.getRange(row,9,1,2).setBackground('#C6EFCE');return;
    }
  }
  const 총보유 = equipInfo.total;

  // ── 겹치는 기존 예약 수집 ──
  var overlaps = [];
  schedData.forEach(function(sched) {
    if (sched.status === "반납완료" || sched.status === "취소" || sched.status === "제외") return;
    if (!sched.startDT || !sched.endDT) return;
    if (!(sched.startDT < reqEndDT && sched.endDT > reqStartDT)) return;
    if (typeof inventoryIdentitySame_==='function' ? !inventoryIdentitySame_(sched.equipment,장비명) : sched.equipment !== 장비명) return;
    if (sched.startDT < reqEndDT && sched.endDT > reqStartDT) {
      overlaps.push(sched);
    }
  });

  if (overlaps.length === 0) {
    sheet.getRange(row, 9).setValue("\u2705 가용" + 총보유);
    sheet.getRange(row, 10).setValue("보유" + 총보유);
    sheet.getRange(row, 9, 1, 2).setBackground("#C6EFCE");
    return;
  }

  // ── 시점별 동시사용량 계산 (sweep-line) ──
  var tpSet = {};
  tpSet[reqStartDT.getTime()] = true;
  overlaps.forEach(function(s) {
    var st = s.startDT.getTime(), et = s.endDT.getTime();
    if (st > reqStartDT.getTime() && st < reqEndDT.getTime()) tpSet[st] = true;
    if (et > reqStartDT.getTime() && et < reqEndDT.getTime()) tpSet[et] = true;
  });
  var timePoints = Object.keys(tpSet).map(Number).sort(function(a,b){ return a-b; });

  var maxConcurrent = 0;

  for (var ti = 0; ti < timePoints.length; ti++) {
    var tp = timePoints[ti];
    var concurrent = 0;
    for (var oi = 0; oi < overlaps.length; oi++) {
      if (overlaps[oi].startDT.getTime() <= tp && overlaps[oi].endDT.getTime() > tp) {
        concurrent += overlaps[oi].qty;
      }
    }
    if (concurrent > maxConcurrent) maxConcurrent = concurrent;
  }

  // ── 겹침 상세 목록 ──
  var 겹침목록 = [];
  overlaps.forEach(function(sched) {
    var endStr = Utilities.formatDate(sched.endDT, "Asia/Seoul", "M/d HH:mm");
    var overlapMs = Math.min(reqEndDT, sched.endDT) - Math.max(reqStartDT, sched.startDT);
    겹침목록.push((sched.contractName || sched.contractID) + " 반납" + endStr + "(" + formatDuration_(overlapMs) + "겹침)");
  });

  // ── 결과 판정 (피크 사용량 기반: 기간 내 동시최대를 본다) ──
  // 반출시점만 보면 안 됨. 기간 중 동시 사용량 피크가 보유를 넘으면 부족.
  var result, detail;
  var 가용 = 총보유 - maxConcurrent;

  if (가용 >= 수량) {
    // 기간 내내 충분
    result = "\u2705 가용" + 가용;
    detail = "보유" + 총보유 + (maxConcurrent > 0 ? ", 최대동시" + maxConcurrent : "");
  } else if (가용 > 0) {
    // 부분 부족 — 일부만 가능
    result = "\u26A0\uFE0F 부족(가용" + 가용 + "/" + 수량 + ")";
    detail = "보유" + 총보유 + ", 최대동시" + maxConcurrent +
             (겹침목록.length > 0 ? "\n" + 겹침목록.join("\n") : "");
  } else if (겹침목록.length > 0) {
    // 가용 0 이하 — 완전 부족
    result = "\u26A0\uFE0F 겹침(가용" + Math.max(0, 가용) + ")";
    detail = "보유" + 총보유 + ", 최대동시" + maxConcurrent + "\n" + 겹침목록.join("\n");
  } else {
    result = "\u274C 가용0";
    detail = "보유" + 총보유 + ", 전량사용중";
  }

  sheet.getRange(row, 9).setValue(result);
  sheet.getRange(row, 10).setValue(detail);

  var color = result.indexOf("\u2705") !== -1 ? "#C6EFCE" :
              result.indexOf("\u26A0") !== -1 ? "#FFEB9C" : "#FFC7CE";
  sheet.getRange(row, 9, 1, 2).setBackground(color);
}

/**
 * 밀리초 → 사람이 읽기 쉬운 시간 포맷
 * 120분 → "2시간", 650분 → "10시간 50분", 1500분 → "1일 1시간"
 */
function formatDuration_(ms) {
  var totalMin = Math.round(ms / 60000);
  if (totalMin < 60) return totalMin + "분";
  var hours = Math.floor(totalMin / 60);
  var mins = totalMin % 60;
  if (hours < 24) {
    return mins > 0 ? hours + "시간 " + mins + "분" : hours + "시간";
  }
  var days = Math.floor(hours / 24);
  hours = hours % 24;
  var parts = [days + "일"];
  if (hours > 0) parts.push(hours + "시간");
  if (mins > 0) parts.push(mins + "분");
  return parts.join(" ");
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 세트 자동 펼침
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 세트 구성품 행을 현재 행 아래에 삽입
 */
function expandSetRows(sheet, setRow, reqID, components, qty) {
  const numComponents = components.length;
  const setName = sheet.getRange(setRow, 6).getValue(); // 세트명 보존
  const ss = sheet.getParent();
  const equipSheet = ss.getSheetByName("장비마스터");

  // ── 장비마스터 데이터 한 번만 읽기 (N+1 방지) ──
  const equipLastRow = equipSheet.getLastRow();
  const equipData = equipLastRow >= 2 ? equipSheet.getRange(2, 1, equipLastRow - 1, 12).getValues() : [];

  // 장비마스터 조회를 메모리에서 수행하는 헬퍼
  function findEquipInData(name) {
    for (let ei = 0; ei < equipData.length; ei++) {
      if (equipData[ei][3] === name) {
        return { total: equipData[ei][4] || 0, 단가: equipData[ei][11] || 0 };
      }
    }
    return null;
  }
  function findEquipByCatInData(categoryName) {
    var items = [];
    for (let ei = 0; ei < equipData.length; ei++) {
      if (String(equipData[ei][2]).trim() === String(categoryName).trim() && equipData[ei][3]) {
        items.push({ name: equipData[ei][3], total: equipData[ei][4] || 0, 단가: equipData[ei][11] || 0 });
      }
    }
    return items;
  }

  // ★ 세트 헤더 행 유지: F열 그대로, I열에 "세트" 표시
  sheet.getRange(setRow, 9).setValue("세트"); // I열: 결과 = "세트"
  // 첫 행(요청ID 구분 행)이면 파란배경 유지, 아니면 F열만 초록
  var isFirstRow = false;
  if (setRow >= 2) {
    var aboveVal = setRow > 2 ? sheet.getRange(setRow - 1, 1).getValue().toString().trim() : "";
    isFirstRow = (aboveVal !== reqID);
  }
  if (!isFirstRow) {
    sheet.getRange(setRow, 6).setBackground("#D9EAD3").setFontWeight("bold");
  } else {
    sheet.getRange(setRow, 1, 1, 18).setFontWeight("bold").setBackground("#E8F0FE");
    sheet.getRange(setRow, 6).setBackground("#D9EAD3").setFontWeight("bold");
  }

  // 모든 구성품을 아래에 행 삽입
  if (numComponents > 0) {
    sheet.insertRowsAfter(setRow, numComponents);

    for (let i = 0; i < numComponents; i++) {
      const newRow = setRow + 1 + i;
      sheet.getRange(newRow, 1).setValue(reqID);                        // A: 요청ID
      sheet.getRange(newRow, 6).clearDataValidations();
      sheet.getRange(newRow, 6).setValue(components[i].name);           // F: 장비명
      sheet.getRange(newRow, 7).setValue((components[i].qty || 1) * qty); // G: 수량
      sheet.getRange(newRow, 8).setValue("확인");                       // H: 확인
      sheet.getRange(newRow, 17).setValue("[세트]" + setName);          // Q: 비고 - 세트 소속 태그
      // 구성품 행은 일반 서식
      sheet.getRange(newRow, 1, 1, 18).setFontWeight("normal").setBackground(null);
      if (components[i].alt) {
        sheet.getRange(newRow, 10).setValue("대체: " + components[i].alt); // J: 상세
      }

      // ── 카테고리 구성품 감지 → 필터 드롭다운 생성 ──
      const equipInfo = findEquipInData(components[i].name);
      if (!equipInfo) {
        // 장비마스터 D열에 없음 → C열(카테고리)에서 검색
        const categoryItems = findEquipByCatInData(components[i].name);
        if (categoryItems.length > 0) {
          // 해당 카테고리 장비만 드롭다운
          const names = categoryItems.map(function(e) { return e.name; });
          const catRule = SpreadsheetApp.newDataValidation()
            .requireValueInList(names, true)
            .setAllowInvalid(true)  // 현재 카테고리명 유지 (경고만)
            .build();
          sheet.getRange(newRow, 6).setDataValidation(catRule);
          sheet.getRange(newRow, 6).setBackground('#FFEB9C');
          sheet.getRange(newRow, 6).setNote(
            '⚠️ 구체적인 모델을 선택하세요\n' +
            '─────────────\n' +
            names.map(function(n) { return '• ' + n; }).join('\n')
          );
          continue; // 이 행은 일반 드롭다운 적용 스킵
        }
      }
    }
  }

  // 데이터 유효성 재적용 (일반 구성품 행들에만 — 카테고리 행은 이미 위에서 처리)
  const listSheet = ss.getSheetByName("목록");
  if (listSheet) {
    const listLastRow = listSheet.getLastRow();
    if (listLastRow >= 2) {
      const rule = SpreadsheetApp.newDataValidation()
        .requireValueInRange(listSheet.getRange("A2:A" + listLastRow), true)
        .setAllowInvalid(false)
        .build();
      for (let i = 0; i < numComponents; i++) {
        const cellRow = setRow + 1 + i;
        // 카테고리 행(노란색)은 이미 필터 드롭다운이 설정됨 → 스킵
        if (sheet.getRange(cellRow, 6).getBackground() !== '#ffeb9c') {
          sheet.getRange(cellRow, 6).setDataValidation(rule);
        }
      }
    }
  }
}

/**
 * 세트마스터 B열에 여러 동봉품을 한 셀로 적은 행을 판별한다.
 * 실제 재고 두 종일 수 있는 짧은 숫자 목록(예: 18-35 / 50-100)은 보수적으로 제외한다.
 */
function _isCompositeSetAccessoryManifest_(name) {
  var value = String(name || "").trim();
  if (!value) return false;
  var parts = value.split(/[\/／]/).map(function(part) { return part.trim(); }).filter(function(part) { return part; });
  if (parts.length < 2) return false;
  if (parts.length >= 3) return true;
  return /(메모리|배터리|충전기|캡|후드|마이크로\s*sd|블림프|붐폴|xlr|데드캣|d탭|sdi|hdmi|숏암|안테나|플레이트|클램프|그립|케이블|라인|패널|발라스터|루버|실크|디퓨|프레임|케이스|파우치|이어폰|브라켓|어댑터|리플렉터|반도어|고보|아이리스|오링|로드)/i.test(value);
}

function _isSetAccessoryManifestRow_(sheet, row, equipmentName) {
  try {
    var qTag = String(sheet.getRange(row, 17).getValue() || "").trim();
    if(qTag.indexOf("[세트]")!==0)return false;
    if(_isCompositeSetAccessoryManifest_(equipmentName))return true;
    var setName=qTag.slice(4).trim(),setSheet=SpreadsheetApp.getActiveSpreadsheet().getSheetByName('세트마스터');
    return getSetMasterRows_(setSheet).some(function(r){
      return String(r[0] || '').trim()===setName && String(r[1] || '').trim()===String(equipmentName).trim() &&
        typeof inventoryRiskComponentIncluded_==='function' && inventoryRiskComponentIncluded_(r[3]);
    });
  } catch (e) {
    return false;
  }
}

/**
 * 세트마스터에서 구성품 조회 (가용체크=Y만)
 */
// ── 마스터 시트 실행당 1회 읽기 캐시 ──
// 장비마스터/세트마스터는 확인·등록 흐름에서 읽기 전용인데, findEquipment/getSetComponents/
// findSetPrice가 호출마다 전체 시트를 다시 읽어 요청당 15~25회 왕복(3~10초)이 낭비됐다.
// GAS 전역은 실행마다 초기화되므로 실행 간 스테일 없음. 이 두 시트를 같은 실행 안에서
// 수정하는 경로가 생기면 해당 지점에서 캐시 변수를 null로 리셋할 것.
var EQUIP_MASTER_SCAN_ = null; // { id: sheetId, rows: [12열 values] }
var SET_MASTER_SCAN_ = null;   // { id: sheetId, rows: [>=7열 values] }

function getEquipMasterRows_(equipSheet) {
  if (!equipSheet) return [];
  // 테스트 목(mock) 시트는 getSheetId가 없다 — 그 경우 캐시 없이 직접 읽기(기존 동작)
  var sid = (typeof equipSheet.getSheetId === "function") ? equipSheet.getSheetId() : null;
  if (sid !== null && EQUIP_MASTER_SCAN_ && EQUIP_MASTER_SCAN_.id === sid) return EQUIP_MASTER_SCAN_.rows;
  var lastRow = equipSheet.getLastRow();
  var rows = lastRow < 2 ? [] : equipSheet.getRange(2, 1, lastRow - 1, 12).getValues();
  if (sid !== null) EQUIP_MASTER_SCAN_ = { id: sid, rows: rows };
  return rows;
}

function getSetMasterRows_(setSheet) {
  if (!setSheet) return [];
  var sid = (typeof setSheet.getSheetId === "function") ? setSheet.getSheetId() : null;
  if (sid !== null && SET_MASTER_SCAN_ && SET_MASTER_SCAN_.id === sid) return SET_MASTER_SCAN_.rows;
  var lastRow = setSheet.getLastRow();
  var lastCol = Math.max(setSheet.getLastColumn(), 7); // F:가용체크, G:단가까지 포함
  var rows = lastRow < 2 ? [] : setSheet.getRange(2, 1, lastRow - 1, lastCol).getValues();
  if (sid !== null) SET_MASTER_SCAN_ = { id: sid, rows: rows };
  return rows;
}

function getSetComponents(name, setSheet) {
  if (!name) return [];
  if (!setSheet) return [];
  return resolveSetMasterComponents_(name, buildDashboardSetLookup_(setSheet));
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 예약 등록 — 같은 요청ID 일괄
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

function normalizeRegisterQueueStatus_(status) {
  var s = String(status || "").trim();
  if (!s) return "";
  s = s.replace(/^[⏳⌛✅]\s*/, "").replace(/[.。…]+$/g, "").replace(/\s+/g, " ");
  if (/^등록\s*대기/.test(s) || s === "등록대기") return "등록대기";
  if (/^등록\s*처리\s*중/.test(s) || /^등록\s*처리중/.test(s)) return "등록대기";
  // 외부 거래내역 쓰기 도중 하드킬되면 이 중간 마커에서 멈춘다. 복구 스윕이 집도록
  // 등록대기로 정규화한다 — 재진입은 중복 감지 → finalize(멱등 ledger ensure)로 안전.
  if (/^개고생\s*2\.0\s*입력\s*중/.test(s)) return "등록대기";
  if (/^개고생\s*2\.0\s*확인\s*완료/.test(s)) return "등록대기";
  return String(status || "").trim();
}

function isConfirmedRegistrationNoReplayStatus_(status) {
  var value = String(status || "").trim();
  return /^⚠️\s*자동등록\s*(?:처리중\(재실행\s*금지\)|후처리\s*실패\(재실행\s*금지\))\s*\[[0-9a-f-]{36}\](?:\s*—\s*수동확인\s*필요)?$/i.test(value) ||
    value === "⚠️ 자동등록 후처리 실패 — 수동확인 필요";
}

function isRegisterQueueStatus_(status) {
  return normalizeRegisterQueueStatus_(status) === "등록대기";
}

function isRecoverableRegisterStatus_(status) {
  return normalizeRegisterQueueStatus_(status) === "등록대기";
}

function isRegisterCompletedStatus_(status) {
  var s = String(status || "").trim().replace(/^✅\s*/, "").replace(/\s+/g, " ");
  return /^등록\s*완료/.test(s) || /^등록완료/.test(s);
}

function requestHasRecoverableRegisterStatus_(data, reqID) {
  for (var i = 0; i < data.length; i++) {
    if (data[i][0] === reqID && isRecoverableRegisterStatus_(data[i][14])) return true;
  }
  return false;
}

function requestHasDirectRegisterApproval_(data, reqID) {
  for (var i = 0; i < data.length; i++) {
    if (data[i][0] !== reqID) continue;
    if (String(data[i][13] || "").replace(/\s+/g, "") === "바로등록") return true; // N열
  }
  return false;
}

function findConfirmRequestRowByReqID_(sheet, reqID) {
  if (!reqID) return -1;
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return -1;
  var ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || "").trim() === String(reqID).trim()) return i + 2;
  }
  return -1;
}

function markRequestRegistered_(sheet, allData, reqID, tradeID, statusLabel) {
  var label = statusLabel || "등록완료";
  for (var i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    if (allData[i][14] === "거절" || allData[i][14] === "보류" || allData[i][14] === "제외") continue;
    var row = i + 2;
    sheet.getRange(row, 14).setValue("등록");
    sheet.getRange(row, 15).setValue(label);
    sheet.getRange(row, 16).setValue(tradeID);
    sheet.getRange(row, 15, 1, 2).setBackground("#C6EFCE");
  }
  promoteRegisteredReferralDiscount_(sheet.getParent(), reqID, tradeID);
}

function getRequestExistingTradeID_(data, reqID) {
  var counts = {};
  var order = [];
  for (var i = 0; i < data.length; i++) {
    if (data[i][0] !== reqID) continue;
    var tradeID = String(data[i][15] || "").trim();
    if (!tradeID) continue;
    if (!counts[tradeID]) {
      counts[tradeID] = 0;
      order.push(tradeID);
    }
    counts[tradeID]++;
  }
  var best = "";
  var bestCount = 0;
  for (var oi = 0; oi < order.length; oi++) {
    var tid = order[oi];
    if (counts[tid] > bestCount) {
      best = tid;
      bestCount = counts[tid];
    }
  }
  return best;
}

/**
 * 개고생2.0 거래내역의 기준 행을 거래ID로 보장한다.
 * A/B/E/F만 생성·복구하고 계약서·입금자·정산값(C/D/G 이후)은 절대 덮어쓰지 않는다.
 */
function ensureTradeLedgerRowOnSheet_(ledgerSheet, fields, options) {
  options = options || {};
  fields = fields || {};
  if (!ledgerSheet) throw new Error("거래내역 시트가 없습니다");

  var tradeId = String(fields.tradeId || "").trim();
  var customerName = String(fields.customerName || "").trim();
  var phone = String(fields.phone || "").trim();
  var startDate = fields.startDate;
  if (!/^\d{6}-\d{3}$/.test(tradeId)) throw new Error("거래ID 형식 오류: " + tradeId);
  if (!customerName) throw new Error("거래내역 예약자명이 비어 있습니다: " + tradeId);
  if (!startDate) throw new Error("거래내역 반출일이 비어 있습니다: " + tradeId);
  if (!phone) throw new Error("거래내역 연락처가 비어 있습니다: " + tradeId);

  function dateKey_(value) {
    if (Object.prototype.toString.call(value) === "[object Date]" && !isNaN(value.getTime())) {
      if (typeof Utilities !== "undefined") return Utilities.formatDate(value, "Asia/Seoul", "yyyy-MM-dd");
      return value.getFullYear() + "-" + ("0" + (value.getMonth() + 1)).slice(-2) + "-" + ("0" + value.getDate()).slice(-2);
    }
    var s = String(value == null ? "" : value).trim();
    var m = s.match(/(\d{4})\D+(\d{1,2})\D+(\d{1,2})/);
    if (m) return m[1] + "-" + ("0" + m[2]).slice(-2) + "-" + ("0" + m[3]).slice(-2);
    return s;
  }
  function phoneKey_(value) {
    var digits = String(value == null ? "" : value).replace(/\D/g, "");
    return digits.length > 10 ? digits.slice(-10) : digits;
  }

  var lastRow = Math.max(1, ledgerSheet.getLastRow());
  var matchedRows = [];
  if (lastRow >= 2) {
    var ids = ledgerSheet.getRange(2, 5, lastRow - 1, 1).getDisplayValues();
    for (var i = 0; i < ids.length; i++) {
      if (String(ids[i][0] || "").trim() === tradeId) matchedRows.push(i + 2);
    }
  }
  if (matchedRows.length > 1) {
    throw new Error("거래내역 거래ID 중복(" + matchedRows.join(",") + "): " + tradeId);
  }

  var created = matchedRows.length === 0;
  var targetRow = matchedRows.length ? matchedRows[0] : 2;
  if (options.mustExist === true && created) {
    throw new Error("거래내역 거래ID 없음: " + tradeId);
  }
  if (options.mustCreate === true && !created) {
    throw new Error("거래내역 거래ID identity conflict: 이미 존재함 " + tradeId);
  }
  if (!created) {
    var existingIdentity = ledgerSheet.getRange(targetRow, 1, 1, 6).getDisplayValues()[0];
    if (dateKey_(existingIdentity[0]) !== dateKey_(startDate)
        || String(existingIdentity[1] || "").trim() !== customerName
        || phoneKey_(existingIdentity[5]) !== phoneKey_(phone)) {
      throw new Error("거래내역 거래ID identity conflict: 정체 불일치 " + tradeId + " (행 " + targetRow + ")");
    }
  }
  if (created && lastRow >= 2) {
    var identityRows = ledgerSheet.getRange(2, 1, lastRow - 1, 5).getValues();
    for (var ri = identityRows.length - 1; ri >= 0; ri--) {
      if (identityRows[ri][0] !== "" || identityRows[ri][4] !== "") {
        targetRow = ri + 3;
        break;
      }
    }
  }
  if (options.dryRun === true) {
    return {
      success: true,
      dryRun: true,
      created: created,
      row: targetRow,
      tradeId: tradeId,
      customerName: customerName,
      startDate: dateKey_(startDate)
    };
  }

  if (created && typeof ledgerSheet.getMaxRows === "function" && targetRow > ledgerSheet.getMaxRows()) {
    ledgerSheet.insertRowsAfter(ledgerSheet.getMaxRows(), targetRow - ledgerSheet.getMaxRows());
  }

  var rowValues = ledgerSheet.getRange(targetRow, 1, 1, 6).getValues()[0];
  while (rowValues.length < 6) rowValues.push("");
  rowValues[0] = startDate;
  rowValues[1] = customerName;
  rowValues[4] = tradeId;
  rowValues[5] = phone;
  ledgerSheet.getRange(targetRow, 6).setNumberFormat("@");
  ledgerSheet.getRange(targetRow, 1, 1, 6).setValues([rowValues]);
  SpreadsheetApp.flush();

  var saved = ledgerSheet.getRange(targetRow, 1, 1, 6).getDisplayValues()[0];
  if (String(saved[4] || "").trim() !== tradeId
      || String(saved[1] || "").trim() !== customerName
      || phoneKey_(saved[5]) !== phoneKey_(phone)
      || dateKey_(saved[0]) !== dateKey_(startDate)) {
    throw new Error("거래내역 저장 후 읽기검증 실패: " + tradeId + " (행 " + targetRow + ")");
  }

  return {
    success: true,
    dryRun: false,
    created: created,
    row: targetRow,
    tradeId: tradeId,
    customerName: customerName,
    startDate: dateKey_(startDate)
  };
}

function openTradeLedgerContext_() {
  var ledgerUrl = villageScriptProperties_().getProperty("개고생2_URL");
  if (!ledgerUrl) throw new Error("개고생2_URL 미설정");
  var ledgerSpreadsheet = SpreadsheetApp.openByUrl(ledgerUrl);
  var ledgerSheet = ledgerSpreadsheet.getSheetByName("거래내역");
  if (!ledgerSheet) throw new Error("거래내역 시트 없음");
  return { spreadsheet: ledgerSpreadsheet, sheet: ledgerSheet };
}

function getRegisteredTradeLedgerFields_(tradeId) {
  tradeId = String(tradeId || "").trim();
  if (!/^\d{6}-\d{3}$/.test(tradeId)) throw new Error("거래ID 형식 오류: " + tradeId);
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var contractSheet = ss.getSheetByName("계약마스터");
  if (!contractSheet || contractSheet.getLastRow() < 2) throw new Error("계약마스터 시트 없음");
  var contractRange = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 8);
  var rawRows = contractRange.getValues();
  var displayRows = contractRange.getDisplayValues();
  var matchIndexes = [];
  for (var i = 0; i < displayRows.length; i++) {
    if (String(displayRows[i][0] || "").trim() === tradeId) matchIndexes.push(i);
  }
  if (matchIndexes.length === 0) throw new Error("계약마스터에서 거래ID를 찾지 못했습니다: " + tradeId);
  if (matchIndexes.length > 1) throw new Error("계약마스터 거래ID 중복: " + tradeId);
  var matchIndex = matchIndexes[0];
  return {
    tradeId: tradeId,
    customerName: String(displayRows[matchIndex][1] || "").trim(),
    phone: String(displayRows[matchIndex][2] || "").trim(),
    startDate: rawRows[matchIndex][4] || String(displayRows[matchIndex][4] || "").trim()
  };
}

function ensureRegisteredTradeLedgerRow_(tradeId, options) {
  var fields = getRegisteredTradeLedgerFields_(tradeId);
  var ledgerContext = openTradeLedgerContext_();
  return ensureTradeLedgerRowOnSheet_(ledgerContext.sheet, fields, options || {});
}

/** 운영 복구 API. 기본은 dry-run이며 정확한 거래ID 한 건만 다룬다. */
function repairMissingTradeLedgerRow(args) {
  args = args || {};
  if (typeof args === "string") args = { tradeId: args };
  var allowedKeys = { tradeId: true, 거래ID: true, dryRun: true, regenerateContract: true };
  Object.keys(args).forEach(function(key) {
    if (!allowedKeys[key]) throw new Error("허용되지 않은 복구 인자: " + key);
  });
  var tradeId = String(args.tradeId || args.거래ID || "").trim();
  var dryRun = args.dryRun !== false;
  var ledgerResult = ensureRegisteredTradeLedgerRow_(tradeId, { dryRun: dryRun });
  var contractResult = null;
  if (!dryRun && args.regenerateContract === true) {
    contractResult = regenerateContractById(tradeId, undefined, { strictLedgerLink: true });
  }
  if (!dryRun) {
    try { supaMarkTradeDirty_(tradeId); } catch (dirtyErr) {}
    try { invalidateDashboardTradeExtraCache_([tradeId]); } catch (extraCacheErr) {}
    try { invalidateDashboardCacheForTrade_(tradeId); } catch (cacheErr) {}
    try { invalidateTimelineCache(); } catch (timelineErr) {}
  }
  return {
    success: true,
    dryRun: dryRun,
    ledger: ledgerResult,
    contractRegenerated: !!contractResult,
    contract: contractResult
  };
}

function markRequestLedgerPending_(sheet, allData, reqID, tradeID) {
  for (var i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    if (allData[i][14] === "거절" || allData[i][14] === "보류" || allData[i][14] === "제외") continue;
    var row = i + 2;
    sheet.getRange(row, 14).setValue("등록");
    sheet.getRange(row, 15).setValue("등록대기");
    sheet.getRange(row, 16).setValue(tradeID);
    sheet.getRange(row, 15, 1, 2).setBackground("#E8F0FE");
  }
}

function handleRegistrationLedgerFailure_(sheet, allData, reqID, tradeID, ledgerError, registerOptions) {
  if (!registerOptions || registerOptions.noAutomaticReplay !== true) {
    markRequestLedgerPending_(sheet, allData, reqID, tradeID);
    enqueuePendingRegister_(reqID, 30000);
    return { queued: true };
  }

  // confirmed-reservation 경로는 이 시점에 계약마스터/스케줄상세 쓰기가 이미 끝났다.
  // 등록대기나 legacy queue로 되돌리면 동일 예약을 다시 등록할 수 있으므로, 정확한
  // 거래 ID를 남긴 채 비재시도 수동확인 상태로 고정하고 부분 성공 증거를 반환한다.
  for (var i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    if (allData[i][14] === "거절" || allData[i][14] === "보류" || allData[i][14] === "제외") continue;
    var row = i + 2;
    var terminalOperationId = String(registerOptions.confirmedReservationOperationId || "").trim().toLowerCase();
    sheet.getRange(row, 15).setValue(
      "⚠️ 자동등록 후처리 실패(재실행 금지) [" + terminalOperationId + "] — 수동확인 필요"
    );
    sheet.getRange(row, 15).setBackground("#FFEB9C");
  }

  var terminalError = new Error("등록은 반영됐지만 거래내역 기록을 확인하지 못했습니다. 자동 재시도하지 않습니다.");
  terminalError.code = "trade_ledger_write_failed";
  terminalError.tradeID = tradeID;
  terminalError.appliedStages = ["contract", "schedule"];
  terminalError.authoritativeRegistrationState = null;
  try {
    terminalError.authoritativeRegistrationState = readRegisteredTradeCorrectionState_(tradeID, false);
  } catch (readbackError) {}
  throw terminalError;
}

function finalizeQueuedRequestFromExistingTrade_(sheet, allData, reqID, tradeID) {
  if (!tradeID) return false;
  try {
    ensureRegisteredTradeLedgerRow_(tradeID, { dryRun: false });
  } catch (ledgerErr) {
    markRequestLedgerPending_(sheet, allData, reqID, tradeID);
    enqueuePendingRegister_(reqID, 30000);
    Logger.log("거래내역 미확인으로 등록완료 보류: " + reqID + " / " + ledgerErr.message);
    return false;
  }
  // 첫 시도가 고객DB/할인 반영 전에 죽었을 수 있으므로, 완료 확정 전에 M열 확정값을
  // 계약마스터 K·고객DB I에 재반영한다 (멱등 — 이미 같으면 no-op).
  try { _reconcileRegisteredDiscount_(allData, reqID, tradeID); } catch (discountReconcileErr) {}
  try {
    if (villageScriptProperties_().getProperty("CONTRACT_TEMPLATE_ID")) {
      scheduleContractRegen(tradeID);
    }
  } catch (regenErr) {}
  markRequestRegistered_(sheet, allData, reqID, tradeID, "등록완료");
  try { supaMarkTradeDirty_(tradeID); } catch (dirtyErr) {}
  try { invalidateDashboardCacheForTrade_(tradeID); } catch (cacheErr) {}
  try { invalidateTimelineCache(); } catch (timelineErr) {}
  return true;
}

function recoverPartiallyRegisteredRequests_(sheet) {
  var fixed = [];
  var failures = [];
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return { fixed: 0, reqIDs: [] };
  var data = sheet.getRange(2, 1, lastRow - 1, 18).getValues();
  var pendingReqs = {};
  for (var i = 0; i < data.length; i++) {
    var reqID = String(data[i][0] || "").trim();
    if (!reqID) continue;
    if (isRecoverableRegisterStatus_(data[i][14])) pendingReqs[reqID] = true;
  }
  for (var rid in pendingReqs) {
    var binding = registrationQueueBinding_(data, rid);
    if (!binding || binding.code !== 'PARTIAL_STATE') continue;
    var tid = binding.tradeId;
    if (finalizeQueuedRequestFromExistingTrade_(sheet, data, rid, tid)) fixed.push(rid);
    else failures.push({ reqID: rid, tradeId: tid, error: "거래내역 확인 실패 — 등록대기 유지" });
  }
  return { fixed: fixed.length, reqIDs: fixed, failures: failures };
}

function recoverPartiallyRegisteredRequests() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  if (!sheet) return { ok: false, message: "확인요청 시트 없음" };
  var result = recoverPartiallyRegisteredRequests_(sheet);
  return { ok: true, fixed: result.fixed, reqIDs: result.reqIDs, message: result.fixed ? "반쪽 등록 상태 복구 완료" : "반쪽 등록 상태 없음" };
}

function getBlockingRegisterIssue_(data, reqID) {
  var directRegisterApproved = arguments.length > 2 && arguments[2] === true;
  for (var i = 0; i < data.length; i++) {
    if (data[i][0] !== reqID) continue;
    // 제외/거절/보류 행은 애초에 등록 대상이 아니므로 등록을 막지 않는다.
    var status = String(data[i][14] || "").trim();  // O열: 등록상태
    if (status === "제외" || status === "거절" || status === "보류") continue;
    // 세트 구성품(비고 Q열이 "[세트]…")은 세트 단위로 등록된다. 리더기·헤드·발라스터·
    // 루버 같은 비추적 부속의 "미등록/모델 선택 필요"가 예약 전체 등록을 막으면 안 된다.
    // (세트 헤더·개별 장비 등 최상위 품목의 모델 미선택은 그대로 등록을 막는다.)
    if (String(data[i][16] || "").indexOf("[세트]") === 0) continue;  // Q열: 비고(세트 태그)
    var result = String(data[i][8] || "").trim();
    if (/^❌\s*날짜/.test(result)) return result.replace(/^❌\s*/, "");
    if (!directRegisterApproved && /^⚠️?\s*모델 선택/.test(result)) return result.replace(/^⚠️?\s*/, "");
    // "❓ 미등록 장비"는 재고 마스터에 없는 자유입력 품목 표시일 뿐이다.
    // 운영상 일반 등록에서도 허용하므로 등록 차단 조건으로 사용하지 않는다.
  }
  return "";
}

function markRequestRegisterFailed_(sheet, allData, reqID, message) {
  var firstMarked = false;
  for (var i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    if (allData[i][14] === "거절" || allData[i][14] === "보류" || allData[i][14] === "제외") continue;
    var row = i + 2;
    sheet.getRange(row, 14).clearContent();
    if (!firstMarked) {
      sheet.getRange(row, 15).setValue("❌ 등록 불가: " + message);
      sheet.getRange(row, 15).setBackground("#FFC7CE");
      firstMarked = true;
    } else {
      sheet.getRange(row, 15).clearContent();
      sheet.getRange(row, 15).setBackground(null);
    }
  }
}

var REGISTER_QUEUE_PROCESSING_ = false;

// A completed request can contain set components and explicitly excluded lines.
function registrationQueueBinding_(rows, reqID) {
  var active = rows.filter(function(row) {
    return String(row[0] || '').trim() === reqID && !/^(거절|보류|제외)$/.test(String(row[14] || '').trim());
  });
  if (active.some(function(row) { return isConfirmedRegistrationNoReplayStatus_(row[14]); })) {
    return {success:false, reqID:reqID, error:'직원확정 등록 처리 중 — 기존 작업의 결과를 확인하세요.'};
  }
  var linked = active.filter(function(row) { return row[15] || isRegisterCompletedStatus_(row[14]); });
  if (!linked.length) return null;
  var tradeID = String(linked[0][15] || '').trim();
  var validTradeId = /^\d{6}-\d{3,}$/.test(tradeID);
  if (validTradeId && active.every(function(row) {
    return String(row[15] || '').trim() === tradeID && isRegisterCompletedStatus_(row[14]);
  })) return {success:true, reqID:reqID, tradeId:tradeID, status:'등록완료', alreadyRegistered:true, message:'등록완료'};
  var compatible = validTradeId && active.every(function(row) {
    return !row[15] || String(row[15]).trim() === tradeID;
  });
  return {success:false, reqID:reqID, tradeId:compatible ? tradeID : '', code:compatible ? 'PARTIAL_STATE' : 'CONFLICTING_REGISTRATION',
    error:'기존 등록 연결을 확인 중입니다.'};
}

function deferRegistrationIntent_(reqID, direct) {
  if (!reqID) return;
  // One key per request and approval level: simultaneous writers cannot lose
  // another request or downgrade a direct approval. A worker owns sheet writes.
  villageScriptProperties_().setProperty((direct ? 'registerDirectIntent_' : 'registerRetryIntent_') + reqID, '1');
  ensurePendingRegisterTrigger_(30000);
}

function markRegisterQueued_(sheet, row) {
  var currentStatus = sheet.getRange(row, 15).getDisplayValue();
  if (isConfirmedRegistrationNoReplayStatus_(currentStatus) || isRegisterCompletedStatus_(currentStatus)) return false;
  sheet.getRange(row, 15).setValue("등록대기");
  sheet.getRange(row, 15).setBackground("#E8F0FE");
  return true;
}

function shouldSkipLegacyRegistrationAfterLock_(allData, reqID, hasTransferredConfirmedLock) {
  if (hasTransferredConfirmedLock) return false;
  var targetReqID = String(reqID || "").trim();
  return (allData || []).some(function(row) {
    return String(row && row[0] || "").trim() === targetReqID &&
      isConfirmedRegistrationNoReplayStatus_(row && row[14]);
  });
}

function ensurePendingRegisterTrigger_(delayMs) {
  replaceOneShotTrigger_("_runPendingRegister", delayMs || 1000);
}

function readPendingRegisterQueue_(props) {
  var queue = [];
  try { queue = JSON.parse(props.getProperty("_pendingRegisterQueue") || "[]"); } catch (qe) {}
  if (!Array.isArray(queue)) queue = [];

  // 구버전 단일 속성도 읽기 단계에서만 흡수한다. 실제 삭제(claim)는 살아 있는
  // watchdog을 만든 다음 두 번째 ScriptLock 안에서 수행한다.
  var legacy = props.getProperty("_pendingRegister");
  if (legacy) {
    try {
      var li = JSON.parse(legacy);
      if (li && li.reqID && queue.indexOf(li.reqID) === -1) queue.push(li.reqID);
    } catch (le) {}
  }

  props.getKeys().forEach(function(key) {
    var intent = /^(?:registerDirectIntent_|registerRetryIntent_)(RQ-\d{6}-\d{3,})$/.exec(key);
    if (intent) queue.push(intent[1]);
  });
  var unique = [];
  for (var i = 0; i < queue.length; i++) {
    var reqID = String(queue[i] || "").trim();
    if (reqID && unique.indexOf(reqID) === -1) unique.push(reqID);
  }
  return unique;
}

function enqueuePendingRegister_(reqID, delayMs) {
  if (!reqID) return;
  var qProps = villageScriptProperties_();
  var qLock = LockService.getScriptLock();
  var qLocked = false;
  try {
    qLocked = qLock.tryLock(10000);
    if (qLocked) {
      var queue = [];
      try { queue = JSON.parse(qProps.getProperty("_pendingRegisterQueue") || "[]"); } catch (qe) {}
      if (queue.indexOf(reqID) === -1) queue.push(reqID);
      qProps.setProperty("_pendingRegisterQueue", JSON.stringify(queue));
    }
  } catch (e) {
    Logger.log("등록 대기열 저장 실패(시트 상태 복구 트리거로 재시도): " + e.message);
  } finally {
    if (qLocked) qLock.releaseLock();
  }
  ensurePendingRegisterTrigger_(delayMs || 1000);
}

function collectPendingRegisterReqIDs_(sheet) {
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  var data = sheet.getRange(2, 1, lastRow - 1, 15).getValues();
  var seen = {};
  var reqIDs = [];
  for (var i = 0; i < data.length; i++) {
    var reqID = String(data[i][0] || "").trim();
    if (!reqID || seen[reqID]) continue;
    if (isRecoverableRegisterStatus_(data[i][14])) {
      seen[reqID] = true;
      reqIDs.push(reqID);
    }
  }
  return reqIDs;
}

function recoverPendingRegistrations() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  if (!sheet) return { ok: false, message: "확인요청 시트 없음" };

  var partialBefore = recoverPartiallyRegisteredRequests_(sheet);
  if (partialBefore.fixed) SpreadsheetApp.flush();
  var reqIDs = collectPendingRegisterReqIDs_(sheet);
  if (!reqIDs.length) {
    return {
      ok: true,
      queued: 0,
      partialFixed: partialBefore.fixed,
      partialReqIDs: partialBefore.reqIDs,
      message: partialBefore.fixed ? "반쪽 등록 상태 복구 완료" : "등록대기 없음"
    };
  }

  for (var qi = 0; qi < reqIDs.length; qi++) {
    enqueuePendingRegister_(reqIDs[qi], 1000);
  }
  var drainedNow = false;
  try {
    processRegistrationQueue_(sheet);
    recoverPartiallyRegisteredRequests_(sheet);
    drainedNow = true;
  } catch (drainErr) {
    Logger.log("등록대기 즉시 복구 실패(트리거로 재시도): " + drainErr.message);
    try { ensurePendingRegisterTrigger_(30000); } catch (triggerErr) {}
  }
  return {
    ok: true,
    queued: reqIDs.length,
    reqIDs: reqIDs,
    partialFixed: partialBefore.fixed,
    partialReqIDs: partialBefore.reqIDs,
    drainedNow: drainedNow,
    message: drainedNow ? "등록대기 즉시 처리 완료" : "등록대기 재시도 예약 완료"
  };
}

/**
 * 비동기 등록 — 1초 후 시간 기반 트리거로 registerByReqID 실행.
 * API에서 즉시 응답을 반환하고, 실제 등록은 백그라운드에서 처리.
 * @param {string} reqID - 요청 ID (RQ-YYMMDD-NNN)
 */
function scheduleRegister(reqID) {
  var registerLock = LockService.getScriptLock(), registerLocked = false;
  var confirmLock = LockService.getUserLock();
  var confirmLocked = false;
  try {
  confirmLock.waitLock(10000);
  confirmLocked = true;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  if (!sheet) return { success: false, error: "확인요청 시트 없음" };

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return { success: false, error: "데이터 없음" };

  // O열(15열)까지 함께 읽는다 — 선택 등록에서 '제외'된 첫 행에 등록대기 마커를
  // 덮어쓰면 사장이 명시적으로 뺀 품목이 그대로 등록되는 사고가 난다.
  registerLocked = registerLock.tryLock(1000);
  var allData = sheet.getRange(2, 1, lastRow - 1, 16).getValues();
  var binding = registrationQueueBinding_(allData, reqID);
  if (binding) return binding;
  var targetRow = -1;
  var excludedOnlyRow = -1;
  for (var i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    var rowStatus = String(allData[i][14] || "").trim();
    if (rowStatus === "제외" || rowStatus === "거절" || rowStatus === "보류") {
      if (excludedOnlyRow < 0) excludedOnlyRow = i + 2;
      continue;
    }
    targetRow = i + 2;
    break;
  }
  if (targetRow < 0 && excludedOnlyRow >= 0) {
    return { success: false, error: "등록할 품목이 없습니다 (전 행 제외/거절/보류): " + reqID };
  }
  if (targetRow < 0) return { success: false, error: "요청ID를 찾을 수 없음: " + reqID };

  if (!registerLocked) {
    deferRegistrationIntent_(reqID, true);
    return {success:true, reqID:reqID, status:'등록대기', message:'등록 대기열에 저장했습니다.'};
  }

  // 헤이빌리의 '바로 등록'은 모델/재고 경고까지 확인한 최종 승인이다.
  // 비동기 트리거가 실행될 때도 승인이 남도록 N열에 임시 마커를 기록한다.
  // 등록 성공 시 registerByReqID가 기존 값인 '등록'으로 확정한다.
  sheet.getRange(targetRow, 14).setValue("바로등록");

  // O열에 큐 상태 표시 + 재시도 트리거 보장
  if (!markRegisterQueued_(sheet, targetRow)) {
    return { success: false, error: "직원확정 자동등록 처리 중이어서 수동 큐에 추가하지 않았습니다: " + reqID };
  }
  } finally {
    if (registerLocked) registerLock.releaseLock();
    if (confirmLocked) confirmLock.releaseLock();
  }

  // 큐 속성은 ScriptLock을 쓰므로 UserLock 해제 뒤 실행해 락 순서 역전을 막는다.
  enqueuePendingRegister_(reqID, 1000);

  return { success: true, message: "등록이 백그라운드에서 시작됩니다. 1~3분 후 완료됩니다.", reqID: reqID };
}

/**
 * 시간 기반 트리거에서 호출 — pendingRegister 처리
 */
function _runPendingRegister() {
  var props = villageScriptProperties_();
  // 1단계는 읽기만 한다. 트리거 I/O를 ScriptLock 밖에서 완료하기 전에는
  // durable queue를 지우지 않아야 GAS hard-kill에도 실행 경로가 남는다.
  var drainLock = LockService.getScriptLock();
  var drainLocked = false;
  try { drainLocked = drainLock.tryLock(10000); } catch (drainLockErr) {}
  if (!drainLocked) {
    ensurePendingRegisterTrigger_(30000);
    return;
  }
  var queue = [];
  try {
    queue = readPendingRegisterQueue_(props);
  } finally {
    drainLock.releaseLock();
  }

  if (queue.length) {
    // 속성 큐를 claim하기 전에 살아 있는 watchdog을 남긴다. 이 아래에서 GAS가
    // timeout/hard-kill돼 catch/finally가 생략돼도 O열 처리중 상태를 다시 집는다.
    ensurePendingRegisterTrigger_(60000);

    // 트리거 예약 중 추가된 reqID까지 다시 읽어 한 번에 claim한다. enqueue도 같은
    // ScriptLock을 쓰므로, 이 잠금 뒤에 추가된 요청은 다음 속성 큐/트리거에 남는다.
    var claimLock = LockService.getScriptLock();
    var claimLocked = false;
    try { claimLocked = claimLock.tryLock(10000); } catch (claimLockErr) {}
    if (!claimLocked) {
      ensurePendingRegisterTrigger_(30000);
      return;
    }
    var claimAlreadyTaken = false;
    try {
      queue = readPendingRegisterQueue_(props);
      // 다른 워커가 먼저 claim했다면 그 워커와 watchdog에 맡긴다.
      if (!queue.length) {
        claimAlreadyTaken = true;
      } else {
        props.deleteProperty("_pendingRegisterQueue");
        props.deleteProperty("_pendingRegister");
      }
    } finally {
      claimLock.releaseLock();
    }
    if (claimAlreadyTaken) return;
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  if (!sheet) return;

  recoverPartiallyRegisteredRequests_(sheet);

  if (!queue.length) {
    var sheetPendingReqIDs = collectPendingRegisterReqIDs_(sheet);
    if (sheetPendingReqIDs.length) ensurePendingRegisterTrigger_(60000);
    processRegistrationQueue_(sheet);
    return;
  }

  for (var qi = 0; qi < queue.length; qi++) {
    var pendingReqID = queue[qi];
    // 실행 시점에 행을 새로 찾는다 (앞 건 등록의 세트 전개로 행이 밀렸을 수 있음)
    var qRow = findConfirmRequestRowByReqID_(sheet, pendingReqID);
    if (qRow < 0 || isConfirmedRegistrationNoReplayStatus_(sheet.getRange(qRow, 15).getDisplayValue())) {
      props.deleteProperty('registerDirectIntent_' + pendingReqID);
      props.deleteProperty('registerRetryIntent_' + pendingReqID);
      continue;
    }
    try {
      registerByReqID(sheet, qRow, { fromQueue: true, expectedReqID: pendingReqID });
    } catch (e) {
      Logger.log("등록대기 처리 실패(" + pendingReqID + "): " + e.message);
    }
  }

  // 속성 큐가 유실되거나 구버전에서 O열만 등록대기로 남은 건도 복구한다.
  processRegistrationQueue_(sheet);
  // 백그라운드 등록이 O열 상태를 바꿨다 — 헤이빌리 확인요청 목록 캐시 갱신
  if (typeof invalidateConfirmListCache_ === "function") invalidateConfirmListCache_();
}

/**
 * 특정 행의 요청ID를 기준으로 같은 ID의 모든 행을 일괄 등록
 */
function planMergedScheduleRows_(allData, reqID, mergeTargetTID, existingScheduleRows) {
  function scheduleSpecFromRequest_(row) {
    var name = String((row && row[5]) || '').trim();
    if (!name) return null;
    var status = String((row && row[14]) || '').trim();
    if (status === '거절' || status === '보류' || status === '제외') return null;
    var result = String((row && row[8]) || '').trim();
    var note = String((row && row[16]) || '').trim();
    var setName = result === '세트'
      ? name
      : note.indexOf('[세트]') === 0
        ? note.substring(4).trim()
        : name;
    return { setName: setName, name: name, qty: Number(row[6]) || 1 };
  }
  function signature_(setName, name, qty) {
    return JSON.stringify([
      String(setName || '').trim(),
      String(name || '').trim(),
      Number(qty) || 1
    ]);
  }

  var existingCounts = {};
  if (mergeTargetTID) {
    (existingScheduleRows || []).forEach(function(row) {
      if (String((row && row[1]) || '').trim() !== String(mergeTargetTID).trim()) return;
      if (String((row && row[9]) || '').trim() === '취소') return;
      var sig = signature_(row[2], row[3], row[4]);
      existingCounts[sig] = (existingCounts[sig] || 0) + 1;
    });
  }

  var writeSourceIndexes = [];
  var skippedDuplicateRows = [];
  var explicitlyAdditive = false;
  (allData || []).forEach(function(row, index) {
    if (String((row && row[0]) || '').trim() !== String(reqID || '').trim()) return;
    var extraRequest = String((row && row[17]) || '').trim();
    if (/추가|더/u.test(extraRequest) && !/추가\s*(?:없|불필요)|더\s*(?:없|필요\s*없)/u.test(extraRequest)) {
      explicitlyAdditive = true;
    }
    var spec = scheduleSpecFromRequest_(row);
    if (!spec) return;
    var sig = signature_(spec.setName, spec.name, spec.qty);
    if (mergeTargetTID && existingCounts[sig] > 0) {
      existingCounts[sig]--;
      skippedDuplicateRows.push({
        sourceIndex: index,
        setName: spec.setName,
        name: spec.name,
        qty: spec.qty
      });
      return;
    }
    writeSourceIndexes.push(index);
  });

  // A separate add-on request made entirely of an already-active item is still additive.
  // Treating it as a successful no-op silently loses the customer's extra quantity.
  if (mergeTargetTID && skippedDuplicateRows.length > 0 && (writeSourceIndexes.length === 0 || explicitlyAdditive)) {
    writeSourceIndexes = writeSourceIndexes
      .concat(skippedDuplicateRows.map(function(row) { return row.sourceIndex; }))
      .sort(function(a, b) { return a - b; });
    skippedDuplicateRows = [];
  }

  return {
    writeSourceIndexes: writeSourceIndexes,
    skippedDuplicateRows: skippedDuplicateRows
  };
}

/** 확인요청 합침은 아직 반출 전인 활성 예약에만 허용한다. */
function isRegisterMergeEligibleContractStatus_(status) {
  return String(status || '').trim() === '예약';
}

/** 동일 고객·일정의 기존 활성 예약인지 한 행 단위로 판정한다. */
function isRegisterMergeCandidate_(scheduleRow, candidateContract, expected) {
  if (!scheduleRow || !candidateContract || !expected) return false;
  if (!isRegisterMergeEligibleContractStatus_(candidateContract.status)) return false;
  if (!String(scheduleRow[1] || '').trim()) return false;
  if (String(scheduleRow[12] || '').trim() !== String(expected.customerName || '').trim()) return false;
  if (String(scheduleRow[5] || '').trim() !== String(expected.checkoutDate || '').trim()) return false;
  if (String(scheduleRow[6] || '').trim() !== String(expected.checkoutTime || '').trim()) return false;
  if (String(scheduleRow[7] || '').trim() !== String(expected.returnDate || '').trim()) return false;
  if (String(scheduleRow[8] || '').trim() !== String(expected.returnTime || '').trim()) return false;
  var requestPhoneKey = String(expected.requestPhoneKey || '').trim();
  var candidatePhoneKey = String(candidateContract.phone || '').trim();
  return !!requestPhoneKey && !!candidatePhoneKey && requestPhoneKey === candidatePhoneKey;
}

function _normalizeConfirmedReservationCommit_(input) {
  if (!input || typeof input !== "object" || Array.isArray(input)) {
    throw new Error("confirmed registration must be an object");
  }
  var allowed = {
    confirmed: true, target_scope: true, request_id: true, source_evidence: true,
    expected_before: true, expected_period: true, desired_after: true, desired_period: true,
    expected_set_components: true, set_component_selections: true,
    pending_request_candidate: true, customer_identity_update: true, billing_rounds: true
  };
  Object.keys(input).forEach(function(key) {
    if (!allowed[key]) throw new Error("unsupported confirmed registration field: " + key);
  });
  if (input.confirmed !== true) throw new Error("confirmed must be exactly true");
  if (input.target_scope !== "pending_request") throw new Error("target_scope must be pending_request");
  var requestId = null;
  var pendingRequestCandidate = null;
  if (input.request_id === null) {
    var candidate = input.pending_request_candidate;
    if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
      throw new Error("pending_request_candidate is required when request_id is null");
    }
    var candidateAllowed = {
      customer_name: true, phone: true, discount_type: true, memo: true, extra_request: true
    };
    Object.keys(candidate).forEach(function(key) {
      if (!candidateAllowed[key]) throw new Error("unsupported pending_request_candidate field: " + key);
    });
    ["customer_name", "phone", "discount_type", "memo", "extra_request"].forEach(function(key) {
      if (!Object.prototype.hasOwnProperty.call(candidate, key)) {
        throw new Error("pending_request_candidate " + key + " is required");
      }
      if (typeof candidate[key] !== "string") {
        throw new Error("pending_request_candidate " + key + " must be a string");
      }
    });
    var customerName = String(candidate.customer_name || "").normalize("NFKC").trim();
    var phone = String(candidate.phone || "").normalize("NFKC").trim();
    var discountType = String(candidate.discount_type || "").normalize("NFKC").trim();
    var memo = String(candidate.memo || "").normalize("NFKC").trim();
    var extraRequest = String(candidate.extra_request || "").normalize("NFKC").trim();
    var allowedDiscounts = { "일반": true, "학생": true, "개인사업자/프리랜서": true, "단골": true, "제휴": true };
    if (!customerName || customerName.length > 120 || !phone || phone.length > 80 ||
        !allowedDiscounts[discountType] || memo.length > 500 || extraRequest.length > 1000) {
      throw new Error("pending_request_candidate is invalid");
    }
    pendingRequestCandidate = {
      customer_name: customerName, phone: phone, discount_type: discountType,
      memo: memo, extra_request: extraRequest
    };
  } else {
    requestId = String(input.request_id || "").trim().toUpperCase();
    if (!/^RQ-\d{6}-\d{3}$/.test(requestId)) throw new Error("request_id format is invalid");
    if (input.pending_request_candidate !== undefined && input.pending_request_candidate !== null) {
      throw new Error("pending_request_candidate is forbidden when request_id identifies an existing RQ");
    }
  }
  var evidence = input.source_evidence;
  if (!evidence || typeof evidence !== "object" || Array.isArray(evidence)) {
    throw new Error("source_evidence must be an object");
  }
  var evidenceAllowed = {
    customer_request: true, staff_confirmation: true, conversation_revision: true,
    conversation_evidence_hash: true, customer_message_ids: true, staff_message_ids: true, room_memo: true
  };
  Object.keys(evidence).forEach(function(key) {
    if (!evidenceAllowed[key]) throw new Error("unsupported source_evidence field: " + key);
  });
  var customerRequest = String(evidence.customer_request || "").trim();
  var roomMemo = _confirmRequestRoomMemoEvidence_(evidence.room_memo);
  var staffConfirmation = String(evidence.staff_confirmation || "").trim();
  var conversationRevision = Number(evidence.conversation_revision);
  var conversationEvidenceHash = String(evidence.conversation_evidence_hash || "").trim();
  function normalizeEvidenceMessageIds(values, field) {
    if (!Array.isArray(values) || values.length < 1 || values.length > 20) {
      throw new Error("source_evidence " + field + " must contain 1-20 message IDs");
    }
    var seen = {};
    return values.map(function(value, index) {
      var messageId = String(value || "").trim();
      if (!/^[A-Za-z0-9._:-]{1,160}$/.test(messageId)) {
        throw new Error("source_evidence " + field + "[" + index + "] is invalid");
      }
      if (seen[messageId]) {
        throw new Error("source_evidence " + field + "[" + index + "] is duplicated");
      }
      seen[messageId] = true;
      return messageId;
    });
  }
  var customerMessageIds = normalizeEvidenceMessageIds(evidence.customer_message_ids, "customer_message_ids");
  var staffMessageIds = normalizeEvidenceMessageIds(evidence.staff_message_ids, "staff_message_ids");
  var customerMessageIdSet = {};
  customerMessageIds.forEach(function(messageId) { customerMessageIdSet[messageId] = true; });
  if (staffMessageIds.some(function(messageId) { return customerMessageIdSet[messageId]; })) {
    throw new Error("source_evidence customer and staff message IDs must not overlap");
  }
  if (!customerRequest || customerRequest.length > 2000 || !staffConfirmation || staffConfirmation.length > 2000 ||
      !/^[a-f0-9]{64}$/.test(conversationEvidenceHash) ||
      !Number.isInteger(conversationRevision) || conversationRevision < 1) {
    throw new Error("source_evidence is incomplete or invalid");
  }
  var expectedBefore = _normalizeStaffConfirmedPendingPlan_(input.expected_before);
  var expectedSetComponents = _normalizeStaffConfirmedSetComponents_(input.expected_set_components);
  if (!Array.isArray(input.set_component_selections) || input.set_component_selections.length > 40) {
    throw new Error("set_component_selections must contain 0-40 exact selections");
  }
  var seenSetComponentTargets = {};
  var setComponentSelections = input.set_component_selections.map(function(selection, index) {
    if (!selection || typeof selection !== "object" || Array.isArray(selection)) {
      throw new Error("set_component_selections[" + index + "] must be an object");
    }
    var selectionAllowed = { set_item: true, component_item: true, selected_item: true };
    Object.keys(selection).forEach(function(key) {
      if (!selectionAllowed[key]) throw new Error("unsupported set_component_selections field: " + key);
    });
    var normalizedSelection = {};
    Object.keys(selectionAllowed).forEach(function(key) {
      if (typeof selection[key] !== "string") {
        throw new Error("set_component_selections " + key + " must be a string");
      }
      normalizedSelection[key] = selection[key].normalize("NFKC").trim();
      if (!normalizedSelection[key] || normalizedSelection[key].length > 120) {
        throw new Error("set_component_selections " + key + " is invalid");
      }
    });
    var targetKey = normalizedSelection.set_item + "\u0000" + normalizedSelection.component_item;
    if (seenSetComponentTargets[targetKey]) throw new Error("set_component_selections target is duplicated");
    seenSetComponentTargets[targetKey] = true;
    return normalizedSelection;
  });
  if (requestId === null && expectedSetComponents.length !== 0) {
    throw new Error("bootstrap expected_set_components must be empty");
  }
  var desiredAfter = _normalizeStaffConfirmedPendingPlan_(input.desired_after);
  var desiredNames = {};
  desiredAfter.forEach(function(item) { desiredNames[item.name] = true; });
  var expectedNames = {};
  expectedBefore.forEach(function(item) { expectedNames[item.name] = true; });
  var baselineTargets = {};
  expectedSetComponents.forEach(function(item) {
    baselineTargets[item.set_item + "\u0000" + item.component_item] = true;
  });
  setComponentSelections.forEach(function(selection, index) {
    if (!desiredNames[selection.set_item]) {
      throw new Error("set_component_selections[" + index + "] set_item must exist in desired_after");
    }
    if (requestId !== null && expectedNames[selection.set_item] &&
        !baselineTargets[selection.set_item + "\u0000" + selection.component_item]) {
      throw new Error("set_component_selections[" + index + "] must target expected_set_components");
    }
  });
  var expectedPeriod = _normalizeCustomerRequestedPendingBaselinePeriod_(input.expected_period);
  var desiredPeriod = _normalizeStaffConfirmedPendingPeriod_(input.desired_period);
  var desiredStart = Date.parse(desiredPeriod.start_date + "T" + desiredPeriod.start_time + ":00Z");
  var desiredEnd = Date.parse(desiredPeriod.end_date + "T" + desiredPeriod.end_time + ":00Z");
  if (!Number.isFinite(desiredStart) || !Number.isFinite(desiredEnd) || desiredEnd <= desiredStart) {
    throw new Error("desired_period end must be after start");
  }
  var identityUpdate = input.customer_identity_update;
  if (input.billing_rounds !== undefined && !isApprovedBillingRounds_(input.billing_rounds)) {
    throw new Error('billing_rounds는 1~99 사이 0.5 단위 숫자여야 합니다');
  }
  if (identityUpdate) {
    if (requestId === null) throw new Error("customer_identity_update requires an existing pending RQ");
    _assertPendingCustomerIdentityUpdate_({name: identityUpdate.expected_name, phone: identityUpdate.expected_phone},
      identityUpdate, {예약자명: identityUpdate.name, 연락처: identityUpdate.phone}, evidence);
  }
  return {
    confirmed: true,
    target_scope: "pending_request",
    request_id: requestId,
    pending_request_candidate: pendingRequestCandidate,
    ...(identityUpdate ? {customer_identity_update: identityUpdate} : {}),
    ...(input.billing_rounds !== undefined ? {billing_rounds: input.billing_rounds} : {}),
    source_evidence: {
      customer_request: customerRequest,
      ...(roomMemo ? {room_memo: roomMemo} : {}),
      staff_confirmation: staffConfirmation,
      conversation_revision: conversationRevision,
      conversation_evidence_hash: conversationEvidenceHash,
      customer_message_ids: customerMessageIds,
      staff_message_ids: staffMessageIds
    },
    expected_before: expectedBefore,
    expected_set_components: expectedSetComponents,
    set_component_selections: setComponentSelections,
    expected_period: expectedPeriod,
    desired_after: desiredAfter,
    desired_period: desiredPeriod
  };
}

function _confirmedReservationBootstrapRequest_(normalized) {
  var candidate = normalized.pending_request_candidate;
  if (!candidate || normalized.request_id !== null) {
    throw new Error("pending request bootstrap contract is invalid");
  }
  return {
    반출일: normalized.desired_period.start_date,
    반출시간: normalized.desired_period.start_time,
    반납일: normalized.desired_period.end_date,
    반납시간: normalized.desired_period.end_time,
    장비: normalized.desired_after.map(function(item) { return { 이름: item.name, 수량: item.quantity }; }),
    예약자명: candidate.customer_name,
    연락처: candidate.phone,
    할인유형: candidate.discount_type,
    비고: candidate.memo,
    추가요청: candidate.extra_request,
    장비명원문보존: true,
    // 일반 문의의 느슨한 중복 판정과 자동 등록용 재사용 판정을 분리한다.
    staff_confirmed_registration_bootstrap: true,
    staff_confirmed_set_component_selections: normalized.set_component_selections
  };
}

/**
 * 빠른 문의+직원확정 턴의 세트 선택을 같은 등록 임계구역에서 정확히 반영한다.
 * 모든 대상을 먼저 검증한 뒤 쓰므로 잘못된 한 항목 때문에 일부 선택만 적용되지 않는다.
 */
function _applyConfirmedReservationSetSelections_(sheet, reqID, selections) {
  if (!Array.isArray(selections) || selections.length === 0) return { applied: 0 };
  var exactReqID = String(reqID || "").trim().toUpperCase();
  if (!/^RQ-\d{6}-\d{3}$/.test(exactReqID)) throw new Error("set selection request_id is invalid");
  var ss = sheet.getParent ? sheet.getParent() : SpreadsheetApp.getActiveSpreadsheet();
  var catalogNames = _confirmedReservationCatalogNames_(ss);
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error("set selection request is missing");
  var rows = sheet.getRange(2, 1, lastRow - 1, 17).getDisplayValues();
  var topLevelNames = {};
  var firstRequestRow = 0;
  rows.forEach(function(row, index) {
    if (String(row[0] || "").trim().toUpperCase() !== exactReqID) return;
    if (!firstRequestRow) firstRequestRow = index + 2;
    var qTag = String(row[16] || "").trim();
    if (qTag.indexOf("[세트]") !== 0) {
      var topName = String(row[5] || "").normalize("NFKC").trim();
      if (topName) topLevelNames[topName] = true;
    }
  });
  if (!firstRequestRow) throw new Error("set selection request is missing: " + exactReqID);

  var writes = selections.map(function(selection) {
    var setItem = String(selection.set_item || "").normalize("NFKC").trim();
    var componentItem = String(selection.component_item || "").normalize("NFKC").trim();
    var selectedItem = String(selection.selected_item || "").normalize("NFKC").trim();
    if (!topLevelNames[setItem]) throw new Error("set selection owner is not in the request: " + setItem);
    if (!catalogNames[selectedItem]) throw new Error("set selection is not an exact catalog item: " + selectedItem);
    var matches = [];
    rows.forEach(function(row, index) {
      if (String(row[0] || "").trim().toUpperCase() !== exactReqID) return;
      if (String(row[16] || "").trim() !== "[세트]" + setItem) return;
      if (String(row[5] || "").normalize("NFKC").trim() === componentItem) matches.push(index + 2);
    });
    if (matches.length !== 1) {
      throw new Error("set selection target must match exactly one expanded component: " + setItem + " / " + componentItem);
    }
    return { row: matches[0], selected_item: selectedItem };
  });

  writes.forEach(function(write) {
    _allowConfirmRequestEquipmentDemand_(sheet, write.row, 1);
    sheet.getRange(write.row, 6).setValue(write.selected_item);
    sheet.getRange(write.row, 8).setValue("확인");
    sheet.getRange(write.row, 9, 1, 2).clearContent();
  });
  SpreadsheetApp.flush();
  _processByReqID(sheet, firstRequestRow);
  SpreadsheetApp.flush();

  writes.forEach(function(write) {
    var readback = String(sheet.getRange(write.row, 6).getDisplayValue() || "").normalize("NFKC").trim();
    if (readback !== write.selected_item) throw new Error("set selection readback mismatch");
  });
  return { applied: writes.length };
}

/**
 * 교체용 새 RQ가 세트마스터 기본값으로 전개된 뒤, 직원이 승인한 완성 구성으로
 * 정확히 맞춘다. 모든 행/카탈로그/개수를 먼저 검증하고 나서만 쓰며, 이후 가용확인
 * 재실행과 readback까지 같은 User/Script lock 안에서 끝낸다.
 */
function _applyConfirmedReservationExactSetComponents_(sheet, reqID, desiredComponents) {
  var exactReqID = String(reqID || "").trim().toUpperCase();
  if (!/^RQ-\d{6}-\d{3}$/.test(exactReqID)) throw new Error("exact set projection request_id is invalid");
  var desired = _normalizeStaffConfirmedSetComponents_(desiredComponents || []);
  var ss = sheet.getParent ? sheet.getParent() : SpreadsheetApp.getActiveSpreadsheet();
  var catalogNames = _confirmedReservationCatalogNames_(ss);

  function snapshotRows() {
    var lastRow = sheet.getLastRow();
    var values = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, 17).getDisplayValues() : [];
    var topLevel = {};
    var components = [];
    var firstRow = 0;
    values.forEach(function(row, index) {
      if (String(row[0] || "").trim().toUpperCase() !== exactReqID) return;
      var sheetRow = index + 2;
      if (!firstRow) firstRow = sheetRow;
      var tag = String(row[16] || "").normalize("NFKC").trim();
      var name = String(row[5] || "").normalize("NFKC").trim();
      if (tag.indexOf("[세트]") === 0) {
        components.push({
          row: sheetRow,
          set_item: tag.substring(4).trim(),
          component_item: name,
          quantity: Number(row[6]) || 1
        });
      } else if (name) {
        topLevel[name] = true;
      }
    });
    if (!firstRow) throw new Error("exact set projection request is missing: " + exactReqID);
    return { firstRow: firstRow, topLevel: topLevel, components: components };
  }

  var current = snapshotRows();
  var currentBySet = {};
  current.components.forEach(function(row) {
    if (!currentBySet[row.set_item]) currentBySet[row.set_item] = [];
    currentBySet[row.set_item].push(row);
  });
  var desiredBySet = {};
  var includedComponents = {};
  current.components.forEach(function(row) {
    var key = JSON.stringify([row.set_item, row.component_item, row.quantity]);
    includedComponents[key] = (includedComponents[key] || 0) + 1;
  });
  desired.forEach(function(row) {
    if (!current.topLevel[row.set_item]) {
      throw new Error("exact set projection owner is not in the request: " + row.set_item);
    }
    if (!catalogNames[row.component_item]) {
      // Preserve an exact included component already expanded by the set
      // master. Only a new/substituted item needs independent catalog identity.
      var includedKey = JSON.stringify([row.set_item, row.component_item, row.quantity]);
      if (!includedComponents[includedKey]) {
        throw new Error("exact set projection component is not an exact catalog item: " + row.component_item);
      }
      includedComponents[includedKey]--;
    }
    if (!desiredBySet[row.set_item]) desiredBySet[row.set_item] = [];
    desiredBySet[row.set_item].push(row);
  });
  var allSets = {};
  Object.keys(currentBySet).forEach(function(name) { allSets[name] = true; });
  Object.keys(desiredBySet).forEach(function(name) { allSets[name] = true; });
  var writes = [];
  Object.keys(allSets).forEach(function(setItem) {
    var currentRows = currentBySet[setItem] || [];
    var desiredRows = desiredBySet[setItem] || [];
    if (currentRows.length !== desiredRows.length) {
      throw new Error("exact set projection row count mismatch: " + setItem);
    }
    // 구성품 배열 순서는 계약의 일부가 아니다. 그대로인 행을 먼저 보존한다.
    // 특히 세트 동봉품은 목록에 없어도 정상 전개되므로 strict dropdown이
    // 적용된 뒤 같은 F값을 다시 쓰면 Sheets가 유효성 오류를 발생시킨다.
    var remainingDesired = desiredRows.slice();
    var changedRows = [];
    currentRows.forEach(function(row) {
      var sameIndex = remainingDesired.findIndex(function(item) {
        return item.component_item === row.component_item && item.quantity === row.quantity;
      });
      if (sameIndex >= 0) remainingDesired.splice(sameIndex, 1);
      else changedRows.push(row);
    });
    changedRows.forEach(function(row, index) {
      writes.push({
        row: row.row,
        component_item: remainingDesired[index].component_item,
        quantity: remainingDesired[index].quantity,
        nameChanged: row.component_item !== remainingDesired[index].component_item,
        quantityChanged: row.quantity !== remainingDesired[index].quantity
      });
    });
  });

  writes.forEach(function(write) {
    if (write.nameChanged) {
      _allowConfirmRequestEquipmentDemand_(sheet, write.row, 1);
      sheet.getRange(write.row, 6).setValue(write.component_item);
    }
    if (write.quantityChanged) sheet.getRange(write.row, 7).setValue(write.quantity);
    sheet.getRange(write.row, 8).setValue("확인");
    sheet.getRange(write.row, 9, 1, 2).clearContent();
  });
  if (writes.length > 0) {
    SpreadsheetApp.flush();
    _processByReqID(sheet, current.firstRow);
    SpreadsheetApp.flush();
  }
  var readback = snapshotRows().components.map(function(row) {
    return { set_item: row.set_item, component_item: row.component_item, quantity: row.quantity };
  });
  if (!_staffConfirmedSetComponentsEquivalent_(readback, desired)) {
    throw new Error("exact set projection readback mismatch");
  }
  return { applied: writes.length, finalSetComponents: readback };
}

function _confirmedReservationPlanForFence_(plan) {
  return plan.map(function(item) { return { name: item.name, quantity: item.quantity }; });
}

function _confirmedReservationPeriodForFence_(period) {
  return {
    start_date: period.start_date, start_time: period.start_time,
    end_date: period.end_date, end_time: period.end_time
  };
}

function _confirmedReservationPlanEquivalent_(left, right) {
  return _confirmRequestEquipListEquivalent_(
    left.map(function(item) { return { name: item.name, qty: item.quantity }; }),
    right.map(function(item) { return { name: item.name, qty: item.quantity }; })
  );
}

function _confirmedReservationPeriodEquivalent_(left, right) {
  return left.start_date === right.start_date && left.start_time === right.start_time &&
    left.end_date === right.end_date && left.end_time === right.end_time;
}

function _confirmedReservationCatalogNames_(ss) {
  var exact = {};
  // 물리 장비/세트가 이미 있는데 자동완성 목록 갱신이 늦었다고 미연결로 오인하지 않는다.
  [["목록", 1], ["장비마스터", 4], ["세트마스터", 1]].forEach(function(source) {
    var sheet = ss.getSheetByName(source[0]);
    if (!sheet || sheet.getLastRow() < 2) return;
    sheet.getRange(2, source[1], sheet.getLastRow() - 1, 1).getDisplayValues().forEach(function(row) {
      var name = String(row[0] || "").normalize("NFKC").trim();
      if (name) exact[name] = true;
    });
  });
  return exact;
}

function _collectConfirmedReservationCatalogIssues_(ss, plan) {
  var exact = _confirmedReservationCatalogNames_(ss);
  var unresolved = plan.filter(function(item) {
    return !exact[String(item.name || "").normalize("NFKC").trim()];
  });
  if (!unresolved.length) return [];
  var setSheet = ss.getSheetByName("세트마스터");
  var lookup = setSheet ? buildDashboardSetLookup_(setSheet) : null;
  return unresolved.filter(function(item) {
    return !lookup || !resolveSetMasterProduct_(item.name, lookup).canonicalName;
  }).map(function(item) {
    return { kind: "catalog_unresolved", equipment: item.name, quantity: item.quantity };
  });
}

function _confirmedReservationReplacementRequest_(sheet, fence, normalized, expectedFinalSetComponents) {
  var firstRow = fence.group.rows[0];
  var raw = sheet.getRange(firstRow, 1, 1, 18).getValues()[0];
  var display = sheet.getRange(firstRow, 1, 1, 18).getDisplayValues()[0];
  return {
    반출일: normalized.desired_period.start_date,
    반출시간: normalized.desired_period.start_time,
    반납일: normalized.desired_period.end_date,
    반납시간: normalized.desired_period.end_time,
    장비: normalized.desired_after.map(function(item) { return { 이름: item.name, 수량: item.quantity }; }),
    예약자명: normalized.customer_identity_update ? normalized.customer_identity_update.name : String(display[10] || raw[10] || fence.group.name || "").trim(),
    연락처: normalized.customer_identity_update ? normalized.customer_identity_update.phone : String(display[11] || raw[11] || fence.group.phone || "").trim(),
    할인유형: normalized.customer_identity_update && normalized.customer_identity_update.discount_type !== undefined
      ? normalized.customer_identity_update.discount_type : String(display[12] || raw[12] || "").trim(),
    비고: String(display[16] || raw[16] || "").trim(),
    추가요청: String(display[17] || raw[17] || "").trim(),
    staff_confirmed_exact_set_components: expectedFinalSetComponents,
    장비명원문보존: true,
    staff_confirmed_pending_mutation: {
      target_scope: "pending_request",
      request_id: normalized.request_id,
      expected_before: _confirmedReservationPlanForFence_(normalized.expected_before),
      expected_set_components: normalized.expected_set_components,
      expected_period: _confirmedReservationPeriodForFence_(normalized.expected_period)
    }
  };
}

function _confirmedReservationRegisteredMatchRequest_(sheet, fence, period) {
  var firstRow = fence.group.rows[0];
  var raw = sheet.getRange(firstRow, 1, 1, 18).getValues()[0];
  var display = sheet.getRange(firstRow, 1, 1, 18).getDisplayValues()[0];
  return {
    예약자명: String(display[10] || raw[10] || fence.group.name || "").trim(),
    연락처: String(display[11] || raw[11] || fence.group.phone || "").trim(),
    반출일: period.start_date,
    반출시간: period.start_time,
    반납일: period.end_date,
    반납시간: period.end_time
  };
}

// The registration merge detector uses schedule dates, whereas the ordinary
// duplicate guard uses contract dates. Explicit billing must also fence a drifted
// master before replacing its pending request.
function _findConfirmedBillingMergeCandidates_(ss, req) {
  var master = ss.getSheetByName('계약마스터'), schedule = ss.getSheetByName('스케줄상세');
  if (!master || !schedule) throw new Error('승인회차 등록의 계약/스케줄 사전조회가 필요합니다');
  var contracts = {};
  if (master.getLastRow() >= 2) master.getRange(2, 1, master.getLastRow() - 1, 10).getDisplayValues().forEach(function(row) {
    contracts[String(row[0] || '').trim()] = { phone: _confirmRequestPhoneKey_(row[2]), status: String(row[9] || '').trim() };
  });
  var expected = {
    customerName: String(req.예약자명 || '').trim(), requestPhoneKey: _confirmRequestPhoneKey_(req.연락처),
    checkoutDate: _confirmRequestDateKey_(req.반출일), checkoutTime: _confirmRequestTimeKey_(req.반출시간),
    returnDate: _confirmRequestDateKey_(req.반납일), returnTime: _confirmRequestTimeKey_(req.반납시간)
  };
  var found = {};
  if (schedule.getLastRow() >= 2) schedule.getRange(2, 1, schedule.getLastRow() - 1, 13).getDisplayValues().forEach(function(row) {
    var tid = String(row[1] || '').trim();
    if (isRegisterMergeCandidate_(row, contracts[tid], expected)) found[tid] = true;
  });
  return Object.keys(found);
}

function _confirmedReservationResult_(normalized, effectiveRequestId, replacedReqIDs, registrationOutcome, expectedFinalSetComponents) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  var groups = _buildConfirmRequestGroups_(sheet).filter(function(group) {
    return String(group.reqID || "").trim().toUpperCase() === effectiveRequestId;
  });
  if (groups.length !== 1) throw new Error("registration readback request is missing: " + effectiveRequestId);
  var group = groups[0];
  if (normalized.customer_identity_update) {
    var finalIdentity = normalized.customer_identity_update;
    if (group.name !== finalIdentity.name || group.phone !== _confirmRequestPhoneKey_(finalIdentity.phone) ||
        (finalIdentity.discount_type !== undefined && group.discount !== finalIdentity.discount_type)) {
      throw new Error("registered reservation authoritative readback mismatch: completed customer identity");
    }
  }
  if (!Array.isArray(expectedFinalSetComponents)) {
    throw new Error("registration expected set component readback is missing");
  }
  if (normalized.request_id === null) {
    var expectedCandidate = normalized.pending_request_candidate;
    if (!expectedCandidate ||
        group.name !== expectedCandidate.customer_name ||
        group.phone !== _confirmRequestPhoneKey_(expectedCandidate.phone) ||
        group.discount !== expectedCandidate.discount_type ||
        group.memo !== expectedCandidate.memo ||
        group.extraRequest !== expectedCandidate.extra_request) {
      throw new Error("registered reservation authoritative readback mismatch: customer terms");
    }
  }
  if (!_staffConfirmedSetComponentsEquivalent_(group.setComponentItems || [], expectedFinalSetComponents)) {
    throw new Error("registered reservation authoritative readback mismatch: request set components");
  }
  var tradeIds = group.tradeIds.filter(function(value, index, all) { return value && all.indexOf(value) === index; });
  var completed = group.rows.length > 0 && group.statuses.length === group.rows.length &&
    group.statuses.every(function(status) { return isRegisterCompletedStatus_(status); }) &&
    group.registerActions.length === group.rows.length &&
    group.registerActions.every(function(action) { return action === "등록"; }) &&
    tradeIds.length === 1;
  if (!completed) {
    return {
      schema: "village-confirmed-reservation-commit-result/v1",
      success: false,
      status: "blocked",
      request_id: normalized.request_id,
      effective_request_id: effectiveRequestId,
      replaced_request_ids: replacedReqIDs,
      error: {
        type: "registration_blocked",
        message: String(group.statuses[group.statuses.length - 1] || "등록이 완료되지 않았습니다").slice(0, 500)
      },
      customerNotificationAttempted: false,
      customerNotificationSent: false
    };
  }
  var tradeId = tradeIds[0];
  var state = readRegisteredTradeCorrectionState_(tradeId, true);
  var expectedPeriodKey = [
    normalized.desired_period.start_date, normalized.desired_period.start_time,
    normalized.desired_period.end_date, normalized.desired_period.end_time
  ].join("|");
  var desiredQuantities = {};
  normalized.desired_after.forEach(function(item) {
    desiredQuantities[item.name] = (desiredQuantities[item.name] || 0) + item.quantity;
  });
  var registeredRows = state.schedule && Array.isArray(state.schedule.rows) ? state.schedule.rows : [];
  var finalSetComponents = registeredRows.filter(function(row) {
    return row && row.isComponent === true;
  }).map(function(row) {
    return {
      set_item: String(row.setName || "").normalize("NFKC").trim(),
      component_item: String(row.name || "").normalize("NFKC").trim(),
      quantity: Number(row.qty) || 1
    };
  });
  var finalSetComponentsMatch = _staffConfirmedSetComponentsEquivalent_(
    finalSetComponents,
    expectedFinalSetComponents
  );
  var expectedDiscount = _normalizeDiscountTypeOrBlank_(group.discount);
  if (normalized.billing_rounds !== undefined &&
      (state.contract.rounds !== normalized.billing_rounds || state.contract.billingRounds !== normalized.billing_rounds)) {
    throw new Error('registered reservation authoritative readback mismatch: 승인회차');
  }
  if (expectedDiscount && state.contract.discountType !== expectedDiscount) {
    throw new Error('registered reservation authoritative readback mismatch: 할인유형');
  }
  if (state.contract.startDate !== normalized.desired_period.start_date ||
      state.contract.startTime !== normalized.desired_period.start_time ||
      state.contract.endDate !== normalized.desired_period.end_date ||
      state.contract.endTime !== normalized.desired_period.end_time ||
      state.schedule.periods.length !== 1 || state.schedule.periods[0] !== expectedPeriodKey ||
      _registeredTradeTopLevelQuantitySignature_(state.schedule.topLevelQuantities) !==
        _registeredTradeTopLevelQuantitySignature_(desiredQuantities) ||
      !finalSetComponentsMatch ||
      !state.ledger || state.ledger.rows < 1 || state.ledger.startDate !== normalized.desired_period.start_date) {
    throw new Error("registered reservation authoritative readback mismatch");
  }
  return {
    schema: "village-confirmed-reservation-commit-result/v1",
    success: true,
    status: "ok",
    request_id: normalized.request_id,
    effective_request_id: effectiveRequestId,
    trade_id: tradeId,
    replaced_request_ids: replacedReqIDs,
    final_plan: _confirmedReservationPlanForFence_(normalized.desired_after),
    final_set_components: finalSetComponents,
    final_period: _confirmedReservationPeriodForFence_(normalized.desired_period),
    authoritative: { request: group, registered_trade: state },
    customerNotificationAttempted: registrationOutcome && registrationOutcome.customerNotificationAttempted === true,
    customerNotificationSent: registrationOutcome && registrationOutcome.customerNotificationSent === true
  };
}

// JSON/HTTP로 위조할 수 없는 동일 GAS 런타임 capability. confirmed commit이 이미
// 획득한 ScriptLock을 registerByReqID에 단 한 번 넘겨 RQ 교체와 등록을 한 임계구역으로 묶는다.
var CONFIRMED_RESERVATION_LOCK_CAPABILITY_ = {};

function commitConfirmedReservation(args) {
  var normalized;
  var effectiveRequestId = "";
  var replacedReqIDs = [];
  var expectedFinalSetComponents = [];
  var stage = "preflight";
  var appliedStages = [];
  var scriptLock = LockService.getScriptLock();
  var userLock = LockService.getUserLock();
  var scriptLockHeld = false;
  var userLockHeld = false;
  try {
    // 확인요청의 시트 기반 운영 기록도 UserLock → ScriptLock 순서로 쓴다.
    // 이 진입점은 ScriptLock 소유권을 등록 함수에 넘기므로 상속받은 락은 받지 않는다.
    if (scriptLock.hasLock()) {
      var inheritedLockError = new Error("등록 작업은 기존 ScriptLock 밖에서 호출해야 합니다.");
      inheritedLockError.code = "registration_busy";
      throw inheritedLockError;
    }
    try {
      if (!userLock.hasLock()) {
        userLock.waitLock(30000);
        userLockHeld = true;
      }
    } catch (userLockError) {
      var inputBusyError = new Error("다른 예약 입력을 처리 중입니다. 자동 재시도하지 말고 현재 상태를 다시 확인하세요.");
      inputBusyError.code = "registration_busy";
      throw inputBusyError;
    }
    if (!scriptLock.tryLock(30000)) {
      var busyError = new Error("다른 등록 작업이 진행 중입니다. 자동 재시도하지 말고 현재 상태를 다시 확인하세요.");
      busyError.code = "registration_busy";
      throw busyError;
    }
    scriptLockHeld = true;
    normalized = _normalizeConfirmedReservationCommit_(args && args.registration ? args.registration : args);
    var operationId = String(args && args.operation_id || "").trim().toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(operationId)) {
      throw new Error("operation_id must be a canonical UUID v4");
    }
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var sheet = ss.getSheetByName("확인요청");
    if (!sheet) throw new Error("확인요청 시트 없음");
    var catalogReviewIssues = _collectConfirmedReservationCatalogIssues_(ss, normalized.desired_after);
    var initialFence;
    if (normalized.request_id === null) {
      if (normalized.billing_rounds !== undefined) {
        var billingBootstrap = _confirmedReservationBootstrapRequest_(normalized);
        if (_findRegisteredTradesForConfirmRequest_(ss, billingBootstrap).length ||
            _findConfirmedBillingMergeCandidates_(ss, billingBootstrap).length) {
          var billingBootstrapError = new Error('승인회차는 기존 거래와 합치지 않습니다. 기존 거래 회차 정정 경로를 사용하세요');
          billingBootstrapError.code = 'registered_trade_exists';
          throw billingBootstrapError;
        }
      }
      stage = "pending_request_bootstrap";
      var bootstrap = _insertAndCheckRequest(_confirmedReservationBootstrapRequest_(normalized));
      effectiveRequestId = String(bootstrap && bootstrap.reqID || "").trim().toUpperCase();
      replacedReqIDs = Array.isArray(bootstrap && bootstrap.replacedReqIDs) ? bootstrap.replacedReqIDs.slice() : [];
      if (!/^RQ-\d{6}-\d{3}$/.test(effectiveRequestId) || replacedReqIDs.length > 0) {
        throw new Error("pending request bootstrap readback mismatch");
      }
      appliedStages.push("pending_request_bootstrap");
      initialFence = _resolveStaffConfirmedPendingRequestFence_(sheet, {
        target_scope: "pending_request",
        request_id: effectiveRequestId,
        expected_before: normalized.desired_after,
        expected_set_components: Array.isArray(bootstrap.finalSetComponents)
          ? bootstrap.finalSetComponents : [],
        expected_period: normalized.desired_period
      });
      if (bootstrap.matchedRegisteredTradeId) {
        var bootstrapRegisteredError = new Error(
          "동일 고객·기간의 활성 등록 거래가 있어 새 확인요청만 보존하고 자동 등록을 중단합니다: " +
          String(bootstrap.matchedRegisteredTradeId)
        );
        bootstrapRegisteredError.code = "registered_trade_exists";
        throw bootstrapRegisteredError;
      }
    } else {
      initialFence = _resolveStaffConfirmedPendingRequestFence_(sheet, {
        target_scope: "pending_request",
        request_id: normalized.request_id,
        expected_before: normalized.expected_before,
        expected_set_components: normalized.expected_set_components,
        expected_period: normalized.expected_period
      });
    }
    if (normalized.customer_identity_update) {
      _assertPendingCustomerIdentityUpdate_(initialFence.group, normalized.customer_identity_update,
        {예약자명: normalized.customer_identity_update.name, 연락처: normalized.customer_identity_update.phone}, normalized.source_evidence);
    }
    expectedFinalSetComponents = _projectStaffConfirmedDesiredSetComponents_(
      normalized.request_id === null ? [] : normalized.expected_before,
      initialFence.expectedSetComponents || [],
      normalized.desired_after,
      ss.getSheetByName("세트마스터"),
      normalized.set_component_selections
    );
    var registeredTradeIds = [];
    if (normalized.billing_rounds !== undefined) {
      var billingRequest = _confirmedReservationRegisteredMatchRequest_(sheet, initialFence, normalized.desired_period);
      if (normalized.customer_identity_update) {
        billingRequest.예약자명 = normalized.customer_identity_update.name;
        billingRequest.연락처 = normalized.customer_identity_update.phone;
      }
      registeredTradeIds = _findConfirmedBillingMergeCandidates_(ss, billingRequest);
    }
    [normalized.expected_period, normalized.desired_period].forEach(function(period) {
      _findRegisteredTradesForConfirmRequest_(
        ss,
        _confirmedReservationRegisteredMatchRequest_(sheet, initialFence, period)
      ).forEach(function(tradeId) {
        if (registeredTradeIds.indexOf(tradeId) < 0) registeredTradeIds.push(tradeId);
      });
      if (normalized.customer_identity_update) {
        var completedCustomer = _confirmedReservationRegisteredMatchRequest_(sheet, initialFence, period);
        completedCustomer.예약자명 = normalized.customer_identity_update.name;
        completedCustomer.연락처 = normalized.customer_identity_update.phone;
        _findRegisteredTradesForConfirmRequest_(ss, completedCustomer).forEach(function(tradeId) {
          if (registeredTradeIds.indexOf(tradeId) < 0) registeredTradeIds.push(tradeId);
        });
      }
    });
    if (registeredTradeIds.length > 0) {
      var registeredError = new Error(
        "동일 고객·기간의 활성 등록 거래가 있어 pending 등록 경로를 중단합니다: " + registeredTradeIds.join(", ")
      );
      registeredError.code = "registered_trade_exists";
      throw registeredError;
    }
    if (!effectiveRequestId) effectiveRequestId = normalized.request_id;
    var needsReplacement = normalized.request_id !== null &&
      (normalized.customer_identity_update || !_confirmedReservationPlanEquivalent_(normalized.expected_before, normalized.desired_after) ||
       !_confirmedReservationPeriodEquivalent_(normalized.expected_period, normalized.desired_period));
    if (needsReplacement) {
      stage = "pending_request_replacement";
      var replacement = _insertAndCheckRequest(
        _confirmedReservationReplacementRequest_(
          sheet,
          initialFence,
          normalized,
          expectedFinalSetComponents
        )
      );
      effectiveRequestId = String(replacement.reqID || "").trim().toUpperCase();
      replacedReqIDs = Array.isArray(replacement.replacedReqIDs) ? replacement.replacedReqIDs.slice() : [];
      if (!/^RQ-\d{6}-\d{3}$/.test(effectiveRequestId) ||
          replacedReqIDs.length !== 1 || replacedReqIDs[0] !== normalized.request_id ||
          !_staffConfirmedSetComponentsEquivalent_(
            Array.isArray(replacement.finalSetComponents) ? replacement.finalSetComponents : [],
            expectedFinalSetComponents
          )) {
        throw new Error("pending request replacement readback mismatch");
      }
      appliedStages.push("pending_request_replacement");
    }
    if (!needsReplacement && normalized.set_component_selections.length > 0) {
      stage = "pending_request_set_component_selections";
      _applyConfirmedReservationSetSelections_(sheet, effectiveRequestId, normalized.set_component_selections);
      appliedStages.push("set_component_selections");
    }
    stage = "registration";
    var current = _resolveStaffConfirmedPendingRequestFence_(sheet, {
      target_scope: "pending_request",
      request_id: effectiveRequestId,
      expected_before: normalized.desired_after,
      expected_set_components: expectedFinalSetComponents,
      expected_period: normalized.desired_period
    });
    // registerByReqID가 이 lock을 finally에서 해제한다. 호출 직전에 소유권을 넘겨
    // 예외/early return에서도 중복 release 없이 교체→등록 전체를 한 ScriptLock으로 유지한다.
    scriptLockHeld = false;
    var registrationOutcome = registerByReqID(sheet, current.group.rows[0], {
      fromQueue: false,
      failIfBusy: true,
      forbidRegisteredMerge: true,
      noAutomaticReplay: true,
      // 대화의 확정 답변과 별도로 내 예약·견적서 링크를 안내한다.
      // 수동 등록과 같은 거래별 중복 방지 경로가 발송을 담당한다.
      suppressCustomerNotification: false,
      preAcquiredScriptLock: scriptLock,
      confirmedReservationLockCapability: CONFIRMED_RESERVATION_LOCK_CAPABILITY_,
      confirmedReservationFence: {
        target_scope: "pending_request",
        request_id: effectiveRequestId,
        expected_before: normalized.desired_after,
        expected_set_components: current.expectedSetComponents,
        expected_period: normalized.desired_period
      },
      confirmedReservationOperationId: operationId,
      ...(normalized.billing_rounds !== undefined ? { billingRounds: normalized.billing_rounds } : {})
    });
    appliedStages.push("registration");
    stage = "authoritative_readback";
    var confirmedResult = _confirmedReservationResult_(
      normalized,
      effectiveRequestId,
      replacedReqIDs,
      registrationOutcome,
      expectedFinalSetComponents
    );
    if (confirmedResult && confirmedResult.success === true) {
      appliedStages.push("authoritative_readback");
      confirmedResult.applied_stages = appliedStages.slice();
      confirmedResult.inventory_review = { status: "queued", catalog_issues: (catalogReviewIssues || []).concat(registrationOutcome.pricingIssues || []) };
      if(typeof inventoryIdentityBindings_==='function') {
        try {
          confirmedResult.inventory_review.identity_source='장비마스터.장비ID';
          confirmedResult.inventory_review.identity_bindings=inventoryIdentityBindings_(normalized.desired_after);
        } catch(identityError) {
          // Business registration has committed. Never replay it because the
          // supplemental identity read is unavailable; report that gap instead.
          confirmedResult.inventory_review.identity_error=String(identityError.message || identityError);
        }
      }
      // 알림톡은 registerByReqID의 락 해제 후 발송한다. 재조회 뒤에는 재발송하지 않는다.
    }
    return confirmedResult;
  } catch (error) {
    if (error && /^RQ-\d{6}-\d{3}$/.test(String(error.effectiveRequestId || "").trim().toUpperCase())) {
      effectiveRequestId = String(error.effectiveRequestId).trim().toUpperCase();
    }
    if (error && Array.isArray(error.replacedReqIDs)) {
      replacedReqIDs = error.replacedReqIDs.map(function(value) {
        return String(value || "").trim().toUpperCase();
      }).filter(function(value) { return /^RQ-\d{6}-\d{3}$/.test(value); });
    }
    return {
      schema: "village-confirmed-reservation-commit-result/v1",
      success: false,
      status: stage === "preflight" ? "blocked" : "partial_success",
      request_id: normalized ? normalized.request_id : null,
      effective_request_id: effectiveRequestId || null,
      replaced_request_ids: replacedReqIDs,
      trade_id: String(error && error.tradeID || "").trim() || null,
      applied_stages: appliedStages.concat(
        error && Array.isArray(error.appliedStages) ? error.appliedStages : []
      ).filter(function(value, index, all) { return value && all.indexOf(value) === index; }),
      authoritative: error && error.authoritativeRegistrationState ? {
        registered_trade: error.authoritativeRegistrationState
      } : null,
      attempted_stage: stage,
      error: {
        type: String(error && error.code || (stage === "preflight" ? "invalid_or_stale" : "commit_uncertain")),
        message: String(error && error.message || error).slice(0, 500)
      },
      customerNotificationAttempted: false,
      customerNotificationSent: false
    };
  } finally {
    if (scriptLockHeld) {
      try { scriptLock.releaseLock(); } catch (scriptReleaseError) {}
    }
    if (userLockHeld) {
      try { userLock.releaseLock(); } catch (userReleaseError) {}
    }
  }
}

// 직원이 승인한 수요는 먼저 기록하고, 공급/연결 문제는 내구 큐에서 후속 보고한다.
// 승인은 문구 검색이 아니라 검증된 confirmed capability 또는 기존 수동 승인에서 온다.
function prepareRegistrationInventoryReview_(reqID, staffApproved) {
  if (staffApproved) {
    if (typeof queuePreRegistrationStockCheck_ !== "function") throw new Error("재고 후속 보고 큐를 찾을 수 없습니다");
    queuePreRegistrationStockCheck_(reqID, { includeRegistered: true, forceQueue: true });
    return { ready: true, status: "review_queued", inventoryVerified: false };
  }
  return typeof checkPreRegistrationStockBeforeRegister_ === "function"
    ? checkPreRegistrationStockBeforeRegister_(reqID) : { ready: true, status: "disabled" };
}

function registerByReqID(sheet, triggerRow, registerOptions) {
  registerOptions = registerOptions || {};
  var _regPerfT0 = Date.now(); // 계측: 총시간/락대기/알림톡/큐 소진 (perfLog_로 기록)
  // ── 전체 등록 프로세스 직렬화 (동시 실행 방지) ──
  var hasTransferredConfirmedLock = registerOptions.confirmedReservationLockCapability ===
      CONFIRMED_RESERVATION_LOCK_CAPABILITY_ &&
    registerOptions.preAcquiredScriptLock &&
    typeof registerOptions.preAcquiredScriptLock.releaseLock === "function";
  var suppressCustomerNotification = hasTransferredConfirmedLock &&
    registerOptions.suppressCustomerNotification === true;
  if (registerOptions.billingRounds !== undefined &&
      (!hasTransferredConfirmedLock || !isApprovedBillingRounds_(registerOptions.billingRounds))) {
    throw new Error('승인회차는 검증된 confirmed 등록 경로에서만 지정할 수 있습니다');
  }
  var confirmedReservationOperationId = hasTransferredConfirmedLock
    ? String(registerOptions.confirmedReservationOperationId || "").trim().toLowerCase()
    : "";
  if (hasTransferredConfirmedLock &&
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(confirmedReservationOperationId)) {
    throw new Error("confirmed reservation operation_id is invalid");
  }
  var regLock = hasTransferredConfirmedLock
    ? registerOptions.preAcquiredScriptLock
    : LockService.getScriptLock();
  if (!hasTransferredConfirmedLock && !regLock.tryLock(30000)) {
    if (registerOptions.failIfBusy === true) {
      throw new Error("다른 등록 작업이 진행 중입니다. 자동 재시도하지 말고 현재 상태를 다시 확인하세요.");
    }
    var pendingReqID = registerOptions.expectedReqID || String(sheet.getRange(triggerRow, 1).getValue() || "").trim();
    deferRegistrationIntent_(pendingReqID, false);
    return {success:true, queued:true, reqID:pendingReqID};
  }
  var reqID = "";
  var _postRegisterAlimtalk = null; // 락 해제 후 보낼 알림톡 payload (외부 HTTP를 락 밖으로)
  var _postRegisterScheduleFormat = false; // 9천+ 행 전체 서식은 등록 락 밖의 별도 워커로
  var _deferRegistrationDrain = false;
  var _registerOutcome = null;
  var _regPerf = { lockWaitMs: Date.now() - _regPerfT0, reqID: "" };
  try {
  // 락 획득 후 시트 데이터를 새로 읽어야 정확함
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const contractSheet = ss.getSheetByName("계약마스터");
  const schedSheet = ss.getSheetByName("스케줄상세");
  const setSheet = ss.getSheetByName("세트마스터");
  const equipSheet = ss.getSheetByName("장비마스터");

  let lastRow = sheet.getLastRow();
  let allData = sheet.getRange(2, 1, lastRow - 1, 18).getValues();
  // 시간 컬럼은 displayValue로 대체 (1899 timezone 이슈 방지)
  let regDisplayData = sheet.getRange(2, 1, lastRow - 1, 18).getDisplayValues();
  for (var di = 0; di < allData.length; di++) { allData[di][2] = regDisplayData[di][2]; allData[di][4] = regDisplayData[di][4]; allData[di][11] = regDisplayData[di][11]; }
  if (registerOptions.expectedReqID) {
    var requested = allData[triggerRow - 2];
    if (!requested || requested[0] !== registerOptions.expectedReqID) {
      triggerRow = allData.findIndex(function(row) { return row[0] === registerOptions.expectedReqID; }) + 2;
      if (triggerRow < 2) return;
    }
  }
  const triggerIdx = triggerRow - 2;
  reqID = allData[triggerIdx][0];
  if (!hasTransferredConfirmedLock && reqID) {
    var intentProps = villageScriptProperties_();
    var directIntent = intentProps.getProperty('registerDirectIntent_' + reqID);
    var retryIntent = intentProps.getProperty('registerRetryIntent_' + reqID);
    var registered = registrationQueueBinding_(allData, reqID);
    if (!registered && (directIntent || retryIntent)) {
      var activeIndex = allData.findIndex(function(row) {
        return row[0] === reqID && !/^(거절|보류|제외)$/.test(String(row[14] || '').trim());
      });
      if (activeIndex >= 0) {
        if (directIntent) {
          sheet.getRange(activeIndex + 2, 14).setValue('바로등록');
          allData[activeIndex][13] = '바로등록';
        }
        markRegisterQueued_(sheet, activeIndex + 2);
        allData[activeIndex][14] = '등록대기';
        SpreadsheetApp.flush();
      }
    }
    if (registered && registered.code === 'PARTIAL_STATE' && registerOptions.fromQueue === true) {
      if (!finalizeQueuedRequestFromExistingTrade_(sheet, allData, reqID, registered.tradeId)) return registered;
      registered = {success:true, reqID:reqID, tradeId:registered.tradeId, status:'등록완료', alreadyRegistered:true, message:'등록완료'};
    }
    if (directIntent) intentProps.deleteProperty('registerDirectIntent_' + reqID);
    if (retryIntent) intentProps.deleteProperty('registerRetryIntent_' + reqID);
    if (registered) return registered;
    if ((directIntent || retryIntent) && activeIndex < 0) return;
  }
  // 복구 모드는 큐 드레인 재진입(fromQueue) 여부로만 판정한다. O열 '등록대기'로 추론하면
  // onEdit 직전의 내구 pre-mark 때문에 모든 수동 등록이 복구로 오인되어, 신규 요청의
  // 진짜 중복이 '⚠️ 중복' 경고 없이 기존 거래로 조용히 완료 처리된다. 직접 호출 경로는
  // 호출부가 사전 O열 상태로 fromQueue를 결정한다(멈춘 큐 재등록 시나리오 보존).
  const startedFromRegisterQueue = registerOptions.fromQueue === true;

  if (!reqID) {
    sheet.getRange(triggerRow, 15).setValue("❌ 요청ID 없음");
    return;
  }

  // 큐/수동 호출이 ScriptLock을 기다리는 동안 confirmed operation이 시작될 수 있다.
  // 락 밖의 사전검사만 믿지 않고, 락 획득 뒤의 최신 O열을 다시 확인해 절대 재실행하지 않는다.
  if (shouldSkipLegacyRegistrationAfterLock_(allData, reqID, hasTransferredConfirmedLock)) return;

  if (registerOptions.confirmedReservationFence) {
    var requestedConfirmedFence = registerOptions.confirmedReservationFence;
    var exactConfirmedReservationFence = _resolveStaffConfirmedPendingRequestFence_(
      sheet, {
        target_scope: requestedConfirmedFence.target_scope,
        request_id: requestedConfirmedFence.request_id,
        expected_before: requestedConfirmedFence.expected_before,
        expected_set_components: requestedConfirmedFence.expected_set_components,
        expected_period: requestedConfirmedFence.expected_period
      }
    );
    if (!exactConfirmedReservationFence || exactConfirmedReservationFence.group.reqID !== reqID) {
      throw new Error("confirmed reservation exact request fence mismatch");
    }
  }

  // 등록 직전 세트 펼침/가용확인을 한 번 더 보장한다.
  // 배치 입력 중 확인 락이 밀리면 I열이 비어 세트가 단품으로 등록될 수 있다.
  _processByReqID(sheet, triggerRow);
  SpreadsheetApp.flush();
  lastRow = sheet.getLastRow();
  allData = sheet.getRange(2, 1, lastRow - 1, 18).getValues();
  regDisplayData = sheet.getRange(2, 1, lastRow - 1, 18).getDisplayValues();
  for (var rdi = 0; rdi < allData.length; rdi++) {
    allData[rdi][2] = regDisplayData[rdi][2];
    allData[rdi][4] = regDisplayData[rdi][4];
    allData[rdi][11] = regDisplayData[rdi][11];
  }
  if (requestedConfirmedFence) {
    var postProcessConfirmedFence = _resolveStaffConfirmedPendingRequestFence_(
      sheet, {
        target_scope: requestedConfirmedFence.target_scope,
        request_id: requestedConfirmedFence.request_id,
        expected_before: requestedConfirmedFence.expected_before,
        expected_set_components: requestedConfirmedFence.expected_set_components,
        expected_period: requestedConfirmedFence.expected_period
      }
    );
    if (!postProcessConfirmedFence || postProcessConfirmedFence.group.reqID !== reqID) {
      throw new Error("confirmed reservation post-process exact request fence mismatch");
    }
  }
  const directRegisterApproved = hasTransferredConfirmedLock || requestHasDirectRegisterApproval_(allData, reqID);
  var stockNotice = prepareRegistrationInventoryReview_(reqID, directRegisterApproved);
  if (stockNotice.ready === false) {
    markRequestRegisterFailed_(sheet,allData,reqID,'재고 경보 전달 확인 대기 — 확인요청은 보존되며 알림은 자동 재시도합니다');
    return;
  }
  var blockingRegisterIssue = getBlockingRegisterIssue_(allData, reqID, directRegisterApproved);
  if (blockingRegisterIssue) {
    markRequestRegisterFailed_(sheet, allData, reqID, blockingRegisterIssue);
    return;
  }

  // ── 예약자명 확인 ──
  let 예약자명, 연락처, 할인유형;
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    if (allData[i][10]) { 예약자명 = allData[i][10]; }  // K열
    if (allData[i][11]) { 연락처 = allData[i][11]; }    // L열
    if (allData[i][12]) { 할인유형 = allData[i][12]; }  // M열 (과거 업체명 → 현재 할인유형)
  }

  if (!예약자명) {
    sheet.getRange(triggerRow, 15).setValue("❌ 예약자명 입력 필요");
    sheet.getRange(triggerRow, 14).clearContent();
    return;
  }

  if (!연락처 && 예약자명) {
    var dbSheet = ss.getSheetByName("고객DB");
    if (dbSheet && dbSheet.getLastRow() >= 2) {
      var dbData = dbSheet.getDataRange().getValues();
      var matches2 = [];
      for (var di2 = 1; di2 < dbData.length; di2++) {
        if (String(dbData[di2][1]).trim() === String(예약자명).trim()) {
          matches2.push(String(dbData[di2][0]).trim());
        }
      }
      if (matches2.length === 1) {
        연락처 = matches2[0];
        for (var fi = 0; fi < allData.length; fi++) {
          if (allData[fi][0] === reqID && allData[fi][10]) {
            sheet.getRange(fi + 2, 12).setValue(연락처);
            break;
          }
        }
      } else if (matches2.length > 1) {
        // 동명이인 → 연락처 직접 입력 필요
        sheet.getRange(triggerRow, 15).setValue("❌ 동명이인 " + matches2.length + "명 존재 — 연락처 직접 입력 필요");
        sheet.getRange(triggerRow, 15).setBackground("#FFC7CE");
        sheet.getRange(triggerRow, 14).clearContent();
        return;
      }
    }
  }

  if (!연락처) {
    sheet.getRange(triggerRow, 15).setValue("❌ 연락처 입력 필요");
    sheet.getRange(triggerRow, 14).clearContent();
    return;
  }

  // ── 할인유형 미확정(M열 공란) → 등록 시점 고객DB I열 폴백 ──
  // 카톡 값이 없을 때만 고객DB를 쓴다. 폴백 실패는 공란 유지(계약마스터 기록 시 '일반').
  // 동명이인 방어(_insertAndCheckRequest와 동일 원칙): 요청 연락처가 고객DB의 어떤
  // 행과도 일치하지 않으면 이름만 같은 매칭은 타인이다 — 타인의 단골/제휴 할인을
  // 신규 고객에게 붙이지 않는다.
  if (!할인유형) {
    try {
      var _discountFallbackMatches = _findConfirmRequestCustomerDbMatches_(ss, 예약자명, 연락처);
      var _fallbackPhoneKey = _confirmRequestPhoneKey_(연락처);
      if (_fallbackPhoneKey) {
        _discountFallbackMatches = (_discountFallbackMatches || []).filter(function(m) {
          return m.phoneKey && m.phoneKey === _fallbackPhoneKey;
        });
      }
      할인유형 = _bestConfirmRequestCustomerDbDiscount_(_discountFallbackMatches) || "";
    } catch (discountFallbackErr) {}
  }

  // ── 이미 등록된 건인지 확인 (거절/보류된 건은 재등록 허용) ──
  var hasCompleted = false;
  var hasRejectedOrHeld = false;
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] === reqID) {
      var rowStatus = String(allData[i][14] || "").trim();
      if (isRegisterCompletedStatus_(rowStatus)) hasCompleted = true;
      if (rowStatus === "거절" || rowStatus === "보류") hasRejectedOrHeld = true;
    }
  }
  if (hasCompleted && !hasRejectedOrHeld) {
    var completedTradeID = getRequestExistingTradeID_(allData, reqID);
    if (startedFromRegisterQueue && completedTradeID) {
      finalizeQueuedRequestFromExistingTrade_(sheet, allData, reqID, completedTradeID);
      return;
    }
    sheet.getRange(triggerRow, 15).setValue("⚠️ 이미 등록됨");
    return;
  }
  // 거절/보류 후 재등록 시 기존 상태 초기화 (시트 + 메모리 allData 양쪽)
  if (hasRejectedOrHeld) {
    for (let i = 0; i < allData.length; i++) {
      if (allData[i][0] === reqID) {
        var rs = String(allData[i][14] || "").trim();
        if (rs === "거절" || rs === "보류" || isRegisterCompletedStatus_(rs)) {
          sheet.getRange(i + 2, 14).clearContent();  // N열 초기화
          sheet.getRange(i + 2, 15).clearContent();  // O열 초기화
          sheet.getRange(i + 2, 15).setBackground(null);
          allData[i][14] = "";  // 메모리도 초기화 (스케줄상세 등록 시 스킵 방지)
        }
      }
    }
    SpreadsheetApp.flush();
  }

  // ── O열 재확인 (동시 클릭 대비 — 락 안에서 실행) ──
  var recheckData = sheet.getRange(2, 1, lastRow - 1, 15).getValues();
  for (let i = 0; i < recheckData.length; i++) {
    if (recheckData[i][0] === reqID && isRegisterCompletedStatus_(recheckData[i][14])) {
      if (startedFromRegisterQueue) {
        var recheckAllData = sheet.getRange(2, 1, lastRow - 1, 18).getValues();
        var recheckTradeID = getRequestExistingTradeID_(recheckAllData, reqID);
        if (recheckTradeID) {
          finalizeQueuedRequestFromExistingTrade_(sheet, recheckAllData, reqID, recheckTradeID);
          return;
        }
      }
      sheet.getRange(triggerRow, 15).setValue("⚠️ 이미 등록됨");
      sheet.getRange(triggerRow, 14).clearContent();
      return;
    }
  }

  // ── 스케줄상세 중복 등록 체크 ──
  var dupDate = "";
  var dupEquips = [];
  for (var di = 0; di < allData.length; di++) {
    if (allData[di][0] !== reqID) continue;
    if (allData[di][14] === "거절" || allData[di][14] === "보류" || allData[di][14] === "제외") continue;
    if (allData[di][1]) {
      var dv = allData[di][1];
      dupDate = dv instanceof Date ? Utilities.formatDate(dv, "Asia/Seoul", "yyyy-MM-dd") : String(dv).trim();
    }
    if (allData[di][5]) dupEquips.push(String(allData[di][5]).trim());
  }
  if (dupDate && dupEquips.length > 0 && 예약자명) {
    var dupTid = checkDuplicateRequest(ss, 예약자명, dupDate, dupEquips, 연락처);
    if (dupTid) {
      if (startedFromRegisterQueue) {
        finalizeQueuedRequestFromExistingTrade_(sheet, allData, reqID, dupTid);
        return;
      }
      sheet.getRange(triggerRow, 15).setValue("⚠️ 중복: 동일 건이 이미 등록됨 (거래ID: " + dupTid + ")");
      sheet.getRange(triggerRow, 14).clearContent();
      return;
    }
  }

  // ── 카테고리 미선택 장비 체크 (세트 구성품 중 구체 모델 미선택 차단) ──
  // 어느 행/어느 세트 구성품이 막는지 O/I/J/F note에 명시한다.
  const 미선택목록 = [];
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    // '바로 등록'은 사장님의 최종 승인이다. 구체 모델 대신 현재 카테고리명을
    // 그대로 스케줄상세에 기록하고, 날짜/연락처 같은 구조 오류만 계속 차단한다.
    if (directRegisterApproved) continue;
    // 제외/거절/보류 행은 사장님이 이미 뺀 것 → 모델 미선택이어도 등록을 막지 않는다.
    // (예: 세트 구성품 '소프트박스'를 제외했는데도 계속 등록이 막히던 문제)
    var 행상태 = String(allData[i][14] || "").trim(); // O열: 등록상태
    if (행상태 === "제외" || 행상태 === "거절" || 행상태 === "보류") continue;
    const 장비명 = allData[i][5]; // F열
    if (!장비명) continue;
    if (String(allData[i][8]) === "세트") continue; // 세트 헤더 스킵
    const eqCheck = findEquipment(장비명, equipSheet);
    if (!eqCheck) {
      const catItems = findEquipmentByCategory(장비명, equipSheet);
      if (catItems.length > 0) {
        var issueRow = i + 2;
        var ownerSet = "";
        var qTag = String(allData[i][16] || "").trim();
        if (qTag.indexOf("[세트]") === 0) ownerSet = qTag.substring(4);
        var detail = _setModelSelectionPrompt_(sheet, issueRow, 장비명, catItems, ownerSet);
        var label = issueRow + "행 " + (ownerSet ? ownerSet + " > " : "") + "'" + 장비명 + "'";
        var names = _modelSelectionCandidateNames_(catItems, 3);
        if (names.length) label += " (후보: " + names.join(" / ") + (catItems.length > names.length ? " 외" : "") + ")";
        미선택목록.push(label);
      }
    }
  }
  if (미선택목록.length > 0) {
    sheet.getRange(triggerRow, 15).setValue("❌ 모델 미선택: " + 미선택목록.join("; ") + " → 해당 F열에서 구체 모델 선택 후 다시 등록");
    sheet.getRange(triggerRow, 15).setBackground("#FFC7CE");
    sheet.getRange(triggerRow, 14).clearContent();
    return;
  }

  // ── 날짜 정보 (첫 행에서) ──
  let 반출일, 반출시간, 반납일, 반납시간;
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] === reqID && allData[i][1]) {
      반출일 = allData[i][1];
      반출시간 = allData[i][2];
      반납일 = allData[i][3];
      반납시간 = allData[i][4];
      break;
    }
  }

  if (!반출일 || !반납일) {
    sheet.getRange(triggerRow, 15).setValue("❌ 날짜 정보 없음");
    sheet.getRange(triggerRow, 14).clearContent();
    return;
  }

  // ── 날짜/시간을 문자열로 변환 (Date객체 → 포맷 문자열) ──
  // fmtDT()로 "yyyy-MM-dd HH:mm" 형태 얻은 후 분리
  const 반출dtStr = fmtDT(반출일, 반출시간);
  const 반납dtStr = fmtDT(반납일, 반납시간);
  let 반출일str = 반출dtStr.split(' ')[0] || "";
  let 반출시간str = 반출dtStr.split(' ')[1] || "";
  let 반납일str = 반납dtStr.split(' ')[0] || "";
  let 반납시간str = 반납dtStr.split(' ')[1] || "";

  // 수동 편집으로 시트에 남은 24:00·분 단위 시각도 입력 경로와 같은 경계로
  // 정규화한 뒤에만 스케줄상세·계약마스터·계약서에 기록한다.
  try {
    const 등록시간창 = _normalizeConfirmRequestWindowFields_(반출일str, 반출시간str, 반납일str, 반납시간str);
    반출일str = 등록시간창.반출일;
    반출시간str = 등록시간창.반출시간;
    반납일str = 등록시간창.반납일;
    반납시간str = 등록시간창.반납시간;
  } catch (normErr) {
    sheet.getRange(triggerRow, 15).setValue("❌ 반출·반납 일시 형식 오류: " + normErr.message);
    sheet.getRange(triggerRow, 15).setBackground("#FFC7CE");
    sheet.getRange(triggerRow, 14).clearContent();
    return;
  }

    // ── 동일 예약자명+일정 기존 거래 합치기 모드 ──
    var mergeMode = false;
    var mergeTargetTID = null;
    var mergeTargetScheduleRows = [];
    if (예약자명 && 반출일str && 반납일str) {
      var _mergeRequestPhoneKey = _confirmRequestPhoneKey_(연락처);
      var _mergeContractByTid = {};
      var _mergeContractLastRow = contractSheet.getLastRow();
      if (_mergeContractLastRow >= 2) {
        contractSheet.getRange(2, 1, _mergeContractLastRow - 1, 10).getDisplayValues().forEach(function(row) {
          var contractTid = String(row[0] || '').trim();
          if (!contractTid) return;
          _mergeContractByTid[contractTid] = {
            phone: _confirmRequestPhoneKey_(row[2]),
            status: String(row[9] || '').trim()
          };
        });
      }
      var _sLR = schedSheet.getLastRow();
      if (_sLR >= 2) {
        var _sData = schedSheet.getRange(2, 1, _sLR - 1, 13).getDisplayValues();
        var _mergeExpected = {
          customerName: 예약자명,
          checkoutDate: 반출일str,
          checkoutTime: 반출시간str,
          returnDate: 반납일str,
          returnTime: 반납시간str,
          requestPhoneKey: _mergeRequestPhoneKey
        };
        for (var si = 0; si < _sData.length; si++) {
          var _candidateTid = String(_sData[si][1] || '').trim();
          var _candidateContract = _mergeContractByTid[_candidateTid];
          // 취소/반출/반납완료 거래나 계약마스터 없는 고아 스케줄은 앱에서 숨겨질 수 있다.
          // 여기에 합치면 신규 계약 행을 만들지 않아 예약이 통째로 사라진 것처럼 보인다.
          if (!isRegisterMergeCandidate_(_sData[si], _candidateContract, _mergeExpected)) continue;
          mergeTargetTID = _candidateTid;
          break;
        }
        if (mergeTargetTID) {
          mergeTargetScheduleRows = _sData.filter(function(row) {
            return String(row[1] || '').trim() === String(mergeTargetTID).trim();
          });
        }
      }
      if (mergeTargetTID) mergeMode = true;
    }
    if (mergeMode && registerOptions.forbidRegisteredMerge === true) {
      var forbiddenMergeError = new Error(
        "기존 등록 거래와의 합침은 confirmed pending 등록 경로에서 허용되지 않습니다: " + mergeTargetTID
      );
      forbiddenMergeError.code = "registered_trade_exists";
      throw forbiddenMergeError;
    }
    // 기존 거래 합침도 제외 투영 HTTP와 같은 거래별 fence를 지킨다. 요청은
    // 삭제/완료 처리하지 않고 내구 대기에 보존해 짧은 claim 해제 후 재시도한다.
    if (mergeMode && mergeTargetTID) {
      var mergeMutationBlock = dashboardTradeMutationLeaseError_(
        villageScriptProperties_(), mergeTargetTID, 'equipmentAdd', ''
      );
      if (mergeMutationBlock) {
        if (registerOptions.failIfBusy === true) {
          var mergeBusyError = new Error(mergeMutationBlock.error);
          mergeBusyError.code = mergeMutationBlock.code;
          mergeBusyError.retryable = mergeMutationBlock.retryable;
          throw mergeBusyError;
        }
        _deferRegistrationDrain = true;
        if (markRegisterQueued_(sheet, triggerRow)) enqueuePendingRegister_(reqID, 30000);
        return mergeMutationBlock;
      }
    }
    // 합침 요청에는 기존 품목이 섞여 다시 들어오는 경우가 있다. 새 품목만 쓰도록
    // 현재 거래의 C/D/E(세트/장비/수량)와 정확히 같은 행을 multiset으로 한 번씩 제외한다.
    var mergeSchedulePlan = planMergedScheduleRows_(
      allData, reqID, mergeTargetTID, mergeTargetScheduleRows
    );

  // 모든 유상 상품의 단가를 확인한다. 직원 확정의 미확정 가격은 예약과 분리해 후속 확인한다.
  var registrationPrices = {};
  var registrationPriceIssues = [];
  var registrationPriceNotes = {};
  var registrationPriceLookup = buildDashboardSetLookup_(setSheet);
  var registrationPriceContext = { names: allData.filter(function(row) {
    return row[0] === reqID && Number(row[6]) > 0 && !/제외|취소|거절/.test(String(row[14] || ''));
  }).map(function(row) { return String(row[5] || '').trim(); }) };
  (mergeTargetScheduleRows || []).forEach(function(row) {
    if (Number(row[4]) > 0 && !/취소|거절|삭제/.test(String(row[9] || ''))) registrationPriceContext.names.push(String(row[3] || '').trim());
  });
  mergeSchedulePlan.writeSourceIndexes.forEach(function(i) {
    if (String(allData[i][8] || '') !== '세트' && String(allData[i][16] || '').indexOf('[세트]') === 0) return;
    var priceResolution = resolveStaffApprovedRegistrationPrice_(allData[i][5], registrationPriceLookup, directRegisterApproved, registrationPriceContext);
    registrationPrices[i] = priceResolution.unitPrice;
    if (priceResolution.pricingPending) {
      registrationPriceIssues.push(priceResolution.warning);
      registrationPriceNotes[i] = '[단가확인필요]';
    } else if (priceResolution.canonicalName !== String(allData[i][5] || '').trim()) {
      registrationPriceNotes[i] = '[정식상품]' + priceResolution.canonicalName;
    }
    if (!priceResolution.pricingPending && priceResolution.unitPrice === 0) {
      registrationPriceNotes[i] = '[단가확정:무상]' + (registrationPriceNotes[i] ? '\n' + registrationPriceNotes[i] : '');
    }
  });

  if (hasTransferredConfirmedLock) {
    var noReplayMarker = "⚠️ 자동등록 처리중(재실행 금지) [" + confirmedReservationOperationId + "]";
    for (var nri = 0; nri < allData.length; nri++) {
      if (String(allData[nri][0] || "").trim() !== String(reqID || "").trim()) continue;
      sheet.getRange(nri + 2, 15).setValue(noReplayMarker);
    }
    SpreadsheetApp.flush();
  }

  // ── 거래ID 생성: YYMMDD-NNN ──
  // registerByReqID 전체의 ScriptLock 안에서 양쪽 시트 최대번호를 읽고 즉시 기록하므로
  // 같은 빌리지 등록 경로끼리는 동시에 같은 번호를 발급할 수 없다.
  const now = new Date();
  const dateStr = Utilities.formatDate(now, "Asia/Seoul", "yyMMdd");
  const prefix거래 = dateStr;
  const contractLastRow = contractSheet.getLastRow();
  let maxNum = 0;

  if (contractLastRow >= 2) {
    const ids = contractSheet.getRange(2, 1, contractLastRow - 1, 1).getValues().flat();
    ids.forEach(id => {
      if (id && id.toString().startsWith(prefix거래 + "-")) {
        const parts = id.toString().split("-");
        const num = parseInt(parts[1]);
        if (num > maxNum) maxNum = num;
      }
    });
  }

  // 개고생2.0 거래내역도 같은 스프레드시트 권한으로 직접 확인한다.
  try {
    const 개고생URL = villageScriptProperties_().getProperty("개고생2_URL");
    if (개고생URL) {
      const 개고생SS = SpreadsheetApp.openByUrl(개고생URL);
      const 거래시트 = 개고생SS.getSheetByName("거래내역");
      if (거래시트) {
        const _dCol = 거래시트.getRange(2, 5, Math.max(1, 거래시트.getLastRow() - 1), 1).getValues();
        let 거래lastRow = 1;
        for (let ri = _dCol.length - 1; ri >= 0; ri--) {
          if (_dCol[ri][0] !== "" && _dCol[ri][0] != null) {
            거래lastRow = ri + 2;
            break;
          }
        }
        if (거래lastRow >= 2) {
          const 거래ids = 거래시트.getRange(2, 5, 거래lastRow - 1, 1).getValues().flat();
          거래ids.forEach(id => {
            if (id && id.toString().startsWith(prefix거래 + "-")) {
              const parts = id.toString().split("-");
              const num = parseInt(parts[1]);
              if (num > maxNum) maxNum = num;
            }
          });
        }
      }
    }
  } catch (err) {
    // 연결 시트 접근 실패 시 기존처럼 계약마스터 번호를 사용한다.
  }

  var 거래ID;
  if (mergeMode && mergeTargetTID) {
    거래ID = mergeTargetTID;
  } else {
    거래ID = `${prefix거래}-${String(maxNum + 1).padStart(3, "0")}`;
  }

  // ── 회차 계산 (24시간=1회차, 3시간 이내 초과는 같은 회차) ──
  var 회차 = 1;
  try {
    var startDT = parseDT(반출일str, 반출시간str);
    var endDT = parseDT(반납일str, 반납시간str);
    if (startDT && endDT && endDT > startDT) {
      var totalHours = (endDT - startDT) / (1000 * 60 * 60);
      회차 = Math.max(1, Math.ceil((totalHours - 3) / 24));
    }
  } catch (e) { }

  var approvedBillingNote = '';
  var fixedQuoteNote = fixedTermQuoteRegistrationNote_(allData, reqID, {
    startDate: 반출일str, startTime: 반출시간str, endDate: 반납일str, endTime: 반납시간str
  });
  if (fixedQuoteNote && (mergeMode || registerOptions.billingRounds !== undefined)) {
    throw new Error('기간확정견적은 신규 단독 거래로 등록해야 하며 승인회차와 함께 적용할 수 없습니다');
  }
  if (hasTransferredConfirmedLock && registerOptions.billingRounds !== undefined) {
    회차 = registerOptions.billingRounds;
    approvedBillingNote = writeApprovedBillingRoundsNote_('', 회차, {
      startDate: 반출일str, startTime: 반출시간str, endDate: 반납일str, endTime: 반납시간str
    });
  }
  if (fixedQuoteNote) approvedBillingNote = fixedQuoteNote;
  var registrationSupplyNotes = {};
  if(typeof inventorySupplyApplyRows_ === 'function') {
    var supplyRows=mergeSchedulePlan.writeSourceIndexes.map(function(i){var d=allData[i];return ['',거래ID,String(d[16]||'').indexOf('[세트]')===0?String(d[16]).slice(4):d[5],d[5],d[6]||1,반출일str,반출시간str,반납일str,반납시간str,'대기','',0,예약자명];});
    var supplyGroups={};supplyRows.forEach(function(r){if(r[2]!==r[3])supplyGroups[r[2]]=true;});
    var supplyDemandRows=typeof inventoryIdentityAllocationRows_==='function'?inventoryIdentityAllocationRows_(supplyRows):supplyRows.filter(function(r){return !(r[2]===r[3]&&supplyGroups[r[3]]);});
    var requestedSupply=supplyDemandRows.map(function(r){return {name:r[3],qty:Number(r[4])};});
    var registrationSupplyPlan=checkAvailabilityForAdd_(mergeAvailabilityItems_(requestedSupply),parseDT(반출일str,반출시간str),parseDT(반납일str,반납시간str),ss.getSheetByName('장비마스터'),schedSheet);
    // Preserve deliberate operator registration with a visible real shortage; never invent supply.
    if(registrationSupplyPlan.ok)inventorySupplyApplyRows_(supplyRows,registrationSupplyPlan);
    supplyRows.forEach(function(r,i){registrationSupplyNotes[mergeSchedulePlan.writeSourceIndexes[i]]=r[10];});
  }
  Object.keys(registrationPriceNotes).forEach(function(i) {
    registrationSupplyNotes[i] = registrationPriceNotes[i] + (registrationSupplyNotes[i] ? '\n' + registrationSupplyNotes[i] : '');
  });
    if (!mergeMode) {
  // ── 계약마스터에 등록 (A~L, 12열) — K=할인유형, L=비고 ──
  const newContractRow = contractLastRow + 1;
  contractSheet.getRange(newContractRow, 1, 1, 12).setValues([[
    거래ID, 예약자명, 연락처 || "", "",    // D 업체명/별명은 공란 (필요 시 수동)
    반출일str, 반출시간str, 반납일str, 반납시간str,
    회차, "예약", 할인유형 || "일반", approvedBillingNote
  ]]);
    } else if (mergeTargetTID) {
      // 합침 등록: 카톡 확정 할인유형이 기존 거래와 다르면 K열을 갱신해
      // 이후 계약서 재생성·대시보드·Supabase가 같은 값을 보게 한다.
      try { _updateContractDiscountIfDiffers_(contractSheet, mergeTargetTID, 할인유형); } catch (mergeDiscountErr) {}
    }


    // ── 스케줄상세에 장비 등록 (세트 헤더/구성품/개별 구분) ──
    let schedLastRow = schedSheet.getLastRow();
    let schedCount = 0;
    // 합치기 모드: 기존 거래의 최대 스케줄 번호부터 이어가기
    if (mergeMode && mergeTargetTID && schedLastRow >= 2) {
      var _es = schedSheet.getRange(2, 1, schedLastRow - 1, 2).getValues();
      for (var esi = 0; esi < _es.length; esi++) {
        if (String(_es[esi][1]).trim() === mergeTargetTID) {
          var _p = String(_es[esi][0]).split('-');
          var _n = parseInt(_p[_p.length - 1]);
          if (!isNaN(_n) && _n > schedCount) schedCount = _n;
        }
      }
    }
      var mergeSchedOffset = schedCount;
      // --- writeBaseRow: merge mode uses insert position, normal uses bottom ---
      var writeBaseRow = schedLastRow;
      var neededRows = mergeSchedulePlan.writeSourceIndexes.length;
      if (mergeMode && mergeTargetTID) {
        var _mrgData = schedSheet.getRange(2, 2, schedLastRow - 1, 1).getValues();
        var mergeLastRow = 0;
        for (var mi = _mrgData.length - 1; mi >= 0; mi--) {
          if (String(_mrgData[mi][0]).trim() === mergeTargetTID) { mergeLastRow = mi + 2; break; }
        }
        if (mergeLastRow > 0 && neededRows > 0) {
          schedSheet.insertRowsAfter(mergeLastRow, neededRows + 2);
          writeBaseRow = mergeLastRow - mergeSchedOffset;
          schedLastRow = schedSheet.getLastRow();
        }
      } else {
        if (schedLastRow + neededRows > schedSheet.getMaxRows()) {
          schedSheet.insertRowsAfter(schedSheet.getMaxRows(), neededRows + 10);
        }
      }

    mergeSchedulePlan.writeSourceIndexes.forEach(function(sourceIndex) {
      const i = sourceIndex;
      const 장비명 = allData[i][5];
      const 수량 = allData[i][6] || 1;

      const 결과 = allData[i][8] || "";   // I열
      const 비고 = allData[i][16] || "";   // Q열

      if (String(결과) === "세트") {
        // ── 세트 헤더: C=세트명, D=세트명, L=세트단가 (세트마스터 G열 기준) ──
        const 세트단가 = registrationPrices[i];
        schedCount++;
        const setSchedID = `${거래ID}-${String(schedCount).padStart(2, "0")}`;
        const setRow = writeBaseRow + schedCount;
        schedSheet.getRange(setRow, 1, 1, 13).setValues([[
          setSchedID, 거래ID, 장비명, 장비명, 수량,
          반출일str, 반출시간str, 반납일str, 반납시간str,
          "대기", registrationSupplyNotes[i] || "", 세트단가, 예약자명
        ]]);
        schedSheet.getRange(setRow, 5).setNumberFormat("#,##0");
        schedSheet.getRange(setRow, 12).setNumberFormat("#,##0");
        schedSheet.getRange(setRow, 6, 1, 4).setNumberFormat("@");

      } else if (String(비고).indexOf("[세트]") === 0) {
        // ── 세트 구성품: C=소속세트명, D=구성품명, L=0 ──
        const 소속세트 = String(비고).replace("[세트]", "");
        schedCount++;
        const compID = `${거래ID}-${String(schedCount).padStart(2, "0")}`;
        const compRow = writeBaseRow + schedCount;
        schedSheet.getRange(compRow, 1, 1, 13).setValues([[
          compID, 거래ID, 소속세트, 장비명, 수량,
          반출일str, 반출시간str, 반납일str, 반납시간str,
          "대기", registrationSupplyNotes[i] || "", 0, 예약자명
        ]]);
        schedSheet.getRange(compRow, 5).setNumberFormat("#,##0");
        schedSheet.getRange(compRow, 12).setNumberFormat("#,##0");
        schedSheet.getRange(compRow, 6, 1, 4).setNumberFormat("@");

      } else {
        // ── 단독 품목: 우리 시스템에서는 세트명이 사용자-facing 장비명이다. C=장비명, D=장비명. ──
        const 단가 = registrationPrices[i];
        schedCount++;
        const schedID = `${거래ID}-${String(schedCount).padStart(2, "0")}`;
        const newRow = writeBaseRow + schedCount;
        schedSheet.getRange(newRow, 1, 1, 13).setValues([[
          schedID, 거래ID, 장비명, 장비명, 수량,
          반출일str, 반출시간str, 반납일str, 반납시간str,
          "대기", registrationSupplyNotes[i] || "", 단가, 예약자명
        ]]);
        schedSheet.getRange(newRow, 5).setNumberFormat("#,##0");
        schedSheet.getRange(newRow, 12).setNumberFormat("#,##0");
        schedSheet.getRange(newRow, 6, 1, 4).setNumberFormat("@");
      }
    });

  // ── 스케줄상세 가독성 포맷팅 ──
  // 전체 시트 서식은 수천 행 배경/테두리를 다시 써서 등록 임계구역을 수분간 붙잡는다.
  // 데이터 등록과 무관한 cosmetic 작업이므로 완료 상태를 확정한 뒤 별도 워커에 맡긴다.
  _postRegisterScheduleFormat = true;

  // ── 개고생2.0 거래내역 보장 ──
  // 외부 웹앱 왕복 없이 연결된 시트에 직접 기록하고 읽기검증한다.
  sheet.getRange(triggerRow, 15).setValue("⏳ 개고생2.0 입력 중...");
  var ledgerContext;
  try {
    ledgerContext = openTradeLedgerContext_();
    var ledgerWrite = ensureTradeLedgerRowOnSheet_(ledgerContext.sheet, {
      tradeId: 거래ID,
      startDate: 반출일str,
      customerName: 예약자명,
      phone: 연락처
    }, { dryRun: false });
    sheet.getRange(triggerRow, 15).setValue("✅ 개고생2.0 확인완료 (행" + ledgerWrite.row + ")");
  } catch (ledgerErr) {
    handleRegistrationLedgerFailure_(sheet, allData, reqID, 거래ID, ledgerErr, registerOptions);
    Logger.log("거래내역 저장 실패(등록대기 유지): " + reqID + " / " + ledgerErr.message);
    return;
  }

    // ── 개고생2.0 고객DB에 고객/할인유형 반영 (신규·합침 공통) ──
    // 합침 등록에서도 카톡 확정 할인·수정된 연락처가 고객DB에 남아야 다음 예약이 정확하다.
    try {
      _applyCustomerDbRegistrationWrite_(
        ledgerContext.spreadsheet.getSheetByName("고객DB"), 예약자명, 연락처, 할인유형
      );
    } catch (dbErr) {
      // 실패는 pending 속성으로 남겨 rescue 주기에 재시도 (등록 자체는 계속)
      _queueCustomerDbPendingWrite_(거래ID, 예약자명, 연락처, 할인유형, dbErr && dbErr.message);
      Logger.log("고객DB 저장 실패 (pending 큐 등록): " + dbErr.message);
    }

  // 합침 등록(mergeMode): 기존 거래에 장비만 추가하고 위 계약서 생성 블록을 건너뛰므로,
  // 기존 계약서를 재생성해 추가 장비·금액을 반영한다(디바운스 재생성이라 안전).
  // 누락 시 고객이 받는 계약서에 추가분이 빠져 정산 불일치·분쟁이 생긴다.
  if (mergeMode && mergeTargetTID && mergeSchedulePlan.writeSourceIndexes.length > 0) {
    try { scheduleContractRegen(mergeTargetTID); } catch (mergeRegenErr) {}
  }

  // ── 거래내역 읽기검증을 통과한 뒤에만 확인요청을 완료 처리 ──
  markRequestRegistered_(sheet, allData, reqID, 거래ID, mergeMode ? "등록완료(합침)" : "등록완료");

  // ── 신규 등록 계약서 생성: 합침 등록(위)과 동일한 디바운스 워커로 위임 ──
  // 인라인 생성(Drive 복사+전체 유효성 해제, 3~8초)을 락 홀드에서 제거.
  // 워커(regenPendingContracts)는 P열 거래ID로 R열 추가요청을 다시 읽으므로
  // 반드시 위의 P열 기록 이후에 예약해야 한다.
  if (!mergeMode) {
    try {
      if (villageScriptProperties_().getProperty("CONTRACT_TEMPLATE_ID")) {
        scheduleContractRegen(거래ID);
      }
    } catch (regenErr) {}
  }

  // ── Supabase 동기화 마킹 — 스크립트 쓰기는 onEdit이 안 울리므로 직접 표시 ──
  supaMarkTradeDirty_(거래ID);

  // ── 등록완료 알림톡 + 내 예약 링크 (거래당 1회, 실패해도 등록은 진행) ──
  // POPBILL_TPL_REGISTER 템플릿 미설정 시 자동 스킵 (기존처럼 코워크 카톡 발송으로 운영 가능)
  // 팝빌 토큰+발송+캐시예열은 외부 HTTP 2~3회 — 전역 락 해제 직후(finally)로 미룬다
  if (!suppressCustomerNotification) {
    _postRegisterAlimtalk = {
      거래ID: 거래ID, 예약자명: 예약자명, 연락처: 연락처,
      반출일: 반출일, 반출시간: 반출시간, 반납일: 반납일, 반납시간: 반납시간,
      신규등록: !mergeMode
    };
  }
  _registerOutcome = {
    success: true,
    reqID: reqID,
    tradeID: 거래ID,
    customerNotificationAttempted: !suppressCustomerNotification,
    customerNotificationSent: false,
    pricingPending: registrationPriceIssues.length > 0,
    pricingIssues: registrationPriceIssues
  };

  if (directRegisterApproved) queuePreRegistrationStockCheck_(reqID,{includeRegistered:true,forceQueue:true});

  // dashboard/timeline 캐시 즉시 무효화 → 새로고침 안 해도 다음 fetch는 fresh
  try { invalidateDashboardCache([반출일, 반납일]); } catch (e) {}
  try { invalidateTimelineCache(); } catch (e2) {}

  } catch (registrationError) {
    if (!hasTransferredConfirmedLock && reqID) {
      var failedRows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 16).getValues();
      if (!registrationQueueBinding_(failedRows, reqID)) {
        var failedRow = findConfirmRequestRowByReqID_(sheet, reqID);
        if (failedRow >= 2) {
          sheet.getRange(failedRow, 15).setValue("❌ 등록 실패: " + registrationError.message).setBackground("#FFC7CE");
          sheet.getRange(failedRow, 14).clearContent();
        }
      }
    }
    throw registrationError;
  } finally {
    regLock.releaseLock();
    _regPerf.lockHeldMs = Date.now() - _regPerfT0 - _regPerf.lockWaitMs;
    // 알림톡(외부 HTTP)은 락 해제 직후, 대기열 처리보다 먼저 — 다른 등록 뒤로 밀리지 않게
    if (_postRegisterAlimtalk) {
      var _almT0 = Date.now();
      _regPerf.reqID = String(_postRegisterAlimtalk.거래ID || "");
      try {
        var registerNotificationResult = _postRegisterAlimtalk.신규등록 && sendBookingConfirmationAlimtalk_(
          _postRegisterAlimtalk.거래ID, _postRegisterAlimtalk.예약자명, _postRegisterAlimtalk.연락처,
          _postRegisterAlimtalk.반출일, _postRegisterAlimtalk.반출시간,
          _postRegisterAlimtalk.반납일, _postRegisterAlimtalk.반납시간
        );
        if (!registerNotificationResult) registerNotificationResult = sendRegisterCompleteAlimtalk_(
          _postRegisterAlimtalk.거래ID, _postRegisterAlimtalk.예약자명, _postRegisterAlimtalk.연락처,
          _postRegisterAlimtalk.반출일, _postRegisterAlimtalk.반출시간,
          _postRegisterAlimtalk.반납일, _postRegisterAlimtalk.반납시간
        );
        if (_registerOutcome) {
          _registerOutcome.customerNotificationSent = !!(registerNotificationResult && registerNotificationResult.sent === true);
          _registerOutcome.customerNotification = registerNotificationResult || null;
        }
      } catch (almErr) {
        Logger.log("등록완료 알림톡 실패(등록은 정상): " + almErr.message);
      }
      _regPerf.alimtalkMs = Date.now() - _almT0;
      _postRegisterAlimtalk = null;
    }
    if (_postRegisterScheduleFormat) {
      try { requestScheduleFormat_(); } catch (formatQueueErr) {
        Logger.log("스케줄 서식 비동기 예약 실패(등록은 정상): " + formatQueueErr.message);
      }
      _postRegisterScheduleFormat = false;
    }
    var _drainT0 = Date.now();
    try {
      if (!_deferRegistrationDrain) processRegistrationQueue_(sheet);
    } catch (queueErr) {
      Logger.log("등록대기 자동 처리 실패: " + queueErr.message);
      try { ensurePendingRegisterTrigger_(30000); } catch (triggerErr) {}
    }
    _regPerf.queueDrainMs = Date.now() - _drainT0;
    _regPerf.totalMs = Date.now() - _regPerfT0;
    perfLog_("registerByReqID", _regPerf);
  }
  return _registerOutcome;
}


/**
 * 성능 계측 로그 — Cloud Logging(Logger.log JSON) + '성능로그' 시트가 있으면 append.
 * 시트는 자동 생성하지 않는다 (계측이 운영 시트 구조를 바꾸면 안 됨).
 */
function perfLog_(label, fields) {
  try {
    var payload = { perf: label };
    if (fields) Object.keys(fields).forEach(function(k) { payload[k] = fields[k]; });
    Logger.log("PERF " + JSON.stringify(payload));
    var logSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("성능로그");
    if (logSheet) logSheet.appendRow([new Date(), label, JSON.stringify(fields || {})]);
  } catch (e) {}
}

/**
 * 등록대기 건 순차 처리
 * O열이 "등록대기"인 행을 찾아서 하나씩 registerByReqID 호출
 */
function processRegistrationQueue_(sheet) {
  if (REGISTER_QUEUE_PROCESSING_) return;
  REGISTER_QUEUE_PROCESSING_ = true;
  try {
    var reqIDs = collectPendingRegisterReqIDs_(sheet);
    for (var i = 0; i < reqIDs.length; i++) {
      var pendingReqID = reqIDs[i];
      var pendingRow = findConfirmRequestRowByReqID_(sheet, pendingReqID);
      if (pendingRow < 0) continue;

      // 등록 실행. 한 건 실패가 뒤 요청 등록을 막지 않도록 reqID 단위로 격리한다.
      try {
        registerByReqID(sheet, pendingRow, { fromQueue: true, expectedReqID: pendingReqID });
      } catch (e) {
        Logger.log("등록대기 처리 실패(" + pendingReqID + "): " + e.message);
      }
    }
  } finally {
    REGISTER_QUEUE_PROCESSING_ = false;
  }
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 수정 워크플로 (추가 / 삭제 / 날짜변경)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 거래ID 형식 판별 (YYMMDD-NNN)
 * reqID(RQ-...)와 구분하기 위해 사용
 */
function isTradeID(val) {
  return /^\d{6}-\d{3}$/.test(String(val || ""));
}

/**
 * 수정 행의 H열 "확인" 처리
 * A열에 거래ID가 있는 경우: 계약마스터에서 날짜를 가져와 가용 확인
 */
function checkModificationItem(sheet, row) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schedSheet = ss.getSheetByName("스케줄상세");
  const equipSheet = ss.getSheetByName("장비마스터");
  const contractSheet = ss.getSheetByName("계약마스터");

  const 거래ID = sheet.getRange(row, 1).getValue().toString().trim();
  const 장비명 = sheet.getRange(row, 6).getValue().toString().trim();
  const 수량 = sheet.getRange(row, 7).getValue() || 1;

  if (!장비명) {
    sheet.getRange(row, 9).setValue("❌ 장비명 없음");
    return;
  }

  // 계약마스터에서 날짜 가져오기
  const contractLastRow = contractSheet.getLastRow();
  if (contractLastRow < 2) { sheet.getRange(row, 9).setValue("❌ 계약마스터 없음"); return; }

  const contractData = contractSheet.getRange(2, 1, contractLastRow - 1, 8).getValues();
  let 반출일, 반출시간, 반납일, 반납시간;
  for (let i = 0; i < contractData.length; i++) {
    if (contractData[i][0] === 거래ID) {
      반출일 = contractData[i][4];
      반출시간 = contractData[i][5];
      반납일 = contractData[i][6];
      반납시간 = contractData[i][7];
      break;
    }
  }

  if (!반출일 || !반납일) {
    sheet.getRange(row, 9).setValue("❌ 계약마스터에 해당 거래ID 없음");
    return;
  }

  const schedData = getScheduleData(schedSheet);
  checkSingleRowWithData(sheet, row, 거래ID, 반출일, 반출시간, 반납일, 반납시간, 장비명, 수량, schedData, equipSheet);
  sheet.getRange(row, 8).setValue("확인");
}


/**
 * N열 "추가" → 스케줄상세에 장비 1행 추가 + 계약서 재생성
 */
function addEquipmentToContract(sheet, row) {
  var modificationLock = LockService.getScriptLock();
  var modificationLocked = false;
  var contractRegenQueued = false;
  try { modificationLocked = modificationLock.tryLock(3000); } catch (lockErr) {}
  if (!modificationLocked) {
    sheet.getRange(row, 15).setValue("⏳ 다른 장비 변경 처리 중입니다. 잠시 후 다시 시도해주세요.");
    sheet.getRange(row, 14).clearContent();
    return;
  }
  try {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schedSheet = ss.getSheetByName("스케줄상세");
  const equipSheet = ss.getSheetByName("장비마스터");
  const contractSheet = ss.getSheetByName("계약마스터");

  const 거래ID = sheet.getRange(row, 1).getValue().toString().trim();
  const 장비명 = sheet.getRange(row, 6).getValue().toString().trim();
  const 수량 = sheet.getRange(row, 7).getValue() || 1;
  const 가용결과 = sheet.getRange(row, 9).getValue().toString();

  if (!거래ID || !장비명) {
    sheet.getRange(row, 15).setValue("❌ 거래ID 또는 장비명 없음");
    sheet.getRange(row, 14).clearContent();
    return;
  }
  if (isDashboardTradeCheckoutStarted_(ss, 거래ID)) {
    sheet.getRange(row, 15).setValue("❌ 반출 후 추가는 헤이빌리의 현장 추가를 사용하세요");
    sheet.getRange(row, 14).clearContent();
    return;
  }
  const addLeaseBlock = dashboardTradeMutationLeaseError_(villageScriptProperties_(), 거래ID, 'equipmentAdd', '');
  if (addLeaseBlock) {
    sheet.getRange(row, 15).setValue("⏳ " + addLeaseBlock.error);
    sheet.getRange(row, 14).clearContent();
    return;
  }
  supaMarkTradeDirty_(거래ID); // 스크립트 쓰기 — Supabase 동기화 표시
  try { invalidateDashboardCacheForTrade_(거래ID); } catch (cacheErr) {} // 영향 날짜 캐시 무효화

  // 가용 경고 여부 (차단하지 않고 경고만)
  var 가용경고 = "";
  if (가용결과.indexOf("✅") < 0) {
    가용경고 = 가용결과 || "미확인";
  }

  // 계약마스터에서 날짜 가져오기
  const contractData = contractSheet.getRange(2, 1, Math.max(1, contractSheet.getLastRow() - 1), 8).getValues();
  let 반출일str, 반출시간str, 반납일str, 반납시간str;
  const fmtDate = (d) => { if (!d) return ""; if (d instanceof Date) return Utilities.formatDate(d, "Asia/Seoul", "yyyy-MM-dd"); return String(d); };
  const fmtTime = (d) => { if (!d) return ""; if (d instanceof Date) { return Utilities.formatDate(d, 'Asia/Seoul', 'HH:mm'); } return String(d); };

  var 예약자명_add = "";
  for (let i = 0; i < contractData.length; i++) {
    if (contractData[i][0] === 거래ID) {
      예약자명_add = String(contractData[i][1] || "").trim();  // B열: 예약자명
      반출일str = fmtDate(contractData[i][4]);
      반출시간str = fmtTime(contractData[i][5]);
      반납일str = fmtDate(contractData[i][6]);
      반납시간str = fmtTime(contractData[i][7]);
      break;
    }
  }

  if (!반출일str) {
    sheet.getRange(row, 15).setValue("❌ 계약마스터에 해당 거래ID 없음");
    sheet.getRange(row, 14).clearContent();
    return;
  }

  // 스케줄상세 마지막 행 뒤에 추가
  const schedLastRow = schedSheet.getLastRow();
  // 다음 schedID 번호 = 해당 거래ID의 기존 스케줄ID 중 "최대 suffix + 1".
  // 개수 기반(existingScheds+1)으로 하면 중간 장비를 삭제한 뒤 추가할 때
  // 이미 존재하는 번호와 겹쳐(예: -03 삭제 후 다시 -03) 체크리스트·사진·수량수정이
  // 엉뚱한 행에 적용된다. registerByReqID의 merge 경로와 동일하게 최대 번호 방식으로 통일.
  let maxSchedNum = 0;
  if (schedLastRow >= 2) {
    const schedIdCol = schedSheet.getRange(2, 1, schedLastRow - 1, 2).getValues();
    schedIdCol.forEach(function(r) {
      if (String(r[1]).trim() !== 거래ID) return;
      const parts = String(r[0]).trim().split("-");
      const n = parseInt(parts[parts.length - 1], 10);
      if (!isNaN(n) && n > maxSchedNum) maxSchedNum = n;
    });
  }
  const newSchedNum = maxSchedNum + 1;
  const schedID = `${거래ID}-${String(newSchedNum).padStart(2, "0")}`;

  const setSheet = ss.getSheetByName("세트마스터");
  const 단가 = findSetPrice(장비명, setSheet);

  // 세트면 등록 경로(registerByReqID)와 동일하게 헤더+구성품을 함께 기록한다.
  // 헤더 1행만 쓰면 구성품 재고 점유·반출 체크리스트가 누락돼 이중 배정이 난다.
  const 세트구성품 = getSetComponents(장비명, setSheet);
  const rowsToWrite = [];
  var nextSchedNum = newSchedNum;
  rowsToWrite.push([
    schedID, 거래ID, 장비명, 장비명, 수량,
    반출일str, 반출시간str, 반납일str, 반납시간str,
    "대기", "", 단가, 예약자명_add
  ]);
  세트구성품.forEach(function(comp) {
    nextSchedNum++;
    rowsToWrite.push([
      `${거래ID}-${String(nextSchedNum).padStart(2, "0")}`, 거래ID, 장비명, comp.name,
      (Number(comp.qty) || 1) * (Number(수량) || 1),
      반출일str, 반출시간str, 반납일str, 반납시간str,
      "대기", "", 0, 예약자명_add
    ]);
  });
  const newRow = schedLastRow + 1;
  schedSheet.getRange(newRow, 1, rowsToWrite.length, 13).setValues(rowsToWrite);
  schedSheet.getRange(newRow, 5, rowsToWrite.length, 1).setNumberFormat("#,##0");
  schedSheet.getRange(newRow, 12, rowsToWrite.length, 1).setNumberFormat("#,##0");
  schedSheet.getRange(newRow, 6, rowsToWrite.length, 4).setNumberFormat("@");

  formatScheduleSheet(schedSheet);

  scheduleContractRegenUnderLock_(거래ID);
  contractRegenQueued = true;
  if (가용경고) {
    sheet.getRange(row, 15).setValue("⚠️ 추가완료 (경고: " + 가용경고 + ") · 계약서 재생성 예약");
    sheet.getRange(row, 15).setBackground("#FFEB9C");
  } else {
    sheet.getRange(row, 15).setValue("✅ 추가완료 · 계약서 재생성 예약");
    sheet.getRange(row, 15).setBackground("#C6EFCE");
  }
  } finally {
    try { modificationLock.releaseLock(); } catch (releaseErr) {}
    if (contractRegenQueued) ensureContractRegenTrigger_();
  }
}


/**
 * N열 "삭제" → 스케줄상세에서 해당 장비 행 제거 + 계약서 재생성
 */
function removeEquipmentFromContract(sheet, row) {
  var modificationLock = LockService.getScriptLock();
  var modificationLocked = false;
  var structureProjectionQueued = false;
  var contractRegenQueued = false;
  try { modificationLocked = modificationLock.tryLock(3000); } catch (lockErr) {}
  if (!modificationLocked) {
    sheet.getRange(row, 15).setValue("⏳ 다른 장비 변경 처리 중입니다. 잠시 후 다시 시도해주세요.");
    sheet.getRange(row, 14).clearContent();
    return;
  }
  try {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schedSheet = ss.getSheetByName("스케줄상세");

  const 거래ID = sheet.getRange(row, 1).getValue().toString().trim();
  const 장비명 = sheet.getRange(row, 6).getValue().toString().trim();

  if (!거래ID || !장비명) {
    sheet.getRange(row, 15).setValue("❌ 거래ID 또는 장비명 없음");
    sheet.getRange(row, 14).clearContent();
    return;
  }
  if (isDashboardTradeCheckoutStarted_(ss, 거래ID)) {
    sheet.getRange(row, 15).setValue("❌ 이미 반출된 품목은 삭제할 수 없습니다. 반납 기준선을 보존합니다.");
    sheet.getRange(row, 14).clearContent();
    return;
  }
  const removeLeaseBlock = dashboardTradeMutationLeaseError_(villageScriptProperties_(), 거래ID, 'equipmentRemove', '');
  if (removeLeaseBlock) {
    sheet.getRange(row, 15).setValue("⏳ " + removeLeaseBlock.error);
    sheet.getRange(row, 14).clearContent();
    return;
  }
  supaMarkTradeDirty_(거래ID); // 스크립트 쓰기 — Supabase 동기화 표시
  try { invalidateDashboardCacheForTrade_(거래ID); } catch (cacheErr) {} // 영향 날짜 캐시 무효화

  const schedLastRow = schedSheet.getLastRow();
  if (schedLastRow < 2) {
    sheet.getRange(row, 15).setValue("❌ 스케줄상세 데이터 없음");
    sheet.getRange(row, 14).clearContent();
    return;
  }

  // 해당 거래ID + 장비명 매칭 행 찾아서 삭제 (뒤에서부터 삭제해야 행 번호 안 밀림)
  const schedData = schedSheet.getRange(2, 1, schedLastRow - 1, 4).getValues();
  // B열(index 1)=거래ID, C열(index 2)=세트명, D열(index 3)=장비명
  // 삭제 대상이 세트 헤더(C==D==장비명)면 구성품(C==세트명, D≠세트명)도 함께 지운다.
  // 헤더만 지우면 구성품이 고아로 남아 가용성 계산에서 재고를 계속 점유한다.
  var headerIdx = -1;
  var headerCount = 0;
  for (let i = 0; i < schedData.length; i++) {
    if (schedData[i][1] !== 거래ID) continue;
    if (schedData[i][3] === 장비명 && schedData[i][2] === 장비명) {
      headerCount++;
      if (headerIdx < 0) headerIdx = i;
    }
  }
  var rowsToDelete = []; // schedData 기준 0-based 인덱스
  var orphanWarning = "";
  if (headerIdx >= 0) {
    rowsToDelete.push(headerIdx);
    if (headerCount === 1) {
      for (let i = 0; i < schedData.length; i++) {
        if (schedData[i][1] === 거래ID && schedData[i][2] === 장비명 && schedData[i][3] !== 장비명) {
          rowsToDelete.push(i);
        }
      }
    } else {
      // 동일 세트 헤더가 복수면 어느 구성품이 어느 헤더 소속인지 구분할 수 없다.
      // 헤더 1개만 지우고 구성품은 남긴다(남은 헤더가 계속 사용).
      orphanWarning = " (동일 세트 헤더 " + headerCount + "개 — 구성품은 유지)";
    }
  } else {
    for (let i = 0; i < schedData.length; i++) {
      if (schedData[i][1] === 거래ID && schedData[i][3] === 장비명) {
        rowsToDelete.push(i);
        break; // 개별 품목은 1행만 삭제
      }
    }
  }

  let deletedCount = 0;
  const deletedScheduleIds = [];
  if (rowsToDelete.length > 0) {
    rowsToDelete.forEach(function(i) {
      var sid = String(schedData[i][0] || "").trim();
      if (sid) deletedScheduleIds.push(sid);
    });
    const invalidated = invalidateDashboardReturnInspectionForTrade_(거래ID, deletedScheduleIds, '스케줄 품목 삭제');
    if (invalidated && invalidated.error) {
      sheet.getRange(row, 15).setValue("❌ 삭제 전 반납 검수 초기화 실패: " + invalidated.error);
      sheet.getRange(row, 14).clearContent();
      return;
    }
    rowsToDelete.sort((a, b) => b - a).forEach(function(i) {
      schedSheet.deleteRow(i + 2);
    });
    scheduleDashboardStructureProjectionUnderLock_(거래ID, {
      removeScheduleIds: deletedScheduleIds
    });
    structureProjectionQueued = true;
    deletedCount = rowsToDelete.length;
  }

  if (deletedCount === 0) {
    sheet.getRange(row, 15).setValue("❌ 스케줄상세에서 해당 장비를 찾을 수 없음");
    sheet.getRange(row, 14).clearContent();
    return;
  }

  formatScheduleSheet(schedSheet);

  scheduleContractRegenUnderLock_(거래ID);
  contractRegenQueued = true;
  sheet.getRange(row, 15).setValue("✅ 삭제완료 (" + deletedCount + "행)" + orphanWarning + " · 계약서 재생성 예약");
  sheet.getRange(row, 15).setBackground("#C6EFCE");
  } finally {
    try { modificationLock.releaseLock(); } catch (releaseErr) {}
    if (structureProjectionQueued) ensureDashboardStructureProjectionTrigger_();
    if (contractRegenQueued) ensureContractRegenTrigger_();
  }
}


/**
 * N열 "날짜변경" → 계약마스터 + 스케줄상세 + 개고생2.0 날짜 일괄 수정 + 계약서 재생성
 * B~E열에 새 날짜/시간 입력 필요
 */
function planRegisteredTradeInventory_(targetScheduleRows, equipmentExactMap, setNamesWithComponents) {
  var itemMap = {};
  var availabilityWarnings = [];
  var unresolvedInventory = [];

  (targetScheduleRows || []).forEach(function(entry) {
    var scheduleRow = entry.values || [];
    var setName = String(scheduleRow[2] || '').trim();
    var itemName = String(scheduleRow[3] || '').trim();
    var itemQty = Number(scheduleRow[4]) || 1;
    if (!itemName) {
      unresolvedInventory.push('row ' + entry.rowNumber + ': 장비명 없음');
      return;
    }

    var isSetComponent = !!setName && setName !== itemName;
    var isSetItem = !!setName && setName === itemName;
    var isSetHeader = isSetItem && !!setNamesWithComponents[setName];
    var canonicalName = equipmentExactMap[itemName]?.canonicalName || itemName;
    var headerBodyExpanded = isSetHeader && equipmentExactMap[itemName] && (targetScheduleRows || []).some(function(other) {
      var r=other.values || [], info=equipmentExactMap[String(r[3] || '').trim()];
      return String(r[2] || '').trim()===setName && String(r[3] || '').trim()!==setName && info &&
        (info.canonicalName || String(r[3]).trim())===canonicalName;
    });
    if (isSetHeader && (!equipmentExactMap[itemName] || headerBodyExpanded)) {
      var headerWarning = itemName + ': 세트 헤더(구성품으로 가용성 계산)';
      if (availabilityWarnings.indexOf(headerWarning) < 0) availabilityWarnings.push(headerWarning);
      return;
    }

    if (!equipmentExactMap[itemName]) {
      // 이미 등록된 세트 구성품 중 케이블·리더기·컨트롤러 같은 비재고/레거시 명칭은
      // 장비마스터 단품이 아니다. 날짜만 옮길 때 이름을 바꾸거나 전체 변경을 막지 않고,
      // 기존 Mac 연장 경로처럼 재고 계산에서만 제외한다.
      if (isSetComponent || isSetItem) {
        var componentWarning = itemName + ': 비재고/레거시 세트 품목(가용성 계산 제외)';
        if (availabilityWarnings.indexOf(componentWarning) < 0) availabilityWarnings.push(componentWarning);
        return;
      }
      unresolvedInventory.push('row ' + entry.rowNumber + ': ' + itemName);
      return;
    }
    itemMap[canonicalName] = (itemMap[canonicalName] || 0) + itemQty;
  });

  return {
    itemMap: itemMap,
    availabilityWarnings: availabilityWarnings,
    unresolvedInventory: unresolvedInventory
  };
}

/**
 * 확정된 기존 거래의 반납일시만 안전하게 연장한다.
 *
 * 확인요청 신규 등록은 기존 거래와 날짜가 겹칠 때 중복 방지로 막히므로,
 * 이미 반출된 건의 전체 연장은 새 거래를 만들지 않고 이 경로로 처리한다.
 * 재고는 수정 전에 본 거래를 제외하고 다시 계산하며, 충돌이면 어떤 시트도 바꾸지 않는다.
 */
function extendRegisteredTrade(args) {
  args = args || {};
  var tradeId = String(args.tradeId || args.거래ID || args.tid || '').trim();
  var endDate = String(args.endDate || args.반납일 || '').trim();
  var endTime = String(args.endTime || args.반납시간 || '').trim();
  if (!tradeId) throw new Error('tradeId 필수');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(endDate)) throw new Error('endDate는 yyyy-MM-dd 형식이어야 합니다');
  if (!/^\d{2}:\d{2}$/.test(endTime)) throw new Error('endTime은 HH:mm 형식이어야 합니다');

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var contractSheet = ss.getSheetByName('계약마스터');
  var schedSheet = ss.getSheetByName('스케줄상세');
  var equipSheet = ss.getSheetByName('장비마스터');
  if (!contractSheet || !schedSheet || !equipSheet) throw new Error('계약마스터/스케줄상세/장비마스터 중 일부가 없습니다');

  var contractLast = contractSheet.getLastRow();
  var contractData = contractLast >= 2 ? contractSheet.getRange(2, 1, contractLast - 1, 12).getValues() : [];
  var contractDisplay = contractLast >= 2 ? contractSheet.getRange(2, 1, contractLast - 1, 12).getDisplayValues() : [];
  var contractRow = -1;
  var startDate = '';
  var startTime = '';
  var currentEndDate = '';
  var currentEndTime = '';
  for (var ci = 0; ci < contractData.length; ci++) {
    if (String(contractData[ci][0] || '').trim() !== tradeId) continue;
    contractRow = ci + 2;
    var dateMatch = String(contractDisplay[ci][4] || '').match(/\d{4}-\d{2}-\d{2}/);
    startDate = dateMatch ? dateMatch[0] : '';
    var timeMatch = String(contractDisplay[ci][5] || '').match(/\d{1,2}:\d{2}/);
    startTime = timeMatch ? ('0' + timeMatch[0]).slice(-5) : '';
    var currentEndDateMatch = String(contractDisplay[ci][6] || '').match(/\d{4}-\d{2}-\d{2}/);
    currentEndDate = currentEndDateMatch ? currentEndDateMatch[0] : '';
    var currentEndTimeMatch = String(contractDisplay[ci][7] || '').match(/\d{1,2}:\d{2}/);
    currentEndTime = currentEndTimeMatch ? ('0' + currentEndTimeMatch[0]).slice(-5) : '';
    break;
  }
  if (contractRow < 0) throw new Error('계약마스터에 거래ID가 없습니다: ' + tradeId);
  if (!startDate || !startTime || !currentEndDate || !currentEndTime) throw new Error('기존 대여일시를 읽을 수 없습니다: ' + tradeId);
  if (String(contractData[ci][11] || '').indexOf('[승인회차') >= 0) {
    assertApprovedBillingDateChange_(contractData[ci], {
      startDate: startDate, startTime: startTime, endDate: endDate, endTime: endTime
    }, contractDisplay[ci]);
  }

  // 이미 확정된 기존 대여 구간은 다시 검사하지 않고, 실제로 늘어나는 구간만 검사한다.
  // 기존 가용확인 엔진과 같은 파서로 비교해, 스프레드시트 시간대 차이에 영향을 받지 않는다.
  var startDT = parseDT(startDate, startTime);
  var currentEndDT = parseDT(currentEndDate, currentEndTime);
  var endDT = parseDT(endDate, endTime);
  var startMs = startDT && startDT.getTime();
  var availabilityStartMs = currentEndDT && currentEndDT.getTime();
  var endMs = endDT && endDT.getTime();
  if (isNaN(startMs) || isNaN(availabilityStartMs) || isNaN(endMs) || endMs <= availabilityStartMs) throw new Error('새 반납일시는 기존 반납일시 이후여야 합니다');

  var schedLast = schedSheet.getLastRow();
  var schedDisplay = schedLast >= 2 ? schedSheet.getRange(2, 1, schedLast - 1, 13).getDisplayValues() : [];
  var targetRows = [];
  var itemMap = {};
  var extensionDemandRows=typeof inventoryIdentityAllocationRows_==='function'?
    inventoryIdentityAllocationRows_(schedDisplay.filter(function(r){return String(r[1] || '').trim()===tradeId;})):null;
  for (var si = 0; si < schedDisplay.length; si++) {
    var schedRow = schedDisplay[si];
    if (String(schedRow[1] || '').trim() !== tradeId) continue;
    targetRows.push(si + 2);
    if(extensionDemandRows && (extensionDemandRows.indexOf(schedRow)<0 || ['반납완료','취소','제외'].indexOf(schedRow[9])>=0))continue;
    var itemName = String(schedRow[3] || '').trim(); // D: 장비명
    var qty = Number(schedRow[4]) || 1; // E: 수량
    if (!itemName || !findEquipment(itemName, equipSheet)) continue; // 세트명/비재고 구성품은 가용성 계산 대상 아님
    var physicalName=typeof inventoryIdentityName_==='function'?inventoryIdentityName_(itemName):itemName;
    itemMap[physicalName] = (itemMap[physicalName] || 0) + qty;
  }
  if (targetRows.length === 0) throw new Error('스케줄상세에 거래ID가 없습니다: ' + tradeId);

  // 본 거래를 제외한 스케줄과 연장 구간을 대조한다. 기간 중 최대 동시사용량으로 판정한다.
  var allSchedule = getScheduleData(schedSheet).filter(function(row) {
    return String(row.contractID || '').trim() !== tradeId && row.status !== '반납완료' && row.status !== '취소';
  });
  var conflicts = [];
  Object.keys(itemMap).forEach(function(itemName) {
    var itemQty = itemMap[itemName];
    var info = findEquipment(itemName, equipSheet);
    if (!info) return;
    var overlaps = allSchedule.filter(function(row) {
      return (typeof inventoryIdentitySame_==='function'?inventoryIdentitySame_(row.equipment,itemName):row.equipment === itemName) && row.startDT && row.endDT && row.startDT.getTime() < endMs && row.endDT.getTime() > availabilityStartMs;
    });
    var points = {};
    points[availabilityStartMs] = true;
    overlaps.forEach(function(row) {
      var rs = row.startDT.getTime(), re = row.endDT.getTime();
      if (rs > availabilityStartMs && rs < endMs) points[rs] = true;
      if (re > availabilityStartMs && re < endMs) points[re] = true;
    });
    var maxConcurrent = 0;
    Object.keys(points).map(Number).forEach(function(point) {
      var concurrent = 0;
      overlaps.forEach(function(row) {
        if (row.startDT.getTime() <= point && row.endDT.getTime() > point) concurrent += Number(row.qty) || 1;
      });
      if (concurrent > maxConcurrent) maxConcurrent = concurrent;
    });
    var available = Number(info.total) - maxConcurrent;
    if (available < itemQty) conflicts.push({
      장비명: itemName,
      요청수량: itemQty,
      가용수량: Math.max(0, available),
      보유수량: Number(info.total),
      최대동시사용: maxConcurrent,
      겹치는일정: overlaps.map(function(row) {
        return {
          거래ID: String(row.contractID || ''),
          수량: Number(row.qty) || 1,
          반출: Utilities.formatDate(row.startDT, 'Asia/Seoul', 'yyyy-MM-dd HH:mm'),
          반납: Utilities.formatDate(row.endDT, 'Asia/Seoul', 'yyyy-MM-dd HH:mm'),
          상태: String(row.status || '')
        };
      })
    });
  });
  if (conflicts.length > 0) return { success: false, status: 'CONFLICT', tradeId: tradeId, conflicts: conflicts };

  // 가용 확인이 통과한 뒤에만 계약·스케줄을 함께 변경한다.
  contractSheet.getRange(contractRow, 7).setValue(endDate);
  contractSheet.getRange(contractRow, 8).setValue(endTime);
  targetRows.forEach(function(rowNum) {
    schedSheet.getRange(rowNum, 8).setNumberFormat('@').setValue(endDate);
    schedSheet.getRange(rowNum, 9).setNumberFormat('@').setValue(endTime);
  });
  SpreadsheetApp.flush();
  try { supaMarkTradeDirty_(tradeId); } catch (syncErr) {}
  try { invalidateDashboardCache([currentEndDate, endDate]); } catch (cacheErr) {}
  try { invalidateTimelineCache(); } catch (timelineErr) {}

  var regen;
  try { regen = regenerateContractById(tradeId); } catch (regenErr) { regen = { error: regenErr.message }; }
  return {
    success: true,
    status: 'EXTENDED',
    tradeId: tradeId,
    start: startDate + ' ' + startTime,
    previousEnd: currentEndDate + ' ' + currentEndTime,
    end: endDate + ' ' + endTime,
    checkedItems: Object.keys(itemMap),
    updatedScheduleRows: targetRows.length,
    contractRegeneration: regen
  };
}

function changeDatesForContract(sheet, row) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const schedSheet = ss.getSheetByName("스케줄상세");
  const contractSheet = ss.getSheetByName("계약마스터");
  const equipSheet = ss.getSheetByName("장비마스터");

  const 거래ID = sheet.getRange(row, 1).getValue().toString().trim();
  const rowDisplayValues = sheet.getRange(row, 1, 1, 5).getDisplayValues()[0];
  const 새반출일Raw = sheet.getRange(row, 2).getValue();
  const 새반출시간str = rowDisplayValues[2]; // C열 displayValue
  const 새반납일Raw = sheet.getRange(row, 4).getValue();
  const 새반납시간str = rowDisplayValues[4]; // E열 displayValue

  if (!거래ID) {
    sheet.getRange(row, 15).setValue("❌ A열에 거래ID 입력 필요");
    sheet.getRange(row, 14).clearContent();
    return;
  }
  if (!새반출일Raw || !새반납일Raw) {
    sheet.getRange(row, 15).setValue("❌ B~E열에 새 반출/반납 일시 입력 필요");
    sheet.getRange(row, 14).clearContent();
    return;
  }

  const fmtDate = (d) => { if (!d) return ""; if (d instanceof Date) return Utilities.formatDate(d, "Asia/Seoul", "yyyy-MM-dd"); return String(d); };
  const 새반출일str = fmtDate(새반출일Raw);
  const 새반납일str = fmtDate(새반납일Raw);

  // 1. 계약마스터 날짜 업데이트
  const contractLastRow = contractSheet.getLastRow();
  let contractRowIndex = -1;
  if (contractLastRow >= 2) {
    const ids = contractSheet.getRange(2, 1, contractLastRow - 1, 1).getValues().flat();
    for (let i = 0; i < ids.length; i++) {
      if (ids[i] === 거래ID) { contractRowIndex = i + 2; break; }
    }
  }

  if (contractRowIndex < 0) {
    sheet.getRange(row, 15).setValue("❌ 계약마스터에 해당 거래ID 없음");
    sheet.getRange(row, 14).clearContent();
    return;
  }

  var billingContractRow = contractSheet.getRange(contractRowIndex, 1, 1, 12).getValues()[0];
  if (String(billingContractRow[11] || '').indexOf('[승인회차') !== -1) {
    assertApprovedBillingDateChange_(billingContractRow, { startDate: 새반출일str, startTime: 새반출시간str, endDate: 새반납일str, endTime: 새반납시간str }, contractSheet.getRange(contractRowIndex, 1, 1, 12).getDisplayValues()[0]);
  }
  supaMarkTradeDirty_(거래ID);
  try { invalidateDashboardCacheForTrade_(거래ID); } catch (cacheErr) {}
  contractSheet.getRange(contractRowIndex, 5).setValue(새반출일str);
  contractSheet.getRange(contractRowIndex, 6).setValue(새반출시간str);
  contractSheet.getRange(contractRowIndex, 7).setValue(새반납일str);
  contractSheet.getRange(contractRowIndex, 8).setValue(새반납시간str);

  // 2. 스케줄상세 해당 거래ID 전체 날짜 업데이트 + 장비 목록 수집
  const schedLastRow = schedSheet.getLastRow();
  const 대상장비목록 = []; // { 장비명, 수량 }
  if (schedLastRow >= 2) {
    const schedRows = schedSheet.getRange(2, 1, schedLastRow - 1, 5).getValues();
    for (let i = 0; i < schedRows.length; i++) {
      if (schedRows[i][1] === 거래ID) {
        schedSheet.getRange(i + 2, 6).setValue(새반출일str);
        schedSheet.getRange(i + 2, 7).setValue(새반출시간str);
        schedSheet.getRange(i + 2, 8).setValue(새반납일str);
        schedSheet.getRange(i + 2, 9).setValue(새반납시간str);
        schedSheet.getRange(i + 2, 6, 1, 4).setNumberFormat("@");
        if (schedRows[i][3]) { // D열: 장비명
          대상장비목록.push({ 장비명: schedRows[i][3], 수량: schedRows[i][4] || 1 });
        }
      }
    }
  }
  SpreadsheetApp.flush();

  // 3. 새 날짜 기준 가용 확인 (해당 거래ID 본인 스케줄 제외)
  const newStartDT = parseDT(새반출일Raw, 새반출시간str);
  const newEndDT = parseDT(새반납일Raw, 새반납시간str);
  const schedData = getScheduleData(schedSheet).filter(s => s.contractID !== 거래ID);

  const 불가목록 = [];
  const 가용목록 = [];

  대상장비목록.forEach(item => {
    const equipInfo = findEquipment(item.장비명, equipSheet);
    if (!equipInfo) { 불가목록.push(item.장비명 + "(미등록)"); return; }
    const 총보유 = equipInfo.total;

    // sweep-line: 요청 기간 내 동시 사용 최대치 계산
    var overlaps = schedData.filter(function(s) {
      return (typeof inventoryIdentitySame_==='function'?inventoryIdentitySame_(s.equipment,item.장비명):s.equipment === item.장비명) && s.status !== "반납완료" && s.status !== "취소"
        && s.startDT < newEndDT && s.endDT > newStartDT;
    });
    var timePoints = [newStartDT.getTime()];
    overlaps.forEach(function(s) {
      if (s.startDT >= newStartDT && s.startDT < newEndDT) timePoints.push(s.startDT.getTime());
      if (s.endDT > newStartDT && s.endDT < newEndDT) timePoints.push(s.endDT.getTime());
    });
    var maxConcurrent = 0;
    timePoints.forEach(function(tp) {
      var concurrent = 0;
      overlaps.forEach(function(s) {
        if (s.startDT.getTime() <= tp && s.endDT.getTime() > tp) concurrent += s.qty;
      });
      if (concurrent > maxConcurrent) maxConcurrent = concurrent;
    });

    const 가용 = 총보유 - maxConcurrent;
    if (가용 >= item.수량) {
      가용목록.push(item.장비명);
    } else {
      불가목록.push(item.장비명 + "(가용" + 가용 + "/" + item.수량 + ")");
    }
  });

  // 4. 개고생2.0 거래내역 A열(반출일) 업데이트 — readback이 있는 공용 프리미티브 사용.
  // (과거: 빈 catch의 best-effort 단발 쓰기 → 실패가 조용히 사라져 개고생 정산/아침보고의
  //  반출일이 계약마스터와 영구히 어긋났다. 실패는 상태로 보여주고 pending으로 재시도한다.)
  var ledgerDateWarning = "";
  try {
    ensureRegisteredTradeLedgerRow_(거래ID, { dryRun: false });
  } catch (ledgerDateErr) {
    ledgerDateWarning = " | ⚠️ 거래내역 반출일 미반영(자동 재시도 예약): " + ledgerDateErr.message;
    queuePendingTradeLedgerSync_(거래ID, ledgerDateErr && ledgerDateErr.message);
  }

  // 5. 기존 계약서 삭제 후 재생성
  sheet.getRange(row, 15).setValue("⏳ 계약서 재생성 중...");
  let statusMsg;
  try {
    deleteAndRegenerateContract(ss, 거래ID);
    if (불가목록.length > 0) {
      statusMsg = "✅ 날짜변경완료 | ❌ 불가장비: " + 불가목록.join(", ");
      sheet.getRange(row, 15).setBackground("#FFEB9C");
    } else {
      statusMsg = "✅ 날짜변경완료 + 전체 가용";
      sheet.getRange(row, 15).setBackground("#C6EFCE");
    }
  } catch (err) {
    statusMsg = "✅ 날짜변경완료 (계약서 재생성 실패: " + err.message + ")";
    if (불가목록.length > 0) statusMsg += " | ❌ 불가: " + 불가목록.join(", ");
    sheet.getRange(row, 15).setBackground("#FFEB9C");
  }
  if (ledgerDateWarning) {
    statusMsg += ledgerDateWarning;
    sheet.getRange(row, 15).setBackground("#FFEB9C");
  }
  sheet.getRange(row, 15).setValue(statusMsg);
}

// ── 거래내역(개고생2.0) 동기화 실패 재시도 큐 ─────────────────────
// 날짜변경 등에서 외부 원장 쓰기가 실패하면 조용히 버리지 않고 pending 속성으로 남긴다.
// rescue 주기(분 단위)가 ensureRegisteredTradeLedgerRow_(readback 포함)로 재시도한다.
var TRADE_LEDGER_SYNC_PENDING_PREFIX_ = 'tradeLedgerSyncPending_v1_';

function queuePendingTradeLedgerSync_(tradeId, reason) {
  try {
    villageScriptProperties_().setProperty(
      TRADE_LEDGER_SYNC_PENDING_PREFIX_ + String(tradeId || ''),
      JSON.stringify({ at: Date.now(), reason: String(reason || '') })
    );
  } catch (e) {}
}

function drainPendingTradeLedgerSyncs_() {
  var props;
  try { props = villageScriptProperties_(); } catch (e) { return 0; }
  var keys;
  try { keys = props.getKeys(); } catch (e) { return 0; }
  var drained = 0;
  for (var i = 0; i < keys.length && drained < 5; i++) {
    if (keys[i].indexOf(TRADE_LEDGER_SYNC_PENDING_PREFIX_) !== 0) continue;
    var tradeId = keys[i].substring(TRADE_LEDGER_SYNC_PENDING_PREFIX_.length);
    var payload = null;
    try { payload = JSON.parse(props.getProperty(keys[i]) || 'null'); } catch (e) {}
    // 7일 넘게 실패한 항목은 폐기 (운영자가 repairMissingTradeLedgerRow로 직접 처리)
    if (payload && Number(payload.at || 0) && Date.now() - Number(payload.at) > 7 * 24 * 60 * 60 * 1000) {
      props.deleteProperty(keys[i]);
      continue;
    }
    try {
      ensureRegisteredTradeLedgerRow_(tradeId, { dryRun: false });
      props.deleteProperty(keys[i]);
      drained++;
    } catch (e) {
      break; // 외부 시트가 계속 실패하면 다음 rescue 주기에 재시도
    }
  }
  return drained;
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 웹앱 API → sheetAPI.js로 통합됨
// doGet/doPost/doScanAll/doListPending는 sheetAPI.js에서 처리
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 보류 처리 — 같은 요청ID의 모든 행
 */
function holdByReqID(sheet, allData, reqID) {
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    const row = i + 2;
    sheet.getRange(row, 15).setValue("보류");     // O열: 등록상태
    sheet.getRange(row, 14).clearContent();       // N열: 등록 드롭다운 초기화
    sheet.getRange(row, 15).setBackground("#FFEB9C");  // 노란색
  }
  if (typeof cancelPreRegistrationStockResume_ === 'function') {SpreadsheetApp.flush();cancelPreRegistrationStockResume_(reqID);}
}

/**
 * 거절 처리 — 같은 요청ID의 모든 행
 */
function rejectByReqID(sheet, allData, reqID) {
  for (let i = 0; i < allData.length; i++) {
    if (allData[i][0] !== reqID) continue;
    const row = i + 2;
    sheet.getRange(row, 15).setValue("거절");     // O열: 등록상태
    sheet.getRange(row, 14).clearContent();       // N열: 등록 드롭다운 초기화
    sheet.getRange(row, 15).setBackground("#FFC7CE");  // 빨간색
  }
  if (typeof cancelPreRegistrationStockResume_ === 'function') {SpreadsheetApp.flush();cancelPreRegistrationStockResume_(reqID);}
}

// jsonResponse()는 sheetAPI.js에 통합 정의됨


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 유틸리티 함수
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 스케줄상세 중복 등록 체크: 같은 실제 고객(예약자명 또는 연락처) + 반출일 + 장비목록
 * @param {Spreadsheet} ss
 * @param {string} 예약자명
 * @param {string} 반출일 - "yyyy-MM-dd" 문자열 또는 Date
 * @param {string[]} 장비목록 - 장비명 배열
 * @param {string=} 연락처 - 카카오 닉네임/예약자명 alias 방지용 전화번호
 * @returns {string|null} 중복 거래ID 또는 null
 */
function checkDuplicateRequest(ss, 예약자명, 반출일, 장비목록, 연락처) {
  if (!예약자명 || !반출일 || !장비목록 || 장비목록.length === 0) return null;

  var schedSheet = ss.getSheetByName("스케줄상세");
  var contractSheet = ss.getSheetByName("계약마스터");
  if (!schedSheet || schedSheet.getLastRow() < 2) return null;
  if (!contractSheet || contractSheet.getLastRow() < 2) return null;

  var dupDate = _confirmRequestDateKey_(반출일);
  var dupEquipArr = 장비목록.map(function(e) { return String(e).trim(); }).filter(function(e) { return e; });
  var reqPhone = _confirmRequestPhoneKey_(연락처);

  // 계약마스터에서 거래ID → 예약자명/연락처/상태 매핑
  var cMap = {};
  contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 10).getValues().forEach(function(r) {
    if (!r[0]) return;
    cMap[r[0]] = {
      name: String(r[1] || "").trim(),
      phone: _confirmRequestPhoneKey_(r[2]),
      status: String(r[9] || "").trim()
    };
  });

  // 스케줄상세: 거래ID별 반출일 + 장비목록
  var schedData = schedSheet.getRange(2, 1, schedSheet.getLastRow() - 1, 6).getValues();
  var schedGroups = {};
  for (var si = 0; si < schedData.length; si++) {
    var tid = schedData[si][1];  // B: 거래ID
    if (!tid) continue;
    if (!schedGroups[tid]) schedGroups[tid] = { date: "", equips: [] };
    if (schedData[si][5]) {  // F: 반출일
      var sv = schedData[si][5];
      schedGroups[tid].date = _confirmRequestDateKey_(sv);
    }
    if (schedData[si][3]) schedGroups[tid].equips.push(String(schedData[si][3]).trim());  // D: 장비명
  }
  for (var tid in schedGroups) {
    var sg = schedGroups[tid];
    var contract = cMap[tid] || { name: "", phone: "", status: "" };
    if (/^취소/.test(contract.status)) continue;
    var sameName = contract.name === 예약자명;
    var samePhone = !!(reqPhone && contract.phone && reqPhone === contract.phone);
    if (!sameName && !samePhone) continue;
    // 동명이인 보호: 이름만 같고 양쪽 연락처가 명확히 다르면 다른 고객으로 본다.
    // 반대로 연락처가 같으면 카카오 닉네임/예약자명 표기가 달라도 등록 중복으로 차단한다.
    if (sameName && !samePhone && reqPhone && contract.phone && reqPhone !== contract.phone) continue;
    if (sg.date === dupDate && _confirmRequestContainsAllEquip_(sg.equips, dupEquipArr)) {
      return tid;
    }
  }
  return null;
}

/**
 * 확인요청 쓰기 전에 같은 실제 고객과 exact 대여기간의 활성 등록 거래를 찾는다.
 * 장비목록은 변경 대상일 수 있으므로 비교하지 않는다.
 */
function _findRegisteredTradesForConfirmRequest_(ss, req, allowPartialPeriod) {
  req = req || {};
  var contractSheet = ss && ss.getSheetByName ? ss.getSheetByName("계약마스터") : null;
  if (!contractSheet || contractSheet.getLastRow() < 2) return [];

  var reqName = String(req.예약자명 || "").trim();
  var reqPhone = _confirmRequestPhoneKey_(req.연락처);
  var reqStartDate = _confirmRequestDateKey_(req.반출일);
  var reqStartTime = _confirmRequestTimeKey_(req.반출시간);
  var reqEndDate = _confirmRequestDateKey_(req.반납일);
  var reqEndTime = _confirmRequestTimeKey_(req.반납시간);
  if ((!reqName && !reqPhone) || !reqStartDate ||
      (!allowPartialPeriod && (!reqStartTime || !reqEndDate || !reqEndTime))) return [];

  var contractRange = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 10);
  var rows = contractRange.getValues();
  var displayRows = contractRange.getDisplayValues();
  var matchedTradeIds = {};
  for (var i = 0; i < rows.length; i++) {
    var row = rows[i];
    var displayRow = displayRows[i] || [];
    var tradeId = String(displayRow[0] || row[0] || "").trim();
    var status = String(displayRow[9] || row[9] || "").trim();
    if (!tradeId || /^취소/.test(status)) continue;
    var rowName = String(displayRow[1] || row[1] || "").trim();
    var rowPhone = _confirmRequestPhoneKey_(displayRow[2] || row[2]);
    var sameName = !!(reqName && rowName && reqName === rowName);
    var samePhone = !!(reqPhone && rowPhone && reqPhone === rowPhone);
    if (!sameName && !samePhone) continue;
    if (sameName && !samePhone && reqPhone && rowPhone && reqPhone !== rowPhone) continue;
    if (_confirmRequestDateKey_(row[4], displayRow[4]) !== reqStartDate
        || (reqStartTime && _confirmRequestTimeKey_(row[5], displayRow[5]) !== reqStartTime)
        || (reqEndDate && _confirmRequestDateKey_(row[6], displayRow[6]) !== reqEndDate)
        || (reqEndTime && _confirmRequestTimeKey_(row[7], displayRow[7]) !== reqEndTime)) continue;
    matchedTradeIds[tradeId] = true;
  }
  return Object.keys(matchedTradeIds);
}

function _reconcileRegisteredConfirmRequest_(ss, req, requestedEquipItems) {
  var candidates = _findRegisteredTradesForConfirmRequest_(ss, req, true);
  if (candidates.length > 1) {
    var ambiguous = new Error("동일 고객·호환 기간의 등록 거래가 여러 건이라 대상 확인이 필요합니다.");
    ambiguous.code = "registered_reconciliation_ambiguous";
    throw ambiguous;
  }
  if (candidates.length !== 1 || !requestedEquipItems.length) return null;
  var scheduleSheet = ss.getSheetByName("스케줄상세");
  if (!scheduleSheet || scheduleSheet.getLastRow() < 2) return null;
  var range = scheduleSheet.getRange(2, 1, scheduleSheet.getLastRow() - 1, 10);
  var rows = range.getValues();
  var displayRows = range.getDisplayValues();
  var quantities = Object.create(null);
  var requestedQuantities = Object.create(null);
  var results = [];
  var requestedPeriod = [_confirmRequestDateKey_(req.반출일), _confirmRequestTimeKey_(req.반출시간),
    _confirmRequestDateKey_(req.반납일), _confirmRequestTimeKey_(req.반납시간)];
  requestedEquipItems.forEach(function(item) {
    var qty = Number(item.qty);
    if (!Number.isInteger(qty) || qty < 1) throw new Error("문의 장비 수량은 양의 정수여야 합니다.");
    requestedQuantities[item.name] = (requestedQuantities[item.name] || 0) + qty;
  });
  rows.forEach(function(row, index) {
    var display = displayRows[index] || [];
    if (String(display[1] || row[1] || "").trim() !== candidates[0] ||
        /^(취소|삭제|거절)/.test(String(display[9] || row[9] || "").trim())) return;
    var setName = String(display[2] || row[2] || "").trim();
    var name = String(display[3] || row[3] || "").trim();
    if (!name || (setName && setName !== name)) return;
    var period = [_confirmRequestDateKey_(row[5], display[5]), _confirmRequestTimeKey_(row[6], display[6]),
      _confirmRequestDateKey_(row[7], display[7]), _confirmRequestTimeKey_(row[8], display[8])];
    if (!period.every(Boolean) || !requestedPeriod.every(function(value, i) { return !value || value === period[i]; })) return;
    var quantity = Number(row[4] || display[4]);
    if (!Number.isInteger(quantity) || quantity < 1) return;
    quantities[name] = (quantities[name] || 0) + quantity;
    results.push({장비명: name, 수량: quantity, 결과: "등록완료", 상세: "등록 스케줄 확인", scheduleId: String(display[0] || row[0] || ""),
      period: {start_date: period[0], start_time: period[1], end_date: period[2], end_time: period[3]}});
  });
  if (!Object.keys(requestedQuantities).every(function(name) { return (quantities[name] || 0) >= requestedQuantities[name]; })) return null;
  return {alreadyRegistered: true, duplicate: true, matchedRegisteredTradeId: candidates[0],
    results: results, message: "요청 장비·수량은 기존 등록 거래에 이미 반영되어 있습니다."};
}

function _findRegisteredTradeForConfirmRequest_(ss, req) {
  var exactTradeIds = _findRegisteredTradesForConfirmRequest_(ss, req);
  // 한 문의를 어느 등록 거래에 반영할지 유일하게 증명될 때만 연결한다.
  // 복수 후보는 확인요청 자체는 남기되 자동 등록변경을 fail-closed 한다.
  return exactTradeIds.length === 1 ? exactTradeIds[0] : null;
}

/**
 * 날짜 + 시간 합치기
 */
// combineDT → parseDT로 통합됨 (308행)

/**
 * 스케줄상세 데이터 미리 읽기 (성능 최적화)
 */
function getScheduleData(schedSheet) {
  const lastRow = schedSheet.getLastRow();
  if (lastRow < 2) return [];

  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const contractSheet = ss.getSheetByName("계약마스터");

  // 계약마스터에서 예약자명 매핑
  const contractMap = {};
  const contractLastRow = contractSheet.getLastRow();
  if (contractLastRow >= 2) {
    const contracts = contractSheet.getRange(2, 1, contractLastRow - 1, 4).getValues();
    contracts.forEach(row => {
      contractMap[row[0]] = row[1] || ""; // A: 거래ID → B: 예약자명
    });
  }

  const data = schedSheet.getRange(2, 1, lastRow - 1, 11).getValues();
  var sources = data.map(row => ({
    schedID: row[0],       // A
    contractID: row[1],    // B: 거래ID
    contractName: contractMap[row[1]] || "",
    setName: row[2],       // C: 세트명
    equipment: row[3],     // D: 장비명
    qty: row[4] || 1,      // E: 수량
    startDT: parseDT(row[5], row[6]),  // F,G: 반출일,시간
    endDT: parseDT(row[7], row[8]),    // H,I: 반납일,시간
    status: row[9],        // J: 반출상태
    note: row[10]          // K: 비고
  })).filter(s => s.startDT && s.endDT);
  var physical = sources.reduce(function(out, row) {
    return out.concat(typeof inventorySupplyAvailabilityRows_ === "function" ? inventorySupplyAvailabilityRows_(row) : [row]);
  }, []);
  return typeof inventoryIdentityRows_==='function' ? inventoryIdentityRows_(physical,null,sources) : physical;
}

/**
 * 장비마스터에서 장비 정보 조회 (보유수량 확인용)
 * 장비마스터: A:대분류, B:장비ID, C:카테고리, D:장비명, E:총보유수량,
 *   F:가용수량, G:대여중수량, H:정비중수량, I:상태, J:비고, K:최근실사, L:단가(레거시)
 */
function findEquipment(name, equipSheet) {
  if (typeof inventoryIdentityCatalog_ === 'function') {
    var identityCatalog=inventoryIdentityCatalog_(equipSheet);
    if(identityCatalog.sourceIssues.length)throw new Error('INVENTORY_IDENTITY_UNAVAILABLE: 장비 ID 별칭 원장 확인 필요');
    var match = identityCatalog.resolve(name);
    if (match.candidates.length>1) throw new Error('AMBIGUOUS_INVENTORY_IDENTITY: '+name);
    if (!match.item) return null;
    var item=match.item;
    return {total:Number(item.stock)||0,category:item.category,maintenance:Number(item.maintenance)||0,
      단가:item.unitPrice,equipmentId:item.id,canonicalName:item.name};
  }
  const data = getEquipMasterRows_(equipSheet);
  for (let i = 0; i < data.length; i++) {
    if (data[i][3] === name) {
      return { total: data[i][4] || 0, category: data[i][2] || "", maintenance: data[i][7] || 0, 단가: data[i][11] || 0 };
    }
  }
  return null;
}

/**
 * 세트마스터에서 단가 조회 (단가는 세트마스터 G열 기준)
 * 세트마스터: A:세트명, B:구성장비명, C:수량, D:비고, E:대체가능장비, F:가용체크, G:단가
 * - 세트 상품: 첫 행(A열=세트명, B열=비어있지않음)의 G열 단가 사용
 * - 개별 장비: A열=장비명, B열=빈칸인 행의 G열 단가 사용
 */
function findSetPrice(name, setSheet) {
  return requireSetMasterPrice_(name, buildDashboardSetLookup_(setSheet));
}

function isSetMasterName(name, setSheet) {
  if (!name || !setSheet) return false;
  const target = String(name).trim();
  const rows = getSetMasterRows_(setSheet);
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i][0] || "").trim() === target) return true;
  }
  return false;
}

/**
 * 장비마스터 C열(카테고리)로 해당 카테고리에 속하는 구체 장비 목록 반환
 * 예: findEquipmentByCategory("7인치 모니터") → [{name:"티비로직 7인치",...}, {name:"스몰HD 7인치",...}]
 */
function findEquipmentByCategory(categoryName, equipSheet) {
  const data = getEquipMasterRows_(equipSheet);
  const items = [];
  for (let i = 0; i < data.length; i++) {
    if (String(data[i][2]).trim() === String(categoryName).trim() && data[i][3]) {
      items.push({ name: data[i][3], total: data[i][4] || 0, 단가: data[i][11] || 0 });
    }
  }
  return items;
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 수동 실행 (메뉴용 — 백업)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 미처리 건 전체 수동 확인
 */
function manualProcessAll() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("확인요청");
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) {
    SpreadsheetApp.getUi().alert("처리할 데이터가 없습니다.");
    return;
  }

  const data = sheet.getRange(2, 1, lastRow - 1, 18).getValues();
  let count = 0;

  const processedIDs = new Set();
  for (let i = 0; i < data.length; i++) {
    if (data[i][7] === "확인" && !data[i][8]) {
      const reqID = data[i][0];
      if (reqID && processedIDs.has(reqID)) continue;
      processByReqID(sheet, i + 2);
      if (reqID) processedIDs.add(reqID);
      count++;
    }
  }

  SpreadsheetApp.getUi().alert(`✅ ${count}건 처리 완료!`);
}

/**
 * 수동 등록
 */
function manualRegister() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("확인요청");
  const row = sheet.getActiveCell().getRow();
  if (row < 2) {
    SpreadsheetApp.getUi().alert("등록할 행을 선택하세요.");
    return;
  }
  // 멈춘 큐 행(등록대기)을 수동 재실행하는 경우에만 복구 모드로 이어간다
  var manualPreStatus = String(sheet.getRange(row, 15).getDisplayValue() || "");
  registerByReqID(sheet, row, { fromQueue: isRegisterQueueStatus_(manualPreStatus) });
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 초기화 (수동 + 자동)
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 수동 초기화 (메뉴에서 실행 — 확인 팝업 있음)
 */
function clearAllRequests() {
  const ui = SpreadsheetApp.getUi();
  const response = ui.alert(
    "확인요청 초기화",
    "확인요청 시트의 데이터(헤더 제외)를 모두 삭제합니다.\n계약마스터/스케줄상세는 유지됩니다.\n\n계속하시겠습니까?",
    ui.ButtonSet.YES_NO
  );
  if (response !== ui.Button.YES) return;

  doClearRequests();
  ui.alert("✅ 초기화 완료!");
}

/**
 * 자동 초기화 (1시간 타이머 트리거 — setupAutoClearTrigger로 설치)
 * 등록완료된 "요청 묶음" 전체를 지웁니다 (같은 요청의 제외/보류 행 포함 —
 * 행 단위로 등록완료만 지우면 제외 행이 영영 남음). 나머지는 전부 남겨둡니다.
 */
function autoClearRequests() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("확인요청");
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return { cleared: 0 };

  const data = sheet.getRange(2, 1, lastRow - 1, 17).getValues();

  // 1) 등록완료 행이 하나라도 있는 요청ID 수집 (건 단위 삭제)
  const doneReqIDs = new Set();
  for (let i = 0; i < data.length; i++) {
    if (isRegisterCompletedStatus_(data[i][14])) {
      const rid = String(data[i][0] || "").trim();
      if (rid) doneReqIDs.add(rid);
    }
  }

  // Keep an approved request available if the exact trade binding has not been saved yet.
  var referralRequests = new Set(referralDiscountRows_(ss).flatMap(function (row) { return [row[2], row[3]]; }));
  referralRequests.forEach(function (id) { doneReqIDs.delete(id); });

  // 2) 해당 요청의 모든 행 클리어 (아래에서 위로 — L열 수식이 있으면 수식만 복원)
  let cleared = 0;
  for (let i = data.length - 1; i >= 0; i--) {
    const rid = String(data[i][0] || "").trim();
    const rowDone = isRegisterCompletedStatus_(data[i][14]);
    if (referralRequests.has(rid) || (!rowDone && !(rid && doneReqIDs.has(rid)))) continue;
    const row = i + 2;
    clearConfirmRequestRowPreservingFormulas_(sheet, row);
    cleared++;
  }
  var orphanContacts = 0;
  for (let i = data.length - 1; i >= 0; i--) {
    const row = i + 2;
    if (isOrphanContactOnlyRequestRow_(sheet, row, data[i])) {
      clearConfirmRequestRowPreservingFormulas_(sheet, row);
      orphanContacts++;
    }
  }
  if (cleared > 0 || orphanContacts > 0) {
    SpreadsheetApp.flush();
    // 자동 정리로 목록 구성이 바뀌었다 — 60초 목록 캐시 무효화
    if (typeof invalidateConfirmListCache_ === "function") invalidateConfirmListCache_();
  }
  return { cleared: cleared, requests: doneReqIDs.size, orphanContacts: orphanContacts };
}

function clearConfirmRequestRowPreservingFormulas_(sheet, row) {
  var lFormula = sheet.getRange(row, 12).getFormula();
  sheet.getRange(row, 1, 1, 18).clearContent();   // A~R, L열 연락처 값 포함
  sheet.getRange(row, 1, 1, 18).setBackground(null);
  if (lFormula) sheet.getRange(row, 12).setFormula(lFormula);
}

function isBlankConfirmRequestCell_(value) {
  return String(value || "").trim() === "";
}

function isOrphanContactOnlyRequestRow_(sheet, row, values) {
  var contact = String(values[11] || "").trim();
  if (!contact) return false;
  if (sheet.getRange(row, 12).getFormula()) return false;
  if (!/\d{2,4}[-\s]?\d{3,4}[-\s]?\d{4}/.test(contact)) return false;
  return values.slice(0, 11).every(isBlankConfirmRequestCell_) &&
    values.slice(12, 18).every(isBlankConfirmRequestCell_);
}

/**
 * 등록완료 건 자동 정리 트리거 설치 (1시간마다 autoClearRequests)
 * 함수만 있고 트리거가 설치돼 있지 않아 자동 삭제가 동작하지 않던 문제의 복구용.
 */
function setupAutoClearTrigger() {
  ScriptApp.getProjectTriggers().forEach(function(t) {
    if (t.getHandlerFunction() === 'autoClearRequests') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('autoClearRequests').timeBased().everyHours(1).create();
  return { status: "OK", message: "autoClearRequests 1시간 트리거 설치 완료" };
}

/**
 * 전체 삭제 (수동 초기화용 내부 함수)
 */
function doClearRequests() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("확인요청");
  const lastRow = sheet.getLastRow();
  if (lastRow >= 2) {
    const lFormulas = sheet.getRange(2, 12, lastRow - 1, 1).getFormulas();
    sheet.getRange(2, 1, lastRow - 1, 18).clearContent();   // A~R, L열 연락처 값 포함
    sheet.getRange(2, 1, lastRow - 1, 18).setBackground(null);
    sheet.getRange(2, 12, lastRow - 1, 1).setFormulas(lFormulas);
  }
  // 초기화 후 F열 드롭다운(장비+세트) 자동 갱신
  refreshEquipmentList();
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 팝빌 알림톡 API 연동
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

/**
 * 팝빌 API 토큰 발급
 * 스크립트 속성에 POPBILL_LINK_ID, POPBILL_SECRET_KEY 필요
 */
var POPBILL_TOKEN_CACHE_KEY_ = 'popbillSessionToken_v3';

function _getPopbillToken(forceRefresh) {
  // 세션 토큰은 수 시간 유효한데 매 발송마다 재발급하면 외부 HTTP 1회가 통째로 낭비.
  // 20분 캐시 + 만료 시 sendAlimtalk의 401 재시도(forceRefresh)로 커버.
  var tokenCache = null;
  try { tokenCache = CacheService.getScriptCache(); } catch (cacheErr) {}
  if (!forceRefresh && tokenCache) {
    var cachedToken = tokenCache.get(POPBILL_TOKEN_CACHE_KEY_);
    if (cachedToken) return cachedToken;
  }

  var props = villageScriptProperties_();
  var linkID = props.getProperty('POPBILL_LINK_ID');
  var secretKey = props.getProperty('POPBILL_SECRET_KEY');
  var corpNum = String(props.getProperty('POPBILL_CORP_NUM') || '').replace(/-/g, '');

  // linkhub 2.0 스펙 (공식 SDK TokenBuilder와 동일):
  //   access_id = 사업자번호(corpNum), 서명 = SHA256(body) 기반, 버전 라인 포함
  //   x-lh-forwarded '*' — GAS는 호출마다 IP가 바뀌므로 IP 미검증 토큰 필요
  var uri = '/POPBILL/Token';
  var xDate = new Date().toISOString();
  var forwardIP = '*';
  var reqBody = JSON.stringify({
    access_id: corpNum,
    scope: ['member', '150', '151', '153', '154', '155', '156', '157']
  });

  var sha = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, reqBody, Utilities.Charset.UTF_8);
  var bodyDigest = Utilities.base64Encode(sha);

  var digestTarget = 'POST\n' + bodyDigest + '\n' + xDate + '\n' + forwardIP + '\n' + '2.0\n' + uri;
  // GAS는 (String, Byte[]) 조합을 지원하지 않음 — 양쪽 모두 Byte[]로 맞춰야 함
  var hmac = Utilities.computeHmacSha256Signature(
    Utilities.newBlob(digestTarget).getBytes(),
    Utilities.base64Decode(secretKey)
  );
  var signature = Utilities.base64Encode(hmac);

  var options = {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-lh-date': xDate,
      'x-lh-version': '2.0',
      'x-lh-forwarded': forwardIP,
      'Authorization': 'LINKHUB ' + linkID + ' ' + signature
    },
    payload: reqBody,
    muteHttpExceptions: true
  };

  var response = UrlFetchApp.fetch('https://auth.linkhub.co.kr' + uri, options);
  var result = JSON.parse(response.getContentText());
  if (!result.session_token) {
    throw new Error('팝빌 토큰 발급 실패: ' + response.getContentText());
  }
  if (tokenCache) {
    try { tokenCache.put(POPBILL_TOKEN_CACHE_KEY_, result.session_token, 1200); } catch (putErr) {}
  }
  return result.session_token;
}

/**
 * 카카오 알림톡 발송
 * @param {string} templateCode - 팝빌 템플릿 코드
 * @param {string} receiver - 수신 전화번호
 * @param {string} receiverName - 수신자 이름
 * @param {string} content - 메시지 내용
 * @param {Object} [vars] - 템플릿 변수 (예: {"#{고객명}": "홍길동"})
 * @param {Object} [options] - 발송 옵션
 * @param {string} [options.altSendType='A'] - 팝빌 대체발송 유형. 빈 문자열이면 문자 대체발송 없음.
 */
function sendAlimtalk(templateCode, receiver, receiverName, content, vars, btns, options) {
  options = options || {};
  var receiverPhone = normalizeAlimtalkReceiver_(receiver);
  var props = villageScriptProperties_();
  var senderNum = props.getProperty('POPBILL_SENDER_NUM');
  var altSendType = Object.prototype.hasOwnProperty.call(options, 'altSendType') ? String(options.altSendType) : 'A';
  var altContent = Object.prototype.hasOwnProperty.call(options, 'altContent') ? String(options.altContent) : content;

  var token = _getPopbillToken();
  // 공식 SDK와 동일: 발송 경로는 /ATS, corpNum은 토큰에 바인딩됨 (경로에 넣으면 404)
  var url = 'https://popbill.linkhub.co.kr/ATS';

  var msgObj = {
    rcv: receiverPhone,
    rcvnm: receiverName
  };
  if (vars) {
    msgObj.msg = content;
    msgObj.altmsg = altContent;
    msgObj.vars = vars;
  }

  var body = {
    snd: senderNum,
    content: content,
    altContent: altContent,
    msgs: [msgObj],
    templateCode: templateCode,
    altSendType: altSendType
  };
  if (options.requestNum) body.requestNum = String(options.requestNum);
  if (btns && btns.length) body.btns = btns; // 템플릿 버튼 (예: 웹링크 '내 예약 확인')

  var options = {
    method: 'post',
    contentType: 'application/json;charset=utf-8',
    headers: {
      'Authorization': 'Bearer ' + token
    },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  };

  var response = UrlFetchApp.fetch(url, options);
  // 캐시된 세션 토큰이 만료됐으면(401) 강제 재발급 후 1회 재시도
  if (response.getResponseCode() === 401) {
    token = _getPopbillToken(true);
    options.headers['Authorization'] = 'Bearer ' + token;
    response = UrlFetchApp.fetch(url, options);
  }
  return JSON.parse(response.getContentText());

}

// 숫자로 저장된 휴대폰의 선행 0과 국제번호를 발송 직전에 복구한다.
function normalizeAlimtalkReceiver_(value) {
  var digits = String(value == null ? '' : value).replace(/[^0-9]/g, '');
  if (digits.indexOf('82') === 0) digits = '0' + digits.slice(2);
  if (/^1[016789]\d{7,8}$/.test(digits)) digits = '0' + digits;
  if (!/^01[016789]\d{7,8}$/.test(digits)) throw new Error('알림톡 수신 전화번호 형식 오류');
  return digits;
}

// 실제 실패 접수번호가 같은 고객·템플릿·발송 시각에 연결될 때만 재시도를 허용한다.
// 이 함수는 발송하지 않는다. 다음 정상 자동 실행이 원래 발송 조건을 다시 확인한다.
function repairFailedGuideAlimtalk(args) {
  args = args || {};
  var tid = String(args.tradeId || '').trim();
  var kind = String(args.kind || '');
  var receipt = String(args.receiptNum || '');
  if (!/^\d{6}-\d{3}$/.test(tid) || !/^\d{18}$/.test(receipt) || ['checkout', 'checkin'].indexOf(kind) < 0) {
    throw new Error('거래ID, 반출/반납 구분, 실패 접수번호 필요');
  }
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('계약마스터');
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues().filter(function(row) { return String(row[0]).trim() === tid; });
  if (rows.length !== 1) throw new Error('복구 대상 계약이 정확히 1개여야 합니다');
  var customer = rows[0];
  var phone = normalizeAlimtalkReceiver_(customer[2]);
  var response = UrlFetchApp.fetch('https://popbill.linkhub.co.kr/KakaoTalk/' + receipt,
    { headers: { Authorization: 'Bearer ' + _getPopbillToken() }, muteHttpExceptions: true });
  if (response.getResponseCode() !== 200) throw new Error('팝빌 실패 접수번호 조회 실패');
  var info = JSON.parse(response.getContentText());
  var expected = kind === 'checkout' ? ['026090001186', '026060000711'] : ['026090001187', '026040000904'];
  if (expected.indexOf(String(info.templateCode)) < 0 || !info.msgs || info.msgs.length !== 1) throw new Error('안내 템플릿/수신자 불일치');
  var message = info.msgs[0];
  var rawPhone = String(message.receiveNum || '').replace(/[^0-9]/g, '');
  if (Number(message.state) !== 3 || Number(message.result) !== 624 || normalizeAlimtalkReceiver_(rawPhone) !== phone
      || rawPhone === phone || String(message.receiveName).trim() !== String(customer[1]).trim()
      || /^(0|000|100)$/.test(String(message.altResult || ''))) throw new Error('전화번호 선행 0 실패의 복구 조건 불일치');
  var props = villageScriptProperties_();
  var sent = _getGuideSentData_(props);
  var flag = (kind === 'checkout' ? 'out_' : 'in_') + tid;
  if (!sent[flag]) return { success: true, reset: false, tradeId: tid };
  var flagTime = String(sent[flag]).replace(/[^0-9]/g, '');
  var sendTime = String(message.sendDT || '');
  function asTime(value) { return new Date(value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6, 8)
    + 'T' + value.slice(8, 10) + ':' + value.slice(10, 12) + ':00+09:00').getTime(); }
  if (!/^\d{12}$/.test(flagTime) || !/^\d{14}$/.test(sendTime)
      || Math.abs(asTime(flagTime) - asTime(sendTime)) > 5 * 60 * 1000) throw new Error('실패 접수번호와 발송 기록 시각 불일치');
  delete sent[flag];
  props.setProperty('GUIDE_SENT_V2', JSON.stringify(sent));
  return { success: true, reset: true, tradeId: tid, kind: kind };
}

// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 반출/반납 안내톡 (3회 미만 고객 대상)
// 반출: 반출 시간 12시간 전 발송
// 반납: 반납 12시간 전 ↔ 반출+3시간 중 늦은 시각 (당일 반출-반납은 반출+3h, 다일은 반납-12h)
// 발송 가능 시간: 08:00~22:00 (GUIDE_SEND_START/END, 밖이면 다음 가능 시각으로 지연)
// 트리거: 30분마다 checkGuideAlimtalk 실행
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

var TPL_CHECKOUT = '026060000711';  // 반출 안내
var TPL_CHECKIN  = '026040000904';  // 반납 안내
var GUIDE_MAX_VISIT_COUNT_ = 3;     // 누적이용횟수 3회 미만만 반출/반납 안내 발송

function _getCheckoutGuideTemplate_() {
  return TPL_CHECKOUT;
}

function _hasSelfPaymentCheckoutTemplate_() {
  return true;
}

function _buildCheckoutGuideMsg(customerName) {
  return _hasSelfPaymentCheckoutTemplate_()
    ? _buildCheckoutMsg(customerName)
    : _buildCheckoutLegacyMsg(customerName);
}

/** 팝빌 발송 응답이 정상 접수인지 — 접수번호(receiptNum)가 있어야 실제 발송 큐에 들어간 것 */
function _alimtalkAccepted_(res) {
  return !!(res && res.receiptNum);
}

/**
 * 등록완료 알림톡 — 예약 확정 안내 + 내 예약 페이지 링크
 * 사전 조건 (없으면 조용히 스킵 = 기존 코워크 카톡 방식 그대로):
 *   - Script Properties POPBILL_TPL_REGISTER: 팝빌 승인 템플릿 코드
 *   - setupMyPage() 실행 + MYPAGE_BASE_URL 설정 (링크 생성용)
 * 템플릿 변수: #{고객명} #{반출일시} #{반납일시} #{내예약링크}
 * 중복 방지: 거래ID당 1회만 발송 (합침 재등록 시 재발송 안 함)
 */
function sendRegisterCompleteAlimtalk_(거래ID, 예약자명, 연락처, 반출일, 반출시간, 반납일, 반납시간) {
  var props = villageScriptProperties_();
  var tpl = props.getProperty('POPBILL_TPL_REGISTER');
  if (!tpl) return { skipped: '템플릿 미설정' };
  if (!연락처 || !예약자명) return { skipped: '고객 정보 없음' };

  var sentFlag = 'REG_ALIM_SENT_' + 거래ID;
  if (props.getProperty(sentFlag)) return { skipped: '이미 발송됨' };
  if (operationalPropertyStore_('receipts', props).getProperty(bookingConfirmationRecordKey_(거래ID))) {
    return { skipped: '예약 확정·견적 안내 기록 있음' };
  }

  var link = getMyPageLink(거래ID);
  if (!link.success || !link.url || link.url.indexOf('http') !== 0) {
    Logger.log('등록완료 알림톡 스킵: 내 예약 링크 생성 불가 (setupMyPage/MYPAGE_BASE_URL 확인)');
    return { skipped: '링크 생성 불가' };
  }

  var 반출표시 = fmtDT(반출일, 반출시간);
  var 반납표시 = fmtDT(반납일, 반납시간);
  var msg = _buildRegisterMsg(예약자명, 반출표시, 반납표시);
  var vars = {
    '#{고객명}': String(예약자명),
    '#{반출일시}': 반출표시,
    '#{반납일시}': 반납표시
  };
  // 링크는 본문이 아니라 '내 예약 확인' 웹링크 버튼으로
  var btns = [{ n: '내 예약 확인', t: 'WL', u1: link.url, u2: link.url }];

  var res = sendAlimtalk(tpl, String(연락처), String(예약자명), msg, vars, btns, { altSendType: '' });
  if (!_alimtalkAccepted_(res)) {
    // 접수 실패(템플릿 검수중, 잔액부족 등) — 플래그를 남기지 않아야 다음 등록/승인 후 재시도 가능
    Logger.log('⚠️ 등록완료 알림톡 접수 실패: ' + 거래ID + ' → ' + JSON.stringify(res));
    return { error: (res && res.message) || '팝빌 접수 실패', popbill: res };
  }
  try { myPagePrimeFastCaches_(거래ID); } catch (warmErr) {}
  props.setProperty(sentFlag, Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyy-MM-dd HH:mm'));
  Logger.log('✅ 등록완료 알림톡: ' + 거래ID + ' ' + 예약자명 + ' → ' + JSON.stringify(res));
  return { sent: true };
}

/**
 * 등록완료 알림톡 테스트 발송 — 지정 번호로 1건만, 시트/중복방지 플래그에 아무 기록 없음.
 * args: { 연락처: "010-...", 거래ID?: "260603-001" } — 거래ID 주면 실데이터, 없으면 샘플 데이터.
 * 템플릿 심사중이면 팝빌이 거절 응답을 반환(메시지 미발송) — 배선 점검용으로도 사용 가능.
 */
function testRegisterAlimtalk(args) {
  args = args || {};
  var 연락처 = String(args.연락처 || args.phone || "").trim();
  if (!연락처) return { error: "연락처 필수" };
  var quoteGuide = args.quoteGuide === true;
  var tpl = quoteGuide ? bookingConfirmationTemplateCode_()
    : villageScriptProperties_().getProperty('POPBILL_TPL_REGISTER');
  if (!tpl) return { error: quoteGuide ? "예약 확정·견적서 안내 템플릿 승인 확인 필요" : "POPBILL_TPL_REGISTER 미설정" };

  var 고객명 = "테스트", 반출표시 = "2026-06-15 10:00", 반납표시 = "2026-06-18 18:00";
  var tid = String(args.거래ID || args.tradeId || "").trim() || "TEST-001";
  if (args.거래ID || args.tradeId) {
    var snap = getRegisterAlimtalkTradeSnapshot_(tid);
    if (snap) { 고객명 = snap.customerName; 반출표시 = snap.checkoutAt; 반납표시 = snap.returnAt; }
  }
  var link = getMyPageLink(tid);
  if (quoteGuide && (!link.success || !link.token ||
      link.url !== BOOKING_CONFIRMATION_LINK_ + encodeURIComponent(link.token))) {
    return { error: "예약·견적서 링크 생성 불가" };
  }
  var msg = quoteGuide ? buildBookingConfirmationMessage_(고객명, 반출표시, 반납표시)
    : _buildRegisterMsg(고객명, 반출표시, 반납표시);
  var vars = { '#{고객명}': 고객명, '#{반출일시}': 반출표시, '#{반납일시}': 반납표시 };
  if (quoteGuide) vars['#{예약토큰}'] = link.token;
  var btns = [{ n: '내 예약 확인', t: 'WL', u1: link.url, u2: link.url }];
  try {
    var res = sendAlimtalk(tpl, 연락처, 고객명, msg, vars, btns, { altSendType: '' });
    try { myPagePrimeFastCaches_(tid); } catch (warmErr) {}
    return { success: true, popbill: res, template: tpl, link: link.url };
  } catch (e) {
    return { error: e.message, template: tpl };
  }
}

function getRegisterAlimtalkTradeSnapshot_(tradeId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var contractSheet = ss.getSheetByName("계약마스터");
  if (!contractSheet || contractSheet.getLastRow() < 2) return null;

  var rows = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 8).getValues();
  for (var i = 0; i < rows.length; i++) {
    if (String(rows[i][0]).trim() !== String(tradeId).trim()) continue;
    var schedSnap = (typeof myPageScheduleSnapshot_ === "function") ? myPageScheduleSnapshot_(ss, tradeId) : null;
    return {
      customerName: String(rows[i][1] || "").trim() || "테스트",
      checkoutAt: (schedSnap && schedSnap.checkoutAt) || myPageFmtDT_(rows[i][4], rows[i][5]),
      returnAt: (schedSnap && schedSnap.returnAt) || myPageFmtDT_(rows[i][6], rows[i][7])
    };
  }
  return null;
}

/**
 * 반출/반납 출입 안내 테스트 발송 — 긴급 중단과 템플릿 승인 조건을 모두 따른다.
 * args: { 연락처: "010-...", 종류?: "반출"|"반납", 이름?: "테스트" }
 * 시트/GUIDE_SENT_ 중복방지 플래그에 아무 기록 없음.
 */
function testGuideAlimtalk(args) {
  if (typeof GUIDE_DELIVERY_INCIDENT_SUSPENDED_ !== 'undefined' && GUIDE_DELIVERY_INCIDENT_SUSPENDED_) return {suspended:true,success:false};
  args = args || {};
  var 연락처 = String(args.연락처 || args.phone || "").trim();
  if (!연락처) return { error: "연락처 필수" };
  var 종류 = String(args.종류 || "반출").trim();
  var 이름 = String(args.이름 || "테스트").trim();
  var isCheckin = 종류 === "반납";
  try {
    var guide = getGuideAlimtalkPayload_(isCheckin ? 'checkin' : 'checkout', 이름);
    if (guide.channel !== 'alimtalk') return {success:false,approvalPending:true,종류:종류};
    var res = sendAlimtalk(guide.templateCode, 연락처, 이름, guide.content, guide.vars, null,
      {altSendType:'',requestNum:Utilities.getUuid()});
    return { success: _alimtalkAccepted_(res), 종류: 종류, channel: guide.channel, popbill: res };
  } catch (e) {
    return { error: e.message, 종류: 종류 };
  }
}

/** 등록완료 알림톡 본문 — 팝빌 승인 템플릿과 글자 단위 동일해야 함 (링크는 '내 예약 확인' 버튼) */
function _buildRegisterMsg(고객명, 반출표시, 반납표시) {
  return 고객명 + ' 감독님, 안녕하세요.\n빌리지 렌탈샵입니다.\n\n' +
    '예약이 확정되었습니다 : )\n\n' +
    '· 반출: ' + 반출표시 + '\n' +
    '· 반납: ' + 반납표시 + '\n\n' +
    '아래 링크에서 예약 내용과 계약서를 언제든 확인하실 수 있어요.\n\n' +
    '변경·연장·취소는 카카오톡 채널로 메시지 주세요.\n감사합니다!';
}

var GUIDE_SEND_START = 8;   // 발송 가능 시작 시각
var GUIDE_SEND_END   = 22;  // 발송 가능 종료 시각
var GUIDE_CHECKIN_LEAD_MS = 12 * 60 * 60 * 1000;  // 반납 안내톡: 기본 반납 시각 12시간 전 발송
var GUIDE_CHECKIN_MIN_AFTER_CHECKOUT_MS = 3 * 60 * 60 * 1000;  // 단, 반출+3h보다 이르게는 안 보냄(당일 반출-반납 대비)

/**
 * 반출 안내톡 메시지 생성
 */
function _buildCheckoutMsg(customerName) {
  return customerName + ' 감독님, 안녕하세요.\n'
    + '빌리지 렌탈샵입니다.\n\n'
    + '예약하신 장비 대여 건의 반출일이 다가와 안내드립니다.\n'
    + '만약 직원이 부재할 시에 아래 내용을 참고해주세요 : )\n\n'
    + '1. 문을 열고 들어오셔서 감독님 성함과 반출 시간이 적힌 테이블을 찾아주시고, 장비를 테스트하신 후 반출해주시면 됩니다.\n\n'
    + '모든 장비는 담당자가 확인을 마친 장비이며, 반출 시 확인하신 손상이나 이상은 사진과 함께 카카오톡 채널로 보내주시면 감사드리겠습니다.\n\n'
    + '2. 결제\n'
    + '1) 계좌이체: 안내받으신 견적서 상 금액을 [우리은행 1005-404-109661 최재형(빌리지)] 계좌로 이체해주시면 됩니다.(세금계산서/현금영수증 시 반드시 부가세포함가 입금)\n\n'
    + '2) 카드결제: 카운터의 토스 프론트 단말기에서 셀프 카드결제 부탁드립니다.\n'
    + '- 화면에서 [전화번호로 결제] 또는 [예약번호로 결제]를 선택해주세요.\n'
    + '- 예약 조회 후 금액을 확인하고 카드로 결제해주세요.\n'
    + '- 결제가 완료되면 자동으로 확인됩니다.\n\n'
    + '이미 결제하신 경우에는 바로 반출해주셔도 됩니다.\n\n'
    + '감사합니다!';
}

function _buildCheckoutLegacyMsg(customerName) {
  return customerName + ' 감독님, 안녕하세요.\n'
    + '빌리지 렌탈샵입니다.\n\n'
    + '예약하신 장비 대여 건의 반출일이 다가와 안내드립니다.\n'
    + '만약 직원이 부재할 시에 아래 내용을 참고해주세요 : )\n\n'
    + '1. 문을 열고 들어오셔서 감독님 성함과 반출 시간이 적힌 테이블을 찾아주시고, 장비를 테스트 하신 후 반출해주시면 됩니다.\n\n'
    + '모든 장비는 담당자가 확인을 마친 장비이며, 반출 시 확인하신 손상이나 이상은 사진과 함께 카톡으로 보내주시면 감사드리겠습니다.\n\n'
    + '2. 결제는 반출 시 견적서상 금액을 상단계좌에 입금해주셔도 되고 반납 시에 결제해주셔도 됩니다. 카드 결제를 원하실 경우 아래 순서에 따라 직접 결제 해주셔도 좋습니다.\n\n'
    + '1) 카드 넣기 2) 금액 입력 (계약서상 \'VAT포함가\') 3) 확인(녹색 버튼) 4) 사인 5) 최종 확인 버튼 6) 영수증 1부는 테이블 위에 놓고 가주시면 됩니다.\n\n'
    + '감사합니다!';
}

/**
 * 반납 안내톡 메시지 생성
 */
function _buildCheckinMsg(customerName, includeDoorAccess) {
  return customerName + ' 감독님, 안녕하세요.\n'
    + '빌리지 렌탈샵입니다.\n\n'
    + '예약하신 장비 대여 건의 반납일이 다가와 안내드립니다.\n'
    + '만약 직원이 부재할 시에 아래 내용을 참고해주세요 : )\n\n'
    + '1. 장비를 한쪽에 잘 모아서 반납하신 후 사진 촬영하여 카카오톡 채널로 공유 부탁드립니다.\n\n'
    + (includeDoorAccess ? '' : '2. 나가실 때는 검정 철문은 닫지 마시고 나무로 된 문만 잘 닫힌 것 확인 후 가주시면 됩니다.\n\n')
    + '감사합니다 : )\n\n'
    + '*가급적이면 장비는 안쪽부터 차례대로 넣어주세요!';
}

/**
 * 반출일 + 반출시간 → Date 객체 (KST 기준)
 */
function _parseCheckoutDateTime(dateVal, timeVal) {
  var dateStr = dateVal instanceof Date
    ? Utilities.formatDate(dateVal, 'Asia/Seoul', 'yyyy-MM-dd') : String(dateVal || '').trim();
  var timeStr = timeVal instanceof Date
    ? Utilities.formatDate(timeVal, 'Asia/Seoul', 'HH:mm') : String(timeVal || '').trim();

  if (!dateStr) return null;
  if (!timeStr) timeStr = '10:00';  // 시간 미입력 시 기본 10시

  // yyyy-MM-dd HH:mm → Date (KST)
  var parts = dateStr.split('-');
  var timeParts = timeStr.split(':');
  var dt = new Date(
    parseInt(parts[0]), parseInt(parts[1]) - 1, parseInt(parts[2]),
    parseInt(timeParts[0]), parseInt(timeParts[1] || '0'), 0
  );
  return dt;
}

/**
 * 발송 가능 시간 체크 (09:00~21:00 KST)
 * @returns {boolean} 지금 발송 가능하면 true
 */
function _isInSendWindow(nowKST) {
  var hour = parseInt(Utilities.formatDate(nowKST, 'Asia/Seoul', 'HH'));
  return hour >= GUIDE_SEND_START && hour < GUIDE_SEND_END;
}

function _getGuideCheckinSendMs_(checkoutMs, returnMs) {
  checkoutMs = Number(checkoutMs || 0);
  returnMs = Number(returnMs || 0);
  if (!checkoutMs || !returnMs || isNaN(checkoutMs) || isNaN(returnMs) || returnMs <= checkoutMs) return null;

  var sendMs = Math.max(checkoutMs + GUIDE_CHECKIN_MIN_AFTER_CHECKOUT_MS, returnMs - GUIDE_CHECKIN_LEAD_MS);
  if (sendMs >= returnMs) sendMs = checkoutMs + Math.floor((returnMs - checkoutMs) / 2);
  return sendMs;
}

function _formatGuideKst_(value) {
  if (!value) return '';
  var dt = value instanceof Date ? value : new Date(value);
  return Utilities.formatDate(dt, 'Asia/Seoul', 'yyyy-MM-dd HH:mm');
}

function normalizeGuideCustomerPhone_(value) {
  return _confirmRequestPhoneKey_(value);
}

function parseGuideVisitCount_(value) {
  if (value === '' || value === null || typeof value === 'undefined') return 0;
  var n = parseInt(String(value).replace(/[^0-9-]/g, ''), 10);
  return isNaN(n) ? null : n;
}

function readGuideCustomerVisitMap_() {
  var result = {
    ok: false,
    source: '개고생2.0 고객DB',
    byPhone: {},
    byName: {},
    rows: 0,
    error: ''
  };

  var url = villageScriptProperties_().getProperty('개고생2_URL');
  if (!url) {
    result.error = '개고생2_URL 미설정';
    return result;
  }

  var dbSheet;
  try {
    dbSheet = SpreadsheetApp.openByUrl(url).getSheetByName('고객DB');
  } catch (e) {
    result.error = '개고생2.0 고객DB 열기 실패: ' + e.message;
    return result;
  }
  if (!dbSheet || dbSheet.getLastRow() < 2) {
    result.error = '고객DB 시트/데이터 없음';
    return result;
  }

  // 빌리지2.0 고객DB: A=예약자ID(휴대폰), B=성함, C=누적이용횟수
  var data = dbSheet.getRange(2, 1, dbSheet.getLastRow() - 1, 3).getValues();
  for (var i = 0; i < data.length; i++) {
    var phone = normalizeGuideCustomerPhone_(data[i][0]);
    var name = String(data[i][1] || '').trim();
    var visitCount = parseGuideVisitCount_(data[i][2]);
    if (!phone && !name) continue;

    var rec = {
      phone: phone,
      name: name,
      visitCount: visitCount,
      row: i + 2
    };

    if (phone) {
      if (!result.byPhone[phone]) result.byPhone[phone] = [];
      result.byPhone[phone].push(rec);
    }
    if (name) {
      if (!result.byName[name]) result.byName[name] = [];
      result.byName[name].push(rec);
    }
    result.rows++;
  }

  result.ok = true;
  return result;
}

function buildGuideVisitInfo_(rec, matchedBy) {
  if (rec.visitCount === null) {
    return {
      found: true,
      eligible: false,
      matchedBy: matchedBy,
      visitCount: null,
      sourceRow: rec.row,
      reason: '누적이용횟수 값 오류'
    };
  }

  var eligible = rec.visitCount < GUIDE_MAX_VISIT_COUNT_;
  return {
    found: true,
    eligible: eligible,
    matchedBy: matchedBy,
    visitCount: rec.visitCount,
    sourceRow: rec.row,
    reason: eligible ? '' : '누적이용횟수 ' + rec.visitCount + '회'
  };
}

function getGuideCustomerVisitInfo_(visitMap, customerName, tel) {
  var name = String(customerName || '').trim();
  var phone = normalizeGuideCustomerPhone_(tel);

  if (!visitMap || !visitMap.ok) {
    return {
      found: false,
      eligible: false,
      matchedBy: '',
      visitCount: null,
      sourceRow: null,
      reason: (visitMap && visitMap.error) || '고객DB 로드 실패'
    };
  }

  if (phone) {
    var phoneMatches = visitMap.byPhone[phone] || [];
    if (phoneMatches.length === 1) return buildGuideVisitInfo_(phoneMatches[0], 'phone');
    if (phoneMatches.length > 1) {
      return {
        found: false,
        eligible: false,
        matchedBy: 'phone',
        visitCount: null,
        sourceRow: null,
        reason: '고객DB 연락처 중복 ' + phoneMatches.length + '건'
      };
    }
    return {
      found: false,
      eligible: false,
      matchedBy: 'phone',
      visitCount: null,
      sourceRow: null,
      reason: '고객DB 연락처 미매칭'
    };
  }

  var nameMatches = name ? (visitMap.byName[name] || []) : [];
  if (nameMatches.length === 1) return buildGuideVisitInfo_(nameMatches[0], 'name');
  if (nameMatches.length > 1) {
    return {
      found: false,
      eligible: false,
      matchedBy: 'name',
      visitCount: null,
      sourceRow: null,
      reason: '고객DB 동명이인 ' + nameMatches.length + '건'
    };
  }

  return {
    found: false,
    eligible: false,
    matchedBy: '',
    visitCount: null,
    sourceRow: null,
    reason: '고객DB 미매칭'
  };
}

function _getGuideSentData_(props) {
  props = props || villageScriptProperties_();
  var sentData = {};
  try {
    var sentRaw = props.getProperty('GUIDE_SENT_V2');
    if (sentRaw) sentData = JSON.parse(sentRaw);
  } catch(e) {}
  props.getKeys().forEach(function(k) {
    var m = k.match(/^GUIDE_SENT_(\d{8})$/);
    if (!m) return;
    try {
      var legacy = JSON.parse(props.getProperty(k) || '{}');
      Object.keys(legacy).forEach(function(f) {
        if (!sentData[f]) sentData[f] = m[1] + ' ' + legacy[f];
      });
    } catch(e) {}
  });
  return sentData;
}

function diagGuideAlimtalkSchedule(args) {
  args = args || {};
  var rawIds = args.tradeIds || args.tids || args.ids || args.tradeId || args.tid || args.id || '';
  var ids = Array.isArray(rawIds)
    ? rawIds
    : String(rawIds || '').split(/[,\s]+/);
  var target = {};
  ids.forEach(function(id) {
    id = String(id || '').trim();
    if (id) target[id] = true;
  });
  if (!Object.keys(target).length) return { error: 'tradeIds 필요' };

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedSheet = ss.getSheetByName('스케줄상세');
  var contractSheet = ss.getSheetByName('계약마스터');
  if (!schedSheet || !contractSheet) return { error: '스케줄상세/계약마스터 시트 필요' };

  var contractMap = {};
  if (contractSheet.getLastRow() >= 2) {
    var cmData = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 10).getValues();
    cmData.forEach(function(row) {
      var tid = String(row[0] || '').trim();
      if (!target[tid]) return;
      contractMap[tid] = {
        name: String(row[1] || '').trim(),
        tel: String(row[2] || '').trim(),
        status: String(row[9] || '').trim()
      };
    });
  }

  var sentData = _getGuideSentData_(villageScriptProperties_());
  var visitMap = readGuideCustomerVisitMap_();
  var now = new Date();
  var nowMs = now.getTime();
  var rows = [];
  var seen = {};
  if (schedSheet.getLastRow() >= 2) {
    var schedData = schedSheet.getRange(2, 1, schedSheet.getLastRow() - 1, 10).getValues();
    for (var i = 0; i < schedData.length; i++) {
      var tid = String(schedData[i][1] || '').trim();
      if (!target[tid] || seen[tid]) continue;
      seen[tid] = true;

      var checkoutDT = _parseCheckoutDateTime(schedData[i][5], schedData[i][6]);
      var returnDT = _parseCheckoutDateTime(schedData[i][7], schedData[i][8]);
      var checkoutMs = checkoutDT ? checkoutDT.getTime() : null;
      var returnMs = returnDT ? returnDT.getTime() : null;
      var checkinSendMs = _getGuideCheckinSendMs_(checkoutMs, returnMs);
      var checkinFlag = 'in_' + tid;
      var checkoutFlag = 'out_' + tid;
      var contract = contractMap[tid] || {};
      var visitInfo = getGuideCustomerVisitInfo_(visitMap, contract.name, contract.tel);

      rows.push({
        tid: tid,
        name: contract.name || '',
        phoneMasked: maskPhoneForDisplay_(contract.tel || ''),
        contractStatus: contract.status || '',
        scheduleStatus: String(schedData[i][9] || '').trim(),
        guideEligible: !!contract.name && !!contract.tel && !/취소|완료/.test(contract.status),
        legacyVisitEligible: visitInfo.eligible,
        visitCount: visitInfo.visitCount,
        visitMatchedBy: visitInfo.matchedBy,
        visitSourceRow: visitInfo.sourceRow,
        visitSkipReason: '',
        checkoutAt: _formatGuideKst_(checkoutDT),
        returnAt: _formatGuideKst_(returnDT),
        legacyCheckoutPlus3At: checkoutMs ? _formatGuideKst_(checkoutMs + GUIDE_CHECKIN_MIN_AFTER_CHECKOUT_MS) : '',
        checkinSendAt: checkinSendMs ? _formatGuideKst_(checkinSendMs) : '',
        checkinDeadlineAt: returnMs ? _formatGuideKst_(returnMs) : '',
        checkinDueNow: !!(checkinSendMs && returnMs && nowMs >= checkinSendMs && nowMs < returnMs),
        checkinSentAt: sentData[checkinFlag] || '',
        checkoutSentAt: sentData[checkoutFlag] || ''
      });
    }
  }

  return {
    now: _formatGuideKst_(now),
    sendWindowOpen: _isInSendWindow(now),
    customerDb: {
      ok: visitMap.ok,
      source: visitMap.source,
      rows: visitMap.rows,
      error: visitMap.error
    },
    count: rows.length,
    rows: rows
  };
}

function markGuideAlimtalkSent(args) {
  args = args || {};
  var rawIds = args.tradeIds || args.tids || args.ids || args.tradeId || args.tid || args.id || '';
  var ids = Array.isArray(rawIds)
    ? rawIds
    : String(rawIds || '').split(/[,\s]+/);
  var kind = String(args.kind || args.종류 || '반납').trim();
  var prefix = kind === '반출' ? 'out_' : 'in_';
  var props = villageScriptProperties_();
  var sentData = _getGuideSentData_(props);
  var sentAt = String(args.sentAt || args.sent_at || '').trim();
  if (!sentAt) sentAt = Utilities.formatDate(new Date(), 'Asia/Seoul', 'yyyyMMdd HH:mm');

  var marked = [];
  ids.forEach(function(id) {
    id = String(id || '').trim();
    if (!id) return;
    var key = prefix + id;
    sentData[key] = sentAt;
    marked.push({ tid: id, flag: key, sentAt: sentAt });
  });
  if (!marked.length) return { error: 'tradeIds 필요' };

  props.setProperty('GUIDE_SENT_V2', JSON.stringify(sentData));
  return { success: true, kind: kind, marked: marked };
}

/**
 * 30분마다 실행 — 반출/반납 안내톡 발송 시점 체크
 *
 * 반출 안내톡: 반출 시간 12시간 전 (발송 가능 시간 내에서)
 * 반납 안내톡: 반납 12시간 전 ↔ 반출+3시간 중 늦은 시각 (당일 반출-반납 건은 반출 전 발송 방지)
 * 대상: 모든 미완료·미취소 고객. 방문 횟수는 출입 안내의 제외 사유가 아니다.
 */
function checkGuideAlimtalk() {
  if (typeof GUIDE_DELIVERY_INCIDENT_SUSPENDED_ !== 'undefined' && GUIDE_DELIVERY_INCIDENT_SUSPENDED_) return stopGuideDeliveryIncident();
  var guideLock = LockService.getScriptLock();
  if (!guideLock.tryLock(1000)) return { skipped: ['안내 발송 진행 중'], sent: [], errors: [] };
  try { return checkGuideAlimtalkLocked_(); }
  finally { guideLock.releaseLock(); }
}

function checkGuideAlimtalkLocked_() {
  if (typeof GUIDE_DELIVERY_INCIDENT_SUSPENDED_ !== 'undefined' && GUIDE_DELIVERY_INCIDENT_SUSPENDED_) return {suspended:true,sent:[],errors:[]};
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedSheet = ss.getSheetByName('스케줄상세');
  var contractSheet = ss.getSheetByName('계약마스터');

  if (!schedSheet || !contractSheet || schedSheet.getLastRow() < 2 || contractSheet.getLastRow() < 2) return;

  var now = new Date();

  // 출입에 필요한 정보성 안내는 심야 신규 예약도 누락되지 않도록 시간 제한 없이 처리한다.

  // ── 계약마스터 데이터 로드 ──
  // A=거래ID, B=예약자명, C=연락처, J=계약상태
  var cmLastRow = contractSheet.getLastRow();
  var cmData = contractSheet.getRange(2, 1, cmLastRow - 1, 10).getValues();

  var contractMap = {};   // 거래ID → { name, tel, status }
  for (var ci = 0; ci < cmData.length; ci++) {
    var tid = String(cmData[ci][0] || '').trim();
    var name = String(cmData[ci][1] || '').trim();
    var tel = String(cmData[ci][2] || '').trim();
    var cStatus = String(cmData[ci][9] || '').trim();
    if (tid) {
      var duplicateContract = !!contractMap[tid];
      contractMap[tid] = { name: name, tel: tel, status: cStatus, ambiguous: duplicateContract };
    }
  }

  // ── 스케줄상세에서 거래ID별 반출일시 수집 ──
  var schedData = schedSheet.getRange(2, 1, schedSheet.getLastRow() - 1, 10).getValues();

  // 거래ID → { checkoutDT: Date, 상태 }  (첫 행 기준, 중복 거래ID는 스킵)
  var tradeInfo = {};

  for (var si = 0; si < schedData.length; si++) {
    var 거래ID = String(schedData[si][1] || '').trim();  // B
    var 반출일 = schedData[si][5];   // F
    var 반출시간 = schedData[si][6]; // G
    var 반납일 = schedData[si][7];   // H
    var 반납시간 = schedData[si][8]; // I
    var 상태 = String(schedData[si][9] || '').trim();  // J

    if (!거래ID || 상태 === '취소') continue;

    var checkoutDT = _parseCheckoutDateTime(반출일, 반출시간);
    if (!checkoutDT || isNaN(checkoutDT.getTime())) continue;
    // _parseCheckoutDateTime은 날짜+시간 → Date 범용 파서라 반납에도 그대로 사용
    var returnDT = _parseCheckoutDateTime(반납일, 반납시간);

    if (tradeInfo[거래ID]) {
      if (tradeInfo[거래ID].checkoutDT.getTime() !== checkoutDT.getTime()
          || (!!tradeInfo[거래ID].returnDT !== !!returnDT)
          || (returnDT && tradeInfo[거래ID].returnDT.getTime() !== returnDT.getTime())) tradeInfo[거래ID].ambiguous = true;
      continue;
    }
    tradeInfo[거래ID] = { checkoutDT: checkoutDT, returnDT: returnDT, ambiguous: !!(returnDT && returnDT.getTime()<=checkoutDT.getTime()) };
  }

  // ── 중복 발송 방지 (거래 단위 단일 키 — 날짜별 키는 자정 넘으면 플래그가 사라져
  //     반납 안내[반납-12h~반납]처럼 자정을 걸치는 구간에서 중복 발송됐음) ──
  var props = villageScriptProperties_();
  var sentKey = 'GUIDE_SENT_V2';
  var sentData = _getGuideSentData_(props);

  var results = { sent: [], skipped: [], errors: [] };
  var nowMs = now.getTime();

  Object.keys(tradeInfo).forEach(function(tid) {
    var info = tradeInfo[tid];
    var cust = contractMap[tid];
    if (!cust) return;
    if (cust.ambiguous || info.ambiguous) { results.errors.push('반출 ' + tid + ': 계약/일정 불일치 확인 필요'); return; }

    // 취소/이미 반납 완료된 계약에는 안내 불필요 ("반납일이 다가와" 오발송 방지)
    if (/취소|완료/.test(cust.status)) return;

    // 출입 비밀번호는 방문 횟수와 관계없이 필요하다. 실제 반출자 확인 기록이 있으면 그 번호를 쓴다.
    try { cust = guideRecipient_(tid, cust, info.checkoutDT); }
    catch(recipientError) { results.errors.push('반출 ' + tid + ': 연락처 확인 필요'); return; }
    if(!cust.name || !cust.tel){results.errors.push('반출 '+tid+': 실제 반출자 성함/연락처 확인 필요');return;}

    var checkoutMs = info.checkoutDT.getTime();

    // ── 반출 안내톡: 반출 12시간 전 ──
    var outSendMs = checkoutMs - (12 * 60 * 60 * 1000);
    var outFlag = 'out_' + tid;
    if (nowMs >= outSendMs && nowMs < checkoutMs) {
      try {
        var outRes = sendGuideSafely_(tid, 'checkout', cust, info.checkoutDT);
        if (outRes.sent) {
          sentData[outFlag] = Utilities.formatDate(now, 'Asia/Seoul', 'yyyyMMdd HH:mm');
          results.sent.push('반출 ' + tid);
        }
        if (/failed|rejected|unknown/.test(outRes.state)) results.errors.push('반출 ' + tid + ': 도착 확인 필요');
      } catch(err) {
        results.errors.push('반출 ' + tid + ': ' + err.message);
        Logger.log('❌ 반출 안내톡 실패: ' + tid + ' ' + err.message);
      }
    }

    // ── 반납 안내톡 ──
    // "반납일이 다가와" 안내라 기본은 반납 12시간 전. 단 당일 반출-반납 건은 그러면 반납-12h가
    // 반출보다 앞서 "반출 전에 반납 톡"이 가버리므로, 반출+3시간보다 이르게는 안 보냄(둘 중 늦은 시각).
    // → 당일 건은 반출+3h가 이기고(기존 동작 유지), 다일 건은 반납-12h가 이김. 절대 반출 전엔 안 감.
    if (info.returnDT) {
      var returnMs = info.returnDT.getTime();
      var inSendMs = _getGuideCheckinSendMs_(checkoutMs, returnMs);
      if (inSendMs === null) return;
      var inFlag = 'in_' + tid;
      var inDeadlineMs = returnMs;  // 반납 시각 지나면 발송 안 함 (이미 반납했을 것)
      if (nowMs >= inSendMs && nowMs < inDeadlineMs) {
        try {
          var inRes = sendGuideSafely_(tid, 'checkin', cust, info.returnDT);
          if (inRes.sent) {
            sentData[inFlag] = Utilities.formatDate(now, 'Asia/Seoul', 'yyyyMMdd HH:mm');
            results.sent.push('반납 ' + tid);
          }
          if (/failed|rejected|unknown/.test(inRes.state)) results.errors.push('반납 ' + tid + ': 도착 확인 필요');
        } catch(err) {
          results.errors.push('반납 ' + tid + ': ' + err.message);
          Logger.log('❌ 반납 안내톡 실패: ' + tid + ' ' + err.message);
        }
      }
    }
  });

  // ── 발송 기록 저장 (3일 지난 플래그는 정리 — 발송 가능 구간이 최대 +48h라 충분.
  //     단일 프로퍼티 9KB 한도 대비 보존을 짧게 유지) ──
  var cutoffStr = Utilities.formatDate(
    new Date(now.getTime() - 3 * 24 * 60 * 60 * 1000), 'Asia/Seoul', 'yyyyMMdd');
  Object.keys(sentData).forEach(function(f) {
    var d = String(sentData[f]).slice(0, 8);
    if (/^\d{8}$/.test(d) && d < cutoffStr) delete sentData[f];
  });
  props.setProperty(sentKey, JSON.stringify(sentData));

  // ── 구버전 날짜별 키 제거 (V2로 병합 완료) ──
  props.getKeys().forEach(function(k) {
    if (/^GUIDE_SENT_\d{8}$/.test(k)) props.deleteProperty(k);
  });

  if (results.sent.length > 0 || results.errors.length > 0) {
    Logger.log('📋 안내톡 결과: ' + JSON.stringify(results));
  }
  return results;
}

/**
 * 반출/반납 안내톡 트리거 설정 (최초 1회 실행)
 * 30분마다 checkGuideAlimtalk 자동 실행
 */
function setupGuideAlimtalkTrigger() {
  if (typeof GUIDE_DELIVERY_INCIDENT_SUSPENDED_ !== 'undefined' && GUIDE_DELIVERY_INCIDENT_SUSPENDED_) return stopGuideDeliveryIncident();
  // 기존 트리거 제거
  var triggers = ScriptApp.getProjectTriggers();
  triggers.forEach(function(t) {
    if (t.getHandlerFunction() === 'checkGuideAlimtalk') {
      ScriptApp.deleteTrigger(t);
    }
  });

  // 30분마다 트리거 생성
  ScriptApp.newTrigger('checkGuideAlimtalk')
    .timeBased()
    .everyMinutes(30)
    .create();

  Logger.log('✅ 반출/반납 안내톡 트리거 설정 완료 (30분마다 체크)');
}

/**
 * 스케줄상세 시트 가독성 포맷팅
 * - 같은 거래ID(B열) 그룹끼리 교차 배경색 (흰색 ↔ 연한 회색)
 * - 같은 거래 안에서 세트 헤더/구성품은 C:D열만 라벤더 계열로 표시
 *   (시트 검색/경고 하이라이트의 노랑·초록 계열과 분리)
 * - 거래ID가 바뀌는 경계에 하단 테두리
 */
const SCHEDULE_TRADE_COLOR_A = "#FFFFFF";
const SCHEDULE_TRADE_COLOR_B = "#F3F3F3";
const SCHEDULE_SET_HEADER_COLOR = "#E6E0F8";
const SCHEDULE_SET_COMPONENT_COLOR = "#F4F0FB";
const SCHEDULE_SET_FONT_COLOR = "#4B3A7A";
const SCHEDULE_DEFAULT_FONT_COLOR = "#000000";

function makeScheduleSetKey_(tradeId, setName) {
  return String(tradeId || "").trim() + "\u0001" + String(setName || "").trim();
}

/**
 * 스케줄상세 C열 정규화.
 * 신형 규칙은 C=표시그룹명(세트명/단품명), D=실제 장비명이다.
 * 과거 데이터에는 C가 비어 있고 D만 채워진 행이 섞여 있어서 기존 행도 한 번 맞춘다.
 */
function normalizeScheduleDetailSetNames(schedSheet) {
  if (!schedSheet) {
    schedSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("스케줄상세");
  }
  if (!schedSheet) return { updatedRows: 0, message: "스케줄상세 시트 없음" };

  var lastRow = schedSheet.getLastRow();
  if (lastRow < 2) return { updatedRows: 0, checkedRows: 0 };

  var rowCount = lastRow - 1;
  var data = schedSheet.getRange(2, 2, rowCount, 3).getValues(); // B:D
  var setNameValues = [];
  var updated = 0;

  for (var i = 0; i < data.length; i++) {
    var tradeId = String(data[i][0] || "").trim();
    var setName = String(data[i][1] || "").trim();
    var equipName = String(data[i][2] || "").trim();
    var nextSetName = data[i][1];

    if (tradeId && !setName && equipName) {
      nextSetName = equipName;
      updated++;
    }
    setNameValues.push([nextSetName]);
  }

  if (updated > 0) {
    schedSheet.getRange(2, 3, rowCount, 1).setValues(setNameValues);
    try { invalidateDashboardCache(); } catch (e) {}
    try { invalidateTimelineCache(); } catch (e2) {}
  }

  formatScheduleSheet(schedSheet);
  return { updatedRows: updated, checkedRows: rowCount };
}

function ensurePendingScheduleFormatTrigger_(delayMs) {
  replaceOneShotTrigger_("_runPendingScheduleFormat", delayMs || 1000);
}

function requestScheduleFormat_() {
  villageScriptProperties_().setProperty("_pendingScheduleFormat", String(Date.now()));
  ensurePendingScheduleFormatTrigger_(1000);
}

function _runPendingScheduleFormat() {
  var props = villageScriptProperties_();
  var claimedMarker = props.getProperty("_pendingScheduleFormat");
  if (!claimedMarker) return;

  // 전체 서식 쓰기 전에 다음 실행을 먼저 남긴다. GAS가 하드킬돼 finally가 생략돼도
  // cosmetic 작업만 재시도되며 등록 데이터/등록 큐는 이미 완료 상태다.
  ensurePendingScheduleFormatTrigger_(300000);
  var formatted = false;
  try {
    formatScheduleSheet();
    formatted = true;
  } finally {
    // 실행 중 새 등록이 서식을 다시 dirty로 만들었다면 그 최신 요청은 지우지 않는다.
    if (formatted && props.getProperty("_pendingScheduleFormat") === claimedMarker) {
      props.deleteProperty("_pendingScheduleFormat");
    }
    if (props.getProperty("_pendingScheduleFormat")) ensurePendingScheduleFormatTrigger_(300000);
  }
}

function formatScheduleSheet(schedSheet) {
  if (!schedSheet) {
    schedSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName("스케줄상세");
  }
  if (!schedSheet) return;

  const lastRow = schedSheet.getLastRow();
  if (lastRow < 2) return;

  const lastCol = schedSheet.getLastColumn() || 13;
  const rowCount = lastRow - 1;
  const data = schedSheet.getRange(2, 2, rowCount, 3).getValues(); // B:D = 거래ID, 세트명, 장비명

  var setGroupKeys = {};
  for (var s = 0; s < data.length; s++) {
    var sTradeId = String(data[s][0] || "").trim();
    var sSetName = String(data[s][1] || "").trim();
    var sEquipName = String(data[s][2] || "").trim();
    if (sTradeId && sSetName && sEquipName && sSetName !== sEquipName) {
      setGroupKeys[makeScheduleSetKey_(sTradeId, sSetName)] = true;
    }
  }

  var rowBackgrounds = [];
  var itemBackgrounds = [];
  var itemFontWeights = [];
  var itemFontColors = [];
  var colorToggle = 0;
  var prevID = null;

  // 전체 배경 초기화 + 테두리 초기화
  var fullRange = schedSheet.getRange(2, 1, rowCount, lastCol);
  fullRange.setBorder(null, null, null, null, null, null);

  for (var i = 0; i < data.length; i++) {
    var curID = String(data[i][0] || "").trim();

    if (curID !== prevID && prevID !== null) {
      colorToggle = 1 - colorToggle;
    }

    var rowColor = colorToggle === 0 ? SCHEDULE_TRADE_COLOR_A : SCHEDULE_TRADE_COLOR_B;
    rowBackgrounds.push(Array(lastCol).fill(rowColor));

    var setName = String(data[i][1] || "").trim();
    var equipName = String(data[i][2] || "").trim();
    var isSetComponent = !!(curID && setName && equipName && setName !== equipName);
    var isSetHeader = !!(curID && equipName && (
      (setName && setName === equipName && setGroupKeys[makeScheduleSetKey_(curID, setName)]) ||
      (!setName && setGroupKeys[makeScheduleSetKey_(curID, equipName)])
    ));

    if (isSetHeader) {
      itemBackgrounds.push([SCHEDULE_SET_HEADER_COLOR, SCHEDULE_SET_HEADER_COLOR]);
      itemFontWeights.push(["bold", "bold"]);
      itemFontColors.push([SCHEDULE_SET_FONT_COLOR, SCHEDULE_SET_FONT_COLOR]);
    } else if (isSetComponent) {
      itemBackgrounds.push([SCHEDULE_SET_COMPONENT_COLOR, SCHEDULE_SET_COMPONENT_COLOR]);
      itemFontWeights.push(["normal", "normal"]);
      itemFontColors.push([SCHEDULE_SET_FONT_COLOR, SCHEDULE_DEFAULT_FONT_COLOR]);
    } else {
      itemBackgrounds.push([rowColor, rowColor]);
      itemFontWeights.push(["normal", "normal"]);
      itemFontColors.push([SCHEDULE_DEFAULT_FONT_COLOR, SCHEDULE_DEFAULT_FONT_COLOR]);
    }

    prevID = curID;
  }

  fullRange.setBackgrounds(rowBackgrounds);
  schedSheet.getRange(2, 3, rowCount, 2).setBackgrounds(itemBackgrounds);
  schedSheet.getRange(2, 3, rowCount, 2).setFontWeights(itemFontWeights);
  schedSheet.getRange(2, 3, rowCount, 2).setFontColors(itemFontColors);

  // 거래 경계선: 경계마다 setBorder 1회(거래 수만큼 왕복, 시트가 클수록 등록이 느려짐)
  // 대신 RangeList로 모아 1회 호출. 실패 시에만 기존 행별 방식으로 폴백.
  var boundaryA1s = [];
  for (var b = 1; b < data.length; b++) {
    var prevTrade = String(data[b - 1][0] || "").trim();
    var nextTrade = String(data[b][0] || "").trim();
    if (nextTrade !== prevTrade) {
      boundaryA1s.push("A" + (b + 1) + ":" + columnLetter_(lastCol) + (b + 1));
    }
  }
  if (boundaryA1s.length) {
    try {
      schedSheet.getRangeList(boundaryA1s)
        .setBorder(null, null, true, null, null, null, "#999999", SpreadsheetApp.BorderStyle.SOLID);
    } catch (rangeListErr) {
      for (var f = 0; f < boundaryA1s.length; f++) {
        schedSheet.getRange(boundaryA1s[f])
          .setBorder(null, null, true, null, null, null, "#999999", SpreadsheetApp.BorderStyle.SOLID);
      }
    }
  }
}

function columnLetter_(col) {
  var letter = "";
  while (col > 0) {
    var rem = (col - 1) % 26;
    letter = String.fromCharCode(65 + rem) + letter;
    col = Math.floor((col - 1) / 26);
  }
  return letter;
}

function inspectScheduleDetailVisualState() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedSheet = ss.getSheetByName("스케줄상세");
  if (!schedSheet) return { error: "스케줄상세 시트 없음" };

  formatScheduleSheet(schedSheet);
  SpreadsheetApp.flush();

  var lastRow = schedSheet.getLastRow();
  if (lastRow < 2) {
    return {
      ok: true,
      sheet: "스케줄상세",
      lastRow: lastRow,
      message: "데이터 행 없음"
    };
  }

  var rowCount = lastRow - 1;
  var data = schedSheet.getRange(2, 2, rowCount, 3).getValues(); // B:D
  var backgrounds = schedSheet.getRange(2, 3, rowCount, 2).getBackgrounds();
  var fontColors = schedSheet.getRange(2, 3, rowCount, 2).getFontColors();
  var setGroupKeys = {};

  for (var s = 0; s < data.length; s++) {
    var sTradeId = String(data[s][0] || "").trim();
    var sSetName = String(data[s][1] || "").trim();
    var sEquipName = String(data[s][2] || "").trim();
    if (sTradeId && sSetName && sEquipName && sSetName !== sEquipName) {
      setGroupKeys[makeScheduleSetKey_(sTradeId, sSetName)] = true;
    }
  }

  var expected = {
    headerBg: SCHEDULE_SET_HEADER_COLOR,
    componentBg: SCHEDULE_SET_COMPONENT_COLOR,
    setFont: SCHEDULE_SET_FONT_COLOR
  };
  var counts = {
    setHeaderRows: 0,
    setComponentRows: 0,
    standaloneRows: 0,
    expectedHeaderBgRows: 0,
    expectedComponentBgRows: 0,
    oldGreenRows: 0,
    yellowRows: 0,
    otherSetColorRows: 0
  };
  var examples = [];

  function normColor_(value) {
    return String(value || "").toUpperCase();
  }
  function isOldGreenOrYellow_(cBg, dBg) {
    var joined = [cBg, dBg].join("|");
    return /#D9EAD3|#EAF4E4|#274E13/.test(joined) ? "oldGreen" :
      /#FFF2CC|#FFEB9C/.test(joined) ? "yellow" : "";
  }

  for (var i = 0; i < data.length; i++) {
    var curID = String(data[i][0] || "").trim();
    var setName = String(data[i][1] || "").trim();
    var equipName = String(data[i][2] || "").trim();
    var isSetComponent = !!(curID && setName && equipName && setName !== equipName);
    var isSetHeader = !!(curID && equipName && (
      (setName && setName === equipName && setGroupKeys[makeScheduleSetKey_(curID, setName)]) ||
      (!setName && setGroupKeys[makeScheduleSetKey_(curID, equipName)])
    ));
    var cBg = normColor_(backgrounds[i][0]);
    var dBg = normColor_(backgrounds[i][1]);
    var cFont = normColor_(fontColors[i][0]);
    var dFont = normColor_(fontColors[i][1]);
    var issue = isOldGreenOrYellow_(cBg, dBg);

    if (isSetHeader) {
      counts.setHeaderRows++;
      if (cBg === expected.headerBg && dBg === expected.headerBg) counts.expectedHeaderBgRows++;
      else counts.otherSetColorRows++;
    } else if (isSetComponent) {
      counts.setComponentRows++;
      if (cBg === expected.componentBg && dBg === expected.componentBg) counts.expectedComponentBgRows++;
      else counts.otherSetColorRows++;
    } else {
      counts.standaloneRows++;
    }

    if (issue === "oldGreen") counts.oldGreenRows++;
    if (issue === "yellow") counts.yellowRows++;

    if ((isSetHeader || isSetComponent || issue) && examples.length < 12) {
      examples.push({
        row: i + 2,
        type: isSetHeader ? "setHeader" : isSetComponent ? "setComponent" : "otherHighlighted",
        tradeId: curID,
        setName: setName,
        equipName: equipName,
        cBg: cBg,
        dBg: dBg,
        cFont: cFont,
        dFont: dFont
      });
    }
  }

  return {
    ok: true,
    spreadsheetId: ss.getId(),
    spreadsheetName: ss.getName(),
    sheet: schedSheet.getName(),
    lastRow: lastRow,
    expected: expected,
    counts: counts,
    examples: examples
  };
}


function fixScheduleHeaders() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const sheet = ss.getSheetByName("스케줄상세");
  if (!sheet) { return; }
  var newHeaders = ["스케줄ID", "거래ID", "세트명", "장비명", "수량", "반출일", "반출시간", "반납일", "반납시간", "상태", "비고", "단가", "예약자명"];
  sheet.getRange(1, 1, 1, 12).setValues([newHeaders]);
  sheet.getRange(1, 1, 1, 12).setFontWeight("bold");
  sheet.setFrozenRows(1);
  refreshEquipmentList();
  SpreadsheetApp.getUi().alert("✅ 수정 완료!\n\n1. 스케줄상세 헤더 업데이트 (12열)\n2. 확인요청 F열 드롭다운 갱신\n\n⚠️ AppSheet에서 스케줄상세 Regenerate schema도 해주세요.");
}


// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
// 1회성 셋업/디버깅 함수 정리됨:
// setupScriptProperties, diagGosuURL, diagGosuWrite,
// migratePriceToSetMaster, syncTemplateHiddenSheet,
// fillScheduleNames, dedup252vsExisting, debugSetMasterFrom252,
// cleanSetMasterFrom252, setupAutoClear, setupCustomerDB
// ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━



/**
 * 진단: 현재 대기 중인 계약서 재생성 큐 + 마지막 편집부터 경과시간 반환.
 */
function listPendingContractRegens() {
  var props = villageScriptProperties_().getProperties();
  var now = Date.now();
  var items = [];
  for (var key in props) {
    if (!key.startsWith('contractEditTS_')) continue;
    var id = key.substring('contractEditTS_'.length);
    var ts = Number(props[key]);
    items.push({ 거래ID: id, 편집경과초: Math.round((now - ts) / 1000) });
  }
  return { pending: items.length, items: items };
}

/**
 * 현재 등록된 모든 트리거 목록 반환 (디버깅용)
 */
function listAllTriggers() {
  var triggers = ScriptApp.getProjectTriggers();
  var result = triggers.map(function(t) {
    return {
      handler: t.getHandlerFunction(),
      eventType: t.getEventType().toString(),
      triggerSource: t.getTriggerSource().toString()
    };
  });
  Logger.log(JSON.stringify(result, null, 2));
  return result;
}
function clearValidation() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("확인요청");
  sheet.getRange(2, 1, 300, 18).clearDataValidations();
  refreshEquipmentList();
}

function getContractStatusOptions_() {
  return ["예약", "반출", "취소", "반납완료"];
}

function getContractStatusValidationRule_() {
  return SpreadsheetApp.newDataValidation()
    .requireValueInList(getContractStatusOptions_(), true)
    .setAllowInvalid(false)
    .build();
}

function isContractStatusValidationRule_(rule) {
  if (!rule) return false;
  if (rule.getCriteriaType() !== SpreadsheetApp.DataValidationCriteria.VALUE_IN_LIST) return false;

  var criteriaValues = rule.getCriteriaValues();
  var actual = (criteriaValues && criteriaValues[0]) || [];
  var expected = getContractStatusOptions_();
  if (actual.length !== expected.length) return false;

  for (var i = 0; i < expected.length; i++) {
    if (String(actual[i]) !== expected[i]) return false;
  }
  return true;
}

function applyContractStatusValidation_(sheet, rowCount) {
  rowCount = Number(rowCount) || 0;
  if (!sheet || rowCount < 1) return { appliedRows: 0, range: "" };

  var range = sheet.getRange(2, 10, rowCount, 1); // J열 계약상태
  range.setDataValidation(getContractStatusValidationRule_());
  return {
    appliedRows: rowCount,
    range: range.getA1Notation(),
    options: getContractStatusOptions_()
  };
}

function inspectContractStatusValidation_(sheet, rowCount, sampleLimit) {
  rowCount = Number(rowCount) || 0;
  sampleLimit = Number(sampleLimit) || 20;
  var result = {
    totalRows: rowCount,
    ok: 0,
    missing: 0,
    invalid: 0,
    sampleIssues: []
  };
  if (!sheet || rowCount < 1) return result;

  var range = sheet.getRange(2, 10, rowCount, 1); // J열 계약상태
  var validations = range.getDataValidations();
  var values = range.getDisplayValues();

  for (var i = 0; i < rowCount; i++) {
    var rule = validations[i] && validations[i][0];
    var valid = isContractStatusValidationRule_(rule);
    if (valid) {
      result.ok++;
      continue;
    }

    var issue = rule ? "invalid" : "missing";
    if (rule) result.invalid++;
    else result.missing++;

    if (result.sampleIssues.length < sampleLimit) {
      result.sampleIssues.push({
        row: i + 2,
        issue: issue,
        value: values[i] && values[i][0] ? values[i][0] : ""
      });
    }
  }

  return result;
}

function inspectContractStatusValidation() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("계약마스터");
  if (!sheet) return { error: "계약마스터 시트 없음" };

  var rowCount = Math.max(sheet.getMaxRows() - 1, 0);
  var result = inspectContractStatusValidation_(sheet, rowCount, 20);
  result.sheet = "계약마스터";
  result.column = "J";
  result.options = getContractStatusOptions_();
  return result;
}

function restoreContractStatusDropdown() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("계약마스터");
  if (!sheet) return { error: "계약마스터 시트 없음" };

  var rowCount = Math.max(sheet.getMaxRows() - 1, 0);
  var before = inspectContractStatusValidation_(sheet, rowCount, 20);
  var applied = applyContractStatusValidation_(sheet, rowCount);
  var after = inspectContractStatusValidation_(sheet, rowCount, 20);

  return {
    success: after.missing === 0 && after.invalid === 0,
    sheet: "계약마스터",
    column: "J",
    applied: applied,
    before: before,
    after: after
  };
}

/**
 * 계약마스터 시트 가독성 포맷팅
 * - E,F 반출일/시간: 연파랑
 * - G,H 반납일/시간: 연녹색
 * - I 회차: 연노랑
 * - J 계약상태: 기본 파랑, 조건부서식으로 "취소"→빨강+취소선, "완료/반납완료"→회색+취소선
 * - A,B,C,D,K 기타 정보: 흐린 회색 톤 (글자도 흐리게)
 * - E~J 굵게
 */
function formatContractSheet() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("계약마스터");
  if (!sheet) return "계약마스터 시트 없음";

  var lastRow = sheet.getLastRow();
  if (lastRow < 2) return "데이터 없음";
  var lastCol = 11;
  var maxRow = sheet.getMaxRows();
  var fullRows = maxRow - 1;   // 시트 전체(헤더 제외) — 신규 행도 자동으로 서식 받음

  var COLOR_OUT       = "#DAE8FC"; // 반출
  var COLOR_IN        = "#D5E8D4"; // 반납
  var COLOR_SEQ       = "#FFF2CC"; // 회차
  var COLOR_STAT_DEF  = "#BDD7EE"; // 계약상태 기본

  // 1) 전체 데이터 영역 초기화 (A~K 전부 기본값으로)
  var dataRange = sheet.getRange(2, 1, fullRows, lastCol);
  dataRange.setBackground(null);
  dataRange.setFontColor(null);
  dataRange.setFontWeight(null);
  dataRange.setFontStyle(null);

  // 2) 주요 열 그룹 배경 (E~J 전체 행 — 빈 행 포함, 신규 등록 시 자동 적용)
  sheet.getRange(2, 5, fullRows, 2).setBackground(COLOR_OUT);      // E,F 반출
  sheet.getRange(2, 7, fullRows, 2).setBackground(COLOR_IN);       // G,H 반납
  sheet.getRange(2, 9, fullRows, 1).setBackground(COLOR_SEQ);      // I 회차
  sheet.getRange(2, 10, fullRows, 1).setBackground(COLOR_STAT_DEF);// J 계약상태 기본

  // 3) E~J 굵게 (전체 행)
  sheet.getRange(2, 5, fullRows, 6).setFontWeight("bold");

  // 4) J 계약상태 드롭다운. 서식 복구가 데이터 유효성까지 함께 보존해야 한다.
  applyContractStatusValidation_(sheet, fullRows);

  // 5) 조건부 서식: 계약상태 기준 행 전체 — 시트 최대 행까지 적용해 신규 행도 자동 커버
  var ruleRange = sheet.getRange(2, 1, fullRows, lastCol);
  var existing = sheet.getConditionalFormatRules().filter(function(r) {
    // 기존 계약마스터 2b 규칙 제거 (A2:K 범위 규칙만)
    var ranges = r.getRanges();
    if (!ranges || ranges.length === 0) return true;
    var a1 = ranges[0].getA1Notation();
    return !/^A2:K\d+$/.test(a1);
  });

  existing.push(
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=$J2="취소"')
      .setBackground("#FFC7CE")
      .setFontColor("#9C0006")
      .setStrikethrough(true)
      .setRanges([ruleRange])
      .build()
  );
  existing.push(
    SpreadsheetApp.newConditionalFormatRule()
      .whenFormulaSatisfied('=OR($J2="완료",$J2="반납완료")')
      .setBackground("#E7E6E6")
      .setFontColor("#7F7F7F")
      .setStrikethrough(true)
      .setRanges([ruleRange])
      .build()
  );

  sheet.setConditionalFormatRules(existing);

  // 6) 헤더 고정
  sheet.setFrozenRows(1);

  return "✅ 시트 전체(" + fullRows + "행) 서식 및 계약상태 드롭다운 적용 완료";
}

// ===================================================================
// addEquipmentToRequest: 기존 reqID에 장비만 추가 (기존 행 건드리지 않음)
// ===================================================================
function addEquipmentToRequest(argsStr) {
  var args = typeof argsStr === 'string' ? JSON.parse(argsStr) : argsStr;
  var reqID = args.reqID;
  var equipList = args['\uC7A5\uBE44']; // 장비

  if (!reqID || !equipList || equipList.length === 0) {
    return {success: false, error: "reqID\uC640 \uC7A5\uBE44 \uBAA9\uB85D \uD544\uC218"};
  }

  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName("\uD655\uC778\uC694\uCCAD"); // 확인요청
  var lastRow = sheet.getLastRow();

  if (lastRow < 2) return {success: false, error: "\uC2DC\uD2B8\uAC00 \uBE44\uC5B4\uC788\uC74C"};

  // 기존 reqID에서 날짜/시간 정보 가져오기 (displayValues로 시간 1899 방지)
  var data = sheet.getRange(2, 1, lastRow - 1, 5).getValues();
  var displayData = sheet.getRange(2, 1, lastRow - 1, 5).getDisplayValues();
  var outDate, outTime, inDate, inTime;

  for (var i = 0; i < data.length; i++) {
    if (String(data[i][0]).trim() === reqID && data[i][1]) {
      outDate = data[i][1];
      outTime = displayData[i][2];
      inDate = data[i][3];
      inTime = displayData[i][4];
      break;
    }
  }

  if (!outDate) return {success: false, error: "reqID\uB97C \uCC3E\uC744 \uC218 \uC5C6\uC74C: " + reqID};

  var results = [];
  var startTime = new Date();

  for (var e = 0; e < equipList.length; e++) {
    var newRow = sheet.getLastRow() + 1;
    sheet.getRange(newRow, 1).setValue(reqID);
    sheet.getRange(newRow, 2).setValue(outDate);
    sheet.getRange(newRow, 3).setValue(outTime);
    sheet.getRange(newRow, 4).setValue(inDate);
    sheet.getRange(newRow, 5).setValue(inTime);
    sheet.getRange(newRow, 6).setValue(equipList[e]['\uC774\uB984']); // 이름
    sheet.getRange(newRow, 7).setValue(equipList[e]['\uC218\uB7C9'] || 1); // 수량
    sheet.getRange(newRow, 8).setValue("\uD655\uC778"); // 확인
    SpreadsheetApp.flush();

    // processAdditionalRow_로 가용확인 (기존 행 건드리지 않음)
    processAdditionalRow_(sheet, newRow, reqID);
    SpreadsheetApp.flush();

    var result = String(sheet.getRange(newRow, 9).getValue());
    var detail = String(sheet.getRange(newRow, 10).getValue());
    results.push({
      "\uC7A5\uBE44\uBA85": equipList[e]['\uC774\uB984'],
      "\uC218\uB7C9": String(equipList[e]['\uC218\uB7C9'] || 1),
      "\uACB0\uACFC": result,
      "\uC0C1\uC138": detail
    });
  }

  var elapsed = new Date() - startTime;
  return {
    success: true,
    "function": "addEquipmentToRequest",
    reqID: reqID,
    addedCount: equipList.length,
    results: results,
    executionTime: elapsed + "ms"
  };
}

/**
 * 디버그: 선택한 확인요청 행이 속한 reqID의 모든 행을 한번에 추적.
 * 헤더 + 모든 구성품 각각에 대해 schedSheet 매칭 결과를 출력.
 */
function debugCheckAvailForSelected() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  if (sheet.getName() !== "확인요청") {
    SpreadsheetApp.getUi().alert("확인요청 시트에서 행을 선택한 후 실행하세요.");
    return;
  }
  var row = sheet.getActiveCell().getRow();
  if (row < 2) {
    SpreadsheetApp.getUi().alert("데이터 행을 선택하세요.");
    return;
  }

  var lastRowReq = sheet.getLastRow();
  var allReqVals = sheet.getRange(2, 1, lastRowReq - 1, 7).getValues();
  var allReqDisp = sheet.getRange(2, 1, lastRowReq - 1, 7).getDisplayValues();
  var triggerReqID = String(allReqVals[row - 2][0] || '').trim();

  var lines = [];
  lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━');
  lines.push('선택 행=' + row + ' / triggerReqID=' + triggerReqID);

  if (!triggerReqID) { lines.push('⚠️ 요청ID 없음'); showLog_(lines); return; }

  // 같은 reqID의 첫 행에서 날짜/시간 가져오기
  var 반출일=null, 반출시간=null, 반납일=null, 반납시간=null;
  for (var i = 0; i < allReqVals.length; i++) {
    if (String(allReqVals[i][0]).trim() === triggerReqID && allReqVals[i][1]) {
      반출일 = allReqVals[i][1];
      반출시간 = allReqDisp[i][2];
      반납일 = allReqVals[i][3];
      반납시간 = allReqDisp[i][4];
      break;
    }
  }

  var reqStartDT = parseDT(반출일, 반출시간);
  var reqEndDT = parseDT(반납일, 반납시간);
  lines.push('기간: KST ' +
    (reqStartDT ? Utilities.formatDate(reqStartDT,'Asia/Seoul','M/d HH:mm') : 'NULL') + ' ~ ' +
    (reqEndDT ? Utilities.formatDate(reqEndDT,'Asia/Seoul','M/d HH:mm') : 'NULL'));

  if (!reqStartDT || !reqEndDT) { lines.push('⚠️ 파싱 실패'); showLog_(lines); return; }

  var schedSheet = ss.getSheetByName('스케줄상세');
  if (!schedSheet) { lines.push('스케줄상세 시트 없음'); showLog_(lines); return; }
  var lastRow = schedSheet.getLastRow();
  lines.push('스케줄상세 lastRow=' + lastRow);

  var rawData = schedSheet.getRange(2, 1, lastRow - 1, 11).getValues();

  // 거래마스터 매핑
  var contractSheet = ss.getSheetByName('계약마스터');
  var contractMap = {};
  if (contractSheet && contractSheet.getLastRow() >= 2) {
    var contracts = contractSheet.getRange(2, 1, contractSheet.getLastRow() - 1, 4).getValues();
    contracts.forEach(function(c) { contractMap[c[0]] = c[1] || ''; });
  }

  // 같은 reqID의 모든 행 (장비명) 수집
  var targetEquips = [];
  for (var i = 0; i < allReqVals.length; i++) {
    if (String(allReqVals[i][0]).trim() !== triggerReqID) continue;
    var eq = String(allReqVals[i][5] || '').trim();
    if (!eq) continue;
    targetEquips.push({ row: i + 2, 장비명: eq, 수량: allReqVals[i][6] || 1 });
  }
  lines.push('확인요청 같은 reqID 행 수=' + targetEquips.length);

  // 각 장비명에 대해 schedSheet 매칭
  targetEquips.forEach(function(t) {
    lines.push('');
    lines.push('▶▶ 검사: row=' + t.row + ' 장비명=' + JSON.stringify(t.장비명) + ' (len=' + t.장비명.length + ') 수량=' + t.수량);
    var matched = 0, overlapped = 0, nullParsed = 0, lostByStatus = 0;
    var concurrentSum = 0;  // OVERLAP된 행들의 qty 합
    for (var i = 0; i < rawData.length; i++) {
      var r = rawData[i];
      var equip = String(r[3] || '');
      if (equip !== t.장비명) continue;
      matched++;
      var status = r[9];
      if (status === '반납완료' || status === '취소') {
        lostByStatus++;
        lines.push('  [status제외] row=' + (i+2) + ' tid=' + r[1] + ' status=' + JSON.stringify(status));
        continue;
      }
      var startDT = parseDT(r[5], r[6]);
      var endDT = parseDT(r[7], r[8]);
      if (!startDT || !endDT) {
        nullParsed++;
        lines.push('  [parseDT실패] row=' + (i+2) + ' tid=' + r[1] + ' / 반출일=' + JSON.stringify(r[5]) + ' isDate=' + (r[5] instanceof Date) + ' / 반출시간=' + JSON.stringify(r[6]));
        continue;
      }
      var overlap = startDT < reqEndDT && endDT > reqStartDT;
      if (overlap) {
        overlapped++;
        concurrentSum += (r[4] || 1);
        lines.push('  [OVERLAP ✓] row=' + (i+2) + ' tid=' + r[1] + ' name=' + (contractMap[r[1]] || '?') +
          ' qty=' + r[4] +
          ' / 반출일raw=' + JSON.stringify(r[5]) + ' isDate=' + (r[5] instanceof Date) +
          ' / KST ' + Utilities.formatDate(startDT,'Asia/Seoul','M/d HH:mm') + ' ~ ' + Utilities.formatDate(endDT,'Asia/Seoul','M/d HH:mm'));
      }
    }
    lines.push('  요약: 매칭=' + matched + ' / OVERLAP=' + overlapped + ' (qty합=' + concurrentSum + ') / parseDT실패=' + nullParsed + ' / status제외=' + lostByStatus);
  });

  showLog_(lines);
}

/**
 * 강제 재실행: 선택 행의 reqID에 대해 가용확인을 강제로 다시 돌리고
 * 모든 행의 I열/J열 결과를 출력. processByReqID와 동일한 코드 경로.
 * 단, "이미 결과 있으면 스킵" 우회 위해 I/J열을 먼저 비우고 실행.
 */
function forceRerunCheckAvailForSelected() {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getActiveSheet();
  if (sheet.getName() !== "확인요청") {
    SpreadsheetApp.getUi().alert("확인요청 시트에서 행을 선택한 후 실행하세요.");
    return;
  }
  var row = sheet.getActiveCell().getRow();
  if (row < 2) { SpreadsheetApp.getUi().alert("데이터 행을 선택하세요."); return; }

  var lastRowReq = sheet.getLastRow();
  var allReqVals = sheet.getRange(2, 1, lastRowReq - 1, 17).getValues();
  var triggerReqID = String(allReqVals[row - 2][0] || '').trim();
  if (!triggerReqID) { SpreadsheetApp.getUi().alert("요청ID 없는 행입니다."); return; }

  var lines = [];
  lines.push('━━━━━━━━━━━━━━━━━━━━━━━━━━');
  lines.push('강제 재실행: triggerReqID=' + triggerReqID);

  // I/J열 비우기 (스킵 로직 우회) — 단, 첫 행(세트 헤더)은 "세트" 유지
  var triggerRowAbs = row;
  var sameReqRows = [];
  for (var i = 0; i < allReqVals.length; i++) {
    if (String(allReqVals[i][0]).trim() === triggerReqID) sameReqRows.push(i + 2);
  }
  lines.push('같은 reqID 행 수=' + sameReqRows.length);
  sameReqRows.forEach(function(r) {
    sheet.getRange(r, 9, 1, 2).clearContent();
  });
  SpreadsheetApp.flush();
  lines.push('I/J열 비움 완료. processByReqID 호출…');

  // 진짜 가용확인 함수 호출 (락 포함)
  processByReqID(sheet, triggerRowAbs);
  SpreadsheetApp.flush();
  lines.push('processByReqID 완료. 결과 읽는 중…');
  lines.push('');

  // 결과 출력
  var newLastRow = sheet.getLastRow();
  var newAllVals = sheet.getRange(2, 1, newLastRow - 1, 18).getValues();
  for (var i = 0; i < newAllVals.length; i++) {
    if (String(newAllVals[i][0]).trim() !== triggerReqID) continue;
    var r = i + 2;
    var equip = String(newAllVals[i][5] || '');
    var qty = newAllVals[i][6];
    var iCol = String(newAllVals[i][8] || '').replace(/\n/g, ' ⏎ ');
    var jCol = String(newAllVals[i][9] || '').replace(/\n/g, ' ⏎ ');
    lines.push('row=' + r + ' / 장비명=' + JSON.stringify(equip) + ' / qty=' + qty);
    lines.push('  I열(결과) = ' + JSON.stringify(iCol));
    lines.push('  J열(상세) = ' + JSON.stringify(jCol));
  }

  showLog_(lines);
}

function showLog_(lines) {
  var html = '<pre style="font-family:Menlo,Monaco,monospace;font-size:11px;white-space:pre-wrap;">' +
    lines.join('\n').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') +
    '</pre>';
  var out = HtmlService.createHtmlOutput(html).setWidth(1100).setHeight(700);
  SpreadsheetApp.getUi().showModalDialog(out, '🐞 가용확인 디버그 결과');
  Logger.log(lines.join('\n'));
}

/**
 * 스케줄상세 상태 변경
 * @param {number} rowIndex - 대표 행 번호
 * @param {string} newStatus - 새 상태 (대기/반출중/반납완료/취소)
 * @param {string} [rowIndices] - 같은 세트 전체 행 JSON
 */

/** 스케줄상세 행 번호들의 거래ID(B열)를 Supabase 동기화 대상으로 마킹 (스크립트 쓰기 경로용) */
function supaMarkScheduleRowsDirty_(sheet, rows) {
  try {
    var seen = {};
    (rows || []).forEach(function(r) {
      var ri = Number(r);
      if (ri < 2) return;
      var tid = sheet.getRange(ri, 2).getValue();
      if (tid && !seen[tid]) { seen[tid] = true; supaMarkTradeDirty_(tid); }
    });
  } catch (e) {}
}

function updateScheduleStatus(rowIndex, newStatus, rowIndices, expectedTradeId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('스케줄상세');
  if (!sheet) return { success: false, message: '스케줄상세 시트 없음' };

  var validStatuses = ['대기', '반출중', '반납완료', '취소'];
  if (validStatuses.indexOf(newStatus) < 0) {
    return { success: false, message: '유효하지 않은 상태: ' + newStatus };
  }

  var rows = [];
  if (rowIndices) {
    try { rows = JSON.parse(rowIndices); } catch(e) { rows = [rowIndex]; }
  } else {
    rows = [rowIndex];
  }

  rows = rows.map(Number).filter(function(r) { return r >= 2; });
  if (!rows.length) return { success: false, message: '변경할 스케줄 행 없음' };

  var lock = LockService.getScriptLock();
  var lockAcquired = false;
  var statusProjectionQueued = false;
  try {
    lock.waitLock(10000);
    lockAcquired = true;

    // 화면이 캡처한 행 번호가 등록/합침/삭제로 밀렸으면 다른 거래를 덮어쓴다.
    // 쓰기 전에 각 행의 거래ID(B열)를 재검증한다.
    expectedTradeId = String(expectedTradeId || '').trim();
    if (expectedTradeId) {
      for (var vi = 0; vi < rows.length; vi++) {
        var actualTid = String(sheet.getRange(rows[vi], 2).getDisplayValue() || '').trim();
        if (actualTid !== expectedTradeId) {
          return {
            success: false,
            error: '화면 정보가 오래되어 행이 어긋났습니다 (' + rows[vi] + '행: ' + (actualTid || '빈 행') + '). 새로고침 후 다시 시도하세요.',
            code: 'STALE_ROWS'
          };
        }
      }
    }

    // 취소 경계를 넘는 변경은 화면 검색에서 행이 사라지기 전에 기존 증거와 완료 상태를
    // 같은 잠금 안에서 무효화한다. 실패하면 상태 자체를 바꾸지 않는다.
    var changedByTrade = {};
    var guardedTrades = {};
    rows.forEach(function(ri) {
      var values = sheet.getRange(ri, 1, 1, 10).getDisplayValues()[0];
      var scheduleId = String(values[0] || '').trim();
      var tradeId = String(values[1] || '').trim();
      var oldStatus = String(values[9] || '').trim();
      if (tradeId && !guardedTrades[tradeId]) {
        var scheduleStatusLeaseBlock = dashboardTradeMutationLeaseError_(
          villageScriptProperties_(), tradeId, 'scheduleStatus', ''
        );
        if (scheduleStatusLeaseBlock) throw new Error(scheduleStatusLeaseBlock.error);
        guardedTrades[tradeId] = true;
      }
      if (!tradeId || (oldStatus !== '취소' && newStatus !== '취소')) return;
      if (!changedByTrade[tradeId]) changedByTrade[tradeId] = [];
      if (scheduleId && changedByTrade[tradeId].indexOf(scheduleId) < 0) changedByTrade[tradeId].push(scheduleId);
    });
    Object.keys(changedByTrade).forEach(function(tradeId) {
      var invalidated = invalidateDashboardReturnInspectionForTrade_(
        tradeId, changedByTrade[tradeId], '스케줄상세 취소 상태 변경'
      );
      if (invalidated && invalidated.error) throw new Error(invalidated.error);
      statusProjectionQueued = statusProjectionQueued || !!(invalidated && invalidated.projectionPending);
    });

    rows.forEach(function(ri) {
      sheet.getRange(ri, 10).setValue(newStatus);  // J열 = 10번째 = 상태
    });

    supaMarkScheduleRowsDirty_(sheet, rows); // 스크립트 쓰기 — Supabase 동기화 표시
    try { invalidateDashboardCache(); } catch (e) {}
    try { invalidateTimelineCache(); } catch (e2) {}
    return { success: true, message: rows.length + '행 상태 변경 완료', newStatus: newStatus };
  } catch (err) {
    return { success: false, error: err.message, message: '상태 변경 실패: ' + err.message };
  } finally {
    if (lockAcquired) try { lock.releaseLock(); } catch (releaseErr) {}
    if (statusProjectionQueued) ensureDashboardStructureProjectionTrigger_();
  }
}

/**
 * 과거 호환용 stub. 클라이언트에 Claude API 키를 반환하면 안 된다.
 */
function getClaudeApiKey() {
  return { error: "disabled: use aiParse endpoint" };
}

/**
 * Claude API를 사용하여 예약 문의 텍스트/이미지를 파싱
 * @param {string} text - 파싱할 텍스트 (optional)
 * @param {string} imageBase64 - base64 이미지 (optional)
 * @param {string} imageMediaType - image/png, image/jpeg 등 (optional)
 * @returns {object} 파싱된 예약 정보
 */
function parseWithClaude(text, imageBase64, imageMediaType) {
  // API 키는 GAS Script Properties에 저장 (코드에 하드코딩 금지)
  // 설정: GAS 편집기 → 프로젝트 설정 → 스크립트 속성 → ANTHROPIC_API_KEY
  var apiKey = villageScriptProperties_().getProperty("ANTHROPIC_API_KEY");
  if (!apiKey) return { error: "ANTHROPIC_API_KEY가 스크립트 속성에 설정되지 않았습니다" };

  var systemPrompt = "너는 카메라 렌탈샵 '빌리지'의 예약 문의 파서야. 카카오톡 메시지나 채팅 캡쳐 이미지를 받아서 예약 정보를 JSON으로 추출해.\n\n반드시 아래 JSON 형식으로만 응답해 (다른 텍스트 없이):\n{\n  \"예약자명\": \"이름 또는 빈 문자열\",\n  \"연락처\": \"010-XXXX-XXXX 형식 또는 빈 문자열\",\n  \"반출일\": \"YYYY-MM-DD 또는 빈 문자열\",\n  \"반출시간\": \"HH:MM 또는 빈 문자열 (기본 10:00)\",\n  \"반납일\": \"YYYY-MM-DD 또는 빈 문자열\",\n  \"반납시간\": \"HH:MM 또는 빈 문자열 (기본 18:00)\",\n  \"할인유형\": \"일반|학생|개인사업자/프리랜서 또는 빈 문자열\",\n  \"장비\": [{\"이름\": \"정확한 장비명\", \"수량\": 1}],\n  \"비고\": \"추가 메모\"\n}\n\n장비명 변환 규칙:\n- FX3, fx3 → 소니 FX3 (풀세트/바디세트/바디 구분은 고객 표현 그대로)\n- A7S3, a7s III → 소니 A7S3\n- 코모도, komodo → 레드 코모도\n- 부라노, burano → 부라노\n- A7M4 → 소니 A7M4\n- 70-200 GM2 → 소니 GM 70-200mm II\n- 24-70 GM2 → 소니 GM 24-70mm II\n- 600X → 어퓨쳐 600X\n- V마운트 배터리 → V마운트 배터리\n- C대, 시대 → C스탠드\n- 장비명은 최대한 정확하게, 모호하면 원문 그대로\n\n할인유형:\n- 학생/대학/졸작/과제 → \"학생\"\n- 프리랜서/사업자/크리에이터 → \"개인사업자/프리랜서\"\n- 고객이 일반 할인을 명시한 경우에만 → \"일반\"\n- 할인 언급이 없으면 반드시 \"\"\n\n날짜:\n- 상대 날짜(내일, 모레 등)는 오늘 기준으로 계산. 오늘: " + Utilities.formatDate(new Date(), "Asia/Seoul", "yyyy-MM-dd") + "\n- 시간 미언급 시: 반출 10:00, 반납 18:00\n\n이미지인 경우 채팅 내용을 읽어서 동일하게 파싱해.";

  var messages = [];
  var content = [];

  if (imageBase64 && imageMediaType) {
    content.push({
      type: "image",
      source: {
        type: "base64",
        media_type: imageMediaType,
        data: imageBase64
      }
    });
  }

  if (text) {
    content.push({
      type: "text",
      text: text
    });
  } else if (!imageBase64) {
    return { error: "텍스트 또는 이미지가 필요합니다" };
  }

  if (content.length === 0) {
    return { error: "파싱할 내용이 없습니다" };
  }

  messages.push({ role: "user", content: content });

  var payload = {
    model: "claude-sonnet-4-20250514",
    max_tokens: 1024,
    system: systemPrompt,
    messages: messages
  };

  try {
    var response = UrlFetchApp.fetch("https://api.anthropic.com/v1/messages", {
      method: "post",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01"
      },
      payload: JSON.stringify(payload),
      muteHttpExceptions: true
    });

    var result = JSON.parse(response.getContentText());

    if (result.error) {
      return { error: "Claude API 오류: " + (result.error.message || JSON.stringify(result.error)) };
    }

    var textContent = "";
    if (result.content && result.content.length > 0) {
      textContent = result.content[0].text || "";
    }

    // JSON 파싱 시도
    try {
      // JSON 블록 추출 (마크다운 코드블록 안에 있을 수 있음)
      var jsonMatch = textContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        var parsed = JSON.parse(jsonMatch[0]);
        return { success: true, parsed: parsed };
      }
      return { error: "JSON 파싱 실패", raw: textContent };
    } catch (jsonErr) {
      return { error: "JSON 파싱 실패: " + jsonErr.message, raw: textContent };
    }
  } catch (fetchErr) {
    return { error: "API 호출 실패: " + fetchErr.message };
  }
}
function normalizeRegisteredTradeCorrection_(args) {
  args = args || {};
  var allowed = { tradeId: true, operationId: true, sourceRequestId: true, expectedPeriod: true, dateChange: true, remove: true, add: true, staffApproval: true, priceChanges: true, roundsChange: true };
  Object.keys(args).forEach(function(key) {
    if (!allowed[key]) throw new Error('지원하지 않거나 금지된 등록거래 보정 필드: ' + key);
  });
  var tradeId = String(args.tradeId || '').trim();
  var operationId = String(args.operationId || '').trim();
  var sourceRequestId = args.sourceRequestId === undefined
    ? null
    : String(args.sourceRequestId || '').trim().toUpperCase();
  if (!/^\d{6}-\d{3,}$/.test(tradeId)) throw new Error('tradeId는 YYMMDD-NNN 형식이어야 합니다');
  // Internal stage ids append ':add' or ':remove'; keep the longest derived id
  // within normalizeDashboardMutationId_'s 120-character boundary.
  if (operationId.length < 8 || operationId.length > 113 || !/^[A-Za-z0-9_.:-]+$/.test(operationId)) {
    throw new Error('operationId 형식이 올바르지 않습니다');
  }
  if (sourceRequestId !== null && !/^RQ-\d{6}-\d{3}$/.test(sourceRequestId)) {
    throw new Error('sourceRequestId는 RQ-YYMMDD-NNN 형식이어야 합니다');
  }

  function validDate_(value, label) {
    var text = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(label + '는 yyyy-MM-dd 형식이어야 합니다');
    var parts = text.split('-').map(Number);
    var probe = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    if (Utilities.formatDate(probe, 'UTC', 'yyyy-MM-dd') !== text) throw new Error(label + '가 실제 달력에 없는 날짜입니다');
    return text;
  }

  function validTime_(value, label) {
    var text = String(value || '').trim();
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new Error(label + '은 HH:mm 형식이어야 합니다');
    return text;
  }

  var expectedPeriod = null;
  if (args.expectedPeriod !== undefined) {
    if (!args.expectedPeriod || typeof args.expectedPeriod !== 'object' || Array.isArray(args.expectedPeriod)) {
      throw new Error('expectedPeriod은 객체여야 합니다');
    }
    var expectedPeriodAllowed = { startDate: true, startTime: true, endDate: true, endTime: true };
    Object.keys(args.expectedPeriod).forEach(function(key) {
      if (!expectedPeriodAllowed[key]) throw new Error('지원하지 않는 expectedPeriod 필드: ' + key);
    });
    expectedPeriod = {
      startDate: validDate_(args.expectedPeriod.startDate, 'expectedPeriod.startDate'),
      startTime: validTime_(args.expectedPeriod.startTime, 'expectedPeriod.startTime'),
      endDate: validDate_(args.expectedPeriod.endDate, 'expectedPeriod.endDate'),
      endTime: validTime_(args.expectedPeriod.endTime, 'expectedPeriod.endTime')
    };
    if (Date.parse(expectedPeriod.endDate + 'T' + expectedPeriod.endTime + ':00Z')
        <= Date.parse(expectedPeriod.startDate + 'T' + expectedPeriod.startTime + ':00Z')) {
      throw new Error('expectedPeriod 종료 시각은 시작 시각보다 뒤여야 합니다');
    }
  }

  var dateChange = null;
  if (args.dateChange) {
    if (typeof args.dateChange !== 'object' || Array.isArray(args.dateChange)) throw new Error('dateChange는 객체여야 합니다');
    var dateAllowed = { newStartDate: true, newEndDate: true, startTime: true, endTime: true, allowConflicts: true };
    Object.keys(args.dateChange).forEach(function(key) {
      if (!dateAllowed[key]) throw new Error('지원하지 않는 dateChange 필드: ' + key);
    });
    var hasStartTime = args.dateChange.startTime !== undefined;
    var hasEndTime = args.dateChange.endTime !== undefined;
    if (hasStartTime !== hasEndTime) throw new Error('startTime과 endTime은 함께 지정해야 합니다');
    dateChange = {
      newStartDate: validDate_(args.dateChange.newStartDate, 'newStartDate'),
      newEndDate: validDate_(args.dateChange.newEndDate, 'newEndDate'),
      allowConflicts: args.dateChange.allowConflicts === true
    };
    if (hasStartTime) {
      dateChange.startTime = validTime_(args.dateChange.startTime, 'startTime');
      dateChange.endTime = validTime_(args.dateChange.endTime, 'endTime');
    }
  }

  if (args.remove !== undefined && !Array.isArray(args.remove)) throw new Error('remove는 배열이어야 합니다');
  var remove = Array.isArray(args.remove) ? args.remove : [];
  if (remove.length > 100) throw new Error('remove는 최대 100개입니다');
  var removeSeen = {};
  remove = remove.map(function(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('remove 항목은 객체여야 합니다');
    Object.keys(entry).forEach(function(key) {
      if (key !== 'scheduleId' && key !== 'expectedName' && key !== 'expectedQty') throw new Error('지원하지 않는 remove 필드: ' + key);
    });
    var scheduleId = String(entry && entry.scheduleId || '').trim();
    var expectedName = String(entry && entry.expectedName || '').trim();
    if (!/^\d{6}-\d{3}-\d+$/.test(scheduleId) || scheduleId.indexOf(tradeId + '-') !== 0) {
      throw new Error('remove scheduleId가 거래ID와 일치하지 않습니다');
    }
    if (!expectedName || expectedName.length > 160) throw new Error('remove expectedName 필수');
    if (removeSeen[scheduleId]) throw new Error('remove scheduleId 중복: ' + scheduleId);
    removeSeen[scheduleId] = true;
    var normalizedRemoval = { scheduleId: scheduleId, expectedName: expectedName };
    if (entry.expectedQty !== undefined) {
      if (typeof entry.expectedQty !== 'number' || !Number.isInteger(entry.expectedQty) || entry.expectedQty < 1 || entry.expectedQty > 99) {
        throw new Error('remove expectedQty는 1~99 정수여야 합니다');
      }
      normalizedRemoval.expectedQty = entry.expectedQty;
    }
    return normalizedRemoval;
  });

  if (args.add !== undefined && !Array.isArray(args.add)) throw new Error('add는 배열이어야 합니다');
  var add = (Array.isArray(args.add) ? args.add : []).map(function(entry) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) throw new Error('add 항목은 객체여야 합니다');
    var addAllowed = {
      name: true, qty: true, expectedCatalogUnitPrice: true, unitPrice: true,
      pricingBasis: true, selectedComponents: true
    };
    Object.keys(entry).forEach(function(key) {
      if (!addAllowed[key]) throw new Error('지원하지 않는 add 필드: ' + key);
    });
    var name = String(entry.name || '').trim();
    if (!name || name.length > 160) throw new Error('add 장비명 형식이 올바르지 않습니다');
    if (typeof entry.qty !== 'number' || !Number.isInteger(entry.qty) || entry.qty < 1 || entry.qty > 99) {
      throw new Error('add qty는 1~99 정수여야 합니다');
    }
    var normalizedAdd = { name: name, qty: entry.qty };
    var customFields = ['expectedCatalogUnitPrice', 'unitPrice', 'pricingBasis', 'selectedComponents'];
    var hasCustomField = customFields.some(function(field) {
      return Object.prototype.hasOwnProperty.call(entry, field);
    });
    if (!hasCustomField) return normalizedAdd;
    if (!customFields.every(function(field) { return Object.prototype.hasOwnProperty.call(entry, field); })) {
      throw new Error('맞춤 세트 필드는 모두 함께 지정해야 합니다');
    }
    if (!Number.isSafeInteger(entry.expectedCatalogUnitPrice) || entry.expectedCatalogUnitPrice < 0 ||
        !Number.isSafeInteger(entry.unitPrice) || entry.unitPrice < 0 ||
        entry.pricingBasis !== 'daily_unit_price' || !Array.isArray(entry.selectedComponents) ||
        !entry.selectedComponents.length || entry.selectedComponents.length > 40) {
      throw new Error('맞춤 세트 구성·단가 형식이 올바르지 않습니다');
    }
    var selectedSeen = {};
    normalizedAdd.expectedCatalogUnitPrice = entry.expectedCatalogUnitPrice;
    normalizedAdd.unitPrice = entry.unitPrice;
    normalizedAdd.pricingBasis = entry.pricingBasis;
    normalizedAdd.selectedComponents = entry.selectedComponents.map(function(component) {
      if (!component || typeof component !== 'object' || Array.isArray(component) ||
          Object.keys(component).some(function(key) { return key !== 'name' && key !== 'qty'; })) {
        throw new Error('맞춤 세트 구성품 형식이 올바르지 않습니다');
      }
      var componentName = String(component.name || '').trim();
      if (!componentName || componentName.length > 160 || selectedSeen[componentName] ||
          !Number.isSafeInteger(component.qty) || component.qty < 1 || component.qty > 99) {
        throw new Error('맞춤 세트 구성품 이름·수량이 올바르지 않습니다');
      }
      selectedSeen[componentName] = true;
      return { name: componentName, qty: component.qty };
    });
    return normalizedAdd;
  });
  if (add.length > 100) throw new Error('add는 최대 100개입니다');
  var priceChanges = normalizeRegisteredTradePriceChanges_(args.priceChanges, tradeId);
  var roundsChange = null;
  if (args.roundsChange !== undefined) {
    if (!args.roundsChange || typeof args.roundsChange !== 'object' || Array.isArray(args.roundsChange) ||
        Object.keys(args.roundsChange).some(function(key) { return key !== 'expectedRounds' && key !== 'rounds'; }) ||
        Object.keys(args.roundsChange).length !== 2 ||
        !isApprovedBillingRounds_(args.roundsChange.expectedRounds) || !isApprovedBillingRounds_(args.roundsChange.rounds)) {
      throw new Error('roundsChange expectedRounds/rounds는 각각 1~99 사이 0.5 단위 숫자여야 합니다');
    }
    if (args.roundsChange.expectedRounds === args.roundsChange.rounds) throw new Error('roundsChange는 실제 회차 변경이어야 합니다');
    roundsChange = { expectedRounds: args.roundsChange.expectedRounds, rounds: args.roundsChange.rounds };
  }
  if (!dateChange && !remove.length && !add.length && !priceChanges.length && !roundsChange) throw new Error('날짜·제거·추가·단가·회차 중 하나 이상이 필요합니다');
  if (sourceRequestId && !remove.length && !add.length) {
    throw new Error('sourceRequestId는 장비 추가·삭제·교체 변경에만 사용할 수 있습니다');
  }
  var staffApproval = null;
  if (args.staffApproval !== undefined) {
    var approval = args.staffApproval;
    var approvalFields = { source: true, sourceMessageId: true, conversationRevision: true, customerRequest: true, staffConfirmation: true };
    var slackSource = approval && approval.source === 'slack_staff_confirmed';
    if (!approval || typeof approval !== 'object' || Array.isArray(approval) ||
        Object.keys(approval).some(function(key) { return !approvalFields[key]; }) ||
        (approval.source !== 'kakao_staff_confirmed' && !slackSource) ||
        !Number.isSafeInteger(approval.conversationRevision) || approval.conversationRevision < 1 ||
        typeof approval.customerRequest !== 'string' || !approval.customerRequest.trim() || approval.customerRequest.length > 2000 ||
        typeof approval.staffConfirmation !== 'string' || !approval.staffConfirmation.trim() || approval.staffConfirmation.length > 2000 ||
        (slackSource && (typeof approval.sourceMessageId !== 'string' || !/^\d{10}\.\d{6}$/.test(approval.sourceMessageId)))) {
      throw new Error('staffApproval에 정확한 카카오 직원 승인 근거가 필요합니다');
    }
    if (!expectedPeriod) throw new Error('staffApproval requires expectedPeriod');
    if (remove.some(function(entry) { return entry.expectedQty === undefined; })) {
      throw new Error('staffApproval requires exact removal expectedQty');
    }
    staffApproval = {
      source: approval.source, conversationRevision: approval.conversationRevision,
      customerRequest: approval.customerRequest.trim(), staffConfirmation: approval.staffConfirmation.trim()
    };
    if (slackSource) staffApproval.sourceMessageId = approval.sourceMessageId;
  }
  if (priceChanges.length && (!staffApproval || !expectedPeriod || dateChange || remove.length || add.length || sourceRequestId)) {
    throw new Error('priceChanges requires staffApproval and expectedPeriod, and must be price-only');
  }
  if (roundsChange && (expectedPeriod || dateChange || remove.length || add.length || staffApproval || priceChanges.length || sourceRequestId)) {
    throw new Error('roundsChange는 다른 변경·승인·기간과 혼합할 수 없는 rounds-only 요청이어야 합니다');
  }
  var hasCustomSetAdd = add.some(function(entry) { return Array.isArray(entry.selectedComponents); });
  if (hasCustomSetAdd && (!staffApproval || !expectedPeriod)) {
    throw new Error('맞춤 세트 구성·단가는 정확한 직원 승인과 기존 기간 기준선이 필요합니다');
  }
  var normalized = {
    tradeId: tradeId,
    operationId: operationId,
    sourceRequestId: sourceRequestId,
    staffApproval: staffApproval,
    expectedPeriod: expectedPeriod,
    dateChange: dateChange,
    remove: remove,
    add: add
  };
  if (priceChanges.length) normalized.priceChanges = priceChanges;
  if (roundsChange) normalized.roundsChange = roundsChange;
  return normalized;
}

// Only the validated atomic correction may pass this in-process capability.
var REGISTERED_STAFF_DEMAND_TOKEN_ = {};

function _registeredTradeSourceRequestPlan_(correction) {
  var sourceRows = correction.add.length ? correction.add.map(function(row) {
    return { name: row.name, qty: row.qty };
  }) : correction.remove.map(function(row) {
    return { name: row.expectedName, qty: row.expectedQty || 1 };
  });
  if (!sourceRows.length) throw new Error('sourceRequestId 장비 변경 plan이 비어 있습니다');
  return sourceRows;
}

// The source RQ may describe the approved baseline or desired period. Resolve the
// same customer against the contract's actual phase; the original RQ fingerprint
// must still survive unchanged before it can be finalized.
function _registeredTradeSourceRequestMatchPeriod_(group, correction, afterMutation) {
  var source = [group.startDate, group.startTime, group.endDate, group.endTime];
  if (!correction.dateChange) return source;
  var baseline = correction.expectedPeriod;
  if (!baseline) throw new Error('sourceRequestId 복합 변경에는 expectedPeriod 기준선이 필요합니다');
  var expected = [baseline.startDate, baseline.startTime, baseline.endDate, baseline.endTime];
  var desired = [correction.dateChange.newStartDate, correction.dateChange.startTime || baseline.startTime,
    correction.dateChange.newEndDate, correction.dateChange.endTime || baseline.endTime];
  var sourceKey = JSON.stringify(source);
  if (sourceKey !== JSON.stringify(expected) && sourceKey !== JSON.stringify(desired)) {
    throw new Error('sourceRequestId 기간이 승인된 변경 전/후 기간과 정확히 일치하지 않습니다');
  }
  return afterMutation ? desired : expected;
}

function _registeredTradeSourceRequestFingerprint_(group) {
  return JSON.stringify({
    requestId: String(group.reqID || '').trim().toUpperCase(),
    rows: (group.rows || []).slice(),
    name: String(group.name || '').trim(),
    phone: _confirmRequestPhoneKey_(group.phone),
    period: [group.startDate, group.startTime, group.endDate, group.endTime],
    equipment: _confirmRequestEquipListSignature_(group.topLevelEquipItems)
  });
}

/**
 * 등록 변경의 source RQ를 첫 ScriptLock 안에서 exact 거래/기간/장비 delta로 검증한다.
 * 유사 고객, 유사 기간, 다른 RQ를 추측해서 연결하지 않는다.
 */
function _resolveRegisteredTradeSourceRequest_(ss, correction, options) {
  options = options || {};
  if (!correction.sourceRequestId) return null;
  var sheet = ss.getSheetByName('확인요청');
  if (!sheet) throw new Error('sourceRequestId 확인요청 시트를 찾을 수 없습니다');
  var groups = _buildConfirmRequestGroups_(sheet).filter(function(group) {
    return String(group.reqID || '').trim().toUpperCase() === correction.sourceRequestId;
  });
  if (groups.length !== 1) {
    throw new Error('sourceRequestId 확인요청을 정확히 1건 찾을 수 없습니다: ' + correction.sourceRequestId);
  }
  var group = groups[0];
  if (!_isMutableConfirmRequestGroup_(group)) {
    var recoveryStatus = '등록완료(기존거래 보강)';
    var exactlyFinalized = options.allowExactFinalized === true &&
      group.rows.length > 0 &&
      group.registerActions.length === group.rows.length &&
      group.statuses.length === group.rows.length &&
      group.tradeIds.length === group.rows.length &&
      group.registerActions.every(function(value) { return value === '등록'; }) &&
      group.statuses.every(function(value) { return value === recoveryStatus; }) &&
      group.tradeIds.every(function(value) { return value === correction.tradeId; });
    if (!exactlyFinalized) {
      throw new Error('sourceRequestId 확인요청은 이미 처리 중이거나 종결되었습니다: ' + correction.sourceRequestId);
    }
  }
  var matchPeriod = _registeredTradeSourceRequestMatchPeriod_(group, correction, options.afterMutation === true);
  var linkedTradeId = _findRegisteredTradeForConfirmRequest_(ss, {
    예약자명: group.name,
    연락처: group.phone,
    반출일: matchPeriod[0],
    반출시간: matchPeriod[1],
    반납일: matchPeriod[2],
    반납시간: matchPeriod[3]
  });
  if (linkedTradeId !== correction.tradeId) {
    throw new Error('sourceRequestId의 고객/기간이 대상 등록거래와 정확히 일치하지 않습니다');
  }
  var sourcePlan = _registeredTradeSourceRequestPlan_(correction);
  if (!_confirmRequestEquipListEquivalent_(group.topLevelEquipItems, sourcePlan)) {
    throw new Error('sourceRequestId 장비 plan이 등록 변경 delta와 정확히 일치하지 않습니다');
  }
  return {
    requestId: correction.sourceRequestId,
    sheet: sheet,
    fingerprint: _registeredTradeSourceRequestFingerprint_(group),
    rowCount: group.rows.length,
    alreadyFinalized: !_isMutableConfirmRequestGroup_(group)
  };
}

/**
 * 계약서 재생성과 최종 스케줄 readback 뒤, 두 번째 ScriptLock 안에서 source RQ를 종결한다.
 * 첫 preflight 이후 RQ가 조금이라도 바뀌면 쓰지 않고 partial/human-review로 남긴다.
 */
function _finalizeRegisteredTradeSourceRequest_(ss, correction, sourceFence) {
  var current = _resolveRegisteredTradeSourceRequest_(ss, correction, { afterMutation: true });
  if (!current || current.requestId !== sourceFence.requestId ||
      current.fingerprint !== sourceFence.fingerprint || current.rowCount !== sourceFence.rowCount) {
    throw new Error('sourceRequestId 확인요청이 preflight 이후 변경되었습니다');
  }
  var sheet = current.sheet;
  var lastRow = sheet.getLastRow();
  var allData = lastRow >= 2 ? sheet.getRange(2, 1, lastRow - 1, 18).getValues() : [];
  var statusLabel = '등록완료(기존거래 보강)';
  markRequestRegistered_(sheet, allData, current.requestId, correction.tradeId, statusLabel);
  SpreadsheetApp.flush();
  var finalized = _buildConfirmRequestGroups_(sheet).filter(function(group) {
    return String(group.reqID || '').trim().toUpperCase() === current.requestId;
  });
  if (finalized.length !== 1 || finalized[0].rows.length !== current.rowCount ||
      finalized[0].registerActions.length !== current.rowCount ||
      finalized[0].statuses.length !== current.rowCount ||
      finalized[0].tradeIds.length !== current.rowCount ||
      finalized[0].registerActions.some(function(value) { return value !== '등록'; }) ||
      finalized[0].statuses.some(function(value) { return value !== statusLabel; }) ||
      finalized[0].tradeIds.some(function(value) { return value !== correction.tradeId; })) {
    throw new Error('sourceRequestId 확인요청 종결 readback이 일치하지 않습니다');
  }
  return {
    requestId: current.requestId,
    tradeId: correction.tradeId,
    status: statusLabel,
    rowCount: current.rowCount
  };
}

function _normalizeRegisteredTradeSourceRequestRecovery_(args) {
  args = args || {};
  var allowed = {
    tradeId: true, sourceRequestId: true, expectedPeriod: true,
    expectedSourcePlan: true, expectedTopLevelQuantities: true
  };
  Object.keys(args).forEach(function(key) {
    if (!allowed[key]) throw new Error('지원하지 않거나 금지된 source RQ 복구 필드: ' + key);
  });
  var sourceRequestId = String(args.sourceRequestId || '').trim().toUpperCase();
  var correction = normalizeRegisteredTradeCorrection_({
    tradeId: args.tradeId,
    operationId: 'source-rq-recovery:' + sourceRequestId,
    sourceRequestId: sourceRequestId,
    expectedPeriod: args.expectedPeriod,
    remove: [],
    add: args.expectedSourcePlan
  });
  var rawQuantities = args.expectedTopLevelQuantities;
  if (!rawQuantities || typeof rawQuantities !== 'object' || Array.isArray(rawQuantities)) {
    throw new Error('expectedTopLevelQuantities는 정확한 최상위 품목 수량 객체여야 합니다');
  }
  var names = Object.keys(rawQuantities);
  if (!names.length || names.length > 200) {
    throw new Error('expectedTopLevelQuantities는 1~200개 품목이어야 합니다');
  }
  var expectedTopLevelQuantities = {};
  names.forEach(function(rawName) {
    var name = String(rawName || '').trim();
    var qty = rawQuantities[rawName];
    if (!name || name.length > 160 || name !== rawName) {
      throw new Error('expectedTopLevelQuantities 장비명이 정확하지 않습니다');
    }
    if (typeof qty !== 'number' || !Number.isInteger(qty) || qty < 1 || qty > 999) {
      throw new Error('expectedTopLevelQuantities 수량은 1~999 정수여야 합니다: ' + name);
    }
    expectedTopLevelQuantities[name] = qty;
  });
  return { correction: correction, expectedTopLevelQuantities: expectedTopLevelQuantities };
}

function _registeredTradeTopLevelQuantitySignature_(quantities) {
  return Object.keys(quantities || {}).filter(function(name) {
    return Number(quantities[name]) > 0;
  }).sort().map(function(name) {
    return name + '=' + Number(quantities[name]);
  }).join('|');
}

/**
 * 스케줄 변경은 이미 성공했지만 source RQ 종결 영수증만 유실된 경우의 운영 복구 경계.
 * 현재 등록거래 전체 수량/기간과 exact RQ plan을 한 ScriptLock 안에서 재검증하며,
 * 스케줄·계약서·고객 메시지는 절대 재실행하지 않는다.
 */
function finalizeRegisteredTradeSourceRequestRecovery(args) {
  var normalized = _normalizeRegisteredTradeSourceRequestRecovery_(args);
  var correction = normalized.correction;
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(1500)) {
    return {
      success: false, code: 'BUSY', retryable: false,
      error: '다른 변경 작업이 진행 중입니다. 자동 재시도하지 말고 현재 상태를 다시 확인하세요.',
      customerNotificationSent: false
    };
  }
  try {
    var current = readRegisteredTradeCorrectionState_(correction.tradeId, false);
    var expected = correction.expectedPeriod;
    var periodKey = [expected.startDate, expected.startTime, expected.endDate, expected.endTime].join('|');
    if (current.contract.startDate !== expected.startDate ||
        current.contract.startTime !== expected.startTime ||
        current.contract.endDate !== expected.endDate ||
        current.contract.endTime !== expected.endTime ||
        current.schedule.periods.length !== 1 || current.schedule.periods[0] !== periodKey) {
      throw new Error('source RQ 복구 baseline period mismatch');
    }
    var actualQuantities = current.schedule.topLevelQuantities || {};
    if (_registeredTradeTopLevelQuantitySignature_(actualQuantities) !==
        _registeredTradeTopLevelQuantitySignature_(normalized.expectedTopLevelQuantities)) {
      throw new Error('source RQ 복구 최상위 품목 수량 readback 불일치');
    }
    correction.add.forEach(function(entry) {
      if (Number(actualQuantities[entry.name]) < entry.qty) {
        throw new Error('source RQ 장비가 현재 등록거래에 반영되지 않았습니다: ' + entry.name);
      }
    });
    var sourceFence = _resolveRegisteredTradeSourceRequest_(
      SpreadsheetApp.getActiveSpreadsheet(), correction, { allowExactFinalized: true }
    );
    var requestFinalization = sourceFence.alreadyFinalized
      ? {
        requestId: sourceFence.requestId, tradeId: correction.tradeId,
        status: '등록완료(기존거래 보강)', rowCount: sourceFence.rowCount
      }
      : _finalizeRegisteredTradeSourceRequest_(
        SpreadsheetApp.getActiveSpreadsheet(), correction, sourceFence
      );
    if (typeof invalidateConfirmListCache_ === 'function') invalidateConfirmListCache_();
    return {
      success: true,
      status: 'SOURCE_REQUEST_FINALIZED',
      tradeId: correction.tradeId,
      requestFinalization: requestFinalization,
      alreadyFinalized: sourceFence.alreadyFinalized === true,
      recoveredWithoutScheduleReplay: true,
      customerNotificationSent: false
    };
  } finally {
    lock.releaseLock();
  }
}

// JSON/HTTP 입력으로는 위조할 수 없는 동일 런타임 객체 capability다. 반납완료 거래의
// 과거 문서 정정은 correctRegisteredTrade가 durable taken_qty를 검증한 뒤에만 이 객체를
// 내부 추가/삭제 함수에 전달한다.
var REGISTERED_HISTORICAL_CORRECTION_TOKEN_ = {};

function registeredTradeCorrectionDate_(raw, display) {
  if (raw instanceof Date) return Utilities.formatDate(raw, 'Asia/Seoul', 'yyyy-MM-dd');
  var match = String(display || raw || '').trim().match(/(\d{4})[^\d]+(\d{1,2})[^\d]+(\d{1,2})/);
  return match ? match[1] + '-' + ('0' + match[2]).slice(-2) + '-' + ('0' + match[3]).slice(-2) : '';
}

function registeredTradeCorrectionTime_(raw, display) {
  var match = String(display || '').trim().match(/(\d{1,2}):(\d{2})/);
  if (match) return ('0' + match[1]).slice(-2) + ':' + match[2];
  if (raw instanceof Date) return Utilities.formatDate(raw, 'Asia/Seoul', 'HH:mm');
  match = String(raw || '').match(/(\d{1,2}):(\d{2})/);
  return match ? ('0' + match[1]).slice(-2) + ':' + match[2] : '';
}

function readRegisteredTradeCorrectionState_(tradeId, includeLedger, allowEmptySchedule) {
  includeLedger = includeLedger !== false;
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var contractSheet = ss.getSheetByName('계약마스터');
  var scheduleSheet = ss.getSheetByName('스케줄상세');
  if (!contractSheet || !scheduleSheet) throw new Error('계약마스터/스케줄상세 중 일부가 없습니다');

  var contractLast = contractSheet.getLastRow();
  var contractRaw = contractLast >= 2 ? contractSheet.getRange(2, 1, contractLast - 1, 12).getValues() : [];
  var contractDisplay = contractLast >= 2 ? contractSheet.getRange(2, 1, contractLast - 1, 12).getDisplayValues() : [];
  var contractMatches = [];
  for (var ci = 0; ci < contractRaw.length; ci++) {
    if (String(contractRaw[ci][0] || '').trim() === tradeId) contractMatches.push(ci);
  }
  if (contractMatches.length !== 1) throw new Error('계약마스터 거래ID가 정확히 1행이 아닙니다: ' + tradeId);
  var cidx = contractMatches[0];
  var contract = {
    startDate: registeredTradeCorrectionDate_(contractRaw[cidx][4], contractDisplay[cidx][4]),
    startTime: registeredTradeCorrectionTime_(contractRaw[cidx][5], contractDisplay[cidx][5]),
    endDate: registeredTradeCorrectionDate_(contractRaw[cidx][6], contractDisplay[cidx][6]),
    endTime: registeredTradeCorrectionTime_(contractRaw[cidx][7], contractDisplay[cidx][7]),
    rounds: Number(contractRaw[cidx][8] || contractDisplay[cidx][8] || 0),
    status: String(contractDisplay[cidx][9] || contractRaw[cidx][9] || '').trim(),
    discountType: _normalizeDiscountTypeOrBlank_(contractDisplay[cidx][10] || contractRaw[cidx][10])
  };
  var billingNote = String(contractRaw[cidx][11] || '');
  if (billingNote.indexOf('[승인회차') !== -1) {
    contract.billingRounds = readApprovedBillingRounds_(billingNote, contractRaw[cidx][8], contract);
  }

  var scheduleLast = scheduleSheet.getLastRow();
  var scheduleRaw = scheduleLast >= 2 ? scheduleSheet.getRange(2, 1, scheduleLast - 1, 13).getValues() : [];
  var scheduleDisplay = scheduleLast >= 2 ? scheduleSheet.getRange(2, 1, scheduleLast - 1, 13).getDisplayValues() : [];
  var rows = [];
  // Keep physical positions for the locked deletion plan. JSON serializes only array elements.
  rows.sheetRowNumbers = [];
  var periods = {};
  var topLevelQuantities = {};
  for (var si = 0; si < scheduleRaw.length; si++) {
    if (String(scheduleRaw[si][1] || '').trim() !== tradeId) continue;
    var setName = String(scheduleDisplay[si][2] || scheduleRaw[si][2] || '').trim();
    var name = String(scheduleDisplay[si][3] || scheduleRaw[si][3] || '').trim();
    var qty = Number(scheduleRaw[si][4] || scheduleDisplay[si][4] || 1) || 1;
    var isComponent = !!setName && setName !== name;
    var scheduleId = String(scheduleDisplay[si][0] || scheduleRaw[si][0] || '').trim();
    rows.sheetRowNumbers.push(si + 2);
    rows.push({
      scheduleId: scheduleId,
      setName: setName,
      name: name,
      qty: qty,
      unitPrice: Number(scheduleRaw[si][11] || scheduleDisplay[si][11] || 0) || 0,
      isComponent: isComponent
    });
    if (hasPendingSchedulePrice_(scheduleRaw[si])) rows[rows.length - 1].pricingPending = true;
    if (!isComponent) topLevelQuantities[name] = (topLevelQuantities[name] || 0) + qty;
    periods[[
      registeredTradeCorrectionDate_(scheduleRaw[si][5], scheduleDisplay[si][5]),
      registeredTradeCorrectionTime_(scheduleRaw[si][6], scheduleDisplay[si][6]),
      registeredTradeCorrectionDate_(scheduleRaw[si][7], scheduleDisplay[si][7]),
      registeredTradeCorrectionTime_(scheduleRaw[si][8], scheduleDisplay[si][8])
    ].join('|')] = true;
  }
  if (!rows.length && allowEmptySchedule !== true) throw new Error('스케줄상세에 거래ID가 없습니다: ' + tradeId);

  if (!includeLedger) {
    return {
      contract: contract,
      schedule: { rows: rows, periods: Object.keys(periods), topLevelQuantities: topLevelQuantities },
      ledger: null
    };
  }

  var ledgerUrl = villageScriptProperties_().getProperty('개고생2_URL');
  if (!ledgerUrl) throw new Error('개고생2_URL 속성이 없습니다');
  var ledgerSheet = SpreadsheetApp.openByUrl(ledgerUrl).getSheetByName('거래내역');
  if (!ledgerSheet || ledgerSheet.getLastRow() < 2) throw new Error('거래내역 원장을 찾을 수 없습니다');
  var ledgerRaw = ledgerSheet.getRange(2, 1, ledgerSheet.getLastRow() - 1, 9).getValues();
  var ledgerDisplay = ledgerSheet.getRange(2, 1, ledgerSheet.getLastRow() - 1, 9).getDisplayValues();
  var ledgerRows = 0;
  var ledgerDates = {};
  var ledgerLinks = {};
  var ledgerAmount = null;
  for (var li = 0; li < ledgerRaw.length; li++) {
    if (String(ledgerRaw[li][4] || '').trim() !== tradeId) continue;
    ledgerRows++;
    ledgerDates[registeredTradeCorrectionDate_(ledgerRaw[li][0], ledgerDisplay[li][0])] = true;
    ledgerLinks[String(ledgerRaw[li][2] || '').trim()] = true;
    ledgerAmount = Number.isSafeInteger(ledgerRaw[li][8]) && ledgerRaw[li][8] >= 0 ? ledgerRaw[li][8] : null;
  }
  var dateKeys = Object.keys(ledgerDates);
  var linkKeys = Object.keys(ledgerLinks);
  return {
    contract: contract,
    schedule: { rows: rows, periods: Object.keys(periods), topLevelQuantities: topLevelQuantities },
    ledger: {
      rows: ledgerRows,
      amount: ledgerRows === 1 ? ledgerAmount : null,
      startDate: dateKeys.length === 1 ? dateKeys[0] : '',
      dates: dateKeys,
      contractLink: linkKeys.length === 1 ? linkKeys[0] : '',
      links: linkKeys
    }
  };
}

function preflightRegisteredTradeRemoval_(state, removals) {
  if (!removals || !removals.length) return { success: true, scheduleIds: [], directRemovals: [] };
  var byId = {};
  var rows = state.schedule.rows || [];
  var removalData = rows.map(function(row) {
    var rowTradeId = String(row.scheduleId || '').split('-').slice(0, 2).join('-');
    return [row.scheduleId, rowTradeId, row.setName, row.name];
  });
  rows.forEach(function(row) {
    if (byId[row.scheduleId]) throw new Error('removal preflight: 중복 스케줄ID: ' + row.scheduleId);
    byId[row.scheduleId] = row;
  });
  var expanded = {};
  var coveredByHeader = {};
  (removals || []).forEach(function(removal) {
    var row = byId[removal.scheduleId];
    if (!row) throw new Error('removal preflight: 스케줄ID를 찾을 수 없습니다: ' + removal.scheduleId);
    if (row.name !== removal.expectedName) {
      throw new Error('removal preflight: 장비명이 일치하지 않습니다: ' + removal.scheduleId);
    }
    if (removal.expectedQty !== undefined && Number(row.qty) !== Number(removal.expectedQty)) {
      throw new Error('removal preflight: 수량이 일치하지 않습니다: ' + removal.scheduleId);
    }
    var tradeId = String(removal.scheduleId || '').split('-').slice(0, 2).join('-');
    var expandedRows = resolveDashboardRemovalRows_(removalData, tradeId, removal.scheduleId, '');
    expandedRows.forEach(function(rowNumber, offset) {
      if (rows.sheetRowNumbers && rows.sheetRowNumbers[rowNumber - 2] !== rows.sheetRowNumbers[expandedRows[0] - 2] + offset) {
        throw new Error('removal preflight: 다른 거래가 세트 구성행 사이에 있습니다: ' + removal.scheduleId);
      }
      var expandedRow = rows[rowNumber - 2];
      if (!expandedRow || !expandedRow.scheduleId) return;
      expanded[expandedRow.scheduleId] = true;
      if (!row.isComponent && expandedRow.isComponent) coveredByHeader[expandedRow.scheduleId] = true;
    });
  });
  return {
    success: true, scheduleIds: Object.keys(expanded),
    directRemovals: (removals || []).filter(function(removal) { return !coveredByHeader[removal.scheduleId]; })
  };
}

// A single same-quantity equipment_replace identifies one component slot. Mixed
// deltas have no pairing evidence and must keep the existing re-add rejection.
function planRegisteredTradeComponentReplacement_(baseline, correction) {
  if (!correction.staffApproval || correction.dateChange || correction.remove.length !== 1 || correction.add.length !== 1) return null;
  var expected = correction.remove[0], desired = correction.add[0];
  var rows = baseline.schedule.rows || [];
  var indices = [];
  rows.forEach(function(row, index) { if (row.scheduleId === expected.scheduleId) indices.push(index); });
  if (indices.length !== 1) return null;
  var index = indices[0], current = rows[index];
  if (!current.isComponent || current.name !== expected.expectedName || Number(current.qty) !== expected.expectedQty ||
      expected.expectedQty !== desired.qty || desired.name === current.name || desired.name === current.setName) return null;
  var parentIndex = index - 1;
  while (parentIndex >= 0 && rows[parentIndex].isComponent && rows[parentIndex].setName === current.setName) parentIndex--;
  var parent = rows[parentIndex];
  if (!parent || parent.isComponent || parent.name !== current.setName || parent.setName !== current.setName) return null;
  return { scheduleId: current.scheduleId, parentScheduleId: parent.scheduleId, setName: current.setName,
    expectedName: current.name, newName: desired.name, qty: current.qty, period: baseline.contract };
}

function preflightRegisteredTradeComponentReplacement_(tradeId, plan, token) {
  if (!plan || token !== REGISTERED_STAFF_DEMAND_TOKEN_) throw new Error('FORBIDDEN component replacement');
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('스케줄상세');
  var equipment = ss.getSheetByName('장비마스터');
  if (!sheet || !equipment) throw new Error('구성품 교체의 스케줄/장비마스터를 읽을 수 없습니다');
  var lastRow = sheet.getLastRow();
  var targets = findDashboardRowsByValue_(sheet, 1, lastRow, plan.scheduleId);
  var parents = findDashboardRowsByValue_(sheet, 1, lastRow, plan.parentScheduleId);
  if (targets.length !== 1 || parents.length !== 1 || parents[0] >= targets[0]) throw new Error('component baseline row/parent mismatch');
  var cells = sheet.getRange(targets[0], 1, 1, 13).getValues()[0];
  var parentCells = sheet.getRange(parents[0], 1, 1, 13).getValues()[0];
  if (String(cells[1]) !== tradeId || String(cells[2]) !== plan.setName || String(cells[3]) !== plan.expectedName ||
      Number(cells[4]) !== Number(plan.qty) || String(parentCells[1]) !== tradeId ||
      String(parentCells[2]) !== plan.setName || String(parentCells[3]) !== plan.setName) throw new Error('component baseline mismatch');
  var display = sheet.getRange(targets[0], 1, 1, 13).getDisplayValues()[0];
  var startDT = parseDT(display[5], display[6]), endDT = parseDT(display[7], display[8]);
  if (!startDT || !endDT || endDT <= startDT ||
      startDT.getTime() !== parseDT(plan.period.startDate, plan.period.startTime).getTime() ||
      endDT.getTime() !== parseDT(plan.period.endDate, plan.period.endTime).getTime()) throw new Error('component baseline period mismatch');
  var oldNote = String(cells[10] || '');
  if (typeof inventorySupplyAllocations_ === 'function') {
    var savedAllocations = inventorySupplyAllocations_({ equipment: plan.expectedName, qty: plan.qty, startDT: startDT, endDT: endDT, note: oldNote });
    if (savedAllocations.some(function(allocation) { return allocation.source === 'external'; })) {
      throw new Error('외부 조달 구성품 변경은 공급처 배정을 함께 확인해야 합니다');
    }
  }
  var physicalRows = findDashboardScheduleRowsForEquipments_(sheet, lastRow, [plan.newName]).filter(function(row) {
    return String(row[0] || '').trim() !== plan.scheduleId;
  });
  var availability = checkAvailabilityForAddCached_([{ name: plan.newName, qty: plan.qty }], startDT, endDT,
    buildDashboardEquipmentMeta_(equipment), buildDashboardScheduleData_(physicalRows, [plan.newName]));
  if ((availability.conflicts || []).some(function(issue) { return issue.code === 'INVALID_SUPPLY_ALLOCATION'; })) {
    throw new Error('구성품 교체 가용성 자료의 공급 배정이 올바르지 않습니다');
  }
  var warnings = (availability.warnings || []).concat((availability.conflicts || []).map(function(issue) {
    return Object.assign({}, issue, { kind: 'staff_approved_supply_issue' });
  }));
  // Remove only structured supply lines; preserve the user's note whitespace.
  var newNote = oldNote;
  if (typeof inventorySupplyNote_ === 'function') {
    newNote = oldNote.replace(/^\[(외부조달|상위대체)\][^\r\n]*(?:\r?\n|$)/gm, '');
    var supplyNote = inventorySupplyNote_('', { equipment: plan.newName, qty: plan.qty, startDT: startDT, endDT: endDT }, availability.allocations || []);
    if (supplyNote) newNote += (newNote && !/\n$/.test(newNote) ? '\n' : '') + supplyNote;
  }
  return Object.assign({}, plan, { row: targets[0], parentRow: parents[0], cells: cells, parentCells: parentCells,
    newNote: newNote, warnings: warnings });
}

function applyRegisteredTradeComponentReplacement_(tradeId, plan, token) {
  if (!plan || token !== REGISTERED_STAFF_DEMAND_TOKEN_) throw new Error('FORBIDDEN component replacement');
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('스케줄상세');
  var targets = findDashboardRowsByValue_(sheet, 1, sheet.getLastRow(), plan.scheduleId);
  var parents = findDashboardRowsByValue_(sheet, 1, sheet.getLastRow(), plan.parentScheduleId);
  if (targets.length !== 1 || parents.length !== 1 || targets[0] !== plan.row || parents[0] !== plan.parentRow ||
      JSON.stringify(sheet.getRange(plan.row, 1, 1, 13).getValues()[0]) !== JSON.stringify(plan.cells) ||
      JSON.stringify(sheet.getRange(plan.parentRow, 1, 1, 13).getValues()[0]) !== JSON.stringify(plan.parentCells)) {
    throw new Error('component baseline changed after preflight');
  }
  sheet.getRange(plan.row, 4).setValue(plan.newName);
  if (plan.newNote !== String(plan.cells[10] || '')) sheet.getRange(plan.row, 11).setValue(plan.newNote);
  var expectedCells = plan.cells.slice(); expectedCells[3] = plan.newName; expectedCells[10] = plan.newNote;
  if (JSON.stringify(sheet.getRange(plan.row, 1, 1, 13).getValues()[0]) !== JSON.stringify(expectedCells)) {
    throw new Error('component immediate readback mismatch');
  }
  scheduleDashboardStructureProjectionUnderLock_(tradeId, { syncStructure: true });
  try { invalidateDashboardCache(); } catch (cacheError) {}
  try { invalidateTimelineCache(); } catch (timelineError) {}
  return { success: true, scheduleId: plan.scheduleId, parentScheduleId: plan.parentScheduleId, warnings: plan.warnings };
}

function assertRegisteredTradeCorrectionStage_(stage, result) {
  if (!result || result.success !== true) {
    throw new Error(stage + ' 실패: ' + String(result && (result.error || result.message || result.code) || 'unknown'));
  }
  return result;
}

function verifyRegisteredTradeCorrectionState_(baseline, finalState, correction, regeneration, operationResults) {
  operationResults = operationResults || {};
  var componentProjection = operationResults.componentReplacement
    ? planRegisteredTradeComponentReplacement_(baseline, correction) : null;
  if (operationResults.componentReplacement && !componentProjection) throw new Error('component final readback has no exact plan');
  if (componentProjection) {
    var beforeRows = baseline.schedule.rows || [], afterRows = finalState.schedule.rows || [];
    if (beforeRows.length !== afterRows.length || baseline.contract.status !== finalState.contract.status) throw new Error('component final readback changed state');
    beforeRows.forEach(function(row, index) {
      var actual = afterRows[index];
      var expectedName = row.scheduleId === componentProjection.scheduleId ? componentProjection.newName : row.name;
      if (!actual || row.scheduleId !== actual.scheduleId || row.setName !== actual.setName || expectedName !== actual.name ||
          Number(row.qty) !== Number(actual.qty) || row.isComponent !== actual.isComponent) throw new Error('component final readback row mismatch');
    });
  }
  var dateChange = correction.dateChange;
  var expectedPeriod = dateChange ? {
    startDate: dateChange.newStartDate,
    startTime: dateChange.startTime || baseline.contract.startTime,
    endDate: dateChange.newEndDate,
    endTime: dateChange.endTime || baseline.contract.endTime
  } : {
    startDate: baseline.contract.startDate,
    startTime: baseline.contract.startTime,
    endDate: baseline.contract.endDate,
    endTime: baseline.contract.endTime
  };
  var periodKey = [expectedPeriod.startDate, expectedPeriod.startTime, expectedPeriod.endDate, expectedPeriod.endTime].join('|');
  if (finalState.contract.startDate !== expectedPeriod.startDate ||
      finalState.contract.startTime !== expectedPeriod.startTime ||
      finalState.contract.endDate !== expectedPeriod.endDate ||
      finalState.contract.endTime !== expectedPeriod.endTime ||
      finalState.schedule.periods.length !== 1 || finalState.schedule.periods[0] !== periodKey) {
    throw new Error('final readback 날짜/시간 불일치');
  }
  var expectedRounds = calcRentalDays(expectedPeriod.startDate, expectedPeriod.startTime, expectedPeriod.endDate, expectedPeriod.endTime);
  if (Number(finalState.contract.rounds) !== expectedRounds) throw new Error('final readback 회차 불일치');
  if (baseline.contract.status === '반납완료' && finalState.contract.status !== baseline.contract.status) {
    throw new Error('final readback 반납완료 상태가 변경되었습니다');
  }

  var expectedItems = {};
  Object.keys(baseline.schedule.topLevelQuantities || {}).forEach(function(name) {
    expectedItems[name] = Number(baseline.schedule.topLevelQuantities[name]) || 0;
  });
  var baselineById = {};
  (baseline.schedule.rows || []).forEach(function(row) { baselineById[row.scheduleId] = row; });
  correction.remove.forEach(function(removal) {
    var row = baselineById[removal.scheduleId];
    if (row && !row.isComponent) {
      expectedItems[row.name] = Math.max(0, (expectedItems[row.name] || 0) - (Number(row.qty) || 1));
      if (!expectedItems[row.name]) delete expectedItems[row.name];
    }
  });
  (componentProjection ? [] : correction.add).forEach(function(entry) {
    expectedItems[entry.name] = (expectedItems[entry.name] || 0) + entry.qty;
  });
  var actualItems = finalState.schedule.topLevelQuantities || {};
  var expectedNames = Object.keys(expectedItems).sort();
  var actualNames = Object.keys(actualItems).filter(function(name) { return Number(actualItems[name]) > 0; }).sort();
  if (JSON.stringify(expectedNames) !== JSON.stringify(actualNames)) throw new Error('final readback 최상위 품목 목록 불일치');
  expectedNames.forEach(function(name) {
    if (Number(actualItems[name]) !== Number(expectedItems[name])) throw new Error('final readback 품목 수량 불일치: ' + name);
  });

  operationResults = operationResults || {};
  if (!componentProjection && (operationResults.addPlan || operationResults.removalPlan || operationResults.add || operationResults.remove)) {
    function sortedTextList_(values) {
      return (values || []).map(function(value) { return String(value || '').trim(); }).filter(Boolean).sort();
    }
    function rowIdentityList_(rows) {
      return (rows || []).map(function(row) {
        return [
          String(row.scheduleId || '').trim(),
          String(row.setName || '').trim(),
          String(row.name || '').trim(),
          Number(row.qty || row.quantity) || 1,
          Number(row.unitPrice) || 0
        ].join('|');
      }).sort();
    }
    var plannedRemovedIds = sortedTextList_(
      operationResults.removalPlan && operationResults.removalPlan.scheduleIds
    );
    var actualRemovedIds = sortedTextList_(
      operationResults.remove && operationResults.remove.removedScheduleIds
    );
    if (JSON.stringify(plannedRemovedIds) !== JSON.stringify(actualRemovedIds)) {
      throw new Error('remove result does not match independent preflight plan');
    }
    var plannedAddedItems = (operationResults.addPlan && operationResults.addPlan.plannedItems) || [];
    var actualAddedItems = (operationResults.add && operationResults.add.addedItems) || [];
    if (JSON.stringify(rowIdentityList_(plannedAddedItems)) !== JSON.stringify(rowIdentityList_(actualAddedItems))) {
      throw new Error('add result does not match independent preflight plan');
    }
    var removedPlannedIdMap = {};
    plannedRemovedIds.forEach(function(id) { removedPlannedIdMap[id] = true; });
    var expectedRows = (baseline.schedule.rows || []).filter(function(row) {
      return !removedPlannedIdMap[String(row.scheduleId || '').trim()];
    }).map(function(row) {
      return {
        scheduleId: row.scheduleId, setName: row.setName, name: row.name,
        qty: Number(row.qty) || 1, unitPrice: Number(row.unitPrice) || 0
      };
    });
    plannedAddedItems.forEach(function(row) {
      expectedRows.push({
        scheduleId: String(row.scheduleId || '').trim(),
        setName: String(row.setName || '').trim(),
        name: String(row.name || '').trim(),
        qty: Number(row.qty || row.quantity) || 1,
        unitPrice: Number(row.unitPrice) || 0
      });
    });

    function rowMultiset_(rows) {
      var counts = {};
      (rows || []).forEach(function(row) {
        var key = [
          String(row.setName || '').trim(), String(row.name || '').trim(),
          Number(row.qty) || 1, Number(row.unitPrice) || 0
        ].join('|');
        counts[key] = (counts[key] || 0) + 1;
      });
      return Object.keys(counts).sort().map(function(key) { return key + '=' + counts[key]; });
    }
    var expectedRowMultiset = rowMultiset_(expectedRows);
    var actualRowMultiset = rowMultiset_(finalState.schedule.rows || []);
    if (JSON.stringify(expectedRowMultiset) !== JSON.stringify(actualRowMultiset)) {
      throw new Error('final readback row multiset mismatch');
    }

    var finalRowsById = {};
    (finalState.schedule.rows || []).forEach(function(row) {
      finalRowsById[String(row.scheduleId || '').trim()] = row;
    });
    plannedAddedItems.forEach(function(added) {
      var actualAdded = finalRowsById[String(added.scheduleId || '').trim()];
      if (!actualAdded || String(actualAdded.setName || '').trim() !== String(added.setName || '').trim() ||
          String(actualAdded.name || '').trim() !== String(added.name || '').trim() ||
          (Number(actualAdded.qty) || 1) !== (Number(added.qty || added.quantity) || 1) ||
          (Number(actualAdded.unitPrice) || 0) !== (Number(added.unitPrice) || 0)) {
        throw new Error('final readback added row identity mismatch: ' + String(added.scheduleId || ''));
      }
    });
  }
  var finalIds = {};
  (finalState.schedule.rows || []).forEach(function(row) { finalIds[row.scheduleId] = true; });
  (((operationResults || {}).removalPlan || {}).scheduleIds || []).forEach(function(scheduleId) {
    if (finalIds[scheduleId]) throw new Error('final readback 제거 스케줄ID가 남아 있습니다: ' + scheduleId);
  });
  if (regeneration && regeneration.deferred === true) {
    var pendingIds = (finalState.schedule.rows || []).filter(function(row) {
      return row.pricingPending === true;
    }).map(function(row) { return row.scheduleId; }).sort();
    if (!correction.staffApproval || regeneration.success !== false || regeneration.reason !== 'pricing_pending' ||
        !pendingIds.length || JSON.stringify(pendingIds) !== JSON.stringify((regeneration.pendingScheduleIds || []).slice().sort()) ||
        !finalState.ledger || finalState.ledger.rows < 1 || finalState.ledger.startDate !== expectedPeriod.startDate) {
      throw new Error('final readback 단가 확인 보류 증거 불일치');
    }
    return finalState;
  }
  if (!regeneration || regeneration.success !== true || !regeneration.url || !regeneration.fileId ||
      !regeneration.linkUpdate || regeneration.linkUpdate.success !== true) {
    throw new Error('final readback 계약서 재생성 검증 실패');
  }
  var customSetAdds = (correction.add || []).filter(function(entry) {
    return Array.isArray(entry.selectedComponents);
  });
  if (customSetAdds.length && (!Number.isSafeInteger(regeneration.finalAmount) || regeneration.finalAmount < 0 ||
      !Number.isSafeInteger(finalState.ledger.amount) || finalState.ledger.amount !== regeneration.finalAmount)) {
    throw new Error('final readback 계약서/원장 금액 불일치');
  }
  if (finalState.ledger.rows < 1 || finalState.ledger.startDate !== expectedPeriod.startDate ||
      finalState.ledger.links.length !== 1 || finalState.ledger.contractLink !== regeneration.url) {
    throw new Error('final readback 거래내역 링크/날짜 불일치');
  }
  return finalState;
}

function normalizeRegisteredTradePriceChanges_(value, tradeId) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.length || value.length > 10) throw new Error('priceChanges must contain 1 to 10 exact rows');
  var seen = {};
  return value.map(function(entry) {
    var allowed = { scheduleId: true, expectedName: true, expectedQty: true, expectedUnitPrice: true, unitPrice: true };
    if (!entry || typeof entry !== 'object' || Array.isArray(entry) || Object.keys(entry).some(function(key) { return !allowed[key]; })) throw new Error('invalid priceChanges fields');
    var id = entry.scheduleId, name = entry.expectedName;
    if (typeof id !== 'string' || !/^\d{6}-\d{3}-\d+$/.test(id) || id.indexOf(tradeId + '-') !== 0 || seen[id]) throw new Error('invalid or duplicate priceChanges scheduleId');
    if (typeof name !== 'string' || !name.trim() || name.length > 160) throw new Error('priceChanges expectedName required');
    if (!Number.isSafeInteger(entry.expectedQty) || entry.expectedQty < 1 || entry.expectedQty > 99) throw new Error('invalid priceChanges expectedQty');
    ['expectedUnitPrice', 'unitPrice'].forEach(function(key) {
      if (!Number.isSafeInteger(entry[key]) || entry[key] < 0) throw new Error('invalid priceChanges ' + key);
    });
    if (entry.expectedUnitPrice === entry.unitPrice && entry.unitPrice !== 0) throw new Error('priceChanges must change the unit price');
    seen[id] = true;
    return { scheduleId: id, expectedName: name.trim(), expectedQty: entry.expectedQty, expectedUnitPrice: entry.expectedUnitPrice, unitPrice: entry.unitPrice };
  });
}

function registeredTradePriceDigest_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, JSON.stringify(value), Utilities.Charset.UTF_8)
    .map(function(byte) { return ('0' + ((byte + 256) % 256).toString(16)).slice(-2); }).join('');
}

// Preserve every schedule cell and every contract field, including notes, status,
// quantities and discount. Only the explicitly approved schedule L cells may differ.
function readRegisteredTradePriceSnapshot_(tradeId) {
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var schedule = ss.getSheetByName('스케줄상세'), contract = ss.getSheetByName('계약마스터');
  if (!schedule || !contract || schedule.getLastRow() < 2 || contract.getLastRow() < 2) throw new Error('price correction sheets missing');
  var rows = schedule.getRange(2, 1, schedule.getLastRow() - 1, 13).getValues();
  var seen = {}, selected = [];
  rows.forEach(function(row, index) {
    if (String(row[1] || '').trim() !== tradeId) return;
    var id = String(row[0] || '').trim();
    if (!id || seen[id]) throw new Error('price correction duplicate scheduleId');
    seen[id] = true;
    selected.push({ row: index + 2, cells: row });
  });
  var contracts = contract.getRange(2, 1, contract.getLastRow() - 1, contract.getLastColumn()).getValues().filter(function(row) {
    return String(row[0] || '').trim() === tradeId;
  });
  if (!selected.length || contracts.length !== 1) throw new Error('price correction identity is not unique');
  return { schedule: selected, contract: contracts[0] };
}

function registeredTradePriceSnapshotDigest_(snapshot) {
  // Physical row numbers may change when another trade is inserted. IDs and the
  // complete in-trade ordering/cells must still match before each write/readback.
  return registeredTradePriceDigest_({ schedule: snapshot.schedule.map(function(row) { return row.cells; }), contract: snapshot.contract });
}

function verifyPendingPriceContract_(contractUrl, tradeId, customerName) {
  var match = /^https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:\/edit)?(?:[?#][^\s]*)?$/.exec(contractUrl);
  if (!match || !customerName) throw new Error('price correction pending contract identity mismatch');
  var file = SpreadsheetApp.openById(match[1]);
  if (file.getName() !== '계약서_' + tradeId + '_' + customerName) throw new Error('price correction pending contract identity mismatch');
  var ws = file.getSheets()[0];
  invalidateContractSheetScan_();
  var refs = findContractPaymentRefs_(ws, findTemplateRows(ws));
  if (![refs.totalBeforeDiscountCell, refs.discountedAmountCell, refs.finalAmountCell].every(function(ref) {
    return ref && ws.getRange(ref).getValue() === '단가 미확정';
  })) throw new Error('price correction linked contract is not pending pricing');
}

function readRegisteredTradePriceLedger_(tradeId, pendingCustomerName) {
  var url = villageScriptProperties_().getProperty('개고생2_URL');
  if (!url) throw new Error('price correction ledger URL missing');
  var sheet = SpreadsheetApp.openByUrl(url).getSheetByName('거래내역');
  if (!sheet || sheet.getLastRow() < 2) throw new Error('price correction ledger missing');
  var rows = sheet.getRange(2, 1, sheet.getLastRow() - 1, 9).getValues().filter(function(row) { return String(row[4] || '').trim() === tradeId; });
  if (rows.length !== 1) throw new Error('price correction ledger identity/amount is not exact');
  var contractUrl = String(rows[0][2] || '').trim(), amount = rows[0][8];
  if (pendingCustomerName && (amount === '' || amount === null)) {
    if (contractUrl) verifyPendingPriceContract_(contractUrl, tradeId, pendingCustomerName);
    return { contractUrl: contractUrl, amount: null };
  }
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('price correction ledger identity/amount is not exact');
  return { contractUrl: contractUrl, amount: amount };
}

function readRegisteredTradePriceContract_(correction, snapshot, regeneration) {
  if (!regeneration || regeneration.success !== true || !regeneration.fileId || !regeneration.url || !regeneration.linkUpdate || regeneration.linkUpdate.success !== true) throw new Error('price correction contract regeneration unverified');
  var ws = SpreadsheetApp.openById(regeneration.fileId).getSheets()[0];
  invalidateContractSheetScan_();
  var layout = findTemplateRows(ws), refs = findContractPaymentRefs_(ws, layout);
  if (!layout.itemStart || !layout.itemRows) throw new Error('price correction contract layout missing');
  var items = correction.priceChanges.map(function(change) {
    var index = -1;
    snapshot.schedule.forEach(function(row, i) { if (row.cells[0] === change.scheduleId) index = i; });
    if (index < 0 || index >= layout.itemRows * 2) throw new Error('price correction contract item index missing');
    // The existing generator writes schedule rows in order: B/D/F or H/J/L.
    var col = index < layout.itemRows ? 2 : 8;
    var cells = ws.getRange(layout.itemStart + index % layout.itemRows, col, 1, 5).getValues()[0];
    if (String(cells[0] || '').trim() !== change.expectedName || cells[2] !== change.expectedQty || Number(cells[4]) !== change.unitPrice) throw new Error('price correction generated contract item mismatch');
    return { scheduleId: change.scheduleId, name: change.expectedName, qty: cells[2], unitPrice: Number(cells[4]), isComponent: false };
  });
  var amount = readContractAmount_(ws, refs.finalAmountCell);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('price correction generated contract amount invalid');
  return { items: items, amount: amount };
}

function registeredTradePriceResult_(correction, receipt, snapshot, replayed) {
  if (registeredTradePriceSnapshotDigest_(snapshot) !== receipt.afterDigest) throw new Error('price correction final schedule/contract readback mismatch');
  var state = readRegisteredTradeCorrectionState_(correction.tradeId);
  var comparableContract = Object.assign({}, state.contract);
  // Older v1 receipts predate the additive K-column readback. Their raw
  // snapshot digest above still fences discount drift and all other cells.
  if (!Object.prototype.hasOwnProperty.call(receipt.beforeContract, 'discountType')) delete comparableContract.discountType;
  if (JSON.stringify(comparableContract) !== JSON.stringify(receipt.beforeContract)) throw new Error('price correction contract state changed');
  var contract = readRegisteredTradePriceContract_(correction, snapshot, receipt.regeneration);
  var ledger = readRegisteredTradePriceLedger_(correction.tradeId);
  if (ledger.contractUrl !== receipt.regeneration.url || ledger.amount !== contract.amount || (receipt.contractAmount !== undefined && contract.amount !== receipt.contractAmount)) throw new Error('price correction contract/ledger readback mismatch');
  var before = [], after = [];
  correction.priceChanges.forEach(function(change) {
    before.push({ scheduleId: change.scheduleId, name: change.expectedName, qty: change.expectedQty, unitPrice: change.expectedUnitPrice, isComponent: false });
    after.push({ scheduleId: change.scheduleId, name: change.expectedName, qty: change.expectedQty, unitPrice: change.unitPrice, isComponent: false });
  });
  state.schedule.rows.forEach(function(row, index) { row.unitPrice = snapshot.schedule[index].cells[11]; });
  state.ledger.amount = ledger.amount;
  var proof = { before: before, after: after, contractItems: contract.items, contractAmount: contract.amount, ledgerAmount: ledger.amount, contractUrl: ledger.contractUrl,
    beforeDigest: receipt.beforeDigest, afterDigest: receipt.afterDigest };
  return { success: true, status: 'CORRECTED', tradeId: correction.tradeId, operationId: correction.operationId, replayed: !!replayed,
    stages: ['scheduleChangeUnitPrices', 'regenerateContract'], contractRegeneration: receipt.regeneration,
    readback: state, authoritativeReadback: { before: { contract: receipt.beforeContract, schedule: { scope: 'priceChanges', rows: before }, ledger: null }, after: state, priceChanges: proof },
    priceReadback: proof, customerNotificationSent: false };
}

// A permanent, digest-bound receipt fences BOTH price writes and regeneration.
// An interrupted/partial operation is read back by an operator; it never retries
// either side effect. The short shared lease protects the unlocked Drive work.
function correctRegisteredTradePrices_(correction) {
  var props = villageScriptProperties_(), lock = LockService.getScriptLock();
  var key = 'registeredTradePriceReceipt_v1_' + correction.operationId;
  var leaseKey = 'registeredTradePriceMutation_' + correction.tradeId;
  var digest = registeredTradePriceDigest_(correction), held = false, claimed = false, ownsLease = false, receipt = null, stages = [];
  var returnedPriceAuthority = null;
  try {
    // The shared structure guard means fully returned, not active checkout.
    // Read independent authority outside ScriptLock; the locked sheet and lease
    // below still fence status drift. Completed receipts remain read-only.
    if (correction.staffApproval && !props.getProperty(key) &&
        isDashboardTradeCheckoutStarted_(SpreadsheetApp.getActiveSpreadsheet(), correction.tradeId)) {
      returnedPriceAuthority = typeof supaGetCheckoutBaselineState_ === 'function'
        ? supaGetCheckoutBaselineState_(correction.tradeId)
        : { ok: false };
    }
    if (!lock.tryLock(1500)) return { success: false, code: 'BUSY', noMutationPerformed: true, customerNotificationSent: false };
    held = true;
    var block = dashboardTradeMutationLeaseError_(props, correction.tradeId, 'registeredTradePrice', correction.operationId);
    if (block) throw new Error(block.error || 'price correction busy');
    var previous = props.getProperty(key);
    if (previous) {
      receipt = JSON.parse(previous);
      if (receipt.version !== 1 || receipt.requestDigest !== digest || receipt.tradeId !== correction.tradeId) throw new Error('price correction operationId receipt conflict');
      claimed = true;
      stages = receipt.stages || [];
      if (receipt.phase !== 'completed') throw new Error('price correction operation is incomplete; do not replay writes or regeneration');
      return registeredTradePriceResult_(correction, receipt, readRegisteredTradePriceSnapshot_(correction.tradeId), true);
    }
    var baseline = readRegisteredTradeCorrectionState_(correction.tradeId, false);
    Object.keys(correction.expectedPeriod).forEach(function(key) { if (baseline.contract[key] !== correction.expectedPeriod[key]) throw new Error('price correction baseline period mismatch'); });
    if (baseline.contract.status === '반납완료' ||
        isDashboardTradeCheckoutStarted_(SpreadsheetApp.getActiveSpreadsheet(), correction.tradeId)) {
      var returnedPriceApproved = correction.staffApproval && baseline.contract.status === '반납완료' &&
        returnedPriceAuthority && returnedPriceAuthority.ok === true && returnedPriceAuthority.tradeFound === true &&
        returnedPriceAuthority.returnDone === true && returnedPriceAuthority.contractStatus === '반납완료';
      if (!returnedPriceApproved) throw new Error('반납완료 거래의 단가 정정은 직원 승인과 일치하는 정본 반납 상태가 필요합니다');
    }
    var snapshot = readRegisteredTradePriceSnapshot_(correction.tradeId), expected = JSON.parse(JSON.stringify(snapshot));
    if (correction.catalogPriceRepair === true) {
      SET_MASTER_SCAN_ = null;
      var liveSetSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('세트마스터');
      correction.priceChanges.forEach(function(change) {
        if (findSetPrice(change.expectedName, liveSetSheet) !== change.unitPrice) throw new Error('세트마스터 단가가 변경되었습니다. 다시 확인하세요');
      });
    }
    // 모든 미확정 행을 해소할 때만 빈 원장 금액을 허용한다. 기존 링크가 있다면
    // 해당 거래·예약자의 계약서에서 합계·할인금액·결제금액이 모두 미확정이어야 한다.
    // 재생성 이후 readback은 예외 없이 숫자 금액과 계약서 일치를 요구한다.
    var pendingRows = snapshot.schedule.filter(function(row) { return hasPendingSchedulePrice_(row.cells); });
    var resolvesAllPending = pendingRows.length > 0 && pendingRows.every(function(row) {
      return correction.priceChanges.some(function(change) { return change.scheduleId === row.cells[0]; });
    });
    readRegisteredTradePriceLedger_(correction.tradeId, resolvesAllPending ? String(snapshot.contract[1] || '').trim() : '');
    correction.priceChanges.forEach(function(change) {
      var row = expected.schedule.filter(function(row) { return row.cells[0] === change.scheduleId; })[0];
      var pendingBlank = row && hasPendingSchedulePrice_(row.cells) && change.expectedUnitPrice === 0;
      if (!row || String(row.cells[3] || '').trim() !== change.expectedName || row.cells[4] !== change.expectedQty ||
          (row.cells[11] !== change.expectedUnitPrice && !pendingBlank) ||
          (change.unitPrice === change.expectedUnitPrice && !pendingBlank) ||
          (row.cells[2] && row.cells[2] !== row.cells[3])) throw new Error('price correction exact top-level row preflight mismatch: ' + change.scheduleId);
      row.cells[11] = change.unitPrice;
    });
    receipt = { version: 1, tradeId: correction.tradeId, requestDigest: digest, phase: 'claimed', beforeContract: baseline.contract,
      beforeDigest: registeredTradePriceSnapshotDigest_(snapshot), afterDigest: registeredTradePriceSnapshotDigest_(expected), stages: [] };
    // Claim first: even a crash during setValue must leave a non-replayable ID.
    props.setProperty(key, JSON.stringify(receipt)); claimed = true;
    props.setProperty(leaseKey, JSON.stringify({ token: correction.operationId, at: Date.now() })); ownsLease = true;
    if (registeredTradePriceSnapshotDigest_(readRegisteredTradePriceSnapshot_(correction.tradeId)) !== receipt.beforeDigest) throw new Error('price correction baseline drifted before write');
    var currentExpected = snapshot;
    correction.priceChanges.forEach(function(change) {
      var current = readRegisteredTradePriceSnapshot_(correction.tradeId);
      if (registeredTradePriceSnapshotDigest_(current) !== registeredTradePriceSnapshotDigest_(currentExpected)) throw new Error('price correction row drifted before write');
      var row = current.schedule.filter(function(entry) { return entry.cells[0] === change.scheduleId; })[0];
      SpreadsheetApp.getActiveSpreadsheet().getSheetByName('스케줄상세').getRange(row.row, 12).setValue(change.unitPrice);
      currentExpected.schedule.filter(function(entry) { return entry.cells[0] === change.scheduleId; })[0].cells[11] = change.unitPrice;
    });
    SpreadsheetApp.flush();
    if (registeredTradePriceSnapshotDigest_(readRegisteredTradePriceSnapshot_(correction.tradeId)) !== receipt.afterDigest) throw new Error('price correction immediate readback mismatch');
    stages.push('scheduleChangeUnitPrices'); receipt.stages = stages.slice(); receipt.phase = 'regenerating';
    props.setProperty(key, JSON.stringify(receipt));
    lock.releaseLock(); held = false;
    var regeneration = regenerateContractById(correction.tradeId, undefined, { strictLedgerLink: true });
    if (!regeneration || regeneration.success !== true) throw new Error('price correction regeneration failed');
    stages.push('regenerateContract');
    if (!lock.tryLock(1500)) throw new Error('price correction final readback lock unavailable');
    held = true;
    receipt.regeneration = { success: true, fileId: regeneration.fileId, url: regeneration.url, linkUpdate: regeneration.linkUpdate };
    SpreadsheetApp.flush();
    var result = registeredTradePriceResult_(correction, receipt, readRegisteredTradePriceSnapshot_(correction.tradeId), false);
    receipt.phase = 'completed'; receipt.stages = stages.slice(); receipt.contractAmount = result.priceReadback.contractAmount;
    props.setProperty(key, JSON.stringify(receipt));
    return result;
  } catch (error) {
    return { success: false, status: claimed ? 'PARTIAL_STATE' : 'ERROR', code: claimed ? 'PARTIAL_STATE' : 'REGISTERED_CORRECTION_PREFLIGHT_REJECTED',
      outcomeUnknown: claimed, noMutationPerformed: !claimed, tradeId: correction.tradeId, operationId: correction.operationId,
      appliedStages: stages, error: error.message || String(error), customerNotificationSent: false };
  } finally {
    if (!held && ownsLease) held = lock.tryLock(1500);
    if (held) { if (ownsLease) clearDashboardMutationLease_(props, leaseKey, correction.operationId); lock.releaseLock(); }
  }
}

function readRegisteredTradeRoundsSnapshot_(tradeId) {
  var snapshot = readRegisteredTradePriceSnapshot_(tradeId);
  var sheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('계약마스터');
  var ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
  var matches = [];
  ids.forEach(function(row, index) {
    if (String(row[0] || '').trim() === tradeId) matches.push(index + 2);
  });
  if (matches.length !== 1) throw new Error('rounds correction contract identity is not unique');
  snapshot.contractRow = matches[0];
  return snapshot;
}

function readRegisteredTradeRoundsContractAmount_(regeneration) {
  if (!regeneration || regeneration.success !== true || !regeneration.fileId || !regeneration.url ||
      !regeneration.linkUpdate || regeneration.linkUpdate.success !== true) {
    throw new Error('rounds correction contract regeneration unverified');
  }
  var ws = SpreadsheetApp.openById(regeneration.fileId).getSheets()[0];
  invalidateContractSheetScan_();
  var refs = findContractPaymentRefs_(ws, findTemplateRows(ws));
  var amount = readContractAmount_(ws, refs.finalAmountCell);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error('rounds correction generated contract amount invalid');
  return amount;
}

function registeredTradeRoundsResult_(correction, receipt, snapshot, replayed) {
  if (registeredTradePriceSnapshotDigest_(snapshot) !== receipt.afterDigest) {
    throw new Error('rounds correction final schedule/contract readback mismatch');
  }
  var state = readRegisteredTradeCorrectionState_(correction.tradeId);
  var expectedContract = Object.assign({}, receipt.beforeState.contract, { rounds: correction.roundsChange.rounds });
  if (receipt.billingRounds !== undefined) expectedContract.billingRounds = receipt.billingRounds;
  if (JSON.stringify(state.contract) !== JSON.stringify(expectedContract) ||
      JSON.stringify(state.schedule) !== JSON.stringify(receipt.beforeState.schedule)) {
    throw new Error('rounds correction unrelated state changed');
  }
  var contractAmount = readRegisteredTradeRoundsContractAmount_(receipt.regeneration);
  var ledger = readRegisteredTradePriceLedger_(correction.tradeId);
  if (ledger.contractUrl !== receipt.regeneration.url || ledger.amount !== contractAmount ||
      receipt.regeneration.finalAmount !== contractAmount ||
      (receipt.contractAmount !== undefined && receipt.contractAmount !== contractAmount)) {
    throw new Error('rounds correction generated contract/ledger amount mismatch');
  }
  if (!state.ledger || state.ledger.contractLink !== ledger.contractUrl || state.ledger.amount !== ledger.amount) {
    throw new Error('rounds correction authoritative ledger readback mismatch');
  }
  var proof = {
    expectedRounds: correction.roundsChange.expectedRounds,
    rounds: correction.roundsChange.rounds,
    contractAmount: contractAmount,
    ledgerAmount: ledger.amount,
    contractUrl: ledger.contractUrl,
    beforeDigest: receipt.beforeDigest,
    afterDigest: receipt.afterDigest
  };
  return {
    success: true,
    status: 'CORRECTED',
    tradeId: correction.tradeId,
    operationId: correction.operationId,
    replayed: !!replayed,
    stages: ['contractChangeRounds', 'regenerateContract'],
    contractRegeneration: receipt.regeneration,
    readback: state,
    authoritativeReadback: { before: receipt.beforeState, after: state, roundsChange: proof },
    roundsReadback: proof,
    customerNotificationSent: false
  };
}

// A rounds operation owns one permanent receipt. Once claimed, neither its exact
// I/L write nor its strict regeneration is ever replayed after an interruption.
function correctRegisteredTradeRounds_(correction) {
  var props = villageScriptProperties_(), lock = LockService.getScriptLock();
  var key = 'registeredTradeRoundsReceipt_v1_' + correction.operationId;
  var leaseKey = 'registeredTradeRoundsMutation_' + correction.tradeId;
  var digest = registeredTradePriceDigest_(correction), held = false, claimed = false, ownsLease = false, receipt = null, stages = [];
  try {
    if (!lock.tryLock(1500)) return { success: false, code: 'BUSY', noMutationPerformed: true, customerNotificationSent: false };
    held = true;
    var block = dashboardTradeMutationLeaseError_(props, correction.tradeId, 'registeredTradeRounds', correction.operationId);
    if (block) throw new Error(block.error || 'rounds correction busy');
    var previous = props.getProperty(key);
    if (previous) {
      receipt = JSON.parse(previous);
      if (receipt.version !== 1 || receipt.requestDigest !== digest || receipt.tradeId !== correction.tradeId) {
        throw new Error('rounds correction operationId receipt conflict');
      }
      claimed = true;
      stages = receipt.stages || [];
      if (receipt.phase !== 'completed') throw new Error('rounds correction operation is incomplete; do not replay write or regeneration');
      return registeredTradeRoundsResult_(correction, receipt, readRegisteredTradeRoundsSnapshot_(correction.tradeId), true);
    }
    var beforeState = readRegisteredTradeCorrectionState_(correction.tradeId, false);
    if (beforeState.contract.rounds !== correction.roundsChange.expectedRounds) {
      throw new Error('rounds correction expectedRounds CAS mismatch');
    }
    var snapshot = readRegisteredTradeRoundsSnapshot_(correction.tradeId);
    if (snapshot.contract[8] !== correction.roundsChange.expectedRounds) {
      throw new Error('rounds correction 계약마스터 I열 CAS mismatch');
    }
    readRegisteredTradePriceLedger_(correction.tradeId);
    var expected = JSON.parse(JSON.stringify(snapshot));
    expected.contract[8] = correction.roundsChange.rounds;
    expected.contract[11] = writeApprovedBillingRoundsNote_(snapshot.contract[11], correction.roundsChange.rounds, beforeState.contract);
    receipt = {
      version: 1,
      tradeId: correction.tradeId,
      requestDigest: digest,
      phase: 'claimed',
      beforeState: beforeState,
      billingRounds: correction.roundsChange.rounds,
      beforeDigest: registeredTradePriceSnapshotDigest_(snapshot),
      afterDigest: registeredTradePriceSnapshotDigest_(expected),
      stages: []
    };
    props.setProperty(key, JSON.stringify(receipt)); claimed = true;
    props.setProperty(leaseKey, JSON.stringify({ token: correction.operationId, at: Date.now() })); ownsLease = true;
    if (registeredTradePriceSnapshotDigest_(readRegisteredTradeRoundsSnapshot_(correction.tradeId)) !== receipt.beforeDigest) {
      throw new Error('rounds correction baseline drifted before write');
    }
    SpreadsheetApp.getActiveSpreadsheet().getSheetByName('계약마스터')
      .getRange(snapshot.contractRow, 9, 1, 4).setValues([[
        correction.roundsChange.rounds, snapshot.contract[9], snapshot.contract[10], expected.contract[11]
      ]]);
    SpreadsheetApp.flush();
    if (registeredTradePriceSnapshotDigest_(readRegisteredTradeRoundsSnapshot_(correction.tradeId)) !== receipt.afterDigest) {
      throw new Error('rounds correction immediate I열 readback mismatch');
    }
    stages.push('contractChangeRounds'); receipt.stages = stages.slice(); receipt.phase = 'regenerating';
    props.setProperty(key, JSON.stringify(receipt));
    lock.releaseLock(); held = false;
    var regeneration = regenerateContractById(correction.tradeId, undefined, { strictLedgerLink: true });
    if (!regeneration || regeneration.success !== true) throw new Error('rounds correction regeneration failed');
    stages.push('regenerateContract');
    if (!lock.tryLock(1500)) throw new Error('rounds correction final readback lock unavailable');
    held = true;
    receipt.regeneration = {
      success: true,
      fileId: regeneration.fileId,
      url: regeneration.url,
      finalAmount: regeneration.finalAmount,
      linkUpdate: regeneration.linkUpdate
    };
    SpreadsheetApp.flush();
    var result = registeredTradeRoundsResult_(correction, receipt, readRegisteredTradeRoundsSnapshot_(correction.tradeId), false);
    receipt.phase = 'completed'; receipt.stages = stages.slice(); receipt.contractAmount = result.roundsReadback.contractAmount;
    props.setProperty(key, JSON.stringify(receipt));
    return result;
  } catch (error) {
    return {
      success: false,
      status: claimed ? 'PARTIAL_STATE' : 'ERROR',
      code: claimed ? 'PARTIAL_STATE' : 'REGISTERED_CORRECTION_PREFLIGHT_REJECTED',
      outcomeUnknown: claimed,
      noMutationPerformed: !claimed,
      tradeId: correction.tradeId,
      operationId: correction.operationId,
      appliedStages: stages,
      error: error.message || String(error),
      customerNotificationSent: false
    };
  } finally {
    if (!held && ownsLease) held = lock.tryLock(1500);
    if (held) {
      if (ownsLease) clearDashboardMutationLease_(props, leaseKey, correction.operationId);
      lock.releaseLock();
    }
  }
}

/** 내부 운영용: 정확히 지정된 0원 상품만 정본 단가로 복구한다. 임의 단가는 받지 않는다. */
function repairRegisteredTradeCatalogPrices(args) {
  args = args || {};
  var allowed = { tradeId: true, operationId: true, expectedPeriod: true, priceChanges: true };
  if (Object.keys(args).some(function(key) { return !allowed[key]; })) throw new Error('지원하지 않는 정본 단가 복구 필드');
  var tradeId = String(args.tradeId || '').trim(), operationId = String(args.operationId || '').trim();
  if (!/^\d{6}-\d{3}$/.test(tradeId) || !/^[A-Za-z0-9_.:-]{8,113}$/.test(operationId)) throw new Error('거래ID/operationId 형식 오류');
  var period = args.expectedPeriod, periodFields = ['startDate', 'startTime', 'endDate', 'endTime'];
  if (!period || Object.keys(period).length !== 4 || periodFields.some(function(key) { return typeof period[key] !== 'string'; }) ||
      !/^\d{4}-\d{2}-\d{2}$/.test(period.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(period.endDate) ||
      !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(period.startTime) || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(period.endTime)) throw new Error('정확한 변경 전 기간이 필요합니다');
  if (!Array.isArray(args.priceChanges) || !args.priceChanges.length || args.priceChanges.length > 10) throw new Error('복구할 정확한 상품 행이 필요합니다');
  var setSheet = SpreadsheetApp.getActiveSpreadsheet().getSheetByName('세트마스터');
  var changes = args.priceChanges.map(function(row) {
    var fields = { scheduleId: true, expectedName: true, expectedQty: true, expectedUnitPrice: true };
    if (!row || Object.keys(row).some(function(key) { return !fields[key]; }) || row.expectedUnitPrice !== 0) throw new Error('0원 기준선만 정본 단가로 복구할 수 있습니다');
    return { scheduleId: row.scheduleId, expectedName: row.expectedName, expectedQty: row.expectedQty,
      expectedUnitPrice: 0, unitPrice: findSetPrice(row.expectedName, setSheet) };
  });
  return correctRegisteredTradePrices_({ tradeId: tradeId, operationId: operationId, expectedPeriod: period,
    priceChanges: normalizeRegisteredTradePriceChanges_(changes, tradeId), catalogPriceRepair: true });
}

function correctRegisteredTrade(args) {
  var correction = normalizeRegisteredTradeCorrection_(args);
  if (correction.priceChanges) return correctRegisteredTradePrices_(correction);
  if (correction.roundsChange) return correctRegisteredTradeRounds_(correction);
  var historicalAuthority = null;
  var historicalCandidate = correction.add.length > 0 && !correction.dateChange;
  // Supabase HTTP는 ScriptLock 밖에서만 수행한다. 이 조회는 반출 순간에 고정된 taken_qty와
  // return_done을 읽는 사전 증거이며, 잠금 안에서 시트 정본/기간/대상을 다시 검증한다.
  if (historicalCandidate) {
    historicalAuthority = typeof supaGetCheckoutBaselineState_ === 'function'
      ? supaGetCheckoutBaselineState_(correction.tradeId)
      : { ok: false, error: 'Supabase 반출 권한 상태 조회 함수 없음', items: [] };
  }
  var lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) {
    return {
      success: false,
      code: 'BUSY',
      retryable: false,
      noMutationPerformed: true,
      customerNotificationSent: false,
      error: '다른 변경 작업이 진행 중입니다. 자동 재시도하지 말고 현재 상태를 다시 확인하세요.'
    };
  }
  var stages = [];
  var lockedBaseline = null;
  var sourceRequestFence = null;
  var removalPlan = { success: true, scheduleIds: [] };
  var addPlan = null;
  var addResult = null;
  var removeResult = null;
  var componentPlan = null;
  var componentResult = null;
  var inventoryWarnings = [];
  var staffApprovalToken = correction.staffApproval ? REGISTERED_STAFF_DEMAND_TOKEN_ : null;
  function collectInventoryWarnings_(stage, warnings) {
    (warnings || []).forEach(function(warning) {
      inventoryWarnings.push(typeof warning === 'string'
        ? { stage: stage, message: warning }
        : Object.assign({ stage: stage }, warning));
    });
  }
  var mutationStarted = false;
  var attemptedStage = '';
  var structureChanged = false;
  var historicalCorrection = false;
  var failure = null;
  try {
    lockedBaseline = readRegisteredTradeCorrectionState_(correction.tradeId, false);
    if (correction.dateChange && lockedBaseline.contract.billingRounds !== undefined) {
      var approvedPeriod = lockedBaseline.contract;
      var nextPeriod = correction.dateChange;
      if (nextPeriod.newStartDate !== approvedPeriod.startDate || nextPeriod.newEndDate !== approvedPeriod.endDate ||
          (nextPeriod.startTime !== undefined && nextPeriod.startTime !== approvedPeriod.startTime) ||
          (nextPeriod.endTime !== undefined && nextPeriod.endTime !== approvedPeriod.endTime)) {
        throw new Error('승인회차가 있는 계약의 기간 변경은 회차 재승인이 필요합니다');
      }
    }
    if (correction.expectedPeriod && (
      lockedBaseline.contract.startDate !== correction.expectedPeriod.startDate ||
      lockedBaseline.contract.startTime !== correction.expectedPeriod.startTime ||
      lockedBaseline.contract.endDate !== correction.expectedPeriod.endDate ||
      lockedBaseline.contract.endTime !== correction.expectedPeriod.endTime
    )) {
      throw new Error('baseline period mismatch');
    }
    sourceRequestFence = _resolveRegisteredTradeSourceRequest_(
      SpreadsheetApp.getActiveSpreadsheet(), correction
    );
    // ScriptLock does not cover the HTTP portions of checkout/return/setup/aux
    // transitions. Their durable lease is the cross-operation exclusion signal.
    var correctionLeaseBlock = dashboardTradeMutationLeaseError_(
      villageScriptProperties_(),
      correction.tradeId,
      'registeredTradeCorrection',
      correction.operationId
    );
    if (correctionLeaseBlock) {
      throw new Error(correctionLeaseBlock.error || '같은 거래의 다른 작업을 처리 중입니다.');
    }
    removalPlan = preflightRegisteredTradeRemoval_(lockedBaseline, correction.remove);
    if (correction.add.length) {
      var baselineRowsById = {};
      (lockedBaseline.schedule.rows || []).forEach(function(row) {
        baselineRowsById[String(row.scheduleId || '').trim()] = row;
      });
      var componentReaddTargets = removalPlan.directRemovals.map(function(removal) {
        return baselineRowsById[String(removal.scheduleId || '').trim()];
      }).filter(function(row) {
        return row && row.isComponent;
      });
      if (componentReaddTargets.length) {
        componentPlan = planRegisteredTradeComponentReplacement_(lockedBaseline, correction);
      }
      if (componentReaddTargets.length && !componentPlan) {
        var blockedComponentIds = componentReaddTargets.map(function(row) {
          return String(row.scheduleId || '').trim();
        });
        return {
          success: false,
          status: 'ERROR',
          code: 'UNSAFE_COMPONENT_READD',
          retryable: false,
          tradeId: correction.tradeId,
          operationId: correction.operationId,
          attemptedStage: 'preflight',
          stages: [],
          appliedStages: [],
          error: '세트 구성품의 소속을 정확히 보존할 수 없어 자동 재추가를 차단했습니다: ' + blockedComponentIds.join(', '),
          customerNotificationSent: false
        };
      }
    }
    if (correction.remove.length) {
      var plannedRemovalIds = {};
      removalPlan.scheduleIds.forEach(function(scheduleId) { plannedRemovalIds[scheduleId] = true; });
      var remainingScheduleRows = (lockedBaseline.schedule.rows || []).filter(function(row) {
        return !plannedRemovalIds[String(row.scheduleId || '').trim()];
      });
      if (!remainingScheduleRows.length && !correction.add.length) {
        throw new Error('모든 스케줄 행을 제거만 하는 보정은 허용되지 않습니다. 대체 장비를 함께 지정하세요.');
      }
    }
    var checkoutStarted = (correction.add.length || correction.remove.length) &&
      isDashboardTradeCheckoutStarted_(SpreadsheetApp.getActiveSpreadsheet(), correction.tradeId);
    if (checkoutStarted && componentPlan) throw new Error('반출 기준선을 보존하기 위해 반출 시작 거래의 구성품 교체를 차단했습니다');
    if (checkoutStarted && lockedBaseline.contract.status === '반납완료') {
      var exactReturnedAuthority = historicalCandidate &&
        historicalAuthority && historicalAuthority.ok === true && historicalAuthority.tradeFound === true &&
        historicalAuthority.returnDone === true && historicalAuthority.contractStatus === '반납완료';
      if (!exactReturnedAuthority) {
        var authorityError = historicalAuthority && historicalAuthority.ok === false
          ? String(historicalAuthority.error || 'Supabase 반출 권한 상태를 읽지 못했습니다')
          : '반납완료 거래의 과거 정정 권한 상태가 정확하지 않습니다.';
        throw new Error(authorityError);
      }
      var protectedScheduleIds = {};
      (historicalAuthority.items || []).forEach(function(item) {
        if (Number(item.taken_qty || 0) > 0) {
          protectedScheduleIds[String(item.schedule_id || '').trim()] = true;
        }
      });
      var protectedRemovalIds = removalPlan.scheduleIds.filter(function(scheduleId) {
        return !!protectedScheduleIds[String(scheduleId || '').trim()];
      });
      if (protectedRemovalIds.length) {
        throw new Error('불변 반출 기준선(taken_qty)에 포함된 품목은 과거 정정으로 제거할 수 없습니다: ' + protectedRemovalIds.join(', '));
      }
      historicalCorrection = true;
    } else if (checkoutStarted && correction.remove.length) {
      throw new Error('이미 반출된 품목은 삭제할 수 없습니다. 반납 의무와 기준선을 보존해야 합니다.');
    }
    var expectedPeriod = correction.dateChange ? {
      startDate: correction.dateChange.newStartDate,
      startTime: correction.dateChange.startTime || lockedBaseline.contract.startTime,
      endDate: correction.dateChange.newEndDate,
      endTime: correction.dateChange.endTime || lockedBaseline.contract.endTime
    } : null;
    if (componentPlan) {
      componentPlan = preflightRegisteredTradeComponentReplacement_(correction.tradeId, componentPlan, staffApprovalToken);
      collectInventoryWarnings_('equipment_replace', componentPlan.warnings);
      removalPlan = { success: true, scheduleIds: [] };
    }
    if (correction.add.length && !componentPlan) {
      addPlan = assertRegisteredTradeCorrectionStage_('add preflight', dashboardAddEquipments(
        correction.tradeId,
        correction.add,
        {
          dryRun: true,
          lockAlreadyHeld: true,
          deferContractRegeneration: true,
          staffApprovalToken: staffApprovalToken,
          rawNames: true,
          requireExactCatalog: true,
          periodOverride: expectedPeriod,
          excludeScheduleIds: removalPlan.scheduleIds
        }
      ));
      collectInventoryWarnings_('equipment_add', addPlan.warnings);
    }
    if (correction.dateChange) {
      var dateArgs = {
        tradeId: correction.tradeId,
        newStartDate: correction.dateChange.newStartDate,
        newEndDate: correction.dateChange.newEndDate,
        allowConflicts: correction.dateChange.allowConflicts,
        dryRun: false
      };
      if (correction.dateChange.startTime) {
        dateArgs.startTime = correction.dateChange.startTime;
        dateArgs.endTime = correction.dateChange.endTime;
      }
      mutationStarted = true;
      attemptedStage = 'scheduleChangeDates';
      var dateResult = assertRegisteredTradeCorrectionStage_('scheduleChangeDates', changeRegisteredTradeDates(
        dateArgs,
        {
          lockAlreadyHeld: true,
          deferContractRegeneration: true,
          staffApprovalToken: staffApprovalToken,
          excludeScheduleIds: removalPlan.scheduleIds,
          allowEmptyAvailabilityPlan: correction.add.length > 0
        }
      ));
      collectInventoryWarnings_('date_change', dateResult.availabilityWarnings);
      collectInventoryWarnings_('date_change', dateResult.conflicts);
      stages.push('scheduleChangeDates');
      attemptedStage = '';
    }
    if (componentPlan) {
      mutationStarted = true;
      attemptedStage = 'scheduleReplaceComponent';
      componentResult = assertRegisteredTradeCorrectionStage_('scheduleReplaceComponent',
        applyRegisteredTradeComponentReplacement_(correction.tradeId, componentPlan, staffApprovalToken));
      stages.push('scheduleReplaceComponent');
      attemptedStage = '';
      structureChanged = true;
    }
    if (correction.add.length && !componentPlan) {
      mutationStarted = true;
      attemptedStage = 'scheduleAddEquips';
      addResult = assertRegisteredTradeCorrectionStage_('scheduleAddEquips', dashboardAddEquipments(
        correction.tradeId,
        correction.add,
        {
          lockAlreadyHeld: true,
          deferContractRegeneration: true,
          staffApprovalToken: staffApprovalToken,
          rawNames: true,
          requireExactCatalog: true,
          availabilityPreflighted: true,
          supplyPlan: addPlan.supplyPlan,
          excludeScheduleIds: removalPlan.scheduleIds,
          mutationId: correction.operationId + ':add',
          historicalCorrectionToken: historicalCorrection ? REGISTERED_HISTORICAL_CORRECTION_TOKEN_ : null
        }
      ));
      stages.push('scheduleAddEquips');
      attemptedStage = '';
      structureChanged = true;
    }
    if (correction.remove.length && !componentPlan) {
      mutationStarted = true;
      attemptedStage = 'scheduleRemoveEquips';
      removeResult = assertRegisteredTradeCorrectionStage_('scheduleRemoveEquips', dashboardRemoveEquipmentBatch(
        correction.tradeId,
        removalPlan.directRemovals.map(function(entry) { return { scheduleId: entry.scheduleId }; }),
        {
          lockAlreadyHeld: true,
          deferContractRegeneration: true,
          mutationId: correction.operationId + ':remove',
          historicalCorrectionToken: historicalCorrection ? REGISTERED_HISTORICAL_CORRECTION_TOKEN_ : null
        }
      ));
      stages.push('scheduleRemoveEquips');
      attemptedStage = '';
      structureChanged = true;
    }
  } catch (stageError) {
    failure = stageError;
  } finally {
    lock.releaseLock();
  }

  var shouldWakeStructureProjection = structureChanged;
  if (!shouldWakeStructureProjection && (correction.add.length || correction.remove.length)) {
    try {
      shouldWakeStructureProjection = !!villageScriptProperties_().getProperty(
        DASHBOARD_STRUCTURE_QUEUE_PREFIX_ + correction.tradeId
      );
    } catch (structureQueueReadError) {}
  }
  if (shouldWakeStructureProjection) ensureDashboardStructureProjectionTrigger_();

  function partialResult_(error) {
    var partialReadback = null;
    var readbackError = '';
    try {
      SpreadsheetApp.flush();
      partialReadback = readRegisteredTradeCorrectionState_(correction.tradeId);
    } catch (partialReadbackError) {
      readbackError = partialReadbackError.message;
    }
    return {
      success: false,
      status: 'PARTIAL_STATE',
      code: 'PARTIAL_STATE',
      outcomeUnknown: true,
      tradeId: correction.tradeId,
      operationId: correction.operationId,
      appliedStages: stages.slice(),
      attemptedStage: attemptedStage,
      // Preserve the conservative outer no-replay result after earlier writes.
      // Only this regeneration attempt is known not to have started.
      attemptedStageState: attemptedStage === 'regenerateContract' && error &&
        error.stageState === 'not_started' &&
        (error.code === 'CONTRACT_REGEN_LOCK_BUSY' || error.code === 'CONTRACT_REGEN_ALREADY_RUNNING')
        ? 'not_started' : 'unknown',
      stageErrorCode: attemptedStage === 'regenerateContract' && error &&
        (error.code === 'CONTRACT_REGEN_LOCK_BUSY' || error.code === 'CONTRACT_REGEN_ALREADY_RUNNING')
        ? error.code : '', 
      error: error && error.message ? error.message : String(error || 'unknown'),
      readback: partialReadback,
      authoritativeReadback: lockedBaseline && partialReadback
        ? { before: lockedBaseline, after: partialReadback, inventoryWarnings: inventoryWarnings }
        : null,
      readbackError: readbackError,
      customerNotificationSent: false
    };
  }

  if (failure) {
    if (!mutationStarted) return {
      success: false,
      status: 'ERROR',
      code: 'REGISTERED_CORRECTION_PREFLIGHT_REJECTED',
      noMutationPerformed: true,
      tradeId: correction.tradeId,
      operationId: correction.operationId,
      appliedStages: [],
      attemptedStage: 'preflight',
      error: failure.message || String(failure),
      customerNotificationSent: false
    };
    return partialResult_(failure);
  }

  if (historicalCorrection) {
    attemptedStage = 'syncHistoricalProjection';
    try {
      var historicalProjection = typeof supaApplyReturnedTradeHistoricalCorrection_ === 'function'
        ? supaApplyReturnedTradeHistoricalCorrection_(
          correction.tradeId,
          removalPlan.scheduleIds,
          (addResult && addResult.addedItems) || []
        )
        : { ok: false, error: 'Supabase 반납완료 과거 정정 함수 없음' };
      if (!historicalProjection || historicalProjection.ok !== true) {
        throw new Error(String(historicalProjection && historicalProjection.error || 'Supabase 과거 정정 실패'));
      }
      stages.push('syncHistoricalProjection');
      attemptedStage = '';
    } catch (historicalProjectionError) {
      return partialResult_(historicalProjectionError);
    }
  }

  var regeneration = null;
  attemptedStage = 'regenerateContract';
  try {
    var pricingState = readRegisteredTradeCorrectionState_(correction.tradeId);
    var pendingPriceIds = (pricingState.schedule.rows || []).filter(function(row) {
      return row.pricingPending === true;
    }).map(function(row) { return row.scheduleId; });
    if (correction.staffApproval && pendingPriceIds.length) {
      regeneration = { success: false, deferred: true, reason: 'pricing_pending', pendingScheduleIds: pendingPriceIds };
    } else {
      regeneration = regenerateContractById(correction.tradeId, undefined, { strictLedgerLink: true });
      assertRegisteredTradeCorrectionStage_('regenerateContract', regeneration);
    }
  } catch (regenerationError) {
    return partialResult_(regenerationError);
  }
  stages.push(regeneration.deferred === true ? 'pricingReviewPending' : 'regenerateContract');
  attemptedStage = '';
  var verifiedState = null;
  var requestFinalization = null;
  var finalizationLock = null;
  try {
    if (sourceRequestFence) {
      finalizationLock = LockService.getScriptLock();
      if (!finalizationLock.tryLock(1500)) {
        throw new Error('sourceRequestId 종결 잠금을 획득하지 못했습니다');
      }
    }
    attemptedStage = 'finalReadback';
    SpreadsheetApp.flush();
    var finalState = readRegisteredTradeCorrectionState_(correction.tradeId);
    verifiedState = verifyRegisteredTradeCorrectionState_(
      lockedBaseline,
      finalState,
      correction,
      regeneration,
      { addPlan: addPlan, removalPlan: removalPlan, add: addResult, remove: removeResult, componentReplacement: componentResult }
    );
    attemptedStage = '';
    if (sourceRequestFence) {
      attemptedStage = 'finalizeSourceRequest';
      requestFinalization = _finalizeRegisteredTradeSourceRequest_(
        SpreadsheetApp.getActiveSpreadsheet(), correction, sourceRequestFence
      );
      stages.push('finalizeSourceRequest');
      attemptedStage = '';
    }
  } catch (verificationError) {
    return partialResult_(verificationError);
  } finally {
    if (finalizationLock) finalizationLock.releaseLock();
  }
  var authoritativeReadback = { before: lockedBaseline, after: verifiedState };
  if (inventoryWarnings.length) authoritativeReadback.inventoryWarnings = inventoryWarnings;
  if (requestFinalization) authoritativeReadback.requestFinalization = requestFinalization;
  return {
    success: true,
    status: 'CORRECTED',
    tradeId: correction.tradeId,
    operationId: correction.operationId,
    stages: stages,
    contractRegeneration: regeneration,
    readback: verifiedState,
    authoritativeReadback: authoritativeReadback,
    requestFinalization: requestFinalization,
    customerNotificationSent: false
  };
}

function changeRegisteredTradeDates(args, options) {
  args = args || {};
  options = options || {};
  var allowedKeys = {
    tradeId: true, newStartDate: true, newEndDate: true,
    startTime: true, endTime: true, allowConflicts: true, dryRun: true
  };
  Object.keys(args).forEach(function(key) {
    if (!allowedKeys[key]) throw new Error('지원하지 않거나 금지된 날짜변경 필드: ' + key);
  });

  function validDateInput_(value, label) {
    var text = String(value || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new Error(label + '는 yyyy-MM-dd 형식이어야 합니다');
    var parts = text.split('-').map(Number);
    var probe = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
    var normalized = Utilities.formatDate(probe, 'UTC', 'yyyy-MM-dd');
    if (normalized !== text) throw new Error(label + '가 실제 달력에 없는 날짜입니다');
    return text;
  }

  var tradeId = String(args.tradeId || '').trim();
  var newStartDate = validDateInput_(args.newStartDate, 'newStartDate');
  var newEndDate = validDateInput_(args.newEndDate, 'newEndDate');
  if (!/^\d{6}-\d{3,}$/.test(tradeId)) throw new Error('tradeId는 YYMMDD-NNN 형식이어야 합니다');
  var allowConflicts = args.allowConflicts === true || args.allowConflicts === 'true';
  var dryRun = args.dryRun === true || args.dryRun === 'true';
  var lockAlreadyHeld = options.lockAlreadyHeld === true;
  var deferContractRegeneration = options.deferContractRegeneration === true;
  var excludeScheduleIds = Array.isArray(options.excludeScheduleIds)
    ? options.excludeScheduleIds.map(function(id) { return String(id || '').trim(); }).filter(Boolean)
    : [];
  var excludeScheduleIdMap = {};
  excludeScheduleIds.forEach(function(id) { excludeScheduleIdMap[id] = true; });
  var allowEmptyAvailabilityPlan = options.allowEmptyAvailabilityPlan === true && lockAlreadyHeld;
  var staffApprovedDemand = !!options.staffApprovalToken &&
    typeof REGISTERED_STAFF_DEMAND_TOKEN_ !== 'undefined' &&
    options.staffApprovalToken === REGISTERED_STAFF_DEMAND_TOKEN_ &&
    lockAlreadyHeld && deferContractRegeneration;
  if (options.staffApprovalToken && !staffApprovedDemand) {
    throw new Error('직원 승인 수요 반영은 검증된 등록변경 작업에서만 허용됩니다');
  }
  allowConflicts = allowConflicts || staffApprovedDemand;
  if (lockAlreadyHeld && !deferContractRegeneration) {
    throw new Error('바깥 잠금 경로는 계약서 재생성을 연기해야 합니다');
  }

  var lock = null;
  var ownsLock = false;
  var lockReleased = false;
  if (!lockAlreadyHeld) {
    lock = LockService.getScriptLock();
    if (!lock.tryLock(30000)) throw new Error('다른 일정 변경이 진행 중입니다. 잠시 후 다시 시도하세요');
    ownsLock = true;
  }

  function releaseOwnedLock_() {
    if (!ownsLock || lockReleased || !lock) return;
    lock.releaseLock();
    lockReleased = true;
  }

  function normalizeDateCell_(raw, display) {
    if (raw instanceof Date) return Utilities.formatDate(raw, 'Asia/Seoul', 'yyyy-MM-dd');
    var text = String(display || raw || '').trim();
    var match = text.match(/(\d{4})[^\d]+(\d{1,2})[^\d]+(\d{1,2})/);
    if (!match) return '';
    return match[1] + '-' + ('0' + match[2]).slice(-2) + '-' + ('0' + match[3]).slice(-2);
  }

  function normalizeTimeCell_(raw, display) {
    var text = String(display || '').trim();
    var match = text.match(/(\d{1,2}):(\d{2})/);
    if (match) return ('0' + match[1]).slice(-2) + ':' + match[2];
    if (raw instanceof Date) return Utilities.formatDate(raw, 'Asia/Seoul', 'HH:mm');
    match = String(raw || '').match(/(\d{1,2}):(\d{2})/);
    return match ? ('0' + match[1]).slice(-2) + ':' + match[2] : '';
  }

  function validTime_(value, label) {
    var text = String(value || '').trim();
    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new Error(label + '은 HH:mm 형식이어야 합니다');
    return text;
  }

  function contiguousSegments_(rows) {
    var segments = [];
    rows.forEach(function(rowNum) {
      var previous = segments.length ? segments[segments.length - 1] : null;
      if (previous && previous.start + previous.count === rowNum) {
        previous.count++;
      } else {
        segments.push({ start: rowNum, count: 1 });
      }
    });
    return segments;
  }

  function readback_(contractSheet, contractRow, scheduleSheet, targetRows, targetSegments, ledgerSheet, ledgerRows) {
    var contractRange = contractSheet.getRange(contractRow, 5, 1, 5);
    var contractRaw = contractRange.getValues()[0];
    var contractDisplay = contractRange.getDisplayValues()[0];
    var contract = {
      startDate: normalizeDateCell_(contractRaw[0], contractDisplay[0]),
      startTime: normalizeTimeCell_(contractRaw[1], contractDisplay[1]),
      endDate: normalizeDateCell_(contractRaw[2], contractDisplay[2]),
      endTime: normalizeTimeCell_(contractRaw[3], contractDisplay[3]),
      rounds: Number(contractRaw[4] || contractDisplay[4] || 0)
    };
    var periods = {};
    targetSegments.forEach(function(segment) {
      var range = scheduleSheet.getRange(segment.start, 6, segment.count, 4);
      var rawRows = range.getValues();
      var displayRows = range.getDisplayValues();
      for (var segmentIndex = 0; segmentIndex < segment.count; segmentIndex++) {
        var raw = rawRows[segmentIndex];
        var display = displayRows[segmentIndex];
        var tuple = [
          normalizeDateCell_(raw[0], display[0]),
          normalizeTimeCell_(raw[1], display[1]),
          normalizeDateCell_(raw[2], display[2]),
          normalizeTimeCell_(raw[3], display[3])
        ].join('|');
        periods[tuple] = true;
      }
    });
    var ledgerDates = {};
    var ledgerLinks = {};
    contiguousSegments_(ledgerRows).forEach(function(segment) {
      var range = ledgerSheet.getRange(segment.start, 1, segment.count, 3);
      var rawRows = range.getValues();
      var displayRows = range.getDisplayValues();
      for (var ledgerIndex = 0; ledgerIndex < segment.count; ledgerIndex++) {
        var dateKey = normalizeDateCell_(rawRows[ledgerIndex][0], displayRows[ledgerIndex][0]);
        var linkKey = String(rawRows[ledgerIndex][2] || '').trim();
        ledgerDates[dateKey] = true;
        ledgerLinks[linkKey] = true;
      }
    });
    var ledgerDateList = Object.keys(ledgerDates);
    var ledgerLinkList = Object.keys(ledgerLinks);
    return {
      contract: contract,
      schedule: { rows: targetRows.length, periods: Object.keys(periods) },
      ledger: {
        rows: ledgerRows.length,
        startDate: ledgerDateList.length === 1 ? ledgerDateList[0] : '',
        dates: ledgerDateList,
        contractLink: ledgerLinkList.length === 1 ? ledgerLinkList[0] : '',
        links: ledgerLinkList
      }
    };
  }

  function sameStringSet_(left, right) {
    var a = (left || []).slice().sort();
    var b = (right || []).slice().sort();
    if (a.length !== b.length) return false;
    for (var index = 0; index < a.length; index++) {
      if (a[index] !== b[index]) return false;
    }
    return true;
  }

  try {
    var ss = SpreadsheetApp.getActiveSpreadsheet();
    var contractSheet = ss.getSheetByName('계약마스터');
    var scheduleSheet = ss.getSheetByName('스케줄상세');
    var equipmentSheet = ss.getSheetByName('장비마스터');
    if (!contractSheet || !scheduleSheet || !equipmentSheet) {
      throw new Error('계약마스터/스케줄상세/장비마스터 중 일부가 없습니다');
    }

    var contractLast = contractSheet.getLastRow();
    var contractValues = contractLast >= 2 ? contractSheet.getRange(2, 1, contractLast - 1, 12).getValues() : [];
    var contractDisplays = contractLast >= 2 ? contractSheet.getRange(2, 1, contractLast - 1, 8).getDisplayValues() : [];
    var contractRows = [];
    for (var ci = 0; ci < contractValues.length; ci++) {
      if (String(contractValues[ci][0] || '').trim() === tradeId) contractRows.push(ci + 2);
    }
    if (contractRows.length !== 1) throw new Error('계약마스터 거래ID가 정확히 1행이 아닙니다: ' + tradeId);
    var contractRow = contractRows[0];
    var contractIndex = contractRow - 2;
    var oldStartDate = normalizeDateCell_(contractValues[contractIndex][4], contractDisplays[contractIndex][4]);
    var oldStartTime = normalizeTimeCell_(contractValues[contractIndex][5], contractDisplays[contractIndex][5]);
    var oldEndDate = normalizeDateCell_(contractValues[contractIndex][6], contractDisplays[contractIndex][6]);
    var oldEndTime = normalizeTimeCell_(contractValues[contractIndex][7], contractDisplays[contractIndex][7]);
    if (!oldStartDate || !oldStartTime || !oldEndDate || !oldEndTime) {
      throw new Error('기존 계약 일시를 읽을 수 없습니다: ' + tradeId);
    }
    var startTime = args.startTime === undefined ? oldStartTime : validTime_(args.startTime, 'startTime');
    var endTime = args.endTime === undefined ? oldEndTime : validTime_(args.endTime, 'endTime');
    var sameRequestedPeriod = oldStartDate === newStartDate
      && oldStartTime === startTime
      && oldEndDate === newEndDate
      && oldEndTime === endTime;
    var startMs = new Date(newStartDate + 'T' + startTime + ':00+09:00').getTime();
    var endMs = new Date(newEndDate + 'T' + endTime + ':00+09:00').getTime();
    if (isNaN(startMs) || isNaN(endMs) || endMs <= startMs) throw new Error('새 반납일시는 새 반출일시 이후여야 합니다');
    var requestedRounds = calcRentalDays(newStartDate, startTime, newEndDate, endTime);
    if (String(contractValues[contractIndex][11] || '').indexOf('[승인회차') !== -1) {
      requestedRounds = assertApprovedBillingDateChange_(contractValues[contractIndex], {
        startDate: newStartDate, startTime: startTime, endDate: newEndDate, endTime: endTime
      }, contractDisplays[contractIndex]);
    }

    var scheduleLast = scheduleSheet.getLastRow();
    var scheduleValues = scheduleLast >= 2 ? scheduleSheet.getRange(2, 1, scheduleLast - 1, 13).getValues() : [];
    var targetRows = [];
    var targetScheduleRows = [];
    var setNamesWithComponents = {};
    var currentSchedulePeriods = {};
    var itemMap = {};
    var availabilityWarnings = [];
    for (var si = 0; si < scheduleValues.length; si++) {
      var scheduleRow = scheduleValues[si];
      if (String(scheduleRow[1] || '').trim() !== tradeId) continue;
      targetRows.push(si + 2);
      targetScheduleRows.push({ rowNumber: si + 2, values: scheduleRow });
      currentSchedulePeriods[[
        normalizeDateCell_(scheduleRow[5], ''),
        normalizeTimeCell_(scheduleRow[6], ''),
        normalizeDateCell_(scheduleRow[7], ''),
        normalizeTimeCell_(scheduleRow[8], '')
      ].join('|')] = true;
      var componentSetName = String(scheduleRow[2] || '').trim();
      var componentItemName = String(scheduleRow[3] || '').trim();
      if (componentSetName && componentItemName && componentSetName !== componentItemName) {
        setNamesWithComponents[componentSetName] = true;
      }
    }
    if (targetRows.length === 0) throw new Error('스케줄상세에 거래ID가 없습니다: ' + tradeId);
    var requestedPeriodKey = [newStartDate, startTime, newEndDate, endTime].join('|');
    var currentSchedulePeriodKeys = Object.keys(currentSchedulePeriods);
    sameRequestedPeriod = sameRequestedPeriod
      && currentSchedulePeriodKeys.length === 1
      && currentSchedulePeriodKeys[0] === requestedPeriodKey;
    var targetSegments = contiguousSegments_(targetRows);

    // 장비마스터는 요청당 정확히 한 번만 읽는다. 장비별 findEquipment 호출은 GAS 서비스 왕복을 폭증시킨다.
    var equipmentLast = equipmentSheet.getLastRow();
    var equipmentValues = equipmentLast >= 2
      ? equipmentSheet.getRange(2, 1, equipmentLast - 1, 12).getValues()
      : [];
    var equipmentExactMap = {};
    equipmentValues.forEach(function(row) {
      var exactName = String(row[3] || '').trim();
      if (exactName && !equipmentExactMap[exactName]) {
        equipmentExactMap[exactName] = { total: Number(row[4]) || 0, 단가: Number(row[11]) || 0 };
      }
    });
    if(typeof inventoryIdentityMeta_==='function')
      equipmentExactMap=inventoryIdentityMeta_({equipment:equipmentExactMap,categories:{}},equipmentSheet).equipment;

    var availabilityTargetScheduleRows = targetScheduleRows.filter(function(entry) {
      return !excludeScheduleIdMap[String(entry && entry.values && entry.values[0] || '').trim()];
    });
    var inventoryPlan = planRegisteredTradeInventory_(
      availabilityTargetScheduleRows, equipmentExactMap, setNamesWithComponents
    );
    itemMap = inventoryPlan.itemMap;
    availabilityWarnings = inventoryPlan.availabilityWarnings;
    var unresolvedInventory = inventoryPlan.unresolvedInventory;
    var hasNamelessDemand = availabilityTargetScheduleRows.some(function(entry) {
      return !String(entry && entry.values && entry.values[3] || '').trim();
    });
    if (unresolvedInventory.length > 0 && (!staffApprovedDemand || hasNamelessDemand)) {
      throw new Error('UNRESOLVED_INVENTORY: ' + unresolvedInventory.join(', '));
    }
    if (staffApprovedDemand) {
      availabilityWarnings = availabilityWarnings.concat(unresolvedInventory.map(function(issue) {
        return '직원 승인 수요 유지 · 재고 연결 확인 필요: ' + issue;
      }));
    }
    if (Object.keys(itemMap).length === 0 && !allowEmptyAvailabilityPlan && !staffApprovedDemand) {
      throw new Error('UNRESOLVED_INVENTORY: 가용성을 계산할 장비가 없습니다');
    }

    // 거래내역도 쓰기 전에 먼저 찾아 둔다. 누락된 원장을 허용하면 이번 사고처럼 부분 성공이 된다.
    var ledgerUrl = villageScriptProperties_().getProperty('개고생2_URL');
    if (!ledgerUrl) throw new Error('개고생2_URL 속성이 없어 거래내역 원장을 검증할 수 없습니다');
    var ledgerSheet = SpreadsheetApp.openByUrl(ledgerUrl).getSheetByName('거래내역');
    if (!ledgerSheet || ledgerSheet.getLastRow() < 2) throw new Error('거래내역 원장을 찾을 수 없습니다');
    var ledgerIds = ledgerSheet.getRange(2, 5, ledgerSheet.getLastRow() - 1, 1).getValues();
    var ledgerRows = [];
    for (var li = 0; li < ledgerIds.length; li++) {
      if (String(ledgerIds[li][0] || '').trim() === tradeId) ledgerRows.push(li + 2);
    }
    if (ledgerRows.length === 0) throw new Error('거래내역에 거래ID가 없습니다: ' + tradeId);

    // 본 거래를 제외한 재고를 새 기간과 대조한다. 이 가용성 preflight 뒤에만 쓰기가 시작된다.
    var otherSchedule = getScheduleData(scheduleSheet).filter(function(row) {
      return String(row.contractID || '').trim() !== tradeId && row.status !== '반납완료' && row.status !== '취소';
    });
    var conflicts = [];
    Object.keys(itemMap).forEach(function(itemName) {
      var requestedQty = itemMap[itemName];
      var equipment = equipmentExactMap[itemName];
      var overlaps = otherSchedule.filter(function(row) {
        return (typeof inventoryIdentitySame_==='function'?inventoryIdentitySame_(row.equipment,itemName):row.equipment === itemName) && row.startDT && row.endDT
          && row.startDT.getTime() < endMs && row.endDT.getTime() > startMs;
      });
      var points = {};
      points[startMs] = true;
      overlaps.forEach(function(row) {
        var rowStart = row.startDT.getTime();
        var rowEnd = row.endDT.getTime();
        if (rowStart > startMs && rowStart < endMs) points[rowStart] = true;
        if (rowEnd > startMs && rowEnd < endMs) points[rowEnd] = true;
      });
      var maxConcurrent = 0;
      Object.keys(points).map(Number).forEach(function(point) {
        var concurrent = 0;
        overlaps.forEach(function(row) {
          if (row.startDT.getTime() <= point && row.endDT.getTime() > point) concurrent += Number(row.qty) || 1;
        });
        if (concurrent > maxConcurrent) maxConcurrent = concurrent;
      });
      var available = Number(equipment.total) - maxConcurrent;
      if (available < requestedQty) {
        conflicts.push({
          장비명: itemName,
          요청수량: requestedQty,
          가용수량: Math.max(0, available),
          보유수량: Number(equipment.total),
          최대동시사용: maxConcurrent
        });
      }
    });

    var plan = {
      tradeId: tradeId,
      previous: { startDate: oldStartDate, startTime: oldStartTime, endDate: oldEndDate, endTime: oldEndTime },
      requested: {
        startDate: newStartDate,
        startTime: startTime,
        endDate: newEndDate,
        endTime: endTime,
        rounds: requestedRounds
      },
      matchedScheduleRows: targetRows.length,
      updatedScheduleRows: 0,
      conflicts: conflicts,
      availabilityWarnings: availabilityWarnings,
      sameRequestedPeriod: sameRequestedPeriod,
      customerNotificationSent: false
    };
    // 동일 기간 재실행은 가용성을 더 악화시키지 않으므로, 깨진 원장/링크를 충돌 승인 없이 복구할 수 있다.
    if (conflicts.length > 0 && !allowConflicts && !sameRequestedPeriod) {
      plan.success = false;
      plan.status = 'CONFLICT';
      return plan;
    }
    if (dryRun) {
      plan.success = true;
      plan.status = 'DRY_RUN';
      return plan;
    }

    var contractRange = contractSheet.getRange(contractRow, 5, 1, 4);
    var oldContractValues = contractRange.getValues();
    var oldContractFormats = contractRange.getNumberFormats();
    var contractRoundRange = contractSheet.getRange(contractRow, 9, 1, 1);
    var oldContractRoundValues = contractRoundRange.getValues();
    var oldSchedule = targetSegments.map(function(segment) {
      var range = scheduleSheet.getRange(segment.start, 6, segment.count, 4);
      return { start: segment.start, count: segment.count, values: range.getValues(), formats: range.getNumberFormats() };
    });
    var oldLedger = ledgerRows.map(function(rowNum) {
      return {
        row: rowNum,
        dateValue: ledgerSheet.getRange(rowNum, 1).getValue(),
        dateFormat: ledgerSheet.getRange(rowNum, 1).getNumberFormat(),
        linkValue: ledgerSheet.getRange(rowNum, 3).getValue(),
        linkFormat: ledgerSheet.getRange(rowNum, 3).getNumberFormat(),
        amountValue: ledgerSheet.getRange(rowNum, 9).getValue(),
        amountFormat: ledgerSheet.getRange(rowNum, 9).getNumberFormat()
      };
    });
    var beforeReadback = readback_(contractSheet, contractRow, scheduleSheet, targetRows, targetSegments, ledgerSheet, ledgerRows);
    var mutationStarted = false;

    try {
      mutationStarted = true;
      contractRange.setNumberFormats([['yyyy-MM-dd', '@', 'yyyy-MM-dd', '@']]);
      contractRange.setValues([[newStartDate, startTime, newEndDate, endTime]]);
      contractRoundRange.setValue(requestedRounds);
      targetSegments.forEach(function(segment) {
        var range = scheduleSheet.getRange(segment.start, 6, segment.count, 4);
        var formats = [];
        var values = [];
        for (var segmentIndex = 0; segmentIndex < segment.count; segmentIndex++) {
          formats.push(['yyyy-MM-dd', '@', 'yyyy-MM-dd', '@']);
          values.push([newStartDate, startTime, newEndDate, endTime]);
        }
        range.setNumberFormats(formats);
        range.setValues(values);
      });
      ledgerRows.forEach(function(rowNum) {
        ledgerSheet.getRange(rowNum, 1).setNumberFormat('yyyy-MM-dd').setValue(newStartDate);
      });
      SpreadsheetApp.flush();

      try { supaMarkTradeDirty_(tradeId); } catch (syncErr) {}
      try { supaMarkScheduleRowsDirty_(scheduleSheet, targetRows); } catch (scheduleSyncErr) {}
      try { invalidateDashboardCache([oldStartDate, oldEndDate, newStartDate, newEndDate]); } catch (cacheErr) {}
      try { invalidateTimelineCache(); } catch (timelineErr) {}

      var readback = readback_(contractSheet, contractRow, scheduleSheet, targetRows, targetSegments, ledgerSheet, ledgerRows);
      var expectedPeriod = [newStartDate, startTime, newEndDate, endTime].join('|');
      var verified = readback.contract.startDate === newStartDate
        && readback.contract.startTime === startTime
        && readback.contract.endDate === newEndDate
        && readback.contract.endTime === endTime
        && readback.contract.rounds === requestedRounds
        && readback.schedule.rows === targetRows.length
        && readback.schedule.periods.length === 1
        && readback.schedule.periods[0] === expectedPeriod
        && readback.ledger.rows === ledgerRows.length
        && readback.ledger.startDate === newStartDate
        && readback.ledger.links.length === 1
        && readback.ledger.contractLink === beforeReadback.ledger.contractLink;
      if (!verified) throw new Error('권위 데이터 readback 불일치');

      var result = {
        success: true,
        status: sameRequestedPeriod ? 'RECONCILED' : (conflicts.length > 0 ? 'CHANGED_WITH_CONFLICTS' : 'CHANGED'),
        tradeId: tradeId,
        previous: plan.previous,
        requested: plan.requested,
        updatedScheduleRows: targetRows.length,
        conflicts: conflicts,
        availabilityWarnings: availabilityWarnings,
        contractRegeneration: null,
        contractRegenPending: deferContractRegeneration,
        readback: readback,
        customerNotificationSent: false
      };
      if (deferContractRegeneration) return result;

      // Drive 복사와 외부 원장 링크 갱신은 전역 잠금의 정본 쓰기 구간이 아니다.
      // 이 잠금을 잡은 채 실행하면 다른 모든 일정 변경이 BUSY로 밀린다.
      releaseOwnedLock_();
      var regeneration = null;
      try {
        regeneration = regenerateContractById(tradeId, undefined, { strictLedgerLink: true });
      } catch (regenerationErr) {
        regeneration = { success: false, error: regenerationErr.message };
      }
      if (!regeneration || regeneration.success !== true || !regeneration.url || !regeneration.fileId
          || !regeneration.linkUpdate || regeneration.linkUpdate.success !== true) {
        try { scheduleContractRegen(tradeId); } catch (queueErr) {}
        result.status = 'CHANGED_CONTRACT_REGEN_PENDING';
        result.contractRegenPending = true;
        result.contractRegeneration = regeneration;
        return result;
      }
      var finalReadback = null;
      try {
        SpreadsheetApp.flush();
        finalReadback = readback_(contractSheet, contractRow, scheduleSheet, targetRows, targetSegments, ledgerSheet, ledgerRows);
      } catch (finalReadbackErr) {
        try { scheduleContractRegen(tradeId); } catch (readbackQueueErr) {}
        result.status = 'CHANGED_CONTRACT_REGEN_PENDING';
        result.contractRegenPending = true;
        result.contractRegeneration = regeneration;
        result.contractReadbackError = finalReadbackErr.message;
        return result;
      }
      if (finalReadback.ledger.links.length !== 1 || finalReadback.ledger.contractLink !== regeneration.url) {
        try { scheduleContractRegen(tradeId); } catch (linkQueueErr) {}
        result.status = 'CHANGED_CONTRACT_REGEN_PENDING';
        result.contractRegenPending = true;
        result.contractRegeneration = regeneration;
        result.readback = finalReadback;
        return result;
      }
      result.contractRegeneration = regeneration;
      result.contractRegenPending = false;
      result.readback = finalReadback;
      return result;
    } catch (writeErr) {
      if (mutationStarted) {
        try {
          contractRange.setNumberFormats(oldContractFormats);
          contractRange.setValues(oldContractValues);
          contractRoundRange.setValues(oldContractRoundValues);
          oldSchedule.forEach(function(snapshot) {
            var range = scheduleSheet.getRange(snapshot.start, 6, snapshot.count, 4);
            range.setNumberFormats(snapshot.formats);
            range.setValues(snapshot.values);
          });
          oldLedger.forEach(function(snapshot) {
            ledgerSheet.getRange(snapshot.row, 1).setNumberFormat(snapshot.dateFormat).setValue(snapshot.dateValue);
            ledgerSheet.getRange(snapshot.row, 3).setNumberFormat(snapshot.linkFormat).setValue(snapshot.linkValue);
            ledgerSheet.getRange(snapshot.row, 9).setNumberFormat(snapshot.amountFormat).setValue(snapshot.amountValue);
          });
          SpreadsheetApp.flush();
          try { supaMarkTradeDirty_(tradeId); } catch (rollbackSyncErr) {}
          try { supaMarkScheduleRowsDirty_(scheduleSheet, targetRows); } catch (rollbackScheduleErr) {}
          try { invalidateDashboardCache([oldStartDate, oldEndDate, newStartDate, newEndDate]); } catch (rollbackCacheErr) {}
          try { invalidateTimelineCache(); } catch (rollbackTimelineErr) {}
          var rollbackReadback = readback_(
            contractSheet, contractRow, scheduleSheet, targetRows, targetSegments, ledgerSheet, ledgerRows
          );
          var rollbackStateVerified = rollbackReadback.contract.startDate === beforeReadback.contract.startDate
            && rollbackReadback.contract.startTime === beforeReadback.contract.startTime
            && rollbackReadback.contract.endDate === beforeReadback.contract.endDate
            && rollbackReadback.contract.endTime === beforeReadback.contract.endTime
            && rollbackReadback.contract.rounds === beforeReadback.contract.rounds
            && rollbackReadback.schedule.rows === beforeReadback.schedule.rows
            && sameStringSet_(rollbackReadback.schedule.periods, beforeReadback.schedule.periods)
            && rollbackReadback.ledger.rows === beforeReadback.ledger.rows
            && sameStringSet_(rollbackReadback.ledger.dates, beforeReadback.ledger.dates)
            && rollbackReadback.ledger.links.length === 1
            && rollbackReadback.ledger.contractLink === beforeReadback.ledger.contractLink;
          if (!rollbackStateVerified) throw new Error('rollback 권위 데이터 readback 불일치');
        } catch (rollbackErr) {
          throw new Error('날짜변경 실패 후 rollback 검증도 실패했습니다: ' + writeErr.message + ' / ' + rollbackErr.message);
        }
      }
      throw new Error('날짜변경 실패, rollback verified(rollback 검증 완료): ' + writeErr.message);
    }
  } finally {
    releaseOwnedLock_();
  }
}


/** 운영 복구: 계약마스터 J열 계약상태를 지정값으로 되돌린다. */
function repairTradeContractStatus(tid, status) {
  tid = String(tid || '').trim();
  status = String(status || '').trim();
  if (!tid || !status) return { error: 'tid/status 필수' };
  var allowed = { '예약': true, '반출': true, '반출중': true, '반납완료': true, '취소': true };
  if (!allowed[status]) return { error: '허용되지 않은 상태: ' + status };
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var sheet = ss.getSheetByName('계약마스터');
  if (!sheet || sheet.getLastRow() < 2) return { error: '계약마스터 없음' };
  var ids = sheet.getRange(2, 1, sheet.getLastRow() - 1, 1).getDisplayValues();
  for (var i = 0; i < ids.length; i++) {
    if (String(ids[i][0] || '').trim() !== tid) continue;
    var row = i + 2;
    var prev = String(sheet.getRange(row, 10).getDisplayValue() || '').trim();
    sheet.getRange(row, 10).setValue(status);
    try { applyContractMasterStatusRowStyle_(sheet, row, status); } catch (e) {}
    try { villageScriptProperties_().deleteProperty('returnPrevContractStatus_' + tid); } catch (e2) {}
    try { CacheService.getScriptCache().remove('dashStarted_' + tid); } catch (e3) {}
    return { success: true, tradeId: tid, row: row, previousStatus: prev, status: status };
  }
  return { error: '거래 없음: ' + tid };
}

// 계약마스터 한 건에 회차가 하나이므로, 세트 전체를 별도 거래로 이동한다.
// 스프레드시트 편집자용 메뉴에서만 시작한다. 메시지나 PDF를 전송하지 않는다.
function splitPickupFromMenu() {
  const ui = SpreadsheetApp.getUi();
  const input = ui.prompt('반출일 나누기', '기존 거래번호를 입력하세요.', ui.ButtonSet.OK_CANCEL);
  if (input.getSelectedButton() !== ui.Button.OK) return;
  const id = input.getResponseText().trim();
  try {
    const src = splitPickupSource_(id);
    const esc = s => String(s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const options = src.groups.map(g => '<label><input type="checkbox" name="move" value="'+esc(g.id)+'"> '+esc(g.name)+' × '+g.qty+'</label>').join('');
    const html = `<!doctype html><meta charset="utf-8"><style>
      body{font:15px/1.6 system-ui;color:#252525;margin:12px}label{display:block;padding:5px 0}
      button,input{font:inherit}button{padding:9px 16px;border:none;border-radius:8px;background:#191919;color:white}
      #out{white-space:pre-line;margin:12px 0}button:disabled{opacity:.55}
      fieldset{border:1px solid #ddd;border-radius:10px;margin:12px 0;max-height:180px;overflow:auto}
    </style><b>${esc(src.source.name)} · ${id}</b>
    <form><label>첫 반출　 <input required type="datetime-local" id="first" value="${src.start.replace(' ','T')}"></label>
    <label>둘째 반출 <input required type="datetime-local" id="second"></label>
    <label>일괄 반납 <input required type="datetime-local" id="end" value="${src.end.replace(' ','T')}"></label>
    <fieldset><legend>둘째 날 받을 장비만 선택</legend>${options}</fieldset>
    세트 구성품은 함께 이동합니다. 나머지는 첫날 반출됩니다.
    <label><input type="checkbox" required> 고객의 최종 요청, 구성품 재고, 미수납 상태를 확인했습니다.</label>
    <button>변경 내용 확인</button></form><div role="status" id="out"></div>
    <script>
    const by=id=>document.getElementById(id),form=document.querySelector('form'),out=by('out'),btn=form.querySelector('button');
    form.onsubmit=e=>{
      e.preventDefault();
      const move=[...form.querySelectorAll('input[name=move]')],selected=move.filter(x=>x.checked);
      if(!selected.length || selected.length===move.length){out.textContent='반출일마다 장비가 하나 이상 있어야 합니다.';return}
      let msg='';for(const [day,later] of [['first',false],['second',true]])msg+=by(day).value.replace('T',' ')+'  '+move.filter(x=>x.checked===later).map(x=>x.parentElement.textContent.trim()).join(', ')+'\\n';
      if(!confirm(msg+'함께 반납 '+by('end').value.replace('T',' ')+'\\n예약을 두 건으로 나눌까요?'))return;
      btn.disabled=true;out.textContent='저장 후 계약서와 금액을 확인하고 있습니다. 다시 등록하지 마세요.';
      google.script.run.withSuccessHandler(r=>{form.hidden=true;out.textContent=r})
        .withFailureHandler(err=>{out.textContent=err.message+'  원장을 확인한 뒤 다시 열어 주세요.'})
        .applySplitPickup({id:'${id}',digest:'${src.digest}',times:['first','second','end'].map(k=>by(k).value.replace('T',' ')),move:selected.map(x=>x.value)});
    };</script>`;
    ui.showModalDialog(HtmlService.createHtmlOutput(html).setWidth(470).setHeight(570),'반출일 나누기');
  } catch(e) { ui.alert(e.message); }
}

function splitPickupGroups_(rows, id) {
  const groups=[], used=new Set(), byName=new Map();
  for (const r of rows) {
    const [sid,trade,set,name,qty]=r;
    if (trade!==id || !/^\d{6}-\d{3}-\d+$/.test(sid) || !sid.startsWith(id+'-') || used.has(sid)
      || !name || !Number.isSafeInteger(+qty) || +qty<1 || r[9]!=='대기'
      || /외부조달|상위대체|단가확인필요/.test(r[10]) || hasPendingSchedulePrice_(r))
      throw Error('장비 상태·단가·수량을 먼저 확인해 주세요.');
    used.add(sid);
    if (!set || name===set) {
      if (!(+r[11]>0) && !String(r[10]).includes('[단가확정:무상]')) throw Error(name+' 단가 또는 무상 여부를 확인해 주세요.');
      if(byName.has(name))throw Error('중복된 장비 묶음을 확인해 주세요.');
      const group={name,qty,id:sid,rows:[r]};
      groups.push(group);byName.set(name,group);
    }
  }
  for (const r of rows) if (r[2] && r[2]!==r[3]) {
    if (!byName.has(r[2])) throw Error('세트 본품을 찾을 수 없습니다.');
    byName.get(r[2]).rows.push(r);
  }
  if (groups.length<2) throw Error('나눌 수 있는 장비가 두 종류 이상이어야 합니다.');
  return groups;
}

function splitPickupSource_(id) {
  if(!/^\d{6}-\d{3}$/.test(id))throw Error('거래번호를 확인해 주세요.');
  const ss=SpreadsheetApp.getActiveSpreadsheet(), source=cloneResolveSourceTrade_(ss,'',id);
  if(!source.success)throw Error('예약 한 건을 특정하지 못했습니다.');
  const c=source.contractValues;
  if(c[9]!=='예약'|| /승인회차|기간확정견적|분리 반출/.test(c[11]) || verifiedReferralDiscountRate_(ss,id,c[2])>0)
    throw Error('이미 나눈 거래나 할인 특약이 있는 거래는 따로 확인해 주세요.');
  const start=registeredTradeCorrectionDate_(c[4])+' '+registeredTradeCorrectionTime_(c[5],source.contractDisplay[5]);
  const end=registeredTradeCorrectionDate_(c[6])+' '+registeredTradeCorrectionTime_(c[7],source.contractDisplay[7]);
  const rows=source.scheduleRows;
  if(rows.some(r=>registeredTradeCorrectionDate_(r[5])+' '+registeredTradeCorrectionTime_(r[6])!==start
    || registeredTradeCorrectionDate_(r[7])+' '+registeredTradeCorrectionTime_(r[8])!==end))
    throw Error('기존 계약과 장비 일정이 다릅니다.');
  return {source,start,end,groups:splitPickupGroups_(rows,id),digest:cloneDigest_([cloneSourceFingerprint_(source),rows.map(r=>r[0])])};
}

function splitPickupPlan_(src,input,newId) {
  if (!input || src.digest!==input.digest || !Array.isArray(input.times) || input.times.length!==3 || !Array.isArray(input.move))
    throw Error('예약이 변경되었습니다. 다시 확인해 주세요.');
  const [first,second,end]=input.times.map(s=>{
    const point=cloneParseDateTime_(s,'일시');
    if (point.error || Utilities.formatDate(point.dateTime,'Asia/Seoul','yyyy-MM-dd HH:mm')!==s) throw Error('날짜와 시각을 확인해 주세요.');
    return point;
  });
  if(first.dateTime.getTime()<=Date.now() || first.date!==src.start.slice(0,10)
    || first.date>=second.date || second.dateTime>=end.dateTime || end.text>src.end)
    throw Error('첫 반출일은 유지하고 둘째 반출은 다음 날 이후, 일괄 반납은 기존 반납 시각 이내로 지정해 주세요.');
  const move=new Set(input.move), groups=src.groups;
  if(!move.size || move.size!==input.move.length || move.size>=groups.length || groups.filter(g=>move.has(g.id)).length!==move.size)
    throw Error('둘째 날 받을 세트나 단품만 선택해 주세요.');
  const removed=groups.filter(g=>move.has(g.id)).flatMap(g=>g.rows.map(r=>r[0]));
  const selected=new Set(removed);let n=0;
  const rows=src.source.scheduleRows.map(r=>{
    const later=selected.has(r[0]), start=later?second:first;
    const line=r.slice();
    if(later){line[0]=newId+'-'+String(++n).padStart(2,'0');line[1]=newId;}
    line.splice(5,4,start.date,start.time,end.date,end.time);
    return line;
  });
  return {rows,removed,first,second,end};
}

function applySplitPickup(input) {
  const id=String(input.id||'').trim();
  if(!/^\d{6}-\d{3}$/.test(id)) throw Error('거래번호를 확인해 주세요.');
  const lock=LockService.getScriptLock();
  if(!lock.tryLock(8000))throw Error('다른 예약을 처리하고 있습니다.');
  const ss=SpreadsheetApp.getActiveSpreadsheet(), props=villageScriptProperties_();
  const key='splitPickup_v1_'+id;
  let saved, plan, other;
  try {
    if(props.getProperty(key))throw Error('이 거래는 이미 분리했거나 확인 중입니다. 기존 거래의 비고를 확인하세요.');
    const blocked=dashboardTradeMutationLeaseError_(props,id,'splitPickup','');
    if(blocked || props.getProperty('contractDirectRegen_v1_'+id))throw Error('변경 중인 거래입니다.');
    const src=splitPickupSource_(id), source=src.source, original=source.scheduleRows;
    const master=ss.getSheetByName('계약마스터'), schedule=ss.getSheetByName('스케줄상세');
    const ledger=openTradeLedgerContext_().sheet;
    const cash=getPaymentLedgerSnapshot_([id],{ledger,contracts:master});
    const account=cash.accounts[0];
    if(cash.duplicateTradeIds.length || !account || account.customer_name!==source.name
      || account.payment_method || !['','미입금','미결제'].includes(account.deposit_status))throw Error('거래내역과 기존 수납을 먼저 확인해 주세요.');
    ensureRegisteredTradeLedgerRow_(id,{dryRun:true,mustExist:true});
    const checkout=supaGetCheckoutBaselineState_(id), state=supaGetScheduleItemCheckoutStateMap_([id]);
    if(!checkout.ok || !checkout.tradeFound || checkout.started || !state.ok ||
       original.some(r=>state.byScheduleId[r[0]]!=='pending'))throw Error('이미 출고 준비 중이거나 반출 상태를 확인할 수 없습니다.');
    other=cloneNextTradeId_(master,ledger);
    if(!/^\d{6}-\d{3}$/.test(other) || other.endsWith('-000'))throw Error('새 거래번호 발급 실패');
    plan=splitPickupPlan_(src,input,other);
    const start=cloneParseDateTime_(src.start,'반출');
    if(start.error || start.dateTime.getTime()<=Date.now())throw Error('기존 반출 시각이 지났습니다.');
    const scheduleData=getScheduleData(schedule);
    if(scheduleData.some(s=>s.contractID===other))throw Error('이미 사용 중인 거래번호입니다.');
    // The second rental is a subset of the interval already booked. Only the
    // earlier pickup adds demand. No silent substitutions or external supply.
    if(plan.first.text<src.start) {
      const wanted=clonePhysicalAvailabilityItems_(plan.rows.filter(r=>r[1]===id));
      const stock=checkAvailabilityForAddCached_(wanted,plan.first.dateTime,start.dateTime,
        buildDashboardEquipmentMeta_(ss.getSheetByName('장비마스터')),scheduleData.filter(s=>s.contractID!==id));
      const issues=(stock.conflicts||[]).concat((stock.warnings||[]).filter(w=>w.kind==='upgrade_allocated'));
      if(!stock.ok || issues.length) throw Error('앞당긴 시간에 재고 확인 필요 · '+issues.map(v=>v.message).join(', '));
      if((stock.warnings||[]).some(w=>src.groups.some(g=>g.name===w.equipment && +g.rows[0][11]>0)))
        throw Error('미등록 본품의 재고를 확인해 주세요.');
    }
    const all=schedule.getRange(2,1,schedule.getLastRow()-1,2).getValues();
    if(all.some(r=>r[1]===other || String(r[0]).startsWith(other+'-')))throw Error('중복된 스케줄 번호입니다.');
    const indexes=[];all.forEach((r,i)=>{if(r[1]===id)indexes.push(i+2);});
    if(indexes.length!==original.length || indexes.some((n,i)=>n!==indexes[0]+i || all[n-2][0]!==original[i][0]))
      throw Error('취소되거나 떨어져 있는 장비 행이 있습니다. 원장을 확인하세요.');
    const range=schedule.getRange(indexes[0],1,original.length,13), old=master.getRange(source.contractRow,1,1,12);
    if(cloneDigest_(range.getValues())!==cloneDigest_(original) || cloneDigest_(old.getValues()[0])!==cloneDigest_(source.contractValues)
       || range.getFormulas().some(row=>row.some(Boolean)) || old.getFormulas()[0].some(Boolean))throw Error('원본 변경 또는 수식이 감지됐습니다.');
    if(scheduleData.some(s=>s.contractID!==id && s.contractName===source.name && s.status!=='취소' &&
      s.startDT<plan.end.dateTime && s.endDT>plan.first.dateTime))throw Error('같은 이름으로 겹치는 예약이 있습니다. 중복 여부를 확인하세요.');
    const next=master.getLastRow()+1;
    if(next>master.getMaxRows())master.insertRowsAfter(next-1,1);
    const added=master.getRange(next,1,1,12);
    if(!added.isBlank())throw Error('새 거래 행을 다시 확인하세요.');
    const contract=(tid,point,link)=>[tid,...source.contractValues.slice(1,4),point.date,point.time,plan.end.date,
      plan.end.time,cloneRentalRounds_(point,plan.end),'예약',source.contractValues[10],
      (tid===id && source.contractValues[11]?source.contractValues[11]+'\n':'')+'분리 반출 · '+link+' 연계'];
    const first=contract(id,plan.first,other),second=contract(other,plan.second,id);
    if([first,second,...plan.rows].some(r=>r.some(v=>typeof v==='string'&&v.startsWith('='))))throw Error('수식 형태의 값이 있습니다.');
    saved={other,stage:'기록 중',at:Date.now(),moved:plan.removed,digest:src.digest};
    props.setProperty(key,JSON.stringify(saved));
    try {
      added.setValues([second]);
      old.offset(0,4,1,8).setValues([first.slice(4)]);
      range.offset(0,0,original.length,9).setValues(plan.rows.map(r=>r.slice(0,9)));
      SpreadsheetApp.flush();
      const rows=range.getValues();
      if(!cloneSignaturesEqual_(rows,original) || rows.some((r,i)=>r[0]!==plan.rows[i][0]||r[1]!==plan.rows[i][1]
         ||registeredTradeCorrectionDate_(r[5])!==plan.rows[i][5]||registeredTradeCorrectionTime_(r[6])!==plan.rows[i][6]
         ||registeredTradeCorrectionDate_(r[7])!==plan.end.date||registeredTradeCorrectionTime_(r[8])!==plan.end.time)
        || [old,added].some((cell,i)=>{
           const row=cell.getValues()[0], expected=i?second:first;
           return row[0]!==expected[0] || row[1]!==source.name || clonePhoneKey_(row[2])!==source.phone
             || registeredTradeCorrectionDate_(row[4])!==expected[4] || registeredTradeCorrectionTime_(row[5])!==expected[5]
             || registeredTradeCorrectionDate_(row[6])!==expected[6] || registeredTradeCorrectionTime_(row[7])!==expected[7]
             || +row[8]!==expected[8] || row[9]!=='예약' || row[10]!==expected[10];
        }))throw Error('변경 결과가 요청과 다릅니다.');
    } catch(err) {
      if(old.getCell(1,1).getValue()!==id || !['',other].includes(added.getCell(1,1).getValue()) ||
         range.getValues().some((r,i)=>![original[i][0],plan.rows[i][0]].includes(r[0])))throw Error('동시 변경 감지. 거래번호 '+id+' / '+other+' 대조 필요');
      range.offset(0,0,original.length,9).setValues(original.map(r=>r.slice(0,9)));
      old.offset(0,4,1,8).setValues([source.contractValues.slice(4)]);
      added.clearContent(); SpreadsheetApp.flush();
      if(cloneDigest_(range.getValues())===cloneDigest_(original) && cloneDigest_(old.getValues()[0])===cloneDigest_(source.contractValues) && added.isBlank()) props.deleteProperty(key);
      throw err;
    }
    saved.stage='예약 저장';props.setProperty(key,JSON.stringify(saved));
    scheduleDashboardStructureProjectionUnderLock_(id,{syncStructure:true,removeScheduleIds:plan.removed});
    scheduleDashboardStructureProjectionUnderLock_(other,{syncStructure:true,addedScheduleIds:plan.rows.filter(r=>r[1]===other).map(r=>r[0])});
  } catch (err) {
    if(saved && props.getProperty(key))throw Error('중복 등록 금지 · '+id+' / '+other+' 원장 확인 필요 · '+err.message);
    throw err;
  } finally {lock.releaseLock();}
  try {
    ensureDashboardStructureProjectionTrigger_();
    const amounts=[other,id].map(tid=>{
      const result=repairMissingTradeLedgerRow({tradeId:tid,dryRun:false,regenerateContract:true});
      const c=result.contract;
      if (!result.success || !c || c.pricingPending || c.tradeId!==tid || !Number.isSafeInteger(+c.finalAmount) || +c.finalAmount<=0
        || Number(String(c.summary.finalAmount).replace(/[,₩원\s]/g,''))!==+c.finalAmount)throw Error('최종 금액 확인 필요');
      return +c.finalAmount;
    });
    const accounts=getPaymentLedgerSnapshot_([id,other]);
    if(accounts.duplicateTradeIds.length || accounts.accounts.length!==2 || accounts.accounts.some(a=>
       amounts[a.trade_id===id?1:0]!==a.billed_amount))throw Error('정산 원장 금액 대조 필요');
    const sum=amounts[0]+amounts[1];
    saved.stage='계약서·거래내역 확인';saved.total=sum;props.setProperty(key,JSON.stringify(saved));
    return id+' · '+amounts[1].toLocaleString('ko-KR')+'원\n'+other+' · '+amounts[0].toLocaleString('ko-KR')+
      '원\n부가세 포함 총 '+sum.toLocaleString('ko-KR')+'원\n두 출고 목록과 카톡 답변 여부를 확인하세요. 이 메뉴는 메시지를 보내지 않습니다.';
  } catch(err) {
    throw Error('예약은 분리됐습니다. 재등록 금지 · '+id+' / '+other+' 계약서와 금액 확인 필요 · '+err.message);
  }
}
